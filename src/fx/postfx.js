import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { noiseVolume } from './noiseVolume.js';
import { BEAM_GLSL, RIG_SIZE, updateWorldLight, worldLight } from '../world/lightVolume.js';

// Post stack. In a game lit almost entirely by torches, spell impacts and
// glowing eyes, this is where "a bright pixel" becomes "a light source" and
// where the hall gets its air.
//
// Chain: scene (HDR + depth) -> fog, at a quarter size -> bloom pyramid
//        -> composite (fog, bloom, tone curve, grade) -> FXAA + grain -> screen
//
// It is hand-written rather than an EffectComposer because the passes have to
// share: the fog reads the scene's depth and the hall's baked light, and tone
// mapping, grade and vignette are one full-screen pass here instead of three.
// The whole thing is fill-rate bound, so presets are budgeted in *pixels*.
//
// Two lessons from the stack this replaced still hold: MSAA on a half-float
// target costs ~70%, and nothing blurry needs native resolution.

export const QUALITY_PRESETS = {
  low: {
    pixelRatio: 1, maxPixels: 2.4e6, atmosphere: false,
    fogScale: 0.2, fogSteps: 10, bloom: 0.75, grain: 0.022, shadowMap: 1024,
  },
  medium: {
    pixelRatio: 1.25, maxPixels: 3.4e6, atmosphere: true,
    fogScale: 0.25, fogSteps: 18, bloom: 0.85, grain: 0.026, shadowMap: 1536,
  },
  high: {
    pixelRatio: 1.75, maxPixels: 5.6e6, atmosphere: true,
    fogScale: 0.3, fogSteps: 30, bloom: 0.85, grain: 0.024, shadowMap: 2048,
  },
};

// Never exceed the preset's pixel budget, whatever window or display this ends
// up on. Below 1 would just look blurry, so that is the floor.
export function targetPixelRatio(quality, w, h) {
  const p = QUALITY_PRESETS[quality] ?? QUALITY_PRESETS.medium;
  const byBudget = Math.sqrt(p.maxPixels / Math.max(1, w * h));
  return Math.max(1, Math.min(window.devicePixelRatio || 1, p.pixelRatio, byBudget));
}

const BLOOM_LEVELS = 6;

const VERT = /* glsl */`
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }
`;

// -------------------------------------------------------------------- fog ---

// Real single scattering, not sheets of transparent texture. Each ray walks
// from the eye to the first surface and at every step asks how much light the
// air there is catching: the baked volume answers for torches, lava and sky,
// the moon's shadow map cuts the beam from the roof to the shape of whatever is
// standing in it, and spells in flight are integrated in closed form.
const FOG_FRAG = /* glsl */`
  precision highp float;
  precision highp sampler3D;
  precision highp sampler2DShadow;
  varying vec2 vUv;
  uniform sampler2D tDepth;
  uniform sampler2DShadow uLvMoonMap;
  uniform mat4 uInvVP, uLvMoonM;
  uniform vec3 uEye, uLvMoon, uLvMoonC;
  uniform sampler3D uLvA, uLvB, uLvC, uNoise;
  uniform vec3 uLvMin, uLvInv, uLvTorch;
  uniform float uLvTime, uLvBeam, uDensity;
  uniform vec4 uGain;   // ambient, torch, moon, window beams
  uniform vec4 uLvRigP[ ${RIG_SIZE} ];
  uniform vec3 uLvRigC[ ${RIG_SIZE} ];
  ${BEAM_GLSL}

  void main() {
    float z = texture2D( tDepth, vUv ).r;
    vec4 w = uInvVP * vec4( vUv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0 );
    vec3 ray = w.xyz / w.w - uEye;
    float D = length( ray );
    ray /= D;
    D = min( D, 80.0 );

    // Every texel of a 4x4 block starts its march at a different sixteenth of a
    // step; the blur that follows is a 4x4 box, which adds them back up exactly.
    ivec2 bp = ivec2( gl_FragCoord.xy ) & 3;
    int bi = bp.x ^ bp.y;
    float j = ( float( ( ( bi & 1 ) << 3 ) | ( ( bp.y & 1 ) << 2 ) | ( bi & 2 ) | ( ( bp.y >> 1 ) & 1 ) ) + 0.5 ) / 16.0;
    float g = 0.25, mu = dot( ray, uLvMoon );
    float phase = ( 1.0 - g * g ) / ( 12.566 * pow( 1.0 + g * g - 2.0 * g * mu, 1.5 ) );

    vec3 S = vec3( 0.0 );
    float T = 1.0;
    for ( int i = 0; i < STEPS; i ++ ) {
      float f = ( float( i ) + j ) / float( STEPS );
      // steps bunch up near the eye, where a metre covers more of the screen
      float t = D * f * ( 0.4 + 0.6 * f );
      float dt = D * ( 0.4 + 1.2 * f ) / float( STEPS );
      vec3 p = uEye + ray * t;
      vec3 uvw = ( p - uLvMin ) * uLvInv;

      float n = textureLod( uNoise, p * vec3( 0.052, 0.085, 0.052 ) + vec3( uLvTime * 0.011, -uLvTime * 0.008, uLvTime * 0.007 ), 0.0 ).r;
      float low = exp( - max( p.y, 0.0 ) * 0.75 );
      float dens = 0.0025 + 0.0070 * n * n + low * n * n * 0.060 + smoothstep( 0.0, -3.5, p.y ) * 0.03 * n;
      dens *= uDensity * smoothstep( 29.0, 25.0, p.y );   // clear night over the roof

      vec4 a = textureLod( uLvA, uvw, 0.0 );
      vec3 L = a.rgb * uGain.x + uLvTorch * textureLod( uLvB, uvw, 0.0 ).w * uGain.y;
      if ( a.a > 0.002 ) L += uLvMoonC * ( phase * uGain.z * textureLod( uLvMoonMap, ( uLvMoonM * vec4( p, 1.0 ) ).xyz - vec3( 0.0, 0.0, 0.0015 ), 0.0 ) );
      float bv = textureLod( uLvC, uvw, 0.0 ).w;
      if ( bv > 0.02 ) {
        vec4 b = lvBeam( p );
        if ( b.z > 0.0 ) {
          float edge = smoothstep( 0.0, 0.16, b.x ) * smoothstep( 1.0, 0.84, b.x ) * smoothstep( 0.0, 0.05, b.y ) * smoothstep( 1.0, 0.86, b.y );
          L += lvGlassTint( b.y ) * uLvBeam * bv * edge * uGain.w * exp( - b.z * 0.05 );
        }
      }
      float Ti = exp( - dens * dt );
      S += T * L * ( 1.0 - Ti );
      T *= Ti;
    }

    // light in flight: the inverse-square integral along a ray has an exact
    // answer, so a fireball lights the air around it for a couple of arctangents
    // (not the mage's own: that one is there to light the mage, not to be seen)
    for ( int i = 0; i < ${RIG_SIZE - 1}; i ++ ) {
      float R2 = uLvRigP[ i ].w;
      if ( R2 <= 0.0 ) continue;
      vec3 q = uEye - uLvRigP[ i ].xyz;
      float b = dot( q, ray );
      float h2 = max( dot( q, q ) - b * b, 0.03 );
      if ( h2 >= R2 ) continue;
      float h = sqrt( h2 ), fade = 1.0 - sqrt( h2 / R2 );
      S += uLvRigC[ i ] * ( ( atan( ( D + b ) / h ) - atan( b / h ) ) / h ) * fade * fade * 0.0032 * uDensity;
    }
    gl_FragColor = vec4( S, T );
  }
`;

// Undo the dither: a 4x4 box, holding on to depth so that the haze behind a
// column does not bleed across its edge.
const FOG_BLUR_FRAG = /* glsl */`
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D tFog, tDepth;
  uniform vec2 uFogPx, uNearFar;
  float dist( vec2 uv ) {
    float z = texture2D( tDepth, uv ).r * 2.0 - 1.0;
    return 2.0 * uNearFar.x * uNearFar.y / ( uNearFar.y + uNearFar.x - z * ( uNearFar.y - uNearFar.x ) );
  }
  void main() {
    float d0 = dist( vUv );
    vec4 sum = vec4( 0.0 ); float wsum = 0.0;
    for ( int y = -1; y <= 2; y ++ ) for ( int x = -1; x <= 2; x ++ ) {
      vec2 uv = vUv + vec2( float( x ), float( y ) ) * uFogPx;
      float w = 1.0 / ( 0.03 + abs( dist( uv ) - d0 ) / d0 );
      sum += texture2D( tFog, uv ) * w; wsum += w;
    }
    gl_FragColor = sum / wsum;
  }
`;

// ------------------------------------------------------------------ bloom ---

// Thirteen-tap downsample (Jimenez): wide enough that a one-pixel ember does
// not flicker as it crosses from one low-resolution texel to the next.
const DOWN_FRAG = /* glsl */`
  varying vec2 vUv;
  uniform sampler2D tSrc;
  uniform vec2 uPx;
  uniform float uFirst;
  vec3 s( float x, float y ) { return texture2D( tSrc, vUv + vec2( x, y ) * uPx ).rgb; }
  // weigh a group of taps by its own brightness, so a single hot pixel cannot
  // drag the whole kernel up with it and shimmer
  vec4 k( vec3 c ) { float w = 1.0 / ( 1.0 + max( c.r, max( c.g, c.b ) ) ); return vec4( c * w, w ); }
  void main() {
    vec3 a = s( -2.0, 2.0 ), b = s( 0.0, 2.0 ), c = s( 2.0, 2.0 );
    vec3 d = s( -2.0, 0.0 ), e = s( 0.0, 0.0 ), f = s( 2.0, 0.0 );
    vec3 g = s( -2.0, -2.0 ), h = s( 0.0, -2.0 ), i = s( 2.0, -2.0 );
    vec3 m = ( s( -1.0, 1.0 ) + s( 1.0, 1.0 ) + s( -1.0, -1.0 ) + s( 1.0, -1.0 ) ) * 0.25;
    vec3 o;
    if ( uFirst > 0.5 ) {
      vec4 q = k( m ) * 0.5 + ( k( ( a + b + d + e ) * 0.25 ) + k( ( b + c + e + f ) * 0.25 ) + k( ( d + e + g + h ) * 0.25 ) + k( ( e + f + h + i ) * 0.25 ) ) * 0.125;
      o = min( q.rgb / q.a, vec3( 24.0 ) );
      // soft knee: nothing pops as it crosses the threshold
      float l = max( o.r, max( o.g, o.b ) );
      float t = clamp( ( l - 0.55 ) / 0.9, 0.0, 1.0 );
      o *= t * t * ( 3.0 - 2.0 * t );
    } else {
      o = m * 0.5 + ( ( a + b + d + e ) + ( b + c + e + f ) + ( d + e + g + h ) + ( e + f + h + i ) ) * 0.03125;
    }
    gl_FragColor = vec4( o, 1.0 );
  }
`;

const UP_FRAG = /* glsl */`
  varying vec2 vUv;
  uniform sampler2D tSrc;
  uniform vec2 uPx;
  uniform float uGain;
  vec3 s( float x, float y ) { return texture2D( tSrc, vUv + vec2( x, y ) * uPx ).rgb; }
  void main() {
    vec3 o = s( 0.0, 0.0 ) * 4.0;
    o += ( s( -1.0, 0.0 ) + s( 1.0, 0.0 ) + s( 0.0, -1.0 ) + s( 0.0, 1.0 ) ) * 2.0;
    o += s( -1.0, -1.0 ) + s( 1.0, -1.0 ) + s( -1.0, 1.0 ) + s( 1.0, 1.0 );
    gl_FragColor = vec4( o * ( uGain / 16.0 ), 1.0 );
  }
`;

// -------------------------------------------------------------- composite ---

const COMPOSITE_FRAG = /* glsl */`
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D tScene, tFog, tDepth, tBloom;
  uniform vec2 uFogPx, uNearFar;
  uniform float uBloom, uExposure, uAberration, uVignette, uSaturation;
  uniform vec3 uTint;

  float dist( vec2 uv ) {
    float z = texture2D( tDepth, uv ).r * 2.0 - 1.0;
    return 2.0 * uNearFar.x * uNearFar.y / ( uNearFar.y + uNearFar.x - z * ( uNearFar.y - uNearFar.x ) );
  }

  // The fog is a quarter the size of the frame, so a plain bilinear fetch would
  // smear the wall's haze over the edge of the mage in front of it. Each of the
  // four nearest texels only counts as far as it is looking at the same depth.
  vec4 fogAt( vec2 uv ) {
    float d0 = dist( uv );
    vec2 g = uv / uFogPx - 0.5, f = fract( g ), b = ( floor( g ) + 0.5 ) * uFogPx;
    vec4 sum = vec4( 0.0 ); float wsum = 1e-4;
    for ( int i = 0; i < 4; i ++ ) {
      vec2 o = vec2( float( i - ( i / 2 ) * 2 ), float( i / 2 ) );
      vec2 q = b + o * uFogPx;
      float w = mix( 1.0 - f.x, f.x, o.x ) * mix( 1.0 - f.y, f.y, o.y ) + 0.02;
      w /= 0.04 + abs( dist( q ) - d0 ) / d0;
      sum += texture2D( tFog, q ) * w; wsum += w;
    }
    return sum / wsum;
  }

  // Uchimura's curve: a toe that keeps the shadows open, a straight middle, and
  // a shoulder that lets fire go to white through yellow rather than clip.
  vec3 curve( vec3 x ) {
    const float P = 1.0, a = 1.0, m = 0.20, l = 0.38, c = 1.30;
    const float l0 = ( ( P - m ) * l ) / a, S0 = m + l0, S1 = m + a * l0, C2 = ( a * P ) / ( P - S1 );
    vec3 w0 = 1.0 - smoothstep( 0.0, m, x ), w2 = step( m + l0, x ), w1 = 1.0 - w0 - w2;
    vec3 T = m * pow( max( x, 1e-5 ) / m, vec3( c ) );
    vec3 S = P - ( P - S1 ) * exp( - C2 * ( x - S0 ) / P );
    vec3 L = m + a * ( x - m );
    return T * w0 + L * w1 + S * w2;
  }

  void main() {
    vec2 c = vUv - 0.5;
    float r2 = dot( c, c );
    vec3 col = texture2D( tScene, vUv ).rgb;
    // the lens only splits when something hits it
    if ( uAberration > 0.001 ) {
      vec2 o = c * ( 0.012 + r2 * 0.05 ) * uAberration;
      col.r = texture2D( tScene, vUv - o ).r;
      col.b = texture2D( tScene, vUv + o ).b;
    }
    vec4 fog = fogAt( vUv );
    col = col * fog.a + fog.rgb;
    col += texture2D( tBloom, vUv ).rgb * uBloom;
    col *= uExposure * uTint;

    // very hot colours walk toward white before the curve, the way film does
    float pk = max( col.r, max( col.g, col.b ) );
    col = mix( col, vec3( pk ), smoothstep( 1.6, 14.0, pk ) * 0.55 );
    col = curve( col );

    float l = dot( col, vec3( 0.2126, 0.7152, 0.0722 ) );
    col = mix( vec3( l ), col, uSaturation );
    // cold in the shadows, a breath of warmth in the lights
    col += vec3( -0.006, -0.001, 0.013 ) * ( 1.0 - smoothstep( 0.0, 0.35, l ) ) * smoothstep( 0.0, 0.03, l );
    col *= mix( vec3( 1.0 ), vec3( 1.03, 1.0, 0.95 ), smoothstep( 0.35, 1.0, l ) );
    col *= mix( 1.0, smoothstep( 1.25, 0.1, r2 * 1.7 ), uVignette );

    col = clamp( col, 0.0, 1.0 );
    col = mix( col * 12.92, 1.055 * pow( max( col, 1e-5 ), vec3( 1.0 / 2.4 ) ) - 0.055, step( 0.0031308, col ) );
    gl_FragColor = vec4( col, dot( col, vec3( 0.299, 0.587, 0.114 ) ) );
  }
`;

// FXAA 3.11, quality path. The stack before this had no anti-aliasing at all:
// MSAA was too dear and every stair edge in the hall crawled.
const FXAA_FRAG = /* glsl */`
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D tDiffuse;
  uniform vec2 uPx;
  uniform float uTime, uGrain;
  float L( vec2 p ) { return textureLod( tDiffuse, p, 0.0 ).a; }
  float hash( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * 0.1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
  void main() {
    vec4 m = textureLod( tDiffuse, vUv, 0.0 );
    float lM = m.a;
    float lN = L( vUv + vec2( 0.0, uPx.y ) ), lS = L( vUv - vec2( 0.0, uPx.y ) );
    float lE = L( vUv + vec2( uPx.x, 0.0 ) ), lW = L( vUv - vec2( uPx.x, 0.0 ) );
    float lo = min( lM, min( min( lN, lS ), min( lE, lW ) ) ), hi = max( lM, max( max( lN, lS ), max( lE, lW ) ) );
    float rg = hi - lo;
    vec3 col = m.rgb;
    if ( rg > max( 0.035, hi * 0.125 ) ) {
      float a1 = L( vUv + vec2( -uPx.x, uPx.y ) ), a2 = L( vUv + uPx ), a3 = L( vUv - uPx ), a4 = L( vUv + vec2( uPx.x, -uPx.y ) );
      float eh = abs( a1 + a2 - 2.0 * lN ) + 2.0 * abs( lW + lE - 2.0 * lM ) + abs( a3 + a4 - 2.0 * lS );
      float ev = abs( a1 + a3 - 2.0 * lW ) + 2.0 * abs( lN + lS - 2.0 * lM ) + abs( a2 + a4 - 2.0 * lE );
      bool hz = eh >= ev;
      float l1 = hz ? lS : lW, l2 = hz ? lN : lE;
      float g1 = abs( l1 - lM ), g2 = abs( l2 - lM );
      float st = hz ? uPx.y : uPx.x, avg, gs = 0.25 * max( g1, g2 );
      if ( g1 >= g2 ) { st = -st; avg = 0.5 * ( l1 + lM ); } else avg = 0.5 * ( l2 + lM );
      vec2 uv = vUv + ( hz ? vec2( 0.0, st * 0.5 ) : vec2( st * 0.5, 0.0 ) );
      vec2 of = hz ? vec2( uPx.x, 0.0 ) : vec2( 0.0, uPx.y );
      vec2 a = uv - of, b = uv + of;
      float ea = L( a ) - avg, eb = L( b ) - avg;
      bool da = abs( ea ) >= gs, db = abs( eb ) >= gs;
      for ( int i = 0; i < 6; i ++ ) {
        if ( da && db ) break;
        float q = i < 2 ? 1.5 : i < 4 ? 2.0 : 4.0;
        if ( !da ) { a -= of * q; ea = L( a ) - avg; da = abs( ea ) >= gs; }
        if ( !db ) { b += of * q; eb = L( b ) - avg; db = abs( eb ) >= gs; }
      }
      float xa = hz ? vUv.x - a.x : vUv.y - a.y, xb = hz ? b.x - vUv.x : b.y - vUv.y;
      float po = 0.5 - min( xa, xb ) / ( xa + xb );
      float fo = ( ( ( xa < xb ? ea : eb ) < 0.0 ) != ( lM < avg ) ) ? po : 0.0;
      float sp = clamp( abs( ( 2.0 * ( lN + lS + lE + lW ) + a1 + a2 + a3 + a4 ) / 12.0 - lM ) / rg, 0.0, 1.0 );
      sp = ( 3.0 - 2.0 * sp ) * sp * sp;
      fo = max( fo, sp * sp * 0.6 );
      col = textureLod( tDiffuse, vUv + ( hz ? vec2( 0.0, fo * st ) : vec2( fo * st, 0.0 ) ), 0.0 ).rgb;
    }
    // after the AA, or the AA would treat it as edges. Doubles as the dither
    // that keeps slow fog gradients from banding.
    col += ( hash( gl_FragCoord.xy + fract( uTime ) * 311.7 ) - 0.5 ) * uGrain * ( 1.15 - lM );
    gl_FragColor = vec4( col, 1.0 );
  }
`;

// ------------------------------------------------------------------ stack ---

const pass = (fragmentShader, uniforms, extra = {}) => new THREE.ShaderMaterial({
  vertexShader: VERT, fragmentShader, uniforms,
  depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending, ...extra,
});

export class PostFX {
  constructor(renderer, scene, camera, quality = 'medium') {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.enabled = true;
    this.quality = QUALITY_PRESETS[quality] ? quality : 'medium';
    this.exposure = 1.4;
    this.density = 1;
    this.gain = new THREE.Vector4(0.62, 0.055, 3.4, 0.42);
    this._time = 0;
    this._punch = 0;
    this._shock = 0;
    this._lights = [];
    this._moon = null;
    const s = renderer.getSize(new THREE.Vector2());
    this._w = s.x || window.innerWidth || 1280;
    this._h = s.y || window.innerHeight || 720;

    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this._quad = new FullScreenQuad(null);
    this._noise = noiseVolume();
    this._build();
  }

  get preset() { return QUALITY_PRESETS[this.quality] ?? QUALITY_PRESETS.medium; }

  // What moves and gives light: the moon (for its shadow map) and the rig. The
  // stone and the fog both read them from the shared uniforms, refreshed here
  // because this is the one place that runs exactly once per drawn frame.
  attachLights(moon, rig, player) {
    this._moon = moon;
    this._lights = rig;
    this._player = player;
  }

  _build() {
    this.dispose();
    const p = this.preset, w = this._w, h = this._h;
    const pr = targetPixelRatio(this.quality, w, h);
    this._appliedPr = pr;
    // Resizing the canvas waits for everything the GPU still has queued — at
    // load that is the whole light bake — so leave it be when it already fits.
    const now = this.renderer.getSize(new THREE.Vector2());
    if (this.renderer.getPixelRatio() !== pr) this.renderer.setPixelRatio(pr);
    if (now.x !== w || now.y !== h) this.renderer.setSize(w, h, false);
    const W = this._W = Math.max(1, Math.floor(w * pr)), H = this._H = Math.max(1, Math.floor(h * pr));

    const hdr = { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false };
    this.rtScene = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(W, H) });
    this.rtScene.depthTexture.minFilter = this.rtScene.depthTexture.magFilter = THREE.NearestFilter;
    this.rtLdr = new THREE.WebGLRenderTarget(W, H, { depthBuffer: false });
    this.rtFog = new THREE.WebGLRenderTarget(
      Math.max(1, Math.ceil(W * p.fogScale)), Math.max(1, Math.ceil(H * p.fogScale)),
      { ...hdr, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter },
    );
    this.rtFogB = this.rtFog.clone();
    this.rtBloom = [];
    for (let i = 0, bw = W, bh = H; i < BLOOM_LEVELS; i++) {
      bw = Math.max(2, Math.round(bw / 2)); bh = Math.max(2, Math.round(bh / 2));
      this.rtBloom.push(new THREE.WebGLRenderTarget(bw, bh, hdr));
    }

    this.mFog = pass(FOG_FRAG, {
      ...worldLight,
      tDepth: { value: this.rtScene.depthTexture }, uNoise: { value: this._noise },
      uInvVP: { value: new THREE.Matrix4() }, uEye: { value: new THREE.Vector3() },
      uDensity: { value: 1 }, uGain: { value: this.gain },
    }, { defines: { STEPS: p.fogSteps } });
    const fogPx = new THREE.Vector2(1 / this.rtFog.width, 1 / this.rtFog.height);
    const nearFar = new THREE.Vector2(this.camera.near, this.camera.far);
    this.mFogBlur = pass(FOG_BLUR_FRAG, {
      tFog: { value: this.rtFog.texture }, tDepth: { value: this.rtScene.depthTexture },
      uFogPx: { value: fogPx }, uNearFar: { value: nearFar },
    });
    this.mDown = pass(DOWN_FRAG, { tSrc: { value: null }, uPx: { value: new THREE.Vector2() }, uFirst: { value: 0 } });
    this.mUp = pass(UP_FRAG, { tSrc: { value: null }, uPx: { value: new THREE.Vector2() }, uGain: { value: 1 } }, {
      transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    });
    this.mComposite = pass(COMPOSITE_FRAG, {
      tScene: { value: this.rtScene.texture }, tFog: { value: this.rtFogB.texture },
      tDepth: { value: this.rtScene.depthTexture }, tBloom: { value: this.rtBloom[0].texture },
      uFogPx: { value: fogPx }, uNearFar: { value: nearFar },
      uBloom: { value: p.bloom }, uExposure: { value: 1 }, uAberration: { value: 0 },
      uVignette: { value: 0.85 }, uSaturation: { value: 1.06 }, uTint: { value: new THREE.Color(1, 1, 1) },
    });
    this.mFxaa = pass(FXAA_FRAG, {
      tDiffuse: { value: this.rtLdr.texture }, uPx: { value: new THREE.Vector2(1 / W, 1 / H) },
      uTime: { value: 0 }, uGrain: { value: p.grain },
    });
  }

  setQuality(q) {
    if (!QUALITY_PRESETS[q] || q === this.quality) return;
    this.quality = q;
    this._build();
  }

  setSize(w, h) {
    if (!w || !h || (w === this._w && h === this._h && targetPixelRatio(this.quality, w, h) === this._appliedPr)) return;
    this._w = w;
    this._h = h;
    this._build();
  }

  // Momentary bloom kick — used when something big detonates, so the flash
  // blows out the whole frame for an instant instead of just the sprite.
  punch(amount = 0.5, decay = 2.6) {
    this._punch = Math.min(2, this._punch + amount);
    this._punchDecay = decay;
    this.shock(amount * 0.8);
  }

  // The lens coming apart for a moment: a blow landing, on either side.
  shock(amount = 0.5) { this._shock = Math.min(1.4, this._shock + amount); }

  _draw(material, target) {
    this._quad.material = material;
    this.renderer.setRenderTarget(target);
    this._quad.render(this.renderer);
  }

  render(dt) {
    const r = this.renderer;
    this._time += dt;
    this._punch = Math.max(0, this._punch - dt * (this._punchDecay ?? 2.6));
    this._shock = Math.max(0, this._shock - dt * 3.4);

    updateWorldLight(this._time, this._moon, this._lights, this._player?.modelRoot.visible ? this._player.pos : null);

    r.setRenderTarget(this.enabled ? this.rtScene : null);
    r.autoClear = true;
    r.render(this.scene, this.camera);
    if (!this.enabled) return;

    // every pass below covers its whole target, so nothing needs clearing
    r.autoClear = false;
    const f = this.mFog.uniforms, cam = this.camera;
    f.uInvVP.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).invert();
    f.uEye.value.setFromMatrixPosition(cam.matrixWorld);
    f.uDensity.value = this.density;
    this._draw(this.mFog, this.rtFog);
    this._draw(this.mFogBlur, this.rtFogB);

    const d = this.mDown.uniforms, b = this.rtBloom;
    for (let i = 0; i < b.length; i++) {
      const src = i ? b[i - 1] : this.rtScene;
      d.tSrc.value = src.texture;
      d.uPx.value.set(1 / src.width, 1 / src.height);
      d.uFirst.value = i ? 0 : 1;
      this._draw(this.mDown, b[i]);
    }
    const up = this.mUp.uniforms;
    for (let i = b.length - 1; i > 0; i--) {
      up.tSrc.value = b[i].texture;
      up.uPx.value.set(1 / b[i].width, 1 / b[i].height);
      up.uGain.value = 0.82;
      this._draw(this.mUp, b[i - 1]);
    }

    const c = this.mComposite.uniforms;
    c.uBloom.value = (this.preset.bloom + this._punch * 1.4) * 0.16;
    c.uExposure.value = this.exposure;
    c.uAberration.value = this._shock;
    this._draw(this.mComposite, this.rtLdr);

    this.mFxaa.uniforms.uTime.value = this._time;
    this._draw(this.mFxaa, null);
    r.autoClear = true;
  }

  dispose() {
    if (!this.rtScene) return;
    this.rtScene.depthTexture.dispose();
    for (const t of [this.rtScene, this.rtLdr, this.rtFog, this.rtFogB, ...this.rtBloom]) t.dispose();
    for (const m of [this.mFog, this.mFogBlur, this.mDown, this.mUp, this.mComposite, this.mFxaa]) m.dispose();
    this.rtScene = null;
  }
}

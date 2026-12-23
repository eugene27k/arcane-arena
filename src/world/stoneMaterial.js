import * as THREE from 'three';
import { LIGHT_GLSL, worldLight } from './lightVolume.js';
import { WINDOW } from './arenaLayout.js';
import { getWeathering } from '../fx/surfaces.js';

// The one material the hall is made of, and the most expensive thing on screen:
// nine pixels in ten are stone. So it is written out by hand rather than bolted
// on to MeshStandardMaterial. The hall never moves, which means everything can
// happen in world space with no matrices to go back and forth through; it is
// never metal, which means one cheap specular term; and its light is mostly
// baked, which means the two or three lights left can be paid for properly.
//
// What that buys is what a tiled texture cannot do on its own: rainwater lying
// in the joints and reflecting the windows, soot and moss spread over metres of
// wall, the mage's shadow falling away from the torches, and stone that glows
// where the floor has cracked open over the abyss.

const f1 = (n) => n.toFixed(3);

// Steps of shadow per moving light, and of reflection on wet stone. Zero takes
// the code out, not just the work.
const DETAIL = {
  low: { LV_SHADOW_STEPS: 0, MIRROR_STEPS: 0, MOON_TAPS: 1 },
  medium: { LV_SHADOW_STEPS: 5, MIRROR_STEPS: 8, MOON_TAPS: 5 },
  high: { LV_SHADOW_STEPS: 14, MIRROR_STEPS: 24, MOON_TAPS: 9 },
};

const shared = {
  uWeather: { value: null },
  // the breaches in the floor, as centre xz + half size xz
  uBreach: { value: [new THREE.Vector4(0, 0, -99, -99), new THREE.Vector4(0, 0, -99, -99)] },
};

export function setBreaches(rects) {
  rects.slice(0, 2).forEach((r, i) => shared.uBreach.value[i].set(
    (r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2, (r.x1 - r.x0) / 2, (r.z1 - r.z0) / 2,
  ));
}

const VERT = /* glsl */`
  attribute vec3 color;
  varying vec3 vPos, vNor, vTint;
  varying vec2 vSt;
  void main() {
    vPos = position; vNor = normal; vTint = color; vSt = uv;
    gl_Position = projectionMatrix * viewMatrix * vec4( position, 1.0 );
  }
`;

const FRAG = /* glsl */`
  #define PI 3.141592653589793
  varying vec3 vPos, vNor, vTint;
  varying vec2 vSt;
  uniform sampler2D tColor, tNormal, uWeather;
  uniform float uRelief, uGloss;
  uniform vec4 uBreach[ 2 ];
  uniform vec4 uLvRigP[ 5 ];
  uniform vec3 uLvRigC[ 5 ];
  uniform float uLvRigS[ 5 ];
  uniform vec4 uLvBody[ 2 ];
  uniform vec3 uLvFlame[ 8 ];
  uniform vec3 uLvMoon, uLvMoonC;
  uniform mat4 uLvMoonM;
  uniform float uLvMoonPx;
  uniform highp sampler2DShadow uLvMoonMap;
  ${LIGHT_GLSL}

  // Diffuse and specular are summed separately and only meet the stone's own
  // colour once, at the end. The highlight is GGX with its geometry and Fresnel
  // terms folded into one divide (Zioma, Optimizing PBR for Mobile).
  vec3 gN, gV, gD = vec3( 0.0 ), gS = vec3( 0.0 );
  float gA2, gK;
  void light( vec3 l, vec3 c ) {
    float nl = dot( gN, l );
    if ( nl <= 0.0 ) return;
    vec3 h = normalize( l + gV );
    float nh = max( dot( gN, h ), 0.0 ), lh = max( dot( l, h ), 0.316 );
    float d = nh * nh * ( gA2 - 1.0 ) + 1.0;
    c *= nl;
    gD += c;
    gS += c * ( gA2 / ( d * d * lh * lh * gK ) );
  }

  // Rain through the broken roof: one drop per cell, each on its own clock.
  vec2 ripple( vec2 p ) {
    vec2 c = floor( p ), f = fract( p ) - 0.5;
    float h = fract( sin( dot( c, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
    float t = fract( uLvTime * 0.85 + h * 7.0 );
    vec2 d = f - ( vec2( h, fract( h * 57.0 ) ) - 0.5 ) * 0.4;
    float r = length( d ) + 1e-4;
    return d / r * sin( ( r - t * 0.5 ) * 46.0 ) * smoothstep( 0.075, 0.0, abs( r - t * 0.5 ) ) * ( 1.0 - t );
  }

  #if MIRROR_STEPS > 0
  // a flame has no surface to hit: how near does the ray pass it?
  float glint( vec3 o, vec3 d, float t ) {
    vec3 k = o - d * clamp( dot( o, d ), 0.0, t ); k.y *= 0.55;
    float g = 1.0 / ( 1.0 + dot( k, k ) * 22.0 );
    return g * g * g;
  }

  // What a wet flagstone sees. The reflected ray walks the same distance field
  // the shadows use and asks the baked light what it landed on, so a puddle
  // shows the windows, the torches and the lit wall behind you — including the
  // parts of the hall that are nowhere on screen.
  vec3 mirror( vec3 p, vec3 d, float rough, vec3 torch ) {
    // where the ray leaves the hall if nothing stands in its way: the walls are
    // flat, and hitting them exactly is what keeps a reflected window sharp
    vec2 w = ( sign( d.xz ) * 26.9 - p.xz ) / ( d.xz + sign( d.xz ) * 1e-4 + 1e-5 );
    float end = min( min( w.x, w.y ), ( 26.6 - p.y ) / max( d.y, 0.01 ) );
    // The nearest thing to a ray leaving the floor is the floor. Stand a hand's
    // breadth off it first, or every step taken is a short one.
    float t = min( 0.3 / max( d.y, 0.08 ), end * 0.5 );
    // A near miss is half a hit: how near, against how blurred the reflection is
    // by that range, is what keeps the edge of a column from tearing.
    bool hit = false;
    float miss = 1.0, at = 0.0, blur = 0.045 + rough * 0.25;
    for ( int i = 0; i < MIRROR_STEPS; i ++ ) {
      float h = textureLod( uLvSdf, ( p + d * t - uLvMin ) * uLvInv, 0.0 ).r;
      if ( h < 0.10 ) { hit = true; break; }
      float m = ( h - 0.10 ) / ( 0.06 + t * blur );
      if ( m < miss ) { miss = m; at = t; }
      t += max( h * 1.3, 0.42 );
      if ( t >= end ) break;
    }
    if ( ! hit ) t = end;
    vec3 q = p + d * t, L;
    if ( q.y > 26.0 ) {
      float m = max( dot( d, uLvMoon ), 0.0 );
      L = vec3( 0.05, 0.08, 0.17 ) + vec3( 0.55, 0.68, 1.0 ) * ( 5.0 * smoothstep( 0.9955, 0.9985, m ) + 0.35 * pow( m, 24.0 ) );
    } else {
      vec3 uvw = ( q - d * 0.5 - uLvMin ) * uLvInv;
      L = textureLod( uLvA, uvw, 0.0 ).rgb * 0.30 + torch * ( textureLod( uLvB, uvw, 0.0 ).w * 0.045 );
      vec2 e = abs( q.x ) > abs( q.z ) ? q.zy : q.xy;
      if ( max( abs( q.x ), abs( q.z ) ) > 25.8 ) {
        e.x -= clamp( floor( e.x / ${f1(WINDOW.pitch)} + 0.5 ), -1.0, 1.0 ) * ${f1(WINDOW.pitch)};
        vec2 g = vec2( e.x / ${f1(WINDOW.width)} + 0.5, ( e.y - ${f1(WINDOW.sill)} ) / ${f1(WINDOW.height)} );
        vec2 s = smoothstep( vec2( 0.0 ), vec2( 0.03 ), g ) * smoothstep( vec2( 1.0 ), vec2( 0.97 ), g );
        L += textureLod( uLvGlass, g, clamp( log2( 1.0 + t * rough * 9.0 ), 0.0, 5.0 ) ).rgb * s.x * s.y * 1.7;
      }
    }
    if ( ! hit && miss < 1.0 ) {
      vec3 uvw = ( p + d * at - uLvMin ) * uLvInv;
      L = mix( textureLod( uLvA, uvw, 0.0 ).rgb * 0.30 + torch * ( textureLod( uLvB, uvw, 0.0 ).w * 0.045 ), L, smoothstep( 0.0, 1.0, miss ) );
    }
    float fire = 0.0;
    #pragma unroll_loop_start
    for ( int i = 0; i < 8; i ++ ) { fire += glint( uLvFlame[ i ] - p, d, t ); }
    #pragma unroll_loop_end
    L += torch * ( 0.30 * fire );
    #pragma unroll_loop_start
    for ( int i = 0; i < 5; i ++ ) {
      if ( uLvRigP[ i ].w > 0.0 ) {
        vec3 o = uLvRigP[ i ].xyz - p;
        vec3 k = o - d * clamp( dot( o, d ), 0.0, t );
        float g = 1.0 / ( 1.0 + dot( k, k ) * 9.0 );
        L += uLvRigC[ i ] * ( 0.12 * g * g * g );
      }
    }
    #pragma unroll_loop_end
    return L;
  }
  #endif

  void main() {
    vec4 tA = texture2D( tColor, vSt );
    vec4 tN = texture2D( tNormal, vSt );
    vec3 G = normalize( vNor ), aG = abs( G );
    vec3 view = cameraPosition - vPos;
    gV = normalize( view );
    bool isFloor = G.y > 0.7;
    vec4 W = texture2D( uWeather, ( isFloor ? vPos.xz : vec2( vPos.x + vPos.z, vPos.y * 0.6 ) ) / 23.0 );

    // ---- the surface ----
    vec3 albedo = vTint * tA.rgb;
    float rough = tN.b * uGloss, wet = 0.0;
    // soot and grime, then moss climbing out of the joints near the ground
    albedo *= 1.0 - 0.5 * smoothstep( 0.40, 0.85, W.g * 0.8 + W.a * 0.2 );
    float moss = smoothstep( 0.62, 0.82, W.b + ( 0.5 - tA.a ) * 0.4 ) * smoothstep( 13.0, 0.0, vPos.y ) * ( isFloor ? 0.4 : 0.72 );
    albedo = mix( albedo, vec3( 0.040, 0.056, 0.020 ) * ( 0.5 + W.a ), moss );

    vec3 m;
    m.xy = ( tN.xy * 2.0 - 1.0 ) * uRelief;
    if ( isFloor ) {
      // water finds the joints and the worn hollows first, and lies deepest
      // where the roof is open to the rain
      float open = 1.0 - smoothstep( 6.5, 11.0, max( abs( vPos.x ), abs( vPos.z ) ) );
      float lie = W.r * 0.8 + W.a * 0.1 + ( 0.60 - tA.a ) * 0.7 + open * 0.10;
      wet = smoothstep( 0.44, 0.62, lie ) * ( vPos.y < 0.8 ? 1.0 : 0.35 );
      rough = mix( rough * 0.78, 0.06, wet );
      albedo *= 1.0 - 0.5 * wet;
      m.xy *= 1.0 - 0.95 * wet;
      #if MIRROR_STEPS > 0
        if ( wet > 0.2 && open > 0.6 && abs( vPos.x ) > 1.6 ) {
          m.xy += ( ripple( vPos.xz * 1.7 ) + ripple( vPos.zx * 1.1 + 5.3 ) ) * 0.16 * wet;
        }
      #endif
    }
    // Textures are projected along the world axes, so the tangent frame is known
    // outright and does not have to be recovered from derivatives.
    m.z = sqrt( max( 1.0 - dot( m.xy, m.xy ), 0.05 ) );
    vec3 T, B;
    if ( aG.y >= max( aG.x, aG.z ) ) { T = vec3( 1.0, 0.0, 0.0 ); B = vec3( 0.0, 0.0, 1.0 ); }
    else { T = aG.x >= aG.z ? vec3( 0.0, 0.0, 1.0 ) : vec3( 1.0, 0.0, 0.0 ); B = vec3( 0.0, 1.0, 0.0 ); }
    gN = normalize( T * m.x + B * m.y + G * m.z );

    // A puddle is all but a mirror, and a point source in a mirror is one white
    // hot pixel: direct highlights are kept wide, reflections are traced.
    float hr = max( rough, 0.24 ), a = hr * hr;
    gA2 = a * a; gK = a * 4.0 + 2.0;

    // ---- the light ----
    vec3 uvw = ( vPos + G * 0.42 - uLvMin ) * uLvInv;
    vec4 vA = textureLod( uLvA, uvw, 0.0 ), vB = textureLod( uLvB, uvw, 0.0 ), vC = textureLod( uLvC, uvw, 0.0 );
    // how close is other stone, a stride out from here: corners go dark
    float nook = clamp( textureLod( uLvSdf, ( vPos + G * 0.85 - uLvMin ) * uLvInv, 0.0 ).r / 0.85, 0.0, 1.0 );
    float ao = tN.a * ( 0.22 + 0.78 * nook * ( 2.0 - nook ) );
    vec3 torch = uLvTorch * lvFlicker( vPos );
    float bl = length( vB.xyz );
    vec3 bd = vB.xyz / max( bl, 1e-4 );

    // The mage, as two spheres: what they hide of the hall darkens the floor
    // under them, and what they hide of the torches falls behind as a shadow.
    // The baked light cannot know they exist.
    float occ = 1.0, key = 1.0;
    vec3 near = uLvBody[ 1 ].xyz - vPos;
    if ( dot( near, near ) < 30.0 ) {
      #pragma unroll_loop_start
      for ( int i = 0; i < 2; i ++ ) {
        {
          vec3 o = uLvBody[ i ].xyz - vPos;
          float id = inversesqrt( dot( o, o ) );
          float s = min( uLvBody[ i ].w * id, 1.0 );
          vec3 u = o * id;
          occ *= 1.0 - s * s * clamp( 0.4 + 0.6 * dot( u, G ), 0.0, 1.0 ) * 0.9;
          float cone = sqrt( 1.0 - s * s );
          key *= 1.0 - smoothstep( cone - 0.09, cone + 0.03, dot( u, bd ) ) * min( s * s * 8.0, 0.8 );
        }
      }
      #pragma unroll_loop_end
    }

    light( bd, torch * ( bl * key ) );       // every torch that reaches here, as one

    #pragma unroll_loop_start
    for ( int i = 0; i < 5; i ++ ) {
      {
        vec3 l = uLvRigP[ i ].xyz - vPos;
        float d2 = dot( l, l ), r2 = uLvRigP[ i ].w;
        if ( d2 < r2 ) {
          float d = sqrt( d2 ); l /= d;
          if ( dot( l, gN ) > 0.0 ) {
            float w = 1.0 - d2 * d2 / ( r2 * r2 );
            w *= w / max( d2, 0.04 );
            #if LV_SHADOW_STEPS > 0 && UNROLLED_LOOP_INDEX < 4
              if ( uLvRigS[ i ] > 0.0 ) w *= mix( 1.0, lvOcclusion( vPos + G * 0.3, l, d, 0.35 ), uLvRigS[ i ] );
            #endif
            light( l, uLvRigC[ i ] * w );
          }
        }
      }
    }
    #pragma unroll_loop_end

    if ( vA.a > 0.002 ) {
      vec3 sc = ( uLvMoonM * vec4( vPos + G * 0.06, 1.0 ) ).xyz;
      sc.z -= 0.0006;
      #if MOON_TAPS > 1
        // Two taps on either side of the point. Where they agree - all but the
        // very edge of a shadow - the others would only have said the same.
        vec2 o = vec2( 1.6, 0.6 ) * uLvMoonPx;
        float s = textureLod( uLvMoonMap, vec3( sc.xy + o, sc.z ), 0.0 ) + textureLod( uLvMoonMap, vec3( sc.xy - o, sc.z ), 0.0 );
        if ( s > 0.02 && s < 1.98 ) {
          s += textureLod( uLvMoonMap, sc, 0.0 );
          o = vec2( -o.y, o.x );
          s += textureLod( uLvMoonMap, vec3( sc.xy + o, sc.z ), 0.0 ) + textureLod( uLvMoonMap, vec3( sc.xy - o, sc.z ), 0.0 );
          #if MOON_TAPS > 5
            o = vec2( 2.2, 2.9 ) * uLvMoonPx;
            s += textureLod( uLvMoonMap, vec3( sc.xy + o, sc.z ), 0.0 ) + textureLod( uLvMoonMap, vec3( sc.xy - o, sc.z ), 0.0 );
            o = vec2( -o.y, o.x );
            s += textureLod( uLvMoonMap, vec3( sc.xy + o, sc.z ), 0.0 ) + textureLod( uLvMoonMap, vec3( sc.xy - o, sc.z ), 0.0 );
          #endif
          s /= float( MOON_TAPS );
        } else s *= 0.5;
      #else
        float s = textureLod( uLvMoonMap, sc, 0.0 );
      #endif
      if ( s > 0.0 ) light( uLvMoon, uLvMoonC * s );
    }

    // moonlight through the stained glass, with the tracery in it
    if ( vC.w > 0.01 ) {
      vec4 bm = lvBeam( vPos );
      if ( bm.z > 0.0 ) light( lvToGlass( bm.w ), textureLod( uLvGlass, bm.xy, 1.0 + bm.z * 0.08 ).rgb * ( uLvBeam * vC.w * occ ) );
    }

    vec3 amb = vA.rgb * ( uLvAmbient * occ );
    vec3 E = PI * amb * max( 0.0, 1.0 + 2.0 * dot( vC.xyz, gN ) ) + torch * ( max( vB.w - bl, 0.0 ) * 0.25 * occ );

    vec3 R = reflect( -gV, gN );
    vec3 env = amb * max( 0.0, 1.0 + 2.0 * dot( vC.xyz, R ) ) + torch * ( vB.w * 0.05 );
    #if MIRROR_STEPS > 0
      if ( rough < 0.36 ) env = mix( env, mirror( vPos + G * 0.08, R, rough, torch ) * ( 0.4 + 0.6 * occ ), smoothstep( 0.36, 0.2, rough ) );
    #endif
    // Karis' fit for the environment half of the BRDF, at a dielectric's 4%
    vec4 kr = rough * vec4( -1.0, -0.0275, -0.572, 0.022 ) + vec4( 1.0, 0.0425, 1.04, -0.04 );
    float ka = min( kr.x * kr.x, exp2( -9.28 * max( dot( gN, gV ), 0.0 ) ) ) * kr.x + kr.y;
    float F = 0.04 * ( kr.z - 1.04 * ka ) + kr.w + 1.04 * ka;

    vec3 col = albedo * ( gD * ( 0.45 + 0.55 * ao ) + E * ao ) / PI + gS * ( 0.04 / PI ) + env * ( F * mix( ao, 1.0, wet ) );

    // ---- heat: stone cracked open over the abyss ----
    if ( vPos.y < 1.2 ) {
      vec2 q0 = abs( vPos.xz - uBreach[ 0 ].xy ) - uBreach[ 0 ].zw, q1 = abs( vPos.xz - uBreach[ 1 ].xy ) - uBreach[ 1 ].zw;
      // most of the floor is nowhere near either: find that out the cheap way
      float n0 = max( q0.x, q0.y ), n1 = max( q1.x, q1.y );
      if ( min( n0, n1 ) < 2.6 ) {
        float rim = min( length( max( q0, 0.0 ) ) + min( n0, 0.0 ), length( max( q1, 0.0 ) ) + min( n1, 0.0 ) );
        // only here and there: an even grid of glowing joints is a heating pad
        float heat = exp( - max( rim, 0.0 ) * 1.5 ) * smoothstep( 0.30 + 0.16 * max( rim, 0.0 ), 0.95, W.a + 0.25 * W.r ) * 1.6;
        float crack = smoothstep( 0.52, 0.30, tA.a + ( W.a - 0.5 ) * 0.16 );
        float deep = smoothstep( 0.2, -4.5, vPos.y );
        float pulse = 0.8 + 0.2 * sin( uLvTime * 1.7 + W.r * 19.0 );
        col += vec3( 1.0, 0.20, 0.028 ) * pulse * ( crack * heat * ( 5.0 + 6.0 * deep ) + heat * heat * 0.08 + deep * heat * 0.45 );
      }
    }
    gl_FragColor = vec4( col, 1.0 );
  }
`;

/** `maps` is a packed pair from getSurface(): { map, normalMap }. */
export function createStoneMaterial(maps, { relief = 1, gloss = 1, quality = 'medium' } = {}) {
  shared.uWeather.value ??= getWeathering();
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG,
    defines: { ...(DETAIL[quality] ?? DETAIL.medium) },
    uniforms: {
      ...worldLight, ...shared,
      tColor: { value: maps.map }, tNormal: { value: maps.normalMap },
      uRelief: { value: relief }, uGloss: { value: gloss },
    },
  });
  mat.setDetail = (q, m) => {
    mat.uniforms.tColor.value = m.map;
    mat.uniforms.tNormal.value = m.normalMap;
    mat.defines = { ...(DETAIL[q] ?? DETAIL.medium) };
    mat.needsUpdate = true;
  };
  return mat;
}

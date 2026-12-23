import * as THREE from 'three';
import { VAULT, WINDOW } from './arenaLayout.js';

// The hall's static light, solved once on the GPU at load and then simply
// looked up.
//
// Eight torches, two lava breaches, twelve stained-glass windows, the open roof
// and the sigil on the dais never move. Lighting them per pixel, per frame, as
// eleven separate point lights cost a third of the frame and still bought no
// shadows and no bounce: everything a torch could not see directly was black.
// So they are baked instead, into three small 3D textures laid over the whole
// arena, and a lit pixel reads them back with three fetches whatever the number
// of sources. What that buys is what the hall was missing — soft shadows from
// every torch, light that spills round a pillar, and stone that is lit by the
// stone next to it.
//
//   A  rgb  mean incoming radiance (sky, glass, lava, sigil, bounce)
//      a   > 0 wherever the moon could possibly reach. Four fifths of the hall
//          can never see it, and that is four fifths of the frame that does not
//          have to filter a shadow map to find out
//   B  xyz  torchlight as a flux vector, w its unsigned sum. |xyz| / w says how
//           directional it is, so one entry stands in for "one torch over there"
//           and for "three torches all round"
//   C  xyz  mean direction of A, luminance weighted (|xyz| <= 1)
//      w   how much of the beam from a window reaches here
//
// Everything is traced against a signed distance field of the layout's own
// boxes and the vault over them. That field is kept: it is what lets a fireball
// in flight cast soft shadows off the pillars it passes, what a puddle's
// reflection is traced through, and what darkens every inside corner.

const VOLUME_RES = [112, 80, 112];   // half a metre
export const VOLUME = {
  min: new THREE.Vector3(-28, -12, -28),
  size: new THREE.Vector3(56, 40, 56),
  res: VOLUME_RES,
};

// Linear colours. The torch is deliberately less saturated than fire looks:
// pure orange light on grey stone turns everything it touches the same brown.
export const TORCH_COLOR = new THREE.Color(1.0, 0.47, 0.17);
export const TORCH_INTENSITY = 25;
export const TORCH_RANGE = 24;
export const MOON_DIR = new THREE.Vector3(8, 42, 5).normalize();
export const MOON_COLOR = new THREE.Color(0.50, 0.63, 1.0);
export const MOON_INTENSITY = 2.6;

const f1 = (n) => n.toFixed(3);
export const RIG_SIZE = 5;   // the effects rig's four slots and the mage's own

// Moonlight comes in through the glass at one fixed slope: metres inward per
// metre down, so a pane 14 m up throws its light 8.7 m off the wall.
export const BEAM_REACH = 0.62;

// One set of uniform objects shared by reference with every lit material in the
// scene and with the fog pass, so animating the hall is one write per frame.
export const worldLight = {
  uLvA: { value: null },
  uLvB: { value: null },
  uLvC: { value: null },
  uLvSdf: { value: null },
  uLvGlass: { value: null },
  uLvMin: { value: VOLUME.min },
  uLvInv: { value: new THREE.Vector3(1 / VOLUME.size.x, 1 / VOLUME.size.y, 1 / VOLUME.size.z) },
  uLvTorch: { value: TORCH_COLOR.clone().multiplyScalar(TORCH_INTENSITY) },
  uLvBeam: { value: 5.5 },
  uLvTime: { value: 0 },
  uLvAmbient: { value: 1.5 },
  uLvFlick: { value: 1 },
  uLvFlame: { value: Array.from({ length: 8 }, () => new THREE.Vector3(0, -99, 0)) },
  // lights that move: position and range squared (0 = off), colour x intensity
  uLvRigP: { value: Array.from({ length: RIG_SIZE }, () => new THREE.Vector4()) },
  uLvRigC: { value: Array.from({ length: RIG_SIZE }, () => new THREE.Vector3()) },
  uLvRigS: { value: new Float32Array(RIG_SIZE) },     // how much of each one's shadow is walked for
  // the mage, as two spheres: torso and hem
  uLvBody: { value: [new THREE.Vector4(0, -99, 0, 0.1), new THREE.Vector4(0, -99, 0, 0.1)] },
  uLvMoon: { value: MOON_DIR },
  uLvMoonC: { value: new THREE.Vector3() },
  uLvMoonM: { value: new THREE.Matrix4() },
  uLvMoonMap: { value: null },
  uLvMoonPx: { value: 1 / 2048 },
};

// ------------------------------------------------------------ shared GLSL ---

// The beam through the nearest window, in window space. The arena is square and
// its windows are evenly pitched along each wall, so one fold per wall finds the
// only candidate instead of looping over twelve.
//   returns xy = position on the glass (0..1), z = metres in from it (< 0 when
//   no beam passes here), w = which wall
export const BEAM_GLSL = /* glsl */`
  vec4 lvBeamWall( vec3 p, float along, float inward, float side ) {
    // inward: metres from the glass toward the middle of the hall
    float cell = clamp( floor( along / ${f1(WINDOW.pitch)} + 0.5 ), -1.0, 1.0 ) * ${f1(WINDOW.pitch)};
    float drop = inward / ${BEAM_REACH.toFixed(2)};
    vec2 g = vec2( ( along - cell ) / ${f1(WINDOW.width)} + 0.5, ( p.y + drop - ${f1(WINDOW.sill)} ) / ${f1(WINDOW.height)} );
    bool hit = inward > 0.0 && g.x > 0.0 && g.x < 1.0 && g.y > 0.0 && g.y < 1.0;
    return vec4( g, hit ? inward : 1e3, side );
  }
  vec4 lvBeam( vec3 p ) {
    vec4 r = lvBeamWall( p, p.z, p.x + 26.9, 0.0 );
    vec4 b = lvBeamWall( p, p.z, 26.9 - p.x, 1.0 ); if ( b.z < r.z ) r = b;
    b = lvBeamWall( p, p.x, p.z + 26.9, 2.0 ); if ( b.z < r.z ) r = b;
    b = lvBeamWall( p, p.x, 26.9 - p.z, 3.0 ); if ( b.z < r.z ) r = b;
    if ( r.z > 900.0 ) r.z = -1.0;
    return r;
  }
  // which way is in, for the wall a beam came through
  vec3 lvInward( float side ) {
    return side < 0.5 ? vec3( 1.0, 0.0, 0.0 ) : side < 1.5 ? vec3( -1.0, 0.0, 0.0 ) : side < 2.5 ? vec3( 0.0, 0.0, 1.0 ) : vec3( 0.0, 0.0, -1.0 );
  }
  // cold at the head of the lancet, hellish at the sill
  vec3 lvGlassTint( float v ) {
    vec3 lo = vec3( 0.80, 0.30, 0.20 ), mid = vec3( 0.30, 0.30, 0.56 ), hi = vec3( 0.34, 0.58, 1.05 );
    return v < 0.45 ? mix( lo, mid, v / 0.45 ) : mix( mid, hi, ( v - 0.45 ) / 0.55 );
  }
`;

const HEAD = /* glsl */`
  precision highp float;
  precision highp sampler3D;
  varying vec2 vUv;
  uniform float uLayer;
  uniform vec3 uMin, uSize;
  uniform sampler3D uSdf;
  vec3 voxel() { return uMin + vec3( vUv, uLayer ) * uSize; }
  vec3 toUv( vec3 p ) { return ( p - uMin ) / uSize; }
  float sdf( vec3 p ) { return textureLod( uSdf, toUv( p ), 0.0 ).r; }
  vec3 grad( vec3 p ) {
    vec2 e = vec2( 0.3, 0.0 );
    return normalize( vec3(
      sdf( p + e.xyy ) - sdf( p - e.xyy ),
      sdf( p + e.yxy ) - sdf( p - e.yxy ),
      sdf( p + e.yyx ) - sdf( p - e.yyx ) ) + 1e-5 );
  }
  // A voxel buried in stone answers for the nearest open air instead. That is
  // the whole leak fix: a 0.6 m balcony has no dark or wrongly lit cells inside
  // it for the filter to pull through to the other side.
  vec3 freeAir( vec3 p ) {
    float d = sdf( p );
    if ( d < 0.28 ) p += grad( p ) * ( 0.28 - d );
    return p;
  }
  // Soft visibility from p to a source of radius r at q. The clearance is
  // measured against the penumbra's width *at that point along the ray*, which
  // is what keeps a torch from being swallowed by the pillar it hangs on.
  float visible( vec3 p, vec3 q, float r ) {
    vec3 d = q - p; float L = length( d ); d /= L;
    float t = 0.2, res = 1.0;
    for ( int i = 0; i < 44; i++ ) {
      if ( t >= L - 0.15 ) break;
      float h = sdf( p + d * t );
      res = min( res, 0.5 + 0.5 * h / ( r * t / L + 0.02 ) );
      if ( res <= 0.0 ) return 0.0;
      t += clamp( h, 0.14, 6.0 );
    }
    return smoothstep( 0.0, 1.0, res );
  }
`;

const VERT = /* glsl */`
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }
`;

const SDF_FRAG = /* glsl */`
  precision highp float;
  varying vec2 vUv;
  uniform float uLayer;
  uniform vec3 uMin, uSize;
  uniform sampler2D uBoxes;
  uniform int uCount;
  // The vault, in closed form: clearance inside one of the pointed tunnels that
  // make it up (see vaultHeight in gothic.js). v across the tunnel, y above the
  // springing.
  float tunnel( float v, float y ) {
    float a = ${f1(VAULT.pier)}; v = abs( v );
    if ( v > a ) { v = abs( v - ${f1((VAULT.pier + VAULT.wall) / 2)} ); a = ${f1((VAULT.wall - VAULT.pier) / 2)}; }
    float R = ( ${f1(VAULT.rise ** 2)} + a * a ) / ( 2.0 * a );
    return R - length( vec2( v + R - a, max( y, 0.0 ) ) );
  }
  float vault( vec3 p ) {
    float x = tunnel( p.x, p.y - ${f1(VAULT.spring)} ), z = tunnel( p.z, p.y - ${f1(VAULT.spring)} );
    float web = max( max( x, z ), ${f1(VAULT.hole)} - max( abs( p.x ), abs( p.z ) ) );
    float ribs = min( max( abs( abs( p.x ) - ${f1(VAULT.pier)} ) - 0.56, z - 0.6 ), max( abs( abs( p.z ) - ${f1(VAULT.pier)} ) - 0.56, x - 0.6 ) );
    return min( web, ribs );
  }
  void main() {
    vec3 p = uMin + vec3( vUv, uLayer ) * uSize;
    float d = vault( p );
    for ( int i = 0; i < uCount; i++ ) {
      vec4 c = texelFetch( uBoxes, ivec2( 0, i ), 0 );
      vec3 h = texelFetch( uBoxes, ivec2( 1, i ), 0 ).xyz;
      vec3 q = abs( p - c.xyz ) - h + c.w;
      d = min( d, length( max( q, 0.0 ) ) + min( max( q.x, max( q.y, q.z ) ), 0.0 ) - c.w );
    }
    gl_FragColor = vec4( d, 0.0, 0.0, 1.0 );
  }
`;

const TORCH_FRAG = HEAD + /* glsl */`
  uniform vec4 uTorches[ TORCHES ];   // xyz, strength: 1 for a torch, less for candles
  uniform float uRange;
  void main() {
    vec3 p = freeAir( voxel() );
    vec4 sum = vec4( 0.0 );
    for ( int i = 0; i < TORCHES; i++ ) {
      vec3 l = uTorches[ i ].xyz - p;
      float d2 = dot( l, l ), r2 = uRange * uRange * min( uTorches[ i ].w * 3.0, 1.0 );
      if ( d2 > r2 ) continue;
      float w = 1.0 - ( d2 * d2 ) / ( r2 * r2 );
      float e = uTorches[ i ].w * w * w / max( d2, 0.35 );
      if ( e < 1e-4 ) continue;
      e *= visible( p, uTorches[ i ].xyz, 0.32 );
      sum += vec4( normalize( l ) * e, e );
    }
    gl_FragColor = sum;
  }
`;

// Direct light from everything that has an area: sampled explicitly, because a
// 2 m window seen from 25 m away falls between the rays of any affordable
// uniform gather and comes out as streaks.
const AREA_COMMON = HEAD + BEAM_GLSL + /* glsl */`
  uniform vec4 uAbyss[ 2 ];
  uniform vec3 uCircle, uMoonDir;
  uniform float uCircleR;

  void add( inout vec3 rad, inout vec3 dir, vec3 le, vec3 p, vec3 q, vec3 n, float area, float r ) {
    vec3 l = q - p; float d2 = dot( l, l ); vec3 w = l / sqrt( d2 );
    float c = dot( -w, n );
    if ( c <= 0.0 ) return;
    float omega = min( area * c / max( d2, 0.5 ), 5.0 ) / 12.566;
    if ( omega < 2e-5 ) return;
    vec3 v = le * omega * visible( p, q, r );
    rad += v;
    dir += w * dot( v, vec3( 0.2126, 0.7152, 0.0722 ) );
  }

  void direct( vec3 p, out vec3 rad, out vec3 dir ) {
    rad = vec3( 0.0 ); dir = vec3( 0.0 );
    // the glass: three panes up each lancet, so the colour gradient survives
    for ( int w = 0; w < 12; w++ ) {
      int side = w / 3;
      float along = float( w - side * 3 - 1 ) * ${f1(WINDOW.pitch)};
      vec3 q, n;
      if ( side == 0 ) { q = vec3( -26.6, 0.0, along ); n = vec3( 1.0, 0.0, 0.0 ); }
      else if ( side == 1 ) { q = vec3( 26.6, 0.0, along ); n = vec3( -1.0, 0.0, 0.0 ); }
      else if ( side == 2 ) { q = vec3( along, 0.0, -26.6 ); n = vec3( 0.0, 0.0, 1.0 ); }
      else { q = vec3( along, 0.0, 26.6 ); n = vec3( 0.0, 0.0, -1.0 ); }
      for ( int k = 0; k < 3; k++ ) {
        float v = ( float( k ) + 0.5 ) / 3.0;
        q.y = ${f1(WINDOW.sill)} + ${f1(WINDOW.height)} * v;
        add( rad, dir, lvGlassTint( v ) * 0.85, p, q, n, ${f1(WINDOW.width * WINDOW.height / 3)}, 1.2 );
      }
    }
    // the breaches: lava far down, seen through the holes in the floor
    for ( int a = 0; a < 2; a++ ) {
      vec4 r = uAbyss[ a ];
      vec2 sz = ( r.zw - r.xy ) / 3.0;
      for ( int i = 0; i < 9; i++ ) {
        vec2 g = vec2( float( i - ( i / 3 ) * 3 ), float( i / 3 ) ) + 0.5;
        vec3 q = vec3( r.x + g.x * sz.x, -8.0, r.y + g.y * sz.y );
        add( rad, dir, vec3( 4.3, 0.98, 0.16 ), p, q, vec3( 0.0, 1.0, 0.0 ), sz.x * sz.y, 1.6 );
      }
    }
    // the open roof: a sixteen-metre square of night sky
    for ( int i = 0; i < 16; i++ ) {
      vec2 g = ( vec2( float( i - ( i / 4 ) * 4 ), float( i / 4 ) ) + 0.5 ) / 4.0 * 16.0 - 8.0;
      add( rad, dir, vec3( 0.50, 0.70, 1.30 ) * 0.95, p, vec3( g.x, 27.4, g.y ), vec3( 0.0, -1.0, 0.0 ), 16.0, 2.0 );
    }
    // the sigil on the dais
    for ( int i = 0; i < 4; i++ ) {
      vec2 g = vec2( float( i - ( i / 2 ) * 2 ), float( i / 2 ) ) * 2.0 - 1.0;
      add( rad, dir, vec3( 0.62, 0.34, 1.6 ) * 0.4, p, uCircle + vec3( g.x, 0.12, g.y ) * vec3( uCircleR * 0.45, 1.0, uCircleR * 0.45 ), vec3( 0.0, 1.0, 0.0 ), uCircleR * uCircleR * 0.78, 0.8 );
    }
  }
`;

const AREA_FRAG = AREA_COMMON + /* glsl */`
  void main() {
    vec3 p = freeAir( voxel() );
    vec3 rad, dir;
    direct( p, rad, dir );
    #ifdef OUT_DIR
      // the window beam: back up it to the pane it came through — in sight?
      vec3 q = voxel();
      vec4 b = lvBeam( q );
      float vis = 0.0;
      if ( b.z > 0.6 ) {
        vec3 g = q - lvInward( b.w ) * ( b.z - 0.5 );
        g.y += ( b.z - 0.5 ) / ${BEAM_REACH.toFixed(2)};
        vis = visible( freeAir( q ), g, 0.12 );
      }
      gl_FragColor = vec4( dir, vis );
    #else
      // deliberately generous: asked at the corners of the cell, of a fat ray
      vec3 cell = uSize / vec3( ${VOLUME_RES.map((n) => n.toFixed(1)).join(', ')} );
      float moon = 0.0;
      for ( int i = 0; i < 8; i++ ) {
        vec3 q = voxel() + ( vec3( float( i & 1 ), float( ( i >> 1 ) & 1 ), float( i >> 2 ) ) - 0.5 ) * cell * 1.2;
        vec3 r = q + uMoonDir * max( ( 26.8 - q.y ) / uMoonDir.y, 0.4 );
        if ( max( abs( r.x ), abs( r.z ) ) < 8.6 ) moon = max( moon, visible( q, r, 1.6 ) );
      }
      gl_FragColor = vec4( rad, min( moon * 6.0, 1.0 ) );
    #endif
  }
`;

// One bounce: march out of the voxel, and wherever a ray lands ask the volumes
// already solved how brightly that patch of stone is lit.
const BOUNCE_FRAG = HEAD + /* glsl */`
  uniform sampler3D uA, uB, uC, uPrev;
  uniform vec3 uTorchTint, uMoonDir, uMoon;
  uniform float uTorchPower;
  const float ALBEDO = 0.26;
  void main() {
    vec3 p = freeAir( voxel() );
    vec3 rad = vec3( 0.0 ), dir = vec3( 0.0 );
    for ( int i = 0; i < RAYS; i++ ) {
      float y = 1.0 - 2.0 * ( float( i ) + 0.5 ) / float( RAYS );
      float a = float( i ) * 2.39996323;
      float s = sqrt( 1.0 - y * y );
      vec3 w = vec3( cos( a ) * s, y, sin( a ) * s );
      float t = 0.3; bool hit = false;
      for ( int k = 0; k < 40; k++ ) {
        vec3 q = p + w * t;
        if ( q.y > 27.0 || t > 60.0 ) break;
        float h = sdf( q );
        if ( h < 0.10 ) { hit = true; break; }
        t += max( h, 0.12 );
      }
      if ( !hit ) continue;
      vec3 q = p + w * t;
      vec3 n = grad( q );
      vec3 o = toUv( q + n * 0.55 );
      vec4 b = textureLod( uB, o, 0.0 );
      vec3 e = uTorchTint * uTorchPower * ( max( dot( n, b.xyz ), 0.0 ) + 0.25 * max( b.w - length( b.xyz ), 0.0 ) ) / 3.14159;
      vec3 rA = textureLod( uPrev, o, 0.0 ).rgb;
      vec3 rC = textureLod( uC, o, 0.0 ).xyz / max( dot( rA, vec3( 0.2126, 0.7152, 0.0722 ) ), 1e-4 );
      e += rA * max( 0.0, 1.0 + 2.0 * clamp( dot( rC, n ), -1.0, 1.0 ) );
      // the moon only reaches what can see it through the hole in the roof
      float nl = dot( n, uMoonDir );
      if ( nl > 0.0 ) {
        vec3 m = q + n * 0.4;
        vec3 r = m + uMoonDir * ( ( 26.8 - m.y ) / uMoonDir.y );
        if ( max( abs( r.x ), abs( r.z ) ) < 8.0 ) e += uMoon * nl / 3.14159 * visible( m, r, 0.2 );
      }
      vec3 v = e * ALBEDO / float( RAYS );
      rad += v;
      dir += w * dot( v, vec3( 0.2126, 0.7152, 0.0722 ) );
    }
    vec4 a0 = textureLod( uA, vec3( vUv, uLayer ), 0.0 );
    #ifdef OUT_DIR
      vec4 c0 = textureLod( uC, vec3( vUv, uLayer ), 0.0 );
      float l = dot( a0.rgb + rad, vec3( 0.2126, 0.7152, 0.0722 ) );
      gl_FragColor = vec4( ( c0.xyz + dir ) / max( l, 1e-4 ), c0.w );
    #else
      gl_FragColor = vec4( a0.rgb + rad, a0.a );
    #endif
  }
`;

// ------------------------------------------------------------------- bake ---

function volumeTarget(format = THREE.RGBAFormat) {
  const [w, h, d] = VOLUME.res;
  // This version of three ignores texture options here, so they go on by hand.
  const rt = new THREE.WebGL3DRenderTarget(w, h, d, { depthBuffer: false });
  Object.assign(rt.texture, {
    format, type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping, wrapR: THREE.ClampToEdgeWrapping,
    generateMipmaps: false,
  });
  return rt;
}

/**
 * Solve the hall. `boxes` is every solid box of the layout ({min, max, round?,
 * lean?}: lean pulls the sides in, for masonry slimmer than its collider);
 * `candles` adds small fixed flames as [{pos, power}]. Takes a few tens of milliseconds of GPU time once, at boot; nothing it does is
 * repeated while the game runs. Safe to call again after a context restore.
 */
export function bakeLightVolume(renderer, layout, boxes, candles = []) {
  const t0 = performance.now();
  const data = new Float32Array(boxes.length * 8);
  boxes.forEach((b, i) => {
    for (let a = 0; a < 3; a++) {
      data[i * 8 + a] = (b.min[a] + b.max[a]) / 2;
      data[i * 8 + 4 + a] = (b.max[a] - b.min[a]) / 2 - (a === 1 ? 0 : b.lean ?? 0);
    }
    data[i * 8 + 3] = b.round ?? 0;
  });
  const boxTex = new THREE.DataTexture(data, 2, boxes.length, THREE.RGBAFormat, THREE.FloatType);
  boxTex.needsUpdate = true;

  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(quad);
  const cam = new THREE.Camera();
  const layer = { value: 0 };
  const base = { uLayer: layer, uMin: { value: VOLUME.min }, uSize: { value: VOLUME.size } };

  const run = (target, fragmentShader, uniforms = {}, defines = {}) => {
    const mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader, defines,
      uniforms: { ...base, ...uniforms },
      depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
    });
    quad.material = mat;
    for (let z = 0; z < VOLUME.res[2]; z++) {
      layer.value = (z + 0.5) / VOLUME.res[2];
      renderer.setRenderTarget(target, z);
      renderer.render(scene, cam);
    }
    mat.dispose();
  };

  const prevTarget = renderer.getRenderTarget();
  const prevAuto = renderer.autoClear;
  renderer.autoClear = false;

  const sdf = volumeTarget(THREE.RedFormat);
  run(sdf, SDF_FRAG, { uBoxes: { value: boxTex }, uCount: { value: boxes.length } });
  const uSdf = { value: sdf.texture };

  const torches = layout.torches.map((t) => new THREE.Vector4(t.pos[0], t.pos[1] + 0.45, t.pos[2], 1));
  torches.slice(0, 8).forEach((t, i) => worldLight.uLvFlame.value[i].set(t.x, t.y, t.z));
  for (const c of candles) torches.push(new THREE.Vector4(...c.pos, c.power));
  const B = volumeTarget();
  run(B, TORCH_FRAG, { uSdf, uTorches: { value: torches }, uRange: { value: TORCH_RANGE } }, { TORCHES: torches.length });

  const area = {
    uSdf,
    uAbyss: { value: layout.abyssRects.map((r) => new THREE.Vector4(r.x0, r.z0, r.x1, r.z1)) },
    uCircle: { value: new THREE.Vector3(...layout.magicCircle.pos) },
    uCircleR: { value: layout.magicCircle.radius },
    uMoonDir: { value: MOON_DIR },
  };
  const A0 = volumeTarget(), C0 = volumeTarget();
  run(A0, AREA_FRAG, area);
  run(C0, AREA_FRAG, area, { OUT_DIR: 1 });

  const bounce = (prev) => ({
    uSdf, uA: { value: A0.texture }, uB: { value: B.texture }, uC: { value: C0.texture }, uPrev: { value: prev.texture },
    uTorchTint: { value: TORCH_COLOR }, uTorchPower: { value: TORCH_INTENSITY },
    uMoonDir: { value: MOON_DIR },
    uMoon: { value: new THREE.Vector3(MOON_COLOR.r, MOON_COLOR.g, MOON_COLOR.b).multiplyScalar(MOON_INTENSITY) },
  });
  const A1 = volumeTarget(), A = volumeTarget(), C = volumeTarget();
  run(A1, BOUNCE_FRAG, bounce(A0), { RAYS: 32 });
  run(A, BOUNCE_FRAG, bounce(A1), { RAYS: 64 });
  run(C, BOUNCE_FRAG, bounce(A1), { RAYS: 64, OUT_DIR: 1 });

  renderer.setRenderTarget(prevTarget);
  renderer.autoClear = prevAuto;
  for (const rt of [A0, C0, A1]) rt.dispose();
  boxTex.dispose();
  quad.geometry.dispose();

  worldLight.uLvA.value = A.texture;
  worldLight.uLvB.value = B.texture;
  worldLight.uLvC.value = C.texture;
  worldLight.uLvSdf.value = sdf.texture;
  return { ms: performance.now() - t0, targets: { A, B, C, sdf } };
}

// ---------------------------------------------------------------- shading ---

// Everything a surface needs to read the hall's light, whatever kind of shader
// it is: the standard materials get it through three's own chunks (below), the
// stone through stoneMaterial.js.
export const LIGHT_GLSL = /* glsl */`
  uniform highp sampler3D uLvA, uLvB, uLvC, uLvSdf;
  uniform sampler2D uLvGlass;
  uniform vec3 uLvMin, uLvInv, uLvTorch;
  uniform float uLvTime, uLvFlick, uLvAmbient, uLvBeam;
  ${BEAM_GLSL}
  // Fire never repeats on a period the eye can latch on to, and two torches
  // twenty metres apart are never in step.
  float lvFlicker( vec3 p ) {
    return 1.0 + uLvFlick * sin( uLvTime * 9.1 + dot( p, vec3( 0.5, 0.35, 0.65 ) ) );
  }
  // How much of a light of radius r at the far end of the ray survives the
  // stone in between.
  float lvOcclusion( vec3 p, vec3 d, float L, float r ) {
    float t = 0.35, res = 1.0;
    for ( int i = 0; i < LV_SHADOW_STEPS; i ++ ) {
      if ( t >= L - 0.3 ) break;
      float h = textureLod( uLvSdf, ( p + d * t - uLvMin ) * uLvInv, 0.0 ).r;
      res = min( res, 0.5 + 0.5 * h / ( r * t / L + 0.05 ) );
      if ( res <= 0.0 ) return 0.0;
      t += clamp( h * 1.3, 0.5, 5.0 );
    }
    return smoothstep( 0.0, 1.0, res );
  }
  // from a point toward the pane its beam came through
  vec3 lvToGlass( float side ) {
    return normalize( vec3( 0.0, 1.0, 0.0 ) - lvInward( side ) * ${BEAM_REACH.toFixed(2)} );
  }
`;

// Same falloff three uses for decay 2, minus its pow() calls — and a light that
// is switched off or out of range is skipped instead of being fully shaded and
// then multiplied by zero, which is what makes a fixed-size rig affordable.
const POINT_LOOP = /* glsl */`
	vec3 lvPos = cameraPosition + ( vec4( geometryPosition, 0.0 ) * viewMatrix ).xyz;
	vec3 lvN = inverseTransformDirection( geometryNormal, viewMatrix );
	#ifdef FLAT_SHADED
		vec3 lvG = lvN;
	#else
		vec3 lvG = inverseTransformDirection( normalize( vNormal ) * faceDirection, viewMatrix );
	#endif
	vec3 lvUvw = ( lvPos + lvG * 0.42 - uLvMin ) * uLvInv;
	vec4 lvA = textureLod( uLvA, lvUvw, 0.0 );

	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_POINT_LIGHTS; i ++ ) {
		{
			vec3 lv = pointLights[ i ].position - geometryPosition;
			float d2 = dot( lv, lv );
			float r2 = pointLights[ i ].distance * pointLights[ i ].distance;
			if ( d2 < r2 && pointLights[ i ].color.r + pointLights[ i ].color.g + pointLights[ i ].color.b > 0.0 ) {
				float dist = sqrt( d2 );
				directLight.direction = lv / dist;
				if ( dot( directLight.direction, geometryNormal ) > 0.0 ) {
					float w = saturate( 1.0 - ( d2 * d2 ) / ( r2 * r2 ) );
					directLight.color = pointLights[ i ].color * ( w * w / max( d2, 0.01 ) );
					directLight.visible = true;
					RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
				}
			}
		}
	}
	#pragma unroll_loop_end
`;

const AMBIENT = /* glsl */`
	vec3 iblIrradiance = vec3( 0.0 );
	vec3 irradiance = vec3( 0.0 );
	vec3 radiance = vec3( 0.0 );
	vec3 clearcoatRadiance = vec3( 0.0 );
	{
		vec4 b = textureLod( uLvB, lvUvw, 0.0 );
		vec4 c = textureLod( uLvC, lvUvw, 0.0 );
		vec3 torch = uLvTorch * lvFlicker( lvPos );
		float bl = length( b.xyz );

		// every torch that reaches this point, as one light
		if ( bl > 1e-4 ) {
			directLight.direction = normalize( ( viewMatrix * vec4( b.xyz, 0.0 ) ).xyz );
			directLight.color = torch * bl;
			directLight.visible = true;
			RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
		}

		// moonlight through the stained glass, with the tracery in it
		if ( c.w > 0.01 ) {
			vec4 bm = lvBeam( lvPos );
			if ( bm.z > 0.0 ) {
				directLight.color = textureLod( uLvGlass, bm.xy, 1.0 + bm.z * 0.08 ).rgb * uLvBeam * c.w;
				directLight.direction = normalize( ( viewMatrix * vec4( lvToGlass( bm.w ), 0.0 ) ).xyz );
				RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
			}
		}

		vec3 amb = lvA.rgb * uLvAmbient;
		irradiance = PI * amb * max( 0.0, 1.0 + 2.0 * dot( c.xyz, lvN ) ) + torch * max( b.w - bl, 0.0 ) * 0.25;

		// The same field looked up along the mirror direction is a passable
		// environment map — which this scene never had, so anything metallic
		// used to render black.
		vec3 lvR = inverseTransformDirection( reflect( - geometryViewDir, geometryNormal ), viewMatrix );
		radiance = amb * max( 0.0, 1.0 + 2.0 * dot( c.xyz, lvR ) ) + torch * b.w * 0.06;
	}
`;

/** Hook for any standard material that brings its own onBeforeCompile. */
export function bindWorldLight(shader) {
  Object.assign(shader.uniforms, worldLight);
}

/** Program key for materials lit this way; add your own suffix if you patch more in. */
export function worldLightKey() { return 'lv'; }

const reach = new Float32Array(RIG_SIZE), led = new Float32Array(RIG_SIZE).fill(-1);
let shadowed = 2;
/** How many of the moving lights may throw a shadow at once. */
export function setRigShadows(n) { shadowed = n; }

/**
 * Once a frame, before anything is drawn: where the moving lights are, what the
 * moon's shadow map sees, and where the mage stands.
 */
export function updateWorldLight(time, moon, rig, player) {
  const u = worldLight, dt = Math.min(Math.max(time - u.uLvTime.value, 0), 0.1);
  u.uLvTime.value = time;
  // the depth of the flicker wanders, so the torches gutter now and then
  u.uLvFlick.value = 0.10 + 0.07 * Math.sin(time * 2.3) * Math.sin(time * 0.71);
  for (let i = 0; i < RIG_SIZE; i++) {
    const l = rig[i], p = u.uLvRigP.value[i];
    if (!l || l.intensity <= 0) { p.w = 0; reach[i] = 0; led[i] = -1; continue; }
    reach[i] = l.intensity * l.distance;
    l.updateWorldMatrix(true, false);
    const e = l.matrixWorld.elements;
    p.set(e[12], e[13], e[14], l.distance * l.distance);
    u.uLvRigC.value[i].set(l.color.r, l.color.g, l.color.b).multiplyScalar(l.intensity);
  }
  // A shadow is a walk through the stone for every pixel the light can see, so
  // only the brightest few get one, and none once a flash has burnt down to an
  // afterglow. Whoever drops out of the lead has its shadow fade, not vanish.
  for (let i = 0; i < RIG_SIZE; i++) {
    if (reach[i] <= 0) continue;
    let ahead = 0;
    for (let k = 0; k < RIG_SIZE; k++) if (reach[k] > reach[i] || (reach[k] === reach[i] && k < i)) ahead++;
    const lead = ahead < shadowed ? 1 : 0;
    led[i] = led[i] < 0 ? lead : lead > led[i] ? Math.min(1, led[i] + dt * 6) : Math.max(lead, led[i] - dt * 6);
    u.uLvRigS.value[i] = led[i] * Math.min(Math.max((rig[i].intensity - 12) / 10, 0), 1);
  }
  if (moon) {
    u.uLvMoonC.value.set(moon.color.r, moon.color.g, moon.color.b).multiplyScalar(moon.intensity);
    moon.shadow.updateMatrices(moon);
    u.uLvMoonM.value.copy(moon.shadow.matrix);
  }
  const [torso, hem] = u.uLvBody.value;
  if (player) { torso.set(player.x, player.y + 1.15, player.z, 0.36); hem.set(player.x, player.y + 0.42, player.z, 0.46); }
  else { torso.y = hem.y = -99; }
}

/**
 * The moon's shadow map, with a real depth texture behind it. The hardware can
 * then do the comparing and blending four texels at a time, instead of the
 * sixteen separate unpack-and-compare fetches three's own soft filter needs.
 */
export function fitMoonShadow(moon, size) {
  if (moon.shadow.map?.width === size) return;
  moon.shadow.map?.depthTexture?.dispose();
  moon.shadow.map?.dispose();
  const depth = new THREE.DepthTexture(size, size);
  depth.compareFunction = THREE.LessEqualCompare;
  depth.minFilter = depth.magFilter = THREE.LinearFilter;
  moon.shadow.mapSize.setScalar(size);
  moon.shadow.map = new THREE.WebGLRenderTarget(size, size, {
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthTexture: depth,
  });
  worldLight.uLvMoonMap.value = depth;
  worldLight.uLvMoonPx.value = 1 / size;
}

let installed = false;

/**
 * Teach every MeshStandardMaterial in the game to light itself from the volume.
 * Done once, in the shared shader chunks, rather than per material: the mage,
 * the demons and a dropped crystal all have to agree about the light they are
 * standing in, and a material that forgot to opt in would be black.
 */
export function installWorldLight() {
  if (installed) return;
  installed = true;
  const C = THREE.ShaderChunk;
  C.lights_pars_begin += `\n#ifdef STANDARD\n#define LV_SHADOW_STEPS 0\n${LIGHT_GLSL}\n#endif\n`;

  const src = C.lights_fragment_begin;
  const cut = ['#if ( NUM_POINT_LIGHTS > 0 )', '#if ( NUM_SPOT_LIGHTS > 0 )', '#if ( NUM_DIR_LIGHTS > 0 )',
    '#if ( NUM_RECT_AREA_LIGHTS > 0 )', '#if defined( RE_IndirectDiffuse )'].map((k) => src.indexOf(k));
  if (cut.some((i) => i < 0)) throw new Error('three changed lights_fragment_begin; lightVolume.js needs a look');
  C.lights_fragment_begin = src.slice(0, cut[0]) + POINT_LOOP
    + `\nif ( lvA.a > 0.002 ) {\n${src.slice(cut[2], cut[3])}\n}\n` + AMBIENT;

  THREE.MeshStandardMaterial.prototype.onBeforeCompile = bindWorldLight;
  THREE.MeshStandardMaterial.prototype.customProgramCacheKey = worldLightKey;
}

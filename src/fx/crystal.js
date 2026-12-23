import * as THREE from 'three';
import { worldLight } from '../world/lightVolume.js';
import { noiseVolume } from './noiseVolume.js';

// Cut stone with a light inside it: the relics, the essence demons leave
// behind, and the ice a nova drives up through the floor.
//
// Nothing here is transparent. A facet is shaded by what is *behind* it: the
// eye's ray is bent going in and the flaws, the glow and the far facets are read
// from where it ends up, so the inside slides under the surface as the stone
// turns. That is most of what the eye takes for glass, at the price of two
// fetches and no sorting.
//
// Ice grows out of the ground: every vertex knows where its spike stands
// (aBase: x and z in units of uReach, y the moment the wave gets there), and one
// whose foot is over the abyss never comes up at all.
const VERT = /* glsl */`
  precision highp sampler3D;
  attribute vec3 aBase;
  uniform sampler3D uLvSdf; uniform vec3 uLvMin, uLvInv;
  uniform float uReach, uGrow, uMelt;
  varying vec3 vW, vO; varying float vTip;
  void main() {
    vO = position; vTip = 0.0;
    vec3 p = position;
    if ( uReach > 0.0 ) {
      vec3 foot = modelMatrix[3].xyz + vec3( aBase.x, 0.0, aBase.z ) * uReach;
      float floorUnder = smoothstep( 0.16, 0.02, textureLod( uLvSdf, ( foot - vec3( 0.0, 0.32, 0.0 ) - uLvMin ) * uLvInv, 0.0 ).r );
      float k = clamp( ( uGrow - aBase.y * 0.62 ) / 0.30, 0.0, 1.0 );
      k = k * ( 2.0 - k ) * ( 1.0 + 0.22 * sin( k * 3.1416 ) ) * floorUnder * ( 1.0 - uMelt * uMelt );
      vTip = clamp( position.y, 0.0, 1.0 );
      p = vec3( aBase.x, 0.0, aBase.z ) * uReach + position * vec3( mix( 0.6, 1.0, k ), k, mix( 0.6, 1.0, k ) ) * step( 0.01, k );
    }
    vec4 w = modelMatrix * vec4( p, 1.0 );
    vW = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;
const FRAG = /* glsl */`
  precision highp float; precision highp sampler3D;
  uniform sampler3D uNoise, uLvA; uniform vec3 uLvMin, uLvInv; uniform float uLvAmbient, uLvTime;
  uniform vec3 uColor, uCore; uniform float uGlow, uCut, uMelt;
  varying vec3 vW, vO; varying float vTip;
  vec3 around( vec3 p ) { return textureLod( uLvA, ( p - uLvMin ) * uLvInv, 0.0 ).rgb * uLvAmbient; }
  void main() {
    vec3 V = normalize( cameraPosition - vW ), N = normalize( cross( dFdx( vW ), dFdy( vW ) ) );
    if ( dot( N, V ) < 0.0 ) N = -N;
    float nv = clamp( dot( N, V ), 0.0, 1.0 ), rim = pow( 1.0 - nv, 3.0 );
    vec3 R = refract( -V, N, 0.66 ), M = reflect( -V, N );
    vec3 q = vO * uCut + R * 0.55;
    float flaw = textureLod( uNoise, q * 0.42 + 0.3, 0.0 ).r;
    // the back facets, as the planes a cut stone would have there
    vec3 b = abs( fract( q * 0.9 + 0.5 ) - 0.5 );
    float facet = smoothstep( 0.02, 0.24, min( b.x + b.z, b.y + b.x * 0.6 ) );
    float deep = pow( flaw, 2.0 ) * ( 0.35 + 0.65 * facet );
    vec3 col = uColor * ( around( vW + N * 0.4 ) * 0.55 + 0.02 );
    col += uColor * uGlow * ( 0.16 + 1.5 * deep ) + uCore * uGlow * pow( nv, 3.0 ) * deep * deep * 3.4;
    col += around( vW + M * 1.6 ) * ( 0.10 + 0.90 * rim ) * 1.6 + mix( uColor, uCore, 0.6 ) * rim * ( 0.18 + 0.55 * uGlow );
    // one hard glint, off the moon through the roof
    col += uCore * pow( clamp( dot( M, normalize( vec3( 0.19, 0.97, 0.12 ) ) ), 0.0, 1.0 ), 90.0 ) * 2.2;
    col += uCore * vTip * vTip * 0.35 * ( 1.0 - uMelt );
    gl_FragColor = vec4( col, 1.0 );
  }
`;

export function createCrystalMaterial({ color, core = 0xffffff, glow = 1, cut = 2.6 }) {
  const { uLvA, uLvSdf, uLvMin, uLvInv, uLvAmbient, uLvTime } = worldLight;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uLvA, uLvSdf, uLvMin, uLvInv, uLvAmbient, uLvTime, uNoise: { value: noiseVolume() },
      uColor: { value: new THREE.Color(color) }, uCore: { value: new THREE.Color(core) },
      uGlow: { value: glow }, uCut: { value: cut },
      uReach: { value: 0 }, uGrow: { value: 1 }, uMelt: { value: 0 },
    },
    vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide, toneMapped: false,
  });
  // reads like any other glowing material from outside
  Object.defineProperty(mat, 'emissiveIntensity', {
    get() { return this.uniforms.uGlow.value; }, set(v) { this.uniforms.uGlow.value = v; },
  });
  return mat;
}

// A stone cut on a wheel: a girdle, a crown above it, a point below. `profile`
// is radius and height from the bottom up, in units of `size`.
const CUTS = {
  relic: [[0, -1.3], [0.62, -0.52], [0.9, -0.06], [0.74, 0.44], [0.34, 0.98], [0, 1.3]],
  shard: [[0, -1.5], [0.5, -0.86], [0.56, 0.62], [0, 1.5]],
  drop: [[0, -1.05], [0.8, -0.3], [0.94, 0.12], [0.62, 0.62], [0, 0.78]],
};
export function cutStone(kind, size, sides = 7) {
  const g = new THREE.LatheGeometry(CUTS[kind].map(([r, y]) => new THREE.Vector2(r * size, y * size)), sides);
  g.deleteAttribute('normal'); g.deleteAttribute('uv');
  g.computeBoundingSphere();
  return g;
}

// The ice of a nova: spikes thrown up in a ring, leaning away from the middle,
// taller toward the edge. Built once, for a reach of one.
let ice = null;
export function iceField() {
  if (ice) return ice;
  const rnd = (() => { let a = 77; return () => { a = (a * 16807) % 2147483647; return a / 2147483647; }; })();
  const pos = [], base = [];
  const spike = (x, z, birth, h, r, lean, dir) => {
    const n = 5, turn = rnd() * 6.283, ring = [];
    const tip = [Math.cos(dir) * lean * h, h, Math.sin(dir) * lean * h];
    for (let i = 0; i < n; i++) {
      const a = turn + (i / n) * 6.283, k = r * (0.8 + rnd() * 0.45);
      ring.push([Math.cos(a) * k, -0.12, Math.sin(a) * k]);
    }
    const mid = ring.map((p, i) => {
      const t = 0.42 + ((i * 7) % 5) * 0.035;
      return [p[0] * 0.78 + tip[0] * t, h * t, p[2] * 0.78 + tip[2] * t];
    });
    const tri = (...v) => { for (const p of v) { pos.push(...p); base.push(x, birth, z); } };
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      tri(ring[i], mid[i], ring[j]); tri(ring[j], mid[i], mid[j]); tri(mid[i], tip, mid[j]);
    }
  };
  const count = 58;
  for (let i = 0; i < count; i++) {
    const k = Math.sqrt((i + 0.6) / count), a = i * 2.39996 + rnd() * 0.5, d = 0.24 + 0.70 * k;
    const x = Math.cos(a) * d, z = Math.sin(a) * d, h = (0.34 + 0.95 * k * k) * (0.6 + rnd() * 0.75);
    spike(x, z, d, h, 0.075 + h * 0.10, 0.30 + rnd() * 0.45, a + (rnd() - 0.5) * 0.7);
    for (let c = 0; c < 2; c++) {
      const b = rnd() * 6.283;
      spike(x + Math.cos(b) * 0.035, z + Math.sin(b) * 0.035, d + 0.03, h * (0.3 + rnd() * 0.3), 0.05 + h * 0.05, 0.6 + rnd() * 0.5, b);
    }
  }
  ice = new THREE.BufferGeometry();
  ice.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  ice.setAttribute('aBase', new THREE.Float32BufferAttribute(base, 3));
  ice.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 14);
  return ice;
}

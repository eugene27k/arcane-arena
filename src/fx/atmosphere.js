import * as THREE from 'three';
import { mulberry32 } from './noise.js';

// What hangs in the air of the hall: dust and embers, one draw call each. The
// fog and the shafts of light are not here but in the post stack (postfx.js),
// which walks through the baked light volume for them.

// -------------------------------------------------------------- dust motes ---

// One draw call of GPU-animated specks. They only really show up where a
// torch or a shaft catches them, which is exactly the point.
export function createDustMotes({ count = 2600, bounds, color = 0xb9c4e8 }) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(count * 3);
  const seed = new Float32Array(count);
  const size = new Float32Array(count);
  const rng = mulberry32(4242);
  const [minX, minY, minZ] = bounds.min;
  const [maxX, maxY, maxZ] = bounds.max;
  for (let i = 0; i < count; i++) {
    // biased low: dust hangs where the fighting happens, not up at the vaults
    const yt = Math.pow(rng(), 1.9);
    pos[i * 3] = minX + rng() * (maxX - minX);
    pos[i * 3 + 1] = minY + yt * (maxY - minY);
    pos[i * 3 + 2] = minZ + rng() * (maxZ - minZ);
    seed[i] = rng() * 100;
    size[i] = 0.6 + rng() * 1.9;
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));

  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(color) }, uSpan: { value: maxY - minY }, uMinY: { value: minY } },
    vertexShader: /* glsl */`
      attribute float aSeed;
      attribute float aSize;
      uniform float uTime, uSpan, uMinY;
      varying float vFade;
      void main() {
        vec3 p = position;
        // slow convection: sideways wander plus a gentle sink that wraps
        p.x += sin(uTime * 0.20 + aSeed) * 0.9;
        p.z += cos(uTime * 0.17 + aSeed * 1.7) * 0.9;
        p.y = uMinY + mod(p.y - uMinY - uTime * 0.28 + aSeed, uSpan);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        // twinkle as they tumble through the light
        vFade = 0.35 + 0.65 * pow(abs(sin(uTime * 0.9 + aSeed * 3.1)), 2.0);
        gl_PointSize = aSize * (26.0 / max(0.6, -mv.z));
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */`
      uniform vec3 uColor;
      varying float vFade;
      void main() {
        vec2 d = gl_PointCoord - 0.5;
        float a = smoothstep(0.5, 0.0, length(d)) * vFade * 0.34;
        gl_FragColor = vec4(uColor * a, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = 2;
  return { points, update: (t) => { mat.uniforms.uTime.value = t; } };
}

// ------------------------------------------------------------------ embers ---

/**
 * Sparks rising off every torch in the arena, in one GPU-animated draw call.
 * Each ember loops on its own period, so no two braziers pulse together.
 */
export function createEmbers(sources, { perSource = 26, rise = 4.2, color = 0xff9a3c } = {}) {
  const count = sources.length * perSource;
  const pos = new Float32Array(count * 3);
  const seed = new Float32Array(count);
  const rng = mulberry32(31337);
  for (let s = 0; s < sources.length; s++) {
    const [x, y, z] = sources[s];
    for (let k = 0; k < perSource; k++) {
      const i = s * perSource + k;
      pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
      seed[i] = rng() * 100;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));

  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(color) }, uRise: { value: rise } },
    vertexShader: /* glsl */`
      attribute float aSeed;
      uniform float uTime, uRise;
      varying float vLife;
      void main() {
        float period = 2.4 + fract(aSeed * 0.37) * 2.6;
        float t = fract((uTime + aSeed) / period);   // 0..1 lifetime
        vLife = t;
        vec3 p = position;
        p.y += t * uRise;
        // widen and wobble as the thermal loses coherence
        float spread = t * 0.9;
        p.x += sin(aSeed * 6.28 + t * 7.0) * spread;
        p.z += cos(aSeed * 4.11 + t * 6.1) * spread;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = (1.0 - t * 0.65) * 5.0 * (90.0 / max(0.6, -mv.z));
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */`
      uniform vec3 uColor;
      varying float vLife;
      void main() {
        vec2 d = gl_PointCoord - 0.5;
        float m = smoothstep(0.5, 0.05, length(d));
        // flare in fast, cool and die out slowly
        float a = m * smoothstep(0.0, 0.12, vLife) * pow(1.0 - vLife, 1.6);
        vec3 c = mix(uColor, vec3(0.45, 0.06, 0.02), vLife);
        gl_FragColor = vec4(c * a, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = 2;
  return { points, update: (t) => { mat.uniforms.uTime.value = t; } };
}

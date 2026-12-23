import * as THREE from 'three';

// Strips of light: every bolt of lightning in the air, in one draw call.
//
// A GL line is one pixel wide however close you stand to it, so a bolt is a
// strip that turns to face the eye, wide enough for its glow, with a thread
// down the middle too bright to look at. They are written again from scratch
// each frame because that is what lightning does anyway.
const MAX_POINTS = 2400;

const VERT = /* glsl */`
  attribute float aSide; attribute vec4 aTint;
  varying float vU; varying vec4 vC;
  void main() { vU = aSide; vC = aTint; gl_Position = projectionMatrix * viewMatrix * vec4( position, 1.0 ); }
`;
const FRAG = /* glsl */`
  varying float vU; varying vec4 vC;
  void main() {
    float u = vU * vU, edge = 1.0 - u;
    float thread = exp( - u * 170.0 ), sheath = exp( - u * 16.0 );
    float lum = dot( vC.rgb, vec3( 0.33 ) );
    gl_FragColor = vec4( ( vC.rgb * ( sheath * 0.55 + edge * edge * 0.10 ) + mix( vC.rgb, vec3( lum ), 0.75 ) * thread * 5.0 ) * vC.a, 0.0 );
  }
`;

const _seg = new THREE.Vector3(), _view = new THREE.Vector3(), _side = new THREE.Vector3(), _last = new THREE.Vector3();
const _c = new THREE.Color();

export class Ribbons {
  constructor(scene) {
    const n = MAX_POINTS * 2;
    this.pos = new Float32Array(n * 3);
    this.tint = new Float32Array(n * 4);
    const side = new Float32Array(n);
    for (let i = 0; i < n; i++) side[i] = i % 2 ? 1 : -1;
    this.index = new Uint16Array(MAX_POINTS * 6);
    const g = this.geometry = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aTint', new THREE.BufferAttribute(this.tint, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
    g.setIndex(new THREE.BufferAttribute(this.index, 1).setUsage(THREE.DynamicDrawUsage));
    g.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false,
      side: THREE.DoubleSide, toneMapped: false, blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    scene.add(this.mesh);
    this._n = this._i = 0;
  }

  begin() { this._n = this._i = 0; }

  // A strip through `count` points. `from` and `to` say how bright it is at
  // either end; it narrows with them.
  strip(path, count, eye, halfWidth, color, strength = 1, from = 1, to = 1) {
    if (count < 2 || this._n + count > MAX_POINTS) return;
    _c.set(color);
    const p = this.pos, t = this.tint, ix = this.index, base = this._n * 2;
    for (let i = 0; i < count; i++) {
      const at = path[i], v = i / (count - 1), k = from + (to - from) * v;
      _seg.subVectors(path[Math.min(i + 1, count - 1)], path[Math.max(i - 1, 0)]);
      _view.subVectors(at, eye);
      _side.crossVectors(_seg, _view);
      // end on there is no sideways: keep the last one there was
      if (_side.lengthSq() < 1e-8) _side.copy(_last); else _side.normalize();
      if (i && _side.dot(_last) < 0) _side.negate();
      _last.copy(_side);
      _side.multiplyScalar(halfWidth * (0.45 + 0.55 * k));
      const a = (base + i * 2) * 3, b = (base + i * 2) * 4;
      p[a] = at.x - _side.x; p[a + 1] = at.y - _side.y; p[a + 2] = at.z - _side.z;
      p[a + 3] = at.x + _side.x; p[a + 4] = at.y + _side.y; p[a + 5] = at.z + _side.z;
      for (let e = 0; e < 8; e += 4) {
        t[b + e] = _c.r; t[b + e + 1] = _c.g; t[b + e + 2] = _c.b; t[b + e + 3] = strength * k;
      }
      if (i < count - 1) {
        const q = base + i * 2;
        ix[this._i++] = q; ix[this._i++] = q + 1; ix[this._i++] = q + 2;
        ix[this._i++] = q + 1; ix[this._i++] = q + 3; ix[this._i++] = q + 2;
      }
    }
    this._n += count;
  }

  end() {
    const g = this.geometry;
    g.setDrawRange(0, this._i);
    if (!this._i) return;
    const { position, aTint } = g.attributes;
    position.clearUpdateRanges(); position.addUpdateRange(0, this._n * 6); position.needsUpdate = true;
    aTint.clearUpdateRanges(); aTint.addUpdateRange(0, this._n * 8); aTint.needsUpdate = true;
    g.index.clearUpdateRanges(); g.index.addUpdateRange(0, this._i); g.index.needsUpdate = true;
  }
}

// The way lightning goes from one place to another: halve the way, push the
// middle aside, and do the same to both halves with half the push. Points are
// written into `out` (vectors in it are reused); returns how many.
const _d = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0), EAST = new THREE.Vector3(1, 0, 0);
export function forkedPath(out, from, to, levels, push) {
  const n = (1 << levels) + 1;
  while (out.length < n) out.push(new THREE.Vector3());
  out[0].copy(from); out[n - 1].copy(to);
  _d.subVectors(to, from);
  const len = _d.length() || 1;
  _a.crossVectors(_d, Math.abs(_d.y) > len * 0.95 ? EAST : UP).normalize();
  _b.crossVectors(_d, _a).normalize();
  let amp = push * len;
  for (let step = n - 1; step > 1; step >>= 1) {
    for (let i = step >> 1; i < n; i += step) {
      const p = out[i].addVectors(out[i - (step >> 1)], out[i + (step >> 1)]).multiplyScalar(0.5);
      p.addScaledVector(_a, (Math.random() - 0.5) * amp).addScaledVector(_b, (Math.random() - 0.5) * amp);
    }
    amp *= 0.54;
  }
  return n;
}

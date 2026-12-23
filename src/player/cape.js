import * as THREE from 'three';
import { bindWorldLight, worldLightKey } from '../world/lightVolume.js';

// The mage's cape. The camera spends the whole run looking at it, so it is the
// one piece of cloth in the game that is really simulated: a net of points hung
// from the shoulders, falling, dragged by the air it is pulled through and kept
// off the legs. Nobody animates it. A dash streams it out flat, a fall lifts it
// overhead and a sudden turn wraps it, because that is what cloth does.
//
// The net lives in world space and is far coarser than what is drawn: a smooth
// sheet is spun over it each frame, with the pleats folded in on top.

const COLS = 9, ROWS = 11, FINE = 4;              // net, and sheet cells per net cell
const NU = (COLS - 1) * FINE, NV = (ROWS - 1) * FINE;
const TOP = 0.50, HEM = 1.06, LENGTH = 1.29;      // metres
const STEP = 1 / 100, DRAG = 1.3, LIFT = 0.85, GRAVITY = 9.8;

/**
 * body: rows of [y, half width, half depth, centre z], top to bottom — what the
 * cape has to hang outside of, in the space of the model's feet.
 * pins(i / (COLS - 1)) -> [x, y, z]: where the collar holds it, same space.
 */
export class Cape {
  constructor({ body, pins, anchor }) {
    this.body = body;
    this.anchor = anchor;                          // the bone the collar rides on
    this.held = Array.from({ length: COLS }, (_, i) => new THREE.Vector3(...pins(i / (COLS - 1))));
    const n = COLS * ROWS;
    this.p = new Float32Array(n * 3);
    this.q = new Float32Array(n * 3);              // where each point was a step ago
    this.pin = Array.from({ length: COLS }, () => new THREE.Vector3());
    this.pinWas = Array.from({ length: COLS }, () => new THREE.Vector3());
    this.root = new THREE.Vector3();
    this.rootWas = new THREE.Vector3();
    this.left = 0;
    this.t = 0;
    this.settled = false;

    const width = (v) => TOP + (HEM - TOP) * Math.pow(v, 0.8);
    this.links = [];
    const link = (a, b, k) => this.links.push([a, b, k]);
    for (let j = 0; j < ROWS; j++) for (let i = 0; i < COLS; i++) {
      const a = j * COLS + i;
      if (i < COLS - 1) link(a, a + 1, 0);
      if (j < ROWS - 1) link(a, a + COLS, 0);
      if (i < COLS - 1 && j < ROWS - 1) { link(a, a + COLS + 1, 0); link(a + 1, a + COLS, 0); }
      if (j < ROWS - 2) link(a, a + COLS * 2, 1);  // keeps it from folding flat
    }
    const flat = (k) => { const v = Math.floor(k / COLS) / (ROWS - 1); return [((k % COLS) / (COLS - 1) - 0.5) * width(v), v * LENGTH]; };
    this.la = Uint16Array.from(this.links, (l) => l[0]);
    this.lb = Uint16Array.from(this.links, (l) => l[1]);
    this.ln = Float32Array.from(this.links, ([a, b]) => { const A = flat(a), B = flat(b); return Math.hypot(A[0] - B[0], A[1] - B[1]); });
    this.lk = Float32Array.from(this.links, (l) => (l[2] ? 0.12 : 1));
    this.links = null;

    this.geo = sheet();
    this.mat = capeMaterial();
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.castShadow = true;
    this.inv = new THREE.Matrix4();
  }

  /** Let go of wherever it was and hang still. */
  reset() { this.settled = false; }

  /** Call once the bones are posed. `legs`: how far each knee is thrown back, metres. */
  update(dt, root, yaw, { grounded = true, legs = null, wind = 0 } = {}) {
    this.anchor.updateWorldMatrix(true, false);
    const m = this.anchor.matrixWorld, rest = this.anchor.userData.restWorld;
    for (let i = 0; i < COLS; i++) {
      this.pinWas[i].copy(this.pin[i]);
      this.pin[i].copy(this.held[i]).sub(rest).applyMatrix4(m);
    }
    this.rootWas.copy(this.root);
    this.root.copy(root);
    if (!this.settled) {
      this.drop(yaw);
      for (let i = 0; i < 90; i++) this.step(1, root, yaw, grounded, legs, 0);
      this.settled = true;
    } else if (this.root.distanceToSquared(this.rootWas) > 6) {
      // put somewhere else entirely: the cape goes too, as it was
      const dx = this.root.x - this.rootWas.x, dy = this.root.y - this.rootWas.y, dz = this.root.z - this.rootWas.z;
      for (const a of [this.p, this.q]) for (let i = 0; i < a.length; i += 3) { a[i] += dx; a[i + 1] += dy; a[i + 2] += dz; }
      for (let i = 0; i < COLS; i++) this.pinWas[i].copy(this.pin[i]);
      this.rootWas.copy(this.root);
    }
    this.left = Math.min(this.left + dt, STEP * 5);
    const n = Math.floor(this.left / STEP);
    this.left -= n * STEP;
    for (let s = 1; s <= n; s++) this.step(s / n, root, yaw, grounded, legs, wind);
    this.weave();
  }

  drop(yaw) {
    const sy = Math.sin(yaw), cy = Math.cos(yaw);
    for (let j = 0; j < ROWS; j++) for (let i = 0; i < COLS; i++) {
      const k = (j * COLS + i) * 3, P = this.pin[i], v = j / (ROWS - 1), out = v * 0.28;
      this.p[k] = P.x - sy * out; this.p[k + 1] = P.y - v * LENGTH * 0.97; this.p[k + 2] = P.z - cy * out;
    }
    this.q.set(this.p);
    for (let i = 0; i < COLS; i++) this.pinWas[i].copy(this.pin[i]);
  }

  step(f, root, yaw, grounded, legs, wind) {
    const { p, q, body } = this, h = STEP;
    this.t += h;
    const t = this.t, rx = this.rootWas.x + (root.x - this.rootWas.x) * f, ry = this.rootWas.y + (root.y - this.rootWas.y) * f, rz = this.rootWas.z + (root.z - this.rootWas.z) * f;
    // fall, and be slowed by still air — which is all the wind a runner feels
    const keep = 1 - DRAG * h, sink = 1 - LIFT * h;
    for (let j = 1; j < ROWS; j++) for (let i = 0; i < COLS; i++) {
      const k = (j * COLS + i) * 3, v = j / (ROWS - 1);
      const vx = p[k] - q[k], vy = p[k + 1] - q[k + 1], vz = p[k + 2] - q[k + 2];
      q[k] = p[k]; q[k + 1] = p[k + 1]; q[k + 2] = p[k + 2];
      // ripples run down it from the collar, harder the faster the air goes by
      const speed = Math.min(12, Math.sqrt(vx * vx + vy * vy + vz * vz) / h);
      const gust = (0.35 + wind + speed * 0.62) * v;
      const a = Math.sin(t * (3.1 + speed * 0.9) - v * 7.5 + i * 0.55) + 0.6 * Math.sin(t * (5.3 + speed * 1.7) - v * 12 - i * 0.9);
      const b = Math.cos(t * (2.3 + speed * 0.7) - v * 5 + i * 0.8);
      p[k] += vx * keep + a * gust * h * h * 1.6;
      p[k + 1] += vy * sink + (b * gust * 0.7 - GRAVITY) * h * h;
      p[k + 2] += vz * keep + (b * 0.9 + a * 0.6) * gust * h * h * 1.6;
    }
    for (let i = 0; i < COLS; i++) {
      const A = this.pinWas[i], B = this.pin[i];
      p[i * 3] = A.x + (B.x - A.x) * f; p[i * 3 + 1] = A.y + (B.y - A.y) * f; p[i * 3 + 2] = A.z + (B.z - A.z) * f;
    }

    const { la, lb, ln, lk } = this, sy = Math.sin(yaw), cy = Math.cos(yaw);
    for (let it = 0; it < 3; it++) {
      for (let c = 0; c < la.length; c++) {
        const a = la[c] * 3, b = lb[c] * 3;
        const dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], dz = p[b + 2] - p[a + 2];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz) + 1e-6;
        // cloth pulls but does not push: it is free to bunch up
        const g = (d - ln[c]) / d * (d > ln[c] ? 1 : 0.15) * lk[c];
        if (a < COLS * 3) { p[b] -= dx * g; p[b + 1] -= dy * g; p[b + 2] -= dz * g; continue; }
        const e = g * 0.5;
        p[a] += dx * e; p[a + 1] += dy * e; p[a + 2] += dz * e;
        p[b] -= dx * e; p[b + 1] -= dy * e; p[b + 2] -= dz * e;
      }
      for (let j = 1; j < ROWS; j++) for (let i = 0; i < COLS; i++) {
        const k = (j * COLS + i) * 3;
        // never further from the collar than the cloth is long
        const v = j / (ROWS - 1), reach = v * LENGTH * 1.03;
        // a sudden start cracks it like a whip, and wool this heavy does not go
        // over the mage's head for that
        const up = p[k + 1] - p[i * 3 + 1] + 0.12 * v;
        if (up > 0) { p[k + 1] -= up * 0.35; q[k + 1] += (p[k + 1] - q[k + 1]) * 0.2; }
        const dx = p[k] - p[i * 3], dy = p[k + 1] - p[i * 3 + 1], dz = p[k + 2] - p[i * 3 + 2];
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > reach * reach) { const s = reach / Math.sqrt(d2); p[k] = p[i * 3] + dx * s; p[k + 1] = p[i * 3 + 1] + dy * s; p[k + 2] = p[i * 3 + 2] + dz * s; }
        // and never through the mage. x, z in the body's own frame:
        const wx = p[k] - rx, wz = p[k + 2] - rz;
        let y = p[k + 1] - ry, x = wx * cy - wz * sy, z = wx * sy + wz * cy;
        if (grounded && y < 0.025) { y = 0.025; q[k] += (p[k] - q[k]) * 0.5; q[k + 2] += (p[k + 2] - q[k + 2]) * 0.5; }
        if (y > body[body.length - 1][0] - 0.3 && y < body[0][0] + 0.1) {
          let r = 0;
          while (r < body.length - 2 && y < body[r + 1][0]) r++;
          const A = body[r], B = body[r + 1], s = Math.max(0, Math.min(1, (A[0] - y) / (A[0] - B[0])));
          const hw = A[1] + (B[1] - A[1]) * s;
          let hd = A[2] + (B[2] - A[2]) * s;
          const cz = A[3] + (B[3] - A[3]) * s;
          if (legs) { const side = Math.max(0, Math.min(1, x / 0.36 + 0.5)); hd += Math.max(0, legs[0] * side + legs[1] * (1 - side)) * Math.max(0, Math.min(1.7, (0.92 - y) / 0.42)); }
          const ez = z - cz, e = (x * x) / (hw * hw) + (ez * ez) / (hd * hd);
          if (e < 1) {
            const s2 = 1 / Math.sqrt(Math.max(e, 0.02));
            x *= Math.min(s2, 1.6); z = cz + (ez < 0 ? ez * s2 : -hd * Math.sqrt(Math.max(0, 1 - Math.min(1, (x * x) / (hw * hw)))));
          }
        }
        // behind the shoulders is where a cape stays
        const front = -0.03 + Math.max(0, Math.abs(x) - 0.30) * 0.5;
        if (z > front) z = front;
        p[k] = rx + x * cy + z * sy; p[k + 1] = ry + y; p[k + 2] = rz - x * sy + z * cy;
      }
    }
  }

  // Spin the sheet: a smooth surface through the net, pleated, in the space of
  // whatever the mesh hangs from.
  weave() {
    this.mesh.updateWorldMatrix(true, false);
    const m = this.inv.copy(this.mesh.matrixWorld).invert().elements, { p } = this;
    const pos = this.geo.attributes.position.array, nor = this.geo.attributes.normal.array;
    const { rows, jag } = this.geo.userData;
    const W = NU + 1;
    for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) {
      // the hem is torn: each column runs out at its own length
      const v = rows[j] * (1 - jag[i] * rows[j] * rows[j]) * (ROWS - 1);
      const u = i / FINE, c = Math.min(COLS - 2, Math.floor(u)), r = Math.min(ROWS - 2, Math.floor(v));
      bspline(u - c, BU); bspline(v - r, BV);
      let x = 0, y = 0, z = 0;
      for (let b = 0; b < 4; b++) {
        // past the edge the curve carries on straight, so the edge stays put
        const rr = r + b - 1;
        for (let a = 0; a < 4; a++) {
          const cc = c + a - 1, w = BU[a] * BV[b];
          const c0 = cc < 0 ? 0 : cc >= COLS ? COLS - 1 : cc, r0 = rr < 0 ? 0 : rr >= ROWS ? ROWS - 1 : rr;
          const k = (r0 * COLS + c0) * 3;
          let px = p[k], py = p[k + 1], pz = p[k + 2];
          if (cc !== c0) { const o = k + (cc < 0 ? 3 : -3); px += px - p[o]; py += py - p[o + 1]; pz += pz - p[o + 2]; }
          if (rr !== r0) { const o = k + (rr < 0 ? 3 : -3) * COLS; px += px - p[o]; py += py - p[o + 1]; pz += pz - p[o + 2]; }
          x += px * w; y += py * w; z += pz * w;
        }
      }
      const o = (j * W + i) * 3;
      pos[o] = m[0] * x + m[4] * y + m[8] * z + m[12];
      pos[o + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
      pos[o + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
    }
    normals(pos, nor, W);
    // pleats, pushed out along the smooth normal and then shaded for real
    const { pleat } = this.geo.userData;
    for (let k = 0, o = 0; k < pleat.length; k++, o += 3) { pos[o] += nor[o] * pleat[k]; pos[o + 1] += nor[o + 1] * pleat[k]; pos[o + 2] += nor[o + 2] * pleat[k]; }
    normals(pos, nor, W);
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.normal.needsUpdate = true;
  }
}

const BU = new Float64Array(4), BV = new Float64Array(4);
function bspline(t, w) {
  const s = 1 - t;
  w[0] = s * s * s / 6;
  w[1] = (3 * t * t * t - 6 * t * t + 4) / 6;
  w[2] = (3 * s * s * s - 6 * s * s + 4) / 6;
  w[3] = t * t * t / 6;
}

function normals(pos, nor, W) {
  for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) {
    const l = (j * W + (i ? i - 1 : 0)) * 3, r = (j * W + (i < NU ? i + 1 : NU)) * 3;
    const u = ((j ? j - 1 : 0) * W + i) * 3, d = ((j < NV ? j + 1 : NV) * W + i) * 3;
    const ax = pos[d] - pos[u], ay = pos[d + 1] - pos[u + 1], az = pos[d + 2] - pos[u + 2];
    const bx = pos[r] - pos[l], by = pos[r + 1] - pos[l + 1], bz = pos[r + 2] - pos[l + 2];
    const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx, s = 1 / (Math.sqrt(x * x + y * y + z * z) + 1e-9);
    const o = (j * W + i) * 3;
    nor[o] = x * s; nor[o + 1] = y * s; nor[o + 2] = z * s;
  }
}

function sheet() {
  const W = NU + 1, n = W * (NV + 1), geo = new THREE.BufferGeometry();
  const uv = new Float32Array(n * 2), pleat = new Float32Array(n), idx = [];
  // rows crowd toward the collar and the hem, where the shape changes fastest
  const rows = Float32Array.from({ length: NV + 1 }, (_, j) => j / NV);
  const jag = Float32Array.from({ length: W }, (_, i) => {
    const r = Math.sin(i * 12.9898) * 43758.5453, f = r - Math.floor(r);
    return 0.012 + f * f * 0.055 + (i % 11 === 6 || i === 19 ? 0.115 : 0) + 0.03 * (1 + Math.sin(i * 0.8));
  });
  for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) {
    const k = j * W + i, u = i / NU, v = j / NV;
    uv[k * 2] = u; uv[k * 2 + 1] = 1 - v * (1 - jag[i] * v * v);
    // gathered at the collar into five deep folds that relax on the way down
    const f = Math.cos(u * Math.PI * 2 * 5.5) * 0.7 + Math.cos(u * Math.PI * 2 * 9 + 1.3) * 0.3;
    pleat[k] = f * (0.016 + 0.020 * v) * Math.min(1, v * 9) * Math.sin(Math.PI * Math.min(1, Math.max(0, u * 1.06 - 0.03))) ** 0.4;
  }
  for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) {
    const a = j * W + i, b = a + 1, c = a + W + 1, d = a + W;
    idx.push(a, d, b, b, d, c);
  }
  const dyn = () => { const a = new THREE.BufferAttribute(new Float32Array(n * 3), 3); a.setUsage(THREE.DynamicDrawUsage); return a; };
  geo.setAttribute('position', dyn());
  geo.setAttribute('normal', dyn());
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, -0.3), 2.2);
  geo.userData = { rows, jag, pleat };
  return geo;
}

// --------------------------------------------------------------- the cloth ---

function capeMaterial() {
  const { map, thread } = capeTextures();
  const fx = { glow: { value: 0.35 }, lining: { value: new THREE.Color(0.105, 0.012, 0.028) } };
  const mat = new THREE.MeshStandardMaterial({ map, roughness: 0.92, side: THREE.DoubleSide });
  mat.onBeforeCompile = (shader) => {
    bindWorldLight(shader);
    Object.assign(shader.uniforms, { uThread: { value: thread }, uGlow: fx.glow, uLining: fx.lining });
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uThread; uniform float uGlow; uniform vec3 uLining;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec3 cth = texture2D( uThread, vMapUv ).rgb;   // r gold wire, g the sigil's silk, b weave
        diffuseColor.rgb = gl_FrontFacing ? diffuseColor.rgb * ( 0.72 + cth.b * 0.56 ) : uLining * ( 0.6 + cth.b * 0.8 );
        if ( ! gl_FrontFacing ) cth *= 0.0;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix( 0.92, 0.36, cth.r );')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = cth.r * 0.85;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = vec3( 0.42, 0.26, 1.0 ) * cth.g * uGlow;')
      .replace('#include <opaque_fragment>', `
        // wool has a nap: it catches light along the edge of every fold
        float cedge = 1.0 - saturate( dot( normal, geometryViewDir ) );
        outgoingLight += cedge * cedge * ( irradiance * ( 0.035 + diffuseColor.rgb * 0.55 ) + vec3( 0.010, 0.007, 0.026 ) );
        #include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => `${worldLightKey()}|cape`;
  mat.fx = fx;
  return mat;
}

let cloth = null;
function capeTextures() {
  if (cloth) return cloth;
  const W = 512, H = 640;
  // read back below, so drawn on the CPU: a canvas on the GPU would have to wait
  // its turn behind the light bake first
  const make = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return c.getContext('2d', { willReadFrequently: true }); };
  const wire = make(), silk = make(), dye = make();

  // --- the dye: indigo going to dust and soot at the hem
  const g = dye.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#2c2050'); g.addColorStop(0.45, '#352562'); g.addColorStop(0.82, '#2a1d4a'); g.addColorStop(1, '#231d2c');
  dye.fillStyle = g; dye.fillRect(0, 0, W, H);

  // --- gold wire: a border down both sides and round the hem, and a field of
  // small quatrefoils you only notice up close
  for (const c of [wire, silk]) { c.fillStyle = '#000'; c.fillRect(0, 0, W, H); c.lineJoin = 'round'; c.lineCap = 'round'; }
  const gold = (w, a = 1) => { wire.lineWidth = w; wire.strokeStyle = `rgba(255,255,255,${a})`; wire.fillStyle = `rgba(255,255,255,${a})`; };
  gold(5); wire.strokeRect(9, -20, W - 18, H - 40);
  gold(2.2); wire.strokeRect(45, -20, W - 90, H - 78);
  const motif = (x, y, r, turn) => {
    wire.save(); wire.translate(x, y); wire.rotate(turn);
    gold(2.4);
    wire.beginPath(); wire.moveTo(0, -r); wire.lineTo(r * 0.62, 0); wire.lineTo(0, r); wire.lineTo(-r * 0.62, 0); wire.closePath(); wire.stroke();
    wire.beginPath(); wire.arc(0, 0, r * 0.2, 0, 7); wire.fill();
    for (const s of [-1, 1]) { wire.beginPath(); wire.arc(0, s * r * 1.32, r * 0.34, s > 0 ? Math.PI : 0, s > 0 ? Math.PI * 2 : Math.PI); wire.stroke(); }
    wire.restore();
  };
  for (let y = 26; y < H - 70; y += 37) { motif(27, y, 13, 0); motif(W - 27, y, 13, 0); }
  for (let x = 63; x < W - 40; x += 38.6) motif(x, H - 39, 13, Math.PI / 2);
  for (let y = 40, r = 0; y < H - 80; y += 34, r++) for (let x = 72 + (r % 2) * 20; x < W - 60; x += 40) {
    if (Math.hypot(x - W / 2, y - H * 0.43) < 152) continue;
    gold(1.2, 0.30);
    for (let q = 0; q < 4; q++) { const a = q * Math.PI / 2; wire.beginPath(); wire.arc(x + Math.cos(a) * 3.4, y + Math.sin(a) * 3.4, 3.2, 0, 7); wire.stroke(); }
  }

  // --- the sigil, worked large across the shoulders. Gold outline, silk that
  // lights when the mage draws on it
  const cx = W / 2, cy = H * 0.43, star = (c, n, k, r, turn) => {
    c.beginPath();
    for (let i = 0; i <= n; i++) { const a = turn + (i * k / n) * Math.PI * 2; c[i ? 'lineTo' : 'moveTo'](cx + Math.sin(a) * r, cy - Math.cos(a) * r); }
    c.closePath(); c.stroke();
  };
  const ring = (c, r) => { c.beginPath(); c.arc(cx, cy, r, 0, 7); c.stroke(); };
  silk.strokeStyle = silk.fillStyle = '#fff';
  gold(4); ring(wire, 138); gold(2); ring(wire, 128); ring(wire, 104);
  silk.lineWidth = 6; star(silk, 7, 3, 101, 0);
  gold(1.6); star(wire, 7, 3, 101, 0);
  silk.lineWidth = 3; ring(silk, 42);
  gold(2.4); ring(wire, 50);
  // an eye at the centre of it
  silk.lineWidth = 4;
  silk.beginPath(); silk.moveTo(cx - 32, cy); silk.quadraticCurveTo(cx, cy - 30, cx + 32, cy); silk.quadraticCurveTo(cx, cy + 30, cx - 32, cy); silk.stroke();
  silk.beginPath(); silk.ellipse(cx, cy, 6, 13, 0, 0, 7); silk.fill();
  // runes between the rings
  const RUNES = [[[0, -1, 0, 1], [0, -1, 0.7, -0.4]], [[-0.5, -1, -0.5, 1], [-0.5, 0, 0.5, -1], [-0.5, 0, 0.5, 1]], [[-0.6, 1, 0, -1], [0, -1, 0.6, 1]],
    [[0, -1, 0, 1], [-0.6, -0.4, 0.6, 0.4]], [[-0.5, -1, -0.5, 1], [0.5, -1, 0.5, 1], [-0.5, -0.4, 0.5, 0.4]], [[0, -1, 0.6, 0], [0.6, 0, 0, 1], [0, 1, -0.6, 0], [-0.6, 0, 0, -1]], [[-0.4, -1, 0.4, -0.2], [0.4, -0.2, -0.4, 0.3], [-0.4, 0.3, 0.4, 1]]];
  for (let i = 0; i < 14; i++) {
    const a = (i + 0.5) / 14 * Math.PI * 2;
    silk.save(); silk.translate(cx + Math.sin(a) * 116, cy - Math.cos(a) * 116); silk.rotate(a); silk.lineWidth = 2.6;
    for (const [x0, y0, x1, y1] of RUNES[(i * 3) % 7]) { silk.beginPath(); silk.moveTo(x0 * 7, y0 * 7.5); silk.lineTo(x1 * 7, y1 * 7.5); silk.stroke(); }
    silk.restore();
  }
  // a tapering drop below it, down toward the hem
  gold(2.4);
  wire.beginPath(); wire.moveTo(cx - 16, cy + 146); wire.quadraticCurveTo(cx - 4, cy + 200, cx, cy + 262); wire.quadraticCurveTo(cx + 4, cy + 200, cx + 16, cy + 146); wire.stroke();
  silk.beginPath(); silk.arc(cx, cy + 162, 5, 0, 7); silk.fill();

  // --- one RGB texture out of the three
  const w = wire.getImageData(0, 0, W, H).data, s = silk.getImageData(0, 0, W, H).data, out = new Uint8Array(W * H * 4);
  const colour = dye.getImageData(0, 0, W, H), col = colour.data;
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const worn = Array.from({ length: 24 * 30 }, rand);
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i += 4) {
    const v = y / H, dust = Math.max(0, v - 0.72) / 0.28;
    const gx = x / W * 23, gy = y / H * 29, a = Math.floor(gx), b = Math.floor(gy), fx = gx - a, fy = gy - b;
    const n = (worn[b * 24 + a] * (1 - fx) + worn[b * 24 + a + 1] * fx) * (1 - fy) + (worn[(b + 1) * 24 + a] * (1 - fx) + worn[(b + 1) * 24 + a + 1] * fx) * fy;
    // the metal has rubbed off here and there, most of all where it drags
    const keep = Math.min(1, Math.max(0, 1.5 - n * 0.7 - dust * n * 1.3));
    const wi = (w[i] / 255) * keep, si = s[i] / 255;
    out[i] = wi * 255; out[i + 1] = si * 255; out[i + 2] = 255 * (0.36 + n * 0.32 + 0.16 * (((x + y) >> 1) % 2) + 0.12 * rand()); out[i + 3] = 255;
    const m = dust * dust * (0.35 + n * 0.75);
    for (let q = 0; q < 3; q++) {
      let c = col[i + q] * (1 - m) + [64, 55, 50][q] * m * 0.62;
      c = c * (1 - wi) + [224, 172, 88][q] * wi;
      col[i + q] = c * (1 - si) + [168, 160, 216][q] * si;
    }
  }
  dye.putImageData(colour, 0, 0);
  const map = new THREE.CanvasTexture(dye.canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const thread = new THREE.DataTexture(out, W, H, THREE.RGBAFormat);
  thread.flipY = true;
  thread.magFilter = THREE.LinearFilter;
  thread.minFilter = THREE.LinearMipmapLinearFilter;
  thread.generateMipmaps = true;
  thread.anisotropy = 4;
  thread.needsUpdate = true;
  cloth = { map, thread };
  return cloth;
}

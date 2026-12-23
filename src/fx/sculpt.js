import * as THREE from 'three';

// Modelling in code.
//
// Flesh is a signed distance field: tapered limbs and ellipsoids that melt into
// one another the way clay does, meshed at load with surface nets. Horn, cloth
// and metal are lofted instead, because nothing thinner than a voxel survives a
// distance field. Everything a body is made of lands in one geometry, already
// weighted to its bones — so a whole demon, horns and all, bends at the joints
// and still costs the renderer a single draw call.
//
// A `look` is what a surface is made of:
//   c      linear colour
//   heat   0..1, how far the glow in the cracks shows through
//   lamp   0..1, how much of the piece's lamp it emits (eyes, throat, hands)
//   rough, metal

const DEFAULT = { c: [0.2, 0.2, 0.2], heat: 0, lamp: 0, rough: 0.8, metal: 0 };
const twinOf = (name) => (name.endsWith('R') ? name.slice(0, -1) + 'L' : name);

export class Sculpt {
  /** joints: { name: [parent | null, x, y, z] } in the bind pose, parents first. */
  constructor(joints) {
    this.joints = joints;
    this.names = Object.keys(joints);
    this.index = Object.fromEntries(this.names.map((n, i) => [n, i]));
    this.pos = []; this.nor = []; this.col = []; this.skin = [];
    this.jnt = []; this.wgt = []; this.idx = [];
    this.flip = false;
    this.lampId = 0;
  }

  /** Run it for the right-hand side, then again in the mirror for the left. */
  both(fn) { fn(); this.flip = !this.flip; fn(); this.flip = !this.flip; }

  /** Everything drawn inside emits lamp number `id`. */
  lamp(id, fn) { const was = this.lampId; this.lampId = id; fn(); this.lampId = was; }

  // weights: [[bone name, w], …], any scale
  vert(p, n, look, weights) {
    const s = this.flip ? -1 : 1;
    this.pos.push(p[0] * s, p[1], p[2]);
    this.nor.push(n[0] * s, n[1], n[2]);
    this.col.push(...look.c);
    this.skin.push(look.heat, this.lampId + Math.min(0.99, look.lamp), look.rough, look.metal);
    const w = weights.length > 4 ? [...weights].sort((a, b) => b[1] - a[1]).slice(0, 4) : weights;
    let sum = 0;
    for (const x of w) sum += x[1];
    for (let i = 0; i < 4; i++) {
      this.jnt.push(w[i] ? this.index[this.flip ? twinOf(w[i][0]) : w[i][0]] : 0);
      this.wgt.push(w[i] ? w[i][1] / sum : 0);
    }
    return this.pos.length / 3 - 1;
  }

  tri(a, b, c) { if (this.flip) this.idx.push(a, c, b); else this.idx.push(a, b, c); }

  // -------------------------------------------------------------- flesh ---

  /**
   * Sculpt one lump. `draw(brush)` lays strokes down in order:
   *   brush.limb(bone, a, b, ra, rb, opt)   opt.belly swells the middle
   *   brush.ball(bone, centre, r | [rx, ry, rz], opt)   opt.turn: euler angles
   * opt.k is how far a stroke melts into what is already there, opt.cut carves
   * instead of adding, opt.look is its surface. A stroke off the midline is laid
   * down on both sides unless opt.twin is false.
   */
  flesh(cell, draw, { look = {}, soft = 0.035, shape = null, paint = null, ao = 1 } = {}) {
    const ops = [];
    const base = { ...DEFAULT, ...look };
    const lay = (bone, a, o, make) => {
      const stroke = (sx, name) => ops.push({
        kind: 0, cut: !!o.cut, k: o.k ?? 0.05, bone: this.index[name], name,
        ax: a[0] * sx, ay: a[1], az: a[2], bx: 0, by: 0, bz: 0, il2: 0, ra: 0, rb: 0, belly: 0, m: null,
        look: { ...base, ...o.look }, own: !!o.look, ...make(sx),
      });
      stroke(1, bone);
      if (o.twin ?? (a[0] !== 0 || bone.endsWith('R'))) stroke(-1, twinOf(bone));
    };
    draw({
      limb: (bone, a, b, ra, rb, o = {}) => lay(bone, a, o, (sx) => {
        const bx = (b[0] - a[0]) * sx, by = b[1] - a[1], bz = b[2] - a[2];
        return { bx, by, bz, il2: 1 / (bx * bx + by * by + bz * bz), ra, rb, belly: o.belly ?? 0 };
      }),
      ball: (bone, c, r, o = {}) => lay(bone, c, o, (sx) => {
        const [bx, by, bz] = Array.isArray(r) ? r : [r, r, r];
        let m = null;
        if (o.turn) {
          const e = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(o.turn[0], o.turn[1] * sx, o.turn[2] * sx)).elements;
          m = [e[0], e[1], e[2], e[4], e[5], e[6], e[8], e[9], e[10]];
        }
        return { kind: 1, bx, by, bz, m };
      }),
    });

    const field = shape
      ? (list, x, y, z) => melt(list, x, y, z) + shape(x, y, z)
      : melt;

    // --- where the lump is
    const lo = [9, 9, 9], hi = [-9, -9, -9];
    for (const o of ops) {
      if (o.cut) continue;
      const r = o.kind ? Math.max(o.bx, o.by, o.bz) : Math.max(o.ra, o.rb) + o.belly;
      const ends = o.kind ? [[o.ax, o.ay, o.az]] : [[o.ax, o.ay, o.az], [o.ax + o.bx, o.ay + o.by, o.az + o.bz]];
      for (const e of ends) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], e[i] - r); hi[i] = Math.max(hi[i], e[i] + r); }
    }
    const pad = cell * 2.5;
    const n = [0, 1, 2].map((i) => Math.ceil((hi[i] - lo[i] + pad * 2) / cell) + 1);
    const [nx, ny, nz] = n, [x0, y0, z0] = lo.map((v) => v - pad);
    const at = (i, j, k) => i + nx * (j + ny * k);
    const grid = new Float32Array(nx * ny * nz);

    // --- fill it, a block at a time. A block that cannot contain the surface
    // is skipped, and one that can only asks the few strokes near enough to matter.
    const B = 4, mid = (B - 1) / 2, reachOut = (mid * Math.sqrt(3) + 1) * cell * 1.3;
    const bn = n.map((v) => Math.ceil(v / B));
    const lists = new Array(bn[0] * bn[1] * bn[2]);
    const ds = new Float64Array(ops.length);
    for (let c = 0; c < bn[2]; c++) for (let b = 0; b < bn[1]; b++) for (let a = 0; a < bn[0]; a++) {
      const cx = x0 + (a * B + mid) * cell, cy = y0 + (b * B + mid) * cell, cz = z0 + (c * B + mid) * cell;
      let near = 9;
      for (let i = 0; i < ops.length; i++) { ds[i] = reach(ops[i], cx, cy, cz); if (!ops[i].cut && ds[i] < near) near = ds[i]; }
      const list = ops.filter((o, i) => (o.cut ? ds[i] < reachOut + cell + o.k : ds[i] < near + (reachOut + cell) * 2 + o.k));
      const d = field(list, cx, cy, cz), live = Math.abs(d) < reachOut;
      lists[a + bn[0] * (b + bn[1] * c)] = live ? list : null;
      for (let k = c * B; k < Math.min(nz, c * B + B); k++) for (let j = b * B; j < Math.min(ny, b * B + B); j++) {
        for (let i = a * B; i < Math.min(nx, a * B + B); i++) {
          grid[at(i, j, k)] = live ? field(list, x0 + i * cell, y0 + j * cell, z0 + k * cell) : d;
        }
      }
    }

    // --- one vertex per cell the surface passes through
    const cells = new Int32Array(nx * ny * nz).fill(-1);
    const near = new Float64Array(this.names.length), e = cell * 0.5;
    for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const o = at(i, j, k);
      let mask = 0;
      for (let q = 0; q < 8; q++) if (grid[o + (q & 1) + (q & 2 ? nx : 0) + (q & 4 ? nx * ny : 0)] < 0) mask |= 1 << q;
      if (mask === 0 || mask === 255) continue;
      let px = 0, py = 0, pz = 0, hits = 0;
      for (let q = 0; q < 12; q++) {
        const [u, v] = EDGES[q];
        const gu = grid[o + (u & 1) + (u & 2 ? nx : 0) + (u & 4 ? nx * ny : 0)];
        const gv = grid[o + (v & 1) + (v & 2 ? nx : 0) + (v & 4 ? nx * ny : 0)];
        if ((gu < 0) === (gv < 0)) continue;
        const t = gu / (gu - gv);
        px += (u & 1) + ((v & 1) - (u & 1)) * t;
        py += ((u & 2) >> 1) + (((v & 2) - (u & 2)) >> 1) * t;
        pz += ((u & 4) >> 2) + (((v & 4) - (u & 4)) >> 2) * t;
        hits++;
      }
      const list = lists[Math.floor(i / B) + bn[0] * (Math.floor(j / B) + bn[1] * Math.floor(k / B))] ?? ops;
      const p = [x0 + (i + px / hits) * cell, y0 + (j + py / hits) * cell, z0 + (k + pz / hits) * cell];
      // the average of the crossings is close; one step along the gradient is on it
      let g = slope(field, list, p, e);
      const d = field(list, p[0], p[1], p[2]);
      for (let q = 0; q < 3; q++) p[q] -= g[q] * Math.max(-e, Math.min(e, d));
      g = slope(field, list, p, e);

      // whose skin is this, and what does it look like
      near.fill(9);
      let dmin = 9;
      for (const s of list) {
        if (s.cut) continue;
        const r = reach(s, p[0], p[1], p[2]);
        if (r < near[s.bone]) near[s.bone] = r;
        if (r < dmin) dmin = r;
      }
      const L = { c: [0, 0, 0], heat: 0, lamp: 0, rough: 0, metal: 0 };
      let sum = 0;
      for (const s of list) {
        if (s.cut && !s.own) continue;
        const r = reach(s, p[0], p[1], p[2]);
        const w = s.cut ? 9 * Math.exp(-Math.abs(r) / 0.0035) : Math.exp(-(r - dmin) / 0.014);
        if (w < 1e-3) continue;
        sum += w;
        for (let q = 0; q < 3; q++) L.c[q] += s.look.c[q] * w;
        L.heat += s.look.heat * w; L.lamp += s.look.lamp * w; L.rough += s.look.rough * w; L.metal += s.look.metal * w;
      }
      L.c = L.c.map((v) => v / sum);
      L.heat /= sum; L.lamp /= sum; L.rough /= sum; L.metal /= sum;
      if (ao) {
        const a1 = melt(ops, p[0] + g[0] * 0.05, p[1] + g[1] * 0.05, p[2] + g[2] * 0.05) / 0.05;
        const a2 = melt(ops, p[0] + g[0] * 0.14, p[1] + g[1] * 0.14, p[2] + g[2] * 0.14) / 0.14;
        const open = clamp01(a1) * 0.5 + clamp01(a2) * 0.5, shade = 1 - ao * 0.72 * (1 - open);
        L.c = L.c.map((v) => v * shade);
      }
      if (paint) paint(p, g, L);
      const weights = [];
      for (let q = 0; q < near.length; q++) {
        const w = near[q] < 8 ? Math.exp(-(near[q] - dmin) / soft) : 0;
        if (w > 0.02) weights.push([this.names[q], w]);
      }
      cells[o] = this.vert(p, g, L, weights);
    }

    // --- and one quad per edge it cuts
    const quad = (a, b, c, d, out) => {
      if (a < 0 || b < 0 || c < 0 || d < 0) return;
      const P = this.pos, len = (u, v) => (P[u * 3] - P[v * 3]) ** 2 + (P[u * 3 + 1] - P[v * 3 + 1]) ** 2 + (P[u * 3 + 2] - P[v * 3 + 2]) ** 2;
      if (!out) [b, d] = [d, b];
      if (len(a, c) < len(b, d)) { this.tri(a, b, c); this.tri(a, c, d); } else { this.tri(a, b, d); this.tri(b, c, d); }
    };
    const X = 1, Y = nx, Z = nx * ny;
    for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
      const o = at(i, j, k), s = grid[o] < 0;
      if (s !== grid[o + X] < 0) quad(cells[o - Y - Z], cells[o - Z], cells[o], cells[o - Y], s);
      if (s !== grid[o + Y] < 0) quad(cells[o - Z - X], cells[o - X], cells[o], cells[o - Z], s);
      if (s !== grid[o + Z] < 0) quad(cells[o - X - Y], cells[o - Y], cells[o], cells[o - X], s);
    }
  }

  // -------------------------------------------------------------- lofts ---

  /**
   * A surface from a function of (u, v), each 0..1. Seen from outside, u runs
   * anticlockwise and v runs down. `look` and `bone` may be functions of
   * (u, v, p); `both` gives a sheet a back.
   */
  loft(nu, nv, f, { closed = false, look = {}, bone, both = 0 } = {}) {
    const cols = closed ? nu : nu + 1, P = [];
    for (let j = 0; j <= nv; j++) for (let i = 0; i < cols; i++) P.push(f(i / nu, j / nv));
    const g = (i, j) => P[j * cols + (closed ? (i + cols) % cols : Math.max(0, Math.min(nu, i)))];
    const layer = (s) => {
      const ids = [];
      for (let j = 0; j <= nv; j++) for (let i = 0; i < cols; i++) {
        const du = minus(g(i + 1, j), g(i - 1, j));
        const dv = minus(g(i, Math.min(nv, j + 1)), g(i, Math.max(0, j - 1)));
        const n = unit(cross(dv, du)).map((v) => v * s), p = g(i, j), u = i / nu, v = j / nv;
        const L = { ...DEFAULT, ...(typeof look === 'function' ? look(u, v, p) : look) };
        const w = typeof bone === 'function' ? bone(u, v, p) : [[bone, 1]];
        ids.push(this.vert(both ? p.map((c, q) => c + n[q] * both) : p, n, L, w));
      }
      for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
        const a = ids[j * cols + i], b = ids[j * cols + (i + 1) % cols];
        const c = ids[(j + 1) * cols + (i + 1) % cols], d = ids[(j + 1) * cols + i];
        if (s > 0) { this.tri(a, d, b); this.tri(b, d, c); } else { this.tri(a, b, d); this.tri(b, c, d); }
      }
    };
    layer(1);
    if (both) layer(-1);
  }

  /**
   * A tapering tube along a smooth curve through `pts`: horns, claws, spars,
   * tails, staves. `r` is a radius per point; `ridge` = [rings, depth].
   * `bone` is one name, or one per point.
   */
  tube(pts, r, { seg = 7, steps = 0, bone, look = {}, ridge = null, oval = 1, twist = 0, cap = true } = {}) {
    const n = steps || Math.max(2, (pts.length - 1) * 4);
    const L = typeof look === 'function' ? look : () => look;
    const spine = [], rad = [];
    for (let i = 0; i <= n; i++) {
      const t = (i / n) * (pts.length - 1), k = Math.min(pts.length - 2, Math.floor(t)), f = t - k;
      const P = [pts[Math.max(0, k - 1)], pts[k], pts[k + 1], pts[Math.min(pts.length - 1, k + 2)]];
      spine.push([0, 1, 2].map((q) => catmull(P[0][q], P[1][q], P[2][q], P[3][q], f)));
      let w = r[k] + (r[k + 1] - r[k]) * f;
      if (ridge) w *= 1 + ridge[1] * (Math.abs(((i / n) * ridge[0]) % 1 - 0.5) * 2 - 0.5);
      rad.push(w);
    }
    // carry one frame along the curve so the tube never twists by itself
    let side = null;
    const frames = spine.map((p, i) => {
      const t = unit(minus(spine[Math.min(n, i + 1)], spine[Math.max(0, i - 1)]));
      side = side ?? (Math.abs(t[1]) < 0.9 ? cross([0, 1, 0], t) : cross([0, 0, 1], t));
      side = unit(minus(side, t.map((v) => v * dot(side, t))));
      return [side, cross(t, side)];
    });
    this.loft(seg, n, (u, v) => {
      const i = Math.round(v * n), a = u * Math.PI * 2 + twist * v, [s, b] = frames[i], w = rad[i];
      return spine[i].map((c, q) => c + (s[q] * Math.cos(a) * oval - b[q] * Math.sin(a)) * w);
    }, {
      closed: true,
      look: (u, v) => L(v, u),
      bone: Array.isArray(bone) ? (u, v) => {
        const t = v * (pts.length - 1), k = Math.min(pts.length - 2, Math.floor(t)), f = t - k;
        return bone[k] === bone[k + 1] ? [[bone[k], 1]] : [[bone[k], 1 - f + 1e-3], [bone[k + 1], f + 1e-3]];
      } : bone,
    });
    if (cap && rad[n] > 0.004) this.ball(spine[n], rad[n], { bone: Array.isArray(bone) ? bone.at(-1) : bone, look: L(1, 0), seg, rows: 4 });
  }

  /** A plain ellipsoid: eyes, studs, buckles. */
  ball(c, r, { bone, look = {}, seg = 10, rows = 7 } = {}) {
    const [rx, ry, rz] = Array.isArray(r) ? r : [r, r, r];
    this.loft(seg, rows, (u, v) => {
      const a = u * Math.PI * 2, t = 0.02 + v * (Math.PI - 0.04);
      return [c[0] + Math.sin(a) * Math.sin(t) * rx, c[1] + Math.cos(t) * ry, c[2] + Math.cos(a) * Math.sin(t) * rz];
    }, { closed: true, look, bone });
  }

  /** A cut gem: two facetted cones, base to base, flat shaded. */
  gem(c, r, h0, h1, { bone, look = {}, seg = 6, lean = 0 } = {}) {
    const L = { ...DEFAULT, ...look };
    for (let i = 0; i < seg; i++) {
      const p = [i, i + 1].map((q) => {
        const a = (q / seg) * Math.PI * 2;
        return [c[0] + Math.cos(a) * r, c[1] + Math.sin(a * 2) * r * lean, c[2] + Math.sin(a) * r];
      });
      for (const [tip, s] of [[[c[0], c[1] + h1, c[2]], 1], [[c[0], c[1] - h0, c[2]], -1]]) {
        const n = unit(cross(minus(p[0], tip), minus(p[1], tip))).map((v) => v * -s);
        const [a, b, t] = [p[0], p[1], tip].map((q) => this.vert(q, n, L, [[bone, 1]]));
        if (s > 0) this.tri(a, t, b); else this.tri(a, b, t);
      }
    }
  }

  // --------------------------------------------------------------- done ---

  geometry() {
    const g = new THREE.BufferGeometry();
    const f = (a, n) => new THREE.BufferAttribute(new Float32Array(a), n);
    g.setAttribute('position', f(this.pos, 3));
    g.setAttribute('normal', f(this.nor, 3));
    g.setAttribute('color', f(this.col, 3));
    g.setAttribute('aSkin', f(this.skin, 4));
    g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint8Array(this.jnt), 4));
    g.setAttribute('skinWeight', f(this.wgt, 4));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }

  /** A body made from a finished geometry: its own bones, the shared mesh. */
  static body(sculpt, geometry, material) {
    const bones = {}, list = [], inverse = [];
    for (const [name, [parent, x, y, z]] of Object.entries(sculpt.joints)) {
      const b = new THREE.Bone(), up = parent ? sculpt.joints[parent] : [null, 0, 0, 0];
      b.name = name;
      b.position.set(x - up[1], y - up[2], z - up[3]);
      b.userData.rest = b.position.clone();
      if (parent) bones[parent].add(b);
      bones[name] = b;
      list.push(b);
      inverse.push(new THREE.Matrix4().makeTranslation(-x, -y, -z));
    }
    const mesh = new THREE.SkinnedMesh(geometry, material);
    mesh.add(list[0]);
    mesh.bind(new THREE.Skeleton(list, inverse), new THREE.Matrix4());
    // limbs swing outside the bind pose, and measuring them every frame costs
    // more than drawing a demon that turned out to be off screen
    mesh.boundingSphere = geometry.boundingSphere.clone();
    mesh.boundingSphere.radius *= 1.35;
    mesh.castShadow = true;
    return { mesh, bones };
  }
}

// ------------------------------------------------------------------ maths ---

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const catmull = (a, b, c, d, t) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);

const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];

// Distance from a point to one stroke.
function reach(o, x, y, z) {
  x -= o.ax; y -= o.ay; z -= o.az;
  if (o.kind === 0) {
    let t = (x * o.bx + y * o.by + z * o.bz) * o.il2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = x - o.bx * t, dy = y - o.by * t, dz = z - o.bz * t;
    return Math.sqrt(dx * dx + dy * dy + dz * dz) - (o.ra + (o.rb - o.ra) * t + o.belly * 4 * t * (1 - t));
  }
  const m = o.m;
  if (m) {
    const u = x * m[0] + y * m[1] + z * m[2], v = x * m[3] + y * m[4] + z * m[5];
    z = x * m[6] + y * m[7] + z * m[8]; x = u; y = v;
  }
  const px = x / o.bx, py = y / o.by, pz = z / o.bz, k0 = Math.sqrt(px * px + py * py + pz * pz);
  if (k0 < 1e-4) return -Math.min(o.bx, o.by, o.bz);
  const qx = px / o.bx, qy = py / o.by, qz = pz / o.bz;
  return k0 * (k0 - 1) / Math.sqrt(qx * qx + qy * qy + qz * qz);
}

// The whole lump at a point: strokes melted together in the order they went on.
function melt(list, x, y, z) {
  let d = 9;
  for (let i = 0; i < list.length; i++) {
    const o = list[i], e = reach(o, x, y, z), k = o.k;
    if (o.cut) {
      const h = Math.max(k - Math.abs(d + e), 0) / k;
      d = Math.max(d, -e) + h * h * k * 0.25;
    } else {
      const h = Math.max(k - Math.abs(d - e), 0) / k;
      d = Math.min(d, e) - h * h * k * 0.25;
    }
  }
  return d;
}

function slope(field, list, p, e) {
  const [x, y, z] = p;
  const a = field(list, x + e, y - e, z - e), b = field(list, x - e, y - e, z + e);
  const c = field(list, x - e, y + e, z - e), d = field(list, x + e, y + e, z + e);
  return unit([a - b - c + d, -a - b + c + d, -a + b - c + d]);
}

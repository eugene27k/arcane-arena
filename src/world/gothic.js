import * as THREE from 'three';
import { TEXEL_SCALE } from '../fx/surfaces.js';
import { mulberry32 } from '../fx/noise.js';
import { VAULT, WINDOW } from './arenaLayout.js';
import { lancet, openings, outline } from './window.js';

// The masonry that boxes cannot be: clustered piers, pointed arches, a ribbed
// vault with its crown fallen in, windows cut deep into the wall. Nothing here
// collides. The layout's boxes still decide where a body can stand, and all of
// this is fitted inside them or kept above head height.
//
// Three tools do nearly everything — turn a profile round an axis (shafts,
// bases, capitals), drag one along a path (ribs, arches, string courses), or
// stretch between two outlines (the splayed jambs of a window). All of it lands
// in plain triangle soup with world-projected UVs, so it takes the same stone
// material as the rest of the hall and adds no draw calls.

const T = TEXEL_SCALE;

/** Triangles, gathered up for one merged mesh. */
export class Masonry {
  constructor() { this.pos = []; this.nor = []; this.uv = []; this.col = []; this.tint = [1, 1, 1]; }

  vert(p, n, u, v) {
    this.pos.push(p[0], p[1], p[2]); this.nor.push(n[0], n[1], n[2]); this.uv.push(u, v);
    this.col.push(this.tint[0], this.tint[1], this.tint[2]);
  }

  /** One flat triangle facing `want`, UVs projected along its dominant axis. */
  tri(a, b, c, want) {
    const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], f = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
    const l = Math.hypot(...n); if (l < 1e-9) return;
    n = n.map((v) => v / l);
    if (want && n[0] * want[0] + n[1] * want[1] + n[2] * want[2] < 0) { [b, c] = [c, b]; n = n.map((v) => -v); }
    const [x, y, z] = n.map(Math.abs);
    const u = y >= x && y >= z ? 0 : x >= z ? 2 : 0, v = y >= x && y >= z ? 2 : 1;
    for (const p of [a, b, c]) this.vert(p, n, p[u] / T, p[v] / T);
  }

  quad(a, b, c, d, want) { this.tri(a, b, c, want); this.tri(a, c, d, want); }

  /** Two triangles from four finished vertices [p, n, u, v]. */
  smooth(a, b, c, d) {
    // wind them so the face agrees with the normals they carry
    const [p, q, r] = [a[0], b[0], c[0]];
    const e = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], f = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
    const k = (e[1] * f[2] - e[2] * f[1]) * a[1][0] + (e[2] * f[0] - e[0] * f[2]) * a[1][1] + (e[0] * f[1] - e[1] * f[0]) * a[1][2];
    for (const s of k >= 0 ? [a, b, c, a, c, d] : [a, c, b, a, d, c]) this.vert(...s);
  }

  /** Profile [[radius, y], ...] turned round a vertical axis: round, but crisp between its rings. */
  lathe(x, z, profile, seg = 12, { flat = false, turn = 0 } = {}) {
    for (let j = 0; j < profile.length - 1; j++) {
      const [r0, y0] = profile[j], [r1, y1] = profile[j + 1];
      const l = Math.hypot(r1 - r0, y1 - y0); if (l < 1e-6) continue;
      const nr = (y1 - y0) / l, ny = -(r1 - r0) / l;
      for (let i = 0; i < seg; i++) {
        const v = [];
        for (const [r, y, k] of [[r0, y0, 0], [r0, y0, 1], [r1, y1, 1], [r1, y1, 0]]) {
          const a = turn + ((i + k) / seg) * Math.PI * 2, b = flat ? turn + ((i + 0.5) / seg) * Math.PI * 2 : a;
          v.push([[x + Math.cos(a) * r, y, z + Math.sin(a) * r], [Math.cos(b) * nr, ny, Math.sin(b) * nr],
            ((i + k) / seg) * Math.PI * 2 * Math.max(r0, r1) / T, (Math.abs(ny) > 0.7 ? r : y) / T]);
        }
        this.smooth(...v);
      }
    }
  }

  /**
   * Drag an open profile [[across, out], ...] along `frames` {p, side, out}.
   * Smooth along the path, crisp across it — which is what a moulding is.
   */
  sweep(frames, profile, { cap = false } = {}) {
    const at = (f, s, d) => [0, 1, 2].map((k) => f.p[k] + f.side[k] * s + f.out[k] * d);
    const cs = profile.reduce((a, p) => a + p[0], 0) / profile.length, cd = profile.reduce((a, p) => a + p[1], 0) / profile.length;
    let run = 0, along = [0];
    for (let i = 1; i < frames.length; i++) { run += Math.hypot(...[0, 1, 2].map((k) => frames[i].p[k] - frames[i - 1].p[k])); along.push(run); }
    let across = 0;
    for (let j = 0; j < profile.length - 1; j++) {
      const [s0, d0] = profile[j], [s1, d1] = profile[j + 1], l = Math.hypot(s1 - s0, d1 - d0);
      if (l < 1e-6) continue;
      let ns = (d1 - d0) / l, nd = -(s1 - s0) / l;
      if (ns * ((s0 + s1) / 2 - cs) + nd * ((d0 + d1) / 2 - cd) < 0) { ns = -ns; nd = -nd; }
      for (let i = 0; i < frames.length - 1; i++) {
        const a = frames[i], b = frames[i + 1];
        const na = [0, 1, 2].map((k) => a.side[k] * ns + a.out[k] * nd), nb = [0, 1, 2].map((k) => b.side[k] * ns + b.out[k] * nd);
        this.smooth(
          [at(a, s0, d0), na, across / T, along[i] / T], [at(b, s0, d0), nb, across / T, along[i + 1] / T],
          [at(b, s1, d1), nb, (across + l) / T, along[i + 1] / T], [at(a, s1, d1), na, (across + l) / T, along[i] / T],
        );
      }
      across += l;
    }
    if (cap) {                                    // a broken end: ragged, not sawn
      const f = frames[frames.length - 1], g = frames[frames.length - 2];
      const dir = [0, 1, 2].map((k) => f.p[k] - g.p[k]), n = Math.hypot(...dir);
      const tip = [0, 1, 2].map((k) => f.p[k] + (dir[k] / n) * 0.35 + f.out[k] * cd);
      for (let j = 0; j < profile.length - 1; j++) this.tri(at(f, ...profile[j]), at(f, ...profile[j + 1]), tip, dir);
    }
  }

  /** A block with its arrises knocked off. */
  block(x0, y0, z0, x1, y1, z1, bevel = 0.06, turn = 0) {
    const c = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], h = [(x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2];
    const b = Math.min(bevel, Math.min(...h) * 0.5), cs = Math.cos(turn), sn = Math.sin(turn);
    const P = (sx, sy, sz, a) => {                 // corner, pulled in along the two axes that are not `a`
      const q = [sx, sy, sz].map((s, k) => s * (h[k] - (k === a ? 0 : b)));
      return [c[0] + q[0] * cs + q[2] * sn, c[1] + q[1], c[2] - q[0] * sn + q[2] * cs];
    };
    const N = (x, y, z) => [x * cs + z * sn, y, -x * sn + z * cs];
    for (const s of [-1, 1]) {
      this.quad(P(s, -1, -1, 0), P(s, 1, -1, 0), P(s, 1, 1, 0), P(s, -1, 1, 0), N(s, 0, 0));
      this.quad(P(-1, s, -1, 1), P(1, s, -1, 1), P(1, s, 1, 1), P(-1, s, 1, 1), [0, s, 0]);
      this.quad(P(-1, -1, s, 2), P(1, -1, s, 2), P(1, 1, s, 2), P(-1, 1, s, 2), N(0, 0, s));
      for (const t of [-1, 1]) {
        this.quad(P(s, t, -1, 0), P(s, t, 1, 0), P(s, t, 1, 1), P(s, t, -1, 1), N(s, t, 0));
        this.quad(P(s, -1, t, 0), P(s, 1, t, 0), P(s, 1, t, 2), P(s, -1, t, 2), N(s, 0, t));
        this.quad(P(-1, s, t, 1), P(1, s, t, 1), P(1, s, t, 2), P(-1, s, t, 2), N(0, s, t));
        for (const r of [-1, 1]) this.tri(P(s, t, r, 0), P(s, t, r, 1), P(s, t, r, 2), N(s, t, r));
      }
    }
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    return g;
  }
}

// ----------------------------------------------------------------- arches ---

const { pier: PIER, wall: WALL, spring: SPRING, rise: RISE, hole: HOLE } = VAULT;
const MID = (PIER + WALL) / 2, SIDE = (WALL - PIER) / 2;

/** Height above the springing of a pointed arch of half-span a, x off its axis. */
const riseAt = (x, a) => {
  const R = (RISE * RISE + a * a) / (2 * a), q = Math.abs(x) + R - a;
  return Math.sqrt(Math.max(0, R * R - q * q));
};
const profileAt = (v) => (Math.abs(v) <= PIER ? riseAt(v, PIER) : riseAt(Math.abs(v) - MID, SIDE));
/** The underside of the vault: two pointed tunnels crossing, whichever is higher. */
export const vaultHeight = (x, z) => SPRING + Math.max(profileAt(x), profileAt(z));

/** Half of a pointed arch, from its springing at `from` up to the apex over the middle. */
function archFrames(from, to, { spring = SPRING, rise = RISE, steps = 14, lift = 0, end = 1 } = {}) {
  const dx = to[0] - from[0], dz = to[1] - from[1], L = Math.hypot(dx, dz), a = L / 2;
  const ux = dx / L, uz = dz / L, R = (rise * rise + a * a) / (2 * a), k = R - a, top = Math.acos(k / R) * end;
  const frames = [];
  for (let i = 0; i <= steps; i++) {
    const t = top * i / steps, c = Math.cos(t), s = Math.sin(t), x = a + k - R * c;
    frames.push({
      p: [from[0] + ux * x, spring + R * s + lift, from[1] + uz * x],
      side: [-uz, 0, ux], out: [ux * c, -s, uz * c],
    });
  }
  return frames;
}

// Profiles are [across, down]. The first and last points are buried in the web.
const ARCH = [[-0.56, -0.1], [-0.56, 0.22], [-0.44, 0.30], [-0.40, 0.44], [-0.26, 0.48], [-0.17, 0.62], [0.17, 0.62], [0.26, 0.48], [0.40, 0.44], [0.44, 0.30], [0.56, 0.22], [0.56, -0.1]];
const RIB = [[-0.27, -0.1], [-0.27, 0.12], [-0.15, 0.20], [-0.13, 0.34], [0, 0.42], [0.13, 0.34], [0.15, 0.20], [0.27, 0.12], [0.27, -0.1]];
const WALLRIB = [[-0.24, -0.1], [-0.24, 0.16], [-0.08, 0.28], [0.08, 0.28], [0.24, 0.16], [0.24, -0.1]];

const arch = (m, a, b, profile, o) => { m.sweep(archFrames(a, b, o), profile); m.sweep(archFrames(b, a, o), profile); };

// ----------------------------------------------------------------- shafts ---

/** A slender column: moulded base, ringed at half height, flaring into a bell capital. */
function shaft(m, x, z, r, y0, y1, { seg = 12, rings = [], cap = 0.95, flare = 1.55 } = {}) {
  const p = [[r * 1.7, y0], [r * 1.7, y0 + 0.12], [r * 1.45, y0 + 0.2], [r * 1.22, y0 + 0.26], [r * 1.34, y0 + 0.36], [r * 1.02, y0 + 0.46]];
  for (const y of rings) p.push([r, y - 0.13], [r * 1.3, y - 0.07], [r * 1.38, y], [r * 1.3, y + 0.07], [r, y + 0.13]);
  p.push([r, y1 - cap], [r * 1.22, y1 - cap + 0.05], [r * 1.22, y1 - cap + 0.12], [r * 0.98, y1 - cap + 0.17],
    [r * 1.08, y1 - cap * 0.5], [r * flare, y1 - 0.1], [r * flare, y1]);
  m.lathe(x, z, p, seg);
}

/** Two tiers of curled leaves: at this distance a carved capital is its bumps. */
function crockets(m, x, z, r, y, n, s) {
  for (let i = 0; i < n; i++) {
    const a = ((i + 0.5) / n) * Math.PI * 2, c = Math.cos(a), d = Math.sin(a);
    const at = (o, h, w) => [x + c * (r + o) - d * w, y + h, z + d * (r + o) + c * w];
    const want = [c, 0.2, d], w = s * 0.36;
    m.quad(at(0, -s, -w), at(0, -s, w), at(s * 0.45, s * 0.1, w), at(s * 0.45, s * 0.1, -w), want);
    m.quad(at(s * 0.45, s * 0.1, -w), at(s * 0.45, s * 0.1, w), at(s * 0.75, s * 0.42, w * 0.5), at(s * 0.75, s * 0.42, -w * 0.5), want);
    m.quad(at(s * 0.75, s * 0.42, -w * 0.5), at(s * 0.75, s * 0.42, w * 0.5), at(s * 0.3, s * 0.5, w * 0.6), at(s * 0.3, s * 0.5, -w * 0.6), [-c, 1, -d]);
    for (const k of [-1, 1]) m.quad(at(0, -s, k * w), at(s * 0.45, s * 0.1, k * w), at(s * 0.3, s * 0.5, k * w * 0.6), at(0, s * 0.4, k * w), [-d * k, 0, c * k]);
  }
}

function pier(m, x, z, y0) {
  m.block(x - 1.5, y0 - 0.6, z - 1.5, x + 1.5, y0 + 0.26, z + 1.5, 0.08);
  m.block(x - 1.34, y0 + 0.2, z - 1.34, x + 1.34, y0 + 0.52, z + 1.34, 0.1);
  const top = SPRING - 0.3, rings = [y0 + 4.9, y0 + 9.0].filter((y) => y < top - 2);
  m.lathe(x, z, [[1.0, y0 + 0.5], [1.0, top]], 8, { flat: true, turn: Math.PI / 8 });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2, big = i % 2 === 0, o = big ? 0.86 : 0.90, r = big ? 0.34 : 0.21;
    shaft(m, x + Math.cos(a) * o, z + Math.sin(a) * o, r, y0 + 0.5, top, { seg: big ? 14 : 10, rings, flare: big ? 1.5 : 1.9 });
    crockets(m, x + Math.cos(a) * o, z + Math.sin(a) * o, r * 1.02, top - 0.38, big ? 9 : 6, 0.3);
  }
  // the abacus everything above springs from
  m.lathe(x, z, [[0.9, top - 0.02], [1.52, top], [1.52, top + 0.1], [1.4, top + 0.16], [1.55, top + 0.26], [1.55, top + 0.36], [0.4, top + 0.38]], 8, { flat: true, turn: Math.PI / 8 });
}

/** Where an arch lands on a wall: three shafts half sunk in the stone. */
function respond(m, x, z, inward, along, y0) {
  const at = (i, a) => [x + inward[0] * i + along[0] * a, z + inward[1] * i + along[1] * a];
  const top = SPRING - 0.3;
  for (const [i, a, r] of [[0.30, 0, 0.32], [0.14, 0.46, 0.2], [0.14, -0.46, 0.2]]) {
    shaft(m, ...at(i, a), r, y0, top, { rings: [y0 + 7.6], seg: 12 });
    crockets(m, ...at(i, a), r, top - 0.38, 8, 0.26);
  }
  const [cx, cz] = at(0.16, 0);
  m.lathe(cx, cz, [[0.3, top - 0.02], [0.86, top], [0.86, top + 0.1], [0.78, top + 0.16], [0.9, top + 0.26], [0.9, top + 0.36], [0.3, top + 0.38]], 8, { flat: true, turn: Math.PI / 8 });
}

// ------------------------------------------------------------------ vault ---

function vault(m, rng) {
  // the webs over the eight side bays
  const web = (x0, x1, z0, z1, n) => {
    const P = (i, j) => { const x = x0 + (x1 - x0) * i / n, z = z0 + (z1 - z0) * j / n; return [x, vaultHeight(x, z), z]; };
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) m.quad(P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1), [0, -1, 0]);
  };
  const cuts = [-WALL, -PIER, PIER, WALL];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (i !== 1 || j !== 1) web(cuts[i], cuts[i + 1], cuts[j], cuts[j + 1], 18);

  // The crown over the dais is gone. What is left of its web hangs in from the
  // piers and breaks off block by block; the moon draws that edge on the floor.
  const n = 30, s = (2 * PIER) / n, keep = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const x = -PIER + (i + 0.5) * s, z = -PIER + (j + 0.5) * s, a = Math.atan2(z, x);
    const d = Math.max(Math.abs(x), Math.abs(z)) * 0.62 + Math.hypot(x, z) * 0.38;
    const rag = 0.5 * Math.sin(a * 5 + 1.3) + 0.35 * Math.sin(a * 11 + 4) + (rng() - 0.5) * 0.9;
    keep[i * n + j] = d > HOLE + 0.35 + rag * 0.55;
  }
  const up = (p, h) => [p[0], p[1] + h, p[2]];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    if (!keep[i * n + j]) continue;
    const P = (a, b) => { const x = -PIER + (i + a) * s, z = -PIER + (j + b) * s; return [x, vaultHeight(x, z), z]; };
    const c = [P(0, 0), P(1, 0), P(1, 1), P(0, 1)], th = 0.7 + rng() * 0.35;
    m.quad(...c, [0, -1, 0]);
    const open = (a, b) => a < 0 || b < 0 || a >= n || b >= n ? false : !keep[a * n + b];
    for (const [a, b, e, f, want] of [[i - 1, j, 0, 3, [-1, 0, 0]], [i + 1, j, 1, 2, [1, 0, 0]], [i, j - 1, 0, 1, [0, 0, -1]], [i, j + 1, 3, 2, [0, 0, 1]]]) {
      if (open(a, b)) m.quad(c[e], c[f], up(c[f], th), up(c[e], th), want);
    }
    m.quad(...c.map((p) => up(p, th)), [0, 1, 0]);
  }

  // arches between the piers and out to the walls, and the wall ribs that answer them
  for (const line of [-PIER, PIER]) for (let i = 0; i < 3; i++) {
    arch(m, [cuts[i], line], [cuts[i + 1], line], ARCH);
    arch(m, [line, cuts[i]], [line, cuts[i + 1]], ARCH);
  }
  for (const w of [-1, 1]) for (let i = 0; i < 3; i++) {
    const at = w * (WALL - 0.05);
    arch(m, [cuts[i], at], [cuts[i + 1], at], WALLRIB, { lift: -0.04 });
    arch(m, [at, cuts[i]], [at, cuts[i + 1]], WALLRIB, { lift: -0.04 });
  }
  // diagonal ribs, with a boss where they cross; over the dais they just stop
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    const x0 = cuts[i], x1 = cuts[i + 1], z0 = cuts[j], z1 = cuts[j + 1];
    if (i === 1 && j === 1) {
      for (const [sx, sz, e] of [[-1, -1, 0.50], [1, -1, 0.36], [1, 1, 0.56], [-1, 1, 0.42]]) {
        m.sweep(archFrames([sx * PIER, sz * PIER], [-sx * PIER, -sz * PIER], { end: e, steps: 10 }), RIB, { cap: true });
      }
      continue;
    }
    arch(m, [x0, z0], [x1, z1], RIB); arch(m, [x0, z1], [x1, z0], RIB);
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, y = SPRING + RISE;
    m.lathe(cx, cz, [[0.5, y + 0.1], [0.5, y - 0.42], [0.36, y - 0.55], [0.42, y - 0.68], [0.2, y - 0.9], [0.02, y - 0.98]].reverse(), 10);
    crockets(m, cx, cz, 0.42, y - 0.4, 8, 0.24);
  }
}

// ------------------------------------------------------------------ walls ---

// [offset outward from the glass, depth into the wall]: the splayed orders of a
// window, from the pane out to the wall's face, then the drip-mould over it.
const JAMB = [[0, 0.98], [0, 0.80], [0.10, 0.74], [0.13, 0.60], [0.27, 0.56], [0.30, 0.44], [0.42, 0.40], [0.45, 0.26], [0.60, 0.20], [0.64, 0.06], [0.74, 0]];
const DRIP = [[0.74, 0.02], [0.78, -0.16], [0.90, -0.20], [1.0, -0.12], [1.04, 0.02]];
const NICHE = { a: 0.66, spring: 2.5, head: 1.2, pitch: 1.72, depth: 0.30 };
const NICHE_JAMB = [[0, 0.30], [0, 0.18], [0.06, 0.15], [0.08, 0.06], [0.15, 0]];

// Rows of blind arches where a wall meets a floor someone can stand on.
// wall index: 0 west, 1 east, 2 north, 3 south; from/to run along the wall.
const ARCADES = [
  { wall: 0, from: 7.4, to: 26, y: -2.3 },
  { wall: 1, from: -22.4, to: 7.4, y: 0.7 },
  { wall: 2, from: -26, to: 13, y: 0.7 },
  { wall: 3, from: -26, to: -6.6, y: -2.3 },
  { wall: 3, from: -5.4, to: 26, y: 0.7 },
];

function walls(m, tracery, panes, rng) {
  const all = openings();
  for (let w = 0; w < 4; w++) {
    const s = w % 2 ? 1 : -1, X = w < 2;           // X: this wall's plane is x = +-27
    const P = (a, y, d) => (X ? [s * (WALL + d), y, a] : [a, y, s * (WALL + d)]);
    const face = X ? [-s, 0, 0] : [0, 0, -s];
    const dir = (a, y, d) => (X ? [s * d, y, a] : [a, y, s * d]);

    // stretch between two outlines of the same length
    const loft = (centre, sill, rings, make) => {
      const loops = rings.map(([o]) => make(o));
      for (let r = 0; r < rings.length - 1; r++) {
        const A = loops[r], B = loops[r + 1], dA = rings[r][1], dB = rings[r + 1][1];
        const dO = rings[r + 1][0] - rings[r][0], dD = dB - dA;
        for (let i = 0; i < A.length; i++) {
          const j = (i + 1) % A.length;
          // which way is out of the stone here: toward the opening, or into the hall
          const ex = A[j][0] - A[i][0], ey = A[j][1] - A[i][1], l = Math.hypot(ex, ey) || 1;
          const n = [(ey / l) * -dD, (-ex / l) * -dD];
          m.quad(P(centre + A[i][0], sill + A[i][1], dA), P(centre + A[j][0], sill + A[j][1], dA),
            P(centre + B[j][0], sill + B[j][1], dB), P(centre + B[i][0], sill + B[i][1], dB), dir(n[0], n[1], -dO));
        }
      }
    };

    const holes = [];
    for (const c of [-WINDOW.pitch, 0, WINDOW.pitch]) {
      const make = (o) => outline(o, -o * 0.9);
      loft(c, WINDOW.sill, JAMB, make);
      loft(c, WINDOW.sill, DRIP, make);
      holes.push(make(0.74).map(([x, y]) => new THREE.Vector2(c + x, WINDOW.sill + y)));

      // the pane itself, and the bars of stone standing in front of it
      const glass = outline(0, 0).map(([x, y]) => new THREE.Vector2(x, y));
      for (const f of THREE.ShapeUtils.triangulateShape(glass, [])) panes.push(f.map((k) => ({ p: P(c + glass[k].x, WINDOW.sill + glass[k].y, 0.96), n: face, uv: [glass[k].x / WINDOW.width + 0.5, glass[k].y / WINDOW.height] })));
      const shape = new THREE.Shape(outline(0.04, -0.04).map(([x, y]) => new THREE.Vector2(x, y)));
      shape.holes = all.map((h) => new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x, y))));
      const g = new THREE.ExtrudeGeometry(shape, { depth: 0.12, bevelEnabled: true, bevelThickness: 0.07, bevelSize: 0.05, bevelOffset: -0.01, bevelSegments: 1, curveSegments: 1 });
      const gp = g.attributes.position, gn = g.attributes.normal;
      for (let i = 0; i < gp.count; i += 3) {
        const v = [0, 1, 2].map((k) => P(c + gp.getX(i + k), WINDOW.sill + gp.getY(i + k), 0.62 + gp.getZ(i + k)));
        tracery.tri(...v, dir(gn.getX(i), gn.getY(i), gn.getZ(i)));
      }
      g.dispose();
    }

    for (const A of ARCADES.filter((q) => q.wall === w)) {
      const count = Math.floor((A.to - A.from) / NICHE.pitch), start = (A.from + A.to) / 2 - ((count - 1) / 2) * NICHE.pitch;
      const inward = 0.09, col = (a) => {
        const [x, , z] = P(a, 0, -inward + 0.04);
        m.lathe(x, z, [[0.13, A.y - 0.05], [0.13, A.y + 0.08], [0.08, A.y + 0.16], [0.075, A.y + NICHE.spring - 0.2], [0.15, A.y + NICHE.spring - 0.02], [0.15, A.y + NICHE.spring + 0.06], [0.02, A.y + NICHE.spring + 0.08]], 7);
      };
      for (let i = 0; i < count; i++) {
        const c = start + i * NICHE.pitch, make = (o) => lancet(NICHE.a, NICHE.spring, NICHE.head, { offset: o, foot: -o * 0.5, steps: 5 });
        loft(c, A.y, NICHE_JAMB, make);
        const back = make(0).map(([x, y]) => new THREE.Vector2(x, y));
        for (const f of THREE.ShapeUtils.triangulateShape(back, [])) m.tri(...f.map((k) => P(c + back[k].x, A.y + back[k].y, NICHE.depth)), face);
        holes.push(make(0.15).map(([x, y]) => new THREE.Vector2(c + x, A.y + y)));
        col(c - NICHE.pitch / 2);
      }
      col(start + (count - 0.5) * NICHE.pitch);
    }

    // everything else is flat wall, with those holes in it
    const rect = [[-WALL - 0.2, -6], [WALL + 0.2, -6], [WALL + 0.2, 26], [-WALL - 0.2, 26]].map(([x, y]) => new THREE.Vector2(x, y));
    const flat = [rect, ...holes].flat();
    for (const f of THREE.ShapeUtils.triangulateShape(rect, holes)) m.tri(...f.map((k) => P(flat[k].x, flat[k].y, 0)), face);

    // a string course under the windows, and one where the vault takes over
    const line = (y, a, b) => [a, b].map((v) => ({ p: P(v, y, 0), side: [0, 1, 0], out: face }));
    m.sweep(line(7.75, -WALL, WALL), [[-0.24, 0], [-0.10, 0.10], [0, 0.20], [0.08, 0.22], [0.14, 0.12], [0.30, 0]]);
    const clear = WINDOW.width / 2 + 1.0, q = WINDOW.pitch;
    for (const [a, b] of [[-WALL, -q - clear], [-q + clear, -clear], [clear, q - clear], [q + clear, WALL]]) {
      m.sweep(line(SPRING - 0.05, a, b), [[-0.14, 0], [-0.08, 0.14], [0.06, 0.16], [0.16, 0]]);
    }

    for (const a of [-PIER, PIER]) {
      const [x, , z] = P(a, 0, 0), low = (w === 0 && a > 0) || (w === 3 && a < 0) ? -3 : 0;
      respond(m, x, z, [face[0], face[2]], X ? [0, 1] : [1, 0], low);
    }
    const [cx, , cz] = P(s * (WALL - 0.16), 0, -0.16);
    shaft(m, cx, cz, 0.24, -3, SPRING, { rings: [4.6, 9] });
  }
}

// ----------------------------------------------------------------- floors ---

/** What finishes the raw edge of a slab: a moulding, and a row of corbels under it. */
function cornice(m, top, x0, z0, x1, z1, out, corbels = true) {
  const frames = [[x0, z0], [x1, z1]].map(([x, z]) => ({ p: [x, top, z], side: [0, 1, 0], out: [out[0], 0, out[1]] }));
  m.sweep(frames, [[-0.10, -0.02], [-0.10, 0.16], [-0.20, 0.20], [-0.30, 0.10], [-0.44, 0.08], [-0.60, -0.02]]);
  if (!corbels) return;
  const L = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round(L / 0.95)), ux = (x1 - x0) / L, uz = (z1 - z0) / L;
  for (let i = 0; i < n; i++) {
    const d = (i + 0.5) * L / n, x = x0 + ux * d - out[0] * 0.24, z = z0 + uz * d - out[1] * 0.24;
    const hx = Math.abs(ux) * 0.13 + Math.abs(out[0]) * 0.34, hz = Math.abs(uz) * 0.13 + Math.abs(out[1]) * 0.34;
    m.block(x - hx, top - 0.92, z - hz, x + hx, top - 0.58, z + hz, 0.07);
    m.block(x - hx * 0.7, top - 1.14, z - hz * 0.7, x + hx * 0.7, top - 0.9, z + hz * 0.7, 0.05);
  }
}

/** Broken ground round a breach: a throat of rock from the lip down past the lava. */
function throat(rock, r, rng) {
  const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2, hx = (r.x1 - r.x0) / 2, hz = (r.z1 - r.z0) / 2;
  const n = 56, per = 4 * (hx + hz), ring = [];
  for (let i = 0; i < n; i++) {                    // even steps round the rectangle
    let d = (i / n) * per, x, z, nx = 0, nz = 0;
    if (d < 2 * hx) { x = -hx + d; z = -hz; nz = -1; } else if ((d -= 2 * hx) < 2 * hz) { x = hx; z = -hz + d; nx = 1; }
    else if ((d -= 2 * hz) < 2 * hx) { x = hx - d; z = hz; nz = 1; } else { d -= 2 * hx; x = -hx; z = hz - d; nx = -1; }
    const l = Math.hypot(x / hx, z / hz);
    ring.push({ x, z, nx: nx * 0.6 + (x / hx / l) * 0.4, nz: nz * 0.6 + (z / hz / l) * 0.4 });
  }
  // [y, how far out past the lip (negative: a ledge into the hole), roughness]
  const levels = [[-0.12, -0.06, 0.10], [-0.9, -0.34, 0.34], [-1.9, -0.16, 0.40], [-3.0, -0.5, 0.5], [-4.3, -0.1, 0.6], [-6.0, 0.9, 0.9], [-7.8, 1.6, 1.2], [-9.8, 2.6, 1.4]];
  const P = levels.map(([y, o, k]) => ring.map((e) => {
    const j = o + (rng() - 0.5) * k;
    return [cx + e.x + e.nx * j + (rng() - 0.5) * k * 0.4, y + (rng() - 0.5) * k * 0.7, cz + e.z + e.nz * j + (rng() - 0.5) * k * 0.4];
  }));
  for (let l = 0; l < P.length - 1; l++) for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, want = [-(ring[i].nx), l < 3 ? 0.3 : -0.1, -(ring[i].nz)];
    rock.quad(P[l][i], P[l][j], P[l + 1][j], P[l + 1][i], want);
  }
  // teeth standing out of the lava, black against it
  for (let k = 0; k < 7; k++) {
    const a = rng() * 6.283, d = 0.25 + rng() * 0.6, x = cx + Math.cos(a) * hx * d, z = cz + Math.sin(a) * hz * d, h = 1.2 + rng() * 2.6, w = 0.5 + rng() * 0.8;
    const tip = [x + (rng() - 0.5) * 0.8, -9.6 + h, z + (rng() - 0.5) * 0.8], m = 6;
    const base = Array.from({ length: m }, (_, i) => { const b = (i / m) * 6.283, q = w * (0.7 + rng() * 0.6); return [x + Math.cos(b) * q, -9.8, z + Math.sin(b) * q]; });
    for (let i = 0; i < m; i++) rock.tri(base[i], base[(i + 1) % m], tip, [base[i][0] - x, 0.4, base[i][2] - z]);
  }
}

/** A pier that came down: its plinth, and as much of the shaft as is still standing. */
function stub(m, rock, { x, z, y0, y1 }, rng) {
  m.block(x - 0.9, y0 - 0.2, z - 0.9, x + 0.9, y0 + 0.34, z + 0.9, 0.08);
  m.lathe(x, z, [[0.93, y0 + 0.32], [0.93, y0 + 0.40], [0.80, y0 + 0.50], [0.84, y0 + 0.58], [0.74, y0 + 0.64], [0.74, y1 - 0.16]], 8, { flat: true, turn: Math.PI / 8 });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2, o = i % 2 ? 0.74 : 0.66;
    m.lathe(x + Math.cos(a) * o, z + Math.sin(a) * o, [[0.26, y0 + 0.34], [0.26, y0 + 0.44], [0.19, y0 + 0.56], [0.17, y0 + 0.64], [0.17, y1 - 0.12 - rng() * 0.16], [0.05, y1 - 0.08 - rng() * 0.14]], 9);
  }
  // the break: a crown of splinters round a hollow, level enough to stand on
  const ring = (r, lo, hi) => Array.from({ length: 12 }, (_, i) => { const a = (i / 12) * Math.PI * 2; return [x + Math.cos(a) * r, y1 - lo - rng() * (hi - lo), z + Math.sin(a) * r]; });
  const A = ring(0.80, 0.0, 0.14), B = ring(0.42, 0.02, 0.10), W = ring(0.76, 0.3, 0.34);
  for (let i = 0; i < 12; i++) {
    const j = (i + 1) % 12;
    rock.quad(A[i], A[j], B[j], B[i], [0, 1, 0]);
    rock.tri(B[i], B[j], [x, y1 - 0.05, z], [0, 1, 0]);
    rock.quad(A[i], A[j], W[j], W[i], [A[i][0] - x, 0, A[i][2] - z]);
  }
}

/** The torn root of a stone that was once part of the vault. */
function underside(rock, b, rng) {
  const cx = (b.min[0] + b.max[0]) / 2, cz = (b.min[2] + b.max[2]) / 2, hx = (b.max[0] - b.min[0]) / 2, hz = (b.max[2] - b.min[2]) / 2, n = 20;
  const rings = [[0.99, 0.04, 0.0], [0.93, -0.22, 0.16], [0.72, -0.62, 0.30], [0.44, -1.02, 0.36], [0.16, -1.42, 0.34]].map(([k, y, j]) => Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), sq = Math.min(1 / Math.max(Math.abs(c), Math.abs(s)), 1.3) * k;
    return [cx + c * hx * sq * (1 - rng() * j * 0.5), b.min[1] + y - rng() * j, cz + s * hz * sq * (1 - rng() * j * 0.5)];
  }));
  for (let r = 0; r < rings.length - 1; r++) for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, p = rings[r][i];
    rock.quad(p, rings[r][j], rings[r + 1][j], rings[r + 1][i], [p[0] - cx, -1.2, p[2] - cz]);
  }
  const last = rings[rings.length - 1];
  for (let i = 0; i < n; i++) rock.tri(last[i], last[(i + 1) % n], [cx, b.min[1] - 1.75, cz], [0, -1, 0]);
}

/** Flagstones heaved up and half gone along the lip, and rubble under the open roof. */
function rubble(slab, rock, layout, rng) {
  for (const r of layout.abyssRects) {
    const edge = [[r.x0, r.z0, 1, 0, 0, -1, r.x1 - r.x0], [r.x0, r.z1, 1, 0, 0, 1, r.x1 - r.x0], [r.x0, r.z0, 0, 1, -1, 0, r.z1 - r.z0]];
    if (r.x1 < WALL) edge.push([r.x1, r.z0, 0, 1, 1, 0, r.z1 - r.z0]);
    for (const [x, z, ux, uz, ox, oz, L] of edge) {
      for (let d = 0.2; d < L - 0.2;) {
        const w = 0.45 + rng() * 0.8, o = rng() * 0.36 - 0.06, h = 0.03 + rng() * 0.09;
        const cx = x + ux * (d + w / 2) + ox * o, cz = z + uz * (d + w / 2) + oz * o, k = 0.16 + rng() * 0.24;
        const hx = ux * w * 0.47 + Math.abs(ox) * k, hz = uz * w * 0.47 + Math.abs(oz) * k;
        (rng() < 0.6 ? slab : rock).block(cx - hx, -0.26, cz - hz, cx + hx, h, cz + hz, 0.05, (rng() - 0.5) * 0.34);
        d += w * (0.9 + rng() * 0.5);
      }
    }
  }
  // what came down with the crown of the vault: kept low, and out of the way
  for (let i = 0; i < 46; i++) {
    const a = rng() * 6.283, d = 5.6 + rng() * 5.2, x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (x < -5.6 && z > 5.6) continue;              // that quarter is the pit
    const s = 0.09 + rng() * rng() * 0.34;
    rock.block(x - s, -0.06, z - s * 0.8, x + s, s * (0.5 + rng() * 0.6), z + s * 0.8, s * 0.35, rng() * 3.1);
  }
}

// ---------------------------------------------------------------- assembly ---

/**
 * Everything the layout marked `art`, as triangles by surface: { ashlar, slab,
 * rough, marble } of Masonry, plus the glass as a ready geometry. `tints` maps
 * the same surface names to linear RGB.
 */
export function buildGothic(layout, tints) {
  const rng = mulberry32(90210);
  const out = {};
  for (const k of ['ashlar', 'slab', 'rough']) { out[k] = new Masonry(); out[k].tint = tints[k]; }
  const { ashlar, slab, rough } = out, panes = [];

  walls(ashlar, ashlar, panes, rng);
  for (const p of layout.piers) pier(ashlar, p.x, p.z, p.y);
  vault(ashlar, rng);

  for (const c of layout.supports) {
    slab.block(c.x - 0.52, c.y0 - 0.1, c.z - 0.52, c.x + 0.52, c.y0 + 0.22, c.z + 0.52, 0.06);
    shaft(slab, c.x, c.z, 0.27, c.y0 + 0.2, c.y1 - 0.2, { seg: 12, flare: 1.8 });
    crockets(slab, c.x, c.z, 0.28, c.y1 - 0.55, 8, 0.24);
    slab.block(c.x - 0.56, c.y1 - 0.22, c.z - 0.56, c.x + 0.56, c.y1 + 0.04, c.z + 0.56, 0.05);
  }

  cornice(slab, 7, -23, -20, 14, -20, [0, 1]);            // north balcony
  cornice(slab, 7, 14, -23, 14, -20, [1, 0]);
  cornice(slab, 7, -23, -20, -23, -16.5, [1, 0]);         // its landing
  cornice(slab, 7, 6, 20, 27, 20, [0, -1]);               // south balcony
  cornice(slab, 7, 6, 20, 6, 27, [-1, 0]);
  cornice(slab, 3.5, -16, -10, -16, 2, [1, 0]);           // west platform
  cornice(slab, 3.5, -27, 2, -16, 2, [0, 1]);
  cornice(slab, 3.5, -23, -10, -16, -10, [0, -1]);
  cornice(slab, 3.5, 16, 8, 16, 20, [-1, 0]);             // east platform
  cornice(slab, 3.5, 16, 8, 27, 8, [0, -1]);
  for (const x of [-1.5, 1.5]) cornice(slab, 11, x, -20, x, 12, [Math.sign(x), 0], false);  // the bridge
  // ribs across its underside, and the end of it that fell
  for (let z = -18; z < 12; z += 3) slab.block(-1.42, 9.9, z - 0.22, 1.42, 10.55, z + 0.22, 0.08);
  for (let i = 0; i < 9; i++) { const x = -1.3 + i * 0.33, l = 0.2 + rng() * 0.7; rough.block(x - 0.2, 10.42 - rng() * 0.3, 11.8, x + 0.2, 10.98 - rng() * 0.2, 12 + l, 0.07, (rng() - 0.5) * 0.3); }

  for (const c of layout.stubs) stub(ashlar, rough, c, rng);
  for (const b of layout.hung) underside(rough, b, rng);
  for (const r of layout.abyssRects) throat(rough, r, rng);
  rubble(slab, rough, layout, rng);

  const glass = new THREE.BufferGeometry(), v = panes.flat();
  glass.setAttribute('position', new THREE.Float32BufferAttribute(v.flatMap((e) => e.p), 3));
  glass.setAttribute('uv', new THREE.Float32BufferAttribute(v.flatMap((e) => e.uv), 2));
  out.glass = glass;
  return out;
}

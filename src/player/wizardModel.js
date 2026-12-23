import * as THREE from 'three';
import { createBodyMaterial } from '../fx/charMaterials.js';
import { Sculpt } from '../fx/sculpt.js';
import { makeRadialGlowTexture } from '../fx/textures.js';
import { Cape } from './cape.js';
import { createKatana } from './katanaModel.js';

// The mage (PRD §6: hooded robe, glowing hands, casts with hands). One skinned
// body — robe, mantle, pauldrons, boots, staff and all — plus the cape, which is
// real cloth (see cape.js), and the katana that sometimes replaces the staff.
// Procedural animation: stride, cast, staff strike, dash lean, fall, collapse.

// Bind pose: feet at the origin, facing +Z, arms hanging a little clear.
const JOINTS = {
  hips: [null, 0, 0.95, 0],
  spine: ['hips', 0, 1.10, 0],
  chest: ['spine', 0, 1.30, -0.01],
  neck: ['chest', 0, 1.50, -0.01],
  head: ['neck', 0, 1.58, 0.01],
  peak: ['head', 0, 1.84, -0.18], tail: ['peak', 0, 1.755, -0.262],
  armR: ['chest', 0.205, 1.44, -0.01], elbowR: ['armR', 0.285, 1.19, -0.04], handR: ['elbowR', 0.325, 0.95, 0.03],
  armL: ['chest', -0.205, 1.44, -0.01], elbowL: ['armL', -0.285, 1.19, -0.04], handL: ['elbowL', -0.325, 0.95, 0.03],
  cuffR: ['elbowR', 0.334, 0.965, -0.075], cuffL: ['elbowL', -0.334, 0.965, -0.075],
  staff: ['handR', 0.345, 0.93, 0.055], shards: ['staff', 0.345, 1.985, 0.055],
  legR: ['hips', 0.095, 0.92, 0], kneeR: ['legR', 0.105, 0.50, 0.03], footR: ['kneeR', 0.105, 0.10, -0.02],
  legL: ['hips', -0.095, 0.92, 0], kneeL: ['legL', -0.105, 0.50, 0.03], footL: ['kneeL', -0.105, 0.10, -0.02],
};

const ROBE = { c: [0.046, 0.033, 0.098], rough: 0.93 };
const UNDER = { c: [0.022, 0.016, 0.046], rough: 0.95 };
const LINING = { c: [0.120, 0.014, 0.030], rough: 0.80 };
const MANTLE = { c: [0.026, 0.020, 0.048], rough: 0.86 };
const LEATHER = { c: [0.070, 0.034, 0.018], rough: 0.58 };
const GOLD = { c: [0.70, 0.40, 0.095], rough: 0.32, metal: 0.95 };
const BRAID = { c: [0.46, 0.245, 0.050], rough: 0.52, metal: 0.85 };   // the same gold as thread: sewn, not cast
const STEEL = { c: [0.25, 0.245, 0.30], rough: 0.30, metal: 0.95 };
const WOOD = { c: [0.060, 0.034, 0.020], rough: 0.74 };
const VOID = { c: [0.002, 0.002, 0.004], rough: 1 };
const LAMP = { EYES: 0, HAND_L: 1, HAND_R: 2, CRYSTAL: 3 };

// Half width, half depth and centre of the skirt at each height: the robe is
// lofted from it, and the cape is kept outside it.
const SKIRT = [[1.05, 0.152, 0.116, -0.005], [0.96, 0.176, 0.140, -0.006], [0.80, 0.208, 0.180, -0.012],
  [0.55, 0.254, 0.236, -0.022], [0.30, 0.300, 0.290, -0.034], [0.05, 0.345, 0.344, -0.044]];
const BUST = [[1.52, 0.110, 0.095, -0.012], [1.45, 0.190, 0.138, -0.014], [1.33, 0.200, 0.146, -0.008], [1.18, 0.168, 0.128, -0.004], [1.04, 0.156, 0.120, -0.005]];
const CAPELET = [[1.540, 0.082, 0.084, -0.012], [1.515, 0.140, 0.122, -0.016], [1.470, 0.222, 0.166, -0.020], [1.390, 0.284, 0.202, -0.024], [1.290, 0.320, 0.226, -0.026], [1.195, 0.345, 0.246, -0.030]];
const YOKE = [[1.552, 0.090, 0.090, -0.012], [1.530, 0.146, 0.128, -0.016], [1.488, 0.226, 0.174, -0.020], [1.430, 0.272, 0.204, -0.022], [1.385, 0.292, 0.216, -0.024]];

// the same cloth, k = 0 down in a fold … 1 out on its crest
const fold = (look, k) => ({ ...look, c: look.c.map((v) => v * (0.30 + 0.95 * Math.min(1, Math.max(0, k)))) });
const smooth01 = (t) => { const k = Math.min(1, Math.max(0, t)); return k * k * (3 - 2 * k); };

// Read a table of rows as one smooth curve, v = 0 at the top.
function profile(rows) {
  return (v) => {
    const t = Math.min(rows.length - 1.0001, Math.max(0, v * (rows.length - 1))), i = Math.floor(t), f = t - i;
    const P = [rows[Math.max(0, i - 1)], rows[i], rows[i + 1], rows[Math.min(rows.length - 1, i + 2)]];
    return rows[0].map((_, q) => 0.5 * (2 * P[1][q] + (P[2][q] - P[0][q]) * f + (2 * P[0][q] - 5 * P[1][q] + 4 * P[2][q] - P[3][q]) * f * f + (3 * P[1][q] - P[0][q] - 3 * P[2][q] + P[3][q]) * f * f * f));
  };
}
// Pull the outermost columns (or rows) in, so a border can be drawn crisply.
const hemmed = (n, w, both = true) => (u) => {
  const i = Math.round(u * n), a = both ? w * 1.12 : 0;
  if (both && i <= 2) return [0, w, a][i];
  if (i >= n - 2) return [1 - w * 1.12, 1 - w, 1][i - n + 2];
  return a + (i - (both ? 2 : 0)) / (n - (both ? 4 : 2)) * (1 - w * 1.12 - a);
};

let built = null;
function sculptWizard() {
  if (built) return built;
  const s = new Sculpt(JOINTS);
  const left = (fn) => { s.flip = true; fn(); s.flip = false; };

  // ---- robe. Loose cloth is weighted between the hips and whichever leg is
  // under it, so the stride moves it without anyone having to animate it.
  const drape = (u, v, p) => {
    const t = smooth01((0.99 - p[1]) / 0.46) * 0.82, low = smooth01((0.56 - p[1]) / 0.42) * 0.55, r = smooth01(p[0] / 0.30 + 0.5);
    return [['hips', 1 - t], ['legR', t * r * (1 - low)], ['legL', t * (1 - r) * (1 - low)], ['kneeR', t * r * low], ['kneeL', t * (1 - r) * low]];
  };
  const skirt = profile(SKIRT), eu = hemmed(64, 0.013), ev = hemmed(16, 0.035, false);
  const folds = (a) => Math.pow(Math.abs(Math.sin(a * 5.5 + 0.8)), 0.75) * 0.75 + Math.sin(a * 13 + 0.4) * 0.22 + Math.sin(a * 3 + 2) * 0.2;
  s.loft(64, 16, (u, v) => {
    const h = ev(v), open = 0.12 + 0.46 * smooth01(h * 1.1), a = open + eu(u) * (Math.PI * 2 - open * 2);
    const [y, rx, rz, cz] = skirt(h), f = folds(a) * (0.004 + 0.034 * h * h);
    return [Math.sin(a) * (rx + f), y + (h > 0.9 ? Math.sin(a * 7) * 0.008 : 0), Math.cos(a) * (rz + f) + cz];
  }, { bone: drape, both: 0.004, look: (u, v) => {
    if (eu(u) < 0.0135 || eu(u) > 0.9865 || ev(v) > 0.963) return BRAID;
    const open = 0.12 + 0.46 * smooth01(ev(v) * 1.1);
    return fold(ROBE, 0.55 + (folds(open + eu(u) * (Math.PI * 2 - open * 2)) - 0.55) * (0.5 + ev(v)));
  } });
  s.loft(24, 9, (u, v) => {
    const a = (u - 0.5) * 2.6, [y, rx, rz, cz] = skirt(v * 0.97 + 0.02), f = Math.sin(a * 11) * 0.012 * v;
    return [Math.sin(a) * (rx * 0.84 + f), y, Math.cos(a) * (rz * 0.84 + f) + cz];
  }, { bone: drape, look: (u, v) => fold(UNDER, 0.5 + 0.5 * Math.sin((u - 0.5) * 28.6) * v) });
  const bust = profile(BUST);
  s.loft(32, 8, (u, v) => {
    const a = u * Math.PI * 2, [y, rx, rz, cz] = bust(v);
    return [Math.sin(a) * rx, y, Math.cos(a) * rz + cz];
  }, {
    closed: true, look: ROBE,
    bone: (u, v, p) => { const c = smooth01((p[1] - 1.12) / 0.16), h = smooth01((1.12 - p[1]) / 0.12); return [['chest', c + 1e-3], ['spine', 1 - Math.max(c, h) + 1e-3], ['hips', h]]; },
  });
  // stole, down the front to the shins, with a line of runes
  const su = hemmed(10, 0.10), sv = hemmed(18, 0.02, false);
  s.loft(10, 18, (u, v) => {
    const y = 1.43 - sv(v) * 1.20, x = (su(u) - 0.5) * (0.13 + sv(v) * 0.07);
    const [, rx, rz, cz] = y > 1.05 ? bust((1.52 - y) / 0.48) : skirt((1.05 - y));
    const drop = v > 0.93 ? (1 - Math.abs(su(u) - 0.5) * 2) * 0.06 * ((v - 0.93) / 0.07) : 0;
    return [x, y - drop, Math.sqrt(Math.max(0, 1 - (x / rx) ** 2)) * rz + cz + 0.014 + 0.05 * sv(v) * sv(v)];
  }, {
    bone: (u, v, p) => (p[1] > 1.05 ? [['chest', smooth01((p[1] - 1.1) / 0.16) + 1e-3], ['hips', 1 - smooth01((p[1] - 1.05) / 0.2) + 1e-3]] : drape(u, v, p)), both: 0.003,
    look: (u, v) => (su(u) < 0.105 || su(u) > 0.895 || sv(v) > 0.979 ? BRAID
      : { c: [0.120, 0.010, 0.026], rough: 0.85, heat: Math.abs(u - 0.5) < 0.12 && Math.round(v * 18) % 3 === 1 ? 3.2 : 0 }),
  });
  // belt, buckle, and the book of spells on its chain
  s.loft(32, 4, (u, v) => {
    const a = u * Math.PI * 2, [, rx, rz, cz] = skirt(0.04), y = 1.055 - v * 0.075, r = 0.016 + 0.004 * Math.sin(v * Math.PI);
    return [Math.sin(a) * (rx + r), y - 0.012 * Math.sin(a), Math.cos(a) * (rz + r) + cz];
  }, { closed: true, bone: 'hips', look: (u, v) => (v === 0 || v === 1 ? GOLD : LEATHER) });
  s.ball([0, 1.018, 0.145], [0.040, 0.044, 0.014], { bone: 'hips', look: GOLD });
  s.ball([0, 1.018, 0.158], [0.018, 0.022, 0.010], { bone: 'hips', look: { c: [0.02, 0.02, 0.08], rough: 0.2, heat: 3 } });
  left(() => {
    s.loft(16, 6, (u, v) => {
      const a = u * Math.PI * 2, q = (c) => Math.sign(c) * Math.pow(Math.abs(c), 0.25), k = v < 0.02 || v > 0.98 ? 0.4 : 1;
      return [0.232 + q(Math.sin(a)) * 0.026 * k, 0.94 - v * 0.17, 0.03 + q(Math.cos(a)) * 0.062 * k];
    }, { closed: true, bone: () => [['hips', 0.6], ['legR', 0.4]], look: (u, v) => (v < 0.2 || v > 0.8 ? GOLD : LEATHER) });
    s.tube([[0.20, 1.02, 0.05], [0.225, 0.98, 0.045], [0.232, 0.94, 0.03]], [0.006, 0.006, 0.006], { seg: 5, bone: 'hips', look: GOLD });
  });

  // ---- mantle: a scalloped capelet with a stiff yoke over it
  const wing = (k) => (u, v, p) => { const a = smooth01((Math.abs(p[0]) - 0.17) / 0.17) * k * smooth01(v * 1.6); return [['chest', 1 - a], [p[0] > 0 ? 'armR' : 'armL', a + 1e-4]]; };
  const crease = (a) => Math.sin(a * 9) * 0.5 + Math.sin(a * 14 + 1) * 0.5;
  const layer = (rows, nv, w, scallop, depth, look, k) => {
    const f = profile(rows), e = hemmed(nv, w, false);
    s.loft(56, nv, (u, v) => {
      const a = u * Math.PI * 2, h = e(v), [y, rx, rz, cz] = f(h), tooth = Math.abs(Math.sin(a * scallop / 2)), r = crease(a) * 0.013 * h;
      // under the cape it lies flat against the back
      const flat = 1 - 0.20 * h * smooth01((-Math.cos(a) - 0.45) / 0.4);
      return [Math.sin(a) * (rx + r), y - tooth * depth * h ** 4, Math.cos(a) * (rz + r) * flat + cz];
    }, { closed: true, bone: wing(k), look: (u, v) => (e(v) > 1 - w * 1.05 ? BRAID : fold(look, 0.62 + crease(u * Math.PI * 2) * 0.55 * e(v))) });
  };
  layer(CAPELET, 11, 0.055, 14, 0.045, ROBE, 0.62);
  layer(YOKE, 8, 0.10, 12, 0.028, MANTLE, 0.45);

  // ---- pauldrons: three lames a side, each tucked under the last
  s.both(() => {
    const P = [0.80, 0.60, 0], U = [-0.60, 0.80, 0], Z = [0, 0, 1];
    const lame = (c, r, from, to, look) => {
      const e = hemmed(6, 0.16, false);
      s.loft(26, 6, (u, v) => {
        const a = -u * Math.PI * 2, t = from + e(v) * (to - from), k = Math.sin(t), h = Math.cos(t);
        return [0, 1, 2].map((q) => c[q] + r * (P[q] * h * 0.92 + (U[q] * Math.cos(a) + Z[q] * Math.sin(a) * 1.16) * k));
      }, { closed: true, bone: () => [['armR', 0.6], ['chest', 0.4]], look: (u, v) => (e(v) > 0.83 ? GOLD : look) });
    };
    lame([0.262, 1.402, -0.014], 0.118, 0.75, 1.62, STEEL);
    lame([0.250, 1.432, -0.014], 0.122, 0.60, 1.42, STEEL);
    lame([0.236, 1.462, -0.014], 0.124, 0.02, 1.20, STEEL);
    s.ball([0.236 + 0.099, 1.462 + 0.074, -0.014], 0.021, { bone: 'armR', look: GOLD });
    for (const [z, h, x] of [[0.052, 0.085, 0.03], [-0.020, 0.115, 0.05], [-0.088, 0.085, 0.03]]) {
      s.tube([[0.262, 1.560, z - 0.012], [0.285 + x * 0.4, 1.575 + h * 0.62, z * 1.3 - 0.016], [0.268 + x * 0.2, 1.575 + h, z * 1.35 - 0.024]], [0.017, 0.011, 0.002], { bone: 'armR', look: STEEL, seg: 6 });
    }
  });

  // ---- hood: a deep cowl with nothing in it but the eyes. Its folds run from the
  // brow round to the nape, and the point of it has fallen over behind
  const drawn = (x, y, z) => {
    if (z < -0.24) return 0;
    const a = Math.abs(Math.atan2(x, -z));
    return (Math.sin(a * 5 + y * 34) * 0.6 + Math.sin(a * 9 - y * 21) * 0.4) * smooth01((1.83 - y) / 0.2) * smooth01((0.11 - z) / 0.06);
  };
  s.flesh(0.0165, (b) => {
    b.ball('head', [0, 1.700, -0.030], [0.136, 0.158, 0.160]);
    b.limb('head', [0, 1.790, -0.060], [0, 1.836, -0.170], 0.108, 0.070, { k: 0.08 });
    b.limb('peak', [0, 1.836, -0.170], [0, 1.770, -0.262], 0.070, 0.044, { k: 0.06 });
    b.limb('tail', [0, 1.770, -0.262], [0.003, 1.668, -0.300], 0.043, 0.015, { k: 0.04, twin: false });
    b.limb('head', [0.104, 1.560, 0.070], [0.112, 1.720, 0.098], 0.030, 0.027, { k: 0.05 });
    b.limb('head', [0.112, 1.720, 0.098], [0.0001, 1.838, 0.090], 0.027, 0.030, { k: 0.05 });
    b.limb('neck', [0, 1.620, -0.070], [0, 1.540, -0.080], 0.098, 0.124, { k: 0.07 });
    b.ball('neck', [0.080, 1.528, 0.000], [0.118, 0.044, 0.112], { k: 0.06 });
    b.ball('head', [0, 1.690, 0.085], [0.086, 0.118, 0.150], { cut: true, k: 0.018, look: VOID });
    b.ball('neck', [0, 1.548, 0.050], [0.088, 0.050, 0.070], { k: 0.02, look: UNDER });
  }, {
    look: ROBE, soft: 0.05,
    shape: (x, y, z) => drawn(x, y, z) * 0.0070,
    paint: (p, n, L) => { if (L.c[2] > 0.008) L.c = fold(L, 0.62 - drawn(...p) * 0.75).c; },
  });
  // its hem, in gold, and a jewel at the brow
  s.tube([[0.112, 1.545, 0.092], [0.125, 1.640, 0.120], [0.108, 1.755, 0.128], [0, 1.852, 0.112], [-0.108, 1.755, 0.128], [-0.125, 1.640, 0.120], [-0.112, 1.545, 0.092]],
    [0.008, 0.009, 0.009, 0.010, 0.009, 0.009, 0.008], { seg: 6, steps: 30, bone: 'head', look: BRAID, cap: false });
  s.lamp(LAMP.EYES, () => s.both(() => s.ball([0.037, 1.692, 0.070], [0.0165, 0.0085, 0.007], { bone: 'head', look: { ...VOID, lamp: 1 }, seg: 8, rows: 5 })));

  // ---- sleeves, wide at the cuff and dark inside
  s.both(() => {
    s.tube([[0.195, 1.455, -0.012], [0.238, 1.330, -0.026], [0.285, 1.190, -0.042], [0.312, 1.070, -0.012], [0.336, 0.945, 0.036]], [0.078, 0.080, 0.074, 0.086, 0.116],
      { seg: 20, steps: 22, bone: ['armR', 'armR', 'elbowR', 'elbowR', 'elbowR'], look: (v) => (v > 0.955 ? BRAID : ROBE), ridge: [8, 0.07], oval: 1.06, cap: false });
    s.ball([0.334, 0.956, 0.032], [0.106, 0.014, 0.112], { bone: 'elbowR', look: VOID, seg: 16, rows: 4 });
    s.tube([[0.316, 1.05, -0.004], [0.328, 0.985, 0.020], [0.334, 0.945, 0.034]], [0.040, 0.037, 0.031], { seg: 9, bone: 'elbowR', look: LEATHER });
  });
  // and a long under-sleeve that falls out of the cuff to a point. It hangs by
  // its own bones, so it goes on hanging whatever the arm is doing
  s.both(() => {
    const e = hemmed(10, 0.10, false);
    s.loft(18, 10, (u, v) => {
      const a = (62 + 236 * u) * Math.PI / 180, h = e(v), back = Math.max(0, -Math.cos(a)), drop = 0.035 + 0.285 * back ** 1.5;
      const r = 0.110 * (1 - 0.42 * h * h) + Math.sin(a * 7) * 0.007 * h;
      return [0.334 + Math.sin(a) * r, 0.975 - drop * h, 0.032 + Math.cos(a) * (0.112 - 0.012 * h + Math.sin(a * 7) * 0.005 * h)];
    }, {
      both: 0.0035, bone: (u, v) => { const k = smooth01((v - 0.06) / 0.42); return [['elbowR', 1 - k + 1e-4], ['cuffR', k + 1e-4]]; },
      look: (u, v) => (e(v) > 0.885 ? BRAID : fold(LINING, 0.55 + 0.45 * Math.sin((62 + 236 * u) * Math.PI / 180 * 7))),
    });
  });
  // gloved hands: one shut round the staff, one open and ready
  const SKIN = { c: [0.060, 0.036, 0.030], rough: 0.6, lamp: 0.10 };
  s.lamp(LAMP.HAND_R, () => s.flesh(0.0105, (b) => {
    b.ball('handR', [0.332, 0.930, 0.036], [0.026, 0.044, 0.036], { twin: false });
    for (let i = 0; i < 4; i++) {
      const y = 0.958 - i * 0.021;
      b.limb('handR', [0.318, y, 0.060], [0.340, y - 0.002, 0.088], 0.0115, 0.011, { k: 0.008, twin: false });
      b.limb('handR', [0.340, y - 0.002, 0.088], [0.366, y - 0.004, 0.070], 0.011, 0.009, { k: 0.008, twin: false });
    }
    b.limb('handR', [0.345, 0.962, 0.030], [0.374, 0.966, 0.062], 0.012, 0.010, { k: 0.012, twin: false });
  }, { look: SKIN, ao: 0.6 }));
  left(() => s.lamp(LAMP.HAND_L, () => s.flesh(0.0105, (b) => {
    b.ball('handR', [0.336, 0.915, 0.036], [0.022, 0.044, 0.038], { twin: false });
    for (let i = 0; i < 4; i++) {
      const z = 0.066 - i * 0.021, l = [0.052, 0.060, 0.056, 0.044][i];
      b.limb('handR', [0.336, 0.884, z], [0.336, 0.884 - l * 0.62, z + 0.012], 0.0115, 0.0105, { k: 0.010, twin: false });
      b.limb('handR', [0.336, 0.884 - l * 0.62, z + 0.012], [0.326, 0.884 - l * 1.15, z + 0.030], 0.0105, 0.0085, { k: 0.008, twin: false });
    }
    b.limb('handR', [0.330, 0.935, 0.066], [0.318, 0.895, 0.092], 0.012, 0.009, { k: 0.012, twin: false });
  }, { look: SKIN, ao: 0.6 })));

  // ---- boots
  s.flesh(0.019, (b) => {
    b.limb('legR', [0.095, 0.80, 0], [0.105, 0.50, 0.03], 0.075, 0.060);
    b.limb('kneeR', [0.105, 0.50, 0.03], [0.105, 0.11, -0.02], 0.062, 0.046, { belly: 0.008 });
    b.limb('footR', [0.105, 0.060, -0.045], [0.110, 0.045, 0.115], 0.046, 0.034, { k: 0.04 });
    b.ball('kneeR', [0.105, 0.415, 0.020], [0.074, 0.026, 0.074], { k: 0.015, look: { ...LEATHER, c: [0.11, 0.06, 0.03] } });
  }, { look: LEATHER, soft: 0.05 });

  // ---- the staff: a twist of old wood with two horns of it curled round a crystal
  const X = 0.345, Z = 0.055, at = (x, y, z) => [X + x, 0.93 + y, Z + z];
  s.tube([at(0.004, -0.90, 0), at(-0.005, -0.55, 0.006), at(0.004, -0.2, -0.004), at(0, 0.1, 0.003), at(-0.004, 0.45, -0.003), at(0.002, 0.78, 0)],
    [0.016, 0.019, 0.018, 0.019, 0.021, 0.027], { seg: 9, steps: 34, bone: 'staff', look: WOOD, ridge: [13, 0.16], twist: 9 });
  s.tube([at(0.004, -0.92, 0), at(0.002, -0.80, 0)], [0.004, 0.023], { seg: 8, bone: 'staff', look: STEEL });
  for (const [y, r] of [[-0.16, 0.026], [0.155, 0.026], [0.70, 0.034], [0.775, 0.036]]) s.tube([at(0, y, 0), at(0, y + 0.024, 0)], [r, r], { seg: 12, steps: 2, bone: 'staff', look: GOLD });
  s.tube([at(0, -0.135, 0), at(0, 0.155, 0)], [0.0225, 0.0225], { seg: 9, steps: 20, bone: 'staff', look: LEATHER, ridge: [10, 0.16] });
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2 + 0.4, c = Math.cos(a), n = Math.sin(a), big = i % 2 === 0, k = big ? 1 : 0.66;
    s.tube([at(c * 0.012, 0.76, n * 0.012), at(c * 0.085 * k, 0.86, n * 0.085 * k), at(c * 0.112 * k, 0.99, n * 0.112 * k), at(c * 0.082 * k, 0.99 + 0.13 * k, n * 0.082 * k), at(c * 0.022 * k, 0.99 + 0.205 * k, n * 0.022 * k)],
      [0.021, 0.018, 0.0145, 0.010, 0.002], { seg: 7, steps: 18, bone: 'staff', look: (v) => (v > 0.8 ? GOLD : WOOD), ridge: [9, 0.12] });
  }
  s.lamp(LAMP.CRYSTAL, () => {
    s.gem(at(0, 1.045, 0), 0.043, 0.085, 0.100, { bone: 'shards', look: { c: [0.30, 0.22, 0.60], rough: 0.12, lamp: 0.95 } });
    for (let i = 0; i < 3; i++) {
      const a = i * Math.PI * 2 / 3;
      s.gem(at(Math.cos(a) * 0.075, 1.055 + (i - 1) * 0.035, Math.sin(a) * 0.075), 0.010, 0.022, 0.026, { bone: 'shards', look: { c: [0.30, 0.22, 0.60], rough: 0.12, lamp: 0.8 }, seg: 4 });
    }
  });

  built = { sculpt: s, geometry: s.geometry() };
  return built;
}

// What the hands burn when nothing is being charged. The Mega Blast pose swaps
// them cold and has to have something to put back.
const HAND_FIRE = 0xff8830;
const CHARGE_HAND_EMISSIVE = 0x4a9cff;
const CRYSTAL_GLOW = 1.1;

export function createWizardModel() {
  const { sculpt, geometry } = sculptWizard();
  const mat = createBodyMaterial({
    detail: 'cloth', scale: 1.15, depth: 0.010, glow: 0x7a4dff, rim: 0x0c0820,
    lamps: [new THREE.Color(0x86d4ff).multiplyScalar(5)],
  });
  const group = new THREE.Group();
  const { mesh, bones } = Sculpt.body(sculpt, geometry, mat);
  group.add(mesh);

  const chest = bones.chest;
  chest.userData.restWorld = new THREE.Vector3(...JOINTS.chest.slice(1));
  const cape = new Cape({
    anchor: chest,
    // just clear of the capelet at the top and of the skirt all the way down
    body: [[1.46, 0.25, 0.200, -0.022], [1.36, 0.31, 0.226, -0.026], [1.18, 0.345, 0.246, -0.032], [1.02, 0.245, 0.215, -0.020], ...SKIRT.slice(2).map(([y, w, d, z]) => [y, w + 0.045, d + 0.050, z])],
    pins: (t) => { const x = (0.5 - t) * 2; return [x * 0.232, 1.488 - 0.020 * x * x, -0.158 - 0.058 * (1 - x * x)]; },
  });
  group.add(cape.mesh);

  // a breath of light round the crystal: it is what the eye finds first
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({
    map: makeRadialGlowTexture('rgba(190,150,255,0.85)', 'rgba(90,40,220,0)'), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.35,
  }));
  halo.scale.setScalar(0.62);
  bones.shards.add(halo);

  // Onikiri rides in the same fist as the staff, and exactly one of the two is
  // ever there — so a claimed blade swings on the identical rig, with no second
  // animation path to keep in step.
  const katana = createKatana();
  katana.group.position.set(0.018, -0.045, 0.022);
  katana.group.visible = false;
  bones.handR.add(katana.group);

  // The hands' and crystal's fire, held the way a material holds it: whoever
  // drives a pose writes colour and strength here and the shader reads the product.
  const ember = (hex) => ({ emissive: new THREE.Color(hex), emissiveIntensity: 0 });
  const model = {
    group, mesh, bones, cape, halo, katana, fx: mat.fx,
    armL: { pivot: bones.armL, hand: bones.handL },
    armR: { pivot: bones.armR, hand: bones.handR },
    staff: bones.staff,
    handMatR: ember(HAND_FIRE), handMatL: ember(HAND_FIRE),
    handEmissive: new THREE.Color(HAND_FIRE).getHex(),
    crystalMat: { emissive: new THREE.Color(0x9a6cff), emissiveIntensity: CRYSTAL_GLOW },
    grip: new THREE.Quaternion(),
    pose: {
      stride: 0, run: 0, air: 0, dir: new THREE.Vector2(0, 1), drop: 0, breath: 0,
      sleeve: [0, 1].map(() => ({ x: 0, vx: 0, z: 0, vz: 0, was: 0 })),
    },
    // 'staff' | 'katana' — which weapon the hand is holding right now
    setMelee(id) {
      const blade = id === 'katana';
      bones.staff.scale.setScalar(blade ? 1e-4 : 1);
      halo.visible = !blade;
      katana.group.visible = blade;
    },
  };
  return model;
}

const Q = new THREE.Quaternion(), Q2 = new THREE.Quaternion(), E = new THREE.Euler(), AXIS = new THREE.Vector3();
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);

export function animateWizard(model, anim, dt, time) {
  const { bones: b, group, pose, fx } = model;

  if (anim.dead) {
    // knees first, then the rest of the body over them
    anim.deathT = Math.min(1, (anim.deathT ?? 0) + dt * 1.2);
    const k = smooth01(anim.deathT / 0.45), f = smooth01((anim.deathT - 0.3) / 0.7);
    b.hips.position.y = b.hips.userData.rest.y - 0.40 * k - 0.36 * f;
    b.hips.position.z = -0.10 * k + 0.24 * f;
    for (const [l, n] of [[b.legR, b.kneeR], [b.legL, b.kneeL]]) { l.rotation.set(-0.95 * k + 1.0 * f, 0, 0); n.rotation.x = 1.75 * k - 1.0 * f; }
    b.hips.rotation.set(0.25 * k + 1.15 * f, 0, 0.10 * f);
    b.spine.rotation.set(0.25 * k, 0, 0); b.chest.rotation.set(0.2 * k, 0, 0); b.head.rotation.set(0.45 * k, 0.4 * f, 0);
    b.armR.rotation.set(-0.5 * k - 0.9 * f, 0, 0.5 * k); b.armL.rotation.set(-0.3 * k - 1.2 * f, 0, -0.35 * k);
    group.rotation.set(0, 0, 0);
    group.position.set(0, 0, 0);
    glow(model, dt, 0);
    drapeCape(model, dt, true);
    return;
  }
  group.position.set(0, 0, 0);
  group.rotation.set(0, 0, 0);
  b.hips.position.copy(b.hips.userData.rest);

  // ---- where the weight is
  const speed = anim.speed, run = Math.min(1, speed / 6.4);
  pose.run += (run - pose.run) * ease(10, dt);
  pose.air += ((anim.grounded ? 0 : 1) - pose.air) * ease(anim.grounded ? 14 : 9, dt);
  pose.stride += dt * (3.4 + speed * 1.12) * (anim.grounded ? 1 : 0.35);
  pose.breath += dt;
  if (speed > 0.6) {
    const l = Math.max(-1, Math.min(1, anim.lateral * 1.5 * (6.4 / speed) ** 0.2)), f = anim.forward ?? 1;
    pose.dir.lerp(Q_DIR.set(l, f).normalize(), ease(12, dt));
  }
  const R = pose.run * (1 - pose.air), ph = pose.stride, breath = Math.sin(pose.breath * 1.7);
  const fwd = pose.dir.y, lat = pose.dir.x;

  // ---- legs: a real run, along whichever way the feet are going
  for (const [leg, knee, foot, s] of [[b.legR, b.kneeR, b.footR, 1], [b.legL, b.kneeL, b.footL, -1]]) {
    const p = ph + (s > 0 ? 0 : Math.PI), swing = Math.sin(p) * 0.62 * R, lift = Math.max(0, Math.cos(p)) * R;
    leg.rotation.x = -swing * fwd - lift * 0.30 - 0.06 - pose.air * (s > 0 ? 0.75 : 0.10);
    leg.rotation.z = swing * lat * 0.75 + s * 0.03;
    knee.rotation.x = 0.10 + lift * 1.15 + Math.max(0, -Math.sin(p)) * 0.35 * R + pose.air * (s > 0 ? 1.05 : 0.55);
    foot.rotation.x = -leg.rotation.x * 0.4 - knee.rotation.x * 0.45 + pose.air * 0.4;
  }

  // ---- body: bob, lean into the run, sway of the hips against the shoulders
  const lean = anim.dashing ? 0.42 : 0.16 * pose.run;
  b.hips.position.y += Math.abs(Math.sin(ph)) * 0.045 * R - 0.030 * R + breath * 0.004;
  b.hips.rotation.set(lean * 0.55 * fwd, Math.sin(ph) * 0.10 * R - lat * 0.35 * pose.run, -lat * 0.10 * pose.run + Math.cos(ph) * 0.035 * R);
  b.spine.rotation.set(lean * 0.30 * fwd, -Math.sin(ph) * 0.09 * R + lat * 0.18 * pose.run, -lat * 0.05 * pose.run);
  b.chest.rotation.set(lean * 0.25 + breath * 0.012, -Math.sin(ph) * 0.10 * R + lat * 0.17 * pose.run, 0);
  b.neck.rotation.set(-lean * 0.45 * fwd, 0, 0);
  b.head.rotation.set(-lean * 0.35 - anim.aimPitch * 0.12 * Math.min(1, anim.castT * 5), 0, lat * 0.08 * pose.run);
  // the hood's tail streams out behind, a beat late
  pose.drop += ((0.75 * pose.run + (anim.dashing ? 0.6 : 0) + pose.air * 0.4) - pose.drop) * ease(5, dt);
  b.peak.rotation.set(pose.drop * 0.35, Math.sin(ph) * 0.10 * R, Math.sin(ph) * 0.05 * R);
  b.tail.rotation.set(pose.drop * 0.75 + Math.sin(ph * 2 - 0.8) * 0.14 * R + breath * 0.02, 0, -Math.sin(ph - 0.6) * 0.16 * R - lat * 0.3 * pose.run);

  // ---- arms: the staff hand carries, the free hand swings
  const swing = Math.sin(ph) * R;
  const arm = { rx: -0.30 - swing * 0.26, rz: 0.10 + pose.air * 0.20, re: -0.62 - 0.18 * R, lx: 0.05 + swing * 0.62, lz: -0.10 - pose.air * 0.75, le: -0.28 - 0.62 * R };
  arm.lx -= pose.air * 0.35;
  arm.rx += breath * 0.012;
  let upright = 1, tilt = 0.10 + 0.34 * pose.run + (anim.dashing ? 0.35 : 0), roll = -0.05;   // how the staff is held

  if (anim.castT > 0) {
    // the staff goes out toward the aim and the shoulder goes with it
    const k = Math.min(1, anim.castT / 0.09);
    arm.rx += (-1.38 - anim.aimPitch * 0.75 - arm.rx) * k;
    arm.re += (-0.16 - arm.re) * k;
    arm.rz += (-0.06 - arm.rz) * k;
    arm.lx += (0.45 - arm.lx) * k * 0.7;
    b.chest.rotation.y += 0.30 * k;
    b.spine.rotation.x -= 0.05 * k;
    tilt += (0.46 - anim.aimPitch * 0.5 - tilt) * k;
    model.handMatR.emissiveIntensity = 2.4 * k;
  } else {
    model.handMatR.emissiveIntensity = Math.max(0, model.handMatR.emissiveIntensity - dt * 8);
  }
  model.handMatL.emissiveIntensity = Math.max(0, model.handMatL.emissiveIntensity - dt * 8);

  // Staff Strike — applied last, so it wins over the idle swing and the cast
  // pose. With the arm pitched to about -90 deg the pivot's Z rotation reads as
  // a flat arc in front of the wizard: the same sweep the hitbox measures.
  if (anim.swingT > 0) {
    const s = 1 - anim.swingT / anim.swingDur;
    let pitch, sweep, charge;
    if (s < 0.24) {                                   // cock back over the shoulder
      const k = smooth01(s / 0.24);
      pitch = -1.2 * k; sweep = 1.2 * k; charge = k;
    } else if (s < 0.55) {                            // the sweep itself
      const k = smooth01((s - 0.24) / 0.31);
      pitch = -1.2 - 0.22 * Math.sin(k * Math.PI);
      sweep = 1.2 - 2.5 * k; charge = 1;
    } else {                                          // recover to a carry
      const k = smooth01((s - 0.55) / 0.45);
      pitch = -1.2 * (1 - k); sweep = -1.3 * (1 - k); charge = 1 - k;
    }
    arm.rx = pitch + arm.rx * (1 - charge);
    arm.rz = sweep + arm.rz * (1 - charge);
    arm.re *= 1 - 0.85 * charge;
    upright = 1 - charge;                             // the weapon runs out along the arm
    b.hips.rotation.y += sweep * 0.12;                // the whole body follows through
    b.chest.rotation.y += sweep * 0.32;
    arm.lx = 0.25 * charge + arm.lx * (1 - charge); arm.lz = -0.55 * charge + arm.lz * (1 - charge);
    model.crystalMat.emissiveIntensity = CRYSTAL_GLOW + 2.6 * charge;
    model.katana.edgeMat.emissiveIntensity = 1.15 + 3.6 * charge;
  } else {
    model.crystalMat.emissiveIntensity = Math.max(CRYSTAL_GLOW + (anim.castT > 0 ? 9 * anim.castT : 0), model.crystalMat.emissiveIntensity - dt * 6);
    model.katana.edgeMat.emissiveIntensity = Math.max(1.15, model.katana.edgeMat.emissiveIntensity - dt * 7);
  }

  // Mega Blast — the held pose, applied after everything else because it is the
  // one animation that lasts seconds rather than frames. Both arms come up and
  // close around the sun growing between the hands, which burn colder and
  // brighter as it fills. The right arm yields to a staff sweep mid-charge (the
  // mage can still swat with one hand); the left keeps cradling it throughout.
  if (anim.charging) {
    const k = anim.charge01;
    // a tremor that tightens with the charge — holding it gets harder
    const tremor = Math.sin(time * (17 + 34 * k)) * 0.04 * k;
    const lift = -1.12 - 0.26 * k + tremor, close = 0.30 - 0.14 * k;   // hands draw together around the orb
    arm.lx = lift; arm.lz = close; arm.le = -0.22;
    if (anim.swingT <= 0) { arm.rx = lift; arm.rz = -close; arm.re = -0.22; tilt = 0.05 - 0.25 * k; roll = -0.22; }
    b.spine.rotation.x -= 0.14 * k;   // brace back against what is being held
    const heat = 1.4 + 7 * k * k;
    model.handMatL.emissive.setHex(CHARGE_HAND_EMISSIVE);
    model.handMatR.emissive.setHex(CHARGE_HAND_EMISSIVE);
    model.handMatL.emissiveIntensity = heat;
    model.handMatR.emissiveIntensity = heat;
    model.crystalMat.emissiveIntensity = Math.max(model.crystalMat.emissiveIntensity, CRYSTAL_GLOW + 4 * k);
  }

  b.armR.rotation.set(arm.rx, 0, arm.rz); b.elbowR.rotation.x = arm.re;
  b.armL.rotation.set(arm.lx, 0, arm.lz); b.elbowL.rotation.x = arm.le;

  // The sleeves hang from the wrists by their own weight: turned back against
  // the arm to the world's down, then left behind by whatever moves them.
  for (const [cuff, armB, elbow, i, rx] of [[b.cuffR, b.armR, b.elbowR, 0, arm.rx + arm.re], [b.cuffL, b.armL, b.elbowL, 1, arm.lx + arm.le]]) {
    const s = pose.sleeve[i], v = dt > 0 ? (rx - s.was) / dt : 0;
    s.was = rx;
    const px = 0.50 * pose.run * fwd - Math.max(-9, Math.min(9, v)) * 0.075 + (anim.dashing ? 0.6 : 0) * fwd - pose.air * 0.25;
    const pz = -0.55 * pose.run * lat;
    for (let left = Math.min(dt, 0.05); left > 1e-5; left -= 0.012) {
      const h = Math.min(left, 0.012);
      s.vx += ((px - s.x) * 150 - s.vx * 9) * h; s.x += s.vx * h;
      s.vz += ((pz - s.z) * 150 - s.vz * 9) * h; s.z += s.vz * h;
    }
    Q.identity();
    for (const j of [b.hips, b.spine, b.chest, armB, elbow]) Q.multiply(j.quaternion);
    cuff.quaternion.copy(Q.invert()).multiply(Q2.setFromEuler(E.set(s.x, 0, s.z)));
  }

  // The staff stands by itself: whatever the arm is doing, the wrist turns until
  // the wood is at the angle asked for — unless it is being swung.
  Q.identity();
  for (const j of [b.hips, b.spine, b.chest, b.armR, b.elbowR]) Q.multiply(j.quaternion);
  Q2.setFromEuler(E.set(tilt, 0, roll));
  Q.invert().multiply(Q2);
  Q2.setFromEuler(E.set(Math.PI - 0.12, 0, 0));       // head of the staff out past the knuckles
  model.grip.copy(Q).slerp(Q2, 1 - upright);
  b.staff.quaternion.copy(model.grip);
  // swung, it slides out through the fist: a blow lands with the length of it
  b.staff.position.copy(b.staff.userData.rest).addScaledVector(AXIS.set(0, 1, 0).applyQuaternion(model.grip), 0.42 * (1 - upright));
  // the blade is carried edge forward and turns to lead with it in the cut
  model.katana.group.quaternion.copy(model.grip).multiply(Q2.setFromAxisAngle(AXIS.set(0, 1, 0), -Math.PI * (1 - 0.5 * upright)));
  b.shards.rotation.y = time * 1.1;
  b.shards.position.y = b.shards.userData.rest.y + Math.sin(time * 2.1) * 0.008;

  fx.heat.value = 0.8 + 0.2 * Math.sin(time * 1.9) + (anim.charging ? anim.charge01 * 1.6 : 0);
  glow(model, dt, anim.charging ? anim.charge01 : Math.min(1, anim.castT * 3.5));
  drapeCape(model, dt, anim.grounded, anim.dashing);
}
const Q_DIR = new THREE.Vector2();

// Push the hands', eyes' and crystal's fire to the shader.
function glow(model, dt, power) {
  const lamp = model.fx.lamp.value, { handMatL: l, handMatR: r, crystalMat: c } = model;
  lamp[LAMP.HAND_L].copy(l.emissive).multiplyScalar(l.emissiveIntensity * 9);
  lamp[LAMP.HAND_R].copy(r.emissive).multiplyScalar(r.emissiveIntensity * 9);
  lamp[LAMP.CRYSTAL].copy(c.emissive).multiplyScalar(c.emissiveIntensity * 2.6);
  model.halo.material.opacity = Math.min(0.9, 0.20 + 0.13 * c.emissiveIntensity);
  const g = model.cape.mat.fx.glow;                   // the sigil on the cape answers the spell
  g.value += ((0.30 + power * 2.6) - g.value) * ease(power > g.value / 3 ? 18 : 3, dt);
}

function drapeCape(model, dt, grounded, dashing = false) {
  const root = model.group.parent;
  if (!root || !model.group.visible || dt <= 0) return;
  const { bones: b } = model;
  // how far back each calf is thrown, for the cloth hanging behind it
  const back = (leg) => Math.max(0, Math.sin(leg.rotation.x)) * 0.42;
  model.cape.update(dt, root.position, root.rotation.y, { grounded, legs: [back(b.legR), back(b.legL)], wind: dashing ? 3 : 0 });
}

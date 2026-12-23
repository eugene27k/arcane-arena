import * as THREE from 'three';
import { clamp01, lerp } from '../fx/noise.js';
import { WINDOW } from './arenaLayout.js';

// A great window, drawn once and used three ways: the stone tracery is extruded
// from these outlines, the glass is painted inside them, and the light that
// falls through onto the floor is a projection of that same painting — so the
// shadow of every bar lands where the bar is.
//
// Everything is in metres, x from the window's axis and y up from its sill.

/**
 * A pointed arch on two straight jambs: from the left foot, over the apex, to
 * the right foot. Two arcs struck from the springing line; `offset` grows the
 * whole outline outward and keeps the arcs concentric, which is what lets the
 * mouldings round a window stay parallel all the way over the top. The number
 * of points depends only on `steps`, so any two of these can be lofted.
 */
export function lancet(a, spring, head, { offset = 0, foot = 0, steps = 9, x = 0 } = {}) {
  const R = (head * head + a * a) / (2 * a), k = R - a, r = R + offset;
  const top = Math.acos(k / r);
  const pts = [[x - a - offset, foot], [x - a - offset, spring]];
  for (let i = 1; i < steps; i++) { const t = top * i / steps; pts.push([x + k - r * Math.cos(t), spring + r * Math.sin(t)]); }
  pts.push([x, spring + Math.sqrt(r * r - k * k)]);
  for (let i = steps - 1; i >= 0; i--) { const t = top * i / steps; pts.push([x - k + r * Math.cos(t), spring + r * Math.sin(t)]); }
  pts.push([x + a + offset, foot]);
  return pts;
}

/** The outline of n overlapping circles: trefoil, quatrefoil, rose. */
export function foil(cx, cy, n, rc, rf, { steps = 48, turn = 0 } = {}) {
  const pts = [];
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    let r = 0;
    for (let k = 0; k < n; k++) {
      const d = a - turn - (k / n) * Math.PI * 2, s = rf * rf - (rc * Math.sin(d)) ** 2;
      if (s > 0) r = Math.max(r, rc * Math.cos(d) + Math.sqrt(s));
    }
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return pts;
}

const HEAD = 3.3;                                  // how tall the pointed part is
const SPRING = WINDOW.height - HEAD;
const LIGHT = { a: 0.97, x: 1.06, spring: 5.9, head: 1.6 };
const ROSE = { y: 8.95, r: 1.2 };

export const outline = (offset = 0, foot = 0, steps = 9) => lancet(WINDOW.width / 2, SPRING, HEAD, { offset, foot, steps });

/** The panes: two lancets, a rose over them, and the scraps left between. */
export function openings() {
  const side = (s) => lancet(LIGHT.a, LIGHT.spring, LIGHT.head, { x: s * LIGHT.x, foot: 0.12, steps: 7 });
  return [
    side(-1), side(1),
    foil(0, ROSE.y, 6, 0.68, 0.5, { turn: Math.PI / 6 }),
    foil(-1.72, 7.66, 3, 0.15, 0.17, { steps: 18, turn: Math.PI / 2 }),
    foil(1.72, 7.66, 3, 0.15, 0.17, { steps: 18, turn: Math.PI / 2 }),
    foil(0, 7.2, 3, 0.13, 0.15, { steps: 18, turn: -Math.PI / 2 }),
  ];
}

// ------------------------------------------------------------------ glass ---

// Pot-metal glass, linear light. Medieval colour is few hues, all saturated.
const GLASS = {
  cobalt: [0.015, 0.07, 0.62], azure: [0.05, 0.24, 0.90], ice: [0.52, 0.74, 1.0], violet: [0.16, 0.035, 0.42], night: [0.035, 0.012, 0.11],
  ruby: [0.80, 0.015, 0.025], blood: [0.36, 0.006, 0.012], ember: [1.0, 0.20, 0.015], amber: [1.0, 0.46, 0.06], gold: [1.0, 0.76, 0.28],
};

// Two things to be seen in a medallion, as distance fields (metres, < 0 inside):
// up at the head of the window, saints; from there down, what became of them.
const ellipse = (x, y, a, b) => (Math.hypot(x / a, y / b) - 1) * Math.min(a, b);
function saint(x, y) {
  const halo = Math.abs(Math.hypot(x, y - 0.20) - 0.20) - 0.030;
  return { body: Math.min(ellipse(x, y - 0.19, 0.095, 0.125), Math.max(ellipse(x, y + 0.42, 0.34, 0.50), y - 0.05)), mark: halo };
}
function demon(x, y) {
  const s = Math.abs(x), k = Math.hypot(s - 0.085, y - 0.33);          // horns: a crescent each
  const horn = Math.max(k - 0.20, 0.155 - Math.hypot(s - 0.045, y - 0.375), 0.21 - y);
  const head = Math.max(ellipse(s, y - 0.12, 0.155, 0.20), s * 0.8 - y - 0.10);
  const back = Math.max(ellipse(s, y + 0.46, 0.46, 0.42), y + 0.06);
  const eye = Math.max(Math.abs(y - 0.13 - s * 0.35) - 0.022, Math.abs(s - 0.075) - 0.045);
  return { body: Math.min(horn, head, back), mark: eye };
}

/**
 * Leaded glass. The lead follows the drawing — medallions with a figure in each,
 * climbing two lancets over a diapered ground, a rose at the top — and then cuts
 * whatever is left into pieces small enough to fire. Cold blues hold the head of
 * the window where the moon strikes, and it burns down to red at the sill.
 */
export function makeGlassTexture(w = 384, h = 960) {
  const W = WINDOW.width, H = WINDOW.height, px = w / W;
  const mask = document.createElement('canvas');
  mask.width = w; mask.height = h;
  const g = mask.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
  for (const o of openings()) {
    g.save();
    g.beginPath();
    o.forEach(([x, y], i) => g[i ? 'lineTo' : 'moveTo']((x + W / 2) * px, h - y * px));
    g.closePath();
    g.fillStyle = '#f00'; g.fill();
    g.clip();                                      // a jewelled border inside each
    g.globalCompositeOperation = 'lighter';
    g.strokeStyle = '#0f0'; g.lineWidth = 0.26 * px; g.stroke();
    g.restore();
  }
  const m = g.getImageData(0, 0, w, h).data;

  // a stable random number for each piece of glass
  const chance = (a, b, c) => { const v = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453; return v - Math.floor(v); };
  // irregular pieces: [distance to the nearest cut, which piece]
  const shards = (x, y, size) => {
    const u = x / size, v = y / size, i = Math.floor(u), j = Math.floor(v);
    let f1 = 9, f2 = 9, id = 0;
    for (let b = j - 1; b <= j + 1; b++) for (let a = i - 1; a <= i + 1; a++) {
      const e = Math.hypot(a + 0.15 + chance(a, b, 1) * 0.7 - u, b + 0.15 + chance(a, b, 2) * 0.7 - v);
      if (e < f1) { f2 = f1; f1 = e; id = a * 31 + b * 17; } else if (e < f2) f2 = e;
    }
    return [(f2 - f1) * 0.5 * size, id];
  };
  const STEP = 1.72, FIRST = 1.12, LATTICE = 0.30;

  // colour, lead distance and piece for one point of the design
  const glass = (x, y, border) => {
    const cold = clamp01((y / H - 0.20) / 0.36);
    if (y > 7.62 && Math.hypot(x, y - ROSE.y) < 1.3) {
      const r = Math.hypot(x, y - ROSE.y), t = (Math.atan2(y - ROSE.y, x) / (Math.PI * 2) + 1) * 12, k = Math.floor(t), q = Math.min(t - k, k + 1 - t) * r * 0.52;
      if (r < 0.24) return [r < 0.13 ? GLASS.ember : GLASS.gold, Math.min(0.24 - r, Math.abs(r - 0.13)), 1];
      if (r < 0.62) return [k & 1 ? GLASS.ruby : GLASS.cobalt, Math.min(r - 0.24, 0.62 - r, q), k];
      return [k & 1 ? GLASS.azure : GLASS.blood, Math.min(r - 0.62, q), k + 20];
    }
    if (border) {
      const t = (Math.abs(x) + y * 1.0) * 4.6, k = Math.floor(t), d = Math.min(t - k, k + 1 - t) / 4.6;
      const c = k % 3 === 0 ? GLASS.gold : cold > 0.5 ? (k % 3 === 1 ? GLASS.cobalt : GLASS.ruby) : (k % 3 === 1 ? GLASS.blood : GLASS.ember);
      return [c, d, k];
    }
    const lx = Math.abs(x) - LIGHT.x, n = Math.max(0, Math.min(3, Math.round((y - FIRST) / STEP))), ly = y - FIRST - n * STEP, r = Math.hypot(lx, ly);
    if (r < 0.60) {
      const holy = n >= 2, f = holy ? saint(lx, ly) : demon(lx, ly), edge = Math.min(0.60 - r, Math.abs(f.body));
      const [d, id] = shards(lx + n * 5 + (x > 0 ? 40 : 0), ly, 0.24), o = chance(id, n, 5);
      if (f.mark < 0) return [holy ? GLASS.gold : GLASS.gold, Math.min(-f.mark * 2, edge), 3];
      if (f.body < 0) return [holy ? (ly > 0.06 ? GLASS.ice : o < 0.5 ? GLASS.ice : GLASS.azure) : (o < 0.7 ? GLASS.night : GLASS.violet), Math.min(edge, holy ? Math.abs(ly - 0.06) : 1, d + 0.03, Math.abs(f.mark)), id];
      return [holy ? (o < 0.7 ? GLASS.ruby : GLASS.blood) : (o < 0.45 ? GLASS.ember : o < 0.8 ? GLASS.amber : GLASS.ruby), Math.min(edge, d), id];
    }
    if (r < 0.72) {
      const t = (Math.atan2(ly, lx) / (Math.PI * 2) + 1) * 18, k = Math.floor(t);
      return [k & 1 ? GLASS.gold : (n >= 2 ? GLASS.ruby : GLASS.blood), Math.min(r - 0.60, 0.72 - r, Math.min(t - k, k + 1 - t) * r * 0.35), k];
    }
    // the ground: a diaper of lozenges with a rosette on every crossing
    const u = (lx + ly) / LATTICE, v = (lx - ly) / LATTICE, i = Math.floor(u), j = Math.floor(v);
    const du = Math.min(u - i, i + 1 - u), dv = Math.min(v - j, j + 1 - v), knot = Math.hypot(du, dv) * LATTICE;
    if (knot < 0.055) return [cold > 0.5 ? GLASS.ruby : GLASS.amber, 0.055 - knot, 7];
    const o = chance(i, j, 9 + (x > 0 ? 1 : 0));
    const c = chance(i, j, 3) < cold ? (o < 0.62 ? GLASS.cobalt : o < 0.92 ? GLASS.azure : GLASS.violet) : (o < 0.55 ? GLASS.blood : o < 0.86 ? GLASS.ruby : GLASS.violet);
    return [c, Math.min(du * LATTICE * 0.7, dv * LATTICE * 0.7, knot - 0.055, r - 0.72), i * 13 + j];
  };

  const out = g.createImageData(w, h), d = out.data;
  const enc = (v) => { v = clamp01(v); return (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255; };
  for (let py = 0, q = 0; py < h; py++) {
    const y = (h - py - 0.5) / px;
    for (let qx = 0; qx < w; qx++, q += 4) {
      d[q + 3] = 255;
      const a = m[q] / 255;
      if (a < 0.02) { d[q] = 3; d[q + 1] = 2; d[q + 2] = 5; continue; }
      const x = (qx + 0.5) / px - W / 2, edge = m[q + 1];
      const [c, cut, id] = glass(x, y, edge > 128);
      let lead = clamp01((cut - 0.006) / 0.012);
      // the lead line between border and field, and the iron bars that hold it all
      if (Math.abs(edge - 128) < 100) lead *= 0.15;
      lead *= clamp01((Math.abs(((y + 0.35) % 1.72) - 0.86) - 0.022) * 60);
      // no two pieces from the same melt; light pools in thick glass
      let l = 0.55 + chance(id, Math.floor(y * 0.7), 4) * 0.45;
      l *= 0.82 + 0.34 * Math.sin(x * 9 + id) * Math.sin(y * 7 + id * 2.1) + 0.10 * Math.sin(x * 41 + y * 23);
      const k = l * a * lerp(0.025, 1, lead);
      d[q] = enc(c[0] * k + 0.002); d[q + 1] = enc(c[1] * k + 0.001); d[q + 2] = enc(c[2] * k + 0.003);
    }
  }
  g.putImageData(out, 0, 0);
  const tex = new THREE.CanvasTexture(mask);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

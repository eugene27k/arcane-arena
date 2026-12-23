import * as THREE from 'three';
import {
  mulberry32, fbm, ridged, worley, blurField, heightToAO,
  heightToNormalCanvas, fieldToCanvas, colorToCanvas, clamp01, lerp,
} from './noise.js';

// Procedural PBR surfaces. Each builder produces a *height field* first, then
// derives albedo / normal / roughness / AO from it, so every map agrees: a
// mortar joint is dark in albedo, dented in the normal, rough in the spec and
// occluded in AO. No image files — it all comes out of Math.
//
// Authored at TEXEL_SCALE metres per tile; arenaBuilder divides world
// coordinates by that to get uniform texel density on every surface.
export const TEXEL_SCALE = 2.4;

let anisotropy = 4;                // set once at boot; see arenaBuilder
export function setSurfaceAnisotropy(v) { anisotropy = v; }

const cache = new Map();

function toTexture(canvas, { srgb = false } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Lay out coursed masonry. Returns per-texel block identity plus the joint mask
// and edge distance, which the surface builders use to recess mortar, vary block
// tone, and round off worn block corners. No two courses are the same height or
// cut the same way: an even grid of even blocks is what bathroom tile looks like.
function coursing(size, cols, rows, jointPx, rng, vary = 0.35) {
  const idRand = new Float32Array(size * size);
  const idRand2 = new Float32Array(size * size);
  const joint = new Float32Array(size * size);
  const edge = new Float32Array(size * size);

  const cuts = (n, v) => {                       // n uneven pieces that fill the tile
    const w = Array.from({ length: n }, () => 1 + (rng() - 0.5) * 2 * v), k = size / w.reduce((a, b) => a + b, 0);
    let at = 0;
    return [0, ...w.map((x) => (at += x * k))];
  };
  const ys = cuts(rows, vary * 0.6);
  let off = 0;
  const courses = Array.from({ length: rows }, () => {
    off += size / cols * (0.36 + rng() * 0.28);   // joints never line up with the course below
    return { off: off % size, xs: cuts(cols, vary), a: cuts(cols, 0).map(() => rng()), b: cuts(cols, 0).map(() => rng()) };
  });
  for (let y = 0, r = 0; y < size; y++) {
    while (y >= ys[r + 1] && r < rows - 1) r++;
    const { off: o, xs, a, b } = courses[r], ly = y + 0.5 - ys[r], bh = ys[r + 1] - ys[r];
    for (let x = 0; x < size; x++) {
      const bx = (x + 0.5 - o + size) % size;
      let c = 0;
      while (bx >= xs[c + 1] && c < cols - 1) c++;
      const lx = bx - xs[c], bw = xs[c + 1] - xs[c], i = y * size + x;
      idRand[i] = a[c];
      idRand2[i] = b[c];
      const d = Math.min(lx, bw - lx, ly, bh - ly);
      edge[i] = clamp01(d / (Math.min(bw, bh) * 0.5));
      joint[i] = 1 - clamp01(d / jointPx);
    }
  }
  return { joint, edge, idRand, idRand2 };
}

// Carve branching cracks into a height field by random-walking and stamping a
// soft, tapering groove. Wraps at the edges so the texture still tiles.
function carveCracks(h, size, count, rng, depth = 0.5, len = 90) {
  const stamp = (cx, cy, r, amount) => {
    const ri = Math.ceil(r);
    for (let dy = -ri; dy <= ri; dy++) {
      for (let dx = -ri; dx <= ri; dx++) {
        const d = Math.hypot(dx, dy);
        if (d > r) continue;
        const x = (((cx + dx) % size) + size) % size;
        const y = (((cy + dy) % size) + size) % size;
        const f = 1 - d / r;
        const i = y * size + x;
        h[i] -= amount * f * f;
      }
    }
  };
  for (let c = 0; c < count; c++) {
    let x = rng() * size, y = rng() * size;
    let a = rng() * Math.PI * 2;
    const steps = Math.round(len * (0.5 + rng()));
    let width = 1 + rng() * 1.8;
    for (let s = 0; s < steps; s++) {
      a += (rng() - 0.5) * 0.55;
      x += Math.cos(a); y += Math.sin(a);
      const taper = 1 - s / steps;
      stamp(Math.round(x), Math.round(y), Math.max(0.8, width * taper), depth * taper);
      if (rng() < 0.012) { a += (rng() - 0.5) * 2.2; width *= 0.75; } // branch kink
    }
  }
}

// Knock chips out of the surface — shallow craters, denser near block edges.
function chipSurface(h, size, count, rng, edge, depth = 0.35) {
  for (let c = 0; c < count; c++) {
    const cx = Math.floor(rng() * size), cy = Math.floor(rng() * size);
    // bias toward worn corners: reject most hits in the middle of a block
    if (edge && edge[cy * size + cx] > 0.45 && rng() < 0.8) continue;
    const r = 2 + rng() * 9;
    const ri = Math.ceil(r);
    const d0 = depth * (0.4 + rng());
    for (let dy = -ri; dy <= ri; dy++) {
      for (let dx = -ri; dx <= ri; dx++) {
        const d = Math.hypot(dx, dy) / r;
        if (d > 1) continue;
        const x = (((cx + dx) % size) + size) % size;
        const y = (((cy + dy) % size) + size) % size;
        h[y * size + x] -= d0 * (1 - d * d) * (0.6 + 0.4 * rng());
      }
    }
  }
}

// Stone goes to the GPU as two textures instead of five. Colour carries the
// height field in its alpha; the normal map gives up its blue channel, which a
// unit normal can recompute from the other two, and holds roughness there and
// AO in alpha. Five separately filtered maps on every stone pixel were a quarter
// of the frame. See stoneMaterial.js for the other half of the bargain.
//
// Written as raw data rather than through a canvas: a canvas premultiplies, and
// would quietly crush the colour wherever the height is low.
function packStone(size, h, { normalStrength, aoStrength }, color, rough) {
  const ao = heightToAO(h, size, size / 22, aoStrength);
  const a = new Uint8Array(size * size * 4), b = new Uint8Array(size * size * 4);
  const at = (x, y) => h[((y + size) % size) * size + ((x + size) % size)];
  const byte = (v) => Math.round(clamp01(v) * 255);
  for (let y = 0, i = 0; y < size; y++) {
    for (let x = 0; x < size; x++, i++) {
      const j = ((size - 1 - y) * size + x) * 4;   // row 0 is the top of the tile
      const c = color(i, x, y, ao);
      a[j] = byte(c[0]); a[j + 1] = byte(c[1]); a[j + 2] = byte(c[2]); a[j + 3] = byte(h[i]);
      const nx = -(at(x + 1, y) - at(x - 1, y)) * normalStrength;
      const ny = (at(x, y + 1) - at(x, y - 1)) * normalStrength;
      const inv = 1 / Math.hypot(nx, ny, 1);
      b[j] = byte(nx * inv * 0.5 + 0.5); b[j + 1] = byte(ny * inv * 0.5 + 0.5);
      b[j + 2] = byte(rough(i, ao)); b[j + 3] = byte(ao[i]);
    }
  }
  const tex = (data, srgb) => {
    const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = anisotropy;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };
  return { map: tex(a, true), normalMap: tex(b, false) };
}

// Shared tail end of the character builders: normal + roughness + AO textures.
function finishMaps(out, height, size, opts) {
  const ao = heightToAO(height, size, size / 22, opts.aoStrength ?? 2.4);
  out.normalMap = toTexture(heightToNormalCanvas(height, size, opts.normalStrength ?? 3.0));
  out.aoMap = toTexture(fieldToCanvas(ao, size));
  return ao;
}

// ---------------------------------------------------------------- ashlar ----
// Cathedral wall/column blockwork: tight-jointed courses, cracks, chipped
// corners. Soot, damp and moss are not in here: anything that slow would repeat
// every tile, so the shader spreads it over the whole hall (getWeathering).
function buildAshlar(size, seed) {
  const rng = mulberry32(seed);
  const { joint, edge, idRand, idRand2 } = coursing(size, 2, 4, size / 150, rng, 0.42);

  const grain = fbm(size, 10, 5, rng);
  const pit = worley(size, 30, rng);
  const coarse = fbm(size, 3, 3, rng);
  // large-scale blotching so a wall never reads as one flat tone
  const patch = fbm(size, 2, 3, rng);
  const drip = blurField(fbm(size, 26, 3, rng), size, size / 60);

  const h = new Float32Array(size * size);
  for (let i = 0; i < h.length; i++) {
    const bevel = clamp01(edge[i] / 0.10);               // worn arris, flat face
    h[i] = 0.55
      + (idRand[i] - 0.5) * 0.16                         // courses sit unevenly
      + grain[i] * 0.26
      + (pit[i] - 0.5) * 0.12
      + coarse[i] * 0.10
      - joint[i] * 0.34 * (0.7 + 0.6 * idRand2[i])       // mortar recess
      - (1 - bevel) * 0.09;
  }
  carveCracks(h, size, 5, rng, 0.26, 110);
  chipSurface(h, size, 120, rng, edge, 0.20);

  return packStone(size, h, { normalStrength: 2.7, aoStrength: 1.7 }, (i, x, y, ao) => {
    // base limestone, tinted per block so courses read individually
    const tone = 0.76 + (idRand[i] - 0.5) * 0.22 + (h[i] - 0.6) * 0.30 + (patch[i] - 0.5) * 0.18 - drip[i] * 0.06;
    const warm = (idRand2[i] - 0.5) * 0.07;
    let r = tone * (1.00 + warm), g = tone * 0.975, b = tone * (0.945 - warm);
    // mortar: colder and a little darker, a line rather than a gap
    const j = joint[i];
    r = lerp(r, tone * 0.74, j); g = lerp(g, tone * 0.745, j); b = lerp(b, tone * 0.78, j);
    // bake a little cavity darkening into albedo so it survives flat lighting
    const c = 0.72 + ao[i] * 0.28;
    return [r * c, g * c, b * c];
  }, (i, ao) => {
    // polished-ish block faces, gritty mortar, rougher where chipped
    const base = 0.72 - (h[i] - 0.55) * 0.30 + (idRand2[i] - 0.5) * 0.10;
    return base + joint[i] * 0.24 + (1 - ao[i]) * 0.12;
  });
}

// ------------------------------------------------------------------ slab ----
// Big floor flagstones: wider, flatter, scuffed rather than chipped. The camera
// spends most of its time looking at this, so it gets the finest grain.
function buildSlab(size, seed) {
  const rng = mulberry32(seed);
  const { joint, edge, idRand, idRand2 } = coursing(size, 2, 3, size / 150, rng, 0.40);

  const grain = fbm(size, 14, 5, rng);
  const swirl = ridged(size, 5, 4, rng);
  const pit = worley(size, 34, rng);

  const h = new Float32Array(size * size);
  for (let i = 0; i < h.length; i++) {
    const bevel = clamp01(edge[i] / 0.18);
    h[i] = 0.60
      + (idRand[i] - 0.5) * 0.14
      + grain[i] * 0.20
      + (pit[i] - 0.5) * 0.07
      + swirl[i] * 0.05
      - joint[i] * 0.42
      - (1 - bevel) * 0.10;
  }
  carveCracks(h, size, 7, rng, 0.24, 150);
  chipSurface(h, size, 70, rng, edge, 0.16);

  // scuff paths — worn, polished tracks where feet have crossed the flagstones
  const scuff = blurField(fbm(size, 4, 3, rng), size, size / 40);

  return packStone(size, h, { normalStrength: 2.2, aoStrength: 1.6 }, (i, x, y, ao) => {
    const tone = 0.72 + (idRand[i] - 0.5) * 0.20 + (h[i] - 0.6) * 0.45;
    let r = tone * 0.99, g = tone * 0.97, b = tone * 1.00;
    const j = joint[i];
    r = lerp(r, tone * 0.60, j); g = lerp(g, tone * 0.60, j); b = lerp(b, tone * 0.66, j);
    // faint iron-rust bleed out of the cracks
    const rust = clamp01((0.5 - h[i]) * 2.2) * clamp01(swirl[i] * 1.4 - 0.35);
    r = lerp(r, tone * 0.72, rust * 0.6); g = lerp(g, tone * 0.46, rust * 0.6); b = lerp(b, tone * 0.34, rust * 0.6);
    const c = (0.70 + ao[i] * 0.30) * (0.94 + scuff[i] * 0.12);
    return [r * c, g * c, b * c];
    // scuffed tracks are burnished — noticeably glossier than the raw stone
  }, (i) => 0.80 - scuff[i] * 0.34 + joint[i] * 0.18 + (idRand2[i] - 0.5) * 0.08);
}

// ---------------------------------------------------------------- marble ----
// The dais: dark polished stone with bright veining. Low roughness so torches
// and the arcane circle actually reflect off it.
function buildMarble(size, seed) {
  const rng = mulberry32(seed);
  const vein = ridged(size, 4, 5, rng, 0.55);
  const vein2 = ridged(size, 11, 4, rng, 0.5);
  const grain = fbm(size, 20, 4, rng);
  const { joint } = coursing(size, 2, 2, size / 200, rng, 0);

  const h = new Float32Array(size * size);
  for (let i = 0; i < h.length; i++) {
    h[i] = 0.62 + grain[i] * 0.06 + Math.pow(vein[i], 3) * 0.07 - joint[i] * 0.5;
  }
  carveCracks(h, size, 2, rng, 0.16, 70);

  return packStone(size, h, { normalStrength: 1.5, aoStrength: 1.8 }, (i, x, y, ao) => {
    const v = clamp01(Math.pow(vein[i], 4) * 2.6 + Math.pow(vein2[i], 6) * 1.4);
    // near-black body, cold pale veins that stop well short of white
    let r = lerp(0.34, 0.66, v), g = lerp(0.33, 0.65, v), b = lerp(0.38, 0.72, v);
    const g2 = 0.9 + grain[i] * 0.2;
    const j = joint[i];
    r = lerp(r * g2, 0.16, j); g = lerp(g * g2, 0.15, j); b = lerp(b * g2, 0.21, j);
    const c = 0.6 + ao[i] * 0.4;
    return [r * c, g * c, b * c];
  }, (i) => 0.24 + grain[i] * 0.16 + joint[i] * 0.4 - Math.pow(vein[i], 4) * 0.1);
}

// ----------------------------------------------------------------- rough ----
// Raw broken rock for rubble and the throat of a breach: no blockwork at all,
// just fracture. Rock breaks in planes, so the height field is made of them —
// one tilted facet to a cell, stepping where two meet.
function facets(size, cells, rng, tilt) {
  const n = cells * cells, px = new Float32Array(n), py = new Float32Array(n), tx = new Float32Array(n), ty = new Float32Array(n), lift = new Float32Array(n);
  for (let i = 0; i < n; i++) { px[i] = rng(); py[i] = rng(); tx[i] = (rng() - 0.5) * tilt; ty[i] = (rng() - 0.5) * tilt; lift[i] = rng(); }
  const out = new Float32Array(size * size), cell = size / cells;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / cell, v = y / cell, ci = Math.floor(u), cj = Math.floor(v);
    let best = 1e9, h = 0;
    for (let j = cj - 1; j <= cj + 1; j++) for (let i = ci - 1; i <= ci + 1; i++) {
      const k = ((j + cells) % cells) * cells + ((i + cells) % cells), dx = u - i - px[k], dy = v - j - py[k], d = dx * dx + dy * dy;
      if (d < best) { best = d; h = lift[k] + dx * tx[k] + dy * ty[k]; }
    }
    out[y * size + x] = h;
  }
  return out;
}

function buildRough(size, seed) {
  const rng = mulberry32(seed);
  const big = facets(size, 4, rng, 1.5), mid = facets(size, 9, rng, 1.6), rid = ridged(size, 5, 5, rng), grain = fbm(size, 22, 4, rng);
  const soft = blurField(big, size, Math.max(1, Math.round(size / 170))), softer = blurField(mid, size, Math.max(1, Math.round(size / 256)));

  const h = new Float32Array(size * size);
  for (let i = 0; i < h.length; i++) h[i] = 0.24 + soft[i] * 0.30 + softer[i] * 0.16 + rid[i] * 0.12 + grain[i] * 0.16;
  carveCracks(h, size, 8, rng, 0.22, 120);

  return packStone(size, h, { normalStrength: 3.0, aoStrength: 2.0 }, (i, x, y, ao) => {
    const tone = 0.66 + (h[i] - 0.5) * 0.45 + (grain[i] - 0.5) * 0.24, fresh = (mid[i] - 0.5) * 0.08;
    const c = 0.6 + ao[i] * 0.4;
    return [(tone + fresh) * c, (tone * 0.975 + fresh) * c, (tone * 0.96 + fresh * 0.8) * c];
  }, (i, ao) => 0.88 - (h[i] - 0.5) * 0.25 + (1 - ao[i]) * 0.1);
}

// ------------------------------------------------------------- weathering ---

// What makes a hall one place instead of a tile repeated four hundred times:
// four slow fields stretched over metres of wall. r = where water lies, g =
// soot and grime, b = moss, a = a finer grain to break the other three up with.
export function getWeathering(size = 256) {
  let t = cache.get('weathering');
  if (t) return t.map;
  const rng = mulberry32(4711);
  const water = fbm(size, 4, 4, rng), grime = fbm(size, 3, 5, rng);
  const moss = fbm(size, 5, 5, rng), grain = fbm(size, 24, 3, rng);
  const spread = (f) => { // fbm huddles round 0.5; stretch it to use the range
    let lo = 1, hi = 0;
    for (const v of f) { if (v < lo) lo = v; if (v > hi) hi = v; }
    return f.map((v) => (v - lo) / (hi - lo));
  };
  const f = [water, grime, moss, grain].map(spread);
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) for (let k = 0; k < 4; k++) data[i * 4 + k] = f[k][i] * 255;
  const map = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  cache.set('weathering', { map });
  return map;
}

// ------------------------------------------------------------ characters ----
// What a sculpted body wears instead of a normal map. It is looked up by where
// a point sits on the body rather than by uv, so there are no seams to hide:
//   rg  slope of the height field    b  cracks    a  height, 0 in the crevices
export const DETAIL_SLOPE = 96;   // steepest slope rg can hold, height per tile
export function getDetail(kind, size = 256) {
  const key = `detail:${kind}`;
  if (cache.has(key)) return cache.get(key).map;
  const rng = mulberry32(kind === 'hide' ? 88 : 77), n = size * size;
  const h = new Float32Array(n), crack = new Float32Array(n);
  if (kind === 'hide') {
    // thick hide, pebbled all over. Here and there it has split, and only there
    // does the fire show: cracks everywhere read as a pattern, not as damage
    const wander = fbm(size, 5, 3, rng), drift = fbm(size, 5, 3, rng), pebble = worley(size, 30, rng);
    const plate = plates(size, 8, rng, (i) => [(wander[i] - 0.5) * 2.2, (drift[i] - 0.5) * 2.2]);
    const split = fbm(size, 3, 3, rng), fold = ridged(size, 5, 3, rng), grain = fbm(size, 26, 3, rng);
    for (let i = 0; i < n; i++) {
      const open = clamp01((split[i] - 0.47) * 6), wide = 0.03 + 0.13 * open * wander[i];
      const seam = clamp01(1 - plate[i] / wide);
      crack[i] = seam * open;
      h[i] = 0.55 - seam * (0.10 + 0.5 * open) + (1 - pebble[i]) * 0.17 + (grain[i] - 0.5) * 0.22 + (fold[i] - 0.5) * 0.45;
    }
  } else {
    // heavy wool: creases first, the weave only up close
    const crease = ridged(size, 4, 3, rng), sag = fbm(size, 5, 4, rng), nap = fbm(size, 40, 2, rng);
    for (let y = 0, i = 0; y < size; y++) for (let x = 0; x < size; x++, i++) {
      const weave = Math.sin((x + y) * Math.PI / 4) * Math.sin((x - y) * Math.PI / 4);
      h[i] = crease[i] * 0.55 + sag[i] * 0.5 + nap[i] * 0.10 + weave * 0.018;
    }
  }
  let lo = 9, hi = -9;
  for (const v of h) { if (v < lo) lo = v; if (v > hi) hi = v; }
  for (let i = 0; i < n; i++) h[i] = (h[i] - lo) / (hi - lo);
  const data = new Uint8Array(n * 4), byte = (v) => Math.round(clamp01(v) * 255), k = size / 4 / DETAIL_SLOPE;
  for (let y = 0, i = 0; y < size; y++) for (let x = 0; x < size; x++, i++) {
    const l = y * size + ((x + size - 1) % size), r = y * size + ((x + 1) % size);
    const u = ((y + size - 1) % size) * size + x, d = ((y + 1) % size) * size + x;
    data[i * 4] = byte(0.5 + (h[r] - h[l]) * k);
    data[i * 4 + 1] = byte(0.5 + (h[d] - h[u]) * k);
    data[i * 4 + 2] = byte(crack[i]);
    data[i * 4 + 3] = byte(h[i]);
  }
  const map = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  cache.set(key, { map });
  return map;
}

// How far each texel is from the seam between its cell and the next one over,
// on a lattice bent out of true by `warp(i)`.
function plates(size, cells, rng, warp) {
  const px = new Float32Array(cells * cells), py = new Float32Array(cells * cells), out = new Float32Array(size * size);
  for (let i = 0; i < cells * cells; i++) { px[i] = rng(); py[i] = rng(); }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const [wu, wv] = warp(y * size + x);
    const u = (x / size) * cells + wu, v = (y / size) * cells + wv, cx = Math.floor(u), cy = Math.floor(v);
    let a = 9, b = 9;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const k = ((cy + j + cells * 4) % cells) * cells + ((cx + i + cells * 4) % cells);
      const d = Math.hypot(cx + i + px[k] - u, cy + j + py[k] - v);
      if (d < a) { b = a; a = d; } else if (d < b) b = d;
    }
    out[y * size + x] = b - a;
  }
  return out;
}

// Coarse woven wool for the wizard's robe: a visible weave plus sag folds.
function buildCloth(size, seed) {
  const rng = mulberry32(seed);
  const grain = fbm(size, 24, 3, rng);
  const folds = ridged(size, 3, 3, rng);
  const h = new Float32Array(size * size);
  const period = Math.max(3, Math.round(size / 96));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      // over/under weave: warp and weft alternate which one sits proud
      const wx = Math.sin((x / period) * Math.PI * 2);
      const wy = Math.sin((y / period) * Math.PI * 2);
      const over = ((Math.floor(x / period) + Math.floor(y / period)) % 2) ? wx : wy;
      h[i] = 0.5 + over * 0.16 + grain[i] * 0.12 + folds[i] * 0.30;
    }
  }
  const out = {};
  const ao = finishMaps(out, h, size, { normalStrength: 2.0, aoStrength: 2.0 });
  out.map = toTexture(colorToCanvas(size, (i) => {
    const t = (0.72 + (h[i] - 0.5) * 0.5) * (0.55 + ao[i] * 0.45);
    return [t, t * 0.98, t * 1.02];
  }), { srgb: true });
  out.roughnessMap = toTexture(fieldToCanvas(new Float32Array(h.length).map((_, i) => {
    return clamp01(0.88 - (h[i] - 0.5) * 0.18);
  }), size));
  return out;
}

const BUILDERS = { ashlar: buildAshlar, slab: buildSlab, marble: buildMarble, rough: buildRough, cloth: buildCloth };

// Cached so repeated requests (and hot module reloads) reuse the GPU textures.
export function getSurface(kind, size = 512, seed = 1337) {
  const key = `${kind}:${size}:${seed}`;
  let s = cache.get(key);
  if (!s) {
    const build = BUILDERS[kind];
    if (!build) throw new Error(`unknown surface "${kind}"`);
    s = build(size, seed);
    cache.set(key, s);
  }
  return s;
}

export function disposeSurfaces() {
  for (const s of cache.values()) for (const t of Object.values(s)) t.dispose?.();
  cache.clear();
}

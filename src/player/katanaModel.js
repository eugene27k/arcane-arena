import * as THREE from 'three';
import { createBodyMaterial } from '../fx/charMaterials.js';
import { Sculpt } from '../fx/sculpt.js';

// Onikiri, the demon-cutter (PRD §6 procedural gear): laced grip, iron guard,
// and a curved blade ground to a ridge on both sides, whose edge burns with the
// blood it has drunk. Origin sits at the butt of the grip with the blade running
// up +Y and cutting along +X, so the same model serves the mage's hand and the
// point-down blade waiting in the cathedral floor.

const BLADE = 1.0, BASE = 0.335;
const SORI = 2.7;                    // radius of the curve in metres; larger = straighter

const STEEL = { c: [0.50, 0.53, 0.60], rough: 0.16, metal: 1 };
const FLAT = { c: [0.20, 0.21, 0.26], rough: 0.30, metal: 1 };    // above the ridge, left dark
const IRON = { c: [0.060, 0.052, 0.062], rough: 0.42, metal: 0.95 };
const BRASS = { c: [0.86, 0.55, 0.20], rough: 0.30, metal: 0.95 };
const RAYSKIN = { c: [0.40, 0.35, 0.28], rough: 0.75 };
const LACE = { c: [0.060, 0.007, 0.012], rough: 0.88 };

let forged = null;
function forge() {
  if (forged) return forged;
  const s = new Sculpt({ root: [null, 0, 0, 0] }), bone = 'root';
  const mix = (a, b, t) => a + (b - a) * t;

  // Where the four lines of the blade run at t (0 guard … 1 point), measured
  // across it from the middle: cutting edge, temper line, ridge, back.
  const lines = (t) => {
    const w = mix(0.056, 0.040, t), thick = mix(0.0140, 0.0085, t), k = Math.max(0, (t - 0.90) / 0.10);
    const edge = w * (0.5 - (1 - Math.sqrt(Math.max(0, 1 - k * k)))), back = -w * 0.5, body = edge - back;
    const ridge = back + body * 0.34;
    const temper = edge - body * (0.24 + 0.055 * Math.sin(t * 74) + 0.035 * Math.sin(t * 41 + 1));
    return { edge: [edge, 0], temper: [temper, thick * 0.5 * (edge - temper) / (edge - ridge + 1e-6)], ridge: [ridge, thick * 0.5], back: [back, thick * 0.30] };
  };
  // each plane of it is its own strip, so the ridge between them stays an edge
  const plane = (from, to, side, look) => s.loft(1, 56, (u, v) => {
    const t = 1 - v, a = t * BLADE / SORI, L = lines(t), k = side > 0 ? u : 1 - u;
    const x = mix(L[from][0], L[to][0], k), z = mix(L[from][1], L[to][1], k) * side;
    return [-SORI * (1 - Math.cos(a)) + x * Math.cos(a), BASE + SORI * Math.sin(a) + x * Math.sin(a), z];
  }, { bone, look: (u) => look(side > 0 ? u : 1 - u) });
  for (const side of [1, -1]) {
    plane('temper', 'edge', side, (k) => ({ ...STEEL, lamp: k > 0.5 ? 0.98 : 0.10 }));
    plane('ridge', 'temper', side, () => STEEL);
    plane('back', 'ridge', side, () => FLAT);
  }
  s.loft(1, 24, (u, v) => {
    const t = 1 - v, a = t * BLADE / SORI, [x, z] = lines(t).back;
    return [-SORI * (1 - Math.cos(a)) + x * Math.cos(a), BASE + SORI * Math.sin(a) + x * Math.sin(a), (u * 2 - 1) * z];
  }, { bone, look: FLAT });

  // collar, guard and the cap on the butt
  s.tube([[0, 0.292, 0], [0, 0.318, 0], [0, 0.345, 0]], [0.0135, 0.0125, 0.0105], { seg: 12, steps: 4, oval: 2.35, bone, look: BRASS, cap: false });
  const GUARD = [[0.012, 0.008], [0.066, 0.007], [0.078, 0.0105], [0.084, 0], [0.078, -0.0105], [0.066, -0.007], [0.012, -0.008]];
  s.loft(40, GUARD.length - 1, (u, v) => {
    const a = u * Math.PI * 2, [r, y] = GUARD[Math.round(v * (GUARD.length - 1))], lobe = 1 + 0.075 * Math.cos(a * 4) * (r > 0.05 ? 1 : 0);
    return [Math.sin(a) * r * lobe, 0.286 + y, Math.cos(a) * r * lobe * 0.92];
  }, { closed: true, bone, look: (u, v) => (v > 0.3 && v < 0.7 ? BRASS : IRON) });
  s.ball([0, 0.010, 0], [0.027, 0.016, 0.021], { bone, look: BRASS, seg: 12, rows: 6 });

  // the grip: ray skin, with silk crossed over it so it shows through in diamonds
  s.tube([[0, 0.010, 0], [0, 0.14, 0], [0, 0.280, 0]], [0.0165, 0.0150, 0.0170], { seg: 12, steps: 4, oval: 1.32, bone, look: RAYSKIN, cap: false });
  for (const hand of [1, -1]) {
    s.tube(Array.from({ length: 49 }, (_, i) => {
      const a = hand * i / 48 * Math.PI * 2 * 5.5;
      return [Math.sin(a) * 0.0225, 0.022 + i / 48 * 0.252, Math.cos(a) * 0.0175];
    }), Array(49).fill(0.0062), { seg: 5, steps: 72, bone, look: LACE, cap: false });
  }

  forged = s.geometry();
  forged.deleteAttribute('skinIndex'); forged.deleteAttribute('skinWeight');   // it does not bend
  return forged;
}

export function createKatana({ edgeColor = 0xff4a3a } = {}) {
  const mat = createBodyMaterial({ detail: 'hide', scale: 3, depth: 0.002, rim: 0x141a26 });
  const mesh = new THREE.Mesh(forge(), mat);
  mesh.castShadow = true;
  const group = new THREE.Group();
  group.add(mesh);

  // The edge glows by itself, so the pickup beacon and the swing can pump it
  // without touching the steel. Written the way a material is.
  const lamp = mat.fx.lamp.value[0], emissive = new THREE.Color(edgeColor);
  const edgeMat = {
    emissive, _k: 0,
    get emissiveIntensity() { return this._k; },
    set emissiveIntensity(v) { this._k = v; lamp.copy(emissive).multiplyScalar(v * 2.4); },
  };
  edgeMat.emissiveIntensity = 1.15;
  return { group, edgeMat, length: BASE + BLADE };
}

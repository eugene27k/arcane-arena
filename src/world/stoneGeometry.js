import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// Turns layout AABBs into stone geometry that doesn't look like a box:
//
//  - chamfered edges, so silhouettes catch a highlight instead of reading as
//    a perfect 90 degree corner;
//  - triplanar UVs derived from *world* position, so a 55 m wall and a 0.4 m
//    trim piece get identical texel density and the masonry runs continuously
//    across neighbouring blocks.
//
// Inside corners darken too, but not here: the stone shader reads that off the
// hall's distance field, per pixel, so a wall can be two triangles.

// Per-triangle world-axis projection. Done per *face* rather than per vertex:
// the chamfer's blended vertex normals would otherwise straddle two projection
// axes inside one triangle and smear the texture across the whole tile.
function projectTriplanarUVs(geo, texel) {
  const pos = geo.attributes.position;
  const uv = new Float32Array(pos.count * 2);
  const ax = new THREE.Vector3(), bx = new THREE.Vector3(), cx = new THREE.Vector3();
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), n = new THREE.Vector3();

  for (let i = 0; i < pos.count; i += 3) {
    ax.fromBufferAttribute(pos, i);
    bx.fromBufferAttribute(pos, i + 1);
    cx.fromBufferAttribute(pos, i + 2);
    e1.subVectors(bx, ax); e2.subVectors(cx, ax);
    n.crossVectors(e1, e2);

    const nx = Math.abs(n.x), ny = Math.abs(n.y), nz = Math.abs(n.z);
    let uAxis, vAxis;
    if (ny >= nx && ny >= nz) { uAxis = 'x'; vAxis = 'z'; }       // floors, ceilings, stair treads
    else if (nx >= nz) { uAxis = 'z'; vAxis = 'y'; }              // east/west faces
    else { uAxis = 'x'; vAxis = 'y'; }                            // north/south faces

    for (let k = 0; k < 3; k++) {
      const v = k === 0 ? ax : k === 1 ? bx : cx;
      uv[(i + k) * 2] = v[uAxis] / texel;
      uv[(i + k) * 2 + 1] = v[vAxis] / texel;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

// ------------------------------------------------------------------- boxes ---

/**
 * Build one chamfered, world-UV'd stone box from a layout AABB.
 * `b` is { min:[x,y,z], max:[x,y,z], tint, rot? }.
 */
export function stoneBoxGeometry(b, { texel, bevel = 0.06 } = {}) {
  const w = b.max[0] - b.min[0];
  const h = b.max[1] - b.min[1];
  const d = b.max[2] - b.min[2];
  if (w <= 0 || h <= 0 || d <= 0) return null;

  // keep the chamfer proportional so trim pieces don't turn into pills
  const r = Math.min(bevel, Math.min(w, h, d) * 0.22);
  const geo = new RoundedBoxGeometry(w, h, d, 1, r);
  if (b.rot) geo.rotateY(b.rot);
  geo.translate(b.min[0] + w / 2, b.min[1] + h / 2, b.min[2] + d / 2);
  projectTriplanarUVs(geo, texel);
  return geo;
}

/**
 * The layout palette was authored against a flat, unlit-ish material: violet,
 * and in linear space darker than coal. Under coloured light that turns every
 * torch pool the same muddy red. Pull it most of the way to a plain warm grey
 * and up to what limestone really reflects, and let the light bring the hue.
 */
export function stoneTint(hex, gain = 3.6) {
  const c = new THREE.Color(hex), l = c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;
  c.lerp(new THREE.Color(l * 1.03, l, l * 0.95), 0.7).multiplyScalar(gain);
  return [c.r, c.g, c.b];
}

/** Per-vertex tint, with a whisper of difference from block to block. */
export function applyVertexTint(geo, tint, jitter = 0.03, rand = Math.random) {
  const count = geo.attributes.position.count, k = 1 - jitter + rand() * jitter * 2;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) for (let a = 0; a < 3; a++) colors[i * 3 + a] = tint[a] * k;
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

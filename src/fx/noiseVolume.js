import * as THREE from 'three';

// One small block of tiling 3D noise, shared by everything that has to look
// torn, billowing or molten: the fog, the fire, the smoke, the portals. Fog
// that is a uniform haze reads as a lowered contrast slider; fog with lumps in
// it that drift reads as air.

let volume = null;
export function noiseVolume() { return (volume ??= make(32)); }

function make(size) {
  const rnd = (() => { let a = 1337; return () => { a = (a * 16807) % 2147483647; return a / 2147483647; }; })();
  const octave = (cells) => {
    const lat = new Float32Array(cells ** 3).map(() => rnd());
    const at = (x, y, z) => lat[((z + cells) % cells * cells + (y + cells) % cells) * cells + (x + cells) % cells];
    const s = (t) => t * t * (3 - 2 * t), mix = (a, b, t) => a + (b - a) * t;
    return (x, y, z) => {
      const fx = x * cells, fy = y * cells, fz = z * cells;
      const ix = Math.floor(fx), iy = Math.floor(fy), iz = Math.floor(fz);
      const tx = s(fx - ix), ty = s(fy - iy), tz = s(fz - iz);
      const plane = (k) => mix(
        mix(at(ix, iy, iz + k), at(ix + 1, iy, iz + k), tx),
        mix(at(ix, iy + 1, iz + k), at(ix + 1, iy + 1, iz + k), tx), ty);
      return mix(plane(0), plane(1), tz);
    };
  };
  const o1 = octave(4), o2 = octave(8), o3 = octave(16);
  const data = new Uint8Array(size ** 3);
  let i = 0;
  for (let z = 0; z < size; z++) for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size, w = z / size;
    const n = o1(u, v, w) * 0.55 + o2(u, v, w) * 0.3 + o3(u, v, w) * 0.15;
    data[i++] = Math.max(0, Math.min(255, (n - 0.22) / 0.56 * 255));
  }
  const tex = new THREE.Data3DTexture(data, size, size, size);
  tex.format = THREE.RedFormat;
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = tex.wrapR = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

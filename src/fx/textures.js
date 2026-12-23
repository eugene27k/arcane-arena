import * as THREE from 'three';
import { mulberry32 } from './noise.js';

// Sprite, decal and emissive-panel textures drawn with the canvas 2D API.
// Tiling *surface* textures (stone, marble, cloth, hide) and their normal /
// roughness / AO maps live in surfaces.js — this file is the flat stuff.

export function makeRadialGlowTexture(inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)', size = 128) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  // eased out at the rim: a straight ramp ends in a visible disc once the bloom
  // pass has been over it
  const A = inner.match(/[\d.]+/g).map(Number), B = outer.match(/[\d.]+/g).map(Number);
  for (let i = 0; i <= 12; i++) {
    const t = i / 12, w = (1 - t * t) ** 2, c3 = [0, 1, 2].map((q) => Math.round(A[q] + (B[q] - A[q]) * t));
    grad.addColorStop(t, `rgba(${c3},${(B[3] + (A[3] - B[3]) * w).toFixed(4)})`);
  }
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ----------------------------------------------------------- arcane circle ---

// The summoning circle on the dais. Drawn at high resolution with real glyph
// bands and a soft outer bloom halo, so it holds up when the player stands
// right on top of it.
export function makeArcaneCircleTexture(size = 1024) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const cx = size / 2;
  const rng = mulberry32(808);
  g.clearRect(0, 0, size, size);

  const glow = (blur, color) => { g.shadowBlur = blur; g.shadowColor = color; };
  g.lineCap = 'round';

  const ink = 'rgba(178,150,255,0.95)';
  const hot = 'rgba(232,214,255,1)';
  g.strokeStyle = ink;
  g.fillStyle = ink;
  glow(size * 0.02, 'rgba(150,110,255,0.9)');

  const ring = (r, w, style = ink) => {
    g.strokeStyle = style; g.lineWidth = w;
    g.beginPath(); g.arc(cx, cx, r * cx, 0, Math.PI * 2); g.stroke();
  };

  ring(0.96, size * 0.006);
  ring(0.925, size * 0.0022);
  ring(0.80, size * 0.004);
  ring(0.545, size * 0.0035);
  ring(0.50, size * 0.0016);
  ring(0.20, size * 0.0028);
  ring(0.085, size * 0.005, hot);

  // heptagram — the classic seven-pointed summoning star
  g.strokeStyle = hot;
  g.lineWidth = size * 0.0045;
  g.beginPath();
  for (let i = 0; i <= 7; i++) {
    const a = (i * 3 * Math.PI * 2) / 7 - Math.PI / 2;
    const x = cx + Math.cos(a) * cx * 0.5, y = cx + Math.sin(a) * cx * 0.5;
    if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
  }
  g.stroke();

  // radial tick band between the outer rings
  g.strokeStyle = ink;
  for (let i = 0; i < 96; i++) {
    const a = (i * Math.PI * 2) / 96;
    const long = i % 8 === 0;
    const r0 = 0.925, r1 = long ? 0.845 : (i % 2 ? 0.885 : 0.90);
    g.lineWidth = long ? size * 0.005 : size * 0.0022;
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * cx * r0, cx + Math.sin(a) * cx * r0);
    g.lineTo(cx + Math.cos(a) * cx * r1, cx + Math.sin(a) * cx * r1);
    g.stroke();
  }

  // two counter-set glyph bands
  const glyphBand = (radius, count, sizePx, offset) => {
    g.font = `${sizePx}px Georgia, serif`;
    g.textAlign = 'center';
    g.fillStyle = ink;
    for (let i = 0; i < count; i++) {
      const a = (i * Math.PI * 2) / count + offset;
      g.save();
      g.translate(cx + Math.cos(a) * cx * radius, cx + Math.sin(a) * cx * radius);
      g.rotate(a + Math.PI / 2);
      // runic block: elder futhark shapes read as "arcane" without spelling anything
      g.fillText(String.fromCharCode(0x16a0 + Math.floor(rng() * 75)), 0, 0);
      g.restore();
    }
  };
  glyphBand(0.675, 24, size * 0.048, 0.06);
  glyphBand(0.36, 14, size * 0.036, 0.4);

  // sigil spokes joining the inner ring to the star
  g.lineWidth = size * 0.0026;
  for (let i = 0; i < 14; i++) {
    const a = (i * Math.PI * 2) / 14;
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * cx * 0.20, cx + Math.sin(a) * cx * 0.20);
    g.lineTo(cx + Math.cos(a) * cx * 0.50, cx + Math.sin(a) * cx * 0.50);
    g.stroke();
  }

  g.shadowBlur = 0;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

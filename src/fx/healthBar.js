import { KIND } from './vfxShader.js';

// What is left of a demon, over its head: a thin blade of red in a dark sheath.
// A blow takes its bite out at once and leaves the piece it took showing pale
// for a moment, so a hit can be read for its size and not only for having landed.
// One quad among the effects' own - forty wounded demons cost no draw calls.
const HOLD = 0.22, DRAIN = 1.6;   // seconds before the pale piece goes, and how fast

export class EnemyHealthBar {
  constructor(particles) {
    this.mark = particles.mark(KIND.bar, { color: 0xd8321c, size: 0.56, a: 1, b: 1 });
    this.hold = 0;
  }

  set(frac) {
    frac = Math.max(0, Math.min(1, frac));
    if (frac < this.mark.a) this.hold = HOLD;
    this.mark.a = frac;
  }

  follow(pos, height, dt = 0) {
    const m = this.mark;
    m.x = pos.x; m.y = pos.y + height; m.z = pos.z;
    this.hold -= dt;
    if (this.hold <= 0) m.bb = Math.max(m.a, m.bb - DRAIN * dt);
  }

  dispose() { this.mark.free(); }
}

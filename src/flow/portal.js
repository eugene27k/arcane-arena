import * as THREE from 'three';
import { KIND } from '../fx/vfxShader.js';
import { randRange } from '../core/mathUtils.js';

const SPAN = 1.75;                                  // metres from the middle to the last of the fire
const UPRIGHT = new THREE.Vector3(0, 0.001, 0);     // it stands up, whatever the eye does

// Demonic spawn portal (PRD §22): visible ring that opens, disgorges an enemy,
// then collapses.
export class Portal {
  constructor(game, pos, aerial = false) {
    this.game = game;
    this.pos = pos.clone();
    this.aerial = aerial;
    this.age = 0;
    this.state = 'opening'; // opening -> open -> closing -> done
    this.done = false;

    // A tear in the air, always turned to the eye: one quad among the particles
    // (see KIND.portal), and under the ones that open on the ground a circle
    // burnt into the stone that says so from behind a pillar.
    this.at = new THREE.Vector3(pos.x, pos.y + (aerial ? 0 : 1.3), pos.z);
    this.tear = game.particles.mark(KIND.portal, {
      pos: this.at, along: UPRIGHT, color: 0xff3a16, size: 0.01,
    });
    this.circle = aerial ? null : game.particles.mark(KIND.sigil, {
      pos, color: 0xff3a16, hot: 1.4, size: 1.9, alpha: 0, turn: randRange(0, 6.28),
    });

    // A slot from the permanent rig, not a light of its own: adding one to the
    // scene would re-key and recompile every lit material in the arena, and a
    // wave opens a portal per demon.
    this.lightH = game.lightPool.acquire(3);

    game.audio.play('portalOpen');
  }

  close() {
    if (this.state !== 'closing' && this.state !== 'done') {
      this.state = 'closing';
      this.closeAge = 0;
    }
  }

  update(dt) {
    if (this.done) return;
    this.age += dt;
    if (this.circle) {
      this.circle.a = this.age * 0.5;
      this.circle.bb = Math.min(1, this.age * 2.2);
    }

    if (this.state === 'opening') {
      const t = Math.min(1, this.age / 0.55);
      const s = t * t * (3 - 2 * t);
      this._open(s);
      this._light(60 * s);
      if (t >= 1) this.state = 'open';
    } else if (this.state === 'open') {
      const pulse = 1 + Math.sin(this.age * 7) * 0.05;
      this._open(pulse);
      this._light(55 + Math.sin(this.age * 9) * 12);
      this.game.fx.portalSwirl(this.pos, this.age);
    } else if (this.state === 'closing') {
      this.closeAge += dt;
      const t = Math.min(1, this.closeAge / 0.45);
      this._open((1 - t) * (1 - t));
      this._light(60 * (1 - t));
      if (t >= 1) {
        this.done = true;
        this.dispose();
      }
    }
  }

  _open(k) {
    this.tear.size = Math.max(0.01, SPAN * k);
    if (this.circle) this.circle.alpha = Math.min(1, k);
  }

  _light(intensity) {
    this.game.lightPool.hold(this.lightH, this.at, 0xff3a20, intensity, 12);
  }

  dispose() {
    this.tear.free();
    this.circle?.free();
    this.game.lightPool.release(this.lightH);
    this.lightH = null;
  }
}

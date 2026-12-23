import * as THREE from 'three';
import { createKatana } from '../player/katanaModel.js';
import { SPELLS } from '../config/spellConfig.js';
import { KIND } from '../fx/vfxShader.js';
import { randRange } from '../core/mathUtils.js';

const _bladeLightPos = new THREE.Vector3();
const COLUMN = new THREE.Vector3(0, 11, 0);

// The blade in the stone. Unlike essence, it does not come to the mage and it
// does not rot on a timer: it stands where it landed for the whole wave, lit by
// a shaft the player can navigate by, and the walk over to claim it — through
// whatever is between — is the price of carrying it.
export class BladePickup {
  constructor(game, pos) {
    this.game = game;
    this.isBlade = true;
    this.alive = true;
    this.pos = pos.clone();
    this._phase = 0;
    this._takeT = 0;

    const cfg = SPELLS.katana;

    this.group = new THREE.Group();
    this.group.position.copy(pos);

    // point-down, hovering a hand's breadth over the stone it came out of
    this.blade = createKatana({ edgeColor: cfg.edgeColor });
    this.blade.group.rotation.z = Math.PI;
    this.blade.group.position.y = this.blade.length * 1.3 + 0.12;
    this.blade.group.scale.setScalar(1.3);   // a relic, and readable from across the hall
    this.group.add(this.blade.group);

    // Beacon: a column of light to navigate by from the far side of the hall.
    // It starts *above* the hilt rather than around it — additive geometry runs
    // through the bloom pass, and a column drawn over the blade turns the sword
    // into a silhouette inside its own glow.
    this.shaft = game.particles.mark(KIND.shaft, {
      pos: { x: pos.x, y: pos.y + 7.6, z: pos.z }, along: COLUMN, color: cfg.edgeColor, size: 0.75,
    });
    this.pool = game.particles.mark(KIND.pool, { pos, color: cfg.edgeColor, size: 2.6 });
    this.circle = game.particles.mark(KIND.sigil, { pos, color: cfg.edgeColor, size: 1.25, b: 1 });

    // A rig slot at beacon priority: this one has to burn for a whole wave, so
    // it outranks flashes and bolts and cannot be evicted by them. It is never
    // a light of its own — adding one would recompile every lit material.
    this.lightColor = cfg.edgeColor;
    this.lightH = game.lightPool.acquire(2);

    game.scene.add(this.group);
  }

  update(dt) {
    if (!this.alive) return;
    const game = this.game;
    const player = game.player;
    this._phase += dt;

    // claimed: the blade snaps to the hand, and the caster is handed the binding
    if (this._takeT > 0) {
      this._takeT -= dt;
      const t = 1 - Math.max(0, this._takeT) / 0.18;
      this.group.position.lerpVectors(this.pos, player.center, t * t);
      this.group.scale.setScalar(1 - t * 0.85);
      this.shaft.alpha *= 0.8;
      this.pool.alpha *= 0.8;
      this.circle.alpha *= 0.8;
      if (this._takeT <= 0) this.dispose();
      return;
    }

    const pulse = 0.5 + 0.5 * Math.sin(this._phase * 2.1);
    this.blade.group.rotation.y += dt * 0.85;
    this.blade.group.position.y = this.blade.length * 1.3 + 0.12 + Math.sin(this._phase * 1.6) * 0.07;
    this.blade.edgeMat.emissiveIntensity = 1.0 + pulse * 1.9;
    this.shaft.alpha = 0.55 + pulse * 0.45;
    this.pool.alpha = 0.2 + pulse * 0.18;
    this.circle.alpha = 0.6 + pulse * 0.5;
    this.circle.a = this._phase * 0.25;
    game.lightPool.hold(
      this.lightH, _bladeLightPos.set(this.group.position.x, this.group.position.y + 1.0, this.group.position.z),
      this.lightColor, 8 + pulse * 8, 9,
    );

    if (Math.random() < dt * 8) {
      game.particles.burst(this.pos, 1, () => ({
        pos: new THREE.Vector3(this.pos.x + randRange(-0.4, 0.4), this.pos.y + 0.1, this.pos.z + randRange(-0.4, 0.4)),
        life: randRange(0.7, 1.5),
        vel: new THREE.Vector3(randRange(-0.2, 0.2), randRange(0.7, 1.8), randRange(-0.2, 0.2)),
        size: randRange(0.05, 0.1), sizeEnd: 0.02, hot: 2,
        color: 0xffcaa8, colorEnd: 0x8a1a10, drag: 0.7,
      }));
    }

    if (player.alive && player.center.distanceTo(this.group.position) < 2.1) this.claim();
  }

  claim() {
    if (this._takeT > 0) return;
    this._takeT = 0.18;
    this.game.caster.takeBlade();
  }

  dispose() {
    if (!this.alive) return;
    this.alive = false;
    this.game.lightPool.release(this.lightH);
    this.lightH = null;
    this.shaft.free();
    this.pool.free();
    this.circle.free();
    this.game.scene.remove(this.group);
    this.group.traverse((o) => {
      if (o.isMesh || o.isSprite) {
        o.geometry?.dispose();
        o.material?.dispose();
      }
    });
  }
}

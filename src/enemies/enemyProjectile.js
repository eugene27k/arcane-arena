import * as THREE from 'three';
import { KIND } from '../fx/vfxShader.js';
import { randRange, segmentHitsSphere } from '../core/mathUtils.js';

const _drift = new THREE.Vector3();

// Shadow bolt fired by Flying Demons.
export class EnemyProjectile {
  constructor(game, pos, vel, radius, damage) {
    this.game = game;
    this.pos = pos.clone();
    this.vel = vel.clone();
    this.radius = radius;
    this.damage = damage;
    this.life = 5;
    this.alive = true;

    this.body = game.particles.mark(KIND.orb, { pos, color: 0xb040ff, hot: 1.4, size: radius * 2.6 });
    this._trailAcc = 0;
  }

  update(dt) {
    if (!this.alive) return;
    this.life -= dt;
    if (this.life <= 0) { this.dispose(); return; }

    const from = this.pos.clone();
    const move = this.vel.clone().multiplyScalar(dt);
    const to = from.clone().add(move);
    const dist = move.length();
    const dir = move.clone().divideScalar(dist || 1);

    // player hit (generous chest sphere; dash i-frames apply inside takeDamage)
    const player = this.game.player;
    if (player.alive) {
      const t = segmentHitsSphere(from, to, player.center, 0.75 + this.radius);
      if (t >= 0) {
        player.takeDamage(this.damage, this.pos);
        this.game.fx.impactPuff(player.center, 0xc060ff);
        this.dispose();
        return;
      }
    }

    // world hit
    const hit = dist > 0 ? this.game.world.raycast(from, dir, dist + this.radius) : null;
    if (hit) {
      this.game.fx.impactPuff(hit.point, 0xa050e0);
      this.dispose();
      return;
    }

    this.pos.copy(to);
    this.body.at(this.pos);

    this._trailAcc += dt;
    while (this._trailAcc > 0.03) {
      this._trailAcc -= 0.03;
      this.game.particles.spawn({
        kind: KIND.flame, pos: this.pos, life: randRange(0.25, 0.4), color: 0x9a30ff,
        vel: _drift.set(randRange(-0.4, 0.4), randRange(-0.3, 0.6), randRange(-0.4, 0.4)),
        size: 0.32, sizeEnd: 0.14, drag: 1,
      });
    }
  }

  dispose() {
    if (!this.alive) return;
    this.alive = false;
    this.body.free();
  }
}

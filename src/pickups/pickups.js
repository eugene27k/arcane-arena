import * as THREE from 'three';
import { KIND } from '../fx/vfxShader.js';
import { createCrystalMaterial, cutStone } from '../fx/crystal.js';
import { randRange } from '../core/mathUtils.js';

// What each kind is cut like, and what is burning in it.
const ESSENCE = {
  mana: { cut: ['shard', 0.22, 6], color: 0x2c8cff, core: 0xc8f0ff, glow: 0x3aa0ff },
  health: { cut: ['drop', 0.25, 7], color: 0xff2c40, core: 0xffd0c0, glow: 0xff3848 },
};
const GLOW = 1.5;
const art = {};      // geometry, one per kind, for the life of the page

// ManaEssence & HealthPickup (PRD §16-§17): glowing orbs dropped by enemies;
// the player must physically approach; orb flies to the player on collect.
// Orb bodies are pooled by kind, not rebuilt per drop. A kill creates one and
// picking it up destroys it, so without this every fight is a stream of
// material disposals — and dropping the last material that used a compiled
// shader makes three delete that shader, so the next demon to die recompiles
// it. Cheap geometry, but the stall is the same kind as the demons'.
const orbPool = { mana: [], health: [] };

export class Pickup {
  constructor(game, kind, pos, amount) {
    this.game = game;
    this.kind = kind; // 'mana' | 'health'
    this.amount = amount;
    this.pos = pos.clone();
    this.basePos = pos.clone();
    this.alive = true;
    this.life = 30;
    this.collecting = false;
    this.collectT = 0;
    this._phase = Math.random() * 10;

    const look = ESSENCE[kind];

    const spare = orbPool[kind].pop();
    if (spare) {
      this.group = spare.group;
      this.crystal = spare.crystal;
      this.group.scale.setScalar(1);
      this.crystal.material.emissiveIntensity = GLOW;
    } else {
      this.group = new THREE.Group();
      this.crystal = new THREE.Mesh(
        art[kind] ??= cutStone(...look.cut),
        createCrystalMaterial({ color: look.color, core: look.core, glow: GLOW, cut: 3.4 }),
      );
      this.crystal.rotation.z = 0.22;
      this.group.add(this.crystal);
    }
    this.group.position.copy(pos);
    game.scene.add(this.group);
    // the light round it, and the pool of it on the stone below
    this.halo = game.particles.mark(KIND.spark, { pos, color: look.glow, hot: 0.55, size: 0.75 });
    this.pool = game.particles.mark(KIND.pool, { pos: { x: pos.x, y: pos.y - 0.7, z: pos.z }, color: look.glow, hot: 0.5, size: 1.5 });
  }

  update(dt) {
    if (!this.alive) return;
    const game = this.game;
    const player = game.player;

    if (this.collecting) {
      this.collectT += dt * 6;
      const t = Math.min(1, this.collectT);
      this.pos.lerpVectors(this.basePos, player.center, t * t);
      this.group.position.copy(this.pos);
      this.group.scale.setScalar(1 - t * 0.7);
      this.halo.at(this.pos);
      this.pool.alpha = 1 - t;
      if (t >= 1) {
        if (this.kind === 'mana') {
          // Essence Overflow: essence collected at (near-)full mana heals instead
          if (player.essenceOverflow && player.mana >= player.maxMana - 1) {
            player.heal(5);
            game.fx.pickupSparkle(player.center, 0xff6070);
          }
          player.addMana(this.amount);
          game.audio.play('manaPickup');
          game.fx.pickupSparkle(player.center, 0x50c8ff);
        } else {
          player.heal(this.amount);
          game.audio.play('healthPickup');
          game.fx.pickupSparkle(player.center, 0xff6070);
        }
        this.dispose();
      }
      return;
    }

    this.life -= dt;
    if (this.life <= 0) { this.dispose(); return; }

    // bob + spin, blink when expiring
    this._phase += dt;
    this.crystal.rotation.y += dt * 1.6;
    this.group.position.y = this.basePos.y + Math.sin(this._phase * 2.4) * 0.12;
    this.halo.y = this.group.position.y;
    if (this.life < 5) {
      const blink = Math.sin(this.life * 12) > 0 ? 1 : 0.2;
      this.halo.alpha = this.pool.alpha = blink;
      this.crystal.material.emissiveIntensity = GLOW * blink;
    }

    // collect when the player is close (magnet radius slightly larger on the ground plane)
    if (player.alive && player.center.distanceTo(this.group.position) < 1.9) {
      this.collecting = true;
      this.basePos.copy(this.group.position);
    }
  }

  dispose() {
    if (!this.alive) return;
    this.alive = false;
    this.game.scene.remove(this.group);
    this.halo.free();
    this.pool.free();
    // back to the pool intact — see the note above orbPool
    orbPool[this.kind].push({ group: this.group, crystal: this.crystal });
  }
}

// Roll drops for a killed enemy (PRD §16: reward depends on enemy type).
export function rollDrops(game, enemy) {
  const cfg = enemy.cfg;
  const at = enemy.lastGroundedPos.clone();
  at.y += 0.7;
  // keep drops out of the void: snap to a real surface
  const ground = game.world.groundHeight(at.x, at.z, at.y + 2);
  if (ground === null) {
    at.set(enemy.lastGroundedPos.x, enemy.lastGroundedPos.y + 0.7, enemy.lastGroundedPos.z);
  } else {
    at.y = ground + 0.7;
  }
  if (Math.random() < cfg.manaDropChance) {
    const amount = Math.round(randRange(cfg.manaReward[0], cfg.manaReward[1]));
    game.pickups.push(new Pickup(game, 'mana', at, amount));
  }
  if (Math.random() < cfg.healthDropChance) {
    const off = new THREE.Vector3(randRange(-0.5, 0.5), 0, randRange(-0.5, 0.5));
    game.pickups.push(new Pickup(game, 'health', at.clone().add(off), cfg.healthReward));
  }
}

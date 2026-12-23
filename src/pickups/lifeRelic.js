import * as THREE from 'three';
import { KIND } from '../fx/vfxShader.js';
import { createCrystalMaterial, cutStone } from '../fx/crystal.js';
import { randRange } from '../core/mathUtils.js';
import { LIFE_RELICS } from '../config/pickupConfig.js';

const _relicLightPos = new THREE.Vector3();
const COLUMN = new THREE.Vector3(0, 11, 0);

// A heart, not a lamp. Two swells and a rest — so a relic standing across the
// hall reads as *alive* at a distance, and so a player who has learned the
// rhythm can spot one by the way the light moves on the stone without ever
// seeing the crystal that is throwing it.
export function heartbeat(phase) {
  const p = phase - Math.floor(phase);
  const lub = Math.exp(-p * 11);
  const dub = p >= 0.26 ? 0.62 * Math.exp(-(p - 0.26) * 13) : 0;
  return lub + dub;
}

// A life relic planted in the arena. Like the blade in the stone it does not
// come to the mage and it does not rot on a timer — it stands where it was put
// for the rest of the wave, and the walk over is what it costs. Unlike the
// blade it can refuse to be taken: a relic will not spend itself on a mage who
// is not hurt enough to need it, and it says so by going dark rather than by
// putting words on the screen.
export class LifeRelic {
  constructor(game, tierId, pos) {
    this.game = game;
    this.isRelic = true;
    this.tierId = tierId;
    this.tier = LIFE_RELICS[tierId];
    this.alive = true;
    this.pos = pos.clone();
    this._phase = Math.random();
    this._takeT = 0;
    this._wake = 0;        // 0 dormant, 1 awake; eased so the change is felt
    this._refused = false; // the one-time nudge when a font turns you away

    const tier = this.tier;
    const full = tier.full;

    this.group = new THREE.Group();
    this.group.position.copy(pos);

    // The relic proper: a cut stone, taller than it is wide, hanging a little
    // above the floor it was set into.
    this.gemMat = createCrystalMaterial({ color: 0xff1c30, core: tier.coreColor, glow: 1, cut: full ? 2.2 : 2.8 });
    this.gem = new THREE.Mesh(cutStone('relic', full ? 0.4 : 0.3, 8), this.gemMat);
    this.gem.position.y = full ? 1.15 : 0.95;
    this.group.add(this.gem);

    // The light around it, and the pool it throws on the stone underneath — the
    // part that is visible from the far side of a pillar.
    this.core = game.particles.mark(KIND.spark, {
      pos: { x: pos.x, y: pos.y + this.gem.position.y, z: pos.z }, color: tier.color, hot: 0.8, size: full ? 1.5 : 1.0,
    });
    this.pool = game.particles.mark(KIND.pool, { pos, color: tier.color, hot: 1.1, size: full ? 3.6 : 2.5 });

    // A rig slot at beacon priority (see LightPool): a font burns for a whole
    // wave, and a light of its own would recompile every lit material twice.
    this.lightColor = tier.color;
    this.lightRange = full ? 12 : 8;
    this.lightH = game.lightPool.acquire(2);

    // A font announces itself the way the blade does: a column to navigate by
    // from anywhere in the hall, plus splinters of itself turning around it. The
    // ember gets neither — it is meant to be found, not handed over.
    if (full) {
      this.shaft = game.particles.mark(KIND.shaft, {
        pos: { x: pos.x, y: pos.y + 7.4, z: pos.z }, along: COLUMN, color: tier.color, size: 0.85,
      });
      this.circle = game.particles.mark(KIND.sigil, { pos, color: tier.color, size: 1.7, b: 1 });

      this.halo = new THREE.Group();
      this.halo.rotation.z = 0.2;
      this.halo.position.y = this.gem.position.y;
      const chip = cutStone('shard', 0.075, 5);
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2, m = new THREE.Mesh(chip, this.gemMat);
        m.position.set(Math.cos(a) * 0.74, Math.sin(a * 2) * 0.07, Math.sin(a) * 0.74);
        m.rotation.set(0.5 * Math.sin(a * 3), a, 0.35);
        m.scale.setScalar(0.75 + 0.5 * ((i * 3) % 4) / 3);
        this.halo.add(m);
      }
      this.group.add(this.halo);
    }

    game.scene.add(this.group);
  }

  // Would taking it right now actually do something? A relic that answers a
  // mage who does not need it has spent a rare roll on nothing.
  get claimable() {
    const p = this.game.player;
    return p.alive && p.hp < p.maxHP * this.tier.claimAtHpFrac;
  }

  update(dt) {
    if (!this.alive) return;
    const game = this.game;
    const player = game.player;
    this._phase += dt * 1.15;   // ~69 bpm awake, and slower while dormant

    // claimed: the stone comes to the hand and burns out getting there
    if (this._takeT > 0) {
      this._takeT -= dt;
      const t = 1 - Math.max(0, this._takeT) / 0.22;
      this.group.position.lerpVectors(this.pos, player.center, t * t);
      this.group.scale.setScalar(1 - t * 0.85);
      this.core.at(_relicLightPos.copy(this.group.position).setY(this.group.position.y + this.gem.position.y * (1 - t)));
      for (const m of [this.pool, this.shaft, this.circle]) if (m) m.alpha *= 0.85;
      if (this._takeT <= 0) { this.spend(); this.dispose(); }
      return;
    }

    // Dormant relics keep a pilot light: enough to be found, not enough to be
    // mistaken for something you can walk into and use.
    const want = this.claimable ? 1 : 0;
    this._wake += (want - this._wake) * Math.min(1, dt * 3.2);
    const lit = 0.22 + 0.78 * this._wake;
    // A dormant relic beats slowly, like something asleep; waking speeds it up.
    const beat = heartbeat(this._phase * (0.5 + 0.5 * this._wake));

    this.gem.rotation.y += dt * (0.5 + 0.9 * this._wake);
    this.gem.position.y = (this.tier.full ? 1.15 : 0.95) + Math.sin(this._phase * 3.1) * 0.06;
    this.gemMat.emissiveIntensity = (0.6 + beat * 1.7) * lit;
    this.core.y = this.pos.y + this.gem.position.y;
    this.core.alpha = (0.35 + beat * 0.7) * lit;
    this.core.size = (this.tier.full ? 1.5 : 1.0) * (0.86 + beat * 0.24);
    this.pool.alpha = (0.35 + beat * 0.75) * lit;
    this.game.lightPool.hold(
      this.lightH, _relicLightPos.set(this.group.position.x, this.group.position.y + this.gem.position.y, this.group.position.z),
      this.lightColor, (this.tier.full ? 6 + beat * 22 : 3 + beat * 12) * lit, this.lightRange,
    );

    if (this.halo) {
      this.shaft.alpha = (0.45 + beat * 0.7) * lit;
      this.circle.alpha = (0.35 + beat * 0.7) * lit;
      this.circle.a = -this._phase * 0.25;
      this.halo.position.y = this.gem.position.y;
      this.halo.rotation.y -= dt * (0.5 + 1.0 * this._wake);
      this.halo.rotation.z = 0.2 + Math.sin(this._phase * 1.7) * 0.10;
    }

    // Motes drifting *up* off the stone — the one cue in the arena that reads
    // as restoration rather than as another thing about to hurt you.
    if (this._wake > 0.35 && Math.random() < dt * (this.tier.full ? 14 : 7)) {
      const r = this.tier.full ? 0.55 : 0.4;
      game.particles.burst(this.pos, 1, () => ({
        pos: new THREE.Vector3(this.pos.x + randRange(-r, r), this.pos.y + 0.1, this.pos.z + randRange(-r, r)),
        life: randRange(0.8, 1.7),
        vel: new THREE.Vector3(randRange(-0.15, 0.15), randRange(0.6, 1.5), randRange(-0.15, 0.15)),
        size: randRange(0.05, 0.11), sizeEnd: 0.02, hot: 2,
        color: this.tier.coreColor, colorEnd: this.tier.color, drag: 0.8,
      }));
    }

    if (!player.alive) return;
    if (player.center.distanceTo(this.group.position) > 2.0) return;
    if (this.claimable) { this.claim(); return; }
    // Standing inside a font you are too healthy to spend is confusing exactly
    // once — after that the dark crystal is explanation enough.
    if (this.tier.full && !this._refused) {
      this._refused = true;
      game.hud.toast(`${this.tier.icon} The font will not answer a mage this whole — come back wounded`);
    }
  }

  claim() {
    if (this._takeT > 0) return;
    this._takeT = 0.22;
    this.game.audio.play(this.tier.full ? 'relicFull' : 'relicHeal');
  }

  // The heal itself, paid at the end of the flight so the number lands with the
  // bloom rather than a fifth of a second before it.
  spend() {
    const game = this.game;
    const player = game.player;
    const amount = this.tier.full ? player.maxHP : this.tier.heal;
    player.heal(amount);
    game.fx.lifeBloom(player.center, this.tier.color, this.tier.full);
    game.hud.healFlash(this.tier.full ? 1 : 0.55);
    game.hud.toast(this.tier.full
      ? `${this.tier.icon} ${this.tier.name} — whole again`
      : `${this.tier.icon} ${this.tier.name} — +${this.tier.heal} HP`);
  }

  dispose() {
    if (!this.alive) return;
    this.alive = false;
    this.game.lightPool.release(this.lightH);
    this.lightH = null;
    for (const m of [this.core, this.pool, this.shaft, this.circle]) m?.free();
    this.game.scene.remove(this.group);
    this.group.traverse((o) => {
      if (o.isMesh || o.isSprite) {
        o.geometry?.dispose();
        o.material?.dispose();
      }
    });
  }
}

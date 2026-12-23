import { SPELLS } from '../config/spellConfig.js';
import { clamp } from '../core/mathUtils.js';
import { Soul, rankSoulTargets, soulLaunchDir } from '../spells/soul.js';

// Seconds between motes of shed shroud. ~11 a second, against a particle budget
// of 3000 and a typical wave already spending a few hundred.
const AURA_BEAT = 0.09;

// Demon Form (PRD §40 sibling of ManaShield, SenseMode and TimeDilation: an
// ability the mage *is* rather than one they cast). One descent per run: the
// well is emptied into it, the wizard's body goes out, and for `duration`
// seconds a black demon stands there whose only weapon is the souls it throws.
//
// What this class owns, and — as important — what it does not:
//
//   IT OWNS THE CLOCK. Entering, the countdown, the last-seconds warning, and
//     the one exit every path takes. Nothing else may end a descent.
//
//   IT OWNS THE VOLLEY. `tryThrow()` is what the cast button and the melee bind
//     both reach while it holds; the caster routes to it rather than
//     re-implementing the rhythm.
//
//   IT DOES NOT OWN THE BODY SWAP. PlayerController does — this only says which
//     form is standing there, and the controller decides what to draw and which
//     animator to push the frame's pose at.
//
//   IT DOES NOT BILL BY THE SECOND. Every other toggle in this game charges rent
//     and drops when the well runs dry. This one takes everything up front and
//     then asks for nothing, which is exactly why it can be held while the pool
//     refills from essence — the mage comes out of it with a well again. Making
//     it *also* pay rent would mean a descent could be cut short by a spell it
//     already forbids you from casting, which is nonsense.
//
// The clock runs on the MAGE's dt, not the arena's and not the wall's — the
// same clock every cooldown, the Mega Blast gather and Onikiri's binding run
// on. A mage who turns the hourglass mid-descent therefore gets more real
// seconds of it, in exactly the way they get more real seconds of a katana
// binding, and there is no second rule to remember. See updateGameplay.
export class DemonForm {
  constructor(game) {
    this.game = game;
    this.active = false;
    this.t = 0;          // seconds of the form left
    this.total = 0;      // what it started with, for the meter
    this.throwT = 0;     // recovery until the next volley may leave
    this.vis = 0;        // 0..1 screen tell; outlives `active` by the fade
    this.stats = null;   // the descent's own upgraded numbers, frozen at entry
    this._warned = false;
    this._auraT = 0;     // beat between motes of shed shroud
  }

  get spell() { return SPELLS.demonform; }

  // The scar. True once this run has spent its descent — the slot goes dark,
  // the cast refuses out loud, and the upgrade pool stops offering cards for a
  // spell that can no longer be improved.
  get spent() { return !!this.game.caster.spellState.demonform.spent; }

  // What the meter fills: 1 at the instant of the change, 0 as it breaks.
  get frac() { return this.total > 0 ? clamp(this.t / this.total, 0, 1) : 0; }

  // Entered from the caster, which has already taken the mana and checked the
  // book — this is the transformation itself, not the decision to pay for it.
  enter(stats) {
    const game = this.game;
    this.stats = stats;
    this.total = Math.max(0.1, stats.duration);
    this.t = this.total;
    this.throwT = 0;      // the first volley leaves on the same press
    this._warned = false;
    this.active = true;
    // The scar, and the one hand it is never left in. GODMODE's promise is
    // infinite weapons, and a descent that could still only be taken once would
    // be the single exception to it — so under the cheat the spell is simply
    // never marked spent, and every downstream reader (the slot, the refusal in
    // tryCast, the upgrade pool) sees an unspent descent for free.
    if (!game.caster.godMode) game.caster.spellState.demonform.spent = true;

    // Nothing of the old book survives the change: a beam still burning and a
    // sun still gathering both belong to a mage who no longer exists. The
    // gather's mana is already gone, which is the same deal a death mid-charge
    // gets, and this is at least a deal the player chose.
    game.caster.stopBeam();
    game.caster.cancelCharge();

    game.player.setForm('demon');
    game.fx.demonRise(game.player.pos, this.spell.eyeColor, this.spell.color);
    game.audio.play('demonRise');
    game.cameraRig.addTrauma(this.spell.castTrauma);
    game.cameraRig.fovKick = 9;
    game.hud.banner('DEMON FORM');
    game.hud.toast(`${this.spell.icon} You are the demon — ${Math.round(this.total)}s, and souls are your only weapon`);
  }

  // The one exit. Expiry, death and every run boundary come through here, so
  // "the form broke" is a single event with a single set of consequences —
  // there is no second path that could leave a black body standing over a
  // wizard's HUD.
  end(message = null) {
    if (!this.active) return;
    this.active = false;
    this.t = 0;
    this.throwT = 0;
    this.stats = null;
    this._warned = false;
    this.game.player.setForm('mage');
    this.game.fx.demonBreak(this.game.player.pos, this.spell.color);
    if (message) {
      this.game.audio.play('demonBreak');
      this.game.hud.toast(message);
    }
  }

  // Run boundaries (new run, back to the menu, death): torn down without the
  // sound or the toast, since nothing the player did broke it. `vis` is zeroed
  // rather than left to fade for the same reason the hourglass zeroes its own:
  // DEATH runs an update path that never ticks this class, and a half-faded
  // wash would hang over the whole death orbit.
  //
  // The `spent` flag is NOT cleared here — it lives on the spell state and is
  // wiped with the rest of the run by createSpellState(). Clearing it here
  // would hand a second descent to anyone who died holding the first.
  reset() {
    if (this.active) this.game.player.setForm('mage');
    this.active = false;
    this.t = 0;
    this.total = 0;
    this.throwT = 0;
    this.vis = 0;
    this.stats = null;
    this._warned = false;
  }

  update(dt) {
    // The tell fades whether or not the form is still up: a descent ending has
    // to bleed off rather than cut, or the frame flinches on the last second.
    this.vis = clamp(this.vis + (this.active ? 6 : -3) * dt, 0, 1);
    if (!this.active) return;
    const player = this.game.player;
    // The body goes with the mage. A demon corpse would need its own collapse,
    // its own death camera and its own way back to the menu; the descent ending
    // with the life that paid for it is one rule and one code path.
    if (!player.alive) { this.reset(); return; }

    this.throwT = Math.max(0, this.throwT - dt);
    this.t -= dt;

    // The wraith sheds. One mote every AURA_BEAT rather than one a frame: the
    // body is on screen for sixteen unbroken seconds, so an emitter that looked
    // right per frame at 144 fps would be pouring two hundred particles a second
    // through the pool for the whole descent.
    this._auraT -= dt;
    if (this._auraT <= 0) {
      this._auraT = AURA_BEAT;
      this.game.fx.demonAura(this.game.player.pos, this.spell.color);
    }

    // Three seconds out, out loud. The form does not bill by the second, so
    // there is no draining bar in the corner to feel it going — the warning is
    // what stands in for that, and it lands while there is still time to spend
    // the last volleys on something worth killing.
    if (!this._warned && this.t <= 3) {
      this._warned = true;
      this.game.audio.play('demonWarn');
      this.game.hud.toast(`${this.spell.icon} The form is failing — 3s`);
    }
    if (this.t <= 0) this.end(`${this.spell.icon} The demon lets go — the book is yours again`);
  }

  // One volley. Called by the caster for BOTH the cast button and the melee
  // bind while the form holds: "instead of other weapons" means every attack
  // input the mage has does this and only this.
  //
  // Free, and paced by `soulInterval` rather than by mana — the descent was
  // paid for in one lump, and a demon that ran out of souls mid-form would be
  // charging twice for the same spell.
  tryThrow() {
    if (!this.active || this.throwT > 0) return false;
    const game = this.game;
    if (!game.player.alive) return false;

    const stats = this.stats;
    const count = Math.max(1, Math.round(stats.soulCount));
    const aim = game.cameraRig.getAimPoint();
    // Torn off the claws, one hand each, alternating outward — so a volley
    // visibly leaves the body rather than spawning on the crosshair.
    const origins = [game.player.handWorldPos(1), game.player.handWorldPos(-1)];
    const marks = rankSoulTargets(game, game.player.center, aim.dir, stats.soulSeek);

    for (let i = 0; i < count; i++) {
      const origin = origins[i % origins.length];
      const dir = soulLaunchDir(aim.dir, i, count, stats.soulSpread);
      game.projectiles.push(new Soul(game, {
        pos: origin.clone().addScaledVector(dir, 0.25),
        dir,
        speed: stats.soulSpeed,
        damage: stats.damage,
        radius: stats.soulRadius,
        turnRate: stats.soulTurnRate,
        life: stats.soulLife,
        seek: stats.soulSeek,
        hold: stats.soulLaunchHold,
        // Spread across distinct demons where there are distinct demons to
        // spread across, and doubled up on the best one where there are not.
        target: marks.length > 0 ? marks[Math.min(i, marks.length - 1)] : null,
        color: stats.color,
        coreColor: stats.coreColor,
      }));
      game.fx.soulBirth(origin, stats.color);
    }

    this.throwT = stats.soulInterval;
    game.player.triggerCastAnim(Math.asin(clamp(-aim.dir.y, -1, 1)));
    game.audio.play('soulCast');
    game.cameraRig.addTrauma(0.05);
    return true;
  }
}

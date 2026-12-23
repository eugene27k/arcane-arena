import { SLOW } from '../config/playerConfig.js';
import { clamp } from '../core/mathUtils.js';

// Slow Time (PRD §40 sibling of ManaShield and SenseMode: a toggled ability
// rather than a cast one). The mage turns the hourglass and the room comes
// apart into three clocks: the arena drops to SLOW.arenaFactor, the mage to
// SLOW.mageFactor, and the camera they aim with does not drop at all.
//
// The mage is genuinely in slow motion — half speed, half the cast rhythm, a
// dash that takes twice as long to cross the same ground — and is still 3/2
// faster than everything trying to kill them, because the demons went to a
// third. That gap is the ability. It is bullet time, not a freeze: you gave up
// half your own speed to take two thirds of theirs.
//
// Nothing here slows anything itself. This class owns two numbers, and the game
// loop multiplies the right dt by the right one — which is why there is no list
// anywhere of "things that get slowed down": there are three clocks, and which
// one a thing runs on is decided in a single place (see updateGameplay in
// main.js).
//
// Toggled and billed one second at a time exactly like the ward and the sense:
// the first second is charged the instant it turns, so flicking the key can
// never buy free beats of held time, and a well that cannot pay the rent lets
// the arena go. The one thing it does that neither of the other two does is
// start a run locked — it is offered by the upgrade pool from SLOW.minWave, and
// the flag it sets lives on the player beside the run's other earned flags.
export class TimeDilation {
  constructor(game) {
    this.game = game;
    this.active = false;
    this.billT = 0;   // seconds until the next mana charge
    this.vis = 0;     // 0..1 screen tell; outlives `active` by the fade
  }

  // Earned, not owned. Set by the unlock card (and stamped by GODMODE, which
  // hands over the whole book), cleared by player.reset() with the rest of the
  // run — so the hourglass is never banked into the next one.
  get unlocked() { return !!this.game.player.slowTimeUnlocked; }

  // What a second of held time actually costs after the run's discounts.
  get manaPerSecond() {
    return SLOW.manaPerSecond * (this.game.player.slowCostMult ?? 1);
  }

  // The two numbers this class exists to produce, both 1 while the hourglass is
  // upright. Callers multiply unconditionally rather than branching on
  // `active`, so nothing downstream can hold a different opinion about whether
  // time is slowed this frame.
  get arenaScale() { return this.active ? SLOW.arenaFactor : 1; }
  get mageScale() { return this.active ? SLOW.mageFactor : 1; }

  // What the mage actually bought: how much faster they move and cast than the
  // demons do while it is turned. A third over a half is 1.5, and it is a
  // constant of the pair rather than a tunable of its own — there is no way to
  // change the edge except by changing one of the two clocks it is made of.
  get edge() { return SLOW.mageFactor / SLOW.arenaFactor; }

  // The bind. Turning it charges the first second up front — if the pool can't
  // cover it the hourglass simply doesn't turn (trySpendMana raises the usual
  // insufficient-mana tell on the way past).
  toggle() {
    if (this.active) { this.release('⏳ Time resumes'); return false; }
    const game = this.game;
    if (!game.player.alive) return false;
    // A locked ability has to say so out loud. Silence here reads as a dropped
    // keypress, and Z is the one bind in the game that can be pressed before it
    // means anything.
    if (!this.unlocked) {
      game.hud.toast(`⏳ You have not learned Slow Time yet — it is offered from wave ${SLOW.minWave}`);
      return false;
    }
    const cost = this.manaPerSecond;
    if (!game.player.trySpendMana(cost)) {
      game.hud.toast(`⏳ Not enough mana to turn the hourglass (${Math.round(cost)}/s)`);
      return false;
    }
    this.active = true;
    this.billT = 1;
    game.audio.play('slowOn');
    game.hud.toast(`⏳ The hall slows to a third, you to a half — ${Math.round(cost)} mana/s, Z to let go`);
    return true;
  }

  // Idempotent, and the same exit the rent failure takes: an hourglass you
  // turned back and one that ran out of mana have to be the same event to the
  // player, or the ability looks like it broke.
  release(message = null) {
    if (!this.active) return;
    this.active = false;
    this.game.audio.play('slowOff');
    if (message) this.game.hud.toast(message);
  }

  // Run boundaries (new run, back to the menu, death): let go without the sound
  // or the toast, since nothing the player did let it go. `vis` is zeroed here
  // rather than left to fade, because DEATH runs its own update path that never
  // ticks this class — a half-faded wash would freeze over the death orbit.
  reset() {
    this.active = false;
    this.billT = 0;
    this.vis = 0;
  }

  // Ticked with REAL dt — neither of the clocks this class bends. Billing an
  // ability that slows time with a clock it slowed would make it pay a fraction
  // of its own rent (a third on the arena's, half on the mage's), and the price
  // in the config would quietly stop meaning what it says. What the mage is
  // buying is seconds of the room being wrong, and those are counted in the
  // only clock left that is still right.
  update(dt) {
    // The tell runs whether or not the hourglass is still turned: letting go
    // has to fade rather than cut, or the frame flinches every time.
    this.vis = clamp(this.vis + (this.active ? SLOW.fadeIn : -SLOW.fadeOut) * dt, 0, 1);
    if (!this.active) return;
    const player = this.game.player;
    if (!player.alive) { this.reset(); return; }

    this.billT -= dt;
    if (this.billT <= 0) {
      if (!player.trySpendMana(this.manaPerSecond)) {
        this.release('⏳ The well runs dry — the hourglass turns back');
        return;
      }
      this.billT = 1;
    }
  }
}

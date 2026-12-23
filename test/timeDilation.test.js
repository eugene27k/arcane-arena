// Slow Time is the only ability in the game that changes how every other
// system is *ticked*, so almost none of it can be tested by poking at demons —
// there are no demons here at all. What there is instead is two numbers, and
// the whole ability is the claim they make together: the arena's dt divided by
// three, the mage's by two, and therefore a mage who is genuinely in slow
// motion and still moves half again as fast as anything hunting them. That
// claim, the price that has to be payable and has to be able to run out, and
// the unlock that gates the whole thing behind a wave, are what this file
// guards.
//
// The class imports only playerConfig and mathUtils: no DOM, no AudioContext,
// no THREE, and every clock in it is dt-driven.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TimeDilation } from '../src/player/timeDilation.js';
import { CONTROLS, GOD, PLAYER, SENSE, SLOW, WARD } from '../src/config/playerConfig.js';
import { UPGRADES } from '../src/config/upgradeConfig.js';

const stub = ({ mana = 100, alive = true, god = false, unlocked = true, costMult = 1 } = {}) => {
  const player = {
    alive, mana, maxMana: 100, godMode: god,
    slowTimeUnlocked: unlocked, slowCostMult: costMult,
    trySpendMana(amount) {
      if (god) return true;
      if (this.mana - amount < 0) return false;
      this.mana -= amount;
      return true;
    },
  };
  const toasts = [], sounds = [];
  return {
    player, toasts, sounds,
    audio: { play: (n) => sounds.push(n) },
    hud: { toast: (m) => toasts.push(m) },
  };
};

const step = (s, seconds, dt = 1 / 60) => {
  for (let i = 0; i < Math.round(seconds / dt); i++) s.update(dt);
};

// --- the two numbers ------------------------------------------------------

test('the arena runs at exactly a third, which is what "three times slower" means', () => {
  assert.equal(SLOW.arenaFactor, 1 / 3);

  const g = stub();
  const s = new TimeDilation(g);
  assert.equal(s.arenaScale, 1, 'an upright hourglass must be a no-op, not a near-one');

  s.toggle();
  assert.equal(s.arenaScale, SLOW.arenaFactor);

  // The contract every caller in main.js relies on: one real second is a third
  // of a second of the arena's clock, so a demon walking at a fixed speed
  // covers exactly a third of the ground it otherwise would.
  const speed = 6;                       // m/s, near a grunt's
  const dt = 1 / 60;
  let slowed = 0, normal = 0;
  for (let i = 0; i < 60; i++) {
    slowed += speed * dt * s.arenaScale;
    normal += speed * dt;
  }
  assert.ok(Math.abs(normal / slowed - 3) < 1e-9,
    `a demon covered ${slowed.toFixed(3)} m where it would have covered ${normal.toFixed(3)}`);
});

test('the mage is slowed too — half, not not-at-all', () => {
  assert.equal(SLOW.mageFactor, 1 / 2);

  const g = stub();
  const s = new TimeDilation(g);
  assert.equal(s.mageScale, 1);

  s.toggle();
  assert.equal(s.mageScale, SLOW.mageFactor);
  // The half that stops this being a freeze: the mage really does move, cast
  // and recover at half their own speed while it is turned.
  assert.ok(s.mageScale < 1, 'an unslowed mage in a slowed room is a freeze, not slow motion');
  assert.ok(s.mageScale > s.arenaScale, 'the mage must be the LESS slowed of the two');
});

test('the mage comes out half again as fast as the demons, and that is the whole ability', () => {
  const g = stub();
  const s = new TimeDilation(g);
  assert.ok(Math.abs(s.edge - 1.5) < 1e-12, `edge is ${s.edge}, not 3/2`);

  // Play it out rather than restating the arithmetic: a mage and a demon with
  // the same base speed, one second of real time each side of the toggle.
  const speed = 6, dt = 1 / 60, FRAMES = 60;
  const walk = () => {
    let mage = 0, demon = 0;
    for (let i = 0; i < FRAMES; i++) {
      mage += speed * dt * s.mageScale;
      demon += speed * dt * s.arenaScale;
    }
    return { mage, demon };
  };

  const before = walk();
  assert.ok(Math.abs(before.mage - before.demon) < 1e-9, 'they must be level with it upright');

  s.toggle();
  const after = walk();
  assert.ok(after.mage < before.mage, 'the mage has to be slower than they were');
  assert.ok(Math.abs(after.mage / after.demon - 1.5) < 1e-9,
    `the mage covered ${after.mage.toFixed(2)} m to the demon's ${after.demon.toFixed(2)}`);
  // …and the gap is a fact about the pair, not a third dial someone can drift.
  assert.equal(s.edge, SLOW.mageFactor / SLOW.arenaFactor);
});

test('both clocks are back to one on the very frame the hourglass lets go', () => {
  const g = stub();
  const s = new TimeDilation(g);
  s.toggle();
  s.release();
  assert.equal(s.arenaScale, 1, 'a released hourglass must not slow one further frame');
  assert.equal(s.mageScale, 1);
  assert.equal(s.edge, 1.5, 'the edge is a constant of the config, not of the state');
});

// --- the price --------------------------------------------------------------

test('it is the most expensive thing in the book that bills by the second', () => {
  // It does everything the ward does and everything the sense does and more, so
  // a price at or under either of theirs would end the argument about which
  // toggle to hold — there would only be one answer.
  assert.ok(SLOW.manaPerSecond > WARD.manaPerSecond,
    `slow at ${SLOW.manaPerSecond}/s vs a ward at ${WARD.manaPerSecond}/s`);
  assert.ok(SLOW.manaPerSecond > SENSE.manaPerSecond);
  // …and far above the emergency trickle, or it would pay its own rent forever
  // at the mana floor and "the well runs dry" would be unreachable code — the
  // same argument SENSE.manaPerSecond is chosen by.
  assert.ok(SLOW.manaPerSecond > PLAYER.manaReserveRegen,
    'a hourglass the trickle can cover can never run out, and running out is the only '
    + 'thing besides the player that stops it');
  // A full well should buy seconds, not a wave.
  const fullWell = PLAYER.maxMana / SLOW.manaPerSecond;
  assert.ok(fullWell >= 3 && fullWell <= 8,
    `a full well buys ${fullWell.toFixed(1)} s of held time`);
});

test('it has its own bind, and it is not one already spoken for', () => {
  assert.ok(CONTROLS.slowKeys.length > 0);
  const taken = new Set([...CONTROLS.castKeys, ...CONTROLS.meleeKeys, ...CONTROLS.shieldKeys,
    ...CONTROLS.autoKeys, ...CONTROLS.senseKeys, ...GOD.code,
    'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyM', 'Space']);
  for (const k of CONTROLS.slowKeys) assert.ok(!taken.has(k), `${k} is already bound`);
});

// --- the unlock -------------------------------------------------------------

test('a run starts unable to turn it, and says so rather than doing nothing', () => {
  const g = stub({ unlocked: false });
  const s = new TimeDilation(g);
  assert.equal(s.unlocked, false);
  assert.equal(s.toggle(), false);
  assert.equal(s.active, false);
  assert.equal(s.arenaScale, 1);
  assert.equal(s.mageScale, 1);
  assert.equal(g.player.mana, 100, 'a refused toggle must not bill');
  assert.equal(g.toasts.length, 1, 'a dead keypress on a bound key has to explain itself');
  assert.match(g.toasts[0], new RegExp(`wave ${SLOW.minWave}`));
});

test('the unlock card is gated on the wave the config names, and is what opens it', () => {
  const card = UPGRADES.find((u) => u.id === 'unlock_slowtime');
  assert.ok(card, 'the pool has no Slow Time unlock');

  const ctx = (wave) => ({ player: { slowTimeUnlocked: false }, wave });
  assert.equal(card.available(ctx(SLOW.minWave - 1)), false);
  assert.ok(card.available(ctx(SLOW.minWave)));

  const late = ctx(SLOW.minWave + 3);
  card.apply(late);
  assert.equal(late.player.slowTimeUnlocked, true);
  assert.equal(card.available(late), false, 'the unlock must not be offered twice');

  // …and the ability reads that flag rather than keeping its own copy, so the
  // run's state and the ability can never disagree about what has been learned.
  const g = stub({ unlocked: false });
  const s = new TimeDilation(g);
  g.player.slowTimeUnlocked = true;
  assert.equal(s.unlocked, true);
});

// --- billing ----------------------------------------------------------------

test('turning it charges the first second up front, before a single frame runs', () => {
  const g = stub({ mana: 100 });
  const s = new TimeDilation(g);
  assert.ok(s.toggle());
  assert.equal(g.player.mana, 100 - SLOW.manaPerSecond,
    'flicking the key must never buy free beats of held time');
  assert.equal(s.active, true);
});

test('an empty well cannot turn it at all', () => {
  const g = stub({ mana: SLOW.manaPerSecond - 1 });
  const s = new TimeDilation(g);
  assert.equal(s.toggle(), false);
  assert.equal(s.active, false);
  assert.equal(s.arenaScale, 1);
  assert.equal(s.mageScale, 1);
  assert.ok(g.toasts.some((t) => /Not enough mana/.test(t)));
});

test('it charges again once a second, and not on any frame in between', () => {
  const g = stub({ mana: 100 });
  const s = new TimeDilation(g);
  s.toggle();
  const afterOpen = g.player.mana;

  step(s, 0.9);
  assert.equal(g.player.mana, afterOpen, 'billed mid-second');
  step(s, 0.2);   // crosses the boundary
  assert.equal(g.player.mana, afterOpen - SLOW.manaPerSecond);
});

test('the well running dry turns it back on its own, and says so', () => {
  // Two seconds of held time in the pool and nothing else paying in.
  const g = stub({ mana: SLOW.manaPerSecond * 2 });
  const s = new TimeDilation(g);
  s.toggle();
  step(s, 5);
  assert.equal(s.active, false, 'an unpayable second must let the arena go');
  assert.equal(s.arenaScale, 1);
  assert.equal(s.mageScale, 1);
  assert.ok(g.toasts.some((t) => /runs dry/.test(t)));
  assert.ok(g.sounds.includes('slowOff'));
});

test('letting go stops the billing, and pressing again is a fresh first second', () => {
  const g = stub({ mana: 100 });
  const s = new TimeDilation(g);
  s.toggle();
  s.release();
  const held = g.player.mana;
  step(s, 3);
  assert.equal(g.player.mana, held, 'a released hourglass kept billing');

  s.toggle();
  assert.equal(g.player.mana, held - SLOW.manaPerSecond);
});

test('Patient Hourglass moves the price the ability actually charges', () => {
  const card = UPGRADES.find((u) => u.id === 'slow_cost');
  assert.ok(card, 'the pool has no Slow Time discount');

  const g = stub({ mana: 100 });
  const s = new TimeDilation(g);
  const before = s.manaPerSecond;
  card.apply({ player: g.player });
  assert.ok(s.manaPerSecond < before, 'the discount never reached the rent');

  s.toggle();
  assert.equal(g.player.mana, 100 - s.manaPerSecond, 'the well was billed the undiscounted price');
  // The arena is no slower for it — the card buys duration, never depth.
  assert.equal(s.arenaScale, SLOW.arenaFactor);
});

// --- the mage's clock, not the arena's --------------------------------------

test('the rent is charged in real seconds, not in either clock it bends', () => {
  // Billing an ability that slows time with a clock it slowed would make it pay
  // a fraction of its own rent — a third on the arena's, half on the mage's —
  // and the number in the config would stop meaning what it says. Five real
  // seconds must cost five seconds' worth, whatever it did to the room.
  const g = stub({ mana: 1000 });
  const s = new TimeDilation(g);
  s.toggle();
  step(s, 5);
  const spent = 1000 - g.player.mana;
  assert.equal(spent, SLOW.manaPerSecond * 6,
    'the second charged up front plus one for each of the five that followed');
});

// --- lifecycle --------------------------------------------------------------

test('a dead mage does not get to hold the arena still', () => {
  const g = stub({ mana: 100 });
  const s = new TimeDilation(g);
  s.toggle();
  g.player.alive = false;
  s.update(1 / 60);
  assert.equal(s.active, false);
  assert.equal(s.arenaScale, 1);
  assert.equal(s.mageScale, 1);
  assert.equal(s.vis, 0, 'DEATH never ticks this class — a half-faded wash would freeze');
});

test('reset wipes it silently: nothing the player did let it go', () => {
  const g = stub({ mana: 100 });
  const s = new TimeDilation(g);
  s.toggle();
  step(s, 0.5);
  const sounds = g.sounds.length;
  s.reset();
  assert.equal(s.active, false);
  assert.equal(s.billT, 0);
  assert.equal(s.vis, 0);
  assert.equal(s.arenaScale, 1);
  assert.equal(s.mageScale, 1);
  assert.equal(g.sounds.length, sounds, 'a run boundary must not play the release');
});

test('release is idempotent — an hourglass already let go says nothing twice', () => {
  const g = stub({ mana: 100 });
  const s = new TimeDilation(g);
  s.release('should not appear');
  assert.equal(g.toasts.length, 0);
  assert.equal(g.sounds.length, 0);
});

test('a god holds it forever, and pays nothing for it', () => {
  const g = stub({ mana: 0, god: true, unlocked: true });
  const s = new TimeDilation(g);
  assert.ok(s.toggle(), 'a bottomless pool must still be able to turn it');
  step(s, 30);
  assert.equal(s.active, true);
  assert.equal(s.arenaScale, SLOW.arenaFactor);
});

// --- the screen tell --------------------------------------------------------

test('the tell ramps in while it is turned and outlives it on the way out', () => {
  const g = stub({ mana: 1000 });
  const s = new TimeDilation(g);
  assert.equal(s.vis, 0);

  s.toggle();
  step(s, 1);
  assert.equal(s.vis, 1, 'a second of held time must have the tell fully on');

  s.release();
  s.update(1 / 60);
  assert.ok(s.vis > 0 && s.vis < 1, 'the tell must fade rather than cut');
  step(s, 2);
  assert.equal(s.vis, 0);
});

test('the tell comes on faster than it goes off', () => {
  assert.ok(SLOW.fadeIn > SLOW.fadeOut,
    'the arena dropping to a third speed is news; time coming back is a fact settling');
});

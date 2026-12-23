// Demon Form is the only spell in the book a run may cast exactly once, and the
// only one that takes every other weapon away while it holds. Almost none of
// that is about geometry, so almost all of it is checkable here: what it costs,
// that the scar is real and survives a death but not a run, that both attack
// binds go to souls and nothing else fires, that the clock runs down and the
// form lets go by itself, and that a soul genuinely chases — through stone,
// past a dead mark, onto the next thing breathing.
//
// The one thing that needs a fake: Soul builds a sprite, and the sprite's
// texture is drawn with the canvas 2D API. A four-line document stub is enough
// — three never looks at the pixels without a GL context.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  SPELLS, CAST_MANA_SCALE, createSpellState, effectiveStats,
  autoDrawable, autoHeft, reelExcluded,
} from '../src/config/spellConfig.js';
import { UPGRADES } from '../src/config/upgradeConfig.js';
import { SpellCaster } from '../src/spells/spellCaster.js';
import { DemonForm } from '../src/player/demonForm.js';
import { Soul, rankSoulTargets } from '../src/spells/soul.js';

globalThis.document ??= {
  createElement: () => ({
    width: 0, height: 0,
    getContext: () => ({
      createRadialGradient: () => ({ addColorStop() {} }),
      fillRect() {}, set fillStyle(_v) {},
    }),
  }),
};

const D = SPELLS.demonform;

// A stub arena. Enemies are bare positions with hit points; `world.raycast`
// throws on purpose, so any code path that tries to stop a soul on stone fails
// the test loudly rather than quietly changing the weapon.
function stubGame({ mana = 100, enemies = [], aimDir = new THREE.Vector3(0, 0, 1), god = false } = {}) {
  const log = { toasts: [], banners: [], sounds: [], fx: [], forms: [], marks: 0 };
  const game = {
    projectiles: [],
    enemies: enemies.map((e, i) => ({
      alive: true, name: e.name ?? `e${i}`, hp: e.hp ?? 100,
      cfg: { id: 'grunt', radius: 0.55 },
      pos: new THREE.Vector3(e.x, e.y ?? 0, e.z),
      get center() { return new THREE.Vector3(this.pos.x, this.pos.y + 1, this.pos.z); },
      takeDamage(amount) { this.hp -= amount; if (this.hp <= 0) this.alive = false; },
    })),
    scene: { add() {}, remove() {} },
    world: { raycast() { throw new Error('a soul must never ask about stone'); },
             lineOfSight: () => true },
    cameraRig: {
      yaw: 0, fovKick: 0, addTrauma() {},
      getAimPoint: () => ({ origin: new THREE.Vector3(), dir: aimDir.clone().normalize(), point: aimDir.clone().normalize().multiplyScalar(30) }),
    },
    audio: { play: (n) => log.sounds.push(n), startChargeLoop() {}, stopChargeLoop() {}, updateChargeLoop() {}, startBeamLoop() {}, stopBeamLoop() {} },
    hud: {
      toast: (m) => log.toasts.push(m),
      banner: (m) => log.banners.push(m),
      hitmarker: () => { log.marks++; },
    },
    fx: new Proxy({}, { get: (_t, k) => (...a) => log.fx.push([k, ...a]) }),
    log,
  };
  game.player = {
    alive: true, mana, maxMana: 100, godMode: god, form: 'mage',
    pos: new THREE.Vector3(0, 0, 0),
    get center() { return new THREE.Vector3(0, 1, 0); },
    get manaFloor() { return -50; },
    handWorldPos: (side = 1) => new THREE.Vector3(0.36 * side, 1.35, 0.25),
    setMelee() {}, triggerCastAnim() {}, triggerSwingAnim() {},
    setChargeAnim() {}, endChargeAnim() {},
    setForm(id) { this.form = id; log.forms.push(id); },
    trySpendMana(amount, overdraft = false) {
      if (god) return true;
      if (this.mana - amount < (overdraft ? this.manaFloor : 0)) return false;
      this.mana -= amount;
      return true;
    },
  };
  game.caster = new SpellCaster(game);
  game.demon = new DemonForm(game);
  if (god) game.caster.applyGodMode();
  else game.caster.spellState.demonform.unlocked = true;
  game.caster.select('demonform');
  return game;
}

const step = (game, seconds, dt = 1 / 60) => {
  for (let i = 0; i < Math.round(seconds / dt); i++) {
    game.demon.update(dt);
    for (const p of game.projectiles) p.update(dt);
    game.projectiles = game.projectiles.filter((p) => p.alive);
  }
};

// ------------------------------------------------------------- the price ----

test('it is the most expensive single press in the book, and it never casts on credit', () => {
  const s = createSpellState();
  const st = effectiveStats('demonform', s);
  assert.equal(st.manaCost, Math.round(D.manaCost * CAST_MANA_SCALE));
  for (const id of Object.keys(SPELLS)) {
    if (id === 'demonform' || SPELLS[id].manaCost === 0) continue;
    assert.ok(st.manaCost > effectiveStats(id, s).manaCost,
      `${id} should not cost more than a descent`);
  }
  // Nine tenths of a starting well, so it is a thing you save up for.
  assert.ok(st.manaCost >= 80 && st.manaCost <= 100, `a descent costs ${st.manaCost}`);
  // Meteor Storm is the ONLY spell allowed to overdraw. A descent castable on
  // credit would be the obvious move in every losing run rather than a choice.
  assert.ok(!D.overdraft);
  assert.equal(st.castThreshold, st.manaCost);
});

test('it starts locked, on its own slot, and it is the one once-per-run spell', () => {
  const s = createSpellState();
  assert.equal(s.demonform.unlocked, false);
  assert.equal(s.demonform.spent, false);
  assert.equal(D.slot, 8);
  assert.equal(Object.values(SPELLS).filter((sp) => sp.slot === D.slot).length, 1);
  assert.deepEqual(Object.values(SPELLS).filter((sp) => sp.oncePerRun).map((sp) => sp.id), ['demonform']);
});

test('the reel may never draw it, at any weight', () => {
  assert.ok(reelExcluded(D));
  assert.ok(!autoDrawable().includes('demonform'));
  assert.equal(autoHeft('demonform'), 0);
  // …and the reel must also refuse it as an already-loaded slot, or a mage who
  // picked it by hand and then switched the reel on would freeze it there.
  const game = stubGame();
  assert.equal(game.caster._autoReady('demonform'), false);
});

test('the reel spins past a hand-picked descent instead of sitting on it', () => {
  const game = stubGame({ mana: 100 });
  for (const id of Object.keys(SPELLS)) game.caster.spellState[id].unlocked = true;
  game.caster.select('demonform');
  game.caster.setAuto(true);
  game.caster.update(1 / 60);
  assert.notEqual(game.caster.selected, 'demonform', 'the reel left the descent loaded');
});

// -------------------------------------------------------------- the scar ----

test('one descent to a run: the second press is refused, out loud', () => {
  const game = stubGame({ mana: 100 });
  assert.ok(game.caster.tryCast(), 'the first descent should go');
  assert.ok(game.demon.active);
  assert.equal(game.caster.spellState.demonform.spent, true);

  game.demon.end();
  game.player.mana = 100;
  const before = game.player.mana;
  assert.equal(game.caster.tryCast(), false, 'a spent descent must not cast again');
  assert.equal(game.player.mana, before, 'and must not take the mana on the way past');
  assert.ok(game.log.toasts.some((t) => /spent/i.test(t)), 'silence would read as a dropped input');
});

test('the scar belongs to the run, not to the mage', () => {
  const game = stubGame({ mana: 100 });
  game.caster.tryCast();
  assert.equal(game.caster.spellState.demonform.spent, true);
  // Dying holding it does not hand the next run a second one…
  game.player.alive = false;
  game.demon.update(1 / 60);
  assert.equal(game.demon.active, false);
  assert.equal(game.caster.spellState.demonform.spent, true);
  // …and a new run does, because the flag lives on the wiped spell state.
  game.caster.reset();
  assert.equal(game.caster.spellState.demonform.spent, false);
});

test('GODMODE is the one hand the descent is never taken out of', () => {
  const game = stubGame({ mana: 100, god: true });
  game.caster.select('demonform');
  assert.ok(game.caster.tryCast());
  assert.equal(game.caster.spellState.demonform.spent, false, 'infinite weapons includes this one');
  game.demon.end();
  // GOD.minCooldown floors every recovery in the book at a tenth of a second,
  // this one included — a god still cannot re-descend on the same frame.
  game.caster.update(0.2);
  assert.ok(game.caster.tryCast(), 'and a god may descend again');
});

// ------------------------------------------------------- the sealed book ----

test('while it holds, every attack input throws souls and nothing else fires', () => {
  const game = stubGame({ mana: 100, enemies: [{ x: 0, z: 10 }] });
  game.caster.tryCast();
  game.player.mana = 100;              // a full well, and still no spells
  game.caster.spellState.fireball.unlocked = true;
  game.caster.selected = 'fireball';   // reach past select(), which is not the point here

  assert.equal(game.projectiles.length, 0);
  assert.ok(game.caster.tryCast(), 'the cast button throws souls');
  assert.equal(game.projectiles.length, D.soulCount);
  assert.ok(game.projectiles.every((p) => p instanceof Soul), 'a fireball got out');
  assert.equal(game.player.mana, 100, 'souls are free — the descent was paid for in one lump');

  // …and so does the melee bind. A demon carrying a staff would be the most
  // obvious hole in the transformation.
  game.demon.throwT = 0;
  assert.ok(game.caster.tryMelee());
  assert.equal(game.projectiles.length, D.soulCount * 2);
  assert.ok(game.projectiles.every((p) => p instanceof Soul));
  assert.equal(game.caster.swingT, 0, 'nothing swung');
});

test('the dry-pool handover is switched off — there is no staff to hand over to', () => {
  const game = stubGame({ mana: 100 });
  game.caster.tryCast();
  game.player.mana = 0;
  assert.equal(game.caster.meleeFallbackActive, false);
});

test('the volley has a rhythm, and it is soulInterval', () => {
  const game = stubGame({ mana: 100, enemies: [{ x: 0, z: 10 }] });
  game.caster.tryCast();
  assert.ok(game.demon.tryThrow(), 'the first volley leaves on the press');
  const after = game.projectiles.length;
  assert.equal(game.demon.tryThrow(), false, 'holding the button is not a hose');
  assert.equal(game.projectiles.length, after);
  step(game, D.soulInterval + 0.02);
  assert.ok(game.demon.tryThrow(), 'and it comes back on its own recovery');
});

test('a volley spreads across distinct demons rather than piling onto one', () => {
  const game = stubGame({
    mana: 100,
    enemies: [{ name: 'a', x: 0, z: 10 }, { name: 'b', x: 3, z: 11 }, { name: 'c', x: -3, z: 11 }],
  });
  game.caster.tryCast();
  game.demon.tryThrow();
  const marks = game.projectiles.map((p) => p.target?.name);
  assert.equal(new Set(marks).size, game.projectiles.length, `both souls took ${marks.join()}`);
});

test('with one demon left, the whole volley goes to it', () => {
  const game = stubGame({ mana: 100, enemies: [{ name: 'last', x: 0, z: 10 }] });
  game.caster.tryCast();
  game.demon.tryThrow();
  assert.ok(game.projectiles.length > 0);
  assert.ok(game.projectiles.every((p) => p.target?.name === 'last'));
});

test('the crosshair still aims the volley: what you look at is hunted first', () => {
  const game = stubGame({ enemies: [] });
  const near = { alive: true, name: 'behind', cfg: { radius: 0.55 }, center: new THREE.Vector3(0, 1, -6) };
  const far = { alive: true, name: 'ahead', cfg: { radius: 0.55 }, center: new THREE.Vector3(0, 1, 18) };
  game.enemies = [near, far];
  const ranked = rankSoulTargets(game, new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1), D.soulSeek);
  assert.equal(ranked[0].name, 'ahead', 'the souls should go where the mage is looking');
  assert.equal(ranked.length, 2, 'but what is behind them is still eligible');
});

// -------------------------------------------------------------- the clock ---

test('the form runs down on the dt it is given and lets go by itself', () => {
  const game = stubGame({ mana: 100 });
  game.caster.tryCast();
  assert.equal(game.demon.total, D.duration);
  step(game, D.duration - 4);
  assert.ok(game.demon.active, 'it let go early');
  assert.ok(Math.abs(game.demon.t - 4) < 0.05, `${game.demon.t.toFixed(2)}s left`);
  step(game, 4.2);
  assert.equal(game.demon.active, false);
  assert.ok(game.log.toasts.some((t) => /lets go/.test(t)));
});

test('it warns before it fails, once', () => {
  const game = stubGame({ mana: 100 });
  game.caster.tryCast();
  step(game, D.duration - 3.5);
  assert.equal(game.log.toasts.filter((t) => /failing/.test(t)).length, 0, 'too early');
  step(game, 1);
  const warned = game.log.toasts.filter((t) => /failing/.test(t)).length;
  assert.equal(warned, 1);
  step(game, 1);
  assert.equal(game.log.toasts.filter((t) => /failing/.test(t)).length, 1, 'it nagged');
});

test('the body swaps at both ends, and end() is idempotent', () => {
  const game = stubGame({ mana: 100 });
  game.caster.tryCast();
  assert.equal(game.player.form, 'demon');
  game.demon.end('gone');
  assert.equal(game.player.form, 'mage');
  const forms = game.log.forms.length;
  game.demon.end('gone again');
  assert.equal(game.log.forms.length, forms, 'a second end must be a no-op');
});

test('the wave clock cannot outlive the mage', () => {
  const game = stubGame({ mana: 100 });
  game.caster.tryCast();
  game.player.alive = false;
  game.demon.update(1 / 60);
  assert.equal(game.demon.active, false);
  assert.equal(game.player.form, 'mage', 'a demon corpse would need its own everything');
  assert.equal(game.demon.vis, 0, 'DEATH never ticks this again — a half-faded wash would hang');
});

// -------------------------------------------------------------- the souls ---

const soul = (game, opts = {}) => {
  const st = game.caster.stats('demonform');
  const s = new Soul(game, {
    pos: opts.pos ?? new THREE.Vector3(0, 1, 0),
    dir: opts.dir ?? new THREE.Vector3(0, 0, 1),
    speed: st.soulSpeed, damage: st.damage, radius: st.soulRadius,
    turnRate: st.soulTurnRate, life: opts.life ?? st.soulLife, seek: st.soulSeek,
    hold: opts.hold ?? 0, target: opts.target ?? null,
    color: st.color, coreColor: st.coreColor,
  });
  game.projectiles.push(s);
  return s;
};

test('a soul thrown sideways still catches what it was thrown at', () => {
  const game = stubGame({ enemies: [{ name: 'mark', x: 0, z: 12 }] });
  const mark = game.enemies[0];
  // Fired ninety degrees away from the demon it is meant to kill.
  const s = soul(game, { dir: new THREE.Vector3(1, 0, 0), target: mark });
  step(game, 2.5);
  assert.equal(s.alive, false, 'the soul never arrived');
  assert.ok(!mark.alive || mark.hp < 100, 'it arrived without biting');
  assert.equal(mark.hp, 100 - game.caster.stats('demonform').damage);
});

test('a soul chases a demon that is running away', () => {
  const game = stubGame({ enemies: [{ name: 'runner', x: 0, z: 8 }] });
  const runner = game.enemies[0];
  const s = soul(game, { target: runner });
  for (let i = 0; i < 200 && s.alive; i++) {
    runner.pos.x += 5 * (1 / 60);      // strafing at a grunt's own speed
    s.update(1 / 60);
  }
  assert.equal(s.alive, false);
  assert.ok(runner.hp < 100, 'a strafing grunt outran a homing soul');
});

test('a soul whose mark dies under it turns onto the next thing breathing', () => {
  const game = stubGame({ enemies: [{ name: 'doomed', x: 0, z: 9 }, { name: 'next', x: 6, z: 9 }] });
  const [doomed, next] = game.enemies;
  const s = soul(game, { target: doomed });
  s.update(1 / 60);
  doomed.alive = false;               // something else got there first
  step(game, 2.5);
  assert.equal(s.alive, false);
  assert.ok(next.hp < 100, 'the soul flew into the dark instead of re-marking');
});

test('souls pass through stone — that is the power, and it is bounded by their lifetime', () => {
  // world.raycast() throws in the stub: reaching a mark at all proves nothing
  // asked about geometry on the way.
  const game = stubGame({ enemies: [{ name: 'walled', x: 0, z: 20 }] });
  const s = soul(game, { target: game.enemies[0] });
  step(game, 2);
  assert.equal(game.enemies[0].hp, 100 - game.caster.stats('demonform').damage);
  // …and one with nothing to hunt still comes apart rather than flying forever.
  const orphan = soul(stubGame({ enemies: [] }), { life: 0.5 });
  for (let i = 0; i < 40; i++) orphan.update(1 / 60);
  assert.equal(orphan.alive, false);
});

test('one soul, one body, full damage — there is no blast to stand outside of', () => {
  const game = stubGame({ enemies: [{ name: 'hit', x: 0, z: 6 }, { name: 'beside', x: 1.2, z: 6 }] });
  soul(game, { target: game.enemies[0] });
  step(game, 1);
  const dmg = game.caster.stats('demonform').damage;
  assert.equal(game.enemies[0].hp, 100 - dmg);
  assert.equal(game.enemies[1].hp, 100, 'a soul is not an explosion');
});

// ------------------------------------------------------------- the upgrades -

test('the unlock is a late card, offered once', () => {
  const card = UPGRADES.find((u) => u.id === 'unlock_demonform');
  assert.ok(card, 'no unlock card');
  const ctx = (wave, spellState = createSpellState()) => ({ wave, spellState, player: {}, stacks: new Map() });
  assert.equal(card.available(ctx(7)), false, 'a descent before the pool is deep enough is unusable');
  assert.ok(card.available(ctx(8)));
  const learned = createSpellState();
  learned.demonform.unlocked = true;
  assert.equal(card.available(ctx(12, learned)), false, 'offered twice');
});

test('its cards stop being offered the moment the descent is spent', () => {
  const cards = UPGRADES.filter((u) => u.category === 'Demon Form');
  assert.ok(cards.length > 0);
  const s = createSpellState();
  s.demonform.unlocked = true;
  const ctx = { wave: 12, spellState: s, player: {}, stacks: new Map() };
  for (const c of cards) assert.ok(c.available(ctx), `${c.id} should be live while it is unspent`);
  s.demonform.spent = true;
  for (const c of cards) {
    assert.equal(c.available(ctx), false, `${c.id} is a dead option once the run's descent is gone`);
  }
});

test('the cards reach the numbers the descent actually runs on', () => {
  const s = createSpellState();
  s.demonform.durationMult *= 1.25;
  s.demonform.extraProjectiles += 1;
  s.demonform.damageMult *= 1.5;
  const st = effectiveStats('demonform', s);
  assert.ok(Math.abs(st.duration - D.duration * 1.25) < 1e-9);
  assert.equal(st.soulCount, D.soulCount + 1);
  assert.ok(Math.abs(st.damage - D.damage * 1.5) < 1e-9, 'a third soul must not thin the others');
});

test('a descent throws the upgraded volley, not the authored one', () => {
  const game = stubGame({ mana: 100, enemies: [{ x: 0, z: 10 }] });
  game.caster.spellState.demonform.extraProjectiles += 1;
  game.caster.tryCast();
  game.demon.tryThrow();
  assert.equal(game.projectiles.length, D.soulCount + 1);
});

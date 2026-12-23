// Spell definitions (PRD §10-§12). Data-driven: adding a spell = adding an entry.
// type: 'projectile' | 'beam' | 'nova' | 'meteor' | 'helix' | 'melee'

// Global cast-cost scale: every spell fires for this fraction of its listed
// manaCost, so the same pool buys twice as many casts at 0.5.
export const CAST_MANA_SCALE = 0.5;
const MANA_COST_FLOOR = 2; // scaled down alongside the costs (was 3 at full price)
// However much a charge is shortened, it stays long enough to read as a ritual.
const MIN_CHARGE_TIME = 1.5;

// Spells that are *held* rather than cast. They have no per-cast rhythm: their
// `cooldown` is a tick interval, they are priced per second and drained per
// tick, and their slot sweeps `refireDelay` instead. Everything that reasons
// about cast cadence branches on this rather than on one type name, so adding
// the next channelled spell doesn't mean hunting down the string 'beam'.
// The most the renderer ever fattens a strand by, at full Serpent's Bite (see
// effects.js helixStart). Config and renderer must agree on this or the drawn
// braid can spill outside the volume it damages.
export const STRAND_WIDTH_PEAK = 1.22;

const CHANNELLED_TYPES = new Set(['beam']);
export function isChannelled(type) { return CHANNELLED_TYPES.has(type); }

export const SPELLS = {
  fireball: {
    id: 'fireball',
    name: 'Fireball',
    icon: '🔥',
    type: 'projectile',
    slot: 1,
    unlockedAtStart: true,
    damage: 40,
    manaCost: 15,
    cooldown: 0.5,
    projectileSpeed: 30,
    projectileRadius: 0.32,
    aoeRadius: 3.4,
    projectileCount: 1,
    spreadAngle: 0.07,     // used when projectileCount > 1
    twinDamageMult: 0.7,   // per-bolt damage multiplier once Twin Fireball is taken
    lifeTime: 4,
    color: 0xff7a30,
    coreColor: 0xffd9a0,
    // synergy upgrade tunables
    igniteDpsFrac: 0.22,    // burn dps as a fraction of hit damage
    igniteDuration: 3,
    detonationFrac: 0.45,   // corpse-explosion damage as a fraction of fireball damage
    detonationRadius: 2.6,
  },
  // Lightning — the Quake 3 lightning gun, not a bolt you throw. Hold the cast
  // button and a continuous shaft of electricity connects you to a demon,
  // ticking 20 times a second on a short leash. It auto-latches onto whatever
  // sits nearest the crosshair and stays latched while that demon strafes, so
  // the skill is in keeping the leash — not in tracking heads.
  lightning: {
    id: 'lightning',
    name: 'Lightning',
    icon: '\u26a1',
    type: 'beam',
    slot: 2,
    unlockedAtStart: false,
    damage: 6,             // per tick — 120 dps at the stock 20 Hz cadence
    manaCost: 36,          // per SECOND of fire (scaled like every cast by CAST_MANA_SCALE)
    cooldown: 0.05,        // tick interval: Quake 3's 50 ms lightning cadence
    refireDelay: 0.16,     // recovery once the beam drops, before it can re-strike
    range: 25,             // Q3's 768-unit leash, converted to this arena's scale
    // Auto-aim. The narrow cone is what it takes to *acquire* a demon; the wide
    // one is what it takes to *keep* it. A rival has to beat the held target by
    // the switch margin to steal the beam, so the lock doesn't flicker between
    // two demons standing side by side.
    aimAssistAngle: 0.24,  // radians (~14 deg) acquisition cone
    lockAngle: 0.5,        // radians (~29 deg) hold cone
    lockSwitchMargin: 0.07,
    // Arc splash: the beam earths itself through whoever is packed around the
    // demon it's burning. Close neighbours eat most of the fraction, ones at the
    // edge of the radius barely feel it.
    splashRadius: 3,
    splashFrac: 0.35,
    splashFloor: 0.4,      // share of the splash a neighbour keeps at the far edge
    chains: 0,             // extra spread layers (upgradeable)
    chainRadius: 5.5,
    chainDamageMult: 0.6,
    color: 0x86d4ff,
    coreColor: 0xeaf8ff,
    // synergy upgrade tunables
    siphonMana: 8,          // mana refunded per Lightning kill
    overchargeMult: 1.35,   // Arc Battery: beam damage while overcharged
    overchargeTime: 2,      // seconds, refreshed by every further kill
    tempestDamage: 20,      // dash-nova hit (scales with Lightning damage upgrades)
    tempestRadius: 3.2,
  },
  frostnova: {
    id: 'frostnova',
    name: 'Frost Nova',
    icon: '❄️',
    type: 'nova',
    slot: 3,
    unlockedAtStart: false,
    // Panic button, not a damage tool: the slow is the payload.
    damage: 30,
    manaCost: 30,
    cooldown: 5,
    novaRadius: 6,
    slowFactor: 0.5,        // slowed demons move at 50% speed
    slowDuration: 3,
    slowFactorFloor: 0.15,  // Deep Freeze stacks multiply down — never to a full stop
    color: 0x9fd8ff,
    coreColor: 0xeaf6ff,
    // synergy upgrade tunables
    shatterDamageMult: 1.25, // Shatter: bonus damage all sources deal to a slowed demon
  },
  // The ultimate (PRD §12 "high-cost spell"): a circle of sky torn open around
  // the mage, raining rock for a few seconds. The only spell that may be cast
  // with an empty pool — it overdraws the well into arcane debt instead of
  // refusing, and everything else in the book stays dead until the debt clears.
  meteor: {
    id: 'meteor',
    name: 'Meteor Storm',
    icon: '\u2604\uFE0F',
    type: 'meteor',
    slot: 5,
    unlockedAtStart: false,
    damage: 55,             // one big rock; the small ones scale off it
    manaCost: 120,          // over half the well per cast, before any discount
    cooldown: 9,
    overdraft: true,        // castable into a negative balance (see PLAYER.manaFloorFrac)
    stormRadius: 11,        // the circle of ground the rain covers, centred on the mage
    stormInnerRadius: 1.6,  // nothing lands on the mage's own boots
    duration: 2.4,          // seconds of falling rock per cast
    meteorCount: 14,
    bigFraction: 0.35,      // the rest fall small — a mix, not a uniform barrage
    smallDamageMult: 0.5,
    bigAoe: 4.4, smallAoe: 2.5,
    bigRadius: 0.6, smallRadius: 0.28,
    bigSpeed: 25, smallSpeed: 33,
    spawnHeight: 26,        // where the rocks are summoned above the impact point
    enemyBias: 0.6,         // share of rocks steered onto a demon instead of open stone
    scatter: 1.5,           // metres of slop on a steered rock, so aimed still misses
    skyClearance: 6,        // a rock re-aims if the stone under that column stands
                            // this far above the mage — the storm looks for open sky
    // Every rock is its own explosion; full per-hit shake would be unplayable.
    bigTrauma: 0.5, smallTrauma: 0.22,
    color: 0xff5a1e,
    coreColor: 0xffd08a,
  },
  // The slow ultimate: a sun of cold blue fire the mage builds by hand over a
  // full five seconds, then throws. Nothing else in the book asks the player to
  // stand in a fight and *wait* — the charge is the cost the mana price only
  // half pays for. It aims itself (see pickMegaTarget) and steers in flight, so
  // the five seconds are spent surviving rather than lining a shot up.
  megablast: {
    id: 'megablast',
    name: 'Mega Blast',
    icon: '\u{1F535}',
    type: 'megablast',
    slot: 6,
    unlockedAtStart: false,
    damage: 180,            // a grunt dies to this well past wave 20
    manaCost: 90,           // ~half the well once CAST_MANA_SCALE applies
    cooldown: 10,           // starts at the boom, not at the start of the charge
    chargeTime: 5,          // the whole point: five seconds of gathering
    projectileSpeed: 24,
    projectileRadius: 0.8,
    aoeRadius: 7.5,         // the "multiple grunts" half of the promise
    lifeTime: 6,
    // Auto-aim. The lock is taken at the *boom*, not at the start of the charge:
    // five seconds is long enough for the arena to rearrange itself completely.
    autoAimRange: 60,
    // Target scoring — the pack beats the straggler, and a demon the mage is
    // already looking at beats one behind them.
    clusterWeight: 12,      // score per extra demon inside the blast radius
    facingWeight: 9,        // score for sitting on the crosshair, scaled by aim
    homingTurnRate: 3.2,    // rad/s the orb may bend toward its mark
    // Charge tells. The orb grows in the hands, the ground ring tightens, and
    // the last second rumbles so the boom is never a surprise.
    chargeTrauma: 0.5,      // trauma fed per second at full ramp (decay is 1.6/s)
    blastTrauma: 2.4,       // multiplier on the impact shake
    color: 0x2f7bff,
    coreColor: 0xbfe4ff,
  },
  // Wyrmlance — the twin-serpent cast. One press *throws* a heavy pair of
  // emerald bolts that braid around one another in a tight double helix as they
  // fly. It is not a beam and has no trigger to hold: it is a discrete, aimed,
  // launched thing with travel time, and the whole weapon is decided in the
  // instant the button goes down.
  //
  // It drills through every demon on the line without weakening — the tenth
  // takes what the first took — and it has no sideways reach at all. That second
  // clause is the one number to defend: the outermost thing the spell can touch
  // sits at sleeveRadius + a grunt's own girth = 1.17 m, which is measurably
  // NARROWER than the 1.35 m the grunts keep between each other (ENEMIES.grunt
  // .separationRadius). A dead-centre hit therefore *provably cannot* spill onto
  // the demon standing beside it. That inequality is what "zero area of effect"
  // means here, it is asserted in the tests, and no upgrade is allowed to touch
  // it — which is why sleeveRadius is the one radius radiusMult never scales.
  //
  // Two bands, and the pair is the readout. The braid is what you see; the axis
  // is what bites. A demon the axis runs through is in the core and every strand
  // sinks into it as its own separate hit — two fangs, two thuds, two markers a
  // frame apart — so a centred kill *sounds* different from a clipped one. A
  // demon the braid only brushes takes a single thin graze. Miss by more than a
  // body's width past that and it takes nothing whatsoever, at full price.
  // Nothing else in the book can spend a whole cast and deal literally zero;
  // that risk is what buys it the heaviest single chunk of damage in the book
  // outside the two ultimates.
  wyrmlance: {
    id: 'wyrmlance',
    name: 'Wyrmlance',
    icon: '\u{1F9EC}',        // the double helix itself
    type: 'helix',
    slot: 7,
    unlockedAtStart: false,

    damage: 52,               // PER STRAND. A centred pair lands 104 in one press.
    strandCount: 2,           // the pair *is* the spell
    strandDamageMult: 0.78,   // each blade thins as one is added to the shear

    // 17 effective (CAST_MANA_SCALE halves it): five throws to a full well, and
    // 96/17 = 5.6 damage a point, which sits deliberately between Fireball's 5.0
    // and Lightning's 6.7. Careful with this number: once the spell stopped
    // being channelled its Auto-Weapon heft became the raw cost, and the reel's
    // ordering test wants it strictly between Lightning's 32.4 and Mega Blast's
    // 90, with half of it above Frost Nova's 30 and below Fireball's 15.
    manaCost: 34,
    cooldown: 0.85,           // 113 dps on a centred target; a deliberate rhythm

    boltSpeed: 50,            // 0.9 s to cross the arena — fast, but you must lead
    range: 45,                // reaches the far wall. No card ever extends it.
    lifeTime: 1.2,            // backstop only; the full run takes 0.9 s

    // The pair is a *rod*, not a point — this is how much of the braid is in
    // the air behind the head at once. At 50 m/s a 7 m rod persists for 0.14 s,
    // about eight frames, which is what stops the throw reading as a stub. It
    // costs nothing in damage terms: a demon inside the rod is already in the
    // `struck` set from the frame the head reached them.
    braidLength: 7,
    // Metres over which the two strands wind out of the palms and onto the
    // axis. Purely visual: the damage axis is the crosshair ray, which runs
    // near the mage's eyes rather than their hands, and this is what hides the
    // gap. Nothing is exempt from damage inside it.
    openDistance: 2.2,

    // The two damage bands. Resolved against the axis, never against the drawn
    // strands — see the geometry note in helixBolt.js for why an emergent
    // strand-hit would be phase-dependent and therefore unlearnable.
    //
    // The scissor is what widens them. A rigid corkscrew only ever occupies one
    // radius, so everything outside it honestly deserved a token graze. Blades
    // that swing open and shut sweep every radius from the axis out to their
    // full span, at every angle, as the shear rotates past — so the whole
    // envelope is genuinely cut, and the outer band deals a real single-blade
    // hit rather than a third of one.
    coreRadius: 0.50,
    coreGirthFrac: 0.25,      // 0.50 + 0.55*0.25 = 0.6375 m: "if the line runs
                              // through the body, every blade lands"
    // The shear's full reach. NEVER scaled by any card. 0.86 + 0.55 = 1.41 m,
    // which is a deliberate widening past the 1.35 m the grunts keep between
    // each other: a dead-centre hit can now clip the shoulder of the demon
    // beside it. That is the "covers more space" half of the brief, and it is
    // the one place this spell reaches sideways at all. It still cannot touch
    // anything standing two demons out.
    sleeveRadius: 0.86,

    // The shear as drawn. `coilRadius` is now the blades' MAXIMUM half-separation
    // rather than a fixed orbit: the scissor term below swings them from fully
    // crossed (both on the axis) out to this and back. The drawn envelope
    // (0.62 + 0.18*1.22 = 0.84 m) stays inside sleeveRadius, so the shear can
    // never look wider than it cuts.
    coilRadius: 0.62,
    strandRadius: 0.18,
    // THE SCISSOR. Radians of open-and-shut per metre of rod: the blades cross
    // every time this term passes through a multiple of PI, so a 7 m rod shows
    // 7 * 1.35 / PI = 3 crossings at once. Crossing is where the two rays pass
    // through each other and the cut happens; between crossings they bow out to
    // the full coilRadius on opposite sides.
    scissorRate: 1.35,
    scissorSpin: 5.5,         // rad/s the shear also opens and shuts in TIME, so
                              // a bolt hanging in the air still works its blades
    // Seconds between one blade's cut and the next on the SAME demon. The rays
    // fly together and cross, but they do not land together: each one bites as
    // it comes round, so a demon caught in the shear is cut, then cut again,
    // rather than taking one lump twice the size. Landing them on the same
    // frame is what makes a two-bladed weapon read as firing two shots at once.
    //
    // Authored, not derived. Half a scissor period is PI / (scissorRate x
    // boltSpeed) = 47 ms, which is close enough to the eye's fusion threshold
    // that the two cuts smear back into one. 80 ms reads as unmistakably two
    // and is still far inside the 850 ms cast rhythm, so it never feels like a
    // second cast.
    bladeInterval: 0.08,
    // REVOLUTIONS per metre — note the unit; the old channel's constant was
    // radians and the two are a silent 6.28x apart. A turn every 2.86 m puts
    // ~2.4 turns on the rod at once, and subtends about 47 px at the far wall;
    // tighten the pitch much past this and the spiral is mush at range however
    // "fast-oscillating" the brief says. The floor underneath it is
    // coilRadius x twist(rad) = 0.75, which must stay well above 0.4 or the
    // camera-facing ribbon collapses when the bolt flies away from you.
    twistTurns: 0.35,
    twistSpin: 8,             // rad/s of roll. The phase is rod-local (see
                              // effects.js), so this is the only rotation the eye
                              // sees and it cannot alias against the frame clock.

    castTrauma: 0.26,
    fovKick: 3.4,
    wallTrauma: 0.05,
    trailStep: 0.9,           // metres of travel per trail mote — distance-based,
                              // so the braid's density is the same at 30 and 144 fps
    color: 0x2fe08a,
    coreColor: 0xdcffe9,
  },
  // Demon Form — the one thing in this book you may do ONCE. The mage stops
  // casting at the demons and becomes one: the robe goes out, a black-hided
  // thing with burning eyes stands where the wizard was, and for as long as it
  // holds, every other weapon in the book is sealed. There is no fireball, no
  // beam, no staff — there is one attack, and it is the souls the demon tears
  // off its own hands and throws, which hunt down whatever is still breathing.
  //
  // Three clauses, and each one is doing work:
  //
  //   ONE-TIME. Not a cooldown, not a rare drop — a run gets a single descent,
  //     and once it is spent the slot is a scar for the rest of the run. That
  //     is what makes the *timing* the whole skill of the spell. `oncePerRun`
  //     is the flag, `spent` on the run state is the scar, and both the Auto
  //     Weapon reel and GODMODE are taught to respect it (see reelExcluded).
  //
  //   IT EATS THE WELL. 90 after CAST_MANA_SCALE — nine tenths of a starting
  //     pool, half again what a Meteor Storm costs and the most expensive
  //     single press in the game. It does not overdraw: unlike the storm this
  //     cannot be cast on credit, because a descent you could not pay for would
  //     be the obvious move in every losing run rather than a decision.
  //
  //   IT REPLACES THE BOOK. The souls are free — the mage has already paid
  //     everything they had — and they are the only thing the cast button and
  //     the melee bind do while the form holds. See DemonForm and Soul.
  demonform: {
    id: 'demonform',
    name: 'Demon Form',
    icon: '\u{1F479}',        // the ogre mask: a black demon's face, not a devil
    type: 'demonform',
    slot: 8,
    unlockedAtStart: false,
    oncePerRun: true,         // the whole identity — see reelExcluded / `spent`

    manaCost: 180,            // 90 effective: nine tenths of a starting well
    cooldown: 0,              // there is no second cast to recover for
    duration: 16,             // seconds of being the demon

    // ---------- the souls ----------
    // Per soul, and two leave the claws per press: 44 a volley on a 0.3 s
    // rhythm is ~146 dps against anything it can reach, which sits just above
    // Lightning's 120 and below what a landed Wyrmlance pair does. Held for the
    // full sixteen seconds and never wasting a volley, the descent is worth
    // about two and a half thousand damage — three Meteor Storms, for the price
    // of one and a half, once.
    damage: 22,
    soulCount: 2,             // "souls", plural: one press throws a pair
    soulInterval: 0.3,        // the demon's own cast rhythm (its cooldown)
    soulSpeed: 26,            // slower than a fireball — you watch them hunt
    soulTurnRate: 6,          // rad/s of chase. High, but still a turn, not a snap
    soulRadius: 0.28,
    soulLife: 3.5,            // ~90 m of hunting before a soul comes apart
    soulSeek: 40,             // how far a fresh soul will look for a mark
    soulSpread: 0.5,          // radians the pair fans out of the claws by
    // A soul leaves sideways and *then* turns onto its mark, so the pair reads
    // as two things hunting rather than one shotgun blast. This is how much of
    // its own launch direction it keeps before the chase takes over.
    soulLaunchHold: 0.12,     // seconds
    // Souls are spirits and stone is not their problem: they pass through the
    // arena's geometry and are only ever stopped by a body or by their own
    // lifetime. That is a deliberate power — it is what makes them read as
    // hunting rather than as fireballs with a steer — and it is bounded by
    // `soulLife` and by the form's own clock.

    castTrauma: 0.85,
    color: 0xb9c6ff,          // wan periwinkle: nothing else in the book owns it
    coreColor: 0xf2f5ff,
    // What the mage wears while it holds, and the palette is the whole point:
    // this is a BLACK SOUL, not a devil. The arena is lit orange and every demon
    // standing in it is red-brown with a hot rim — so the one thing the player
    // must never mistake their own body for is another imp. The shroud is
    // near-black and its edge light is COLD, the same wan periwinkle as the
    // souls it throws, which is what ties the body to its weapon and separates
    // it from everything else on screen. The only warm thing anywhere on it is
    // two pinpricks of ember in the hood, and those are the rage.
    bodyColor: 0x06050c,      // the shroud: black, with the faintest cold cast
    rimColor: 0xa9b6dc,       // the edge that makes a black silhouette readable.
                              // Cold moonlight, not blue: saturate this and the
                              // shroud stops being black and becomes a blue robe.
    eyeColor: 0xff3a1e,       // two coals in an empty hood — the only heat on it
    hoverHeight: 0.3,         // metres it drifts clear of the stone. It does not
                              // walk: there are no legs down there to walk on.
    hoverBob: 0.07,           // and it never holds still, because it is furious
  },
  // The mage's last resort. No mana, no ammo, no aiming — a wide, cheap sweep
  // of the staff that mirrors the grunt claw (short windup, one arc, a beat of
  // recovery). Deliberately feeble: it keeps a dry run alive, it never wins one.
  staff: {
    id: 'staff',
    name: 'Staff Strike',
    icon: '\u{1FA84}',
    type: 'melee',
    slot: 4,
    unlockedAtStart: true,
    damage: 14,
    manaCost: 0,          // the whole point — infinite
    cooldown: 0.5,
    windup: 0.11,         // damage lands mid-sweep, not on the button
    swingTime: 0.34,      // arm animation length
    range: 2.7,           // horizontal reach, measured like the grunt's claw
    arc: 2.0,             // radians of the sweep cone (~115 deg), centred on aim
    verticalReach: 1.2,   // a demon a real ledge below/above is out of reach
    color: 0xc9a6ff,
    coreColor: 0xf0e4ff,
  },
  // Onikiri, the demon-cutter. A katana left standing in the cathedral floor,
  // claimed by walking to it through the wave and carried on a clock. It shares
  // the staff's slot rather than taking one of its own — only one thing is ever
  // in the mage's hand — and while its binding holds it simply *is* the melee
  // weapon, on the same bind, at four times the bite. No upgrade card touches
  // it and it never survives into the next wave, so the mage's floor stays the
  // staff and a good run is never handed a permanent sword.
  katana: {
    id: 'katana',
    name: 'Onikiri',
    icon: '\u{1F5E1}\uFE0F',
    type: 'melee',
    slot: 4,              // the staff's slot: the blade replaces it, never joins it
    unlockedAtStart: false,
    damage: 52,
    manaCost: 0,
    cooldown: 0.26,       // roughly twice the staff's rhythm
    windup: 0.07,
    swingTime: 0.24,
    range: 3.5,
    arc: 1.55,            // ~89 deg: a cut that has to be aimed, not the staff's broom
    verticalReach: 1.4,
    // The binding. It starts short, every demon the steel fells feeds it, and
    // the ceiling means a perfect wave still ends with the blade going out.
    bindTime: 18,
    killBind: 1.2,
    maxBindTime: 26,
    warnTime: 5,          // the slot starts counting down out loud here
    // When a blade is offered at all (rolled once per wave, in main.js).
    minWave: 3,
    waveChance: 0.45,
    minWaveGap: 2,        // never two waves running
    minSpawnDist: 16,     // metres from the mage: claiming it is a trek
    color: 0xffe0c0,
    coreColor: 0xfff6ec,
    edgeColor: 0xff4a3a,  // the crimson the hamon throws on a cut
  },
};

// ---------- Auto Weapon ----------
// The reel. With it on, the mage stops choosing a slot and the book chooses for
// them: every shot is drawn afresh from whatever is unlocked, off cooldown, and
// payable, weighted hard toward the heaviest thing they own. Melee is never in
// the draw — the staff and Onikiri live on their own bind, and the dry-pool
// handover already covers the case where nothing else can be paid for.
export const AUTO = {
  // The floor between one auto shot and the next. A weapon's own cooldown is
  // what paces a mage who stays on one slot; rotating weapons steps around
  // every one of them at once, and without this the reel empties a full well in
  // three frames. Deliberately just under Fireball's own 0.5 s recovery, so a
  // mage who only owns Fireball is paced by the spell rather than by the mode.
  shotDelay: 0.45,
  // One "shot" of a held channel. A beam has no cast rhythm to count, so the
  // reel gives it a burst instead: long enough to read as its own turn, short
  // enough that Lightning doesn't quietly become the whole mode.
  channelBurst: 0.9,
  // How hard the draw leans on the heavy end. 1 would be strictly proportional
  // to price; above that the big spells crowd the small ones out of the hat
  // whenever they are affordable at all.
  heftPower: 1.8,
  // The weapon that just fired is not forbidden, only heavily out-weighted, so
  // "a different weapon every shot" is the rule and a repeat is what happens
  // when nothing else is ready.
  repeatPenalty: 0.15,
  // A full well spends like one. Above this share of the pool the reel stops
  // considering anything below `splurgeBand` of the heaviest weapon it could
  // actually pay for — this is what makes "enough mana" mean "the toughest
  // thing you own comes out".
  splurgeFrac: 0.7,
  splurgeBand: 0.5,
  // Headroom a draw has to leave behind, as a share of the cast's own price: a
  // storm must leave a real cushion, a fireball barely any. Scaled to the cast
  // rather than flat against the pool on purpose — a flat floor big enough to
  // matter for a storm would sit above the emergency trickle's ceiling
  // (PLAYER.manaReserve) and stall the reel outright the first time a run went
  // dry. The reel also never casts on credit, however deep the overdraft goes:
  // spending the well into arcane debt is the player's call, not the mode's.
  // Neither rule touches the trigger — they gate the draw, not the cast.
  costHeadroom: 0.25,
};

// How *heavy* a weapon reads to the reel. Every spell in this book states its
// own weight in the one unit they all share — what a cast costs — and the
// damage tracks the price by design: nothing here asks 120 mana without being
// the biggest thing in the book. A channelled spell is priced per second, so
// one shot of it is `channelBurst` seconds of channel.
//
// Measured off the *authored* price, never the upgraded one. A mage who takes a
// Meteor Storm discount has made the storm cheaper, not smaller, and the reel
// should still treat it as the heaviest thing they own.
export function autoHeft(id) {
  const base = SPELLS[id];
  if (!base || reelExcluded(base)) return 0;
  return isChannelled(base.type) ? base.manaCost * AUTO.channelBurst : base.manaCost;
}

// What the reel is forbidden from ever putting in the mage's hand. Two rules,
// stated once here rather than at each call site:
//
//   MELEE — the staff and Onikiri live on their own bind, and the dry-pool
//     handover already covers the case where nothing else can be paid for.
//   ONCE PER RUN — a spell a run may cast exactly once is the player's to
//     spend, at a moment they chose. A reel that rolled the descent on its own
//     initiative, at whatever the pool happened to be, would take the only
//     decision the spell is made of away from them.
export function reelExcluded(spell) {
  return spell.type === 'melee' || !!spell.oncePerRun;
}

// Every weapon the reel is allowed to draw, heaviest first.
export function autoDrawable() {
  return Object.values(SPELLS)
    .filter((s) => !reelExcluded(s))
    .map((s) => s.id)
    .sort((a, b) => autoHeft(b) - autoHeft(a));
}

// Fresh runtime modifier state for one run.
export function createSpellState() {
  const state = {};
  for (const id of Object.keys(SPELLS)) {
    state[id] = {
      unlocked: SPELLS[id].unlockedAtStart,
      // Cast, and therefore gone for the rest of this run. Only ever set on a
      // `oncePerRun` spell, and cleared here with everything else — the scar
      // belongs to the run, never to the mage.
      spent: false,
      level: 0,
      damageMult: 1,
      manaCostMult: 1,
      radiusMult: 1,
      speedMult: 1,
      cooldownMult: 1,
      extraProjectiles: 0,
      extraChains: 0,
      extraMeteors: 0,
      slowFactorMult: 1,
      chargeTimeMult: 1,
      durationMult: 1,
      // synergy flags (set by upgrades)
      ignite: false,
      detonation: false,
      siphon: false,
      battery: false,
      tempest: false,
      shatter: false,
    };
  }
  return state;
}

// Effective, upgrade-adjusted stats for a spell.
export function effectiveStats(spellId, spellState) {
  const base = SPELLS[spellId];
  const mod = spellState[spellId];
  const stats = {
    ...base,
    damage: base.damage * mod.damageMult,
    // a free spell stays free: the floor only applies to spells that cost at all
    manaCost: base.manaCost === 0
      ? 0
      : Math.max(MANA_COST_FLOOR, Math.round(base.manaCost * mod.manaCostMult * CAST_MANA_SCALE)),
    cooldown: base.cooldown * mod.cooldownMult,
  };
  // Pool level below which the spell counts as unaffordable and the staff takes
  // over. One cast for everything discrete; see the beam branch for why a beam
  // needs more than one tick's worth.
  stats.castThreshold = stats.manaCost;
  if (base.type === 'projectile') {
    stats.projectileSpeed = base.projectileSpeed * mod.speedMult;
    stats.aoeRadius = base.aoeRadius * mod.radiusMult;
    stats.projectileCount = base.projectileCount + mod.extraProjectiles;
    if (stats.projectileCount > 1) stats.damage *= base.twinDamageMult;
  }
  if (isChannelled(base.type)) {
    // A channelled spell is *priced* per second and *spends* per tick. The flat
    // mana floor that keeps discrete casts honest would be absurd 20 times a
    // second, so these skip it and stay fractional.
    stats.tickInterval = stats.cooldown;
    stats.manaPerSecond = base.manaCost * mod.manaCostMult * CAST_MANA_SCALE;
    stats.manaCost = stats.manaPerSecond * stats.tickInterval;
    // A third of a second of fire: below that it would sputter one tick at a
    // time, which reads as a bug. It hands over to the staff instead.
    stats.castThreshold = stats.manaPerSecond / 3;
  }
  if (base.type === 'beam') {
    stats.chains = base.chains + mod.extraChains;
    // The leash is the weapon's identity, so radius upgrades widen the arc
    // splash rather than letting Lightning reach across the arena again.
    stats.splashRadius = base.splashRadius * mod.radiusMult;
    stats.chainRadius = base.chainRadius * mod.radiusMult;
    stats.tempestDamage = base.tempestDamage * mod.damageMult;
  }
  if (base.type === 'helix') {
    stats.boltSpeed = base.boltSpeed * mod.speedMult;
    // Widening Coil converts sleeve into core: the full-damage band and the
    // drawn braid grow together, and the corridor does not move a centimetre.
    // Capping the core at the sleeve is what stops a stacked run from inverting
    // the two bands.
    // Both radii are capped at the sleeve, and the drawn one is capped a strand's
    // thickness inside it — so however many Widening Coils a run stacks, the
    // braid is never painted outside the volume that actually deals damage. The
    // card caps at 2 stacks, so this only bites in theory; it is the invariant
    // the tests assert, and it should hold structurally rather than by luck.
    stats.coilRadius = Math.min(base.coilRadius * mod.radiusMult,
                                base.sleeveRadius - base.strandRadius * STRAND_WIDTH_PEAK);
    stats.coreRadius = Math.min(base.coreRadius * mod.radiusMult, base.sleeveRadius);
    stats.sleeveRadius = base.sleeveRadius; // never scaled — this IS "zero AoE"
    stats.strandCount = base.strandCount + mod.extraProjectiles;
    // Every extra fang thins all of them, so a third serpent is a real gain and
    // not a free 50%.
    stats.damage *= Math.pow(base.strandDamageMult, mod.extraProjectiles);
    stats.coreDamage = stats.damage * stats.strandCount;
    // One blade's worth. The shear sweeps every radius out to its full span as
    // it opens and shuts, so a demon anywhere inside the envelope is genuinely
    // cut once — not brushed. It can never beat being caught between both
    // blades, because that is exactly `strandCount` of this number.
    stats.sweepDamage = stats.damage;
    // The one scalar the FX reads, so "powered up" is a single dial: the braid
    // widens, thickens and brightens off the same card that raises the damage.
    stats.power01 = Math.min(1, Math.max(0, (mod.damageMult - 1) / 1.5));
  }
  if (base.type === 'melee') {
    stats.range = base.range * mod.radiusMult;
  }
  if (base.type === 'meteor') {
    // the circle and the rocks in it grow together: a wider storm with the same
    // blast size would spread the same damage thinner, which is a trap upgrade
    stats.stormRadius = base.stormRadius * mod.radiusMult;
    stats.bigAoe = base.bigAoe * mod.radiusMult;
    stats.smallAoe = base.smallAoe * mod.radiusMult;
    stats.meteorCount = base.meteorCount + mod.extraMeteors;
  }
  if (base.type === 'megablast') {
    stats.projectileSpeed = base.projectileSpeed * mod.speedMult;
    stats.aoeRadius = base.aoeRadius * mod.radiusMult;
    // A charge that could be shortened without limit would stop being the
    // spell's identity, so discounts converge on a floor instead of vanishing.
    stats.chargeTime = Math.max(MIN_CHARGE_TIME, base.chargeTime * mod.chargeTimeMult);
  }
  if (base.type === 'demonform') {
    // `damage` is already the soul's bite, scaled by damageMult above — one
    // card raises every soul the descent will ever throw.
    stats.duration = base.duration * mod.durationMult;
    stats.soulCount = base.soulCount + mod.extraProjectiles;
    // The volley rhythm is this spell's cooldown in every sense but the name:
    // `cooldown` is 0 because there is no second cast, so recovery cards have
    // to land here or they would land on nothing at all.
    stats.soulInterval = base.soulInterval * mod.cooldownMult;
    stats.soulSpeed = base.soulSpeed * mod.speedMult;
  }
  if (base.type === 'nova') {
    stats.novaRadius = base.novaRadius * mod.radiusMult;
    stats.slowFactor = Math.max(base.slowFactorFloor, base.slowFactor * mod.slowFactorMult);
    stats.slowDuration = base.slowDuration;
  }
  return stats;
}

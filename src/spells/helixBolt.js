// Wyrmlance's projectile: a heavy PAIR of bolts braided around one axis.
//
// Deliberately not a `Projectile`. That class stops at the first thing it hits
// and detonates a blast radius — the exact opposite weapon. This one passes
// through everything on its line, weakens for nothing, and never spreads
// sideways at all.
//
// THE BRAID IS DRAWN; THE AXIS BITES. It is tempting to give each rendered
// strand its own hitbox and let "both fangs land on a centred demon" fall out
// of the geometry. It does not work. A strand only reaches a given azimuth once
// per turn, so whether a particular demon is swept by one strand or two depends
// on the sub-metre phase the braid happens to be at when it arrives — two
// identical shots would deal different damage for reasons the player cannot
// see. Tighten the twist until both strands always sweep every azimuth in range
// and the distinction collapses to all-or-nothing instead. Either way the
// gradient is a fiction. So damage is resolved against the axis in two bands,
// and the pair is made real where it can be made *reliable*: a core hit spends
// one separate `takeDamage` per strand, so the demon is bitten twice, flashes
// twice and thuds twice, every single time.
//
// The rod, not the point. The pair occupies `braidLength` metres behind its
// head. That is what makes it read as a thrown thing rather than a dot, and it
// is also the anti-tunnelling margin: the swept band each frame is the rod or
// the frame's travel, whichever is longer, so nothing slips between two frames
// however fast the bolt flies or however badly the frame hitches.
export class HelixBolt {
  constructor(game, stats, origin, dir, maxRange, hitStone, muzzles) {
    this.game = game;
    this.origin = origin.clone();
    this.dir = dir.clone();
    this.maxRange = maxRange;
    this.hitStone = hitStone;   // did the run end on a wall, or just run out?
    this.speed = stats.boltSpeed;
    this.lifeTime = stats.lifeTime;
    this.head = 0;
    this.t = 0;
    this.alive = true;

    this.strandCount = stats.strandCount;
    this.strandDamage = stats.damage;      // per fang
    this.sweepDamage = stats.sweepDamage;
    this.coreRadius = stats.coreRadius;
    this.coreGirthFrac = stats.coreGirthFrac;
    this.sleeveRadius = stats.sleeveRadius;
    this.braidLength = stats.braidLength;
    this.wallTrauma = stats.wallTrauma;

    // One allocation for the bolt's whole life. Every demon it has already
    // bitten lives here, so a body sitting inside the rod for three frames is
    // struck once, not three times.
    this.struck = new Set();
    // Cuts still owed. A demon caught in the shear takes one blade now and the
    // rest on a clock — see _scan. Entries are { e, t, dmg }, at most one per
    // demon per extra blade, allocated on a hit and never on a quiet frame.
    this.bladeInterval = stats.bladeInterval;
    this.pending = [];
    this.spent = false;        // the shear has finished flying; cuts may remain

    this.fx = game.fx.helixStart(stats, muzzles);
  }

  update(dt) {
    if (!this.alive) return;
    this._advanceCuts(dt);
    // The shear can finish its run with blades still due. It stays alive, and
    // invisible, until every cut it promised has landed — otherwise the last
    // demon on the line would be cut once and the second blade would vanish
    // with the bolt.
    if (this.spent) { if (this.pending.length === 0) this._finish(); return; }

    this.t += dt;
    if (this.t >= this.lifeTime) { this._expire(false); return; }

    const head0 = this.head;
    this.head = Math.min(this.maxRange, this.head + this.speed * dt);
    // The band swept this frame: the rod, or the distance travelled, whichever
    // covers more. Without the max() a fast bolt on a slow frame would step
    // clean over a demon standing between two rod positions.
    const tail = this.head - Math.max(this.braidLength, this.head - head0);

    this._scan(tail);
    this.game.fx.helixUpdate(this.fx, this.origin, this.dir, this.head, tail, this.t, dt, this.game.camera);

    if (this.head >= this.maxRange) this._expire(this.hitStone);
  }

  // One sweep of the rod. Walks every live demon once, sorts it into the core
  // band, the sleeve, or neither, purely by perpendicular distance from the
  // axis. No sqrt, no allocation, no line-of-sight test — the run was already
  // bounded by stone at spawn, so everything inside `maxRange` is clear air.
  _scan(tail) {
    const enemies = this.game.enemies;
    const ox = this.origin.x, oy = this.origin.y, oz = this.origin.z;
    const dx = this.dir.x, dy = this.dir.y, dz = this.dir.z;

    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (!e.alive || this.struck.has(e)) continue;

      // Enemy centre, inline. `e.center` builds a fresh Vector3 on every read,
      // and this runs for every demon on every frame of every bolt in flight.
      const cx = e.pos.x;
      const cy = e.pos.y + e.cfg.height * 0.55;
      const cz = e.pos.z;
      const vx = cx - ox, vy = cy - oy, vz = cz - oz;
      const along = vx * dx + vy * dy + vz * dz;
      const r = e.cfg.radius;

      if (along + r < tail) continue;       // the rod has already gone past them
      if (along - r > this.head) continue;  // the rod has not reached them yet
      if (along < -r) continue;             // behind the mage: the line runs one way

      const perp2 = vx * vx + vy * vy + vz * vz - along * along;
      const outer = this.sleeveRadius + r;
      if (perp2 > outer * outer) continue;  // outside both bands — untouched

      const coreLim = this.coreRadius + r * this.coreGirthFrac;
      const core = perp2 <= coreLim * coreLim;

      // Marked before it is damaged, so a demon this bolt kills still counts as
      // already bitten and can never be re-entered by a later frame.
      this.struck.add(e);

      if (core) {
        // Caught in the shear. The FIRST blade bites now; every other one is
        // queued a beat behind it. The rays fly together, but they arrive one
        // after another — landing them all on this frame is exactly what made
        // the weapon read as firing two shots at once.
        this._cut(e, this.strandDamage, true);
        for (let b = 1; b < this.strandCount; b++) {
          this.pending.push({ e, t: this.bladeInterval * b, dmg: this.strandDamage });
        }
      } else {
        // Out in the shear's swing: one blade reaches it, for a full blade's
        // worth. The scissor sweeps every radius, so this is a real cut.
        this._cut(e, this.sweepDamage, false);
      }
    }
  }

  // One blade landing on one demon: the damage, the flare, the marker and the
  // thud, together, as a single event. Every cut this weapon deals goes through
  // here, so a queued blade is indistinguishable from an immediate one.
  _cut(e, dmg, core) {
    if (!e.alive) return;
    // silent: the bolt plays its own voice rather than the generic hit sting
    e.takeDamage(dmg, this.origin, 'wyrmlance', true);
    this.game.hud.hitmarker(!e.alive);
    this.game.audio.play(core ? 'wyrmBite' : 'wyrmGraze');
    this.game.fx.helixPierce(this.fx, e.pos.x, e.pos.y + e.cfg.height * 0.55, e.pos.z, core);
  }

  // Land any blade whose beat has come. Runs even after the shear itself is
  // spent, and skips a demon that the previous blade already killed.
  _advanceCuts(dt) {
    if (this.pending.length === 0) return;
    let w = 0;
    for (let i = 0; i < this.pending.length; i++) {
      const c = this.pending[i];
      c.t -= dt;
      if (c.t > 0) { this.pending[w++] = c; continue; }
      this._cut(c.e, c.dmg, true);
    }
    this.pending.length = w;
  }

  // The run ends: the shear stops flying and its visual is torn down. Nothing
  // is damaged here — zero area of effect includes the wall it earths on. The
  // entity itself lingers, invisible, for as long as it still owes cuts.
  _expire(onStone) {
    if (this.spent) return;
    this.spent = true;
    if (onStone) {
      const g = this.game;
      g.fx.helixScorch(this.origin, this.dir, this.head, this.fx);
      g.audio.play('wyrmWall');
      g.cameraRig.addTrauma(this.wallTrauma);
    }
    this._stopFx();
    if (this.pending.length === 0) this._finish();
  }

  _finish() {
    this.alive = false;
    this.pending.length = 0;
    this._stopFx();
  }

  _stopFx() {
    if (!this.fx) return;
    this.game.fx.helixStop(this.fx);
    this.fx = null;
  }

  // Idempotent, and called by the run-reset teardown on anything still in the
  // air: a bolt torn down mid-flight forfeits the cuts it had not yet landed.
  dispose() {
    this.spent = true;
    this._finish();
  }
}

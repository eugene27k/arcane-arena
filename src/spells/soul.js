import * as THREE from 'three';
import { segmentHitsSphere, randRange } from '../core/mathUtils.js';
import { makeRadialGlowTexture } from '../fx/textures.js';

// Every soul in the air is the same soul, visually — same size, same two
// colours — so the geometry and both materials are built once for the whole
// game and shared. A dozen of these are alive at a time during a descent, and a
// fresh SphereGeometry plus two materials per soul means a dozen buffer uploads
// and a dozen shader-state changes a second, plus the disposal churn behind it.
// Shared, a soul costs one draw call and nothing else. Nothing here is ever
// disposed: they outlive every individual soul on purpose.
let shared = null;
function soulAssets(color, coreColor) {
  if (!shared) {
    shared = {
      geo: new THREE.SphereGeometry(1, 8, 6),   // unit sphere, scaled per soul
      core: new THREE.MeshBasicMaterial({ color: coreColor }),
      halo: new THREE.SpriteMaterial({
        map: makeRadialGlowTexture('rgba(235,240,255,1)', 'rgba(120,150,255,0)'),
        blending: THREE.AdditiveBlending, depthWrite: false,
        transparent: true, color, opacity: 0.7,
      }),
    };
  }
  return shared;
}

// A flying soul: the only attack the mage has while Demon Form holds.
//
// Deliberately not a `Projectile`, for three reasons, and each of them is the
// difference between "a fireball that steers" and "a thing that hunts you":
//
//   IT PASSES THROUGH STONE. Projectile raycasts the world every frame and
//     detonates on the first wall. A soul is not a thrown object, it is a dead
//     thing looking for a living one, and the pillar between them is not its
//     problem. This is also what makes the chase legible: a homer that dies on
//     the first column it clips while turning would read as broken, not as
//     guided, and the arena is full of columns.
//
//   IT RE-MARKS. Projectile's guidance releases the orb when its target dies
//     and lets it sail on. A soul whose demon is killed under it — by another
//     soul, a moment earlier — turns and looks for the next one. Without that,
//     a volley thrown at a nearly-dead grunt is a volley wasted, and the whole
//     back half of a descent is spent watching souls fly into the dark.
//
//   IT HAS NO BLAST. One soul, one body, full damage. The pair thrown per press
//     is the spread; there is no radius to stand outside of.
//
// It costs no light-pool slot (see the sprite below). Two souls every 0.3 s for
// three and a half seconds of life is two dozen of them in the air at once, and
// the rig has four slots for the whole game — a soul that took one would evict
// the portals, the beam and every other soul in turn, strobing the arena.
export class Soul {
  constructor(game, opts) {
    this.game = game;
    this.pos = opts.pos.clone();
    this.vel = opts.dir.clone().multiplyScalar(opts.speed);
    this.speed = opts.speed;
    this.damage = opts.damage;
    this.radius = opts.radius;
    this.turnRate = opts.turnRate;
    this.life = opts.life;
    this.seek = opts.seek;
    this.target = opts.target ?? null;
    // The launch flare: for this long the soul keeps the direction it was
    // thrown in and only *then* bends onto its mark, so a pair leaving the
    // claws reads as two things fanning out and turning rather than as one
    // shotgun blast that happens to curve.
    this.hold = opts.hold ?? 0;
    this.alive = true;
    this._t = 0;
    this._trailAcc = 0;

    const art = soulAssets(opts.color, opts.coreColor);
    this.mesh = new THREE.Mesh(art.geo, art.core);
    this.mesh.scale.setScalar(this.radius);
    this.mesh.position.copy(this.pos);
    // The halo is a sprite rather than a point light, and it is what makes a
    // soul visible across the hall for the cost of one quad. Kept deliberately
    // tight: a dozen of these are in the air at once and every one of them is
    // additive under a bloom pass, so a halo sized to look good alone turns the
    // middle of a descent into a white screen.
    this.halo = new THREE.Sprite(art.halo);
    this.halo.scale.setScalar(3.2);   // in the mesh's own (radius-scaled) space
    this.mesh.add(this.halo);
    game.scene.add(this.mesh);
  }

  update(dt) {
    if (!this.alive) return;
    this._t += dt;
    this.life -= dt;
    if (this.life <= 0) { this._fade(); return; }

    // A mark that died, was disposed with the wave, or fell into the abyss is
    // no longer a mark. Re-looking every frame (rather than once, at spawn) is
    // what stops a volley from being wasted on something already falling.
    if (!this.target?.alive) this.target = this._nearest();
    if (this.target && this._t >= this.hold) this._chase(dt);

    const from = this.pos.clone();
    const to = from.clone().addScaledVector(this.vel, dt);

    // Bodies only. There is no world raycast here on purpose — see the note at
    // the top of the file.
    let hit = null, hitT = Infinity;
    for (const e of this.game.enemies) {
      if (!e.alive) continue;
      const t = segmentHitsSphere(from, to, e.center, e.cfg.radius + this.radius);
      if (t >= 0 && t < hitT) { hitT = t; hit = e; }
    }
    if (hit) {
      this.pos.copy(from).lerp(to, hitT);
      this._strike(hit);
      return;
    }

    this.pos.copy(to);
    this.mesh.position.copy(this.pos);
    // The wisp behind it. Distance-stepped like the Wyrmlance trail is — a fixed
    // time step would thin the tail out at low frame rates and clot it at high
    // ones, and this thing spends its whole life turning. The step is wide
    // because a descent has a dozen of these hunting at once: a tail dense
    // enough to look right on one soul is six hundred motes a second across a
    // volley, and the particle system pays for every one of them every frame.
    this._trailAcc += this.speed * dt;
    while (this._trailAcc > 0.8) {
      this._trailAcc -= 0.8;
      this.game.fx.soulTrail(this.pos);
    }
  }

  // Bend the velocity toward the mark, capped at turnRate. Identical in spirit
  // to Projectile._steer — a steer, never a snap — but several times tighter,
  // because a soul is supposed to catch a strafing grunt and a Mega Blast is
  // supposed to be dodgeable.
  _chase(dt) {
    const desired = this.target.center.sub(this.pos);
    const len = desired.length();
    if (len < 1e-4) return;
    desired.divideScalar(len);
    const cur = this.vel.clone().divideScalar(this.speed);
    const angle = Math.acos(Math.min(1, Math.max(-1, cur.dot(desired))));
    const maxTurn = this.turnRate * dt;
    if (angle <= maxTurn) this.vel.copy(desired).multiplyScalar(this.speed);
    else this.vel.copy(cur.lerp(desired, maxTurn / angle).normalize().multiplyScalar(this.speed));
  }

  // The next thing worth hunting: nearest living demon inside the soul's own
  // seek range. Measured from the SOUL, not from the mage — by the time a mark
  // dies the soul is halfway across the hall, and sending it home to re-pick
  // from the wizard's shoulder would make it fly back through the fight.
  _nearest() {
    let best = null, bestD = this.seek * this.seek;
    for (const e of this.game.enemies) {
      if (!e.alive) continue;
      const d = e.center.distanceToSquared(this.pos);
      if (d < bestD) { bestD = d; best = e; }
    }
    return best;
  }

  _strike(enemy) {
    const game = this.game;
    enemy.takeDamage(this.damage, this.pos, 'soul');
    game.fx.soulStrike(this.pos, enemy.center);
    game.audio.play('soulHit');
    game.hud.hitmarker(!enemy.alive);
    this.dispose();
  }

  // Out of time rather than out of targets: the soul comes apart where it is.
  // Quiet — a dozen of them expiring across a wave would be a wall of noise,
  // and nothing the player did caused it.
  _fade() {
    this.game.fx.soulFade(this.pos);
    this.dispose();
  }

  // Nothing is disposed but the scene membership: the geometry and both
  // materials belong to every soul, and throwing one away would take the next
  // volley's with it (and make three recompile the shader on the way back).
  dispose() {
    if (!this.alive) return;
    this.alive = false;
    this.game.scene.remove(this.mesh);
  }
}

// Who a fresh volley goes after. Ranked rather than picked, so a pair of souls
// leaving the same claws can take *different* demons: piling both onto one
// grunt that dies to the first is the single most common way a homing volley
// wastes itself.
//
// The score is what the player is looking at, first and last. Souls ignore
// stone — so without a hard facing bias the volley would spend the descent
// hunting whatever happened to be nearest through a wall, and the mage would
// stop being the one aiming it.
export function rankSoulTargets(game, origin, aimDir, seek) {
  const to = new THREE.Vector3();
  const scored = [];
  for (const e of game.enemies) {
    if (!e.alive) continue;
    to.subVectors(e.center, origin);
    const dist = to.length();
    if (dist > seek || dist < 0.001) continue;
    const facing = to.divideScalar(dist).dot(aimDir);
    // facing^3 keeps its sign, so something directly behind the mage scores
    // genuinely negative rather than merely small — it is still eligible (the
    // souls will turn and go get it) but only once the front is clear.
    scored.push({ e, score: facing * facing * facing * 26 - dist * 0.25 });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.map((s) => s.e);
}

// The direction one soul of a volley leaves the claws in: fanned off the aim by
// index, with a little slop so no two descents throw the identical pair.
export function soulLaunchDir(aimDir, i, count, spread) {
  const off = count > 1 ? (i - (count - 1) / 2) / ((count - 1) / 2) : 0;
  const yaw = off * spread + randRange(-0.06, 0.06);
  const cos = Math.cos(yaw), sin = Math.sin(yaw);
  return new THREE.Vector3(
    aimDir.x * cos - aimDir.z * sin,
    aimDir.y + randRange(0.02, 0.16),   // thrown a touch upward: souls rise first
    aimDir.x * sin + aimDir.z * cos
  ).normalize();
}

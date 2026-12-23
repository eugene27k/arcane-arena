import * as THREE from 'three';
import { KIND } from './vfxShader.js';
import { Ribbons, forkedPath } from './ribbons.js';
import { createCrystalMaterial, iceField } from './crystal.js';
import { randRange } from '../core/mathUtils.js';
import { STRAND_WIDTH_PEAK } from '../config/spellConfig.js';

const SCARS = 9;   // how many marks on the floor are remembered at once

// One-shot visual effects: explosions, lightning, frost, falling rock.
//
// Almost all of it is quads in the particle system's one buffer (see
// vfxShader.js for what a quad can be) and strips in one more. The rest -
// the ice, the Wyrmlance's braid - are meshes with a lifetime, kept here.
export class Effects {
  constructor(scene, particles, lightPool, post = null) {
    this.scene = scene;
    this.particles = particles;
    this.lights = lightPool;
    // optional post stack: lets a detonation blow out the whole frame for an
    // instant, instead of the bloom only reacting to what it drew
    this.post = post;
    this.transients = []; // { obj, life, maxLife, update(t01) }
    this.arcs = [];       // lightning between two places, for an instant
    this.scars = [];      // what the last few blasts left on the floor
    this.beam = null;     // persistent: a held lightning beam
    this.helices = new Set(); // live Wyrmlance braids (more than one may fly)
    this.charge = null;   // persistent: the Mega Blast sun growing in the hands
    // (x, z, y) => height of the stone under there, or null. Set by the game.
    this.ground = null;
    this.ribbons = new Ribbons(scene);
    this.filamentTex = makeFilamentTexture();
    this.iceMat = createCrystalMaterial({ color: 0x5aa8e0, core: 0xe8f8ff, glow: 0.5, cut: 1.6 });
  }

  _addTransient(obj, life, update) {
    this.scene.add(obj);
    this.transients.push({ obj, life, maxLife: life, update });
  }

  update(dt) {
    let w = 0;
    for (let i = 0; i < this.transients.length; i++) {
      const tr = this.transients[i];
      tr.life -= dt;
      if (tr.life <= 0) { this._drop(tr.obj); continue; }
      tr.update?.(1 - tr.life / tr.maxLife);
      this.transients[w++] = tr;
    }
    this.transients.length = w;
    this._drawRibbons(dt);
  }

  // Shared art (the ice) is parked, not destroyed.
  _drop(obj) {
    this.scene.remove(obj);
    if (obj.userData.shared) return;
    obj.material?.dispose();
    obj.geometry?.dispose();
  }

  clear() {
    this.beamStop();
    for (const h of Array.from(this.helices)) this.helixStop(h);
    this.chargeStop();
    for (const tr of this.transients) this._drop(tr.obj);
    this.transients.length = 0;
    this.arcs.length = 0;
    this.scars.length = 0;   // the quads themselves go with the particle system
    this.ribbons.begin();
    this.ribbons.end();
  }

  // One of everything in here that is not a quad, for the warm-up at boot.
  warmUp(at) {
    this._arc(at, _w.copy(at).setY(at.y + 1));
    this._ice(at, 1);
    this.update(0);
  }

  // The stone under a point, if it is near enough to matter.
  _floor(pos, reach) {
    const y = this.ground?.(pos.x, pos.z, pos.y - 0.2);
    return y === null || y === undefined || pos.y - y > reach ? null : new THREE.Vector3(pos.x, y, pos.z);
  }

  // Something burnt or frozen into the floor. It lasts, so only the last few
  // are kept: the oldest is hurried out as a new one arrives.
  _scar(kind, at, opts) {
    const m = this.particles.mark(kind, { pos: at, turn: randRange(0, 6.28), ...opts });
    this.scars.push(m);
    if (this.scars.length > SCARS) {
      const old = this.scars.shift();
      old.life = Math.min(old.life, old.maxLife * 0.25);
    }
    return m;
  }

  // ---------- what every blast is made of ----------
  // A flash too short to be seen as anything else. A few balls of burning gas
  // that boil, cool and go to soot. A front running out along the floor. Sparks
  // with some weight to them. And, where there is stone underneath, the mark it
  // leaves. The colours are what tell one spell from another.
  _blast(pos, R, {
    color, flash = 0xfff0d8, hot = 1, gas = 6, smoke = 4, smokeColor = 0x5a3018, soot = 0x1c1a1b,
    sparks = 24, sparkColor = 0xffd090, sparkEnd = 0xc03a10, throwAt = 14, life = 1, scar = true,
  }) {
    const P = this.particles, floor = this._floor(pos, R * 0.75);
    P.mark(KIND.spark, {
      pos, color: flash, life: 0.13, size: R,
      update: (m, t) => { m.size = R * (0.8 + t * 0.7); m.alpha = 1.1 * (1 - t) * (1 - t); },
    });
    for (let i = 0; i < gas; i++) {
      const d = _v.set(randRange(-1, 1), randRange(floor ? 0 : -0.8, 0.9), randRange(-1, 1)).normalize();
      const k = i ? 1 : 0;
      P.spawn({
        kind: KIND.blast, color, hot, spin: randRange(-0.8, 0.8),
        pos: _w.copy(pos).addScaledVector(d, R * 0.13 * k),
        vel: d.multiplyScalar(R * randRange(1.0, 2.0) * k),
        drag: 4.4, gravity: -1.1, life: randRange(0.42, 0.7) * life * (i ? 1 : 1.2),
        size: R * 0.14, sizeEnd: R * randRange(0.32, 0.46) * (i ? 1 : 1.3),
      });
    }
    for (let i = 0; i < smoke; i++) {
      const a = randRange(0, 6.28);
      P.spawn({
        kind: KIND.smoke, color: smokeColor, colorEnd: soot, alpha: 0.5, warm: 1.4,
        pos: _w.set(pos.x + Math.cos(a) * R * 0.2, pos.y + randRange(0, R * 0.15), pos.z + Math.sin(a) * R * 0.2),
        vel: _v.set(Math.cos(a) * R * 0.5, randRange(0.8, 2.0), Math.sin(a) * R * 0.5),
        drag: 1.9, gravity: -0.5, life: randRange(1.0, 1.9) * life,
        size: R * 0.24, sizeEnd: R * randRange(0.5, 0.75),
      });
    }
    if (floor) {
      P.mark(KIND.shock, {
        pos: floor, color, hot: 1.5, life: 0.42 * life, size: R * 1.25,
        update: (m, t) => { m.a = 1 - (1 - t) * (1 - t); m.alpha = 1 - t; },
      });
      if (scar) this._scar(KIND.scorch, floor, { color, size: R * 0.62, life: 7 });
    } else {
      P.mark(KIND.ring, {
        pos, color, hot: 0.9, life: 0.34 * life, size: R * 1.15,
        update: (m, t) => { m.a = 1 - (1 - t) * (1 - t); m.alpha = 0.7 * (1 - t); },
      });
    }
    P.burst(pos, sparks, () => ({
      pos, life: randRange(0.3, 0.8) * life, hot: 2.2,
      vel: _v.set(randRange(-1, 1), randRange(floor ? 0 : -0.5, 1.1), randRange(-1, 1)).normalize().multiplyScalar(randRange(0.4, 1.15) * throwAt),
      size: randRange(0.16, 0.34), sizeEnd: 0.05,
      color: sparkColor, colorEnd: sparkEnd, gravity: 13, drag: 1.5,
    }));
  }

  // ---------- Fireball explosion ----------
  explosion(pos, radius) {
    this.post?.punch(Math.min(0.7, 0.16 + radius * 0.08));
    this._blast(pos, radius, { color: FIRE });
    // embers, in no hurry
    this.particles.burst(pos, 14, () => ({
      pos, life: randRange(0.8, 1.8), hot: 2,
      vel: _v.set(randRange(-1, 1), randRange(0.3, 1.4), randRange(-1, 1)).multiplyScalar(randRange(1.5, 4.5)),
      size: randRange(0.08, 0.17), sizeEnd: 0.03,
      color: 0xff9040, colorEnd: 0x701808, gravity: 1.2, drag: 1.1,
    }));
    this.lights.flash(pos, 0xff7a30, 320, radius * 4.5, 0.45);
  }

  // ---------- fireball muzzle + trail helpers ----------
  muzzleFlash(pos, color = 0xffa050) {
    this.particles.mark(KIND.spark, {
      pos, color, hot: 1.4, life: 0.1, size: 0.6,
      update: (m, t) => { m.size = 0.35 + t * 0.4; m.alpha = 1 - t; },
    });
    this.lights.flash(pos, color, 60, 7, 0.14);
  }

  fireballTrail(pos) {
    this.particles.spawn({
      kind: KIND.flame, pos, life: randRange(0.2, 0.36), color: FIRE,
      vel: _v.set(randRange(-0.5, 0.5), randRange(-0.2, 0.9), randRange(-0.5, 0.5)),
      size: randRange(0.26, 0.36), sizeEnd: 0.12, drag: 1.5,
    });
    if (Math.random() < 0.35) {
      this.particles.spawn({
        pos, life: randRange(0.3, 0.7), hot: 2,
        vel: _v.set(randRange(-1.6, 1.6), randRange(-0.6, 1.8), randRange(-1.6, 1.6)),
        size: randRange(0.1, 0.2), sizeEnd: 0.03, color: 0xffb060, colorEnd: 0xa02808, gravity: 4, drag: 1,
      });
    }
  }

  // ---------- Lightning ----------
  lightningArc(from, to, isChain = false) {
    this._arc(from, to, isChain
      ? { width: 0.24, life: 0.2, forks: 2, strength: 0.9 }
      : { width: 0.36, life: 0.24, forks: 5, strength: 1.3 });
    this.particles.mark(KIND.spark, {
      pos: to, color: 0x9adcff, hot: 1.2, life: 0.18, size: 0.9,
      update: (m, t) => { m.alpha = (1 - t) * (1 - t); },
    });
    this.particles.burst(to, isChain ? 7 : 14, () => ({
      pos: to, life: randRange(0.15, 0.42), hot: 2.4,
      vel: _v.set(randRange(-1, 1), randRange(-0.4, 1), randRange(-1, 1)).multiplyScalar(randRange(3, 10)),
      size: randRange(0.09, 0.2), sizeEnd: 0.03,
      color: 0xd0f0ff, colorEnd: 0x3060c0, gravity: 7, drag: 2,
    }));
    this.lights.flash(to, 0x86d4ff, 140, 10, 0.18);
  }

  // Lightning from one place to another. It is not drawn once and faded: it
  // finds itself a new way every few hundredths of a second until it is gone.
  _arc(from, to, { color = 0x86d4ff, width = 0.3, life = 0.2, push = 0.17, forks = 3, strength = 1 } = {}) {
    if (this.arcs.length > 40) return;
    this.arcs.push({
      from: from.clone(), to: to.clone(), color, width, life, maxLife: life, push, forks, strength,
      redraw: 0, path: [], n: 0, twigs: [],
    });
  }

  _traceArc(a) {
    const len = a.from.distanceTo(a.to);
    a.n = forkedPath(a.path, a.from, a.to, len > 4 ? 5 : 4, a.push);
    a.twigs.length = 0;
    for (let i = 0; i < a.forks; i++) {
      const root = a.path[2 + Math.floor(Math.random() * (a.n - 6))];
      const end = _v.subVectors(a.to, a.from).multiplyScalar(randRange(0.10, 0.28)).add(root);
      end.x += randRange(-0.16, 0.16) * len; end.y += randRange(-0.16, 0.16) * len; end.z += randRange(-0.16, 0.16) * len;
      const path = [];
      a.twigs.push({ path, n: forkedPath(path, root, end, 3, 0.24) });
    }
  }

  _drawRibbons(dt) {
    const eye = this.particles.camera?.position, R = this.ribbons;
    if (!eye) return;
    R.begin();
    let w = 0;
    for (const a of this.arcs) {
      a.life -= dt;
      if (a.life <= 0) continue;
      this.arcs[w++] = a;
      a.redraw -= dt;
      if (a.redraw <= 0) { a.redraw = 0.042; this._traceArc(a); }
      const k = a.strength * (a.life / a.maxLife) * randRange(0.65, 1);
      R.strip(a.path, a.n, eye, a.width, a.color, k);
      for (const t of a.twigs) R.strip(t.path, t.n, eye, a.width * 0.55, a.color, k * 0.6, 1, 0);
    }
    this.arcs.length = w;
    if (this.beam) this._drawBeam(R, eye, dt);
    if (this.charge) this._drawHoops(R, eye);
    R.end();
  }

  // ---------- Lightning beam (held) ----------
  // The Quake 3 lightning gun's shaft: three threads writhing round one line,
  // the middle one thick and nearly straight, and a glow pinned at the hand and
  // at the far end. It is *persistent* - built when the beam strikes up, bent
  // afresh every few hundredths of a second, torn down when the trigger lifts.
  beamStart(color = 0x86d4ff, coreColor = 0xeaf8ff) {
    if (this.beam) this.beamStop();
    const thread = (width, bend, strength) => ({
      width, bend, strength, was: new Float32Array(BEAM_POINTS * 2), next: new Float32Array(BEAM_POINTS * 2),
    });
    this.beam = {
      color, coreColor, t: 0, k: 1, sparkAcc: 0, crawl: 0, hot: false,
      from: new THREE.Vector3(), to: new THREE.Vector3(),
      threads: [thread(0.40, 0.030, 1.25), thread(0.20, 0.075, 0.6), thread(0.16, 0.115, 0.5)],
      muzzle: this.particles.mark(KIND.spark, { color: coreColor, size: 0.4, alpha: 0 }),
      impact: this.particles.mark(KIND.spark, { color, hot: 1.5, size: 0.8, alpha: 0 }),
      // rig slots, not new lights: the scene's point-light count is baked into
      // every lit material's program cache key, so a beam that added two lights
      // would recompile the whole arena each time the trigger is pulled
      impactLight: this.lights.acquire(4),
      muzzleLight: this.lights.acquire(4),
    };
  }

  // from/to in world space; `hot` = the far end is a demon, not stone.
  beamUpdate(from, to, hot, dt) {
    const beam = this.beam;
    if (!beam) return;
    beam.t += dt;
    beam.from.copy(from);
    beam.to.copy(to);
    beam.hot = hot;

    beam.muzzle.at(from);
    beam.muzzle.size = 0.34 + 0.08 * Math.sin(beam.t * 53);
    beam.muzzle.alpha = 0.8;
    beam.impact.at(to);
    beam.impact.size = (hot ? 0.95 : 0.65) * (0.9 + 0.25 * Math.sin(beam.t * 47));
    beam.impact.alpha = 0.9;
    this.lights.hold(beam.muzzleLight, from, beam.coreColor, 18 + Math.sin(beam.t * 53) * 6, 6);
    this.lights.hold(beam.impactLight, to, beam.color, (hot ? 46 : 24) + Math.sin(beam.t * 47) * 10, 10);

    // what it does to whatever it is touching: little arcs feeling their way out
    beam.crawl -= dt;
    if (beam.crawl <= 0) {
      beam.crawl = hot ? 0.05 : 0.09;
      const r = hot ? 1.1 : 0.7;
      _w.set(to.x + randRange(-r, r), to.y + randRange(-r, r), to.z + randRange(-r, r));
      this._arc(to, _w, { color: beam.color, width: 0.13, life: 0.12, forks: 1, push: 0.3, strength: 0.7 });
    }

    // continuous spatter off the impact point, paced so a long burn can't
    // swallow the particle budget
    beam.sparkAcc += dt;
    const every = hot ? 0.022 : 0.05;
    while (beam.sparkAcc >= every) {
      beam.sparkAcc -= every;
      this.particles.spawn({
        pos: to, life: randRange(0.12, 0.34), hot: 2.4,
        vel: _v.set(randRange(-1, 1), randRange(-0.4, 1), randRange(-1, 1)).multiplyScalar(randRange(3, 10)),
        size: randRange(0.08, 0.18), sizeEnd: 0.02,
        color: 0xd8f2ff, colorEnd: 0x3060c0, gravity: 8, drag: 2,
      });
    }
  }

  _drawBeam(R, eye, dt) {
    const beam = this.beam, { from, to } = beam;
    // between one bend and the next the threads slide, so it writhes rather than
    // blinks
    beam.k += dt / 0.055;
    if (beam.k >= 1) {
      beam.k %= 1;
      for (const th of beam.threads) { [th.was, th.next] = [th.next, th.was]; bendThread(th.next); }
    }
    _bDir.subVectors(to, from);
    const len = _bDir.length();
    if (len < 0.05) return;
    _bPerpA.crossVectors(_bDir, UP);
    if (_bPerpA.lengthSq() < 1e-6) _bPerpA.set(1, 0, 0);
    _bPerpA.normalize();
    _bPerpB.crossVectors(_bDir, _bPerpA).normalize();
    // a short beam should not writhe as hard as one at the end of its leash
    const reach = Math.min(len, 9);
    for (const th of beam.threads) {
      for (let i = 0; i < BEAM_POINTS; i++) {
        const p = _beamPath[i] ?? (_beamPath[i] = new THREE.Vector3());
        const a = (th.was[i * 2] + (th.next[i * 2] - th.was[i * 2]) * beam.k) * th.bend * reach;
        const b = (th.was[i * 2 + 1] + (th.next[i * 2 + 1] - th.was[i * 2 + 1]) * beam.k) * th.bend * reach;
        p.copy(from).addScaledVector(_bDir, i / (BEAM_POINTS - 1)).addScaledVector(_bPerpA, a).addScaledVector(_bPerpB, b);
      }
      // thickens a little with distance, so the far end does not thin to nothing
      R.strip(_beamPath, BEAM_POINTS, eye, th.width * (0.8 + 0.03 * len), beam.color, th.strength * randRange(0.75, 1.1));
    }
  }

  beamStop() {
    const beam = this.beam;
    if (!beam) return;
    this.beam = null;
    beam.muzzle.free();
    beam.impact.free();
    this.lights.release(beam.impactLight);
    this.lights.release(beam.muzzleLight);
  }

  // ---------- Wyrmlance: the thrown shear ----------
  // Two rays spiralling around one advancing axis, swinging apart and crossing
  // back through each other as they go — rotating scissors, not a rigid
  // corkscrew. Everything here draws a *rod*
  // — the segment [tail, head] that the bolt currently occupies — rather than a
  // shaft from the hand to the horizon, so the braid reads as a thrown thing
  // travelling rather than a beam being held.
  //
  // Two hard-won rules live in this block; both were bugs in the channel it
  // replaces, and neither is obvious from the code alone.
  //
  // 1. THE PHASE IS ROD-LOCAL. A rigid corkscrew that merely translates has no
  //    apparent rotation at all. If the phase were keyed to world distance
  //    along the axis (the obvious implementation), a fixed observer would see
  //    it sweep at boltSpeed x twist — around 110 rad/s against a 60 Hz frame
  //    clock — and a two-strand figure with 180-degree symmetry would render as
  //    a frozen or backwards-crawling screw. Keying it to the distance *within
  //    the rod* means the only roll the eye sees is `twistSpin`, which is slow
  //    and cannot alias at any speed or frame rate.
  //
  // 2. THE COIL NEVER TAPERS TO ZERO. A ribbon that faces the camera is built
  //    from cross(tangent, view), which collapses when the tangent points at
  //    the camera — the normal third-person case for a bolt flying away. A helix
  //    is saved from this by its own geometry: its tangent sits atan(r*k) off
  //    the axis, so as long as coilRadius * twist stays well above ~0.4 the
  //    strip keeps its width end-on. The channel version tapered the coil to a
  //    point at the muzzle and vanished for it. Nothing here tapers.
  //
  // There is deliberately no straight core ribbon. A dead-straight camera-facing
  // strip down the axis is the one case the fallback below cannot rescue — its
  // tangent IS the view direction along its whole length — so the axis is left
  // implied by the two strands winding around it.

  helixStart(stats, muzzles) {
    const n = COIL_SEGMENTS + 1;
    const count = stats.strandCount;
    const strands = [];
    for (let i = 0; i < count; i++) {
      const geo = makeRibbonGeometry(n);
      const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
        map: this.filamentTex, color: new THREE.Color(stats.color).multiplyScalar(2.2),
        blending: THREE.AdditiveBlending, transparent: true,
        depthWrite: false, side: THREE.DoubleSide,
      }));
      mesh.frustumCulled = false; // rewritten per frame; its bounds always lag
      this.scene.add(mesh);
      strands.push(mesh);
    }

    const tip = this.particles.mark(KIND.spark, {
      pos: muzzles[0], color: stats.coreColor, size: 0.55 + 0.35 * (stats.power01 ?? 0),
    });

    // No PointLight per bolt: changing the scene's point-light count re-keys
    // every material's shader program in three, so a stream of bolts appearing
    // and vanishing recompiles on the way. The pooled flash keeps the count
    // fixed, and bloom carries the glow in flight — which is how everything
    // else in this game is lit.
    this.lights.flash(muzzles[0], stats.color, 46, 9, 0.16);

    const handle = {
      strands, tip,
      color: stats.color, coreColor: stats.coreColor,
      coil: stats.coilRadius,
      scissorRate: stats.scissorRate,
      scissorSpin: stats.scissorSpin,
      cutAcc: 0,
      halfWidth: stats.strandRadius * (STRAND_WIDTH_PEAK - 0.5 + 0.5 * (stats.power01 ?? 0)),
      twist: stats.twistTurns * Math.PI * 2,   // config is turns/m; work in rad/m
      spin: stats.twistSpin,
      power01: stats.power01 ?? 0,
      trailStep: stats.trailStep,
      lastTrail: 0,
      // The hand-to-hand line, so the braid leaves the two palms rather than
      // some arbitrary world axis. Captured once: the mage keeps moving, the
      // thrown thing does not care.
      splay: new THREE.Vector3().subVectors(muzzles[0], muzzles[1]),
      // Where each strand is actually born. The damage axis is the crosshair
      // ray — which passes near the mage's *eyes*, not their hands — so without
      // this the braid would appear out of thin air above their head. Each
      // strand starts in its own palm and winds onto the axis over the first
      // `openDistance` metres, which is the whole reason that field exists. A
      // third serpent is born between the two hands.
      hands: [muzzles[0].clone(), muzzles[1].clone(),
              new THREE.Vector3().addVectors(muzzles[0], muzzles[1]).multiplyScalar(0.5)],
      openDistance: stats.openDistance,
    };
    this.helices.add(handle);
    return handle;
  }

  helixUpdate(handle, origin, dir, head, tail, t, dt, camera) {
    if (!handle || !this.helices.has(handle)) return;
    const rodLen = Math.max(0.001, head - tail);

    // A stable perpendicular basis, seeded from the hand-to-hand line so the
    // strands emerge from the palms. Falls back the moment the mage happens to
    // be aiming straight down that line.
    _hxSide.copy(handle.splay).addScaledVector(dir, -handle.splay.dot(dir));
    if (_hxSide.lengthSq() < 1e-6) {
      _hxSide.crossVectors(dir, UP);
      if (_hxSide.lengthSq() < 1e-6) _hxSide.set(1, 0, 0);
    }
    _hxSide.normalize();
    _hxUp.crossVectors(dir, _hxSide);

    const count = handle.strands.length;
    for (let sIdx = 0; sIdx < count; sIdx++) {
      const phase0 = handle.spin * t + (sIdx * Math.PI * 2) / count;
      for (let i = 0; i <= COIL_SEGMENTS; i++) {
        const u = i / COIL_SEGMENTS;
        const local = u * rodLen;              // 0..rodLen: the rod-local phase
        const along = tail + local;
        const ph = phase0 + local * handle.twist;
        const c = Math.cos(ph), sn = Math.sin(ph);
        const rx = _hxSide.x * c + _hxUp.x * sn;
        const ry = _hxSide.y * c + _hxUp.y * sn;
        const rz = _hxSide.z * c + _hxUp.z * sn;
        // THE SCISSOR. A signed amplitude, shared by every blade, that swings
        // from +1 through 0 to -1 along the rod. At 0 the blades are all on the
        // axis — that is the crossing, the moment the shear closes and cuts.
        // Past it the sign flips and each blade comes out on the opposite side,
        // which is what makes them read as passing THROUGH one another rather
        // than bouncing off. Starts at +1 so the pair leaves the two hands
        // already open.
        const swing = handle.coil * Math.cos(local * handle.scissorRate + t * handle.scissorSpin);
        const pt = _coilPath[i] || (_coilPath[i] = new THREE.Vector3());
        let px = origin.x + dir.x * along + rx * swing;
        let py = origin.y + dir.y * along + ry * swing;
        let pz = origin.z + dir.z * along + rz * swing;
        // Wind out of the palm. Only the first frames of a throw have any
        // sample inside openDistance, but those are exactly the frames the
        // camera is pointed at the mage's hands.
        if (along < handle.openDistance) {
          const o = Math.max(0, along) / handle.openDistance;
          const w = o * o * (3 - 2 * o);             // smoothstep, so it leaves cleanly
          const h = handle.hands[Math.min(sIdx, 2)];
          px = h.x + (px - h.x) * w;
          py = h.y + (py - h.y) * w;
          pz = h.z + (pz - h.z) * w;
        }
        pt.set(px, py, pz);
        // The ribbon's fallback frame stays the PURE unit radial — unscaled by
        // the swing and unflipped by its sign. This matters more with a scissor
        // than it did with a rigid coil: at every crossing the swing passes
        // through zero, the strand lies exactly on the axis, and a frame derived
        // from the path itself would collapse there. Leaving the radial rotating
        // smoothly through the crossing also keeps the strip from bowtieing when
        // the sign flips. This is the whole reason writeHelixRibbon takes the
        // radial as a separate argument.
        const rad = _coilRad[i] || (_coilRad[i] = new THREE.Vector3());
        rad.set(rx, ry, rz);
      }
      _coilPath.length = COIL_SEGMENTS + 1;
      _coilRad.length = COIL_SEGMENTS + 1;
      // The head is the hot end: the strand fades out along the tail, so the
      // braid reads as a thing moving rather than a stick lying in the air.
      writeHelixRibbon(handle.strands[sIdx].geometry, _coilPath, _coilRad, dir, camera, handle.halfWidth);
      handle.strands[sIdx].material.opacity =
        0.7 + 0.25 * handle.power01 + 0.05 * Math.sin(t * (47 + sIdx * 19) + sIdx);
    }

    handle.tip.at(_hxTmp.copy(origin).addScaledVector(dir, head));

    // The cut. Every place the blades close on the axis gets a bright mote, so
    // the crossings read as events rather than as a place the ribbons happen to
    // overlap. Throttled — a 7 m rod carries three of them at once.
    handle.cutAcc -= dt;
    if (handle.cutAcc <= 0) {
      handle.cutAcc = 0.05;
      const base = t * handle.scissorSpin;
      // crossings sit where cos() is zero: phase = PI/2 + k*PI
      const kFrom = Math.ceil((tail * handle.scissorRate + base - Math.PI / 2) / Math.PI);
      const kTo = Math.floor((head * handle.scissorRate + base - Math.PI / 2) / Math.PI);
      for (let k = kFrom; k <= kTo && k - kFrom < 4; k++) {
        const at = (Math.PI / 2 + k * Math.PI - base) / handle.scissorRate;
        if (at < handle.openDistance) continue;
        _hxTmp.set(origin.x + dir.x * at, origin.y + dir.y * at, origin.z + dir.z * at);
        this.particles.spawn({
          pos: _hxTmp, life: randRange(0.1, 0.24),
          vel: new THREE.Vector3(randRange(-1, 1), randRange(-1, 1), randRange(-1, 1)).multiplyScalar(randRange(1, 3)),
          size: randRange(0.096, 0.18), hot: 2, sizeEnd: 0.01,
          color: handle.coreColor, colorEnd: 0x18c070, drag: 3,
        });
      }
    }

    // Motes shed off the braid on a DISTANCE clock, so the trail has the same
    // density at 30 fps and 144.
    while (head - handle.lastTrail >= handle.trailStep) {
      handle.lastTrail += handle.trailStep;
      const local = Math.max(0, Math.min(rodLen, handle.lastTrail - tail));
      const ph = handle.spin * t + local * handle.twist + (Math.random() < 0.5 ? 0 : Math.PI);
      const sw = handle.coil * Math.cos(local * handle.scissorRate + t * handle.scissorSpin);
      const c = Math.cos(ph) * sw, sn = Math.sin(ph) * sw;
      _hxTmp.set(
        origin.x + dir.x * handle.lastTrail + _hxSide.x * c + _hxUp.x * sn,
        origin.y + dir.y * handle.lastTrail + _hxSide.y * c + _hxUp.y * sn,
        origin.z + dir.z * handle.lastTrail + _hxSide.z * c + _hxUp.z * sn
      );
      this.particles.spawn({
        pos: _hxTmp, life: randRange(0.16, 0.4),
        vel: new THREE.Vector3(randRange(-1, 1), randRange(-0.3, 1), randRange(-1, 1)).multiplyScalar(randRange(1.2, 3.4)),
        size: randRange(0.042, 0.114), hot: 2, sizeEnd: 0.01,
        color: 0xc8ffdc, colorEnd: 0x0d6a3a, gravity: 2.2, drag: 2.4,
      });
    }
  }

  // A demon taken by the braid. The core burst is doubled — one flare per fang,
  // the second a beat behind — because that pair is the whole readout.
  helixPierce(handle, x, y, z, core) {
    _hxTmp.set(x, y, z);
    const colour = core ? (handle?.coreColor ?? 0xdcffe9) : (handle?.color ?? 0x2fe08a);
    const n = core ? 16 : 5;
    for (let i = 0; i < n; i++) {
      this.particles.spawn({
        pos: _hxTmp, life: randRange(0.14, core ? 0.4 : 0.22),
        vel: new THREE.Vector3(randRange(-1, 1), randRange(-0.6, 1), randRange(-1, 1))
          .normalize().multiplyScalar(randRange(2, core ? 9 : 4)),
        size: randRange(0.07, core ? 0.18 : 0.1), hot: 2, sizeEnd: 0.01,
        color: colour, colorEnd: 0x0d6a3a, gravity: 5, drag: 2.6,
      });
    }
    if (core) this.lights.flash(_hxTmp, handle?.color ?? 0x2fe08a, 40, 8, 0.14);
  }

  // The braid earths on stone. A scorch and a puff — never damage, never a
  // blast: zero area of effect includes the wall.
  helixScorch(origin, dir, head, handle) {
    _hxTmp.set(
      origin.x + dir.x * head, origin.y + dir.y * head, origin.z + dir.z * head
    );
    for (let i = 0; i < 10; i++) {
      this.particles.spawn({
        pos: _hxTmp, life: randRange(0.15, 0.45),
        vel: new THREE.Vector3(randRange(-1, 1), randRange(0, 1), randRange(-1, 1))
          .normalize().multiplyScalar(randRange(1.5, 5)),
        size: randRange(0.056, 0.14), hot: 2, sizeEnd: 0.01,
        color: 0xc8ffdc, colorEnd: 0x0d6a3a, gravity: 6, drag: 2.4,
      });
    }
    this.lights.flash(_hxTmp, handle?.color ?? 0x2fe08a, 26, 7, 0.12);
  }

  helixStop(handle) {
    if (!handle || !this.helices.has(handle)) return;
    this.helices.delete(handle);
    handle.tip.free();
    for (const o of handle.strands) {
      this.scene.remove(o);
      o.geometry?.dispose();
      o.material?.dispose();
    }
  }

  // ---------- ignite: licking flames on a burning enemy ----------
  burnFlame(center, radius = 0.5) {
    this.particles.spawn({
      kind: KIND.flame, color: FIRE,
      pos: _w.set(
        center.x + randRange(-radius, radius) * 0.7,
        center.y + randRange(-0.3, 0.6),
        center.z + randRange(-radius, radius) * 0.7
      ),
      life: randRange(0.3, 0.6),
      vel: _v.set(randRange(-0.4, 0.4), randRange(1.2, 2.6), randRange(-0.4, 0.4)),
      size: randRange(0.24, 0.4), sizeEnd: 0.14, drag: 1.2,
    });
  }

  // ---------- Frost Nova ----------
  // Cold comes up out of the floor: a front of white runs out to the edge of the
  // spell's reach, ice follows it through the stone, and the floor stays frozen
  // for a while after the spikes have gone.
  frostNova(pos, radius) {
    const P = this.particles, floor = this._floor(pos, 3) ?? new THREE.Vector3(pos.x, pos.y - 1, pos.z);
    P.mark(KIND.spark, {
      pos, color: 0x9fd4ff, life: 0.2, size: radius * 0.5,
      update: (m, t) => { m.size = radius * (0.25 + t * 0.35); m.alpha = 0.5 * (1 - t) * (1 - t); },
    });
    for (const [life, hot, reach] of [[0.42, 0.8, 1.1], [0.7, 0.3, 1.25]]) {
      P.mark(KIND.shock, {
        pos: floor, color: 0x9fd8ff, hot, life, size: radius * reach,
        update: (m, t) => { m.a = 1 - (1 - t) * (1 - t); m.alpha = 1 - t * t; },
      });
    }
    this._scar(KIND.frost, floor, {
      color: 0xa8dcff, size: radius * 1.05, life: 5.5,
      update: (m, t) => { const k = Math.min(1, t * 5.5 / 0.42); m.a = 1 - (1 - k) * (1 - k); },
    });

    this._ice(floor, radius);

    // ice shards, thrown outward along the ground plane
    P.burst(pos, 30, () => {
      const a = randRange(0, 6.28);
      return {
        pos, life: randRange(0.35, 0.8), hot: 1.6,
        vel: _v.set(Math.cos(a), randRange(-0.05, 0.4), Math.sin(a)).multiplyScalar(randRange(6, 15)),
        size: randRange(0.1, 0.22), sizeEnd: 0.03,
        color: 0xeaf6ff, colorEnd: 0x1e5a96, gravity: 6, drag: 1.6,
      };
    });
    // the breath of it: heavy, and it stays by the floor
    P.burst(pos, 16, () => {
      const a = randRange(0, 6.28), r = randRange(0.5, 1.6);
      return {
        kind: KIND.smoke, color: 0xa9c8e0, colorEnd: 0x5f7f9c, alpha: 0.32, warm: 0.16,
        pos: _w.set(floor.x + Math.cos(a) * r, floor.y + 0.35, floor.z + Math.sin(a) * r),
        vel: _v.set(Math.cos(a), randRange(0, 0.06), Math.sin(a)).multiplyScalar(radius * randRange(0.7, 1.5)),
        life: randRange(1.1, 2.1), size: 0.6, sizeEnd: randRange(1.1, 1.8), drag: 2.0,
      };
    });
    this.lights.flash(_w.set(pos.x, floor.y + 2.2, pos.z), 0x9fd8ff, 110, radius * 2.6, 0.5);
    this.post?.punch(0.12);
  }

  // Spikes through the floor, up behind the front and gone in two seconds. All
  // of them are one mesh and share one material; a second nova inside those two
  // seconds simply takes the ice over.
  _ice(at, radius) {
    for (const tr of this.transients) if (tr.obj.userData.shared) tr.life = 0;
    const ice = new THREE.Mesh(iceField(), this.iceMat);
    ice.userData.shared = true;
    ice.frustumCulled = false;
    ice.position.copy(at);
    const u = this.iceMat.uniforms;
    u.uReach.value = radius;
    u.uGrow.value = u.uMelt.value = 0;
    this._addTransient(ice, 1.9, (t) => {
      const s = t * 1.9;
      u.uGrow.value = Math.min(1, s / 0.42);
      u.uMelt.value = Math.max(0, (s - 1.25) / 0.65);
      u.uGlow.value = 0.25 + 1.6 * Math.exp(-s * 5);
    });
  }

  // ---------- chill: icy wisps drifting off a slowed enemy ----------
  frostMist(center, radius = 0.5) {
    // Ringed *outside* the body, not inside it: this mist sinks instead of
    // rising like burnFlame, so anything spawned in the torso stays there and
    // gets depth-culled by the model for its whole life.
    const a = randRange(0, Math.PI * 2), r = radius * randRange(1.1, 1.6);
    this.particles.spawn({
      kind: KIND.smoke, color: 0xb8d8ee, colorEnd: 0x6a8cab, alpha: 0.3, warm: 0.2,
      pos: _w.set(center.x + Math.cos(a) * r, center.y + randRange(-0.85, 0.15), center.z + Math.sin(a) * r),
      life: randRange(0.7, 1.2),
      // cold air falls - the mirror of burnFlame's rising licks
      vel: _v.set(Math.cos(a) * 0.4, randRange(-0.9, -0.3), Math.sin(a) * 0.4),
      size: 0.2, sizeEnd: randRange(0.4, 0.6), drag: 1,
    });
    if (Math.random() < 0.4) {
      this.particles.spawn({
        pos: _w, life: randRange(0.5, 0.9), hot: 1.6, vel: _v.set(0, randRange(-0.7, -0.2), 0),
        size: randRange(0.05, 0.1), sizeEnd: 0.02, color: 0xe6f6ff, colorEnd: 0x3a78b0,
      });
    }
  }

  // ---------- Meteor Storm ----------
  // Cast tell: the circle of ground the rain is about to cover, written round
  // the mage and left burning until the last rock is down, so the edge of the
  // storm can be read from inside it.
  meteorSummon(center, radius) {
    this.particles.mark(KIND.sigil, {
      pos: center, color: 0xff5a1c, hot: 1.1, size: radius, life: 3.5, turn: randRange(0, 6.28),
      update: (m, t) => {
        m.bb = Math.min(1, t * 6);
        m.a = t * 1.1;
        m.alpha = t < 0.72 ? 1 : (1 - t) / 0.28;
      },
    });
    // embers dragged up toward the sky the mage just tore open
    this.particles.burst(center, 34, () => {
      const a = randRange(0, 6.28), r = randRange(0.5, radius * 0.6);
      return {
        pos: _w.set(center.x + Math.cos(a) * r, center.y + randRange(0, 0.4), center.z + Math.sin(a) * r),
        life: randRange(0.6, 1.3), hot: 2.2,
        vel: _v.set(randRange(-0.6, 0.6), randRange(5, 12), randRange(-0.6, 0.6)),
        size: randRange(0.12, 0.24), sizeEnd: 0.02,
        color: 0xffb060, colorEnd: 0x902808, drag: 0.9,
      };
    });
    this.lights.flash(_w.set(center.x, center.y + 3, center.z), 0xff6a20, 300, 26, 0.6);
  }

  // Impact telegraph: a reticle on the stone that tightens while the rock falls.
  meteorWarning(pos, radius, life) {
    this.particles.mark(KIND.reticle, {
      pos, color: 0xff4414, hot: 1.3, size: radius, life, turn: randRange(0, 6.28),
      update: (m, t) => { m.a = t; m.alpha = 0.35 + 0.65 * t; },
    });
  }

  // Rock in flight: fire at the head, smoke falling behind it.
  meteorTrail(pos, big = false) {
    const k = big ? 1 : 0.55;
    this.particles.spawn({
      kind: KIND.flame, pos, color: 0xff6a1e, hot: 1.2, life: randRange(0.3, 0.55) * (big ? 1.2 : 0.9),
      vel: _v.set(randRange(-0.8, 0.8), randRange(0.4, 1.8), randRange(-0.8, 0.8)),
      size: randRange(0.8, 1.05) * k, sizeEnd: 0.45 * k, drag: 1.2,
    });
    if (big && Math.random() < 0.45) {
      this.particles.spawn({
        kind: KIND.smoke, pos, color: 0x5a2c16, colorEnd: 0x141214, alpha: 0.5, warm: 1.2,
        life: randRange(0.9, 1.6), vel: _v.set(randRange(-0.5, 0.5), randRange(-0.2, 0.6), randRange(-0.5, 0.5)),
        size: 0.5, sizeEnd: randRange(1.0, 1.4), drag: 0.7,
      });
    }
    if (Math.random() < 0.4) {
      this.particles.spawn({
        pos, life: randRange(0.4, 0.9), hot: 2.4,
        vel: _v.set(randRange(-2, 2), randRange(-3, 2), randRange(-2, 2)),
        size: randRange(0.1, 0.2), sizeEnd: 0.03, color: 0xffb060, colorEnd: 0x8c2408, gravity: 5, drag: 0.8,
      });
    }
  }

  // Landing. The same bones as explosion(), but it throws stone: a collar of
  // dust rolls out along the floor from where the rock hit.
  meteorImpact(pos, radius, big = false) {
    this._blast(pos, radius, {
      color: 0xff5c1a, hot: 1.1, gas: big ? 7 : 4, smoke: big ? 5 : 2, sparks: big ? 34 : 14, throwAt: big ? 19 : 12,
    });
    this.particles.burst(pos, big ? 12 : 5, () => {
      const a = randRange(0, 6.28);
      return {
        kind: KIND.smoke, color: 0x4a3830, colorEnd: 0x262024, alpha: 0.5, warm: 0.5,
        pos: _w.set(pos.x, pos.y + 0.3, pos.z),
        vel: _v.set(Math.cos(a), randRange(0.02, 0.18), Math.sin(a)).multiplyScalar(radius * randRange(1.2, 2.4)),
        life: randRange(0.9, 1.7), size: radius * 0.16, sizeEnd: radius * randRange(0.32, 0.46), drag: 2.6,
      };
    });
    this.lights.flash(pos, 0xff6a24, big ? 340 : 150, radius * 4, big ? 0.45 : 0.28);
    if (big) this.post?.punch(0.3);
  }

  // ---------- Mega Blast ----------
  // The charge: a sun the mage grows in both hands over five seconds. The
  // second persistent effect in here, built on the same bones as the beam -
  // made once, moved every frame, torn down on release. Everything about it
  // scales off `t01` so the last second looks nothing like the first.
  chargeStart(color = 0x2f7bff, coreColor = 0xbfe4ff) {
    if (this.charge) this.chargeStop();
    const P = this.particles;
    this.charge = {
      color, coreColor, t: 0, t01: 0, moteAcc: 0, arcT: 0, size: 0, orb: new THREE.Vector3(),
      core: P.mark(KIND.orb, { color, hot: 1.5, size: 0.3 }),
      halo: P.mark(KIND.spark, { color, size: 0.5, alpha: 0 }),
      // on the stone under the mage, tightening inward - the tell a demon's-eye
      // view of the arena can read from across the hall
      circle: P.mark(KIND.sigil, { color, hot: 1.8, size: 3.4, alpha: 0 }),
      light: this.lights.acquire(4), // a rig slot - see LightPool
    };
  }

  // orbPos: where the sun hangs (between the hands); footPos: the mage's boots.
  // t01 runs 0 -> 1 across the whole charge.
  chargeUpdate(orbPos, footPos, t01, dt) {
    const c = this.charge;
    if (!c) return;
    c.t += dt;
    c.t01 = t01;
    // Growth is eased late: most of the mass arrives in the final second, so a
    // charge interrupted early never looked like it was nearly done.
    const grow = t01 * t01;
    const flicker = 1 + Math.sin(c.t * (14 + 40 * t01)) * 0.06 * t01;
    const size = c.size = (0.28 + grow * 1.5) * flicker;
    c.orb.copy(orbPos);

    c.core.at(orbPos);
    c.core.size = size;
    c.halo.at(orbPos);
    c.halo.size = size * 1.9;
    c.halo.alpha = (0.10 + 0.30 * t01) * flicker;
    c.circle.at(footPos);
    c.circle.size = 3.6 - 1.7 * t01;         // closes in as the boom nears
    c.circle.a = c.t * (0.3 + 1.2 * t01);
    c.circle.bb = Math.min(1, c.t * 1.4);
    c.circle.alpha = 0.55 + 0.75 * t01;

    this.lights.hold(c.light, orbPos, c.color, (20 + 190 * grow) * flicker, 8 + 12 * t01);

    // it is not happy about being a sphere
    c.arcT -= dt;
    if (c.arcT <= 0) {
      c.arcT = 0.34 - 0.28 * t01;
      const d = _v.set(randRange(-1, 1), randRange(-1, 1), randRange(-1, 1)).normalize();
      _w.copy(orbPos).addScaledVector(d, size * (0.9 + randRange(0.4, 1.3)));
      this._arc(_hxTmp.copy(orbPos).addScaledVector(d, size * 0.36), _w,
        { color: c.coreColor, width: 0.10 + 0.10 * t01, life: 0.14, forks: 2, push: 0.3, strength: 0.5 + 0.6 * t01 });
    }

    // Motes of raw mana dragged out of the air and swallowed by the orb. Spawned
    // on a shell and given an inward velocity, so the flow reads as feeding it.
    c.moteAcc += dt * (18 + 60 * t01);
    while (c.moteAcc >= 1) {
      c.moteAcc -= 1;
      const a = randRange(0, Math.PI * 2);
      const pitch = randRange(-0.9, 0.9);
      const r = randRange(1.6, 3.8);
      const dir = _v.set(Math.cos(a) * Math.cos(pitch), Math.sin(pitch), Math.sin(a) * Math.cos(pitch));
      const life = randRange(0.18, 0.36);
      this.particles.spawn({
        pos: _w.copy(orbPos).addScaledVector(dir, r),
        life, hot: 1.8,
        vel: dir.multiplyScalar(-r / life),   // arrives at the orb as it dies
        size: randRange(0.07, 0.16), sizeEnd: 0.02,
        color: c.coreColor, colorEnd: c.color, drag: 0,
      });
    }
  }

  // The hoops that hold it together, tumbling faster as the charge fights harder
  // to stay a sphere.
  _drawHoops(R, eye) {
    const c = this.charge, n = 33;
    for (let h = 0; h < 3; h++) {
      const spin = c.t * (0.9 + 2.6 * c.t01) * (h === 1 ? -1.2 : 1) + h * 2.1, tilt = 1.2 * h + c.t * 0.35;
      _hxSide.set(Math.cos(spin), 0, Math.sin(spin));
      _hxUp.set(-Math.sin(spin) * Math.cos(tilt), Math.sin(tilt), Math.cos(spin) * Math.cos(tilt));
      const r = c.size * (0.74 + h * 0.13);
      for (let i = 0; i < n; i++) {
        const a = (i / (n - 1)) * Math.PI * 2;
        const p = _beamPath[i] ?? (_beamPath[i] = new THREE.Vector3());
        p.copy(c.orb).addScaledVector(_hxSide, Math.cos(a) * r).addScaledVector(_hxUp, Math.sin(a) * r);
      }
      R.strip(_beamPath, n, eye, 0.05 + 0.07 * c.t01, c.coreColor, 0.30 + 0.45 * c.t01);
    }
  }

  chargeStop() {
    const c = this.charge;
    if (!c) return;
    this.charge = null;
    c.core.free();
    c.halo.free();
    c.circle.free();
    this.lights.release(c.light);
  }

  // Release: the held sun tears loose. A hard ring left behind at the hands so
  // the launch has a recoil, not just a projectile appearing.
  megaBlastLaunch(pos, color = 0x2f7bff, coreColor = 0xbfe4ff) {
    this.particles.mark(KIND.ring, {
      pos, color: coreColor, hot: 1.4, life: 0.36, size: 4.4,
      update: (m, t) => { m.a = 0.15 + 0.85 * (1 - (1 - t) * (1 - t)); m.alpha = 1 - t; },
    });
    this.particles.mark(KIND.spark, {
      pos, color: coreColor, life: 0.16, size: 2.4, update: (m, t) => { m.alpha = (1 - t) * (1 - t); },
    });
    this.particles.burst(pos, 26, () => ({
      pos, life: randRange(0.2, 0.55), hot: 2,
      vel: _v.set(randRange(-1, 1), randRange(-0.5, 1), randRange(-1, 1)).normalize().multiplyScalar(randRange(5, 15)),
      size: randRange(0.1, 0.22), sizeEnd: 0.03,
      color: coreColor, colorEnd: color, gravity: 3, drag: 2,
    }));
    this.lights.flash(pos, coreColor, 260, 14, 0.22);
    this.post?.punch(0.3);
  }

  megaBlastTrail(pos) {
    this.particles.spawn({
      kind: KIND.flame, pos, color: 0x3f86ff, hot: 1.3, life: randRange(0.35, 0.65),
      vel: _v.set(randRange(-0.9, 0.9), randRange(-0.5, 1.1), randRange(-0.9, 0.9)),
      size: randRange(0.9, 1.2), sizeEnd: 0.4, drag: 1.3,
    });
    if (Math.random() < 0.5) {
      // cold cinders shed sideways off the orb, the blue answer to fireball soot
      this.particles.spawn({
        pos, life: randRange(0.6, 1.1), hot: 2.2,
        vel: _v.set(randRange(-2.6, 2.6), randRange(-1.4, 1.2), randRange(-2.6, 2.6)),
        size: randRange(0.1, 0.2), sizeEnd: 0.02,
        color: 0x8ac0ff, colorEnd: 0x0a1a60, gravity: 4, drag: 1,
      });
    }
    if (Math.random() < 0.18) {
      _w.set(pos.x + randRange(-1.8, 1.8), pos.y + randRange(-1.8, 1.8), pos.z + randRange(-1.8, 1.8));
      this._arc(pos, _w, { color: 0xa8d4ff, width: 0.18, life: 0.13, forks: 2, push: 0.28, strength: 0.9 });
    }
  }

  // The boom: a blast at ultimate scale, in blue, with a second front behind the
  // first and lightning earthing itself all round the crater.
  megaBlastImpact(pos, radius) {
    this._blast(pos, radius, {
      color: 0x2f78ff, flash: 0xdcecff, hot: 1.5, gas: 12, smoke: 6, smokeColor: 0x24408a, soot: 0x15161f,
      sparks: 46, sparkColor: 0xe4f2ff, sparkEnd: 0x1a4ab8, throwAt: 26, life: 1.35,
    });
    const floor = this._floor(pos, radius) ?? pos;
    this.particles.mark(KIND.ring, {
      pos, color: 0x9cc8ff, hot: 1.2, life: 0.6, size: radius * 1.3,
      update: (m, t) => { m.a = 1 - (1 - t) * (1 - t); m.alpha = 0.8 * (1 - t); },
    });
    this.particles.mark(KIND.shock, {
      pos: floor, color: 0x5a9cff, hot: 1.4, life: 0.95, size: radius * 1.7,
      update: (m, t) => { m.a = 1 - (1 - t) * (1 - t); m.alpha = 0.9 * (1 - t); },
    });
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * 6.283 + randRange(-0.3, 0.3), r = radius * randRange(0.5, 1);
      _w.set(floor.x + Math.cos(a) * r, floor.y + 0.1, floor.z + Math.sin(a) * r);
      this._arc(pos, _w, { color: 0xa8d4ff, width: 0.34, life: randRange(0.25, 0.5), forks: 4, push: 0.2, strength: 1.2 });
    }
    this.lights.flash(pos, 0x4a90ff, 620, radius * 4, 0.6);
    this.post?.punch(0.9);
  }

  // ---------- generic impact puff (enemy bolts hitting walls, etc.) ----------
  impactPuff(pos, color = 0xc060ff) {
    this.particles.mark(KIND.spark, {
      pos, color, hot: 1.2, life: 0.16, size: 0.9, update: (m, t) => { m.size = 0.5 + t * 0.6; m.alpha = (1 - t) * (1 - t); },
    });
    this.particles.burst(pos, 3, () => ({
      kind: KIND.flame, pos, color, life: randRange(0.25, 0.45),
      vel: _v.set(randRange(-1, 1), randRange(-0.2, 1), randRange(-1, 1)).multiplyScalar(1.6),
      size: 0.18, sizeEnd: randRange(0.35, 0.5), drag: 3,
    }));
    this.particles.burst(pos, 10, () => ({
      pos, life: randRange(0.2, 0.55), hot: 2,
      vel: _v.set(randRange(-1, 1), randRange(0, 1.2), randRange(-1, 1)).multiplyScalar(randRange(2, 7)),
      size: randRange(0.1, 0.2), sizeEnd: 0.03,
      color, colorEnd: 0x301060, gravity: 5, drag: 2,
    }));
    this.lights.flash(pos, color, 40, 6, 0.15);
  }

  // ---------- mana pickup sparkle ----------
  pickupSparkle(pos, color = 0x50d0ff) {
    this.particles.mark(KIND.spark, {
      pos, color, life: 0.22, size: 0.9, update: (m, t) => { m.alpha = 0.8 * (1 - t) * (1 - t); },
    });
    this.particles.burst(pos, 14, () => ({
      pos, life: randRange(0.3, 0.7), hot: 2,
      vel: _v.set(randRange(-1, 1), randRange(0.5, 2), randRange(-1, 1)).multiplyScalar(randRange(2, 5)),
      size: randRange(0.09, 0.18), sizeEnd: 0.02,
      color, colorEnd: 0x104080, gravity: -1.5, drag: 1.4,
    }));
    this.lights.flash(pos, color, 50, 7, 0.25);
  }

  // ---------- enemy death burst ----------
  // The body burns away by itself; this is what it was full of.
  deathBurst(pos, color = 0x8a1a10) {
    this.particles.burst(pos, 4, () => ({
      kind: KIND.smoke, color: 0x2a1210, colorEnd: 0x0e0a0c, alpha: 0.6, warm: 1,
      pos: _w.set(pos.x + randRange(-0.3, 0.3), pos.y + randRange(-0.4, 0.4), pos.z + randRange(-0.3, 0.3)),
      vel: _v.set(randRange(-0.8, 0.8), randRange(0.5, 1.6), randRange(-0.8, 0.8)),
      life: randRange(0.8, 1.5), size: 0.3, sizeEnd: randRange(0.7, 1.1), drag: 1.6,
    }));
    this.particles.burst(pos, 24, () => ({
      pos, life: randRange(0.45, 1.1), hot: 2.6,
      vel: _v.set(randRange(-1, 1), randRange(0.2, 1.5), randRange(-1, 1)).multiplyScalar(randRange(2.5, 8)),
      size: randRange(0.11, 0.24), sizeEnd: 0.03,
      color, colorEnd: 0x380608, gravity: 6, drag: 1.3,
    }));
  }

  // ---------- portal swirl (called every frame while a portal is open) ----------
  portalSwirl(pos, t) {
    if (Math.random() < 0.5) {
      const a = randRange(0, Math.PI * 2);
      const r = randRange(0.6, 1.4);
      this.particles.spawn({
        pos: new THREE.Vector3(pos.x + Math.cos(a) * r, pos.y + randRange(0, 2.4), pos.z + Math.sin(a) * r),
        life: randRange(0.3, 0.7),
        vel: new THREE.Vector3(-Math.sin(a) * 2.5, randRange(-0.5, 0.5), Math.cos(a) * 2.5),
        size: randRange(0.09, 0.2), sizeEnd: 0.03, hot: 2.2, stretch: 0.05,
        color: 0xff5a30, colorEnd: 0x600a18, drag: 0.5,
      });
    }
  }

  // ---------- ambient embers over the abyss ----------
  abyssEmber(rect) {
    this.particles.spawn({
      pos: new THREE.Vector3(randRange(rect.x0, rect.x1), randRange(-8, -3), randRange(rect.z0, rect.z1)),
      life: randRange(1.5, 3),
      vel: new THREE.Vector3(randRange(-0.3, 0.3), randRange(0.8, 2), randRange(-0.3, 0.3)),
      size: randRange(0.08, 0.2), sizeEnd: 0.02, hot: 1.8,
      color: 0xff5020, colorEnd: 0x400804, drag: 0.2,
    });
  }

  // ---------- mid-air jump: an arcane kick-off ring under the feet ----------
  // tier 1 = double jump, tier 2 = triple — twice the mana, so twice the show.
  airJumpBurst(pos, tier = 1) {
    const count = tier === 1 ? 14 : 26;
    const color = tier === 1 ? 0xb490ff : 0xd8a0ff;
    this.particles.mark(KIND.sigil, {
      pos, color, hot: 1.6, life: 0.4 + 0.12 * tier, size: 0.7, turn: randRange(0, 6.28),
      update: (m, t) => { m.size = (0.75 + 0.35 * tier) * (0.6 + 0.4 * t); m.bb = 1; m.a = t * 1.5; m.alpha = (1 - t) * (1 - t); },
    });
    this.particles.burst(pos, count, (i) => {
      const a = (i / count) * Math.PI * 2 + randRange(-0.2, 0.2);
      const speed = randRange(3.5, 6) * (tier === 1 ? 1 : 1.5);
      return {
        pos: new THREE.Vector3(pos.x, pos.y + 0.12, pos.z),
        life: randRange(0.25, 0.5) * (tier === 1 ? 1 : 1.25),
        // flung outward and down — the wizard shoves off the air itself
        vel: new THREE.Vector3(Math.cos(a) * speed, randRange(-2.4, -0.6) * tier, Math.sin(a) * speed),
        size: randRange(0.1, 0.2) * (tier === 1 ? 1 : 1.3), sizeEnd: 0.03, hot: 2,
        color, colorEnd: 0x2a1050, drag: 2.6,
      };
    });
    this.lights.flash(new THREE.Vector3(pos.x, pos.y + 0.3, pos.z), color, 45 * tier, 5 + tier, 0.16 + 0.06 * (tier - 1));
  }

  // ---------- the wake of a swing ----------
  // A crescent of light lying in the plane of the cut, run from one end of the
  // arc to the other behind the weapon that draws it.
  _slash(origin, yaw, range, arc, life, color, hot, roll = 0.22) {
    this.particles.mark(KIND.slash, {
      pos: origin, along: _v.set(yaw, 0.34, roll), color, hot, size: range, life, b: arc / 2,
      update: (m, t) => { m.a = 1 - (1 - t) * (1 - t); m.alpha = t < 0.5 ? 1 : 2 - 2 * t; },
    });
  }

  // ---------- Staff Strike: a crescent sweep carved in front of the mage ----------
  staffSweep(origin, yaw, range, arc, color = 0xc9a6ff) {
    this._slash(origin, yaw, range, arc, 0.3, color, 0.9);
    // sparks thrown off the head of the staff, along the arc
    this.particles.burst(origin, 12, () => {
      const a = yaw + randRange(-arc / 2, arc / 2), r = range * randRange(0.55, 0.95);
      return {
        pos: _w.set(origin.x + Math.sin(a) * r, origin.y + randRange(-0.2, 0.25), origin.z + Math.cos(a) * r),
        life: randRange(0.16, 0.4), hot: 2,
        vel: _v.set(Math.sin(a), randRange(0, 0.7), Math.cos(a)).multiplyScalar(randRange(1.5, 4)),
        size: randRange(0.07, 0.15), sizeEnd: 0.02,
        color, colorEnd: 0x2a1050, drag: 2.6,
      };
    });
    this.lights.flash(_w.set(origin.x + Math.sin(yaw) * 1.8, origin.y + 0.4, origin.z + Math.cos(yaw) * 1.8), color, 22, 6, 0.12);
  }

  // ---------- Mana Shield ----------
  // A demon leaning into the ward: a few sparks struck off its own body, cheap
  // enough to fire for every demon inside the bubble on every beat.
  wardBite(pos, color = 0xe6dcff) {
    this.particles.burst(pos, 5, () => ({
      pos, life: randRange(0.12, 0.3),
      vel: new THREE.Vector3(randRange(-1, 1), randRange(0, 1.2), randRange(-1, 1)).multiplyScalar(randRange(2, 5)),
      size: randRange(0.06, 0.132), hot: 1.8, sizeEnd: 0.02,
      color, colorEnd: 0x2a1050, gravity: 3, drag: 2.4,
    }));
  }

  // The ward discharging, once per beat that actually landed — a thin ring
  // rolled out from the bubble's own edge (two thirds of the quad's half-size).
  wardPulse(center, radius, color = 0xa080ff) {
    this.particles.mark(KIND.ring, {
      pos: center, color, hot: 0.7, life: 0.34, size: radius * 1.5,
      update: (m, t) => { m.a = 0.66 + 0.34 * t; m.alpha = 0.6 * (1 - t); },
    });
  }

  // ---------- Onikiri ----------
  // The cut. Same crescent grammar as the staff sweep, but doubled: a pale
  // steel arc with a crimson edge riding just outside it and dying later, so the
  // two read as one stroke rather than a stamped cone.
  bladeSweep(origin, yaw, range, arc, color = 0xffe0c0, edgeColor = 0xff4a3a) {
    this._slash(origin, yaw, range * 1.02, arc, 0.24, color, 1.5);
    this._slash(origin, yaw, range * 1.12, arc, 0.36, edgeColor, 1.3);

    // the blood the edge throws, flung along the arc and falling
    this.particles.burst(origin, 16, () => {
      const a = yaw + randRange(-arc / 2, arc / 2);
      const r = range * randRange(0.55, 1.0);
      return {
        pos: _w.set(origin.x + Math.sin(a) * r, origin.y + randRange(-0.25, 0.3), origin.z + Math.cos(a) * r),
        life: randRange(0.16, 0.42), hot: 2,
        vel: _v.set(Math.sin(a), randRange(0.2, 1.2), Math.cos(a)).multiplyScalar(randRange(3, 8)),
        size: randRange(0.08, 0.17), sizeEnd: 0.02,
        color: 0xfff0e0, colorEnd: edgeColor, gravity: 9, drag: 2.2,
      };
    });
    this.lights.flash(_w.set(origin.x + Math.sin(yaw) * 2, origin.y + 0.4, origin.z + Math.cos(yaw) * 2), color, 34, 8, 0.11);
  }

  // Claimed from the stone: a ring of steel light snapping shut on the mage.
  bladeClaim(pos, color = 0xff4a3a) {
    this.particles.mark(KIND.ring, {
      pos, color, hot: 1.6, life: 0.5, size: 4.6,
      update: (m, t) => { m.a = 0.94 * (1 - t) + 0.1; m.alpha = 3.6 * t * (1 - t); },   // closes inward, unlike an explosion
    });
    this.particles.burst(pos, 26, () => ({
      pos, life: randRange(0.4, 0.9),
      vel: new THREE.Vector3(randRange(-1, 1), randRange(0.2, 1.3), randRange(-1, 1)).normalize().multiplyScalar(randRange(3, 9)),
      size: randRange(0.084, 0.18), hot: 1.8, sizeEnd: 0.03,
      color: 0xfff0e0, colorEnd: color, gravity: 7, drag: 1.8,
    }));
    this.lights.flash(pos, color, 260, 16, 0.5);
  }

  // The binding fails: the same ring, run outward and dying, plus embers off
  // the hand where the steel was.
  bladeLapse(pos, color = 0xff4a3a) {
    this.particles.mark(KIND.ring, {
      pos, color, life: 0.45, size: 2.8,
      update: (m, t) => { m.a = 0.2 + 0.75 * t; m.alpha = 0.7 * (1 - t); },
    });
    this.particles.burst(pos, 12, () => ({
      pos, life: randRange(0.5, 1.1),
      vel: new THREE.Vector3(randRange(-0.8, 0.8), randRange(0.4, 1.4), randRange(-0.8, 0.8)),
      size: randRange(0.048, 0.096), hot: 1.8, sizeEnd: 0.02,
      color, colorEnd: 0x2a1010, drag: 1.4,
    }));
    this.lights.flash(pos, color, 70, 8, 0.3);
  }

  // ---------- life relic spent ----------
  // Everything else in the arena blows outward. A relic reads inward: rings
  // closing onto the mage, embers rising instead of falling, and a light warm
  // enough to be legible through the low-HP vignette that is (still) up.
  lifeBloom(pos, color = 0xff4058, full = false) {
    const rings = full ? 2 : 1;
    for (let i = 0; i < rings; i++) {
      const delay = i * 0.14;
      this.particles.mark(KIND.ring, {
        pos, color: i === 0 ? color : 0xffe0d0, life: 0.55 + delay, size: full ? 4 : 2.8, alpha: 0,
        update: (m, t) => {
          const u = Math.max(0, (t * (0.55 + delay) - delay) / 0.55);
          m.a = 0.95 * (1 - u) + 0.12;
          m.alpha = 2.8 * u * (1 - u);
        },
      });
    }
    // The pillar a font throws when it empties itself into the mage.
    if (full) {
      this.particles.mark(KIND.shaft, {
        pos: _w.set(pos.x, pos.y + 3.4, pos.z), along: _v.set(0, 8, 0), color, hot: 2.4, size: 1.3, life: 0.75,
        update: (m, t) => { m.size = 1.3 - t * 0.7; m.alpha = (1 - t) * (1 - t); },
      });
    }
    this.particles.burst(pos, full ? 34 : 18, () => ({
      pos, life: randRange(0.5, 1.2),
      vel: new THREE.Vector3(randRange(-1, 1), randRange(1.2, 3.4), randRange(-1, 1))
        .multiplyScalar(randRange(1.2, 2.6)),
      size: randRange(0.06, 0.144), hot: 1.8, sizeEnd: 0.02,
      color: 0xfff0f0, colorEnd: color, gravity: -1.2, drag: 1.5,
    }));
    this.lights.flash(pos, color, full ? 150 : 70, full ? 14 : 9, full ? 0.5 : 0.32);
  }

  // ---------- Demon Form ----------
  // The change. Every other big effect in this game blows outward from a point
  // in fire; this one has to go the other way and in the wrong colour, because
  // what is arriving is a BLACK SOUL. So: the light around the mage is dragged
  // in and swallowed, a column of dark closes over them, and the only thing
  // thrown outward is one cold pale ring — the same wan periwinkle as the souls
  // the thing will spend the next sixteen seconds throwing. No embers, nothing
  // orange, nothing that could be mistaken for the fire the demons are made of.
  demonRise(pos, eyeColor = 0xff3a1e, soulColor = 0xb9c6ff) {
    const foot = new THREE.Vector3(pos.x, pos.y + 0.05, pos.z);

    // The shroud: black smoke standing over the mage in a column, which drops and
    // winds itself tight onto what is left. It is deliberately NOT light - the
    // one effect in this file that takes light away, because that is the idea.
    for (let i = 0; i < 18; i++) {
      const h = (i + 0.5) / 18, a0 = i * 2.4;
      this.particles.mark(KIND.smoke, {
        color: 0x05040a, life: 0.85, a: a0,
        update: (m, t) => {
          const r = 1.35 * (1 - t) * (1 - t), a = a0 + t * 4.5;
          m.x = pos.x + Math.cos(a) * r;
          m.y = pos.y + 0.2 + h * 4.4 * (1 - t * 0.5);
          m.z = pos.z + Math.sin(a) * r;
          m.size = 1.15 - t * 0.4;
          m.age = 0.06 + 0.7 * t * t;   // its own clock: it thins only at the end
        },
      });
    }

    // The cold ring, closing onto the feet as the body changes, then one thrown
    // outward half a beat later as the thing that arrived takes the room.
    this.particles.mark(KIND.shock, {
      pos: foot, color: soulColor, hot: 0.55, life: 0.5, size: 7.5, alpha: 0,
      update: (m, t) => { m.a = 1 - t * 0.92; m.alpha = 3.4 * t * (1 - t); },
    });
    this.particles.mark(KIND.shock, {
      pos: foot, color: soulColor, hot: 0.8, life: 0.95, size: 13, alpha: 0,
      update: (m, t) => {
        const u = Math.max(0, (t * 0.95 - 0.32) / 0.63);
        m.a = 1 - (1 - u) * (1 - u);
        m.alpha = u <= 0 ? 0 : (1 - u) * (1 - u);
      },
    });

    // Motes dragged INWARD off the floor and up into the change — the room's own
    // light being pulled into it — and then a black exhale of smoke, which is
    // the only thing that comes back out.
    this.particles.burst(foot, 30, () => {
      const a = randRange(0, Math.PI * 2), r = randRange(1.4, 4.4);
      return {
        pos: new THREE.Vector3(foot.x + Math.cos(a) * r, foot.y + randRange(0, 0.7), foot.z + Math.sin(a) * r),
        life: randRange(0.3, 0.6),
        vel: new THREE.Vector3(-Math.cos(a) * r * 2.4, randRange(2, 5), -Math.sin(a) * r * 2.4),
        size: randRange(0.09, 0.18), sizeEnd: 0.02, hot: 1.7,
        color: soulColor, colorEnd: 0x0a0a1c, drag: 1.4,
      };
    });
    this.particles.burst(foot, 26, () => ({
      pos: new THREE.Vector3(foot.x, foot.y + randRange(0.4, 2), foot.z),
      life: randRange(0.7, 1.5),
      vel: new THREE.Vector3(randRange(-1, 1), randRange(0.1, 1), randRange(-1, 1)).normalize().multiplyScalar(randRange(3, 8)),
      kind: KIND.smoke, size: 0.25, sizeEnd: randRange(0.6, 1.1),
      // dark smoke: it starts as the shroud's own near-black and dies darker
      color: 0x0d0b18, colorEnd: 0x040308, gravity: -0.6, drag: 2.2, alpha: 0.8,
    }));
    // Two coals opening in the dark, and nothing else warm anywhere in the cast:
    // light enough for the hood they are in, and too little to redden the air.
    this.lights.flash(new THREE.Vector3(pos.x, pos.y + 1.9, pos.z), eyeColor, 14, 2.6, 0.5);
    this.post?.punch(0.55);
  }

  // What the wraith sheds while it holds: a slow drip of dark smoke off the
  // shroud with the occasional cold wisp caught in it. Called on a beat rather
  // than per frame (see DemonForm.update) — this is a sixteen-second effect, so
  // it has to cost nearly nothing per tick.
  demonAura(pos, soulColor = 0xb9c6ff) {
    const cold = Math.random() < 0.25;
    this.particles.spawn({
      pos: new THREE.Vector3(pos.x + randRange(-0.4, 0.4), pos.y + randRange(0.3, 1.9), pos.z + randRange(-0.4, 0.4)),
      life: randRange(0.5, 1.1) * (cold ? 1 : 1.4),
      vel: new THREE.Vector3(randRange(-0.3, 0.3), randRange(-0.9, -0.2), randRange(-0.3, 0.3)),
      kind: cold ? KIND.spark : KIND.smoke,
      size: cold ? randRange(0.08, 0.16) : 0.16, sizeEnd: cold ? 0.02 : randRange(0.35, 0.55),
      color: cold ? soulColor : 0x0a0813, colorEnd: 0x050409,
      gravity: -0.4, drag: 1.6, alpha: cold ? 0.8 : 0.6,
    });
  }

  // The form breaking: the shroud comes apart upward as cold smoke and one ring
  // rolls out. Much quieter than the change — this is a thing letting go.
  demonBreak(pos, color = 0xb9c6ff) {
    const foot = new THREE.Vector3(pos.x, pos.y + 0.05, pos.z);
    this.particles.mark(KIND.shock, {
      pos: foot, color, hot: 1.1, life: 0.55, size: 5,
      update: (m, t) => { m.a = 0.15 + 0.85 * t; m.alpha = 0.7 * (1 - t); },
    });
    this.particles.burst(foot, 24, () => ({
      pos: new THREE.Vector3(foot.x + randRange(-0.45, 0.45), foot.y + randRange(0.3, 2), foot.z + randRange(-0.45, 0.45)),
      life: randRange(0.6, 1.4),
      vel: new THREE.Vector3(randRange(-0.9, 0.9), randRange(0.9, 2.4), randRange(-0.9, 0.9)),
      kind: KIND.smoke, size: 0.22, sizeEnd: randRange(0.45, 0.8),
      color: 0x0f0c1a, colorEnd: 0x4a5270, gravity: -0.9, drag: 1.3, alpha: 0.75, warm: 0.2,
    }));
    this.lights.flash(new THREE.Vector3(pos.x, pos.y + 1.2, pos.z), color, 70, 9, 0.35);
  }

  // A soul being torn off a claw. Deliberately tiny — this fires twice every
  // 0.3 s for the whole descent, so it has to be affordable a hundred times.
  soulBirth(pos, color = 0xb9c6ff) {
    this.particles.burst(pos, 5, () => ({
      pos, life: randRange(0.12, 0.28),
      vel: new THREE.Vector3(randRange(-1, 1), randRange(-0.2, 1), randRange(-1, 1)).multiplyScalar(randRange(1.5, 3.5)),
      size: randRange(0.06, 0.12), hot: 1.7, sizeEnd: 0.02,
      color: 0xffffff, colorEnd: color, drag: 3,
    }));
  }

  // The wisp behind a soul in flight. It rises and slows instead of falling:
  // everything else in this arena is thrown, and this is the one projectile
  // whose tail should look like it is being *left behind* rather than trailed.
  soulTrail(pos) {
    this.particles.spawn({
      pos, life: randRange(0.3, 0.55),
      vel: new THREE.Vector3(randRange(-0.3, 0.3), randRange(0.3, 0.9), randRange(-0.3, 0.3)),
      size: randRange(0.096, 0.168), hot: 1.7, sizeEnd: 0.02,
      color: 0xdce6ff, colorEnd: 0x2a3a80, gravity: -0.6, drag: 2.2,
    });
  }

  // A soul finding what it was looking for: a small cold splash driven into the
  // body rather than blown off it, so a strike reads as being *entered*.
  soulStrike(pos, into) {
    const dir = new THREE.Vector3().subVectors(into, pos);
    if (dir.lengthSq() > 1e-6) dir.normalize(); else dir.set(0, 1, 0);
    this.particles.burst(pos, 9, () => ({
      pos, life: randRange(0.16, 0.36),
      vel: new THREE.Vector3(
        dir.x * randRange(1, 4) + randRange(-1.6, 1.6),
        dir.y * randRange(1, 4) + randRange(-0.4, 1.6),
        dir.z * randRange(1, 4) + randRange(-1.6, 1.6)
      ),
      size: randRange(0.072, 0.156), hot: 1.7, sizeEnd: 0.02,
      color: 0xf2f5ff, colorEnd: 0x3050a0, drag: 3.2,
    }));
  }

  // Out of time: a soul that never found anything comes apart into cold motes.
  soulFade(pos) {
    this.particles.burst(pos, 6, () => ({
      pos, life: randRange(0.3, 0.7),
      vel: new THREE.Vector3(randRange(-0.6, 0.6), randRange(0.2, 1.2), randRange(-0.6, 0.6)),
      size: randRange(0.06, 0.12), hot: 1.7, sizeEnd: 0.01,
      color: 0xb9c6ff, colorEnd: 0x141c38, gravity: -0.4, drag: 1.8,
    }));
  }

  dashPuff(pos, dir) {
    this.particles.burst(pos, 4, () => ({
      kind: KIND.smoke, color: 0x57496e, colorEnd: 0x2a2438, alpha: 0.42, warm: 0.3,
      pos, life: randRange(0.4, 0.7),
      vel: _v.set(-dir.x * randRange(2, 5) + randRange(-1, 1), randRange(0.2, 0.9), -dir.z * randRange(2, 5) + randRange(-1, 1)),
      size: 0.24, sizeEnd: randRange(0.5, 0.8), drag: 2.4,
    }));
    this.particles.burst(pos, 7, () => ({
      pos, life: randRange(0.15, 0.35), hot: 1.8, stretch: 0.05,
      vel: _v.set(-dir.x * randRange(4, 10) + randRange(-1, 1), randRange(0, 1.4), -dir.z * randRange(4, 10) + randRange(-1, 1)),
      size: randRange(0.06, 0.12), sizeEnd: 0.02, color: 0xb8a0ff, colorEnd: 0x2a1850, drag: 2,
    }));
  }
}

const FIRE = 0xff7a2a;
// Scratch, and safe to hand straight to spawn(), mark() and _arc(): all of them
// copy what they are given.
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();

const UP = new THREE.Vector3(0, 1, 0);
// The rod carries ~2.4 turns; ~20 samples a turn is where the spiral stops
// stairstepping. 2 strands x 49 x 2 verts is a few hundred vertices a bolt —
// less than the single 145-segment shaft the held channel used to draw.
const COIL_SEGMENTS = 48;
// Below RIBBON_MIN_SIN the camera-facing cross product is numerical noise, so
// the ribbon frame is blended toward the coil's own outward radial instead of
// snapping to an arbitrary axis. The radial is exactly perpendicular to the
// helix tangent everywhere, so it is a legal frame rather than a patch, and it
// is what the cross product converges to in the limit — the handover is
// invisible instead of a pop.
const RIBBON_MIN_SIN = 0.34;
const _coilPath = [];
const _coilRad = [];
const _hxSide = new THREE.Vector3();
const _hxUp = new THREE.Vector3();
const _hxTmp = new THREE.Vector3();
const _wrSeg = new THREE.Vector3();
const _wrView = new THREE.Vector3();
const _wrSide = new THREE.Vector3();

const BEAM_POINTS = 25;
const _beamPath = [];
const _bDir = new THREE.Vector3();
const _bPerpA = new THREE.Vector3();
const _bPerpB = new THREE.Vector3();

// How far, and which way, each point of a thread is off the straight line: two
// numbers a point, halving the way again and again as lightning does, and
// nothing at either end so the bolt never lets go of the hand or of the demon it
// is burning.
function bendThread(out) {
  const n = BEAM_POINTS;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1), hold = Math.min(1, Math.sin(Math.PI * t) * 1.6);
    out[i * 2] = hold; out[i * 2 + 1] = hold;
  }
  for (let axis = 0; axis < 2; axis++) {
    const at = _bend;
    at[0] = at[24] = 0;
    let amp = 1;
    for (let step = 8; step >= 1; step >>= 1, amp *= 0.55) {
      if (step === 8) { for (let i = 8; i < 24; i += 8) at[i] = randRange(-1, 1); continue; }
      for (let i = step; i < 24; i += step * 2) at[i] = (at[i - step] + at[i + step]) / 2 + randRange(-1, 1) * amp;
    }
    for (let i = 0; i < n; i++) out[i * 2 + axis] *= at[i];
  }
}
const _bend = new Float32Array(BEAM_POINTS);

// The quad strip the braid is built on. Two verts a sample, a v running 0..1
// down its length, indexed once at construction.
function makeRibbonGeometry(n) {
  const geo = new THREE.BufferGeometry();
  const pos = new THREE.BufferAttribute(new Float32Array(n * 2 * 3), 3);
  pos.setUsage(THREE.DynamicDrawUsage); // rewritten every frame
  geo.setAttribute('position', pos);
  const uv = new THREE.BufferAttribute(new Float32Array(n * 2 * 2), 2);
  const index = [];
  for (let i = 0; i < n; i++) {
    const v = i / (n - 1);
    uv.setXY(i * 2, 0, v);
    uv.setXY(i * 2 + 1, 1, v);
    if (i < n - 1) {
      const a = i * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  geo.setAttribute('uv', uv);
  geo.setIndex(index);
  return geo;
}

// Camera-facing ribbon for a helical path, guarded against the end-on case.
// `radial` is the coil's outward unit vector at each sample; see RIBBON_MIN_SIN.
// The sign is taken from the axis rather than from the (noisy) cross product,
// because a sign flip between adjacent samples bowties the strip.
function writeHelixRibbon(geo, path, radial, axis, camera, halfWidth) {
  const attr = geo.attributes.position;
  const camPos = camera.position;
  const flip = _wrView.subVectors(path[0], camPos).dot(axis) < 0 ? -1 : 1;
  for (let i = 0; i < path.length; i++) {
    const p = path[i];
    _wrSeg.subVectors(path[Math.min(i + 1, path.length - 1)], path[Math.max(i - 1, 0)]).normalize();
    _wrView.subVectors(p, camPos).normalize();
    _wrSide.crossVectors(_wrSeg, _wrView);
    // both inputs are unit, so |cross| IS the sine of the angle between them
    const sin = _wrSide.length();
    const r = radial[i];
    if (sin < RIBBON_MIN_SIN) {
      // blend, don't switch: pure cross at the threshold, pure radial at zero
      const k = sin / RIBBON_MIN_SIN;
      if (sin > 1e-6) _wrSide.multiplyScalar(k / sin);
      else _wrSide.set(0, 0, 0);
      _wrSide.x += r.x * flip * (1 - k);
      _wrSide.y += r.y * flip * (1 - k);
      _wrSide.z += r.z * flip * (1 - k);
      if (_wrSide.lengthSq() < 1e-8) _wrSide.copy(r);
    }
    _wrSide.normalize().multiplyScalar(halfWidth);
    attr.setXYZ(i * 2, p.x - _wrSide.x, p.y - _wrSide.y, p.z - _wrSide.z);
    attr.setXYZ(i * 2 + 1, p.x + _wrSide.x, p.y + _wrSide.y, p.z + _wrSide.z);
  }
  attr.needsUpdate = true;
}

// Cross-section of the braid. Neutral white, unlike the bolt's blue one, so the
// strand and core materials can tint the same map to two different greens.
function makeFilamentTexture(w = 64) {
  const c = document.createElement('canvas');
  c.width = w; c.height = 4;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, 'rgba(255,255,255,0)');
  grad.addColorStop(0.3, 'rgba(255,255,255,0.4)');
  grad.addColorStop(0.48, 'rgba(255,255,255,1)');
  grad.addColorStop(0.52, 'rgba(255,255,255,1)');
  grad.addColorStop(0.7, 'rgba(255,255,255,0.4)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, w, 4);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

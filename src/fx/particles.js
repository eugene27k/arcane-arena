import * as THREE from 'three';
import { KIND, ON_FLOOR, createVfxMaterial } from './vfxShader.js';

// Everything in the arena that glows, burns, smokes or lies scorched on the
// floor for a moment: one buffer of quads, one material, one draw call. A quad
// is either *thrown* or *placed*.
//
//   spawn()   thrown: it has a velocity and a lifetime and is flown from here
//   mark()    placed: somebody owns it, moves it and lets it go (or gives it a
//             lifetime and a function to be shaped by) - a bolt in flight, the
//             circle a rock is about to land on, the light over a relic
//
// Smoke hides what is behind it and fire does not, so the quads have to go out
// far to near. There are a few hundred at most and nobody can tell which of two
// puffs a hand's breadth apart is in front, so they are dropped into bins by
// distance instead of being sorted.
const MAX = 3000;
const STRIDE = 16;          // four vec4s, see vfxShader.js
const BINS = 64;
const EXPOSURE = 0.022;     // seconds: how long a streak a flying spark leaves
const SPARK = 0.22;         // metres of half-size per unit of a spark's `size`

const _c = new THREE.Color();

// One placed quad. Whoever asked for it writes to it freely.
export class Mark {
  constructor(kind, o) {
    this.kind = kind;
    this.x = 0; this.y = 0; this.z = 0;
    this.size = o.size ?? 1;
    this.ax = o.turn ?? 0; this.ay = 0; this.az = 0;   // on the floor ax is a turn
    this.r = 1; this.g = 1; this.b = 1;
    this.alpha = o.alpha ?? 1;
    this.age = 0;
    this.seed = o.seed ?? Math.random();
    this.a = o.a ?? 0; this.bb = o.b ?? 0;             // what they mean is the kind's business
    this.life = this.maxLife = o.life ?? Infinity;
    this.update = o.update ?? null;
    this.live = true;
    if (o.pos) this.at(o.pos);
    if (o.along) this.along(o.along);
    this.tint(o.color ?? 0xffffff, o.hot ?? 1);
  }

  at(p) { this.x = p.x; this.y = p.y; this.z = p.z; return this; }
  along(v) { this.ax = v.x; this.ay = v.y; this.az = v.z; return this; }
  // `hot` takes the colour past what a screen can show, which is what blooms
  tint(hex, hot = 1) {
    _c.set(hex);
    this.r = _c.r * hot; this.g = _c.g * hot; this.b = _c.b * hot;
    return this;
  }
  free() { this.live = false; }
}

export class ParticleSystem {
  constructor(scene, camera = null) {
    this.camera = camera;
    this.thrown = [];
    this.marks = [];
    this._spare = [];
    this._items = [];
    this._bin = new Uint8Array(MAX);
    this._at = new Uint32Array(BINS + 1);

    const quad = new THREE.InstancedBufferGeometry();
    quad.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    quad.setIndex([0, 1, 2, 0, 2, 3]);
    this.data = new Float32Array(MAX * STRIDE);
    this.buffer = new THREE.InstancedInterleavedBuffer(this.data, STRIDE).setUsage(THREE.DynamicDrawUsage);
    ['iPlace', 'iAlong', 'iColor', 'iArgs'].forEach((name, i) => {
      quad.setAttribute(name, new THREE.InterleavedBufferAttribute(this.buffer, 4, i * 4));
    });
    quad.instanceCount = 0;
    this.mesh = new THREE.Mesh(quad, createVfxMaterial());
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;     // over the torches' glow and the glass
    scene.add(this.mesh);
  }

  // opts: pos, vel, life, size, sizeEnd, color, colorEnd, gravity, drag, alpha
  //       kind (spark unless told otherwise), hot, spin, warm, stretch
  // A spark's size is in its own small unit; everything else is in metres.
  spawn(o) {
    if (this.thrown.length + this.marks.length >= MAX) return;
    const p = this._spare.pop() ?? {};
    const kind = p.kind = o.kind ?? KIND.spark, unit = kind === KIND.spark ? SPARK : 1;
    p.x = o.pos.x; p.y = o.pos.y; p.z = o.pos.z;
    p.vx = o.vel?.x ?? 0; p.vy = o.vel?.y ?? 0; p.vz = o.vel?.z ?? 0;
    p.life = p.maxLife = o.life ?? 1;
    p.s0 = (o.size ?? 0.3) * unit; p.s1 = (o.sizeEnd ?? (o.size ?? 0.3) * 0.3) * unit;
    const hot = o.hot ?? 1;
    _c.set(o.color ?? 0xffffff); p.r0 = _c.r * hot; p.g0 = _c.g * hot; p.b0 = _c.b * hot;
    if (o.colorEnd !== undefined) _c.set(o.colorEnd);
    p.r1 = _c.r * hot; p.g1 = _c.g * hot; p.b1 = _c.b * hot;
    p.gravity = o.gravity ?? 0; p.drag = o.drag ?? 0;
    p.strength = o.alpha ?? 1;
    p.stretch = kind === KIND.spark ? o.stretch ?? EXPOSURE : 0;
    p.seed = Math.random();
    p.a = kind === KIND.spark ? 0 : Math.random() * 6.283;   // turn, for a puff
    p.spin = o.spin ?? (kind === KIND.spark ? 0 : (Math.random() - 0.5) * 1.2);
    p.bb = o.warm ?? 0;
    this.thrown.push(p);
  }

  burst(pos, count, optsFn) {
    for (let i = 0; i < count; i++) this.spawn(optsFn(i));
  }

  mark(kind, opts = {}) {
    const m = new Mark(kind, opts);
    this.marks.push(m);
    return m;
  }

  update(dt) {
    const items = this._items;
    items.length = 0;

    let w = 0;
    for (const m of this.marks) {
      m.life -= dt;
      if (!m.live || m.life <= 0) { m.live = false; continue; }
      if (m.maxLife !== Infinity) {
        m.age = 1 - m.life / m.maxLife;
        m.update?.(m, m.age);
      }
      this.marks[w++] = m;
      if (m.alpha > 0.002 && m.size > 0) items.push(m);
    }
    this.marks.length = w;

    const ps = this.thrown;
    w = 0;
    for (const p of ps) {
      p.life -= dt;
      if (p.life <= 0) { this._spare.push(p); continue; }
      p.vy -= p.gravity * dt;
      if (p.drag > 0) {
        const f = Math.max(0, 1 - p.drag * dt);
        p.vx *= f; p.vy *= f; p.vz *= f;
      }
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      ps[w++] = p;

      const t = p.age = 1 - p.life / p.maxLife;
      p.r = p.r0 + (p.r1 - p.r0) * t; p.g = p.g0 + (p.g1 - p.g0) * t; p.b = p.b0 + (p.b1 - p.b0) * t;
      if (p.kind === KIND.spark) {
        p.size = p.s0 + (p.s1 - p.s0) * t;
        p.alpha = p.strength * (t < 0.15 ? t / 0.15 : 1 - (t - 0.15) / 0.85);
        p.ax = p.vx * p.stretch; p.ay = p.vy * p.stretch; p.az = p.vz * p.stretch;
      } else {
        // gas does its growing at once and then only drifts
        p.size = p.s0 + (p.s1 - p.s0) * (1 - (1 - t) * (1 - t));
        p.alpha = p.strength;
        p.a += p.spin * dt;
        p.ax = p.ay = p.az = 0;
      }
      items.push(p);
    }
    ps.length = w;
    this._write();
  }

  _write() {
    const items = this._items, n = Math.min(items.length, MAX), bin = this._bin, at = this._at, eye = this.camera?.position;
    at.fill(0);
    for (let i = 0; i < n; i++) {
      const o = items[i];
      let k = 0;                                     // what lies on the floor goes first
      if (o.kind < ON_FLOOR && eye) {
        const d = Math.hypot(o.x - eye.x, o.y - eye.y, o.z - eye.z);
        k = BINS - 1 - Math.min(BINS - 2, Math.floor(Math.sqrt(d) * 7.5));
      }
      bin[i] = k;
      at[k + 1]++;
    }
    for (let k = 1; k <= BINS; k++) at[k] += at[k - 1];
    const d = this.data;
    for (let i = 0; i < n; i++) {
      const o = items[i];
      let j = at[bin[i]]++ * STRIDE;
      d[j++] = o.x; d[j++] = o.y; d[j++] = o.z; d[j++] = o.size;
      d[j++] = o.ax; d[j++] = o.ay; d[j++] = o.az; d[j++] = o.kind;
      d[j++] = o.r; d[j++] = o.g; d[j++] = o.b; d[j++] = o.alpha;
      d[j++] = o.age; d[j++] = o.seed; d[j++] = o.a; d[j] = o.bb;
    }
    this.mesh.geometry.instanceCount = n;
    this.buffer.clearUpdateRanges();
    if (n) { this.buffer.addUpdateRange(0, n * STRIDE); this.buffer.needsUpdate = true; }
  }

  clear() {
    this.thrown.length = 0;
    for (const m of this.marks) m.live = false;
    this.marks.length = 0;
  }
}

// Fixed-size rig of point lights for every dynamic light in the game — muzzle
// flashes, explosions, spawn portals, bolts in flight, the held beam, the Mega
// Blast sun, and the beacons over dropped relics.
//
// Every slot is added to the scene at construction and is then never removed,
// never hidden, and never re-added. That is not tidiness, it is the whole
// point: three bakes the scene's light *counts* into each material's program
// cache key, so a single point light appearing or vanishing re-keys every lit
// material in the arena and recompiles it from source. A wave opening nine
// portals used to cost seconds of frozen frames that way. An idle slot sits at
// intensity zero instead — a few ALU ops per fragment, and no recompiles ever.
//
// Sustained users take a slot with acquire(), drive it each frame with hold(),
// and hand it back with release(). A slot can be revoked under a low-priority
// holder when something more important needs one; the stale handle then goes
// quietly inert rather than writing over the new owner.
//
// The rig is deliberately small. A point light costs the fragment shader real
// work on every lit pixel whether or not it is switched on, and measured on an
// M4 that is around a millisecond per light in a busy frame — so the budget is
// sized to what the game actually asks for. Sampling a full run, all but a
// fraction of frames want zero or one dynamic light; only the burst of portals
// that opens a wave wants more, and there the ones that miss out still have
// their emissive ring and its bloom. Four slots leaves the resting scene close
// to where it was before the rig existed and is *cheaper* than the old code in
// the middle of a fight, where six flashes could be lit at once.
// A flash is asked for in the units the hall's own lamps are measured in, and
// they have the whole hall to fill. This is what one is worth beside them.
const FLASH = 0.6;

export class LightPool {
  constructor(scene, count = 4) {
    this.slots = [];
    for (let i = 0; i < count; i++) {
      const light = new THREE.PointLight(0xffffff, 0, 20, 2);
      light.castShadow = false;
      scene.add(light);
      this.slots.push({ light, gen: 0, time: 0, duration: 1, peak: 0, held: false, prio: -1 });
    }
  }

  _free(s) {
    s.held = false;
    s.prio = -1;
    s.time = 0;
    s.peak = 0;
    s.light.intensity = 0;
  }

  // Pick a slot for a request of the given priority: an idle one first, then
  // the flash closest to burning out, then the weakest sustained holder — but
  // only if the newcomer actually outranks it. Returns null when everything in
  // the rig matters more than what is asking.
  _claim(prio, evict = true) {
    let best = null;
    for (const s of this.slots) {
      if (!s.held && s.time <= 0) { best = s; break; }
    }
    if (!best && evict) {
      for (const s of this.slots) {
        if (s.held) continue;
        if (!best || s.time < best.time) best = s;
      }
    }
    if (!best && evict) {
      for (const s of this.slots) {
        if (s.prio < prio && (!best || s.prio < best.prio)) best = s;
      }
    }
    if (!best) return null;
    best.gen++; // revoke whatever handle was pointing here
    return best;
  }

  // ---------- transient flashes ----------
  flash(pos, color, intensity = 60, distance = 16, duration = 0.35) {
    const s = this._claim(0);
    if (!s) return;
    s.held = false;
    s.prio = 0;
    s.light.position.copy(pos);
    s.light.color.setHex(color);
    s.light.distance = distance;
    s.peak = intensity;
    s.duration = duration;
    s.time = duration;
  }

  // ---------- sustained holds ----------
  // prio ranks what may evict what: flashes 0, bolts in flight 1, the beacon
  // over a dropped relic 2, spawn portals 3, and the beam or the gathering Mega
  // Blast 4 — what the player is holding wins over what the room is doing.
  acquire(prio = 1) {
    const s = this._claim(prio);
    // A handle is still worth having when the rig is full: hold() takes a slot
    // back for it as soon as one frees, so a beacon that lost its light to a
    // wave of portals lights up again when they close.
    const h = { slot: s, gen: s ? s.gen : -1, prio };
    if (s) this._seat(s, prio);
    return h;
  }

  _seat(s, prio) {
    s.held = true;
    s.prio = prio;
    s.time = 0;
    s.peak = 0;
    s.light.intensity = 0;
  }

  alive(h) {
    return !!h && !!h.slot && h.slot.gen === h.gen;
  }

  // Drive a held slot, re-seating the handle first if it was turned out by
  // something more important and a slot has since come free. Silently does
  // nothing while the rig is full, so a caller never has to check.
  hold(h, pos, color, intensity, distance) {
    if (!h) return;
    if (!h.slot || h.slot.gen !== h.gen) {
      // Waiting, not evicting: a holder that was turned out takes an idle slot
      // when one appears, and never cuts a live flash short to get back in.
      const s = this._claim(h.prio, false);
      if (!s) return;
      this._seat(s, h.prio);
      h.slot = s;
      h.gen = s.gen;
    }
    const l = h.slot.light;
    l.position.copy(pos);
    if (color !== undefined) l.color.setHex(color);
    if (distance !== undefined) l.distance = distance;
    l.intensity = intensity * FLASH;
  }

  release(h) {
    if (!h || !h.slot || h.slot.gen !== h.gen) return;
    const s = h.slot;
    h.slot = null;
    s.gen++;
    this._free(s);
  }

  update(dt) {
    for (const s of this.slots) {
      if (s.held || s.time <= 0) continue;
      s.time -= dt;
      const t = Math.max(0, s.time / s.duration);
      s.light.intensity = s.peak * FLASH * t * t;
      if (s.time <= 0) this._free(s);
    }
  }

  // Wave reset / run teardown: nothing keeps a slot across a scene clear.
  clear() {
    for (const s of this.slots) { s.gen++; this._free(s); }
  }
}

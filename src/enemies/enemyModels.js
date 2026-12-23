import * as THREE from 'three';
import { makeRadialGlowTexture } from '../fx/textures.js';
import { createBodyMaterial } from '../fx/charMaterials.js';
import { Sculpt } from '../fx/sculpt.js';

// The demons: sculpted once per kind at load (see sculpt.js), then given out as
// bodies that share the mesh and own nothing but a skeleton and one material.
//
// Every model is a two-level rig, like the wizard's: `root` carries the world
// transform the entity writes each frame (position + facing), and the bones
// under it carry the purely local animation. Keeping them apart is what stops an
// animation offset from overwriting the entity's real altitude.

const smooth01 = (t) => { const k = Math.min(1, Math.max(0, t)); return k * k * (3 - 2 * k); };
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);
const mix = (a, b, t) => a + (b - a) * t;
const blend = (A, B, t) => ({ ...A, c: A.c.map((v, i) => mix(v, B.c[i], t)), rough: mix(A.rough, B.rough, t), heat: mix(A.heat ?? 0, B.heat ?? 0, t) });

const HORN = { c: [0.034, 0.022, 0.018], rough: 0.55 }, HORN_TIP = { c: [0.40, 0.30, 0.19], rough: 0.38 };
const CLAW = { c: [0.010, 0.008, 0.010], rough: 0.22 };
const TOOTH = { c: [0.50, 0.42, 0.28], rough: 0.35 };
const IRON = { c: [0.052, 0.046, 0.050], rough: 0.44, metal: 0.95 };
const VOID = { c: [0.004, 0.002, 0.002], rough: 1 };
const horn = (t) => blend(HORN, HORN_TIP, smooth01((t - 0.35) / 0.6));
const LAMP = { EYES: 0, THROAT: 1 };

// ------------------------------------------------------------------ grunt ---

// Bind pose: hunched, facing +Z, on hocks like a goat's.
const GRUNT = {
  hips: [null, 0, 0.88, -0.04],
  spine: ['hips', 0, 1.04, -0.02],
  chest: ['spine', 0, 1.24, 0.02],
  neck: ['chest', 0, 1.45, 0.11],
  head: ['neck', 0, 1.55, 0.18],
  jaw: ['head', 0, 1.535, 0.22],
  armR: ['chest', 0.32, 1.40, 0.02], elbowR: ['armR', 0.49, 1.11, -0.04], handR: ['elbowR', 0.55, 0.81, 0.085],
  armL: ['chest', -0.32, 1.40, 0.02], elbowL: ['armL', -0.49, 1.11, -0.04], handL: ['elbowL', -0.55, 0.81, 0.085],
  legR: ['hips', 0.15, 0.86, -0.02], kneeR: ['legR', 0.215, 0.52, 0.15], hockR: ['kneeR', 0.205, 0.235, -0.12],
  legL: ['hips', -0.15, 0.86, -0.02], kneeL: ['legL', -0.215, 0.52, 0.15], hockL: ['kneeL', -0.205, 0.235, -0.12],
  tail: ['hips', 0, 0.86, -0.16], tail2: ['tail', 0, 0.62, -0.40], tail3: ['tail2', 0, 0.44, -0.66],
};

let gruntMesh = null;
function sculptGrunt() {
  if (gruntMesh) return gruntMesh;
  const s = new Sculpt(GRUNT);
  const HIDE = { c: [0.070, 0.017, 0.013], rough: 0.60, heat: 0.45 };
  const BELLY = { c: [0.155, 0.044, 0.026], rough: 0.56, heat: 0.55 };
  const CHAR = { c: [0.017, 0.011, 0.011], rough: 0.54, heat: 1.0 };   // burnt black, and hottest underneath

  s.flesh(0.027, (b) => {
    // trunk: a barrel, slung low between the shoulders
    b.ball('hips', [0, 0.885, -0.03], [0.150, 0.115, 0.125]);
    b.limb('spine', [0, 0.93, -0.01], [0, 1.14, 0], 0.142, 0.172, { k: 0.07 });
    b.ball('chest', [0, 1.26, -0.005], [0.272, 0.222, 0.200], { k: 0.08 });
    b.ball('chest', [0.118, 1.318, 0.128], [0.130, 0.092, 0.076], { k: 0.022, turn: [0, 0.25, -0.18] });
    b.limb('chest', [0.055, 1.500, -0.02], [0.27, 1.430, -0.03], 0.088, 0.095, { k: 0.06 });
    b.ball('chest', [0.110, 1.350, -0.140], [0.140, 0.160, 0.085], { k: 0.05 });
    b.limb('chest', [0.205, 1.280, -0.04], [0.100, 1.020, -0.03], 0.085, 0.052, { k: 0.045 });
    for (let i = 0; i < 3; i++) b.ball('spine', [0.050, 1.118 - i * 0.076, 0.143 - i * 0.012], [0.047, 0.034, 0.031], { k: 0.012, look: BELLY });
    b.limb('neck', [0, 1.430, 0.04], [0, 1.560, 0.14], 0.120, 0.090, { k: 0.06 });
    // arms: too long, and most of it forearm
    b.ball('armR', [0.345, 1.405, 0.005], [0.128, 0.122, 0.122], { k: 0.045 });
    b.limb('armR', [0.355, 1.380, 0.005], [0.49, 1.11, -0.04], 0.085, 0.062, { k: 0.04, belly: 0.020 });
    b.limb('elbowR', [0.49, 1.11, -0.04], [0.55, 0.82, 0.08], 0.068, 0.050, { k: 0.03, belly: 0.030, look: blend(HIDE, CHAR, 0.85) });
    b.ball('handR', [0.556, 0.768, 0.105], [0.050, 0.068, 0.044], { k: 0.03, look: CHAR });
    // legs
    b.limb('legR', [0.138, 0.85, -0.03], [0.215, 0.52, 0.15], 0.118, 0.076, { k: 0.05, belly: 0.026 });
    b.limb('kneeR', [0.215, 0.52, 0.15], [0.205, 0.235, -0.12], 0.074, 0.044, { k: 0.03, belly: 0.017, look: blend(HIDE, CHAR, 0.8) });
    b.ball('kneeR', [0.218, 0.530, 0.195], [0.052, 0.062, 0.034], { k: 0.018, look: HORN });
    b.limb('hockR', [0.205, 0.235, -0.12], [0.215, 0.070, 0.02], 0.047, 0.047, { k: 0.03, look: CHAR });
    b.ball('hockR', [0.218, 0.048, 0.05], [0.064, 0.044, 0.086], { k: 0.03, look: CHAR });
    b.limb('hips', [0, 0.88, -0.12], [0, 0.70, -0.33], 0.090, 0.060, { k: 0.07 });
  }, {
    look: HIDE,
    // the hide darkens over the back and burns through down the breastbone
    paint: (p, n, L) => {
      const back = smooth01((-n[2] - 0.1) / 0.8) * 0.55, mottle = 0.86 + 0.22 * Math.sin(p[0] * 23 + p[1] * 17) * Math.sin(p[1] * 29 - p[2] * 19);
      L.c = L.c.map((v) => v * (1 - back) * mottle);
      const heart = Math.exp(-((p[0] / 0.13) ** 2 + ((p[1] - 1.24) / 0.17) ** 2)) * smooth01(n[2] / 0.6);
      L.heat = Math.min(1.8, L.heat + heart * 1.3);
    },
  });
  s.tube([[0, 0.74, -0.29], [0, 0.62, -0.40], [0, 0.50, -0.55], [0, 0.42, -0.70], [0, 0.44, -0.86]], [0.066, 0.052, 0.038, 0.026, 0.017],
    { seg: 8, bone: ['hips', 'tail', 'tail2', 'tail3', 'tail3'], look: (t) => blend(HIDE, CHAR, t), cap: false });
  s.tube([[0, 0.435, -0.83], [0, 0.445, -0.90], [0, 0.47, -1.04]], [0.012, 0.030, 0.001], { seg: 8, oval: 1.9, bone: 'tail3', look: CLAW });

  // --- head: a skull with a muzzle, a lit throat, and nothing behind the eyes
  const FACE = { c: [0.030, 0.014, 0.012], rough: 0.52, heat: 0.50 };
  s.lamp(LAMP.THROAT, () => s.flesh(0.0140, (b) => {
    b.ball('head', [0, 1.618, 0.165], [0.098, 0.104, 0.120]);
    b.limb('head', [0, 1.602, 0.235], [0, 1.576, 0.322], 0.068, 0.043, { k: 0.04 });
    b.limb('head', [0, 1.672, 0.268], [0, 1.606, 0.356], 0.024, 0.017, { k: 0.016 });
    b.limb('head', [0.020, 1.656, 0.300], [0.104, 1.706, 0.196], 0.026, 0.035, { k: 0.014, look: HORN });
    b.limb('head', [0.100, 1.618, 0.205], [0.050, 1.584, 0.306], 0.035, 0.020, { k: 0.014 });
    b.ball('head', [0.052, 1.632, 0.292], [0.031, 0.018, 0.028], { cut: true, k: 0.008, look: VOID });
    b.ball('head', [0.015, 1.594, 0.366], [0.008, 0.018, 0.015], { cut: true, k: 0.004, look: VOID });
    b.limb('jaw', [0.076, 1.532, 0.190], [0.036, 1.482, 0.302], 0.036, 0.029, { k: 0.020, look: CHAR });
    b.limb('jaw', [0, 1.515, 0.180], [0, 1.480, 0.318], 0.042, 0.029, { k: 0.025, look: CHAR });
    b.ball('head', [0, 1.523, 0.345], [0.078, 0.0135, 0.120], { cut: true, k: 0.006, look: { ...VOID, lamp: 1 } });
    b.limb('neck', [0, 1.480, 0.060], [0, 1.570, 0.140], 0.112, 0.090, { k: 0.05, look: HIDE });
  }, { look: FACE, soft: 0.012, ao: 1.25 }));
  s.lamp(LAMP.EYES, () => s.both(() => s.ball([0.051, 1.630, 0.283], [0.0175, 0.0115, 0.010], { bone: 'head', look: { ...VOID, lamp: 1 }, seg: 8, rows: 5 })));
  s.both(() => {
    // horns: out, back, and round to the front again
    s.tube([[0.066, 1.690, 0.150], [0.135, 1.745, 0.100], [0.205, 1.800, 0.050], [0.232, 1.890, 0.050], [0.205, 1.975, 0.100], [0.170, 2.010, 0.155]],
      [0.044, 0.042, 0.036, 0.028, 0.017, 0.002], { seg: 9, steps: 26, bone: 'head', look: horn, ridge: [15, 0.20] });
    s.tube([[0.094, 1.655, 0.150], [0.145, 1.660, 0.095], [0.175, 1.690, 0.050]], [0.020, 0.016, 0.001], { seg: 6, steps: 6, bone: 'head', look: HORN });
    for (const [x, y, z, h, r] of [[0.029, 1.528, 0.340, -0.046, 0.0085], [0.046, 1.532, 0.306, -0.030, 0.007], [0.011, 1.526, 0.350, -0.022, 0.006]]) {
      s.tube([[x, y + 0.008, z], [x * 1.05, y + h * 0.5, z + 0.006], [x * 0.95, y + h, z]], [r, r * 0.8, 0.001], { seg: 5, steps: 4, bone: 'head', look: TOOTH });
    }
    s.tube([[0.042, 1.500, 0.316], [0.062, 1.532, 0.338], [0.066, 1.590, 0.340]], [0.0140, 0.0115, 0.001], { seg: 6, steps: 7, bone: 'jaw', look: TOOTH });
    s.tube([[0.018, 1.498, 0.336], [0.020, 1.522, 0.344], [0.019, 1.544, 0.340]], [0.0075, 0.006, 0.001], { seg: 5, steps: 4, bone: 'jaw', look: TOOTH });
    s.tube([[0.022, 1.470, 0.318], [0.026, 1.440, 0.338], [0.024, 1.398, 0.336]], [0.017, 0.011, 0.001], { seg: 6, steps: 5, bone: 'jaw', look: HORN });

    // hands and feet end in black glass
    for (const [x, z, l] of [[0.522, 0.125, 0.90], [0.556, 0.140, 1.06], [0.590, 0.122, 0.95]]) {
      s.tube([[x, 0.735, z - 0.012], [x * 1.012, 0.735 - 0.070 * l, z + 0.030], [x * 1.008, 0.735 - 0.135 * l, z + 0.022], [x * 0.985, 0.735 - 0.205 * l, z - 0.018]],
        [0.021, 0.019, 0.0145, 0.001], { seg: 6, steps: 9, bone: 'handR', look: (t) => (t < 0.38 ? CHAR : CLAW) });
    }
    s.tube([[0.520, 0.785, 0.120], [0.492, 0.740, 0.165], [0.500, 0.680, 0.180]], [0.019, 0.015, 0.001], { seg: 6, steps: 7, bone: 'handR', look: (t) => (t < 0.3 ? CHAR : CLAW) });
    for (const x of [0.180, 0.220, 0.258]) s.tube([[x, 0.050, 0.105], [x * 1.02, 0.045, 0.160], [x * 1.02, 0.006, 0.205]], [0.024, 0.018, 0.001], { seg: 6, steps: 6, bone: 'hockR', look: CLAW });
    s.tube([[0.205, 0.245, -0.150], [0.206, 0.275, -0.205], [0.206, 0.262, -0.250]], [0.022, 0.014, 0.001], { seg: 6, steps: 5, bone: 'hockR', look: HORN });

    // bone breaking out at the shoulder and the elbow
    for (const [p, q, r, w] of [[[0.355, 1.495, -0.01], [0.405, 1.590, -0.035], [0.395, 1.690, -0.02], 0.032], [[0.425, 1.455, -0.02], [0.500, 1.510, -0.05], [0.530, 1.590, -0.05], 0.026], [[0.330, 1.480, -0.09], [0.365, 1.560, -0.155], [0.355, 1.630, -0.200], 0.024]]) {
      s.tube([p, q, r], [w, w * 0.66, 0.001], { seg: 7, steps: 9, bone: 'armR', look: horn, ridge: [5, 0.12] });
    }
    s.tube([[0.500, 1.110, -0.085], [0.530, 1.125, -0.170], [0.545, 1.170, -0.245]], [0.030, 0.019, 0.001], { seg: 7, steps: 8, bone: 'elbowR', look: horn });
    // the shackle it broke out of
    s.tube([[0.527, 0.935, 0.030], [0.536, 0.890, 0.050], [0.545, 0.845, 0.069]], [0.080, 0.077, 0.070], { seg: 12, steps: 4, bone: 'elbowR', look: IRON, cap: false });
    for (let i = 0; i < 4; i++) s.ball([0.597 + (i % 2) * 0.006, 0.875 - i * 0.034, 0.075], [i % 2 ? 0.007 : 0.013, 0.021, i % 2 ? 0.013 : 0.007], { bone: 'elbowR', look: IRON, seg: 6, rows: 4 });
  });
  // a ridge of spines down the back
  for (const [bone, y, z, l] of [['neck', 1.535, 0.030, 0.10], ['chest', 1.480, -0.085, 0.16], ['chest', 1.370, -0.190, 0.19], ['chest', 1.235, -0.180, 0.17], ['spine', 1.110, -0.140, 0.13], ['hips', 0.985, -0.140, 0.10]]) {
    s.tube([[0, y, z], [0, y + l * 0.42, z - l * 0.42], [0, y + l * 0.62, z - l]], [0.036, 0.022, 0.001], { seg: 6, steps: 7, bone, look: (t) => blend(HIDE, horn(t), smooth01(t * 4)) });
  }

  // iron girdle and what is left of a loincloth
  s.loft(24, 3, (u, v) => {
    const a = u * Math.PI * 2, r = 1 + 0.05 * Math.sin(v * Math.PI);
    return [Math.sin(a) * 0.180 * r, 0.972 - v * 0.062 - 0.030 * Math.cos(a), Math.cos(a) * 0.172 * r - 0.014];
  }, { closed: true, bone: 'hips', look: IRON });
  s.ball([0, 0.915, 0.166], [0.052, 0.050, 0.020], { bone: 'hips', look: IRON });
  const flap = (z, wide, len, out) => s.loft(8, 9, (u, v) => {
    const x = (u - 0.5) * wide * (1 - v * 0.25), torn = v > 0.85 ? (Math.sin(u * 23) * 0.5 + 0.5) * 0.07 : 0;
    return [x, 0.920 - v * len + torn, z + out * v * 0.10 + Math.sin(u * 14) * 0.012 * v - Math.abs(u - 0.5) * 0.08 * Math.sign(z)];
  }, {
    both: 0.004, look: (u, v) => ({ c: [0.060 * (1 - v * 0.6), 0.014, 0.012], rough: 0.95 }),
    bone: (u, v) => { const t = smooth01(v) * 0.7, r = 0.5 + (u - 0.5) * 0.8; return [['hips', 1 - t], ['legR', t * r], ['legL', t * (1 - r)]]; },
  });
  flap(0.166, 0.22, 0.46, 1);

  gruntMesh = { sculpt: s, geometry: s.geometry() };
  return gruntMesh;
}

function buildGruntModel() {
  const { sculpt, geometry } = sculptGrunt();
  const mat = createBodyMaterial({ detail: 'hide', scale: 2.1, depth: 0.013, glow: 0xff4a12, rim: 0x2c0b04 });
  const { mesh, bones } = Sculpt.body(sculpt, geometry, mat);
  return assemble(mesh, bones, mat, { eyes: 0xffb020, throat: 0xff5a10, glow: ['rgba(255,150,40,0.8)', 'rgba(220,50,0,0)'], at: [0, 0.075, 0.16], size: 0.55 });
}

const CROUCH = 0.55;   // how deep in the knees it carries itself

export function animateGrunt(model, anim, dt, time) {
  const { bones: b, pose, fx, eyes, throat } = model;
  if (anim.dying) return die(model, anim.deathT, dt);

  const speed = anim.speed, run = Math.min(1, speed / 4.2);
  pose.run += (run - pose.run) * ease(9, dt);
  pose.phase += dt * (1.5 + speed * 2.15);
  const R = pose.run, ph = pose.phase + pose.seed, S = Math.sin(ph), C = Math.cos(ph), idle = Math.sin(time * 1.9 + pose.seed);

  // --- the attack: rear up with both claws overhead, then bring them down
  const up = anim.windup > 0 ? smooth01((0.45 - anim.windup) / 0.16) : 0;
  const hit = anim.strike > 0 ? smooth01((0.15 - anim.strike) / 0.09) : 0;
  pose.up += ((anim.strike > 0 ? 1 - hit : up) - pose.up) * ease(anim.windup > 0 ? 22 : 30, dt);
  pose.hit += (hit - pose.hit) * ease(hit > pose.hit ? 45 : 7, dt);
  const u = pose.up, h = pose.hit, still = 1 - Math.max(u, h);

  // --- legs: a loping run on the hocks
  for (const [leg, knee, hock, s] of [[b.legR, b.kneeR, b.hockR, 0], [b.legL, b.kneeL, b.hockL, Math.PI]]) {
    const p = ph + s, fwd = Math.sin(p) * 0.62 * R * still, lift = Math.max(0, Math.cos(p)) * R * still;
    leg.rotation.x = -fwd - lift * 0.28 - CROUCH * 0.50 * (1 - u) - 0.30 * h * (s ? -1 : 1);
    leg.rotation.z = (s ? -1 : 1) * 0.10;
    knee.rotation.x = lift * 0.85 + Math.max(0, -Math.sin(p)) * 0.25 * R + CROUCH * 0.75 * (1 - u);
    hock.rotation.x = -lift * 0.35 + Math.max(0, Math.sin(p)) * 0.30 * R - CROUCH * 0.30 * (1 - u);
  }

  // --- body
  b.hips.position.y = b.hips.userData.rest.y - 0.055 * (1 - u) + (Math.abs(C) - 0.6) * 0.075 * R + idle * 0.007 + 0.02 * u - 0.08 * h;
  b.hips.position.z = b.hips.userData.rest.z - 0.08 * u + 0.16 * h;
  b.hips.rotation.set(0.10 + 0.12 * R - 0.20 * u + 0.16 * h, S * 0.16 * R, C * 0.06 * R);
  b.spine.rotation.set(0.14 + 0.06 * R - 0.32 * u + 0.24 * h + idle * 0.02, -S * 0.12 * R, 0);
  b.chest.rotation.set(0.18 + 0.05 * R - 0.44 * u + 0.26 * h + idle * 0.025, -S * 0.16 * R, -C * 0.05 * R);
  // whatever the back does, it keeps its eyes on you
  const stoop = b.hips.rotation.x + b.spine.rotation.x + b.chest.rotation.x;
  b.neck.rotation.set(-stoop * 0.40, S * 0.08 * R, 0);
  b.head.rotation.set(-stoop * 0.45 - 0.10 * u, Math.sin(time * 0.7 + pose.seed * 3) * 0.10 * (1 - R), Math.sin(time * 1.1 + pose.seed) * 0.06);
  b.jaw.rotation.x = 0.10 + 0.05 * idle + 0.14 * R + 0.55 * u + 0.30 * h;

  // --- arms: they hang and swing like an ape's until they are needed
  for (const [arm, elbow, hand, s] of [[b.armR, b.elbowR, b.handR, 1], [b.armL, b.elbowL, b.handL, -1]]) {
    const w = S * s;
    arm.rotation.x = (w * 0.65 - 0.05) * R * still - (stoop * 0.85 - idle * 0.03) * still - 2.55 * u - 1.05 * h;
    arm.rotation.z = s * ((0.16 + 0.06 * R) * still + 0.30 * u - 0.28 * h);
    elbow.rotation.x = -(0.42 + 0.30 * R + idle * 0.04) * still - 0.85 * u - 0.25 * h;
    hand.rotation.x = -0.10 * still + 0.55 * u - 0.55 * h;
  }

  // --- tail, a beat behind everything
  b.tail.rotation.set(0.18 * R - 0.20 * u, Math.sin(ph * 0.5 + time * 1.3) * 0.22, 0);
  b.tail2.rotation.set(0.15 * R + idle * 0.05, Math.sin(ph * 0.5 + time * 1.3 - 0.9) * 0.30, 0);
  b.tail3.rotation.set(-0.10 * R, Math.sin(ph * 0.5 + time * 1.3 - 1.8) * 0.38, 0);

  // --- the tell. Everything that burns in it burns harder while it winds up
  const warn = Math.max(u, h);
  eyes.setRGB(1, mix(0.52, 0.10, warn), mix(0.06, 0.02, warn)).multiplyScalar(6 + 9 * warn);
  throat.setRGB(1, 0.26, 0.04).multiplyScalar(1.4 + 0.4 * idle + 9 * warn);
  fx.heat.value = 0.78 + 0.16 * Math.sin(time * 2.7 + pose.seed) + 1.5 * warn + model.burn;
  model.glow.material.opacity = 0.34 + 0.40 * warn;
}

// ------------------------------------------------------------------ flyer ---

// Bind pose: hanging upright in the air with the wings spread behind it.
const FLYER = {
  body: [null, 0, 0.58, 0],
  chest: ['body', 0, 0.71, 0.02],
  neck: ['chest', 0, 0.84, 0.08],
  head: ['neck', 0, 0.90, 0.17],
  jaw: ['head', 0, 0.890, 0.20],
  wingR: ['chest', 0.10, 0.83, -0.07], foreR: ['wingR', 0.44, 1.00, -0.16], tipR: ['foreR', 0.63, 1.17, -0.15],
  wingL: ['chest', -0.10, 0.83, -0.07], foreL: ['wingL', -0.44, 1.00, -0.16], tipL: ['foreL', -0.63, 1.17, -0.15],
  armR: ['chest', 0.135, 0.77, 0.04], armL: ['chest', -0.135, 0.77, 0.04],
  legR: ['body', 0.080, 0.50, 0], legL: ['body', -0.080, 0.50, 0],
  tail: ['body', 0, 0.48, -0.08], tail2: ['tail', 0, 0.34, -0.28], tail3: ['tail2', 0, 0.29, -0.54],
};

let flyerMesh = null;
function sculptFlyer() {
  if (flyerMesh) return flyerMesh;
  const s = new Sculpt(FLYER);
  const HIDE = { c: [0.042, 0.013, 0.038], rough: 0.56, heat: 0.45 };
  const DARK = { c: [0.016, 0.008, 0.018], rough: 0.45, heat: 0.70 };
  const PALE = { c: [0.105, 0.036, 0.074], rough: 0.54, heat: 0.65 };

  s.flesh(0.019, (b) => {
    // all ribs and no belly
    b.limb('body', [0, 0.490, -0.02], [0, 0.640, 0], 0.068, 0.088, { k: 0.05 });
    b.ball('chest', [0, 0.740, 0.01], [0.145, 0.138, 0.120], { k: 0.05 });
    b.limb('chest', [0, 0.815, 0.112], [0, 0.640, 0.092], 0.036, 0.018, { k: 0.03, look: PALE });
    for (let i = 0; i < 4; i++) b.limb('chest', [0.040, 0.790 - i * 0.042, 0.116 - i * 0.004], [0.128, 0.772 - i * 0.046, 0.030], 0.013, 0.012, { k: 0.010, look: PALE });
    b.ball('chest', [0.070, 0.838, -0.050], [0.088, 0.058, 0.070], { k: 0.07 });
    b.limb('neck', [0, 0.810, 0.050], [0, 0.905, 0.140], 0.066, 0.052, { k: 0.04 });
    // arms, thin as sticks
    b.ball('armR', [0.142, 0.785, 0.035], 0.048, { k: 0.03 });
    b.limb('armR', [0.142, 0.780, 0.035], [0.215, 0.640, 0.085], 0.034, 0.024, { k: 0.02, belly: 0.006 });
    b.limb('armR', [0.215, 0.640, 0.085], [0.180, 0.600, 0.250], 0.027, 0.018, { k: 0.015, belly: 0.008, look: DARK });
    // legs, drawn up to strike
    b.limb('legR', [0.080, 0.500, 0], [0.130, 0.380, 0.110], 0.056, 0.036, { k: 0.04, belly: 0.010 });
    b.limb('legR', [0.130, 0.380, 0.110], [0.115, 0.250, -0.020], 0.035, 0.019, { k: 0.02, belly: 0.008, look: DARK });
    b.limb('body', [0, 0.510, -0.05], [0, 0.440, -0.150], 0.060, 0.040, { k: 0.05 });
  }, {
    look: HIDE,
    paint: (p, n, L) => { const back = smooth01((-n[2] - 0.1) / 0.8) * 0.5; L.c = L.c.map((v) => v * (1 - back)); },
  });

  s.lamp(LAMP.THROAT, () => s.flesh(0.0125, (b) => {
    b.ball('head', [0, 0.935, 0.165], [0.080, 0.080, 0.096]);
    b.limb('head', [0, 0.915, 0.215], [0, 0.898, 0.300], 0.054, 0.032, { k: 0.03 });
    b.limb('head', [0.014, 0.964, 0.248], [0.082, 0.984, 0.180], 0.018, 0.024, { k: 0.016, look: DARK });
    b.limb('head', [0.072, 0.925, 0.180], [0.034, 0.895, 0.275], 0.022, 0.012, { k: 0.014 });
    b.ball('head', [0.040, 0.938, 0.244], [0.026, 0.0165, 0.024], { cut: true, k: 0.008, look: VOID });
    b.limb('jaw', [0.050, 0.876, 0.180], [0.018, 0.848, 0.278], 0.022, 0.015, { k: 0.015, look: DARK });
    b.limb('jaw', [0, 0.866, 0.160], [0, 0.848, 0.285], 0.028, 0.016, { k: 0.016, look: DARK });
    b.ball('head', [0, 0.874, 0.300], [0.060, 0.0115, 0.105], { cut: true, k: 0.005, look: { ...VOID, lamp: 1 } });
    b.limb('neck', [0, 0.840, 0.080], [0, 0.905, 0.140], 0.058, 0.052, { k: 0.03 });
  }, { look: HIDE, soft: 0.010 }));
  s.lamp(LAMP.EYES, () => s.both(() => {
    s.ball([0.040, 0.938, 0.238], [0.0155, 0.0095, 0.009], { bone: 'head', look: { ...VOID, lamp: 1 }, seg: 8, rows: 5 });
    s.ball([0.060, 0.996, 0.214], [0.0075, 0.0060, 0.006], { bone: 'head', look: { ...VOID, lamp: 0.9 }, seg: 6, rows: 4 });
  }));

  const wrist = [0.63, 1.17, -0.15], elbow = [0.44, 1.00, -0.16];
  // the fingers of the wing: a point on each at t = 0 root … 1 tip, and who moves it
  const spar = (pts, bones) => (t) => {
    const a = (1 - t) * (1 - t), m = 2 * t * (1 - t), c = t * t;   // bends once, at the knuckle
    return { p: [0, 1, 2].map((q) => pts[0][q] * a + pts[1][q] * m + pts[2][q] * c), w: bones };
  };
  const SPARS = [
    spar([wrist, [1.02, 1.26, -0.13], [1.33, 0.98, -0.20]], [['tipR', 1]]),
    spar([wrist, [1.02, 1.02, -0.19], [1.12, 0.58, -0.25]], [['tipR', 1]]),
    spar([wrist, [0.82, 0.88, -0.20], [0.80, 0.36, -0.25]], [['tipR', 0.65], ['foreR', 0.35]]),
    spar([elbow, [0.54, 0.74, -0.20], [0.48, 0.31, -0.22]], [['foreR', 1]]),
    spar([[0.095, 0.85, -0.08], [0.070, 0.66, -0.12], [0.060, 0.47, -0.08]], [['chest', 1]]),
  ];
  s.both(() => {
    s.tube([[0.085, 0.830, -0.06], [0.260, 0.875, -0.13], elbow], [0.040, 0.028, 0.024], { seg: 7, steps: 7, bone: ['wingR', 'wingR', 'foreR'], look: HIDE });
    s.tube([elbow, [0.530, 1.105, -0.168], wrist], [0.024, 0.017, 0.019], { seg: 7, steps: 6, bone: ['foreR', 'foreR', 'tipR'], look: HIDE });
    s.tube([wrist, [0.655, 1.255, -0.130], [0.625, 1.325, -0.085]], [0.018, 0.013, 0.001], { seg: 6, steps: 6, bone: 'tipR', look: horn });
    for (let i = 0; i < 4; i++) {
      const f = SPARS[i], bone = i < 3 ? 'tipR' : 'foreR';
      s.tube([0, 0.33, 0.66, 1].map((t) => f(t).p), [0.0145, 0.011, 0.008, 0.002], { seg: 5, steps: 9, bone, look: DARK });
      const e = f(1).p, d = f(0.93).p;
      s.tube([e, e.map((v, q) => v + (v - d[q]) * 0.9), e.map((v, q) => v + (v - d[q]) * 1.6 + (q === 2 ? 0.03 : 0))], [0.007, 0.0055, 0.001], { seg: 5, steps: 3, bone, look: CLAW });
      // skin between this finger and the next, let go in a scallop at the edge
      const g = SPARS[i + 1];
      s.loft(6, 9, (u, v) => {
        const cut = 1 - Math.sin(Math.PI * u) * (i === 3 ? 0.20 : 0.26) - (u > 0 && u < 1 ? Math.abs(Math.sin(u * 19 + i * 5)) * 0.045 : 0);
        const t = v * cut, a = f(t).p, b = g(t).p, belly = Math.sin(Math.PI * u) * Math.sin(Math.PI * Math.min(1, v * 0.9 + 0.1)) * 0.055;
        return [0, 1, 2].map((q) => mix(a[q], b[q], u) - (q === 2 ? belly : 0));
      }, {
        both: 0.0025,
        look: (u, v) => { const k = Math.min(1, Math.min(u, 1 - u) * 5); return { c: [mix(0.014, 0.080, k), mix(0.006, 0.011, k), mix(0.016, 0.048, k)].map((q) => q * (1 - v * 0.35)), rough: 0.42, heat: 0.30 }; },
        bone: (u) => [...f(0).w.map(([n, w]) => [n, w * (1 - u) + 1e-4]), ...g(0).w.map(([n, w]) => [n, w * u + 1e-4])],
      });
    }
    // horns swept back, and a bat's ears
    s.tube([[0.040, 0.992, 0.160], [0.066, 1.065, 0.070], [0.088, 1.095, -0.055], [0.082, 1.070, -0.165]], [0.026, 0.022, 0.014, 0.001], { seg: 7, steps: 18, bone: 'head', look: horn, ridge: [11, 0.18] });
    s.tube([[0.064, 0.970, 0.130], [0.125, 1.030, 0.085], [0.172, 1.120, 0.050]], [0.030, 0.026, 0.001], { seg: 7, steps: 7, oval: 0.38, bone: 'head', look: PALE });
    for (const [x, z, h, r] of [[0.022, 0.312, -0.036, 0.0062], [0.036, 0.284, -0.020, 0.0050]]) s.tube([[x, 0.884, z], [x, 0.880 + h * 0.5, z + 0.004], [x, 0.880 + h, z]], [r, r * 0.8, 0.001], { seg: 5, steps: 3, bone: 'head', look: TOOTH });
    s.tube([[0.017, 0.856, 0.290], [0.018, 0.872, 0.297], [0.017, 0.894, 0.295]], [0.0055, 0.0045, 0.001], { seg: 5, steps: 3, bone: 'jaw', look: TOOTH });
    // talons
    for (const [x, l] of [[0.160, 0.9], [0.181, 1.05], [0.202, 0.95]]) s.tube([[x, 0.602, 0.245], [x * 1.02, 0.590, 0.245 + 0.050 * l], [x * 1.01, 0.548, 0.245 + 0.085 * l]], [0.0115, 0.009, 0.001], { seg: 5, steps: 5, bone: 'armR', look: CLAW });
    for (const x of [0.088, 0.116, 0.144]) s.tube([[x, 0.250, -0.020], [x * 1.05, 0.205, 0.030], [x * 1.05, 0.150, 0.020]], [0.0135, 0.0105, 0.001], { seg: 5, steps: 5, bone: 'legR', look: CLAW });
  });
  s.tube([[0, 0.470, -0.11], [0, 0.340, -0.28], [0, 0.285, -0.46], [0, 0.290, -0.66], [0, 0.340, -0.84]], [0.046, 0.030, 0.021, 0.014, 0.009],
    { seg: 7, bone: ['body', 'tail', 'tail2', 'tail3', 'tail3'], look: (t) => blend(HIDE, DARK, t), cap: false });
  s.tube([[0, 0.330, -0.815], [0, 0.352, -0.87], [0, 0.400, -0.99]], [0.007, 0.024, 0.001], { seg: 8, oval: 2.1, bone: 'tail3', look: CLAW });
  for (const [bone, y, z, l] of [['neck', 0.905, 0.060, 0.06], ['chest', 0.875, -0.115, 0.09], ['chest', 0.770, -0.115, 0.08], ['body', 0.655, -0.085, 0.06]]) {
    s.tube([[0, y, z], [0, y + l * 0.4, z - l * 0.45], [0, y + l * 0.6, z - l]], [0.020, 0.012, 0.001], { seg: 5, steps: 5, bone, look: horn });
  }

  flyerMesh = { sculpt: s, geometry: s.geometry() };
  return flyerMesh;
}

function buildFlyerModel() {
  const { sculpt, geometry } = sculptFlyer();
  const mat = createBodyMaterial({ detail: 'hide', scale: 2.4, depth: 0.010, glow: 0xff2fb0, rim: 0x2a0722 });
  const { mesh, bones } = Sculpt.body(sculpt, geometry, mat);
  return assemble(mesh, bones, mat, { eyes: 0xff40c0, throat: 0xd020ff, glow: ['rgba(255,80,200,0.75)', 'rgba(130,10,100,0)'], at: [0, 0.03, 0.08], size: 0.85 });
}

export function animateFlyer(model, anim, dt, time) {
  const { group, bones: b, pose, fx, eyes, throat } = model;
  if (anim.dying) return die(model, anim.deathT, dt);

  // the spit: gather with the wings thrown up, then snap forward with the shot
  const w = anim.windup > 0 ? smooth01((0.4 - anim.windup) / 0.22) : 0;
  if (w === 0 && pose.up > 0.5) pose.hit = 1;
  pose.up += (w - pose.up) * ease(w > pose.up ? 24 : 30, dt);
  pose.hit = Math.max(0, pose.hit - dt * 3.2);
  const u = pose.up, h = pose.hit;

  // Down-stroke fast, up-stroke slow with the wrist folded: the elbow and the
  // tip each run a little behind the shoulder, which is all a wingbeat is.
  pose.phase += dt * (9.2 + 2.5 * h) * (1 - 0.65 * u);
  const ph = pose.phase + pose.seed, beat = (o) => Math.sin(ph - o + 0.45 * Math.sin(ph - o));
  const lift = beat(0), fold = beat(0.95), tip = beat(1.65);
  for (const [wing, fore, end, s] of [[b.wingR, b.foreR, b.tipR, 1], [b.wingL, b.foreL, b.tipL, -1]]) {
    wing.rotation.set(-0.10 * lift, s * (0.30 + 0.24 * fold - 0.30 * u + 0.35 * h), s * (mix(0.04 + 0.58 * lift, 0.62, u) - 0.35 * h));
    fore.rotation.set(0, s * (0.16 + 0.22 * fold), s * mix(-0.08 + 0.46 * fold, 0.10, u));
    end.rotation.set(0, s * 0.20 * tip, s * mix(-0.10 + 0.52 * tip, 0.16, u));
  }

  group.position.y = Math.sin(time * 2.6 + pose.seed) * 0.09 - beat(0.5) * 0.045;
  group.rotation.z = -anim.bank * 0.5;
  b.body.rotation.set(0.14 - 0.24 * u + 0.36 * h, 0, 0);
  b.chest.rotation.set(0.10 - 0.18 * u + 0.22 * h + lift * 0.04, 0, 0);
  b.neck.rotation.set(-0.12 - 0.20 * u + 0.28 * h, 0, 0);
  b.head.rotation.set(-0.06 - 0.10 * u + 0.12 * h, Math.sin(time * 1.3 + pose.seed) * 0.12 * (1 - u), Math.sin(time * 0.9 + pose.seed) * 0.12);
  b.jaw.rotation.x = 0.08 + 0.05 * lift + 0.62 * u + 0.40 * h;
  const kick = Math.sin(time * 2.1 + pose.seed);
  b.armR.rotation.set(-0.25 * u + 0.1 * kick - 0.5 * h, 0, 0.1); b.armL.rotation.set(-0.25 * u - 0.1 * kick - 0.5 * h, 0, -0.1);
  b.legR.rotation.set(0.12 * lift + 0.15 * kick - 0.3 * h, 0, 0.05); b.legL.rotation.set(0.12 * lift - 0.15 * kick - 0.3 * h, 0, -0.05);
  const sway = time * 2.4 + pose.seed;
  b.tail.rotation.set(0.10 * lift, Math.sin(sway) * 0.20, 0);
  b.tail2.rotation.set(0.12 * fold, Math.sin(sway - 0.9) * 0.32, 0);
  b.tail3.rotation.set(0.14 * tip, Math.sin(sway - 1.8) * 0.42, 0);

  eyes.setRGB(1, 0.10, 0.52).multiplyScalar(6 + 5 * u);
  throat.setRGB(0.75, 0.10, 1).multiplyScalar(1.2 + 16 * u * u + 8 * h);
  fx.heat.value = 0.85 + 0.20 * Math.sin(time * 3.1 + pose.seed) + 1.2 * u + model.burn;
  model.glow.material.opacity = 0.30 + 0.35 * u;
}

// ----------------------------------------------------------------- shared ---

const glowTex = {};
function assemble(mesh, bones, mat, { eyes, throat, glow, at, size }) {
  const root = new THREE.Group(), group = new THREE.Group();
  root.add(group);
  group.add(mesh);
  // a breath of light round the face, so the eyes still read as eyes from the
  // far side of the hall, where they are smaller than a pixel
  const tex = glowTex[glow[0]] ??= makeRadialGlowTexture(...glow);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.3 }));
  sprite.scale.setScalar(size);
  sprite.position.set(...at);
  bones.head.add(sprite);
  const lamp = mat.fx.lamp.value;
  lamp[LAMP.EYES].set(eyes); lamp[LAMP.THROAT].set(throat);
  return {
    root, group, mesh, bones, fx: mat.fx, glow: sprite, eyes: lamp[LAMP.EYES], throat: lamp[LAMP.THROAT],
    burn: 0,   // extra heat while it is on fire, set by the entity
    pose: { phase: 0, seed: Math.random() * 6.283, run: 0, up: 0, hit: 0 },
  };
}

// It folds at the knees and burns away from the edges in. Bones a kind does not
// have are simply not there to bend.
function die(model, t, dt) {
  const { group, bones: b, fx } = model, k = smooth01(t * 1.6), turn = ease(10, dt);
  const bend = (bone, x, z = 0) => { if (bone) { bone.rotation.x += (x * k - bone.rotation.x) * turn; bone.rotation.z += (z * k - bone.rotation.z) * turn; } };
  if (b.wingR) {
    group.rotation.z = model.pose.seed > 3.14 ? k * 1.4 : -k * 1.4;
    group.rotation.x = -k * 0.7;
    bend(b.wingR, 0, 0.9); bend(b.wingL, 0, -0.9); bend(b.foreR, 0, 0.8); bend(b.foreL, 0, -0.8); bend(b.tipR, 0, 0.9); bend(b.tipL, 0, -0.9);
  } else {
    group.rotation.x = -0.45 * k;
    group.position.y = -0.42 * k;
    bend(b.legR, -1.05); bend(b.legL, -0.80); bend(b.kneeR, 1.5); bend(b.kneeL, 1.3);
    bend(b.spine, -0.35); bend(b.chest, -0.35);
    bend(b.armR, 0.7, 0.9); bend(b.armL, 0.7, -0.9);
  }
  bend(b.head, -0.7); bend(b.jaw, 0.8);
  fx.flash.value = 0;
  fx.gone.value = Math.min(1, t * 1.06);
  fx.heat.value = 1 + 3 * k;
  model.eyes.multiplyScalar(1 - ease(8, dt));
  model.glow.material.opacity = 0.35 * (1 - k);
  model.mesh.castShadow = t < 0.45;
}

// ---------- model pooling ----------
// Demon bodies are checked out of a pool and handed back on death, never
// rebuilt: *disposing* one is what hurts, because dropping the last material
// that used a compiled program makes three delete that program, so the next
// demon to walk out of a portal recompiles it from source. A wave that ended
// and a wave that began used to trade the same shaders back and forth for
// hundreds of milliseconds each way. The pool is bounded by how many demons can
// be alive at once, so it never grows past a handful.
const gruntPool = [];
const flyerPool = [];

// Undo everything a life and a death wrote on a body, so a reused one is
// indistinguishable from a fresh one.
function resetModel(model) {
  const { root, group, bones, fx, pose } = model;
  root.position.set(0, 0, 0);
  root.rotation.set(0, 0, 0);
  root.scale.setScalar(1);
  root.visible = true;
  group.position.set(0, 0, 0);
  group.rotation.set(0, 0, 0);
  group.scale.setScalar(1);
  for (const b of Object.values(bones)) { b.position.copy(b.userData.rest); b.rotation.set(0, 0, 0); }
  fx.flash.value = fx.frost.value = fx.gone.value = 0;
  fx.heat.value = 1;
  model.burn = 0;
  model.mesh.castShadow = true;
  pose.phase = pose.run = pose.up = pose.hit = 0;
  return model;
}

export function createGruntModel() {
  return gruntPool.length ? resetModel(gruntPool.pop()) : buildGruntModel();
}

export function createFlyerModel() {
  return flyerPool.length ? resetModel(flyerPool.pop()) : buildFlyerModel();
}

// Hand a body back. The caller has already taken it out of the scene; nothing
// here is disposed, which is the point.
export function releaseGruntModel(model) { if (model) gruntPool.push(model); }
export function releaseFlyerModel(model) { if (model) flyerPool.push(model); }

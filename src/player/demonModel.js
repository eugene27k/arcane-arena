import * as THREE from 'three';
import { SPELLS } from '../config/spellConfig.js';
import { applyRimLight, dressCloth } from '../fx/charMaterials.js';
import { makeRadialGlowTexture } from '../fx/textures.js';

const UP = new THREE.Vector3(0, 1, 0);

// A tapered limb between two local points. Every bone in this body is built this
// way rather than positioned-and-rotated by hand: the shapes here are raked back
// and asymmetric, and hand-authoring the Euler angles for that is how you end up
// with a spar through the skull.
function bone(a, b, r0, r1, mat) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, len, 5), mat);
  m.position.copy(a).addScaledVector(dir, 0.5);
  m.quaternion.setFromUnitVectors(UP, dir.normalize());
  return m;
}

// One ragged shred of shroud, hanging from its own origin down -Y and torn off
// at the bottom: a narrow ribbon of quads that tapers to a point and wanders as
// it falls. The jag is deterministic (driven by the index) rather than random,
// because a body rebuilt on a page reload should not be a different body.
function tatter(len, wide, seed, mat) {
  const rows = 4;
  const pos = [];
  const wobble = (i) => Math.sin(seed * 2.4 + i * 1.7) * 0.055;
  let prevY = 0, prevW = wide, prevX = 0, prevZ = 0;
  for (let i = 1; i <= rows; i++) {
    const t = i / rows;
    const y = -len * t;
    const w = wide * (1 - t) * (0.75 + 0.25 * Math.cos(seed + i));
    const x = prevX + wobble(i);
    const z = prevZ - 0.035 * t + wobble(i + 3) * 0.4;
    pos.push(
      prevX - prevW, prevY, prevZ, prevX + prevW, prevY, prevZ, x + w, y, z,
      prevX - prevW, prevY, prevZ, x + w, y, z, x - w, y, z,
    );
    prevY = y; prevW = w; prevX = x; prevZ = z;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

// The body the mage wears during Demon Form — and it is a BLACK SOUL, not a
// devil. That distinction is the whole brief, and it comes down to three
// decisions, none of which is negotiable:
//
//   IT IS BLACK, AND ITS LIGHT IS COLD. The arena burns orange and every demon
//     standing in it is red-brown under a hot rim. Give this body a hot rim too
//     and it stops being the player's and becomes one more imp in the room —
//     which is exactly what the first version of this file did. So the shroud is
//     near-black and its edge light is the same wan periwinkle as the souls it
//     throws: that ties the thing to its weapon and makes it the one silhouette
//     on screen that reads as a hole rather than as a body. The only warm thing
//     anywhere on it is two coals in an empty hood.
//
//   IT DOES NOT WALK. There are no legs, no feet and nothing to plant: the
//     shroud narrows to a torn point and the whole thing hangs `hoverHeight`
//     clear of the stone. Everything below the waist is shreds. A soul that
//     walked would be a costume; one that drifts is a soul.
//
//   IT IS IN A RAGE. Nothing about it is ever still. There is a tremor on the
//     whole body every frame, the arms are held out and clawing rather than
//     hanging, the shreds thrash instead of swaying, and it strains forward. The
//     rage is carried by MOTION, not by colour — which is the other half of why
//     none of it needs to be red.
//
// It animates on the wizard's contract: animateDemon() takes the identical anim
// payload animateWizard() does, so PlayerController pushes one object at
// whichever body is standing there and never branches on which. Built once at
// boot and kept hidden, because a cloth-plus-rim shader is a couple of hundred
// milliseconds to compile and that bill must not land on the frame the descent
// starts. See _prewarmShaders in main.js.
export function createDemonModel() {
  const cfg = SPELLS.demonform;
  const group = new THREE.Group();
  const V = (x, y, z) => new THREE.Vector3(x, y, z);

  const shroudMat = new THREE.MeshStandardMaterial({
    color: cfg.bodyColor, roughness: 0.96,
    // Barely there. Enough that the body is not a pure void in an unlit corner,
    // dim enough that it never lights as a surface.
    emissive: 0x07070f, emissiveIntensity: 0.4,
  });
  // The shreds are the read: they are what abolishes the hem, so that the
  // silhouette runs out rather than ending at an edge. A shade lighter than the
  // shroud so they do not vanish into it, and a rim dialled well UNDER the
  // shroud's — see the note on limbMat for why anything thin needs less rim, not
  // more. `transparent` from the start rather than from the first frame that
  // needs it: three folds it into the program cache key, so flipping it later
  // would recompile the shader mid-fight.
  const tatterMat = new THREE.MeshStandardMaterial({
    color: 0x0c0b16, roughness: 0.98, transparent: true, opacity: 0.9,
    side: THREE.DoubleSide, emissive: 0x0e0e1e, emissiveIntensity: 0.6,
  });
  // The limbs get their own material, and it carries NO RIM AT ALL. That is the
  // whole reason it exists, and the reason is geometric rather than artistic:
  // the rim is pow(1 - dot(normal, view), power) * strength, so it lands wherever
  // the surface turns away from the eye — and on a limb almost every visible
  // pixel does. Any strength that reads as a thin edge on the body reads as a
  // lit tube on an arm, and two glowing struts are then the brightest thing on a
  // black soul, which inverts the entire read: the brightest thing on it is
  // supposed to be its eyes. Widening the arms into sleeves helped and was not
  // enough; taking the rim off them entirely is what fixed it. They carry a faint
  // emissive so they are not a void, and the cloth draped over them is what
  // catches light instead.
  const limbMat = new THREE.MeshStandardMaterial({
    color: 0x0b0916, roughness: 0.9, emissive: 0x0d0d1c, emissiveIntensity: 0.5,
  });
  const clawMat = new THREE.MeshStandardMaterial({ color: 0x100d18, roughness: 0.45 });
  const eyeMat = new THREE.MeshBasicMaterial({ color: cfg.eyeColor });

  dressCloth(shroudMat, { repeat: 3.4, normalScale: 1.05 });
  dressCloth(limbMat, { repeat: 3.8, normalScale: 0.8 });
  dressCloth(tatterMat, { repeat: 4.2, normalScale: 0.9 });
  // Tight, and COLD. `power` is the exponent on the view-angle falloff, so a high
  // value confines the light to the last few degrees of the silhouette — an edge,
  // not a repaint. Note the ordering, which is the lesson of this whole file: the
  // THICKEST thing here (the shroud) takes the strongest rim and the thinner
  // things take progressively less, because how much of a shape a rim covers is
  // a function of how thin the shape is. Level them and the body's own accents
  // outshine it.
  applyRimLight(shroudMat, { color: cfg.rimColor, power: 3.2, strength: 0.62 });
  applyRimLight(tatterMat, { color: cfg.rimColor, power: 3.4, strength: 0.28 });
  applyRimLight(clawMat, { color: cfg.rimColor, power: 4.2, strength: 0.22 });

  // ---------- the body: a narrow column that runs out into nothing ----------
  // TALL AND THIN, and that is load-bearing. The first version of this shroud
  // was a wide cone and it read as a bell — a lampshade with spikes — because a
  // silhouette whose widest point is its bottom edge is a skirt, whatever is
  // hanging off it. A wraith is widest at the shoulders and narrows all the way
  // down, so the eye follows it into the shreds instead of stopping at a hem.
  const core = new THREE.Mesh(new THREE.ConeGeometry(0.3, 1.25, 9), shroudMat);
  core.position.y = 1.2;
  core.rotation.x = Math.PI;      // apex at the bottom
  core.scale.z = 0.78;
  group.add(core);
  // The yoke the arms and the hood hang off: narrow, and sloped rather than
  // flat, so from above it is a pair of shoulders and not a lid.
  const cowl = new THREE.Mesh(new THREE.ConeGeometry(0.31, 0.34, 9), shroudMat);
  cowl.position.y = 1.72;
  cowl.scale.z = 0.8;
  group.add(cowl);
  // Shoulder shards: two angular slabs raked back off the yoke. They are what
  // give a legless body a top-heavy, straining-forward read.
  for (const side of [-1, 1]) {
    const shard = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.46, 4), shroudMat);
    shard.position.set(0.28 * side, 1.78, -0.1);
    shard.rotation.set(-0.55, 0, -1.0 * side);
    group.add(shard);
  }

  // ---------- the hood: a cowl you can see INTO, with nothing much in it -----
  // The head is built the way a hood actually works, and getting this wrong is
  // what made the first pass read as a pot with a glowing lid: a cone with its
  // APEX UP and its mouth facing down-and-forward, raked back so the front lip
  // overhangs, with a small unlit skull sitting inside the opening. What the
  // player sees is a shadow under a peak and two coals in it — never the top of
  // a head, and never a glow sitting on the crown.
  const skull = new THREE.Mesh(
    new THREE.SphereGeometry(0.145, 9, 7),
    new THREE.MeshBasicMaterial({ color: 0x020104 })
  );
  skull.position.set(0, 1.87, 0.05);
  group.add(skull);
  const hood = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.52, 9, 1, true), shroudMat);
  hood.position.set(0, 1.92, -0.02);
  hood.rotation.x = -0.28;        // apex raked back, so the front lip overhangs
  group.add(hood);
  // A collar closing the back of the cowl, so the hood is not a hollow tube you
  // can see the arena through from behind.
  const collar = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 7), shroudMat);
  collar.position.set(0, 1.79, -0.08);
  collar.scale.set(1, 0.8, 0.9);
  group.add(collar);
  // The hood does not end in a point, it ends in TATTERS. Two short shreds rooted
  // at the peak and streaming back, on their own pivots so they whip with the
  // rest of the cloth. This replaced a crown of thin bone shards: at any distance
  // the player actually plays at, rigid spikes off a head read as antennae, and
  // antennae read as an insect. Cloth reads as a soul.
  const crown = [];
  for (let i = 0; i < 2; i++) {
    const a = (i - 0.5) * 0.7;
    const pivot = new THREE.Group();
    pivot.position.set(Math.sin(a) * 0.09, 2.04, -0.07);
    pivot.rotation.set(Math.PI * 0.62, a * 0.6, 0);   // rooted up, streaming back
    pivot.add(tatter(0.3 + i * 0.1, 0.07, i + 7, tatterMat));
    group.add(pivot);
    crown.push(pivot);
  }

  const eyeGeo = new THREE.SphereGeometry(0.046, 7, 6);
  const eyeL = new THREE.Mesh(eyeGeo, eyeMat); eyeL.position.set(-0.075, 1.88, 0.15);
  const eyeR = new THREE.Mesh(eyeGeo, eyeMat); eyeR.position.set(0.075, 1.88, 0.15);
  group.add(eyeL, eyeR);
  // The glow sits PROUD of the void it lights, not inside it: an additive sprite
  // buried in geometry with depthWrite off spills evenly out of every side and
  // reads as a halo instead of as a face.
  const faceTex = makeRadialGlowTexture('rgba(255,80,40,0.95)', 'rgba(140,15,0,0)');
  const faceGlow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: faceTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.85,
  }));
  faceGlow.scale.setScalar(0.3);
  faceGlow.position.set(0, 1.88, 0.19);
  group.add(faceGlow);

  // ---------- arms: long, thin, clawed, held out and never at rest -----------
  const makeArm = (side) => {
    const pivot = new THREE.Group();
    pivot.position.set(0.29 * side, 1.7, -0.02);
    // The forearm swings OUT, not in. Both segments drift away from the midline
    // so the two arms can never meet in front of the body — a pair of thin dark
    // limbs crossing at the chest reads as two sticks, not as a thing clawing.
    // SLEEVES, not limbs. The rim is pow(1 - dot(normal, view), p) * strength,
    // so on a thin cylinder nearly every visible pixel is a grazing angle and
    // the whole tube lights up — the arms came out as two glowing white struts
    // brighter than the body they hang off, whatever the strength was dialled
    // to. Widening them is the actual fix: on a 20 cm sleeve the rim is a pair
    // of bright edges around a dark middle, which is what a rim is for.
    pivot.add(bone(V(0, 0, 0), V(0.09 * side, -0.4, 0.05), 0.155, 0.105, limbMat));
    pivot.add(bone(V(0.09 * side, -0.4, 0.05), V(0.15 * side, -0.78, 0.15), 0.105, 0.062, limbMat));
    // The hands are the one place on the body where the soul-light gets out.
    // Kept dim at rest so two pale points at the ends of two black arms do not
    // read as mittens — they need somewhere to come up from when a volley is
    // torn off them.
    const handMat = clawMat.clone();
    handMat.emissive = new THREE.Color(cfg.color);
    handMat.emissiveIntensity = 0.08;
    const palm = new THREE.Mesh(new THREE.SphereGeometry(0.055, 7, 6), handMat);
    palm.position.set(0.15 * side, -0.81, 0.16);
    pivot.add(palm);
    for (let i = -1; i <= 1; i++) {
      pivot.add(bone(
        V(0.15 * side, -0.83, 0.18),
        V(0.15 * side + 0.07 * i, -0.98, 0.3 - Math.abs(i) * 0.03),
        0.019, 0.002, clawMat
      ));
    }
    // Cloth over the shoulder and a shred off the elbow: the arms have to come
    // out of the shroud rather than be bolted to it, and the trailing piece is
    // what makes them read as thrashing rather than as swinging.
    const cape = tatter(0.38, 0.085, side * 5 + 2, tatterMat);
    cape.position.set(0.1 * side, -0.04, -0.07);
    pivot.add(cape);
    const drag = tatter(0.42, 0.07, side * 3 + 1, tatterMat);
    drag.position.set(0.09 * side, -0.4, 0.0);
    pivot.add(drag);
    return { pivot, handMat, palm };
  };
  const armL = makeArm(-1);
  const armR = makeArm(1);
  group.add(armL.pivot, armR.pivot);

  // ---------- the shreds: everything below the waist, and the whole read -----
  // Ten of them, each on its own pivot so each can thrash on its own phase. This
  // is where the body stops being an object and starts being a soul: the
  // silhouette has no bottom edge, it just comes apart into moving pieces.
  const shreds = [];
  const hem = [
    // [x, y, z, length, width]. Wrapped right round the bottom rather than hung
    // off the back, and long — long enough that the lowest of them reach past
    // where a pair of feet would be, which is what stops the eye looking for
    // any. The two at shoulder height are the shroud itself coming apart.
    [0.0, 0.60, 0.03, 0.85, 0.12], [-0.14, 0.68, -0.04, 0.74, 0.1],
    [0.14, 0.68, -0.04, 0.79, 0.1], [-0.09, 0.72, 0.13, 0.62, 0.085],
    [0.09, 0.72, 0.13, 0.66, 0.085], [-0.21, 0.9, -0.1, 0.7, 0.09],
    [0.21, 0.9, -0.1, 0.66, 0.09], [0.0, 0.96, -0.2, 0.9, 0.11],
    [-0.16, 0.94, 0.16, 0.6, 0.08], [0.16, 0.94, 0.16, 0.57, 0.08],
    [-0.3, 1.52, -0.16, 0.8, 0.1], [0.3, 1.52, -0.16, 0.76, 0.1],
  ];
  hem.forEach(([x, y, z, len, wide], i) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, z);
    pivot.add(tatter(len, wide, i, tatterMat));
    group.add(pivot);
    shreds.push(pivot);
  });

  group.traverse((o) => { if (o.isMesh) o.castShadow = true; });

  return {
    group, armL, armR, shreds, crown,
    parts: { core, cowl, hood, skull, faceGlow, eyeMat },
    handMatL: armL.handMat,
    handMatR: armR.handMat,
    mats: [shroudMat, tatterMat, limbMat, clawMat],
  };
}

// The wraith's animation. Same payload as animateWizard(), same order of
// operations, and one job neither of the other bodies has: it must never be
// still for a single frame. Everything below is either the hover or the rage.
export function animateDemon(model, anim, dt, time) {
  const cfg = SPELLS.demonform;
  const { armL, armR, group, shreds, crown } = model;
  const speedFactor = Math.min(1, anim.speed / 7);

  if (anim.dead) {
    // A soul does not fall over. It sinks, and closes up as it goes.
    anim.deathT = Math.min(1, (anim.deathT ?? 0) + dt * 1.3);
    const k = anim.deathT;
    group.position.set(0, cfg.hoverHeight * (1 - k) - 0.35 * k, 0);
    group.rotation.set(k * 0.4, 0, 0);
    group.scale.set(1 - k * 0.45, 1 - k * 0.2, 1 - k * 0.45);
    return;
  }
  group.scale.setScalar(1);

  // ---------- the hover ----------
  // It never touches the stone. `grounded` is still the player's real state and
  // still matters — a wraith that has just landed rides lower, one in the air
  // rides higher — but neither of them ever puts it on the floor.
  const bob = Math.sin(time * 1.9) * cfg.hoverBob + Math.sin(time * 3.7) * cfg.hoverBob * 0.4;
  const lift = cfg.hoverHeight + (anim.grounded ? 0 : 0.14);

  // ---------- the rage ----------
  // A permanent tremor, faster and tighter than any breathing idle. This is the
  // difference between a ghost and a furious one, and it is the cheapest thing
  // on the whole body that carries it.
  const fury = 1 + (anim.castT > 0 ? 1.2 : 0);
  const shake = Math.sin(time * 27) * 0.012 * fury;
  group.position.set(Math.sin(time * 23) * 0.014 * fury, lift + bob + shake, 0);
  group.rotation.z = -anim.lateral * 0.14 + Math.sin(time * 19) * 0.018 * fury;
  // Hunched forward and straining, and it leans harder the faster it drifts — a
  // hovering body has no legs to lean with, so the whole shroud does it.
  group.rotation.x = 0.17 + (anim.dashing ? 0.3 : speedFactor * 0.2);
  group.rotation.y = Math.sin(time * 2.3) * 0.06 + Math.sin(time * 21) * 0.012 * fury;

  // ---------- arms: held out and clawing, never hanging ----------
  // Low and clawing, not reaching. Arms held out at shoulder height read as a
  // scarecrow from any distance the player actually sees this body at; what
  // carries the rage is that they never stop working, not how wide they are.
  const claw = Math.sin(time * 6.5) * 0.16 + Math.sin(time * 13) * 0.05;
  armL.pivot.rotation.x = -0.16 + claw;
  armR.pivot.rotation.x = -0.16 - claw;
  // Negative on the LEFT and positive on the RIGHT: a +Z rotation swings a
  // downward limb toward +X, so matching the signs to the side is what folds
  // both arms across the chest instead of throwing them apart.
  armL.pivot.rotation.z = -0.2 - Math.sin(time * 5.1) * 0.12;
  armR.pivot.rotation.z = 0.2 + Math.sin(time * 5.1 + 1.4) * 0.12;

  // The throw. Both arms are flung wide and up, the shroud arches back behind
  // them, and the hands catch — the souls are torn off the claws with an outward
  // rip rather than pointed down the crosshair like a fireball.
  if (anim.castT > 0) {
    const raise = Math.min(1, anim.castT / 0.09);
    const rip = 1 - Math.min(1, anim.castT / 0.28);   // 0 at the throw, 1 as it recovers
    const pitch = -(Math.PI / 2 + 0.35) * raise - anim.aimPitch * 0.5 * raise;
    armL.pivot.rotation.x = pitch;
    armR.pivot.rotation.x = pitch;
    armL.pivot.rotation.z = -0.3 - 0.7 * raise * (1 - rip);
    armR.pivot.rotation.z = 0.3 + 0.7 * raise * (1 - rip);
    group.rotation.x -= 0.22 * raise;
    // Bright, but not blown out: the hands are small spheres and the bloom pass
    // turns anything much past this into a white SQUARE — the blur kernel's own
    // shape, printed on the frame where a hand should be.
    const glow = 2 * raise;
    model.handMatL.emissiveIntensity = glow;
    model.handMatR.emissiveIntensity = glow;
  } else {
    const cool = Math.max(0.2, model.handMatL.emissiveIntensity - dt * 7);
    model.handMatL.emissiveIntensity = cool;
    model.handMatR.emissiveIntensity = cool;
  }

  // ---------- the shreds ----------
  // Whipping, not swaying. Each runs on its own phase off its index so the hem
  // never moves as one piece, and the whole set thrashes harder the faster the
  // wraith drifts and harder again through a throw — which is what makes a
  // volley look like it cost the body something.
  const lash = (1.1 + speedFactor * 1.6) * fury;
  for (let i = 0; i < shreds.length; i++) {
    const p = time * (4.4 + i * 0.31) + i * 1.9;
    shreds[i].rotation.x = Math.sin(p) * 0.2 * lash - speedFactor * 0.5;
    shreds[i].rotation.z = Math.cos(p * 0.83 + i) * 0.24 * lash;
    shreds[i].rotation.y = Math.sin(p * 0.5) * 0.16;
  }
  // The torn peak of the hood streams back off the head on the same lash as the
  // hem, one beat ahead of it, so the whole shroud moves as one torn thing.
  for (let i = 0; i < crown.length; i++) {
    const p = time * (5.6 + i * 0.4) + i * 2.2;
    crown[i].rotation.x = Math.PI * 0.62 - speedFactor * 0.34 + Math.sin(p) * 0.13 * lash;
    crown[i].rotation.z = Math.cos(p * 0.9) * 0.16 * lash;
  }

  // The coals flare on a throw and pulse the rest of the time. They are the only
  // warm thing on the whole body, so they are also the only place the rage is
  // allowed to show as light rather than as motion.
  model.parts.faceGlow.material.opacity =
    Math.min(1, 0.6 + 0.16 * Math.sin(time * 5.3) + (anim.castT > 0 ? 0.4 : 0));
}

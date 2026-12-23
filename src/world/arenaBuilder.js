import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeArcaneCircleTexture } from '../fx/textures.js';
import { getSurface, setSurfaceAnisotropy, TEXEL_SCALE } from '../fx/surfaces.js';
import { stoneBoxGeometry, stoneTint, applyVertexTint } from './stoneGeometry.js';
import { createDustMotes, createEmbers } from '../fx/atmosphere.js';
import { mulberry32 } from '../fx/noise.js';
import { QUALITY_PRESETS } from '../fx/postfx.js';
import {
  bakeLightVolume, fitMoonShadow, setRigShadows, installWorldLight, worldLight,
  MOON_COLOR, MOON_DIR, MOON_INTENSITY,
} from './lightVolume.js';
import { createStoneMaterial, setBreaches } from './stoneMaterial.js';
import { buildGothic } from './gothic.js';
import { makeGlassTexture } from './window.js';
import {
  candleCluster, chandelier, createBanners, createFlames, createLava, createSky, createWax, ironwork,
} from './dressing.js';

// Turns layout data into: collision boxes, stone (one mesh per kind, whatever
// it is shaped like), the dressing, and the hall's baked light.

// Which procedural surface each layout tint is cut from. Layout boxes may
// override with an explicit `surf` field.
const SURFACE_BY_TINT = {
  0x5d5866: 'slab',    // floor
  0x4a4454: 'ashlar',  // floorDark — supports
  0x453e50: 'slab',    // pit
  0x6d6472: 'marble',  // dais
  0x605a6a: 'slab',    // platform
  0x585264: 'slab',    // balcony
  0x6a6274: 'slab',    // stairs
  0x4e4858: 'ashlar',  // wall
  0x565064: 'ashlar',  // column
  0x525060: 'slab',    // bridge
  0x5e5c60: 'ashlar',  // hung stones
  0x504a5a: 'rough',   // rubble
};

const TEXTURE_DETAIL = { low: 256, medium: 512, high: 512 };

const SURFACE_MATERIAL = {
  ashlar: { relief: 1.15 },
  slab: { relief: 1.1 },
  marble: { relief: 0.9 },
  rough: { relief: 1.6 },
};

// [x, y, z, how many]: where people once left lights, and something still does.
const CANDLES = [
  [4.55, 0.35, 4.5, 7], [-4.5, 0.35, 4.6, 6], [4.5, 0.35, -4.55, 5], [-4.6, 0.35, -4.5, 7],
  [11.28, 0.52, -8.72, 5], [-8.72, 0.52, -11.28, 6], [8.72, 0.52, 11.28, 5], [-11.2, -2.48, 11.2, 6],
  [-26.3, 0.02, 4.2, 8], [26.2, 0.02, -20.5, 9], [-20.5, 7.02, -26.3, 6], [12.6, 7.02, -20.6, 4],
  [6.7, 7.02, 26.2, 6], [26.2, 3.52, 19.2, 6], [-16.6, 3.52, 1.4, 4], [-26.2, -2.98, 26.2, 9],
  [5.6, 1.3, -13.7, 4], [13.7, 1.3, 7.2, 3],
];

// Wheels of candles, one to a bay, hung high enough to stay out of a fight.
const CHANDELIERS = [
  [18.5, 13.6, -18.5], [-18.5, 14.4, -18.5], [-18.5, 12.6, 18.5], [18.5, 15.0, 17.5],
  [18.5, 13.8, -1.5], [-18.5, 14.0, 0], [0, 14.8, 19.5],
];

// Down the blank stretches of wall between a window and the shafts beside it.
const BANNERS = [
  ...[-13.0, 6.3, 13.0].map((x) => [x, 19.2, -26.78, 0, 1.9, 8.6]),
  ...[-13.0, -6.3, 13.0].map((x) => [x, 19.2, 26.78, Math.PI, 1.9, 8.6]),
  ...[-13.0, 6.3, 13.0].map((z) => [-26.78, 19.2, z, Math.PI / 2, 1.9, 8.6]),
  ...[-13.0, 6.3, -6.3].map((z) => [26.78, 19.2, z, -Math.PI / 2, 1.9, 8.6]),
];

export function buildArena(layout, scene, world, opts = {}) {
  const updatables = [];
  // Atmosphere is always *built*, only hidden on low — otherwise the graphics
  // setting could never turn it back on without a page reload.
  const atmosphere = [];
  const quality = opts.quality ?? 'high';
  installWorldLight();
  setBreaches(layout.abyssRects);
  const texSize = TEXTURE_DETAIL[quality] ?? 512;
  setSurfaceAnisotropy(Math.min(8, opts.anisotropy ?? 8));
  const rng = mulberry32(20260824);

  // ---------- collisions ----------
  for (const b of layout.colliders) {
    world.addBox(b.min[0], b.min[1], b.min[2], b.max[0], b.max[1], b.max[2]);
  }

  // ---------- stone: merged per surface ----------
  const allBoxes = [...layout.colliders, ...layout.visuals];
  const buckets = { ashlar: [], slab: [], marble: [], rough: [] };
  for (const b of allBoxes) {
    if (b.art) continue;                           // gothic.js has something better
    const geo = stoneBoxGeometry(b, { texel: TEXEL_SCALE, bevel: 0.07 });
    if (!geo) continue;
    applyVertexTint(geo, stoneTint(b.tint), 0.025, rng);
    (buckets[b.surf ?? SURFACE_BY_TINT[b.tint] ?? 'ashlar']).push(geo);
  }
  const gothic = buildGothic(layout, { ashlar: stoneTint(0x565064), slab: stoneTint(0x5d5866), rough: stoneTint(0x504a5a) });
  for (const kind of ['ashlar', 'slab', 'rough']) buckets[kind].push(gothic[kind].geometry());

  const stoneMaterials = {};
  for (const [kind, geos] of Object.entries(buckets)) {
    const s = getSurface(kind, texSize, 1000 + kind.length * 37);
    const mat = createStoneMaterial(s, { ...SURFACE_MATERIAL[kind], quality });
    const mesh = new THREE.Mesh(mergeGeometries(geos, false), mat);
    mesh.castShadow = true;
    mesh.name = `stone:${kind}`;
    // Last of the solid things. A tile GPU works out what is hidden before it
    // shades anything - until a material can discard, as the bodies' does, and
    // then every wall already drawn behind one has been paid for.
    mesh.renderOrder = 1;
    scene.add(mesh);
    geos.forEach((g) => g.dispose());
    stoneMaterials[kind] = mat;
  }

  // Swap texture resolution, shadow map and shader detail without rebuilding
  // geometry — the graphics setting takes effect at once, not on the next load.
  const setDetail = (q) => {
    const preset = QUALITY_PRESETS[q] ?? QUALITY_PRESETS.medium;
    for (const o of atmosphere) o.visible = preset.atmosphere;
    fitMoonShadow(moonLight, preset.shadowMap);
    setRigShadows(q === 'high' ? 4 : 2);
    const size = TEXTURE_DETAIL[q] ?? 512;
    for (const [kind, mat] of Object.entries(stoneMaterials)) {
      mat.setDetail(q, getSurface(kind, size, 1000 + kind.length * 37));
    }
  };

  // ---------- glass ----------
  const glassTex = makeGlassTexture();
  const glassMat = new THREE.MeshBasicMaterial({ map: glassTex, side: THREE.DoubleSide });
  scene.add(new THREE.Mesh(gothic.glass, glassMat));
  updatables.push((t) => {
    // clouds cross the moon outside; now and then something else does
    glassMat.color.setScalar(1.25 + 0.16 * Math.sin(t * 0.31) + 0.04 * Math.sin(t * 5.1));
  });

  // ---------- fire, wax, iron, lava, sky ----------
  const wax = [], candles = [];
  const flames = layout.torches.map((t) => ({ pos: [t.pos[0], t.pos[1] + 0.02, t.pos[2]], size: 0.82 }));
  for (const [x, y, z, n] of CANDLES) {
    const c = candleCluster([x, y, z], n, rng);
    wax.push(...c.wax); flames.push(...c.flames); candles.push(c.light);
  }
  const iron = [];
  for (const at of CHANDELIERS) {
    const c = chandelier(at, rng);
    iron.push(...c.iron); wax.push(...c.wax); flames.push(...c.flames); candles.push(c.light);
  }
  scene.add(createWax(wax), ironwork(layout, iron), createBanners(BANNERS), createLava(layout.abyssRects), createSky(), createFlames(flames));

  // ---------- magic circle on the dais ----------
  const circleTex = makeArcaneCircleTexture();
  const circleMat = new THREE.MeshBasicMaterial({
    map: circleTex, transparent: true, blending: THREE.AdditiveBlending,
    depthWrite: false, color: new THREE.Color(0.8, 0.8, 0.8),
  });
  const circle = new THREE.Mesh(
    new THREE.PlaneGeometry(layout.magicCircle.radius * 2, layout.magicCircle.radius * 2),
    circleMat
  );
  circle.rotation.x = -Math.PI / 2;
  circle.position.set(...layout.magicCircle.pos);
  scene.add(circle);

  // a counter-rotating inner ring gives the sigil visible mechanism
  const inner = new THREE.Mesh(
    new THREE.PlaneGeometry(layout.magicCircle.radius * 1.05, layout.magicCircle.radius * 1.05),
    circleMat.clone()
  );
  inner.rotation.x = -Math.PI / 2;
  inner.position.set(layout.magicCircle.pos[0], layout.magicCircle.pos[1] + 0.01, layout.magicCircle.pos[2]);
  scene.add(inner);

  updatables.push((t, dt) => {
    circle.rotation.z += dt * 0.10;
    inner.rotation.z -= dt * 0.17;
    const pulse = 0.50 + 0.11 * Math.sin(t * 1.3) + 0.04 * Math.sin(t * 4.7);
    circleMat.color.setScalar(pulse);
    inner.material.color.setScalar(pulse * 0.72);
  });

  // ---------- what floats ----------
  // sparks off every torch, and up out of the breaches
  const vents = layout.abyssRects.flatMap((r) => Array.from({ length: 7 }, () => [
    r.x0 + 1 + rng() * (r.x1 - r.x0 - 2), -6, r.z0 + 1 + rng() * (r.z1 - r.z0 - 2),
  ]));
  for (const [src, o] of [[layout.torches.map((t) => t.pos), { perSource: 16, rise: 4.2 }], [vents, { perSource: 14, rise: 13 }]]) {
    const embers = createEmbers(src, o);
    scene.add(embers.points);
    atmosphere.push(embers.points);
    updatables.push((t) => { if (embers.points.visible) embers.update(t); });
  }
  const motes = createDustMotes({ count: 2200, bounds: { min: [-27, -4, -27], max: [27, 22, 27] } });
  scene.add(motes.points);
  atmosphere.push(motes.points);
  updatables.push((t) => { if (motes.points.visible) motes.update(t); });

  // ---------- global lighting ----------
  // No scene.fog: the air is a post pass now (see FOG_FRAG in postfx.js).
  scene.background = new THREE.Color(0x05060f);

  // The only light in the hall that is still a light: it has to be, because it
  // is what the mage and the demons cast real shadows from. Everything else that
  // stands still is solved once into the light volume.
  const moonLight = new THREE.DirectionalLight(MOON_COLOR, MOON_INTENSITY);
  moonLight.position.copy(MOON_DIR).multiplyScalar(43);
  moonLight.castShadow = true;
  moonLight.shadow.camera.left = -34;
  moonLight.shadow.camera.right = 34;
  moonLight.shadow.camera.top = 34;
  moonLight.shadow.camera.bottom = -34;
  moonLight.shadow.camera.near = 4;
  moonLight.shadow.camera.far = 90;
  moonLight.shadow.bias = -0.0004;
  moonLight.shadow.normalBias = 0.045;
  scene.add(moonLight, moonLight.target);

  const light = bakeLightVolume(opts.renderer, layout, allBoxes, candles);
  worldLight.uLvGlass.value = glassTex;

  setDetail(quality);
  return { updatables, setDetail, stoneMaterials, light, moonLight };
}

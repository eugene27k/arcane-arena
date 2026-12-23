import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { getWeathering } from '../fx/surfaces.js';
import { mulberry32 } from '../fx/noise.js';
import { VAULT } from './arenaLayout.js';
import { vaultHeight } from './gothic.js';
import { bindWorldLight, MOON_DIR, worldLight, worldLightKey } from './lightVolume.js';

// What is in the hall that is not stone: fire, wax, iron, lava and the sky
// through the hole in the roof. Each kind is one mesh and one draw call however
// many of it there are.

const weather = () => ({ value: getWeathering() });

// ------------------------------------------------------------------- fire ---

/**
 * Every standing flame, from torch to candle, as one instanced card that turns
 * to face the eye. The shape is a teardrop eaten away by rising noise: it is
 * the edge that has to move, a glowing blob that swells and shrinks never looks
 * like it is burning.
 * `list`: [{ pos: [x, y, z], size, }] — pos is the root of the flame.
 */
export function createFlames(list) {
  const geo = new THREE.InstancedBufferGeometry();
  const quad = new THREE.PlaneGeometry(1, 1); quad.translate(0, 0.5, 0);
  geo.index = quad.index; geo.attributes.position = quad.attributes.position; geo.attributes.uv = quad.attributes.uv;
  const rng = mulberry32(606), at = new Float32Array(list.length * 4), seed = new Float32Array(list.length);
  list.forEach((f, i) => { at.set([...f.pos, f.size], i * 4); seed[i] = rng(); });
  geo.setAttribute('aAt', new THREE.InstancedBufferAttribute(at, 4));
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 1));
  geo.instanceCount = list.length;
  const mat = new THREE.ShaderMaterial({
    uniforms: { uLvTime: worldLight.uLvTime, uLvFlick: worldLight.uLvFlick, uNoise: weather() },
    vertexShader: /* glsl */`
      attribute vec4 aAt; attribute float aSeed;
      uniform float uLvTime, uLvFlick;
      varying vec2 vP; varying float vSeed, vGlow;
      void main() {
        vP = vec2( uv.x * 2.0 - 1.0, uv.y ); vSeed = aSeed;
        // breathes with the light it casts (lvFlicker, in lightVolume.js)
        float f = uLvFlick * sin( uLvTime * 9.1 + dot( aAt.xyz, vec3( 0.5, 0.35, 0.65 ) ) );
        vGlow = 1.0 + f;
        vec3 view = cameraPosition - aAt.xyz;
        vec3 side = normalize( vec3( view.z, 0.0, -view.x ) + 1e-4 );
        // stands up straight, but leans enough to survive being looked down on
        vec3 up = normalize( mix( vec3( 0.0, 1.0, 0.0 ), cross( normalize( view ), side ), 0.45 ) );
        vec3 p = aAt.xyz + ( side * position.x * 0.92 + up * ( position.y * ( 1.55 + f * 0.7 ) - 0.12 ) ) * aAt.w;
        gl_Position = projectionMatrix * viewMatrix * vec4( p, 1.0 );
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uNoise; uniform float uLvTime;
      varying vec2 vP; varying float vSeed, vGlow;
      void main() {
        float t = uLvTime * ( 1.0 + vSeed * 0.3 ), y = vP.y;
        vec2 q = vec2( vP.x * 0.10 + vSeed * 7.0, y * 0.13 - t * 0.21 );
        float n = texture2D( uNoise, q ).a * 0.65 + texture2D( uNoise, q * 2.3 + vec2( 0.3, - t * 0.17 ) ).a * 0.35;
        float sway = texture2D( uNoise, vec2( vSeed * 3.0, t * 0.05 + y * 0.03 ) ).a - 0.5;
        float x = vP.x + ( n - 0.5 ) * y * 0.95 + sway * y * y * 0.9;
        // fat above the wick, drawn out to nothing
        float w = 0.62 * pow( max( y, 0.0 ) + 0.03, 0.42 ) * pow( max( 1.0 - y, 0.0 ), 0.78 ) * 1.62;
        float d = 1.0 - abs( x ) / max( w, 0.01 );
        d -= max( n - 0.36, 0.0 ) * y * 2.4;
        float body = smoothstep( 0.0, 0.42, d );
        if ( body < 0.004 ) discard;
        float heat = smoothstep( 0.05, 0.95, d ) * ( 1.15 - y * 0.75 );
        vec3 c = mix( vec3( 1.0, 0.10, 0.012 ), vec3( 1.0, 0.40, 0.07 ), smoothstep( 0.0, 0.42, heat ) );
        c = mix( c, vec3( 1.0, 0.86, 0.50 ), smoothstep( 0.34, 0.95, heat ) );
        c = mix( c, vec3( 0.12, 0.22, 1.0 ) * 0.5, smoothstep( 0.13, 0.0, y ) * 0.75 );   // the blue at the root
        gl_FragColor = vec4( c * body * ( 0.7 + 6.0 * heat * heat ) * vGlow, body * 0.5 );
      }`,
    transparent: true, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  return mesh;
}

/**
 * A handful of candles guttered together. Returns wax triangles, the flames
 * that go on them, and the one soft light the cluster adds to the bake.
 */
export function candleCluster([x, y, z], n, rng, spread = 0.26) {
  const wax = [], flames = [];
  for (let i = 0; i < n; i++) {
    const a = i * 2.4 + rng(), d = spread * Math.sqrt((i + 0.3) / n), r = 0.032 + rng() * 0.026, h = 0.08 + rng() * 0.30;
    const px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
    const profile = [[r * 2.4, 0], [r * 1.5, 0.014], [r * 1.12, 0.05], [r, h * 0.6], [r * 1.05, h - 0.012], [r * 0.8, h], [0.001, h - 0.012]];
    const g = new THREE.LatheGeometry(profile.map(([a1, b]) => new THREE.Vector2(a1, b)), 7);
    // lit from inside by its own flame: brightest at the lip, dead by the foot
    const p = g.attributes.position, c = new Float32Array(p.count * 3);
    for (let k = 0; k < p.count; k++) {
      const u = Math.exp((p.getY(k) - h) * 9.0);
      c.set([0.050 + 1.05 * u, 0.040 + 0.40 * u, 0.028 + 0.10 * u], k * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    g.deleteAttribute('uv'); g.deleteAttribute('normal');
    g.translate(px, y, pz);
    wax.push(g);
    flames.push({ pos: [px, y + h - 0.005, pz], size: 0.085 + rng() * 0.03 });
  }
  return { wax, flames, light: { pos: [x, y + 0.42, z], power: 0.028 * n + 0.03 } };
}

export function createWax(geos) {
  const mesh = new THREE.Mesh(mergeGeometries(geos, false), new THREE.MeshBasicMaterial({ vertexColors: true }));
  geos.forEach((g) => g.dispose());
  return mesh;
}

// ------------------------------------------------------------------- lava ---

/** The bottom of the breaches: crust in plates, drifting apart over the glow. */
export function createLava(rects) {
  const geos = rects.map((r) => {
    const g = new THREE.PlaneGeometry(r.x1 - r.x0 + 9, r.z1 - r.z0 + 9);
    g.rotateX(-Math.PI / 2);
    g.translate((r.x0 + r.x1) / 2, -9.3, (r.z0 + r.z1) / 2);
    return g;
  });
  const mesh = new THREE.Mesh(mergeGeometries(geos, false), new THREE.ShaderMaterial({
    uniforms: { uLvTime: worldLight.uLvTime, uNoise: weather() },
    vertexShader: 'varying vec2 vP; void main() { vP = position.xz; gl_Position = projectionMatrix * viewMatrix * vec4( position, 1.0 ); }',
    fragmentShader: /* glsl */`
      uniform sampler2D uNoise; uniform float uLvTime; varying vec2 vP;
      void main() {
        float t = uLvTime * 0.012;
        vec2 p = vP * 0.034;
        vec2 warp = texture2D( uNoise, p * 0.7 + vec2( t, -t * 0.6 ) ).rg - 0.5;
        float a = texture2D( uNoise, p + warp * 0.22 + vec2( t * 0.8, t ) ).b;
        float b = texture2D( uNoise, p * 2.6 - warp * 0.3 - vec2( t * 1.3, t * 0.4 ) ).r;
        // plates part along the contour lines of a drifting field
        float seam = min( abs( a - 0.5 ) * 2.2, abs( b - 0.5 ) * 3.4 + 0.08 );
        float glow = exp( - seam * 15.0 ) + exp( - seam * 4.2 ) * 0.22;
        float pulse = 0.85 + 0.15 * sin( uLvTime * 0.9 + a * 21.0 );
        vec3 c = vec3( 1.0, 0.16, 0.018 ) * glow * 7.0 * pulse;
        c += vec3( 1.0, 0.55, 0.16 ) * pow( glow, 3.0 ) * 7.0;
        c += vec3( 0.060, 0.012, 0.007 ) * ( 0.4 + b );
        gl_FragColor = vec4( c, 1.0 );
      }`,
  }));
  geos.forEach((g) => g.dispose());
  return mesh;
}

// -------------------------------------------------------------------- sky ---

/** Night through the broken crown, with the moon where its light comes from. */
export function createSky() {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(140, 24, 10, 0, Math.PI * 2, 0, Math.PI * 0.46), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { uLvTime: worldLight.uLvTime, uNoise: weather(), uMoon: { value: MOON_DIR } },
    vertexShader: 'varying vec3 vD; void main() { vD = position; gl_Position = projectionMatrix * viewMatrix * vec4( position + cameraPosition * 0.0, 1.0 ); }',
    fragmentShader: /* glsl */`
      uniform sampler2D uNoise; uniform float uLvTime; uniform vec3 uMoon; varying vec3 vD;
      void main() {
        vec3 d = normalize( vD );
        vec2 p = d.xz / ( d.y + 0.12 );
        float t = uLvTime * 0.0035;
        float c = texture2D( uNoise, p * 0.23 + vec2( t, t * 0.4 ) ).g * 0.62 + texture2D( uNoise, p * 0.71 - vec2( t * 0.7, -t ) ).r * 0.38;
        float cloud = smoothstep( 0.40, 0.72, c );
        float m = dot( d, uMoon ), r = acos( clamp( m, -1.0, 1.0 ) );
        // a big low moon, pocked, thinly veiled
        float disc = smoothstep( 0.071, 0.068, r );
        vec2 s = ( d - uMoon ).xz * 6.5;
        float mare = 0.72 + 0.42 * texture2D( uNoise, s * 0.42 + 0.31 ).g - 0.25 * texture2D( uNoise, s * 1.3 ).r;
        vec3 col = vec3( 0.010, 0.016, 0.040 ) * ( 0.6 + d.y );
        vec2 g = floor( p * 95.0 ), f = fract( p * 95.0 ) - 0.5;
        float h = fract( sin( dot( g, vec2( 41.3, 289.1 ) ) ) * 45758.5 );
        col += vec3( 0.8, 0.9, 1.0 ) * step( 0.986, h ) * smoothstep( 0.16, 0.0, length( f ) ) * ( 0.5 + 0.5 * sin( uLvTime * 2.0 + h * 900.0 ) ) * 0.9 * ( 1.0 - cloud );
        col += vec3( 0.70, 0.82, 1.0 ) * disc * mare * 5.0 * ( 1.0 - cloud * 0.55 );
        float halo = exp( - r * 7.0 ) * 0.55 + exp( - r * 2.2 ) * 0.10;
        col += vec3( 0.34, 0.48, 0.95 ) * halo * ( 0.35 + cloud * 1.5 );
        col += vec3( 0.020, 0.028, 0.060 ) * cloud;
        gl_FragColor = vec4( col, 1.0 );
      }`,
  }));
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return mesh;
}

// ------------------------------------------------------------------- iron ---

const LINK = 0.30;

/** A chain from `a` to `b`, hanging `sag` metres below the straight line. */
export function chain(a, b, sag = 0) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), L = A.distanceTo(B), n = Math.max(2, Math.round(L / (LINK * 0.74)));
  const at = (t) => A.clone().lerp(B, t).setY(A.y + (B.y - A.y) * t - sag * 4 * t * (1 - t));
  const link = new THREE.TorusGeometry(LINK * 0.33, LINK * 0.085, 3, 7);
  link.scale(0.72, 1.45, 1);
  const out = [], up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion(), m = new THREE.Matrix4(), one = new THREE.Vector3(1, 1, 1);
  for (let i = 0; i < n; i++) {
    const p = at((i + 0.5) / n), d = at((i + 1) / n).sub(at(i / n)).normalize();
    const g = link.clone();
    if (i % 2) g.rotateY(Math.PI / 2);
    g.applyMatrix4(m.compose(p, q.setFromUnitVectors(up, d), one));
    out.push(g);
  }
  link.dispose();
  return out;
}

/** A wheel of candles on a chain. Iron, wax, flames, and the one light it adds to the bake. */
export function chandelier([x, y, z], rng) {
  const iron = [], wax = [], flames = [], R = 1.15, n = 10;
  const add = (g) => { g.translate(x, y, z); iron.push(g); };
  for (const [r, h, t] of [[R, 0, 0.045], [R, 0.16, 0.022], [R * 0.42, 0.62, 0.032]]) { const g = new THREE.TorusGeometry(r, t, 4, 28); g.rotateX(Math.PI / 2); g.translate(0, h, 0); add(g); }
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const bar = new THREE.CylinderGeometry(0.022, 0.022, R * 2, 5); bar.rotateZ(Math.PI / 2); bar.rotateY(a); if (i < 3) add(bar);
    iron.push(...chain([x + Math.cos(a) * R, y + 0.05, z + Math.sin(a) * R], [x, y + 2.1, z]));
  }
  iron.push(...chain([x, y + 2.1, z], [x, vaultHeight(x, z) - 0.4, z]));
  const drop = new THREE.ConeGeometry(0.09, 0.5, 6); drop.rotateX(Math.PI); drop.translate(0, -0.2, 0); add(drop);
  for (let i = 0; i < n; i++) {
    const a = ((i + 0.5) / n) * Math.PI * 2, px = Math.cos(a) * R, pz = Math.sin(a) * R;
    const cup = new THREE.CylinderGeometry(0.105, 0.05, 0.1, 7); cup.translate(px, 0.1, pz); add(cup);
    const c = candleCluster([x + px, y + 0.14, z + pz], 1, rng, 0);
    wax.push(...c.wax); flames.push(...c.flames);
  }
  return { iron, wax, flames, light: { pos: [x, y + 0.45, z], power: 0.5 } };
}

/** Everything wrought: sconces, the stakes round the breaches, the chains the bridge hangs by. */
export function ironwork(layout, extra = []) {
  const geos = [...extra], rng = mulberry32(77);
  const add = (g, x, y, z) => { g.translate(x, y, z); geos.push(g); };
  for (const t of layout.torches) {
    const [x, y, z] = t.pos;
    // which way the stone is: a pier's axis if one is close, else the nearer wall
    const p = layout.piers.find((c) => Math.hypot(c.x - x, c.z - z) < 4);
    let bx = p ? p.x - x : 0, bz = p ? p.z - z : 0;
    if (!p) { if (Math.abs(x) > Math.abs(z)) bx = Math.sign(x); else bz = Math.sign(z); }
    const l = Math.hypot(bx, bz); bx /= l; bz /= l;
    const reach = p ? 0.95 : 0.85;
    const arm = new THREE.CylinderGeometry(0.035, 0.045, reach, 6); arm.rotateZ(Math.PI / 2); arm.translate(reach / 2, 0, 0); arm.rotateY(Math.atan2(-bz, bx));
    add(arm, x, y - 0.34, z);
    const scroll = new THREE.TorusGeometry(0.17, 0.024, 4, 12, Math.PI * 1.35); scroll.rotateY(Math.atan2(-bz, bx));
    add(scroll, x + bx * 0.36, y - 0.52, z + bz * 0.36);
    const spike = new THREE.ConeGeometry(0.05, 0.3, 6); spike.rotateX(Math.PI); add(spike, x, y - 0.55, z);
    const cup = new THREE.LatheGeometry([[0.05, -0.4], [0.07, -0.3], [0.13, -0.2], [0.22, -0.06], [0.27, 0.06], [0.24, 0.05], [0.12, -0.08]].map(([a, b]) => new THREE.Vector2(a, b)), 10);
    add(cup, x, y, z);
    for (let i = 0; i < 6; i++) {                  // claws round the cup
      const a = (i / 6) * Math.PI * 2, c = new THREE.ConeGeometry(0.022, 0.26, 4);
      add(c, x + Math.cos(a) * 0.265, y + 0.14, z + Math.sin(a) * 0.265);
    }
  }
  for (const s of layout.stakes) {
    const h = 1.35 + rng() * 0.35, lean = (rng() - 0.5) * 0.22, turn = rng() * 3;
    const g = new THREE.LatheGeometry([[0.10, 0], [0.10, 0.10], [0.055, 0.16], [0.045, h * 0.62], [0.085, h * 0.66], [0.085, h * 0.70], [0.045, h * 0.74], [0.07, h * 0.80], [0.001, h]].map(([a, b]) => new THREE.Vector2(a, b)), 5);
    g.rotateZ(lean); g.rotateY(turn);
    add(g, s.x, -0.04, s.z);
  }
  // the bridge hangs from the great arches it passes under
  for (const z of [-VAULT.pier, VAULT.pier]) for (const x of [-1.62, 1.62]) geos.push(...chain([x, 10.75, z], [x * 0.62, VAULT.spring + VAULT.rise - 0.9, z]));
  for (const x of [-1.62, 1.62]) geos.push(...chain([x, 10.75, 1.0], [x * 2.2, 22.3, 9.4]));
  for (const b of layout.hung) for (const x of [b.min[0] + 0.22, b.max[0] - 0.22]) for (const z of [b.min[2] + 0.22, b.max[2] - 0.22]) {
    geos.push(...chain([x, b.max[1] - 0.1, z], [x, vaultHeight(x, z) + 0.2, z]));
  }
  for (const [x, z, y0, y1] of [[-7.4, 3.2, 15.5, 22.4], [5.4, -8.4, 13.2, 22.7]]) geos.push(...chain([x, y0, z], [x + 0.05, y1, z]));
  const flat = geos.map((g) => { const f = g.index ? g.toNonIndexed() : g; f.deleteAttribute('uv'); if (f !== g) g.dispose(); return f; });
  const mesh = new THREE.Mesh(mergeGeometries(flat, false), new THREE.MeshStandardMaterial({ color: 0x3a3530, roughness: 0.48, metalness: 0.9 }));
  mesh.castShadow = mesh.receiveShadow = true;
  flat.forEach((g) => g.dispose());
  return mesh;
}

// ------------------------------------------------------------------ cloth ---

/** Crimson, a border, and the mark of whoever moved in after the faithful left. */
function makeBannerTexture(w = 256, h = 1024) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'), rng = mulberry32(1313);
  const base = g.createLinearGradient(0, 0, 0, h);
  base.addColorStop(0, '#5e1218'); base.addColorStop(0.45, '#6d141b'); base.addColorStop(1, '#2a090d');
  g.fillStyle = base; g.fillRect(0, 0, w, h);
  g.globalAlpha = 0.07;                              // the weave, and years of smoke
  for (let y = 0; y < h; y += 3) { g.fillStyle = y % 2 ? '#000' : '#ffb090'; g.fillRect(0, y, w, 1); }
  for (let i = 0; i < 90; i++) { g.fillStyle = rng() < 0.7 ? '#000' : '#c04030'; g.beginPath(); g.ellipse(rng() * w, rng() * h, 10 + rng() * 40, 40 + rng() * 160, 0, 0, 7); g.fill(); }
  g.globalAlpha = 1;
  const gold = '#a8813c';
  g.strokeStyle = gold; g.lineWidth = 5; g.strokeRect(17, -20, w - 34, h + 60);
  g.lineWidth = 1.6; g.strokeRect(27, -20, w - 54, h + 60);
  g.save(); g.translate(w / 2, 330); g.lineWidth = 6; g.lineJoin = 'round'; g.fillStyle = gold;
  g.beginPath(); g.arc(0, 0, 82, 0, 7); g.stroke();
  g.lineWidth = 2; g.beginPath(); g.arc(0, 0, 92, 0, 7); g.stroke(); g.beginPath(); g.arc(0, 0, 70, 0, 7); g.stroke();
  g.beginPath();                                     // a horned head, seen from the front
  for (const s of [1, -1]) {
    g.moveTo(0, 56); g.lineTo(14 * s, 34); g.quadraticCurveTo(34 * s, 12, 30 * s, -10);
    g.quadraticCurveTo(62 * s, -22, 52 * s, -62); g.quadraticCurveTo(40 * s, -34, 16 * s, -26); g.lineTo(0, -18); g.closePath();
  }
  g.fill();
  g.fillStyle = '#3a0b10';
  for (const s of [1, -1]) { g.beginPath(); g.moveTo(5 * s, 6); g.lineTo(23 * s, -6); g.lineTo(20 * s, 10); g.closePath(); g.fill(); }
  g.beginPath(); g.moveTo(0, 20); g.lineTo(5, 34); g.lineTo(-5, 34); g.closePath(); g.fill();
  g.fillStyle = gold;
  for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; g.beginPath(); g.moveTo(Math.cos(a - 0.07) * 98, Math.sin(a - 0.07) * 98); g.lineTo(Math.cos(a) * (i % 2 ? 112 : 128), Math.sin(a) * (i % 2 ? 112 : 128)); g.lineTo(Math.cos(a + 0.07) * 98, Math.sin(a + 0.07) * 98); g.fill(); }
  g.restore();
  g.lineWidth = 3;
  for (let y = 520; y < h - 60; y += 74) { g.beginPath(); g.moveTo(w / 2, y); g.lineTo(w / 2 + 15, y + 22); g.lineTo(w / 2, y + 44); g.lineTo(w / 2 - 15, y + 22); g.closePath(); g.stroke(); }
  g.globalCompositeOperation = 'destination-out';    // what moths and claws have left
  g.beginPath(); g.moveTo(-2, h + 2);
  for (let x = -2; x <= w + 14; x += 7 + rng() * 16) g.lineTo(x, h - 26 - rng() * 60 - (rng() < 0.22 ? rng() * 210 : 0));
  g.lineTo(w + 2, h + 2); g.closePath(); g.fill();
  for (let i = 0; i < 5; i++) { const x = rng() * w, y = 560 + rng() * 380, l = 60 + rng() * 150, k = 3 + rng() * 6; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + k, y + l / 2, x + 4, y + l); g.quadraticCurveTo(x - k, y + l / 2, x, y); g.fill(); }
  for (const s of [0, w]) for (let y = 0; y < h; y += 26 + rng() * 60) { g.beginPath(); g.ellipse(s, y, 1 + rng() * 7, 4 + rng() * 14, 0, 0, 7); g.fill(); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

/** `list`: [x, top, z, yaw, width, drop]. One mesh; the draught through the hall moves it in the vertex shader. */
export function createBanners(list) {
  const rng = mulberry32(8);
  const geos = list.map(([x, y, z, yaw, w, h]) => {
    const g = new THREE.PlaneGeometry(w, h, 6, 22), n = g.attributes.position.count, seed = rng() * 60;
    g.translate(0, -h / 2, 0);
    // hangs in folds even when the air is still
    const p = g.attributes.position;
    for (let i = 0; i < n; i++) p.setZ(i, 0.07 * Math.sin(p.getX(i) / w * 13 + seed) * (0.35 - p.getY(i) / h));
    g.computeVertexNormals();
    g.rotateY(yaw); g.translate(x, y, z);
    const a = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) a.set([Math.sin(yaw), Math.cos(yaw), 1 - g.attributes.uv.getY(i), seed], i * 4);
    g.setAttribute('aSway', new THREE.BufferAttribute(a, 4));
    return g;
  });
  const mat = new THREE.MeshStandardMaterial({ map: makeBannerTexture(), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.92, metalness: 0 });
  mat.onBeforeCompile = (shader) => {
    bindWorldLight(shader);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aSway;\nuniform float uLvTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float sw = aSway.z * aSway.z;
        float wave = sin( uLvTime * 0.9 + aSway.w - aSway.z * 3.2 ) * 0.17 + sin( uLvTime * 2.3 + aSway.w * 2.0 - aSway.z * 8.0 ) * 0.045;
        transformed.xz += aSway.xy * wave * sw;`);
  };
  mat.customProgramCacheKey = () => worldLightKey() + ':banner';
  const mesh = new THREE.Mesh(mergeGeometries(geos, false), mat);
  geos.forEach((g) => g.dispose());
  return mesh;
}

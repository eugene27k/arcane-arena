import * as THREE from 'three';
import { WARD } from '../config/playerConfig.js';
import { clamp } from '../core/mathUtils.js';
import { worldLight } from '../world/lightVolume.js';
import { noiseVolume } from '../fx/noiseVolume.js';

// The bubble: glass you only see edge-on, leaded into hexagons, with light
// welling along the line where it meets the stone and a ring running over it
// from wherever something is leaning in.
//
// The hexagons are free. The sphere is an icosahedron cut fine, and the points
// of a triangle that are as near to one corner as to another are exactly the
// borders of the hexagons round those corners - so all a pixel needs is where it
// is inside its own triangle.
const SHELL_VERT = /* glsl */`
  attribute vec3 aCorner;
  varying vec3 vW, vN, vB;
  void main() {
    vB = aCorner; vN = normalize( mat3( modelMatrix ) * position );
    vec4 w = modelMatrix * vec4( position, 1.0 ); vW = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;
const SHELL_FRAG = /* glsl */`
  precision highp float; precision highp sampler3D;
  uniform sampler3D uNoise, uLvSdf; uniform vec3 uLvMin, uLvInv, uColor, uCore, uHitDir;
  uniform float uK, uHit, uTime;
  varying vec3 vW, vN, vB;
  void main() {
    vec3 N = normalize( vN ), V = normalize( cameraPosition - vW );
    // (the last of the rim fades: a sphere of facets has corners there)
    float nv = clamp( dot( N, V ), 0.0, 1.0 ), rim = pow( 1.0 - nv, 2.6 ) * smoothstep( 0.03, 0.17, nv );
    float hi = max( vB.x, max( vB.y, vB.z ) ), lo = min( vB.x, min( vB.y, vB.z ) ), mid = 1.0 - hi - lo;
    float w = fwidth( hi - mid ), lead = smoothstep( 0.05 + w, 0.05 - w, hi - mid );
    float n = textureLod( uNoise, N * 0.55 + vec3( 0.0, uTime * 0.05, uTime * 0.03 ), 0.0 ).r;
    float shimmer = smoothstep( 0.45, 0.85, n );
    float a = acos( clamp( dot( N, uHitDir ), -1.0, 1.0 ) ), front = ( 1.0 - uHit ) * 2.0;
    float ring = exp( - pow( ( a - front ) * 5.0, 2.0 ) ) * uHit;
    float d = textureLod( uLvSdf, ( vW - uLvMin ) * uLvInv, 0.0 ).r, weld = smoothstep( 0.30, 0.0, d );
    vec3 col = uColor * ( rim * ( 0.55 + 0.5 * n ) + 0.012 + weld * ( 0.35 + 0.9 * n ) )
      + mix( uColor, uCore, 0.5 ) * lead * ( 0.05 + 0.35 * rim + 0.30 * shimmer * rim + 0.8 * ring + 0.25 * weld )
      + uColor * ring * 0.6;
    gl_FragColor = vec4( col * uK, 0.0 );
  }
`;

// Mana Shield (PRD §40 sibling of SpellCaster: a held ability rather than a
// cast one). A bubble of spent mana around the mage that sears anything close
// enough to claw — so it answers grunts, which have to reach the wizard to do
// anything, and is wasted on flyers, which never come inside it.
//
// It is toggled, not held, and billed one second at a time: the first second is
// charged the instant it goes up, so flicking the key can never buy free beats
// of damage, and the well running dry drops the ward by itself.
export class ManaShield {
  constructor(game) {
    this.game = game;
    this.active = false;
    this.billT = 0;   // seconds until the next mana charge
    this.pulseT = 0;  // seconds until the next damage beat
    this.flashT = 0;  // visual kick, decays after every beat that landed
    this._t = 0;

    // Additive and depth-write-free, so the wizard reads *through* the ward
    // instead of being sealed inside an opaque ball. Front faces only: it halves
    // the overdraw, and a camera that ends up inside the bubble sees no shell at
    // all. That alone isn't enough to keep a close camera clear — see the
    // proximity fade in update(), which is what actually carries it.
    this.group = new THREE.Group();
    this.group.visible = false;
    const { uLvSdf, uLvMin, uLvInv } = worldLight;
    const shell = new THREE.IcosahedronGeometry(WARD.radius, 5);
    const n = shell.attributes.position.count, corner = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) corner[i * 3 + (i % 3)] = 1;
    shell.setAttribute('aCorner', new THREE.BufferAttribute(corner, 3));
    this.uniforms = {
      uLvSdf, uLvMin, uLvInv, uNoise: { value: noiseVolume() },
      uColor: { value: new THREE.Color(WARD.color).multiplyScalar(1.5) },
      uCore: { value: new THREE.Color(WARD.coreColor).multiplyScalar(1.6) },
      uHitDir: { value: new THREE.Vector3(0, 1, 0) },
      uK: { value: 1 }, uHit: { value: 0 }, uTime: { value: 0 },
    };
    this.shell = new THREE.Mesh(shell, new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: SHELL_VERT, fragmentShader: SHELL_FRAG,
      transparent: true, depthWrite: false, side: THREE.FrontSide, toneMapped: false,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    }));
    this.shell.renderOrder = 6;
    this.group.add(this.shell);
    game.scene.add(this.group);
  }

  // The bind. Raising charges the first second up front — if the pool can't
  // cover it the ward simply doesn't come up (trySpendMana raises the usual
  // insufficient-mana tell on the way past).
  toggle() {
    if (this.active) {
      this.lower('🛡️ Mana Shield down');
      return false;
    }
    const game = this.game;
    if (!game.player.alive) return false;
    if (!game.player.trySpendMana(WARD.manaPerSecond)) {
      game.hud.toast(`🛡️ Not enough mana to raise the shield (${WARD.manaPerSecond}/s)`);
      return false;
    }
    this.active = true;
    this.billT = 1;
    this.pulseT = 0; // bite at once: raising it in a grunt's face has to mean something
    this.flashT = 1;
    this.group.visible = true;
    game.audio.play('shieldUp');
    game.hud.toast(`🛡️ Mana Shield up — ${WARD.manaPerSecond} mana/s, R to drop`);
    return true;
  }

  lower(message = null) {
    if (!this.active) return;
    this.active = false;
    this.group.visible = false;
    this.game.audio.play('shieldDown');
    if (message) this.game.hud.toast(message);
  }

  // Run boundaries (new run, back to the menu, death): torn down without the
  // sound or the toast, since nothing the player did dropped it.
  reset() {
    this.active = false;
    this.billT = 0;
    this.pulseT = 0;
    this.flashT = 0;
    this.group.visible = false;
  }

  update(dt) {
    this._t += dt;
    this.flashT = Math.max(0, this.flashT - dt * 4);
    if (!this.active) return;
    const player = this.game.player;
    if (!player.alive) { this.reset(); return; }

    // ---------- rent ----------
    this.billT -= dt;
    if (this.billT <= 0) {
      if (!player.trySpendMana(WARD.manaPerSecond)) {
        this.lower('🛡️ The well runs dry — the shield fails');
        return;
      }
      this.billT = 1;
    }

    // ---------- the beat ----------
    this.pulseT -= dt;
    if (this.pulseT <= 0) {
      this.pulseT = WARD.pulseInterval;
      this._bite(WARD.dps * WARD.pulseInterval);
    }

    // ---------- visuals ----------
    const c = player.center;
    this.group.position.copy(c);
    this.shell.rotation.y = this._t * 0.12;
    const breathe = 0.5 + 0.5 * Math.sin(this._t * 2.4);
    const kick = this.flashT * this.flashT;
    // Proximity fade, and the reason the ward stays readable: the camera arm
    // collapses to 0.4 m against a wall — deep inside a 2.8 m bubble — and a
    // shell hanging a handspan in front of the lens is violet fog, not a
    // shield. So the whole ward dissolves as the camera closes on it and is
    // simply gone once the camera is inside. Backing into a corner is exactly
    // when the fight most needs to be visible.
    const near = clamp((this.game.camera.position.distanceTo(c) - WARD.radius) / 1.2, 0, 1);
    this.group.visible = near > 0.01;
    this.uniforms.uK.value = (0.6 + 0.15 * breathe + 0.6 * kick) * near;
    this.uniforms.uHit.value = this.flashT;
    this.uniforms.uTime.value = this._t;
    this.group.scale.setScalar(1 + 0.02 * breathe + 0.05 * kick);
  }

  // One beat of the ward. Reach is measured the way every other radial effect
  // in the game measures it — centre distance against the radius plus the
  // demon's own girth — so a body leaning into the bubble counts as inside it.
  _bite(damage) {
    const game = this.game;
    const c = game.player.center;
    let hits = 0;
    for (const e of game.enemies) {
      if (!e.alive) continue;
      if (e.center.distanceTo(c) > WARD.radius + e.cfg.radius) continue;
      // silent: four beats a second across a swarm would be a wall of hit
      // stings, so the ward speaks once per beat instead of once per demon
      e.takeDamage(damage, c, 'shield', true);
      game.fx.wardBite(e.center, WARD.coreColor);
      this.uniforms.uHitDir.value.subVectors(e.center, c).normalize();
      hits++;
    }
    if (hits === 0) return;
    this.flashT = 1;
    game.fx.wardPulse(c, WARD.radius, WARD.color);
    game.audio.play('shieldZap');
  }
}

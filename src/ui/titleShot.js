import * as THREE from 'three';

// The picture behind the title: the mage on the summoning circle with the whole
// nave in front of them. It is the hall the run will be fought in and the spot
// it begins on, so pressing Start does not cut - the lens lets go of its mark
// and comes down onto the mage's shoulder while the first wave gathers.
const EYE = new THREE.Vector3(-1.55, 1.95, 4.55), MARK = new THREE.Vector3(-4.3, 5.35, -14), FOV = 56;
const WALK = 1.5;                       // seconds from the title to the shoulder

const smoother = (t) => t * t * t * (t * (t * 6 - 15) + 10);

export class TitleShot {
  constructor(camera) {
    this.camera = camera;
    this.t = Math.random() * 60;
    this.walk = 0;
    this.lean = { x: 0, y: 0, tx: 0, ty: 0 };                  // the room gives a little as the cursor moves
    this.from = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), fov: FOV };
    this._mark = new THREE.Vector3();
    window.addEventListener('pointermove', (e) => {
      this.lean.tx = (e.clientX / (window.innerWidth || 1)) * 2 - 1;
      this.lean.ty = (e.clientY / (window.innerHeight || 1)) * 2 - 1;
    }, { passive: true });
  }

  hold(dt) {
    const { camera: c, lean: l } = this, k = 1 - Math.exp(-dt * 2.4);
    this.t += dt;
    l.x += (l.tx - l.x) * k; l.y += (l.ty - l.y) * k;
    const t = this.t;
    // a squarer window sees less to the side, so the lens turns to keep the mage in it
    const turn = Math.max(0, 1.6 - c.aspect) * 9;
    c.position.set(
      EYE.x + Math.sin(t * 0.11) * 0.22 + l.x * 0.26,
      EYE.y + Math.sin(t * 0.17 + 1) * 0.06 - l.y * 0.12,
      EYE.z + Math.sin(t * 0.07 + 2) * 0.26,
    );
    c.lookAt(this._mark.set(MARK.x + turn + l.x * 0.5 + Math.sin(t * 0.09) * 0.3, MARK.y - l.y * 0.35, MARK.z));
    if (c.fov !== FOV) { c.fov = FOV; c.updateProjectionMatrix(); }
  }

  leave() {
    this.walk = 1;
    this.from.pos.copy(this.camera.position);
    this.from.quat.copy(this.camera.quaternion);
    this.from.fov = this.camera.fov;
  }

  // Laid over whatever the rig has just decided, so the rig never has to know.
  release(dt) {
    if (this.walk <= 0) return;
    this.walk = Math.max(0, this.walk - dt / WALK);
    const c = this.camera, k = smoother(this.walk);
    c.position.lerp(this.from.pos, k);
    c.quaternion.slerp(this.from.quat, k);
    const own = c.fov;
    c.fov = own + (this.from.fov - own) * k;
    c.updateProjectionMatrix();
    c.fov = own;
  }
}

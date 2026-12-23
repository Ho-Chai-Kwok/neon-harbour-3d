import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import { Physics, G, groups } from '../core/physics';
import { Input } from '../core/input';
import { Rig, randomLook } from '../world/people';
import { rng } from '../core/data';

// Third-person character: walk, sprint, jump, camera orbit with collision.
export class Player {
  rig: Rig;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  ctrl: RAPIER.KinematicCharacterController;
  vel = new THREE.Vector3();
  yaw = 0;
  camYaw = 0; camPitch = 0.12; camDist = 4.2;
  /** when aiming: face this way and strafe */
  aimYaw: number | null = null;
  grounded = false;
  health = 100;
  inVehicle: unknown = null;
  speed = 0;
  private tmp = new THREE.Vector3();
  constructor(public phys: Physics, public scene: THREE.Scene, start: THREE.Vector3) {
    const look = randomLook(rng(7));
    look.shirt.set(0x1d1f24); look.pants.set(0x2a3550);
    this.rig = new Rig(look);
    scene.add(this.rig.root);
    const R = phys.R;
    this.body = phys.world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(start.x, start.y + 1, start.z));
    this.collider = phys.world.createCollider(R.ColliderDesc.capsule(0.55, 0.3).setTranslation(0, 0.85, 0)
      .setCollisionGroups(groups(G.PLAYER, G.WORLD | G.CAR)), this.body);
    this.ctrl = phys.world.createCharacterController(0.02);
    this.ctrl.enableAutostep(0.35, 0.2, true);
    this.ctrl.enableSnapToGround(0.4);
    this.ctrl.setMaxSlopeClimbAngle(50 * Math.PI / 180);
    this.ctrl.setApplyImpulsesToDynamicBodies(true);
  }
  get position() { const t = this.body.translation(); return this.tmp.set(t.x, t.y, t.z); }
  teleport(p: THREE.Vector3) { this.body.setTranslation({ x: p.x, y: p.y + 0.5, z: p.z }, true); this.body.setNextKinematicTranslation({ x: p.x, y: p.y + 0.5, z: p.z }); this.vel.set(0, 0, 0); }
  setVisible(v: boolean) { this.rig.root.visible = v; this.collider.setEnabled(v); }
  update(dt: number, input: Input) {
    const fwd = input.moveY, side = input.moveX;
    const run = input.sprint && this.aimYaw === null;
    const target = (run ? 6.2 : 2.6);
    const dir = new THREE.Vector3();
    if (fwd || side) {
      const s = Math.sin(this.camYaw), c = Math.cos(this.camYaw);
      dir.set(side * c - fwd * s, 0, -side * s - fwd * c).normalize();
      // facing follows movement direction (camera relative)
      if (this.aimYaw === null) {
        const want = Math.atan2(dir.x, dir.z);
        let d = want - this.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
        this.yaw += d * Math.min(1, dt * 12);
      }
    }
    if (this.aimYaw !== null) { let d = this.aimYaw - this.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); this.yaw += d * Math.min(1, dt * 20); }
    const hv = new THREE.Vector3(this.vel.x, 0, this.vel.z);
    hv.lerp(dir.multiplyScalar(target), Math.min(1, dt * (this.grounded ? 10 : 2)));
    this.vel.x = hv.x; this.vel.z = hv.z;
    if (this.grounded && input.was('Space', 'PadA')) this.vel.y = 5.2;
    this.vel.y -= 18 * dt;
    if (this.grounded && this.vel.y < 0) this.vel.y = -1;
    const desired = { x: this.vel.x * dt, y: this.vel.y * dt, z: this.vel.z * dt };
    this.ctrl.computeColliderMovement(this.collider, desired, undefined, groups(0xffff, G.WORLD | G.CAR));
    const mv = this.ctrl.computedMovement();
    this.grounded = this.ctrl.computedGrounded();
    const t = this.body.translation();
    if (t.y < -5) { this.body.setNextKinematicTranslation({ x: t.x, y: 2, z: t.z }); return; }
    this.body.setNextKinematicTranslation({ x: t.x + mv.x, y: t.y + mv.y, z: t.z + mv.z });
    this.speed = Math.hypot(mv.x, mv.z) / Math.max(dt, 1e-4);
    if (this.grounded && this.vel.y < 0) this.vel.y = 0;
    this.rig.root.position.set(t.x + mv.x, t.y + mv.y - 0.05, t.z + mv.z);
    this.rig.root.rotation.y = this.yaw;
    this.rig.animate(dt, this.speed, !this.grounded);
  }
}

// Orbit camera that pulls in when a wall is between it and the target.
export class OrbitCam {
  yaw = Math.PI; pitch = 0.15; dist = 4.5; height = 1.6;
  private cur = new THREE.Vector3();
  constructor(public cam: THREE.PerspectiveCamera, public phys: Physics) {}
  update(dt: number, input: Input, target: THREE.Vector3, opts: { dist?: number; height?: number; follow?: number; shoulder?: number } = {}) {
    this.yaw -= (input.mouseDX * 0.0025 + input.lookX * dt * 0.2);
    this.pitch = THREE.MathUtils.clamp(this.pitch + input.mouseDY * 0.002 + input.lookY * dt * 0.2, -0.45, 1.2);
    this.dist = THREE.MathUtils.clamp(this.dist + input.wheel * 0.004, 2.2, 14);
    if (opts.follow !== undefined) {
      // vehicle: drift back behind the car when the mouse is idle
      let d = opts.follow - this.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
      if (Math.abs(input.mouseDX) < 1) this.yaw += d * Math.min(1, dt * 2.2);
    }
    const dist = opts.dist ?? this.dist, h = opts.height ?? this.height;
    const focus = target.clone(); focus.y += h;
    if (opts.shoulder) focus.add(new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw)).multiplyScalar(opts.shoulder));
    const off = new THREE.Vector3(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch));
    const hit = this.phys.rayHit(focus, off, dist + 0.3);
    const d = hit !== null ? Math.max(0.6, hit - 0.3) : dist;
    const want = focus.clone().addScaledVector(off, d);
    if (want.y < 0.3) want.y = 0.3;
    this.cur.lerp(want, this.cur.lengthSq() === 0 || want.distanceTo(this.cur) > 30 ? 1 : Math.min(1, dt * 14));
    this.cam.position.copy(this.cur);
    this.cam.lookAt(focus);
  }
}

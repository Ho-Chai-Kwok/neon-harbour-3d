import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import { Physics, G, groups } from '../core/physics';
import { vehicleModel, vehicleMat, lightMat, SPECS, type VType } from './models';
import type { Input } from '../core/input';

// Drivable car: Rapier raycast vehicle (suspension per wheel), arcade-tuned handling, handbrake, damage.
export class Vehicle {
  mesh: THREE.Group;
  body: RAPIER.RigidBody;
  ctrl: RAPIER.DynamicRayCastVehicleController;
  spec = SPECS.car;
  health = 100;
  speed = 0; // m/s, signed forward
  driver: 'player' | 'ai' | null = null;
  wrecked = false;
  sirenOn = false;
  private smoke?: THREE.Mesh;
  lastImpact = 0;
  constructor(public phys: Physics, scene: THREE.Scene, public type: VType, pos: THREE.Vector3, yaw: number, variant = 0) {
    const m = vehicleModel(type, variant);
    this.spec = m.spec;
    this.mesh = new THREE.Group();
    const body = new THREE.Mesh(m.body, vehicleMat); body.castShadow = true;
    this.mesh.add(body, new THREE.Mesh(m.lights, lightMat));
    scene.add(this.mesh);
    const R = phys.R, S = this.spec;
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    this.body = phys.world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(pos.x, pos.y + 1.0, pos.z)
      .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }).setLinearDamping(0.05).setAngularDamping(0.6).setCanSleep(true));
    const hh = (S.H - 0.4) / 2;
    phys.world.createCollider(R.ColliderDesc.cuboid(S.W / 2, hh, S.L / 2).setTranslation(0, 0.35 + hh, 0)
      .setMass(S.mass).setFriction(0.4).setRestitution(0.1).setCollisionGroups(groups(G.CAR, 0xffff))
      .setActiveEvents(R.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(S.mass * 8), this.body);
    this.body.userData = { vehicle: this };
    this.ctrl = phys.world.createVehicleController(this.body);
    const wb = S.wheelBase / 2, tw = S.W / 2 - 0.15, r = S.wheelR;
    for (const [x, z] of [[-tw, wb], [tw, wb], [-tw, -wb], [tw, -wb]]) {
      this.ctrl.addWheel({ x, y: r + 0.25, z }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, 0.28, r);
    }
    for (let i = 0; i < 4; i++) {
      this.ctrl.setWheelSuspensionStiffness(i, 28);
      this.ctrl.setWheelSuspensionCompression(i, 2.4);
      this.ctrl.setWheelSuspensionRelaxation(i, 3.2);
      this.ctrl.setWheelMaxSuspensionTravel(i, 0.25);
      this.ctrl.setWheelFrictionSlip(i, type === 'bus' ? 2.2 : 2.6);
      this.ctrl.setWheelSideFrictionStiffness(i, 1.1);
    }
    this.ctrl.indexUpAxis = 1;
    this.ctrl.setIndexForwardAxis = 2;
  }
  get position() { const t = this.body.translation(); return new THREE.Vector3(t.x, t.y, t.z); }
  get yaw() { const r = this.body.rotation(); const q = new THREE.Quaternion(r.x, r.y, r.z, r.w); const f = new THREE.Vector3(0, 0, 1).applyQuaternion(q); return Math.atan2(f.x, f.z); }
  forward() { const r = this.body.rotation(); return new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion(r.x, r.y, r.z, r.w)); }
  drive(dt: number, input: Input | null, ai?: { throttle: number; steer: number; brake: number }) {
    const S = this.spec;
    const v = this.body.linvel();
    const fwd = this.forward();
    this.speed = v.x * fwd.x + v.y * fwd.y + v.z * fwd.z;
    let throttle = 0, brake = 0, steer = 0, hand = false;
    if (input && !this.wrecked) {
      throttle = input.throttle; steer = -input.steer; hand = input.handbrake;
      const rev = input.brake;
      if (rev > 0 && this.speed > 1) brake = rev; else if (rev > 0) throttle = -rev * 0.6;
    } else if (ai) { throttle = ai.throttle; steer = ai.steer; brake = ai.brake; }
    const sp = Math.abs(this.speed);
    const maxSteer = THREE.MathUtils.lerp(0.62, 0.16, Math.min(1, sp / 30));
    const engine = S.mass * (S.maxSpeed > 30 ? 4.8 : 3.2) * (this.health < 25 ? 0.5 : 1);
    let force = throttle * engine;
    if (this.speed > S.maxSpeed && throttle > 0) force = 0;
    for (let i = 0; i < 4; i++) {
      this.ctrl.setWheelEngineForce(i, i >= 2 ? force / 2 : 0); // rear-wheel drive
      this.ctrl.setWheelBrake(i, brake * S.mass * 0.012 + (throttle === 0 && !ai ? S.mass * 0.0012 : 0) + (hand && i >= 2 ? S.mass * 0.03 : 0));
      this.ctrl.setWheelFrictionSlip(i, hand && i >= 2 ? 0.9 : (this.type === 'bus' ? 2.2 : 2.6));
    }
    this.ctrl.setWheelSteering(0, steer * maxSteer);
    this.ctrl.setWheelSteering(1, steer * maxSteer);
    this.ctrl.updateVehicle(dt, undefined, groups(0xffff, G.WORLD | G.CAR));
    // arcade assist: keep the car upright and kill excess sideways drift
    const av = this.body.angvel();
    this.body.setAngvel({ x: av.x * 0.92, y: av.y, z: av.z * 0.92 }, true);
    const t = this.body.translation();
    if (t.y < -3) this.reset();
  }
  reset() {
    const t = this.body.translation(); const y = this.yaw;
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), y);
    this.body.setTranslation({ x: t.x, y: Math.max(t.y, 0) + 1.2, z: t.z }, true);
    this.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true); this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }
  placeAt(p: THREE.Vector3, yaw: number) {
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    this.body.setTranslation({ x: p.x, y: p.y + 1.0, z: p.z }, true);
    this.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true); this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }
  upsideDown() { const r = this.body.rotation(); const up = new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(r.x, r.y, r.z, r.w)); return up.y < 0.3; }
  damage(amount: number) {
    this.health = Math.max(0, this.health - amount);
    if (this.health <= 0 && !this.wrecked) {
      this.wrecked = true;
      (this.mesh.children[0] as THREE.Mesh).material = wreckMat;
    }
  }
  sync(t: number) {
    const p = this.body.translation(), r = this.body.rotation();
    this.mesh.position.set(p.x, p.y, p.z);
    this.mesh.quaternion.set(r.x, r.y, r.z, r.w);
    if (this.health < 45) {
      if (!this.smoke) { this.smoke = new THREE.Mesh(new THREE.SphereGeometry(0.4, 6, 5), smokeMat); this.mesh.add(this.smoke); }
      this.smoke.position.set(0, 1.0 + (t * 1.5) % 1.2, this.spec.L / 2 - 0.6);
      this.smoke.scale.setScalar(0.6 + ((t * 1.5) % 1.2));
    }
  }
  dispose(scene: THREE.Scene) {
    scene.remove(this.mesh);
    this.phys.world.removeVehicleController(this.ctrl);
    this.phys.world.removeRigidBody(this.body);
  }
}
const wreckMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.95 });
const smokeMat = new THREE.MeshBasicMaterial({ color: 0x555555, transparent: true, opacity: 0.35, depthWrite: false });

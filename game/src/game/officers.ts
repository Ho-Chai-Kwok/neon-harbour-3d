import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import { Physics, G, groups } from '../core/physics';
import { Rig, randomLook } from '../world/people';
import { rng } from '../core/data';

// Police officers on foot. They get out of patrol cars near the player.
// 1-2 stars: they run in to arrest. 3+ stars: they keep their distance and shoot.
export interface Officer {
  rig: Rig; body: RAPIER.RigidBody; col: RAPIER.Collider; pos: THREE.Vector3; yaw: number;
  hp: number; dead: boolean; deadT: number; shootT: number; speed: number; hurtT: number; flash: number; strafe: number; path: THREE.Vector3[]; repath: number;
}

export class Officers {
  list: Officer[] = [];
  private ctrl: RAPIER.KinematicCharacterController;
  private r = rng(4242);
  private flashLight: THREE.PointLight;
  /** player was hit: (damage, from) */
  onShootPlayer: ((dmg: number, from: THREE.Vector3) => void) | null = null;
  onKilled: ((o: Officer) => void) | null = null;
  onShot: ((from: THREE.Vector3) => void) | null = null;
  seesPlayer = false;
  /** footway route finder (set by the game) */
  pathfind: ((a: THREE.Vector3, b: THREE.Vector3) => THREE.Vector3[]) | null = null;
  constructor(public phys: Physics, public scene: THREE.Scene) {
    this.ctrl = phys.world.createCharacterController(0.02);
    this.ctrl.enableAutostep(0.35, 0.2, true);
    this.ctrl.enableSnapToGround(0.4);
    this.flashLight = new THREE.PointLight(0xffc070, 0, 8, 2); scene.add(this.flashLight);
  }
  spawn(at: THREE.Vector3) {
    if (this.list.filter(o => !o.dead).length >= 10) return;
    const look = randomLook(this.r);
    look.shirt.set(0x9ec3e6); look.pants.set(0x1b2436); look.shoe.set(0x111111);
    const rig = new Rig(look);
    // peaked cap
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.13, 0.08, 12), new THREE.MeshStandardMaterial({ color: 0x1b2436 }));
    cap.position.y = 0.26; rig.head.add(cap);
    const gun = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.1, 0.18), new THREE.MeshStandardMaterial({ color: 0x151515 }));
    gun.position.set(0, -0.58, 0.06); rig.armR.add(gun);
    this.scene.add(rig.root);
    const R = this.phys.R;
    const body = this.phys.world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(at.x, at.y + 0.2, at.z));
    const col = this.phys.world.createCollider(R.ColliderDesc.capsule(0.55, 0.28).setTranslation(0, 0.85, 0).setCollisionGroups(groups(G.PED, G.WORLD | G.CAR)), body);
    this.list.push({ rig, body, col, pos: at.clone(), yaw: 0, hp: 3, dead: false, deadT: 0, shootT: 1 + this.r(), speed: 0, hurtT: 0, flash: 0, strafe: this.r() < 0.5 ? -1 : 1, path: [], repath: 0 });
  }
  clear() { for (const o of this.list) this.remove(o); this.list = []; }
  private remove(o: Officer) { this.scene.remove(o.rig.root); this.phys.world.removeRigidBody(o.body); }

  update(dt: number, level: number, player: THREE.Vector3, playerInCar: boolean, arrest: (dt: number) => void, hidden = false) {
    this.seesPlayer = false;
    const eye = player.clone().add(new THREE.Vector3(0, 1.3, 0));
    for (const o of this.list) {
      if (o.dead) {
        o.deadT += dt;
        o.rig.root.rotation.x = Math.min(Math.PI / 2, o.rig.root.rotation.x + dt * 6);
        continue;
      }
      const toP = player.clone().sub(o.pos); toP.y = 0;
      const dist = toP.length();
      // line of sight
      const from = o.pos.clone().add(new THREE.Vector3(0, 1.5, 0));
      const dir = eye.clone().sub(from); const d = dir.length(); dir.normalize();
      const hit = this.phys.rayHit(from, dir, d, groups(0xffff, G.WORLD));
      const los = !hidden && d < 70 && (hit === null || hit > d - 0.4);
      if (los) this.seesPlayer = true;
      let move = new THREE.Vector3();
      let speed = 0;
      // out of sight or far: walk the pavements towards the player instead of into walls
      o.repath -= dt;
      if ((!los || dist > 14) && this.pathfind && (o.repath <= 0 || !o.path.length)) { o.path = this.pathfind(o.pos, player); o.repath = 3; }
      while (o.path.length && Math.hypot(o.path[0].x - o.pos.x, o.path[0].z - o.pos.z) < 1.5) o.path.shift();
      const viaPath = (!los || dist > 14) && o.path.length > 0;
      if (viaPath) toP.set(o.path[0].x - o.pos.x, 0, o.path[0].z - o.pos.z);
      // within arm's reach at low alert: arrest, whatever the sight line says (arcades block the ray)
      if (level <= 2 && dist < 1.7 && !playerInCar && !hidden) arrest(dt);
      if (level <= 2 || !los) {
        // close in (arrest), or search toward the player's position
        if (viaPath || dist > (hidden ? 4 : 1.4)) { move = toP.clone().normalize(); speed = dist > 8 ? 5.0 : 3.2; }
        else if (hidden) { /* wait outside the door */ }
      } else {
        // armed response: hold 8-18 m, strafe, shoot
        if (viaPath || dist > 18) { move = toP.clone().normalize(); speed = 4.6; }
        else if (dist < 7) { move = toP.clone().normalize().negate(); speed = 2.5; }
        else { move = new THREE.Vector3(toP.z, 0, -toP.x).normalize().multiplyScalar(o.strafe); speed = 1.6; if (this.r() < dt * 0.3) o.strafe *= -1; }
        o.shootT -= dt;
        if (o.shootT <= 0 && los && dist < 45) {
          o.shootT = 0.9 + this.r() * 0.9;
          o.flash = 0.06; this.flashLight.position.copy(from); this.flashLight.intensity = 25;
          this.onShot?.(from);
          const chance = (playerInCar ? 0.35 : 0.3) * (dist < 12 ? 1.2 : dist > 30 ? 0.6 : 1);
          if (this.r() < chance) this.onShootPlayer?.(6 + Math.round(this.r() * 4), from);
        }
      }
      o.yaw = Math.atan2(toP.x, toP.z);
      const want = move.multiplyScalar(speed * dt);
      want.y = -0.2;
      // on a footway route they follow the pavement (which runs under arcades and podiums), so only cars block them;
      // chasing directly, walls block them too
      this.ctrl.computeColliderMovement(o.col, { x: want.x, y: want.y, z: want.z }, undefined, viaPath ? groups(0xffff, G.CAR) : groups(0xffff, G.WORLD | G.CAR));
      const mv = this.ctrl.computedMovement();
      const t = o.body.translation();
      o.body.setNextKinematicTranslation({ x: t.x + mv.x, y: Math.max(0, t.y + mv.y), z: t.z + mv.z });
      o.pos.set(t.x + mv.x, Math.max(0, t.y + mv.y), t.z + mv.z);
      o.speed = Math.hypot(mv.x, mv.z) / Math.max(dt, 1e-4);
      o.rig.root.position.copy(o.pos); o.rig.root.rotation.y = o.yaw;
      o.rig.animate(dt, o.speed);
      if (level >= 3 && los) { o.rig.armR.rotation.x = -Math.PI / 2; o.rig.armL.rotation.x = -1.3; }
      o.hurtT = Math.max(0, o.hurtT - dt);
    }
    this.flashLight.intensity = Math.max(0, this.flashLight.intensity - dt * 200);
    // tidy up bodies
    for (const o of this.list.filter(x => x.dead && x.deadT > 30)) this.remove(o);
    this.list = this.list.filter(x => !(x.dead && x.deadT > 30));
    if (level === 0) for (const o of this.list.filter(x => !x.dead && x.pos.distanceTo(player) > 40)) { this.remove(o); o.deadT = 999; }
    this.list = this.list.filter(x => x.deadT < 999);
  }
  damage(o: Officer, dmg: number) {
    if (o.dead) return;
    o.hp -= dmg; o.hurtT = 0.3;
    if (o.hp <= 0) {
      o.dead = true; o.deadT = 0;
      this.phys.world.removeCollider(o.col, false);
      this.onKilled?.(o);
    }
  }
  hitAt(pos: THREE.Vector3, radius: number, dmg: number) {
    for (const o of this.list) if (!o.dead && Math.hypot(o.pos.x - pos.x, o.pos.z - pos.z) < radius) { this.damage(o, dmg); return o; }
    return null;
  }
  rayHit(o: THREE.Vector3, d: THREE.Vector3, max: number) {
    let best: { o: Officer; t: number; head: boolean } | null = null;
    const c = new THREE.Vector3();
    for (const of of this.list) {
      if (of.dead) continue;
      for (const [y, r, head] of [[1.65, 0.16, true], [1.2, 0.32, false], [0.6, 0.25, false]] as const) {
        c.copy(of.pos).setY(of.pos.y + y);
        const oc = o.clone().sub(c); const b = oc.dot(d), h = b * b - (oc.lengthSq() - r * r);
        if (h < 0) continue; const t = -b - Math.sqrt(h);
        if (t > 0 && t < max && (!best || t < best.t)) best = { o: of, t, head };
      }
    }
    return best;
  }
  get active() { return this.list.filter(o => !o.dead).length; }
}

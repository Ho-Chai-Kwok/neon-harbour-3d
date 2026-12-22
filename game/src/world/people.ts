import * as THREE from 'three';

// Low-poly articulated people. Parts: hips, torso, head, 2 arms, 2 legs (pivoted at the joints).
// The player uses a normal rig; crowds use the same parts as InstancedMeshes posed in JS.

export const PART = {
  torso: new THREE.BoxGeometry(0.42, 0.56, 0.24).translate(0, 0.28, 0),
  hips: new THREE.BoxGeometry(0.38, 0.18, 0.22).translate(0, 0.0, 0),
  head: new THREE.SphereGeometry(0.12, 10, 8).scale(1, 1.15, 1.05).translate(0, 0.13, 0),
  hair: new THREE.SphereGeometry(0.128, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55).translate(0, 0.15, -0.005),
  arm: new THREE.BoxGeometry(0.11, 0.58, 0.12).translate(0, -0.27, 0),
  leg: new THREE.BoxGeometry(0.15, 0.86, 0.16).translate(0, -0.43, 0),
  shoe: new THREE.BoxGeometry(0.15, 0.08, 0.27).translate(0, -0.86, 0.04),
};

export interface Look { shirt: THREE.Color; pants: THREE.Color; skin: THREE.Color; hair: THREE.Color; shoe: THREE.Color }
const SHIRTS = [0xf2f2f2, 0x222428, 0x2e4a7a, 0x8a1e2a, 0x4a6b3a, 0xd9c27a, 0x5c5c66, 0xc94f7c, 0x2a7a8a, 0xe08a3c];
const PANTS = [0x1c1f26, 0x2c3e5c, 0x3b3b3b, 0x6b5a45, 0x101010, 0x4a4f5a];
const SKIN = [0xe8c09f, 0xd9ab84, 0xc69270, 0xf0cfb2, 0xb07e5c];
const HAIR = [0x0d0b0a, 0x1a1512, 0x2b2018, 0x5a4a40, 0x8a8580];
export function randomLook(r: () => number): Look {
  const p = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  return { shirt: new THREE.Color(p(SHIRTS)), pants: new THREE.Color(p(PANTS)), skin: new THREE.Color(p(SKIN)), hair: new THREE.Color(p(HAIR)), shoe: new THREE.Color(r() < 0.5 ? 0xeeeeee : 0x151515) };
}

export class Rig {
  root = new THREE.Group();
  hips = new THREE.Group(); torso = new THREE.Group(); head = new THREE.Group();
  armL = new THREE.Group(); armR = new THREE.Group(); legL = new THREE.Group(); legR = new THREE.Group();
  phase = 0;
  constructor(look: Look) {
    const m = (c: THREE.Color, r = 0.8) => new THREE.MeshStandardMaterial({ color: c, roughness: r });
    const shirt = m(look.shirt), pants = m(look.pants), skin = m(look.skin, 0.6), hair = m(look.hair, 0.9), shoe = m(look.shoe, 0.5);
    this.hips.position.y = 0.95;
    this.root.add(this.hips);
    this.hips.add(new THREE.Mesh(PART.hips, pants));
    this.torso.position.y = 0.06; this.hips.add(this.torso);
    this.torso.add(new THREE.Mesh(PART.torso, shirt));
    this.head.position.y = 0.6; this.torso.add(this.head);
    this.head.add(new THREE.Mesh(PART.head, skin), new THREE.Mesh(PART.hair, hair));
    this.armL.position.set(-0.27, 0.52, 0); this.armR.position.set(0.27, 0.52, 0);
    this.torso.add(this.armL, this.armR);
    this.armL.add(new THREE.Mesh(PART.arm, shirt)); this.armR.add(new THREE.Mesh(PART.arm, shirt));
    this.legL.position.set(-0.1, -0.05, 0); this.legR.position.set(0.1, -0.05, 0);
    this.hips.add(this.legL, this.legR);
    for (const l of [this.legL, this.legR]) { l.add(new THREE.Mesh(PART.leg, pants)); l.add(new THREE.Mesh(PART.shoe, shoe)); }
    this.root.traverse(o => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; } });
  }
  animate(dt: number, speed: number, airborne = false) {
    this.phase += dt * (2.2 + speed * 1.6);
    const a = Math.min(1, speed / 2) * (speed > 4.5 ? 0.95 : 0.55);
    const s = Math.sin(this.phase);
    this.legL.rotation.x = s * a; this.legR.rotation.x = -s * a;
    this.armL.rotation.x = -s * a * 0.9; this.armR.rotation.x = s * a * 0.9;
    this.hips.position.y = 0.95 + Math.abs(Math.cos(this.phase)) * 0.04 * a;
    this.torso.rotation.x = speed > 4.5 ? 0.18 : 0.04 * a;
    if (airborne) { this.legL.rotation.x = 0.5; this.legR.rotation.x = -0.2; this.armL.rotation.x = this.armR.rotation.x = -2.2; }
  }
}

import RAPIER from '@dimforge/rapier3d-compat';
import type * as THREE from 'three';
import type { V2 } from './data';
import { signedArea } from './data';

export type R = typeof RAPIER;
export let RAPIER_: R;

// Collision groups (membership << 16 | filter)
export const G = { WORLD: 1, PLAYER: 2, CAR: 4, PED: 8 };
export const groups = (member: number, filter: number) => (member << 16) | filter;

export class Physics {
  world!: RAPIER.World;
  R!: R;
  private chunkBodies = new Map<string, RAPIER.RigidBody>();
  async init() {
    await RAPIER.init();
    RAPIER_ = RAPIER;
    this.R = RAPIER;
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = 1 / 60;
    const ground = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    this.world.createCollider(RAPIER.ColliderDesc.cuboid(3000, 0.5, 3600).setTranslation(140, -0.5, 1300).setFriction(1.0)
      .setCollisionGroups(groups(G.WORLD, 0xffff)), ground);
  }
  // Separate, simplified collision prisms per chunk (never the render meshes).
  addChunk(key: string, prisms: { y: number; h: number; p: V2[] }[], sidewalk?: THREE.BufferGeometry) {
    if (this.chunkBodies.has(key)) return;
    const body = this.world.createRigidBody(this.R.RigidBodyDesc.fixed());
    for (const pr of prisms) {
      let ring = pr.p;
      if (ring.length < 3) continue;
      if (signedArea(ring) < 0) ring = ring.slice().reverse();
      const n = ring.length;
      const v = new Float32Array(n * 2 * 3);
      for (let i = 0; i < n; i++) {
        v.set([ring[i][0], pr.y, ring[i][1]], i * 3);
        v.set([ring[i][0], pr.y + pr.h, ring[i][1]], (n + i) * 3);
      }
      const ix: number[] = [];
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        ix.push(i, n + j, j, i, n + i, n + j);
      }
      // caps via fan (prisms are mostly convex-ish; trimesh tolerates concavity for walls which is what matters)
      for (let i = 1; i < n - 1; i++) ix.push(n, n + i + 1, n + i, 0, i, i + 1);
      const cd = this.R.ColliderDesc.trimesh(v, new Uint32Array(ix)).setCollisionGroups(groups(G.WORLD, 0xffff)).setFriction(0.6);
      this.world.createCollider(cd, body);
    }
    if (sidewalk) {
      const pos = sidewalk.getAttribute('position').array as Float32Array;
      const idx = sidewalk.getIndex();
      if (idx && pos.length) {
        const cd = this.R.ColliderDesc.trimesh(new Float32Array(pos), new Uint32Array(idx.array as ArrayLike<number>))
          .setCollisionGroups(groups(G.WORLD, 0xffff)).setFriction(0.9);
        this.world.createCollider(cd, body);
      }
    }
    this.chunkBodies.set(key, body);
  }
  /** static box collider (interiors); centre, half sizes, rotation about y */
  addBox(c: { x: number; y: number; z: number }, hx: number, hy: number, hz: number, rotY = 0) {
    const body = this.world.createRigidBody(this.R.RigidBodyDesc.fixed().setTranslation(c.x, c.y, c.z)
      .setRotation({ x: 0, y: Math.sin(rotY / 2), z: 0, w: Math.cos(rotY / 2) }));
    this.world.createCollider(this.R.ColliderDesc.cuboid(hx, hy, hz).setCollisionGroups(groups(G.WORLD, 0xffff)), body);
    return body;
  }
  step(dt: number) {
    this.world.timestep = Math.min(dt, 1 / 30);
    this.world.step();
  }
  // Line of sight (police) and camera collision
  rayHit(o: THREE.Vector3, d: THREE.Vector3, max: number, filter = groups(0xffff, G.WORLD)) {
    const ray = new this.R.Ray({ x: o.x, y: o.y, z: o.z }, { x: d.x, y: d.y, z: d.z });
    const hit = this.world.castRay(ray, max, true, undefined, filter);
    return hit ? hit.timeOfImpact : null;
  }
}

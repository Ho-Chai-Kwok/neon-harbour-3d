import * as THREE from 'three';
import type { V2, Meta } from '../core/data';
import { rng } from '../core/data';
import { PART, randomLook } from './people';
import { KERB } from './ground';
import type { Signals, SigCrossing } from '../game/signals';

// Pedestrians walking the LandsD footway network; signalised crossings wait for the green man.
interface Node { p: THREE.Vector3; e: Edge[] }
interface Edge { a: Node; b: Node; len: number; cross: SigCrossing | null; road: boolean }
interface Ped {
  alive: boolean; edge: Edge; fwd: boolean; s: number; speed: number; base: number; pos: THREE.Vector3; yaw: number; phase: number;
  look: number; flee: number; down: number; waiting: boolean; offset: number; hp: number; slot: number;
}

export class Crowd {
  nodes: Node[] = [];
  peds: Ped[] = [];
  max = 80;
  parts: Record<'hips' | 'torso' | 'head' | 'hair' | 'armL' | 'armR' | 'legL' | 'legR', THREE.InstancedMesh>;
  private r = rng(31337);
  private cap = 160;
  private free: number[] = Array.from({ length: 160 }, (_, i) => 159 - i);
  onHit: ((p: Ped) => void) | null = null;
  constructor(public scene: THREE.Scene, foot: V2[][], meta: Meta, public signals: Signals) {
    const key = (x: number, z: number) => `${Math.round(x * 2)},${Math.round(z * 2)}`;
    const map = new Map<string, Node>();
    const get = (x: number, z: number) => {
      const k = key(x, z); let n = map.get(k);
      if (!n) { n = { p: new THREE.Vector3(x, KERB, z), e: [] }; map.set(k, n); this.nodes.push(n); }
      return n;
    };
    const link = (a: Node, b: Node, cross: SigCrossing | null, road: boolean) => {
      const len = a.p.distanceTo(b.p); if (len < 0.2) return;
      const e: Edge = { a, b, len, cross, road }; a.e.push(e); b.e.push(e);
    };
    for (const line of foot) for (let i = 0; i < line.length - 1; i++) link(get(line[i][0], line[i][1]), get(line[i + 1][0], line[i + 1][1]), null, false);
    // crossings: connect to the nearest footway nodes at both ends
    const near = (x: number, z: number) => { let best: Node | null = null, bd = 4; for (const n of this.nodes) { const d = Math.hypot(n.p.x - x, n.p.z - z); if (d < bd) { bd = d; best = n; } } return best; };
    for (const c of meta.crossings) {
      const a = near(c.a[0], c.a[1]) ?? get(c.a[0], c.a[1]), b = near(c.b[0], c.b[1]) ?? get(c.b[0], c.b[1]);
      const sc = c.k === 'signal' ? signals.crossings.find(s => s.a[0] === c.a[0] && s.a[1] === c.a[1]) ?? null : null;
      link(a, b, sc, true);
    }
    const mk = (g: THREE.BufferGeometry, m: THREE.Material) => { const im = new THREE.InstancedMesh(g, m, this.cap); im.count = 0; im.frustumCulled = false; im.castShadow = true; scene.add(im); return im; };
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 });
    this.parts = {
      hips: mk(PART.hips, mat), torso: mk(PART.torso, mat), head: mk(PART.head, mat), hair: mk(PART.hair, mat),
      armL: mk(PART.arm, mat), armR: mk(PART.arm, mat), legL: mk(PART.leg, mat), legR: mk(PART.leg, mat),
    };
    for (let i = 0; i < this.cap; i++) {
      const L = randomLook(rng(i * 13 + 1));
      this.parts.hips.setColorAt(i, L.pants); this.parts.legL.setColorAt(i, L.pants); this.parts.legR.setColorAt(i, L.pants);
      this.parts.torso.setColorAt(i, L.shirt); this.parts.armL.setColorAt(i, L.shirt); this.parts.armR.setColorAt(i, L.shirt);
      this.parts.head.setColorAt(i, L.skin); this.parts.hair.setColorAt(i, L.hair);
    }
  }
  spawn(center: THREE.Vector3, minD: number, maxD: number) {
    for (let k = 0; k < 6; k++) {
      const n = this.nodes[Math.floor(this.r() * this.nodes.length)];
      const d = n.p.distanceTo(center);
      if (d < minD || d > maxD || !n.e.length) continue;
      const e = n.e.find(x => !x.road) ?? n.e[0];
      if (e.road) continue;
      if (!this.free.length) return;
      const base = 1.1 + this.r() * 0.5;
      this.peds.push({ alive: true, edge: e, fwd: e.a === n, s: 0, speed: base, base, pos: n.p.clone(), yaw: 0, phase: this.r() * 6, look: 0, flee: 0, down: 0, waiting: false, offset: (this.r() - 0.5) * 2.2, hp: 1, slot: this.free.pop()! });
      return;
    }
  }
  update(dt: number, focus: THREE.Vector3, dangers: { p: THREE.Vector3; v: THREE.Vector3; r: number }[], max: number) {
    this.max = max;
    for (const p of this.peds) if (p.pos.distanceTo(focus) > 120 && p.down <= 0) p.alive = false;
    for (const p of this.peds) if (!p.alive && p.down <= 0 && p.slot >= 0) { this.free.push(p.slot); p.slot = -1; }
    this.peds = this.peds.filter(p => (p.alive || p.down > 0) && p.slot >= 0);
    let k = 4; while (this.peds.length < Math.min(this.max, this.cap) && k-- > 0) this.spawn(focus, 25, 110);
    for (const p of this.peds) {
      if (p.down > 0) { p.down -= dt; if (p.down <= 0) { p.alive = false; this.free.push(p.slot); p.slot = -1; } continue; }
      // danger: fast vehicles nearby -> run away
      for (const d of dangers) {
        const dist = p.pos.distanceTo(d.p);
        if (dist < d.r) { p.flee = 3.5; }
      }
      const e = p.edge, from = p.fwd ? e.a : e.b, to = p.fwd ? e.b : e.a;
      // signalised crossing: wait at the kerb until the green man
      p.waiting = false;
      if (e.road && e.cross && p.s < 0.2 && p.flee <= 0) {
        const st = this.signals.ped(e.cross);
        if (st !== 'go') { p.waiting = true; }
      }
      const sp = p.waiting ? 0 : (p.flee > 0 ? 4.2 : p.speed) * (e.road ? 1.25 : 1);
      p.flee = Math.max(0, p.flee - dt);
      p.s += sp * dt;
      if (p.s >= e.len) {
        // choose next edge at node "to": avoid going back unless dead end
        const opts = to.e.filter(x => x !== e);
        const nxt = opts.length ? opts[Math.floor(this.r() * opts.length)] : e;
        p.edge = nxt; p.fwd = nxt.a === to; p.s = 0;
        continue;
      }
      const t = p.s / e.len;
      const dir = new THREE.Vector3().subVectors(to.p, from.p).normalize();
      const side = new THREE.Vector3(dir.z, 0, -dir.x).multiplyScalar(e.road ? p.offset * 0.5 : p.offset * 0.6);
      p.pos.lerpVectors(from.p, to.p, t).add(side);
      p.pos.y = e.road ? 0.02 : KERB;
      const want = Math.atan2(dir.x, dir.z);
      let dy = want - p.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      p.yaw += dy * Math.min(1, dt * 6);
      p.phase += dt * (2 + sp * 1.7);
      p.look = sp;
    }
    this.write();
  }
  // knock a pedestrian down (car impact or punch); returns true if someone was hit
  hitAt(pos: THREE.Vector3, radius: number) {
    for (const p of this.peds) if (p.alive && p.down <= 0 && p.pos.distanceTo(pos) < radius) { p.down = 8; this.onHit?.(p); return p; }
    return null;
  }
  private write() {
    const M = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    const P = this.parts;
    let i = 0;
    const Z = new THREE.Matrix4().makeScale(0, 0, 0);
    for (const im of Object.values(P)) for (let k = 0; k < this.cap; k++) im.setMatrixAt(k, Z);
    const set = (im: THREE.InstancedMesh, base: THREE.Matrix4, x: number, y: number, z: number, rx: number) => {
      e.set(rx, 0, 0); q.setFromEuler(e);
      const local = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, ONE);
      im.setMatrixAt(i, M.multiplyMatrices(base, local));
    };
    for (const p of this.peds) {
      if (p.slot < 0) continue;
      i = p.slot;
      const base = new THREE.Matrix4();
      if (p.down > 0) {
        base.compose(p.pos, new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, p.yaw, 0, 'YXZ')), ONE);
        base.multiply(new THREE.Matrix4().makeTranslation(0, -0.95, 0.12));
      } else base.compose(p.pos, new THREE.Quaternion().setFromAxisAngle(UP, p.yaw), ONE);
      const a = Math.min(1, p.look / 2) * (p.look > 3 ? 0.9 : 0.5), s = Math.sin(p.phase);
      const bob = Math.abs(Math.cos(p.phase)) * 0.04 * a;
      set(P.hips, base, 0, 0.95 + bob, 0, 0);
      set(P.torso, base, 0, 1.01 + bob, 0, p.flee > 0 ? 0.2 : 0);
      set(P.head, base, 0, 1.61 + bob, 0, 0); set(P.hair, base, 0, 1.61 + bob, 0, 0);
      set(P.armL, base, -0.27, 1.53 + bob, 0, -s * a * 0.9); set(P.armR, base, 0.27, 1.53 + bob, 0, s * a * 0.9);
      set(P.legL, base, -0.1, 0.9 + bob, 0, s * a); set(P.legR, base, 0.1, 0.9 + bob, 0, -s * a);
    }
    for (const im of Object.values(P)) { im.count = this.cap; im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; }
  }
}
const ONE = new THREE.Vector3(1, 1, 1), UP = new THREE.Vector3(0, 1, 0);
export type { Ped };

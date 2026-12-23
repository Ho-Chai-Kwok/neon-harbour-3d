import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { Roads, V2 } from '../core/data';
import { rng } from '../core/data';
import { Physics, G, groups } from '../core/physics';
import { vehicleModel, vehicleMat, lightMat, SPECS, type VType } from './models';
import type { Signals, SigCrossing } from '../game/signals';

// Directed lanes built from OSM ways (lanes/oneway) and derived streets. Traffic keeps LEFT.
export interface Lane { id: number; from: string; to: string; pts: THREE.Vector3[]; len: number; cum: number[]; cls: string; stops: { s: number; c: SigCrossing }[]; next: number[]; core: boolean; twoWay: number }

export class RoadGraph {
  lanes: Lane[] = [];
  byFrom = new Map<string, number[]>();
  nodePos = new Map<string, THREE.Vector3>();
  constructor(roads: Roads, signals: Signals) {
    for (const [k, v] of Object.entries(roads.nodes)) this.nodePos.set(k, new THREE.Vector3(v[0], 0, v[1]));
    roads.ways.forEach((w, wi) => {
      if (w.isolated) return;           // pieces not joined to the main network: painted, but not driven
      const ids = w.nodes.filter(n => roads.nodes[n]);
      if (ids.length < 2) return;
      const n = Math.max(1, w.lanes);
      const lanesPerDir = w.oneway ? n : Math.max(1, Math.floor(n / 2));
      const dirs = w.oneway ? [1] : [1, -1];
      for (const d of dirs) {
        const seq = d === 1 ? ids : ids.slice().reverse();
        for (let li = 0; li < lanesPerDir; li++) {
          const off = w.oneway ? (li - (n - 1) / 2) * 3.2 : (li + 0.5) * 3.2; // + = left of travel
          const pts = offsetLine(seq.map(id => roads.nodes[id]), off);
          this.addLane(seq[0], seq[seq.length - 1], pts, w.cls, signals, w.oneway ? -1 : wi);
        }
      }
    });
    // connect lanes: a lane may continue into any lane starting at its end node (no immediate U-turn)
    for (const L of this.lanes) {
      L.next = (this.byFrom.get(L.to) ?? []).filter(j => this.lanes[j].to !== L.from || this.lanes[j].pts.length > 3);
      // dead end of a two-way street: turn round into the other direction of the same street
      if (!L.next.length && L.twoWay >= 0) L.next = (this.byFrom.get(L.to) ?? []).filter(j => this.lanes[j].twoWay === L.twoWay);
    }
    this.markCore();
  }
  /** Flag the largest strongly connected set of lanes: from any of them you can drive to any other. */
  private markCore() {
    const n = this.lanes.length, idx = new Int32Array(n).fill(-1), low = new Int32Array(n), on = new Uint8Array(n);
    const stack: number[] = []; let counter = 0; let best: number[] = [];
    for (let s0 = 0; s0 < n; s0++) {
      if (idx[s0] >= 0) continue;
      // iterative Tarjan
      const work: [number, number][] = [[s0, 0]];
      idx[s0] = low[s0] = counter++; stack.push(s0); on[s0] = 1;
      while (work.length) {
        const top = work[work.length - 1]; const v = top[0];
        const nx = this.lanes[v].next;
        if (top[1] < nx.length) {
          const w = nx[top[1]++];
          if (idx[w] < 0) { idx[w] = low[w] = counter++; stack.push(w); on[w] = 1; work.push([w, 0]); }
          else if (on[w]) low[v] = Math.min(low[v], idx[w]);
        } else {
          work.pop();
          if (work.length) { const u = work[work.length - 1][0]; low[u] = Math.min(low[u], low[v]); }
          if (low[v] === idx[v]) {
            const comp: number[] = [];
            for (;;) { const w = stack.pop()!; on[w] = 0; comp.push(w); if (w === v) break; }
            if (comp.length > best.length) best = comp;
          }
        }
      }
    }
    for (const i of best) this.lanes[i].core = true;
  }
  /** Lanes that belong to the connected core. */
  get coreLanes() { return this._core ??= this.lanes.filter(L => L.core); }
  private _core?: Lane[];
  /** Nearest lane, optionally only core lanes and preferring lanes that point along `heading`. */
  nearestCore(p: THREE.Vector3, maxD = 60, heading?: THREE.Vector3, coreOnly = true) {
    let best: { lane: Lane; s: number; d: number } | null = null;
    for (const L of coreOnly ? this.coreLanes : this.lanes) for (let i = 0; i < L.pts.length - 1; i++) {
      const a = L.pts[i], b = L.pts[i + 1];
      const abx = b.x - a.x, abz = b.z - a.z, l2 = abx * abx + abz * abz || 1;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.z - a.z) * abz) / l2));
      let d = Math.hypot(a.x + abx * t - p.x, a.z + abz * t - p.z);
      if (heading) d += (1 - (abx * heading.x + abz * heading.z) / Math.sqrt(l2)) * 4;   // up to 8 m penalty for facing the wrong way
      if (d < maxD && (!best || d < best.d)) best = { lane: L, s: L.cum[i] + t * Math.sqrt(l2), d };
    }
    return best;
  }
  private addLane(from: string, to: string, pts: THREE.Vector3[], cls: string, signals: Signals, twoWay: number) {
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
    const lane: Lane = { id: this.lanes.length, from, to, pts, len: cum[cum.length - 1], cum, cls, stops: [], next: [], core: false, twoWay };
    // signalised crossings this lane drives across: stop 3.5 m before
    for (const c of signals.crossings) {
      for (let i = 0; i < pts.length - 1; i++) {
        const hit = segInt(pts[i].x, pts[i].z, pts[i + 1].x, pts[i + 1].z, c.a[0], c.a[1], c.b[0], c.b[1]);
        if (hit !== null) { lane.stops.push({ s: cum[i] + hit * (cum[i + 1] - cum[i]) - 3.5, c }); break; }
      }
    }
    lane.stops.sort((a, b) => a.s - b.s);
    this.lanes.push(lane);
    const arr = this.byFrom.get(from) ?? []; arr.push(lane.id); this.byFrom.set(from, arr);
  }
  sample(L: Lane, s: number, out: THREE.Vector3, dir: THREE.Vector3) {
    s = Math.max(0, Math.min(L.len, s));
    let i = 1; while (i < L.cum.length - 1 && L.cum[i] < s) i++;
    const a = L.pts[i - 1], b = L.pts[i], seg = L.cum[i] - L.cum[i - 1] || 1;
    const t = (s - L.cum[i - 1]) / seg;
    out.lerpVectors(a, b, t);
    dir.subVectors(b, a).normalize();
  }
  nearestLane(p: THREE.Vector3, maxD = 30) {
    let best: { lane: Lane; s: number; d: number } | null = null;
    for (const L of this.lanes) for (let i = 0; i < L.pts.length - 1; i++) {
      const a = L.pts[i], b = L.pts[i + 1];
      const abx = b.x - a.x, abz = b.z - a.z, l2 = abx * abx + abz * abz || 1;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.z - a.z) * abz) / l2));
      const d = Math.hypot(a.x + abx * t - p.x, a.z + abz * t - p.z);
      if (d < maxD && (!best || d < best.d)) best = { lane: L, s: L.cum[i] + t * Math.sqrt(l2), d };
    }
    return best;
  }
}

function offsetLine(pts: V2[], off: number) {
  const out: THREE.Vector3[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    let tx = b[0] - a[0], tz = b[1] - a[1]; const L = Math.hypot(tx, tz) || 1; tx /= L; tz /= L;
    const nx = tz, nz = -tx; // left of travel (x east, z south)
    out.push(new THREE.Vector3(p[0] + nx * off, 0, p[1] + nz * off));
  }
  return out;
}
function segInt(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number) {
  const r1 = bx - ax, r2 = bz - az, s1 = dx - cx, s2 = dz - cz;
  const den = r1 * s2 - r2 * s1; if (Math.abs(den) < 1e-9) return null;
  const t = ((cx - ax) * s2 - (cz - az) * s1) / den, u = ((cx - ax) * r2 - (cz - az) * r1) / den;
  return t >= 0 && t <= 1 && u >= -0.1 && u <= 1.1 ? t : null;
}

interface Car { type: VType; slot: number; lane: Lane; s: number; v: number; target: number; body: RAPIER.RigidBody; pos: THREE.Vector3; dir: THREE.Vector3; alive: boolean; stuck: number; honk: number; len: number }

const MIX: [VType, number][] = [['taxi', 0.34], ['car', 0.3], ['minibus_g', 0.08], ['minibus_r', 0.06], ['bus', 0.12], ['van', 0.1]];

// Kinematic AI traffic: follows lanes, stops at red lights and behind other vehicles, despawns by distance.
export class Traffic {
  cars: Car[] = [];
  inst = new Map<VType, { body: THREE.InstancedMesh; lights: THREE.InstancedMesh; free: number[] }>();
  max = 28;
  private r = rng(4242);
  private M = new THREE.Matrix4(); private Q = new THREE.Quaternion(); private up = new THREE.Vector3(0, 1, 0);
  playerObstacles: THREE.Vector3[] = [];
  constructor(public graph: RoadGraph, public phys: Physics, public scene: THREE.Scene, public signals: Signals) {
    const cap = 24;
    for (const [t] of MIX) {
      const m = vehicleModel(t, 0);
      const body = new THREE.InstancedMesh(m.body, vehicleMat, cap); body.castShadow = true; body.count = 0;
      const lights = new THREE.InstancedMesh(m.lights, lightMat, cap); lights.count = 0;
      body.frustumCulled = false; lights.frustumCulled = false;
      scene.add(body, lights);
      this.inst.set(t, { body, lights, free: Array.from({ length: cap }, (_, i) => cap - 1 - i) });
    }
    // car colours vary per instance on the generic car class
    const carI = this.inst.get('car')!.body;
    const cols = [0xffffff, 0x222222, 0x8a8f96, 0x3a5a8e, 0x8d2a2a, 0xd9d2c0];
    for (let i = 0; i < 24; i++) carI.setColorAt(i, new THREE.Color(cols[i % cols.length]));
  }
  private pickType(): VType {
    let x = this.r();
    for (const [t, p] of MIX) { if ((x -= p) <= 0) return t; }
    return 'taxi';
  }
  spawnNear(center: THREE.Vector3, minD: number, maxD: number) {
    const cands = this.graph.coreLanes.filter(L => {
      const m = L.pts[Math.floor(L.pts.length / 2)];
      const d = Math.hypot(m.x - center.x, m.z - center.z);
      return d > minD && d < maxD && L.len > 20;
    });
    if (!cands.length) return;
    const lane = cands[Math.floor(this.r() * cands.length)];
    let type = this.pickType();
    if (lane.cls === 'derived' && (type === 'bus')) type = 'taxi';
    const I = this.inst.get(type)!;
    if (!I.free.length) return;
    const s = this.r() * lane.len;
    const pos = new THREE.Vector3(), dir = new THREE.Vector3();
    this.graph.sample(lane, s, pos, dir);
    if (this.cars.some(c => c.alive && c.pos.distanceToSquared(pos) < 144)) return;
    const S = SPECS[type];
    const body = this.phys.world.createRigidBody(this.phys.R.RigidBodyDesc.kinematicPositionBased().setTranslation(pos.x, 0, pos.z));
    this.phys.world.createCollider(this.phys.R.ColliderDesc.cuboid(S.W / 2, S.H / 2, S.L / 2).setTranslation(0, S.H / 2, 0)
      .setCollisionGroups(groups(G.CAR, G.PLAYER | G.CAR)), body);
    const target = (lane.cls === 'primary' ? 13 : lane.cls === 'derived' ? 7 : 10) * (0.8 + this.r() * 0.35);
    const car: Car = { type, slot: I.free.pop()!, lane, s, v: target * 0.6, target, body, pos, dir, alive: true, stuck: 0, honk: 0, len: S.L };
    body.userData = { traffic: car };
    this.cars.push(car);
  }
  despawn(c: Car) {
    c.alive = false;
    this.phys.world.removeRigidBody(c.body);
    this.inst.get(c.type)!.free.push(c.slot);
  }
  // remove a car so the player can take it (carjack); returns its type/pose
  take(c: Car) { const r = { type: c.type, pos: c.pos.clone(), yaw: Math.atan2(c.dir.x, c.dir.z) }; this.despawn(c); return r; }
  update(dt: number, focus: THREE.Vector3) {
    for (const c of this.cars) if (c.alive && c.pos.distanceTo(focus) > 260) this.despawn(c);
    this.cars = this.cars.filter(c => c.alive);
    let tries = 3;
    while (this.cars.length < this.max && tries-- > 0) this.spawnNear(focus, 60, 230);
    const tmp = new THREE.Vector3(), tdir = new THREE.Vector3();
    for (const c of this.cars) {
      // look ahead for a red light, a car in front, or the player
      let limit = c.target;
      for (const st of c.lane.stops) {
        const d = st.s - c.s;
        if (d > -1 && d < 30) {
          const state = this.signals.vehicle(st.c);
          if (state === 'red' || (state === 'amber' && d > 6)) limit = Math.min(limit, Math.max(0, (d - 0.5) * 0.8));
          break;
        }
      }
      const ahead = tmp.copy(c.pos).addScaledVector(c.dir, c.len / 2 + 5);
      for (const o of this.cars) {
        if (o === c) continue;
        const dx = o.pos.x - c.pos.x, dz = o.pos.z - c.pos.z;
        const along = dx * c.dir.x + dz * c.dir.z, lat = Math.abs(dx * c.dir.z - dz * c.dir.x);
        if (along > 0 && along < c.len / 2 + o.len / 2 + 9 && lat < 1.7) limit = Math.min(limit, Math.max(0, (along - c.len / 2 - o.len / 2 - 2) * 0.9));
      }
      for (const p of this.playerObstacles) {
        const dx = p.x - c.pos.x, dz = p.z - c.pos.z;
        const along = dx * c.dir.x + dz * c.dir.z, lat = Math.abs(dx * c.dir.z - dz * c.dir.x);
        if (along > 0 && along < c.len / 2 + 9 && lat < 2.0) { limit = Math.min(limit, Math.max(0, (along - c.len / 2 - 2.5) * 0.8)); c.honk += dt; }
      }
      void ahead;
      c.v += THREE.MathUtils.clamp(limit - c.v, -9 * dt, 3 * dt);
      if (c.v < 0.05) c.v = 0;
      c.s += c.v * dt;
      if (c.s >= c.lane.len) {
        const nx = c.lane.next;
        if (!nx.length) { this.despawn(c); continue; }
        // prefer going roughly straight
        let best = nx[0], bs = -2;
        const endDir = c.dir.clone();
        for (const j of nx) {
          const L = this.graph.lanes[j];
          const d2 = new THREE.Vector3().subVectors(L.pts[1], L.pts[0]).normalize();
          const score = d2.dot(endDir) + this.r() * 1.2;
          if (score > bs) { bs = score; best = j; }
        }
        c.s -= c.lane.len; c.lane = this.graph.lanes[best];
      }
      this.graph.sample(c.lane, c.s, tdir.set(0, 0, 0), new THREE.Vector3());
      const np = new THREE.Vector3(), nd = new THREE.Vector3();
      this.graph.sample(c.lane, c.s, np, nd);
      c.pos.lerp(np, Math.min(1, dt * 8)).setY(0);
      c.dir.lerp(nd, Math.min(1, dt * 5)).normalize();
      this.Q.setFromAxisAngle(this.up, Math.atan2(c.dir.x, c.dir.z));
      c.body.setNextKinematicTranslation({ x: c.pos.x, y: 0, z: c.pos.z });
      c.body.setNextKinematicRotation({ x: this.Q.x, y: this.Q.y, z: this.Q.z, w: this.Q.w });
    }
    // write instances
    for (const I of this.inst.values()) { I.body.count = 24; I.lights.count = 24; for (let i = 0; i < 24; i++) { this.M.makeScale(0, 0, 0); I.body.setMatrixAt(i, this.M); I.lights.setMatrixAt(i, this.M); } }
    for (const c of this.cars) {
      const I = this.inst.get(c.type)!;
      this.Q.setFromAxisAngle(this.up, Math.atan2(c.dir.x, c.dir.z));
      this.M.compose(c.pos, this.Q, new THREE.Vector3(1, 1, 1));
      I.body.setMatrixAt(c.slot, this.M); I.lights.setMatrixAt(c.slot, this.M);
    }
    for (const I of this.inst.values()) { I.body.instanceMatrix.needsUpdate = true; I.lights.instanceMatrix.needsUpdate = true; }
  }
  nearest(p: THREE.Vector3, maxD: number) {
    let best: Car | null = null, bd = maxD;
    for (const c of this.cars) { const d = c.pos.distanceTo(p); if (d < bd) { bd = d; best = c; } }
    return best;
  }
}
export type { Car };

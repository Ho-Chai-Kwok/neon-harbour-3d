import * as THREE from 'three';
import type { Physics } from '../core/physics';
import { G, groups } from '../core/physics';
import type { RoadGraph, Lane } from '../vehicles/traffic';
import type { Traffic } from '../vehicles/traffic';
import { Vehicle } from '../vehicles/vehicle';
import { Officers } from './officers';

// Five-level police alert: line of sight, last-known position, search area, cooldown.
export class Police {
  level = 0;
  units: { v: Vehicle; deployed?: boolean; path: THREE.Vector3[]; goal?: THREE.Vector3; repath: number; stuck: number; lastPos: THREE.Vector3; stuckTotal: number; far: number; flip: number }[] = [];
  lastKnown = new THREE.Vector3();
  seenAgo = 999;
  searchR = 0;
  cool = 0;
  bustT = 0;
  onBusted: (() => void) | null = null;
  traffic: Traffic | null = null;
  officers: Officers;
  playerInCar = false;
  /** player is indoors: nobody can see them */
  hidden = false;
  /** a job holds the police back (turf war): crimes don't raise the level */
  hold = false;
  constructor(public phys: Physics, public scene: THREE.Scene, public graph: RoadGraph) { this.officers = new Officers(phys, scene); }
  get searching() { return this.level > 0 && this.seenAgo > 3; }
  crime(severity: number, at: THREE.Vector3, min = 0) {
    if (this.hold) return false;
    const before = this.level;
    this.level = Math.min(5, Math.max(this.level + severity, min));
    if (this.level > 0) { this.lastKnown.copy(at); this.seenAgo = 0; this.cool = 0; }
    return this.level > before;
  }
  clear() { this.level = 0; for (const u of this.units) u.v.dispose(this.scene); this.units = []; this.officers.clear(); }
  update(dt: number, player: THREE.Vector3, playerSpeed: number) {
    const want = this.level === 0 ? 0 : Math.min(5, this.level);
    // spawn units on lanes away from the player
    // where the police think the player is: the real position only while they can see them
    const anchor = this.seenAgo < 2 ? player : this.lastKnown;
    if (this.units.length < want && Math.random() < dt * 0.8) this.spawn(anchor);
    while (this.units.length > want && this.units.length) { this.units.pop()!.v.dispose(this.scene); }
    if (this.level === 0) { this.searchR = 0; this.officers.update(dt, 0, player, this.playerInCar, () => {}); return; }
    // officers on foot (their line of sight counts too)
    this.officers.update(dt, this.level, player, this.playerInCar, (d) => { if (!this.hidden) this.bustT += d * 1.2; }, this.hidden);
    // line of sight from any unit
    let seen = false;
    const eye = player.clone().add(new THREE.Vector3(0, 1.2, 0));
    for (const u of this.units) {
      const p = u.v.position.add(new THREE.Vector3(0, 1.3, 0));
      const d = p.distanceTo(eye);
      if (d < 110) {
        const dir = eye.clone().sub(p).normalize();
        const hit = this.phys.rayHit(p, dir, d, groups(0xffff, G.WORLD));
        if (hit === null || hit > d - 0.5) { seen = true; break; }
      }
    }
    if (this.officers.seesPlayer) seen = true;
    if (this.hidden) seen = false;
    if (seen) { this.seenAgo = 0; this.lastKnown.copy(player); this.searchR = 0; this.cool = 0; }
    else {
      this.seenAgo += dt;
      if (this.seenAgo > 3) {
        this.searchR = Math.min(60 + this.level * 25, 30 + this.level * 12 + (this.seenAgo - 3) * 2.5);
        const outside = player.distanceTo(this.lastKnown) > this.searchR;
        this.cool += dt * (outside ? 1 : 0.35);
        if (this.cool > 9 + this.level * 3) { this.level--; this.cool = 0; if (this.level === 0) this.clear(); }
      }
    }
    // drive: head for the player when seen, otherwise patrol the search area
    for (const u of this.units) {
      // close to a player on foot: pull up and send two officers out
      // ...or as close as the roads allow (player in a pedestrian street): get out and go on foot
      const dU = u.v.position.distanceTo(player);
      const lastRoad = u.path.length >= 2 ? u.path[u.path.length - 2] : null;   // the path ends with a straight hop off the road
      const atRoadEnd = !lastRoad || u.v.position.distanceTo(lastRoad) < 14;
      const roadEnd = u.v.position.distanceTo(anchor) < 85 && dU < 95 && (atRoadEnd || u.stuck > 1.5);
      if (!u.deployed && !this.playerInCar && (dU < 24 && this.seenAgo < 3 || roadEnd) && Math.abs(u.v.speed) < 14) {
        u.deployed = true;
        const side = new THREE.Vector3(u.v.forward().z, 0, -u.v.forward().x);
        for (const sgn of [1, -1]) this.officers.spawn(u.v.position.clone().addScaledVector(side, sgn * 1.9).setY(0.1));
      }
      if (u.deployed) {
        u.v.drive(dt, null, { throttle: 0, steer: 0, brake: 1 });
        // re-board if the player drives off
        if (this.playerInCar && u.v.position.distanceTo(player) > 40) u.deployed = false;
        else continue;
      }
      u.repath -= dt;
      const target = this.seenAgo < 3 ? player : this.lastKnown.clone().add(new THREE.Vector3(Math.sin(u.repath) * this.searchR * 0.5, 0, Math.cos(u.repath * 0.7) * this.searchR * 0.5));
      // re-plan when the path runs out, the target has moved a fair way, or every few seconds
      const moved = u.goal ? u.goal.distanceTo(target) : 1e9;
      if (!u.path.length || (u.repath <= 0 && (moved > 15 || u.repath < -4))) { u.path = this.route(u.v.position, target, u.v.forward()); u.repath = 2.5; u.goal = target.clone(); }
      const pos = u.v.position;
      const fw = u.v.forward();
      // drop waypoints already reached or already behind the car (no circling back for them)
      while (u.path.length > 1) {
        const w = u.path[0], dx = w.x - pos.x, dz = w.z - pos.z, dd = Math.hypot(dx, dz);
        if (dd < 7 || (dd < 18 && dx * fw.x + dz * fw.z < 0)) u.path.shift(); else break;
      }
      // a traffic car blocking a stuck unit pulls out of the way (only out of the player's sight)
      if (u.stuck > 1.2 && this.traffic) {
        const c = this.traffic.nearest(pos.clone().addScaledVector(fw, 5), 6);
        if (c && c.pos.distanceTo(player) > 35) this.traffic.despawn(c);
      }
      const wp = pos.distanceTo(target) < 25 && this.seenAgo < 3 ? target : (u.path[0] ?? target);
      const f = u.v.forward(); const yaw = Math.atan2(f.x, f.z);
      const want = Math.atan2(wp.x - pos.x, wp.z - pos.z);
      let d = want - yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
      const dist = pos.distanceTo(wp);
      const sharp = Math.abs(d) > 0.9;
      const close = pos.distanceTo(player) < 9;
      const throttle = close ? 0.2 : sharp ? 0.35 : 0.85;
      const brake = sharp && u.v.speed > 12 ? 0.6 : 0;
      let steer = THREE.MathUtils.clamp(d * 1.6, -1, 1);
      // reverse out when stuck against a wall
      if (Math.abs(u.v.speed) < 1 && !close) { u.stuck += dt; } else u.stuck = Math.max(0, u.stuck - dt);
      if (u.stuck > 2.5) { u.v.drive(dt, null, { throttle: -0.6, steer: -steer, brake: 0 }); if (u.stuck > 4) u.stuck = 0; }
      else u.v.drive(dt, null, { throttle: dist < 2 ? 0 : throttle, steer, brake });
      if (u.v.position.y < -2) u.v.reset();
      // recovery: flipped, repeatedly stuck, wrecked or lagging far behind while out of sight
      u.flip = u.v.upsideDown() ? u.flip + dt : 0;
      if (u.stuck > 2.5) u.stuckTotal += dt; else u.stuckTotal = Math.max(0, u.stuckTotal - dt * 0.2);
      const dp = pos.distanceTo(player), da = pos.distanceTo(anchor);
      u.far = da > 150 ? u.far + dt : 0;
      // out-of-sight recovery is placed around the last known position, never around a hidden player
      if (dp > 60 && (u.flip > 2 || u.stuckTotal > 5 || u.far > 6 || u.v.wrecked)) this.relocate(u, anchor);
    }
    // busted: police right next to a stopped player
    // busted: police (car or officer) right next to a stopped player, and only at low alert in a car
    const near = this.units.some(u => u.v.position.distanceTo(player) < 7) && (this.level <= 2 || this.playerInCar);
    if (near && playerSpeed < 1.5 && this.seenAgo < 2) this.bustT += dt;
    else this.bustT = Math.max(0, this.bustT - dt * 0.5);
    if (this.bustT > 2.5) { this.bustT = 0; this.onBusted?.(); }
  }
  private pickLane(player: THREE.Vector3, minD: number, maxD: number) {
    const taken = this.units.map(u => u.v.position);
    const cands = this.graph.coreLanes.filter(L => {
      const m = L.pts[0]; const d = Math.hypot(m.x - player.x, m.z - player.z);
      return d > minD && d < maxD && L.len > 12 && taken.every(t => t.distanceTo(m) > 15);
    });
    if (!cands.length) return null;
    // prefer lanes that head towards the player
    cands.sort((a, b) => a.pts[a.pts.length - 1].distanceTo(player) - a.pts[0].distanceTo(player) - (b.pts[b.pts.length - 1].distanceTo(player) - b.pts[0].distanceTo(player)));
    const L = cands[Math.floor(Math.random() * Math.min(6, cands.length))];
    const p = L.pts[0], q = L.pts[1];
    return { p: p.clone(), yaw: Math.atan2(q.x - p.x, q.z - p.z) };
  }
  private spawn(player: THREE.Vector3) {
    const s = this.pickLane(player, 70, 170);
    if (!s) return;
    const v = new Vehicle(this.phys, this.scene, 'police', s.p, s.yaw);
    v.sirenOn = true;
    this.units.push({ v, path: [], repath: 0, stuck: 0, lastPos: s.p.clone(), stuckTotal: 0, far: 0, flip: 0 });
  }
  private relocate(u: Police['units'][number], player: THREE.Vector3) {
    const s = this.pickLane(player, 60, 120);
    if (!s) return;
    if (u.v.wrecked) { u.v.dispose(this.scene); u.v = new Vehicle(this.phys, this.scene, 'police', s.p, s.yaw); u.v.sirenOn = true; }
    else u.v.placeAt(s.p, s.yaw);
    u.stuck = u.stuckTotal = u.far = u.flip = 0; u.path = []; u.repath = 0;
  }
  // Police may drive against one-way streets (with a cost penalty), so route over road nodes in both
  // directions: A* from the end of the lane the car is on to whichever end of the target's lane is reachable.
  private edges: Map<string, { to: string; pts: THREE.Vector3[]; cost: number }[]> | null = null;
  private buildEdges() {
    const E = new Map<string, { to: string; pts: THREE.Vector3[]; cost: number }[]>();
    const add = (a: string, b: string, pts: THREE.Vector3[], cost: number) => { const l = E.get(a) ?? []; l.push({ to: b, pts, cost }); E.set(a, l); };
    for (const L of this.graph.lanes) {
      add(L.from, L.to, L.pts, L.len);
      if (L.twoWay < 0) add(L.to, L.from, L.pts.slice().reverse(), L.len * 1.6);
    }
    return (this.edges = E);
  }
  route(from: THREE.Vector3, to: THREE.Vector3, heading?: THREE.Vector3): THREE.Vector3[] {
    const g = this.graph, E = this.edges ?? this.buildEdges();
    const sl = g.nearestCore(from, 60, heading, false), el = g.nearestCore(to, 80, undefined, false);
    if (!sl || !el) return [to.clone()];
    const nodePos = (id: string) => g.nodePos.get(id) ?? to;
    const start = sl.lane.to;
    const goals = new Set([el.lane.from, el.lane.to]);
    const gs = new Map<string, number>([[start, 0]]), came = new Map<string, { from: string; pts: THREE.Vector3[] }>();
    const open = new Map<string, number>([[start, 0]]);
    let reached: string | null = goals.has(start) ? start : null, closest = start, cd = nodePos(start).distanceTo(to), it = 0;
    while (!reached && open.size && it++ < 6000) {
      let cur = '', best = 1e18;
      for (const [k, f] of open) if (f < best) { best = f; cur = k; }
      open.delete(cur);
      if (goals.has(cur)) { reached = cur; break; }
      const d = nodePos(cur).distanceTo(to); if (d < cd) { cd = d; closest = cur; }
      for (const e of E.get(cur) ?? []) {
        const c = (gs.get(cur) ?? 0) + e.cost;
        if (c < (gs.get(e.to) ?? 1e18)) { gs.set(e.to, c); came.set(e.to, { from: cur, pts: e.pts }); open.set(e.to, c + nodePos(e.to).distanceTo(to)); }
      }
    }
    const end = reached ?? closest;
    const segs: THREE.Vector3[][] = [];
    for (let n = end; n !== start; ) { const c = came.get(n); if (!c) break; segs.unshift(c.pts); n = c.from; }
    const pts: THREE.Vector3[] = [];
    // rest of the lane the car is on
    const L0 = sl.lane; let i0 = 0; while (i0 < L0.cum.length - 1 && L0.cum[i0 + 1] < sl.s) i0++;
    for (let i = i0 + 1; i < L0.pts.length; i++) pts.push(L0.pts[i].clone());
    for (const sg of segs) for (const q of sg) pts.push(q.clone());
    // along the target's lane to the point nearest the target
    if (reached) {
      const T = el.lane, fwd = reached === T.from;
      const idx = T.pts.map((q, i) => [q, i] as const).filter(([, i]) => fwd ? T.cum[i] <= el.s : T.cum[i] >= el.s);
      for (const [q] of fwd ? idx : idx.reverse()) pts.push(q.clone());
      const q = new THREE.Vector3(), d = new THREE.Vector3(); g.sample(T, el.s, q, d); pts.push(q);
    }
    pts.push(to.clone());
    return pts;
  }
  sync(t: number) {
    for (const u of this.units) {
      u.v.sync(t);
      // flashing light bar
      const lights = u.v.mesh.children[1] as THREE.Mesh;
      void lights; void t;
    }
  }
}

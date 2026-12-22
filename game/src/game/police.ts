import * as THREE from 'three';
import type { Physics } from '../core/physics';
import { G, groups } from '../core/physics';
import type { RoadGraph, Lane } from '../vehicles/traffic';
import { Vehicle } from '../vehicles/vehicle';

// Five-level police alert: line of sight, last-known position, search area, cooldown.
export class Police {
  level = 0;
  units: { v: Vehicle; path: THREE.Vector3[]; repath: number; stuck: number; lastPos: THREE.Vector3; stuckTotal: number; far: number; flip: number }[] = [];
  lastKnown = new THREE.Vector3();
  seenAgo = 999;
  searchR = 0;
  cool = 0;
  bustT = 0;
  onBusted: (() => void) | null = null;
  constructor(public phys: Physics, public scene: THREE.Scene, public graph: RoadGraph) {}
  get searching() { return this.level > 0 && this.seenAgo > 3; }
  crime(severity: number, at: THREE.Vector3, min = 0) {
    const before = this.level;
    this.level = Math.min(5, Math.max(this.level + severity, min));
    if (this.level > 0) { this.lastKnown.copy(at); this.seenAgo = 0; this.cool = 0; }
    return this.level > before;
  }
  clear() { this.level = 0; for (const u of this.units) u.v.dispose(this.scene); this.units = []; }
  update(dt: number, player: THREE.Vector3, playerSpeed: number) {
    const want = this.level === 0 ? 0 : Math.min(5, this.level);
    // spawn units on lanes away from the player
    if (this.units.length < want && Math.random() < dt * 0.8) this.spawn(player);
    while (this.units.length > want && this.units.length) { this.units.pop()!.v.dispose(this.scene); }
    if (this.level === 0) { this.searchR = 0; return; }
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
      u.repath -= dt;
      const target = this.seenAgo < 3 ? player : this.lastKnown.clone().add(new THREE.Vector3(Math.sin(u.repath) * this.searchR * 0.5, 0, Math.cos(u.repath * 0.7) * this.searchR * 0.5));
      if (u.repath <= 0 || !u.path.length) { u.path = this.route(u.v.position, target); u.repath = 2.5; }
      const pos = u.v.position;
      while (u.path.length > 1 && pos.distanceTo(u.path[0]) < 7) u.path.shift();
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
      const dp = pos.distanceTo(player);
      u.far = dp > 150 && this.seenAgo > 1 ? u.far + dt : 0;
      if (dp > 60 && (u.flip > 2 || u.stuckTotal > 5 || u.far > 6 || u.v.wrecked)) this.relocate(u, player);
    }
    // busted: police right next to a stopped player
    const near = this.units.some(u => u.v.position.distanceTo(player) < 7);
    if (near && playerSpeed < 1.5 && this.seenAgo < 2) { this.bustT += dt; if (this.bustT > 2.5) { this.bustT = 0; this.onBusted?.(); } }
    else this.bustT = Math.max(0, this.bustT - dt);
  }
  private pickLane(player: THREE.Vector3, minD: number, maxD: number) {
    const taken = this.units.map(u => u.v.position);
    const cands = this.graph.lanes.filter(L => {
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
  // A* over lane end nodes
  route(from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3[] {
    const g = this.graph;
    const startLane = g.nearestLane(from, 40), endLane = g.nearestLane(to, 60);
    if (!startLane || !endLane) return [to.clone()];
    const goal = endLane.lane.id;
    const open = new Map<number, number>([[startLane.lane.id, 0]]);
    const came = new Map<number, number>(); const gs = new Map<number, number>([[startLane.lane.id, 0]]);
    const h = (L: Lane) => L.pts[L.pts.length - 1].distanceTo(to);
    let it = 0;
    while (open.size && it++ < 3000) {
      let cur = -1, best = 1e18;
      for (const [k, f] of open) if (f < best) { best = f; cur = k; }
      open.delete(cur);
      if (cur === goal) break;
      const L = g.lanes[cur];
      for (const n of L.next) {
        const cost = (gs.get(cur) ?? 0) + g.lanes[n].len;
        if (cost < (gs.get(n) ?? 1e18)) { gs.set(n, cost); came.set(n, cur); open.set(n, cost + h(g.lanes[n])); }
      }
    }
    const seq: number[] = [];
    let c: number | undefined = goal;
    if (!came.has(goal) && goal !== startLane.lane.id) return [to.clone()];
    while (c !== undefined) { seq.unshift(c); c = came.get(c); }
    const pts: THREE.Vector3[] = [];
    for (const id of seq) for (const p of g.lanes[id].pts) pts.push(p.clone());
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

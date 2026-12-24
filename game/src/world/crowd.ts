import * as THREE from 'three';
import type { V2, Meta } from '../core/data';
import { rng } from '../core/data';
import { PART, randomLook } from './people';
import { KERB } from './ground';
import type { Signals, SigCrossing } from '../game/signals';

// Pedestrians walking the LandsD footway network; signalised crossings wait for the green man.
// Peds can also leave the network (fleeing, chasing the player, scripted strangers), get knocked down,
// put their hands up, fight back, or die.
interface Node { p: THREE.Vector3; e: Edge[] }
interface Edge { a: Node; b: Node; len: number; cross: SigCrossing | null; road: boolean }
export type PedKind = 'normal' | 'gang' | 'thief' | 'mark' | 'npc';
interface Ped {
  alive: boolean; edge: Edge; fwd: boolean; s: number; speed: number; base: number; pos: THREE.Vector3; yaw: number; phase: number;
  look: number; flee: number; down: number; waiting: boolean; offset: number; hp: number; slot: number;
  id: number; kind: PedKind; dead: boolean; deadT: number;
  /** off-network movement target (chase, flee, scripted walk) */ goal: THREE.Vector3 | null; goalRun: boolean;
  fleeFrom: THREE.Vector3 | null; handsUp: number; hostile: number; attackT: number; swing: number;
  cash: number; tough: boolean; talked: boolean; armed: 'none' | 'bat' | 'knife'; pinned: boolean; name: string; sit: boolean; free: boolean; begged: boolean; dmgScale: number;
}

const NAMES = ['Ah Keung 阿強', 'Ah Ming 阿明', 'Mrs Chan 陳太', 'Uncle Lam 林伯', 'Ah Fai 阿輝', 'Wing 阿榮', 'May 阿美', 'Kit 阿傑', 'Fong 阿芳', 'Ah Sam 阿森', 'Mr Ho 何生', 'Siu Ling 小玲'];

export class Crowd {
  nodes: Node[] = [];
  peds: Ped[] = [];
  max = 80;
  parts: Record<'hips' | 'torso' | 'head' | 'hair' | 'armL' | 'armR' | 'legL' | 'legR', THREE.InstancedMesh>;
  private r = rng(31337);
  private cap = 180;
  private free: number[] = Array.from({ length: 180 }, (_, i) => 179 - i);
  private nextId = 1;
  private looks: ReturnType<typeof randomLook>[] = [];
  onHit: ((p: Ped, killed: boolean) => void) | null = null;
  /** hostile peds hitting the player */
  onAttackPlayer: ((p: Ped, dmg: number) => void) | null = null;
  player = new THREE.Vector3();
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
    this.buildGrid();
    const near = (x: number, z: number) => this.nearestNode(new THREE.Vector3(x, 0, z), false, 4);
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
    for (let i = 0; i < this.cap; i++) { this.looks.push(randomLook(rng(i * 13 + 1))); this.paint(i); }
  }
  private paint(i: number, shirt?: THREE.Color, pants?: THREE.Color) {
    const L = this.looks[i];
    const pa = pants ?? L.pants, sh = shirt ?? L.shirt;
    this.parts.hips.setColorAt(i, pa); this.parts.legL.setColorAt(i, pa); this.parts.legR.setColorAt(i, pa);
    this.parts.torso.setColorAt(i, sh); this.parts.armL.setColorAt(i, sh); this.parts.armR.setColorAt(i, sh);
    this.parts.head.setColorAt(i, L.skin); this.parts.hair.setColorAt(i, L.hair);
  }
  private make(e: Edge, n: Node, pos: THREE.Vector3, kind: PedKind): Ped | null {
    if (!this.free.length) return null;
    const base = 1.1 + this.r() * 0.5;
    const slot = this.free.pop()!;
    const p: Ped = {
      alive: true, edge: e, fwd: e.a === n, s: 0, speed: base, base, pos: pos.clone(), yaw: 0, phase: this.r() * 6, look: 0, flee: 0, down: 0,
      waiting: false, offset: (this.r() - 0.5) * 2.2, hp: 2, slot, id: this.nextId++, kind, dead: false, deadT: 0, goal: null, goalRun: false,
      fleeFrom: null, handsUp: 0, hostile: 0, attackT: 0, swing: 0, cash: Math.round(10 + this.r() * this.r() * 300), tough: this.r() < 0.12,
      talked: false, armed: 'none', pinned: false, name: NAMES[Math.floor(this.r() * NAMES.length)], sit: false, free: false, begged: false, dmgScale: 1,
    };
    this.paint(slot);
    if (kind === 'gang') { this.paint(slot, new THREE.Color(0x111111), new THREE.Color(0x0b0b0b)); p.tough = true; p.hp = 3; p.armed = this.r() < 0.6 ? 'bat' : 'knife'; p.cash = 80 + Math.round(this.r() * 200); }
    this.peds.push(p);
    return p;
  }
  spawn(center: THREE.Vector3, minD: number, maxD: number) {
    const pool = this.nodesAround(center, minD, maxD);
    for (let k = 0; k < 6 && pool.length; k++) {
      const n = pool[Math.floor(this.r() * pool.length)];
      const e = n.e.find(x => !x.road);
      if (!e) continue;
      return this.make(e, n, n.p, 'normal');
    }
    return null;
  }
  /** Spawn a ped at a spot (nearest footway node). `pinned` peds are kept alive regardless of distance. */
  spawnAt(at: THREE.Vector3, kind: PedKind = 'npc', pinned = true) {
    let best: Node | null = null, bd = 1e18;
    best = this.nearestNode(at, true); void bd;
    if (!best) return null;
    const e = best.e.find(x => !x.road)!;
    const p = this.make(e, best, at.distanceTo(best.p) < 6 ? at.clone().setY(best.p.y) : best.p, kind);
    if (p) { p.pinned = pinned; if (kind === 'npc') p.speed = 0; }
    return p;
  }
  /** Place a ped exactly (interiors, scripted characters). Never walks the network. */
  spawnFree(at: THREE.Vector3, yaw: number, kind: PedKind = 'npc', shirt?: number) {
    const e = this.nodes[0].e[0];
    const p = this.make(e, this.nodes[0], at, kind);
    if (!p) return null;
    p.pinned = true; p.free = true; p.speed = 0; p.yaw = yaw; p.pos.copy(at);
    if (shirt !== undefined) this.paint(p.slot, new THREE.Color(shirt));
    return p;
  }
  // ---- spatial grid over footway nodes (20 m cells) so lookups stay fast on the big map
  private grid = new Map<string, Node[]>();
  private buildGrid() {
    this.grid.clear();
    for (const n of this.nodes) { const k = `${Math.floor(n.p.x / 20)},${Math.floor(n.p.z / 20)}`; let l = this.grid.get(k); if (!l) { l = []; this.grid.set(k, l); } l.push(n); }
  }
  /** nearest node (optionally only ones with a pavement edge), searching outward ring by ring */
  nearestNode(p: THREE.Vector3, footOnly = true, maxD = 1e9): Node | null {
    const cx = Math.floor(p.x / 20), cz = Math.floor(p.z / 20);
    let best: Node | null = null, bd = maxD * maxD;
    for (let r = 0; r < 200; r++) {
      if (best && (r - 1) * 20 > Math.sqrt(bd)) break;
      if (r * 20 > maxD + 20) break;
      for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue;
        for (const n of this.grid.get(`${cx + i},${cz + j}`) ?? []) {
          if (footOnly && !n.e.some(e => !e.road)) continue;
          const d = (n.p.x - p.x) ** 2 + (n.p.z - p.z) ** 2;
          if (d < bd) { bd = d; best = n; }
        }
      }
    }
    return best;
  }
  /** A* along footways and crossings; returns waypoints from near `a` to near `b` (empty if none) */
  footPath(a: THREE.Vector3, b: THREE.Vector3): THREE.Vector3[] {
    const s = this.nearestNode(a, false, 60), t = this.nearestNode(b, false, 60);
    if (!s || !t) return [];
    const g = new Map<Node, number>([[s, 0]]), came = new Map<Node, Node>(), open = new Map<Node, number>([[s, s.p.distanceTo(t.p)]]);
    let it = 0;
    while (open.size && it++ < 8000) {
      let cur: Node | null = null, bf = 1e18;
      for (const [n, f] of open) if (f < bf) { bf = f; cur = n; }
      if (!cur) break;
      open.delete(cur);
      if (cur === t) break;
      for (const e of cur.e) {
        const o = e.a === cur ? e.b : e.a, c = (g.get(cur) ?? 0) + e.len;
        if (c < (g.get(o) ?? 1e18)) { g.set(o, c); came.set(o, cur); open.set(o, c + o.p.distanceTo(t.p)); }
      }
    }
    if (!came.has(t) && s !== t) return [];
    const out: THREE.Vector3[] = [];
    for (let n: Node | undefined = t; n; n = came.get(n)) { out.unshift(n.p.clone()); if (n === s) break; }
    return out;
  }
  /** footway nodes between minD and maxD from a point */
  nodesAround(p: THREE.Vector3, minD: number, maxD: number) {
    const out: Node[] = [];
    const r = Math.ceil(maxD / 20), cx = Math.floor(p.x / 20), cz = Math.floor(p.z / 20);
    for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) for (const n of this.grid.get(`${cx + i},${cz + j}`) ?? []) {
      const d = Math.hypot(n.p.x - p.x, n.p.z - p.z);
      if (d > minD && d < maxD && n.e.some(e => !e.road)) out.push(n);
    }
    return out;
  }
  remove(p: Ped) { p.alive = false; p.down = 0; p.pinned = false; }

  update(dt: number, focus: THREE.Vector3, dangers: { p: THREE.Vector3; v: THREE.Vector3; r: number }[], max: number) {
    this.max = max;
    for (const p of this.peds) if (!p.pinned && p.pos.distanceTo(focus) > 130) { p.alive = false; p.down = 0; }
    for (const p of this.peds) if (!p.alive && p.down <= 0 && p.slot >= 0) { this.free.push(p.slot); p.slot = -1; }
    this.peds = this.peds.filter(p => (p.alive || p.down > 0) && p.slot >= 0);
    const ambient = this.peds.filter(p => p.kind === 'normal').length;
    let k = 4; while (ambient + (4 - k) < Math.min(this.max, this.cap - 20) && k-- > 0) this.spawn(focus, 25, 110);
    for (const p of this.peds) {
      if (p.dead) { p.deadT += dt; if (p.deadT > 40 && !p.pinned) { p.alive = false; p.down = 0; } continue; }
      if (p.down > 0) {
        p.down -= dt;
        if (p.down <= 0) {
          // back on their feet: tough ones come back for you, the rest run
          if (p.tough || p.kind === 'gang') p.hostile = 20; else { p.flee = 6; p.fleeFrom = this.player.clone(); }
        }
        continue;
      }
      for (const d of dangers) if (p.pos.distanceTo(d.p) < d.r && p.kind !== 'npc') { p.flee = Math.max(p.flee, 3.5); p.fleeFrom = d.p.clone(); }
      if (p.handsUp > 0) { p.handsUp -= dt; p.look = 0; if (p.handsUp <= 0 && !p.free && p.kind !== 'npc') { p.flee = 6; p.fleeFrom = this.player.clone(); } continue; }
      // hostile: chase and hit the player
      if (p.hostile > 0) {
        p.hostile -= dt;
        const toP = this.player.clone().sub(p.pos); toP.y = 0;
        const dist = toP.length();
        if (dist > 45) { p.hostile = 0; }
        else if (dist > 1.25) { this.walkTo(p, this.player, dt, 4.6); p.attackT = Math.max(p.attackT, 0.5 + this.r() * 0.7); }
        else {
          p.yaw = Math.atan2(toP.x, toP.z); p.look = 0;
          p.attackT -= dt;
          if (p.attackT <= 0) { p.attackT = 1.3 + this.r() * 0.5; p.swing = 0.35; this.onAttackPlayer?.(p, (p.armed === 'bat' ? 9 : p.armed === 'knife' ? 11 : 5) * p.dmgScale); }
        }
        p.swing = Math.max(0, p.swing - dt);
        continue;
      }
      // scared away from a point (gunfire, a mugging)
      if (p.flee > 0 && p.fleeFrom && p.kind !== 'npc') {
        p.flee -= dt;
        const away = p.pos.clone().sub(p.fleeFrom); away.y = 0;
        if (away.lengthSq() < 0.01) away.set(this.r() - 0.5, 0, this.r() - 0.5);
        away.normalize().multiplyScalar(8);
        this.walkTo(p, p.pos.clone().add(away), dt, 5.2);
        if (p.flee <= 0) { p.fleeFrom = null; if (!p.free) this.rejoin(p); }
        continue;
      }
      if (p.goal) {
        if (this.walkTo(p, p.goal, dt, p.goalRun ? 5.4 : 1.4)) { p.goal = null; if (!p.pinned) this.rejoin(p); }
        continue;
      }
      if (p.free || (p.kind === 'npc' && p.speed === 0)) { p.look = 0; if (!p.sit && p.pos.distanceTo(this.player) < 6) this.face(p, this.player, dt, 3); continue; }
      const e = p.edge, from = p.fwd ? e.a : e.b, to = p.fwd ? e.b : e.a;
      p.waiting = false;
      if (e.road && e.cross && p.s < 0.2 && p.flee <= 0) { if (this.signals.ped(e.cross) !== 'go') p.waiting = true; }
      const sp = p.waiting ? 0 : (p.flee > 0 ? 4.2 : p.speed) * (e.road ? 1.25 : 1);
      p.flee = Math.max(0, p.flee - dt);
      p.s += sp * dt;
      if (p.s >= e.len) {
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
  private face(p: Ped, at: THREE.Vector3, dt: number, rate = 8) {
    const want = Math.atan2(at.x - p.pos.x, at.z - p.pos.z);
    let dy = want - p.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    p.yaw += dy * Math.min(1, dt * rate);
  }
  /** straight-line walk (off the network); returns true on arrival */
  private walkTo(p: Ped, at: THREE.Vector3, dt: number, speed: number) {
    const d = at.clone().sub(p.pos); d.y = 0;
    const L = d.length();
    if (L < 0.6) { p.look = 0; return true; }
    this.face(p, at, dt);
    const step = Math.min(L, speed * dt);
    p.pos.x += Math.sin(p.yaw) * step; p.pos.z += Math.cos(p.yaw) * step;
    p.phase += dt * (2 + speed * 1.7); p.look = speed;
    return false;
  }
  /** put an off-network ped back on the nearest footway edge */
  private rejoin(p: Ped) {
    let best: Node | null = null, bd = 1e18;
    best = this.nearestNode(p.pos, true); if (best) bd = best.p.distanceToSquared(p.pos);
    if (!best) return;
    const e = best.e.find(x => !x.road)!;
    p.edge = e; p.fwd = e.a === best; p.s = 0;
    if (bd > 4) p.goal = best.p.clone(); else p.pos.copy(best.p);
  }

  // ------------------------------------------------------------------ interactions
  /** Damage the first ped within `radius` of pos. dmg in "hits" (fist 1, bat 2, bullet 2-4). */
  hitAt(pos: THREE.Vector3, radius: number, dmg = 1) {
    let best: Ped | null = null, bd = radius;
    for (const p of this.peds) { if (!p.alive || p.dead) continue; const d = Math.hypot(p.pos.x - pos.x, p.pos.z - pos.z); if (d < bd && Math.abs(pos.y - p.pos.y - 1) < 1.4) { bd = d; best = p; } }
    if (best) this.damage(best, dmg, pos);
    return best;
  }
  damage(p: Ped, dmg: number, from: THREE.Vector3) {
    if (p.dead) return;
    p.hp -= dmg; p.handsUp = 0;
    p.yaw = Math.atan2(from.x - p.pos.x, from.z - p.pos.z);
    if (p.hp <= 0) { p.dead = true; p.down = 1; p.deadT = 0; p.hostile = 0; p.goal = null; this.onHit?.(p, true); }
    else { p.down = 2.2; this.onHit?.(p, false); }
  }
  /** Ray against standing (and lying) peds; returns the ped, distance and whether it was the head. */
  rayHit(o: THREE.Vector3, d: THREE.Vector3, max: number) {
    let best: { p: Ped; t: number; head: boolean } | null = null;
    const test = (c: THREE.Vector3, r: number) => {
      const oc = o.clone().sub(c); const b = oc.dot(d), cc = oc.lengthSq() - r * r; const h = b * b - cc;
      if (h < 0) return null; const t = -b - Math.sqrt(h); return t > 0 && t < max ? t : null;
    };
    const c = new THREE.Vector3();
    for (const p of this.peds) {
      if (!p.alive) continue;
      if (p.dead || p.down > 0) { const t = test(c.copy(p.pos).setY(p.pos.y + 0.25), 0.45); if (t !== null && (!best || t < best.t)) best = { p, t, head: false }; continue; }
      for (const [y, r, head] of [[1.65, 0.16, true], [1.25, 0.3, false], [0.75, 0.25, false]] as const) {
        const t = test(c.copy(p.pos).setY(p.pos.y + y), r);
        if (t !== null && (!best || t < best.t)) best = { p, t, head };
      }
    }
    return best;
  }
  /** Everyone near `at` runs away from it. */
  panic(at: THREE.Vector3, radius: number) {
    for (const p of this.peds) {
      if (!p.alive || p.dead || p.down > 0 || p.hostile > 0) continue;
      if (p.pos.distanceTo(at) >= radius) continue;
      if (p.free || p.kind === 'npc') { if (p.kind !== 'gang') p.handsUp = Math.max(p.handsUp, 5); continue; }
      p.flee = 6 + this.r() * 3; p.fleeFrom = at.clone(); p.handsUp = 0;
    }
  }
  nearest(at: THREE.Vector3, radius: number, filter: (p: Ped) => boolean = () => true) {
    let best: Ped | null = null, bd = radius;
    for (const p of this.peds) { if (!p.alive || !filter(p)) continue; const d = p.pos.distanceTo(at); if (d < bd) { bd = d; best = p; } }
    return best;
  }

  private write() {
    const M = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    const P = this.parts;
    let i = 0;
    const Z = new THREE.Matrix4().makeScale(0, 0, 0);
    for (const im of Object.values(P)) for (let k = 0; k < this.cap; k++) im.setMatrixAt(k, Z);
    const set = (im: THREE.InstancedMesh, base: THREE.Matrix4, x: number, y: number, z: number, rx: number, rz = 0) => {
      e.set(rx, 0, rz); q.setFromEuler(e);
      const local = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, ONE);
      im.setMatrixAt(i, M.multiplyMatrices(base, local));
    };
    for (const p of this.peds) {
      if (p.slot < 0) continue;
      i = p.slot;
      const base = new THREE.Matrix4();
      if (p.down > 0 || p.dead) {
        base.compose(p.pos, new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, p.yaw + Math.PI, 0, 'YXZ')), ONE);
        base.multiply(new THREE.Matrix4().makeTranslation(0, -0.95, 0.12));
      } else base.compose(p.pos, new THREE.Quaternion().setFromAxisAngle(UP, p.yaw), ONE);
      const a = Math.min(1, p.look / 2) * (p.look > 3 ? 0.9 : 0.5), s = Math.sin(p.phase);
      const bob = Math.abs(Math.cos(p.phase)) * 0.04 * a + (p.sit && !p.dead && p.down <= 0 ? -0.45 : 0);
      set(P.hips, base, 0, 0.95 + bob, 0, 0);
      set(P.torso, base, 0, 1.01 + bob, 0, p.flee > 0 ? 0.2 : 0);
      set(P.head, base, 0, 1.61 + bob, 0, 0); set(P.hair, base, 0, 1.61 + bob, 0, 0);
      if (p.handsUp > 0) { set(P.armL, base, -0.27, 1.53, 0, Math.PI * 0.95, 0.2); set(P.armR, base, 0.27, 1.53, 0, Math.PI * 0.95, -0.2); }
      else if (p.swing > 0) { set(P.armL, base, -0.27, 1.53, 0, -0.4); set(P.armR, base, 0.27, 1.53, 0, -1.6 * (p.swing / 0.35) - 0.3); }
      else if (p.hostile > 0 && p.armed !== 'none') { set(P.armL, base, -0.27, 1.53, 0, -s * a * 0.9); set(P.armR, base, 0.27, 1.53, 0, -0.9); }
      else { set(P.armL, base, -0.27, 1.53 + bob, 0, -s * a * 0.9); set(P.armR, base, 0.27, 1.53 + bob, 0, s * a * 0.9); }
      if (p.sit && !p.dead && p.down <= 0) { set(P.legL, base, -0.1, 0.9 + bob, 0, -1.45); set(P.legR, base, 0.1, 0.9 + bob, 0, -1.45); }
      else { set(P.legL, base, -0.1, 0.9 + bob, 0, s * a); set(P.legR, base, 0.1, 0.9 + bob, 0, -s * a); }
    }
    for (const im of Object.values(P)) { im.count = this.cap; im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; }
  }
}
const ONE = new THREE.Vector3(1, 1, 1), UP = new THREE.Vector3(0, 1, 0);
export type { Ped };

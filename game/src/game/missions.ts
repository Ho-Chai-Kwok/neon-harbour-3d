import * as THREE from 'three';
import type { Game } from './game';
import { Vehicle } from '../vehicles/vehicle';
import type { Lane } from '../vehicles/traffic';

// Three original missions. Locations are real Mong Kok streets; businesses and people are invented.
export interface MissionDef { id: string; tc: string; en: string; giver: THREE.Vector3; pay: number; brief: string }

export const MISSIONS: MissionDef[] = [
  { id: 'delivery', tc: '外賣快遞', en: 'Rush Delivery', giver: new THREE.Vector3(98, 0, -60), pay: 600,
    brief: 'Fook Sing Cafe 福星冰室 on Fa Yuen Street is short a delivery runner. Three hot orders, three tight clocks.' },
  { id: 'tail', tc: '跟蹤', en: 'The Tail', giver: new THREE.Vector3(-118, 0, -40), pay: 1200,
    brief: 'A red minibus driver owes Uncle Wing money. Follow him in a car and see where he goes. Not too close.' },
  { id: 'getaway', tc: '塘尾道走佬', en: 'Tong Mi Road Getaway', giver: new THREE.Vector3(-150, 0, 80), pay: 3000,
    brief: 'Grab the case from the pawnshop on Shanghai Street. The alarm will bring the police: steal a car, shake them off, then hand the case to the van waiting on Tong Mi Road.' },
];

type Step = { text: string; target?: THREE.Vector3; radius?: number; time?: number; check?: (g: Game, dt: number) => boolean | 'fail'; enter?: (g: Game) => void;
  /** target steps: only complete when this holds; otherwise show `notYet` */ require?: (g: Game) => boolean; notYet?: string };

export class Missions {
  active: { def: MissionDef; steps: Step[]; i: number; t: number; fail?: string } | null = null;
  done = new Set<string>();
  markers: THREE.Mesh[] = [];
  target: THREE.Mesh;
  private tailBus: Vehicle | null = null;
  private tailPath: THREE.Vector3[] = [];
  private tailNear = 0; private tailFar = 0; private tailT = 0; private tailStuck = 0;
  constructor(public g: Game) {
    const mk = (col: number) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 40, 20, 1, true), new THREE.MeshBasicMaterial({ color: new THREE.Color(col).multiplyScalar(2), transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide }));
      m.position.y = 20; return m;
    };
    for (const d of MISSIONS) { const m = mk(0xff3e8a); m.position.x = d.giver.x; m.position.z = d.giver.z; this.markers.push(m); g.c.scene.add(m); }
    this.target = mk(0xffd23f); this.target.visible = false; g.c.scene.add(this.target);
  }
  nearGiver(p: THREE.Vector3, inCar = false) {
    if (this.active) return null;
    const r = inCar ? 7 : 3.5;
    return MISSIONS.find(d => !this.done.has(d.id) && Math.hypot(d.giver.x - p.x, d.giver.z - p.z) < r) ?? null;
  }
  start(def: MissionDef) {
    const g = this.g;
    let steps: Step[] = [];
    if (def.id === 'delivery') {
      const drops = [new THREE.Vector3(150, 0, 60), new THREE.Vector3(-60, 0, 150), new THREE.Vector3(-200, 0, -100)];
      const names = ['Flat 7B, Soy Street', 'Ladies on Portland Street', 'Mahjong parlour, Reclamation Street'];
      steps = drops.map((p, i) => ({ text: `Deliver order ${i + 1}/3 to <b>${names[i]}</b>`, target: p, radius: 4, time: 75 - i * 5 }));
    } else if (def.id === 'tail') {
      steps = [
        { text: 'Get into a car (press E next to one).', check: (gg) => !!gg.playerCar },
        { text: 'Follow the <b>red minibus</b>. Stay within 60 m but not closer than 10 m.', enter: (gg) => this.spawnTail(gg), check: (gg, dt) => this.tailCheck(gg, dt) },
        { text: 'He stopped. Go and have a word, then walk away. (Get out next to the minibus)', check: (gg) => !gg.playerCar && !!this.tailBus && gg.c.player.position.distanceTo(this.tailBus.position) < 5 },
      ];
    } else if (def.id === 'getaway') {
      steps = [
        { text: 'Walk into the pawnshop back room on <b>Shanghai Street</b>.', target: new THREE.Vector3(-140, 0, 40), radius: 3 },
        { text: 'The alarm is ringing! <b>Get a car</b>, fast.', time: 60, check: (gg) => !!gg.playerCar,
          enter: (gg) => { gg.police.crime(0, gg.c.player.position, 3); gg.hud.toast('警報! ALARM!', 2); } },
        { text: '<b>Lose the police.</b> Get out of their sight and wait out the search.', time: 240, check: (gg) => {
            if (!gg.playerCar) { gg.hud.prompt('Stay in a car: the case is too heavy to run with.'); }
            return gg.police.level === 0; } },
        { text: 'Clear. Drive the case to the <b>white van on Tong Mi Road</b>.', time: 150, radius: 9, enter: (gg) => this.spawnVan(gg),
          target: new THREE.Vector3(-365, 0, -40),
          require: (gg) => !!gg.playerCar && gg.police.level === 0, notYet: 'The van won\'t open up while you have police on you, or on foot.' },
      ];
    }
    // on-foot targets snap to the nearest footway so they are never inside a building
    for (const st of steps) if (st.target && (st.radius ?? 4) < 6) st.target = g.snapFoot(st.target);
    // drive-to targets sit on the nearest drivable lane
    for (const st of steps) if (st.target && (st.radius ?? 4) >= 6) { const n = g.graph.nearestCore(st.target, 120); if (n) { const q = new THREE.Vector3(), d = new THREE.Vector3(); g.graph.sample(n.lane, n.s, q, d); st.target = q; } }
    this.active = { def, steps, i: -1, t: 0 };
    g.hud.toast(`${def.tc}<br><small>${def.en}</small>`, 3);
    this.next();
  }
  private next() {
    const a = this.active!; a.i++;
    if (a.i >= a.steps.length) return this.complete();
    const s = a.steps[a.i];
    a.t = s.time ?? 0;
    s.enter?.(this.g);
    this.target.visible = !!s.target;
    if (s.target) { this.target.position.x = s.target.x; this.target.position.z = s.target.z; }
  }
  private complete() {
    const a = this.active!;
    this.g.money += a.def.pay; this.done.add(a.def.id);
    this.g.hud.toast(`任務完成 MISSION PASSED<br><small>+$${a.def.pay}</small>`, 3.5);
    this.g.audio.ding();
    this.cleanup(); this.g.save();
  }
  fail(why: string) {
    this.g.hud.toast(`任務失敗 MISSION FAILED<br><small>${why}</small>`, 3.5);
    this.cleanup();
  }
  private van: Vehicle | null = null;
  private spawnVan(g: Game) {
    const s = this.active!.steps[this.active!.i];
    const n = s.target ? g.graph.nearestCore(s.target, 60) : null;
    if (!n) return;
    const q = new THREE.Vector3(), d = new THREE.Vector3();
    g.graph.sample(n.lane, Math.min(n.lane.len, n.s + 6), q, d);
    q.addScaledVector(new THREE.Vector3(d.z, 0, -d.x), 1.2);   // pulled in towards the kerb
    this.van = new Vehicle(g.c.phys, g.c.scene, 'van', q, Math.atan2(d.x, d.z));
  }
  private cleanup() {
    if (this.van) { this.van.dispose(this.g.c.scene); this.van = null; }
    this.active = null; this.target.visible = false;
    if (this.tailBus) { this.tailBus.dispose(this.g.c.scene); this.tailBus = null; }
  }
  update(dt: number) {
    const g = this.g;
    this.markers.forEach((m, i) => { m.visible = !this.active && !this.done.has(MISSIONS[i].id); (m.material as THREE.MeshBasicMaterial).opacity = 0.25 + 0.1 * Math.sin(g.t * 3); });
    const a = this.active;
    if (!a) {
      const d = this.nearGiver(g.focus(), !!g.playerCar);
      if (d) { g.hud.prompt(`Press E: start ${d.tc} ${d.en} · ${d.brief}`); if (g.c.input.was('KeyE', 'PadY')) this.start(d); }
      g.hud.mission(this.done.size === MISSIONS.length ? '' : `<b>JOBS</b>Pink markers on the map are jobs. J: job list · M: map`);
      return;
    }
    const s = a.steps[a.i];
    if (s.time) { a.t -= dt; if (a.t <= 0) return this.fail('Out of time.'); }
    g.hud.mission(`<b>${a.def.tc} · ${a.def.en.toUpperCase()}</b>${s.text}${s.time ? `<br>⏱ ${Math.ceil(a.t)}s` : ''}`);
    if (s.target && g.focus().distanceTo(new THREE.Vector3(s.target.x, g.focus().y, s.target.z)) < (s.radius ?? 4)) {
      if (!s.require || s.require(g)) { g.audio.ding(); this.next(); return; }
      if (s.notYet) g.hud.prompt(s.notYet);
    }
    if (s.check) { const r = s.check(g, dt); if (r === 'fail') return; if (r) this.next(); }
    if (this.tailBus) this.tailBus.sync(g.t);
    if (this.van) { this.van.drive(dt, null, { throttle: 0, steer: 0, brake: 1 }); this.van.sync(g.t); }
  }
  blips() {
    const out: { x: number; z: number; color: string; size?: number; square?: boolean }[] = [];
    if (!this.active) MISSIONS.forEach(d => { if (!this.done.has(d.id)) out.push({ x: d.giver.x, z: d.giver.z, color: '#ff3e8a', size: 5, square: true }); });
    else {
      const s = this.active.steps[this.active.i];
      if (s?.target) out.push({ x: s.target.x, z: s.target.z, color: '#ffd23f', size: 6 });
      if (this.tailBus) { const p = this.tailBus.position; out.push({ x: p.x, z: p.z, color: '#ff4040', size: 4.5 }); }
    }
    return out;
  }
  // ---------------------------------------------------------- tail job
  private spawnTail(g: Game) {
    // start on a core lane 25-80 m from the player and pick the longest of several random routes (at least ~600 m)
    const p = g.focus();
    const lanes = g.graph.coreLanes.filter(L => L.cls !== 'derived' && L.len > 15 && L.pts[0].distanceTo(p) > 25 && L.pts[0].distanceTo(p) < 80);
    const pool = lanes.length ? lanes : g.graph.coreLanes;
    let bestPath: THREE.Vector3[] = [], bestLen = -1, bestStart: Lane = pool[0];
    for (let tries = 0; tries < 24 && bestLen < 650; tries++) {
      const L0 = pool[Math.floor(Math.random() * pool.length)];
      const path: THREE.Vector3[] = []; let cur = L0, len = 0, prev = -1;
      for (let k = 0; k < 40 && len < 900; k++) {
        path.push(...cur.pts.map(q => q.clone())); len += cur.len;
        // prefer not to turn straight back along the same street
        const opts = cur.next.filter(j => g.graph.lanes[j].twoWay < 0 || g.graph.lanes[j].twoWay !== cur.twoWay);
        const nx = opts.length ? opts : cur.next;
        if (!nx.length) break;
        prev = cur.id; cur = g.graph.lanes[nx[Math.floor(Math.random() * nx.length)]];
      }
      void prev;
      if (len > bestLen) { bestLen = len; bestPath = path; bestStart = L0; }
    }
    const a = bestStart.pts[0], b = bestStart.pts[1];
    this.tailBus = new Vehicle(g.c.phys, g.c.scene, 'minibus_r', a.clone(), Math.atan2(b.x - a.x, b.z - a.z));
    this.tailPath = bestPath;
    this.tailNear = 0; this.tailFar = 0; this.tailT = 0; this.tailStuck = 0;
  }
  private tailCheck(g: Game, dt: number): boolean | 'fail' {
    const bus = this.tailBus; if (!bus) return 'fail';
    this.tailT += dt;
    const pos = bus.position;
    while (this.tailPath.length > 1 && pos.distanceTo(this.tailPath[0]) < 6) this.tailPath.shift();
    const wp = this.tailPath[0];
    const done = this.tailPath.length <= 1 || this.tailT > 95;
    const f = bus.forward(); const yaw = Math.atan2(f.x, f.z);
    let steer = 0;
    if (wp) { let d = Math.atan2(wp.x - pos.x, wp.z - pos.z) - yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); steer = THREE.MathUtils.clamp(d * 1.5, -1, 1); }
    // unstick: back up briefly, then hop to the next waypoint if still jammed
    if (!done && Math.abs(bus.speed) < 0.6) this.tailStuck += dt; else this.tailStuck = Math.max(0, this.tailStuck - dt);
    if (this.tailStuck > 6 && wp) { const n = this.tailPath[1] ?? wp; bus.placeAt(wp, Math.atan2(n.x - wp.x, n.z - wp.z)); this.tailStuck = 0; }
    if (this.tailStuck > 2.5) bus.drive(dt, null, { throttle: -0.5, steer: -steer, brake: 0 });
    else bus.drive(dt, null, done ? { throttle: 0, steer: 0, brake: 1 } : { throttle: bus.speed > 10 ? 0.1 : 0.6, steer, brake: Math.abs(steer) > 0.7 && bus.speed > 7 ? 0.4 : 0 });
    const d = g.focus().distanceTo(pos);
    if (d < 10) this.tailNear += dt; else this.tailNear = Math.max(0, this.tailNear - dt * 0.5);
    if (d > 60) this.tailFar += dt; else this.tailFar = 0;
    if (this.tailNear > 4) { this.fail('He spotted you.'); return 'fail'; }
    if (this.tailFar > 7) { this.fail('You lost him.'); return 'fail'; }
    if (d < 14) g.hud.prompt('Too close! Back off.'); else if (d > 48) g.hud.prompt('Losing him…');
    return done && Math.abs(bus.speed) < 1;
  }
}

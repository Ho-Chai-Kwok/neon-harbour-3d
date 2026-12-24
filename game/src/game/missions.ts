import * as THREE from 'three';
import type { Game } from './game';
import { Vehicle } from '../vehicles/vehicle';
import type { Lane } from '../vehicles/traffic';
import type { Ped } from '../world/crowd';

// Three original missions. Locations are real Mong Kok streets; businesses and people are invented.
export interface MissionDef { id: string; tc: string; en: string; giver: THREE.Vector3; pay: number; brief: string }

export const MISSIONS: MissionDef[] = [
  { id: 'delivery', tc: '外賣快遞', en: 'Rush Delivery', giver: new THREE.Vector3(98, 0, -60), pay: 600,
    brief: 'Fook Sing Cafe 福星冰室 on Fa Yuen Street is short a delivery runner. Three hot orders, three tight clocks.' },
  { id: 'tail', tc: '跟蹤', en: 'The Tail', giver: new THREE.Vector3(-118, 0, -40), pay: 1200,
    brief: 'A red minibus driver owes Uncle Wing money. Follow him in a car and see where he goes. Not too close.' },
  { id: 'getaway', tc: '塘尾道走佬', en: 'Tong Mi Road Getaway', giver: new THREE.Vector3(-150, 0, 80), pay: 3000,
    brief: 'Grab the case from the pawnshop on Shanghai Street. The alarm will bring the police: steal a car, shake them off, then hand the case to the van waiting on Tong Mi Road.' },
  { id: 'debt', tc: '收數', en: 'Debt Collection', giver: new THREE.Vector3(40, 0, -110), pay: 900,
    brief: 'Fat Kwan runs a phone stall on Tung Choi Street and owes the boss. Go and remind him. Use your fists if he argues.' },
  { id: 'turf', tc: '劏場', en: 'Turf War', giver: new THREE.Vector3(-176, 0, -126), pay: 2500,
    brief: 'The Shanghai Street crew moved onto our corner. Old Ghost hands you a pistol. Clear them out.' },
  { id: 'race', tc: '飆車', en: 'Midnight Run', giver: new THREE.Vector3(150, 0, 40), pay: 1500,
    brief: 'Get a car and hit every checkpoint before the clock runs out. Red lights are a suggestion.' },
  { id: 'taxi', tc: '的士夜更', en: 'Night Shift', giver: new THREE.Vector3(10, 0, -40), pay: 900,
    brief: 'A cabbie needs his night shift covered. Grab a red taxi and get three fares where they are going.' },
  { id: 'van', tc: '解款車', en: 'Cash Van', giver: new THREE.Vector3(-60, 0, -210), pay: 6000,
    brief: 'An armoured van does its rounds at midnight. Stop it, grab the cash bags and lose the police.' },
  { id: 'hit', tc: '清理門戶', en: 'Loose End', giver: new THREE.Vector3(120, 0, 160), pay: 4000,
    brief: 'A man who talked to the police is shopping at Langham Place with two bodyguards. Make sure he stops talking.' },
];

type Step = { text: string; target?: THREE.Vector3; radius?: number; time?: number; check?: (g: Game, dt: number) => boolean | 'fail'; enter?: (g: Game) => void;
  /** target steps: only complete when this holds; otherwise show `notYet` */ require?: (g: Game) => boolean; notYet?: string; inCar?: boolean };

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
    else if (def.id === 'debt') {
      steps = [
        { text: 'Find <b>Fat Kwan</b> at his stall on Tung Choi Street.', target: new THREE.Vector3(70, 0, -170), radius: 6,
          enter: () => { /* spawned on arrival */ } },
        { text: 'Fat Kwan is making a run for it! <b>Knock him down.</b>', time: 90, enter: (gg) => { const k = this.spawnPed(gg, gg.focus(), 'mark', 4); if (k) { k.name = 'Fat Kwan 肥坤'; k.speed = k.base = 4.6; k.cash = 400; } },
          check: (gg) => { const k = this.peds[0]; if (!k) return 'fail'; if (k.dead || k.down > 0) { gg.combat.dropCash(k.pos, k.cash, 'Fat Kwan pays up'); k.cash = 0; return true; } if (k.pos.distanceTo(gg.focus()) > 140) { this.fail('He got away.'); return 'fail'; } return false; } },
      ];
    } else if (def.id === 'turf') {
      steps = [
        { text: 'Go to the <b>Shanghai Street</b> corner.', target: new THREE.Vector3(-146, 0, 38), radius: 8,
          enter: (gg) => { if (!gg.combat.owned.has('pistol')) gg.combat.give('pistol', 24); else gg.combat.give('pistol', 12); gg.hud.toast('手槍 Pistol <small>+ ammo</small>', 1.6); } },
        { text: 'Take out the <b>Shanghai Street crew</b>. They come in waves.', time: 180,
          // the police stay away until the last wave is down (shots and bodies still count afterwards)
          enter: (gg) => { this.wave = 0; gg.police.clear(); gg.police.hold = true; this.spawnWave(gg); },
          check: (gg) => {
            if (!this.peds.length || !this.peds.every(p => p.dead || !p.alive)) return false;
            if (this.wave < 3) { this.spawnWave(gg); return false; }
            gg.police.hold = false;
            return true;
          } },
      ];
    } else if (def.id === 'race') {
      steps = [{ text: 'Get into a car.', check: (gg) => !!gg.playerCar }];
      const cps = this.routePoints(g, 1300, 9);
      let routeLen = 0; cps.forEach((q, i) => { if (i) routeLen += q.distanceTo(cps[i - 1]); });
      const limit = Math.round(25 + routeLen / 13);   // ~47 km/h average plus 25 s to get going
      cps.forEach((q, i) => steps.push({ text: `Checkpoint <b>${i + 1}/${cps.length}</b> 檢查站`, target: q, radius: 11, inCar: true,
        enter: i === 0 ? () => { this.clock = limit; g.hud.toast(`開始！ GO<br><small>${limit} seconds</small>`, 1.5); } : undefined }));
    } else if (def.id === 'taxi') {
      steps = [{ text: 'Get into a <b>red taxi</b> (the urban taxi).', check: (gg) => gg.playerCar?.type === 'taxi' }];
      for (let i = 0; i < 3; i++) {
        const pick = this.nodeNear(g, 80, 220), drop = this.nodeNear(g, 160, 330);
        steps.push({ text: `Fare ${i + 1}/3: pick up the passenger (blue marker), and stop next to them.`, target: pick, radius: 8, inCar: true,
          require: (gg) => !!gg.playerCar && Math.abs(gg.playerCar.speed) < 3, notYet: 'Slow down so they can get in.' });
        steps.push({ text: `Fare ${i + 1}/3: take them to the yellow marker. Don't scare them.`, target: drop, radius: 9, time: 70, inCar: true,
          enter: (gg) => gg.hud.toast('上車 <small>Passenger in</small>', 1), require: (gg) => !!gg.playerCar && Math.abs(gg.playerCar.speed) < 4, notYet: 'Stop to let them out.' });
      }
    } else if (def.id === 'van') {
      steps = [
        { text: 'The <b>cash van</b> (white dot) is on its round. Stop it: shoot it or ram it until it breaks down.', time: 180,
          enter: (gg) => this.spawnVanRun(gg), check: (gg, dt) => this.vanCheck(gg, dt) },
        { text: 'Grab the <b>cash bags</b>.', time: 30, check: () => this.bagTaken,
          enter: (gg) => { const v = this.cashVan!; const bag = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.3, 0.3), new THREE.MeshStandardMaterial({ color: 0x3a6a3a, emissive: 0x103010 }));
            this.bagTaken = false; gg.combat.dropItem(v.position.clone().add(new THREE.Vector3(v.forward().z * 2.2, 0, -v.forward().x * 2.2)), bag, 'Cash bags', () => { this.bagTaken = true; gg.police.crime(2, gg.focus(), 4); gg.hud.toast('$$$ <small>4 stars!</small>', 1.5); }); } },
        { text: '<b>Lose the police.</b>', time: 300, check: (gg) => gg.police.level === 0 },
      ];
    } else if (def.id === 'hit') {
      steps = [
        { text: 'Find the <b>informer</b> and his bodyguards outside Langham Place.', target: new THREE.Vector3(-70, 0, 24), radius: 25,
          enter: (gg) => { const at = gg.snapFoot(new THREE.Vector3(-70, 0, 24)); const t = this.spawnPed(gg, at, 'mark', 3); if (t) { t.name = 'The informer 二五仔'; t.speed = 1.3; }
            for (let i = 0; i < 2; i++) { const b = this.spawnPed(gg, at.clone().add(new THREE.Vector3(i ? 1.5 : -1.5, 0, 1)), 'gang', 4); if (b) { b.name = 'Bodyguard'; b.armed = 'bat'; } } } },
        { text: 'Take out <b>the informer</b> (red dot). His bodyguards will fight.', time: 150,
          enter: (gg) => { for (const b of this.peds.slice(1)) b.hostile = 90; gg.hud.toast('動手！ <small>Now!</small>', 1.2); },
          check: () => !!this.peds[0]?.dead },
        { text: '<b>Lose the police.</b>', time: 240, check: (gg) => gg.police.level === 0 },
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
  /** mission-wide countdown (seconds), or null */
  private clock: number | null = null;
  private cleanup() {
    this.clock = null;
    this.g.police.hold = false;
    for (const q of this.peds) q.pinned = false;
    this.peds = [];
    if (this.cashVan) { if (!this.cashVan.wrecked && this.g.playerCar !== this.cashVan) this.cashVan.dispose(this.g.c.scene); this.cashVan = null; }
    if (this.van) { this.van.dispose(this.g.c.scene); this.van = null; }
    this.active = null; this.target.visible = false;
    if (this.tailBus) { this.tailBus.dispose(this.g.c.scene); this.tailBus = null; }
  }
  update(dt: number) {
    const g = this.g;
    this.markers.forEach((m, i) => { m.visible = !this.active && !this.done.has(MISSIONS[i].id); (m.material as THREE.MeshBasicMaterial).opacity = 0.25 + 0.1 * Math.sin(g.t * 3); });
    const a = this.active;
    if (!a) {
      const d = g.consumeE ? null : this.nearGiver(g.focus(), !!g.playerCar);
      if (d) { g.hud.prompt(`Press E: start ${d.tc} ${d.en} · ${d.brief}`); if (g.c.input.was('KeyE', 'PadY')) this.start(d); }
      g.hud.mission(this.done.size === MISSIONS.length ? '' : `<b>JOBS</b>Pink markers on the map are jobs. J: job list · M: map`);
      return;
    }
    const s = a.steps[a.i];
    if (s.time) { a.t -= dt; if (a.t <= 0) return this.fail('Out of time.'); }
    // one clock for a whole mission (the race): set by a step, runs across every later step
    if (this.clock !== null) { this.clock -= dt; if (this.clock <= 0) return this.fail('Out of time.'); }
    const left = this.clock !== null ? this.clock : s.time ? a.t : null;
    g.hud.mission(`<b>${a.def.tc} · ${a.def.en.toUpperCase()}</b>${s.text}${left !== null ? `<br>⏱ ${Math.ceil(left)}s` : ''}`);
    if (s.target && g.focus().distanceTo(new THREE.Vector3(s.target.x, g.focus().y, s.target.z)) < (s.radius ?? 4)) {
      if (s.inCar && !g.playerCar) g.hud.prompt('You need to be in a car.');
      else if (!s.require || s.require(g)) { g.audio.ding(); this.next(); return; }
      if (s.notYet) g.hud.prompt(s.notYet);
    }
    if (s.check) { const r = s.check(g, dt); if (r === 'fail') return; if (r) this.next(); }
    if (this.tailBus) this.tailBus.sync(g.t);
    if (this.van) { this.van.drive(dt, null, { throttle: 0, steer: 0, brake: 1 }); this.van.sync(g.t); }
    if (this.cashVan && this.vanStopped) { this.cashVan.drive(dt, null, { throttle: 0, steer: 0, brake: 1 }); }
    if (this.cashVan) this.cashVan.sync(g.t);
  }
  blips() {
    const out: { x: number; z: number; color: string; size?: number; square?: boolean }[] = [];
    if (!this.active) MISSIONS.forEach(d => { if (!this.done.has(d.id)) out.push({ x: d.giver.x, z: d.giver.z, color: '#ff3e8a', size: 5, square: true }); });
    else {
      const s = this.active.steps[this.active.i];
      if (s?.target) out.push({ x: s.target.x, z: s.target.z, color: '#ffd23f', size: 6 });
      if (this.tailBus) { const p = this.tailBus.position; out.push({ x: p.x, z: p.z, color: '#ff4040', size: 4.5 }); }
      if (this.cashVan) { const p = this.cashVan.position; out.push({ x: p.x, z: p.z, color: '#ffffff', size: 5 }); }
      for (const q of this.peds) if (!q.dead && q.alive) out.push({ x: q.pos.x, z: q.pos.z, color: q.kind === 'gang' ? '#c060ff' : '#ff4040', size: 4 });
    }
    return out;
  }
  private wave = 0;
  /** two attackers per wave, walking in from 30-40 m away on different sides */
  private spawnWave(g: Game) {
    this.wave++;
    g.hud.toast(`第${this.wave}波 <small>Wave ${this.wave}/3</small>`, 1.2);
    const f = g.focus(), base = Math.random() * Math.PI * 2;
    for (let i = 0; i < 2; i++) {
      const a = base + i * Math.PI * 0.8, r = 30 + Math.random() * 10;
      const m = this.spawnPed(g, f.clone().add(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r)), 'gang', 3);
      if (m) { m.hostile = 120; m.dmgScale = 0.7; m.armed = i === 0 ? 'bat' : 'none'; }
    }
  }
  vehicles() { return [this.tailBus, this.van, this.cashVan].filter((v): v is Vehicle => !!v); }
  private peds: Ped[] = [];
  private spawnPed(g: Game, at: THREE.Vector3, kind: 'mark' | 'gang', hp: number) {
    const p = g.crowd.spawnAt(at, kind, true);
    if (p) { p.hp = hp; p.tough = true; this.peds.push(p); }
    return p;
  }
  private nodeNear(g: Game, minD: number, maxD: number) {
    const f = g.focus();
    const ls = g.graph.coreLanes.filter(L => { const d = L.pts[0].distanceTo(f); return d > minD && d < maxD && L.len > 20; });
    const L = ls.length ? ls[Math.floor(Math.random() * ls.length)] : g.graph.coreLanes[0];
    const q = new THREE.Vector3(), d = new THREE.Vector3(); g.graph.sample(L, L.len / 2, q, d); return q;
  }
  /** random drive along the lane graph; returns `n` evenly spaced checkpoints over ~`len` metres */
  private routePoints(g: Game, len: number, n: number) {
    const path = this.randomRoute(g, g.focus(), len);
    const cum = [0]; for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + path[i].distanceTo(path[i - 1]));
    const total = cum[cum.length - 1], out: THREE.Vector3[] = [];
    for (let k = 1; k <= n; k++) { const s = total * k / n; let i = 1; while (i < cum.length - 1 && cum[i] < s) i++; out.push(path[i].clone()); }
    return out;
  }
  private randomRoute(g: Game, near: THREE.Vector3, len: number) {
    const pool = g.graph.coreLanes.filter(L => L.cls !== 'derived' && L.pts[0].distanceTo(near) < 60 && L.len > 15);
    let best: THREE.Vector3[] = [], bestLen = -1;
    for (let t = 0; t < 20 && bestLen < len; t++) {
      let cur = (pool.length ? pool : g.graph.coreLanes)[Math.floor(Math.random() * (pool.length || g.graph.coreLanes.length))];
      const path: THREE.Vector3[] = []; let L = 0;
      for (let k = 0; k < 60 && L < len; k++) {
        path.push(...cur.pts.map(q => q.clone())); L += cur.len;
        const opts = cur.next.filter(j => g.graph.lanes[j].twoWay < 0 || g.graph.lanes[j].twoWay !== cur.twoWay);
        const nx = opts.length ? opts : cur.next; if (!nx.length) break;
        cur = g.graph.lanes[nx[Math.floor(Math.random() * nx.length)]];
      }
      if (L > bestLen) { bestLen = L; best = path; }
    }
    return best;
  }
  // ---------------------------------------------------------- cash van
  private cashVan: Vehicle | null = null;
  private vanPath: THREE.Vector3[] = [];
  private vanStopped = false; private bagTaken = false; private vanStuck = 0;
  private spawnVanRun(g: Game) {
    const f = g.focus();
    const ls = g.graph.coreLanes.filter(L => L.cls !== 'derived' && L.pts[0].distanceTo(f) > 60 && L.pts[0].distanceTo(f) < 130 && L.len > 15);
    const L = ls.length ? ls[Math.floor(Math.random() * ls.length)] : g.graph.coreLanes[0];
    this.vanPath = this.randomRoute(g, L.pts[0], 3000);
    const a = this.vanPath[0], b = this.vanPath[1] ?? a.clone().add(new THREE.Vector3(0, 0, 1));
    this.cashVan = new Vehicle(g.c.phys, g.c.scene, 'van', a.clone(), Math.atan2(b.x - a.x, b.z - a.z));
    this.cashVan.health = 260;   // armoured
    this.vanStopped = false; this.vanStuck = 0;
  }
  private vanCheck(g: Game, dt: number): boolean | 'fail' {
    const v = this.cashVan; if (!v) return 'fail';
    if (v.health < 90 || v.wrecked) { this.vanStopped = true; g.hud.toast('解款車停咗！ <small>The van is down</small>', 1.4); return true; }
    if (g.playerCar === v) { this.fail('That\'s not how you rob a van.'); return 'fail'; }
    const pos = v.position;
    while (this.vanPath.length > 1 && pos.distanceTo(this.vanPath[0]) < 6) this.vanPath.shift();
    if (this.vanPath.length <= 1) { this.fail('The van finished its round.'); return 'fail'; }
    const wp = this.vanPath[0], f = v.forward();
    let d = Math.atan2(wp.x - pos.x, wp.z - pos.z) - Math.atan2(f.x, f.z); d = Math.atan2(Math.sin(d), Math.cos(d));
    const steer = THREE.MathUtils.clamp(d * 1.5, -1, 1);
    // once attacked the driver floors it
    const flee = v.health < 250;
    if (Math.abs(v.speed) < 0.6) this.vanStuck += dt; else this.vanStuck = Math.max(0, this.vanStuck - dt);
    if (this.vanStuck > 2.5 && this.vanStuck < 4) v.drive(dt, null, { throttle: -0.6, steer: -steer, brake: 0 });
    else { if (this.vanStuck >= 4) this.vanStuck = 0; v.drive(dt, null, { throttle: v.speed > (flee ? 16 : 9) ? 0.1 : flee ? 0.9 : 0.55, steer, brake: Math.abs(steer) > 0.7 && v.speed > 8 ? 0.4 : 0 }); }
    return false;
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

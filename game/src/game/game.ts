import * as THREE from 'three';
import type { Meta, Roads, V2 } from '../core/data';
import type { Physics } from '../core/physics';
import type { Input } from '../core/input';
import type { Renderer } from '../render/renderer';
import { QUALITY, shared, type Quality } from '../render/shared';
import type { City } from '../world/city';
import type { Sky } from '../world/sky';
import type { Player, OrbitCam } from './player';
import { StreetLevel } from '../world/streetlevel';
import { Hud } from '../ui/hud';
import { Crowd } from '../world/crowd';
import { RoadGraph, Traffic } from '../vehicles/traffic';
import { Vehicle } from '../vehicles/vehicle';
import { Police } from './police';
import { Missions, MISSIONS } from './missions';
import { Audio } from './audio';
import { Combat } from './combat';
import { Interiors } from './interiors';
import { Strangers } from './strangers';
import { Dialog } from '../ui/dialog';
import { MapEdge } from '../world/edge';

export interface Ctx {
  scene: THREE.Scene; camera: THREE.PerspectiveCamera; R: Renderer; phys: Physics; city: City; meta: Meta;
  roads: Roads; foot: V2[][]; sky: Sky; input: Input; player: Player; cam: OrbitCam;
}

const NO_INPUT = { moveX: 0, moveY: 0, sprint: false, was: () => false } as unknown as Input;
const STATION = new THREE.Vector3(-30, 0, -285);   // fictional police station, north end of Nathan Road
const HOSPITAL = new THREE.Vector3(48, 0, 270);    // fictional clinic, south end

export class Game {
  street!: StreetLevel; hud!: Hud; crowd!: Crowd; graph!: RoadGraph; traffic!: Traffic; police!: Police; missions!: Missions;
  combat!: Combat; interiors!: Interiors; strangers!: Strangers; dialog!: Dialog; edge!: MapEdge;
  /** set when something this frame already used the E key */
  consumeE = false;
  stats = { robberies: 0, holdups: 0, kills: 0, copKills: 0, favours: 0 };
  audio = new Audio();
  paused = true;
  t = 0;
  fixedCam: { pos: THREE.Vector3; look: THREE.Vector3 } | null = null;
  perfStats = { fps: 0, calls: 0, tris: 0, geos: 0, tex: 0 };
  showPerf = new URLSearchParams(location.search).has('perf');
  money = 500;
  health = 100;
  playerCar: Vehicle | null = null;
  parked: Vehicle[] = [];
  private lastCarSpeed = 0;
  private saveT = 0;
  constructor(public c: Ctx) {}
  focus() { return this.playerCar ? this.playerCar.position : this.c.player.position; }
  playerHeading() { return this.playerCar ? this.playerCar.yaw : this.c.player.yaw; }
  async init(progress: (f: number, t: string) => void) {
    const c = this.c;
    this.street = new StreetLevel(c.scene, c.meta, c.roads, c.city);
    await this.street.init(progress);
    c.city.detailBuilder = (ch) => this.street.buildChunkDetail(ch);
    this.edge = new MapEdge(c.scene, c.meta, c.phys, this.street.tiles);
    progress(0.9, 'Traffic, minibuses and people…');
    this.crowd = new Crowd(c.scene, c.foot, c.meta, this.street.signals);
    this.graph = new RoadGraph(c.roads, this.street.signals);
    this.traffic = new Traffic(this.graph, c.phys, c.scene, this.street.signals);
    this.police = new Police(c.phys, c.scene, this.graph);
    this.police.traffic = this.traffic;
    this.police.onBusted = () => this.respawn(true);
    for (const d of MISSIONS) d.giver.copy(this.snapFoot(d.giver));
    this.missions = new Missions(this);
    this.dialog = new Dialog();
    this.c.city.onData = (ch) => this.hud?.paintChunk(ch);
    this.combat = new Combat(this);
    this.interiors = new Interiors(this);
    this.strangers = new Strangers(this);
    // people getting hurt
    this.crowd.onHit = (p, killed) => {
      this.audio.hit();
      if (killed) {
        this.stats.kills++;
        this.audio.scream(p.pos.distanceTo(this.c.player.position));
        if (p.cash > 0 && Math.random() < 0.65) { this.combat.dropCash(p.pos, Math.round(p.cash * 0.6)); p.cash = 0; }
        if (p.kind === 'gang' && Math.random() < 0.35) this.combat.dropAmmo(p.pos, 'pistol', 8);
        this.crime(p.kind === 'gang' ? 'assault' : 'kill', p.pos);
      } else this.crime('assault', p.pos);
      this.strangers.gangHit(p);
      this.crowd.panic(p.pos, killed ? 25 : 10);
    };
    this.crowd.onAttackPlayer = (_p, dmg) => this.hurt(dmg);
    const off = this.police.officers;
    off.pathfind = (a, b) => this.crowd.footPath(a, b);
    off.onShootPlayer = (dmg, from) => { if (this.playerCar) { this.playerCar.damage(dmg * 1.5); this.hurt(dmg * 0.3, from); } else this.hurt(dmg, from); };
    off.onShot = (from) => this.audio.gunshot('pistol', from.distanceTo(this.c.player.position));
    off.onKilled = (o) => { this.stats.copKills++; this.crime('copkill', o.pos); this.combat.dropAmmo(o.pos, 'pistol', 12); };
    this.hud = new Hud(this);
    this.c.player.teleport(this.snapFoot(new THREE.Vector3(14, 0, 22)));
    this.load();
    // two parked taxis near the start
    const sp = c.player.position;
    for (const off of [10, -12]) {
      const ln = this.graph.nearestLane(sp.clone().add(new THREE.Vector3(0, 0, off)), 40);
      if (ln) { const p = new THREE.Vector3(), d = new THREE.Vector3(); this.graph.sample(ln.lane, ln.s, p, d); this.parked.push(new Vehicle(c.phys, c.scene, 'taxi', p, Math.atan2(d.x, d.z))); }
    }
    this.applySettings();
    this.hud.showMenu(true);
    addEventListener('pointerdown', () => this.audio.start());
  }
  /** every simulated car the player can hit or shoot */
  allCars() { return [...this.parked, ...this.police.units.map(u => u.v), ...this.missions.vehicles()]; }
  /** where the player is in the street (the shop door while inside) */
  worldFocus() { return this.interiors?.worldPos() ?? this.focus(); }
  crime(kind: 'gunfire' | 'assault' | 'kill' | 'copkill' | 'robbery' | 'holdup', at: THREE.Vector3) {
    const P = this.police;
    if (kind === 'gunfire') {
      const witnesses = this.crowd.peds.some(p => !p.dead && p.pos.distanceTo(at) < 40) || P.units.some(u => u.v.position.distanceTo(at) < 90);
      if (witnesses) P.crime(0, at, 1);
    } else if (kind === 'assault') P.crime(0, at, 1);
    else if (kind === 'robbery') P.crime(0, at, 1);
    else if (kind === 'holdup') P.crime(1, at, 2);
    else if (kind === 'kill') P.crime(1, at, 2);
    else if (kind === 'copkill') P.crime(1, at, 3);
  }
  hurtT = 0;
  hurt(dmg: number, _from?: THREE.Vector3) {
    if (dmg <= 0) return;
    this.health -= dmg; this.hurtT = 1.5;
    this.audio.hurt(); this.hud.hurt();
  }
  snapFoot(p: THREE.Vector3) {
    const n = this.crowd.nearestNode(p, true);
    return (n ? n.p : p).clone();
  }
  applySettings() {
    const q = (localStorage.getItem('nh-quality') as Quality) || this.c.R.quality;
    if (q !== this.c.R.quality) this.c.R.setQuality(q);
    const Q = QUALITY[q];
    this.c.city.viewDist = Q.viewDist;
    this.c.city.detailDist = q === 'low' ? 110 : q === 'medium' ? 160 : 220;
    this.traffic.max = Q.cars;
    const tod = localStorage.getItem('nh-tod') || '22.5';
    if (tod === 'cycle') { this.c.sky.timeScale = 1; } else { this.c.sky.timeScale = 0; this.c.sky.tod = parseFloat(tod); }
    this.c.sky.raining = (localStorage.getItem('nh-rain') ?? '1') === '1';
  }
  // --------------------------------------------------------------- save / load
  save() {
    const wp = this.worldFocus();
    try { localStorage.setItem('nh-save', JSON.stringify({ money: this.money, done: [...this.missions.done], pos: [wp.x, wp.z], health: this.health, combat: this.combat.save() })); } catch { /* private mode */ }
  }
  load() {
    try {
      const s = JSON.parse(localStorage.getItem('nh-save') || 'null');
      if (!s) return;
      this.money = s.money ?? 500; this.health = s.health ?? 100;
      this.combat.load(s.combat);
      for (const d of s.done ?? []) this.missions.done.add(d);
      if (s.pos) this.c.player.teleport(this.snapFoot(new THREE.Vector3(s.pos[0], 0, s.pos[1])));
    } catch { /* ignore broken save */ }
  }
  respawn(busted: boolean) {
    const fee = Math.round(this.money * (busted ? 0.1 : 0.08));
    this.money -= fee;
    if (this.playerCar) this.exitCar(true);
    this.police.clear();
    if (this.missions.active) this.missions.fail(busted ? 'You were arrested.' : 'You were wasted.');
    this.health = 100;
    this.interiors.forceOut();
    if (busted) { for (const w of ['pistol', 'smg', 'shotgun'] as const) { this.combat.owned.delete(w); this.combat.ammo[w] = 0; } this.combat.current = 'fist'; }
    this.dialog.close();
    this.c.player.teleport(this.snapFoot(busted ? STATION : HOSPITAL));
    this.hud.toast(busted ? `被捕 BUSTED<br><small>Bail -$${fee} · guns confiscated</small>` : `入院 WASTED<br><small>Clinic bill -$${fee}</small>`, 4);
    this.save();
  }
  // --------------------------------------------------------------- vehicles
  private tryEnterCar() {
    const p = this.c.player.position;
    let best: Vehicle | null = null, bd = 6;
    for (const v of this.parked) { const d = v.position.distanceTo(p); if (d < bd && !v.wrecked) { bd = d; best = v; } }
    if (!best) {
      for (const u of this.police.units) if (u.v.position.distanceTo(p) < 4.2) { best = u.v; this.police.units = this.police.units.filter(x => x !== u); this.parked.push(best); this.police.crime(2, p, 3); break; }
    }
    if (!best) {
      const t = this.traffic.nearest(p, 4.5);
      if (t) {
        const r = this.traffic.take(t);
        best = new Vehicle(this.c.phys, this.c.scene, r.type, r.pos, r.yaw);
        this.parked.push(best);
        this.police.crime(1, p, 1);
        this.hud.toast('偷車 Car stolen', 1.5);
      }
    }
    if (!best) return;
    this.playerCar = best; best.driver = 'player';
    this.lastCarSpeed = best.speed;
    this.c.player.setVisible(false);
    this.c.cam.dist = Math.max(6, best.spec.L * 1.35);
  }
  exitCar(force = false) {
    const v = this.playerCar; if (!v) return;
    if (!force && Math.abs(v.speed) > 6) return;
    const side = new THREE.Vector3(1, 0, 0).applyQuaternion(v.mesh.quaternion).multiplyScalar(v.spec.W / 2 + 0.8);
    const p = v.position.add(side); p.y = 0.3;
    this.c.player.teleport(p);
    this.c.player.setVisible(true);
    v.driver = null;
    this.playerCar = null;
    this.c.cam.dist = 4.5;
  }
  // --------------------------------------------------------------- frame
  update(dt: number) {
    const c = this.c;
    c.input.poll();
    if (this.dialog.open && c.input.was('Escape')) { this.dialog.close(); c.input.pressed.delete('Escape'); }
    if (c.input.was('Escape', 'PadStart')) { if (this.hud.fullMap || this.hud.jobsOpen) { this.hud.toggleFullMap(false); this.hud.toggleJobs(false); } else this.hud.showMenu(!this.paused); }
    if (c.input.was('KeyM')) this.hud.toggleFullMap();
    if (c.input.was('KeyJ')) this.hud.toggleJobs();
    // the full map and job list pause the game (M / J / Esc still work)
    const overlay = this.hud.fullMap || this.hud.jobsOpen;
    const running = !this.paused && !overlay;
    if (running) { this.t += dt; this.simulate(dt); }
    const sdt = running ? dt : 0;   // world clock (sky, signs) stands still too
    const f = this.focus();
    if (this.fixedCam) { c.camera.position.copy(this.fixedCam.pos); c.camera.lookAt(this.fixedCam.look); }
    else if (this.playerCar) c.cam.update(dt, c.input, f, { dist: c.cam.dist, height: this.playerCar.spec.H * 0.9, follow: this.playerCar.yaw + Math.PI });
    else c.cam.update(dt, c.input, f, this.combat.aiming ? { dist: 2.3, height: 1.55, shoulder: 0.55 } : {});
    if (!this.interiors.inside) c.city.update(c.camera.position);
    c.sky.update(sdt, f, c.camera.position);
    this.edge.update(shared.uTime.value);
    c.R.renderer.toneMappingExposure = this.interiors?.inside ? 0.85 : 0.8 + 0.1 * (1 - shared.uNight.value);
    this.street.update(sdt, c.camera.position);
    this.police.sync(this.t);
    for (const v of this.parked) v.sync(this.t);
    this.hud.blips = [
      ...this.police.units.map(u => ({ x: u.v.position.x, z: u.v.position.z, color: Math.floor(this.t * 4) % 2 ? '#ff3040' : '#3060ff', size: 4 })),
      ...this.missions.blips(),
      ...this.strangers.blips(),
      ...this.interiors.places.map(p => ({ x: p.door.x, z: p.door.z, color: '#40ff90', size: 3 })),
      ...this.police.officers.list.filter(o => !o.dead).map(o => ({ x: o.pos.x, z: o.pos.z, color: '#7fb0ff', size: 2.5 })),
    ];
    this.hud.searchArea = this.police.searching ? { x: this.police.lastKnown.x, z: this.police.lastKnown.z, r: this.police.searchR } : null;
    this.hud.setAlert(this.police.level, this.police.searching);
    this.hud.setMoney(this.money);
    this.hud.setHealth(this.playerCar ? Math.min(this.health, this.playerCar.health) : this.health);
    this.hud.setSpeed(this.playerCar ? Math.abs(this.playerCar.speed) * 3.6 : null);
    this.hud.update(dt);
    c.input.endFrame();
  }
  private simulate(dt: number) {
    const c = this.c;
    const inp = c.input;
    c.player.camYaw = c.cam.yaw;
    this.hud.prompt('');
    this.consumeE = false;
    this.dialog.update(inp, c.player.position);
    if (this.dialog.open) this.consumeE = true;
    this.interiors.update(dt);
    if (!this.interiors.inside && this.edge.nearLandEdge(this.focus()) < 14 && !this.hud.hasPrompt()) this.hud.prompt('地圖邊界 Edge of the map: Kowloon continues in a future update');
    if (!this.interiors.inside) this.strangers.update(dt);
    this.combat.update(dt);
    const inside = !!this.interiors.inside;
    if (!this.consumeE && !inside && inp.was('KeyE', 'PadY') && !this.missions.nearGiver(this.focus(), !!this.playerCar)) { if (this.playerCar) this.exitCar(); else this.tryEnterCar(); }
    if (this.playerCar) {
      const v = this.playerCar;
      v.drive(dt, inp);
      if (inp.was('KeyH')) this.audio.horn();
      if (inp.was('KeyR')) v.reset();
      const dv = Math.abs(v.speed - this.lastCarSpeed);
      if (dv > 5 && dt < 0.06) { v.damage(dv * 2.2); this.health -= dv * 0.6; this.audio.hit(); }
      this.lastCarSpeed = v.speed;
      if (Math.abs(v.speed) > 4) {
        const front = v.position.addScaledVector(v.forward(), v.spec.L / 2);
        const dmg = Math.abs(v.speed) > 14 ? 9 : Math.abs(v.speed) > 8 ? 2 : 1;
        this.crowd.hitAt(front, 1.6, dmg); this.police.officers.hitAt(front, 1.6, dmg);
      }
      for (const u of this.police.units) if (u.v.position.distanceTo(v.position) < v.spec.L * 0.7 && Math.abs(v.speed) > 7) this.police.crime(1, v.position, 2);
      const t = v.body.translation();
      c.player.body.setNextKinematicTranslation({ x: t.x, y: t.y + 3, z: t.z });
    } else {
      c.player.update(dt, this.dialog.open ? NO_INPUT : inp);
      this.combat.pose();
      const near = !inside && (this.parked.some(v => v.position.distanceTo(c.player.position) < 6) || !!this.traffic.nearest(c.player.position, 4.5));
      if (near && !this.hud.hasPrompt()) this.hud.prompt('Press E to drive');
      // traffic that doesn't stop in time
      if (!inside) for (const car of this.traffic.cars) if (car.alive && car.v > 4 && car.pos.distanceTo(c.player.position) < 1.9) { this.hurt(car.v * 2.2); c.player.vel.addScaledVector(car.dir, car.v * 0.8).setY(4); }
    }
    for (const v of this.parked) if (v !== this.playerCar && v.position.distanceTo(this.focus()) < 200) v.drive(dt, null, { throttle: 0, steer: 0, brake: 1 });
    c.phys.step(dt);
    const f = this.worldFocus();
    this.traffic.playerObstacles = [f, ...this.police.units.map(u => u.v.position), ...this.parked.map(v => v.position)];
    this.traffic.update(dt, f);
    const dangers = this.playerCar && Math.abs(this.playerCar.speed) > 5 ? [{ p: f, v: this.playerCar.forward(), r: 9 }] : [];
    this.crowd.player.copy(c.player.position);
    this.crowd.update(dt, f, dangers, QUALITY[c.R.quality].peds);
    const ps = this.playerCar ? Math.abs(this.playerCar.speed) : c.player.speed;
    this.police.playerInCar = !!this.playerCar; this.police.hidden = inside;
    this.police.update(dt, f, ps);
    this.missions.update(dt);
    if (this.health <= 0) this.respawn(false);
    this.hurtT -= dt;
    if (this.hurtT <= 0) this.health = Math.min(100, this.health + dt * 0.5);
    this.saveT += dt;
    if (this.saveT > 10) { this.saveT = 0; this.save(); }
    this.updateStreetName(f);
    this.updateAudio(f);
  }
  private lastStreet = -1;
  private updateStreetName(p: THREE.Vector3) {
    if (this.t - this.lastStreet < 0.5) return;
    this.lastStreet = this.t;
    let best: { en: string; tc: string } | null = null, bd = 45;
    for (const l of this.c.meta.labels) { const d = Math.hypot(l.p[0] - p.x, l.p[1] - p.z); if (d < bd) { bd = d; best = l; } }
    // off the named streets: say which district you're in
    const z = this.worldFocus().z;
    const [dtc, den] = z < 450 ? ['旺角', 'Mong Kok'] : z < 1050 ? ['油麻地', 'Yau Ma Tei'] : z < 1750 ? ['佐敦', 'Jordan'] : z < 2860 ? ['尖沙咀', 'Tsim Sha Tsui'] : ['維多利亞港', 'Victoria Harbour'];
    this.hud.setStreet(best?.tc ?? dtc, best?.en ?? den);
  }
  private updateAudio(p: THREE.Vector3) {
    let nearC: 'go' | 'flash' | 'stop' | null = null, nd = 99;
    for (const sc of this.street.signals.crossings) { const d = Math.hypot(sc.mid[0] - p.x, sc.mid[1] - p.z); if (d < nd) { nd = d; nearC = this.street.signals.ped(sc); } }
    const crowd = this.crowd.peds.filter(q => q.pos.distanceTo(p) < 30).length;
    const traffic = this.traffic.cars.filter(q => q.pos.distanceTo(p) < 60).length;
    this.audio.update({ engine: this.playerCar ? Math.abs(this.playerCar.speed) : null, rain: this.c.sky.raining ? 1 : 0, crowd, traffic, siren: this.police.units.length ? 1 : 0, crossing: nearC, crossingDist: nd });
  }
  afterRender(_dt: number) { this.hud.perf(); }
}

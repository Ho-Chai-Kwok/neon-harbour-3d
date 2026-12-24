import * as THREE from 'three';
import type { Game } from './game';
import type { Ped } from '../world/crowd';
import { G, groups } from '../core/physics';

// Weapons, aiming, shooting, mugging, pickups and hit effects. All stylised: no gore.
export type WeaponId = 'fist' | 'bat' | 'knife' | 'pistol' | 'smg' | 'shotgun';
interface WeaponDef { id: WeaponId; tc: string; en: string; melee: boolean; dmg: number; rate: number; range: number; spread: number; clip: number; auto: boolean; pellets: number; noise: number }
export const WEAPONS: Record<WeaponId, WeaponDef> = {
  fist: { id: 'fist', tc: '拳頭', en: 'Fists', melee: true, dmg: 1, rate: 0.45, range: 1.3, spread: 0, clip: 0, auto: false, pellets: 1, noise: 0 },
  bat: { id: 'bat', tc: '棒球棍', en: 'Bat', melee: true, dmg: 2, rate: 0.6, range: 1.8, spread: 0, clip: 0, auto: false, pellets: 1, noise: 0 },
  knife: { id: 'knife', tc: '牛肉刀', en: 'Knife', melee: true, dmg: 3, rate: 0.5, range: 1.4, spread: 0, clip: 0, auto: false, pellets: 1, noise: 0 },
  pistol: { id: 'pistol', tc: '手槍', en: 'Pistol', melee: false, dmg: 2, rate: 0.3, range: 90, spread: 0.01, clip: 12, auto: false, pellets: 1, noise: 45 },
  smg: { id: 'smg', tc: '衝鋒槍', en: 'SMG', melee: false, dmg: 1.2, rate: 0.085, range: 70, spread: 0.03, clip: 30, auto: true, pellets: 1, noise: 55 },
  shotgun: { id: 'shotgun', tc: '霰彈槍', en: 'Shotgun', melee: false, dmg: 1.1, rate: 0.9, range: 35, spread: 0.07, clip: 6, auto: false, pellets: 7, noise: 60 },
};
export const ORDER: WeaponId[] = ['fist', 'bat', 'knife', 'pistol', 'smg', 'shotgun'];

interface Pickup { pos: THREE.Vector3; kind: 'cash' | 'health' | 'ammo' | 'item'; amount: number; mesh: THREE.Object3D; t: number; label?: string; onTake?: () => void }

export class Combat {
  owned = new Set<WeaponId>(['fist']);
  ammo: Partial<Record<WeaponId, number>> = {};
  current: WeaponId = 'fist';
  aiming = false;
  cool = 0;
  pickups: Pickup[] = [];
  private fx: { obj: THREE.Object3D; t: number; life: number }[] = [];
  private flash: THREE.PointLight;
  private weaponMesh = new Map<WeaponId, THREE.Object3D>();
  private aimPed: Ped | null = null; private aimPedT = 0;
  private cashMat = new THREE.MeshStandardMaterial({ color: 0x4caf50, emissive: 0x1f6f24, emissiveIntensity: 0.6, roughness: 0.6 });
  private hpMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xff2040, emissiveIntensity: 0.8 });
  private ammoMat = new THREE.MeshStandardMaterial({ color: 0x8a6a2a, emissive: 0x403010, emissiveIntensity: 0.5, metalness: 0.5 });
  constructor(public g: Game) {
    this.flash = new THREE.PointLight(0xffc070, 0, 9, 2); g.c.scene.add(this.flash);
    // weapon models held in the player's right hand
    const dark = new THREE.MeshStandardMaterial({ color: 0x1a1a1c, metalness: 0.6, roughness: 0.4 });
    const wood = new THREE.MeshStandardMaterial({ color: 0x9a6a3a, roughness: 0.7 });
    const steel = new THREE.MeshStandardMaterial({ color: 0xd0d4d8, metalness: 0.9, roughness: 0.25 });
    const mk = (parts: [THREE.BufferGeometry, THREE.Material, number, number, number][]) => {
      const gr = new THREE.Group(); for (const [geo, m, x, y, z] of parts) { const me = new THREE.Mesh(geo, m); me.position.set(x, y, z); gr.add(me); }
      gr.position.set(0, -0.56, 0.04); gr.visible = false; g.c.player.rig.armL.add(gr); return gr;   // armL is the character's right arm (they face +z)
    };
    this.weaponMesh.set('bat', mk([[new THREE.CylinderGeometry(0.035, 0.022, 0.85, 8).rotateX(Math.PI / 2).translate(0, 0, 0.38), wood, 0, 0, 0]]));
    this.weaponMesh.set('knife', mk([[new THREE.BoxGeometry(0.03, 0.04, 0.12), dark, 0, 0, 0.02], [new THREE.BoxGeometry(0.012, 0.05, 0.2), steel, 0, 0, 0.18]]));
    this.weaponMesh.set('pistol', mk([[new THREE.BoxGeometry(0.04, 0.12, 0.06), dark, 0, -0.03, 0], [new THREE.BoxGeometry(0.045, 0.05, 0.2), dark, 0, 0.03, 0.07]]));
    this.weaponMesh.set('smg', mk([[new THREE.BoxGeometry(0.05, 0.14, 0.06), dark, 0, -0.04, 0], [new THREE.BoxGeometry(0.06, 0.08, 0.36), dark, 0, 0.03, 0.1], [new THREE.BoxGeometry(0.03, 0.18, 0.04), dark, 0, -0.08, 0.12]]));
    this.weaponMesh.set('shotgun', mk([[new THREE.BoxGeometry(0.05, 0.1, 0.25), wood, 0, -0.02, -0.06], [new THREE.CylinderGeometry(0.025, 0.025, 0.6, 8).rotateX(Math.PI / 2), dark, 0, 0.03, 0.3]]));
  }
  give(w: WeaponId, ammo = 0) {
    const fresh = !this.owned.has(w);
    this.owned.add(w);
    if (!WEAPONS[w].melee) this.ammo[w] = (this.ammo[w] ?? 0) + ammo;
    if (fresh) this.current = w;
  }
  get def() { return WEAPONS[this.current]; }
  get hasGunOut() { return !this.def.melee && !this.g.playerCar; }
  private cycle(dir: number) {
    const list = ORDER.filter(w => this.owned.has(w));
    const i = list.indexOf(this.current);
    this.current = list[(i + dir + list.length) % list.length];
    this.g.audio.click();
  }

  update(dt: number) {
    const g = this.g, inp = g.c.input, player = g.c.player;
    this.cool -= dt;
    // weapon select: Q / Tab cycles, 1-6 direct, pad LB/RB
    if (inp.was('KeyQ', 'PadRB')) this.cycle(1);
    if (inp.was('Tab', 'PadLB')) this.cycle(-1);
    ORDER.forEach((w, i) => { if (inp.was('Digit' + (i + 1)) && this.owned.has(w)) { this.current = w; g.audio.click(); } });
    const onFoot = !g.playerCar && !g.interiors.inside?.cutscene;
    this.aiming = onFoot && inp.aim;
    for (const [w, m] of this.weaponMesh) m.visible = onFoot && w === this.current;
    player.aimYaw = this.aiming ? g.c.cam.yaw + Math.PI : null;
    if (onFoot) {
      const d = this.def;
      const trigger = d.auto ? inp.fire : (inp.mouseClicked || inp.was('KeyF', 'PadX'));
      if (trigger && this.cool <= 0 && !g.dialog.open) {
        if (d.melee) this.melee(d);
        else if (this.aiming || d.id !== 'fist') this.shoot(d);
      }
      this.robbery(dt);
    }
    this.updatePickups(dt);
    for (const f of this.fx) { f.t += dt; const m = (f.obj as THREE.Mesh).material as THREE.MeshBasicMaterial; if (m && 'opacity' in m) m.opacity = Math.max(0, 1 - f.t / f.life); }
    for (const f of this.fx.filter(x => x.t >= x.life)) { g.c.scene.remove(f.obj); (f.obj as THREE.Mesh).geometry?.dispose(); }
    this.fx = this.fx.filter(x => x.t < x.life);
    this.flash.intensity = Math.max(0, this.flash.intensity - dt * 120);
    g.hud.setWeapon(this.def, this.def.melee ? null : this.ammo[this.current] ?? 0, this.aiming);
  }

  /** aiming pose: called after the player's walk animation so it isn't overwritten */
  pose() {
    const g = this.g, rig = g.c.player.rig, d = this.def;
    if (!this.aiming || d.melee || g.playerCar) return;
    rig.armL.rotation.set(-Math.PI / 2 - g.c.cam.pitch * 0.8, 0, 0);
    rig.armR.rotation.set(d.id === 'pistol' ? -1.35 : -1.5, 0, d.id === 'pistol' ? 0.35 : 0.15);
  }
  private melee(d: WeaponDef) {
    const g = this.g, pl = g.c.player;
    this.cool = d.rate;
    g.audio.swing();
    pl.rig.armL.rotation.x = d.id === 'fist' ? -1.6 : -2.3;
    const yaw = this.aiming ? g.c.cam.yaw + Math.PI : pl.yaw;
    const front = pl.position.clone().add(new THREE.Vector3(Math.sin(yaw) * (d.range * 0.7), 1, Math.cos(yaw) * (d.range * 0.7)));
    const p = g.crowd.hitAt(front, d.range * 0.75, d.dmg);
    if (p) { g.audio.hit(); return; }
    const o = g.police.officers.hitAt(front, d.range * 0.75, d.dmg);
    if (o) { g.audio.hit(); return; }
    // melee a car: dent it
    for (const v of g.allCars()) if (v.position.distanceTo(front) < 2.5) { v.damage(d.dmg * 3); g.audio.hit(); return; }
  }

  private shoot(d: WeaponDef) {
    const g = this.g, cam = g.c.camera;
    const ammo = this.ammo[d.id] ?? 0;
    if (ammo <= 0) { this.cool = 0.25; g.audio.click(); g.hud.toast('No ammo 冇子彈', 0.8); return; }
    this.ammo[d.id] = ammo - 1;
    this.cool = d.rate;
    g.audio.gunshot(d.id === 'smg' ? 'smg' : d.id === 'shotgun' ? 'shotgun' : 'pistol');
    const pl = g.c.player;
    const muzzle = pl.position.clone().add(new THREE.Vector3(0, 1.45, 0)).addScaledVector(new THREE.Vector3(Math.sin(pl.yaw), 0, Math.cos(pl.yaw)), 0.7);
    this.flash.position.copy(muzzle); this.flash.intensity = 40;
    const fwd = new THREE.Vector3(); cam.getWorldDirection(fwd);
    // shots are aimed from the camera through the crosshair; without aiming they go where the player faces
    const origin = this.aiming ? cam.position.clone() : muzzle.clone();
    if (!this.aiming) fwd.set(Math.sin(pl.yaw), -0.02, Math.cos(pl.yaw));
    // skip the stretch of ray between the camera and the player
    const startT = this.aiming ? cam.position.distanceTo(pl.position.clone().setY(pl.position.y + 1.5)) : 0;
    for (let k = 0; k < d.pellets; k++) {
      const dir = fwd.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2 * d.spread, (Math.random() - 0.5) * 2 * d.spread, (Math.random() - 0.5) * 2 * d.spread)).normalize();
      this.ray(origin.clone().addScaledVector(dir, startT), dir, d.range, d.dmg, muzzle);
    }
    // gunfire is noticed
    g.crowd.panic(pl.position, d.noise);
    g.crime('gunfire', pl.position);
  }

  /** resolve one bullet: nearest of world, peds, officers, cars */
  private ray(o: THREE.Vector3, dir: THREE.Vector3, max: number, dmg: number, muzzle: THREE.Vector3) {
    const g = this.g;
    let end = max;
    const w = g.c.phys.rayHit(o, dir, max, groups(0xffff, G.WORLD));
    if (w !== null) end = w;
    const ph = g.crowd.rayHit(o, dir, end);
    const oh = g.police.officers.rayHit(o, dir, ph ? ph.t : end);
    let carHit: { v: ReturnType<Game['allCars']>[number]; t: number } | null = null;
    const lim = oh ? oh.t : ph ? ph.t : end;
    for (const v of g.allCars()) {
      if (v === g.playerCar || v.position.distanceTo(o) > lim + 6) continue;
      const t = rayBox(o, dir, v.mesh, v.spec.W / 2, v.spec.H, v.spec.L / 2);
      if (t !== null && t < lim && (!carHit || t < carHit.t)) carHit = { v, t };
    }
    let at: THREE.Vector3;
    if (carHit) { at = o.clone().addScaledVector(dir, carHit.t); carHit.v.damage(dmg * 6); this.spark(at, 0xffd080); }
    else if (oh) { at = o.clone().addScaledVector(dir, oh.t); g.police.officers.damage(oh.o, oh.head ? dmg * 2.5 : dmg); this.spark(at, 0xb01020); }
    else if (ph) { at = o.clone().addScaledVector(dir, ph.t); g.crowd.damage(ph.p, ph.head ? dmg * 2.5 : dmg, g.c.player.position); this.spark(at, 0xb01020); }
    else { at = o.clone().addScaledVector(dir, end); if (w !== null) this.spark(at, 0xfff0c0); }
    this.tracer(muzzle, at);
  }
  private tracer(a: THREE.Vector3, b: THREE.Vector3) {
    const geo = new THREE.BufferGeometry().setFromPoints([a, b]);
    const l = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xfff2b0, transparent: true, opacity: 1 }));
    this.g.c.scene.add(l); this.fx.push({ obj: l, t: 0, life: 0.06 });
  }
  spark(at: THREE.Vector3, color: number) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 4), new THREE.MeshBasicMaterial({ color, transparent: true }));
    m.position.copy(at); this.g.c.scene.add(m); this.fx.push({ obj: m, t: 0, life: 0.25 });
  }

  // ------------------------------------------------------------- mugging
  private robbery(dt: number) {
    const g = this.g, pl = g.c.player;
    // point a gun at someone for a moment and they put their hands up
    if (this.aiming && !this.def.melee) {
      const cam = g.c.camera, d = new THREE.Vector3(); cam.getWorldDirection(d);
      const h = g.crowd.rayHit(cam.position, d, 25);
      if (h && !h.p.dead && h.p.down <= 0 && h.p.hostile <= 0 && h.p.kind !== 'gang') {
        if (this.aimPed === h.p) this.aimPedT += dt; else { this.aimPed = h.p; this.aimPedT = 0; }
        if (this.aimPedT > 0.5 && h.p.handsUp <= 0) { h.p.handsUp = 8; h.p.goal = null; h.p.flee = 0; if (h.p.tough && Math.random() < 0.3) { h.p.handsUp = 0; h.p.hostile = 20; } }
      } else { this.aimPed = null; this.aimPedT = 0; }
    }
    const victim = g.crowd.nearest(pl.position, 3, p => p.handsUp > 0 && !p.dead);
    if (victim) {
      g.hud.prompt(`E: 搶劫 Rob ${victim.name.split(' ')[0]}`);
      if (g.c.input.was('KeyE', 'PadY')) {
        g.consumeE = true;
        this.dropCash(pl.position.clone().addScaledVector(victim.pos.clone().sub(pl.position).setY(0).normalize(), 0.4), victim.cash, victim === g.interiors.inside?.cashier ? 'The till' : 'Wallet');
        victim.cash = 0; victim.handsUp = 0; victim.flee = 8; victim.fleeFrom = pl.position.clone();
        g.audio.scream();
        if (!g.interiors.robbed(victim)) g.crime('robbery', pl.position);
        g.stats.robberies++;
      }
    }
  }

  // ------------------------------------------------------------- pickups
  dropCash(at: THREE.Vector3, amount: number, label = '') {
    if (amount <= 0) return;
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.08, 0.12), this.cashMat);
    this.add({ pos: at.clone().setY(at.y + 0.35), kind: 'cash', amount, mesh: m, t: 0, label });
  }
  dropHealth(at: THREE.Vector3) {
    const gr = new THREE.Group();
    gr.add(new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.1, 0.1), this.hpMat), new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.35, 0.1), this.hpMat));
    this.add({ pos: at.clone().setY(at.y + 0.6), kind: 'health', amount: 35, mesh: gr, t: 0 });
  }
  dropAmmo(at: THREE.Vector3, w: WeaponId, n: number) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.14, 0.16), this.ammoMat);
    this.add({ pos: at.clone().setY(at.y + 0.4), kind: 'ammo', amount: n, mesh: m, t: 0, label: w });
  }
  dropItem(at: THREE.Vector3, mesh: THREE.Object3D, label: string, onTake: () => void) {
    this.add({ pos: at.clone().setY(at.y + 0.45), kind: 'item', amount: 0, mesh, t: 0, label, onTake });
  }
  private add(p: Pickup) { p.mesh.position.copy(p.pos); this.g.c.scene.add(p.mesh); this.pickups.push(p); }
  private updatePickups(dt: number) {
    const g = this.g, f = g.focus(), r = g.playerCar ? 2.6 : 1.3;
    for (const p of this.pickups) {
      p.t += dt;
      p.mesh.rotation.y += dt * 2.5; p.mesh.position.y = p.pos.y + Math.sin(p.t * 3) * 0.06;
      if (Math.hypot(p.pos.x - f.x, p.pos.z - f.z) < r && Math.abs(p.pos.y - f.y) < 3) {
        if (p.kind === 'cash') { g.money += p.amount; g.hud.toast(`+$${p.amount}${p.label ? ` <small>${p.label}</small>` : ''}`, 1.2); g.audio.cash(); }
        else if (p.kind === 'health') { if (g.health >= 100) continue; g.health = Math.min(100, g.health + p.amount); g.audio.ding(); }
        else if (p.kind === 'ammo') { const w = p.label as WeaponId; if (!this.owned.has(w)) this.give(w, 0); this.ammo[w] = (this.ammo[w] ?? 0) + p.amount; g.hud.toast(`+${p.amount} ${WEAPONS[w].en} ammo`, 1.2); g.audio.click(); }
        else { p.onTake?.(); g.audio.ding(); }
        p.t = -1;
      }
      if (p.kind !== 'item' && p.t > 60) p.t = -1;
    }
    for (const p of this.pickups.filter(x => x.t < 0)) g.c.scene.remove(p.mesh);
    this.pickups = this.pickups.filter(x => x.t >= 0);
  }
  save() { return { owned: [...this.owned], ammo: this.ammo, current: this.current }; }
  load(s: { owned?: WeaponId[]; ammo?: Partial<Record<WeaponId, number>>; current?: WeaponId } | undefined) {
    if (!s) return;
    for (const w of s.owned ?? []) if (w in WEAPONS) this.owned.add(w);
    this.ammo = { ...(s.ammo ?? {}) };
    if (s.current && this.owned.has(s.current)) this.current = s.current;
  }
}

/** ray vs a car's oriented box (local origin at the car's base centre); returns distance or null */
function rayBox(o: THREE.Vector3, d: THREE.Vector3, obj: THREE.Object3D, hx: number, h: number, hz: number) {
  const inv = obj.matrixWorld.clone().invert();
  const lo = o.clone().applyMatrix4(inv), ld = d.clone().transformDirection(inv);
  let t0 = 0, t1 = 1e9;
  for (const [oo, dd, mn, mx] of [[lo.x, ld.x, -hx, hx], [lo.y, ld.y, 0, h], [lo.z, ld.z, -hz, hz]]) {
    if (Math.abs(dd) < 1e-9) { if (oo < mn || oo > mx) return null; continue; }
    let a = (mn - oo) / dd, b = (mx - oo) / dd; if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a); t1 = Math.min(t1, b); if (t0 > t1) return null;
  }
  return t0 > 0 ? t0 : null;
}

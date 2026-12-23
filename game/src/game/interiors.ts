import * as THREE from 'three';
import type { Game } from './game';
import type { Ped } from '../world/crowd';
import type { WeaponId } from './combat';

// Enterable places. Each interior is a small room built far outside the district; the door on the street
// teleports you in and out. Staff sell things; with a gun out you can hold up the till instead.
type Kind = 'cafe' | 'store' | 'hardware' | 'mahjong' | 'noodle';
interface Item { tc: string; en: string; price: number; hp?: number; weapon?: WeaponId; ammo?: number; ammoFor?: WeaponId }
export interface Place {
  id: string; kind: Kind; tc: string; en: string; door: THREE.Vector3; origin: THREE.Vector3;
  wall: number; floor: [string, string]; staff: string; items: Item[]; till: number; robbedAt: number;
  built?: THREE.Group; peds: Ped[]; cashier?: Ped; sign?: THREE.Sprite; cutscene?: boolean;
}

const W = 9, D = 13, H = 3.4;   // room size (x, z, height)

const PLACES: Omit<Place, 'origin' | 'peds' | 'robbedAt'>[] = [
  { id: 'cafe', kind: 'cafe', tc: '福星冰室', en: 'Fook Sing Cafe', door: new THREE.Vector3(110, 0, -82), wall: 0x9fd8c4, floor: ['#d8d2c4', '#7a3a2a'], staff: 'Auntie Mei 美姐', till: 650,
    items: [{ tc: '奶茶', en: 'Milk tea', price: 18, hp: 20 }, { tc: '菠蘿油', en: 'Pineapple bun with butter', price: 16, hp: 25 }, { tc: '餐蛋麵', en: 'Spam and egg noodles', price: 38, hp: 60 }, { tc: '凍檸茶', en: 'Iced lemon tea', price: 20, hp: 20 }] },
  { id: 'store', kind: 'store', tc: '好運便利店', en: 'Ho Wan 24h Mart', door: new THREE.Vector3(22, 0, 34), wall: 0xf2f2ee, floor: ['#e6e6e6', '#c8c8c8'], staff: 'Kelvin 阿Kel', till: 480,
    items: [{ tc: '魚蛋', en: 'Curry fish balls', price: 15, hp: 15 }, { tc: '能量飲品', en: 'Energy drink', price: 14, hp: 15 }, { tc: '急救包', en: 'First-aid kit', price: 90, hp: 60 }] },
  { id: 'hardware', kind: 'hardware', tc: '大興五金', en: 'Tai Hing Hardware', door: new THREE.Vector3(-96, 0, -92), wall: 0xd8cfb8, floor: ['#9a9a92', '#7c7c74'], staff: 'Mr Tse 謝生', till: 520,
    items: [{ tc: '棒球棍', en: 'Baseball bat', price: 250, weapon: 'bat' }, { tc: '牛肉刀', en: 'Kitchen knife', price: 180, weapon: 'knife' }, { tc: '膠紙', en: 'Duct tape (does nothing)', price: 12 }] },
  { id: 'mahjong', kind: 'mahjong', tc: '雀友麻雀館', en: 'Jeuk Yau Mahjong Parlour', door: new THREE.Vector3(-196, 0, -108), wall: 0x7a2a2a, floor: ['#3a2a22', '#2a1c16'], staff: 'Old Ghost 老鬼', till: 1500,
    items: [{ tc: '手槍', en: 'Pistol + 24 rounds', price: 1800, weapon: 'pistol', ammo: 24 }, { tc: '霰彈槍', en: 'Shotgun + 12 shells', price: 3500, weapon: 'shotgun', ammo: 12 }, { tc: '衝鋒槍', en: 'SMG + 90 rounds', price: 5200, weapon: 'smg', ammo: 90 },
      { tc: '手槍子彈', en: 'Pistol ammo x24', price: 150, ammoFor: 'pistol', ammo: 24 }, { tc: '衝鋒槍子彈', en: 'SMG ammo x60', price: 300, ammoFor: 'smg', ammo: 60 }] },
  { id: 'noodle', kind: 'noodle', tc: '阿婆雲吞麵', en: "Granny's Wonton Noodles", door: new THREE.Vector3(-56, 0, 146), wall: 0xf0e2b8, floor: ['#d0c0a0', '#a08060'], staff: 'Granny Wong 黃婆婆', till: 380,
    items: [{ tc: '雲吞麵', en: 'Wonton noodles', price: 42, hp: 55 }, { tc: '牛腩河', en: 'Beef brisket ho fun', price: 48, hp: 65 }, { tc: '豆漿', en: 'Soy milk', price: 10, hp: 10 }] },
];

export class Interiors {
  places: Place[];
  inside: Place | null = null;
  private exitT = 0;
  /** indoor fill light: always in the scene (so shaders never recompile), only lit while inside */
  private amb = new THREE.AmbientLight(0xfff4e0, 0);
  constructor(public g: Game) {
    g.c.scene.add(this.amb);
    this.places = PLACES.map((p, i) => ({ ...p, door: g.snapFoot(p.door), origin: new THREE.Vector3(1600 + i * 40, 0, 1600), peds: [], robbedAt: -1e9 }));
    for (const p of this.places) {
      const sp = textSprite(`${p.tc}\n${p.en}`, p.kind === 'mahjong' ? '#ff6060' : '#7dffb0');
      sp.position.copy(p.door).setY(3.2); sp.scale.set(3.6, 1.2, 1);
      g.c.scene.add(sp); p.sign = sp;
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.75, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x40ff90, transparent: true, opacity: 0.6, depthWrite: false }));
      ring.position.copy(p.door).setY(p.door.y + 0.03); g.c.scene.add(ring);
    }
  }
  /** street position standing in for the player while inside (police, traffic, crowd use it) */
  worldPos() { return this.inside ? this.inside.door : null; }
  nearDoor(p: THREE.Vector3) { return this.places.find(x => Math.hypot(x.door.x - p.x, x.door.z - p.z) < 1.8) ?? null; }

  update(dt: number) {
    const g = this.g, pp = g.c.player.position;
    this.exitT -= dt;
    if (!this.inside) {
      if (g.playerCar) return;
      const d = this.nearDoor(pp);
      if (d) {
        g.hud.prompt(`E: 入 Enter ${d.tc} ${d.en}`);
        if (g.c.input.was('KeyE', 'PadY') && this.exitT <= 0) { g.consumeE = true; this.enter(d); }
      }
      return;
    }
    const p = this.inside, o = p.origin;
    // exit door
    if (Math.hypot(pp.x - o.x, pp.z - (o.z + D / 2 - 1)) < 1.6) {
      g.hud.prompt('E: 出 Exit to the street');
      if (g.c.input.was('KeyE', 'PadY')) { g.consumeE = true; this.exit(); return; }
    }
    // counter
    const c = p.cashier;
    if (c && !c.dead && c.handsUp <= 0 && pp.distanceTo(c.pos) < 3.2 && !g.combat.aiming && !g.dialog.open) {
      g.hud.prompt(`E: 同${p.staff.split(' ')[0]}傾 Talk to ${p.staff}`);
      if (g.c.input.was('KeyE', 'PadY')) { g.consumeE = true; this.shop(p); }
    }
    // robbed till: hands up cashier hands over the takings
    if (c && c.handsUp > 0 && c.cash <= 0 && g.t - p.robbedAt > 300) c.cash = p.till + Math.round(Math.random() * 300);
    if (c && c.cash > 0 && c.handsUp <= 0 && g.t - p.robbedAt < 300) c.cash = 0;
  }
  /** a robbery just happened; returns true if it was a shop hold-up (handled here) */
  robbed(victim: Ped) {
    const p = this.inside;
    if (!p || victim !== p.cashier) return false;
    p.robbedAt = this.g.t;
    this.g.stats.holdups++;
    this.g.crime('holdup', p.door);
    this.g.hud.toast(`打劫! HOLD-UP<br><small>${p.tc} ${p.en}</small>`, 2);
    return true;
  }
  private shop(p: Place) {
    const g = this.g;
    const greet = { cafe: '坐低先啦！要飲咩？ Sit down! What are you drinking?', store: '歡迎光臨。 Welcome.', hardware: '要啲咩呀？ What do you need?', mahjong: '…你係邊個介紹嚟㗎？ …Who sent you? Fine. Cash only.', noodle: '細路，食咗飯未呀？ Eaten yet, kid?' }[p.kind];
    g.dialog.show(`${p.staff} · ${p.tc}`, greet, [
      ...p.items.map(it => ({
        label: `${it.tc} ${it.en} — $${it.price}${it.hp ? ` <small>(+${it.hp} health)</small>` : ''}`,
        disabled: g.money < it.price,
        act: () => this.buy(p, it),
      })),
      { label: 'Nothing, thanks 唔使喇', act: () => {} },
    ], p.cashier?.pos);
  }
  private buy(p: Place, it: Item) {
    const g = this.g;
    if (g.money < it.price) return;
    g.money -= it.price; g.audio.cash();
    if (it.hp) g.health = Math.min(100, g.health + it.hp);
    if (it.weapon) g.combat.give(it.weapon, it.ammo ?? 0);
    if (it.ammoFor) g.combat.give(it.ammoFor, it.ammo ?? 0);
    g.hud.toast(`${it.tc} ${it.en}<br><small>-$${it.price}</small>`, 1.6);
    this.shop(p);
  }

  enter(p: Place) {
    const g = this.g;
    if (!p.built) this.build(p);
    p.built!.visible = true;
    this.populate(p);
    this.fade(() => {
      this.inside = p;
      this.amb.intensity = 1.15; g.c.sky.indoor = true;
      g.c.player.teleport(p.origin.clone().add(new THREE.Vector3(0, 0.05, D / 2 - 2)));
      g.c.cam.yaw = 0; g.c.cam.dist = Math.min(g.c.cam.dist, 3);
      this.rainWas = g.c.sky.raining; g.c.sky.raining = false;
      if (g.police.level > 0) g.police.lastKnown.copy(p.door);
    });
  }
  private rainWas = false;
  /** leave immediately (respawn) */
  forceOut() {
    const p = this.inside; if (!p) return;
    this.inside = null; this.amb.intensity = 0; this.g.c.sky.indoor = false; this.g.c.sky.raining = this.rainWas;
    for (const x of p.peds) this.g.crowd.remove(x);
    p.peds = []; p.cashier = undefined; if (p.built) p.built.visible = false;
  }
  exit() {
    const g = this.g, p = this.inside; if (!p) return;
    this.fade(() => {
      this.inside = null;
      this.amb.intensity = 0; g.c.sky.indoor = false;
      g.c.player.teleport(p.door.clone());
      g.c.sky.raining = this.rainWas;
      for (const x of p.peds) g.crowd.remove(x);
      p.peds = []; p.cashier = undefined;
      p.built!.visible = false;
      this.exitT = 1;
      g.c.cam.dist = 4.5;
    });
  }
  private fade(mid: () => void) {
    const el = document.getElementById('fade')!;
    el.classList.add('on');
    setTimeout(() => { mid(); setTimeout(() => el.classList.remove('on'), 120); }, 260);
    if (this.g.c.input.keys.size === 0 && location.search.includes('noloop')) { /* tests step manually */ }
  }
  private populate(p: Place) {
    const g = this.g, o = p.origin;
    for (const x of p.peds) g.crowd.remove(x);
    p.peds = [];
    const staff = g.crowd.spawnFree(o.clone().add(new THREE.Vector3(0, 0, -D / 2 + 1.6)), 0, 'npc', p.kind === 'mahjong' ? 0x2a2a2a : 0xffffff);
    if (staff) { staff.name = p.staff; staff.cash = 0; staff.tough = p.kind === 'mahjong'; p.cashier = staff; p.peds.push(staff); }
    const seats: [number, number, number][] = p.kind === 'cafe' || p.kind === 'noodle'
      ? [[-2.6, 0, Math.PI / 2], [2.6, 1.6, -Math.PI / 2], [-2.6, 3.4, Math.PI / 2], [2.6, -1.8, -Math.PI / 2]]
      : p.kind === 'mahjong' ? [[-1.9, -0.6, Math.PI / 2], [-0.1, -2.4, 0], [1.7, -0.6, -Math.PI / 2], [-0.1, 1.2, Math.PI]] : [[-2.5, 1.5, 0], [2.2, -1, Math.PI]];
    for (const [x, z, yaw] of seats) {
      if (Math.random() < 0.25) continue;
      const q = g.crowd.spawnFree(o.clone().add(new THREE.Vector3(x, 0, z)), yaw, 'npc');
      if (q) { q.sit = p.kind !== 'store' && p.kind !== 'hardware'; p.peds.push(q); }
    }
  }

  // --------------------------------------------------------------- room builder
  private build(p: Place) {
    const g = this.g, o = p.origin;
    const gr = new THREE.Group(); gr.position.copy(o);
    const lit = (color: number | string, e = 0.38, rough = 0.7) => new THREE.MeshStandardMaterial({ color, roughness: rough, emissive: new THREE.Color(color), emissiveIntensity: e * 0.75 });
    const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number, collide = true) => {
      const me = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); me.position.set(x, y + h / 2, z); me.castShadow = false; me.receiveShadow = true; gr.add(me);
      if (collide) g.c.phys.addBox({ x: o.x + x, y: o.y + y + h / 2, z: o.z + z }, w / 2, h / 2, d / 2);
      return me;
    };
    // floor, walls, ceiling
    const ft = tileTex(p.floor[0], p.floor[1]); ft.repeat.set(W / 1.2, D / 1.2);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: ft, roughness: 0.4, emissive: 0xffffff, emissiveMap: ft, emissiveIntensity: 0.3 }));
    floor.position.y = 0.01; gr.add(floor);
    const wallM = lit(p.wall, 0.35, 0.6);
    box(W, H, 0.2, wallM, 0, 0, -D / 2);
    box(0.2, H, D, wallM, -W / 2, 0, 0); box(0.2, H, D, wallM, W / 2, 0, 0);
    box(W / 2 - 0.8, H, 0.2, wallM, -W / 4 - 0.4, 0, D / 2); box(W / 2 - 0.8, H, 0.2, wallM, W / 4 + 0.4, 0, D / 2);
    box(1.6, 0.9, 0.2, wallM, 0, H - 0.9, D / 2);
    // doorway glow (the street outside)
    const door = new THREE.Mesh(new THREE.PlaneGeometry(1.6, H - 0.9), new THREE.MeshBasicMaterial({ color: 0x1a2a44 }));
    door.position.set(0, (H - 0.9) / 2, D / 2 - 0.02); door.rotation.y = Math.PI; gr.add(door);
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(W, D).rotateX(Math.PI / 2), lit(0xe8e6de, 0.22)); ceil.position.y = H; gr.add(ceil);
    for (let z = -D / 2 + 2; z < D / 2 - 1; z += 3) box(1.6, 0.05, 0.18, new THREE.MeshBasicMaterial({ color: 0xffffff }), 0, H - 0.06, z, false);
    // counter at the back
    const counterM = lit(p.kind === 'mahjong' ? 0x3a2418 : 0xb8b0a0, 0.3);
    box(W - 2.4, 1.05, 0.7, counterM, 0, 0, -D / 2 + 2.6);
    // menu boards / signs on the back wall
    const menu = menuTex(p);
    const mb = new THREE.Mesh(new THREE.PlaneGeometry(W - 1.4, 1.1), new THREE.MeshBasicMaterial({ map: menu }));
    mb.position.set(0, 2.35, -D / 2 + 0.12); gr.add(mb);
    const wood = lit(0x6a4630, 0.25), red = lit(0x9a2020, 0.3), steel = lit(0xb8bcc0, 0.3, 0.4);
    if (p.kind === 'cafe' || p.kind === 'noodle') {
      // booths along the walls: table + two benches
      for (const z of [-1.8, 0, 1.6, 3.4]) for (const side of [-1, 1]) {
        const x = side * (W / 2 - 1.0);
        box(1.1, 0.75, 0.9, p.kind === 'cafe' ? lit(0xe8e2d0, 0.3, 0.3) : wood, x - side * 0.45, 0, z);
        box(0.5, 0.45, 0.9, p.kind === 'cafe' ? lit(0x2e6a5a, 0.3) : red, x + side * 0.35, 0, z, false);
      }
    } else if (p.kind === 'store') {
      const colors = [0xe04040, 0x40a0e0, 0xf0c030, 0x50c060, 0xf07020, 0xa060d0];
      for (const x of [-2.2, 0.8, 3.6]) {
        box(0.6, 1.9, 6, steel, x - 0.6, 0, 1.2);
        for (let sh = 0; sh < 4; sh++) for (let k = 0; k < 9; k++) box(0.25, 0.3, 0.5, lit(colors[(k + sh + Math.round(x)) % colors.length], 0.35), x - 0.6 + (k % 2 ? 0.2 : -0.2), 0.15 + sh * 0.45, -1.5 + k * 0.65, false);
      }
      box(1.2, 1.9, 0.6, lit(0xddeeff, 0.6), -W / 2 + 0.9, 0, -D / 2 + 4.5);   // drinks fridge
    } else if (p.kind === 'hardware') {
      for (const x of [-W / 2 + 0.5, W / 2 - 0.5]) for (let y = 0; y < 3; y++) box(0.6, 0.06, D - 4, steel, x, 0.5 + y * 0.8, 1, false);
      for (let k = 0; k < 18; k++) box(0.3, 0.3, 0.3, lit([0xc04030, 0x3060a0, 0xd0a040, 0x707070][k % 4], 0.3), (k % 2 ? -1 : 1) * (W / 2 - 0.5), 0.56 + (k % 3) * 0.8, -3 + (k % 6) * 1.2, false);
      box(0.9, 0.8, 0.9, steel, 0, 0, 2.2);
    } else if (p.kind === 'mahjong') {
      const felt = lit(0x1f6a3a, 0.3, 0.9);
      box(1.3, 0.78, 1.3, felt, -0.1, 0, -0.6);
      box(1.3, 0.78, 1.3, felt, -0.1, 0, 3.2);
      for (const [x, z] of [[-1.3, 2.8], [1.1, 3.6]]) box(0.45, 0.45, 0.45, red, x, 0, z, false);
      box(W, 0.06, 0.4, lit(0xff3030, 0.9), 0, H - 0.25, -D / 2 + 0.3, false);
    }
    gr.visible = false;
    g.c.scene.add(gr);
    p.built = gr;
  }
}

function canvas(w: number, h: number) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')!] as const; }
function tileTex(a: string, b: string) {
  const [c, x] = canvas(64, 64);
  x.fillStyle = a; x.fillRect(0, 0, 64, 64); x.fillStyle = b; x.fillRect(0, 0, 32, 32); x.fillRect(32, 32, 32, 32);
  x.strokeStyle = 'rgba(0,0,0,.15)'; x.strokeRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.NearestFilter; return t;
}
function menuTex(p: Omit<Place, 'origin' | 'peds' | 'robbedAt'>) {
  const [c, x] = canvas(1024, 160);
  x.fillStyle = p.kind === 'mahjong' ? '#2a0a0a' : '#b71c1c'; x.fillRect(0, 0, 1024, 160);
  x.fillStyle = '#fff6d8'; x.textBaseline = 'middle'; x.font = "900 52px NHTC, 'Noto Sans TC', sans-serif";
  x.fillText(p.tc, 24, 50);
  x.font = "700 30px NHTC, 'Noto Sans TC', sans-serif";
  const items = p.kind === 'mahjong' ? ['自摸', '清一色', '十三么', '大三元'] : p.items.map(i => `${i.tc} $${i.price}`);
  items.slice(0, 4).forEach((t, i) => x.fillText(t, 24 + i * 250, 118));
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
export function textSprite(text: string, color = '#ffffff') {
  const [c, x] = canvas(512, 170);
  x.fillStyle = 'rgba(8,10,16,.72)'; x.beginPath(); x.roundRect(4, 4, 504, 162, 18); x.fill();
  x.fillStyle = color; x.textAlign = 'center'; x.textBaseline = 'middle';
  const [a, b] = text.split('\n');
  x.font = "900 64px NHTC, 'Noto Sans TC', sans-serif"; x.fillText(a, 256, 62);
  x.font = "700 34px system-ui, sans-serif"; x.fillText(b ?? '', 256, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthWrite: false }));
  return s;
}

import * as THREE from 'three';
import type { Game } from './game';
import type { Ped } from '../world/crowd';

// Talking to people on the street, and the small favours they ask for.
type TaskKind = 'snatch' | 'cat' | 'envelope' | 'lift' | 'debt';
interface Task {
  kind: TaskKind; giver: Ped; reward: number; text: string; t: number; limit: number;
  target?: THREE.Vector3; other?: Ped; carrying: boolean; item?: THREE.Object3D; done?: boolean; marker: THREE.Mesh;
}

const SMALL_TALK = [
  ['今日好熱呀。', 'Hot today, isn\'t it.'], ['你係咪遊客？', 'Are you a tourist?'], ['西洋菜街今晚好多人。', 'Sai Yeung Choi Street is packed tonight.'],
  ['我趕住返工，唔好意思。', 'Sorry, I\'m late for work.'], ['旺角咩都有，乜都唔奇。', 'Mong Kok has everything. Nothing surprises me.'],
  ['小心啲，呢度多扒手。', 'Careful, lots of pickpockets round here.'], ['你知唔知邊度有好嘢食？', 'Know anywhere good to eat?'],
  ['樓價又升，點捱呀。', 'Rent went up again. How do people live?'], ['我啱啱輸咗場波。', 'My team just lost. Don\'t talk to me.'],
];
const BRUSH_OFF = [['唔該借借。', 'Excuse me, coming through.'], ['冇散紙呀。', 'No change, sorry.'], ['你搵第二個啦。', 'Ask someone else.']];
const ANGRY = [['你講乜嘢呀？！', 'What did you say?!'], ['想打交呀？', 'You want a fight?'], ['你係咪玩嘢呀？', 'Are you messing with me?']];
const SCARED = [['救命呀！', 'Help!'], ['唔好搞我！', 'Leave me alone!'], ['報警呀！', 'Call the police!']];
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];

export class Strangers {
  task: Task | null = null;
  gangs: { spot: THREE.Vector3; members: Ped[]; cool: number }[] = [];
  constructor(public g: Game) {
    // a few street corners where a gang hangs about (Shanghai Street, Portland Street, Reclamation Street)
    for (const s of [[-150, -20], [-70, -150], [-240, 60], [60, -230]]) this.gangs.push({ spot: g.snapFoot(new THREE.Vector3(s[0], 0, s[1])), members: [], cool: 0 });
  }
  get busy() { return !!this.task; }

  update(dt: number) {
    const g = this.g;
    this.updateGangs(dt);
    if (this.task) this.updateTask(dt);
    if (g.playerCar || g.dialog.open || g.combat.aiming || g.consumeE) return;
    const pp = g.c.player.position;
    const ped = g.crowd.nearest(pp, 2.4, p => !p.dead && p.down <= 0 && p.handsUp <= 0 && p.hostile <= 0 && p.kind !== 'thief' && p !== g.interiors.inside?.cashier);
    if (!ped) return;
    if (this.task?.giver === ped) { g.hud.prompt(`E: 交代 Report back to ${ped.name}`); if (g.c.input.was('KeyE', 'PadY')) { g.consumeE = true; this.reportBack(); } return; }
    g.hud.prompt(`E: 傾偈 Talk to ${ped.name}`);
    if (g.c.input.was('KeyE', 'PadY')) { g.consumeE = true; this.talk(ped); }
  }

  talk(p: Ped) {
    const g = this.g;
    p.goal = null; p.flee = 0;
    const who = p.kind === 'gang' ? `${p.name.split(' ')[0]} · 古惑仔 gang member` : p.name;
    if (p.kind === 'gang') {
      g.dialog.show(who, '睇咩呀？呢度係我哋地頭。<br><small>What are you looking at? This is our turf.</small>', [
        { label: 'Nothing. Just passing. 冇嘢，路過。', act: () => {} },
        { label: 'You, mainly. 睇你囉。', act: () => this.provokeGang(p) },
        { label: 'Got any work? 有冇工開？', act: () => g.dialog.say(who, '搵大佬啦，唔好搵我。<br><small>Ask the boss, not me. He\'s at the mahjong parlour.</small>', p.pos) },
      ], p.pos);
      return;
    }
    const line = p.talked ? ['又係你？', 'You again?'] : pick(SMALL_TALK);
    p.talked = true;
    const hasTask = !this.task && !g.missions.active && (p.id % 3 === 0);
    g.dialog.show(who, `${line[0]}<br><small>${line[1]}</small>`, [
      { label: hasTask ? 'You look worried. Need help? 有咩幫到你？' : 'Need a hand with anything? 有冇嘢幫手？', act: () => hasTask ? this.offer(p) : g.dialog.say(who, `${pick(BRUSH_OFF)[0]}<br><small>${pick(BRUSH_OFF)[1]}</small>`, p.pos) },
      { label: 'Spare some change? 有冇散紙？', act: () => this.beg(p) },
      { label: 'Insult them 講粗口', act: () => this.insult(p) },
      { label: 'Bye 拜拜', act: () => {} },
    ], p.pos);
  }
  private beg(p: Ped) {
    const g = this.g;
    if (p.begged) { g.dialog.say(p.name, '頭先俾咗你喇！<br><small>I already gave you something. Go away.</small>', p.pos); return; }
    p.begged = true;
    if (p.tough && Math.random() < 0.5) { this.insult(p); return; }
    if (Math.random() < 0.4) { const n = 5 + Math.round(Math.random() * 25); g.money += n; g.audio.cash(); g.dialog.say(p.name, `拎去啦，唔好再跟住我。<br><small>Here, $${n}. Now stop following me.</small>`, p.pos); }
    else { const b = pick(BRUSH_OFF); g.dialog.say(p.name, `${b[0]}<br><small>${b[1]}</small>`, p.pos); }
  }
  private insult(p: Ped) {
    const g = this.g;
    if (p.tough) { const a = pick(ANGRY); g.dialog.say(p.name, `${a[0]}<br><small>${a[1]}</small>`, p.pos); p.hostile = 25; }
    else { const s = pick(SCARED); g.hud.toast(`${s[0]} <small>${s[1]}</small>`, 1.2); p.flee = 6; p.fleeFrom = g.c.player.position.clone(); g.audio.scream(); }
  }
  private provokeGang(p: Ped) {
    const g = this.g;
    g.hud.toast('打佢！ <small>Get him!</small>', 1.4);
    for (const q of g.crowd.peds) if (q.kind === 'gang' && !q.dead && q.pos.distanceTo(p.pos) < 25) q.hostile = 30;
  }
  /** a gang member was hit: the whole group joins in */
  gangHit(p: Ped) { if (p.kind === 'gang') this.provokeGang(p); }

  // --------------------------------------------------------------- side tasks
  private offer(p: Ped) {
    const g = this.g;
    const kinds: TaskKind[] = ['snatch', 'cat', 'envelope', 'debt', 'lift'];
    const kind = kinds[p.id % kinds.length];
    const pitch: Record<TaskKind, [string, string, number]> = {
      snatch: ['頭先有人搶咗我個袋！佢向嗰邊走咗！', 'Someone just snatched my bag! He ran that way! Get it back and I\'ll pay you.', 300],
      cat: ['我隻貓豆豆走失咗，佢好鍾意喺後巷匿埋。', 'My cat Dau Dau got out. She likes hiding in back lanes. Please bring her home.', 150],
      envelope: ['幫我送封信過去，好急，一分鐘內要到。', 'Can you run this envelope over for me? It has to get there in a minute.', 160],
      debt: ['嗰條友爭我錢唔還，你幫我教訓下佢。', 'That guy owes me money and won\'t pay. Go and have a word with him.', 260],
      lift: ['我趕住去醫院探阿媽，你有冇車送我去？', 'I need to get to my mum at the clinic, fast. Have you got a car?', 220],
    };
    const [tc, en, reward] = pitch[kind];
    g.dialog.show(p.name, `${tc}<br><small>${en}</small>`, [
      { label: `OK, I'll do it ($${reward}) 好，交俾我`, act: () => this.start(kind, p, reward) },
      { label: 'Not my problem. 唔關我事', act: () => {} },
    ], p.pos);
  }
  private nodeAround(from: THREE.Vector3, minD: number, maxD: number) {
    const ns = this.g.crowd.nodes.filter(n => { const d = n.p.distanceTo(from); return d > minD && d < maxD && n.e.some(e => !e.road); });
    return (ns.length ? ns[Math.floor(Math.random() * ns.length)].p : from).clone();
  }
  private start(kind: TaskKind, p: Ped, reward: number) {
    const g = this.g;
    p.pinned = true; p.goal = null; p.speed = 0; p.kind = 'npc';
    const marker = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 30, 16, 1, true), new THREE.MeshBasicMaterial({ color: 0x40c8ff, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide }));
    marker.visible = false; g.c.scene.add(marker);
    const t: Task = { kind, giver: p, reward, text: '', t: 0, limit: 0, carrying: false, marker };
    const pp = g.c.player.position;
    if (kind === 'snatch') {
      const th = g.crowd.spawnAt(this.nodeAround(pp, 18, 30), 'thief', true);
      if (th) { th.hp = 1; th.speed = th.base = 5.0; th.cash = 0; t.other = th; }   // runs along the footways
      t.text = 'Catch the <b>bag snatcher</b> (red dot) and knock him down.'; t.limit = 120;
    } else if (kind === 'cat') {
      const at = this.nodeAround(pp, 40, 90);
      const cat = new THREE.Group();
      const fur = new THREE.MeshStandardMaterial({ color: 0xe0a050, emissive: 0x402010 });
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.18, 0.4), fur); const h = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.15, 0.15), fur); h.position.set(0, 0.1, 0.24);
      cat.add(b, h);
      g.combat.dropItem(at, cat, 'Dau Dau the cat', () => { t.carrying = true; t.target = undefined; g.hud.toast('捉到豆豆！ <small>Got the cat</small>', 1.5); });
      t.target = at; t.text = 'Find <b>Dau Dau the cat</b> (blue marker), then bring her back.'; t.limit = 180;
    } else if (kind === 'envelope') {
      t.target = this.nodeAround(pp, 80, 150); t.carrying = true; t.limit = 70;
      t.text = 'Run the <b>envelope</b> to the blue marker.';
    } else if (kind === 'debt') {
      const d = g.crowd.spawnAt(this.nodeAround(pp, 30, 60), 'mark', true);
      if (d) { d.tough = true; d.hp = 3; d.cash = reward; t.other = d; }
      t.text = 'Find the man who owes money (red dot) and <b>knock him down</b>.'; t.limit = 150;
    } else if (kind === 'lift') {
      t.target = g.snapFoot(new THREE.Vector3(48, 0, 270)); t.limit = 150;
      t.text = 'Get a <b>car</b>, pick up your passenger, and drive to the <b>clinic</b>.';
    }
    this.task = t;
    g.hud.toast('街坊委託 <small>Favour accepted</small>', 1.4);
  }
  private updateTask(dt: number) {
    const g = this.g, t = this.task!;
    t.t += dt;
    const left = Math.max(0, Math.ceil(t.limit - t.t));
    if (t.giver.dead) return this.endTask(false, `${t.giver.name} is dead.`);
    if (t.t > t.limit) return this.endTask(false, 'Out of time.');
    const f = g.focus();
    if (t.kind === 'snatch' && t.other) {
      const th = t.other;
      if ((th.dead || th.down > 0) && !t.item) {
        const bag = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.22, 0.12), new THREE.MeshStandardMaterial({ color: 0xb03060, emissive: 0x401020 }));
        t.item = bag;
        g.combat.dropItem(th.pos, bag, 'Handbag', () => { t.carrying = true; g.hud.toast('拎返個袋 <small>Got the bag</small>', 1.4); });
        th.pinned = false;
      }
      if (th.pos.distanceTo(f) > 150 && !t.item) return this.endTask(false, 'The thief got away.');
    }
    if (t.kind === 'debt' && t.other && (t.other.dead || t.other.down > 0) && !t.done) {
      t.done = true; t.other.pinned = false;
      g.combat.dropCash(t.other.pos, t.other.cash, 'He paid up');
      t.other.cash = 0;
      return this.endTask(true, '');
    }
    if (t.kind === 'envelope' && t.target && f.distanceTo(t.target) < 3) { return this.endTask(true, ''); }
    if (t.kind === 'lift') {
      if (!t.carrying && g.playerCar && g.playerCar.position.distanceTo(t.giver.pos) < 6) { t.carrying = true; t.giver.pos.set(0, -50, 0); g.hud.toast('上車 <small>Passenger in</small>', 1.2); }
      if (t.carrying && t.target && g.playerCar && f.distanceTo(t.target) < 9) {
        t.giver.pos.copy(t.target).setY(0.2); return this.endTask(true, '');
      }
    }
    const tgt = t.kind === 'lift' && !t.carrying ? t.giver.pos : t.carrying && t.kind !== 'envelope' && t.kind !== 'lift' ? t.giver.pos : t.target ?? (t.other && !t.item ? t.other.pos : t.item ? t.item.position : null);
    t.marker.visible = !!tgt; if (tgt) t.marker.position.set(tgt.x, 15, tgt.z);
    const back = t.carrying && (t.kind === 'snatch' || t.kind === 'cat') ? ` Bring it back to <b>${t.giver.name}</b>.` : '';
    g.hud.side(`<b>街坊委託 FAVOUR</b>${back || t.text} ⏱ ${left}s`);
  }
  private reportBack() {
    const t = this.task; if (!t) return;
    if (t.carrying && (t.kind === 'snatch' || t.kind === 'cat')) this.endTask(true, '');
    else this.g.dialog.say(t.giver.name, `${t.kind === 'snatch' ? '我個袋呢？' : '搵到未呀？'}<br><small>${t.text.replace(/<[^>]+>/g, '')}</small>`, t.giver.pos);
  }
  private endTask(ok: boolean, why: string) {
    const g = this.g, t = this.task!;
    if (ok) {
      g.money += t.reward; g.audio.ding(); g.stats.favours++;
      g.hud.toast(`多謝晒！ THANK YOU<br><small>+$${t.reward}</small>`, 2.2);
    } else g.hud.toast(`委託失敗 <small>${why}</small>`, 2);
    t.giver.pinned = false; t.giver.kind = 'normal'; t.giver.speed = t.giver.base;
    if (t.other) t.other.pinned = false;
    g.c.scene.remove(t.marker);
    this.task = null;
    g.hud.side('');
  }
  blips() {
    const t = this.task; if (!t) return [];
    const out: { x: number; z: number; color: string; size?: number }[] = [{ x: t.giver.pos.x, z: t.giver.pos.z, color: '#40c8ff', size: 4 }];
    if (t.target && !t.carrying) out.push({ x: t.target.x, z: t.target.z, color: '#40c8ff', size: 5 });
    if (t.kind === 'envelope' && t.target) out.push({ x: t.target.x, z: t.target.z, color: '#40c8ff', size: 5 });
    if (t.other && !t.other.dead && t.other.down <= 0) out.push({ x: t.other.pos.x, z: t.other.pos.z, color: '#ff4040', size: 4.5 });
    return out;
  }

  // --------------------------------------------------------------- gangs on corners
  private updateGangs(dt: number) {
    const g = this.g, f = g.interiors.worldPos() ?? g.focus();
    for (const gang of this.gangs) {
      gang.members = gang.members.filter(m => m.alive);
      gang.cool -= dt;
      const d = gang.spot.distanceTo(f);
      if (d < 110 && d > 40 && gang.members.length === 0 && gang.cool <= 0) {
        for (let i = 0; i < 3; i++) {
          const m = g.crowd.spawnFree(gang.spot.clone().add(new THREE.Vector3(Math.cos(i * 2.1) * 1.4, 0, Math.sin(i * 2.1) * 1.4)), i * 2.1 + Math.PI, 'gang');
          if (m) gang.members.push(m);
        }
        gang.cool = 120;
      }
      if (d > 140) { for (const m of gang.members) if (m.hostile <= 0) g.crowd.remove(m); gang.members = []; }
      // they don't like guns pointed their way
      if (!g.playerCar && g.combat.hasGunOut && g.combat.aiming) for (const m of gang.members) if (!m.dead && m.pos.distanceTo(f) < 15) this.provokeGang(m);
    }
  }
}

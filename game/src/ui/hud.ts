import * as THREE from 'three';
import type { Game } from '../game/game';
import { QUALITY } from '../render/shared';
import { MISSIONS } from '../game/missions';

const $ = (id: string) => document.getElementById(id)!;

export interface Blip { x: number; z: number; color: string; size?: number; square?: boolean }

export class Hud {
  map: HTMLCanvasElement;
  mapCtx: CanvasRenderingContext2D;
  base: HTMLCanvasElement;
  blips: Blip[] = [];
  searchArea: { x: number; z: number; r: number } | null = null;
  private toastT = 0;
  private perfT = 0;
  fullMap = false;
  jobsOpen = false;
  private full!: HTMLCanvasElement;
  constructor(public g: Game) {
    this.map = $('minimap') as HTMLCanvasElement;
    this.mapCtx = this.map.getContext('2d')!;
    this.base = this.renderBase();
    $('play').onclick = () => this.showMenu(false);
    const qs = $('q') as HTMLSelectElement, tod = $('tod') as HTMLSelectElement, rain = $('rain') as HTMLSelectElement;
    qs.value = localStorage.getItem('nh-quality') || g.c.R.quality;
    tod.value = localStorage.getItem('nh-tod') || '22.5';
    rain.value = localStorage.getItem('nh-rain') || '1';
    qs.onchange = () => { localStorage.setItem('nh-quality', qs.value); g.applySettings(); };
    tod.onchange = () => { localStorage.setItem('nh-tod', tod.value); g.applySettings(); };
    rain.onchange = () => { localStorage.setItem('nh-rain', rain.value); g.applySettings(); };
    $('newgame').onclick = () => { localStorage.removeItem('nh-save'); location.reload(); };
    $('creditsBtn').onclick = () => { $('credits').classList.remove('hidden'); };
    $('creditsClose').onclick = () => $('credits').classList.add('hidden');
    $('creditsBody').innerHTML = CREDITS(g.c.meta.credits);
    let html = '';
    for (let i = 0; i < 5; i++) html += '<span></span>';
    $('alert').innerHTML = html;
    this.full = $('fullmap') as HTMLCanvasElement;
  }
  // ---- full-screen north-up map (M)
  toggleFullMap(on = !this.fullMap) {
    this.fullMap = on;
    this.full.classList.toggle('hidden', !on);
    if (on) this.toggleJobs(false);
  }
  // ---- job list (J)
  toggleJobs(on = !this.jobsOpen) {
    this.jobsOpen = on;
    $('jobs').classList.toggle('hidden', !on);
    if (on) { this.toggleFullMap(false); this.renderJobs(); }
  }
  private renderJobs() {
    const g = this.g, p = g.focus(), m = g.missions;
    const rows = MISSIONS.map(d => {
      const done = m.done.has(d.id), active = m.active?.def.id === d.id;
      const dist = Math.round(Math.hypot(d.giver.x - p.x, d.giver.z - p.z));
      const dx = d.giver.x - p.x, dz = d.giver.z - p.z;
      const dir = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(((Math.atan2(dx, -dz) * 180 / Math.PI + 360) % 360) / 45) % 8];
      const state = done ? '<span class="done">Done</span>' : active ? '<span class="act">In progress</span>' : `${dist} m ${dir}`;
      return `<li class="${done ? 'isdone' : ''}"><div><b>${d.tc}</b> ${d.en} <em>$${d.pay.toLocaleString()}</em></div><p>${d.brief}</p><small>${state}</small></li>`;
    }).join('');
    $('jobsList').innerHTML = rows;
  }
  private drawFull() {
    const cv = this.full, W = innerWidth, H = innerHeight, dpr = Math.min(2, devicePixelRatio);
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const ctx = cv.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = 'rgba(8,10,14,0.92)'; ctx.fillRect(0, 0, W, H);
    const pad = 40, s = Math.min((W - pad * 2) / this.base.width, (H - pad * 2 - 30) / this.base.height);
    const ox = W / 2, oz = H / 2 + 10;
    ctx.save(); ctx.translate(ox, oz); ctx.scale(s, s);
    ctx.drawImage(this.base, -this.base.width / 2, -this.base.height / 2);
    if (this.searchArea) { ctx.fillStyle = 'rgba(255,45,85,0.18)'; ctx.strokeStyle = 'rgba(255,80,110,0.8)'; ctx.lineWidth = 2 / s; ctx.beginPath(); ctx.arc(this.searchArea.x, this.searchArea.z, this.searchArea.r, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
    for (const b of this.blips) {
      ctx.fillStyle = b.color; const r = (b.size ?? 3.5) * 1.3 / s;
      ctx.beginPath(); if (b.square) ctx.rect(b.x - r, b.z - r, 2 * r, 2 * r); else ctx.arc(b.x, b.z, r, 0, Math.PI * 2); ctx.fill();
    }
    const p = this.g.focus(), h = this.g.playerHeading();
    ctx.translate(p.x, p.z); ctx.rotate(Math.PI - h); ctx.scale(1 / s, 1 / s);
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#000'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, -11); ctx.lineTo(8, 8); ctx.lineTo(0, 4); ctx.lineTo(-8, 8); ctx.closePath(); ctx.stroke(); ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#fff'; ctx.font = '700 15px system-ui'; ctx.textAlign = 'left';
    ctx.fillText('旺角 MONG KOK   ▲ N', pad, 30);
    ctx.font = '13px system-ui'; ctx.fillStyle = 'rgba(255,255,255,.75)';
    let lx = pad + 200;
    for (const [sym, col, txt] of [['■', '#ff3e8a', 'jobs'], ['●', '#ffd23f', 'target'], ['●', '#ff3040', 'police'], ['', '', 'M or Esc to close']] as const) {
      if (sym) { ctx.fillStyle = col; ctx.fillText(sym, lx, 30); lx += 14; }
      ctx.fillStyle = 'rgba(255,255,255,.75)'; ctx.fillText(txt, lx, 30); lx += ctx.measureText(txt).width + 18;
    }
  }
  showMenu(on: boolean) {
    this.g.paused = on;
    $('menu').classList.toggle('hidden', !on);
    $('hud').classList.toggle('hidden', on);
    if (on) document.exitPointerLock?.();
    else this.g.c.input.locked || (this.g.c.R.canvas.requestPointerLock?.());
  }
  toast(t: string, secs = 2.5) { $('toast').innerHTML = t; this.toastT = secs; }
  hasPrompt() { return !!$('prompt').textContent; }
  prompt(t: string) { const el = $('prompt'); if (el.textContent !== t) el.textContent = t; }
  mission(html: string) { const el = $('mission'); if (el.innerHTML !== html) el.innerHTML = html; }
  setAlert(level: number, searching: boolean) {
    const spans = $('alert').children;
    for (let i = 0; i < 5; i++) spans[i].classList.toggle('on', i < level);
    $('alert').classList.toggle('flash', level > 0 && !searching);
  }
  setMoney(v: number) { $('money').textContent = '$' + Math.round(v).toLocaleString(); }
  setHealth(v: number) { ($('health').firstElementChild as HTMLElement).style.width = Math.max(0, v) + '%'; }
  setWeapon(w: { tc: string; en: string; melee: boolean }, ammo: number | null, aiming: boolean) {
    const h = `<b>${w.tc}</b>${w.en}${ammo !== null ? ` · ${ammo}` : ''}`;
    const el = $('weapon'); if (el.innerHTML !== h) el.innerHTML = h;
    $('crosshair').classList.toggle('hidden', !aiming);
  }
  side(html: string) { const el = $('side'); if (el.innerHTML !== html) el.innerHTML = html; }
  hurt() { const el = $('hurt'); el.classList.add('on'); clearTimeout(this.hurtTimer); this.hurtTimer = setTimeout(() => el.classList.remove('on'), 90); }
  private hurtTimer = 0 as unknown as ReturnType<typeof setTimeout>;
  setSpeed(kmh: number | null) { $('speedo').innerHTML = kmh === null ? '' : `${Math.round(kmh)} <small>km/h</small>`; }
  setStreet(tc: string, en: string) { const h = tc || en ? `${tc}<small>${en}</small>` : ''; const el = $('street'); if (el.innerHTML !== h) el.innerHTML = h; }
  update(dt: number) {
    if (this.toastT > 0) { this.toastT -= dt; if (this.toastT <= 0) $('toast').innerHTML = ''; }
    this.drawMap();
    if (this.fullMap) this.drawFull();
    if (this.jobsOpen && Math.floor(this.g.t * 2) !== Math.floor((this.g.t - dt) * 2)) this.renderJobs();
  }
  private renderBase() {
    // 1 px = 1 m district map (buildings, sidewalks, roads) used by the minimap
    const meta = this.g.c.meta;
    const W = meta.half[0] * 2 + 200, H = meta.half[1] * 2 + 200;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d')!;
    x.fillStyle = '#2b2f38'; x.fillRect(0, 0, W, H);
    const ox = W / 2, oz = H / 2;
    for (const ch of this.g.c.city.chunks.values()) {
      x.fillStyle = '#5a5f6a';
      for (const r of ch.data?.sw ?? []) { x.beginPath(); r.outer.forEach((p, i) => i ? x.lineTo(p[0] + ox, p[1] + oz) : x.moveTo(p[0] + ox, p[1] + oz)); x.fill(); }
      x.fillStyle = '#11141a';
      for (const b of ch.data?.b ?? []) { x.beginPath(); b.p.forEach((p, i) => i ? x.lineTo(p[0] + ox, p[1] + oz) : x.moveTo(p[0] + ox, p[1] + oz)); x.fill(); }
    }
    return c;
  }
  private drawMap() {
    const ctx = this.mapCtx, W = this.map.width;
    const p = this.g.focus();
    const yaw = this.g.c.cam.yaw;
    const scale = 1.1;
    ctx.save();
    ctx.clearRect(0, 0, W, W);
    ctx.beginPath(); ctx.roundRect(0, 0, W, W, 12); ctx.clip();
    ctx.translate(W / 2, W / 2);
    // camera looks along -(sin yaw, cos yaw); rotating by yaw puts that direction at the top
    ctx.rotate(yaw);
    ctx.scale(scale, scale);
    ctx.drawImage(this.base, -p.x - this.base.width / 2, -p.z - this.base.height / 2);
    if (this.searchArea) {
      ctx.fillStyle = 'rgba(255,45,85,0.18)'; ctx.strokeStyle = 'rgba(255,80,110,0.8)'; ctx.lineWidth = 2 / scale;
      ctx.beginPath(); ctx.arc(this.searchArea.x - p.x, this.searchArea.z - p.z, this.searchArea.r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    for (const b of this.blips) {
      ctx.fillStyle = b.color; const s = (b.size ?? 3.5) / scale;
      let dx = b.x - p.x, dz = b.z - p.z;
      const lim = W / 2 / scale - 6 / scale, d = Math.hypot(dx, dz);
      if (d > lim) { dx *= lim / d; dz *= lim / d; }
      ctx.beginPath(); if (b.square) ctx.rect(dx - s, dz - s, 2 * s, 2 * s); else ctx.arc(dx, dz, s, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
    // player arrow (map rotates with the camera, so the arrow shows the character's facing relative to it)
    ctx.save(); ctx.translate(W / 2, W / 2); ctx.rotate(-(this.g.playerHeading() - yaw + Math.PI));
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(6, 6); ctx.lineTo(0, 3); ctx.lineTo(-6, 6); ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.font = '700 11px system-ui';
    const nx = Math.sin(yaw), nz = -Math.cos(yaw);
    ctx.fillText('N', W / 2 + nx * (W / 2 - 12) - 4, W / 2 + nz * (W / 2 - 12) + 4);
  }
  perf() {
    this.perfT += 1;
    if (this.perfT % 30 !== 0) return;
    const info = this.g.c.R.renderer.info;
    const now = performance.now();
    const fps = this._last ? (30 * 1000) / (now - this._last) : 0;
    this._last = now;
    this.g.perfStats = { fps, calls: info.render.calls, tris: info.render.triangles, geos: info.memory.geometries, tex: info.memory.textures };
    if (this.g.showPerf) $('perf').textContent = `${fps.toFixed(0)} fps  ${QUALITY[this.g.c.R.quality].pixelRatio}x\n${info.render.calls} calls  ${(info.render.triangles / 1000).toFixed(0)}k tris\n${info.memory.geometries} geo  ${info.memory.textures} tex`;
    else $('perf').textContent = '';
  }
  private _last = 0;
}

const CREDITS = (data: string[]) => `
<p><b>Neon Harbour</b> is an original game. All characters, missions, shop names, vehicle makes and brands are invented.</p>
<h3>Map data</h3><ul>${data.map(d => `<li>${d}</li>`).join('')}
<li>Road rules (no-stopping kerbs, bus lanes, pedestrian zones): Transport Department, HKSAR Government (DATA.GOV.HK), via the open hk-traffic-sign-map project.</li></ul>
<p>Contains data from the Lands Department and the Transport Department, HKSAR Government. Use of this data is subject to the DATA.GOV.HK and CSDI Portal terms. Map data © OpenStreetMap contributors, available under the Open Database Licence.</p>
<h3>Software &amp; assets</h3><ul>
<li>three.js (MIT), Rapier physics (Apache-2.0), Vite (MIT)</li>
<li>Noto Sans TC font, subset (SIL Open Font License 1.1)</li>
<li>All textures, signs, vehicles, people and sounds are generated procedurally by the game (no third-party art).</li></ul>
<p>The optional Google photorealistic view (separate page) uses Google Photorealistic 3D Tiles via Cesium ion, with their attribution shown there.</p>`;
export { THREE };

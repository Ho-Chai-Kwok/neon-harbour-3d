import * as THREE from 'three';
import { rng } from '../core/data';

// All text art is generated at load time with canvas + the subset Noto Sans TC font (OFL).
// Shop names are invented: random pairs of auspicious prefixes and shop types.

export const PREFIX = ['金滿', '新興', '大華', '永利', '富記', '祥興', '美華', '好運', '星光', '龍門', '鴻發', '德記', '寶華', '合成', '利源', '萬豐', '金都', '喜臨', '泰昌', '嘉年',
  '明珠', '恒昇', '福來', '旺記', '天寶', '東興', '雅麗', '信和', '華洋', '聯興', '海天', '百利', '安泰', '長城', '彩虹', '正記', '金冠', '一品', '老友'];
export const TYPES: { tc: string; en: string; kind: 'food' | 'shop' | 'pharm' | 'gold' | 'phone' | 'other'; col: string }[] = [
  { tc: '茶餐廳', en: 'CAFE', kind: 'food', col: '#ff3b3b' }, { tc: '大藥房', en: 'PHARMACY', kind: 'pharm', col: '#39ff8a' },
  { tc: '手機專門店', en: 'MOBILE', kind: 'phone', col: '#39d0ff' }, { tc: '金行', en: 'GOLDSMITH', kind: 'gold', col: '#ffd23f' },
  { tc: '眼鏡公司', en: 'OPTICAL', kind: 'shop', col: '#ff8a3c' }, { tc: '找換店', en: 'MONEY EXCHANGE', kind: 'other', col: '#ffd23f' },
  { tc: '涼茶舖', en: 'HERBAL TEA', kind: 'food', col: '#ff5f3c' }, { tc: '粥麵店', en: 'CONGEE & NOODLE', kind: 'food', col: '#ffef5a' },
  { tc: '時裝', en: 'FASHION', kind: 'shop', col: '#ff4fd8' }, { tc: '電器行', en: 'ELECTRICAL', kind: 'shop', col: '#5affd2' },
  { tc: '地產', en: 'PROPERTY', kind: 'other', col: '#ffffff' }, { tc: '燒臘飯店', en: 'BBQ RICE', kind: 'food', col: '#ff7a2a' },
  { tc: '海味', en: 'DRIED SEAFOOD', kind: 'shop', col: '#ffcf5a' }, { tc: '跌打', en: 'BONESETTER', kind: 'other', col: '#ff3b6b' },
  { tc: '酒樓', en: 'RESTAURANT', kind: 'food', col: '#ff2a2a' }, { tc: '補習社', en: 'TUTORIAL', kind: 'other', col: '#7ab8ff' },
  { tc: '波鞋', en: 'SNEAKERS', kind: 'shop', col: '#ffffff' }, { tc: '甜品', en: 'DESSERT', kind: 'food', col: '#ff8ad8' },
  { tc: '電腦', en: 'COMPUTER', kind: 'phone', col: '#4adfff' }, { tc: '雀館', en: 'MAHJONG', kind: 'other', col: '#3cff6a' },
];
export const STANDALONE = ['押', '當', '茶', '藥', '金', '食', '酒', '麵'];

export interface AtlasCell { u0: number; v0: number; u1: number; v1: number }
export class Atlas {
  canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; tex!: THREE.CanvasTexture;
  cells: AtlasCell[] = [];
  constructor(public w: number, public h: number, public cw: number, public ch: number) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = w; this.canvas.height = h;
    this.ctx = this.canvas.getContext('2d')!;
  }
  draw(fn: (ctx: CanvasRenderingContext2D, w: number, h: number, i: number) => void) {
    const cols = Math.floor(this.w / this.cw), rows = Math.floor(this.h / this.ch);
    const i = this.cells.length;
    if (i >= cols * rows) return this.cells[i % (cols * rows)];
    const x = (i % cols) * this.cw, y = Math.floor(i / cols) * this.ch;
    this.ctx.save(); this.ctx.translate(x, y);
    this.ctx.beginPath(); this.ctx.rect(0, 0, this.cw, this.ch); this.ctx.clip();
    fn(this.ctx, this.cw, this.ch, i);
    this.ctx.restore();
    const c = { u0: x / this.w, v0: 1 - (y + this.ch) / this.h, u1: (x + this.cw) / this.w, v1: 1 - y / this.h };
    this.cells.push(c);
    return c;
  }
  finish(aniso = 8) {
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = aniso;
    this.tex.generateMipmaps = true;
    this.tex.minFilter = THREE.LinearMipmapLinearFilter;
    return this.tex;
  }
}

const F = (px: number, w = 900) => `${w} ${px}px NHTC, "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif`;

function fitText(ctx: CanvasRenderingContext2D, text: string, maxW: number, px: number, w = 900) {
  let s = px;
  ctx.font = F(s, w);
  while (ctx.measureText(text).width > maxW && s > 8) { s -= 2; ctx.font = F(s, w); }
  return s;
}

export interface SignSet { horiz: Atlas; vert: Atlas; names: { tc: string; en: string; col: string; kind: string }[] }

// Horizontal shop signs (above shopfronts) and vertical hanging signs (projecting over the street).
export function buildSignAtlases(): SignSet {
  const r = rng(2026);
  const names: SignSet['names'] = [];
  const horiz = new Atlas(2048, 2048, 512, 128);
  const vert = new Atlas(2048, 2048, 128, 512);
  for (let i = 0; i < 64; i++) {
    const t = TYPES[Math.floor(r() * TYPES.length)];
    const tc = PREFIX[Math.floor(r() * PREFIX.length)] + t.tc;
    names.push({ tc, en: t.en, col: t.col, kind: t.kind });
    const style = Math.floor(r() * 3);
    horiz.draw((ctx, w, h) => {
      const bg = ['#140a08', '#f4efe2', '#9a0f12', '#0d1d3a', '#202020'][Math.floor(r() * 5)];
      ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
      const light = bg === '#f4efe2';
      ctx.strokeStyle = t.col; ctx.lineWidth = 5; ctx.strokeRect(5, 5, w - 10, h - 10);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const s = fitText(ctx, tc, w - 40, 76);
      ctx.shadowColor = t.col; ctx.shadowBlur = light ? 0 : 14;
      ctx.fillStyle = light ? '#b3121a' : (style === 1 ? '#ffffff' : t.col);
      ctx.fillText(tc, w / 2, h * 0.43);
      ctx.shadowBlur = 0;
      ctx.font = F(Math.min(24, s * 0.35), 700);
      ctx.fillStyle = light ? '#222' : '#ffffffcc';
      ctx.fillText(t.en, w / 2, h * 0.84);
    });
    vert.draw((ctx, w, h) => {
      const neon = r() < 0.55;
      ctx.fillStyle = neon ? '#07060a' : ['#d8cdb6', '#b0121a', '#103a7a', '#0e5a2a'][Math.floor(r() * 4)];
      ctx.fillRect(0, 0, w, h);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const chars = [...tc].slice(0, 5);
      const step = (h - 30) / chars.length;
      const s = Math.min(w - 22, step * 0.86);
      ctx.font = F(s);
      if (neon) {
        ctx.strokeStyle = t.col; ctx.lineWidth = 4; ctx.shadowColor = t.col; ctx.shadowBlur = 16;
        ctx.strokeRect(8, 8, w - 16, h - 16);
        ctx.fillStyle = '#fff';
        chars.forEach((c, k) => { ctx.fillText(c, w / 2, 15 + step * (k + 0.5)); });
        ctx.shadowBlur = 10; ctx.fillStyle = t.col; ctx.globalAlpha = 0.6;
        chars.forEach((c, k) => { ctx.fillText(c, w / 2, 15 + step * (k + 0.5)); });
        ctx.globalAlpha = 1;
      } else {
        const light = ctx.fillStyle === '#d8cdb6';
        ctx.fillStyle = light ? '#b3121a' : '#fff6d8';
        chars.forEach((c, k) => { ctx.fillText(c, w / 2, 15 + step * (k + 0.5)); });
      }
    });
  }
  // a few iconic single-character signs (pawnshop bat-and-coin sign style is generic 押)
  for (const ch of STANDALONE) {
    vert.draw((ctx, w, h) => {
      ctx.fillStyle = '#0a0608'; ctx.fillRect(0, 0, w, h);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = F(w * 0.8);
      ctx.shadowColor = '#ff2d55'; ctx.shadowBlur = 18; ctx.fillStyle = '#ff6a8a';
      ctx.fillText(ch, w / 2, h / 2);
      ctx.strokeStyle = '#ff2d55'; ctx.lineWidth = 5; ctx.strokeRect(10, h / 2 - w / 2, w - 20, w - 20);
    });
  }
  horiz.finish(); vert.finish();
  return { horiz, vert, names };
}

// Shopfront textures: interiors (lit), roller shutters, stairwell doors, market stall goods.
export function buildShopAtlas() {
  const a = new Atlas(2048, 1024, 256, 256);
  const r = rng(99);
  const shelfCols = ['#e94', '#3ae', '#e33', '#fd4', '#5c6', '#c5e', '#fff', '#f8a'];
  // 0..15 interiors
  for (let i = 0; i < 16; i++) a.draw((ctx, w, h) => {
    const warm = r() < 0.5;
    ctx.fillStyle = warm ? '#fff1cf' : '#e9f6ff'; ctx.fillRect(0, 0, w, h);
    // ceiling fluorescent tubes
    ctx.fillStyle = '#ffffff'; for (let k = 0; k < 3; k++) ctx.fillRect(20 + k * 80, 8, 50, 6);
    // back shelves with goods
    for (let y = 40; y < h - 60; y += 34) {
      ctx.fillStyle = '#8a7a6a'; ctx.fillRect(6, y + 26, w - 12, 4);
      for (let x = 8; x < w - 14; x += 10 + r() * 14) { ctx.fillStyle = shelfCols[Math.floor(r() * shelfCols.length)]; ctx.fillRect(x, y + 6 + r() * 6, 7 + r() * 7, 20 - r() * 8); }
    }
    // counter + silhouettes
    ctx.fillStyle = warm ? '#7a5a3a' : '#5a6a7a'; ctx.fillRect(0, h - 64, w, 64);
    for (let k = 0; k < 2; k++) { if (r() < 0.6) { const x = 30 + r() * (w - 60); ctx.fillStyle = '#2a2a30'; ctx.beginPath(); ctx.arc(x, h - 110, 13, 0, 7); ctx.fill(); ctx.fillRect(x - 17, h - 98, 34, 50); } }
    // price posters on glass
    for (let k = 0; k < 3; k++) { ctx.fillStyle = ['#ffef3a', '#ff3a3a', '#ffffff'][k]; ctx.globalAlpha = 0.85; ctx.fillRect(10 + r() * (w - 70), h - 160 + r() * 60, 40, 50); ctx.globalAlpha = 1; }
    ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(0, 0, 4, h); ctx.fillRect(w - 4, 0, 4, h);
  });
  // 16..19 roller shutters
  for (let i = 0; i < 4; i++) a.draw((ctx, w, h) => {
    const base = ['#8d9294', '#6f7a80', '#9a8f82', '#5a6a5f'][i];
    ctx.fillStyle = base; ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 7) { ctx.fillStyle = 'rgba(0,0,0,0.28)'; ctx.fillRect(0, y, w, 2); ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fillRect(0, y + 3, w, 1); }
    ctx.fillStyle = 'rgba(60,40,20,0.35)'; for (let k = 0; k < 30; k++) ctx.fillRect(r() * w, h * 0.6 + r() * h * 0.4, 2 + r() * 6, 2 + r() * 10);
    ctx.fillStyle = '#333'; ctx.fillRect(w / 2 - 14, h - 20, 28, 10);
    if (i === 1) { ctx.font = F(26, 700); ctx.fillStyle = '#c11'; ctx.textAlign = 'center'; ctx.fillText('旺鋪招租', w / 2, h * 0.35); ctx.font = F(14, 700); ctx.fillText('SHOP TO LET', w / 2, h * 0.35 + 22); }
  });
  // 20..23 stairwell entrances (tong lau "唐樓" stairs with letterboxes)
  for (let i = 0; i < 4; i++) a.draw((ctx, w, h) => {
    ctx.fillStyle = '#3d3a36'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#b8c8b0'; ctx.fillRect(40, 30, w - 80, h - 30);
    // stairs
    for (let k = 0; k < 9; k++) { ctx.fillStyle = k % 2 ? '#7d8a78' : '#93a08e'; ctx.fillRect(40, h - 26 * k - 26, w - 80, 26); }
    ctx.fillStyle = '#fff'; ctx.fillRect(w / 2 - 30, 36, 60, 6);
    ctx.fillStyle = '#7a1'; for (let k = 0; k < 8; k++) ctx.fillRect(46 + (k % 4) * 22, 70 + Math.floor(k / 4) * 20, 18, 14); // letterboxes
    ctx.fillStyle = '#1a1a1a'; ctx.fillRect(34, 24, 8, h); ctx.fillRect(w - 42, 24, 8, h); // gate
    for (let x = 44; x < w - 44; x += 12) { ctx.fillStyle = 'rgba(30,30,30,0.55)'; ctx.fillRect(x, 30, 3, h); }
  });
  // 24..27 market stall goods / fruit stands
  for (let i = 0; i < 4; i++) a.draw((ctx, w, h) => {
    ctx.fillStyle = '#2a2520'; ctx.fillRect(0, 0, w, h);
    // hanging goods: bags, toys, phone cases in racks
    for (let y = 40; y < h - 20; y += 18) for (let x = 2; x < w; x += 7) {
      ctx.fillStyle = ['#ff7a1a', '#ffd21a', '#4ab83a', '#e02a2a', '#eee', '#a35ad8', '#3a8ae0', '#222'][Math.floor(r() * 8)];
      ctx.fillRect(x, y + r() * 3, 5, 12 + r() * 4);
    }
    ctx.fillStyle = 'rgba(0,0,0,0.35)'; for (let y = 38; y < h; y += 18) ctx.fillRect(0, y, w, 2);
    ctx.fillStyle = '#ffef3a'; for (let k = 0; k < 4; k++) { ctx.fillRect(10 + k * 60, 10, 46, 22); ctx.fillStyle = '#c00'; ctx.font = F(14, 900); ctx.fillText('$' + (5 + Math.floor(r() * 40)), 14 + k * 60, 27); ctx.fillStyle = '#ffef3a'; }
  });
  a.finish();
  return a;
}

// Road text markings and street furniture plates.
export function buildMiscAtlas(streets: { en: string; tc: string }[]) {
  const a = new Atlas(2048, 2048, 512, 128);
  const roadText = (tc: string, en: string) => a.draw((ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#f4f4ee'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    fitText(ctx, tc, w * 0.45, 92); ctx.fillText(tc, w * 0.25, h / 2);
    fitText(ctx, en, w * 0.48, 70, 800); ctx.fillText(en, w * 0.74, h / 2);
  });
  const cells = {
    lookRight: roadText('望右', 'LOOK RIGHT'), lookLeft: roadText('望左', 'LOOK LEFT'),
    bus: roadText('巴士綫', 'BUS LANE'), slow: roadText('慢', 'SLOW'), keep: roadText('不准停車', 'NO STOPPING'),
    streets: new Map<string, AtlasCell>(),
    stop: a.draw((ctx, w, h) => { ctx.fillStyle = '#d42a2a'; ctx.fillRect(0, 0, w, h); ctx.fillStyle = '#fff'; ctx.font = F(52); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('巴士站  BUS STOP', w / 2, h / 2); }),
    mtr: a.draw((ctx, w, h) => { ctx.fillStyle = '#b7202e'; ctx.fillRect(0, 0, w, h); ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = F(56); ctx.fillText('港鐵  旺角站', w * 0.36, h / 2); ctx.font = F(40, 800); ctx.fillText('MTR', w * 0.83, h / 2); }),
    minibus: a.draw((ctx, w, h) => { ctx.fillStyle = '#1f8a3a'; ctx.fillRect(0, 0, w, h); ctx.fillStyle = '#fff'; ctx.font = F(48); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('專線小巴  MINIBUS', w / 2, h / 2); }),
  };
  for (const s of streets) {
    if (cells.streets.has(s.en)) continue;
    cells.streets.set(s.en, a.draw((ctx, w, h) => {
      ctx.fillStyle = '#f7f7f2'; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#111'; ctx.lineWidth = 6; ctx.strokeRect(6, 6, w - 12, h - 12);
      ctx.fillStyle = '#111'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      fitText(ctx, s.tc, w - 40, 56); ctx.fillText(s.tc, w / 2, h * 0.36);
      fitText(ctx, s.en, w - 40, 34, 700); ctx.fillText(s.en, w / 2, h * 0.76);
    }));
  }
  a.finish();
  return { atlas: a, cells };
}

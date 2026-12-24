// Data produced by scripts/build_district.py. Local frame: metres, X east, Z south, Y up.
export type V2 = [number, number];

export interface Building {
  id: number;
  k: 'tower' | 'tonglau' | 'podium' | 'open';
  y: number; // base height above street level
  h: number; // height of the block
  s: number; // seed
  p: V2[]; // footprint (outer ring, no closing point)
  n: string; // Chinese name (may be empty)
  ne: string;
}
export interface Ring { outer: V2[]; holes: V2[][] }
export interface Chunk { b: Building[]; c: { y: number; h: number; p: V2[] }[]; sw: Ring[] }
export interface Crossing { k: 'zebra' | 'signal' | 'caution'; a: V2; b: V2 }
export interface Meta {
  origin_hk1980: V2; half: V2; chunk: number; ground_mpd: number; chunks: string[];
  crossings: Crossing[]; stops: { p: V2; n: string; ne: string }[];
  labels: { en: string; tc: string; p: V2; d: V2 }[]; bridges: V2[][]; buildings: number; credits: string[];
  nsr: V2[][]; buslanes: V2[][];
  /** chunk grid origin and playable bounds [minx, minz, maxx, maxz]; edge segments [ax, az, bx, bz, coast]; harbour polygons */
  min?: V2; bounds?: [number, number, number, number]; edge?: number[][]; water?: V2[][]; playable?: V2[];
}
export interface RoadWay { cls: string; lanes: number; oneway: boolean; name: string; tc: string; nodes: string[]; isolated?: boolean }
export interface Roads { nodes: Record<string, V2>; ways: RoadWay[]; signals: V2[] }

declare const __DATA_VERSION__: string;
const base = './data/';
const ver = typeof __DATA_VERSION__ !== 'undefined' ? __DATA_VERSION__ : 'dev';
async function j<T>(p: string): Promise<T> {
  const r = await fetch(`${base}${p}?v=${ver}`);
  if (!r.ok) throw new Error(`Failed to load ${p}: ${r.status}`);
  return r.json() as Promise<T>;
}
export const loadMeta = () => j<Meta>('meta.json');
export const loadChunk = (k: string) => j<Chunk>(`chunks/${k}.json`);
export const loadRoads = () => j<Roads>('roads.json');
export const loadFootways = () => j<V2[][]>('footways.json');
export const loadSkyline = () => j<{ h: number; p: V2[]; c?: string; far?: number }[]>('skyline.json');

// Small seeded RNG used everywhere so the city looks the same on every visit.
export function rng(seed: number) {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}
export const hash2 = (x: number, y: number) => {
  const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return h - Math.floor(h);
};

// Point-in-polygon (even-odd)
export function inPoly(x: number, z: number, p: V2[]) {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, zi] = p[i], [xj, zj] = p[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}
export function signedArea(p: V2[]) {
  let a = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += (p[j][0] - p[i][0]) * (p[j][1] + p[i][1]);
  return a / 2;
}

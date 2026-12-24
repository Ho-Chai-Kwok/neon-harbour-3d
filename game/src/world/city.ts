import * as THREE from 'three';
import { loadChunk, type Chunk, type Meta } from '../core/data';
import type { Physics } from '../core/physics';
import { buildBuildingGeometry, facadeMaterial } from './buildings';
import type { Building } from '../core/data';
import { buildSidewalkGeometry, pavementMaterial } from './ground';

export interface ChunkView {
  key: string; cx: number; cz: number; data?: Chunk; loading?: boolean;
  group?: THREE.Group; lod: number; detail?: THREE.Object3D;
  sidewalkGeo?: THREE.BufferGeometry;
}

export type DetailBuilder = (c: ChunkView) => THREE.Object3D | null;

// Streams 100 m chunks around the camera: load JSON, build meshes, add colliders, swap LODs, dispose.
export class City {
  chunks = new Map<string, ChunkView>();
  root = new THREE.Group();
  pave = pavementMaterial();
  viewDist = 380;
  detailDist = 170;
  detailBuilder: DetailBuilder | null = null;
  loadedCount = 0;
  /** called when a chunk's data arrives (minimap paints it) */
  onData: ((c: ChunkView) => void) | null = null;
  private loading = 0;
  /** far LOD: simplified district buildings, merged per 300 m tile, only for chunks not drawn in detail */
  private far = new Map<string, { items: Building[]; mesh?: THREE.Mesh; sig: string; keys: string[] }>();
  private farT = 0;
  constructor(public meta: Meta, public phys: Physics, farItems: { h: number; p: [number, number][]; c?: string }[] = []) {
    const C = meta.chunk;
    const [mx, mz] = meta.min ?? [-meta.half[0], -meta.half[1]];
    for (const k of meta.chunks) {
      const [i, j] = k.split('_').map(Number);
      this.chunks.set(k, { key: k, cx: mx + (i + 0.5) * C, cz: mz + (j + 0.5) * C, lod: -1 });
    }
    farItems.forEach((b, n) => {
      if (!b.c) return;
      const [i, j] = b.c.split('_').map(Number);
      const tk = `${Math.floor(i / 3)}_${Math.floor(j / 3)}`;
      let t = this.far.get(tk); if (!t) { t = { items: [], sig: '', keys: [] }; this.far.set(tk, t); }
      t.items.push({ id: n, k: b.h > 45 ? 'tower' : 'tonglau', y: 0, h: b.h, s: n * 7 + 3, p: b.p, n: b.c, ne: '' });
      if (!t.keys.includes(b.c)) t.keys.push(b.c);
    });
  }
  /** Load only the blocks around the start; the rest stream in as the player moves. */
  async loadAround(center: THREE.Vector3, radius: number, onProgress?: (f: number) => void) {
    const list = [...this.chunks.values()].filter(c => Math.hypot(c.cx - center.x, c.cz - center.z) < radius);
    let done = 0;
    await Promise.all(list.map(async c => {
      c.data = await loadChunk(c.key); this.onData?.(c);
      done++; onProgress?.(done / list.length);
    }));
  }
  private request(c: ChunkView) {
    if (c.data || c.loading || this.loading >= 6) return;
    c.loading = true; this.loading++;
    loadChunk(c.key).then(d => { c.data = d; this.onData?.(c); }).catch(() => {}).finally(() => { c.loading = false; this.loading--; });
  }
  get loadedChunks() { let n = 0; for (const c of this.chunks.values()) if (c.data) n++; return n; }
  update(cam: THREE.Vector3) {
    // nearest missing blocks first
    const missing = [...this.chunks.values()].filter(c => !c.data && !c.loading && Math.hypot(c.cx - cam.x, c.cz - cam.z) < this.viewDist + 160)
      .sort((a, b) => Math.hypot(a.cx - cam.x, a.cz - cam.z) - Math.hypot(b.cx - cam.x, b.cz - cam.z));
    for (const c of missing.slice(0, 6)) this.request(c);
    this.farT -= 1;
    if (this.farT <= 0) { this.farT = 15; this.updateFar(); }
    for (const c of this.chunks.values()) {
      if (!c.data) continue;
      const d = Math.hypot(c.cx - cam.x, c.cz - cam.z) - 50;
      const want = d > this.viewDist ? -1 : d > 230 ? 2 : d > 110 ? 1 : 0;
      if (!this.phys.world) continue;
      // physics stays loaded once a chunk has been near the player
      if (d < 160) this.ensurePhysics(c);
      if (want !== c.lod) this.setLod(c, want);
      if (c.group) {
        const wantDetail = d < this.detailDist;
        if (wantDetail && !c.detail && this.detailBuilder) {
          const det = this.detailBuilder(c);
          if (det) { c.detail = det; c.group.add(det); }
        } else if (!wantDetail && c.detail) {
          c.group.remove(c.detail); disposeTree(c.detail); c.detail = undefined;
        }
      }
    }
  }
  private updateFar() {
    for (const t of this.far.values()) {
      const keys = t.keys.filter(k => (this.chunks.get(k)?.lod ?? -1) < 0);
      const sig = keys.join(',');
      if (sig === t.sig) continue;
      t.sig = sig;
      if (t.mesh) { this.root.remove(t.mesh); t.mesh.geometry.dispose(); t.mesh = undefined; }
      const set = new Set(keys);
      const items = t.items.filter(b => set.has(b.n));
      if (!items.length) continue;
      t.mesh = new THREE.Mesh(buildBuildingGeometry(items, 2), facadeMaterial());
      t.mesh.name = 'far'; this.root.add(t.mesh);
    }
  }
  private ensurePhysics(c: ChunkView) {
    if (!c.data) return;
    if (!c.sidewalkGeo) c.sidewalkGeo = buildSidewalkGeometry(c.data.sw);
    this.phys.addChunk(c.key, c.data.c, c.sidewalkGeo);
  }
  private setLod(c: ChunkView, lod: number) {
    if (c.group) {
      this.root.remove(c.group);
      c.group.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh && m.geometry !== c.sidewalkGeo) m.geometry.dispose(); });
      if (c.detail) { disposeTree(c.detail); c.detail = undefined; }
      c.group = undefined;
    }
    c.lod = lod;
    if (lod < 0 || !c.data) return;
    const g = new THREE.Group();
    g.name = 'chunk_' + c.key;
    const bgeo = buildBuildingGeometry(c.data.b, lod as 0 | 1 | 2);
    const bm = new THREE.Mesh(bgeo, facadeMaterial());
    bm.castShadow = lod === 0; bm.receiveShadow = true;
    g.add(bm);
    if (lod <= 1) {
      if (!c.sidewalkGeo) c.sidewalkGeo = buildSidewalkGeometry(c.data.sw);
      const sw = new THREE.Mesh(c.sidewalkGeo, this.pave);
      sw.receiveShadow = true;
      g.add(sw);
    }
    g.updateMatrixWorld(true);
    this.root.add(g);
    c.group = g;
  }
}

export function disposeTree(o: THREE.Object3D) {
  o.traverse(x => {
    const m = x as THREE.Mesh;
    if (m.isMesh || (x as THREE.InstancedMesh).isInstancedMesh) {
      if (!(m.geometry as THREE.BufferGeometry & { userData: { shared?: boolean } }).userData?.shared) m.geometry.dispose();
    }
  });
}

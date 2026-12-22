import * as THREE from 'three';
import { loadChunk, type Chunk, type Meta } from '../core/data';
import type { Physics } from '../core/physics';
import { buildBuildingGeometry, facadeMaterial } from './buildings';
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
  constructor(public meta: Meta, public phys: Physics) {
    const C = meta.chunk;
    for (const k of meta.chunks) {
      const [i, j] = k.split('_').map(Number);
      this.chunks.set(k, { key: k, cx: -meta.half[0] + (i + 0.5) * C, cz: -meta.half[1] + (j + 0.5) * C, lod: -1 });
    }
  }
  async loadAllData(onProgress?: (f: number) => void) {
    // Data for the whole district is ~1 MB, so we fetch it up front (in parallel) and stream the GPU/physics side.
    const list = [...this.chunks.values()];
    let done = 0;
    await Promise.all(list.map(async c => {
      c.data = await loadChunk(c.key);
      done++; onProgress?.(done / list.length);
    }));
  }
  update(cam: THREE.Vector3) {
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

import * as THREE from 'three';

// Splits big merged street meshes (markings, lamps, railings, stops...) into square tiles so that
// distant ones can be hidden. Without this, a city-wide mesh is always drawn in full.
export class Tiles {
  list: { obj: THREE.Object3D; x: number; z: number }[] = [];
  constructor(public scene: THREE.Scene, public size = 150) {}
  private key(x: number, z: number) { return `${Math.floor(x / this.size)},${Math.floor(z / this.size)}`; }
  private centre(k: string) { const [i, j] = k.split(',').map(Number); return [(i + 0.5) * this.size, (j + 0.5) * this.size]; }

  add(...objs: THREE.Object3D[]) {
    for (const o of objs) {
      if ((o as THREE.InstancedMesh).isInstancedMesh) this.splitInstanced(o as THREE.InstancedMesh);
      else if ((o as THREE.Mesh).isMesh) this.splitQuads(o as THREE.Mesh);
      else { this.scene.add(o); }
    }
  }
  /** GeoBuilder meshes are all quads: 4 consecutive vertices, 6 indices each */
  private splitQuads(m: THREE.Mesh) {
    const g = m.geometry as THREE.BufferGeometry;
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    const idx = g.getIndex();
    if (!idx || idx.count !== pos.count * 1.5) { this.scene.add(m); this.list.push({ obj: m, x: 0, z: 0 }); return; }
    const names = Object.keys(g.attributes);
    const buckets = new Map<string, number[]>();
    for (let q = 0; q < pos.count / 4; q++) {
      const v = q * 4;
      const x = (pos.getX(v) + pos.getX(v + 2)) / 2, z = (pos.getZ(v) + pos.getZ(v + 2)) / 2;
      const k = this.key(x, z); let b = buckets.get(k); if (!b) { b = []; buckets.set(k, b); } b.push(q);
    }
    for (const [k, quads] of buckets) {
      const ng = new THREE.BufferGeometry();
      for (const n of names) {
        const a = g.getAttribute(n) as THREE.BufferAttribute, sz = a.itemSize;
        const arr = new Float32Array(quads.length * 4 * sz);
        quads.forEach((q, i) => arr.set((a.array as Float32Array).subarray(q * 4 * sz, q * 4 * sz + 4 * sz), i * 4 * sz));
        ng.setAttribute(n, new THREE.BufferAttribute(arr, sz));
      }
      const ix: number[] = [];
      for (let i = 0; i < quads.length; i++) { const v = i * 4; ix.push(v, v + 1, v + 2, v, v + 2, v + 3); }
      ng.setIndex(ix); ng.computeBoundingSphere();
      const nm = new THREE.Mesh(ng, m.material); nm.castShadow = m.castShadow; nm.receiveShadow = m.receiveShadow; nm.name = m.name;
      this.scene.add(nm);
      const [cx, cz] = this.centre(k);
      this.list.push({ obj: nm, x: cx, z: cz });
    }
    g.dispose();
  }
  private splitInstanced(im: THREE.InstancedMesh) {
    const M = new THREE.Matrix4(), c = new THREE.Color();
    const buckets = new Map<string, number[]>();
    for (let i = 0; i < im.count; i++) {
      im.getMatrixAt(i, M);
      const k = this.key(M.elements[12], M.elements[14]); let b = buckets.get(k); if (!b) { b = []; buckets.set(k, b); } b.push(i);
    }
    for (const [k, ids] of buckets) {
      const n = new THREE.InstancedMesh(im.geometry, im.material, ids.length);
      ids.forEach((id, j) => { im.getMatrixAt(id, M); n.setMatrixAt(j, M); if (im.instanceColor) { im.getColorAt(id, c); n.setColorAt(j, c); } });
      n.castShadow = im.castShadow; n.receiveShadow = im.receiveShadow; n.name = im.name;
      n.computeBoundingSphere();
      this.scene.add(n);
      const [cx, cz] = this.centre(k);
      this.list.push({ obj: n, x: cx, z: cz });
    }
  }
  /** hide tiles beyond `dist` from the camera */
  update(cam: THREE.Vector3, dist: number) {
    const r = dist + this.size * 0.71;
    for (const t of this.list) t.obj.visible = (t.x === 0 && t.z === 0) || Math.hypot(t.x - cam.x, t.z - cam.z) < r;
  }
}

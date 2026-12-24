import * as THREE from 'three';
import type { Meta, V2 } from '../core/data';
import type { Physics } from '../core/physics';
import { GeoBuilder } from './geo';
import { inPoly } from '../core/data';
import type { Tiles } from './tiles';

// The edge of the playable map: the harbour (water, a sea wall with railings) and solid walls on land,
// plus a far shore (generic island towers come from skyline.json) and hills behind it.
export class MapEdge {
  water: THREE.Mesh | null = null;
  private waterTex: THREE.CanvasTexture | null = null;
  private segs: { a: V2; b: V2; n: V2; coast: boolean }[] = [];
  constructor(public scene: THREE.Scene, public meta: Meta, phys: Physics, tiles: Tiles) {
    const play = meta.playable;
    if (!meta.edge || !play) return;
    // walls (and outward normals) for every boundary segment
    for (const e of meta.edge) {
      const a: V2 = [e[0], e[1]], b: V2 = [e[2], e[3]];
      const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz); if (L < 0.3) continue;
      let n: V2 = [dz / L, -dx / L];
      const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
      if (inPoly(mx + n[0] * 2, mz + n[1] * 2, play)) n = [-n[0], -n[1]];
      this.segs.push({ a, b, n, coast: !!e[4] });
      phys.addBox({ x: mx + n[0] * 0.8, y: 4, z: mz + n[1] * 0.8 }, L / 2 + 0.4, 5, 0.5, Math.atan2(-dz, dx));
    }
    // sea wall railing along the coast
    const gb = new GeoBuilder();
    const rail = new THREE.Color(0.75, 0.77, 0.8), post = new THREE.Color(0.5, 0.52, 0.55), wall = new THREE.Color(0.42, 0.42, 0.4);
    for (const s of this.segs) {
      if (!s.coast) continue;
      const dx = s.b[0] - s.a[0], dz = s.b[1] - s.a[1], L = Math.hypot(dx, dz);
      const ux = new THREE.Vector3(dx / L, 0, dz / L);
      const mid = new THREE.Vector3((s.a[0] + s.b[0]) / 2 - s.n[0] * 0.3, 0, (s.a[1] + s.b[1]) / 2 - s.n[1] * 0.3);
      gb.box(mid, ux, L + 0.1, 0.35, 0.5, wall);                               // kerb of the sea wall
      gb.box(mid.clone().setY(1.05), ux, L + 0.1, 0.06, 0.08, rail);           // top rail
      gb.box(mid.clone().setY(0.6), ux, L + 0.1, 0.04, 0.05, rail);
      for (let t = 0; t < L; t += 2.5) gb.box(new THREE.Vector3(s.a[0] + ux.x * t - s.n[0] * 0.3, 0.35, s.a[1] + ux.z * t - s.n[1] * 0.3), ux, 0.07, 0.75, 0.07, post);
    }
    if (!gb.empty) {
      const m = new THREE.Mesh(gb.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.5 }));
      m.castShadow = true; m.receiveShadow = true; m.name = 'seawall';
      tiles.add(m);
    }
    // the harbour
    const W = meta.water ?? [];
    if (W.length) {
      const geos: THREE.BufferGeometry[] = [];
      for (const poly of W) {
        const sh = new THREE.Shape(poly.map(p => new THREE.Vector2(p[0], -p[1])));
        geos.push(new THREE.ShapeGeometry(sh).rotateX(-Math.PI / 2));
      }
      // open water beyond the data out to the island shore
      const [x0, , x1, z1] = meta.bounds ?? [-500, 0, 800, 3000];
      geos.push(new THREE.PlaneGeometry(x1 - x0 + 6000, 1300).rotateX(-Math.PI / 2).translate((x0 + x1) / 2, 0, z1 + 1100));
      const merged = mergeGeos(geos);
      this.waterTex = waveTexture();
      this.waterTex.repeat.set(1 / 70, 1 / 70);
      const mat = new THREE.MeshStandardMaterial({ color: 0x08182a, roughness: 0.32, metalness: 0.0, envMapIntensity: 0.55, normalMap: this.waterTex, normalScale: new THREE.Vector2(0.12, 0.12), polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      // world-space UVs so the waves tile evenly
      const pos = merged.getAttribute('position'), uv = new Float32Array(pos.count * 2);
      for (let i = 0; i < pos.count; i++) { uv[i * 2] = pos.getX(i); uv[i * 2 + 1] = pos.getZ(i); }
      merged.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      this.water = new THREE.Mesh(merged, mat);
      this.water.position.y = 0.04; this.water.receiveShadow = true; this.water.name = 'harbour';
      scene.add(this.water);
      // hills behind the far shore (generic, low-poly)
      scene.add(hills((x0 + x1) / 2, z1 + 1800));
    }
  }
  /** distance to the nearest land (non-coast) edge, for the HUD warning */
  nearLandEdge(p: THREE.Vector3) {
    let best = 1e9;
    for (const s of this.segs) {
      if (s.coast) continue;
      const dx = s.b[0] - s.a[0], dz = s.b[1] - s.a[1], L2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((p.x - s.a[0]) * dx + (p.z - s.a[1]) * dz) / L2));
      best = Math.min(best, Math.hypot(s.a[0] + dx * t - p.x, s.a[1] + dz * t - p.z));
    }
    return best;
  }
  update(t: number) {
    if (this.waterTex) this.waterTex.offset.set(t * 0.004, t * 0.0025);
  }
}

function mergeGeos(gs: THREE.BufferGeometry[]) {
  let n = 0, ni = 0;
  for (const g of gs) { n += g.getAttribute('position').count; ni += g.getIndex() ? g.getIndex()!.count : g.getAttribute('position').count; }
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), idx: number[] = [];
  let o = 0;
  for (const g of gs) {
    const p = g.getAttribute('position'), q = g.getAttribute('normal');
    pos.set(p.array as Float32Array, o * 3); nor.set(q.array as Float32Array, o * 3);
    const ix = g.getIndex();
    if (ix) for (let i = 0; i < ix.count; i++) idx.push(ix.getX(i) + o); else for (let i = 0; i < p.count; i++) idx.push(i + o);
    o += p.count;
  }
  void ni;
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setIndex(idx); out.computeBoundingSphere();
  return out;
}
function waveTexture() {
  const S = 128, c = document.createElement('canvas'); c.width = c.height = S;
  const x = c.getContext('2d')!, img = x.createImageData(S, S);
  // sum of a few sine waves -> height; normal from its gradient (tileable)
  const h = (i: number, j: number) => {
    const u = (i / S) * Math.PI * 2, v = (j / S) * Math.PI * 2;
    return Math.sin(u * 3 + v) * 0.5 + Math.sin(u * 5 - v * 4) * 0.3 + Math.sin(v * 7 + u * 2) * 0.2 + Math.sin(u * 11 + v * 9) * 0.1;
  };
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const dx = h(i + 1, j) - h(i - 1, j), dz = h(i, j + 1) - h(i, j - 1);
    const nx = -dx * 2, nz = -dz * 2, ny = 1, l = Math.hypot(nx, ny, nz);
    const k = (j * S + i) * 4;
    img.data[k] = (nx / l * 0.5 + 0.5) * 255; img.data[k + 1] = (nz / l * 0.5 + 0.5) * 255; img.data[k + 2] = (ny / l * 0.5 + 0.5) * 255; img.data[k + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
function hills(cx: number, z: number) {
  const g = new THREE.PlaneGeometry(9000, 1600, 90, 16).rotateX(-Math.PI / 2);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), zz = p.getZ(i);
    const ridge = Math.exp(-(((zz + 100) / 520) ** 2));
    const h = ridge * (380 + 170 * Math.sin(x / 700) + 90 * Math.sin(x / 260 + 1.3) + 40 * Math.sin(x / 90)) * (0.55 + 0.45 * Math.exp(-(((x - 400) / 2600) ** 2)));
    p.setY(i, Math.max(0, h));
  }
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x14201a, roughness: 1 }));
  m.position.set(cx, -2, z);
  m.name = 'hills';
  return m;
}

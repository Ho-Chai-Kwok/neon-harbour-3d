import * as THREE from 'three';
import { Tiles } from './tiles';
import type { Building, Meta, Roads, V2 } from '../core/data';
import { inPoly, rng, signedArea } from '../core/data';
import { shared } from '../render/shared';
import { buildMiscAtlas, buildShopAtlas, buildSignAtlases, type Atlas, type AtlasCell, type SignSet } from './atlases';
import { GeoBuilder, stripAlong } from './geo';
import { bayWidth, floorH, GF } from './buildings';
import { KERB } from './ground';
import type { City, ChunkView } from './city';
import { Signals, type SigCrossing } from '../game/signals';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const WHITE = new THREE.Color(0.92, 0.92, 0.88), YELLOW = new THREE.Color(0.95, 0.75, 0.12);

export class StreetLevel {
  signs!: SignSet; shop!: Atlas; misc!: ReturnType<typeof buildMiscAtlas>;
  signMat!: THREE.MeshStandardMaterial; shopMat!: THREE.MeshStandardMaterial; shutterMat!: THREE.MeshStandardMaterial;
  frameMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 });
  markMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  textMat!: THREE.MeshStandardMaterial; plateMat!: THREE.MeshStandardMaterial; mtrMat?: THREE.MeshStandardMaterial;
  signals: Signals;
  lampPos: THREE.Vector3[] = [];
  lights: THREE.PointLight[] = [];
  private sigHeads: { mesh: THREE.InstancedMesh; items: { c: SigCrossing; type: 'veh' | 'ped'; slot: number }[] } | null = null;
  private mainRoads: [V2, V2][] = [];
  private shared = {
    ac: new THREE.BoxGeometry(0.78, 0.48, 0.5), pole: new THREE.CylinderGeometry(0.03, 0.03, 1, 5),
    cloth: new THREE.PlaneGeometry(0.5, 0.75), bamboo: new THREE.CylinderGeometry(0.035, 0.035, 1, 5),
  };
  tiles: Tiles;
  private lampT = 0;
  constructor(public scene: THREE.Scene, public meta: Meta, public roads: Roads, public city: City) {
    this.tiles = new Tiles(scene, 150);
    this.signals = new Signals(meta.crossings);
    for (const g of Object.values(this.shared)) g.userData.shared = true;
    for (const w of roads.ways) if (w.cls === 'primary' || w.cls === 'secondary') {
      for (let i = 0; i < w.nodes.length - 1; i++) this.mainRoads.push([roads.nodes[w.nodes[i]], roads.nodes[w.nodes[i + 1]]]);
    }
  }
  async init(progress: (f: number, t: string) => void) {
    progress(0.05, 'Painting shop signs (Traditional Chinese)…');
    await new Promise(r => setTimeout(r, 0));
    this.signs = buildSignAtlases();
    this.shop = buildShopAtlas();
    this.misc = buildMiscAtlas(this.meta.labels);
    this.signMat = new THREE.MeshStandardMaterial({ map: this.signs.horiz.tex, emissiveMap: this.signs.horiz.tex, emissive: 0xffffff, emissiveIntensity: 2, roughness: 0.4, side: THREE.DoubleSide });
    this.shopMat = new THREE.MeshStandardMaterial({ map: this.shop.tex, emissiveMap: this.shop.tex, emissive: 0xffffff, emissiveIntensity: 1.1, roughness: 0.15, metalness: 0.1 });
    this.shutterMat = new THREE.MeshStandardMaterial({ map: this.shop.tex, roughness: 0.55, metalness: 0.5 });
    this.textMat = new THREE.MeshStandardMaterial({ map: this.misc.atlas.tex, transparent: true, alphaTest: 0.3, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, depthWrite: false });
    this.plateMat = new THREE.MeshStandardMaterial({ map: this.misc.atlas.tex, roughness: 0.5, side: THREE.DoubleSide });
    progress(0.3, 'Road markings, crossings and yellow boxes…');
    await new Promise(r => setTimeout(r, 0));
    this.buildMarkings();
    progress(0.6, 'Street lamps, railings, signals and stops…');
    await new Promise(r => setTimeout(r, 0));
    this.buildFurniture();
    this.buildBridges();
    progress(1, 'Opening the shutters…');
  }

  // ---------------------------------------------------------------- markings
  private buildMarkings() {
    const gb = new GeoBuilder();
    const text = new GeoBuilder();
    const R = this.roads;
    const Y = 0.012;
    for (const w of R.ways) {
      const pts = w.nodes.map(n => R.nodes[n]).filter(Boolean) as [number, number][];
      if (pts.length < 2) continue;
      if (w.cls === 'derived') { stripAlong(gb, pts, 0.1, 0, Y, WHITE, 2.5, 5); continue; }
      const n = Math.max(1, w.lanes);
      const W = n * 3.2;
      if (w.oneway) {
        for (let k = 1; k < n; k++) stripAlong(gb, pts, 0.12, -W / 2 + k * 3.2, Y, WHITE, 4.5, 7.5);
      } else {
        if (w.cls === 'primary' || w.cls === 'secondary') { stripAlong(gb, pts, 0.1, 0.12, Y, WHITE); stripAlong(gb, pts, 0.1, -0.12, Y, WHITE); }
        else stripAlong(gb, pts, 0.12, 0, Y, WHITE, 4.5, 7.5);
        const per = Math.floor(n / 2);
        for (let k = 1; k < per; k++) { stripAlong(gb, pts, 0.12, k * 3.2, Y, WHITE, 4.5, 7.5); stripAlong(gb, pts, 0.12, -k * 3.2, Y, WHITE, 4.5, 7.5); }
      }
    }
    // no-stopping restrictions along kerbs: double yellow lines (Transport Department data)
    for (const l of this.meta.nsr) { stripAlong(gb, l as [number, number][], 0.1, 0.1, Y + 0.001, YELLOW); stripAlong(gb, l as [number, number][], 0.1, -0.1, Y + 0.001, YELLOW); }
    // bus lanes: wide line + bilingual text
    for (const l of this.meta.buslanes) {
      stripAlong(gb, l as [number, number][], 0.3, 0, Y, WHITE);
      this.textAlong(text, l, this.misc.cells.bus, 60, 1.6, 6.4);
    }
    // crossings
    for (const c of this.meta.crossings) {
      const dx = c.b[0] - c.a[0], dz = c.b[1] - c.a[1], L = Math.hypot(dx, dz);
      if (L < 2) continue;
      const tx = dx / L, tz = dz / L, nx = tz, nz = -tx;
      if (c.k === 'zebra') {
        for (let s = 0.6; s < L - 0.3; s += 1.2) {
          const cx = c.a[0] + tx * s, cz = c.a[1] + tz * s;
          gb.quad(V(cx - nx * 1.6 - tx * 0.3, Y, cz - nz * 1.6 - tz * 0.3), V(cx - nx * 1.6 + tx * 0.3, Y, cz - nz * 1.6 + tz * 0.3),
            V(cx + nx * 1.6 + tx * 0.3, Y, cz + nz * 1.6 + tz * 0.3), V(cx + nx * 1.6 - tx * 0.3, Y, cz + nz * 1.6 - tz * 0.3), [0, 0, 1, 1], WHITE);
        }
      } else {
        // two lines of studs (signalised) / dashed lines (cautionary)
        for (const side of [-1.5, 1.5]) stripAlong(gb, [c.a as [number, number], c.b as [number, number]], 0.15, side, Y, WHITE, c.k === 'signal' ? 0.3 : 0.6, c.k === 'signal' ? 0.3 : 0.6);
        // stop lines for traffic before signalised crossings
        if (c.k === 'signal') for (const side of [-2.6, 2.6]) stripAlong(gb, [c.a as [number, number], c.b as [number, number]], 0.3, side, Y, WHITE);
      }
      // LOOK RIGHT / 望右 at both kerbs (traffic drives on the left)
      for (const [px, pz, sgn] of [[c.a[0], c.a[1], 1], [c.b[0], c.b[1], -1]] as [number, number, number][]) {
        const ox = px + tx * sgn * 1.0, oz = pz + tz * sgn * 1.0;
        const cell = this.misc.cells.lookRight;
        // text runs along the kerb (n), its "up" points into the road (t*sgn)
        const ux = nx * sgn, uz = nz * sgn;
        const hw = 1.5, hh = 0.38, fx = tx * sgn, fz = tz * sgn;
        text.quad(V(ox - ux * hw, Y + 0.002, oz - uz * hw), V(ox + ux * hw, Y + 0.002, oz + uz * hw),
          V(ox + ux * hw + fx * hh * 2, Y + 0.002, oz + uz * hw + fz * hh * 2), V(ox - ux * hw + fx * hh * 2, Y + 0.002, oz - uz * hw + fz * hh * 2), [cell.u0, cell.v0, cell.u1, cell.v1]);
      }
    }
    // yellow box junctions at real intersections (3+ signalised crossings)
    for (const J of this.signals.junctions) {
      if (J.crossings.length < 3) continue;
      let ext = 1e9;
      for (const c of J.crossings) ext = Math.min(ext, Math.hypot(c.mid[0] - J.center[0], c.mid[1] - J.center[1]));
      const s = THREE.MathUtils.clamp(ext * 0.75, 5, 14);
      const a = J.axis, cx = J.center[0], cz = J.center[1];
      const ax = Math.cos(a), az = Math.sin(a), bx = -az, bz = ax;
      const P = (u: number, v: number): [number, number] => [cx + ax * u * s + bx * v * s, cz + az * u * s + bz * v * s];
      const border: [number, number][] = [P(-1, -1), P(1, -1), P(1, 1), P(-1, 1), P(-1, -1)];
      stripAlong(gb, border, 0.2, 0, Y + 0.002, YELLOW);
      for (let k = -1.6; k <= 1.6; k += 0.4) {
        const l1: [number, number][] = [], l2: [number, number][] = [];
        for (const t of [-1, 1]) {
          const u = t, v = k - t; if (Math.abs(v) <= 1) l1.push(P(u, v));
        }
        // diagonal hatching clipped to the box
        const seg = clipDiag(k, 1), seg2 = clipDiag(k, -1);
        if (seg) stripAlong(gb, [P(seg[0], seg[1]), P(seg[2], seg[3])], 0.15, 0, Y + 0.002, YELLOW);
        if (seg2) stripAlong(gb, [P(seg2[0], seg2[1]), P(seg2[2], seg2[3])], 0.15, 0, Y + 0.002, YELLOW);
        void l1; void l2;
      }
    }
    const m = new THREE.Mesh(gb.build(), this.markMat); m.receiveShadow = true; m.name = 'markings';
    const t = new THREE.Mesh(text.build(), this.textMat); t.name = 'road-text';
    this.tiles.add(m, t);
  }
  private textAlong(gb: GeoBuilder, line: V2[], cell: AtlasCell, every: number, w: number, len: number) {
    let acc = every / 2;
    for (let i = 0; i < line.length - 1; i++) {
      const [ax, az] = line[i], [bx, bz] = line[i + 1];
      const L = Math.hypot(bx - ax, bz - az); if (L < 0.1) continue;
      const tx = (bx - ax) / L, tz = (bz - az) / L, nx = tz, nz = -tx;
      while (acc < L) {
        const ox = ax + tx * acc - nx * 1.5, oz = az + tz * acc - nz * 1.5;
        gb.quad(V(ox - nx * w / 2, 0.015, oz - nz * w / 2), V(ox + nx * w / 2, 0.015, oz + nz * w / 2),
          V(ox + nx * w / 2 + tx * len, 0.015, oz + nz * w / 2 + tz * len), V(ox - nx * w / 2 + tx * len, 0.015, oz - nz * w / 2 + tz * len), [cell.u0, cell.v0, cell.u1, cell.v1]);
        acc += every;
      }
      acc -= L;
    }
  }

  // ---------------------------------------------------------------- furniture
  private buildFurniture() {
    const r = rng(77);
    const crossEnds: V2[] = [];
    for (const c of this.meta.crossings) crossEnds.push(c.a, c.b);
    const nearCross = (x: number, z: number, d: number) => crossEnds.some(p => Math.hypot(p[0] - x, p[1] - z) < d);
    const stops = this.meta.stops.map(s => s.p);
    const nearStop = (x: number, z: number, d: number) => stops.some(p => Math.hypot(p[0] - x, p[1] - z) < d);
    const lamps: { p: THREE.Vector3; dir: number }[] = [];
    const rails: { p: THREE.Vector3; dir: number }[] = [];
    const bins: THREE.Vector3[] = [];
    for (const ch of this.city.chunks.values()) {
      for (const ring of ch.data?.sw ?? []) {
        const o = ring.outer; if (o.length < 3) continue;
        const ccw = signedArea(o) > 0;
        let acc = r() * 20;
        let lastRail = -10;
        for (let i = 0; i < o.length; i++) {
          const a = o[i], b = o[(i + 1) % o.length];
          const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.5) continue;
          const tx = (b[0] - a[0]) / L, tz = (b[1] - a[1]) / L;
          let nx = tz, nz = -tx; if (!ccw) { nx = -nx; nz = -nz; } // outward = toward the road
          const nSteps = Math.max(1, Math.ceil(L / 2));
          for (let si = 0; si < nSteps; si++) {
            const s = si * (L / nSteps), step = L / nSteps;
            const px = a[0] + tx * (s + step / 2), pz = a[1] + tz * (s + step / 2);
            acc += step;
            if (acc > 27 && !nearCross(px, pz, 5)) {
              const P = V(px - nx * 0.45, KERB, pz - nz * 0.45);
              if (!lamps.some(l => l.p.distanceToSquared(P) < 196)) { lamps.push({ p: P, dir: Math.atan2(nx, nz) }); acc = 0; if (r() < 0.3) bins.push(V(px - nx * 0.6 + tx * 1.5, KERB, pz - nz * 0.6 + tz * 1.5)); }
            }
            if (step > 1.5 && this.nearMain(px, pz, 11) && !nearCross(px, pz, 4.5) && !nearStop(px, pz, 9) && s + (i * 1000) - lastRail >= 0) {
              rails.push({ p: V(px - nx * 0.3, KERB, pz - nz * 0.3), dir: Math.atan2(tx, tz) });
            }
          }
          lastRail = 0;
        }
      }
    }
    this.lampPos = lamps.map(l => l.p);
    // street lamp: grey pole, long arm over the road, warm LED head
    const pole = new THREE.CylinderGeometry(0.07, 0.11, 9, 6).translate(0, 4.5, 0);
    const arm = new THREE.BoxGeometry(0.08, 0.08, 2.2).translate(0, 8.8, 1.1);
    const head = new THREE.BoxGeometry(0.35, 0.12, 0.7).translate(0, 8.7, 2.1);
    const glow = new THREE.PlaneGeometry(0.3, 0.6).rotateX(Math.PI / 2).translate(0, 8.63, 2.1);
    const grey = new THREE.MeshStandardMaterial({ color: 0x7b8084, roughness: 0.5, metalness: 0.6 });
    const glowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 3.2, 2.2) });
    const inst = (g: THREE.BufferGeometry, m: THREE.Material, list: { p: THREE.Vector3; dir: number }[], shadow = false) => {
      const im = new THREE.InstancedMesh(g, m, list.length);
      const M = new THREE.Matrix4(), q = new THREE.Quaternion();
      list.forEach((l, i) => { q.setFromAxisAngle(V(0, 1, 0), l.dir); M.compose(l.p, q, V(1, 1, 1)); im.setMatrixAt(i, M); });
      im.castShadow = shadow; im.computeBoundingSphere();
      this.tiles.add(im);
      return im;
    };
    inst(pole, grey, lamps, true); inst(arm, grey, lamps); inst(head, grey, lamps);
    const g = inst(glow, glowMat, lamps); g.name = 'lampGlow';
    // pedestrian railings (HK roadside barrier: grey posts + rails), 2 m modules
    const rail = new THREE.BufferGeometry();
    {
      const gb = new GeoBuilder(); const c = new THREE.Color(0.62, 0.64, 0.66);
      gb.box(V(0, 0, -0.95), V(0, 0, 1), 0.05, 1.05, 0.05, c); gb.box(V(0, 0, 0.95), V(0, 0, 1), 0.05, 1.05, 0.05, c);
      gb.box(V(0, 1.0, 0), V(0, 0, 1), 2, 0.05, 0.04, c); gb.box(V(0, 0.5, 0), V(0, 0, 1), 2, 0.04, 0.03, c);
      for (let z = -0.8; z <= 0.8; z += 0.2) gb.box(V(0, 0.15, z), V(0, 0, 1), 0.02, 0.85, 0.02, c);
      rail.copy(gb.build());
    }
    inst(rail, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.7 }), rails);
    // litter bins (orange body, dark lid)
    const bin = new THREE.CylinderGeometry(0.25, 0.22, 0.9, 10).translate(0, 0.45, 0);
    inst(bin, new THREE.MeshStandardMaterial({ color: 0xd9771c, roughness: 0.6 }), bins.map(p => ({ p, dir: 0 })));
    // signals
    this.buildSignals(grey);
    // bus stops, minibus stops, street name plates
    this.buildStopsAndPlates(grey, r);
    // a pool of real lights that hop to the lamps nearest the camera
    for (let i = 0; i < 6; i++) { const L = new THREE.PointLight(0xffd7a0, 0, 26, 1.6); this.lights.push(L); this.scene.add(L); }
  }
  private nearMain(x: number, z: number, d: number) {
    for (const [a, b] of this.mainRoads) {
      const dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / L2));
      if (Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z) < d) return true;
    }
    return false;
  }
  private buildSignals(grey: THREE.Material) {
    const poles: { p: THREE.Vector3; dir: number }[] = [];
    const heads: { p: THREE.Vector3; dir: number }[] = [];
    const items: { c: SigCrossing; type: 'veh' | 'ped'; slot: number }[] = [];
    for (const c of this.signals.crossings) {
      const tx = c.dir[0], tz = c.dir[1], nx = tz, nz = -tx;
      for (const [end, sgn] of [[c.a, 1], [c.b, -1]] as [V2, number][]) {
        const px = end[0] - tx * sgn * 0.6 + nx * 2.2, pz = end[1] - tz * sgn * 0.6 + nz * 2.2;
        poles.push({ p: V(px, KERB, pz), dir: 0 });
        // vehicle heads facing both traffic directions, pedestrian head facing across the road
        for (const fd of [Math.atan2(nx, nz), Math.atan2(-nx, -nz)]) {
          for (let k = 0; k < 3; k++) { heads.push({ p: V(px, 3.1 - k * 0.32, pz), dir: fd }); items.push({ c, type: 'veh', slot: k }); }
        }
        const pd = Math.atan2(tx * sgn, tz * sgn);
        for (let k = 0; k < 2; k++) { heads.push({ p: V(px, 2.3 - k * 0.34, pz), dir: pd }); items.push({ c, type: 'ped', slot: k }); }
      }
    }
    const pole = new THREE.CylinderGeometry(0.07, 0.07, 3.6, 6).translate(0, 1.8, 0);
    const pm = new THREE.InstancedMesh(pole, grey, poles.length);
    const M = new THREE.Matrix4();
    poles.forEach((p, i) => { M.makeTranslation(p.p.x, p.p.y, p.p.z); pm.setMatrixAt(i, M); });
    pm.computeBoundingSphere(); this.tiles.add(pm);
    const housing = new THREE.BoxGeometry(0.34, 1.0, 0.25).translate(0, -0.35, 0.14);
    const hm = new THREE.InstancedMesh(housing, new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.6 }), heads.length / 3 + 1);
    let hi = 0;
    const q = new THREE.Quaternion();
    heads.forEach((h, i) => {
      if (items[i].type === 'veh' && items[i].slot === 0) { q.setFromAxisAngle(V(0, 1, 0), h.dir); M.compose(V(h.p.x, h.p.y, h.p.z), q, V(1, 1, 1)); hm.setMatrixAt(hi++, M); }
    });
    hm.count = hi; hm.computeBoundingSphere(); this.tiles.add(hm);
    const lamp = new THREE.CircleGeometry(0.11, 10).translate(0, 0, 0.28);
    const lm = new THREE.InstancedMesh(lamp, new THREE.MeshBasicMaterial({ color: 0xffffff }), heads.length);
    heads.forEach((h, i) => { q.setFromAxisAngle(V(0, 1, 0), h.dir); M.compose(h.p, q, V(1, 1, 1)); lm.setMatrixAt(i, M); lm.setColorAt(i, new THREE.Color(0.1, 0.1, 0.1)); });
    lm.computeBoundingSphere(); this.scene.add(lm);
    this.sigHeads = { mesh: lm, items };
  }
  private buildStopsAndPlates(grey: THREE.Material, r: () => number) {
    const gb = new GeoBuilder(), plates = new GeoBuilder();
    const glass = new THREE.Color(0.55, 0.65, 0.7), steel = new THREE.Color(0.55, 0.57, 0.6), roof = new THREE.Color(0.25, 0.3, 0.35);
    this.meta.stops.forEach((s, i) => {
      // orient along the nearest road
      let best = 1e9, dir = 0, side = 1;
      for (const w of this.roads.ways) for (let k = 0; k < w.nodes.length - 1; k++) {
        const a = this.roads.nodes[w.nodes[k]], b = this.roads.nodes[w.nodes[k + 1]]; if (!a || !b) continue;
        const dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((s.p[0] - a[0]) * dx + (s.p[1] - a[1]) * dz) / L2));
        const qx = a[0] + dx * t, qz = a[1] + dz * t, d = Math.hypot(qx - s.p[0], qz - s.p[1]);
        if (d < best) { best = d; dir = Math.atan2(dz, dx); side = ((s.p[0] - qx) * -dz + (s.p[1] - qz) * dx) >= 0 ? 1 : -1; }
      }
      const tx = Math.cos(dir), tz = Math.sin(dir), nx = -tz * side, nz = tx * side; // n points away from the road
      const o = V(s.p[0] + nx * 1.6, KERB, s.p[1] + nz * 1.6);
      const ux = V(tx, 0, tz);
      // posts, roof, back glass, bench, flag sign
      for (const e of [-2.8, 2.8]) gb.box(o.clone().addScaledVector(ux, e).addScaledVector(V(nx, 0, nz), 0.6), ux, 0.08, 2.6, 0.08, steel);
      gb.box(o.clone().add(V(0, 2.6, 0)), ux, 6.2, 0.1, 1.9, roof);
      gb.box(o.clone().addScaledVector(V(nx, 0, nz), 0.75), ux, 5.6, 2.2, 0.04, glass);
      gb.box(o.clone().addScaledVector(V(nx, 0, nz), 0.4), ux, 3, 0.45, 0.4, steel);
      const sp = o.clone().addScaledVector(ux, 3.5).addScaledVector(V(nx, 0, nz), -0.9);
      gb.box(sp, ux, 0.08, 3.2, 0.08, steel);
      const cell = i % 3 === 2 ? this.misc.cells.minibus : this.misc.cells.stop;
      this.plate(plates, sp.clone().add(V(0, 2.6, 0)), dir, 1.4, 0.35, cell);
      if (i % 3 === 0) {
        // green minibus stop pole a few metres along
        const mp = o.clone().addScaledVector(ux, -6).addScaledVector(V(nx, 0, nz), -0.9);
        gb.box(mp, ux, 0.07, 2.9, 0.07, new THREE.Color(0.1, 0.45, 0.2));
        this.plate(plates, mp.clone().add(V(0, 2.4, 0)), dir, 1.2, 0.3, this.misc.cells.minibus);
      }
    });
    // bilingual street name plates on short poles
    const used: V2[] = [];
    for (const l of this.meta.labels) {
      if (used.some(u => Math.hypot(u[0] - l.p[0], u[1] - l.p[1]) < 60)) continue;
      used.push(l.p);
      const cell = this.misc.cells.streets.get(l.en); if (!cell) continue;
      const dir = Math.atan2(l.d[1] - l.p[1], l.d[0] - l.p[0]);
      const p = V(l.p[0], KERB, l.p[1]);
      gb.box(p, V(Math.cos(dir), 0, Math.sin(dir)), 0.06, 2.5, 0.06, steel);
      this.plate(plates, p.clone().add(V(0, 2.25, 0)), dir, 1.15, 0.29, cell);
    }
    void r; void grey;
    const m = new THREE.Mesh(gb.build(), this.frameMat); m.castShadow = true;
    const pm = new THREE.Mesh(plates.build(), this.plateMat);
    this.tiles.add(m, pm);
  }
  // LandsD footbridge centrelines → covered elevated walkways (deck height is assumed; the 2D network has no levels)
  private buildBridges() {
    const gb = new GeoBuilder();
    const deck = new THREE.Color(0.52, 0.52, 0.5), roof = new THREE.Color(0.32, 0.34, 0.36), glass = new THREE.Color(0.16, 0.24, 0.26), steel = new THREE.Color(0.22, 0.22, 0.24);
    const Y = 5.6;
    for (const line of this.meta.bridges) {
      for (let i = 0; i + 1 < line.length; i++) {
        const a = line[i], b = line[i + 1];
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.5) continue;
        const d = V((b[0] - a[0]) / L, 0, (b[1] - a[1]) / L), n = V(d.z, 0, -d.x);
        const mid = V((a[0] + b[0]) / 2, 0, (a[1] + b[1]) / 2);
        gb.box(mid.clone().setY(Y), d, L + 0.4, 0.55, 3.2, deck);
        gb.box(mid.clone().setY(Y + 2.9), d, L + 0.4, 0.18, 3.6, roof);
        for (const sgn of [-1, 1]) {
          const side = mid.clone().addScaledVector(n, sgn * 1.55);
          gb.box(side.clone().setY(Y + 0.55), d, L + 0.4, 1.0, 0.12, deck);       // parapet
          gb.box(side.clone().setY(Y + 1.55), d, L + 0.4, 1.35, 0.04, glass);     // glazing
          gb.box(side.clone().setY(Y + 2.9), d, L + 0.4, 0.12, 0.14, steel);
        }
      }
      // piers at the ends of each run
      for (const e of [line[0], line[line.length - 1]]) gb.box(V(e[0], 0, e[1]), V(1, 0, 0), 0.7, Y, 0.7, deck);
    }
    if (gb.empty) return;
    const m = new THREE.Mesh(gb.build(), this.frameMat); m.castShadow = true; m.receiveShadow = true; m.name = 'footbridges';
    this.tiles.add(m);
  }
  private plate(gb: GeoBuilder, c: THREE.Vector3, dir: number, w: number, h: number, cell: AtlasCell) {
    const ux = Math.cos(dir) * w / 2, uz = Math.sin(dir) * w / 2;
    gb.quad(V(c.x - ux, c.y - h / 2, c.z - uz), V(c.x + ux, c.y - h / 2, c.z + uz), V(c.x + ux, c.y + h / 2, c.z + uz), V(c.x - ux, c.y + h / 2, c.z - uz), [cell.u0, cell.v0, cell.u1, cell.v1]);
  }

  // ---------------------------------------------------------------- per-chunk street-level detail
  buildChunkDetail(ch: ChunkView): THREE.Object3D | null {
    if (!ch.data) return null;
    const grp = new THREE.Group();
    const r = rng(ch.cx * 31 + ch.cz * 7 + 5);
    const shop = new GeoBuilder(), shut = new GeoBuilder(), frame = new GeoBuilder(), sign = new GeoBuilder(), vsign = new GeoBuilder();
    const acs: THREE.Matrix4[] = [], poles: THREE.Matrix4[] = [], cloths: { m: THREE.Matrix4; c: THREE.Color }[] = [], bamboo: THREE.Matrix4[] = [], nets: GeoBuilder = new GeoBuilder();
    const others = this.neighbourBuildings(ch);
    const isOpen = (x: number, z: number) => !others.some(b => x > b.minx && x < b.maxx && z > b.minz && z < b.maxz && inPoly(x, z, b.b.p));
    const night = shared.uNight.value > 0.5;
    const up = V(0, 1, 0);
    const mtr = new GeoBuilder();
    for (const b of ch.data.b) {
      if (b.k === 'open' || b.p.length < 3) continue;
      let ring: V2[] = b.p;
      if (signedArea(ring) < 0) ring = ring.slice().reverse();
      // MTR station entrances: low LandsD structures named for the station get the red station band
      if (b.h < 6 && /MTR/i.test(b.ne)) {
        const cell = this.misc.cells.mtr;
        for (let i = 0; i < ring.length; i++) {
          const a = ring[i], c = ring[(i + 1) % ring.length];
          const L = Math.hypot(c[0] - a[0], c[1] - a[1]); if (L < 2) continue;
          const nx = (c[1] - a[1]) / L, nz = -(c[0] - a[0]) / L, o = 0.04, y0 = b.h - 0.75, y1 = b.h - 0.05;
          const P = (pt: V2, y: number) => V(pt[0] + nx * o, b.y + y, pt[1] + nz * o);
          const n = Math.max(1, Math.round(L / 4));
          for (let k = 0; k < n; k++) {
            const t0 = k / n, t1 = (k + 1) / n;
            const A: V2 = [a[0] + (c[0] - a[0]) * t0, a[1] + (c[1] - a[1]) * t0], B: V2 = [a[0] + (c[0] - a[0]) * t1, a[1] + (c[1] - a[1]) * t1];
            mtr.quad(P(B, y0), P(A, y0), P(A, y1), P(B, y1), [cell.u0, cell.v0, cell.u1, cell.v1]);
          }
        }
        continue;
      }
      const street = b.y < 0.5;
      const bw = bayWidth(b), fh = floorH(b.k);
      const scaffold = (b.k === 'tonglau' && r() < 0.05);
      let scaffolded = false;
      let u = 0;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], c = ring[(i + 1) % ring.length];
        const L = Math.hypot(c[0] - a[0], c[1] - a[1]);
        const u0 = u; u += L;
        if (L < 2.4) continue;
        const tx = (c[0] - a[0]) / L, tz = (c[1] - a[1]) / L, nx = tz, nz = -tx;
        const mx = (a[0] + c[0]) / 2, mz = (a[1] + c[1]) / 2;
        if (!isOpen(mx + nx * 3, mz + nz * 3)) continue;           // party wall / courtyard
        const wide = isOpen(mx + nx * 9, mz + nz * 9);
        const main = this.nearMain(mx, mz, 26);
        const T = V(tx, 0, tz), N = V(nx, 0, nz);
        const at = (s: number, y: number, out: number) => V(a[0] + tx * s + nx * out, y, a[1] + tz * s + nz * out);
        // ---- shopfront modules at street level
        if (street && b.h > 4) {
          let s = 0.3;
          while (s < L - 1.8) {
            const w = Math.min(L - 0.3 - s, 3 + r() * 3.5);
            if (w < 1.8) break;
            const roll = r();
            const type = b.k === 'tonglau' && roll < 0.12 ? 'stair' : roll < (night ? 0.22 : 0.3) ? 'shutter' : roll > 0.93 ? 'stall' : 'shop';
            const y0 = KERB, y1 = 3.15;
            const p0 = at(s, y0, 0.08), p1 = at(s + w, y0, 0.08), p2 = at(s + w, y1, 0.08), p3 = at(s, y1, 0.08);
            if (type === 'shutter') { const k = 16 + Math.floor(r() * 4); shut.quad(p1, p0, p3, p2, cellUv(this.shop.cells[k], w / 3)); }
            else {
              const k = type === 'stair' ? 20 + Math.floor(r() * 4) : type === 'stall' ? 24 + Math.floor(r() * 4) : Math.floor(r() * 16);
              shop.quad(p1, p0, p3, p2, cellUv(this.shop.cells[k], 1));
            }
            // pillars and fascia
            const conc = new THREE.Color().setHSL(0.08, 0.05, 0.35 + r() * 0.2);
            frame.box(at(s - 0.15, 0, 0.16), T.clone().negate(), 0.3, GF, 0.32, conc);
            frame.box(at(s + w / 2, 4.35, 0.14), T.clone().negate(), w, GF - 4.35, 0.28, conc);
            // horizontal shop sign
            if (type !== 'stair') {
              const cell = this.signs.horiz.cells[Math.floor(r() * this.signs.horiz.cells.length)];
              const sh = Math.min(1.1, w / 4.2);
              const yb = 3.25, out = 0.32;
              sign.quad(at(s + w, yb, out), at(s, yb, out), at(s, yb + sh, out), at(s + w, yb + sh, out), [cell.u0, cell.v0, cell.u1, cell.v1]);
              frame.box(at(s + w / 2, yb - 0.05, 0.2), T.clone().negate(), w, sh + 0.1, 0.22, new THREE.Color(0.08, 0.08, 0.08));
            } else if (b.n) {
              // building name plate over the stair entrance uses the real LandsD building name
              frame.box(at(s + w / 2, 3.25, 0.2), T.clone().negate(), w, 0.5, 0.1, new THREE.Color(0.75, 0.72, 0.6));
            }
            // awnings over some shops and stalls
            if ((type === 'stall' || (type === 'shop' && r() < 0.25))) {
              const col = new THREE.Color().setHSL(r(), 0.6, 0.4);
              const q0 = at(s, 3.1, 0.1), q1 = at(s + w, 3.1, 0.1), q2 = at(s + w, 2.6, 1.6), q3 = at(s, 2.6, 1.6);
              frame.quad(q3, q2, q1, q0, [0, 0, 1, 1], col); frame.quad(q0, q1, q2, q3, [0, 0, 1, 1], col);
            }
            s += w + 0.3;
          }
        }
        // ---- projecting vertical signs (the Mong Kok canopy of neon)
        if (b.k !== 'tower' && b.h > 9 && wide) {
          const chance = main ? 0.75 : 0.35;
          for (let s = 1.5; s < L - 1; s += 3.5 + r() * 4) {
            if (r() > chance) continue;
            const hgt = 2.6 + r() * 3.6, wdt = hgt / 4 * (0.9 + r() * 0.4);
            const yb = 5.6 + r() * Math.max(0, Math.min(b.h - hgt - 6, 10));
            const out0 = 0.4, out1 = out0 + wdt * 0.98 + (main ? r() * 2.5 : 0);
            const cell = this.signs.vert.cells[Math.floor(r() * this.signs.vert.cells.length)];
            const A = at(s, yb, out0), B = at(s, yb, out1), C = at(s, yb + hgt, out1), D = at(s, yb + hgt, out0);
            // a box-like sign: two faces + edges (frame)
            const off = T.clone().multiplyScalar(0.12);
            // two single-sided faces, each wound to face outward so its text reads left-to-right from that side
            vsign.quad(A.clone().add(off), B.clone().add(off), C.clone().add(off), D.clone().add(off), [cell.u0, cell.v0, cell.u1, cell.v1]);
            vsign.quad(B.clone().sub(off), A.clone().sub(off), D.clone().sub(off), C.clone().sub(off), [cell.u0, cell.v0, cell.u1, cell.v1]);
            const mid = A.clone().add(B).multiplyScalar(0.5);
            frame.box(mid.clone().add(V(0, -0.06, 0)), N, out1 - out0 + 0.1, 0.08, 0.26, new THREE.Color(0.15, 0.15, 0.16));
            frame.box(mid.clone().add(V(0, hgt, 0)), N, out1 - out0 + 0.1, 0.08, 0.26, new THREE.Color(0.15, 0.15, 0.16));
            // steel brackets back to the wall
            frame.box(at(s, yb + hgt + 0.08, (out0 + out1) / 2 - 0.2), N, out1 - 0.2, 0.05, 0.05, new THREE.Color(0.2, 0.2, 0.2));
          }
        }
        // ---- facade clutter on tong lau: AC units, laundry poles
        if ((b.k === 'tonglau' || b.k === 'podium') && b.h > 9) {
          const top = b.y + b.h - 2;
          for (let fy = GF; fy + fh < top; fy += fh) {
            for (let bu = Math.ceil(u0 / bw) * bw; bu < u0 + L - bw * 0.5; bu += bw) {
              const s = bu - u0 + bw / 2;
              if (s < 0.6 || s > L - 0.6) continue;
              const roll = r();
              if (roll < 0.28) {
                const m = new THREE.Matrix4().compose(at(s + (r() - 0.5) * 0.3, fy + 0.35 + 0.24, 0.27), new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), N), V(1, 1, 1));
                acs.push(m);
              } else if (roll > 0.93 && b.k === 'tonglau') {
                // bamboo laundry pole with clothes
                const base = at(s, fy + 2.0, 0);
                const q = new THREE.Quaternion().setFromUnitVectors(up, N);
                const pm = new THREE.Matrix4().compose(base.clone().addScaledVector(N, 0.7), q, V(1, 1.4, 1));
                poles.push(pm);
                for (let k = 0; k < 3; k++) {
                  const cp = base.clone().addScaledVector(N, 0.25 + k * 0.42).add(V(0, -0.38, 0));
                  const cq = new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), T);
                  cloths.push({ m: new THREE.Matrix4().compose(cp, cq, V(0.8 + r() * 0.4, 0.8 + r() * 0.4, 1)), c: new THREE.Color().setHSL(r(), 0.5 + r() * 0.4, 0.35 + r() * 0.4) });
                }
              }
            }
          }
        }
        // ---- bamboo scaffolding with green netting on one street face
        if (scaffold && !scaffolded && L > 8 && wide) {
          scaffolded = true;
          const H = Math.min(b.y + b.h, 45);
          for (let s = 0; s <= L; s += 1.3) for (const out of [0.7, 1.6]) {
            const p = at(s, H / 2, out);
            bamboo.push(new THREE.Matrix4().compose(p, new THREE.Quaternion(), V(1, H, 1)));
          }
          const qh = new THREE.Quaternion().setFromUnitVectors(up, T);
          for (let y = 3; y < H; y += 1.8) for (const out of [0.7, 1.6]) bamboo.push(new THREE.Matrix4().compose(at(L / 2, y, out), qh, V(1, L, 1)));
          const g = new THREE.Color(0.1, 0.45, 0.25);
          nets.quad(at(L, 2.5, 1.75), at(0, 2.5, 1.75), at(0, H, 1.75), at(L, H, 1.75), [0, 0, L / 2, H / 2], g);
        }
      }
    }
    const add = (gb: GeoBuilder, m: THREE.Material, shadow = false) => { if (gb.empty) return; const mesh = new THREE.Mesh(gb.build(), m); mesh.castShadow = shadow; mesh.receiveShadow = true; grp.add(mesh); };
    add(shop, this.shopMat); add(shut, this.shutterMat); add(frame, this.frameMat, true); add(sign, this.signMat);
    if (!mtr.empty) { this.mtrMat ??= new THREE.MeshStandardMaterial({ map: this.misc.atlas.tex, emissiveMap: this.misc.atlas.tex, emissive: 0xffffff, emissiveIntensity: 0.9, roughness: 0.4 }); add(mtr, this.mtrMat); }
    if (!vsign.empty) { const mm = new THREE.Mesh(vsign.build(), this.vertSignMat()); grp.add(mm); }
    if (!nets.empty) grp.add(new THREE.Mesh(nets.build(), netMat));
    const im = (g: THREE.BufferGeometry, m: THREE.Material, list: THREE.Matrix4[], cols?: THREE.Color[]) => {
      if (!list.length) return;
      const x = new THREE.InstancedMesh(g, m, list.length);
      list.forEach((M, i) => { x.setMatrixAt(i, M); if (cols) x.setColorAt(i, cols[i]); });
      x.castShadow = true; x.computeBoundingSphere(); grp.add(x);
    };
    im(this.shared.ac, acMat, acs);
    im(this.shared.pole, bambooMat, poles);
    im(this.shared.cloth, clothMat, cloths.map(c => c.m), cloths.map(c => c.c));
    im(this.shared.bamboo, bambooMat, bamboo);
    return grp;
  }
  private _vsm: THREE.MeshStandardMaterial | null = null;
  vertSignMat() {
    if (!this._vsm) this._vsm = new THREE.MeshStandardMaterial({ map: this.signs.vert.tex, emissiveMap: this.signs.vert.tex, emissive: 0xffffff, emissiveIntensity: 2.2, roughness: 0.4, side: THREE.FrontSide });
    return this._vsm;
  }
  private neighbourBuildings(ch: ChunkView) {
    const out: { b: Building; minx: number; maxx: number; minz: number; maxz: number }[] = [];
    for (const c of this.city.chunks.values()) {
      if (Math.abs(c.cx - ch.cx) > 110 || Math.abs(c.cz - ch.cz) > 110 || !c.data) continue;
      for (const b of c.data.b) {
        if (b.y > 2) continue;
        let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
        for (const p of b.p) { minx = Math.min(minx, p[0]); maxx = Math.max(maxx, p[0]); minz = Math.min(minz, p[1]); maxz = Math.max(maxz, p[1]); }
        out.push({ b, minx, maxx, minz, maxz });
      }
    }
    return out;
  }

  // ---------------------------------------------------------------- per frame
  update(dt: number, cam: THREE.Vector3) {
    const night = shared.uNight.value;
    this.tiles.update(cam, this.city.viewDist);
    this.signals.update(shared.uTime.value);
    this.signMat.emissiveIntensity = 0.25 + 1.05 * night;
    this.vertSignMat().emissiveIntensity = 0.22 + 0.8 * night;
    this.shopMat.emissiveIntensity = 0.12 + 0.5 * night;
    // signal heads
    if (this.sigHeads) {
      const { mesh, items } = this.sigHeads;
      const off = new THREE.Color(0.05, 0.05, 0.05);
      const red = new THREE.Color(6, 0.3, 0.2), amber = new THREE.Color(6, 3, 0.2), green = new THREE.Color(0.2, 5, 1.5);
      const blink = Math.floor(shared.uTime.value * 2) % 2 === 0;
      items.forEach((it, i) => {
        let col = off;
        if (it.type === 'veh') {
          const s = this.signals.vehicle(it.c);
          if ((s === 'red' && it.slot === 0) || (s === 'amber' && it.slot === 1) || (s === 'green' && it.slot === 2)) col = s === 'red' ? red : s === 'amber' ? amber : green;
        } else {
          const s = this.signals.ped(it.c);
          if (it.slot === 0 && s === 'stop') col = red;
          if (it.slot === 1 && (s === 'go' || (s === 'flash' && blink))) col = green;
        }
        mesh.setColorAt(i, col);
      });
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    // move the small pool of real point lights to the lamps nearest the camera (night only)
    this.lampT -= 1;
    if (night > 0.3 && this.lampT <= 0) {
      this.lampT = 10;
      const near = this.lampPos.map((p, i) => [p.distanceToSquared(cam), i] as [number, number]).sort((a, b) => a[0] - b[0]).slice(0, this.lights.length);
      near.forEach(([, i], k) => { const L = this.lights[k]; L.position.copy(this.lampPos[i]).add(V(0, 8.2, 0)); L.intensity = 60 * night; });
    } else if (night <= 0.3) this.lights.forEach(l => (l.intensity = 0));
    void dt;
  }
}

const acMat = new THREE.MeshStandardMaterial({ color: 0xd8d6cf, roughness: 0.7 });
const bambooMat = new THREE.MeshStandardMaterial({ color: 0xb59a5a, roughness: 0.8 });
const clothMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, side: THREE.DoubleSide });
const netMat = new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, opacity: 0.75, roughness: 0.9, side: THREE.DoubleSide, depthWrite: false });

function cellUv(c: AtlasCell, repeat: number): [number, number, number, number] {
  void repeat;
  return [c.u0, c.v0, c.u1, c.v1];
}
// Clip the diagonal line v = u*sgn + k against the unit square [-1,1]^2
function clipDiag(k: number, sgn: number): [number, number, number, number] | null {
  const pts: [number, number][] = [];
  for (const u of [-1, 1]) { const v = sgn * u + k; if (v >= -1 && v <= 1) pts.push([u, v]); }
  for (const v of [-1, 1]) { const u = (v - k) * sgn; if (u > -1 && u < 1) pts.push([u, v]); }
  if (pts.length < 2) return null;
  return [pts[0][0], pts[0][1], pts[1][0], pts[1][1]];
}

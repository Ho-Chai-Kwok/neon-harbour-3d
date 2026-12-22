import * as THREE from 'three';

// Small mesh accumulator: quads/boxes with uv + colour, merged into one BufferGeometry.
export class GeoBuilder {
  p: number[] = []; n: number[] = []; uv: number[] = []; c: number[] = []; i: number[] = [];
  private v = 0;
  quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, uv: [number, number, number, number] = [0, 0, 1, 1], col: THREE.Color | null = null) {
    // a,b,c,d counter-clockwise seen from the front
    const e1 = new THREE.Vector3().subVectors(b, a), e2 = new THREE.Vector3().subVectors(d, a);
    const nn = new THREE.Vector3().crossVectors(e1, e2).normalize();
    for (const q of [a, b, c, d]) { this.p.push(q.x, q.y, q.z); this.n.push(nn.x, nn.y, nn.z); }
    const [u0, v0, u1, v1] = uv;
    this.uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
    const cc = col ?? WHITE;
    for (let k = 0; k < 4; k++) this.c.push(cc.r, cc.g, cc.b);
    this.i.push(this.v, this.v + 1, this.v + 2, this.v, this.v + 2, this.v + 3);
    this.v += 4;
  }
  // box from a center/axes (ux along length, uy up, uz depth), size (w,h,d)
  // the +uz ("front") face is cross(ux, up)
  box(o: THREE.Vector3, ux: THREE.Vector3, w: number, h: number, d: number, col: THREE.Color | null = null, uv: [number, number, number, number] = [0, 0, 1, 1]) {
    const up = new THREE.Vector3(0, 1, 0);
    const uz = new THREE.Vector3().crossVectors(ux, up).normalize();
    const X = ux.clone().multiplyScalar(w / 2), Y = up.clone().multiplyScalar(h), Z = uz.clone().multiplyScalar(d / 2);
    const P = (sx: number, sy: number, sz: number) => o.clone().addScaledVector(X, sx).addScaledVector(Y, sy).addScaledVector(Z, sz);
    this.quad(P(-1, 0, 1), P(1, 0, 1), P(1, 1, 1), P(-1, 1, 1), uv, col);   // front (+uz)
    this.quad(P(1, 0, -1), P(-1, 0, -1), P(-1, 1, -1), P(1, 1, -1), uv, col); // back
    this.quad(P(1, 0, 1), P(1, 0, -1), P(1, 1, -1), P(1, 1, 1), uv, col);
    this.quad(P(-1, 0, -1), P(-1, 0, 1), P(-1, 1, 1), P(-1, 1, -1), uv, col);
    this.quad(P(-1, 1, 1), P(1, 1, 1), P(1, 1, -1), P(-1, 1, -1), uv, col);
    this.quad(P(-1, 0, -1), P(1, 0, -1), P(1, 0, 1), P(-1, 0, 1), uv, col);
  }
  get empty() { return this.v === 0; }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.i);
    g.computeBoundingSphere();
    return g;
  }
}
const WHITE = new THREE.Color(1, 1, 1);

// Flat strip along a polyline on the road (markings), width w, offset o (left positive), dashed optional.
export function stripAlong(gb: GeoBuilder, pts: [number, number][], w: number, off: number, y: number, col: THREE.Color, dash = 0, gap = 0) {
  let acc = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz);
    if (L < 0.01) continue;
    const tx = dx / L, tz = dz / L, nx = tz, nz = -tx; // left normal (x east, z south, looking along t)
    const ox = nx * off, oz = nz * off;
    const hw = w / 2;
    const emit = (s0: number, s1: number) => {
      const p0x = ax + tx * s0 + ox, p0z = az + tz * s0 + oz, p1x = ax + tx * s1 + ox, p1z = az + tz * s1 + oz;
      gb.quad(new THREE.Vector3(p0x - nx * hw, y, p0z - nz * hw), new THREE.Vector3(p1x - nx * hw, y, p1z - nz * hw),
        new THREE.Vector3(p1x + nx * hw, y, p1z + nz * hw), new THREE.Vector3(p0x + nx * hw, y, p0z + nz * hw), [0, 0, 1, 1], col);
    };
    if (dash <= 0) emit(0, L);
    else {
      const per = dash + gap;
      for (let k = Math.floor(acc / per); k * per < acc + L; k++) {
        const g0 = Math.max(acc, k * per), g1 = Math.min(acc + L, k * per + dash);
        if (g1 - g0 > 0.02) emit(g0 - acc, g1 - acc);
      }
    }
    acc += L;
  }
}

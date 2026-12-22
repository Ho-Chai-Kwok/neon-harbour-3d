import * as THREE from 'three';
import type { Building, V2 } from '../core/data';
import { signedArea } from '../core/data';
import { shared } from '../render/shared';

// One merged mesh per 100 m chunk. Facades are procedural (windows, floors, grime, lit rooms at night)
// so the download stays tiny; the street level (bottom ~5 m) is covered by shopfront modules.

const KIND = { tonglau: 0, tower: 1, podium: 2, open: 3 } as const;

export function buildBuildingGeometry(list: Building[], lod: 0 | 1 | 2) {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], info: number[] = [], bay: number[] = [];
  const idx: number[] = [];
  let vi = 0;
  for (const b of list) {
    let ring: V2[] = b.p.slice();
    if (ring.length < 3) continue;
    // outward winding: in our frame (x east, z south) a CCW-from-above ring has positive signedArea
    if (signedArea(ring) < 0) ring = ring.reverse();
    if (lod === 2 && ring.length > 8) ring = decimate(ring, 8);
    const y0 = b.y, y1 = b.y + b.h;
    const kind = KIND[b.k] ?? 0;
    let u = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], c = ring[(i + 1) % ring.length];
      const dx = c[0] - a[0], dz = c[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 0.05) continue;
      // outward normal for this winding
      const nx = dz / len, nz = -dx / len;
      pos.push(a[0], y0, a[1], c[0], y0, c[1], c[0], y1, c[1], a[0], y1, a[1]);
      const bw = bayWidth(b);
      for (let k = 0; k < 4; k++) { nor.push(nx, 0, nz); info.push(b.s, kind, y0, y1); bay.push(bw); }
      uv.push(u, y0, u + len, y0, u + len, y1, u, y1);
      idx.push(vi, vi + 2, vi + 1, vi, vi + 3, vi + 2);
      vi += 4;
      u += len;
    }
    // roof
    const contour = ring.map(p => new THREE.Vector2(p[0], p[1]));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    const start = vi;
    for (const p of ring) {
      pos.push(p[0], y1, p[1]); nor.push(0, 1, 0); uv.push(p[0], p[1]); info.push(b.s, kind + 10, y0, y1); bay.push(2);
      vi++;
    }
    for (const t of tris) {
      const A = ring[t[0]], Bp = ring[t[1]], C = ring[t[2]];
      const cr = (Bp[0] - A[0]) * (C[1] - A[1]) - (Bp[1] - A[1]) * (C[0] - A[0]);
      if (cr > 0) idx.push(start + t[0], start + t[2], start + t[1]); else idx.push(start + t[0], start + t[1], start + t[2]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aInfo', new THREE.Float32BufferAttribute(info, 4));
  g.setAttribute('aBay', new THREE.Float32BufferAttribute(bay, 1));
  g.setIndex(idx);
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

// Window bay width and floor height, shared with shopfronts/AC units so props line up with windows.
export function bayWidth(b: { s: number; k: string; h?: number }) {
  if (b.k === 'tower' || b.k === 'podium') return 1.6;
  const r = ((Math.sin(b.s * 12.9898) * 43758.5453) % 1 + 1) % 1;
  return 2.3 + r * 0.8;
}
export const floorH = (k: string) => (k === 'tower' || k === 'podium' ? 3.2 : 2.9);
export const GF = 5.2;

function decimate(r: V2[], n: number): V2[] {
  const step = r.length / n;
  const out: V2[] = [];
  for (let i = 0; i < n; i++) out.push(r[Math.floor(i * step)]);
  return out;
}

let facadeMat: THREE.MeshStandardMaterial | null = null;
export function facadeMaterial() {
  if (facadeMat) return facadeMat;
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0.0 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = shared.uNight;
    sh.uniforms.uTime = shared.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aInfo; attribute float aBay; varying vec4 vInfo; varying float vBay; varying vec2 vWall; varying vec3 vWN;`)
      .replace('#include <uv_vertex>', `#include <uv_vertex>
        vInfo = aInfo; vBay = aBay; vWall = uv; vWN = normalize(mat3(modelMatrix) * normal);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uNight; uniform float uTime;
        varying vec4 vInfo; varying float vBay; varying vec2 vWall; varying vec3 vWN;
        float h11(float n){ return fract(sin(n*127.1)*43758.5453); }
        float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
        float vnoise(vec2 p){ vec2 i=floor(p); vec2 f=fract(p); f=f*f*(3.0-2.0*f);
          return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
        vec3 gWinEmit = vec3(0.0); float gRough = 0.85; float gMetal = 0.0;`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          float seed = vInfo.x; float kind = vInfo.y; float y0 = vInfo.z; float y1 = vInfo.w;
          bool roof = kind > 9.5; float k = roof ? kind - 10.0 : kind;
          vec3 col;
          // per-building palette: stained pastels for tong lau, greys/blue glass for towers
          float r1 = h11(seed*1.37), r2 = h11(seed*2.71), r3 = h11(seed*5.13);
          vec3 pastel[6];
          pastel[0]=vec3(0.62,0.58,0.50); pastel[1]=vec3(0.42,0.56,0.52); pastel[2]=vec3(0.62,0.44,0.38);
          pastel[3]=vec3(0.50,0.50,0.53); pastel[4]=vec3(0.66,0.58,0.40); pastel[5]=vec3(0.40,0.46,0.56);
          int pi = int(floor(r1*5.99));
          vec3 baseCol = pastel[pi];
          if (k > 0.5 && k < 1.5) baseCol = mix(vec3(0.40,0.43,0.47), vec3(0.62,0.60,0.56), r2);
          if (k > 1.5) baseCol = mix(vec3(0.48,0.46,0.42), vec3(0.60,0.57,0.52), r2);
          if (roof) {
            float n = vnoise(vWall*0.6);
            col = mix(vec3(0.38,0.38,0.36), vec3(0.52,0.50,0.46), n);
            gRough = 0.95;
          } else {
            float u = vWall.x, y = vWall.y;
            float floorH = (k > 0.5 && k < 2.5) ? 3.2 : 2.9;
            float gf = 5.2;                       // ground-floor shop band handled by shopfront meshes
            float fy = (y - gf) / floorH;
            float fl = floor(fy), fv = fract(fy);
            float bay = vBay;
            float fu = u / bay; float bi = floor(fu), bu = fract(fu);
            // grime: rain streaks down from window sills, darker near the bottom and top edge
            float streak = vnoise(vec2(u*1.7, y*0.08)) * vnoise(vec2(u*0.35, y*0.5+seed));
            float grime = 0.38*streak + 0.22*smoothstep(14.0, 0.0, y - y0) + 0.16*vnoise(vec2(u,y)*0.18) + 0.12*vnoise(vec2(u*0.05, y*0.03 + seed));
            col = baseCol * (1.0 - grime);
            // stained concrete bands between floors
            col *= 0.92 + 0.08*smoothstep(0.0, 0.08, fv);
            bool winRow = fy > 0.0 && y < y1 - 1.2;
            // anti-aliased window masks; far away the grid fades to its average so it does not sparkle
            float aw = clamp(fwidth(fu) * 1.2, 0.002, 0.5), ah = clamp(fwidth(fy) * 1.2, 0.002, 0.5);
            float x0 = (k > 0.5 && k < 1.5) ? 0.08 : 0.16, x1 = 1.0 - x0;
            float y0w = (k > 0.5 && k < 1.5) ? 0.22 : 0.28, y1w = (k > 0.5 && k < 1.5) ? 0.92 : 0.86;
            float wx = smoothstep(x0 - aw, x0 + aw, bu) * (1.0 - smoothstep(x1 - aw, x1 + aw, bu));
            float wy = smoothstep(y0w - ah, y0w + ah, fv) * (1.0 - smoothstep(y1w - ah, y1w + ah, fv));
            float far = smoothstep(0.18, 0.45, max(aw, ah));
            float cover = (x1 - x0) * (y1w - y0w);
            wx = mix(wx, 1.0, far); wy = mix(wy, cover, far);
            float win = winRow ? wx*wy : 0.0;
            if (k > 2.5) win = 0.0;
            if (win > 0.01) {
              vec3 wall = col;
              float cell = h21(vec2(bi + seed*13.0, fl + seed));
              // glass: dark, slightly reflective; some with curtains / grilles
              vec3 glass = k > 0.5 && k < 1.5 ? vec3(0.10,0.16,0.20) : vec3(0.08,0.09,0.10);
              float curtain = step(0.6, h21(vec2(bi*3.1, fl*7.7+seed)));
              glass = mix(glass, vec3(0.45,0.42,0.36), curtain*0.35);
              // window grilles on tong lau
              col = mix(wall, glass, win);
              gRough = mix(gRough, 0.18, win); gMetal = 0.3 * win;
              // lit rooms at night: warm and cool fluorescent mix, some flicker of TVs
              float lit = step(cell, k > 0.5 && k < 1.5 ? 0.42 : 0.36);
              vec3 lc = cell > 0.33 ? vec3(1.0,0.78,0.50) : vec3(0.75,0.88,1.0);
              if (cell < 0.04) lc = vec3(0.4,0.55,1.0) * (0.7 + 0.3*sin(uTime*7.0 + bi));
              float inside = (0.45 + 0.55*h21(vec2(cell*91.0, bi))) * (0.75 + 0.25*smoothstep(0.0,0.6,fv));
              gWinEmit = lc * lit * inside * 0.5 * uNight * win;
            }
            // street level: dark recess behind the shopfront modules
            if (y < gf + 0.15 && y0 < 0.5) { col = vec3(0.08); gRough = 0.9; gWinEmit = vec3(0.0); }
            // roof parapet line
            col *= 1.0 - 0.25*step(y1 - 0.9, y);
          }
          diffuseColor.rgb = col;
        }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = gRough;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n metalnessFactor = gMetal;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += gWinEmit;');
  };
  facadeMat = m;
  return m;
}

// Distant skyline: plain prisms with lit-window flecks, one draw call.
export function buildSkyline(list: { h: number; p: V2[] }[]) {
  const bs: Building[] = list.map((b, i) => ({ id: i, k: b.h > 45 ? 'tower' : 'tonglau', y: 0, h: Math.max(4, b.h), s: i * 7 + 3, p: b.p, n: '', ne: '' }));
  const g = buildBuildingGeometry(bs, 2);
  const mesh = new THREE.Mesh(g, facadeMaterial());
  mesh.matrixAutoUpdate = false;
  return mesh;
}

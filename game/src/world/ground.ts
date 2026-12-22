import * as THREE from 'three';
import type { Ring, V2 } from '../core/data';
import { shared } from '../render/shared';

export const KERB = 0.15;

const NOISE = `
float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float vnoise(vec2 p){ vec2 i=floor(p); vec2 f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
float fbm(vec2 p){ float s=0.0, a=0.5; for(int i=0;i<4;i++){ s+=a*vnoise(p); p*=2.03; a*=0.5; } return s; }
`;

// Asphalt: aggregate, repair patches, tyre polish, wet puddles that turn mirror-like when it rains.
export function asphaltMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: 0x2a2a2c, roughness: 0.9, metalness: 0, envMapIntensity: 0.4 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uWet = shared.uWet;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n varying vec3 vWP;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n vWP = (modelMatrix * vec4(transformed,1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      uniform float uWet; varying vec3 vWP; ${NOISE} float gR = 0.9;`)
      .replace('#include <map_fragment>', `#include <map_fragment>
      {
        vec2 p = vWP.xz;
        float agg = vnoise(p*9.0)*0.5 + vnoise(p*31.0)*0.5;
        float big = fbm(p*0.05);
        vec3 c = mix(vec3(0.085,0.085,0.09), vec3(0.15,0.15,0.155), big*0.8 + agg*0.25);
        // rectangular repair patches (utility trenches are everywhere in HK)
        vec2 cell = floor(p/vec2(7.0,3.5)); vec2 f = fract(p/vec2(7.0,3.5));
        float ph = h21(cell);
        if (ph > 0.86 && f.x > 0.1 && f.x < 0.9 && f.y > 0.2 && f.y < 0.8) c = mix(c, vec3(0.06,0.06,0.065), 0.8);
        // cracks
        float cr = smoothstep(0.02, 0.0, abs(fbm(p*0.6)-0.5)) * step(0.55, vnoise(p*0.2));
        c *= 1.0 - cr*0.5;
        // puddles: low spots fill when wet
        float pud = smoothstep(0.58, 0.66, fbm(p*0.11 + 3.1)) * uWet;
        float damp = uWet * (0.55 + 0.45*fbm(p*0.4));
        c *= 1.0 - 0.45*damp;
        c = mix(c, vec3(0.02,0.022,0.026), pud*0.9);
        gR = mix(0.92, 0.42, damp);
        gR = mix(gR, 0.2, pud);
        diffuseColor.rgb = c;
      }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = gR;');
  };
  return m;
}

// Pavement: square concrete flags with joints, kerb stones along the edge, tactile strips are separate decals.
export function pavementMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: 0x8a8a86, roughness: 0.85, envMapIntensity: 0.5 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uWet = shared.uWet;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n varying vec3 vWP; varying vec3 vN;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n vWP = (modelMatrix * vec4(transformed,1.0)).xyz; vN = normal;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      uniform float uWet; varying vec3 vWP; varying vec3 vN; ${NOISE} float gR=0.85;`)
      .replace('#include <map_fragment>', `#include <map_fragment>
      {
        vec2 p = vWP.xz;
        vec3 c;
        if (vN.y < 0.5) {
          // kerb face: granite kerb stone
          c = vec3(0.55,0.54,0.52) * (0.8 + 0.2*vnoise(p*6.0 + vWP.y));
        } else {
          vec2 t = p / 0.4; vec2 f = fract(t); vec2 id = floor(t);
          float joint = step(f.x, 0.035) + step(f.y, 0.035);
          float tone = h21(id);
          c = mix(vec3(0.42,0.42,0.40), vec3(0.54,0.53,0.50), tone);
          if (tone > 0.93) c = vec3(0.56,0.44,0.38);        // odd replaced flag
          c *= 1.0 - 0.35*clamp(joint,0.0,1.0);
          c *= 0.82 + 0.18*fbm(p*0.3);                       // dirt / gum
        }
        float damp = uWet*(0.5+0.5*fbm(p*0.5));
        c *= 1.0 - 0.35*damp;
        gR = mix(0.85, 0.5, damp);
        diffuseColor.rgb = c;
      }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = gR;');
  };
  return m;
}

// Extrude sidewalk rings into kerbed slabs (top face + kerb walls).
export function buildSidewalkGeometry(rings: Ring[]) {
  const pos: number[] = [], nor: number[] = [], idx: number[] = [];
  let vi = 0;
  const wall = (r: V2[], outward: boolean) => {
    // compute orientation, emit kerb faces facing away from the slab
    let area = 0;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) area += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]);
    const ccw = area > 0;
    for (let i = 0; i < r.length; i++) {
      const a = r[i], c = r[(i + 1) % r.length];
      const dx = c[0] - a[0], dz = c[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 0.01) continue;
      let nx = dz / len, nz = -dx / len;
      if (ccw !== outward) { nx = -nx; nz = -nz; }
      pos.push(a[0], 0, a[1], c[0], 0, c[1], c[0], KERB, c[1], a[0], KERB, a[1]);
      for (let k = 0; k < 4; k++) nor.push(nx, 0, nz);
      // winding so the face points along (nx,nz)
      const e1x = dx, e1z = dz; // a->c
      // cross((a->c),(up)) = (e1z*1 - 0, ..) => direction (e1z, -e1x) equals default normal; flip if needed
      const def = (e1z * nx - e1x * nz) > 0;
      if (def) idx.push(vi, vi + 2, vi + 1, vi, vi + 3, vi + 2); else idx.push(vi, vi + 1, vi + 2, vi, vi + 2, vi + 3);
      vi += 4;
    }
  };
  for (const rg of rings) {
    if (rg.outer.length < 3) continue;
    const contour = rg.outer.map(p => new THREE.Vector2(p[0], p[1]));
    const holes = rg.holes.map(h => h.map(p => new THREE.Vector2(p[0], p[1])));
    let tris: number[][];
    try { tris = THREE.ShapeUtils.triangulateShape(contour, holes); } catch { continue; }
    const all: V2[] = rg.outer.concat(...rg.holes);
    const start = vi;
    for (const p of all) { pos.push(p[0], KERB, p[1]); nor.push(0, 1, 0); vi++; }
    for (const t of tris) {
      const A = all[t[0]], B = all[t[1]], C = all[t[2]];
      const cr = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
      if (cr > 0) idx.push(start + t[0], start + t[2], start + t[1]); else idx.push(start + t[0], start + t[1], start + t[2]);
    }
    wall(rg.outer, true);
    for (const h of rg.holes) wall(h, false);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

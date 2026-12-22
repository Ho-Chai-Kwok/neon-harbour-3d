import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Original vehicle designs (no real makes or operator liveries), each merged into ONE geometry with
// vertex colours so a whole traffic class renders as one InstancedMesh. Forward is +Z, ground at y=0.

export type VType = 'taxi' | 'car' | 'bus' | 'minibus_g' | 'minibus_r' | 'police' | 'van';
export interface VSpec { L: number; W: number; H: number; mass: number; wheelR: number; wheelBase: number; maxSpeed: number; seats: boolean }
export const SPECS: Record<VType, VSpec> = {
  taxi: { L: 4.6, W: 1.72, H: 1.5, mass: 1300, wheelR: 0.32, wheelBase: 2.7, maxSpeed: 33, seats: true },
  car: { L: 4.4, W: 1.78, H: 1.45, mass: 1250, wheelR: 0.32, wheelBase: 2.6, maxSpeed: 36, seats: true },
  police: { L: 4.9, W: 1.85, H: 1.6, mass: 1500, wheelR: 0.34, wheelBase: 2.9, maxSpeed: 38, seats: true },
  van: { L: 5.0, W: 1.9, H: 2.1, mass: 1900, wheelR: 0.34, wheelBase: 3.0, maxSpeed: 38, seats: true },
  minibus_g: { L: 7.0, W: 2.1, H: 2.6, mass: 3200, wheelR: 0.38, wheelBase: 4.0, maxSpeed: 34, seats: true },
  minibus_r: { L: 7.0, W: 2.1, H: 2.6, mass: 3200, wheelR: 0.38, wheelBase: 4.0, maxSpeed: 34, seats: true },
  bus: { L: 11.8, W: 2.5, H: 4.4, mass: 11000, wheelR: 0.5, wheelBase: 6.2, maxSpeed: 26, seats: true },
};

const C = (hex: number) => new THREE.Color(hex);
function colorize(g: THREE.BufferGeometry, col: THREE.Color) {
  const n = g.getAttribute('position').count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = col.r; a[i * 3 + 1] = col.g; a[i * 3 + 2] = col.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  if (g.index) g = g.toNonIndexed();
  return g;
}
function box(w: number, h: number, l: number, x: number, y: number, z: number, col: THREE.Color) {
  return colorize(new THREE.BoxGeometry(w, h, l).translate(x, y + h / 2, z), col);
}
// side profile (z,y) extruded across the width (x)
function prism(profile: [number, number][], w: number, col: THREE.Color, x0 = 0) {
  const s = new THREE.Shape(profile.map(([z, y]) => new THREE.Vector2(z, y)));
  const g = new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: false });
  g.rotateY(-Math.PI / 2); // shape X -> -Z?  after rotation: shape x maps to +z, extrusion along -x
  g.translate(w / 2 + x0, 0, 0);
  // ExtrudeGeometry rotated: shape (x,y) -> (-?), fix orientation by mapping explicitly
  return colorize(g, col);
}
function wheel(x: number, z: number, r: number, w = 0.24) {
  const tyre = new THREE.CylinderGeometry(r, r, w, 14).rotateZ(Math.PI / 2).translate(x, r, z);
  const hub = new THREE.CylinderGeometry(r * 0.55, r * 0.55, w + 0.02, 10).rotateZ(Math.PI / 2).translate(x, r, z);
  return [colorize(tyre, C(0x141414)), colorize(hub, C(0xb8bcc0))];
}
const GLASS = C(0x1a2630), DARK = C(0x202224), CHROME = C(0xc8ccd0), PLASTIC = C(0x2a2a2a);

export interface VModel { body: THREE.BufferGeometry; lights: THREE.BufferGeometry; spec: VSpec }

function sedan(spec: VSpec, lower: THREE.Color, upper: THREE.Color, opts: { taxiSign?: boolean; police?: boolean } = {}) {
  const { L, W, H } = spec, hl = L / 2;
  const parts: THREE.BufferGeometry[] = [];
  // lower body with tapered nose/tail
  parts.push(prism([[-hl, 0.28], [hl, 0.28], [hl, 0.62], [hl - 0.35, 0.86], [-hl + 0.25, 0.88], [-hl, 0.66]], W, lower));
  // cabin (glasshouse) with sloped screens
  parts.push(prism([[-hl + 0.9, 0.86], [hl - 1.15, 0.86], [hl - 1.75, H - 0.02], [-hl + 1.35, H - 0.02]], W - 0.14, GLASS));
  parts.push(box(W - 0.16, 0.06, L * 0.36, 0, H - 0.06, -0.15, upper)); // roof
  // pillars + door lines
  for (const z of [hl - 1.2, -0.1, -hl + 1.0]) for (const sx of [-1, 1]) parts.push(box(0.04, H - 0.9, 0.1, sx * (W / 2 - 0.08), 0.86, z, upper));
  parts.push(box(W + 0.02, 0.2, 0.18, 0, 0.3, hl - 0.06, PLASTIC), box(W + 0.02, 0.2, 0.18, 0, 0.3, -hl + 0.06, PLASTIC)); // bumpers
  parts.push(box(W * 0.6, 0.18, 0.02, 0, 0.42, hl + 0.01, CHROME)); // grille
  if (opts.taxiSign) parts.push(box(0.5, 0.18, 0.22, 0, H, -0.1, C(0xf2f2f2)));
  if (opts.police) {
    parts.push(box(W + 0.01, 0.14, L * 0.86, 0, 0.6, 0, C(0x1d4fd8)));
    parts.push(box(W + 0.012, 0.05, L * 0.86, 0, 0.75, 0, C(0xf0c419)));
    parts.push(box(1.0, 0.14, 0.3, 0, H, -0.1, PLASTIC));
  }
  for (const [x, z] of [[-W / 2 + 0.12, spec.wheelBase / 2], [W / 2 - 0.12, spec.wheelBase / 2], [-W / 2 + 0.12, -spec.wheelBase / 2], [W / 2 - 0.12, -spec.wheelBase / 2]]) parts.push(...wheel(x, z, spec.wheelR));
  const lights: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    lights.push(box(0.36, 0.12, 0.04, sx * (W / 2 - 0.3), 0.58, hl + 0.01, C(0xfff4dd).multiplyScalar(3)));
    lights.push(box(0.3, 0.14, 0.04, sx * (W / 2 - 0.25), 0.62, -hl - 0.01, C(0xff1a10).multiplyScalar(2.5)));
  }
  if (opts.police) { lights.push(box(0.4, 0.1, 0.25, -0.28, H + 0.14, -0.1, C(0x2050ff).multiplyScalar(5)), box(0.4, 0.1, 0.25, 0.28, H + 0.14, -0.1, C(0xff2020).multiplyScalar(5))); }
  if (opts.taxiSign) lights.push(box(0.46, 0.1, 0.23, 0, H + 0.05, -0.1, C(0xffffff).multiplyScalar(1.5)));
  return { body: mergeGeometries(parts.map(fixPrism))!, lights: mergeGeometries(lights)!, spec };
}

function boxy(spec: VSpec, body: THREE.Color, roof: THREE.Color, decks: 1 | 2, stripe: THREE.Color) {
  const { L, W, H } = spec, hl = L / 2;
  const parts: THREE.BufferGeometry[] = [];
  const bodyH = H - 0.35;
  parts.push(prism([[-hl, 0.35], [hl, 0.35], [hl, bodyH - 0.2], [hl - 0.25, bodyH], [-hl, bodyH]], W, body));
  parts.push(box(W - 0.05, 0.12, L - 0.4, 0, bodyH, -0.1, roof));
  parts.push(box(W + 0.01, 0.16, L - 0.2, 0, 0.75, 0, stripe));
  const rows = decks === 2 ? [[1.25, 1.0], [2.85, 1.0]] : [[1.15, Math.min(1.0, bodyH - 1.35)]];
  for (const [y, h] of rows) {
    parts.push(box(W + 0.02, h, L - 1.2, 0, y, -0.2, GLASS));
    for (let z = -hl + 1.0; z < hl - 1.0; z += 1.5) for (const sx of [-1, 1]) parts.push(box(0.03, h, 0.08, sx * (W / 2 + 0.005), y, z, body));
  }
  parts.push(box(W - 0.2, decks === 2 ? 1.0 : 1.1, 0.04, 0, decks === 2 ? 1.3 : 1.1, hl + 0.01, GLASS)); // windscreen
  if (decks === 2) parts.push(box(W - 0.2, 0.9, 0.04, 0, 2.9, hl + 0.01, GLASS));
  parts.push(box(W + 0.02, 0.3, 0.15, 0, 0.35, hl, PLASTIC), box(W + 0.02, 0.3, 0.15, 0, 0.35, -hl, PLASTIC));
  // destination display
  parts.push(box(W * 0.7, 0.28, 0.05, 0, decks === 2 ? 3.85 : bodyH - 0.35, hl + 0.02, DARK));
  const wb = spec.wheelBase;
  for (const z of [wb / 2, -wb / 2]) for (const sx of [-1, 1]) parts.push(...wheel(sx * (W / 2 - 0.15), z, spec.wheelR, 0.3));
  const lights: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    lights.push(box(0.3, 0.16, 0.04, sx * (W / 2 - 0.3), 0.75, hl + 0.02, C(0xfff4dd).multiplyScalar(3)));
    lights.push(box(0.2, 0.3, 0.04, sx * (W / 2 - 0.2), 0.8, -hl - 0.02, C(0xff1a10).multiplyScalar(2.5)));
  }
  lights.push(box(W * 0.6, 0.2, 0.03, 0, decks === 2 ? 3.89 : bodyH - 0.31, hl + 0.05, C(0xffa020).multiplyScalar(2)));
  return { body: mergeGeometries(parts.map(fixPrism))!, lights: mergeGeometries(lights)!, spec };
}

// ExtrudeGeometry has uv + normal; boxes too; strip to position/normal/color so they merge.
function fixPrism(g: THREE.BufferGeometry) {
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', g.getAttribute('position'));
  out.setAttribute('normal', g.getAttribute('normal'));
  out.setAttribute('color', g.getAttribute('color'));
  return out;
}

const cache = new Map<string, VModel>();
const CAR_COLS = [0xe9e9e9, 0x1c1c1e, 0x8a8f96, 0x2b4c7e, 0x7d1d22, 0xc9c2b0, 0x3a4a3a, 0xf0f0f0, 0x5a6a7a];
export function vehicleModel(t: VType, variant = 0): VModel {
  const key = t + (t === 'car' ? variant % CAR_COLS.length : 0);
  const hit = cache.get(key); if (hit) return hit;
  let m: VModel;
  switch (t) {
    case 'taxi': m = sedan(SPECS.taxi, C(0xc8141c), C(0xc0c4c8), { taxiSign: true }); break;
    case 'police': m = sedan(SPECS.police, C(0xf4f4f4), C(0xf4f4f4), { police: true }); break;
    case 'car': m = sedan(SPECS.car, C(CAR_COLS[variant % CAR_COLS.length]), C(CAR_COLS[variant % CAR_COLS.length])); break;
    case 'van': m = boxy(SPECS.van, C(0xdedede), C(0xdedede), 1, C(0x3a6ab8)); break;
    case 'minibus_g': m = boxy(SPECS.minibus_g, C(0xefe6cc), C(0x1f7a3a), 1, C(0x1f7a3a)); break;
    case 'minibus_r': m = boxy(SPECS.minibus_r, C(0xefe6cc), C(0xc0141c), 1, C(0xc0141c)); break;
    case 'bus': m = boxy(SPECS.bus, C(0xf1ecdf), C(0x1f6f78), 2, C(0x1f6f78)); break;
  }
  m.body.computeBoundingSphere(); m.lights.computeBoundingSphere();
  cache.set(key, m);
  return m;
}
export const vehicleMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.35 });
export const lightMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: true });

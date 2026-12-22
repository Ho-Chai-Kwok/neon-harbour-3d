# Neon Harbour: Mong Kok — plan and Phase 0 audit

## Audit of the existing repo (before this work)
- `index.html` (now `google/index.html`): single-file CesiumJS game streaming Google Photorealistic 3D Tiles
  through the player's own Cesium ion token. Kept unchanged as the optional "Google view" with its attribution.
- No build system, no tests, no local map data. Nothing reusable for a street-level game except ideas
  (mission flow, police chase, HUD) which were re-implemented cleanly.

## What was built instead (stack)
TypeScript + Vite + three.js + Rapier (WASM) physics. Python pipeline in `scripts/` (geopandas, shapely,
pyproj, scikit-image) bakes compact JSON map data. `3d-tiles-renderer` and glTF-Transform were **not** needed:
see "Deviations".

## Map data: what was actually available
This build ran in a sandbox whose network only reached package registries and GitHub. The Hong Kong
government portals (data.gov.hk, portal.csdi.gov.hk, data.map.gov.hk), OpenStreetMap servers and
texture sites were all blocked, so:

| Wanted | Used | Status |
|---|---|---|
| LandsD 3D Visualisation Map (Individualised models, glTF), sheets for Mong Kok | **Not available.** Portal unreachable; sheet IDs therefore **not looked up** (not guessed). | Replaced (below) |
| LandsD 3D Tiles API skyline | Not available (portal unreachable, no key). | Replaced by baked skyline from LandsD footprints |
| Building geometry | LandsD **Building** dataset (footprints, base and top heights in mPD, TC/EN names), 6,148 blocks, from the CSDI WFS, as bundled by the open-source ShadeWalk HK project (GitHub). | Used |
| Footways, crossings | LandsD **3D Pedestrian Network** (footways, signalised/zebra/cautionary crossings, footbridges, street names). | Used |
| Roads, lanes, signals, stops | OpenStreetMap extract of the Nathan Rd / Argyle St core (lanes, one-way, signals, bus stops) from a public GitHub SUMO scenario. | Used, core only |
| Remaining streets | Derived centrelines (skeleton of the open street space between kerbs). Marked `cls: derived`. | Used, two-way assumed |
| Kerb restrictions, bus lanes, pedestrian zones | Transport Department road-rule layers (TD open data) from the open hk-traffic-sign-map project (GitHub). | Used |

Alignment check (pipeline prints it): 7 of 760 OSM road nodes fall inside LandsD building footprints
(all under podium overhangs / covered areas); visual overlay in the pipeline output shows kerbs and road
centrelines line up. A strict "< 1 m" measurement needs the LandsD road centreline, which was not reachable.

## District
750 m x 600 m centred on the Nathan Road / Argyle Street junction (HK1980 grid E 835496.4, N 820026.6),
plus a 60 m margin. 1,360 building blocks, 80 chunks of 100 m. Skyline ring out to 1.4 km from LandsD
Yau Tsim Mong footprints.

## Risks (and what was done)
1. **No textured government models** → facades are procedural shaders (floors, bays, grilles, grime,
   lit rooms) and the bottom 5 m is rebuilt from modules (shopfronts, signs, AC units, scaffolding).
2. **OSM roads only cover the core** → derived streets fill the grid; their direction of travel is unknown
   (two-way assumed; in reality many Mong Kok side streets are one-way).
3. **Headless testing uses a software GPU** → fps numbers from this environment are not representative;
   draw calls, triangles, memory and download size are reported instead.
4. **Performance on a mid-range laptop** → one merged mesh per chunk, InstancedMesh for all repeated props,
   people and traffic, 3 LODs and distance streaming, 6 real lights maximum.

## Phases
0 Audit + plan (this file) · 1 Pipeline + walkable block · 2 Street-level realism · 3 District streaming
· 4 Driving, traffic, pedestrians · 5 Police, missions, audio, save, menus · 6 GitHub Pages.
The phase-by-phase report, screenshots and numbers are in `REPORT.md`.

## Deviations from the brief
- No glTF-Transform / KTX2 / Meshopt step: there are no source meshes or photo textures to compress.
  Buildings are extruded from footprints at load time (≈1.2 MB of JSON for the whole district).
- No `3d-tiles-renderer`: the only 3D Tiles source (LandsD API) was unreachable; the skyline is baked.
- Shadows: one shadow map that follows the player (not a cascaded set).

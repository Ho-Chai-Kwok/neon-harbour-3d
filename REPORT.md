# Neon Harbour: Mong Kok — build report

Live: https://ho-chai-kwok.github.io/neon-harbour-3d/ (redirects to `/play/`; the old Google 3D Tiles version is kept separately at `/google/`).

## What was built

A third-person open-world game set in a ~750 × 600 m slice of Mong Kok centred on Nathan Road / Argyle Street, in TypeScript + Vite + three.js + Rapier, served as a static GitHub Pages site with no API keys at runtime.

- **City from real data**: 1,360 LandsD building footprints with real base and top heights, the LandsD 3D pedestrian network (footways, crossings, footbridges), OSM roads with lane counts and one-way flags, and TD road-rule layers (no-stopping kerbs, bus lanes). One local frame (HK1980 origin at Nathan/Argyle), 80 streamed 100 m chunks with 3 LODs and separate collision prisms.
- **Street level**: procedural facades (tong lau vs tower, bays, grime, lit rooms at night), kerbs, lane markings, double yellow no-stopping lines, bus lanes, zebra and signalised crossings, 望右 LOOK RIGHT text, yellow boxes, shopfronts (shops, shutters, stair lobbies, stalls), invented Traditional Chinese neon signs (horizontal and projecting), awnings, AC units, laundry poles, bamboo scaffolding, railings, bins, lamps, signals, bus and minibus stops, bilingual street-name plates, MTR station entrances and footbridges.
- **Lighting**: HDR + ACES, bloom, shadows, fog, rain, wet roads with puddles, night default plus dusk/day/cycle, quality presets (low/medium/high).
- **Gameplay**: on-foot character (walk, sprint, jump), carjacking and driving with raycast suspension, left-hand traffic on OSM lanes that stops at signals, pedestrians who wait for the green man, a 5-level police system (line of sight, last-known position, growing search area, cooldown, busted/wasted respawns), three missions (Rush Delivery, The Tail, Harbour-front Getaway), minimap, money, health, autosave, gamepad, synthesised audio (engine, sirens, HK crossing beeps), credits screen.

## Phase results

| Phase | Result |
|---|---|
| 0 Audit & data | Done. Official LandsD/CSDI/OSM portals are blocked from the build sandbox, so equivalent LandsD-derived and OSM data was taken from public GitHub mirrors. Details and honest gaps in `PLAN.md` and `DATA.md`. |
| 1 Pipeline + block | Done. `scripts/build_district.py` bakes everything into 1.4 MB of JSON. |
| 2 Street realism | Done. See screenshots below. |
| 3 Streaming + perf | Done. Chunk streaming, LODs, instancing, physics only within 160 m. |
| 4 Driving/traffic/peds | Done, tested headless and on a real GPU. |
| 5 Police/missions/audio/save/menus | Done. All three missions completed end to end in an automated test. |
| 6 Deploy + report | Done. |

## Numbers

Real GPU (Apple M2, Chrome, built-in browser, 1024×768 CSS px at DPR 2, Nathan Road at night):

| Preset | Render buffer | Frame time (update + render) | ≈ fps | Draw calls | Triangles |
|---|---|---|---|---|---|
| Low | 768×576 | 3.8–4.7 ms | 210–265 | ~110 | ~0.58 M |
| Medium | 1024×768 | 4.4–4.8 ms | 205–230 | 145–160 | ~0.60–0.63 M |
| High | 1536×1152 | 9.6–10.9 ms | 90–105 | 180–190 | ~0.65 M |

(These are GPU-synchronised timings with vsync off; on a 60 Hz screen every preset holds 60 fps on an M2. Per-frame game logic is ~5–6 ms on low, mostly physics and traffic.)

Headless swiftshader run (`scripts/shoot.py`, medium): night 140–165 draw calls / 0.61–0.64 M tris; day 218–234 calls / 0.89–0.92 M tris (extra shadow pass). JS heap 58–65 MB. Load to playable ≈ 4.5 s locally.

Download: first load ≈ 6.4 MB total (JS 5.0 MB, 1.9 MB gzipped — mostly the Rapier WASM; data 1.4 MB; font 0.1 MB). Well under the 60 MB first-load and 900 MB site budgets; no file near 95 MB.

Tests: `npm run typecheck`, `npm run build`, `npm test` (5 data-integrity tests: chunk files, building heights, road graph, mission targets, size budget) all pass.

## Screenshots

`docs/shots/`: real-GPU Nathan Road at night (high), plus headless captures of Shanghai Street and Argyle Street at night, Nathan Road by day and an aerial view.

## Last round of fixes (worst issues found in screenshots/tests)

1. Rain drew 30 m streaks when a drop wrapped around; each streak now wraps as a unit and fades near the camera.
2. Light-box signs and wet roads were blown out (white signs, white day roads, one big coloured puddle blob); emissive levels, puddle gloss, pavement tone and day exposure were lowered.
3. Police cars got stuck or flipped and never arrived; units now spawn on separate lanes heading toward the player, and are re-placed when flipped, jammed or far behind out of sight.
4. Mission markers were drawn before their positions were snapped to footways, and two delivery drops were inside buildings; both fixed. The tail minibus now backs up and recovers if jammed.
5. A dark unexplained box on Argyle Street was the real LandsD MTR Mong Kok station entrance; it now has the red station band. LandsD footbridges (88 segments) are now drawn.

## Known limitations (honest)

- The official LandsD 3D Visualisation Map glTF (textured buildings) and the LandsD 3D Tiles API could not be reached from the build environment, so sheet IDs were **not** looked up and buildings are extruded from real footprints and heights with procedural facades. If you download the right sheets yourself, `scripts/build_district.py` is the place to swap them in.
- OSM coverage is a small extract around the Nathan/Argyle core; other streets are derived from the open space between LandsD buildings and assumed two-way.
- Footbridge deck height is assumed (5.6 m) because the pedestrian network is 2D; footbridges and their stairs are not walkable.
- One shadow map follows the player (not cascaded). No glTF-Transform/KTX2 or 3d-tiles-renderer, since no glTF/3D Tiles source was available.
- All businesses, sign text, vehicles, people and missions are invented. No GTA names or assets.

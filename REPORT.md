# Neon Harbour: Mong Kok — build report

Live: https://ho-chai-kwok.github.io/neon-harbour-3d/ (redirects to `/play/`). The earlier Cesium ion / Google 3D Tiles view was removed on 24 December 2026; everything is built from Hong Kong Government open data and OpenStreetMap.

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

## Playtest fixes (23 December 2026)

From the playtest report, steps 1 and 2 of its recommended order:

| # | Fault | Fix | Checked |
|---|---|---|---|
| 1 | Walking controls reversed | Removed the extra half-turn in the camera yaw passed to the player | W/A/S/D move forward/left/back/right at 4 camera angles |
| 2 | Minimap upside down | Map rotates by the camera yaw; N label corrected | A blip straight ahead draws above the centre at 4 angles |
| 3 | Road network in pieces | New `node_network` step in the pipeline: road ends joined to nearby roads (no link through buildings), every crossing split into a junction, leftover fragments flagged `isolated` and left out of traffic | 1 connected drivable network (was 65+ groups); 165 of 200 one-way-respecting random routes found (was 15–16); `scripts/road_stats.py` |
| 4 | Police often never reach you | Police route over the whole network and may drive against one-way streets; waypoints behind the car are dropped; blocking traffic pulls out of the way off-screen | 5-star arrest at 5 of 6 test spots within 60 s (was 3 of 6) |
| 5 | E does nothing in a car at a job | Jobs can be started from a car; E elsewhere still exits | Delivery started from a taxi |
| 6 | Getaway needs no getaway | Now: get a car, lose the police, then reach a van on Tong Mi Road in the car with no stars. The boat and harbour were dropped because the map has no water yet | Fails on foot and with police on you, passes in a car once clear |
| 7 | The Tail can end at once | Minibus route picked from the best of up to 24 tries, aiming for 650 m or more, on the connected network | 6 of 6 runs lasted the full ~95 s (366–836 m) |
| 8 | Hanging signs mirrored | Correct texture direction on both faces, single-sided material | Nathan Road signs read correctly from both directions |
| 9 | Parked cars sink | Driverless cars keep their suspension updated | Parked and driven taxis sit at the same height |
| 10 | J does nothing | J opens a job list (pay, distance, direction, status); M opens a full-screen north-up map | Both open and close; Esc closes them |

Not done here: steps 3–5 of the report (danger and purpose, a bigger map, new character models) are new features rather than fixes.

## Open-world update (23 December 2026)

- **Combat:** fists, bat, knife, pistol, SMG and shotgun. Right-click (or Ctrl) to aim over the shoulder with a crosshair, left-click to attack or fire, Q or 1–6 to switch. Bullets hit people, police officers and cars; headshots do more damage. Gunfire makes the street panic.
- **People can die and fight back:** pedestrians fall and stay down, sometimes drop cash, and scream; tough ones get up and come back at you. Gangs hang about on four corners and attack together if you start something or point a gun at them.
- **Crime and police:** assault and gunfire with witnesses give 1 star, a robbery 1, a shop hold-up 2, a killing 2+, killing an officer 3+. Patrol cars now drop officers on foot: at 1–2 stars they run in to arrest you, at 3+ they keep their distance and shoot. Busted means bail and losing your guns; wasted means a clinic bill.
- **Robbery:** aim a gun at someone for half a second and they put their hands up; press E to take their wallet. Do it to a shopkeeper and you empty the till (once every five minutes per shop).
- **Enterable places (E at the green ring):** Fook Sing Cafe (milk tea, pineapple buns, noodles: restores health), Ho Wan 24h Mart (snacks, first-aid kit), Tai Hing Hardware (bat, knife), Jeuk Yau Mahjong Parlour (Old Ghost sells guns and ammo), Granny's Wonton Noodles.
- **Strangers:** press E next to anyone to talk. Choices: ask if they need help, ask for change, insult them, leave. Some ask a favour: catch a bag snatcher, find a lost cat, run an envelope, collect a debt, or give someone a lift to the clinic.
- **Nine jobs (J):** the original three plus Debt Collection, Turf War, Midnight Run (checkpoint race), Night Shift (three taxi fares), Cash Van (stop an armoured van, grab the bags, lose four stars) and Loose End (a hit on a man with two bodyguards).
- Everything is invented and stylised: no gore, no real people, no GTA names or assets.

## Retest fixes (23 December 2026, evening)

| Problem | Fix | Checked |
|---|---|---|
| Turf War close to unwinnable | Three waves of two, walking in from 30–40 m; gang hits are softer (bat 9, knife 11, fists 5, ×0.7 in this job) with a wind-up and 1.3–1.8 s between swings | Standing still: first hit after 7–9 s, survived 22–24 s (was dead in ~3 s) |
| Midnight Run had almost no clock | One race clock starts at the first checkpoint and runs to the finish (25 s + route length ÷ 13 m/s) | Idling after checkpoint 1 fails the race after 76 s |
| Two actions on one key | Tai Hing Hardware's door moved 40 m away from The Tail's marker, the cafe door away from Rush Delivery's; jobs ignore an E press already used by a door | Nearest door-to-marker distance now 18.6 m; E at the hardware door only enters the shop |
| Gun arm doesn't lift when aiming | Aiming pose applied after the walk animation | Right arm at −1.69 rad (raised) while walking and aiming |
| Shops washed out by day | Indoors: no sun, fixed sky light, fixed exposure, softer fill | Cafe looks the same at 13:00 and 22:30 |
| Unlimited begging | Each person can be asked once | 30 asks of one person paid at most once |
| Loose End in the wrong place | Target and text now at Langham Place's Argyle Street side | Spawn point 40 m from the Langham Place block centre |
| Getaway still hard | Police cars are only spawned or re-placed around where they last saw you, never around a hidden player | Escaping 220 m out of sight cleared 3 stars at 6 of 6 spots in 45–86 s, no arrests |
| No pause on job list or map | Game clock, police, traffic and timers stop while either is open | Clock and police cars frozen with M or J open, resume on close |

## Kowloon update (24 December 2026)

**Still-to-fix table from the 22:21 retest**

| Problem | Fix | Checked |
|---|---|---|
| Police interrupt Turf War | Police are cleared and held back (crimes don't raise the level) from the first wave until the last attacker is down | Gunfire and kills during the fight: 0 stars throughout; a kill afterwards gives 2 stars as normal |
| Police can't finish near Soy Street | That spot is in the pedestrian streets, 40–50 m from the nearest road. Patrol cars now drop officers when they reach the closest road point; officers route along the pavements (A* over the footway network, which is now properly joined up: 1 main piece instead of 820) and walk through arcades; arrest works at arm's reach regardless of sight line | At (150, 90): 1 star ended in arrest (80 s), 3 stars and 5 stars ended in death (57–70 s and 43–53 s) |
| Gun in the left hand | The rig's "right" arm was the character's left; weapons and the aim pose now use the correct arm | Pistol sits 0.27 m to the character's right while aiming |

**Bigger map:** the playable area now runs from Mong Kok south through Yau Ma Tei and Jordan to the Tsim Sha Tsui
waterfront: about 1.24 km × 3.26 km (4 km², 476 blocks of 100 m, 5,176 LandsD buildings, 71 km of drivable road,
one connected network).

**Loading on approach:** only the blocks within view distance of the start are downloaded before play (77 of 476);
the rest stream in nearest-first as you move. Beyond the detail range each 300 m tile shows simplified buildings so
the city never ends in empty ground. Street furniture and markings are split into 150 m tiles and hidden past view
distance.

**Map edge:** solid walls along the land edge with an on-screen "Edge of the map" warning; a sea wall with railings
along the harbour; animated water out to a far shore of generic towers and hills. The minimap and full map show the
whole area (roads straight away, buildings as they load), the water and the edge.

**Not done yet:** Central and the cross-harbour tunnel; most streets south of Mong Kok are guessed two-way
centrelines (no OpenStreetMap lanes or one-way data there yet); bus stops and OSM signal positions only exist in
Mong Kok (signals elsewhere come from LandsD signalised crossings).

## Known limitations (honest)

- The official LandsD 3D Visualisation Map glTF (textured buildings) and the LandsD 3D Tiles API could not be reached from the build environment, so sheet IDs were **not** looked up and buildings are extruded from real footprints and heights with procedural facades. If you download the right sheets yourself, `scripts/build_district.py` is the place to swap them in.
- OSM coverage is a small extract around the Nathan/Argyle core; other streets are derived from the open space between LandsD buildings and assumed two-way.
- Footbridge deck height is assumed (5.6 m) because the pedestrian network is 2D; footbridges and their stairs are not walkable.
- One shadow map follows the player (not cascaded). No glTF-Transform/KTX2 or 3d-tiles-renderer, since no glTF/3D Tiles source was available.
- All businesses, sign text, vehicles, people and missions are invented. No GTA names or assets.

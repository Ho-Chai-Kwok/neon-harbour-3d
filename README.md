# Neon Harbour: Kowloon

An original open-world game in a realistic Kowloon, Hong Kong (Mong Kok, Yau Ma Tei, Jordan and Tsim Sha Tsui down to Victoria Harbour), playable in the browser.

**Play:** https://ho-chai-kwok.github.io/neon-harbour-3d/

- 750 m x 600 m of real streets around Nathan Road and Argyle Street, built from Hong Kong government open
  data: 1,360 building blocks with their real footprints and heights, the real pavements and crossings.
- Rebuilt street level: shopfronts, Traditional Chinese neon signs (invented names), roller shutters,
  stair entrances, market stalls, AC units, laundry poles, bamboo scaffolding, railings, lamps, signals,
  bus and minibus stops, bilingual street signs and road markings ("望右 LOOK RIGHT"), yellow box junctions.
- Humid night by default, rain and wet roads, day/night cycle, Low/Medium/High graphics.
- Walk, sprint, jump, drive (raycast suspension, handbrake, damage), traffic that keeps left and stops at
  red lights, pedestrians who wait for the green man and run from danger.
- Five-level police alert with line of sight, search area and cooldown; three missions; money, health,
  save, gamepad.

Controls: WASD move · mouse look · Shift sprint · Space jump / handbrake · E enter or exit a vehicle ·
F or click punch · H horn · R reset car · M map zoom · Esc menu.

Optional: the earlier Google photoreal view is at `/google/` (needs your own Cesium ion token).

## Credits
Contains data from the Lands Department and the Transport Department, HKSAR Government (CSDI Portal /
DATA.GOV.HK). Map data © OpenStreetMap contributors (ODbL). See DATA.md and ASSETS.md.

## Build
See `scripts/README.md`. Source: `game/` (TypeScript, Vite, three.js, Rapier). Docs: PLAN.md, DATA.md,
ASSETS.md, REPORT.md.

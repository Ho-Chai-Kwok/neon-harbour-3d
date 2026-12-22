# Assets and licences

| Asset | Source | Licence |
|---|---|---|
| Building facades (windows, floors, grime, lit rooms) | Procedural GLSL, `game/src/world/buildings.ts` | Self-made (repo licence) |
| Asphalt, puddles, paving, kerbs | Procedural GLSL, `game/src/world/ground.ts` | Self-made |
| Shop signs, hanging neon signs, shop interiors, shutters, stair entrances, stalls, road text, street plates | Generated with Canvas 2D at load time, `game/src/world/atlases.ts`; all shop names invented | Self-made |
| Street furniture (lamps, railings, signals, bins, bus/minibus stops, AC units, laundry poles, bamboo scaffolding) | Built from primitives in code | Self-made |
| Vehicles (red taxi, double-decker bus, green/red minibus, cars, van, police car) | Built from primitives in code, `game/src/vehicles/models.ts`; no real makes or operator logos | Self-made |
| People | Low-poly primitives, `game/src/world/people.ts` | Self-made |
| Sky, rain, environment maps | Procedural | Self-made |
| Audio (engine, rain, crowd, traffic, crossing beeps, siren, hits) | Synthesised with WebAudio, `game/src/game/audio.ts` | Self-made |
| Font `game/public/fonts/nhtc.woff2` | Noto Sans TC Black, subset to the characters used (`scripts/subset_font.py`), from npm `@expo-google-fonts/noto-sans-tc` | SIL Open Font License 1.1 |
| three.js | npm | MIT |
| Rapier (`@dimforge/rapier3d-compat`) | npm | Apache-2.0 |
| Vite, TypeScript | npm | MIT / Apache-2.0 |

No third-party images, models or sounds are included.

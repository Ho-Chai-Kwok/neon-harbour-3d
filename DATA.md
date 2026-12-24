# Data sources and terms

All map data is baked into static files in `game/public/data/` by `python3 scripts/build_district.py`.
No API key is needed at runtime. Source files are in `sources/`.

| Data | Provider | How obtained | Terms |
|---|---|---|---|
| Building footprints, base/top heights (mPD), names | Lands Department, HKSAR Government, CSDI Portal dataset `landsd_rcd_1637211194312_35158` | `sources/landsd/*_buildings.parquet`, as bundled in the MIT-licensed ShadeWalk HK repository (github.com/Yang1107-wzy/shadewalk, `demo_data/`) | DATA.GOV.HK Terms and Conditions / CSDI Portal terms: free use for commercial and non-commercial purposes; must identify the Government and the website as the source and acknowledge its IP rights |
| 3D Pedestrian Network (footways, crossings, footbridges, street names) | Lands Department, HKSAR Government, CSDI dataset `landsd_rcd_1637222018065_52265` | `sources/landsd/mong_kok_pedestrian.parquet` and `sources/landsd/ytm_pedestrian.parquet` (Yau Tsim Mong, `demo_data/yau_tsim_mong/edges.parquet` in the same repository) | As above |
| Road-rule layers: no-stopping restrictions, bus lanes, pedestrian zones | Transport Department, HKSAR Government (DATA.GOV.HK) | Extracted to `sources/td/mongkok_td.geojson` by `scripts/extract_td.py` from `road-rules.pmtiles` published in github.com/williamchong/hk-traffic-sign-map (that project's code is GPL-3.0; its PMTiles file is not redistributed here, download it into `sources/td/` to re-run) | DATA.GOV.HK Terms and Conditions |
| Roads (lanes, one-way), traffic signals, bus stops | © OpenStreetMap contributors | `sources/osm/mongkok.osm`, an OSM extract published in github.com/YohannaWANG/Traffic_scenario_construction | Open Database Licence (ODbL) 1.0: attribution "© OpenStreetMap contributors"; derived database (roads.json) is offered under ODbL |
| Optional Google view (`google/`) | Google Photorealistic 3D Tiles via Cesium ion | Streamed with the player's own token; not downloaded, traced or used for the Mong Kok game | Google/Cesium terms; attribution shown in that view |

Terms were checked against the provider pages available at build time: the CSDI 3D Spatial Data API page
states the data may be browsed, downloaded, distributed and reproduced for commercial and non-commercial
purposes free of charge, on condition of the Terms of Use, identifying the Government and the website as the
source. Re-check before any commercial release.

Derived, not measured: the harbour outline is worked out from where footways and buildings stop (land = within
14 m of a footway or 8 m of a building, closed by 35 m); streets outside the small OpenStreetMap extract around
Nathan Road / Argyle Street are centrelines guessed from the open space between kerbs (assumed two-way). The
far shore across the harbour is generic, procedurally placed towers and hills, not a model of Hong Kong Island.

Not used: Google Street View, Google 3D Tiles imagery (no tracing, texturing or training from them).

Credits are shown in the in-game Credits screen and in README.md.

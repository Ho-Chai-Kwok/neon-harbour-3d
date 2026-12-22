# Pipeline

One command rebuilds all game data from `sources/`:

```
pip install geopandas shapely pyproj scikit-image rasterio fonttools brotli pmtiles mapbox-vector-tile
python3 scripts/build_district.py      # buildings, sidewalks, crossings, roads, skyline -> game/public/data
python3 scripts/subset_font.py         # Noto Sans TC subset -> game/public/fonts/nhtc.woff2
cd game && npm ci && npm run build     # -> ../play (served by GitHub Pages)
```

Optional: `python3 scripts/extract_td.py` re-extracts the Transport Department layers (needs
`sources/td/road-rules.pmtiles`, see DATA.md).

`python3 scripts/shoot.py /tmp/shots medium` opens the built game in headless Chrome and saves the
5 fixed eye-level cameras by day and night, with renderer stats and console errors.

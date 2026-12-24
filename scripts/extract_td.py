"""Extract Transport Department road-rule layers (speed-limit road centrelines with direction,
bus lanes, no-stopping kerbs, pedestrian zones) for the Mong Kok area from road-rules.pmtiles
(built by williamchong/hk-traffic-sign-map from TD open data) into GeoJSON in WGS84."""
import gzip, json, math, os, sys
from pmtiles.reader import Reader, MmapSource
import mapbox_vector_tile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = os.path.join(ROOT, 'sources', 'td', 'road-rules.pmtiles')
out = os.path.join(ROOT, 'sources', 'td', 'mongkok_td.geojson')
LAT0, LON0, R = 22.3075, 114.1720, 0.022   # Mong Kok down to the Tsim Sha Tsui waterfront
r = Reader(MmapSource(open(src, 'rb')))
Z = 15
def t2ll(x, y, z):
    n = 2 ** z
    lon = x / n * 360 - 180
    lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / n))))
    return lat, lon
def ll2t(lat, lon, z):
    n = 2 ** z
    return int((lon + 180) / 360 * n), int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)
x0, y0 = ll2t(LAT0 + R, LON0 - R * 0.75, Z); x1, y1 = ll2t(LAT0 - R, LON0 + R * 0.75, Z)
feats = []
for tx in range(x0, x1 + 1):
    for ty in range(y0, y1 + 1):
        d = r.get(Z, tx, ty)
        if not d: continue
        try: d = gzip.decompress(d)
        except Exception: pass
        tile = mapbox_vector_tile.decode(d, default_options={'y_coord_down': True})
        lat_n, lon_w = t2ll(tx, ty, Z); lat_s, lon_e = t2ll(tx + 1, ty + 1, Z)
        for layer, v in tile.items():
            ext = v.get('extent', 4096)
            def conv(c):
                return [lon_w + c[0] / ext * (lon_e - lon_w), lat_n + c[1] / ext * (lat_s - lat_n)]
            for f in v['features']:
                g = f['geometry']
                if g['type'] == 'LineString': coords = [conv(c) for c in g['coordinates']]
                elif g['type'] == 'MultiLineString': coords = [[conv(c) for c in l] for l in g['coordinates']]
                elif g['type'] == 'Polygon': coords = [[conv(c) for c in l] for l in g['coordinates']]
                elif g['type'] == 'MultiPolygon': coords = [[[conv(c) for c in l] for l in p] for p in g['coordinates']]
                else: continue
                p = dict(f['properties']); p['layer'] = layer
                feats.append({'type': 'Feature', 'properties': p, 'geometry': {'type': g['type'], 'coordinates': coords}})
json.dump({'type': 'FeatureCollection', 'features': feats}, open(out, 'w'), ensure_ascii=False)
from collections import Counter
print(len(feats), Counter(f['properties']['layer'] for f in feats))

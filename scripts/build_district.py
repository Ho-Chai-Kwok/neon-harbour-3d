#!/usr/bin/env python3
"""Neon Harbour data pipeline: Mong Kok, Yau Ma Tei and Tsim Sha Tsui, down to Victoria Harbour.

Reproducible with one command:  python3 scripts/build_district.py
(see scripts/README.md for where the source files come from)

Sources (all open data, see DATA.md):
  - LandsD building footprints + heights (mPD)        sources/landsd/mong_kok_buildings.parquet
  - LandsD 3D Pedestrian Network (footways, crossings) sources/landsd/mong_kok_pedestrian.parquet
  - LandsD buildings for the wider Yau Tsim Mong area   sources/landsd/ytm_buildings.parquet (skyline)
  - OpenStreetMap extract around Nathan Rd / Argyle St  sources/osm/mongkok.osm (roads, lanes, signals, stops)

Everything is converted to ONE local frame: metres, Y up, X = east, Z = south,
origin at the Nathan Road / Argyle Street junction. Source CRS: HK1980 Grid (EPSG:2326)
for LandsD; WGS84 (EPSG:4326) for OSM, reprojected with pyproj.

Output: game/public/data/  (meta.json, chunks/<i>_<j>.json, streets.json, skyline.json, roads.json)
"""
import json, math, os, sys, hashlib, xml.etree.ElementTree as ET
from collections import defaultdict

import geopandas as gpd
import pandas as pd
import pyproj
from shapely.geometry import (LineString, MultiLineString, MultiPolygon, Point, Polygon, box,
                              mapping)
from shapely.ops import unary_union, linemerge

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'sources')
OUT = os.path.join(ROOT, 'game', 'public', 'data')

# District: 750 m x 600 m centred on the Nathan Road / Argyle Street junction (HK1980 grid).
E0, N0 = 835496.4, 820026.6          # computed from OSM way intersection, see PLAN.md
HALF_X, HALF_Z = 375.0, 300.0      # the original Mong Kok block (kept for labels and checks)
# playable area: Mong Kok (north) to the Tsim Sha Tsui waterfront (south), local metres
MINX, MAXX, MINZ, MAXZ = -480.0, 760.0, -300.0, 2960.0
MARGIN = 60.0                        # buildings this far outside still get full detail (edge of view)
CHUNK = 100.0
GROUND_MPD = 5.0                     # typical Mong Kok street level (median base mPD of street blocks)

to_hk = pyproj.Transformer.from_crs(4326, 2326, always_xy=True)


def L(e, n):
    """HK1980 grid -> local frame (x east, z south)."""
    return (round(e - E0, 2), round(-(n - N0), 2))


def ring(coords):
    return [list(L(e, n)) for e, n in coords]


def poly_rings(p):
    p = p.buffer(0)
    if p.is_empty:
        return []
    geoms = p.geoms if isinstance(p, MultiPolygon) else [p]
    out = []
    for g in geoms:
        if g.area < 1.0:
            continue
        out.append({'outer': ring(list(g.exterior.coords)[:-1]),
                    'holes': [ring(list(h.coords)[:-1]) for h in g.interiors if Polygon(h).area > 1.0]})
    return out


def lines_of(g):
    if g.is_empty:
        return []
    if isinstance(g, LineString):
        return [g]
    if isinstance(g, MultiLineString):
        return list(g.geoms)
    if hasattr(g, 'geoms'):
        out = []
        for x in g.geoms:
            out += lines_of(x)
        return out
    return []


# Mong Kok street names, English -> Traditional Chinese (official names).
STREET_TC = {
    'Nathan Road': '彌敦道', 'Argyle Street': '亞皆老街', 'Portland Street': '砵蘭街',
    'Shanghai Street': '上海街', 'Reclamation Street': '新填地街', 'Canton Road': '廣東道',
    'Sai Yeung Choi Street South': '西洋菜南街', 'Sai Yeung Choi Street North': '西洋菜北街',
    'Tung Choi Street': '通菜街', 'Fa Yuen Street': '花園街', 'Sai Yee Street': '洗衣街',
    'Soy Street': '豉油街', 'Shantung Street': '山東街', 'Nelson Street': '奶路臣街',
    'Dundas Street': '登打士街', 'Bute Street': '弼街', 'Mong Kok Road': '旺角道',
    'Fife Street': '快富街', 'Hong Lok Street': '康樂街', 'Kwong Wa Street': '廣華街',
    'Yim Po Fong Street': '染布房街', 'Hak Po Street': '黑布街', 'Tong Mi Road': '塘尾道',
    'Ferry Street': '渡船街', 'Prince Edward Road West': '太子道西', 'Luen Wan Street': '聯運街',
    'Thistle Street': '地士道街', 'Arran Street': '鴉蘭街', 'Boundary Street': '界限街',
    'Playing Field Road': '運動場道', 'Flower Market Road': '花墟道', 'Yuen Po Street': '園圃街',
    'Sai Yee Street Garden': '洗衣街花園', 'Mong Kok Road Interchange': '旺角道',
    'Luen Wan Street': '聯運街', 'Tai Kok Tsui Road': '大角咀道', 'Anchor Street': '晏架街',
    'Sycamore Street': '詩歌舞街', 'Pine Street': '杉樹街', 'Oak Street': '橡樹街',
    'Larch Street': '洋松街', 'Elm Street': '榆樹街', 'Ivy Street': '埃華街',
    'Beech Street': '櫸樹街', 'Cherry Street': '櫻桃街', 'Bedford Road': '必發道',
    'Lai Chi Kok Road': '荔枝角道', 'Embankment Road': '基堤道', 'Waterloo Road': '窩打老道',
    'Pitt Street': '碧街', 'Kansu Street': '甘肅街', 'Hamilton Street': '咸美頓街',
    'Wing Sing Lane': '永星里', 'Tung Kun Street': '東莞街', 'Saigon Street': '西貢街',
    'Man Ming Lane': '文明里', 'Tak Shing Street': '德成街',
    # Yau Ma Tei, Jordan, Tsim Sha Tsui
    'Jordan Road': '佐敦道', 'Austin Road': '柯士甸道', 'Salisbury Road': '梳士巴利道', 'Peking Road': '北京道',
    'Haiphong Road': '海防道', 'Kimberley Road': '金巴利道', 'Granville Road': '加連威老道', 'Cameron Road': '金馬倫道',
    'Carnarvon Road': '加拿分道', 'Hankow Road': '漢口道', 'Ashley Road': '亞士厘道', 'Lock Road': '樂道',
    'Middle Road': '中間道', 'Mody Road': '麼地道', 'Chatham Road South': '漆咸道南', 'Hanoi Road': '河內道',
    'Prat Avenue': '寶勒巷', 'Hart Avenue': '赫德道', 'Observatory Road': '天文臺道', 'Humphreys Avenue': '堪富利士道',
    'Bowring Street': '寶靈街', 'Pilkem Street': '庇利金街', 'Parkes Street': '白加士街', 'Woosung Street': '吳松街',
    'Temple Street': '廟街', 'Ning Po Street': '寧波街', 'Pak Hoi Street': '北海街', 'Public Square Street': '眾坊街',
    'Gascoigne Road': '加士居道', 'Battery Street': '炮台街', 'Shek Lung Street': '石龍街', 'Kowloon Park Drive': '九龍公園徑',
    'Nanking Street': '南京街', 'Cheong Lok Street': '長樂街', 'Kwun Chung Street': '官涌街', 'Bowring': '寶靈街',
    'Hillwood Road': '山林道', 'Kimberley Street': '金巴利街', 'Knutsford Terrace': '諾士佛臺', 'Mody Lane': '麼地里',
    'Avenue of Stars': '星光大道', 'Tsim Sha Tsui Promenade': '尖沙咀海濱長廊', 'Star Ferry': '天星碼頭',
}


def derive_streets(near, sidewalk, bunion, osm_lines):
    """Centrelines of the open street space (between kerbs) by raster skeletonisation.
    Used only where OSM has no road in our extract; marked cls='derived' (two-way, 1 lane each way)."""
    import numpy as np
    from rasterio import features
    from rasterio.transform import from_origin
    from skimage.morphology import skeletonize, remove_small_objects
    res = 0.5
    minx, miny, maxx, maxy = near.bounds
    W, H = int((maxx - minx) / res), int((maxy - miny) / res)
    tf = from_origin(minx, maxy, res, res)
    blocked = unary_union([sidewalk, bunion])
    open_ = near.difference(blocked).buffer(-1.0)   # streets narrower than ~2 m are lanes, not roads
    if open_.is_empty:
        return []
    m = features.rasterize([(open_, 1)], out_shape=(H, W), transform=tf, dtype='uint8').astype(bool)
    m = remove_small_objects(m, max_size=400)
    sk = skeletonize(m)
    # graph tracing on the 8-neighbour skeleton
    ys, xs = np.nonzero(sk)
    pix = set(zip(ys.tolist(), xs.tolist()))
    nb = lambda p: [(p[0] + dy, p[1] + dx) for dy in (-1, 0, 1) for dx in (-1, 0, 1) if (dy or dx) and (p[0] + dy, p[1] + dx) in pix]
    deg = {p: len(nb(p)) for p in pix}
    ends = {p for p, d in deg.items() if d != 2}
    seen_e = set(); paths = []
    for s0 in ends:
        for n1 in nb(s0):
            if (s0, n1) in seen_e: continue
            path = [s0, n1]; prev, cur = s0, n1
            while cur not in ends:
                nxt = [q for q in nb(cur) if q != prev and q not in path[-3:]]
                if not nxt: break
                prev, cur = cur, nxt[0]; path.append(cur)
            seen_e.add((s0, n1)); seen_e.add((path[-1], path[-2]))
            paths.append(path)
    osm_u = unary_union(osm_lines).buffer(7.0) if osm_lines else Polygon()
    edge = blocked.boundary
    def street_like(ln):
        ds = [edge.distance(ln.interpolate(f, normalized=True)) for f in (0.2, 0.35, 0.5, 0.65, 0.8)]
        ds.sort()
        med = ds[2]
        return 3.2 <= med <= 19.0   # up to ~38 m kerb to kerb: Nathan Road, Salisbury Road
    out = []
    for path in paths:
        if len(path) < 4: continue
        ln = LineString([(minx + (x + 0.5) * res, maxy - (y + 0.5) * res) for y, x in path]).simplify(1.0)
        if ln.length < 14: continue
        if not osm_u.is_empty:
            if ln.intersection(osm_u).length > 0.6 * ln.length: continue
            rest = ln.difference(osm_u)
            for piece in lines_of(rest):
                if piece.length >= 14 and street_like(piece): out.append(piece)
            continue
        if street_like(ln): out.append(ln)
    return out


def node_network(roads, nodes, blocked, near, gap=14.0, snap=1.5, gap_derived=32.0):
    """Turn loose OSM + derived centrelines into one connected network.
    1) join a dangling road end to the nearest other road within `gap` m (unless the link crosses a building),
    2) split every road at every crossing with another road, not only where they share an OSM node,
    3) give coincident ends one node id, and drop short dangling spurs left by the splitting.
    Attributes (class, lanes, one-way, names) and direction of travel are kept from the source road."""
    from shapely.strtree import STRtree
    from shapely.ops import nearest_points, substring
    src = []
    for r in roads:
        pts = [nodes[n] for n in r['nodes'] if n in nodes]
        if len(pts) >= 2:
            ln = LineString(pts)
            if ln.length > 0.5: src.append([ln, r])
    lines = [x[0] for x in src]
    # endpoint degree by rounded coordinate
    key = lambda c: (round(c[0] / snap), round(c[1] / snap))
    deg = defaultdict(int)
    for ln in lines:
        deg[key(ln.coords[0])] += 1; deg[key(ln.coords[-1])] += 1
    tree = STRtree(lines)
    joined = 0
    for i, (ln, r) in enumerate(src):
        for end in (0, -1):
            c = ln.coords[end]
            if deg[key(c)] > 1: continue
            P = Point(c)
            if not near.buffer(-25).contains(P): continue      # leave roads that run off the district edge alone
            g_ = gap_derived if r['cls'] == 'derived' else gap
            best, bd = None, g_
            for j in tree.query(P.buffer(g_)):
                if j == i: continue
                d = lines[j].distance(P)
                if d < bd: best, bd = j, d
            if best is None: continue
            Q = nearest_points(lines[best], P)[0]
            link = LineString([c, Q.coords[0]])
            if link.length > 0.3 and blocked.intersects(link.buffer(0.3)): continue
            cs = list(ln.coords)
            cs = cs + [Q.coords[0]] if end == -1 else [Q.coords[0]] + cs
            ln = LineString(cs); src[i][0] = ln; joined += 1
    lines = [x[0] for x in src]
    import shapely
    merged = unary_union(shapely.set_precision(MultiLineString([list(l.coords) for l in lines]), 0.05))  # nodes the set at every intersection
    pieces = [g for g in lines_of(merged) if g.length > 0.3]
    tree = STRtree(lines)
    out = []
    for pc in pieces:
        mid = pc.interpolate(0.5, normalized=True)
        cand = tree.query(mid.buffer(1.0))
        if len(cand) == 0: continue
        j = min(cand, key=lambda k: lines[k].distance(mid))
        sl, r = src[j]
        a, b = sl.project(Point(pc.coords[0])), sl.project(Point(pc.coords[-1]))
        if a > b: pc = LineString(list(pc.coords)[::-1])
        out.append((pc, r))
    # node ids, merging ends closer than `snap`
    ids, coords = {}, []
    def nid(c):
        k = key(c)
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                kk = (k[0] + dx, k[1] + dy)
                if kk in ids and math.dist(coords[ids[kk]], c) < snap: return ids[kk]
        ids[k] = len(coords); coords.append(c); return ids[k]
    tmp = []
    for pc, r in out:
        cs = list(pc.coords)
        refs = [nid(cs[0])] + [None] * (len(cs) - 2) + [nid(cs[-1])]
        tmp.append((cs, refs, r))
    end_deg = defaultdict(int)
    for cs, refs, r in tmp: end_deg[refs[0]] += 1; end_deg[refs[-1]] += 1
    new_nodes, new_roads, dropped = {}, [], 0
    for cs, refs, r in tmp:
        L_ = LineString(cs).length
        if L_ < 8 and (end_deg[refs[0]] == 1 or end_deg[refs[-1]] == 1): dropped += 1; continue
        if refs[0] == refs[-1]: continue
        ids_out = []
        for i, c in enumerate(cs):
            if refs[i] is not None and 0 < i < len(cs) - 1: pass
            if i == 0 or i == len(cs) - 1:
                k = f'j{refs[i]}'; new_nodes[k] = coords[refs[i]]
            else:
                k = f'j{refs[0]}_{refs[-1]}_{len(new_roads)}_{i}'; new_nodes[k] = c
            ids_out.append(k)
        rr = dict(r); rr['nodes'] = ids_out
        new_roads.append(rr)
    # mark pieces that are not connected to the main network: drawn on the ground but not used for traffic
    adj = defaultdict(set)
    for rr in new_roads: adj[rr['nodes'][0]].add(rr['nodes'][-1]); adj[rr['nodes'][-1]].add(rr['nodes'][0])
    comp = {}
    for s0 in adj:
        if s0 in comp: continue
        st = [s0]; comp[s0] = s0
        while st:
            u = st.pop()
            for v in adj[u]:
                if v not in comp: comp[v] = s0; st.append(v)
    size = defaultdict(int)
    for v in comp.values(): size[v] += 1
    main_c = max(size, key=size.get)
    iso = 0
    for rr in new_roads:
        if comp[rr['nodes'][0]] != main_c: rr['isolated'] = True; iso += 1
    # isolated pieces that were only guessed from open space are dropped (they were usually courtyards or car parks)
    before = len(new_roads)
    new_roads = [rr for rr in new_roads if not (rr.get('isolated') and rr['cls'] == 'derived')]
    print(f'road network: {len(roads)} ways -> {before} noded segments, {joined} gaps joined, {dropped} spurs dropped, {iso} isolated, {before - len(new_roads)} isolated guesses dropped')
    return new_roads, new_nodes


def main():
    os.makedirs(os.path.join(OUT, 'chunks'), exist_ok=True)
    # the whole playable rectangle, in HK1980 (north is +N, our z is south)
    full = box(E0 + MINX, N0 - MAXZ, E0 + MAXX, N0 - MINZ)
    # ---------------- pedestrian network (Mong Kok file + the Yau Tsim Mong file, de-duplicated) ----------------
    P1 = gpd.read_parquet(os.path.join(SRC, 'landsd', 'mong_kok_pedestrian.parquet')).to_crs(2326)
    P2 = gpd.read_parquet(os.path.join(SRC, 'landsd', 'ytm_pedestrian.parquet')).to_crs(2326)
    P2 = P2[~P2.route_id.isin(set(P1.route_id))]
    P = gpd.GeoDataFrame(pd.concat([P1[['route_id', 'kind', 'location', 'name', 'geometry']], P2[['route_id', 'kind', 'location', 'name', 'geometry']]], ignore_index=True), crs=2326)
    # ---------------- land and sea ----------------
    # land = everywhere people walk or buildings stand, closed up; sea = what is left that reaches the harbour
    Ball = gpd.read_parquet(os.path.join(SRC, 'landsd', 'ytm_buildings.parquet')).to_crs(2326)
    big = box(E0 + MINX - 400, N0 - MAXZ - 700, E0 + MAXX + 400, N0 - MINZ + 100)
    land = unary_union([g.buffer(14, resolution=4) for g in P.geometry if g is not None and g.intersects(big)] +
                       [g.buffer(8, resolution=4) for g in Ball.geometry if g is not None and g.intersects(big)])
    land = land.buffer(35, resolution=4).buffer(-35, resolution=4)
    sea_all = big.difference(land)
    south_edge = box(big.bounds[0], big.bounds[1], big.bounds[2], big.bounds[1] + 50)
    sea = unary_union([g for g in (sea_all.geoms if hasattr(sea_all, 'geoms') else [sea_all]) if g.intersects(south_edge) and g.area > 20000])
    sea = sea.simplify(2.0)
    district = full.difference(sea).buffer(0)
    if isinstance(district, MultiPolygon):
        district = max(district.geoms, key=lambda g: g.area)
    district = district.simplify(1.5)
    near = district.buffer(MARGIN, join_style=2)

    # ---------------- buildings ----------------
    B1 = gpd.read_parquet(os.path.join(SRC, 'landsd', 'mong_kok_buildings.parquet')).to_crs(2326)
    B2 = Ball[~Ball.BuildingID.isin(set(B1.BuildingID))]
    B = gpd.GeoDataFrame(pd.concat([B1, B2], ignore_index=True), crs=2326)
    B = B[B.BuildingBlockType.isin(['Tower', 'Podium', 'Open-sided Structure'])]
    B = B[B.intersects(near)].copy()
    # dedupe identical footprints (LandsD sometimes lists the same block twice)
    seen = set()
    keep = []
    for i, r in B.iterrows():
        k = hashlib.md5((r.geometry.simplify(0.5).wkt[:400] + str(round(r.height or 0, 1))).encode()).hexdigest()
        keep.append(k not in seen)
        seen.add(k)
    B = B[keep]

    chunks = defaultdict(list)
    collide = defaultdict(list)
    far_lod = []
    n_b = 0
    for _, r in B.iterrows():
        g = r.geometry.buffer(0)
        if g.is_empty:
            continue
        parts = g.geoms if isinstance(g, MultiPolygon) else [g]
        bm = float(r.base_mpd) if r.base_mpd == r.base_mpd and r.base_mpd is not None else GROUND_MPD   # NaN-safe
        hh = float(r.height) if r.height == r.height and r.height is not None else 0.0
        top = bm + hh if hh > 0 else bm + 9
        base = bm
        y0 = round(max(0.0, base - GROUND_MPD), 2) if base - GROUND_MPD > 1.5 else 0.0
        h = round(top - GROUND_MPD - y0, 2)
        if h < 2.0:
            continue
        for p in parts:
            if p.area < 4:
                continue
            ps = p.simplify(0.25, preserve_topology=True)
            c = ps.centroid
            cx, cz = L(c.x, c.y)
            key = f'{math.floor((cx - MINX) / CHUNK)}_{math.floor((cz - MINZ) / CHUNK)}'
            kind = 'podium' if r.BuildingBlockType == 'Podium' else (
                'open' if r.BuildingBlockType == 'Open-sided Structure' else
                ('tower' if h > 45 else 'tonglau'))
            seed = int(r.BuildingID) % 100000
            chunks[key].append({
                'id': int(r.BuildingID), 'k': kind, 'y': y0, 'h': h, 's': seed,
                'p': ring(list(ps.exterior.coords)[:-1]),
                'n': (r.BuildingNameTC if isinstance(r.BuildingNameTC, str) else '')[:20],
                'ne': (r.BuildingNameEN if isinstance(r.BuildingNameEN, str) else '')[:40],
            })
            # collision: simplified harder, convex hull for tiny or very complex blocks
            pc = p.simplify(0.8, preserve_topology=True)
            if len(pc.exterior.coords) > 40:
                pc = pc.convex_hull if pc.convex_hull.area < pc.area * 1.08 else p.simplify(1.5, preserve_topology=True)
            collide[key].append({'y': y0, 'h': h, 'p': ring(list(pc.exterior.coords)[:-1])})
            if h > 12 and p.area > 40:
                pf = p.simplify(1.5, preserve_topology=True)
                far_lod.append({'h': round(y0 + h, 1), 'c': key, 'p': ring(list(pf.exterior.coords)[:-1])})
            n_b += 1

    # ---------------- pedestrian network ----------------
    P = P[(P.location == 'Outdoor') & P.intersects(near)]
    foot_kinds = {'Footway', 'RunIn', 'Traffic Island', 'Park walkway', 'Ramp'}
    footways = [g for g, k in zip(P.geometry, P.kind) if k in foot_kinds]
    crossings = [(g, k) for g, k in zip(P.geometry, P.kind) if k.startswith('Crossing')]
    bridges = [g for g, k in zip(P.geometry, P.kind) if k == 'Footbridge']

    # ---------------- OSM roads ----------------
    osm = ET.parse(os.path.join(SRC, 'osm', 'mongkok.osm')).getroot()
    nodes, ntags = {}, {}
    for n in osm.iter('node'):
        e, nn = to_hk.transform(float(n.get('lon')), float(n.get('lat')))
        nodes[n.get('id')] = (e, nn)
        t = {x.get('k'): x.get('v') for x in n.iter('tag')}
        if t:
            ntags[n.get('id')] = t
    drive_cls = {'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'service', 'primary_link',
                 'secondary_link', 'tertiary_link'}
    roads = []
    road_shapes = []
    for w in osm.iter('way'):
        t = {x.get('k'): x.get('v') for x in w.iter('tag')}
        hw = t.get('highway')
        if hw not in drive_cls:
            continue
        refs = [nd.get('ref') for nd in w.iter('nd') if nd.get('ref') in nodes]
        if len(refs) < 2:
            continue
        line = LineString([nodes[r] for r in refs])
        if not line.intersects(near):
            continue
        lanes = int(t.get('lanes', '0') or 0) or {'primary': 3, 'secondary': 2, 'tertiary': 2}.get(hw, 1)
        oneway = t.get('oneway') in ('yes', '1', 'true')
        if not oneway and lanes < 2:
            lanes = 2
        name = t.get('name:en') or t.get('name') or ''
        if ' ' in name and any('\u4e00' <= ch <= '\u9fff' for ch in name):
            name = name.split(' ', 1)[-1]
        roads.append({'cls': hw, 'lanes': lanes, 'oneway': oneway, 'name': name,
                      'tc': t.get('name:zh') or STREET_TC.get(name, ''),
                      'nodes': refs})
        road_shapes.append(line.buffer(lanes * 1.6 + 0.4, cap_style=2))
    road_area = unary_union(road_shapes) if road_shapes else Polygon()

    # ---------------- sidewalks ----------------
    bunion = unary_union([g.buffer(0) for g in B.geometry if g is not None])
    foot_union = unary_union([g.buffer(1.7, cap_style=1) for g in footways])
    cross_union = unary_union([g.buffer(2.2, cap_style=2) for g, _ in crossings])
    sidewalk = unary_union([foot_union, bunion.buffer(1.2, join_style=2)])
    sidewalk = sidewalk.difference(road_area).difference(cross_union)
    sidewalk = sidewalk.buffer(0.4, join_style=2).buffer(-0.4, join_style=2)  # close slivers
    sidewalk = sidewalk.intersection(near)
    sidewalk = sidewalk.simplify(0.3)

    sw_chunks = defaultdict(list)
    for part in (sidewalk.geoms if isinstance(sidewalk, MultiPolygon) else [sidewalk]):
        # split big sidewalk polygons into 100 m tiles so they stream with the chunks
        minx, miny, maxx, maxy = part.bounds
        for gx in range(math.floor((minx - E0 - MINX) / CHUNK), math.floor((maxx - E0 - MINX) / CHUNK) + 1):
            for gz in range(math.floor((-(maxy - N0) - MINZ) / CHUNK), math.floor((-(miny - N0) - MINZ) / CHUNK) + 1):
                ex0 = E0 + MINX + gx * CHUNK
                nz1 = N0 - MINZ - gz * CHUNK
                cell = box(ex0, nz1 - CHUNK, ex0 + CHUNK, nz1)
                piece = part.intersection(cell)
                if not piece.is_empty:
                    sw_chunks[f'{gx}_{gz}'] += poly_rings(piece)

    # ---------------- crossings, bus stops, signals, street labels ----------------
    cross_out = []
    for g, k in crossings:
        for ln in lines_of(g.intersection(near)):
            if ln.length < 3:
                continue
            kind = 'zebra' if 'zebra' in k else ('signal' if 'signal' in k else 'caution')
            cross_out.append({'k': kind, 'a': L(*ln.coords[0]), 'b': L(*ln.coords[-1])})
    signals, stops = [], []
    for nid, t in ntags.items():
        e, n = nodes[nid]
        if not near.contains(Point(e, n)):
            continue
        if t.get('highway') == 'traffic_signals':
            signals.append(L(e, n))
        if t.get('highway') == 'bus_stop' or t.get('public_transport') == 'platform':
            stops.append({'p': L(e, n), 'n': t.get('name:zh') or t.get('name', ''), 'ne': t.get('name:en', '')})
    bridge_out = [[L(*c) for c in ln.coords] for g in bridges for ln in lines_of(g.intersection(near))]

    # street name labels: midpoints of named footway runs
    labels = []
    by_name = defaultdict(list)
    for g, name in zip(P.geometry, P.name):
        if isinstance(name, str) and name in STREET_TC and g.intersects(district):
            by_name[name].append(g)
    for name, gs in by_name.items():
        merged = linemerge(unary_union(gs))
        for ln in sorted(lines_of(merged), key=lambda l: -l.length)[:6]:
            if ln.length < 40:
                continue
            for f in (0.2, 0.7):
                p = ln.interpolate(f, normalized=True)
                q = ln.interpolate(min(1, f + 0.02), normalized=True)
                labels.append({'en': name, 'tc': STREET_TC[name], 'p': L(p.x, p.y),
                               'd': L(q.x, q.y)})

    # footway polylines (for pedestrians AI) in district
    foot_out = []
    flines = [ln for g in footways for ln in lines_of(g.intersection(near)) if ln.length >= 1]
    # make it one walkable network: join loose ends to the nearest footway or crossing within 4 m,
    # then split every line where it meets another (T-junctions are not shared vertices in the source)
    from shapely.strtree import STRtree
    from shapely.ops import nearest_points
    import shapely
    xlines = [ln for g, _ in crossings for ln in lines_of(g.intersection(near))]
    allp = flines + xlines
    tree = STRtree(allp)
    keyf = lambda c: (round(c[0] * 2), round(c[1] * 2))
    degf = defaultdict(int)
    for ln in allp: degf[keyf(ln.coords[0])] += 1; degf[keyf(ln.coords[-1])] += 1
    joined_f = 0
    for i, ln in enumerate(flines):
        cs = list(ln.coords)
        for end in (0, -1):
            c = cs[end]
            if degf[keyf(c)] > 1: continue
            P_ = Point(c); best, bd = None, 4.0
            for j in tree.query(P_.buffer(4.0)):
                if allp[j] is ln: continue
                d = allp[j].distance(P_)
                if 0.01 < d < bd: best, bd = j, d
            if best is None: continue
            q = nearest_points(allp[best], P_)[0].coords[0]
            cs = cs + [q] if end == -1 else [q] + cs
            joined_f += 1
        flines[i] = LineString(cs)
    noded = unary_union(shapely.set_precision(MultiLineString([list(l.coords) for l in flines + xlines]), 0.05))
    xu = unary_union([x.buffer(0.3) for x in xlines]) if xlines else Polygon()
    for ln in lines_of(noded):
        if ln.length < 0.5: continue
        if not xu.is_empty and xu.contains(ln): continue      # crossings are added by the game from meta.crossings
        foot_out.append([L(*c) for c in ln.simplify(0.4).coords])
    print('footways: joined', joined_f, 'loose ends;', len(foot_out), 'segments')

    # ---------------- derived street centrelines (streets missing from the OSM extract) ----------------
    derived = derive_streets(near, sidewalk, bunion, [LineString([nodes[r] for r in w['nodes']]) for w in roads])
    # parks and plazas are open space too, but not streets: drop centrelines that run mostly through them
    park = unary_union([g.buffer(10) for g, k in zip(P.geometry, P.kind) if k == 'Park walkway'])
    derived = [ln for ln in derived if park.is_empty or ln.intersection(park).length < 0.3 * ln.length]
    # TD rules: pedestrian zones (no traffic), bus lanes, no-stopping kerbs (double yellow lines)
    td_nsr, td_bus, td_ped = [], [], []
    try:
        T = gpd.read_file(os.path.join(SRC, 'td', 'mongkok_td.geojson')).to_crs(2326)
        T = T[T.intersects(near)]
        for g, layer in zip(T.geometry, T.layer):
            for ln in lines_of(g.intersection(near)):
                if ln.length < 2: continue
                pts = [L(*c) for c in ln.simplify(0.3).coords]
                if layer == 'nsr': td_nsr.append(pts)
                elif layer == 'buslane': td_bus.append(pts)
            if layer == 'pedzone':
                td_ped.append(g)
    except Exception as ex:
        print('TD layers skipped:', ex)
    ped_area = unary_union([g if g.geom_type.endswith('Polygon') else g.buffer(4) for g in td_ped]) if td_ped else Polygon()
    nid = 0
    snap_pts = {k: Point(*v) for k, v in nodes.items() if k in {n for w in roads for n in w['nodes']}}
    for ln in derived:
        if not ped_area.is_empty and ln.intersection(ped_area).length > ln.length * 0.5:
            continue
        refs = []
        for c in [ln.coords[0]] + list(ln.coords[1:-1]) + [ln.coords[-1]]:
            refs.append(None)
        ids = []
        coords = list(ln.coords)
        for i, c in enumerate(coords):
            P_ = Point(*c)
            if i in (0, len(coords) - 1):
                best, bd = None, 9.0
                for k, q in snap_pts.items():
                    d = q.distance(P_)
                    if d < bd: best, bd = k, d
                if best:
                    ids.append(best); continue
            nid += 1
            key = f'd{nid}'
            nodes[key] = c
            snap_pts[key] = P_ if i in (0, len(coords) - 1) else snap_pts.get(key, P_)
            ids.append(key)
        roads.append({'cls': 'derived', 'lanes': 2, 'oneway': False, 'name': '', 'tc': '', 'nodes': ids})

    # ---------------- road graph for traffic ----------------
    roads, nodes = node_network(roads, nodes, bunion, near)
    used = defaultdict(int)
    for r in roads:
        for nid in r['nodes']:
            used[nid] += 1
    graph_nodes = {}
    for r in roads:
        for nid in r['nodes']:
            graph_nodes[nid] = L(*nodes[nid])
    road_out = {'nodes': {k: v for k, v in graph_nodes.items()},
                'ways': roads, 'signals': signals}

    # ---------------- skyline (outside district) ----------------
    sky = []
    try:
        S = Ball
        ring_area = box(E0 + MINX - 1200, N0 - MAXZ - 300, E0 + MAXX + 1200, N0 - MINZ + 1200).difference(near).difference(sea)
        S = S[S.intersects(ring_area) & (S.height > 20)]
        for g, hgt, base in zip(S.geometry, S.height, S.base_mpd):
            if not (hgt == hgt and base == base): continue
            g = g.buffer(0)
            for p in (g.geoms if isinstance(g, MultiPolygon) else [g]):
                if p.area < 60:
                    continue
                pp = p.simplify(2.0, preserve_topology=True)
                sky.append({'h': round(float(base + hgt - GROUND_MPD), 1), 'p': ring(list(pp.exterior.coords)[:-1])})
    except Exception as ex:
        print('skyline skipped:', ex)
    sky += far_lod
    # Hong Kong Island across the harbour: generic, procedurally placed towers (not modelled on real buildings),
    # only there so the harbour has a far shore. Deterministic.
    import random
    rnd = random.Random(1997)
    for i in range(420):
        x = rnd.uniform(-2600, 2800)
        z = 3780 + abs(rnd.gauss(0, 260)) + 30 * math.sin(x / 400)
        w, d = rnd.uniform(18, 45), rnd.uniform(18, 40)
        central = math.exp(-((x - 300) / 1100) ** 2)
        h = rnd.uniform(25, 90) + central * rnd.uniform(0, 1) ** 2 * 260
        a = rnd.uniform(-0.2, 0.2)
        pts = [(-w / 2, -d / 2), (w / 2, -d / 2), (w / 2, d / 2), (-w / 2, d / 2)]
        sky.append({'h': round(h, 1), 'far': 1, 'p': [[round(x + px * math.cos(a) - pz * math.sin(a), 1), round(z + px * math.sin(a) + pz * math.cos(a), 1)] for px, pz in pts]})

    # ---------------- map edge and water (for the game) ----------------
    def loc_poly(g):
        return [list(L(*c)) for c in list(g.exterior.coords)[:-1]]
    edge = []
    ext = list(district.exterior.coords)
    for a, b in zip(ext[:-1], ext[1:]):
        if math.dist(a, b) < 0.5: continue
        mx, my = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
        dx, dy = b[0] - a[0], b[1] - a[1]; ln = math.hypot(dx, dy)
        # outward normal: test both sides, whichever is outside the district
        nx, ny = dy / ln, -dx / ln
        out = Point(mx + nx * 3, my + ny * 3)
        if district.contains(out): nx, ny = -nx, -ny; out = Point(mx + nx * 3, my + ny * 3)
        coast = sea.buffer(6).contains(Point(mx + nx * 6, my + ny * 6))
        edge.append([*L(*a), *L(*b), 1 if coast else 0])
    water = [loc_poly(g) for g in (sea.geoms if hasattr(sea, 'geoms') else [sea]) if g.area > 1000]

    # ---------------- write ----------------
    meta = {'nsr': td_nsr, 'buslanes': td_bus, 'origin_hk1980': [E0, N0], 'half': [HALF_X, HALF_Z], 'chunk': CHUNK, 'ground_mpd': GROUND_MPD,
            'min': [MINX, MINZ], 'bounds': [MINX, MINZ, MAXX, MAXZ], 'edge': edge, 'water': water,
            'playable': loc_poly(district),
            'chunks': sorted(set(chunks) | set(sw_chunks)), 'crossings': cross_out, 'stops': stops,
            'labels': labels, 'bridges': bridge_out, 'buildings': n_b,
            'credits': ['Building footprints, heights and 3D Pedestrian Network: Lands Department, HKSAR Government (CSDI Portal / DATA.GOV.HK)',
                        'Roads, lanes, traffic signals and stops: © OpenStreetMap contributors (ODbL)',
                        'Road rules (no-stopping kerbs, bus lanes, pedestrian zones): Transport Department, HKSAR Government, via hk-traffic-sign-map']}
    def dump(path, obj):
        with open(path, 'w', encoding='utf-8') as f:
            json.dump(obj, f, ensure_ascii=False, separators=(',', ':'), allow_nan=False)
    dump(os.path.join(OUT, 'meta.json'), meta)
    for k in meta['chunks']:
        dump(os.path.join(OUT, 'chunks', f'{k}.json'),
             {'b': chunks.get(k, []), 'c': collide.get(k, []), 'sw': sw_chunks.get(k, [])})
    dump(os.path.join(OUT, 'roads.json'), road_out)
    dump(os.path.join(OUT, 'footways.json'), foot_out)
    dump(os.path.join(OUT, 'skyline.json'), sky)

    # alignment check (PLAN.md asks for < 1 m): OSM road centre points must not sit inside LandsD buildings,
    # and LandsD crossings should cross OSM roads.
    inside = 0
    total = 0
    for r in roads:
        for nid in r['nodes']:
            p = Point(*nodes[nid])
            if district.contains(p):
                total += 1
                if bunion.contains(p):
                    inside += 1
    hits = 0
    for g, _ in crossings:
        if g.intersects(district):
            hits += g.distance(road_area.boundary) < 1.0 or g.intersects(road_area)
    sz = sum(os.path.getsize(os.path.join(dp, f)) for dp, _, fs in os.walk(OUT) for f in fs)
    print(json.dumps({'buildings': n_b, 'chunks': len(meta['chunks']), 'footways': len(foot_out),
                      'crossings': len(cross_out), 'roads': len(roads), 'signals': len(signals),
                      'stops': len(stops), 'labels': len(labels), 'skyline': len(sky),
                      'osm_road_nodes_inside_buildings': f'{inside}/{total}',
                      'data_bytes': sz}, indent=1))


if __name__ == '__main__':
    main()

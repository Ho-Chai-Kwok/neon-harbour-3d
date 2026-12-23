#!/usr/bin/env python3
"""Connectivity check for game/public/data/roads.json, using the same lane rules as the game's RoadGraph.
Usage: python3 scripts/road_stats.py"""
import json, os, random, collections
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
R = json.load(open(os.path.join(ROOT, 'game/public/data/roads.json')))
nodes, ways = R['nodes'], R['ways']
lanes = []  # (from, to, wayIndex, dir)
for wi, w in enumerate(ways):
    if w.get('isolated') and os.environ.get('ALL') != '1': continue
    ids = [n for n in w['nodes'] if n in nodes]
    if len(ids) < 2: continue
    n = max(1, w['lanes']); per = n if w['oneway'] else max(1, n // 2)
    for d in ([1] if w['oneway'] else [1, -1]):
        seq = ids if d == 1 else ids[::-1]
        for _ in range(per): lanes.append((seq[0], seq[-1], wi, d, len(seq)))
byfrom = collections.defaultdict(list)
for i, L in enumerate(lanes): byfrom[L[0]].append(i)
nxt = []
for i, L in enumerate(lanes):
    c = [j for j in byfrom[L[1]] if lanes[j][1] != L[0] or lanes[j][4] > 3]
    if not c: c = [j for j in byfrom[L[1]] if lanes[j][2] == L[2]]   # dead end: U-turn back along the same road
    nxt.append(c)
dead = sum(1 for c in nxt if not c)
# undirected components over nodes
adj = collections.defaultdict(set)
for L in lanes: adj[L[0]].add(L[1]); adj[L[1]].add(L[0])
seen, comps = set(), []
for s in adj:
    if s in seen: continue
    st, c = [s], 0; seen.add(s)
    while st:
        u = st.pop(); c += 1
        for v in adj[u]:
            if v not in seen: seen.add(v); st.append(v)
    comps.append(c)
def reach(a, b):
    q, sn = [a], {a}
    while q:
        u = q.pop()
        if u == b: return True
        for v in nxt[u]:
            if v not in sn: sn.add(v); q.append(v)
    return False
random.seed(1)
ok = sum(reach(random.randrange(len(lanes)), random.randrange(len(lanes))) for _ in range(200))
km = 0
import math
for w in ways:
    p = [nodes[n] for n in w['nodes'] if n in nodes]
    km += sum(math.dist(p[i], p[i + 1]) for i in range(len(p) - 1))
iso_km = sum(sum(math.dist(nodes[w['nodes'][k]], nodes[w['nodes'][k + 1]]) for k in range(len(w['nodes']) - 1)) for w in ways if w.get('isolated')) / 1000
print(json.dumps({'ways': len(ways), 'isolated_km': round(iso_km, 2), 'lanes': len(lanes), 'components': len(comps), 'largest_component_nodes': max(comps), 'dead_end_lanes': dead, 'routes_found_of_200': ok, 'road_km': round(km / 1000, 2)}))
# strongly connected core (lanes that can reach each other both ways)
import sys
sys.setrecursionlimit(100000)
idx, low, onst, st, sccs, c = {}, {}, set(), [], [], [0]
def sc(v):
    idx[v] = low[v] = c[0]; c[0] += 1; st.append(v); onst.add(v)
    for w in nxt[v]:
        if w not in idx: sc(w); low[v] = min(low[v], low[w])
        elif w in onst: low[v] = min(low[v], idx[w])
    if low[v] == idx[v]:
        comp = []
        while True:
            w = st.pop(); onst.discard(w); comp.append(w)
            if w == v: break
        sccs.append(comp)
for v in range(len(lanes)):
    if v not in idx: sc(v)
big = max(sccs, key=len)
print(json.dumps({'strong_core_lanes': len(big), 'of': len(lanes)}))

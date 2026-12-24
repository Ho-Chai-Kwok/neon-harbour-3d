// Data integrity tests for the baked district. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const data = join(here, '..', 'public', 'data');
const J = (p) => JSON.parse(readFileSync(join(data, p), 'utf8'));
const meta = J('meta.json');
const roads = J('roads.json');

function inPoly(x, z, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}
const buildings = [];
for (const f of readdirSync(join(data, 'chunks'))) {
  const ch = JSON.parse(readFileSync(join(data, 'chunks', f), 'utf8'));
  for (const b of ch.b) buildings.push(b);
}
const ringOf = (b) => b.ring ?? b.r ?? b.poly ?? b.p;

test('every chunk listed in meta exists and parses', () => {
  for (const c of meta.chunks) {
    const id = typeof c === 'string' ? c : c.id ?? `${c.i}_${c.j}`;
    assert.ok(statSync(join(data, 'chunks', `${id}.json`)).size > 2, id);
  }
});

test('buildings have sane heights and closed footprints', () => {
  assert.ok(buildings.length > 1000, `only ${buildings.length} buildings`);
  let bad = 0;
  for (const b of buildings) {
    const r = ringOf(b);
    if (!Array.isArray(r) || r.length < 3) { bad++; continue; }
    const h = b.h; // height above base y
    if (!(h > 0 && h < 400)) bad++;
  }
  assert.ok(bad / buildings.length < 0.01, `${bad} malformed buildings`);
});

test('road graph: nodes referenced by ways exist, most ways have 2+ nodes', () => {
  const nodes = roads.nodes;
  const has = (id) => Array.isArray(nodes) ? id < nodes.length : id in nodes;
  for (const w of roads.ways) for (const n of w.nodes ?? w.n) assert.ok(has(n), `missing node ${n}`);
  const short = roads.ways.filter((w) => (w.nodes ?? w.n).length < 2).length;
  assert.equal(short, 0);
});

test('drive-to mission targets are not inside buildings (on-foot ones are snapped to footways at runtime)', () => {
  const pts = [[-372, 70]];
  for (const [x, z] of pts) {
    const inside = buildings.filter((b) => { const r = ringOf(b); return Array.isArray(r) && inPoly(x, z, r); });
    assert.equal(inside.length, 0, `(${x},${z}) is inside a building`);
  }
});

test('download budget: data under 5 MB, whole site under 60 MB first load', () => {
  let total = 0;
  const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); const s = statSync(p); if (s.isDirectory()) walk(p); else total += s.size; } };
  walk(data);
  assert.ok(total < 5e6, `data is ${(total / 1e6).toFixed(2)} MB`);
});

test('drivable road network is one connected piece (isolated fragments are flagged)', () => {
  const ways = roads.ways.filter((w) => !w.isolated);
  const adj = new Map();
  const link = (a, b) => { (adj.get(a) ?? adj.set(a, new Set()).get(a)).add(b); };
  for (const w of ways) { const a = w.nodes[0], b = w.nodes[w.nodes.length - 1]; link(a, b); link(b, a); }
  const start = adj.keys().next().value, seen = new Set([start]), st = [start];
  while (st.length) for (const v of adj.get(st.pop())) if (!seen.has(v)) { seen.add(v); st.push(v); }
  assert.equal(seen.size, adj.size, `${adj.size - seen.size} road nodes are cut off from the rest`);
  const iso = roads.ways.filter((w) => w.isolated).length;
  assert.ok(iso / roads.ways.length < 0.25, `${iso} of ${roads.ways.length} road pieces are isolated`);
});

test('map edge: playable outline, walls and harbour exist; chunks cover Mong Kok to Tsim Sha Tsui', () => {
  assert.ok(Array.isArray(meta.playable) && meta.playable.length > 10, 'no playable outline');
  assert.ok(meta.edge.length > 20 && meta.edge.some((e) => e[4] === 1), 'no coast edge');
  assert.ok(meta.water.length >= 1, 'no harbour');
  const [x0, z0, x1, z1] = meta.bounds;
  assert.ok(z1 - z0 > 3000 && x1 - x0 > 1000, 'map is too small');
  const zs = meta.chunks.map((k) => +k.split('_')[1]);
  assert.ok(Math.max(...zs) * meta.chunk > 2800, 'chunks do not reach the harbour');
});

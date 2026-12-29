/**
 * Lecture d'une trace GPX et recalage sur le graphe BD TOPO.
 * Les portions sans chemin deviennent des tronçons « hors » que seul un événement de traversée permet de franchir.
 */
import { TrailNetwork } from './trail-network.mjs';

const STEP_M = 20, ON_M = 40, MIN_OFF_M = 120, MARGIN_KM = 1.5;
const M = 111320;
const dist = (a, b) => Math.hypot((b[0] - a[0]) * M * Math.cos((a[1] + b[1]) * Math.PI / 360), (b[1] - a[1]) * M);

// Lecture tolérante (préfixes XML, BOM, fichier tronqué) : on ne dépend pas d'un XML strictement valide.
export function parseGpx(text) {
  const read = tag => [...text.matchAll(new RegExp(`<(?:[\\w-]+:)?${tag}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</(?:[\\w-]+:)?${tag}>)`, 'gi'))].map(([, attrs, body = '']) => {
    const num = name => Number(attrs.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`, 'i'))?.[1] ?? NaN);
    const ele = body.match(/<(?:[\w-]+:)?ele>\s*([-\d.]+)/i);
    return [num('lon'), num('lat'), ele ? Number(ele[1]) : null];
  }).filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1]));
  let points = read('trkpt');
  if (points.length < 2) points = read('rtept');
  if (points.length < 2) points = read('wpt');
  if (points.length < 2) throw new Error('Aucune trace trouvée : le fichier doit contenir au moins deux points GPX.');
  const name = text.match(/<(?:[\w-]+:)?name>\s*(?:<!\[CDATA\[)?([^<\]]+)/i)?.[1]?.trim();
  return { points, name };
}

export async function readGpxFile(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  return parseGpx(new TextDecoder(encoding).decode(bytes));
}

export function resample(points, step = STEP_M) {
  const out = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], n = Math.max(1, Math.ceil(dist(a, b) / step));
    for (let k = 1; k <= n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n, a[2] === null || b[2] === null ? null : a[2] + (b[2] - a[2]) * k / n]);
  }
  return out;
}

function grid() {
  const cells = new Map(), key = (x, y) => `${x},${y}`, at = v => Math.floor(v / 0.001);
  return {
    add(a, b, item) {
      for (let x = at(Math.min(a[0], b[0])); x <= at(Math.max(a[0], b[0])); x++)
        for (let y = at(Math.min(a[1], b[1])); y <= at(Math.max(a[1], b[1])); y++) {
          if (!cells.has(key(x, y))) cells.set(key(x, y), []);
          cells.get(key(x, y)).push(item);
        }
    },
    near(p) {
      const out = [];
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) out.push(...(cells.get(key(at(p[0]) + dx, at(p[1]) + dy)) || []));
      return out;
    }
  };
}

/* Recalage « modèle de Markov caché » (Viterbi) : on choisit la suite de positions sur le réseau
   à la fois proche de la trace ET dont la longueur parcourue ressemble à celle de la trace. */
const OBS = 2, WINDOW = 12;   // une observation tous les 40 m ; contrôle des distances sur ~500 m
const lengthOf = coords => coords.reduce((s, c, i) => s + (i ? dist(coords[i - 1], c) : 0), 0);

function candidatesFor(p, segments) {
  const best = new Map(), k = Math.cos(p[1] * Math.PI / 180);
  for (const { edge, i, offset } of segments.near(p)) {
    const a = edge.coords[i - 1], b = edge.coords[i], dx = (b[0] - a[0]) * k, dy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * k * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    const q = [a[0] + (b[0] - a[0]) * t, a[1] + dy * t], d = dist(p, q);
    if (d <= ON_M && d < (best.get(edge.id)?.d ?? Infinity)) best.set(edge.id, { edge, q, d, s: offset + dist(a, q) });
  }
  return [...best.values()].sort((a, b) => a.d - b.d).slice(0, 6);
}

// Dijkstra borné, en mètres : renvoie les distances et les prédécesseurs autour d'un nœud.
function around(source, limit) {
  const graph = TrailNetwork.getGraph();
  const best = new Map([[source, 0]]), prev = new Map(), queue = [[0, source]];
  while (queue.length) {
    queue.sort((a, b) => b[0] - a[0]);
    const [d, id] = queue.pop();
    if (d > best.get(id)) continue;
    for (const edgeId of graph.nodes[id].edges) {
      const e = graph.edges[edgeId], next = e.from === id ? e.to : e.from, total = d + e.distance;
      if (total > limit || total >= (best.get(next) ?? Infinity) || !TrailNetwork.traversalAllowed(e, id, next)) continue;
      best.set(next, total); prev.set(next, id); queue.push([total, next]);
    }
  }
  return { best, prev };
}

function route(a, b, limit) {
  let result = a.edge === b.edge ? { length: Math.abs(b.s - a.s), via: [] } : null;
  const ends = c => [[c.edge.from, c.s], [c.edge.to, Math.max(0, c.edge.distance - c.s)]];
  for (const [u, du] of ends(a)) {
    if (du > limit) continue;
    const tree = around(u, limit - du);
    for (const [v, dv] of ends(b)) {
      const length = du + tree.best.get(v) + dv;
      if (!(length <= limit) || (result && length >= result.length)) continue;
      const via = [v];
      while (via[0] !== u) via.unshift(tree.prev.get(via[0]));
      result = { length, via };
    }
  }
  return result;
}

// Renvoie des séquences continues [{ i, c, step: { length, via, gps } }].
function viterbi(samples) {
  const segments = grid();
  for (const edge of TrailNetwork.allEdges()) {
    if (edge.virtual) continue;
    for (let i = 1, offset = 0; i < edge.coords.length; i++) {
      segments.add(edge.coords[i - 1], edge.coords[i], { edge, i, offset });
      offset += dist(edge.coords[i - 1], edge.coords[i]);
    }
  }
  const chains = [];
  let states = [], lastI = 0;
  const flush = () => {
    if (!states.length) return;
    const chain = [];
    for (let s = states.reduce((a, b) => (b.cost < a.cost ? b : a)); s; s = s.back) chain.unshift(s);
    chains.push(chain);
    states = [];
  };
  const indexes = samples.map((_, i) => i).filter(i => i % OBS === 0 || i === samples.length - 1);
  for (const i of indexes) {
    const found = candidatesFor(samples[i], segments);
    if (!found.length) { flush(); continue; }
    let gps = 0;
    for (let k = lastI + 1; k <= i; k++) gps += dist(samples[k - 1], samples[k]);
    lastI = i;
    const next = [];
    for (const c of found) {
      const emission = (c.d / 12) ** 2 / 2;
      let best = null;
      for (const prev of states) {
        const step = route(prev.c, c, gps * 2 + 60);
        if (!step) continue;
        const cost = prev.cost + emission + Math.abs(step.length - gps) / 15;
        if (!best || cost < best.cost) best = { i, c, cost, back: prev, step: { ...step, gps } };
      }
      if (best) next.push(best);
    }
    if (!next.length) { flush(); next.push(...found.map(c => ({ i, c, cost: (c.d / 12) ** 2 / 2 }))); }
    states = next;
  }
  flush();
  // Contrôle : si la distance calculée dépasse nettement la distance de la trace, le recalage a échoué.
  return chains.flatMap(chain => {
    const bad = new Set();
    for (let start = 1; start < chain.length; start++) {
      const win = chain.slice(start, start + WINDOW);
      const sum = key => win.reduce((s, st) => s + st.step[key], 0);
      if (sum('length') > sum('gps') * 1.4 + 60) win.forEach((_, k) => bad.add(start + k));
    }
    const parts = [[]];
    chain.forEach((st, k) => { if (bad.has(k)) parts.push([]); else parts[parts.length - 1].push(st); });
    return parts.filter(part => part.length && part[part.length - 1].i - part[0].i >= 5);
  });
}

/* Le graphe doit être chargé. Renvoie le chemin { nodeIds, edgeIds, distance, cost } et les tronçons hors réseau. */
export function matchTrace(samples) {
  const last = samples.length - 1;
  // Tout est calculé avant de découper les tronçons (le découpage change leurs identifiants).
  const chains = viterbi(samples).map(chain => ({
    from: chain[0].i, to: chain[chain.length - 1].i, a: chain[0].c.q, b: chain[chain.length - 1].c.q,
    via: chain.slice(1).flatMap(st => st.step.via)
  }));
  for (const chain of chains) { chain.start = TrailNetwork.splitNear(chain.a); chain.end = TrailNetwork.splitNear(chain.b); }
  const startId = chains[0]?.from <= 6 ? chains[0].start : TrailNetwork.addNode(samples[0]);
  const nodeIds = [startId], edgeIds = [], offEdges = [];
  let at = 0;
  const here = () => nodeIds[nodeIds.length - 1];
  const follow = path => path.edgeIds.forEach((id, i) => { edgeIds.push(id); nodeIds.push(path.nodeIds[i + 1]); });
  const goTo = id => { if (id === here()) return; const path = TrailNetwork.shortestPath(here(), id, 'direct'); if (path) follow(path); else cross(id, at); };
  // Entre deux séquences : court raccord par le réseau, sinon traversée hors sentier.
  function cross(id, until) {
    if (id === here()) return;
    const gap = samples.slice(at, until + 1), gps = lengthOf(gap);
    const path = gps < MIN_OFF_M ? TrailNetwork.shortestPath(here(), id, 'direct') : null;
    if (path && path.distance <= gps * 1.5 + 60) return follow(path);
    const A = TrailNetwork.node(here()), B = TrailNetwork.node(id);
    const edge = TrailNetwork.addOffEdge(here(), id, [[A.lon, A.lat], ...gap.slice(1, -1).map(p => [p[0], p[1]]), [B.lon, B.lat]]);
    edge.gpxZ = gap.map(p => p[2]).filter(z => z !== null);
    offEdges.push(edge); edgeIds.push(edge.id); nodeIds.push(id);
  }
  for (const chain of chains) {
    cross(chain.start, chain.from);
    at = chain.to;
    for (const id of chain.via) goTo(id);
    goTo(chain.end);
  }
  if (!chains.length || last - at > 6) cross(TrailNetwork.addNode(samples[last]), last);
  if (!edgeIds.length) throw new Error('La trace est trop courte pour construire un itinéraire.');
  const distance = edgeIds.reduce((sum, id) => sum + TrailNetwork.edge(id).distance, 0);
  return { path: { nodeIds, edgeIds, distance, cost: 0 }, offEdges };
}

async function isForest([lon, lat]) {
  const d = 0.0003;
  const params = new URLSearchParams({ SERVICE: 'WFS', VERSION: '2.0.0', REQUEST: 'GetFeature', TYPENAMES: 'BDTOPO_V3:zone_de_vegetation', OUTPUTFORMAT: 'application/json', COUNT: '5', BBOX: `${lat - d},${lon - d},${lat + d},${lon + d},urn:ogc:def:crs:EPSG::4326` });
  try {
    const response = await fetch(`https://data.geopf.fr/wfs/ows?${params}`, { signal: AbortSignal.timeout(8000) });
    const data = await response.json();
    return data.features.some(f => /for[eê]t|bois/i.test(f.properties?.nature || ''));
  } catch { return null; }
}

const TERRAINS = {
  'steep-down': { walkFactor: 2.2, effort: 12 },
  'steep-up': { walkFactor: 2.0, effort: 15 },
  scree: { walkFactor: 2.1, effort: 12 },
  field: { walkFactor: 1.3, effort: 5 },
  forest: { walkFactor: 1.8, effort: 9 }
};

export async function classifyOffEdge(edge, random = Math.random) {
  const z = edge.gpxZ || [];
  const up = edge.elevationKnown ? edge.up : z.reduce((s, v, i) => s + Math.max(0, v - (z[i - 1] ?? v)), 0);
  const down = edge.elevationKnown ? edge.down : z.reduce((s, v, i) => s + Math.max(0, (z[i - 1] ?? v) - v), 0);
  const climb = Math.max(up, down);
  let terrain;
  if (climb >= 30 && climb / edge.distance >= 0.15) terrain = up >= down ? 'steep-up' : 'steep-down';
  else {
    const altitude = edge.elevationKnown ? edge.coords[Math.floor(edge.coords.length / 2)][2] : z[Math.floor(z.length / 2)];
    if (altitude >= 1200 || TrailNetwork.terrainContext(edge.from).kind === 'mountain') terrain = 'scree';
    else {
      const forest = await isForest(edge.coords[Math.floor(edge.coords.length / 2)]);
      terrain = (forest ?? random() < 0.4) ? 'forest' : 'field';
    }
  }
  Object.assign(edge, TERRAINS[terrain], { terrain, cattle: terrain === 'field' && random() < 0.4 });
  return terrain;
}

/* Construit un itinéraire au même format que ceux de planItineraries. */
export async function planFromGpx({ points, name }, { season, pace, onProgress = () => {} }) {
  const samples = resample(points);
  const tiles = TrailNetwork.countTiles(TrailNetwork.bboxAround(samples, MARGIN_KM));
  if (tiles > 140) throw new Error(`La trace couvre une zone trop grande (${tiles} zones). Découpe-la en plusieurs étapes.`);
  const places = samples.map(p => ({ lon: p[0], lat: p[1] }));
  await TrailNetwork.loadArea({ points: places, marginKm: MARGIN_KM, onProgress });
  onProgress('Recalage de la trace sur la BD TOPO…');
  await new Promise(resolve => setTimeout(resolve, 30));
  const { path, offEdges } = matchTrace(samples);
  onProgress('Calcul des altitudes (API altimétrique IGN)…');
  await TrailNetwork.enrichElevation({ onProgress });
  onProgress('Analyse des portions hors sentier…');
  for (const edge of offEdges) await classifyOffEdge(edge);

  const stats = TrailNetwork.getRouteStats(path);
  const dayMinutes = TrailNetwork.dayMinutesFor(season, pace);
  const days = Math.max(1, Math.ceil(stats.minutes / dayMinutes - 0.15));
  const startId = path.nodeIds[0], endId = path.nodeIds[path.nodeIds.length - 1];
  const start = TrailNetwork.node(startId), end = TrailNetwork.node(endId);
  const loop = dist([start.lon, start.lat], [end.lon, end.lat]) < 200;
  const away = id => { const n = TrailNetwork.node(id); return dist([start.lon, start.lat], [n.lon, n.lat]); };
  const farNodeId = startId === endId ? path.nodeIds.reduce((best, id) => away(id) > away(best) ? id : best, startId) : endId;
  const offKm = offEdges.reduce((s, e) => s + e.distance, 0) / 1000;
  const title = name || 'Trace GPX';
  return {
    days, shape: loop ? 'loop' : 'oneway', traceKm: lengthOf(samples) / 1000, offCount: offEdges.length, offKm,
    start: { name: `${title} (départ)`, lon: start.lon, lat: start.lat, snap: dist(samples[0], [start.lon, start.lat]), kind: 'gpx' },
    itinerary: {
      id: 'gpx', kind: 'gpx', title, path, stats, farNodeId,
      summary: offEdges.length ? `${offEdges.length} traversée(s) hors sentier (${offKm.toFixed(1)} km).` : 'Trace entièrement recalée sur le réseau.',
      days: TrailNetwork.dayBreakdown(path, days, dayMinutes),
      trailShare: path.edgeIds.reduce((s, id) => s + (['sentier', 'chemin', 'empierr'].includes(TrailNetwork.edge(id).kind) ? TrailNetwork.edge(id).distance : 0), 0) / stats.distance
    }
  };
}

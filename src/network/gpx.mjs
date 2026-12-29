/**
 * Lecture d'une trace GPX et recalage sur le graphe BD TOPO.
 * Les portions sans chemin deviennent des tronçons « hors » que seul un événement de traversée permet de franchir.
 */
import { TrailNetwork } from './trail-network.mjs';

const STEP_M = 20, ON_M = 35, MIN_OFF_M = 120, MIN_ON_M = 100, MARGIN_KM = 1.5;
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

function segmentDistance(p, a, b) {
  const k = Math.cos(p[1] * Math.PI / 180);
  const ax = (a[0] - p[0]) * k, ay = a[1] - p[1], dx = (b[0] - a[0]) * k, dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(ax + t * dx, ay + t * dy) * M;
}

// Découpe la trace en séquences « sur le réseau » / « hors réseau », en ignorant les écarts trop courts.
function runsOf(flags) {
  const runs = [];
  flags.forEach((on, i) => { const last = runs[runs.length - 1]; if (last?.on === on) last.to = i; else runs.push({ on, from: i, to: i }); });
  return runs;
}
function smooth(flags) {
  for (const [state, min] of [[false, MIN_OFF_M], [true, MIN_ON_M]])
    for (const run of runsOf(flags)) if (run.on === state && (run.to - run.from + 1) * STEP_M < min && runsOf(flags).length > 1) flags.fill(!state, run.from, run.to + 1);
  return flags;
}

/* Le graphe doit être chargé. Renvoie le chemin { nodeIds, edgeIds, distance, cost } et les tronçons hors réseau. */
export function matchTrace(samples) {
  const segments = grid();
  for (const e of TrailNetwork.allEdges()) if (!e.virtual) for (let i = 1; i < e.coords.length; i++) segments.add(e.coords[i - 1], e.coords[i], [e.coords[i - 1], e.coords[i]]);
  const runs = runsOf(smooth(samples.map(p => segments.near(p).some(([a, b]) => segmentDistance(p, a, b) <= ON_M))));
  const last = samples.length - 1;
  const anchors = [];
  for (const run of runs.filter(r => r.on)) {
    run.a = TrailNetwork.splitNear(samples[run.from]);
    run.b = TrailNetwork.splitNear(samples[run.to]);
  }
  const nodes = grid();
  for (const node of Object.values(TrailNetwork.getGraph().nodes)) nodes.add([node.lon, node.lat], [node.lon, node.lat], node);
  runs.forEach((run, r) => {
    if (!run.on) {
      if (run.from === 0) anchors.push({ id: TrailNetwork.addNode(samples[0]), i: 0, run: r });
      if (run.to === last) anchors.push({ id: TrailNetwork.addNode(samples[last]), i: last, run: r });
      return;
    }
    const push = (id, i) => { if (anchors[anchors.length - 1]?.id !== id) anchors.push({ id, i, run: r }); };
    push(run.a, run.from);
    for (let i = run.from; i <= run.to; i++) for (const n of nodes.near(samples[i])) if (dist([n.lon, n.lat], samples[i]) <= 25) push(n.id, i);
    push(run.b, run.to);
  });
  // Les tronçons éloignés de la trace sont fortement découragés.
  const track = grid();
  for (let i = 1; i <= last; i++) track.add(samples[i - 1], samples[i], [samples[i - 1], samples[i]]);
  const close = p => track.near(p).some(([a, b]) => segmentDistance(p, a, b) <= 45);
  const penalty = new Map(TrailNetwork.allEdges().filter(e => ![0.25, 0.5, 0.75].every(t => close(e.coords[Math.round(t * (e.coords.length - 1))]))).map(e => [e.id, 8]));
  const nodeIds = [anchors[0].id], edgeIds = [], offEdges = [];
  for (let k = 1; k < anchors.length; k++) {
    const a = anchors[k - 1], b = anchors[k], from = nodeIds[nodeIds.length - 1];
    if (from === b.id) continue;
    let path = a.run === b.run ? TrailNetwork.shortestPath(from, b.id, 'direct', { penalty }) : null;
    if (path && path.distance > (b.i - a.i) * STEP_M * 3 + 300) path = null;
    if (!path) {
      const A = TrailNetwork.node(from), B = TrailNetwork.node(b.id);
      const coords = [[A.lon, A.lat], ...samples.slice(a.i + 1, b.i).map(p => [p[0], p[1]]), [B.lon, B.lat]];
      const edge = TrailNetwork.addOffEdge(from, b.id, coords);
      edge.gpxZ = samples.slice(a.i, b.i + 1).map(p => p[2]).filter(z => z !== null);
      offEdges.push(edge);
      edgeIds.push(edge.id); nodeIds.push(b.id);
      continue;
    }
    path.edgeIds.forEach((id, i) => {
      // Aller-retour parasite vers un nœud voisin de la trace : on l'efface (tronçons courts seulement).
      if (edgeIds[edgeIds.length - 1] === id && TrailNetwork.edge(id).distance < 60) { edgeIds.pop(); nodeIds.pop(); return; }
      edgeIds.push(id); nodeIds.push(path.nodeIds[i + 1]);
    });
  }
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
    days, shape: loop ? 'loop' : 'oneway', offCount: offEdges.length, offKm,
    start: { name: `${title} (départ)`, lon: start.lon, lat: start.lat, snap: dist(samples[0], [start.lon, start.lat]), kind: 'gpx' },
    itinerary: {
      id: 'gpx', kind: 'gpx', title, path, stats, farNodeId,
      summary: offEdges.length ? `${offEdges.length} traversée(s) hors sentier (${offKm.toFixed(1)} km).` : 'Trace entièrement recalée sur le réseau.',
      days: TrailNetwork.dayBreakdown(path, days, dayMinutes),
      trailShare: path.edgeIds.reduce((s, id) => s + (['sentier', 'chemin', 'empierr'].includes(TrailNetwork.edge(id).kind) ? TrailNetwork.edge(id).distance : 0), 0) / stats.distance
    }
  };
}

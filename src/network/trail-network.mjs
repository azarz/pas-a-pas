/* Réseau pédestre BD TOPO V3 — Géoplateforme (WFS, géocodage, altimétrie).
 *
 * Principes de cette version :
 *  - aucun itinéraire n'est écrit à l'avance : le joueur choisit un point de départ,
 *    une durée et éventuellement un objectif, puis le moteur PROPOSE des itinéraires ;
 *  - la zone téléchargée s'adapte au départ, à l'objectif et à la durée ;
 *  - le chargement est tolérant (tuiles indépendantes, plusieurs syntaxes WFS essayées,
 *    ordre des axes détecté) ;
 *  - le graphe est réparé (jonctions manquantes, tronçons non raccordés) et seule la
 *    composante connexe utile est utilisée pour accrocher les points.
 */
import APP_DATA from '../data/content.cjs';

'use strict';

  const WFS_URL = 'https://data.geopf.fr/wfs/ows';
  const GEOCODE_URL = 'https://data.geopf.fr/geocodage/search';
  const ALTI_URL = 'https://data.geopf.fr/altimetrie/1.0/calcul/alti/rest/elevation.json';
  const ALTI_RESOURCE = 'ign_rge_alti_wld';
  const LAYER_PREFERRED = 'BDTOPO_V3:troncon_de_route';
  const CACHE_DB = 'pasapas.bdtopo.tiles';
  const CACHE_TTL = 7 * 24 * 60 * 60 * 1000;
  const TILE_LON = 0.05;          // ≈ 4,0 km à 43° N
  const TILE_LAT = 0.036;         // ≈ 4,0 km
  const SPLIT_THRESHOLD = 1000;   // au-delà, la tuile est découpée en quatre
  const SNAP_TOLERANCE_M = 12;    // raccord automatique d'un cul-de-sac sur un tronçon voisin
  const LINK_TOLERANCE_M = 30;    // liaison virtuelle entre deux culs-de-sac proches

  /* Le petit répertoire de secours est du contenu : data/places.json. */
  const GAZETTEER = APP_DATA.places || [];

  let graph = null;
  let lastLayer = LAYER_PREFERRED;
  let lastSource = 'aucune';
  let lastDiagnostic = [];
  let workingVariant = null;

  /* ───────────── Utilitaires ───────────── */
  function normalize(value) {
    return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  }
  function prop(properties, ...wanted) {
    if (!properties) return undefined;
    const keys = Object.keys(properties);
    for (const name of wanted) {
      const key = keys.find(k => normalize(k) === normalize(name));
      if (key) return properties[key];
    }
    return undefined;
  }
  function isTrue(value) {
    return value === true || ['true', '1', 'oui', 'vrai'].includes(normalize(value));
  }
  function first(value) { return Array.isArray(value) ? value[0] : value; }
  function finiteZ(value) { return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) && Number(value) > -500 ? Number(value) : null; }
  function lineParts(geometry) {
    if (!geometry) return [];
    if (geometry.type === 'LineString') return [geometry.coordinates || []];
    if (geometry.type === 'MultiLineString') return geometry.coordinates || [];
    if (geometry.type === 'GeometryCollection') return (geometry.geometries || []).flatMap(lineParts);
    return [];
  }
  function haversine(a, b) {
    const rad = n => n * Math.PI / 180;
    const dLat = rad(b[1] - a[1]);
    const dLon = rad(b[0] - a[0]);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
    return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  }
  function lengthOf(coords) {
    let sum = 0;
    for (let i = 1; i < coords.length; i++) sum += haversine(coords[i - 1], coords[i]);
    return sum;
  }
  function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

  /* ───────────── Classification des tronçons ───────────── */
  function natureClass(nature) {
    const n = normalize(nature);
    if (!n) return null;
    if (n.includes('sentier')) return { kind: 'sentier', label: 'Sentier', walkFactor: 1.0, effort: 18 };
    if (n.includes('escalier')) return { kind: 'escalier', label: 'Escalier', walkFactor: 1.35, effort: 27 };
    if (n.includes('piste cyclable')) return { kind: 'cyclable', label: 'Piste cyclable', walkFactor: 1.35, effort: 11 };
    if (n.includes('empierr')) return { kind: 'empierr', label: 'Route empierrée', walkFactor: 1.22, effort: 13 };
    if (n.includes('chemin')) return { kind: 'chemin', label: 'Chemin', walkFactor: 1.05, effort: 16 };
    if (n.includes('rond-point') || n.includes('rond point')) return { kind: 'route', label: 'Rond-point', walkFactor: 1.8, effort: 9, ring: true };
    if (n.includes('route') && (n.includes('1 chaussee') || n.includes('une chaussee'))) return { kind: 'route', label: 'Petite route', walkFactor: 1.75, effort: 10 };
    // Les routes à 2 chaussées traversent souvent les villages : nécessaires pour raccorder le réseau,
    // mais très pénalisées. Les bretelles et voies de type autoroutier restent exclues.
    if (n.includes('route') && n.includes('2 chaussees')) return { kind: 'route', label: 'Route', walkFactor: 2.1, effort: 9, busy: true };
    return null;
  }
  function featureIsWalkable(properties) {
    const classification = natureClass(prop(properties, 'NATURE'));
    if (!classification) return null;
    if (isTrue(prop(properties, 'FICTIF'))) return null;
    const accessValue = prop(properties, 'ACCES_PIETON', 'ACCES_PED', 'ACCES_PIED');
    const access = normalize(accessValue);
    if (access.includes('physiquement impossible') || access === 'interdit') return null;
    const state = normalize(prop(properties, 'ETAT_DE_L_OBJET', 'ETAT', 'ETAT_OBJET'));
    if (state && (state.includes('projet') || state.includes('construction') || state.includes('abandonne') || state.includes('hors service'))) return null;
    const restricted = access.includes('ayants droit') || access.includes('restreint');
    return {
      ...classification,
      walkFactor: classification.walkFactor + (access.includes('passage difficile') ? 0.22 : 0) + (restricted ? 0.6 : 0),
      effort: classification.effort + (access.includes('passage difficile') ? 8 : 0),
      access: accessValue || null, accessDifficulty: access.includes('passage difficile'), accessRestricted: restricted,
      restriction: prop(properties, 'NATURE_DE_LA_RESTRICTION', 'NAT_RESTR') || null,
      closure: prop(properties, 'PERIODE_DE_FERMETURE', 'FERMETURE') || null
    };
  }

  /* ───────────── Géocodage ───────────── */
  async function geocode(query, options = {}) {
    const q = String(query || '').trim();
    if (q.length < 2) return [];
    const limit = options.limit || 6;
    const bias = options.bias || null;
    const base = { q, limit: String(limit) };
    if (bias) { base.lon = String(bias.lon); base.lat = String(bias.lat); }
    const requests = [];
    if (options.places !== false) requests.push({ ...base, index: 'address', type: 'municipality' });
    if (options.poi !== false) requests.push({ ...base, index: 'poi' });
    const results = [];
    let failures = 0;
    await Promise.all(requests.map(async params => {
      try {
        const response = await fetch(`${GEOCODE_URL}?${new URLSearchParams(params)}`, { headers: { Accept: 'application/json' } });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        for (const feature of data.features || []) {
          const coords = feature.geometry?.coordinates;
          if (!Array.isArray(coords) || !Number.isFinite(coords[0]) || !Number.isFinite(coords[1])) continue;
          const props = feature.properties || {};
          const isPoi = params.index === 'poi';
          const name = first(props.toponym) || first(props.name) || first(props.city) || props.label;
          if (!name) continue;
          const city = first(props.city);
          const category = first(props.category);
          results.push({
            name: String(name),
            subtitle: isPoi ? [category, city, first(props.postcode)].filter(Boolean).join(' · ') : [props.context || props.postcode].filter(Boolean).join(' · '),
            lon: Number(coords[0]), lat: Number(coords[1]),
            kind: isPoi ? 'poi' : 'ville', category: category || null,
            score: Number(props.score) || 0
          });
        }
      } catch (error) { failures++; console.warn('Géocodage IGN :', error); }
    }));
    const seen = new Set();
    let list = results.filter(item => {
      const key = `${normalize(item.name)}|${item.lon.toFixed(3)}|${item.lat.toFixed(3)}`;
      if (seen.has(key)) return false;
      seen.add(key); return true;
    });
    list.sort((a, b) => (a.kind === b.kind ? b.score - a.score : a.kind === 'ville' ? -1 : 1));
    if (failures === requests.length || !list.length) {
      const wanted = normalize(q);
      const offline = GAZETTEER.filter(place => normalize(place.name).includes(wanted)).map(place => ({ ...place, offline: true }));
      if (offline.length) list = [...list, ...offline];
    }
    return list.slice(0, limit + 2);
  }

  /* ───────────── Emprise et tuiles ───────────── */
  function bboxAround(points, marginKm) {
    const latMid = points.reduce((s, p) => s + p.lat, 0) / points.length;
    const dLat = marginKm / 111.32;
    const dLon = marginKm / (111.32 * Math.cos(latMid * Math.PI / 180));
    return {
      west: Math.min(...points.map(p => p.lon)) - dLon, east: Math.max(...points.map(p => p.lon)) + dLon,
      south: Math.min(...points.map(p => p.lat)) - dLat, north: Math.max(...points.map(p => p.lat)) + dLat
    };
  }
  function tilesFor(box) {
    const tiles = [];
    const i0 = Math.floor(box.west / TILE_LON), i1 = Math.floor(box.east / TILE_LON);
    const j0 = Math.floor(box.south / TILE_LAT), j1 = Math.floor(box.north / TILE_LAT);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      tiles.push({ key: `${i}_${j}`, west: i * TILE_LON, east: (i + 1) * TILE_LON, south: j * TILE_LAT, north: (j + 1) * TILE_LAT, depth: 0 });
    }
    return tiles;
  }
  function splitTile(tile) {
    const mx = (tile.west + tile.east) / 2, my = (tile.south + tile.north) / 2;
    return [
      { west: tile.west, east: mx, south: tile.south, north: my }, { west: mx, east: tile.east, south: tile.south, north: my },
      { west: tile.west, east: mx, south: my, north: tile.north }, { west: mx, east: tile.east, south: my, north: tile.north }
    ].map((part, index) => ({ ...part, key: `${tile.key}.${index}`, depth: tile.depth + 1 }));
  }

  /* ───────────── WFS : plusieurs syntaxes, ordre des axes détecté ───────────── */
  const VARIANTS = [
    { name: 'CRS:84 (lon/lat)', params: t => ({ SRSNAME: 'CRS:84', BBOX: `${t.west},${t.south},${t.east},${t.north},CRS:84` }) },
    { name: 'EPSG:4326 (lon/lat)', params: t => ({ SRSNAME: 'EPSG:4326', BBOX: `${t.west},${t.south},${t.east},${t.north},EPSG:4326` }) },
    { name: 'URN EPSG:4326 (lat/lon)', params: t => ({ SRSNAME: 'urn:ogc:def:crs:EPSG::4326', BBOX: `${t.south},${t.west},${t.north},${t.east},urn:ogc:def:crs:EPSG::4326` }) },
    { name: 'filtre CQL', params: t => ({ SRSNAME: 'EPSG:4326', CQL_FILTER: `BBOX(geometrie,${t.west},${t.south},${t.east},${t.north})` }) }
  ];

  async function fetchJson(url, timeoutMs = 45000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { headers: { Accept: 'application/json' }, signal: controller.signal });
      const text = await response.text();
      if (!response.ok) throw new Error(`HTTP ${response.status}${text ? ' · ' + text.replace(/\s+/g, ' ').slice(0, 120) : ''}`);
      if (/ExceptionReport|ServiceException/i.test(text.slice(0, 1000))) throw new Error(text.replace(/\s+/g, ' ').slice(0, 200));
      try { return JSON.parse(text); } catch { throw new Error('réponse non JSON'); }
    } catch (error) {
      throw error.name === 'AbortError' ? new Error('délai dépassé') : error;
    } finally { clearTimeout(timer); }
  }
  async function discoverLayer() {
    try {
      const params = new URLSearchParams({ SERVICE: 'WFS', VERSION: '2.0.0', REQUEST: 'GetCapabilities' });
      const response = await fetch(`${WFS_URL}?${params}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const xml = new DOMParser().parseFromString(await response.text(), 'application/xml');
      const names = [...xml.getElementsByTagNameNS('*', 'FeatureType')].map(feature => {
        const name = [...feature.children].find(child => child.localName === 'Name');
        return name?.textContent?.trim() || '';
      }).filter(Boolean);
      return names.find(n => n.toUpperCase() === LAYER_PREFERRED.toUpperCase()) || names.find(n => /:troncon_de_route$/i.test(n)) || LAYER_PREFERRED;
    } catch (error) {
      // Le catalogue est volumineux et parfois lent : ce n'est pas bloquant.
      lastDiagnostic.push(`Catalogue WFS indisponible (${error.message}) : couche ${LAYER_PREFERRED} supposée.`);
      return LAYER_PREFERRED;
    }
  }
  function fixAxisOrder(features, tile) {
    const cx = (tile.west + tile.east) / 2, cy = (tile.south + tile.north) / 2;
    const sample = [];
    for (const feature of features) {
      const part = lineParts(feature.geometry)[0];
      if (part && part[0]) sample.push(part[0]);
      if (sample.length >= 5) break;
    }
    if (!sample.length) return features;
    const normal = sample.reduce((s, c) => s + Math.abs(c[0] - cx) + Math.abs(c[1] - cy), 0);
    const swapped = sample.reduce((s, c) => s + Math.abs(c[1] - cx) + Math.abs(c[0] - cy), 0);
    if (swapped >= normal) return features;
    const swap = coords => Array.isArray(coords[0]) ? coords.map(swap) : [coords[1], coords[0], ...coords.slice(2)];
    return features.map(feature => feature.geometry ? { ...feature, geometry: { ...feature.geometry, coordinates: swap(feature.geometry.coordinates) } } : feature);
  }
  async function requestTile(layer, tile, variantIndex) {
    const variant = VARIANTS[variantIndex];
    const params = new URLSearchParams({
      SERVICE: 'WFS', VERSION: '2.0.0', REQUEST: 'GetFeature', TYPENAMES: layer,
      COUNT: '1500', OUTPUTFORMAT: 'application/json', ...variant.params(tile)
    });
    const payload = await fetchJson(`${WFS_URL}?${params}`);
    if (!Array.isArray(payload.features)) throw new Error('GeoJSON sans liste de features');
    const features = fixAxisOrder(payload.features, tile);
    const matched = Number(payload.numberMatched);
    return { features, overflow: features.length >= SPLIT_THRESHOLD || (Number.isFinite(matched) && matched > features.length) };
  }

  /* Cache IndexedDB (tuiles compactes) : discret, ignoré s'il est indisponible. */
  function openCache() {
    return new Promise(resolve => {
      if (typeof indexedDB === 'undefined') return resolve(null);
      try {
        const request = indexedDB.open(CACHE_DB, 1);
        request.onupgradeneeded = () => request.result.createObjectStore('tiles');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
      } catch { resolve(null); }
    });
  }
  function cacheGet(db, key) {
    return new Promise(resolve => {
      if (!db) return resolve(null);
      try {
        const request = db.transaction('tiles').objectStore('tiles').get(key);
        request.onsuccess = () => {
          const value = request.result;
          resolve(value && Date.now() - value.cachedAt < CACHE_TTL ? value.features : null);
        };
        request.onerror = () => resolve(null);
      } catch { resolve(null); }
    });
  }
  function cachePut(db, key, features) {
    if (!db) return;
    try { db.transaction('tiles', 'readwrite').objectStore('tiles').put({ cachedAt: Date.now(), features }, key); } catch { /* quota */ }
  }
  function compactFeature(feature) {
    const p = feature.properties || {};
    return {
      id: String(prop(p, 'CLEABS') || feature.id || ''),
      p: {
        NATURE: prop(p, 'NATURE'), FICTIF: prop(p, 'FICTIF'), ACCES_PIETON: prop(p, 'ACCES_PIETON', 'ACCES_PED', 'ACCES_PIED'),
        ETAT_DE_L_OBJET: prop(p, 'ETAT_DE_L_OBJET', 'ETAT'), NATURE_DE_LA_RESTRICTION: prop(p, 'NATURE_DE_LA_RESTRICTION', 'NAT_RESTR'),
        PERIODE_DE_FERMETURE: prop(p, 'PERIODE_DE_FERMETURE', 'FERMETURE'), POSITION_PAR_RAPPORT_AU_SOL: prop(p, 'POSITION_PAR_RAPPORT_AU_SOL'),
        IMPORTANCE: prop(p, 'IMPORTANCE'), CLEABS: prop(p, 'CLEABS')
      },
      geometry: feature.geometry
    };
  }

  async function loadTiles(layer, box, anchor, onProgress, options = {}) {
    const db = await openCache();
    // options.onlyKeys : ne charger que ces tuiles (extension en cours de partie) ; sinon toutes celles de l'emprise.
    const queue = tilesFor(box).filter(tile => !options.onlyKeys || options.onlyKeys.has(tile.key));
    const loadedKeys = [];
    const centerDistance = t => Math.hypot((t.west + t.east) / 2 - anchor.lon, (t.south + t.north) / 2 - anchor.lat);
    // Les tuiles proches du départ d'abord : si le réseau est incomplet, c'est là qu'on en a besoin.
    queue.sort((a, b) => centerDistance(a) - centerDistance(b));
    const total = queue.length;
    const features = [];
    const seen = new Set();
    const failed = [];
    let done = 0;
    const addCompact = list => {
      for (const item of list) {
        const key = item.id || JSON.stringify(item.geometry).slice(0, 200);
        if (seen.has(key)) continue;
        seen.add(key);
        features.push({ id: item.id, properties: item.p, geometry: item.geometry });
      }
    };
    async function processTile(tile) {
      const cacheKey = `${layer}|${tile.key}`;
      const cached = await cacheGet(db, cacheKey);
      if (cached) { addCompact(cached); return; }
      const all = VARIANTS.map((_, i) => i);
      const order = workingVariant === null ? all : [workingVariant, ...all.filter(i => i !== workingVariant)];
      let lastError = null;
      for (const variantIndex of order) {
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const result = await requestTile(layer, tile, variantIndex);
            // Tant qu'aucune syntaxe n'a donné de résultat, une réponse vide n'est pas concluante :
            // un BBOX mal interprété (axes inversés) renvoie aussi zéro objet.
            if (workingVariant === null && !result.features.length) { lastDiagnostic.push(`Syntaxe « ${VARIANTS[variantIndex].name} » : 0 tronçon pour la zone ${tile.key}.`); lastError = new Error('vide'); break; }
            if (workingVariant === null) { workingVariant = variantIndex; lastDiagnostic.push(`Syntaxe WFS retenue : ${VARIANTS[variantIndex].name}.`); }
            if (result.overflow && tile.depth < 3) {
              for (const part of splitTile(tile)) await processTile(part);
              return;
            }
            const compact = result.features.map(compactFeature);
            addCompact(compact);
            cachePut(db, cacheKey, compact);
            return;
          } catch (error) {
            lastError = error;
            lastDiagnostic.push(`Zone ${tile.key} · ${VARIANTS[variantIndex].name} : ${error.message}`);
            if (attempt === 0) await sleep(400);
          }
        }
      }
      throw lastError || new Error('échec');
    }
    const report = () => { if (onProgress) onProgress(`Réseau pédestre : zone ${done}/${total} · ${features.length.toLocaleString('fr-FR')} tronçons`); };
    const runOne = async tile => {
      try { await processTile(tile); loadedKeys.push(tile.key); } catch (error) { failed.push({ tile, error: error.message }); }
      done++; report();
    };
    // La première tuile (celle du départ) est traitée seule : elle détermine la syntaxe valide.
    if (queue.length) await runOne(queue.shift());
    const worker = async () => { while (queue.length) await runOne(queue.shift()); };
    await Promise.all([worker(), worker(), worker()]);
    if (db) db.close();
    return { features, failed, tileCount: total, loadedKeys };
  }

  /* ───────────── Construction du graphe ───────────── */
  function nodeKey(coord, level) {
    return `${Number(coord[0]).toFixed(5)},${Number(coord[1]).toFixed(5)}|${normalize(level || '0')}`;
  }
  const LEVELS = ['0', '1', '-1', '2', '-2', '3', '-3', '4', '-4'];
  function sameHeight(a, b) { return a === null || b === null || Math.abs(a - b) <= 2.5; }
  function recomputeVertical(edge) {
    edge.up = 0; edge.down = 0;
    edge.elevationKnown = edge.coords.every(c => c[2] !== null && c[2] !== undefined);
    if (!edge.elevationKnown) return;
    for (let i = 1; i < edge.coords.length; i++) {
      const delta = edge.coords[i][2] - edge.coords[i - 1][2];
      if (delta > 0) edge.up += delta; else edge.down -= delta;
    }
  }
  /* Ajoute des tronçons au graphe (construction initiale ou extension) : les nœuds sont fusionnés par coordonnées,
     donc un tronçon qui chevauche deux tuiles se raccorde tout seul. Les identifiants existants ne changent jamais. */
  function addFeaturesToGraph(g, features, generation) {
    const { nodes, edges } = g;
    const added = [];
    let rejected = 0;
    const addNode = (coord, level) => {
      let id = nodeKey(coord, level);
      // Un pont commence là où s'arrête la rue : deux extrémités confondues se raccordent même si leur niveau diffère,
      // sauf si l'altitude montre qu'un tronçon passe réellement au-dessus de l'autre.
      if (!nodes[id]) id = LEVELS.map(other => nodeKey(coord, other)).find(key => nodes[key] && sameHeight(nodes[key].z, finiteZ(coord[2]))) || id;
      if (!nodes[id]) nodes[id] = { id, lon: Number(coord[0]), lat: Number(coord[1]), z: finiteZ(coord[2]), level: String(level || '0'), edges: [] };
      return id;
    };
    const ordered = [...(features || [])].sort((a, b) => String(prop(a.properties, 'CLEABS') || a.id || '').localeCompare(String(prop(b.properties, 'CLEABS') || b.id || ''), 'fr'));
    for (const feature of ordered) {
      const properties = feature.properties || {};
      const kind = featureIsWalkable(properties);
      if (!kind || !feature.geometry) { rejected++; continue; }
      const level = prop(properties, 'POSITION_PAR_RAPPORT_AU_SOL') ?? '0';
      const rawId = prop(properties, 'CLEABS') || feature.id || `feature-${Object.keys(edges).length}`;
      lineParts(feature.geometry).forEach((coords, partIndex) => {
        const line = (coords || []).filter(c => Array.isArray(c) && Number.isFinite(Number(c[0])) && Number.isFinite(Number(c[1])))
          .map(c => [Number(c[0]), Number(c[1]), finiteZ(c[2])]);
        if (line.length < 2) return;
        const id = `${rawId}:${partIndex}`;
        if (g.knownEdgeKeys.has(id)) return;   // déjà connu (le tronçon a pu être découpé depuis, ou revenir d'une tuile voisine)
        const distance = lengthOf(line);
        if (!Number.isFinite(distance) || distance < 1) return;
        const from = addNode(line[0], level);
        const to = addNode(line[line.length - 1], level);
        if (from === to) return; // boucle sur elle-même : ignorée
        g.knownEdgeKeys.add(id);
        edges[id] = makeEdge(id, from, to, line, distance, kind, properties, level, generation);
        nodes[from].edges.push(id); nodes[to].edges.push(id);
        added.push(id);
      });
    }
    return { added, rejected };
  }
  function buildGraph(features, extra = {}) {
    const g = { nodes: {}, edges: {}, stats: {}, bounds: extra.bounds || null, layer: lastLayer, loadedAt: new Date().toISOString(), elevation: 'absente', generation: 0, loadedTiles: new Set(), tileFailures: new Map(), knownEdgeKeys: new Set() };
    const { rejected } = addFeaturesToGraph(g, features, 0);
    repairTopology(g);
    computeComponents(g);
    updateStats(g, features, rejected, extra);
    if (Object.values(g.edges).some(e => e.elevationKnown)) g.elevation = Object.values(g.edges).every(e => e.elevationKnown) ? 'complète' : 'partielle';
    return g;
  }
  function makeEdge(id, from, to, line, distance, kind, properties, level, generation = 0) {
    const edge = {
      id, from, to, coords: line, distance, gen: generation,
      nature: String(prop(properties, 'NATURE') || kind.label), kind: kind.kind, label: kind.label,
      walkFactor: kind.walkFactor, effort: kind.effort, busy: Boolean(kind.busy), ring: Boolean(kind.ring),
      importance: prop(properties, 'IMPORTANCE') ?? null,
      access: kind.access, accessDifficulty: kind.accessDifficulty, accessRestricted: kind.accessRestricted,
      restriction: kind.restriction, restrictionDescentOnly: normalize(kind.restriction).includes('interdit a la descente'),
      closure: kind.closure, level: String(level), up: 0, down: 0, elevationKnown: false, virtual: false
    };
    recomputeVertical(edge);
    return edge;
  }
  function attachEdge(g, edge) {
    g.edges[edge.id] = edge;
    g.nodes[edge.from].edges.push(edge.id);
    g.nodes[edge.to].edges.push(edge.id);
  }
  function detachEdge(g, edge) {
    delete g.edges[edge.id];
    for (const nodeId of [edge.from, edge.to]) {
      const node = g.nodes[nodeId];
      const index = node.edges.indexOf(edge.id);
      if (index >= 0) node.edges.splice(index, 1);
    }
  }
  function splitEdgeAt(g, edge, vertexIndex) {
    const coord = edge.coords[vertexIndex];
    const newId = nodeKey(coord, edge.level);
    if (!g.nodes[newId]) g.nodes[newId] = { id: newId, lon: coord[0], lat: coord[1], z: coord[2], level: edge.level, edges: [] };
    if (newId === edge.from || newId === edge.to) return newId;
    detachEdge(g, edge);
    const partA = edge.coords.slice(0, vertexIndex + 1), partB = edge.coords.slice(vertexIndex);
    for (const [suffix, from, to, coords] of [['a', edge.from, newId, partA], ['b', newId, edge.to, partB]]) {
      const piece = { ...edge, id: `${edge.id}#${suffix}`, from, to, coords, distance: Math.max(1, lengthOf(coords)) };
      recomputeVertical(piece);
      attachEdge(g, piece);
    }
    return newId;
  }
  function addVirtualLink(g, aId, bId, distance) {
    if (aId === bId) return;
    const a = g.nodes[aId], b = g.nodes[bId];
    const id = `link:${aId}>${bId}`;
    if (g.edges[id]) return;
    const edge = {
      id, from: aId, to: bId, coords: [[a.lon, a.lat, a.z], [b.lon, b.lat, b.z]], distance: Math.max(distance, 1),
      nature: 'Liaison', kind: 'liaison', label: 'Liaison', walkFactor: 1.4, effort: 14, busy: false, ring: false, importance: null,
      access: null, accessDifficulty: false, accessRestricted: false, restriction: null, restrictionDescentOnly: false, closure: null,
      level: a.level, up: 0, down: 0, elevationKnown: false, virtual: true, gen: g.generation || 0
    };
    recomputeVertical(edge);
    attachEdge(g, edge);
  }
  /* Les données BD TOPO sont topologiques en théorie. En pratique, des sentiers s'arrêtent à quelques mètres
     d'une route, ou rejoignent un tronçon en son milieu. On répare ces cas au lieu de laisser le graphe en morceaux. */
  function repairTopology(g, options = {}) {
    // options.region : ne réparer qu'autour d'une zone (extension) ; options.generation : ne découper que les tronçons de cette génération,
    // pour que les identifiants déjà utilisés par la partie (tronçons parcourus…) restent valables.
    const region = options.region ? { west: options.region.west - 0.0006, east: options.region.east + 0.0006, south: options.region.south - 0.0005, north: options.region.north + 0.0005 } : null;
    const inRegion = c => !region || (c[0] >= region.west && c[0] <= region.east && c[1] >= region.south && c[1] <= region.north);
    const CELL = 0.00018; // ≈ 20 m
    const grid = new Map();
    const push = (coord, item) => {
      const key = `${Math.floor(coord[0] / CELL)}_${Math.floor(coord[1] / CELL)}`;
      const list = grid.get(key);
      if (list) list.push(item); else grid.set(key, [item]);
    };
    const indexEdge = edge => edge.coords.forEach((c, index) => push(c, { edgeId: edge.id, index, coord: c }));
    for (const edge of Object.values(g.edges)) if (!region || edge.coords.some(inRegion)) indexEdge(edge);
    const nearby = (coord, radiusM) => {
      const out = [];
      const cx = Math.floor(coord[0] / CELL), cy = Math.floor(coord[1] / CELL);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        for (const item of grid.get(`${cx + dx}_${cy + dy}`) || []) {
          const d = haversine(coord, item.coord);
          if (d <= radiusM) out.push({ ...item, d });
        }
      }
      return out.sort((p, q) => p.d - q.d || p.edgeId.localeCompare(q.edgeId));
    };
    const deadEnds = Object.values(g.nodes).filter(n => n.edges.length === 1 && inRegion([n.lon, n.lat])).sort((a, b) => a.id.localeCompare(b.id));
    let snapped = 0, linked = 0;
    for (const node of deadEnds) {
      if (node.edges.length !== 1) continue;
      const ownEdgeId = node.edges[0];
      // Les tronçons remplacés par un découpage ne sont plus dans g.edges : leurs anciens sommets sont ignorés ici.
      const candidates = nearby([node.lon, node.lat], LINK_TOLERANCE_M).filter(item => {
        const edge = g.edges[item.edgeId];
        if (!edge || edge.id === ownEdgeId || edge.virtual || edge.level !== node.level) return false;
        // Un tronçon déjà connu de la partie n'est jamais découpé : on ne s'y raccorde que par ses extrémités.
        const interior = item.index !== 0 && item.index !== edge.coords.length - 1;
        return !(interior && options.generation !== undefined && edge.gen !== options.generation);
      });
      if (!candidates.length) continue;
      const best = candidates[0];
      const edge = g.edges[best.edgeId];
      const isEndpoint = best.index === 0 || best.index === edge.coords.length - 1;
      if (isEndpoint) {
        const targetId = best.index === 0 ? edge.from : edge.to;
        if (targetId !== node.id) { addVirtualLink(g, node.id, targetId, best.d); linked++; }
      } else if (best.d <= SNAP_TOLERANCE_M) {
        const newId = splitEdgeAt(g, edge, best.index);
        for (const piece of [g.edges[`${edge.id}#a`], g.edges[`${edge.id}#b`]]) if (piece) indexEdge(piece);
        addVirtualLink(g, node.id, newId, best.d); snapped++;
      }
    }
    g.repairs = { snapped, linked };
  }
  function computeComponents(g) {
    const parent = {};
    const find = id => { while (parent[id] !== id) { parent[id] = parent[parent[id]]; id = parent[id]; } return id; };
    for (const id of Object.keys(g.nodes)) parent[id] = id;
    for (const edge of Object.values(g.edges)) {
      const a = find(edge.from), b = find(edge.to);
      if (a !== b) parent[a] = b;
    }
    const sizes = {};
    for (const id of Object.keys(g.nodes)) {
      const root = find(id);
      g.nodes[id].comp = root;
      sizes[root] = sizes[root] || { edges: 0, meters: 0 };
    }
    for (const edge of Object.values(g.edges)) {
      const info = sizes[g.nodes[edge.from].comp];
      info.edges++; info.meters += edge.distance;
    }
    g.components = sizes;
    g.mainComponent = Object.keys(sizes).sort((a, b) => sizes[b].meters - sizes[a].meters || a.localeCompare(b))[0] || null;
  }
  function updateStats(g, features, rejected, extra) {
    const nodeList = Object.values(g.nodes);
    const main = g.components[g.mainComponent];
    g.stats = {
      featureCount: (features || []).length, edgeCount: Object.keys(g.edges).length, nodeCount: nodeList.length,
      junctionCount: nodeList.filter(n => n.edges.length >= 3).length, isolatedCount: nodeList.filter(n => n.edges.length < 2).length,
      rejectedFeatureCount: rejected, componentCount: Object.keys(g.components).length,
      mainComponentKm: main ? main.meters / 1000 : 0, repairs: g.repairs || { snapped: 0, linked: 0 },
      failedTiles: extra.failedTiles || 0, tileCount: extra.tileCount || 0
    };
  }

  /* ───────────── Extension du graphe en cours de partie (jeu libre) ───────────── */
  let extending = null;
  const TILE_RETRY_MS = 20000;

  function mergeFeatures(features, region, extra = {}) {
    const generation = (graph.generation || 0) + 1;
    graph.generation = generation;
    const { added, rejected } = addFeaturesToGraph(graph, features, generation);
    repairTopology(graph, { region, generation });
    computeComponents(graph);
    graph.contextCache = null; graph.pocketCache = null;
    const previous = graph.stats?.featureCount || 0;
    updateStats(graph, features, rejected, extra);
    graph.stats.featureCount += previous;
    graph.stats.tileCount = graph.loadedTiles.size;
    const newEdgeIds = Object.values(graph.edges).filter(e => e.gen === generation).map(e => e.id);
    return { generation, addedEdgeIds: newEdgeIds, rawAdded: added.length };
  }
  /* Tuiles de base (≈ 4 km) qui touchent un carré de côté 2 × radiusM centré sur le point, et ne sont pas encore chargées. */
  function missingTiles(lon, lat, radiusM, now = Date.now()) {
    if (!graph) return [];
    return tilesFor(bboxAround([{ lon, lat }], radiusM / 1000))
      .filter(tile => !graph.loadedTiles.has(tile.key) && (graph.tileFailures.get(tile.key) || 0) <= now);
  }
  /* Charge les tuiles manquantes autour d'un point et les fusionne au graphe. Un seul chargement à la fois :
     si un chargement est en cours, on renvoie la même promesse (l'appelant revérifiera ensuite la couverture). */
  function extendArea(options) {
    if (!graph) return Promise.reject(new Error('Le réseau n’est pas chargé.'));
    if (extending) return extending;
    const missing = missingTiles(options.lon, options.lat, options.radiusM ?? 3000);
    if (!missing.length) return Promise.resolve(null);
    const box = {
      west: Math.min(...missing.map(t => t.west)), east: Math.max(...missing.map(t => t.east)),
      south: Math.min(...missing.map(t => t.south)), north: Math.max(...missing.map(t => t.north))
    };
    extending = (async () => {
      const { features, failed, loadedKeys } = await loadTiles(lastLayer, box, { lon: options.lon, lat: options.lat }, options.onProgress, { onlyKeys: new Set(missing.map(t => t.key)) });
      for (const key of loadedKeys) graph.loadedTiles.add(key);
      for (const item of failed) graph.tileFailures.set(item.tile.key, Date.now() + TILE_RETRY_MS);
      if (failed.length) lastSource = 'WFS Géoplateforme (partiel)';
      const merged = features.length ? mergeFeatures(features, box, { failedTiles: failed.length }) : { generation: graph.generation, addedEdgeIds: [], rawAdded: 0 };
      return { ...merged, loadedTiles: loadedKeys.length, failedTiles: failed.length, requestedTiles: missing.length };
    })().finally(() => { extending = null; });
    return extending;
  }

  /* ───────────── Altitude (API altimétrie IGN) ───────────── */
  async function postAltitudes(points) {
    const body = { lon: points.map(p => p[0].toFixed(6)).join('|'), lat: points.map(p => p[1].toFixed(6)).join('|'), resource: ALTI_RESOURCE, delimiter: '|', indent: 'false', measures: 'false', zonly: 'true' };
    const response = await fetch(ALTI_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) });
    if (!response.ok) throw new Error(`altimétrie HTTP ${response.status}`);
    const data = await response.json();
    const values = (data.elevations || []).map(entry => typeof entry === 'object' && entry !== null ? entry.z : entry).map(Number);
    if (values.length !== points.length) throw new Error('altimétrie : nombre de points inattendu');
    return values;
  }
  /* Échantillonne chaque tronçon tous les ~spacing mètres, interroge l'API par lots, puis interpole. */
  async function enrichElevation(options = {}) {
    if (!graph) return { ok: false, reason: 'graphe absent' };
    const onProgress = options.onProgress;
    const edges = Object.values(graph.edges).filter(e => !e.elevationKnown && !e.virtual && (!options.edgeIds || options.edgeIds.has(e.id)));
    if (!edges.length) { graph.elevation = 'complète'; return { ok: true, sampled: 0 }; }
    const maxPoints = options.maxPoints || 14000;
    let spacing = options.spacing || 120;
    const planFor = spacingM => edges.map(edge => {
      const picks = [0];
      let acc = 0, mark = spacingM;
      for (let i = 1; i < edge.coords.length; i++) {
        acc += haversine(edge.coords[i - 1], edge.coords[i]);
        if (acc >= mark && i < edge.coords.length - 1) { picks.push(i); mark = acc + spacingM; }
      }
      picks.push(edge.coords.length - 1);
      return picks;
    });
    const pointKey = c => `${c[0].toFixed(5)},${c[1].toFixed(5)}`;
    let plan = planFor(spacing);
    const unique = new Map();
    const collect = () => {
      unique.clear();
      plan.forEach((picks, e) => picks.forEach(i => {
        const c = edges[e].coords[i];
        const key = pointKey(c);
        if (!unique.has(key)) unique.set(key, { coord: [c[0], c[1]], z: null });
      }));
    };
    collect();
    while (unique.size > maxPoints && spacing < 3000) { spacing *= 1.6; plan = planFor(spacing); collect(); }
    const entries = [...unique.values()];
    const batches = [];
    for (let i = 0; i < entries.length; i += 300) batches.push(entries.slice(i, i + 300));
    const totalBatches = batches.length;
    let doneBatches = 0, failedBatches = 0;
    const fill = async batch => {
      const values = await postAltitudes(batch.map(entry => entry.coord));
      batch.forEach((entry, i) => { entry.z = finiteZ(values[i]); });
    };
    const worker = async () => {
      while (batches.length) {
        const batch = batches.shift();
        try { await fill(batch); } catch (first) {
          try { await sleep(500); await fill(batch); } catch (second) { failedBatches++; lastDiagnostic.push(`Altitude : ${second.message}`); }
        }
        doneBatches++;
        if (onProgress) onProgress(`Altitudes IGN : ${doneBatches}/${totalBatches} lots`);
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    let enriched = 0;
    edges.forEach((edge, e) => {
      const known = plan[e].map(i => ({ i, z: unique.get(pointKey(edge.coords[i]))?.z ?? null })).filter(p => p.z !== null);
      if (known.length < 2 || known[0].i !== 0 || known[known.length - 1].i !== edge.coords.length - 1) return;
      let k = 0;
      for (let i = 0; i < edge.coords.length; i++) {
        while (k < known.length - 2 && i > known[k + 1].i) k++;
        const a = known[k], b = known[k + 1];
        const t = b.i === a.i ? 0 : (i - a.i) / (b.i - a.i);
        edge.coords[i][2] = Math.round((a.z + (b.z - a.z) * Math.min(1, Math.max(0, t))) * 10) / 10;
      }
      recomputeVertical(edge);
      enriched++;
    });
    for (const node of Object.values(graph.nodes)) {
      for (const edgeId of node.edges) {
        const edge = graph.edges[edgeId];
        if (edge.virtual || !edge.elevationKnown) continue;
        node.z = edge.from === node.id ? edge.coords[0][2] : edge.coords[edge.coords.length - 1][2];
        break;
      }
    }
    for (const edge of Object.values(graph.edges)) {
      if (!edge.virtual) continue;
      edge.coords[0][2] = graph.nodes[edge.from].z; edge.coords[1][2] = graph.nodes[edge.to].z;
      recomputeVertical(edge);
    }
    graph.elevation = enriched === edges.length ? 'complète' : enriched ? 'partielle' : 'absente';
    return { ok: enriched > 0, sampled: entries.length, enriched, total: edges.length, failedBatches };
  }

  /* ───────────── Chargement d'une zone ───────────── */
  async function loadArea(options) {
    const points = options.points;
    if (!points?.length) throw new Error('Aucun point de départ pour définir la zone.');
    const onProgress = options.onProgress;
    lastDiagnostic = [];
    const box = options.bbox || bboxAround(points, options.marginKm ?? 6);
    if (onProgress) onProgress('Lecture du catalogue WFS…');
    lastLayer = await discoverLayer();
    const { features, failed, tileCount, loadedKeys } = await loadTiles(lastLayer, box, points[0], onProgress);
    if (!features.length) {
      const detail = lastDiagnostic.slice(-4).join(' · ');
      throw new Error(`Le service WFS n’a renvoyé aucun tronçon autour du point de départ. ${detail}`.trim());
    }
    if (failed.length) lastDiagnostic.push(`${failed.length} zone(s) sur ${tileCount} non chargée(s) : ${[...new Set(failed.map(f => f.error))].slice(0, 3).join(' ; ')}`);
    graph = buildGraph(features, { bounds: box, failedTiles: failed.length, tileCount });
    graph.layer = lastLayer;
    for (const key of loadedKeys) graph.loadedTiles.add(key);
    for (const item of failed) graph.tileFailures.set(item.tile.key, Date.now() + TILE_RETRY_MS);
    lastSource = failed.length ? 'WFS Géoplateforme (partiel)' : 'WFS Géoplateforme';
    if (!Object.keys(graph.edges).length) { graph = null; throw new Error('Aucun tronçon pédestre exploitable dans cette zone (sentiers, chemins, routes).'); }
    return graph;
  }

  /* ───────────── Plus courts chemins ───────────── */
  function MinHeap() { this.items = []; }
  MinHeap.prototype.push = function (item) {
    const a = this.items; a.push(item); let i = a.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (a[p].priority <= item.priority) break; a[i] = a[p]; i = p; }
    a[i] = item;
  };
  MinHeap.prototype.pop = function () {
    const a = this.items; if (!a.length) return null;
    const root = a[0], last = a.pop();
    if (a.length) {
      let i = 0;
      while (true) {
        let c = i * 2 + 1; if (c >= a.length) break;
        if (c + 1 < a.length && a[c + 1].priority < a[c].priority) c++;
        if (a[c].priority >= last.priority) break;
        a[i] = a[c]; i = c;
      }
      a[i] = last;
    }
    return root;
  };
  function traversalAllowed(edge, fromId, toId) {
    if (edge.kind === 'hors') return false;   // franchi seulement via l'événement de traversée
    if (!edge.restrictionDescentOnly || !edge.elevationKnown) return true;
    const forward = edge.from === fromId && edge.to === toId;
    const coords = forward ? edge.coords : [...edge.coords].reverse();
    return !(coords[0][2] > coords[coords.length - 1][2]);
  }
  function directionalClimb(edge, forward) {
    if (!edge.elevationKnown) return { up: 0, down: 0 };
    return forward ? { up: edge.up, down: edge.down } : { up: edge.down, down: edge.up };
  }
  /* Règle de Naismith adoucie : ~3,4 km/h à plat avec le facteur de terrain, +9 min par 100 m de montée. */
  function edgeMinutes(edge, forward) {
    const km = edge.distance / 1000;
    const { up, down } = directionalClimb(edge, forward);
    return km / (3.4 / edge.walkFactor) * 60 + up * 0.09 + down * 0.025;
  }
  function edgeCost(edge, mode, forward = true) {
    const distance = edge.distance;
    if (mode === 'direct') return distance;
    const { up } = directionalClimb(edge, forward);
    if (mode === 'footpath') {
      const factor = { sentier: 0.9, chemin: 1.0, empierr: 1.42, escalier: 1.32, route: 2.0, cyclable: 1.8, liaison: 1.4 }[edge.kind] || 1.2;
      return distance * factor * (edge.busy ? 1.6 : 1) + up * 6;
    }
    if (mode === 'easy') {
      const factor = { sentier: 1.24, chemin: 1.02, empierr: 0.94, escalier: 1.8, route: 0.92, cyclable: 0.95, liaison: 1.2 }[edge.kind] || 1.2;
      return distance * factor + up * 9;
    }
    if (mode === 'time') return edgeMinutes(edge, forward) * (edge.kind === 'route' ? 1.35 : edge.kind === 'sentier' ? 0.93 : 1) * (edge.busy ? 1.5 : 1);
    return distance * edge.walkFactor + up * 7;
  }
  /* options.penalty : Map edgeId → multiplicateur (pour éviter de repasser par les mêmes tronçons). */
  function dijkstra(startId, mode, options = {}) {
    const dist = new Map([[startId, 0]]);
    const previous = new Map();
    const heap = new MinHeap(); heap.push({ id: startId, priority: 0 });
    const visited = new Set();
    const penalty = options.penalty || null;
    while (heap.items.length) {
      const current = heap.pop();
      if (visited.has(current.id)) continue;
      visited.add(current.id);
      if (options.goalId && current.id === options.goalId) break;
      const node = graph.nodes[current.id];
      for (const edgeId of node.edges) {
        const edge = graph.edges[edgeId];
        const forward = edge.from === current.id;
        const nextId = forward ? edge.to : edge.from;
        if (visited.has(nextId) || !traversalAllowed(edge, current.id, nextId)) continue;
        const nextCost = current.priority + edgeCost(edge, mode, forward) * (penalty?.get(edgeId) || 1);
        if (nextCost < (dist.get(nextId) ?? Infinity)) {
          dist.set(nextId, nextCost);
          previous.set(nextId, { nodeId: current.id, edgeId });
          heap.push({ id: nextId, priority: nextCost });
        }
      }
    }
    return { dist, previous, startId };
  }
  function pathFromTree(tree, goalId) {
    if (goalId === tree.startId) return { nodeIds: [goalId], edgeIds: [], distance: 0, cost: 0 };
    if (!tree.previous.has(goalId)) return null;
    const nodeIds = [goalId], edgeIds = [];
    let cursor = goalId;
    while (cursor !== tree.startId) {
      const step = tree.previous.get(cursor); if (!step) return null;
      edgeIds.unshift(step.edgeId); nodeIds.unshift(step.nodeId); cursor = step.nodeId;
    }
    const distance = edgeIds.reduce((sum, id) => sum + graph.edges[id].distance, 0);
    return { nodeIds, edgeIds, distance, cost: tree.dist.get(goalId) };
  }
  /* options.penalizeEdgeIds (Set) + options.factor : décourage de repasser par des tronçons déjà parcourus. */
  function shortestPath(startId, goalId, mode = 'balanced', options = {}) {
    if (!graph || !graph.nodes[startId] || !graph.nodes[goalId]) return null;
    let penalty = options.penalty || null;
    if (options.penalizeEdgeIds?.size) {
      penalty = new Map(penalty || []);
      for (const id of options.penalizeEdgeIds) penalty.set(id, Math.max(penalty.get(id) || 1, options.factor || 4));
    }
    return pathFromTree(dijkstra(startId, mode, { goalId, penalty }), goalId);
  }
  function joinPaths(...paths) {
    const out = { nodeIds: [], edgeIds: [], distance: 0, cost: 0 };
    for (const path of paths.filter(Boolean)) {
      out.nodeIds.push(...(out.nodeIds.length ? path.nodeIds.slice(1) : path.nodeIds));
      out.edgeIds.push(...path.edgeIds);
      out.distance += path.distance; out.cost += path.cost || 0;
    }
    return out;
  }

  /* ───────────── Accrochage des points ───────────── */
  function nearestNode(lon, lat, options = {}) {
    if (!graph) return null;
    const maxDistance = options.maxDistance ?? 2500;
    const target = [lon, lat];
    const mainMeters = graph.components[graph.mainComponent]?.meters || 0;
    // Une composante minuscule (quelques dizaines de mètres isolés) n'est pas un point de départ crédible.
    const minMeters = options.component ? 0 : Math.min(1500, mainMeters * 0.05);
    let best = null;
    for (const node of Object.values(graph.nodes)) {
      if (options.component && node.comp !== options.component) continue;
      if (!options.component && (graph.components[node.comp]?.meters || 0) < minMeters) continue;
      const distance = haversine(target, [node.lon, node.lat]);
      if (!best || distance < best.distance || (distance === best.distance && node.id < best.node.id)) best = { node, distance };
    }
    return best && best.distance <= maxDistance ? best : null;
  }

  /* ───────────── Statistiques et profils ───────────── */
  function getRouteStats(path) {
    if (!path || !graph) return null;
    const stats = { distance: 0, effort: 0, minutes: 0, up: 0, down: 0, elevationKnown: true, edges: path.edgeIds.length };
    for (let i = 0; i < path.edgeIds.length; i++) {
      const edge = graph.edges[path.edgeIds[i]];
      const forward = edge.from === path.nodeIds[i];
      const km = edge.distance / 1000;
      const { up, down } = directionalClimb(edge, forward);
      stats.distance += edge.distance;
      stats.effort += km * edge.effort + up * 0.04;
      stats.minutes += edgeMinutes(edge, forward);
      stats.up += up; stats.down += down;
      if (!edge.elevationKnown) stats.elevationKnown = false;
    }
    if (!path.edgeIds.length) stats.elevationKnown = false;
    return stats;
  }
  function pathCoords(paths) {
    const list = Array.isArray(paths) ? paths : [paths];
    const coords = [];
    for (const path of list.filter(Boolean)) {
      for (let i = 0; i < path.edgeIds.length; i++) {
        const edge = graph.edges[path.edgeIds[i]];
        if (!edge) continue;
        const points = edge.from === path.nodeIds[i] ? edge.coords : [...edge.coords].reverse();
        coords.push(...(coords.length ? points.slice(1) : points));
      }
    }
    return coords;
  }
  function getRouteProfile(paths) {
    if (!graph) return null;
    const coords = pathCoords(paths);
    if (coords.length < 2 || coords.some(c => !Number.isFinite(c[2]))) return null;
    const distances = [0];
    let up = 0, down = 0;
    for (let i = 1; i < coords.length; i++) {
      distances[i] = distances[i - 1] + haversine(coords[i - 1], coords[i]);
      const dz = coords[i][2] - coords[i - 1][2];
      if (dz > 0) up += dz; else down += Math.abs(dz);
    }
    const sampleCount = Math.min(28, coords.length);
    const sampled = Array.from({ length: sampleCount }, (_, i) => {
      const index = Math.round(i * (coords.length - 1) / Math.max(1, sampleCount - 1));
      return { distance: distances[index], altitude: coords[index][2] };
    });
    return { labels: sampled.map(p => `${(p.distance / 1000).toFixed(1)}k`), alt: sampled.map(p => p.altitude), up, down, length: distances[distances.length - 1] / 1000, title: 'PROFIL BD TOPO + ALTI IGN' };
  }

  /* ───────────── Contexte de terrain : montagne, ville ou plaine ─────────────
   Calculé sur le voisinage du nœud (rayon de CONTEXT_RADIUS_M le long du réseau) :
   - ville : surtout des rues (routes) et beaucoup de carrefours rapprochés ;
   - montagne : altitude élevée, forte pente moyenne ou fort dénivelé local ;
   - plaine : tout le reste (campagne, périphérie, vallées larges).
   Sans altitude (API altimétrique indisponible), seule la nature des chemins permet de reconnaître la montagne. */
  const CONTEXT_RADIUS_M = 700;
  const CONTEXT_THRESHOLDS = { cityRoadShare: 0.6, cityJunctionsPerKm: 3.2, cityMinMeters: 400, mountainAltitude: 1000, mountainGrade: 0.10, mountainRange: 140, trailOnlyShare: 0.85 };
  function terrainContext(nodeId) {
    if (!graph?.nodes[nodeId]) return { kind: 'plain', altitude: null, grade: null, zRange: null, roadShare: 0, trailShare: 0, junctionsPerKm: 0, totalMeters: 0 };
    if (!graph.contextCache) graph.contextCache = new Map();
    const cached = graph.contextCache.get(nodeId);
    if (cached) return cached;
    const T = CONTEXT_THRESHOLDS;
    const reached = new Map([[nodeId, 0]]);
    const queue = [nodeId];
    const seenEdges = new Set();
    let total = 0, road = 0, trail = 0, vertical = 0, verticalLen = 0, junctions = 0, zMin = Infinity, zMax = -Infinity;
    for (let head = 0; head < queue.length; head++) {
      const id = queue[head];
      const node = graph.nodes[id];
      const here = reached.get(id);
      if (node.edges.length >= 3) junctions++;
      if (node.z !== null && node.z !== undefined) { zMin = Math.min(zMin, node.z); zMax = Math.max(zMax, node.z); }
      for (const edgeId of node.edges) {
        if (seenEdges.has(edgeId)) continue;
        seenEdges.add(edgeId);
        const edge = graph.edges[edgeId];
        const used = Math.min(edge.distance, CONTEXT_RADIUS_M - here);
        if (used <= 0) continue;
        total += used;
        if (edge.kind === 'route' || edge.kind === 'cyclable') road += used;
        else if (edge.kind === 'sentier' || edge.kind === 'chemin' || edge.kind === 'empierr' || edge.kind === 'escalier') trail += used;
        if (edge.elevationKnown) { vertical += (edge.up + edge.down) * used / edge.distance; verticalLen += used; }
        const other = edge.from === id ? edge.to : edge.from;
        const next = here + edge.distance;
        if (next <= CONTEXT_RADIUS_M && !reached.has(other)) { reached.set(other, next); queue.push(other); }
      }
    }
    const start = graph.nodes[nodeId];
    const altitude = start.z ?? null;
    const grade = verticalLen > 0 ? vertical / verticalLen : null;
    const zRange = Number.isFinite(zMax - zMin) ? zMax - zMin : null;
    const roadShare = total ? road / total : 0, trailShare = total ? trail / total : 0;
    const junctionsPerKm = total ? junctions / (Math.max(total, 300) / 1000) : 0;
    let kind = 'plain';
    if (roadShare >= T.cityRoadShare && junctionsPerKm >= T.cityJunctionsPerKm && total >= T.cityMinMeters) kind = 'city';
    else if ((altitude !== null && altitude >= T.mountainAltitude) || (grade !== null && grade >= T.mountainGrade) || (zRange !== null && zRange >= T.mountainRange)) kind = 'mountain';
    else if (grade === null && altitude === null && trailShare >= T.trailOnlyShare && roadShare < 0.1) kind = 'mountain';
    const result = { kind, altitude, grade, zRange, roadShare, trailShare, junctionsPerKm, totalMeters: total };
    graph.contextCache.set(nodeId, result);
    return result;
  }

  /* ───────────── Intersections décisionnelles ─────────────
   Toute intersection du graphe n'est pas une vraie décision pour le joueur :
   - une branche qui est un cul-de-sac (poche fermée, courte, qui ne mène nulle part) n'est pas une option ;
   - une intersection qui, une fois les culs-de-sac écartés, n'offre plus qu'une seule direction est traversée sans question ;
   - dans un réseau dense (ville), on ne redemande un choix qu'après une distance minimale ; les intersections
     intermédiaires sont traversées en suivant le plan, ou tout droit à défaut.
   Dans un réseau peu dense, chaque intersection offrant au moins deux directions utiles reste une décision. */
  const POCKET_BUDGET_M = 600;
  const DENSITY_STEPS = [{ junctionsPerKm: 3.2, meters: 500 }, { junctionsPerKm: 2.2, meters: 200 }];

  /* Distance minimale à parcourir entre deux décisions, selon la densité de carrefours autour du nœud. */
  function decisionSpacing(nodeId) {
    const density = terrainContext(nodeId).junctionsPerKm;
    for (const step of DENSITY_STEPS) if (density >= step.junctionsPerKm) return step.meters;
    return 0;
  }

  /* Composante du graphe privé du nœud, atteinte par la branche edgeId : explorée dans un budget de longueur. */
  function branchPocket(nodeId, edgeId) {
    if (!graph.pocketCache) graph.pocketCache = new Map();
    const key = `${nodeId}|${edgeId}`;
    const cached = graph.pocketCache.get(key);
    if (cached) return cached;
    const first = graph.edges[edgeId];
    const entry = first.from === nodeId ? first.to : first.from;
    const nodes = new Set([entry]);
    const queue = [entry];
    const seenEdges = new Set([edgeId]);
    let meters = first.distance, exceeded = meters > POCKET_BUDGET_M;
    for (let head = 0; head < queue.length && !exceeded; head++) {
      for (const id of graph.nodes[queue[head]].edges) {
        if (seenEdges.has(id)) continue;
        seenEdges.add(id);
        const edge = graph.edges[id];
        meters += edge.distance;
        if (meters > POCKET_BUDGET_M) { exceeded = true; break; }
        const other = edge.from === queue[head] ? edge.to : edge.from;
        if (other !== nodeId && !nodes.has(other)) { nodes.add(other); queue.push(other); }
      }
    }
    const result = { nodes, meters, exceeded };
    graph.pocketCache.set(key, result);
    return result;
  }

  /* Branches au départ d'un nœud (sauf celle par laquelle on est arrivé), avec leur statut de cul-de-sac.
     protectedNodes : nœuds qui comptent (points de passage, reste du plan) : une branche qui y mène n'est jamais un cul-de-sac. */
  function junctionBranches(nodeId, arrivalEdgeId = null, protectedNodes = null) {
    const node = graph.nodes[nodeId];
    const arrival = arrivalEdgeId ? graph.edges[arrivalEdgeId] : null;
    const prevId = arrival ? (arrival.from === nodeId ? arrival.to : arrival.from) : null;
    const out = [];
    for (const edgeId of node.edges) {
      if (edgeId === arrivalEdgeId) continue;
      const edge = graph.edges[edgeId];
      const nextId = edge.from === nodeId ? edge.to : edge.from;
      if (!traversalAllowed(edge, nodeId, nextId)) continue;
      const pocket = branchPocket(nodeId, edgeId);
      let deadEnd = !pocket.exceeded && !(prevId && pocket.nodes.has(prevId));
      if (deadEnd && protectedNodes) for (const id of pocket.nodes) if (protectedNodes.has(id)) { deadEnd = false; break; }
      out.push({ edgeId, nextId, deadEnd, pocketMeters: pocket.meters });
    }
    return out;
  }

  /* Cette branche mène-t-elle à un pont (niveau positif) sans autre carrefour en chemin ? */
  const BRIDGE_LOOKAHEAD_M = 80;
  function leadsToBridge(nodeId, edgeId) {
    let current = nodeId, id = edgeId, meters = 0;
    while (id && meters <= BRIDGE_LOOKAHEAD_M) {
      const edge = graph.edges[id];
      if (Number(edge.level) > 0) return true;
      meters += edge.distance;
      current = edge.from === current ? edge.to : edge.from;
      const node = graph.nodes[current];
      id = node.edges.length === 2 ? node.edges.find(other => other !== id) : null;
    }
    return false;
  }

  /* Faut-il demander un choix au joueur à ce nœud ? metersSince : distance parcourue depuis la dernière décision.
     options.autopilot : on est en train de traverser des intersections sans guide (tout droit), ce qui ajoute deux règles :
       - sur un rond-point, chaque nœud qui offre une sortie est une décision (sinon on ferait le tour sans jamais pouvoir sortir) ;
       - un carrefour déjà traversé (options.knownNodes) redevient une décision : c'est ce qui permet de sortir d'un sous-réseau de rues bouclées. */
  function decisionInfo(nodeId, arrivalEdgeId, metersSince, protectedNodes = null, options = {}) {
    const node = graph.nodes[nodeId];
    const arrival = arrivalEdgeId ? graph.edges[arrivalEdgeId] : null;
    const all = junctionBranches(nodeId, arrivalEdgeId, protectedNodes);
    const effective = all.filter(branch => !branch.deadEnd);
    let spacing = decisionSpacing(nodeId);
    if (options.autopilot && options.knownNodes?.has(nodeId)) spacing = 0;
    let decision, reason;
    if (node.edges.length <= 1) { decision = true; reason = 'cul-de-sac'; }
    else if (effective.length === 0) { decision = true; reason = 'impasse'; }
    else if (effective.length === 1) { decision = false; reason = 'sans alternative'; }
    else if (options.autopilot && arrival?.ring && effective.some(branch => !graph.edges[branch.edgeId].ring)) { decision = true; reason = 'sortie de rond-point'; }
    // Un pont est souvent le seul moyen de changer de rive : on ne passe jamais devant sans demander.
    else if (!(Number(arrival?.level) > 0) && effective.some(branch => leadsToBridge(nodeId, branch.edgeId))) { decision = true; reason = 'pont'; }
    else if (metersSince >= spacing) { decision = true; reason = 'carrefour'; }
    else { decision = false; reason = 'réseau dense'; }
    return { decision, reason, all, effective, spacing };
  }

  /* Direction de marche (radians, repère local) le long d'un tronçon, au voisinage d'un nœud. */
  function headingAt(edge, nodeId, leaving) {
    const c = edge.coords, n = c.length;
    let a, b;
    if (leaving) { if (edge.from === nodeId) { a = c[0]; b = c[1]; } else { a = c[n - 1]; b = c[n - 2]; } }
    else if (edge.to === nodeId) { a = c[n - 2]; b = c[n - 1]; } else { a = c[1]; b = c[0]; }
    return Math.atan2(b[1] - a[1], (b[0] - a[0]) * Math.cos(a[1] * Math.PI / 180));
  }
  /* Traversée d'une intersection sans question : la branche la plus « tout droit », à nature de voie égale.
     avoidEdges (objet avec has()) : rues déjà parcourues, désavantagées de ~90° pour qu'on préfère une rue nouvelle
     plutôt que de repasser par les mêmes boucles. */
  const AVOID_PENALTY = 1.6;
  function straightestBranch(nodeId, arrivalEdgeId, branches, avoidEdges = null) {
    if (!branches.length) return null;
    const arrival = graph.edges[arrivalEdgeId];
    if (!arrival) return branches[0].edgeId;
    const incoming = headingAt(arrival, nodeId, false);
    const turn = branch => {
      let d = Math.abs(headingAt(graph.edges[branch.edgeId], nodeId, true) - incoming) % (2 * Math.PI);
      if (d > Math.PI) d = 2 * Math.PI - d;
      return d + (graph.edges[branch.edgeId].kind === arrival.kind ? 0 : 0.25) + (avoidEdges?.has(branch.edgeId) ? AVOID_PENALTY : 0);
    };
    return [...branches].sort((p, q) => turn(p) - turn(q) || p.edgeId.localeCompare(q.edgeId))[0].edgeId;
  }
  /* Écart angulaire minimal entre deux directions (radians, 0 à π). */
  function angleBetween(a, b) {
    let d = Math.abs(a - b) % (2 * Math.PI);
    return d > Math.PI ? 2 * Math.PI - d : d;
  }

  /* Marche depuis startId par firstEdgeId jusqu'à la prochaine décision. En chemin, les intersections sans enjeu sont
     traversées : en suivant `guide` (un chemin déjà calculé) tant qu'on est dessus, sinon tout droit. */
  function walkToDecision(startId, firstEdgeId, options = {}) {
    const { guide = null, targetNodeId = null, protectedNodes = null, maxMeters = 8000, knownNodes = null, avoidEdges = null } = options;
    const nodeIds = [startId], edgeIds = [];
    const walked = new Set();
    const avoid = { has: id => walked.has(id) || Boolean(avoidEdges?.has(id)) };
    let meters = 0, skipped = 0, current = startId, edgeId = firstEdgeId;
    let guideIndex = guide && guide.nodeIds[0] === startId && guide.edgeIds[0] === firstEdgeId ? 0 : -1;
    const seen = new Set([startId]);
    for (let step = 0; step < 600 && edgeId; step++) {
      const edge = graph.edges[edgeId];
      const next = edge.from === current ? edge.to : edge.from;
      if (!traversalAllowed(edge, current, next)) break;
      nodeIds.push(next); edgeIds.push(edgeId); walked.add(edgeId); meters += edge.distance;
      if (guideIndex >= 0) guideIndex += 1;
      if (next === targetNodeId) break;
      // Tant qu'un guide (le plan) indique la route, les règles « tout droit » ne s'appliquent pas.
      const guided = guideIndex >= 0 && guide.nodeIds[guideIndex] === next && Boolean(guide.edgeIds[guideIndex]);
      const info = decisionInfo(next, edgeId, meters, protectedNodes, { autopilot: !guided, knownNodes });
      if (info.decision || meters >= maxMeters) break;
      let nextEdge = null;
      if (guideIndex >= 0 && guide.nodeIds[guideIndex] === next && guide.edgeIds[guideIndex]) {
        const wanted = guide.edgeIds[guideIndex];
        if (graph.nodes[next].edges.includes(wanted) && wanted !== edgeId) nextEdge = wanted;
      }
      if (!nextEdge) { guideIndex = -1; nextEdge = straightestBranch(next, edgeId, info.effective, avoid); }
      // Revenir sur un nœud déjà traversé pendant cette marche (îlot de rues) : on s'arrête là plutôt que de tourner en rond.
      if (!nextEdge || (guideIndex < 0 && seen.has(next))) break;
      if (graph.nodes[next].edges.length >= 3) skipped += 1;
      seen.add(next); current = next; edgeId = nextEdge;
    }
    return { nodeIds, edgeIds, distance: meters, cost: 0, skipped };
  }

  /* Rond-point : depuis un nœud d'entrée, cherche sur tout l'anneau la sortie la plus dans l'axe de l'entrée (à écart d'angle
     comparable, la plus proche) et renvoie les tronçons à suivre : arcs de l'anneau par le plus court côté, puis la sortie. */
  function planRingExit(startId, entryEdgeId, entryHeading, protectedNodes = null) {
    const best = new Map([[startId, { dist: 0, edgeIds: [] }]]);
    const open = [startId], done = new Set();
    while (open.length) {
      open.sort((p, q) => best.get(p).dist - best.get(q).dist);
      const id = open.shift();
      if (done.has(id)) continue;
      done.add(id);
      for (const edgeId of graph.nodes[id].edges) {
        const edge = graph.edges[edgeId];
        if (!edge.ring) continue;
        const other = edge.from === id ? edge.to : edge.from;
        const dist = best.get(id).dist + edge.distance;
        if (!best.has(other) || dist < best.get(other).dist) { best.set(other, { dist, edgeIds: [...best.get(id).edgeIds, edgeId] }); open.push(other); }
      }
    }
    let choice = null;
    for (const [nodeId, route] of best) {
      for (const branch of junctionBranches(nodeId, nodeId === startId ? entryEdgeId : null, protectedNodes)) {
        const edge = graph.edges[branch.edgeId];
        if (edge.ring || branch.deadEnd || branch.edgeId === entryEdgeId) continue;
        const score = angleBetween(headingAt(edge, nodeId, true), entryHeading) + route.dist / 100 * 0.15;
        if (!choice || score < choice.score) choice = { score, edgeIds: [...route.edgeIds, branch.edgeId] };
      }
    }
    return choice;
  }

  /* Chemin suivi en continuant tout droit depuis un nœud (jeu libre : « continuer à marcher » sans objectif).
     Ne s'arrête jamais aux intersections ; s'arrête aux impasses, aux boucles et à la distance maximale. */
  function walkStraight(startId, arrivalEdgeId = null, options = {}) {
    const { protectedNodes = null, maxMeters = 12000, avoidEdges = null } = options;
    const nodeIds = [startId], edgeIds = [];
    const walked = new Set();
    const avoid = { has: id => walked.has(id) || Boolean(avoidEdges?.has(id)) };
    let meters = 0, current = startId, arrival = arrivalEdgeId, entryHeading = null, ringSteps = 0, forced = [];
    const seen = new Set([`${startId}|${arrival || ''}`]);
    for (let step = 0; step < 800 && meters < maxMeters; step++) {
      const arrivalEdge = arrival ? graph.edges[arrival] : null;
      if (arrivalEdge && !arrivalEdge.ring) { entryHeading = headingAt(arrivalEdge, current, false); ringSteps = 0; }
      const all = junctionBranches(current, arrival, protectedNodes);
      const useful = all.filter(branch => !branch.deadEnd);
      const usable = useful.length ? useful : all;
      if (!usable.length) break;
      let edgeId = null;
      // À l'entrée d'un rond-point : on choisit tout de suite la sortie la plus dans l'axe de l'entrée et on y va par l'anneau.
      if (!forced.length && arrivalEdge && !arrivalEdge.ring && entryHeading !== null && usable.some(branch => graph.edges[branch.edgeId].ring)) {
        const plan = planRingExit(current, arrival, entryHeading, protectedNodes);
        if (plan) forced = plan.edgeIds;
      }
      if (forced.length) edgeId = forced.shift();
      // Sans entrée connue (on démarre sur l'anneau) : première sortie raisonnablement dans l'axe.
      else if (arrivalEdge?.ring) {
        ringSteps += 1;
        const exits = usable.filter(branch => !graph.edges[branch.edgeId].ring);
        if (exits.length) {
          const turn = branch => entryHeading === null ? 0 : angleBetween(headingAt(graph.edges[branch.edgeId], current, true), entryHeading);
          const best = [...exits].sort((p, q) => turn(p) - turn(q) || p.edgeId.localeCompare(q.edgeId))[0];
          if (turn(best) <= (100 * Math.PI) / 180 || ringSteps >= 6) edgeId = best.edgeId;
        }
      }
      if (!edgeId) edgeId = arrival ? straightestBranch(current, arrival, usable, avoid) : [...usable].sort((p, q) => p.edgeId.localeCompare(q.edgeId))[0].edgeId;
      const edge = graph.edges[edgeId];
      const next = edge.from === current ? edge.to : edge.from;
      nodeIds.push(next); edgeIds.push(edgeId); walked.add(edgeId); meters += edge.distance;
      const key = `${next}|${edgeId}`;
      if (seen.has(key)) break;
      seen.add(key); current = next; arrival = edgeId;
    }
    return { nodeIds, edgeIds, distance: meters, cost: 0 };
  }

  /* ───────────── Planificateur d'itinéraires ─────────────
   * Entrée : départ, durée (jours), saison, rythme, objectif facultatif, forme (boucle / aller simple).
   * Sortie : jusqu'à trois itinéraires cohérents avec le budget de marche, sans aucun tracé préenregistré. */
  const DAILY_MINUTES = { spring: 380, summer: 420, autumn: 360, winter: 290 };
  const PACE = { easy: 0.8, normal: 1, fast: 1.25 };
  function dayMinutesFor(season, pace) {
    // 85 % du temps de marche : le reste part en pauses, repas et événements en route.
    return (DAILY_MINUTES[season] || 380) * (PACE[pace] || 1) * 0.85;
  }
  function pathMinutes(path) { return getRouteStats(path)?.minutes ?? 0; }
  /* Minutes de marche réelles cumulées le long de l'arbre des plus courts chemins. */
  function minutesMap(tree) {
    const map = new Map([[tree.startId, 0]]);
    for (const [id] of [...tree.dist.entries()].sort((a, b) => a[1] - b[1])) {
      if (id === tree.startId) continue;
      const step = tree.previous.get(id);
      const edge = graph.edges[step.edgeId];
      map.set(id, (map.get(step.nodeId) ?? 0) + edgeMinutes(edge, edge.from === step.nodeId));
    }
    return map;
  }
  function sharedFraction(a, b) {
    const setA = new Set(a.edgeIds);
    let shared = 0, total = 0;
    for (const id of b.edgeIds) { const d = graph.edges[id].distance; total += d; if (setA.has(id)) shared += d; }
    return total ? shared / total : 0;
  }
  function penaltyFor(path, factor) {
    const penalty = new Map();
    for (const id of path.edgeIds) penalty.set(id, factor);
    return penalty;
  }
  function interestOf(node, startZ) {
    let score = 0;
    if (node.z !== null && startZ !== null) score += Math.max(-0.2, Math.min(1.3, (node.z - startZ) / 900));
    if (node.edges.length === 1) score += 0.25; // bout de chemin : belvédère, cabane, col
    return score;
  }
  function dayBreakdown(path, days, dayMinutes) {
    const out = [];
    let current = { km: 0, up: 0, down: 0, minutes: 0 };
    for (let i = 0; i < path.edgeIds.length; i++) {
      const edge = graph.edges[path.edgeIds[i]];
      const forward = edge.from === path.nodeIds[i];
      const { up, down } = directionalClimb(edge, forward);
      const minutes = edgeMinutes(edge, forward);
      if (current.minutes + minutes > dayMinutes && out.length < days - 1 && current.minutes > 0) { out.push(current); current = { km: 0, up: 0, down: 0, minutes: 0 }; }
      current.km += edge.distance / 1000; current.up += up; current.down += down; current.minutes += minutes;
    }
    out.push(current);
    return out;
  }
  function planItineraries(options) {
    if (!graph) throw new Error('Le réseau n’est pas chargé.');
    const { startNodeId, days, season = 'summer', pace = 'normal', shape = 'loop', goalNodeId = null } = options;
    const start = graph.nodes[startNodeId];
    if (!start) throw new Error('Point de départ introuvable dans le réseau.');
    const dayMinutes = dayMinutesFor(season, pace);
    const target = days * dayMinutes;
    const treeStart = dijkstra(startNodeId, 'time');
    const minutesTo = minutesMap(treeStart);
    const reachable = [...treeStart.dist.keys()].map(id => graph.nodes[id]);
    if (reachable.length < 3) throw new Error('Ce point de départ n’est relié à aucun chemin utilisable.');
    const results = [];
    const warnings = [];
    const finalize = (path, meta) => {
      const stats = getRouteStats(path);
      const kinds = {};
      path.edgeIds.forEach(id => { const e = graph.edges[id]; kinds[e.kind] = (kinds[e.kind] || 0) + e.distance; });
      return {
        ...meta, path, stats, days: dayBreakdown(path, days, dayMinutes),
        trailShare: ((kinds.sentier || 0) + (kinds.chemin || 0) + (kinds.empierr || 0)) / Math.max(1, stats.distance),
        fit: Math.abs(stats.minutes - target) / target,
        estimatedDays: Math.max(0.1, Math.round(stats.minutes / dayMinutes * 10) / 10)
      };
    };
    const spread = (candidates, count, minGapM) => {
      const chosen = [];
      for (const c of candidates) {
        if (chosen.every(o => haversine([o.node.lon, o.node.lat], [c.node.lon, c.node.lat]) >= minGapM)) chosen.push(c);
        if (chosen.length >= count) break;
      }
      return chosen;
    };

    if (goalNodeId) {
      const goal = graph.nodes[goalNodeId];
      if (!goal || !treeStart.dist.has(goalNodeId)) throw new Error('L’objectif n’est pas relié au point de départ par le réseau de chemins chargé.');
      const treeGoal = dijkstra(goalNodeId, 'time');
      const minutesFromGoal = minutesMap(treeGoal);
      const direct = pathFromTree(treeStart, goalNodeId);
      const directMinutes = pathMinutes(direct);
      const goalName = options.goalName || 'l’objectif';
      if (shape === 'oneway') {
        results.push(finalize(direct, { kind: 'direct', title: 'Itinéraire le plus direct', summary: `Rejoint ${goalName} par les chemins les plus efficaces.`, farNodeId: goalNodeId }));
        if (directMinutes < target * 0.75) {
          // Allonger en passant par un point intermédiaire intéressant, sans repasser par les mêmes tronçons.
          const candidates = reachable.filter(n => minutesFromGoal.has(n.id)).map(n => {
            const total = minutesTo.get(n.id) + minutesFromGoal.get(n.id);
            return { node: n, total, score: -Math.abs(total - target) / target + interestOf(n, start.z) * 0.35 };
          }).filter(c => c.total > directMinutes * 1.1 && c.total < target * 1.3).sort((a, b) => b.score - a.score || a.node.id.localeCompare(b.node.id));
          for (const c of spread(candidates, 3, 1200)) {
            const out = pathFromTree(treeStart, c.node.id);
            const back = out && shortestPath(c.node.id, goalNodeId, 'time', { penalty: penaltyFor(out, 6) });
            if (!out || !back || sharedFraction(out, back) > 0.5) continue;
            results.push(finalize(joinPaths(out, back), { kind: 'detour', title: 'Par un détour panoramique', summary: `Un crochet par un point haut ou isolé avant de rejoindre ${goalName}, pour remplir la durée prévue.`, viaNodeId: c.node.id, farNodeId: goalNodeId }));
            if (results.length >= 3) break;
          }
        }
      } else {
        const back = shortestPath(goalNodeId, startNodeId, 'time', { penalty: penaltyFor(direct, 6) });
        if (back) {
          const overlap = sharedFraction(direct, back);
          results.push(finalize(joinPaths(direct, back), {
            kind: overlap > 0.6 ? 'out-and-back' : 'loop', title: overlap > 0.6 ? 'Aller-retour par le même chemin' : `Boucle passant par ${goalName}`,
            summary: overlap > 0.6 ? 'Le réseau ne propose pas de retour différent : tu repasses par les mêmes tronçons.' : 'Le retour évite autant que possible l’aller.',
            farNodeId: goalNodeId, overlap
          }));
        }
        if (directMinutes * 2 < target * 0.8) {
          const candidates = reachable.filter(n => minutesFromGoal.has(n.id)).map(n => {
            const total = minutesTo.get(n.id) + minutesFromGoal.get(n.id) + directMinutes;
            return { node: n, total, score: -Math.abs(total - target) / target + interestOf(n, start.z) * 0.35 };
          }).filter(c => c.total > directMinutes * 2.1 && c.total < target * 1.3).sort((a, b) => b.score - a.score || a.node.id.localeCompare(b.node.id));
          for (const c of spread(candidates, 3, 1200)) {
            const toVia = pathFromTree(treeStart, c.node.id);
            const viaToGoal = toVia && shortestPath(c.node.id, goalNodeId, 'time', { penalty: penaltyFor(toVia, 6) });
            if (!toVia || !viaToGoal) continue;
            const outward = joinPaths(toVia, viaToGoal);
            const back2 = shortestPath(goalNodeId, startNodeId, 'time', { penalty: penaltyFor(outward, 6) });
            if (!back2) continue;
            results.push(finalize(joinPaths(outward, back2), { kind: 'loop-via', title: 'Grande boucle avec détour', summary: `Passe par un point intermédiaire avant ${goalName}, puis revient par un autre chemin.`, viaNodeId: c.node.id, farNodeId: goalNodeId, overlap: sharedFraction(outward, back2) }));
            if (results.length >= 3) break;
          }
        }
      }
      if (directMinutes > target * 1.15) warnings.push(`Rejoindre ${goalName} demande environ ${Math.round(directMinutes / dayMinutes * 10) / 10} jour(s) de marche pour ${days} prévu(s) : le rythme sera soutenu, ou prolonge la durée.`);
    } else {
      // Sans objectif : points de rebroussement cohérents avec la durée, puis boucle autant que possible différente à l'aller et au retour.
      const half = shape === 'oneway' ? target : target / 2;
      const scored = reachable.filter(n => n.id !== startNodeId).map(n => ({ node: n, m: minutesTo.get(n.id) ?? 0 }));
      let candidates = scored.filter(c => c.m >= half * 0.6 && c.m <= half * 1.4)
        .map(c => ({ node: c.node, score: interestOf(c.node, start.z) - Math.abs(c.m - half) / half * 0.8 }));
      if (!candidates.length) candidates = scored.sort((a, b) => b.m - a.m).slice(0, 60).map(c => ({ node: c.node, score: interestOf(c.node, start.z) }));
      candidates.sort((a, b) => b.score - a.score || a.node.id.localeCompare(b.node.id));
      const built = [];
      for (const c of spread(candidates.slice(0, 400), 14, 900)) {
        const out = pathFromTree(treeStart, c.node.id);
        if (!out) continue;
        if (shape === 'oneway') { built.push({ c, path: out, overlap: 0, score: c.score }); continue; }
        const back = shortestPath(c.node.id, startNodeId, 'time', { penalty: penaltyFor(out, 7) });
        if (!back) continue;
        const loop = joinPaths(out, back);
        const fit = Math.abs(pathMinutes(loop) - target) / target;
        const overlap = sharedFraction(out, back);
        built.push({ c, path: loop, overlap, score: c.score * 0.5 - fit - overlap * 0.9 });
      }
      built.sort((a, b) => b.score - a.score);
      const shown = [];
      for (const b of built) {
        const far = b.c.node;
        if (shown.every(o => haversine([graph.nodes[o.farNodeId].lon, graph.nodes[o.farNodeId].lat], [far.lon, far.lat]) >= 1500)) {
          const isLoop = shape !== 'oneway' && b.overlap <= 0.45;
          shown.push(finalize(b.path, {
            kind: shape === 'oneway' ? 'oneway' : isLoop ? 'loop' : 'out-and-back',
            title: shape === 'oneway' ? 'Itinéraire d’un point à un autre' : isLoop ? 'Boucle' : 'Aller-retour',
            summary: shape === 'oneway' ? 'Marche vers un point éloigné, sans retour prévu.' : isLoop ? 'Retour par un chemin différent de l’aller.' : 'Le réseau ne permet pas de boucle satisfaisante vers ce secteur : le retour reprend en partie l’aller.',
            farNodeId: far.id, overlap: b.overlap
          }));
        }
        if (shown.length >= 3) break;
      }
      results.push(...shown);
    }
    results.sort((a, b) => (a.kind === 'direct' ? -1 : 0) - (b.kind === 'direct' ? -1 : 0) || a.fit - b.fit);
    results.forEach((item, index) => { item.id = `plan-${index + 1}`; });
    if (!results.length) throw new Error('Aucun itinéraire cohérent n’a pu être construit depuis ce point avec les chemins chargés. Essaie une durée plus courte, un autre départ ou un objectif plus proche.');
    const best = results[0];
    if (best.fit > 0.35 && !warnings.length) warnings.push(`Le réseau chargé ne permet pas de remplir exactement la durée demandée : le meilleur itinéraire représente environ ${best.estimatedDays} jour(s) de marche.`);
    return { itineraries: results.slice(0, 3), warnings, targetMinutes: target, dayMinutes };
  }

  /* ───────────── Trace GPX : raccords et tronçons hors réseau ───────────── */
  function addNode(coord) {
    const id = nodeKey(coord, 0);
    if (!graph.nodes[id]) graph.nodes[id] = { id, lon: coord[0], lat: coord[1], z: null, level: '0', edges: [] };
    return id;
  }
  function splitNear(point) {
    const k = Math.cos(point[1] * Math.PI / 180);
    let best = null;
    for (const edge of Object.values(graph.edges)) {
      if (edge.virtual || edge.kind === 'hors') continue;
      for (let i = 1; i < edge.coords.length; i++) {
        const a = edge.coords[i - 1], b = edge.coords[i];
        const dx = (b[0] - a[0]) * k, dy = b[1] - a[1];
        const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * k * dx + (point[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
        const q = [a[0] + (b[0] - a[0]) * t, a[1] + dy * t];
        const d = haversine(point, q);
        if (!best || d < best.d) best = { d, edge, i, q };
      }
    }
    const { edge, i, q } = best;
    let index = haversine(q, edge.coords[i - 1]) < 8 ? i - 1 : haversine(q, edge.coords[i]) < 8 ? i : null;
    if (index === null) { edge.coords.splice(i, 0, q); index = i; }
    if (index === 0) return edge.from;
    if (index === edge.coords.length - 1) return edge.to;
    return splitEdgeAt(graph, edge, index);
  }
  function addOffEdge(from, to, coords) {
    graph.offSerial = (graph.offSerial || 0) + 1;
    const kind = { kind: 'hors', label: 'Hors sentier', walkFactor: 1.6, effort: 9 };
    const edge = makeEdge(`hors-${graph.offSerial}`, from, to, coords, Math.max(1, lengthOf(coords)), kind, {}, 0);
    attachEdge(graph, edge);
    return edge;
  }

export const TrailNetwork = {
    addNode, splitNear, addOffEdge, dayBreakdown,
    geocode, loadArea, enrichElevation, planItineraries, bboxAround, dayMinutesFor,
    getGraph: () => graph, getSource: () => lastSource, getDiagnostic: () => [...lastDiagnostic],
    nearestNode, shortestPath, joinPaths, reachTree: dijkstra, pathFromTree, terrainContext,
    junctionBranches, leadsToBridge, decisionInfo, decisionSpacing, walkToDecision, walkStraight,
    extendArea, missingTiles, isLoading: () => Boolean(extending), whenIdle: () => extending || Promise.resolve(null),
    loadedTileCount: () => graph ? graph.loadedTiles.size : 0, getRouteStats, getRouteProfile, pathCoords, traversalAllowed, edgeMinutes,
    buildFromFeatures: (features, source = 'GeoJSON local') => { lastSource = source; lastDiagnostic = []; graph = buildGraph(features); graph.layer = lastLayer; return graph; },
    node: id => graph?.nodes?.[id] || null,
    edge: id => graph?.edges?.[id] || null,
    allEdges: () => graph ? Object.values(graph.edges) : [],
    clearCache: () => { graph = null; workingVariant = null; try { indexedDB.deleteDatabase(CACHE_DB); } catch { /* ignoré */ } },
    gazetteer: GAZETTEER, countTiles: box => tilesFor(box).length,
    _internals: { natureClass, featureIsWalkable, haversine, fixAxisOrder, tilesFor, bboxAround }
};

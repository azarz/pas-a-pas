/* Ronds-points et boucles : un joueur qui veut aller vers l'est dans un quartier dense (rues supprimées au hasard, ronds-points,
   sorties dans toutes les directions) doit pouvoir en sortir. Compare la logique « ancienne » (anneaux ignorés, pas d'historique)
   et la logique actuelle. Lancer : node tests/loops.cjs */
const assert = require('node:assert/strict');

(async () => {
  const { TrailNetwork: N } = await import('../src/network/trail-network.mjs');
const LON0 = -0.60, LAT0 = 43.0, COS = Math.cos(43 * Math.PI / 180);
const at = (x, y) => [LON0 + x / (111320 * COS), LAT0 + y / 110574];
let uid = 0;
const feat = (nature, a, b) => ({ id: 'L' + (++uid), properties: { CLEABS: 'TR' + String(uid).padStart(7, '0'), NATURE: nature, POSITION_PAR_RAPPORT_AU_SOL: '0' }, geometry: { type: 'LineString', coordinates: [at(...a), at(...b)] } });
const lcg = seed => { let s = seed >>> 0; return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296; };

/* Ville : grille 13×13 de rues de 70 m, 20 % des rues supprimées, 3 ronds-points ; une route de 1,2 km part de chaque bord. */
function city(seed) {
  const rnd = lcg(seed), S = 70, W = 13, features = [];
  const ringAt = new Set();
  while (ringAt.size < 3) ringAt.add(`${2 + Math.floor(rnd() * (W - 4))},${2 + Math.floor(rnd() * (W - 4))}`);
  const isRing = (i, j) => ringAt.has(`${i},${j}`);
  const p = (i, j) => [i * S, j * S];
  const keep = () => rnd() > 0.2;
  const road = (a, b, nature = 'Route à 1 chaussée') => features.push(feat(nature, a, b));
  for (let i = 0; i < W; i++) for (let j = 0; j < W; j++) {
    for (const [di, dj] of [[1, 0], [0, 1]]) {
      const ni = i + di, nj = j + dj;
      if (ni >= W || nj >= W) continue;
      if (!isRing(i, j) && !isRing(ni, nj) && !keep()) continue;
      const a = p(i, j), b = p(ni, nj);
      // les rues qui touchent un rond-point s'arrêtent à l'anneau (rayon 22 m)
      const trim = (from, to, ring) => ring ? [from[0] + Math.sign(to[0] - from[0]) * 22, from[1] + Math.sign(to[1] - from[1]) * 22] : from;
      road(trim(a, b, isRing(i, j)), trim(b, a, isRing(ni, nj)));
    }
  }
  for (const key of ringAt) {
    const [i, j] = key.split(',').map(Number), [cx, cy] = p(i, j);
    const R = { E: [cx + 22, cy], N: [cx, cy + 22], W: [cx - 22, cy], S: [cx, cy - 22] };
    road(R.E, R.N, 'Rond-point'); road(R.N, R.W, 'Rond-point'); road(R.W, R.S, 'Rond-point'); road(R.S, R.E, 'Rond-point');
  }
  // sorties dans toutes les directions : routes de 1,2 km à partir des nœuds de bord, reliées entre elles par une rocade (le monde extérieur continue)
  const far = 1200, side = (W - 1) * S;
  const ends = { W: [], E: [], S: [], N: [] };
  for (let k = 0; k < W; k += 2) {
    road(p(0, k), [-far, k * S]); ends.W.push([-far, k * S]);
    road(p(W - 1, k), [side + far, k * S]); ends.E.push([side + far, k * S]);
    road(p(k, 0), [k * S, -far]); ends.S.push([k * S, -far]);
    road(p(k, W - 1), [k * S, side + far]); ends.N.push([k * S, side + far]);
  }
  const chain = points => { for (let i = 0; i + 1 < points.length; i++) road(points[i], points[i + 1]); };
  chain([[-far, -far], ...ends.W, [-far, side + far]]); chain([[side + far, -far], ...ends.E, [side + far, side + far]]);
  chain([[-far, -far], ...ends.S, [side + far, -far]]); chain([[-far, side + far], ...ends.N, [side + far, side + far]]);
  return features;
}

/* Joueur à information parfaite : à chaque décision il choisit l'option dont l'arrivée est la plus proche de la sortie est dans le graphe.
   S'il reste bloqué, c'est que les options proposées cachent la sortie (rond-point sans sortie, boucle de rues…). */
const hidden = { count: 0, total: 0 };
function simulate(features, { legacy, startFrac }, goalX) {
  const all = features.slice();
  // Toutes les routes de sortie est aboutissent à un même point « but » : une seule cible dans le graphe.
  const beyond = at(12 * 70 + 1000, 0)[0];
  const eastEnds = features.filter(f => f.geometry.coordinates.some(c => c[0] > beyond) && f.geometry.coordinates.some(c => c[0] < beyond));
  const hub = [12 * 70 + 1500, 450];
  for (const f of eastEnds) { const c = f.geometry.coordinates.reduce((a, b) => (a[0] > b[0] ? a : b)); const m = [(c[0] - LON0) * 111320 * COS, (c[1] - LAT0) * 110574]; all.push(feat('Route à 1 chaussée', m, hub)); }
  N.buildFromFeatures(all);
  if (legacy) for (const e of N.allEdges()) e.ring = false;     // ancienne logique : l'anneau n'existe pas
  const g = N.getGraph();
  const goal = N.nearestNode(...at(...hub), { maxDistance: 30 }).node.id;
  const dist = N.reachTree(goal, 'direct').dist;
  const candidates = Object.values(g.nodes).filter(n => dist.has(n.id) && n.edges.length >= 3 && n.lon > at(200, 0)[0] && n.lon < at(500, 0)[0]);
  if (!candidates.length) return null;
  let current = candidates[Math.floor(startFrac * candidates.length)].id, arrival = null;
  const visited = new Set(), known = new Set([current]);
  for (let step = 1; step <= 50; step++) {
    const info = N.decisionInfo(current, arrival, Infinity, null);
    const branches = info.effective.length ? info.effective : info.all;
    if (!branches.length) return Infinity;
    const options = branches.map(b => N.walkToDecision(current, b.edgeId, legacy ? {} : { knownNodes: known, avoidEdges: visited }));
    if (!legacy && arrival) options.push(N.walkToDecision(current, arrival, { knownNodes: known }));   // « Faire demi-tour »
    // Un joueur choisit la première rue qui le rapproche de la sortie, puis se réoriente au carrefour suivant.
    const firstHop = o => dist.get(o.nodeIds[1]) ?? Infinity;
    options.sort((p, q) => firstHop(p) - firstHop(q) || (dist.get(p.nodeIds.at(-1)) ?? Infinity) - (dist.get(q.nodeIds.at(-1)) ?? Infinity));
    const pick = options[0];
    if (!(firstHop(pick) < (dist.get(current) ?? Infinity))) hidden.count += 1;      // aucune des options ne commence par une rue qui rapproche
    hidden.total += 1;
    pick.edgeIds.forEach(id => visited.add(id)); pick.nodeIds.forEach(id => known.add(id));
    arrival = pick.edgeIds.at(-1); current = pick.nodeIds.at(-1);
    if (N.node(current).lon >= at(goalX, 0)[0]) return step;
  }
  return Infinity;
}

const GOAL = 12 * 70 + 500;      // une fois sur la route de sortie est, 500 m au-delà du quartier
const results = { legacy: [], current: [] }, hiddenBy = {};
for (let seed = 1; seed <= 60; seed++) {
  const features = city(seed);
  for (const mode of ['legacy', 'current']) { hidden.count = 0; hidden.total = 0; results[mode].push(simulate(features, { legacy: mode === 'legacy', startFrac: (seed % 7) / 7 }, GOAL)); hiddenBy[mode] = hiddenBy[mode] || { count: 0, total: 0 }; hiddenBy[mode].count += hidden.count; hiddenBy[mode].total += hidden.total; }
}
const stuck = list => list.filter(v => v === null || v === Infinity).length;
const mean = list => { const ok = list.filter(Number.isFinite); return ok.reduce((a, b) => a + b, 0) / Math.max(1, ok.length); };
console.log(`ancienne logique : bloqué dans ${stuck(results.legacy)}/60 quartiers, ${mean(results.legacy).toFixed(1)} décisions en moyenne pour sortir`);
console.log(`logique actuelle : bloqué dans ${stuck(results.current)}/60 quartiers, ${mean(results.current).toFixed(1)} décisions en moyenne pour sortir`);
for (const mode of ['legacy', 'current']) console.log(`${mode === 'legacy' ? 'ancienne' : 'actuelle'} : la bonne première rue manquait à ${hiddenBy[mode].count}/${hiddenBy[mode].total} décisions`);
let failed = 0;
const t = (name, fn) => { try { fn(); console.log('  ✓', name); } catch (e) { failed++; console.error('  ✗', name, '\n    ', e.message); process.exitCode = 1; } };
t('on sort du quartier dans au moins 95 % des cas', () => assert.ok(stuck(results.current) <= 3, `${stuck(results.current)} quartiers bloquants`));
t('la nouvelle logique bloque moins que l’ancienne', () => assert.ok(stuck(results.current) < stuck(results.legacy) || stuck(results.legacy) === 0, `${stuck(results.current)} contre ${stuck(results.legacy)}`));
t('la rue qui mène à la sortie est presque toujours proposée (moins de 2 % des décisions)', () => assert.ok(hiddenBy.current.count / hiddenBy.current.total < 0.02, `${hiddenBy.current.count}/${hiddenBy.current.total}`));
t('sortir ne demande pas un nombre déraisonnable de choix', () => assert.ok(mean(results.current) <= 14, `${mean(results.current).toFixed(1)}`));
console.log(failed ? '\néchec' : '\n4 vérification(s) réussie(s)');

})().catch(error => { console.error(error); process.exitCode = 1; });

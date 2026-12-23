/* Tests du moteur de réseau sur des données synthétiques (aucun accès réseau).
   Lancer : node tests/network.test.cjs */
const assert = require('node:assert/strict');

(async () => {
  const { TrailNetwork: N } = await import('../src/network/trail-network.mjs');
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log('  ✓', name); } catch (e) { console.error('  ✗', name, '\n   ', e.message); process.exitCode = 1; } };

const LON0 = -0.60, LAT0 = 43.00;
const pt = (i, j, z) => [LON0 + i * 0.004, LAT0 + j * 0.003, z];
let uid = 0;
const feat = (nature, coords, extra = {}) => ({ id: `F${++uid}`, properties: { CLEABS: `TR${String(uid).padStart(6, '0')}`, NATURE: nature, POSITION_PAR_RAPPORT_AU_SOL: '0', ...extra }, geometry: { type: 'LineString', coordinates: coords } });

/* Village 4×4 en route à 1 chaussée (z = 400), deux sentiers qui montent vers le nord (deux « vallées »)
   reliés en crête : de quoi faire une vraie boucle. */
function syntheticFeatures() {
  const f = [];
  for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) {
    f.push(feat('Route à 1 chaussée', [pt(i, j, 400), pt(i, j + 1, 400)]));
    f.push(feat('Route à 2 chaussées', [pt(j, i, 400), pt(j + 1, i, 400)]));
  }
  // Vallée ouest : sentier depuis (0,3) jusqu'à la crête (0,9) avec 3 segments
  const west = [pt(0, 3, 400), pt(0, 5, 700), pt(0, 7, 1000), pt(0, 9, 1300)];
  for (let k = 0; k < west.length - 1; k++) f.push(feat('Sentier', [west[k], west[k + 1]]));
  // Vallée est : depuis (3,3) jusqu'à (3,9)
  const east = [pt(3, 3, 400), pt(3, 5, 650), pt(3, 7, 950), pt(3, 9, 1250)];
  for (let k = 0; k < east.length - 1; k++) f.push(feat('Chemin', [east[k], east[k + 1]]));
  // Crête : relie les deux vallées
  f.push(feat('Sentier', [pt(0, 9, 1300), pt(1, 9.2, 1350), pt(2, 9.2, 1330), pt(3, 9, 1250)]));
  // Spur : cul-de-sac vers un sommet
  f.push(feat('Sentier', [pt(1, 9.2, 1350), pt(1, 10, 1500)]));
  // T-jonction manquante : un sentier se termine à ~8 m du milieu d'un tronçon (sans nœud commun)
  const mid = [LON0 + 0.002, LAT0 + 3 * 0.003 * 0 + 0.0];
  f.push(feat('Route à 1 chaussée', [[LON0 + 0.016, LAT0, 400], [LON0 + 0.016, LAT0 - 0.003, 400], [LON0 + 0.016, LAT0 - 0.006, 400]]));
  f.push(feat('Sentier', [[LON0 + 0.0161, LAT0 - 0.003 + 0.00007, 400], [LON0 + 0.022, LAT0 - 0.003, 420], [LON0 + 0.026, LAT0 - 0.005, 480]]));
  // Éléments à rejeter
  f.push(feat('Type autoroutier', [pt(0, 0, 400), pt(5, 0, 400)]));
  f.push(feat('Sentier', [pt(0, 0, 400), pt(0, -1, 400)], { FICTIF: true }));
  f.push(feat('Chemin', [pt(1, 0, 400), pt(1, -1, 400)], { ACCES_PIETON: 'Physiquement impossible' }));
  // Petit îlot isolé (ne doit jamais devenir un point de départ)
  f.push(feat('Sentier', [[LON0 - 0.05, LAT0 + 0.05], [LON0 - 0.0495, LAT0 + 0.0502]]));
  return f;
}

console.log('Graphe');
const g = N.buildFromFeatures(syntheticFeatures());
test('filtrage : autoroute, fictif et accès impossible écartés', () => {
  assert.equal(g.stats.rejectedFeatureCount, 3);
});
test('routes à 2 chaussées conservées pour raccorder les villages', () => {
  assert.ok(N.allEdges().some(e => e.busy));
});
test('T-jonction réparée : le sentier est raccordé au milieu du tronçon', () => {
  assert.ok(g.stats.repairs.snapped >= 1, `snapped=${g.stats.repairs.snapped}`);
  const start = N.nearestNode(LON0 + 0.016, LAT0, { maxDistance: 100 });
  const end = N.nearestNode(LON0 + 0.026, LAT0 - 0.005, { maxDistance: 200 });
  assert.ok(start && end);
  assert.ok(N.shortestPath(start.node.id, end.node.id), 'chemin continu attendu');
});
test('composante principale = le réseau du village, pas l’îlot', () => {
  assert.ok(g.stats.componentCount >= 2);
  const near = N.nearestNode(LON0 - 0.05, LAT0 + 0.05, { maxDistance: 100 });
  assert.equal(near, null, 'l’îlot isolé ne doit pas être proposé comme point d’accroche');
});
test('profil altimétrique cohérent (Z présents)', () => {
  const a = N.nearestNode(...[LON0, LAT0]).node, b = N.nearestNode(LON0, LAT0 + 9 * 0.003).node;
  const path = N.shortestPath(a.id, b.id, 'balanced');
  const stats = N.getRouteStats(path);
  assert.ok(stats.elevationKnown && stats.up > 800, `D+ = ${stats.up}`);
  assert.ok(N.getRouteProfile(path).alt.length >= 2);
});
test('le temps de marche tient compte du dénivelé', () => {
  const a = N.nearestNode(LON0, LAT0 + 3 * 0.003).node, b = N.nearestNode(LON0, LAT0 + 9 * 0.003).node;
  const path = N.shortestPath(a.id, b.id, 'balanced');
  const s = N.getRouteStats(path);
  const flat = s.distance / 1000 / 3.4 * 60;
  assert.ok(s.minutes > flat * 1.3, `${s.minutes.toFixed(0)} min vs ${flat.toFixed(0)} à plat`);
});
test('ordre des axes inversé détecté (lat/lon livré par un serveur)', () => {
  const tile = { west: -0.65, east: -0.60, south: 42.984, north: 43.02 };
  const swapped = [{ geometry: { type: 'LineString', coordinates: [[43.0, -0.62], [43.001, -0.621]] } }];
  const fixed = N._internals.fixAxisOrder(swapped, tile);
  assert.ok(Math.abs(fixed[0].geometry.coordinates[0][0] - -0.62) < 1e-9);
  const ok = [{ geometry: { type: 'LineString', coordinates: [[-0.62, 43.0], [-0.621, 43.001]] } }];
  assert.equal(N._internals.fixAxisOrder(ok, tile), ok);
});
test('tuiles : la zone est entièrement couverte', () => {
  const box = N.bboxAround([{ lon: -0.6, lat: 43.0 }], 6);
  const tiles = N._internals.tilesFor(box);
  assert.ok(tiles.length >= 6 && tiles.every(t => t.east > t.west && t.north > t.south));
  assert.ok(Math.min(...tiles.map(t => t.west)) <= box.west && Math.max(...tiles.map(t => t.east)) >= box.east);
});

console.log('Planification');
const startNode = N.nearestNode(LON0, LAT0).node;
test('sans objectif : propose des boucles cohérentes avec la durée', () => {
  const plan = N.planItineraries({ startNodeId: startNode.id, days: 1, season: 'summer', pace: 'normal', shape: 'loop' });
  assert.ok(plan.itineraries.length >= 1);
  const best = plan.itineraries[0];
  assert.equal(best.path.nodeIds[0], startNode.id);
  assert.equal(best.path.nodeIds.at(-1), startNode.id, 'une boucle revient au départ');
  assert.ok(best.stats.minutes > 60, `${best.stats.minutes.toFixed(0)} min`);
});
test('la boucle de crête évite de repasser par les mêmes tronçons', () => {
  const plan = N.planItineraries({ startNodeId: startNode.id, days: 1, season: 'summer', pace: 'normal', shape: 'loop' });
  assert.ok(plan.itineraries.some(i => i.kind === 'loop'), plan.itineraries.map(i => `${i.kind}:${(i.overlap ?? 0).toFixed(2)}`).join(' '));
});
test('plus de jours → itinéraire plus long', () => {
  const short = N.planItineraries({ startNodeId: startNode.id, days: 1, shape: 'oneway' }).itineraries[0];
  const long = N.planItineraries({ startNodeId: startNode.id, days: 2, shape: 'oneway' }).itineraries[0];
  assert.ok(long.stats.minutes >= short.stats.minutes);
});
test('avec objectif : aller simple direct', () => {
  const goal = N.nearestNode(LON0 + 3 * 0.004, LAT0 + 9 * 0.003).node;
  const plan = N.planItineraries({ startNodeId: startNode.id, goalNodeId: goal.id, days: 1, shape: 'oneway', goalName: 'le col' });
  assert.equal(plan.itineraries[0].kind, 'direct');
  assert.equal(plan.itineraries[0].path.nodeIds.at(-1), goal.id);
});
test('avec objectif : boucle qui revient par un autre chemin', () => {
  const goal = N.nearestNode(LON0 + 0, LAT0 + 9 * 0.003).node;
  const plan = N.planItineraries({ startNodeId: startNode.id, goalNodeId: goal.id, days: 2, shape: 'loop', goalName: 'la crête' });
  const loop = plan.itineraries.find(i => i.kind === 'loop' || i.kind === 'loop-via');
  assert.ok(loop, plan.itineraries.map(i => i.kind).join(','));
  assert.ok(loop.path.nodeIds.includes(goal.id) && loop.path.nodeIds.at(-1) === startNode.id);
});
test('objectif hors du réseau relié : erreur explicite', () => {
  const island = Object.values(g.nodes).find(n => n.comp !== g.mainComponent);
  assert.throws(() => N.planItineraries({ startNodeId: startNode.id, goalNodeId: island.id, days: 1, shape: 'oneway' }), /pas relié/);
});
test('répartition par jour', () => {
  const plan = N.planItineraries({ startNodeId: startNode.id, days: 2, shape: 'loop' });
  assert.ok(plan.itineraries[0].days.length >= 1 && plan.itineraries[0].days.length <= 2);
});
console.log('Contexte de terrain');
{
  const mk = (nature, a, b) => feat(nature, [a, b]);
  const ll = (i, j, z) => [LON0 + 0.1 + i * 0.0006, LAT0 + 0.1 + j * 0.0005, z];
  // Ville : grille serrée de rues (≈ 50 m), plate.
  const city = [];
  for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) { if (i < 8) city.push(mk('Route à 1 chaussée', ll(i, j, 410), ll(i + 1, j, 410))); if (j < 8) city.push(mk('Route à 1 chaussée', ll(i, j, 410), ll(i, j + 1, 410))); }
  N.buildFromFeatures(city);
  const cityNode = N.nearestNode(LON0 + 0.1 + 4 * 0.0006, LAT0 + 0.1 + 4 * 0.0005).node;
  test('rues serrées et plates → ville', () => assert.equal(N.terrainContext(cityNode.id).kind, 'city', JSON.stringify(N.terrainContext(cityNode.id))));
  // Montagne : sentiers raides, au-dessus de 1 000 m ; et montagne à basse altitude mais très pentue.
  const lm = (k, z) => [LON0 + 0.2 + k * 0.002, LAT0 + 0.2 + k * 0.0012, z];
  const mount = [];
  for (let k = 0; k < 8; k++) mount.push(mk('Sentier', lm(k, 1300 + k * 40), lm(k + 1, 1300 + (k + 1) * 40)));
  N.buildFromFeatures(mount);
  const mNode = N.nearestNode(...lm(4, 0).slice(0, 2)).node;
  test('sentiers en altitude → montagne', () => assert.equal(N.terrainContext(mNode.id).kind, 'mountain'));
  const steep = [];
  for (let k = 0; k < 8; k++) steep.push(mk('Chemin', lm(k, 500 + k * 90), lm(k + 1, 500 + (k + 1) * 90)));
  N.buildFromFeatures(steep);
  test('forte pente à basse altitude → montagne', () => assert.equal(N.terrainContext(N.nearestNode(...lm(4, 0).slice(0, 2)).node.id).kind, 'mountain'));
  // Plaine : route de campagne plate, rares carrefours.
  const lp = (k, z) => [LON0 + 0.3 + k * 0.004, LAT0 + 0.3, z];
  const plain = [];
  for (let k = 0; k < 8; k++) plain.push(mk('Route à 1 chaussée', lp(k, 190), lp(k + 1, 190)));
  plain.push(mk('Chemin', lp(4, 190), [lp(4, 0)[0], LAT0 + 0.3 + 0.004, 190]));
  N.buildFromFeatures(plain);
  test('route de campagne plate → plaine', () => assert.equal(N.terrainContext(N.nearestNode(...lp(3, 0).slice(0, 2)).node.id).kind, 'plain'));
  // Sans altitude : sentiers seuls → montagne ; routes → plaine.
  const flatTrails = [];
  for (let k = 0; k < 8; k++) flatTrails.push(mk('Sentier', lm(k).slice(0, 2), lm(k + 1).slice(0, 2)));
  N.buildFromFeatures(flatTrails);
  test('sans altitude, réseau de sentiers seuls → montagne', () => assert.equal(N.terrainContext(N.nearestNode(...lm(4).slice(0, 2)).node.id).kind, 'mountain'));
  test('le résultat est mis en cache', () => { const id = N.nearestNode(...lm(4).slice(0, 2)).node.id; assert.equal(N.terrainContext(id), N.terrainContext(id)); });
}

console.log('Intersections décisionnelles');
{
  const COS = Math.cos(43 * Math.PI / 180);
  const at = (x, y) => [LON0 + 0.5 + x / (111320 * COS), LAT0 + 0.5 + y / 110574];   // mètres → lon/lat
  const line = (a, b, nature = 'Sentier') => feat(nature, [at(...a), at(...b)]);
  const nodeAt = (x, y) => N.nearestNode(...at(x, y), { maxDistance: 20 }).node.id;
  const edgeBetween = (a, b) => N.allEdges().find(e => (e.from === a && e.to === b) || (e.from === b && e.to === a)).id;

  // 1. Cul-de-sac court sur un chemin : l'intersection n'offre plus qu'une direction utile.
  N.buildFromFeatures([line([-600, 0], [0, 0]), line([0, 0], [600, 0]), line([600, 0], [1200, 0]), line([0, 0], [0, -150])]);
  let W = nodeAt(-600, 0), Nn = nodeAt(0, 0), S = nodeAt(0, -150), E2 = nodeAt(1200, 0);
  test('un cul-de-sac court n’est pas une option', () => {
    const info = N.decisionInfo(Nn, edgeBetween(W, Nn), 0);
    assert.equal(info.all.length, 2); assert.equal(info.effective.length, 1);
    assert.equal(info.all.find(b => b.nextId === S).deadEnd, true);
    assert.equal(info.decision, false); assert.equal(info.reason, 'sans alternative');
  });
  test('un point de passage au bout du cul-de-sac le rend utile (objectif dans une impasse)', () => {
    const info = N.decisionInfo(Nn, edgeBetween(W, Nn), 0, new Set([S]));
    assert.equal(info.effective.length, 2); assert.equal(info.decision, true);
  });
  test('un vrai cul-de-sac en bout de chemin reste une décision (demi-tour)', () => {
    assert.equal(N.decisionInfo(S, edgeBetween(Nn, S), 0).reason, 'cul-de-sac');
  });
  test('traversée sans question : on passe l’intersection tout droit', () => {
    const w = N.walkToDecision(W, edgeBetween(W, Nn), {});
    assert.deepEqual(w.nodeIds.slice(0, 3), [W, Nn, nodeAt(600, 0)], 'on traverse N tout droit, sans entrer dans l’impasse');
    assert.equal(w.skipped, 1, 'une intersection traversée');
  });

  // 2. Longue impasse (> 600 m) : c'est un vrai chemin à explorer.
  N.buildFromFeatures([line([-600, 0], [0, 0]), line([0, 0], [600, 0]), line([600, 0], [1200, 0]), line([0, 0], [0, -450]), line([0, -450], [0, -900])]);
  W = nodeAt(-600, 0); Nn = nodeAt(0, 0);
  test('une longue impasse reste une option', () => {
    const info = N.decisionInfo(Nn, edgeBetween(W, Nn), 0);
    assert.equal(info.effective.length, 2); assert.equal(info.decision, true);
  });

  // 3. Un îlot qui reboucle sur le point d'arrivée n'est pas un cul-de-sac.
  N.buildFromFeatures([line([0, 0], [300, 0]), line([300, 0], [300, 300]), line([300, 300], [0, 300]), line([0, 300], [0, 0]), line([300, 0], [900, 0]), line([900, 0], [1500, 0])]);
  test('une boucle qui revient vers l’arrivée est une vraie branche', () => {
    const A = nodeAt(0, 0), B = nodeAt(300, 0);
    const info = N.decisionInfo(B, edgeBetween(A, B), 0);
    assert.equal(info.effective.length, 2, JSON.stringify(info.all)); assert.equal(info.decision, true);
  });

  // 4. Réseau dense : quadrillage de rues de 60 m.
  const grid = [];
  for (let i = 0; i < 11; i++) for (let j = 0; j < 11; j++) {
    if (i < 10) grid.push(line([i * 60, j * 60], [(i + 1) * 60, j * 60], 'Route à 1 chaussée'));
    if (j < 10) grid.push(line([i * 60, j * 60], [i * 60, (j + 1) * 60], 'Route à 1 chaussée'));
  }
  N.buildFromFeatures(grid);
  const g0 = nodeAt(0, 300), g1 = nodeAt(60, 300);
  test('densité : réseau dense → au moins 500 m entre deux décisions', () => assert.equal(N.decisionSpacing(nodeAt(300, 300)), 500));
  test('réseau dense : les intersections intermédiaires sont traversées tout droit', () => {
    const w = N.walkToDecision(g0, edgeBetween(g0, g1), {});
    assert.ok(w.distance >= 500 && w.distance <= 600, `${w.distance.toFixed(0)} m`);
    assert.ok(w.skipped >= 7, `${w.skipped} intersections traversées`);
    const lats = new Set(w.nodeIds.map(id => N.node(id).lat.toFixed(6)));
    assert.equal(lats.size, 1, 'toujours tout droit');
  });
  test('réseau dense : avant 500 m une intersection n’est pas une décision, après si', () => {
    const arr = edgeBetween(g0, g1);
    assert.equal(N.decisionInfo(g1, arr, 60).decision, false); assert.equal(N.decisionInfo(g1, arr, 60).reason, 'réseau dense');
    assert.equal(N.decisionInfo(g1, arr, 520).decision, true);
  });
  test('réseau dense : on suit le guide (plan) dans les intersections traversées', () => {
    const n = (i, j) => nodeAt(i * 60, j * 60);
    const guide = { nodeIds: [n(0, 5), n(1, 5), n(2, 5), n(2, 6), n(2, 7), n(2, 8)], edgeIds: [], distance: 0 };
    for (let k = 0; k < guide.nodeIds.length - 1; k++) guide.edgeIds.push(edgeBetween(guide.nodeIds[k], guide.nodeIds[k + 1]));
    const w = N.walkToDecision(guide.nodeIds[0], guide.edgeIds[0], { guide, targetNodeId: guide.nodeIds.at(-1) });
    assert.deepEqual(w.nodeIds, guide.nodeIds, 'le chemin du guide est suivi jusqu’à l’objectif, virage compris');
  });
  test('réseau dense : une impasse greffée sur une rue n’ajoute aucune décision', () => {
    const withSpur = grid.concat([line([300, 300], [300, 380], 'Route à 1 chaussée')]);   // impasse de 80 m sur le quadrillage… mais sortie du cadre
    N.buildFromFeatures(withSpur.concat([line([300, 600], [300, 680], 'Route à 1 chaussée')]));
    const a = nodeAt(240, 600), b = nodeAt(300, 600);
    const info = N.decisionInfo(b, edgeBetween(a, b), 60);
    assert.equal(info.all.length, 3); assert.equal(info.effective.length, 2, 'rues utiles seulement');
  });

  // 5. Réseau peu dense : chaque intersection à deux directions utiles est une décision.
  const ladder = [];
  for (let k = 0; k < 4; k++) { ladder.push(line([k * 1000, 0], [(k + 1) * 1000, 0])); ladder.push(line([k * 1000, 800], [(k + 1) * 1000, 800])); }
  for (let k = 0; k <= 4; k++) ladder.push(line([k * 1000, 0], [k * 1000, 800]));
  N.buildFromFeatures(ladder);
  const l0 = nodeAt(0, 0), l1 = nodeAt(1000, 0);
  test('densité : réseau peu dense → aucune distance minimale', () => assert.equal(N.decisionSpacing(l1), 0));
  test('réseau peu dense : on s’arrête à la première intersection utile', () => {
    const w = N.walkToDecision(l0, edgeBetween(l0, l1), {});
    assert.equal(w.nodeIds.at(-1), l1); assert.equal(w.skipped, 0);
    assert.equal(N.decisionInfo(l1, edgeBetween(l0, l1), 0).effective.length, 2);
  });
}

console.log('Ronds-points et boucles');
{
  const COS = Math.cos(43 * Math.PI / 180);
  const at = (x, y) => [LON0 + 0.7 + x / (111320 * COS), LAT0 + 0.7 + y / 110574];
  const line = (a, b, nature = 'Route à 1 chaussée') => feat(nature, [at(...a), at(...b)]);
  const nodeAt = (x, y) => N.nearestNode(...at(x, y), { maxDistance: 8 }).node.id;
  const edgeBetween = (a, b) => N.allEdges().find(e => (e.from === a && e.to === b) || (e.from === b && e.to === a)).id;
  // Quartier dense (rues de 60 m) dont le carrefour central (300, 300) est remplacé par un rond-point à 4 sorties.
  const features = [];
  const touchesCenter = (i, j, di, dj) => (i === 5 && j === 5) || (i + di === 5 && j + dj === 5);
  for (let i = 0; i < 11; i++) for (let j = 0; j < 11; j++) {
    if (i < 10 && !touchesCenter(i, j, 1, 0)) features.push(line([i * 60, j * 60], [(i + 1) * 60, j * 60]));
    if (j < 10 && !touchesCenter(i, j, 0, 1)) features.push(line([i * 60, j * 60], [i * 60, (j + 1) * 60]));
  }
  const ringNodes = { E: [320, 300], N: [300, 320], W: [280, 300], S: [300, 280] };
  features.push(line(ringNodes.E, ringNodes.N, 'Rond-point'), line(ringNodes.N, ringNodes.W, 'Rond-point'), line(ringNodes.W, ringNodes.S, 'Rond-point'), line(ringNodes.S, ringNodes.E, 'Rond-point'));
  features.push(line(ringNodes.E, [360, 300]), line(ringNodes.N, [300, 360]), line(ringNodes.W, [240, 300]), line(ringNodes.S, [300, 240]));
  N.buildFromFeatures(features);
  const ring = Object.fromEntries(Object.entries(ringNodes).map(([k, v]) => [k, nodeAt(...v)]));
  const onRing = id => Object.values(ring).includes(id);
  const west = nodeAt(180, 300), west2 = nodeAt(240, 300);
  test('les arcs de rond-point sont reconnus', () => { assert.equal(N.edge(edgeBetween(ring.E, ring.N)).ring, true); assert.equal(N.edge(edgeBetween(ring.W, west2)).ring, false); });
  test('le quartier est dense autour du rond-point', () => assert.ok(N.decisionSpacing(west) >= 200, `${N.decisionSpacing(west)}`));
  test('rond-point : on ne tourne pas en rond, on s’arrête à la première sortie proposée', () => {
    const w = N.walkToDecision(nodeAt(120, 300), edgeBetween(nodeAt(120, 300), west), {});
    const last = w.nodeIds.at(-1);
    assert.ok(onRing(last) && last !== ring.W, `fin sur ${last}`);
    assert.equal(new Set(w.nodeIds).size, w.nodeIds.length, 'aucun nœud traversé deux fois');
    const info = N.decisionInfo(last, w.edgeIds.at(-1), w.distance, null, { autopilot: true });
    assert.equal(info.decision, true); assert.ok(info.effective.some(b => !N.edge(b.edgeId).ring), 'une sortie est proposée');
  });
  test('rond-point : le chemin proposé à chaque sortie permet de repartir dans la direction voulue', () => {
    const w = N.walkToDecision(nodeAt(120, 300), edgeBetween(nodeAt(120, 300), west), {});
    const last = w.nodeIds.at(-1);
    const info = N.decisionInfo(last, w.edgeIds.at(-1), w.distance, null, { autopilot: true });
    const exit = info.effective.find(b => !N.edge(b.edgeId).ring);
    const out = N.walkToDecision(last, exit.edgeId, {});
    assert.ok(!onRing(out.nodeIds.at(-1)) || out.nodeIds.length > 2, 'on quitte bien le rond-point');
  });
  test('un rond-point suivi par un plan n’est pas coupé en décisions (le guide indique la sortie)', () => {
    const guide = { nodeIds: [west, west2, ring.W, ring.S, ring.E, nodeAt(360, 300)], edgeIds: [] };
    for (let k = 0; k < guide.nodeIds.length - 1; k++) guide.edgeIds.push(edgeBetween(guide.nodeIds[k], guide.nodeIds[k + 1]));
    const w = N.walkToDecision(guide.nodeIds[0], guide.edgeIds[0], { guide, targetNodeId: guide.nodeIds.at(-1) });
    assert.deepEqual(w.nodeIds, guide.nodeIds);
  });
  test('continuer à marcher tout droit à travers un rond-point : on en sort en face, sans en faire le tour', () => {
    const a = nodeAt(120, 300), b = west;
    const w = N.walkStraight(b, edgeBetween(a, b), { maxMeters: 900 });
    assert.equal(new Set(w.nodeIds).size, w.nodeIds.length, 'aucun nœud répété');
    assert.ok(w.nodeIds.includes(nodeAt(360, 300)), 'on sort par la sortie est, dans l’axe de l’entrée');
    assert.ok(w.nodeIds.filter(onRing).length <= 3, 'au plus quelques nœuds du rond-point');
  });

  console.log('Boucles : le pilote automatique préfère les rues nouvelles, et ce qu’on a déjà traversé est décidé de près');
  const x0 = nodeAt(120, 180), x1 = nodeAt(180, 180);
  test('autopilot : une rue déjà parcourue est évitée au profit d’une rue nouvelle', () => {
    const straight = nodeAt(240, 180);
    const straightEdge = edgeBetween(x1, straight);
    const plain = N.walkToDecision(x0, edgeBetween(x0, x1), { maxMeters: 130 });
    assert.equal(plain.nodeIds[2], straight, 'sans historique, on va tout droit');
    const avoided = N.walkToDecision(x0, edgeBetween(x0, x1), { avoidEdges: new Set([straightEdge]), maxMeters: 130 });
    assert.notEqual(avoided.nodeIds[2], straight, 'avec historique, on prend une rue nouvelle');
  });
  test('autopilot : une intersection déjà traversée redevient une décision', () => {
    const fresh = N.walkToDecision(x0, edgeBetween(x0, x1), {});
    const known = N.walkToDecision(x0, edgeBetween(x0, x1), { knownNodes: new Set([x1]) });
    assert.ok(fresh.distance >= 480, `${fresh.distance}`); assert.equal(known.nodeIds.at(-1), x1, 'on s’arrête au carrefour déjà connu');
  });
  test('autopilot : un carrefour connu qui n’a qu’une direction utile ne devient pas une décision', () => {
    const corner = nodeAt(0, 0); const e0 = edgeBetween(corner, nodeAt(60, 0));
    const w = N.walkToDecision(corner, e0, { knownNodes: new Set(Object.values(N.getGraph().nodes).map(n => n.id)) });
    assert.ok(w.edgeIds.length >= 1);
  });
}

console.log('Extension du graphe en cours de partie');
{
  // Monde simulé : un long sentier est-ouest (~14 km) avec des embranchements, servi par un faux WFS (bbox → tronçons entiers qui la touchent).
  const COS = Math.cos(43 * Math.PI / 180);
  const at = (x, y) => [LON0 + x / (111320 * COS), LAT0 + 0.2 + y / 110574];
  const world = [];
  for (let k = 0; k < 28; k++) world.push(feat('Sentier', [at(k * 500, 0), at((k + 1) * 500, 0)]));
  for (let k = 2; k < 28; k += 4) world.push(feat('Sentier', [at(k * 500, 0), at(k * 500, 700)]), feat('Sentier', [at(k * 500, 700), at(k * 500 + 500, 700)]), feat('Sentier', [at(k * 500 + 500, 700), at(k * 500 + 500, 0)]));
  world.push(feat('Sentier', [at(3500, 0), at(6500, 0)]));   // long tronçon chevauchant plusieurs tuiles : doit revenir de chaque tuile sans doublon
  let fetchCalls = 0, failEast = false;
  globalThis.fetch = async url => {
    const u = new URL(url); fetchCalls++;
    if (u.searchParams.get('REQUEST') === 'GetCapabilities') return { ok: false, status: 503, text: async () => '' };
    const [w, s, e, n] = u.searchParams.get('BBOX').split(',').slice(0, 4).map(Number);
    if (failEast && w > LON0 + 0.075) return { ok: false, status: 500, text: async () => 'erreur simulée' };
    const feats = world.filter(f => f.geometry.coordinates.some(c => c[0] >= w && c[0] <= e && c[1] >= s && c[1] <= n));
    const body = { type: 'FeatureCollection', features: feats };
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  };
  const startLL = { lon: at(500, 0)[0], lat: at(500, 0)[1] };
  let result;
  const run = async () => {
    await N.loadArea({ points: [startLL], marginKm: 1.5 });
    const g = N.getGraph();
    const before = { tiles: g.loadedTiles.size, edges: Object.keys(g.edges).length, ids: new Set(Object.keys(g.edges)), objs: Object.fromEntries(Object.entries(g.edges).slice(0, 40)) };
    test('zone initiale : peu de tuiles chargées, la suite du sentier est hors zone', () => { assert.ok(before.tiles >= 2 && before.tiles <= 12, `${before.tiles} tuiles`); assert.ok(!N.nearestNode(...at(13000, 0), { maxDistance: 200 })); });
    const eastNode = N.nearestNode(...at(2500, 0), { maxDistance: 500 }).node;
    test('au centre de la zone, rien ne manque dans un rayon de 800 m', () => assert.equal(N.missingTiles(startLL.lon, startLL.lat, 800).length, 0));
    const far = at(9000, 0);
    test('près du bord, des tuiles manquent', () => assert.ok(N.missingTiles(...at(2500, 0), 3000).length > 0));
    // extension (et vérification qu'un seul chargement tourne à la fois)
    const p1 = N.extendArea({ lon: at(3000, 0)[0], lat: at(3000, 0)[1], radiusM: 3000 });
    const p2 = N.extendArea({ lon: at(3000, 0)[0], lat: at(3000, 0)[1], radiusM: 3000 });
    test('un seul chargement à la fois (même promesse)', () => { assert.strictEqual(p1, p2); assert.equal(N.isLoading(), true); });
    result = await p1;
    test('l’extension ajoute des tronçons et des tuiles', () => { assert.ok(result.addedEdgeIds.length > 3, `${result.addedEdgeIds.length}`); assert.ok(result.loadedTiles >= 1); assert.equal(N.isLoading(), false); assert.ok(g.loadedTiles.size > before.tiles); });
    test('les tronçons déjà connus gardent leurs identifiants et leurs objets', () => { for (const [id, edge] of Object.entries(before.objs)) assert.strictEqual(N.edge(id), edge, id); });
    test('aucun tronçon dupliqué (le long tronçon chevauchant plusieurs tuiles est revenu de chacune)', () => {
      const seen = new Map();
      for (const e of N.allEdges()) { if (e.virtual) continue; const key = [e.from, e.to].sort().join('>') + '|' + e.distance.toFixed(1); seen.set(key, (seen.get(key) || 0) + 1); }
      const dups = [...seen.entries()].filter(([, n]) => n > 1);
      assert.equal(dups.length, 0, JSON.stringify(dups.slice(0, 2)));
    });
    test('le réseau est continu à travers la frontière entre les tuiles', () => {
      const a = N.nearestNode(...at(500, 0), { maxDistance: 100 }).node, b = N.nearestNode(...at(6000, 0), { maxDistance: 100 }).node;
      assert.ok(N.shortestPath(a.id, b.id, 'direct'), 'chemin continu attendu');
    });
    test('après l’extension, plus rien ne manque autour de ce point', () => assert.equal(N.missingTiles(...at(3000, 0), 3000).length, 0));
    test('les caches de contexte et d’impasses sont invalidés par l’extension', () => assert.ok(!g.contextCache && !g.pocketCache));
    const callsBefore = fetchCalls; const none = await N.extendArea({ lon: at(3000, 0)[0], lat: at(3000, 0)[1], radiusM: 3000 });
    test('rien à charger : aucune requête, résultat nul', () => { assert.equal(none, null); assert.equal(fetchCalls, callsBefore); });
    // Échec réseau : la tuile n'est pas marquée chargée, elle est retentée après un délai
    failEast = true;
    const eastLL = at(12500, 0);
    const failed = await N.extendArea({ lon: eastLL[0], lat: eastLL[1], radiusM: 800 });
    test('tuile en échec : signalée, non marquée comme chargée', () => { assert.ok(failed.failedTiles >= 1, JSON.stringify(failed)); });
    test('tuile en échec : pas de nouvelle tentative immédiate, mais plus tard', () => {
      assert.equal(N.missingTiles(eastLL[0], eastLL[1], 800).length, 0, 'délai de grâce');
      assert.ok(N.missingTiles(eastLL[0], eastLL[1], 800, Date.now() + 30000).length >= 1, 'retentée après le délai');
    });
    failEast = false;
    N.getGraph().tileFailures.clear();   // équivaut à l'écoulement du délai de grâce
    const edgesBefore = Object.keys(N.getGraph().edges).length;
    const retry = await N.extendArea({ lon: eastLL[0], lat: eastLL[1], radiusM: 800 });
    test('le chargement réussit une fois le service rétabli, et le réseau se prolonge', () => {
      assert.ok(retry && retry.failedTiles === 0 && retry.addedEdgeIds.length > 0, JSON.stringify(retry));
      assert.ok(Object.keys(N.getGraph().edges).length > edgesBefore);
      assert.ok(N.nearestNode(...at(12500, 0), { maxDistance: 200 }), 'le sentier existe maintenant à cet endroit');
    });
  };
  const done = run().catch(e => { console.error('  ✗ extension :', e.message); process.exitCode = 1; });
  globalThis.__extensionDone = done;
}

(globalThis.__extensionDone || Promise.resolve()).then(() => {
console.log(`\n${passed} test(s) réussi(s)`);
});

})().catch(error => { console.error(error); process.exitCode = 1; });

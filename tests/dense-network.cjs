/* Réseaux denses et peu denses dans le jeu : les impasses ne sont jamais proposées, et un quartier dense ne demande pas
   un choix à chaque intersection (jsdom + MapLibre simulé).
   Lancer : NODE_PATH=/tmp/jsd/node_modules node tests/dense-network.cjs */
const fs = require('fs'), path = require('path'), assert = require('assert');
const { JSDOM } = require('./jsdom.cjs');
const fakeLib = require('./fake-maplibre.cjs');
const root = path.join(__dirname, '..');
const LON0 = -0.60, LAT0 = 43.00, COS = Math.cos(43 * Math.PI / 180);
const at = (x, y) => [LON0 + x / (111320 * COS), LAT0 + y / 110574];
let uid = 0;
const feat = (nature, a, b) => ({ type: 'Feature', id: 'E' + (++uid), properties: { cleabs: 'TR' + String(uid).padStart(6, '0'), nature, position_par_rapport_au_sol: '0' }, geometry: { type: 'LineString', coordinates: [at(...a), at(...b)] } });

function boot(features) {
  const dom = new JSDOM(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), { runScripts: 'outside-only', url: 'http://localhost/', pretendToBeVisual: true });
  const w = dom.window; w.scrollTo = () => {}; w.fetch = async () => { throw new Error('offline'); };
  const errors = []; w.addEventListener('error', e => errors.push(e.message));
  fakeLib.install(w);
  for (const f of ['dist/game.bundle.js']) w.eval(fs.readFileSync(path.join(root, f), 'utf8'));
  w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
  w.document.querySelector('#scenario-seed').value = 'dense';
  const N = w.TrailNetwork; N.buildFromFeatures(features);
  const node = (x, y) => N.nearestNode(...at(x, y), { maxDistance: 20, component: N.getGraph().mainComponent }).node.id;
  return { w, N, node, errors };
}
function start(env, from, to, shape = 'oneway') {
  const { w, N, node } = env;
  const plan = N.planItineraries({ startNodeId: node(...from), goalNodeId: node(...to), goalName: 'objectif', days: 1, shape });
  const S = w.PasAPas.setup;
  S.start = { name: 'départ', snap: 0, kind: 'ville' }; S.goal = null; S.params = { days: 1, pace: 'normal', season: 'summer', shape };
  S.selected = plan.itineraries[0];
  w.PasAPas.startGame();
  const g = w.PasAPas.getGame(); g.lastEventMinute = 1e9;   // pas de rencontres aléatoires : on compte seulement les carrefours
  return g;
}
/* Joue le plan en suivant « l'itinéraire prévu » ; renvoie les événements de carrefour rencontrés. */
function playPlan(env) {
  const A = env.w.PasAPas; const seen = [];
  for (let i = 0; i < 80; i++) {
    const g = A.getGame(); const ev = g.activeEvent;
    if (!ev || g.ended || ev.type === 'arrival') return { seen, arrived: ev?.type === 'arrival', game: g };
    if (ev.type === 'junction') { seen.push(ev); A.performChoice({ ...(ev.choices.find(c => c.onPlan) || ev.choices[0]), risk: 0 }); }
    else A.performChoice({ ...ev.choices[0], risk: 0 });
  }
  return { seen, arrived: false, game: A.getGame() };
}
let ok = 0;
const t = (name, fn) => { try { fn(); ok++; console.log('  ✓', name); } catch (e) { console.error('  ✗', name, '\n    ', e.message); process.exitCode = 1; } };

console.log('Quartier dense : grille de rues de 60 m avec des impasses');
const grid = [], spurs = [];
for (let i = 0; i < 17; i++) for (let j = 0; j < 17; j++) {
  if (i < 16) grid.push(feat('Route à 1 chaussée', [i * 60, j * 60], [(i + 1) * 60, j * 60]));
  if (j < 16) grid.push(feat('Route à 1 chaussée', [i * 60, j * 60], [i * 60, (j + 1) * 60]));
}
for (const [i, j] of [[2, 3], [4, 5], [6, 2], [8, 8], [10, 4], [12, 9], [5, 11], [9, 13]]) { grid.push(feat('Route à 1 chaussée', [i * 60, j * 60], [i * 60 + 70, j * 60 + 5])); spurs.push([i * 60 + 70, j * 60 + 5]); }
{
  const env = boot(grid);
  const spurNodes = new Set(spurs.map(([x, y]) => env.node(x, y)));
  const g = start(env, [0, 0], [16 * 60, 16 * 60]);
  const intersections = (() => { const p = g.network.plan.path; return p.nodeIds.slice(1, -1).filter(id => env.N.node(id).edges.length >= 3).length; })();
  const first = g.activeEvent;
  t('départ : le trajet traverse bien beaucoup d’intersections', () => assert.ok(intersections >= 20, `${intersections}`));
  t('départ : moins de 5 choix, et le secteur dense est signalé', () => { assert.ok(first.choices.length >= 1 && first.choices.length <= 5, `${first.choices.length} choix`); assert.ok(/secteur dense/.test(first.context)); });
  const { seen, arrived, game } = playPlan(env);
  t('la partie va au bout', () => assert.ok(arrived, `fin : ${game.activeEvent?.type}`));
  t(`quartier dense : ${seen.length} choix demandés pour ${intersections} intersections`, () => assert.ok(seen.length <= Math.ceil(intersections / 5) + 2, `${seen.length} choix pour ${intersections} intersections`));
  t('chaque segment proposé fait au moins 500 m (sauf l’arrivée, le demi-tour et un carrefour déjà traversé)', () => {
    for (const ev of seen) for (const c of ev.choices) if (c.segmentNodeIds && !/demi-tour/.test(c.label)) {
      const end = c.segmentNodeIds.at(-1), last = game.network.waypoints.at(-1).nodeId;
      const known = game.network.traversedNodeIds.includes(end);
      assert.ok(c.segmentDistance >= 480 || end === last || known || env.N.node(end).edges.length === 1, `${Math.round(c.segmentDistance)} m`);
    }
  });
  t('aucune impasse n’est jamais proposée', () => {
    for (const ev of seen) for (const c of ev.choices) if (c.segmentNodeIds) for (const id of c.segmentNodeIds) assert.ok(!spurNodes.has(id), 'impasse dans un segment proposé');
  });
  t('aucune erreur JS', () => assert.deepEqual(env.errors, []));
}

console.log('Réseau peu dense : échelle de sentiers (un carrefour tous les 1 000 m)');
const ladder = [];
for (let k = 0; k < 5; k++) { ladder.push(feat('Sentier', [k * 1000, 0], [(k + 1) * 1000, 0])); ladder.push(feat('Sentier', [k * 1000, 800], [(k + 1) * 1000, 800])); }
for (let k = 0; k <= 5; k++) ladder.push(feat('Sentier', [k * 1000, 0], [k * 1000, 800]));
ladder.push(feat('Sentier', [2000, 0], [2000, -90]));   // petite impasse : ne doit pas compter comme une direction
{
  const env = boot(ladder);
  const g = start(env, [0, 0], [5000, 800]);
  const { seen, arrived } = playPlan(env);
  const junctionsOnPlan = g.network.plan.path.nodeIds.slice(1, -1).filter(id => env.N.node(id).edges.length >= 3 && env.N.junctionBranches(id, null).filter(b => !b.deadEnd).length >= 3).length;
  t('la partie va au bout', () => assert.ok(arrived));
  t(`chaque vrai carrefour est une décision (${seen.length} choix, ${junctionsOnPlan} carrefours utiles)`, () => assert.ok(seen.length >= junctionsOnPlan, `${seen.length} < ${junctionsOnPlan}`));
  t('les intersections sont proposées même rapprochées de moins de 500 m', () => assert.equal(env.N.decisionSpacing(env.node(1000, 0)), 0));
  t('la petite impasse n’est jamais proposée', () => {
    const spur = env.node(2000, -90);
    for (const ev of seen) for (const c of ev.choices) if (c.segmentNodeIds) assert.ok(!c.segmentNodeIds.includes(spur));
  });
  t('aucune erreur JS', () => assert.deepEqual(env.errors, []));
}
console.log('Rond-point dans un quartier dense, en jeu libre');
{
  const features = [];
  const touchesCenter = (i, j, di, dj) => (i === 5 && j === 5) || (i + di === 5 && j + dj === 5);
  for (let i = 0; i < 11; i++) for (let j = 0; j < 11; j++) {
    if (i < 10 && !touchesCenter(i, j, 1, 0)) features.push(feat('Route à 1 chaussée', [i * 60, j * 60], [(i + 1) * 60, j * 60]));
    if (j < 10 && !touchesCenter(i, j, 0, 1)) features.push(feat('Route à 1 chaussée', [i * 60, j * 60], [i * 60, (j + 1) * 60]));
  }
  const R = { E: [322, 300], N: [300, 322], W: [278, 300], S: [300, 278] };
  features.push(feat('Rond-point', R.E, R.N), feat('Rond-point', R.N, R.W), feat('Rond-point', R.W, R.S), feat('Rond-point', R.S, R.E));
  features.push(feat('Route à 1 chaussée', R.E, [360, 300]), feat('Route à 1 chaussée', R.N, [300, 360]), feat('Route à 1 chaussée', R.W, [240, 300]), feat('Route à 1 chaussée', R.S, [300, 240]));
  const env = boot(features); const { w, N, node } = env, A = w.PasAPas;
  const S = A.setup; S.mode = 'free'; S.freeStart = { name: 'départ', nodeId: node(120, 300), snap: 0, kind: 'ville' }; S.freeElevation = false;
  A.startGame();
  const g = A.getGame(); g.lastEventMinute = 1e9;
  const go = c => A.performChoice({ ...c, risk: 0 });
  const labels = () => A.getGame().activeEvent.choices.map(c => c.label);
  const east = g.activeEvent.choices.find(c => /cap est/.test(c.label));
  t('départ à l’ouest du rond-point : une option part vers l’est', () => assert.ok(east, labels().join(' | ')));
  go(east);
  const ringNode = id => N.allEdges().some(e => e.ring && (e.from === id || e.to === id));
  t('on s’arrête sur le rond-point, sans en avoir fait le tour', () => { const cur = A.getGame().network.currentNodeId; assert.ok(ringNode(cur) && cur !== node(278, 300), 'arrêt sur un autre nœud de l’anneau que l’entrée'); assert.equal(new Set(A.getGame().network.traversedNodeIds).size, A.getGame().network.traversedNodeIds.length, 'aucun nœud traversé deux fois'); });
  t('les sorties du rond-point sont proposées, ainsi que de continuer sur l’anneau', () => { assert.ok(labels().some(l => /Sortir du rond-point/.test(l)), labels().join(' | ')); assert.ok(labels().some(l => /Continuer sur le rond-point/.test(l))); });
  t('le demi-tour est proposé', () => assert.ok(labels().some(l => /Faire demi-tour/.test(l)), labels().join(' | ')));
  // On continue sur l'anneau jusqu'à la sortie vers l'est, puis on sort.
  for (let i = 0; i < 4 && !A.getGame().activeEvent.choices.some(c => /Sortir du rond-point/.test(c.label) && /cap est/.test(c.label)); i++) go(A.getGame().activeEvent.choices.find(c => /Continuer sur le rond-point/.test(c.label)));
  const exitEast = A.getGame().activeEvent.choices.find(c => /Sortir du rond-point/.test(c.label) && /cap est/.test(c.label));
  t('la sortie vers l’est est accessible : on peut repartir dans la direction voulue', () => assert.ok(exitEast, labels().join(' | ')));
  go(exitEast);
  t('on a quitté le rond-point par l’est', () => { const n = N.node(A.getGame().network.currentNodeId); assert.ok(n.lon > at(330, 0)[0], `lon ${n.lon}`); assert.ok(!ringNode(n.id)); });
  t('le trajet n’a pas fait le tour complet de l’anneau', () => assert.ok(A.getGame().network.visitedEdgeIds.filter(id => N.edge(id).ring).length <= 3));
  // Demi-tour : retour jusqu'au carrefour déjà traversé
  const pos = A.getGame().network.currentNodeId;
  go(A.getGame().activeEvent.choices.find(c => /Faire demi-tour/.test(c.label)));
  t('le demi-tour ramène sur un carrefour déjà traversé', () => { const cur = A.getGame().network.currentNodeId; assert.notEqual(cur, pos); assert.ok(A.getGame().network.traversedNodeIds.slice(0, -1).includes(cur), 'carrefour déjà connu'); });
  t('aucune erreur JS', () => assert.deepEqual(env.errors, []));
}
console.log(`\n${ok} vérification(s) réussie(s)`);

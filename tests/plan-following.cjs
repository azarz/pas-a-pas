/* Suivi de l'itinéraire prévu : un raccourci qui rejoint le plan ne doit pas faire proposer un demi-tour.
   Graphe (le cas décrit par le joueur) :
        A ---- B ----- C            + une variante B - G - E (G a une impasse G - I)
               |       |            + une arête F - A pour fermer une boucle dans le 2e scénario
        F ---- E ----- D
   Lancer : NODE_PATH=/tmp/jsd/node_modules node tests/plan-following.cjs */
const fs = require('fs'), path = require('path'), assert = require('assert');
const { JSDOM } = require('./jsdom.cjs');
const fakeLib = require('./fake-maplibre.cjs');
const root = path.join(__dirname, '..');
const LON0 = -0.60, LAT0 = 43.00;
const P = { A: [0, 0], B: [1, 0], C: [2, 0], F: [0, 1], E: [1, 1], D: [2, 1], G: [.5, .5], I: [-1.4, 2.2] };  // I : impasse longue (> 600 m), donc une vraie branche et pas un cul-de-sac négligeable
const xy = n => [LON0 + P[n][0] * 0.004, LAT0 + P[n][1] * 0.003];
let uid = 0;
const feat = (a, b) => ({ type: 'Feature', id: 'E' + (++uid), properties: { cleabs: 'TR' + String(uid).padStart(6, '0'), nature: 'Sentier', position_par_rapport_au_sol: '0' }, geometry: { type: 'LineString', coordinates: [xy(a), xy(b)] } });

function boot(edgePairs) {
  const dom = new JSDOM(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), { runScripts: 'outside-only', url: 'http://localhost/', pretendToBeVisual: true });
  const w = dom.window; w.scrollTo = () => {}; w.fetch = async () => { throw new Error('offline'); };
  const errors = []; w.addEventListener('error', e => errors.push(e.message));
  const fake = fakeLib.install(w);
  for (const f of ['dist/game.bundle.js']) w.eval(fs.readFileSync(path.join(root, f), 'utf8'));
  w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
  w.document.querySelector('#scenario-seed').value = 'plan-test';
  w.TrailNetwork.buildFromFeatures(edgePairs.map(([a, b]) => feat(a, b)));
  const N = w.TrailNetwork;
  const id = n => N.nearestNode(...xy(n), { maxDistance: 30, component: N.getGraph().mainComponent })?.node.id ?? null;
  const edgeBetween = (a, b) => N.allEdges().find(e => (e.from === id(a) && e.to === id(b)) || (e.from === id(b) && e.to === id(a))).id;
  return { w, N, id, edgeBetween, errors, fake };
}
function startWithPlan(env, route, waypointsSpec, shape) {
  const { w, N, id, edgeBetween } = env;
  const nodeIds = route.map(id);
  const edgeIds = route.slice(1).map((n, i) => edgeBetween(route[i], n));
  const p = { nodeIds, edgeIds, distance: edgeIds.reduce((s, e) => s + N.edge(e).distance, 0), cost: 0 };
  const S = w.PasAPas.setup;
  S.start = { name: route[0], snap: 0, kind: 'ville' }; S.goal = null;
  S.params = { days: 1, pace: 'normal', season: 'summer', shape };
  S.selected = { title: 'Plan de test', path: p, stats: N.getRouteStats(p), viaNodeId: waypointsSpec.via ? id(waypointsSpec.via) : null, farNodeId: id(waypointsSpec.far), kind: shape };
  w.PasAPas.startGame();
  // Ces tests suivent un déroulé précis : on coupe les rencontres aléatoires en chemin (testées dans context-events.cjs).
  w.PasAPas.getGame().lastEventMinute = 1e9;
  return w.PasAPas.getGame();
}
const names = env => Object.fromEntries(Object.keys(P).map(n => [env.id(n), n]).filter(([k]) => k !== 'null'));
// Les tests ne jouent pas aux dés : on neutralise le risque de chute pour garder un déroulé déterministe.
const go = (env, choice) => env.w.PasAPas.performChoice({ ...choice, risk: 0 });
const label = (env, nodeIds) => nodeIds.map(n => names(env)[n]).join('');
const optionTo = (env, g, text) => g.activeEvent.choices.find(c => c.segmentNodeIds && label(env, c.segmentNodeIds) === text);
let ok = 0; const t = (n, f) => { try { f(); ok++; console.log('  ✓', n); } catch (e) { console.error('  ✗', n, '\n    ', e.message); process.exitCode = 1; } };

(async () => {
console.log('Scénario du joueur : plan ABCDEF, raccourci B → E');
{
  const env = boot([['A', 'B'], ['B', 'C'], ['C', 'D'], ['D', 'E'], ['E', 'F'], ['B', 'E']]);
  const g = startWithPlan(env, ['A', 'B', 'C', 'D', 'E', 'F'], { via: 'D', far: 'F' }, 'oneway');
  t('départ : l’option prévue mène vers B', () => { const c = g.activeEvent.choices[0]; assert.equal(c.onPlan, true); assert.equal(label(env, c.segmentNodeIds)[0], 'A'); });
  go(env, g.activeEvent.choices[0]);
  t('en B, l’option « prévue » suit le plan (B → C)', () => {
    const plan = g.activeEvent.choices.find(c => c.onPlan);
    assert.ok(plan, 'une option est marquée prévue'); assert.equal(label(env, plan.segmentNodeIds).slice(0, 2), 'BC');
    assert.ok(/Suivre l’itinéraire prévu/.test(plan.label));
  });
  const shortcut = optionTo(env, g, 'BE');
  t('le raccourci B → E est proposé', () => assert.ok(shortcut, g.activeEvent.choices.map(c => c.label + ':' + (c.segmentNodeIds && label(env, c.segmentNodeIds))).join(' | ')));
  go(env, shortcut);
  const net = g.network;
  t('arrivé en E : progression sur le plan = E, point D (via) dépassé', () => {
    assert.equal(net.currentNodeId, env.id('E'));
    assert.equal(net.planProgress, 4, `planProgress=${net.planProgress}`);
    assert.ok(net.reachedWaypoints.includes('via'), 'le point de passage D est marqué dépassé');
    assert.equal(net.waypoints[net.targetIndex].key, 'far', `prochain repère : ${net.waypoints[net.targetIndex].name}`);
  });
  t('l’option « itinéraire prévu » est E → F, pas E → D', () => {
    const plan = g.activeEvent.choices.find(c => c.onPlan);
    assert.ok(plan); assert.equal(label(env, plan.segmentNodeIds), 'EF');
    const back = optionTo(env, g, 'ED'); if (back) assert.ok(!back.onPlan, 'E → D ne doit pas être « prévu »');
  });
  t('le raccourci est signalé au joueur', () => {
    assert.ok(/raccourci te ramène sur l’itinéraire prévu/.test(g.activeEvent.description), g.activeEvent.description.slice(0, 160));
    assert.ok(g.journal.some(j => /Raccourci/.test(JSON.stringify(j))));
  });
  for (let i = 0; i < 60 && !env.w.PasAPas.mapState.net; i++) await new Promise(r => setTimeout(r, 25));
  await new Promise(r => setTimeout(r, 50));
  t('la carte (reste à parcourir) repart de E vers F, sans repasser par D', () => {
    const rest = env.fake.map().sources.remaining.data.geometry.coordinates.map(c => c.map(v => v.toFixed(5)).join(','));
    const [Elon, Elat] = xy('E'), [Flon, Flat] = xy('F'), [Dlon, Dlat] = xy('D');
    const key = (lon, lat) => [lon, lat].map(v => v.toFixed(5)).join(',');
    assert.equal(rest[0], key(Elon, Elat), 'le reste du plan commence en E');
    assert.equal(rest[rest.length - 1], key(Flon, Flat), 'et se termine en F');
    assert.ok(!rest.includes(key(Dlon, Dlat)), 'sans repasser par D');
  });
  t('aucune erreur JS', () => assert.deepEqual(env.errors, []));
}

console.log('Hors plan : G (impasse en I) puis retour vers le plan');
{
  const env = boot([['A', 'B'], ['B', 'C'], ['C', 'D'], ['D', 'E'], ['E', 'F'], ['B', 'G'], ['G', 'E'], ['G', 'I']]);
  const g = startWithPlan(env, ['A', 'B', 'C', 'D', 'E', 'F'], { via: 'D', far: 'F' }, 'oneway');
  go(env, g.activeEvent.choices[0]);
  const toG = optionTo(env, g, 'BG');
  t('la branche B → G est proposée', () => assert.ok(toG));
  go(env, toG);
  t('en G (hors plan) : on propose de rejoindre le plan vers E, pas de retourner vers B', () => {
    assert.equal(g.network.currentNodeId, env.id('G'));
    const rejoin = g.activeEvent.choices.find(c => c.onPlan);
    assert.ok(rejoin, 'option de raccord'); assert.ok(/Rejoindre l’itinéraire prévu/.test(rejoin.label), rejoin.label);
    assert.equal(label(env, rejoin.segmentNodeIds), 'GE');
  });
  go(env, optionTo(env, g, 'GE'));
  t('après G → E : sur le plan, prochain repère F', () => { assert.equal(g.network.planProgress, 4); assert.equal(g.network.waypoints[g.network.targetIndex].key, 'far'); });
  t('aucune erreur JS', () => assert.deepEqual(env.errors, []));
}

console.log('Boucle : revenir au départ trop tôt ne termine pas la randonnée');
{
  const env = boot([['A', 'B'], ['B', 'C'], ['C', 'D'], ['D', 'E'], ['E', 'F'], ['F', 'A'], ['B', 'E']]);
  const g = startWithPlan(env, ['A', 'B', 'C', 'D', 'E', 'F', 'A'], { far: 'D' }, 'loop');
  const ab = env.edgeBetween('A', 'B');
  go(env, g.activeEvent.choices.find(c => c.segmentNodeIds && label(env, c.segmentNodeIds).startsWith('AB')) || g.activeEvent.choices[0]);
  const at = g.network.currentNodeId;
  // demi-tour manuel vers A par le tronçon déjà parcouru
  go(env, { action: 'network_travel', label: 'Demi-tour', segmentEdgeIds: [ab], segmentNodeIds: [at, env.id('A')], minutes: 5, effort: 2, targetNodeId: env.id('A') });
  t('retour en A par le même chemin : pas d’arrivée prématurée', () => {
    assert.notEqual(g.activeEvent.type, 'arrival');
    assert.ok(g.network.targetIndex < g.network.waypoints.length);
    assert.equal(g.network.waypoints[g.network.targetIndex].key, 'far');
  });
  t('aucune erreur JS', () => assert.deepEqual(env.errors, []));
}
console.log(`\n${ok} test(s) réussi(s)`);
})();

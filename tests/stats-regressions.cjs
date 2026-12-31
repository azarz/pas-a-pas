/* Non-régression : fausse réussite d'une boucle, récupération en pause, supérette. */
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

const ring = [['A', 'B'], ['B', 'C'], ['C', 'D'], ['D', 'E'], ['E', 'F'], ['F', 'A']];
const loop = () => { const env = boot(ring); return { env, g: startWithPlan(env, ['A', 'B', 'C', 'D', 'E', 'F', 'A'], { far: 'D' }, 'loop') }; };
const walk = (env, g, from, to) => { g.network.currentNodeId = env.id(from); go(env, { label: 'marche', action: 'network_travel', segmentNodeIds: [env.id(from), env.id(to)], segmentEdgeIds: [env.edgeBetween(from, to)] }); };

t('boucle prise à l’envers puis retour immédiat : pas de réussite', () => {
  const { env, g } = loop();
  walk(env, g, 'A', 'F'); walk(env, g, 'F', 'A');
  assert.notEqual(g.activeEvent.type, 'arrival', `arrivée après ${g.totalKm.toFixed(2)} km`);
});
t('boucle complète à l’envers : réussite', () => {
  const { env, g } = loop();
  ['F', 'E', 'D', 'C', 'B', 'A'].reduce((from, to) => { walk(env, g, from, to); return to; }, 'A');
  assert.equal(g.activeEvent.type, 'arrival');
});
t('une pause de 10 min rend toute l’endurance court terme', () => {
  const { env, g } = loop();
  g.short = 0; go(env, { label: 'pause', action: 'rest', minutes: 10 });
  assert(g.short >= 34.5, `court terme : ${g.short}`);
});
const atShop = () => {
  const { env, g } = loop();
  g.network.shops = [{ code: 'x', name: 'Test', at: xy('C') }];
  walk(env, g, 'A', 'B');
  assert.equal(g.activeEvent.type, 'shop');
  const pick = (action, itemId) => go(env, g.activeEvent.choices.find(c => c.action === action && (!itemId || c.itemId === itemId)));
  return { g, pick, water: g.inventory.find(i => i.type === 'water'), qty: id => g.inventory.find(i => i.id === id)?.qty || 0 };
};
t('supérette : les gourdes seules, puis plusieurs articles, puis on repart', () => {
  const { g, pick, water, qty } = atShop();
  water.qty = 0;
  const bread = qty('bread'), cheese = qty('cheese');
  pick('shop_water');
  assert(water.qty > 0); assert.equal(qty('bread'), bread);
  pick('shop_item', 'cheese'); pick('shop_item', 'cheese'); pick('shop_item', 'bread');
  assert.equal(qty('cheese'), cheese + 2); assert.equal(qty('bread'), bread + 1);
  assert.equal(g.activeEvent.type, 'shop');
  pick('shop_leave');
  assert.notEqual(g.activeEvent.type, 'shop');
});
t('supérette : tout remplir', () => {
  const { g, pick, water, qty } = atShop();
  const bars = qty('bar'); water.qty = 0;
  assert(bars > 0);
  g.inventory.find(i => i.id === 'bar').qty = 0;
  pick('shop_all');
  assert(water.qty > 0); assert.equal(qty('bar'), bars);
});
t('supérette : ne rien prendre', () => {
  const { g, pick, water } = atShop();
  water.qty = 0; pick('shop_leave');
  assert.equal(water.qty, 0); assert.notEqual(g.activeEvent.type, 'shop');
});
console.log(`${ok} vérification(s) réussie(s)`);

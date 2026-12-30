/* Les choix « continuer à marcher » d'un événement font avancer le joueur sur la carte (jsdom + MapLibre simulé).
   Lancer : NODE_PATH=/tmp/jsd/node_modules node tests/walk-choices.cjs */
const fs = require('fs'), path = require('path'), assert = require('assert');
const { JSDOM } = require('./jsdom.cjs');
const fakeLib = require('./fake-maplibre.cjs');
const root = path.join(__dirname, '..');
const LON0 = -0.60, LAT0 = 43.0, COS = Math.cos(43 * Math.PI / 180);
const at = (x, y) => [LON0 + x / (111320 * COS), LAT0 + y / 110574];
let uid = 0;
const feat = (a, b) => ({ type: 'Feature', id: 'W' + (++uid), properties: { CLEABS: 'TR' + String(uid).padStart(6, '0'), NATURE: 'Sentier', POSITION_PAR_RAPPORT_AU_SOL: '0' }, geometry: { type: 'LineString', coordinates: [at(...a), at(...b)] } });
const tick = ms => new Promise(r => setTimeout(r, ms));
let ok = 0;
const t = (name, fn) => { try { fn(); ok++; console.log('  ✓', name); } catch (e) { console.error('  ✗', name, '\n    ', e.message); process.exitCode = 1; } };

/* Un sentier droit : `lengths` donne la longueur (m) de chaque tronçon ; en option un chemin de côté (spur) sur le nœud 3. */
function boot(lengths, { spur = false, free = false, startAt = 0, viaAt = null } = {}) {
  const dom = new JSDOM(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), { runScripts: 'outside-only', url: 'http://localhost/', pretendToBeVisual: true });
  const w = dom.window; w.scrollTo = () => {}; w.fetch = async () => { throw new Error('offline'); };
  const errors = []; w.addEventListener('error', e => errors.push(e.message));
  const fake = fakeLib.install(w);
  for (const f of ['dist/game.bundle.js']) w.eval(fs.readFileSync(path.join(root, f), 'utf8'));
  w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
  w.document.querySelector('#scenario-seed').value = 'walk';
  const xs = [0]; for (const L of lengths) xs.push(xs.at(-1) + L);
  const features = lengths.map((_, i) => feat([xs[i], 0], [xs[i + 1], 0]));
  if (spur) features.push(feat([xs[3], 0], [xs[3], 800]));
  const N = w.TrailNetwork; N.buildFromFeatures(features);
  const node = i => N.nearestNode(...at(xs[i], 0), { maxDistance: 20 }).node.id;
  const S = w.PasAPas.setup;
  if (free) { S.mode = 'free'; S.freeStart = { name: 'départ', nodeId: node(startAt), snap: 0, kind: 'ville' }; S.freeElevation = false; }
  else {
    const nodeIds = xs.map((_, i) => node(i)), edgeIds = lengths.map((_, i) => N.allEdges().find(e => (e.from === nodeIds[i] && e.to === nodeIds[i + 1]) || (e.to === nodeIds[i] && e.from === nodeIds[i + 1])).id);
    const p = { nodeIds, edgeIds, distance: xs.at(-1), cost: 0 };
    S.mode = 'planned'; S.start = { name: 'A', snap: 0, kind: 'ville' }; S.goal = null; S.params = { days: 2, pace: 'normal', season: 'summer', shape: 'oneway' };
    S.selected = { title: 'Plan', path: p, stats: N.getRouteStats(p), viaNodeId: viaAt === null ? null : node(viaAt), farNodeId: nodeIds.at(-1), kind: 'oneway' };
  }
  w.PasAPas.startGame();
  const g = w.PasAPas.getGame(); g.lastEventMinute = 1e9;
  return { w, A: w.PasAPas, N, g, fake, errors, node, xs };
}
const choiceOf = (ev, action) => ev.choices.find(c => c.action === action);
const play = (env, choice) => env.A.performChoice({ ...choice, risk: 0 });
const SEG = 280;                              // longueur des tronçons de test (m) : 45 min ne tombent pas entre deux nœuds
const EDGE_MIN = SEG / 1000 / 3.4 * 60;       // minutes pour un tronçon à plat sur un sentier

console.log('Plan : le joueur avance de la distance correspondant au temps marché');
{
  const env = boot(Array(40).fill(SEG), { viaAt: 5 }); const { A, g } = env;
  const ev = A.makeContextEvent('hourly', 'rain'); g.activeEvent = ev;
  const walk = choiceOf(ev, 'rain_walk');
  t('le choix déclare une vitesse de marche', () => assert.equal(A.walkSpeedOf(walk), 1));
  t('le choix pour s’arrêter (veste) ne déplace pas', () => assert.equal(A.walkSpeedOf(choiceOf(ev, 'wear_rain')), 0));
  const t0 = g.elapsedMinutes, km0 = g.network.distanceKm, start = g.network.currentNodeId;
  play(env, walk);
  const n = Math.round(45 / EDGE_MIN);
  t(`45 min de marche → ${n} tronçons de ${SEG} m (${(n * SEG / 1000).toFixed(2)} km)`, () => { assert.equal(g.network.visitedEdgeIds.length, n); assert.ok(Math.abs(g.network.distanceKm - km0 - n * SEG / 1000) < 0.01); assert.notEqual(g.network.currentNodeId, start); });
  t('la position suit l’itinéraire : progression du plan et point de passage dépassé', () => { assert.equal(g.network.planProgress, n); assert.ok(g.network.reachedWaypoints.includes('via'), g.network.reachedWaypoints.join()); });
  t('le temps écoulé est exactement celui du choix', () => assert.equal(Math.round(g.elapsedMinutes - t0), 45));
  t('le nouvel événement part de la nouvelle position', () => { assert.equal(g.activeEvent.type, 'junction'); });
  t('retour d’expérience et journal mentionnent la distance', () => { assert.ok(g.journal.some(j => /Tu avances de 2,5 km sur l’itinéraire/.test(JSON.stringify(j)))); });
  t('la distance totale de la partie augmente', () => assert.ok(g.totalKm >= n * SEG / 1000 - 0.01));
  t('aucune erreur JS', () => assert.deepEqual(env.errors, []));
}
console.log('Vitesse relative, choix immobiles');
{
  const speedWalk = action => { const env = boot(Array(40).fill(SEG)); const { A, g } = env; const ev = A.makeContextEvent('hourly', action === 'slow_walk' ? 'fatigue' : 'rain'); g.activeEvent = ev; play(env, choiceOf(ev, action)); return g.network.distanceKm; };
  const normal = speedWalk('rain_walk'), slow = speedWalk('slow_walk');
  t(`marche lente (45 min × 0,6) → ${slow.toFixed(1)} km, normale (45 min × 1) → ${normal.toFixed(1)} km`, () => assert.ok(slow > 1 && slow < normal * 0.7, `${slow} / ${normal}`));
  t('un choix immobile (pause, veste) ne déplace pas', () => { const env = boot(Array(40).fill(SEG)); const ev = env.A.makeContextEvent('hourly', 'rain'); env.g.activeEvent = ev; const here = env.g.network.currentNodeId; play(env, choiceOf(ev, 'wear_rain')); assert.equal(env.g.network.currentNodeId, here); assert.equal(env.g.network.distanceKm, 0); });
  t('un choix d’événement générique avec vitesse déplace (« continuer calmement » devant un chien)', () => { const env = boot(Array(40).fill(SEG)); const ev = env.A.makeContextEvent('encounter', 'p-dog'); env.g.activeEvent = ev; const walk = ev.choices.find(c => /Continuer calmement/.test(c.label)); assert.equal(walk.walk, 1); play(env, walk); assert.ok(env.g.network.distanceKm > 1); const env2 = boot(Array(40).fill(SEG)); const ev2 = env2.A.makeContextEvent('encounter', 'p-dog'); env2.g.activeEvent = ev2; play(env2, ev2.choices.find(c => /Appeler/.test(c.label))); assert.equal(env2.g.network.distanceKm, 0); });
}
console.log('Crépuscule : poursuivre encore 45 minutes');
{
  const env = boot(Array(40).fill(SEG)); const { A, g } = env;
  g.elapsedMinutes = 14 * 60; const ev = A.makeEndOfDayEvent(); g.activeEvent = ev; const here = g.network.currentNodeId;
  play(env, choiceOf(ev, 'night_push'));
  t('le joueur avance sur la carte', () => { assert.notEqual(g.network.currentNodeId, here); assert.ok(g.network.distanceKm > 1); });
}
console.log('Très long tronçon : le reste de marche est reporté');
{
  const env = boot([5000, SEG, SEG, SEG, SEG]); const { A, g } = env;
  const walkChoice = () => ({ action: 'rain_walk', minutes: 20, effort: 10, label: 'marche' });
  const pos = [];
  for (let i = 0; i < 5; i++) { g.activeEvent = A.makeContextEvent('hourly', 'rain'); play(env, walkChoice()); pos.push(g.network.visitedEdgeIds.length); }
  t('20 min sur un tronçon de 5 km (88 min) : pas de saut tant que le temps cumulé reste loin du bout', () => assert.deepEqual(pos.slice(0, 2), [0, 0], pos.join()));
  t('une fois 88 min cumulées, le tronçon est franchi et l’écart est reporté (négatif)', () => { assert.ok(pos[2] >= 1, pos.join()); assert.ok(Number.isFinite(g.network.walkResidual)); });
  t('se déplacer par un carrefour remet le report à zéro', () => { g.network.walkResidual = 17; g.activeEvent = A.makeNodeEvent(); const road = g.activeEvent.choices.find(c => c.action === 'network_travel'); if (road) { play(env, road); assert.equal(g.network.walkResidual, 0); } });
}
console.log('Arrivée, hors plan, jeu libre');
{
  const env = boot(Array(12).fill(SEG)); const { A, g } = env;
  g.network.currentNodeId = env.node(9); g.network.planProgress = 9; g.network.reachedWaypoints = ['start']; g.network.traversedNodeIds = [env.node(9)];
  const ev = A.makeContextEvent('hourly', 'rain'); g.activeEvent = ev; play(env, choiceOf(ev, 'rain_walk'));
  t('marcher au-delà du but : on s’arrête à l’arrivée', () => { assert.equal(g.network.currentNodeId, env.node(12)); assert.equal(g.activeEvent.type, 'arrival'); });
}
{
  const env = boot(Array(14).fill(SEG), { spur: true }); const { A, g } = env;
  // le joueur s'est écarté du plan : il est au bout du chemin de côté, le plan reprend au nœud 3
  const spurNode = env.N.nearestNode(...at(env.xs[3], 800), { maxDistance: 30 }).node.id;
  g.network.currentNodeId = spurNode; g.network.arrivalEdgeId = null; g.network.planProgress = 3;
  const ev = A.makeContextEvent('hourly', 'rain'); g.activeEvent = ev; play(env, choiceOf(ev, 'rain_walk'));
  t('hors plan : la marche commence par rejoindre l’itinéraire puis le suit', () => {
    const idx = g.network.plan.path.nodeIds.indexOf(g.network.currentNodeId);
    assert.ok(idx > 3, `indice sur le plan : ${idx}`); assert.ok(g.network.visitedEdgeIds.length >= 2); assert.equal(g.network.traversedNodeIds[1] !== spurNode, true);
  });
}
{
  const env = boot(Array(90).fill(SEG), { free: true, startAt: 45 }); const { A, g, N } = env;
  const xOf = id => N.node(id).lon;
  t('jeu libre : le joueur démarre au milieu du sentier', () => assert.ok(g.network.free && g.network.currentNodeId === env.node(45)));
  const xsSeen = [xOf(g.network.currentNodeId)];
  for (let i = 0; i < 3; i++) { const ev = A.makeContextEvent('hourly', 'rain'); g.activeEvent = ev; play(env, choiceOf(ev, 'rain_walk')); xsSeen.push(xOf(g.network.currentNodeId)); }
  const d = xsSeen.slice(1).map((x, i) => x - xsSeen[i]);
  t('jeu libre : on continue tout droit, dans la même direction, sans faire demi-tour', () => { assert.ok(d.every(v => v > 0) || d.every(v => v < 0), d.join(' ')); assert.ok(g.network.distanceKm > 6, `${g.network.distanceKm}`); });
}
(async () => {
console.log('Aperçu sur l’option et sur la carte');
{
  const env = boot(Array(40).fill(SEG)); const { A, g, w, fake } = env; const $ = s => w.document.querySelector(s);
  for (let i = 0; i < 100 && !(A.mapState.ready && A.mapState.net); i++) await tick(20);
  const ev = A.makeContextEvent('hourly', 'rain'); g.activeEvent = ev; A.renderAll(); await tick(40);
  const buttons = [...w.document.querySelectorAll('.choice-button')];
  const walkBtn = buttons.find(b => /Poursuivre sans s’arrêter/.test(b.textContent));
  t('l’option de marche annonce la distance dont on avance', () => assert.ok(/avance de 2,5 km/.test(walkBtn.textContent), walkBtn.textContent));
  t('les options immobiles ne l’annoncent pas', () => assert.ok(!/avance de/.test(buttons.find(b => /veste/.test(b.textContent)).textContent)));
  t('l’option de marche est une option de carte (couleur, survol)', () => assert.ok(walkBtn.classList.contains('has-route')));
  walkBtn.dispatchEvent(new w.Event('pointerenter'));
  await tick(20);
  const hl = fake.map().sources.highlight.data;
  t('survol : trajet en surbrillance', () => { assert.equal(hl.geometry.type, 'LineString'); assert.ok(hl.geometry.coordinates.length >= 8); });
  t('aucune erreur JS', () => assert.deepEqual(env.errors, []));
}
  console.log(`\n${ok} vérification(s) réussie(s)`);
})();

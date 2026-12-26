/* Mode « jeu libre » : sans durée ni objectif, avec chargement du réseau pendant la partie (jsdom + MapLibre simulé,
   faux services IGN). Lancer : NODE_PATH=/tmp/jsd/node_modules node tests/free-play.cjs */
const fs = require('fs'), path = require('path'), assert = require('assert');
const { JSDOM } = require('./jsdom.cjs');
const fakeLib = require('./fake-maplibre.cjs');
const root = path.join(__dirname, '..');
const LON0 = -0.60, LAT0 = 43.0, COS = Math.cos(43 * Math.PI / 180);
const at = (x, y) => [LON0 + x / (111320 * COS), LAT0 + y / 110574];
let uid = 0;
const feat = (a, b) => ({ type: 'Feature', id: 'W' + (++uid), properties: { CLEABS: 'TR' + String(uid).padStart(6, '0'), NATURE: 'Sentier', POSITION_PAR_RAPPORT_AU_SOL: '0' }, geometry: { type: 'LineString', coordinates: [at(...a), at(...b)] } });

/* Monde : un sentier de 16 km vers l'est (tronçons de 400 m) avec une petite boucle tous les 2 km, pour qu'il y ait des choix. */
const WORLD = [];
for (let k = 0; k < 40; k++) WORLD.push(feat([k * 400, 0], [(k + 1) * 400, 0]));
for (let k = 1; k < 39; k += 5) { WORLD.push(feat([k * 400, 0], [k * 400, 500]), feat([k * 400, 500], [(k + 2) * 400, 500]), feat([(k + 2) * 400, 500], [(k + 2) * 400, 0])); }

function boot({ wfsDelayMs = 0 } = {}) {
  const dom = new JSDOM(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), { runScripts: 'outside-only', url: 'http://localhost/', pretendToBeVisual: true });
  const w = dom.window; w.scrollTo = () => {};
  const errors = []; w.addEventListener('error', e => errors.push(e.message));
  const stats = { wfs: 0 };
  const json = body => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
  w.fetch = async (url, init = {}) => {
    const u = new URL(String(url), 'http://localhost/'); const p = u.searchParams;
    if (u.pathname.includes('geocodage')) return json({ features: p.get('index') === 'address' && /bedous/i.test(p.get('q')) ? [{ geometry: { coordinates: at(500, 0) }, properties: { city: 'Bedous', context: '64', score: .9 } }] : [] });
    if (u.pathname.includes('altimetrie')) { const lons = JSON.parse(init.body).lon.split('|').map(Number); return json({ elevations: lons.map(lo => 400 + (lo - LON0) * 12000) }); }
    if (u.pathname.includes('wfs')) {
      if (p.get('REQUEST') === 'GetCapabilities') return { ok: false, status: 503, text: async () => '' };
      stats.wfs++;
      if (wfsDelayMs) await new Promise(r => setTimeout(r, wfsDelayMs));
      const [wst, s, e, n] = p.get('BBOX').split(',').slice(0, 4).map(Number);
      return json({ type: 'FeatureCollection', features: WORLD.filter(f => f.geometry.coordinates.some(c => c[0] >= wst && c[0] <= e && c[1] >= s && c[1] <= n)) });
    }
    throw new Error('URL inattendue ' + url);
  };
  const fake = fakeLib.install(w);
  for (const f of ['dist/game.bundle.js']) w.eval(fs.readFileSync(path.join(root, f), 'utf8'));
  w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
  w.document.querySelector('#scenario-seed').value = 'free';
  return { w, fake, errors, stats };
}
const tick = ms => new Promise(r => setTimeout(r, ms));
let ok = 0;
const t = (name, fn) => { try { fn(); ok++; console.log('  ✓', name); } catch (e) { console.error('  ✗', name, '\n    ', e.message); process.exitCode = 1; } };
const until = async (fn, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await tick(20); } return false; };

async function prepareFree(env) {
  const { w } = env, $ = s => w.document.querySelector(s);
  const radio = w.document.querySelector('input[name="play-mode"][value="free"]'); radio.checked = true; radio.dispatchEvent(new w.Event('change'));
  $('#start-input').value = 'Bedous'; $('#start-input').dispatchEvent(new w.Event('input'));
  $('#prepare-routes').click();
  await until(() => !$('#prepare-routes').disabled && !!w.PasAPas.setup.freeStart, 15000);
}
const safe = (c, w) => ({ ...c, risk: 0 });

(async () => {
  console.log('Préparation du jeu libre');
  const env = boot(); const { w } = env, $ = s => w.document.querySelector(s), A = w.PasAPas;
  await prepareFree(env);
  t('l’écran masque durée, forme et objectif ; les libellés changent', () => {
    assert.ok($('#setup-grid').classList.contains('free-mode'));
    assert.equal($('#prepare-routes').textContent, 'Charger la zone de départ'); assert.ok(/jeu libre/i.test($('#start-game').textContent));
  });
  t('la zone de départ est chargée, sans proposition d’itinéraire', () => {
    assert.ok(A.setup.freeStart && A.setup.freeStart.nodeId, 'départ accroché'); assert.equal(w.document.querySelectorAll('.proposal').length, 0);
    assert.ok(!$('#start-game').disabled, 'départ possible'); assert.ok(/Zone de départ chargée/.test($('#network-setup-status').textContent), $('#network-setup-status').textContent);
  });
  const initialTiles = w.TrailNetwork.loadedTileCount();
  t('seule une zone limitée est chargée au départ', () => assert.ok(initialTiles >= 4 && initialTiles <= 30, `${initialTiles} tuiles`));
  const nodeAtX = x => w.TrailNetwork.nearestNode(...at(x, 0), { maxDistance: 100 });
  t('le bout de l’itinéraire (16 km) n’est pas encore chargé', () => assert.equal(nodeAtX(15800), null));

  console.log('Partie libre : pas de plan, pas d’objectif, pas de durée');
  $('#start-game').click();
  const g = A.getGame();
  t('partie libre démarrée', () => { assert.ok(g.network.free); assert.equal(g.network.waypoints.length, 1); assert.ok(/Jeu libre/.test($('#game-title').textContent)); assert.equal($('#day-chip').textContent, 'JOUR 01'); });
  g.lastEventMinute = 1e9;
  const first = g.activeEvent;
  t('aucune option « itinéraire prévu » ; chaque chemin indique son cap', () => {
    assert.ok(first.choices.every(c => !c.onPlan && !/itinéraire prévu/i.test(c.label)));
    const roads = first.choices.filter(c => c.action === 'network_travel'); assert.ok(roads.length >= 1);
    assert.ok(roads.every(c => /cap (nord|sud|est|ouest)/.test(c.label)), roads.map(c => c.label).join(' | '));
  });
  t('le joueur peut mettre fin à la randonnée à tout moment', () => assert.ok(first.choices.some(c => c.action === 'finish_free')));
  t('pas de durée : l’en-tête n’affiche pas de total de jours', () => assert.ok(!/\//.test($('#day-chip').textContent)));
  t('la carte ne montre ni itinéraire ni reste à faire', () => { for (let i = 0; i < 40 && !(A.mapState.ready && A.mapState.net); i++) {} });
  await until(() => A.mapState.ready && A.mapState.net === g.network);
  t('carte : aucun tracé d’itinéraire, un seul repère (le départ), légende adaptée', () => {
    const fm = env.fake.map(); assert.equal(fm.sources.plan.data.features.length, 0); assert.equal(w.document.querySelectorAll('.mk-wp').length, 1);
    assert.ok(!/Itinéraire proposé/.test($('.map-legend').textContent));
  });

  console.log('Marche vers l’est : le réseau se charge à l’approche du bord');
  const events = []; let moves = 0, deadEnds = 0;
  for (let i = 0; i < 80 && A.getGame().network.distanceKm < 12.5 && !A.getGame().ended; i++) {
    const cur = A.getGame(), ev = cur.activeEvent; cur.lastEventMinute = cur.elapsedMinutes - 1000;
    events.push(ev.title);
    if (ev.type !== 'junction') { A.performChoice(safe(ev.choices[0], w)); continue; }
    if (/s’arrête ici/.test(ev.title)) deadEnds++;
    const roads = ev.choices.filter(c => c.action === 'network_travel');
    const east = [...roads].sort((p, q) => w.TrailNetwork.node(q.segmentNodeIds.at(-1)).lon - w.TrailNetwork.node(p.segmentNodeIds.at(-1)).lon)[0];
    if (!east) break;
    // le clic passe par activateChoice : attend un chargement en cours
    await A.activateChoice(safe(east, w)); moves++;
    await tick(5);
  }
  const final = A.getGame();
  t(`le joueur a marché ${final.network.distanceKm.toFixed(1)} km en ${moves} déplacements, bien au-delà de la zone initiale`, () => assert.ok(final.network.distanceKm > 11, `${final.network.distanceKm}`));
  t('des tuiles ont été chargées pendant la partie', () => assert.ok(w.TrailNetwork.loadedTileCount() > initialTiles, `${w.TrailNetwork.loadedTileCount()} > ${initialTiles}`));
  t('aucun « le chemin s’arrête ici » rencontré au bord de la zone', () => assert.equal(deadEnds, 0, events.filter(e => /s’arrête/.test(e)).length + ''));
  t('la carte a reçu des lots de réseau supplémentaires', () => { const fm = env.fake.map(); const batches = Object.keys(fm.sources).filter(k => /^ext-\d+$/.test(k)); assert.ok(batches.length >= 1, Object.keys(fm.sources).join()); assert.ok(fm.getLayer(`${batches[0]}-line`) && fm.getLayer(`${batches[0]}-dots`)); const idx = fm.layers.findIndex(l => l.id === `${batches[0]}-line`); assert.ok(idx < fm.layers.findIndex(l => l.id === 'plan-line'), 'sous l’itinéraire'); });
  t('le réseau chargé au bout du parcours est continu (aucun saut)', () => { const n0 = nodeAtX(500), n1 = nodeAtX(11500); assert.ok(n0 && n1); assert.ok(w.TrailNetwork.shortestPath(n0.node.id, n1.node.id, 'direct')); });

  console.log('Fin de la randonnée');
  const last = A.getGame(); last.lastEventMinute = 1e9;
  let ev = last.activeEvent; for (let i = 0; i < 6 && ev.type !== 'junction'; i++) { A.performChoice(safe(ev.choices[0], w)); ev = A.getGame().activeEvent; }
  A.performChoice(ev.choices.find(c => c.action === 'finish_free'));
  t('terminer la randonnée : fin de partie réussie avec bilan', () => { const after = A.getGame(); assert.ok(after.ended); assert.equal($('#gameover-title').textContent, 'Randonnée terminée'); assert.ok(/km/.test($('#gameover-text').textContent)); assert.equal($('#top-status').textContent, 'EXPÉDITION TERMINÉE'); });

  console.log('Relancer une partie libre');
  const batchesBefore = [...A.mapState.batches];
  $('#restart-top').click();
  t('quitter la partie retire les lots de réseau de la carte', () => { assert.ok(batchesBefore.length >= 1); assert.equal(A.mapState.batches.length, 0); assert.ok(env.fake.calls.some(c => c[0] === 'removeLayer' && c[1] === `${batchesBefore[0]}-line`)); });
  t('aucune erreur JS', () => assert.deepEqual(env.errors, []));
  await secondTests();
  console.log(`\n${ok} vérification(s) réussie(s)`);
})();

async function secondTests() {
  console.log('Bord de zone : un chargement lent ne fait jamais arriver sur un faux cul-de-sac');
  const env = boot({ wfsDelayMs: 250 }); const { w } = env, $ = s => w.document.querySelector(s), A = w.PasAPas;
  await prepareFree(env);
  $('#start-game').click();
  const g = A.getGame(); g.lastEventMinute = 1e9;
  // On place le joueur au bout est de la zone chargée (un nœud de degré 1 : le tronçon a été coupé par la limite des tuiles).
  const graph = w.TrailNetwork.getGraph();
  const edgeNode = Object.values(graph.nodes).filter(n => n.edges.length === 1).sort((p, q) => q.lon - p.lon)[0];
  t('le bout est de la zone chargée est un cul-de-sac apparent', () => assert.ok(edgeNode && edgeNode.lon > at(5000, 0)[0], edgeNode && edgeNode.lon));
  g.network.currentNodeId = edgeNode.id; g.network.arrivalEdgeId = edgeNode.edges[0];
  g.activeEvent = w.PasAPas.makeNodeEvent();
  t('avant le chargement : « le chemin s’arrête ici »', () => assert.ok(/s’arrête ici/.test(g.activeEvent.title)));
  const loading = A.ensureFreeCoverage();
  t('un chargement démarre en arrière-plan', () => { assert.ok(loading && g.network.loading); assert.equal(w.TrailNetwork.isLoading(), true); });
  const during = g.activeEvent;
  t('pendant le chargement, le texte annonce la suite possible', () => assert.ok(/chargement/i.test(during.description)));
  await loading; await tick(30);
  t('après le chargement, le carrefour est recalculé : de nouveaux chemins apparaissent', () => {
    assert.ok(!/s’arrête ici/.test(A.getGame().activeEvent.title), A.getGame().activeEvent.title);
    assert.ok(A.getGame().activeEvent.choices.some(c => c.action === 'network_travel'));
  });
  t('aucune erreur JS', () => assert.deepEqual(env.errors, []));
  // Un clic pendant un chargement attend sa fin avant d'avancer (chargement simulé par une promesse en attente)
  const g2 = A.getGame(); g2.lastEventMinute = 1e9;
  const mid = w.TrailNetwork.nearestNode(...at(3000, 0), { maxDistance: 300 }).node;
  g2.network.currentNodeId = mid.id; g2.network.arrivalEdgeId = null; g2.activeEvent = A.makeNodeEvent();
  const road = g2.activeEvent.choices.find(c => c.action === 'network_travel');
  let release; g2.network.loading = new Promise(resolve => { release = () => { g2.network.loading = null; resolve(); }; });
  const before = g2.network.currentNodeId; const clicked = A.activateChoice({ ...road, risk: 0 });
  await tick(30);
  t('un déplacement demandé pendant un chargement n’a pas lieu tout de suite', () => assert.equal(A.getGame().network.currentNodeId, before));
  release(); await clicked;
  t('il a lieu dès que le réseau est chargé', () => assert.notEqual(A.getGame().network.currentNodeId, before));
  t('aucune erreur JS (chargement lent)', () => assert.deepEqual(env.errors, []));
}

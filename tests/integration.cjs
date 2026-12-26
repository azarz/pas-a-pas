/* Test d'intégration : charge index.html dans jsdom, simule les services IGN (WFS « URN lat/lon » uniquement,
   géocodeur, altimétrie) et déroule : préparation → propositions → partie jusqu'à l'arrivée.
   Lancer : NODE_PATH=/tmp/jsd/node_modules node tests/integration.cjs */
const fs = require('fs'), path = require('path');
const { JSDOM } = require('./jsdom.cjs');
const fakeLib = require('./fake-maplibre.cjs');
const root = path.join(__dirname, '..');
const LON0 = -0.60, LAT0 = 43.00; let uid = 0;
const pt = (i, j) => [LON0 + i * 0.004, LAT0 + j * 0.003];
const feat = (n, c) => ({ type: 'Feature', id: 'F' + (++uid), properties: { cleabs: 'TR' + String(uid).padStart(6, '0'), nature: n, position_par_rapport_au_sol: '0' }, geometry: { type: 'LineString', coordinates: c } });
const FEATS = [];
for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) { FEATS.push(feat('Route à 1 chaussée', [pt(i, j), pt(i, j + 1)])); FEATS.push(feat('Route à 1 chaussée', [pt(j, i), pt(j + 1, i)])); }
const w = [pt(0, 3), pt(0, 5), pt(0, 7), pt(0, 9)], e = [pt(3, 3), pt(3, 5), pt(3, 7), pt(3, 9)];
for (let k = 0; k < 3; k++) { FEATS.push(feat('Sentier', [w[k], w[k + 1]])); FEATS.push(feat('Chemin', [e[k], e[k + 1]])); }
FEATS.push(feat('Sentier', [pt(0, 9), pt(1, 9.2), pt(2, 9.2), pt(3, 9)]));

const calls = [];
const okJson = body => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
const fakeFetch = async (url, init = {}) => {
  const u = new URL(url); const p = u.searchParams; calls.push(u.pathname + ' ' + (p.get('SRSNAME') || ''));
  if (u.pathname.includes('geocodage')) {
    const q = p.get('q').toLowerCase();
    const idx = p.get('index');
    if (idx === 'address' && q.includes('bedous')) return okJson({ features: [{ geometry: { coordinates: [LON0, LAT0] }, properties: { city: 'Bedous', context: '64, Pyrénées-Atlantiques', score: .9 } }] });
    if (idx === 'poi' && q.includes('crête')) return okJson({ features: [{ geometry: { coordinates: pt(0, 9) }, properties: { toponym: ['Crête ouest'], category: ['sommet'], city: ['Bedous'], postcode: ['64490'] } }] });
    return okJson({ features: [] });
  }
  if (u.pathname.includes('wfs')) {
    if (p.get('REQUEST') === 'GetCapabilities') return { ok: false, status: 503, text: async () => '' };
    if (p.get('SRSNAME') !== 'urn:ogc:def:crs:EPSG::4326') return { ok: p.get('SRSNAME') === 'CRS:84' ? false : true, status: 400, json: async () => ({ features: [] }), text: async () => p.get('SRSNAME') === 'CRS:84' ? 'ServiceException bad bbox' : JSON.stringify({ type: 'FeatureCollection', features: [] }) };
    const [s, wst, n, ea] = p.get('BBOX').split(',').slice(0, 4).map(Number); // lat/lon
    const inBox = c => c[0] >= wst && c[0] <= ea && c[1] >= s && c[1] <= n;
    const feats = FEATS.filter(f => f.geometry.coordinates.some(inBox)).map(f => ({ ...f, geometry: { ...f.geometry, coordinates: f.geometry.coordinates.map(c => [c[1], c[0]]) } })); // lat/lon livré
    return okJson({ type: 'FeatureCollection', features: feats });
  }
  if (u.pathname.includes('altimetrie')) {
    const body = JSON.parse(init.body); const lats = body.lat.split('|').map(Number);
    return okJson({ elevations: lats.map(la => 400 + (la - LAT0) / 0.003 * 130) });
  }
  throw new Error('URL inattendue ' + url);
};

(async () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'http://localhost/', pretendToBeVisual: true });
  const win = dom.window; win.fetch = fakeFetch; win.scrollTo = () => {}; win.DOMParser = dom.window.DOMParser;
  win.HTMLElement.prototype.scrollIntoView = () => {};
  const errors = []; win.addEventListener('error', e => errors.push(e.message));
  win.console.error = (...a) => errors.push(a.join(' '));
  const fakeMap = fakeLib.install(win);
  for (const f of ['dist/game.bundle.js']) win.eval(fs.readFileSync(path.join(root, f), 'utf8'));
  win.document.dispatchEvent(new win.Event('DOMContentLoaded'));
  const $ = s => win.document.querySelector(s);
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const assert = require('assert');

  // 1. Départ + durée, objectif libre
  $('#start-input').value = 'Bedous'; $('#start-input').dispatchEvent(new win.Event('input'));
  $('#days-select').value = '2';
  if (process.env.GOAL) {
    const radio = win.document.querySelector('input[name="objective-mode"][value="place"]'); radio.checked = true; radio.dispatchEvent(new win.Event('change'));
    $('#goal-input').value = 'crête'; $('#goal-input').dispatchEvent(new win.Event('input'));
    $('#shape-select').value = process.env.GOAL;
  }
  $('#prepare-routes').click();
  for (let i = 0; i < 100 && $('#prepare-routes').disabled; i++) await wait(100);
  console.log('statut :', $('#network-setup-status').textContent);
  const cards = win.document.querySelectorAll('.proposal');
  assert.ok(cards.length >= 1, 'au moins une proposition');
  assert.ok(!$('#start-game').disabled, 'bouton de départ actif (proposition présélectionnée)');
  console.log('propositions :', cards.length, '| appels WFS distincts :', [...new Set(calls.filter(c => c.includes('wfs')))].join(' ; '));
  assert.ok(/altitudes complète/.test($('#network-setup-status').textContent), 'altitudes enrichies');

  // 2. Partie
  $('#start-game').click();
  assert.ok(!$('#game-screen').classList.contains('hidden'), 'écran de jeu affiché');
  console.log('titre :', $('#game-title').textContent, '|', $('#game-subtitle').textContent);
  // 3. Carte (MapLibre simulé) : données envoyées, survol, contrôles. Le rendu réel est testé par tests/browser/smoke.py.
  const M = win.PasAPas.mapState;
  const tick = ms => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < 60 && !(M.ready && M.net); i++) await tick(25);
  assert.ok(M.ready && M.net, 'la carte est prête');
  const fm = fakeMap.map();
  assert.ok(fm.sources.network.data.features.length > 10, 'réseau BD TOPO envoyé à la source GeoJSON');
  assert.equal(fm.sources.plan.data.geometry.type, 'LineString');
  assert.ok(fm.layers.some(l => l.id === 'ign' || l.type === 'line'), 'couches de lignes ajoutées');
  assert.ok(win.document.querySelectorAll('.mk-wp').length >= 2 && win.document.querySelectorAll('.mk-current').length === 1, 'repères posés');
  const btn = win.document.querySelector('.choice-button.has-route');
  if (btn) {
    assert.ok(win.document.querySelectorAll('.mk-badge').length >= 1, 'numéros des options sur la carte');
    btn.dispatchEvent(new win.Event('pointerenter'));
    const hl = fm.sources.highlight.data;
    assert.equal(hl.geometry.type, 'LineString', 'tronçon de l’option survolée envoyé à la couche de surbrillance');
    assert.equal(hl.properties.color, btn.style.getPropertyValue('--opt-color'), 'couleur de l’option');
    assert.equal(win.document.querySelectorAll('.mk-badge.on').length, 1, 'badge mis en valeur');
    btn.dispatchEvent(new win.Event('pointerleave'));
    assert.equal(fm.sources.highlight.data.features.length, 0, 'surbrillance retirée');
    win.document.querySelector('#map-controls [data-map="in"]').click();
    win.document.querySelector('#map-controls [data-map="all"]').click();
    assert.ok(fakeMap.calls.some(c => c[0] === 'zoomIn') && fakeMap.calls.some(c => c[0] === 'fitBounds'), 'boutons de zoom et de cadrage');
    win.document.querySelector('#toggle-ign').click();
    assert.equal(fm.visibility.ign, 'none', 'fond IGN masquable');
    win.document.querySelector('#toggle-ign').click();
    console.log('carte (maquette) : données, survol, contrôles vérifiés');
  }

  let steps = 0, arrived = false;
  while (steps++ < 400) {
    const buttons = [...win.document.querySelectorAll('#choices button, .choice-card, [data-choice]')];
    const g = win.PasAPas.getGame();
    const ev = g.activeEvent;
    if (!ev || g.ended) break;
    if (ev.type === 'arrival') { arrived = true; break; }
    // choix : première option non désactivée
    const choice = ev.choices.find(c => !c.disabled) || ev.choices[0];
    win.PasAPas.performChoice(choice);
  }
  console.log('étapes jouées :', steps, '| arrivée :', arrived, '| km parcourus :', win.PasAPas.getGame().network.distanceKm.toFixed(1), '| jour', win.PasAPas.dayNumber());
  if (!arrived) console.log('fin de partie anticipée :', $('#gameover-modal')?.textContent.replace(/\s+/g, ' ').trim().slice(0, 160));
  assert.ok(arrived || win.PasAPas.getGame().ended, 'la partie atteint une fin');
  assert.ok(!arrived || win.PasAPas.getGame().network.visitedEdgeIds.length > 3, 'une partie terminée a parcouru des tronçons');
  await new Promise(r => setTimeout(r, 80));
  const walkedData = fakeMap.map().sources.walked.data;
  assert.ok(walkedData.geometry?.coordinates?.length > 0, `tronçons parcourus envoyés à la carte (${JSON.stringify(walkedData).slice(0, 80)})`);
  // 4. Relancer une partie : la carte doit être entièrement réinitialisée (régression : l'ancienne carte restait affichée)
  {
    const g1 = win.PasAPas.getGame();
    const oldNet = g1.network, fitsBefore = fakeMap.calls.filter(c => c[0] === 'fitBounds').length;
    win.confirm = () => true;
    $('#restart-top').click();
    assert.equal(win.document.querySelectorAll('.mk').length, 0, 'tous les repères sont retirés quand on quitte la partie');
    assert.equal(fakeMap.map().sources.network.data.features.length, 0, 'les sources sont vidées');
    // Autre itinéraire si possible, sinon le même : la partie doit de toute façon repartir de zéro.
    const cards = win.document.querySelectorAll('.proposal');
    if (cards.length > 1) cards[cards.length - 1].click();
    assert.ok(!$('#start-game').disabled, 'le départ est possible');
    $('#start-game').click();
    for (let i = 0; i < 60 && M.net !== win.PasAPas.getGame().network; i++) await tick(25);
    await tick(60);
    const g2 = win.PasAPas.getGame();
    assert.notEqual(g2.network, oldNet, 'nouvelle partie');
    assert.equal(M.net, g2.network, 'la carte est synchronisée avec la nouvelle partie');
    assert.equal(fakeMap.map().sources.walked.data.geometry.coordinates.length, 0, 'aucun tronçon parcouru de la partie précédente');
    assert.ok(fakeMap.map().sources.network.data.features.length > 10, 'réseau rechargé');
    assert.equal(win.document.querySelectorAll('.mk-wp').length, g2.network.waypoints.length, 'un repère par point de passage, sans doublon');
    assert.equal(win.document.querySelectorAll('.mk-current').length, 1, 'une seule position');
    assert.equal(M.current.join(), (n => [n.lon, n.lat].map(v => Math.round(v * 1e6) / 1e6).join())(win.TrailNetwork.node(g2.network.currentNodeId)), 'position = départ');
    assert.ok(fakeMap.calls.filter(c => c[0] === 'fitBounds').length > fitsBefore, 'la caméra est recadrée sur le nouvel itinéraire');
    assert.ok(win.document.querySelectorAll('.mk-badge').length >= 1, 'options du carrefour affichées');
    console.log('relance de partie : carte réinitialisée');
  }
  console.log('erreurs JS :', errors.length ? errors : 'aucune');
  process.exit(errors.length ? 1 : 0);
})().catch(e => { console.error('ÉCHEC', e); process.exit(1); });

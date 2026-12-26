/* Vérifie le démarrage réel du bundle et l'API publique exposée par index.js. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('./jsdom.cjs');
const fakeMapLibre = require('./fake-maplibre.cjs');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const bundlePath = path.join(root, 'dist/game.bundle.js');
assert.ok(fs.existsSync(bundlePath), 'le bundle Webpack doit être construit avant les tests');

const dom = new JSDOM(html, {
  runScripts: 'outside-only',
  url: 'http://localhost/',
  pretendToBeVisual: true
});
const { window } = dom;
window.scrollTo = () => {};
window.HTMLElement.prototype.scrollIntoView = () => {};
fakeMapLibre.install(window);

try {
  window.eval(fs.readFileSync(bundlePath, 'utf8'));
  assert.equal(window.PasAPasReady, true, 'le point d’entrée doit terminer son initialisation');
  assert.equal(window.document.body.dataset.startupReady, 'true');
  assert.ok(window.PasAPas, 'l’API publique doit être exposée');
  for (const method of ['getGame', 'startGame', 'performChoice', 'renderAll', 'planWalk', 'applyNetworkMap']) {
    assert.equal(typeof window.PasAPas[method], 'function', `API publique manquante : ${method}`);
  }
  assert.ok(window.PasAPas.mapState, 'l’état de carte reste accessible pour le diagnostic');
  assert.ok(Array.isArray(window.PasAPasData.events.events) && window.PasAPasData.events.events.length > 0);
  assert.ok(window.PasAPasData.gameContent.demoRoute.length > 0);
  assert.ok(window.PasAPasData.places.length > 0);
  assert.ok(window.TrailNetwork && typeof window.TrailNetwork.loadArea === 'function');
  assert.ok(window.PasEvents && typeof window.PasEvents.pick === 'function');
  assert.ok(window.maplibregl && typeof window.maplibregl.Map === 'function');
  console.log('✓ entrée Webpack : données, moteurs, MapLibre et API initialisés');
} finally {
  window.close();
}

/* Vérifications des fichiers JSON éditoriaux : cohérence interne et références. */
const assert = require('node:assert/strict');
const events = require('../data/events.json');
const content = require('../data/game-content.json');
const placesData = require('../data/places.json');
const runtimeData = require('../src/data/content.cjs');

assert.equal(events.schemaVersion, 1);
assert.ok(events.events.length >= 38);
assert.equal(new Set(events.events.map(event => event.id)).size, events.events.length);

assert.equal(content.schemaVersion, 1);
assert.ok(content.demoRoute.length >= 2);
assert.equal(new Set(content.demoRoute.map(node => node.id)).size, content.demoRoute.length);
assert.deepEqual(Object.keys(content.demoProfileDays).sort(), ['1', '2', '3']);
for (const [packId, pack] of Object.entries(content.packs)) {
  assert.ok(pack.name && pack.capacity > 0 && pack.maxWater >= pack.water && pack.maxKcal > 0, `pack invalide : ${packId}`);
}
assert.equal(new Set(content.baseItems.map(item => item.id)).size, content.baseItems.length);
for (const item of content.baseItems) {
  assert.ok(item.id && item.name && item.category, `objet incomplet : ${item.id}`);
  assert.ok(item.weight >= 0 && item.volume >= 0, `poids / volume invalide : ${item.id}`);
}
const routeIds = new Set(content.demoRoute.map(node => node.id));
for (const id of content.procedural.nodeIds) assert.ok(routeIds.has(id), `nœud procédural absent de la route : ${id}`);
for (const [scenario, entries] of Object.entries(content.procedural.hazards)) {
  assert.ok(Array.isArray(entries) && entries.length, `table de tirage vide : ${scenario}`);
  for (const entry of entries) {
    if (typeof entry === 'string') assert.ok(entry.length, `valeur vide : ${scenario}`);
    else assert.ok(entry.value !== undefined && entry.weight > 0, `entrée de tirage invalide : ${scenario}`);
  }
}

assert.equal(placesData.schemaVersion, 1);
assert.ok(Array.isArray(placesData.places) && placesData.places.length > 0);
assert.deepEqual(runtimeData.events, events);
assert.deepEqual(runtimeData.gameContent, content);
assert.deepEqual(runtimeData.places, placesData.places);
for (const place of placesData.places) {
  assert.ok(place.name && Number.isFinite(place.lon) && Number.isFinite(place.lat), `lieu invalide : ${place.name}`);
  assert.ok(place.lon >= -180 && place.lon <= 180 && place.lat >= -90 && place.lat <= 90, `coordonnées invalides : ${place.name}`);
}

console.log(`✓ ${events.events.length} événements, ${content.baseItems.length} objets, ${content.demoRoute.length} points de démo et ${placesData.places.length} lieux de secours vérifiés.`);

/* Ponts en ville : raccordés au réseau et toujours proposés. Lancer après le build : node tests/bridges.cjs */
const fs = require('fs'), path = require('path'), assert = require('assert');
const { JSDOM } = require('./jsdom.cjs');
const fakeLib = require('./fake-maplibre.cjs');
const root = path.join(__dirname, '..');
const w = new JSDOM(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), { runScripts: 'outside-only', url: 'http://localhost/', pretendToBeVisual: true }).window;
w.fetch = async () => { throw new Error('offline'); };
fakeLib.install(w);
w.eval(fs.readFileSync(path.join(root, 'dist/game.bundle.js'), 'utf8'));
w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
const at = (x, y, z = 100) => [-0.6 + x / (111320 * Math.cos(43 * Math.PI / 180)), 43 + y / 110574, z];
let uid = 0;
const feat = (a, b, level = '0') => ({ id: 'B' + (++uid), properties: { CLEABS: 'TR' + String(uid).padStart(6, '0'), NATURE: 'Route à 1 chaussée', POSITION_PAR_RAPPORT_AU_SOL: level }, geometry: { type: 'LineString', coordinates: [at(...a), at(...b)] } });
const N = w.TrailNetwork;
const id = (x, y) => N.nearestNode(...at(x, y).slice(0, 2), { maxDistance: 5 }).node.id;

// Quai est-ouest, pont vers le nord au milieu.
N.buildFromFeatures([feat([-900, 0], [0, 0]), feat([0, 0], [900, 0]), feat([0, 0], [0, 150], '1'), feat([0, 150], [0, 900])]);
assert.ok(N.shortestPath(id(-900, 0), id(0, 900))?.edgeIds.length, 'le pont doit être relié aux deux rives');
const quay = N.allEdges().find(e => e.from === id(-900, 0) || e.to === id(-900, 0));
assert.equal(N.decisionInfo(id(0, 0), quay.id, 0).reason, 'pont');

// Passage supérieur : mêmes coordonnées, mais 8 m d'écart en altitude : pas de raccord.
N.buildFromFeatures([feat([-100, 0], [0, 0]), feat([0, 0, 108], [0, 100, 108], '1')]);
assert.equal(N.shortestPath(id(-100, 0), id(0, 100))?.edgeIds?.length || 0, 0);
console.log('Ponts : OK');

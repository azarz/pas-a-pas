/* Chaque choix de chaque événement contextuel est joué dans le jeu (jsdom + MapLibre simulé) : aucune erreur,
   jauges dans les bornes, temps écoulé, journal, événement suivant ; effets précis vérifiés pour les événements-clés.
   Lancer : NODE_PATH=/tmp/jsd/node_modules node tests/context-events.cjs */
const fs = require('fs'), path = require('path'), assert = require('assert');
const { JSDOM } = require('./jsdom.cjs');
const fakeLib = require('./fake-maplibre.cjs');
const root = path.join(__dirname, '..');
const LON0 = -0.60, LAT0 = 43.00;
const P = { A: [0, 0], B: [1, 0], C: [2, 0], D: [2, 1], E: [1, 1], F: [0, 1] };
const xy = n => [LON0 + P[n][0] * 0.004, LAT0 + P[n][1] * 0.003];
let uid = 0;
const feat = (a, b) => ({ type: 'Feature', id: 'E' + (++uid), properties: { cleabs: 'TR' + String(uid).padStart(6, '0'), nature: 'Sentier', position_par_rapport_au_sol: '0' }, geometry: { type: 'LineString', coordinates: [xy(a), xy(b)] } });

function boot() {
  const dom = new JSDOM(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), { runScripts: 'outside-only', url: 'http://localhost/', pretendToBeVisual: true });
  const w = dom.window; w.scrollTo = () => {}; w.fetch = async () => { throw new Error('offline'); };
  const errors = []; w.addEventListener('error', e => errors.push(e.message));
  fakeLib.install(w);
  for (const f of ['dist/game.bundle.js']) w.eval(fs.readFileSync(path.join(root, f), 'utf8'));
  w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
  w.document.querySelector('#scenario-seed').value = 'ctx-events';
  const N = w.TrailNetwork;
  N.buildFromFeatures([['A', 'B'], ['B', 'C'], ['C', 'D'], ['D', 'E'], ['E', 'F'], ['B', 'E']].map(([a, b]) => feat(a, b)));
  const id = n => N.nearestNode(...xy(n), { maxDistance: 30, component: N.getGraph().mainComponent }).node.id;
  const route = ['A', 'B', 'C', 'D', 'E', 'F'];
  const nodeIds = route.map(id);
  const edgeIds = route.slice(1).map((n, i) => N.allEdges().find(e => (e.from === id(route[i]) && e.to === id(n)) || (e.to === id(route[i]) && e.from === id(n))).id);
  const p = { nodeIds, edgeIds, distance: edgeIds.reduce((s, e) => s + N.edge(e).distance, 0), cost: 0 };
  const S = w.PasAPas.setup;
  S.start = { name: 'A', snap: 0, kind: 'ville' }; S.goal = null; S.params = { days: 1, pace: 'normal', season: 'summer', shape: 'oneway' };
  S.selected = { title: 'Plan', path: p, stats: N.getRouteStats(p), viaNodeId: id('D'), farNodeId: id('F'), kind: 'oneway' };
  return { w, N, errors, restart(kind, season = 'summer') {
    w.document.querySelector('#season-select').value = season;
    w.PasAPas.startGame();
    N.terrainContext = () => ({ kind, altitude: kind === 'mountain' ? 1400 : 300 });
    // Le point de départ est un point d'étape habité (toujours « ville ») : on place le joueur sur un carrefour ordinaire.
    const g = w.PasAPas.getGame(); g.network.currentNodeId = id('B');
    return g;
  } };
}

const env = boot();
const A = env.w.PasAPas;
let ok = 0, choicesPlayed = 0;
const t = (name, fn) => { try { fn(); ok++; console.log('  ✓', name); } catch (e) { console.error('  ✗', name, '\n    ', e.message); process.exitCode = 1; } };
const VITALS = ['global', 'medium', 'short', 'satiety', 'hydration', 'mental', 'urine', 'stool', 'heat', 'cold'];
const E = env.w.PasEvents;

console.log('Tous les choix de tous les événements');
const failures = [];
for (const entry of E.CATALOG) for (const kind of entry.contexts) for (const trigger of entry.triggers) {
  const seasonFor = entry.id === 'm-snow' ? 'winter' : 'summer';
  let n = 0;
  for (;;) {
    const g = env.restart(kind, seasonFor);
    g.global = 70; g.satiety = 50; g.urine = 50; g.stool = 40;
    const event = A.makeContextEvent(trigger, entry.id);
    if (n >= event.choices.length) break;
    const choice = { ...event.choices[n], risk: 0 };
    g.activeEvent = event;
    const journalBefore = g.journal.length, minutesBefore = g.elapsedMinutes;
    try {
      A.performChoice(choice);
      const after = A.getGame();
      for (const v of VITALS) assert.ok(Number.isFinite(after[v]) && after[v] >= 0 && after[v] <= 100, `${v} = ${after[v]}`);
      assert.ok(!after.ended, 'la partie ne doit pas se terminer');
      assert.ok(after.elapsedMinutes >= minutesBefore, 'le temps ne recule pas');
      assert.ok(after.journal.length > journalBefore, 'une entrée de journal est ajoutée');
      assert.ok(after.activeEvent && ['junction', 'hourly', 'endofday', 'arrival'].includes(after.activeEvent.type), `événement suivant : ${after.activeEvent?.type}`);
      choicesPlayed++;
    } catch (error) { failures.push(`${entry.id}/${kind}/${trigger}/choix ${n + 1} (${choice.label}) : ${error.message}`); }
    n++;
  }
}
t(`${choicesPlayed} choix joués sans erreur`, () => assert.equal(failures.length, 0, '\n      ' + failures.join('\n      ')));
t('aucune erreur JS levée par la page', () => assert.deepEqual(env.errors, []));

console.log('Effets précis');
const play = (kind, id, index, setup = () => {}, trigger = 'encounter', season = 'summer') => {
  const g = env.restart(kind, season); setup(g);
  const ev = A.makeContextEvent(trigger, id); g.activeEvent = ev;
  A.performChoice({ ...ev.choices[index], risk: 0 });
  return A.getGame();
};
const water = g => g.inventory.find(i => i.type === 'water');
t('boulangerie : manger sur place rassasie', () => { let before; const g = play('city', 'c-bakery', 0, x => { x.satiety = 40; before = x.satiety; }); assert.ok(g.satiety > before + 12, `${before} → ${g.satiety}`); });
t('boulangerie : provisions ajoutées au sac', () => { let before; const g = play('city', 'c-bakery', 1, x => { before = x.inventory.length; }); assert.equal(g.inventory.length, before + 1); assert.equal(g.inventory.at(-1).type, 'food'); assert.equal(g.inventory.at(-1).qty, 2); });
t('fontaine : les gourdes sont remplies', () => { let before; const g = play('city', 'c-fountain', 0, x => { water(x).qty = 100; before = 100; }); assert.ok(water(g).qty > before + 800, `${water(g).qty}`); });
t('fontaine : boire sur place hydrate sans toucher aux gourdes', () => { let q, h; const g = play('city', 'c-fountain', 1, x => { q = water(x).qty; h = x.hydration = 40; }); assert.equal(water(g).qty, q); assert.ok(g.hydration > h + 10); });
t('toilettes publiques : les besoins sont soulagés', () => { const g = play('city', 'c-toilets', 0, x => { x.urine = 70; x.stool = 60; }); assert.ok(g.urine <= 12 && g.stool <= 12, `${g.urine} / ${g.stool}`); });
t('terrasse : l’endurance à moyen terme remonte et la fatigue mentale baisse', () => { let m, f; const g = play('city', 'c-cafe', 0, x => { x.medium = 10; x.mental = 60; m = 10; f = 60; }); assert.ok(g.medium > m + 5 && g.mental < f - 4, `${g.medium} ${g.mental}`); });
t('ferme : provisions et gourdes', () => { const g1 = play('plain', 'p-farmstand', 1, undefined); assert.ok(g1.inventory.some(i => i.name === 'Provisions de la ferme')); let q; const g2 = play('plain', 'p-farmstand', 2, x => { water(x).qty = 200; q = 200; }); assert.ok(water(g2).qty > q + 700); });
t('torrent : traverser les pieds dans l’eau refroidit', () => { const g = play('mountain', 'm-stream', 1, x => { x.cold = 5; }); assert.ok(g.cold > 8, `${g.cold}`); });
t('orage : s’abriter rafraîchit et refroidit un peu', () => { const g = play('mountain', 'm-storm', 1, x => { x.heat = 60; x.cold = 5; }, 'hourly'); assert.ok(g.heat < 60 && g.cold > 5); assert.ok(g.weather.rain, 'le temps devient pluvieux'); });
t('cabane : se reposer réchauffe et récupère', () => { const g = play('mountain', 'm-cabin', 0, x => { x.cold = 50; x.medium = 10; }); assert.ok(g.cold < 45 && g.medium > 15, `${g.cold} ${g.medium}`); });
t('pause contemplative en plaine : le moral remonte', () => { const g = play('plain', 'p-monotony', 2, x => { x.mental = 60; }, 'hourly'); assert.ok(g.mental < 60, `${g.mental}`); });
t('chien de ferme : l’appel peut obtenir de l’eau (résultat aléatoire cohérent)', () => { const g = play('plain', 'p-dog', 2, x => { x.hydration = 40; }); assert.ok(g.hydration >= 38); });

console.log('Fin de journée selon le contexte');
t('en ville : une chambre est proposée', () => {
  const g = env.restart('city'); g.elapsedMinutes = 14 * 60 + 30;
  const ev = A.makeEndOfDayEvent();
  assert.ok(ev.choices.some(c => c.action === 'inn')); assert.ok(/ville/.test(ev.title));
});
t('en montagne et en plaine : pas de chambre', () => {
  for (const kind of ['mountain', 'plain']) { env.restart(kind); const ev = A.makeEndOfDayEvent(); assert.ok(!ev.choices.some(c => c.action === 'inn'), kind); }
});
t('prendre une chambre : nuit réparatrice, repas, eau', () => {
  const g = env.restart('city'); g.global = 25; g.satiety = 30; g.mental = 70; g.elapsedMinutes = 14 * 60 + 30; water(g).qty = 100;
  const ev = A.makeEndOfDayEvent(); g.activeEvent = ev;
  A.performChoice(ev.choices.find(c => c.action === 'inn'));
  const after = A.getGame();
  assert.ok(after.global > 60 && after.mental < 50 && water(after).qty > 1000, `${after.global} ${after.mental} ${water(after).qty}`);
  assert.ok(after.elapsedMinutes > 15 * 60, 'la nuit est passée');
});

console.log('Rencontres en chemin');
t('la fréquence dépend du contexte (plus de rencontres en ville)', () => {
  const rate = kind => { const g = env.restart(kind); let n = 0; for (let i = 0; i < 1500; i++) { g.lastEventMinute = -999; g.hourEventQueued = false; if (A.maybeEncounterEvent(30)) n++; } return n / 1500; };
  const city = rate('city'), mountain = rate('mountain'), plain = rate('plain');
  assert.ok(city > mountain && city > plain, `ville ${city.toFixed(2)} / montagne ${mountain.toFixed(2)} / plaine ${plain.toFixed(2)}`);
  assert.ok(city > 0.2 && city < 0.42 && mountain > 0.1 && mountain < 0.3, 'ordres de grandeur');
});
t('délai minimal entre deux événements', () => { const g = env.restart('city'); g.lastEventMinute = g.elapsedMinutes - 5; for (let i = 0; i < 300; i++) assert.equal(A.maybeEncounterEvent(60), null); });
t('pas de rencontre pendant qu’un événement horaire est en attente ni la nuit', () => {
  const g = env.restart('city'); g.lastEventMinute = -999; g.hourEventQueued = true; for (let i = 0; i < 200; i++) assert.equal(A.maybeEncounterEvent(60), null);
  g.hourEventQueued = false; g.elapsedMinutes = 15 * 60; for (let i = 0; i < 200; i++) assert.equal(A.maybeEncounterEvent(60), null);
});
t('une rencontre arrive bien dans le déroulé d’une partie', () => {
  const g = env.restart('city'); g.lastEventMinute = -999;
  let found = null;
  for (let i = 0; i < 200 && !found; i++) { g.lastEventMinute = -999; found = A.maybeEncounterEvent(45); }
  assert.ok(found && found.type === 'hourly' && /EN CHEMIN/.test(found.kicker) && found.terrain === 'city');
});
console.log(`\n${ok} vérification(s) réussie(s) · ${choicesPlayed} choix joués`);

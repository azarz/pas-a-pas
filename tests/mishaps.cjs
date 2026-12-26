/* Incidents et game over : le risque d'une option est une probabilité d'INCIDENT dont la gravité dépend de l'état du joueur.
   Lancer : NODE_PATH=/tmp/jsd/node_modules node tests/mishaps.cjs */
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
  w.document.querySelector('#scenario-seed').value = 'mishaps';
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
  return { w, errors, fresh() { w.PasAPas.startGame(); const g = w.PasAPas.getGame(); g.lastEventMinute = 1e9; return g; } };
}
const env = boot(); const A = env.w.PasAPas;
let ok = 0;
const t = (name, fn) => { try { fn(); ok++; console.log('  ✓', name); } catch (e) { console.error('  ✗', name, '\n    ', e.message); process.exitCode = 1; } };
const setState = (g, s) => Object.assign(g, s);
const FIT = { global: 90, medium: 50, short: 30, satiety: 70, hydration: 75, mental: 20, heat: 15, cold: 5, injury: 0 };
const TIRED = { global: 36, medium: 10, short: 6, satiety: 45, hydration: 40, mental: 62, heat: 30, cold: 10, injury: 0 };
const BROKEN = { global: 8, medium: 1, short: 1, satiety: 15, hydration: 8, mental: 92, heat: 60, cold: 30, injury: 0 };
const trials = (g, state, risk, n = 4000) => { const out = { none: 0, stumble: 0, injury: 0, gameover: 0 }; for (let i = 0; i < n; i++) { setState(g, { ...state, ended: false }); const r = A.rollMishap({ risk }); if (r === 'gameover') { out.gameover++; g.ended = false; } else if (!r) out.none++; else out[r.tier]++; } return out; };

console.log('Joueur en forme : jamais de game over');
{
  const g = env.fresh(); setState(g, FIT);
  t('fragilité très faible', () => assert.ok(A.vulnerability() < 0.05, A.vulnerability()));
  const out = trials(g, FIT, 0.9);
  t(`4 000 incidents à risque 90 % : ${out.stumble} faux pas, ${out.injury} blessures, ${out.gameover} game over`, () => { assert.equal(out.gameover, 0); assert.equal(out.injury, 0); assert.ok(out.stumble > 1700 && out.stumble < 2300, `${out.stumble}`); });
  t('un risque annoncé de 12 % donne ~7 % d’incident en forme (0,55 ×)', () => assert.ok(Math.abs(A.mishapChance({ risk: 0.12 }) - 0.12 * 0.55) < 0.01));
  t('un faux pas coûte un peu de temps et d’énergie, sans blessure', () => {
    setState(g, FIT); const t0 = g.elapsedMinutes, s0 = g.short; const text = A.applyMishap({ tier: 'stumble' });
    assert.ok(g.elapsedMinutes - t0 >= 6 && g.short < s0 && g.injury === 0 && /faux pas/i.test(text));
  });
}

console.log('Joueur fatigué : blessures, puis chute grave si on insiste');
{
  const g = env.fresh(); setState(g, TIRED);
  const v = A.vulnerability();
  t('fragilité intermédiaire → blessure', () => { assert.ok(v >= 0.22 && v < 0.62, v); assert.equal(A.mishapTier(), 'injury'); });
  const out = trials(g, TIRED, 0.4);
  t(`un incident est une blessure, jamais un game over (${out.injury} blessures)`, () => { assert.equal(out.gameover, 0); assert.ok(out.injury > 500); assert.equal(out.stumble, 0); });
  t('les blessures s’accumulent et pèsent sur la fragilité', () => {
    setState(g, TIRED); const v0 = A.vulnerability();
    A.applyMishap({ tier: 'injury' }); assert.equal(g.injury, 1);
    A.applyMishap({ tier: 'injury' }); assert.equal(g.injury, 2);
    A.applyMishap({ tier: 'injury' }); assert.equal(g.injury, 3);
    A.applyMishap({ tier: 'injury' }); assert.equal(g.injury, 3, 'plafonné');
    assert.ok(A.vulnerability() > v0 + 0.3);
  });
  t('blessé grave, un nouvel incident est fatal avec un message dédié', () => {
    setState(g, { ...FIT, injury: 3 }); assert.equal(A.mishapTier(), 'fatal');
    let n = 0; while (!g.ended && n++ < 200) A.rollMishap({ risk: 0.9 });
    assert.ok(g.ended); assert.equal(env.w.document.querySelector('#gameover-title').textContent, 'Chute sur un corps déjà blessé');
  });
}

console.log('Joueur à bout : chute grave');
{
  const g = env.fresh(); setState(g, BROKEN);
  t('fragilité maximale → incident fatal', () => { assert.ok(A.vulnerability() >= 0.62, A.vulnerability()); assert.equal(A.mishapTier(), 'fatal'); });
  t('un incident met fin à la randonnée', () => { let n = 0; while (!g.ended && n++ < 200) A.rollMishap({ risk: 0.5 }); assert.ok(g.ended); assert.equal(env.w.document.querySelector('#gameover-title').textContent, 'Chute sur terrain difficile'); });
}

console.log('Probabilités et avertissements');
{
  const g = env.fresh();
  t('la probabilité croît avec la fragilité', () => {
    setState(g, FIT); const a = A.mishapChance({ risk: 0.1 }); setState(g, TIRED); const b = A.mishapChance({ risk: 0.1 }); setState(g, BROKEN); const c = A.mishapChance({ risk: 0.1 });
    assert.ok(a < b && b < c, `${a} ${b} ${c}`);
  });
  t('aucun avertissement pour un risque négligeable', () => { setState(g, FIT); assert.equal(A.riskPreview({ risk: 0.02 }), null); assert.equal(A.riskPreview({}), null); });
  t('avertissement gradué selon l’état', () => {
    setState(g, FIT); assert.equal(A.riskPreview({ risk: 0.2 }).tier, 'stumble');
    setState(g, TIRED); assert.equal(A.riskPreview({ risk: 0.2 }).tier, 'injury');
    setState(g, BROKEN); const p = A.riskPreview({ risk: 0.2 }); assert.equal(p.tier, 'fatal'); assert.ok(/⚠ chute grave/.test(p.text));
  });
  t('le risque est affiché sur l’option dans l’interface', () => {
    setState(g, TIRED); const ev = A.makeContextEvent('hourly', 'm-storm'); g.activeEvent = ev; A.renderAll();
    const risks = [...env.w.document.querySelectorAll('.choice-risk')].map(e => e.textContent);
    assert.ok(risks.some(r => /blessure possible/.test(r)), risks.join(' | '));
    setState(g, BROKEN); A.renderAll(); assert.ok([...env.w.document.querySelectorAll('.choice-risk')].some(e => /chute grave/.test(e.textContent)));
  });
}

console.log('Blessure : effets et guérison');
{
  const g = env.fresh();
  const lossFor = injury => { setState(g, { ...FIT, injury }); const before = g.global; A.advanceTime(60, 20, 'walk'); return before - g.global; };
  t('une blessure augmente le coût de l’effort', () => assert.ok(lossFor(2) > lossFor(0) * 1.08, `${lossFor(0)} → ${lossFor(2)}`));
  t('une blessure fait monter la fatigue mentale', () => { setState(g, { ...FIT, injury: 0 }); const m0 = g.mental; A.advanceTime(60, 0, 'rest'); const a = g.mental - m0; setState(g, { ...FIT, injury: 3 }); const m1 = g.mental; A.advanceTime(60, 0, 'rest'); assert.ok(g.mental - m1 > a + 1); });
  t('une nuit de sommeil soigne un niveau de blessure', () => { setState(g, { ...FIT, injury: 2 }); A.sleepNight(true); assert.equal(g.injury, 1); A.sleepNight(true); assert.equal(g.injury, 0); A.sleepNight(true); assert.equal(g.injury, 0); });
  t('la pastille de blessure apparaît et disparaît', () => {
    setState(g, { ...FIT, injury: 0 }); A.renderAll(); const chip = env.w.document.querySelector('#injury-chip'); assert.ok(chip.classList.contains('hidden'));
    setState(g, { injury: 2 }); A.renderAll(); assert.ok(!chip.classList.contains('hidden') && /sérieuse/i.test(chip.textContent));
  });
}

console.log('Dans le jeu');
{
  t('une option risquée choisie en forme ne termine jamais la partie (300 parties)', () => {
    let ended = 0, hurt = 0, stumbled = 0;
    for (let i = 0; i < 300; i++) {
      env.w.document.querySelector('#scenario-seed').value = `m${i}`;
      const g = env.fresh(); setState(g, FIT);
      const ev = A.makeContextEvent('hourly', 'm-storm'); g.activeEvent = ev;
      const risky = ev.choices.find(c => c.risk >= 0.2);       // « continuer vers la crête sans attendre » : risque 20 %
      A.performChoice({ ...risky, risk: 0.9 });
      const after = A.getGame(); if (after.ended) ended++; if (after.injury) hurt++; if (after.journal.some(j => /Faux pas/.test(JSON.stringify(j)))) stumbled++;
    }
    assert.equal(ended, 0, `${ended} game over`); assert.equal(hurt, 0, 'pas de blessure en pleine forme');
    assert.ok(stumbled > 80 && stumbled < 220, `${stumbled} faux pas`);
  });
  t('le texte de l’incident est montré au joueur et au journal', () => {
    let found = null;
    for (let i = 0; i < 60 && !found; i++) {
      env.w.document.querySelector('#scenario-seed').value = `j${i}`;
      const g = env.fresh(); setState(g, FIT); const ev = A.makeContextEvent('hourly', 'm-storm'); g.activeEvent = ev;
      A.performChoice({ ...ev.choices[2], risk: 0.9 });
      found = A.getGame().journal.find(j => /Faux pas/.test(JSON.stringify(j)));
    }
    assert.ok(found);
  });
  t('aucune erreur JS', () => assert.deepEqual(env.errors, []));
}
console.log(`\n${ok} vérification(s) réussie(s)`);

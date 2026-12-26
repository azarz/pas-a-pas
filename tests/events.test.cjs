/* Catalogue d'événements contextuels : structure, isolation par contexte, conditions, variété (aucun navigateur requis).
   Lancer : node tests/events.test.cjs */
const assert = require('node:assert/strict');

(async () => {
  const { PasEvents: E } = await import('../src/game/event-catalog.mjs');
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log('  ✓', name); } catch (e) { console.error('  ✗', name, '\n   ', e.message); process.exitCode = 1; } };

const LEGACY = new Set(['fill_water', 'drink', 'eat_meal', 'eat_hot', 'wear_rain', 'rain_walk', 'shelter', 'wind_shelter', 'hot_walk', 'slow_walk', 'wind_walk', 'wind_force', 'shade_drink', 'rest', 'eat', 'orient', 'scenic_pause', 'shepherd_chat', 'observe_animals', 'pass_animals', 'pass_hikers', 'approach_animals', 'talk_hikers', 'ask_water', 'leave_found', 'take_found', 'check_gear']);
const GAUGES = new Set(['global', 'medium', 'short', 'satiety', 'hydration', 'mental', 'urine', 'stool', 'heat', 'cold']);
const FX_KEYS = new Set(['add', 'set', 'relieve', 'sip', 'drink', 'fill', 'eat', 'give', 'style']);

function lcg(seed) { let s = seed >>> 0; return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296; }
function ctxFor(kind, trigger, over = {}) {
  return {
    kind, trigger, season: 'summer', hour: 11, night: false, day: 1, weather: { rain: false, wind: 1, heat: 3, cold: 0, label: 'Ciel dégagé' },
    waterMl: 1500, foodCount: 4, packWeight: 10, altitude: kind === 'mountain' ? 1400 : 300, exposure: 'mixed', forest: false, km: 8, recent: [],
    g: { global: 80, medium: 40, short: 25, satiety: 70, hydration: 70, mental: 25, urine: 20, stool: 15, heat: 20, cold: 5 },
    rng: lcg(7), ...over, g: { global: 80, medium: 40, short: 25, satiety: 70, hydration: 70, mental: 25, urine: 20, stool: 15, heat: 20, cold: 5, ...(over.g || {}) }
  };
}
function randomCtx(rng, kind, trigger) {
  const seasons = ['spring', 'summer', 'autumn', 'winter'];
  const hour = 7 + rng() * 14;
  return ctxFor(kind, trigger, {
    season: seasons[Math.floor(rng() * 4)], hour, night: hour > 20.5, weather: { rain: rng() < 0.25, wind: Math.floor(rng() * 4), heat: Math.floor(rng() * 6), cold: Math.floor(rng() * 6) },
    altitude: kind === 'mountain' ? 500 + rng() * 2000 : kind === 'plain' ? 100 + rng() * 300 : 200 + rng() * 400, forest: rng() < 0.4, km: rng() * 25, waterMl: rng() * 2500, packWeight: 7 + rng() * 9,
    g: { global: 20 + rng() * 80, medium: rng() * 60, satiety: 10 + rng() * 90, hydration: 10 + rng() * 90, mental: rng() * 90, urine: rng() * 80, stool: rng() * 80, heat: rng() * 80, cold: rng() * 60 }, rng
  });
}

console.log('Structure');
test('identifiants uniques et nombre d’événements', () => {
  const ids = E.CATALOG.map(e => e.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.length >= 38, `${ids.length} événements`);
});
test('chaque événement se construit pour chacun de ses contextes et déclencheurs', () => {
  for (const entry of E.CATALOG) for (const kind of entry.contexts) for (const trigger of entry.triggers) {
    const ev = entry.build(ctxFor(kind, trigger));
    assert.ok(ev.tag && ev.title && ev.description, `${entry.id}/${kind} : textes`);
    assert.ok(Array.isArray(ev.choices) && ev.choices.length >= 3 && ev.choices.length <= 4, `${entry.id}/${kind} : 3 à 4 choix`);
    for (const c of ev.choices) {
      assert.ok(c.label && c.detail && c.meta, `${entry.id} : libellés d’un choix`);
      assert.ok(Number.isFinite(c.minutes) && c.minutes >= 0 && Number.isFinite(c.effort) && c.effort >= 0, `${entry.id} : durée et effort`);
      if (c.action === 'event_effect') {
        assert.ok(c.fx && typeof c.fx === 'object', `${entry.id} : fx`);
        for (const key of Object.keys(c.fx)) assert.ok(FX_KEYS.has(key), `${entry.id} : clé fx inconnue ${key}`);
        for (const g of Object.keys(c.fx.add || {})) assert.ok(GAUGES.has(g), `${entry.id} : jauge inconnue ${g}`);
        for (const g of Object.keys(c.roll?.fx?.add || {})) assert.ok(GAUGES.has(g), `${entry.id} : jauge inconnue (roll) ${g}`);
        for (const g of Object.keys(c.roll?.elseFx?.add || {})) assert.ok(GAUGES.has(g), `${entry.id} : jauge inconnue (elseFx) ${g}`);
        assert.ok(c.feedback || c.roll, `${entry.id} : retour d’expérience`);
      } else assert.ok(LEGACY.has(c.action), `${entry.id} : action inconnue ${c.action}`);
      if (c.risk) assert.ok(c.risk > 0 && c.risk < 0.5 && c.dangerous, `${entry.id} : risque cohérent`);
      if (c.walk !== undefined) assert.ok(c.walk > 0 && c.walk <= 1.5 && c.minutes > 0, `${entry.id} : vitesse de marche cohérente (${c.walk})`);
    }
  }
});

test('des choix qui poursuivent la marche déplacent le joueur (vitesse déclarée)', () => {
  let walkers = 0;
  for (const entry of E.CATALOG) for (const kind of entry.contexts) for (const c of entry.build(ctxFor(kind, entry.triggers[0])).choices) if (c.walk > 0) walkers++;
  assert.ok(walkers >= 25, `${walkers} choix de marche`);
  const people = E.byId.people.build(ctxFor('mountain', 'hourly')).choices.find(c => c.action === 'pass_hikers');
  assert.ok(people && people.minutes >= 30, 'les actions historiques de marche gardent leur durée');
});

console.log('Contextes');
for (const kind of ['mountain', 'city', 'plain']) {
  test(`${kind} : variété — au moins 12 événements différents, hourly et encounter`, () => {
    const seen = new Set(), rng = lcg(11);
    for (const trigger of ['hourly', 'encounter']) {
      const here = new Set();
      for (let i = 0; i < 4000; i++) { const p = E.pick(randomCtx(rng, kind, trigger)); if (p) { seen.add(p.id); here.add(p.id); } }
      assert.ok(here.size >= 6, `${trigger} : seulement ${here.size} événements`);
    }
    assert.ok(seen.size >= 12, `${seen.size} événements : ${[...seen].join(', ')}`);
  });
}
test('isolation : jamais d’événement d’un autre contexte', () => {
  const rng = lcg(5);
  for (const kind of ['mountain', 'city', 'plain']) for (let i = 0; i < 3000; i++) {
    const p = E.pick(randomCtx(rng, kind, i % 2 ? 'hourly' : 'encounter'));
    if (p) assert.ok(E.byId[p.id].contexts.includes(kind), `${p.id} tiré en ${kind}`);
  }
});
test('les événements propres à un contexte n’apparaissent pas ailleurs', () => {
  const where = id => E.byId[id].contexts.join();
  assert.equal(where('c-bakery'), 'city'); assert.equal(where('m-stream'), 'mountain'); assert.equal(where('p-dog'), 'plain');
});
test('textes adaptés : même événement, formulation selon le contexte', () => {
  const t = k => E.byId.rain.build(ctxFor(k, 'hourly')).title;
  assert.equal(new Set([t('mountain'), t('city'), t('plain')]).size, 3);
});

console.log('Conditions');
const w = (id, kind, trigger, over) => E.byId[id].weight(ctxFor(kind, trigger, over));
test('commerces fermés la nuit, ouverts le jour', () => {
  assert.equal(w('c-bakery', 'city', 'encounter', { hour: 23, night: true }), 0);
  assert.ok(w('c-bakery', 'city', 'encounter', { hour: 9 }) > 0);
});
test('la faim rend la boulangerie plus probable', () => assert.ok(w('c-bakery', 'city', 'encounter', { g: { satiety: 30 } }) > w('c-bakery', 'city', 'encounter', { g: { satiety: 90 } })));
test('les besoins naturels rendent les toilettes publiques plus probables', () => assert.ok(w('c-toilets', 'city', 'encounter', { g: { urine: 60 } }) > 5 * w('c-toilets', 'city', 'encounter', { g: { urine: 10, stool: 10 } })));
test('la fontaine est plus probable quand les gourdes sont presque vides', () => assert.ok(w('c-fountain', 'city', 'encounter', { waterMl: 200 }) > w('c-fountain', 'city', 'encounter', { waterMl: 2000 })));
test('orage : l’été l’après-midi seulement', () => {
  assert.ok(w('m-storm', 'mountain', 'hourly', { season: 'summer', hour: 15 }) > 0);
  assert.equal(w('m-storm', 'mountain', 'hourly', { season: 'winter', hour: 15 }), 0);
  assert.equal(w('m-storm', 'mountain', 'hourly', { season: 'summer', hour: 9 }), 0);
});
test('neige : l’hiver et en altitude seulement', () => {
  assert.ok(w('m-snow', 'mountain', 'encounter', { season: 'winter', altitude: 1200 }) > 0);
  assert.equal(w('m-snow', 'mountain', 'encounter', { season: 'summer', altitude: 1200 }), 0);
  assert.equal(w('m-snow', 'mountain', 'encounter', { season: 'winter', altitude: 300 }), 0);
});
test('chasse : automne et hiver, de jour', () => {
  assert.ok(w('x-hunters', 'plain', 'encounter', { season: 'autumn', hour: 10 }) > 0);
  assert.equal(w('x-hunters', 'plain', 'encounter', { season: 'summer', hour: 10 }), 0);
  assert.equal(w('x-hunters', 'plain', 'encounter', { season: 'autumn', hour: 21, night: true }), 0);
});
test('étal à la ferme : pas l’hiver', () => assert.equal(w('p-farmstand', 'plain', 'encounter', { season: 'winter' }), 0));
test('la pluie ne tombe que quand il pleut', () => { assert.equal(w('rain', 'city', 'hourly', {}), 0); assert.ok(w('rain', 'city', 'hourly', { weather: { rain: true } }) > 0); });
test('la boue est plus probable sous la pluie', () => assert.ok(w('p-mud', 'plain', 'hourly', { weather: { rain: true } }) > w('p-mud', 'plain', 'hourly', { season: 'summer' }) * 5));

console.log('Tirage');
test('pas de répétition immédiate quand d’autres événements sont possibles', () => {
  const rng2 = lcg(4); const rec = []; const seen = new Set(); let repeats = 0;
  for (let i = 0; i < 300; i++) { const p = E.pick({ ...randomCtx(rng2, 'city', 'encounter'), recent: [...rec], rng: rng2 }); if (!p) continue; if (rec.slice(-3).includes(p.id)) repeats++; seen.add(p.id); rec.push(p.id); if (rec.length > 5) rec.shift(); }
  assert.ok(seen.size >= 8, `${seen.size} distincts`); assert.equal(repeats, 0, `${repeats} répétitions rapprochées`);
});
test('déterminisme : même graine, même suite', () => {
  const run = () => { const rng = lcg(99); return Array.from({ length: 30 }, () => E.pick(randomCtx(rng, 'mountain', 'hourly'))?.id).join(','); };
  assert.equal(run(), run());
});
console.log(`\n${passed} test(s) réussi(s)`);

})().catch(error => { console.error(error); process.exitCode = 1; });

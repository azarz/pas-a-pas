/* Statistiques d'équilibrage : des robots jouent en série (jsdom + bundle).
   npm run stats -- [--games 30] [--places "Bedous,Laruns"] [--days 1,3] [--shapes loop,oneway] [--season summer] [--synthetic]
   Les réponses IGN sont gardées dans .stats-cache/ : mêmes données et mêmes graines d'une exécution à l'autre. */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { JSDOM } = require('../tests/jsdom.cjs');
const { VirtualConsole } = require('jsdom');
const fakeLib = require('../tests/fake-maplibre.cjs');
const root = path.join(__dirname, '..'), cacheDir = path.join(root, '.stats-cache'), outDir = path.join(root, 'stats');

const arg = (name, def) => { const i = process.argv.indexOf('--' + name); return i < 0 ? def : process.argv[i + 1]; };
const synthetic = process.argv.includes('--synthetic');
const GAMES = Number(arg('games', 30)), season = arg('season', 'summer');
const places = arg('places', 'Bedous,Laruns,Vézelay,Cancale').split(',');
const daysList = arg('days', '1,3').split(',').map(Number), shapes = arg('shapes', 'loop').split(',');

const reply = body => ({ ok: true, status: 200, json: async () => JSON.parse(body), text: async () => body });
const seen = new Set();
async function cachedFetch(url, init = {}) {
  const key = crypto.createHash('sha1').update(String(url) + (init.body || '')).digest('hex');
  const file = path.join(cacheDir, key);
  if (fs.existsSync(file)) return reply(fs.readFileSync(file, 'utf8'));
  const res = await fetch(String(url), { method: init.method, headers: init.headers, body: init.body, signal: AbortSignal.timeout(60000) }).catch(e => { const why = `${new URL(String(url)).host} : ${e.cause?.code || e.cause?.message || e.message}`; if (!seen.has(why)) { seen.add(why); process.stdout.write(`  réseau → ${why}\n`); } throw e; });
  const body = await res.text();
  if (!res.ok) return { ok: false, status: res.status, text: async () => body, json: async () => JSON.parse(body) };
  fs.mkdirSync(cacheDir, { recursive: true }); fs.writeFileSync(file, body);
  return reply(body);
}

/* Monde factice (quadrillage de sentiers) pour vérifier l'outil sans réseau. Ses chiffres n'ont pas de sens pour l'équilibrage. */
function syntheticFetch(url, init = {}) {
  const u = new URL(String(url)), p = u.searchParams;
  const at = (x, y) => [-0.6 + x * 0.004905, 43 + y * 0.003617];
  if (u.pathname.includes('geocodage')) return Promise.resolve(reply(JSON.stringify({ features: p.get('index') === 'address' ? [{ geometry: { coordinates: at(0, 0) }, properties: { city: p.get('q'), score: .9 } }] : [] })));
  if (u.pathname.includes('altimetrie')) return Promise.resolve(reply(JSON.stringify({ elevations: JSON.parse(init.body).lon.split('|').map(lo => 400 + (lo + 0.6) * 3000) })));
  if (p.get('REQUEST') === 'GetCapabilities') return Promise.resolve({ ok: false, status: 503, text: async () => '' });
  const [w, s, e, n] = p.get('BBOX').split(',').map(Number), features = [];
  for (let x = -25; x < 25; x++) for (let y = -25; y < 25; y++) for (const [dx, dy] of [[1, 0], [0, 1]]) {
    const c = [at(x, y), at(x + dx, y + dy)];
    if (c.some(([lo, la]) => lo >= w && lo <= e && la >= s && la <= n)) features.push({ type: 'Feature', properties: { CLEABS: `T${x}_${y}_${dx}`, NATURE: 'Sentier', POSITION_PAR_RAPPORT_AU_SOL: '0' }, geometry: { type: 'LineString', coordinates: c } });
  }
  return Promise.resolve(reply(JSON.stringify({ type: 'FeatureCollection', features })));
}

async function boot() {
  const dom = new JSDOM(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), { runScripts: 'outside-only', url: 'http://localhost/', pretendToBeVisual: true, virtualConsole: new VirtualConsole() });
  const w = dom.window;
  w.scrollTo = () => {}; // Seuls les services IGN servent au jeu : les photos de paysage restent en attente, sans requête.
  const ign = synthetic ? syntheticFetch : cachedFetch;
  w.fetch = (url, init) => String(url).includes('data.geopf.fr') ? ign(url, init) : new Promise(() => {});
  w.console.log = w.console.warn = w.console.info = w.console.error = () => {};
  fakeLib.install(w);
  // La carte ne sert pas aux statistiques : ses événements ne sont jamais déclenchés.
  const FakeMap = w.__PAS_TEST_MAPLIBRE__.Map;
  FakeMap.prototype.on = FakeMap.prototype.once = function () { return this; };
  w.eval(fs.readFileSync(path.join(root, 'dist/game.bundle.js'), 'utf8'));
  w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
  return w;
}

/* Profils de joueurs : adapter ici les règles de décision. Tous suivent l'itinéraire aux carrefours. */
const REST = /pause|boi(s|re)|mange|repas|repos|dor[ms]|camp|bivouac|abri|soign|ombre|eau|source|couvr|enl[eè]v/i;
let rng = 1; // hasard reproductible : réinitialisé à chaque partie
const any = list => list[(rng = (rng * 48271) % 2147483647) % list.length];
const BOTS = {
  hasard: (choices) => any(choices),
  prudent: (choices, g) => {
    const tired = g.short < 40 || g.medium < 25 || g.global < 40 || g.hydration < 55 || g.satiety < 50;
    const safe = choices.filter(c => !(c.risk > 0)), pool = safe.length ? safe : choices;
    return (tired && pool.find(c => REST.test(c.label))) || pool.find(c => c.onPlan) || pool[0];
  },
  fonceur: (choices, g) => (g.hydration < 20 && choices.find(c => /boi/i.test(c.label))) || choices.find(c => c.onPlan) || choices.find(c => !REST.test(c.label)) || choices[0]
};

const GAUGES = ['global', 'medium', 'short', 'satiety', 'hydration', 'mental', 'heat', 'cold'];
const LOW_IS_BAD = new Set(['global', 'medium', 'short', 'satiety', 'hydration']);

async function play(w, bot, seed) {
  const A = w.PasAPas;
  w.document.querySelector('#scenario-seed').value = seed;
  rng = Number(seed.slice(1)) + 1;
  A.startGame();
  const g = A.getGame();
  if (!g) throw new Error('la partie ne démarre pas');
  const worst = Object.fromEntries(GAUGES.map(k => [k, g[k]])), statuses = new Set();
  let turns = 0, error = '';
  try {
    while (!g.ended && turns < 1500) {
      const ev = g.activeEvent;
      let choices = (ev?.choices || []).filter(c => !c.disabled && c.action !== 'finish_free');
      const forward = choices.filter(c => c.action !== 'network_backtrack');
      if (forward.length) choices = forward;
      if (!choices.length) { error = 'aucun choix'; break; }
      const done = choices.find(c => c.action === 'finish');
      A.performChoice(done || BOTS[bot](choices, g));
      turns++;
      for (const k of GAUGES) worst[k] = LOW_IS_BAD.has(k) ? Math.min(worst[k], g[k]) : Math.max(worst[k], g[k]);
      Object.keys(g.statuses || {}).forEach(s => statuses.add(s));
    }
  } catch (e) { error = e.message; }
  const outcome = error ? 'erreur' : !g.ended ? 'non_terminée' : g.recap ? w.document.querySelector('#gameover-title').textContent : 'fin';
  return { outcome, success: g.ended && w.document.querySelector('#top-status').textContent === 'EXPÉDITION TERMINÉE', turns, day: g.day, km: g.totalKm.toFixed(1), ...Object.fromEntries(GAUGES.map(k => ['pire_' + k, Math.round(worst[k])])), statuses: [...statuses].join('|'), error };
}

const csv = (file, rows) => {
  if (!rows.length) return;
  const keys = Object.keys(rows[0]), cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  fs.writeFileSync(path.join(outDir, file), [keys.join(';'), ...rows.map(r => keys.map(k => cell(r[k])).join(';'))].join('\n'));
};

(async () => {
  const routes = [], games = [];
  fs.mkdirSync(outDir, { recursive: true });
  for (const place of places) for (const days of daysList) for (const shape of shapes) {
    const w = await boot(), $ = s => w.document.querySelector(s), A = w.PasAPas;
    const base = { lieu: place, jours: days, forme: shape, saison: season };
    $('#start-input').value = place; $('#start-input').dispatchEvent(new w.Event('input'));
    $('#days-select').value = String(days); $('#shape-select').value = shape; $('#season-select').value = season;
    $('#prepare-routes').click();
    const t0 = Date.now();
    do { await new Promise(r => setTimeout(r, 100)); } while ($('#prepare-routes').disabled && Date.now() - t0 < 300000);
    const list = A.setup.itineraries || [];
    console.log(`${place} · ${days} j · ${shape} : ${list.length} itinéraire(s)`);
    if (!list.length) console.log(`  → ${$("#network-setup-status").textContent}\n  ${w.TrailNetwork.getDiagnostic().slice(-8).join("\n  ")}`);
    if (!list.length) { routes.push({ ...base, rang: 0, type: '', km: '', montee: '', heures: '', jours_estimes: '', ecart_duree: '', km_par_jour: '', message: $('#network-setup-status').textContent }); continue; }
    list.forEach((it, i) => routes.push({ ...base, rang: i + 1, type: it.kind, km: (it.stats.distance / 1000).toFixed(1), montee: Math.round(it.stats.up), heures: (it.stats.minutes / 60).toFixed(1), jours_estimes: it.estimatedDays, ecart_duree: it.fit?.toFixed(2), km_par_jour: it.days.map(d => d.km.toFixed(1)).join('|'), message: '' }));
    for (const bot of Object.keys(BOTS)) for (let n = 0; n < GAMES; n++) games.push({ ...base, profil: bot, graine: `s${n}`, ...await play(w, bot, `s${n}`) });
  }
  csv('itineraires.csv', routes); csv('parties.csv', games);
  console.log('\nprofil    parties  réussite  fins');
  for (const bot of Object.keys(BOTS)) {
    const set = games.filter(g => g.profil === bot);
    if (!set.length) continue;
    const ends = {}; set.forEach(g => ends[g.outcome] = (ends[g.outcome] || 0) + 1);
    console.log(bot.padEnd(10) + String(set.length).padEnd(9) + `${Math.round(100 * set.filter(g => g.success).length / set.length)} %`.padEnd(10) + Object.entries(ends).map(([k, v]) => `${k}: ${v}`).join(', '));
  }
  console.log(`\nDétails dans ${outDir}/`);
  process.exit(0);
})();
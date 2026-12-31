/**
 * game/session.mjs
 * Responsabilité : initialWeather, generateStartingWeather, addJournal, startGame.
 */
import { appState } from '../core/state.mjs';
import { $, fmt } from '../core/dom.mjs';
import { hashSeed, pick, randomSeedLabel } from '../core/random.mjs';
import { PACKS } from './content.mjs';
import { currentSeasonName, objectiveLabel } from './context.mjs';
import { makeNodeEvent } from './demo-events.mjs';
import { buildInventory } from './inventory.mjs';
import { buildFreeNetworkGame, buildNetworkGamePlan } from './network-plan.mjs';
import { loadShops } from './shops.mjs';
import { generateProceduralRoute } from './route-generation.mjs';
import { ensureFreeCoverage } from './walking.mjs';
import { resetNetworkMap } from '../map/network-map.mjs';
import { renderAll } from '../ui/game-render.mjs';
import { showToast } from '../ui/inventory.mjs';

function startGame(options = {}) {
  const schematic = Boolean(options.schematic);
  const freePlay = !schematic && appState.setup.mode === 'free';
  if (freePlay && !appState.setup.freeStart) { showToast('Charge d’abord la zone de départ.'); return; }
  if (!schematic && !freePlay && !appState.setup.selected) { showToast('Choisis d’abord un itinéraire proposé.'); return; }
  const season = $('#season-select').value;
  const pack = appState.chosenPack;
  const seedLabel = ($('#scenario-seed')?.value || '').trim() || randomSeedLabel();
  appState.game = {
    season, goal: 'loop', pack, seedLabel, rngState: hashSeed(seedLabel), procedural: null, inventory: buildInventory(pack),
    nodeIndex: 0, elapsedMinutes: 0, totalKm: 0, day: 1,
    global: 92, medium: 48, short: 30, satiety: 72, hydration: 76,
    mental: 18, urine: 20, stool: 12, heat: season === 'summer' ? 8 : 3, cold: season === 'winter' ? 16 : 4,
    weather: initialWeather(season), weatherKey: '',
    journal: [], score: 0, activeEvent: null, pendingNode: true, pendingHour: false,
    lastHourEvent: 7, hydrationDeadline: null, coldDeadline: null, exhaustionDeadline: null,
    injury: 0, statuses: {}, statusNews: [], campedToday: false, lastCampNode: null, bivouacSearched: false, routeComplete: false, ended: false, hourEventQueued: false,
    branchTaken: false, routeVariant: 'normal', wearingRain: false, wearingInsulation: false, nodeHazards: {}, eventSerial: 0, recentHourlyEvents: [], lastJournalAction: '', branchHistory: []
  };
  appState.game.procedural = generateProceduralRoute();
  appState.game.weather = generateStartingWeather(season);
  if (!schematic) {
    try {
      appState.game.network = freePlay ? buildFreeNetworkGame(appState.setup) : buildNetworkGamePlan({ ...appState.setup, params: { ...appState.setup.params, season } });
    } catch (error) {
      console.warn('Impossible de préparer le parcours IGN :', error);
      appState.game = null;
      showToast(error.message);
      return;
    }
  }
  appState.game.nodeHazards = Object.fromEntries(Object.entries(appState.game.procedural.nodes).filter(([, value]) => value?.hazard).map(([id, value]) => [id, value.hazard]));
  // Un fond IGN affiché pour une partie précédente ne correspond plus à la zone.
  $('.ign-map-image')?.remove();
  $('#map-wrap')?.classList.remove('ign-active');
  if ($('#toggle-ign')) $('#toggle-ign').textContent = 'Fond IGN ↗';
  appState.ignLayerLoaded = false;
  resetNetworkMap();
  $('#setup-screen').classList.add('hidden');
  $('#game-screen').classList.remove('hidden');
  $('#gameover-modal').classList.add('hidden');
  $('#top-status').textContent = 'EXPÉDITION EN COURS';
  const net = appState.game.network;
  const plural = net && net.days > 1 ? 's' : '';
  $('#game-title').textContent = net?.free ? `Jeu libre depuis ${net.startName}` : net ? (net.goalName ? `Cap sur ${net.goalName}` : net.shape === 'loop' ? `Boucle depuis ${net.startName}` : `Au départ de ${net.startName}`) : 'Sur les chemins du Bergon';
  $('#game-subtitle').textContent = net?.free
    ? 'Sans limite de temps · aucun objectif · le réseau BD TOPO se charge au fil de la marche'
    : net
    ? `${net.days} jour${plural} · ${net.objectiveName} · ${fmt(net.plannedKm)} km prévus · réseau BD TOPO V3`
    : 'Démo hors-ligne · boucle de 3 jours · Bedous → Soum de Bergout → Hourquet → Aydius → Bedous';
  const seedBadge = $('#run-seed');
  if (seedBadge) seedBadge.textContent = `SCÉNARIO ${appState.game.seedLabel}`;
  const startName = net ? net.startName : 'Bedous';
  addJournal('07:00', `Départ de ${startName}`, `Sac ${PACKS[pack].name.toLowerCase()} préparé. Saison : ${currentSeasonName().toLowerCase()}. Objectif : ${objectiveLabel()}. Graine ${appState.game.seedLabel}.${net?.free ? ' Jeu libre : aucune durée ni destination imposées, tu décides à chaque carrefour et tu peux mettre fin à la randonnée quand tu veux.' : net ? ` Itinéraire retenu : ${net.plan.title.toLowerCase()}, ${fmt(net.plannedKm)} km, +${fmt(net.plan.stats.up, 0)} m. Point de départ raccordé au réseau à ${Math.round(net.waypoints[0].snapDistance)} m. Ce tracé n’est qu’un fil conducteur : à chaque carrefour, tu peux choisir une autre branche.` : ` Profil : ${appState.game.procedural.mood}.`}`);
  appState.game.activeEvent = makeNodeEvent();
  renderAll();
  if (appState.game.network) appState.game.network.shopsLoading = loadShops(appState.game.network);
  ensureFreeCoverage();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function initialWeather(season) {
  const choices = {
    spring: { label: 'Éclaircies', icon: '☀', heat: 0, cold: 1, rain: false, wind: 0 },
    summer: { label: 'Grand soleil', icon: '☀', heat: 2, cold: 0, rain: false, wind: 0 },
    autumn: { label: 'Nuages élevés', icon: '☁', heat: 0, cold: 2, rain: false, wind: 1 },
    winter: { label: 'Vent froid', icon: '❄', heat: 0, cold: 5, rain: false, wind: 3 }
  };
  return { ...choices[season] };
}

function generateStartingWeather(season) {
  const patterns = {
    spring: [
      { label: 'Éclaircies', icon: '☀', heat: 0, cold: 1, rain: false, wind: 0 },
      { label: 'Nuages et averses', icon: '☂', heat: 0, cold: 3, rain: true, wind: 2 },
      { label: 'Brise de vallée', icon: '≋', heat: 0, cold: 1, rain: false, wind: 2 }
    ],
    summer: [
      { label: 'Grand soleil', icon: '☀', heat: 2, cold: 0, rain: false, wind: 0 },
      { label: 'Chaleur lourde', icon: '☀', heat: 6, cold: 0, rain: false, wind: 0 },
      { label: 'Orage lointain', icon: '☁', heat: 1, cold: 2, rain: true, wind: 3 }
    ],
    autumn: [
      { label: 'Nuages élevés', icon: '☁', heat: 0, cold: 2, rain: false, wind: 1 },
      { label: 'Pluie et vent', icon: '☂', heat: 0, cold: 4, rain: true, wind: 3 },
      { label: 'Brume matinale', icon: '≋', heat: 0, cold: 3, rain: false, wind: 1 }
    ],
    winter: [
      { label: 'Vent froid', icon: '❄', heat: 0, cold: 5, rain: false, wind: 3 },
      { label: 'Neige humide', icon: '❄', heat: 0, cold: 7, rain: true, wind: 3 },
      { label: 'Ciel clair et gel', icon: '☀', heat: 0, cold: 6, rain: false, wind: 2 }
    ]
  };
  return { ...pick(patterns[season] || patterns.spring) };
}

function addJournal(time, title, text) {
  appState.game.journal.unshift({ time, title, text });
  if (appState.game.journal.length > 35) appState.game.journal.pop();
}

export { initialWeather, generateStartingWeather, addJournal, startGame };

/**
 * Application des effets déclaratifs et événements périodiques de la simulation.
 */
import { appState } from '../core/state.mjs';
import { clamp } from '../core/dom.mjs';
import { random } from '../core/random.mjs';
import { absoluteHour, clockString, currentNode, currentWeather, dayNumber, isNight, maxGlobal } from './context.mjs';
import { consumeFood, consumeWater, fillWater, inventoryStats } from './inventory.mjs';
import { advanceTime } from './time.mjs';
import { makeEndOfDayEvent } from './demo-events.mjs';
import { makeContextEvent } from './context-events.mjs';


const GAUGE_MAX = { global: () => maxGlobal(), medium: () => 60, short: () => 35 };

function setGauge(name, value) { appState.game[name] = clamp(value, 0, GAUGE_MAX[name] ? GAUGE_MAX[name]() : 100); }

function mergeFx(base = {}, extra = {}) {
  const add = { ...(base.add || {}) };
  for (const [name, delta] of Object.entries(extra.add || {})) add[name] = (add[name] || 0) + delta;
  return { ...base, ...extra, add };
}

function applyEventEffect(choice) {
  const base = choice.fx || {};
  advanceTime(choice.minutes ?? 10, choice.effort ?? 0, base.style || (choice.effort > 24 ? 'hard' : choice.effort > 0 ? 'walk' : 'rest'));
  let fx = base, feedback = choice.feedback || '';
  if (choice.roll) {
    if (random() < choice.roll.p) { fx = mergeFx(base, choice.roll.fx); feedback = choice.roll.feedback || feedback; }
    else { fx = mergeFx(base, choice.roll.elseFx); feedback = choice.roll.elseFeedback || feedback; }
  }
  const notes = [];
  for (const [name, delta] of Object.entries(fx.add || {})) setGauge(name, appState.game[name] + delta);
  for (const [name, value] of Object.entries(fx.set || {})) setGauge(name, value);
  for (const name of fx.relieve || []) appState.game[name] = Math.min(appState.game[name], 6);
  if (fx.sip) consumeWater(fx.sip, 'source');
  if (fx.drink && !consumeWater(fx.drink)) notes.push('Il ne reste pas assez d’eau dans les gourdes.');
  if (fx.fill) fillWater(fx.fill);
  if (fx.eat && !consumeFood('food')) notes.push('Il ne reste plus de nourriture dans le sac.');
  if (fx.give) appState.game.inventory.push({ ...fx.give, id: `event-${appState.game.eventSerial++}`, baseWeight: fx.give.weight, initialQty: fx.give.qty ?? 1 });
  return { feedback: [feedback, ...notes].filter(Boolean).join(' '), journal: choice.journal || choice.label };
}

function makeHourlyEvent() {
  const weather = currentWeather();
  const node = currentNode();
  const season = appState.game.season;
  if (isNight() && node.id !== 'bedous' && node.id !== 'finish' && !node.settlement) return makeEndOfDayEvent();
  if (appState.game.network?.enabled) { const contextual = makeContextEvent('hourly'); if (contextual) return contextual; }
  const pool = [];
  const addEvent = (kind, weight = 1) => pool.push({ kind, weight });
  const hour = Number(clockString().slice(0, 2));
  const solarHour = hour >= 11 && hour <= 16;
  if (weather.rain) addEvent('rain', 2.8);
  if (season === 'summer' && (appState.game.heat > 22 || solarHour)) addEvent('heat', solarHour ? 1.8 : 1.1);
  if ((weather.wind || 0) >= 2 || node.exposure === 'wind') addEvent('wind', 1.7);
  if (node.id === 'water-line' && appState.game.procedural?.nodes?.['water-line']?.flow !== 'dry') addEvent('source', 3.2);
  if (appState.game.global < 48 || appState.game.medium < 20) addEvent('fatigue', 2.5);
  if (node.forest) addEvent('terrain', 1.7);
  if (node.altitude > 1050) addEvent('terrain', 1.5);
  if (node.forest && weather.rain) addEvent('terrain', 1.4);
  if (node.altitude > 1200 && (weather.wind || 0) >= 2) addEvent('wind', 1.4);
  if (node.altitude > 900 && ['autumn', 'winter', 'spring'].includes(season)) addEvent('fog', season === 'winter' ? 1.6 : 1.1);
  if (!node.forest && node.exposure !== 'village') addEvent('viewpoint', 1.5);
  if (node.forest && dayNumber() < 3) addEvent('shepherd', 1.2);
  if (node.id === 'bergout' || node.id === 'hourquet') addEvent('viewpoint', 1.4);
  if (node.id === 'aydius') addEvent('hiker', 1.8);
  addEvent('animal', node.altitude > 800 ? 1.35 : 0.75);
  addEvent('hiker', dayNumber() === 2 ? 1.25 : 0.9);
  addEvent('found', 0.55);
  addEvent('gear', inventoryStats().weight > 12 || appState.game.mental > 45 ? 1.4 : 0.75);
  const recent = (appState.game.recentHourlyEvents || []).slice(-4);
  let eligible = pool.filter(entry => !recent.includes(entry.kind));
  if (!eligible.length) eligible = pool;
  const totalWeight = eligible.reduce((sum, entry) => sum + entry.weight, 0);
  let roll = random() * totalWeight;
  let selected = eligible[eligible.length - 1];
  for (const entry of eligible) { roll -= entry.weight; if (roll <= 0) { selected = entry; break; } }
  const kind = selected.kind;
  appState.game.recentHourlyEvents = [...(appState.game.recentHourlyEvents || []), kind].slice(-5);
  const events = {
    rain: {
      tag: 'MÉTÉO · PLUIE', title: 'Une averse arrive sur la vallée', description: 'Le ciel se charge et les premières gouttes atteignent le sentier. Le terrain peut devenir glissant et le froid s’installer si tu restes immobile.', context: 'Une couche imperméable protège du vent et limite le refroidissement.', choices: [
        { label: 'Enfiler la veste imperméable', detail: 'S’arrêter brièvement pour protéger le haut du corps.', meta: 'équipement · 5 min', action: 'wear_rain', minutes: 5, effort: 0 },
        { label: 'Poursuivre sans s’arrêter', detail: 'Gagner du temps, au risque de se refroidir.', meta: 'marche · 45 min', action: 'rain_walk', minutes: 45, effort: 18 },
        { label: 'Se mettre à l’abri', detail: 'Attendre que l’averse faiblisse sous les arbres ou un abri.', meta: 'abri · 20 min', action: 'shelter', minutes: 20, effort: 0 }
      ]
    },
    heat: {
      tag: 'MÉTÉO · CHALEUR', title: 'Le soleil devient écrasant', description: 'La pente et le rayonnement font monter la température corporelle. L’eau se perd plus vite et l’effort devient plus coûteux.', context: 'Privilégie l’ombre et bois par petites quantités régulières.', choices: [
        { label: 'Faire une pause à l’ombre et boire', detail: 'Récupérer au frais et refaire une partie de l’hydratation.', meta: 'pause · 15 min', action: 'shade_drink', minutes: 15, effort: 0 },
        { label: 'Continuer au soleil', detail: 'Garder l’allure malgré la chaleur.', meta: 'marche · 45 min', action: 'hot_walk', minutes: 45, effort: 28, risk: 0.08 },
        { label: 'Ralentir fortement', detail: 'Réduire l’effort, mais rallonger le temps d’exposition.', meta: 'marche · 60 min', action: 'slow_walk', minutes: 60, effort: 12, risk: 0.02 }
      ]
    },
    animal: {
      tag: 'RENCONTRE · FAUNE', title: 'Des animaux apparaissent sur le versant', description: 'Quelques silhouettes se déplacent dans les pentes : peut-être des isards ou des bouquetins. Le sentier passe à distance du troupeau.', context: 'Garder ses distances et éviter de déranger les animaux.', choices: [
        { label: 'Observer en silence', detail: 'Prendre un instant pour regarder sans approcher.', meta: 'pause · 10 min', action: 'observe_animals', minutes: 10, effort: 0 },
        { label: 'Passer calmement à distance', detail: 'Continuer en laissant le passage libre.', meta: 'marche · 35 min', action: 'pass_animals', minutes: 35, effort: 13 },
        { label: 'S’approcher pour une photo', detail: 'Une mauvaise idée : risque de déranger la faune et de perdre du temps.', meta: 'risqué · 15 min', action: 'approach_animals', minutes: 15, effort: 5, risk: 0.13, dangerous: true }
      ]
    },
    hiker: {
      tag: 'RENCONTRE · RANDO', title: 'Tu croises deux randonneurs', description: 'Ils reviennent du secteur du Bergon. Ils te saluent et mentionnent un passage un peu raviné plus haut.', context: 'Une rencontre positive peut faire du bien au moral, même si elle prend quelques minutes.', choices: [
        { label: 'Échanger quelques conseils', detail: 'Ils confirment l’état du sentier et parlent du vent sur les crêtes.', meta: 'échange · 10 min', action: 'talk_hikers', minutes: 10, effort: 0 },
        { label: 'Les saluer et continuer', detail: 'Garder le rythme et rester concentré sur le chemin.', meta: 'marche · 40 min', action: 'pass_hikers', minutes: 40, effort: 15 },
        { label: 'Leur demander de l’eau', detail: 'Ils peuvent dépanner, mais n’ont pas forcément de réserve.', meta: 'demande · 5 min', action: 'ask_water', minutes: 5, effort: 0 }
      ]
    },
    found: {
      tag: 'SUR LE CHEMIN · OBJET', title: 'Un objet est tombé près du sentier', description: 'Tu repères un petit sachet de fruits secs abandonné au bord du chemin. Il est fermé, mais son propriétaire n’est pas visible.', context: 'Un objet trouvé ne doit pas devenir une excuse pour négliger ses propres réserves.', choices: [
        { label: 'Le laisser sur place', detail: 'Ne pas prendre ce qui ne t’appartient pas.', meta: 'aucun effet', action: 'leave_found', minutes: 1, effort: 0 },
        { label: 'Le ramasser pour le déposer au prochain refuge', detail: 'Un petit poids en plus, en espérant retrouver son propriétaire.', meta: 'poids +120 g', action: 'take_found', minutes: 2, effort: 0 },
        { label: 'Faire une pause et vérifier son sac', detail: 'S’assurer que rien ne s’est perdu pendant la marche.', meta: 'pause · 5 min', action: 'check_gear', minutes: 5, effort: 0 }
      ]
    },
    wind: {
      tag: 'MÉTÉO · VENT', title: 'Le vent se renforce sur le versant', description: 'Les rafales arrivent par vagues. Dans les passages exposés, elles peuvent déstabiliser et accentuer le refroidissement.', context: 'Une pause derrière un relief ou une haie permet de se protéger un moment.', choices: [
        { label: 'Se protéger derrière le relief', detail: 'Attendre un moment dans une zone moins exposée.', meta: 'pause · 10 min', action: 'wind_shelter', minutes: 10, effort: 0 },
        { label: 'Avancer prudemment', detail: 'Réduire l’allure et éviter les zones instables.', meta: 'marche · 40 min', action: 'wind_walk', minutes: 40, effort: 17 },
        { label: 'Forcer pour sortir du passage', detail: 'Un effort important sur terrain exposé.', meta: 'rapide · 25 min', action: 'wind_force', minutes: 25, effort: 34, risk: 0.12, dangerous: true }
      ]
    },
    fog: {
      tag: 'MÉTÉO · BRUME', title: 'Une brume épaisse gagne le versant', description: 'Les reliefs proches restent visibles, mais les repères lointains disparaissent. Il devient plus difficile d’estimer la pente et la direction.', context: 'La visibilité réduite augmente la charge mentale. Mieux vaut confirmer l’itinéraire avant de repartir.', choices: [
        { label: 'Vérifier la carte et les repères', detail: 'Prendre le temps de confirmer le prochain point de passage.', meta: 'orientation · 12 min', action: 'orient', minutes: 12, effort: 0 },
        { label: 'Avancer lentement en restant sur le balisage', detail: 'Réduire l’allure et ne pas couper les lacets.', meta: 'marche prudente · 45 min', action: 'wind_walk', minutes: 45, effort: 16 },
        { label: 'Attendre à l’abri que la brume se lève', detail: 'Faire une pause protégée, sans s’éloigner du chemin.', meta: 'abri · 20 min', action: 'shelter', minutes: 20, effort: 0 }
      ]
    },
    terrain: {
      tag: 'TERRAIN · PASSAGE DÉLICAT', title: node.forest ? 'Les racines rendent le sentier glissant' : 'Un pierrier barre le passage', description: node.forest ? 'La terre humide et les racines créent des appuis irréguliers. La pente reste modérée, mais une glissade est possible.' : 'Un court pierrier traverse le sentier. Les pierres roulent sous les chaussures et la pente demande de l’attention.', context: 'La fatigue des jambes et la qualité des appuis comptent davantage que la vitesse.', choices: [
        { label: 'Passer lentement, un appui après l’autre', detail: 'Garder l’équilibre et économiser les jambes.', meta: 'prudence · 30 min', action: 'slow_walk', minutes: 30, effort: 12 },
        { label: 'Traverser d’un pas décidé', detail: 'Plus rapide, mais plus coûteux et moins tolérant à l’erreur.', meta: 'rapide · 20 min', action: 'wind_force', minutes: 20, effort: 29, risk: 0.12, dangerous: true },
        { label: 'Faire une pause avant le passage', detail: 'Retrouver de la précision avant de repartir.', meta: 'pause · 15 min', action: 'rest', minutes: 15, effort: 0 }
      ]
    },
    viewpoint: {
      tag: 'MOMENT DE MONTAGNE', title: 'Une éclaircie ouvre le panorama', description: 'Les nuages se déchirent et la vallée apparaît entre les crêtes. Le paysage offre un vrai moment de répit après l’effort.', context: 'Une pause contemplative réduit la fatigue mentale, mais prolonge la journée.', choices: [
        { label: 'Prendre dix minutes pour profiter du panorama', detail: 'S’asseoir, boire une gorgée et laisser retomber la pression.', meta: 'pause · 10 min', action: 'scenic_pause', minutes: 10, effort: 0 },
        { label: 'Prendre une photo et repartir', detail: 'Profiter brièvement de la vue sans casser le rythme.', meta: 'arrêt · 3 min', action: 'scenic_pause', minutes: 3, effort: 0 },
        { label: 'Continuer avant que le temps ne change', detail: 'Conserver le rythme et rejoindre le prochain repère.', meta: 'marche · 35 min', action: 'pass_hikers', minutes: 35, effort: 14 }
      ]
    },
    shepherd: {
      tag: 'RENCONTRE · BERGER', title: 'Un berger rassemble son troupeau', description: 'Un berger et son chien déplacent quelques bêtes près du sentier. Il te fait signe de patienter pendant que le passage se libère.', context: 'La rencontre peut apporter une information locale sur les conditions du chemin.', choices: [
        { label: 'Échanger quelques mots avec le berger', detail: 'Demander des nouvelles du sentier et de la météo en altitude.', meta: 'échange · 8 min', action: 'shepherd_chat', minutes: 8, effort: 0 },
        { label: 'Attendre que le troupeau passe', detail: 'Rester à distance et laisser les animaux traverser.', meta: 'attente · 12 min', action: 'pass_animals', minutes: 12, effort: 0 },
        { label: 'Contourner largement le troupeau', detail: 'Éviter de stresser les animaux, au prix d’un petit détour.', meta: 'détour · 20 min', action: 'wind_walk', minutes: 20, effort: 8 }
      ]
    },
    gear: {
      tag: 'MATÉRIEL · SAC', title: 'Une sangle commence à frotter', description: 'Le poids du sac se fait sentir sur une épaule. Un réglage rapide pourrait éviter une gêne qui s’aggrave au fil des heures.', context: 'Un arrêt précoce pour ajuster le sac peut coûter moins cher qu’une journée à compenser une mauvaise posture.', choices: [
        { label: 'Ajuster les sangles et répartir la charge', detail: 'Contrôler le serrage et rapprocher les objets lourds du dos.', meta: 'réglage · 8 min', action: 'check_gear', minutes: 8, effort: 0 },
        { label: 'S’asseoir et soulager les épaules', detail: 'Faire une pause complète avant de repartir.', meta: 'pause · 15 min', action: 'rest', minutes: 15, effort: 0 },
        { label: 'Continuer sans modifier le sac', detail: 'Ne pas perdre de temps, mais conserver l’inconfort.', meta: 'marche · 35 min', action: 'pass_hikers', minutes: 35, effort: 15 }
      ]
    },
    fatigue: {
      tag: 'ÉTAT PHYSIQUE · FATIGUE', title: 'Les jambes commencent à manquer de répondant', description: 'La montée répétée se fait sentir. Les pas sont moins réguliers et les petites erreurs d’appui deviennent plus probables.', context: 'La fatigue accumulée rend les options rapides plus coûteuses et augmente le risque sur terrain difficile.', choices: [
        { label: 'Faire une vraie pause assise', detail: 'Récupérer l’endurance à moyen terme et réduire la tension mentale.', meta: 'pause · 20 min', action: 'rest', minutes: 20, effort: 0 },
        { label: 'Manger avant de poursuivre', detail: 'Consommer une ration si les réserves le permettent.', meta: 'encas · 5 min', action: 'eat', minutes: 5, effort: 0 },
        { label: 'Continuer à petite allure', detail: 'Ne pas s’arrêter, mais réduire nettement l’intensité.', meta: 'marche · 45 min', action: 'slow_walk', minutes: 45, effort: 10 }
      ]
    },
    source: {
      tag: 'EAU · SOURCE', title: 'Une source coule près du sentier', description: 'Tu reconnais le petit tuyau de captage signalé sur la carte. Le débit est faible mais permet de remplir une gourde.', context: 'L’eau non traitée peut présenter un risque sanitaire. Dans cette simulation, le filtrage est possible avec le matériel adapté.', choices: [
        { label: 'Filtrer et remplir les gourdes', detail: 'Prendre une courte pause pour refaire les réserves.', meta: 'eau · 20 min', action: 'fill_water', minutes: 20, effort: 0 },
        { label: 'Boire uniquement', detail: 'S’hydrater maintenant sans remplir le sac.', meta: 'boire · 5 min', action: 'drink_source', minutes: 5, effort: 0 },
        { label: 'Continuer', detail: 'Garder le rythme avec les réserves restantes.', meta: 'marche · 35 min', action: 'pass_hikers', minutes: 35, effort: 13 }
      ]
    }
  };
  const event = events[kind] || events.wind;
  if (kind === 'rain') { appState.game.weather = { ...weather, label: 'Pluie et vent', icon: '☂', rain: true, cold: weather.cold + 4, heat: 0, wind: weather.wind + 2 }; }
  if (kind === 'heat') { appState.game.weather = { ...weather, label: 'Chaleur', icon: '☀', heat: 5, cold: 0, rain: false }; }
  if (kind === 'wind') { appState.game.weather = { ...weather, label: 'Vent soutenu', icon: '≋', wind: weather.wind + 2, cold: weather.cold + 2 }; }
  return { type: 'hourly', kicker: `IL EST ${clockString()} · JOUR ${dayNumber()}`, ...event };
}

function maybeQueueHourlyEvent(previousHour) {
  const nowHour = absoluteHour();
  if (nowHour > appState.game.lastHourEvent) {
    appState.game.lastHourEvent = nowHour;
    if (!appState.game.ended) {
      appState.game.hourEventQueued = true;
      appState.game.queuedHourlyEvent = makeHourlyEvent();
      appState.game.activeEvent = appState.game.queuedHourlyEvent;
    }
  }
}

export { GAUGE_MAX, setGauge, mergeFx, applyEventEffect, makeHourlyEvent, maybeQueueHourlyEvent };

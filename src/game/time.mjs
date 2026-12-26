/**
 * game/time.mjs
 * Responsabilité : advanceTime, checkCriticalDeadlines, sleepNight, nextDayWeather.
 */
import { appState } from '../core/state.mjs';
import { clamp } from '../core/dom.mjs';
import { random } from '../core/random.mjs';
import { endGame } from './actions.mjs';
import { absoluteHour, clockString, currentNode, dayNumber, maxGlobal } from './context.mjs';
import { maybeQueueHourlyEvent } from './event-effects.mjs';
import { sleepStatuses, statusModifiers, updateStatuses } from './status.mjs';
import { inventoryStats } from './inventory.mjs';
import { showToast } from '../ui/inventory.mjs';

function advanceTime(minutes, effort = 0, style = 'walk', modifiers = {}) {
  if (!minutes || minutes < 0) minutes = 0;
  const status = statusModifiers();
  if (style === 'walk' || style === 'hard') minutes = Math.round(minutes * status.walkTime);
  const beforeHour = absoluteHour();
  const hours = minutes / 60;
  const weather = appState.game.weather;
  const node = currentNode();
  const carried = inventoryStats();
  const loadPenalty = Math.max(0, carried.weight - 8) * 0.5 + Math.max(0, carried.volume - carried.capacity) * 0.75;
  const heatEffort = appState.game.heat > 65 ? 1.5 : appState.game.heat > 35 ? 1.2 : 1;
  const dehydrationEffort = appState.game.hydration < 25 ? 1.8 : appState.game.hydration < 45 ? 1.35 : 1;
  const hungerEffort = appState.game.satiety < 20 ? 1.5 : appState.game.satiety < 40 ? 1.2 : 1;
  const mentalEffort = appState.game.mental > 78 ? 1.3 : appState.game.mental > 55 ? 1.12 : 1;
  const effectiveEffort = effort * heatEffort * dehydrationEffort * hungerEffort * mentalEffort * status.effort;
  const moveFactor = style === 'rest' || style === 'shelter' || style === 'camp' ? 0 : style === 'hard' ? 1.3 : 1;
  // L'endurance globale baisse avec le temps, même pendant une action peu intense.
  const globalLoss = hours * (0.75 + effectiveEffort * 0.055 + loadPenalty * 0.32 * moveFactor);
  const mediumLoss = hours * (1.7 + effectiveEffort * 0.045) * moveFactor;
  const shortLoss = effectiveEffort * (style === 'hard' ? 0.62 : 0.42) + (style === 'walk' ? 1.0 * hours : 0);
  appState.game.global = clamp(appState.game.global - globalLoss, 0, maxGlobal());
  appState.game.medium = clamp(appState.game.medium - mediumLoss, 0, 60);
  appState.game.short = clamp(appState.game.short - shortLoss, 0, 35);
  appState.game.satiety = clamp(appState.game.satiety - hours * (2.6 + effectiveEffort * 0.035));
  const localHour = Number(clockString().slice(0, 2)) + Number(clockString().slice(3, 5)) / 60;
  const solarWindow = Math.max(0, Math.sin(((localHour - 6) / 12) * Math.PI));
  const seasonSun = ({ spring: 0.7, summer: 1.35, autumn: 0.55, winter: 0.22 })[appState.game.season];
  const exposureFactor = ({ sun: 1, village: 0.82, mixed: 0.62, wind: 0.5, shade: 0.24 })[node.exposure] ?? 0.55;
  const solarLoad = solarWindow * seasonSun * exposureFactor;
  const sweat = Math.max(0, effort * (appState.game.heat > 30 ? 0.12 : 0.07)) + solarLoad * 0.55;
  const heatStress = appState.game.heat > 55 ? 1.5 : 1;
  appState.game.hydration = clamp(appState.game.hydration - hours * (2.8 + sweat * 1.4 + (weather.heat || 0) * 0.08) * heatStress);
  appState.game.mental = clamp(appState.game.mental + hours * (1.15 + effectiveEffort * 0.018) + (modifiers.disappointment || 0));
  appState.game.urine = clamp(appState.game.urine + hours * (0.75 + Math.max(0, 40 - appState.game.hydration) * 0.02));
  appState.game.stool = clamp(appState.game.stool + hours * (0.36 + Math.max(0, 50 - appState.game.satiety) * 0.01));

  const sunExposure = exposureFactor;
  const clothingHeat = (appState.game.wearingRain ? 0.18 : 0) + (appState.game.wearingInsulation ? 0.7 : 0);
  const heatGain = hours * ((weather.heat || 0) * 0.85 + effectiveEffort * 0.035 + solarLoad * 2.1 + clothingHeat) * sunExposure;
  const heatLoss = hours * ((style === 'rest' || style === 'shelter' ? 4 : 1) + (node.forest ? 1 : 0));
  appState.game.heat = clamp(appState.game.heat + heatGain - heatLoss);
  const altitudeCold = Math.max(0, node.altitude - 900) / 700 * (appState.game.season === 'winter' ? 1.2 : appState.game.season === 'autumn' ? 0.55 : 0.25);
  const coldExposure = (appState.game.wearingRain ? 0.72 : 1) * (appState.game.wearingInsulation ? 0.62 : 1);
  const coldGain = hours * ((weather.cold || 0) * 0.45 + (weather.rain ? (appState.game.wearingRain ? 0.45 : 2) : 0) + (weather.wind || 0) * 0.35 + altitudeCold) * coldExposure;
  const coldLoss = hours * (effectiveEffort * 0.045 + (appState.game.wearingInsulation ? 0.7 : 0) + (style === 'shelter' || style === 'camp' ? 5 : 0));
  appState.game.cold = clamp(appState.game.cold + coldGain - coldLoss);
  if (appState.game.mental <= 0) {
    appState.game.global = clamp(appState.game.global - hours * 3);
    appState.game.hydration = clamp(appState.game.hydration - hours * 1.2);
  }
  if (appState.game.satiety <= 0) {
    const factor = Math.min(2.2, 1 + (appState.game.elapsedMinutes / 1440) * 0.12);
    appState.game.global = clamp(appState.game.global - hours * 2.8 * factor);
    appState.game.medium = clamp(appState.game.medium - hours * 1.5 * factor);
    appState.game.short = clamp(appState.game.short - hours * 2 * factor);
  }
  if (appState.game.urine > 85) { appState.game.global = clamp(appState.game.global - hours * 1.2); appState.game.mental = clamp(appState.game.mental + hours * 1.8); }
  if (appState.game.stool > 88) { appState.game.mental = clamp(appState.game.mental + hours * 1.0); appState.game.medium = clamp(appState.game.medium - hours * 0.4); }
  if (appState.game.satiety > 92) appState.game.short = clamp(appState.game.short - hours * 1.2);
  if (appState.game.hydration > 95) appState.game.mental = clamp(appState.game.mental + hours * 0.2);
  if (appState.game.heat > 80) appState.game.hydration = clamp(appState.game.hydration - hours * 2.2);
  if (appState.game.heat > 92) appState.game.global = clamp(appState.game.global - hours * 3);
  if (appState.game.cold > 72) { appState.game.global = clamp(appState.game.global - hours * 2); appState.game.short = clamp(appState.game.short - hours * 1.5); }
  if (style !== 'hard' && style !== 'walk') appState.game.short = clamp(appState.game.short + hours * 6);
  const limits = { global: maxGlobal(), medium: 60, short: 35 };
  for (const [gauge, delta] of Object.entries(status.perHour)) appState.game[gauge] = clamp(appState.game[gauge] + delta * hours, 0, limits[gauge] ?? 100);
  appState.game.elapsedMinutes += minutes;
  updateStatuses(hours);
  if (modifiers.suppressHourly) {
    appState.game.lastHourEvent = absoluteHour();
    appState.game.hourEventQueued = false;
    appState.game.queuedHourlyEvent = null;
  } else {
    maybeQueueHourlyEvent(beforeHour);
  }
  checkCriticalDeadlines();
  return { effectiveEffort, globalLoss, minutes };
}

function checkCriticalDeadlines() {
  if (appState.game.ended) return;
  const now = appState.game.elapsedMinutes;
  if (appState.game.hydration <= 0 && appState.game.hydrationDeadline === null) appState.game.hydrationDeadline = now + 60;
  if (appState.game.global <= 0 && appState.game.exhaustionDeadline === null) appState.game.exhaustionDeadline = now + 60;
  if (appState.game.hydration > 4) appState.game.hydrationDeadline = null;
  if (appState.game.global > 4) appState.game.exhaustionDeadline = null;
  if (appState.game.cold < 98) appState.game.coldDeadline = null;
  if (appState.game.hydrationDeadline !== null && now >= appState.game.hydrationDeadline) return endGame('dehydration');
  if (appState.game.exhaustionDeadline !== null && now >= appState.game.exhaustionDeadline) return endGame('exhaustion');
  if (appState.game.cold >= 100 && appState.game.coldDeadline === null) appState.game.coldDeadline = now + 60;
  if (appState.game.coldDeadline !== null && now >= appState.game.coldDeadline) return endGame('hypothermia');
  if (appState.game.global <= 0 && appState.game.hydration <= 0) return endGame('collapse');
}

function sleepNight(sheltered) {
  const localMinutes = (7 * 60 + appState.game.elapsedMinutes) % 1440;
  const untilSeven = localMinutes < 7 * 60 ? (7 * 60 - localMinutes) : (24 * 60 - localMinutes + 7 * 60);
  const sleepMinutes = Math.max(360, untilSeven);
  const beforeHour = absoluteHour();
  const node = currentNode();
  appState.game.elapsedMinutes += sleepMinutes;
  const quality = sheltered ? 1 : 0.45;
  appState.game.global = clamp(appState.game.global + 52 * quality, 0, maxGlobal());
  appState.game.medium = clamp(appState.game.medium + 48 * quality, 0, 60);
  appState.game.short = clamp(appState.game.short + 34 * quality, 0, 35);
  appState.game.mental = clamp(appState.game.mental - 45 * quality);
  appState.game.satiety = clamp(appState.game.satiety - sleepMinutes / 60 * 1.2);
  appState.game.hydration = clamp(appState.game.hydration - sleepMinutes / 60 * (sheltered ? 0.8 : 1.3));
  appState.game.cold = clamp(appState.game.cold + (sheltered ? -12 : (appState.game.season === 'winter' ? 28 : 11)));
  appState.game.heat = clamp(appState.game.heat - 25);
  appState.game.urine = clamp(appState.game.urine + 6);
  appState.game.stool = clamp(appState.game.stool + 4);
  if (dayNumber() > 1) {
    const loss = Math.max(0, 100 - maxGlobal());
    appState.game.global = Math.min(appState.game.global, maxGlobal());
  }
  appState.game.injury = Math.max(0, (appState.game.injury || 0) - 1);
  sleepStatuses(sheltered);
  appState.game.campedToday = true;
  appState.game.hourEventQueued = false;
  appState.game.queuedHourlyEvent = null;
  appState.game.lastCampNode = node.id;
  // Les échéances critiques existantes ne sont pas repoussées par le sommeil.
  appState.game.weather = nextDayWeather(appState.game.season);
  if (absoluteHour() > beforeHour) appState.game.lastHourEvent = absoluteHour();
  showToast(sheltered ? 'Nuit passée · récupération au bivouac' : 'Nuit difficile · récupération partielle');
  checkCriticalDeadlines();
}

function nextDayWeather(season) {
  const variants = {
    spring: [{ label: 'Éclaircies', icon: '☀', heat: 1, cold: 1, rain: false, wind: 1 }, { label: 'Averses', icon: '☂', heat: 0, cold: 3, rain: true, wind: 2 }],
    summer: [{ label: 'Grand soleil', icon: '☀', heat: 4, cold: 0, rain: false, wind: 0 }, { label: 'Orage lointain', icon: '☁', heat: 2, cold: 1, rain: true, wind: 3 }],
    autumn: [{ label: 'Nuages élevés', icon: '☁', heat: 0, cold: 2, rain: false, wind: 2 }, { label: 'Pluie et vent', icon: '☂', heat: 0, cold: 4, rain: true, wind: 3 }],
    winter: [{ label: 'Vent froid', icon: '❄', heat: 0, cold: 6, rain: false, wind: 4 }, { label: 'Neige humide', icon: '❄', heat: 0, cold: 7, rain: true, wind: 3 }]
  };
  const options = variants[season];
  return { ...options[Math.floor(random() * options.length)] };
}

export { advanceTime, checkCriticalDeadlines, sleepNight, nextDayWeather };

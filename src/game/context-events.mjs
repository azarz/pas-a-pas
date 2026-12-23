/**
 * Construction du contexte courant et sélection d'un événement contextuel.
 */
import { appState } from '../core/state.mjs';
import { PasEvents } from './event-catalog.mjs';
import { random } from '../core/random.mjs';
import { clockString, currentNode, currentWeather, dayNumber, isNight, minuteOfDay } from './context.mjs';
import { findItem, inventoryStats } from './inventory.mjs';
import { terrainKindNow } from './context.mjs';


function eventContext(trigger) {
  const node = currentNode();
  const water = findItem('water');
  const foodCount = appState.game.inventory.filter(item => ['food', 'meal'].includes(item.type)).reduce((sum, item) => sum + (item.qty || 0), 0);
  return {
    trigger, kind: terrainKindNow(), season: appState.game.season, hour: minuteOfDay() / 60, night: isNight(), day: dayNumber(),
    weather: currentWeather(), waterMl: water ? water.qty : 0, foodCount, packWeight: inventoryStats().weight,
    altitude: Number.isFinite(node.altitude) ? node.altitude : null, exposure: node.exposure, forest: Boolean(node.forest), km: appState.game.totalKm,
    g: { global: appState.game.global, medium: appState.game.medium, short: appState.game.short, satiety: appState.game.satiety, hydration: appState.game.hydration, mental: appState.game.mental, urine: appState.game.urine, stool: appState.game.stool, heat: appState.game.heat, cold: appState.game.cold },
    recent: appState.game.recentHourlyEvents || [], rng: random
  };
}

function makeContextEvent(trigger, forcedId = null) {
  const ctx = eventContext(trigger);
  const picked = forcedId ? { id: forcedId, event: PasEvents.byId[forcedId].build(ctx) } : PasEvents.pick(ctx);
  if (!picked) return null;
  appState.game.recentHourlyEvents = [...(appState.game.recentHourlyEvents || []), picked.id].slice(-6);
  appState.game.lastEventMinute = appState.game.elapsedMinutes;
  const event = picked.event;
  if (event.wx) {
    const weather = currentWeather();
    appState.game.weather = { ...weather, label: event.wx.label ?? weather.label, icon: event.wx.icon ?? weather.icon, rain: event.wx.rain ?? weather.rain, heat: event.wx.heat ?? weather.heat, wind: Math.min(4, (weather.wind || 0) + (event.wx.wind || 0)), cold: Math.min(9, (weather.cold || 0) + (event.wx.cold || 0)) };
  }
  const kicker = trigger === 'hourly' ? `IL EST ${clockString()} · JOUR ${dayNumber()}` : `EN CHEMIN · ${clockString()} · JOUR ${dayNumber()}`;
  return { type: 'hourly', kicker, terrain: ctx.kind, eventId: picked.id, ...event };
}

function maybeEncounterEvent(minutes) {
  if (!appState.game.network?.enabled || appState.game.hourEventQueued || isNight()) return null;
  if (appState.game.elapsedMinutes - (appState.game.lastEventMinute ?? -999) < 25) return null;
  const rate = ({ city: 0.011, mountain: 0.007, plain: 0.007 })[terrainKindNow()] || 0.007;
  if (random() >= 1 - Math.exp(-Math.max(1, minutes) * rate)) return null;
  return makeContextEvent('encounter');
}

export { eventContext, makeContextEvent, maybeEncounterEvent };

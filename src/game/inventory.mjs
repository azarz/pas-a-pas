/** game/inventory.mjs — eau, nourriture et couchage. */
import { appState } from '../core/state.mjs';
import { clamp } from '../core/dom.mjs';
import { BASE_ITEMS, PACKS, GAME_CONTENT } from './content.mjs';
import { dayNumber, maxGlobal } from './context.mjs';

function buildInventory(packKey) {
  const pack = PACKS[packKey];
  const gear = BASE_ITEMS.filter(item => pack.gear.includes(item.id)).map(item => ({ ...item }));
  const water = { id: 'water', name: 'Eau', category: 'Hydratation', baseWeight: 0.25, type: 'water', qty: pack.water, icon: '◍' };
  const food = Object.entries(pack.food).map(([id, qty]) => ({ ...GAME_CONTENT.foods[id], id, qty, category: 'Alimentation', icon: '◒', type: GAME_CONTENT.foods[id].water ? 'meal' : 'food' }));
  return [...gear, water, ...food];
}

const isFood = item => item.type === 'food' || item.type === 'meal';
const isExpired = item => item.expiresDay != null && dayNumber() > item.expiresDay;
const hasGear = id => appState.game.inventory.some(item => item.id === id);
const itemCurrentWeight = item => item.type === 'water' ? item.baseWeight + item.qty / 1000 : isFood(item) ? item.weight * item.qty : item.weight;
const itemCurrentVolume = item => item.type === 'water' ? 0.5 + item.qty / 1000 : isFood(item) ? item.volume * item.qty : item.volume;

function inventoryStats() {
  const items = appState.game.inventory;
  const pack = PACKS[appState.game.pack];
  const sum = fn => items.reduce((total, item) => total + fn(item), 0);
  return {
    weight: sum(itemCurrentWeight), volume: sum(itemCurrentVolume), count: items.filter(item => item.qty !== 0).length, capacity: pack.capacity,
    water: sum(item => item.type === 'water' ? item.qty : 0), maxWater: pack.maxWater,
    kcal: sum(item => isFood(item) && !isExpired(item) ? item.kcal * item.qty : 0), maxKcal: pack.maxKcal
  };
}

/** Nourriture : on propose d'abord ce qui périme le plus tôt. */
function findItem(type) {
  return appState.game.inventory.filter(item => item.type === type && item.qty > 0 && !isExpired(item))
    .sort((a, b) => (a.expiresDay ?? 999) - (b.expiresDay ?? 999))[0];
}

function consumeWater(ml, source = 'bottle') {
  const before = appState.game.hydration;
  if (source === 'bottle') {
    const bottle = findItem('water');
    if (!bottle || bottle.qty < ml) return false;
    bottle.qty -= ml;
  }
  appState.game.hydration = clamp(appState.game.hydration + (ml / 250) * 10);
  if (appState.game.hydration > before) appState.game.global = clamp(appState.game.global + 4, 0, maxGlobal());
  if (appState.game.hydration > 5) appState.game.hydrationDeadline = null;
  return true;
}

/** Retourne l'aliment consommé, ou false (rien à manger, ou pas assez d'eau pour un lyophilisé). */
function consumeFood(type = 'food') {
  const item = findItem(type) || (type === 'food' ? findItem('meal') : null);
  if (!item) return false;
  if (item.water) {
    const bottle = findItem('water');
    if (!bottle || bottle.qty < item.water) return false;
    bottle.qty -= item.water;
    appState.game.hydration = clamp(appState.game.hydration + 6);
  }
  item.qty -= 1;
  appState.game.satiety = clamp(appState.game.satiety + item.kcal / 18);
  appState.game.global = clamp(appState.game.global + item.kcal / 80, 0, maxGlobal());
  appState.game.mental = clamp(appState.game.mental - 2);
  return item;
}

function fillWater(maxMl) {
  const water = appState.game.inventory.find(item => item.type === 'water');
  const amount = Math.max(0, Math.min(maxMl, PACKS[appState.game.pack].maxWater - water.qty));
  water.qty += amount;
  return amount;
}

/** Chances de passer une bonne nuit, selon le lieu, la météo et le couchage. */
function campQuality(shelter) {
  const { wind = 0, rain } = appState.game.weather;
  const tent = hasGear('shelter');
  return clamp(shelter - wind * (tent ? 0.035 : 0.07) - (rain ? (tent ? 0.1 : 0.45) : 0) + (tent ? 0.08 : -0.12) - (hasGear('mat') ? 0 : 0.08), 0.08, 0.98);
}

export { buildInventory, isExpired, hasGear, itemCurrentWeight, itemCurrentVolume, inventoryStats, findItem, consumeWater, consumeFood, fillWater, campQuality };

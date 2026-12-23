/**
 * game/inventory.mjs
 * Responsabilité : buildInventory, itemCurrentWeight, itemCurrentVolume, inventoryStats, accessibleItem, findItem, spendItemTime, consumeWater, consumeFood, fillWater.
 */
import { appState } from '../core/state.mjs';
import { clamp } from '../core/dom.mjs';
import { BASE_ITEMS, PACKS } from './content.mjs';
import { maxGlobal } from './context.mjs';
import { advanceTime } from './time.mjs';

function buildInventory(packKey) {
  const pack = PACKS[packKey];
  const items = BASE_ITEMS.map(item => ({ ...item }));
  items.push({ id: 'backpack', name: `Sac à dos ${pack.capacity} L`, category: 'Portage', weight: 1.2, volume: 0, slot: 'main', icon: '▤' });
  items.push({ id: 'filter', name: 'Filtre à eau compact', category: 'Hydratation', weight: 0.1, volume: 0.25, slot: 'side', icon: '◉' });
  items.push({ id: 'water', name: 'Réserve d’eau', category: 'Hydratation', weight: 0.25 + pack.water / 1000, baseWeight: 0.25, volume: 0.5 + pack.water / 1000, slot: 'side', icon: '◍', type: 'water', qty: pack.water, initialQty: pack.water });
  items.push({ id: 'food', name: 'Barres et fruits secs', category: 'Alimentation', weight: 0.12 * pack.food, volume: 0.35 * pack.food, slot: 'quick', icon: '◒', type: 'food', qty: pack.food, initialQty: pack.food });
  const mealCount = Math.max(2, Math.ceil(pack.food / 2));
  items.push({ id: 'meal', name: 'Repas lyophilisés', category: 'Alimentation', weight: 0.13 * mealCount, volume: 0.45 * mealCount, slot: 'main', icon: '◓', type: 'meal', qty: mealCount, initialQty: mealCount });
  const weightBeforeMisc = items.reduce((sum, item) => sum + itemCurrentWeight(item), 0);
  items.push({ id: 'misc', name: 'Matériel complémentaire', category: 'Divers', weight: Math.max(0.1, pack.targetWeight - weightBeforeMisc), volume: packKey === 'light' ? 1 : packKey === 'balanced' ? 3.2 : 8.0, slot: 'main', icon: '▫' });
  return items;
}

function itemCurrentWeight(item) {
  if (item.type === 'water') return item.baseWeight + item.qty / 1000;
  if (item.type === 'food' || item.type === 'meal') return item.initialQty ? item.weight * (item.qty / item.initialQty) : item.weight;
  return item.weight;
}

function itemCurrentVolume(item) {
  if (item.type === 'water') return 0.5 + item.qty / 1000;
  if (item.type === 'food' || item.type === 'meal') return item.initialQty ? item.volume * (item.qty / item.initialQty) : item.volume;
  return item.volume;
}

function inventoryStats() {
  const items = appState.game.inventory;
  const weight = items.reduce((sum, item) => sum + itemCurrentWeight(item), 0);
  const volume = items.reduce((sum, item) => sum + itemCurrentVolume(item), 0);
  const count = items.filter(item => item.type === 'water' || item.type === 'food' || item.type === 'meal' ? item.qty > 0 : true).length;
  return { weight, volume, count, capacity: PACKS[appState.game.pack].capacity };
}

function accessibleItem(item) {
  if (item.slot === 'quick') return 0;
  if (item.slot === 'side') return 2;
  if (item.slot === 'top') return 5;
  return 10;
}

function findItem(type) {
  return appState.game.inventory.find(item => item.type === type && item.qty > 0);
}

function spendItemTime(item) {
  const minutes = accessibleItem(item);
  if (minutes > 0) advanceTime(minutes, 0, 'manipulation');
  return minutes;
}

function consumeWater(ml, source = 'bottle') {
  const before = appState.game.hydration;
  if (source === 'bottle') {
    const bottle = findItem('water');
    if (!bottle || bottle.qty < ml) return false;
    bottle.qty -= ml;
    bottle.weight = bottle.baseWeight + bottle.qty / 1000;
  }
  appState.game.hydration = clamp(appState.game.hydration + (ml / 250) * 10);
  if (appState.game.hydration > before) appState.game.global = clamp(appState.game.global + 4, 0, maxGlobal());
  if (appState.game.hydration > 5) appState.game.hydrationDeadline = null;
  return true;
}

function consumeFood(type = 'food') {
  const item = findItem(type) || (type === 'food' ? findItem('meal') : null);
  if (!item) return false;
  spendItemTime(item);
  if (item.qty <= 0) return false;
  item.qty -= 1;
  const before = appState.game.satiety;
  appState.game.satiety = clamp(appState.game.satiety + (type === 'meal' ? 34 : 24));
  if (appState.game.satiety > before) appState.game.global = clamp(appState.game.global + (type === 'meal' ? 8 : 5), 0, maxGlobal());
  appState.game.mental = clamp(appState.game.mental - 2);
  return true;
}

function fillWater(maxMl) {
  let water = findItem('water');
  if (!water) {
    water = { id: 'water-extra', name: 'Gourde de secours', category: 'Hydratation', weight: 0.25, baseWeight: 0.25, volume: 0.5, slot: 'side', icon: '◍', type: 'water', qty: 0, initialQty: 0 };
    appState.game.inventory.push(water);
  }
  const room = Math.max(0, 3000 - water.qty);
  const amount = Math.min(maxMl, room);
  water.qty += amount;
  water.weight = water.baseWeight + water.qty / 1000;
  // Remplir une gourde ne désaltère pas : seule la consommation effective restaure l'hydratation.
  return amount;
}

export { buildInventory, itemCurrentWeight, itemCurrentVolume, inventoryStats, accessibleItem, findItem, spendItemTime, consumeWater, consumeFood, fillWater };

/**
 * Supérettes : en arrivant dans une commune de plus de 1 000 habitants, on s'arrête devant le magasin et on choisit ses achats.
 * Communes, population et position de la mairie : API Découpage administratif (geo.api.gouv.fr).
 */
import { TrailNetwork } from '../network/trail-network.mjs';
import { appState } from '../core/state.mjs';
import { dayNumber } from './context.mjs';
import { buildInventory, isExpired } from './inventory.mjs';
import { PACKS, GAME_CONTENT } from './content.mjs';

const API = 'https://geo.api.gouv.fr';
const MIN_POPULATION = 1000;
/** Distance à la mairie en deçà de laquelle on considère être « dans le village ». */
const RADIUS_M = 500;
const departments = new Map();

const meters = (a, b) => Math.hypot((a[0] - b[0]) * 111320 * Math.cos(a[1] * Math.PI / 180), (a[1] - b[1]) * 111320);

async function getJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function departmentShops(code) {
  if (!departments.has(code)) {
    const promise = getJson(`${API}/departements/${code}/communes?fields=nom,code,population,mairie`)
      .then(list => list.filter(c => c.population > MIN_POPULATION && c.mairie?.coordinates).map(c => ({ code: c.code, name: c.nom, at: c.mairie.coordinates })))
      .catch(error => { departments.delete(code); throw error; });
    departments.set(code, promise);
  }
  return departments.get(code);
}

/* Charge les villages des départements touchés par le réseau chargé. En cas d'échec, la partie continue sans supérette. */
async function loadShops(net) {
  try {
    const nodes = Object.values(TrailNetwork.getGraph()?.nodes || {});
    if (!nodes.length) return;
    const range = key => { let min = Infinity, max = -Infinity; for (const n of nodes) { min = Math.min(min, n[key]); max = Math.max(max, n[key]); } return [min, (min + max) / 2, max]; };
    const points = range('lon').flatMap(lon => range('lat').map(lat => [lon, lat]));
    const found = await Promise.all(points.map(([lon, lat]) => getJson(`${API}/communes?lon=${lon.toFixed(4)}&lat=${lat.toFixed(4)}&fields=codeDepartement`).catch(() => [])));
    const codes = [...new Set(found.flat().map(c => c.codeDepartement).filter(Boolean))];
    const lists = await Promise.all(codes.map(departmentShops));
    net.shops = lists.flat();
    // La ville de départ : on vient de faire ses courses.
    const start = TrailNetwork.node(net.waypoints[0].nodeId);
    net.shopVisits ||= {};
    for (const shop of net.shops) if (meters([start.lon, start.lat], shop.at) <= 2 * RADIUS_M) net.shopVisits[shop.code] ??= 1;
  } catch (error) { console.warn('Villages :', error); }
}

/* Événement forcé si les tronçons qui viennent d'être parcourus passent par un village (une fois par jour et par village). */
function shopEventFor(edgeIds) {
  const net = appState.game.network;
  if (!net?.shops?.length || !edgeIds.length) return null;
  const points = edgeIds.flatMap(id => TrailNetwork.edge(id)?.coords || []);
  const day = dayNumber();
  net.shopVisits ||= {};
  const shop = net.shops.find(s => net.shopVisits[s.code] !== day && points.some(p => meters(p, s.at) <= RADIUS_M));
  if (!shop) return null;
  net.shopVisits[shop.code] = day;
  return makeShopEvent(shop.name);
}

const waterItem = () => appState.game.inventory.find(i => i.type === 'water');
const freshStock = () => buildInventory(appState.game.pack).filter(i => ['food', 'meal'].includes(i.type));
const usableQty = id => { const item = appState.game.inventory.find(i => i.id === id); return item && !isExpired(item) ? item.qty : 0; };

/* Rayons : on reste devant la supérette tant qu'on n'a pas choisi de repartir. */
function makeShopEvent(name, bought = false) {
  const waterMissing = waterItem().qty < PACKS[appState.game.pack].maxWater;
  const foodMissing = freshStock().some(i => usableQty(i.id) < i.qty);
  const choices = [];
  if (waterMissing || foodMissing) choices.push({ label: 'Tout remplir', detail: 'Les gourdes, et les provisions au niveau du départ.', meta: '15 min', action: 'shop_all', minutes: 15 });
  if (waterMissing) choices.push({ label: 'Remplir les gourdes', detail: 'Uniquement l’eau.', meta: '5 min', action: 'shop_water', minutes: 5 });
  for (const [id, food] of Object.entries(GAME_CONTENT.foods)) {
    choices.push({ label: `Acheter : ${food.name}`, detail: `${food.kcal} kcal · ${Math.round(food.weight * 1000)} g · dans le sac : ${usableQty(id)}`, meta: '2 min', action: 'shop_item', itemId: id, minutes: 2 });
  }
  choices.push({ label: bought ? 'Repartir' : 'Ne rien prendre', detail: 'Reprendre la route.', meta: '', action: 'shop_leave', minutes: 0 });
  return {
    type: 'shop', kicker: `VILLAGE · JOUR ${dayNumber()}`, tag: 'RAVITAILLEMENT', title: `Supérette de ${name}`, shopName: name,
    description: bought ? 'Autre chose ?' : `Tu arrives à ${name} et passes devant la supérette. Qu’est-ce que tu prends ?`,
    context: '', choices
  };
}

/* Ajoute des unités fraîches ; celles qui sont périmées sont jetées. */
function addFood(id, count) {
  const def = GAME_CONTENT.foods[id], inventory = appState.game.inventory;
  const expiresDay = def.expiresDay == null ? null : def.expiresDay + dayNumber() - 1;
  const item = inventory.find(i => i.id === id);
  if (!item) { inventory.push({ ...def, id, qty: count, expiresDay, category: 'Alimentation', icon: '◒', type: def.water ? 'meal' : 'food' }); return; }
  if (isExpired(item) || item.qty <= 0) Object.assign(item, { qty: 0, expiresDay });
  item.qty += count;
}

/* Applique un achat : 'shop_all', 'shop_water' ou 'shop_item'. */
function buy(choice) {
  if (choice.action !== 'shop_item') waterItem().qty = PACKS[appState.game.pack].maxWater;
  if (choice.action === 'shop_item') addFood(choice.itemId, 1);
  if (choice.action === 'shop_all') for (const i of freshStock()) if (usableQty(i.id) < i.qty) addFood(i.id, i.qty - usableQty(i.id));
}

export { loadShops, shopEventFor, makeShopEvent, buy };

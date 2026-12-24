/**
 * ui/landscape.mjs
 * Vue « Paysage » : une photo Wikimedia Commons choisie selon la région, le paysage et un sujet facultatif.
 */
import { appState } from '../core/state.mjs';
import { $ } from '../core/dom.mjs';
import { currentNode, dayNumber } from '../game/context.mjs';
import { TrailNetwork } from '../network/trail-network.mjs';

const API = 'https://commons.wikimedia.org/w/api.php';
const STORE = 'pas-a-pas:paysages-v4';
// [requête, latitude min, latitude max, longitude min, longitude max] : boîtes approximatives, la première gagne.
const REGIONS = [
  ['Pyrenees', 42.3, 43.4, -1.8, 3.2], ['French Alps', 43.9, 46.5, 5.5, 7.8], ['Brittany', 47.2, 48.95, -5.2, -1],
  ['Provence', 43, 44.4, 4.2, 6.8], ['Massif Central', 43.8, 46.4, 1.8, 4.6], ['Corsica', 41.3, 43.1, 8.5, 9.6]
];
const cache = new Map(); // clé → photo, null (rien trouvé) ou promesse
let active = false;
let shownKey = '';

function criteria() {
  const game = appState.game;
  const node = currentNode();
  const place = game.network?.enabled ? TrailNetwork.node(game.network.currentNodeId) : null;
  // La démo hors-ligne n'a pas de coordonnées : elle se déroule dans les Pyrénées.
  const region = place ? REGIONS.find(([, s, n, w, e]) => place.lat >= s && place.lat <= n && place.lon >= w && place.lon <= e)?.[0] || '' : 'Pyrenees';
  const kind = place ? node.terrain : 'mountain';
  const landscape = node.forest ? 'forest' : ({ mountain: 'mountain', city: 'village', plain: 'countryside' })[kind] || 'landscape';
  const weather = game.weather?.label || '';
  const name = node.name || '';
  const subject = /neige/i.test(weather) ? 'snow' : /orage/i.test(weather) ? 'storm clouds' : /brume/i.test(weather) ? 'mist'
    : /\blac\b/i.test(name) ? 'lake' : /refuge|cabane/i.test(name) ? 'mountain hut' : /\bcol\b/i.test(name) ? 'mountain pass' : '';
  return { region, landscape, subject, lat: place?.lat, lon: place?.lon };
}

const plain = html => new DOMParser().parseFromString(html || '', 'text/html').body.textContent.trim();
const https = url => (/^https:\/\//.test(url || '') ? url : '');

// Noms de la commune et du département de la position.
async function commune(lat, lon) {
  try {
    const response = await fetch(`https://geo.api.gouv.fr/communes?lat=${lat}&lon=${lon}&fields=nom,departement`);
    const found = (await response.json())[0];
    return { town: found?.nom || '', department: found?.departement?.nom || '' };
  } catch { return { town: '', department: '' }; }
}

// Types de points d'intérêt reconnus au début du titre d'un article, avec leur poids.
const POI_TYPES = [
  [3, /^(église|clocher|cathédrale|abbaye|basilique|phare|château|citadelle|fort|pic|mont|col|lac|marais|cirque|gorges|cascade|dune)\b/i],
  [2, /^(chapelle|moulin|tour|pont|port|plage|réserve naturelle|forêt|vallée|pointe|sentier|chemin|gave|grotte|prieuré|monument)\b/i]
];

// Étape 1 : les points d'intérêt ayant un article Wikipédia à moins de 10 km.
async function nearbyPlaces(lat, lon) {
  const params = new URLSearchParams({
    action: 'query', format: 'json', origin: '*', generator: 'geosearch', ggscoord: `${lat}|${lon}`, ggsradius: '10000', ggslimit: '100',
    prop: 'coordinates|pageimages', colimit: 'max', piprop: 'name', pilimit: 'max'
  });
  const response = await fetch(`https://fr.wikipedia.org/w/api.php?${params}`);
  if (!response.ok) throw new Error(`Wikipédia : HTTP ${response.status}`);
  return Object.values((await response.json()).query?.pages || {}).flatMap(page => {
    const weight = POI_TYPES.find(([, pattern]) => pattern.test(page.title))?.[0];
    const point = page.coordinates?.[0];
    if (!weight || !point) return [];
    const km = Math.hypot(point.lat - lat, (point.lon - lon) * Math.cos(lat * Math.PI / 180)) * 111;
    return [{ title: page.title, image: page.pageimage, km, score: weight - km / 4 }];
  }).sort((a, b) => b.score - a.score);
}

async function search(criterion, anyShape = false) {
  const params = new URLSearchParams({
    action: 'query', format: 'json', origin: '*', ...criterion, prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', iiurlwidth: '960'
  });
  const response = await fetch(`${API}?${params}`);
  if (!response.ok) throw new Error(`Wikimedia Commons : HTTP ${response.status}`);
  const pages = Object.values((await response.json()).query?.pages || {});
  return pages.map(page => ({ rank: page.index, info: page.imageinfo?.[0] }))
    // Photographies horizontales et assez grandes.
    .filter(({ info }) => info?.mime === 'image/jpeg' && info.width >= (anyShape ? 400 : 1200) && (anyShape || info.width / info.height >= 1.2))
    // Tri : surtout la pertinence, un peu la résolution.
    .map(item => ({ ...item, score: 0.75 * Math.max(0, 1 - ((item.rank || 1) - 1) / 30) + 0.25 * Math.min(1, item.info.width * item.info.height / 12e6) }))
    .sort((a, b) => b.score - a.score)
    .map(({ info }) => ({
      src: https(info.thumburl), page: https(info.descriptionurl),
      author: plain(info.extmetadata?.Artist?.value) || 'Auteur non renseigné',
      license: plain(info.extmetadata?.LicenseShortName?.value) || 'Licence à vérifier sur la page',
      licenseUrl: https(info.extmetadata?.LicenseUrl?.value)
    }));
}

async function pickPhoto({ region, landscape, subject, lat, lon }, exclude) {
  const random = list => list[Math.floor(Math.random() * list.length)];
  // Étape 2 : des photos pour l'un des lieux les plus marquants et proches.
  if (lat !== undefined) {
    const places = (await nearbyPlaces(lat, lon)).slice(0, 5);
    while (places.length) {
      // Premier affichage : toujours le lieu le mieux classé. Le hasard ne sert que pour « Autre photo ».
      const [place] = places.splice(exclude ? Math.floor(Math.random() * places.length) : 0, 1);
      // L'image principale de l'article est la plus représentative ; sinon, recherche par nom.
      let photos = place.image && !exclude ? await search({ titles: `File:${place.image}` }, true) : [];
      if (!photos.length) photos = await search({ generator: 'search', gsrsearch: `${place.title} filetype:bitmap`, gsrnamespace: '6', gsrlimit: '10' }, true);
      const best = photos.filter(photo => photo.src && photo.src !== exclude).slice(0, 5);
      if (best.length) return { ...(exclude ? random(best) : best[0]), query: `${place.title} (à ${place.km.toFixed(1).replace('.', ',')} km)` };
    }
  }
  const attempts = [];
  // 3. Secours : la commune d'abord, puis la région ou le département.
  const { town, department } = lat === undefined ? { town: '', department: '' } : await commune(lat, lon);
  const area = region || department;
  const queries = [town && [town], area && [area, landscape, subject], area && [area, landscape]].filter(Boolean);
  for (const query of new Set(queries.map(q => q.filter(Boolean).join(' ')))) {
    attempts.push({ label: `aucun lieu remarquable, recherche « ${query} »`, params: { generator: 'search', gsrsearch: `${query} filetype:bitmap`, gsrnamespace: '6', gsrlimit: '10' } });
  }
  for (const { label, params } of attempts) {
    const best = (await search(params)).filter(photo => photo.src && photo.src !== exclude).slice(0, 5);
    // Math.random et non le hasard du jeu : la photo ne doit pas modifier le scénario d'une graine.
    if (best.length) return { ...random(best), query: label };
  }
  return null;
}

function saved() {
  try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch { return {}; }
}
function save(key, photo) {
  try { localStorage.setItem(STORE, JSON.stringify(Object.fromEntries(Object.entries({ ...saved(), [key]: photo }).slice(-50)))); } catch { /* stockage indisponible */ }
}

function show(photo, status) {
  $('#landscape-figure').classList.toggle('hidden', !photo);
  $('#landscape-status').textContent = status;
  if (!photo) return;
  $('#landscape-image').src = photo.src;
  $('#landscape-image').alt = `Photo d’ambiance : ${photo.query}`;
  $('#landscape-author').textContent = photo.author;
  $('#landscape-author').href = photo.page;
  $('#landscape-license').textContent = photo.license;
  $('#landscape-license').href = photo.licenseUrl || photo.page;
}

export async function renderLandscape(exclude) {
  if (!active || !appState.game) return;
  const wanted = criteria();
  const key = [wanted.lat?.toFixed(2), wanted.lon?.toFixed(2), wanted.region, wanted.landscape, wanted.subject, appState.game.seedLabel, dayNumber()].join('|');
  if (key === shownKey && !exclude) return;
  shownKey = key;
  let entry = exclude ? undefined : cache.get(key) ?? saved()[key];
  if (entry === undefined) {
    show(null, 'Recherche d’une vue…');
    entry = pickPhoto(wanted, exclude);
    cache.set(key, entry);
  }
  try {
    const photo = await entry;
    cache.set(key, photo);
    if (photo) save(key, photo);
    if (key === shownKey) show(photo, photo ? `Photo d’ambiance, pas la vue exacte. Recherche : ${photo.query}` : 'Aucune photo trouvée pour ce lieu.');
  } catch (error) {
    console.warn(error);
    cache.delete(key);
    if (key === shownKey) { shownKey = ''; show(null, 'Photo indisponible. Vérifie la connexion puis rouvre l’onglet Paysage.'); }
  }
}

function setView(landscape) {
  active = landscape;
  shownKey = '';
  $('.route-panel').classList.toggle('show-landscape', landscape);
  $('#view-map').setAttribute('aria-pressed', String(!landscape));
  $('#view-landscape').setAttribute('aria-pressed', String(landscape));
  if (landscape) renderLandscape();
  else appState.mapState.map?.resize();
}

export function wireLandscape() {
  $('#view-map')?.addEventListener('click', () => setView(false));
  $('#view-landscape')?.addEventListener('click', () => setView(true));
  $('#landscape-next')?.addEventListener('click', () => renderLandscape($('#landscape-image').getAttribute('src')));
}

/**
 * map/ign.mjs
 * Responsabilité : IGN, mercator, ignWmsUrl, toggleIgnLayer, parseGpx, importGpx, haversine.
 */
import { appState } from '../core/state.mjs';
import { $, fmt } from '../core/dom.mjs';
import { renderMap, toggleNetworkTiles } from './network-map.mjs';
import { renderProfile } from '../ui/inventory.mjs';

const IGN = {
  wms: 'https://data.geopf.fr/wms-r/wms',
  altimetry: 'https://data.geopf.fr/altimetrie/1.0/calcul/alti/rest/elevationLine.json',
  bbox4326: [-0.625, 42.965, -0.520, 43.030],
  altResource: 'ign_rge_alti_wld'
};

function mercator(lon, lat) {
  const x = lon * 20037508.34 / 180;
  let y = Math.log(Math.tan((90 + lat) * Math.PI / 360)) / (Math.PI / 180);
  y = y * 20037508.34 / 180;
  return [x, y];
}

function ignWmsUrl() {
  const [minLon, minLat, maxLon, maxLat] = IGN.bbox4326;
  const [minX, minY] = mercator(minLon, minLat);
  const [maxX, maxY] = mercator(maxLon, maxLat);
  const params = new URLSearchParams({ SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetMap', LAYERS: 'GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2', STYLES: '', FORMAT: 'image/jpeg', TRANSPARENT: 'false', CRS: 'EPSG:3857', BBOX: `${minX},${minY},${maxX},${maxY}`, WIDTH: '720', HEIGHT: '840' });
  return `${IGN.wms}?${params.toString()}`;
}

async function toggleIgnLayer() {
  if (appState.game?.network?.enabled) { toggleNetworkTiles(); return; }
  const status = $('#ign-status');
  status.classList.remove('hidden', 'error');
  status.textContent = 'Connexion aux services cartographiques IGN…';
  const wrap = $('#map-wrap');
  const existing = $('.ign-map-image', wrap);
  if (existing) {
    existing.remove();
    wrap.classList.remove('ign-active');
    appState.ignLayerLoaded = false;
    renderMap();
    $('#toggle-ign').textContent = 'Fond IGN ↗';
    status.textContent = 'Fond cartographique IGN masqué.';
    return;
  }
  const image = document.createElement('img');
  image.className = 'ign-map-image';
  image.alt = 'Fond cartographique IGN PLAN IGN';
  image.src = ignWmsUrl();
  image.onload = () => {
    appState.ignLayerLoaded = true;
    wrap.classList.add('ign-active');
    $('#toggle-ign').textContent = 'Masquer IGN';
    status.textContent = appState.game?.network?.enabled ? 'Fond PLAN IGN chargé sous le réseau BD TOPO réel.' : 'Fond PLAN IGN chargé. Le tracé du scénario reste schématique et non géoréférencé.';
  };
  image.onerror = () => {
    image.remove();
    wrap.classList.remove('ign-active');
    status.classList.add('error');
    status.textContent = 'Le fond IGN n’a pas pu être chargé. Vérifie la connexion ou réessaie plus tard.';
  };
  wrap.prepend(image);
  status.textContent = appState.game?.network?.enabled ? 'Fond PLAN IGN chargé sous le réseau BD TOPO.' : 'Fond PLAN IGN demandé. Le réseau BD TOPO se charge depuis l’écran de préparation.';
}

function parseGpx(text) {
  const xml = new DOMParser().parseFromString(text, 'application/xml');
  if (xml.querySelector('parsererror')) throw new Error('Le fichier GPX est illisible.');
  let points = [...xml.querySelectorAll('trkpt, rtept, wpt')].map(node => ({ lon: Number(node.getAttribute('lon')), lat: Number(node.getAttribute('lat')) })).filter(point => Number.isFinite(point.lon) && Number.isFinite(point.lat));
  if (points.length < 2) throw new Error('La trace doit contenir au moins deux points GPS.');
  if (points.length > 90) {
    const reduced = [];
    for (let i = 0; i < 90; i++) reduced.push(points[Math.round(i * (points.length - 1) / 89)]);
    points = reduced;
  }
  return points;
}

async function importGpx(file) {
  const result = $('#gpx-result');
  if (!file) return;
  result.textContent = 'Lecture de la trace GPX…';
  try {
    const text = await file.text();
    const points = parseGpx(text);
    result.textContent = `${points.length} points GPS détectés. Calcul du profil IGN…`;
    const body = {
      lon: points.map(point => point.lon).join('|'),
      lat: points.map(point => point.lat).join('|'),
      resource: IGN.altResource,
      delimiter: '|',
      indent: 'false',
      measures: 'false',
      zonly: 'false'
    };
    const response = await fetch(IGN.altimetry, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' }, body: JSON.stringify(body) });
    if (!response.ok) throw new Error(`API IGN indisponible (${response.status}).`);
    const data = await response.json();
    const elevations = (data.elevations || []).map(entry => Number(entry.z)).filter(value => Number.isFinite(value) && value > -1000);
    if (elevations.length < 2) throw new Error('Aucune altitude exploitable n’a été retournée pour cette trace.');
    const positive = elevations.slice(1).reduce((sum, value, index) => sum + Math.max(0, value - elevations[index]), 0);
    const negative = elevations.slice(1).reduce((sum, value, index) => sum + Math.max(0, elevations[index] - value), 0);
    const length = points.slice(1).reduce((sum, point, index) => sum + haversine(points[index], point), 0);
    const sampled = elevations.length > 14 ? Array.from({ length: 14 }, (_, i) => elevations[Math.round(i * (elevations.length - 1) / 13)]) : elevations;
    appState.importedGpxProfile = { labels: sampled.map((_, i) => `${Math.round(i / Math.max(1, sampled.length - 1) * length)}k`), alt: sampled, up: positive, down: negative, length, title: 'TRACE GPX · IGN' };
    renderProfile(appState.importedGpxProfile);
    result.textContent = `Profil calculé : ${fmt(length)} km · +${fmt(positive, 0)} m / −${fmt(negative, 0)} m. Source altimétrique : ${IGN.altResource}.`;
  } catch (error) {
    console.error(error);
    result.textContent = `${error.message} Le profil schématique du jeu reste affiché.`;
  }
}

function haversine(a, b) {
  const rad = value => value * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const lat1 = rad(a.lat), lat2 = rad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export { IGN, mercator, ignWmsUrl, toggleIgnLayer, parseGpx, importGpx, haversine };

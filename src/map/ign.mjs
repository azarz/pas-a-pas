/**
 * map/ign.mjs
 * Responsabilité : IGN, mercator, ignWmsUrl, toggleIgnLayer, haversine.
 */
import { appState } from '../core/state.mjs';
import { $ } from '../core/dom.mjs';
import { renderMap, toggleNetworkTiles } from './network-map.mjs';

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

function haversine(a, b) {
  const rad = value => value * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const lat1 = rad(a.lat), lat2 = rad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export { IGN, mercator, ignWmsUrl, toggleIgnLayer, haversine };

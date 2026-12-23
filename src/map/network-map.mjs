/**
 * map/network-map.mjs
 * Responsabilité : OPTION_COLORS, IGN_TILES, EMPTY_COLLECTION, MAP_PADDING, lonLat, lineFeature, loadMapLibre, addNetworkLayers, createNetworkMap, makeMarkerElement, addMarker, pointInView, resetNetworkMap, loadNetworkData, syncNetworkMap, aroundStartBounds, overviewBounds, extendNetworkMap, applyNetworkMap, renderOptionMarkers, applyHighlight, setMapHover, setNetworkOptions, revealOptions, bindMapControls, toggleNetworkTiles, syncTilesUi, renderNetworkMap, renderMap.
 */
import { appState } from '../core/state.mjs';
import { TrailNetwork } from '../network/trail-network.mjs';
import { PasEvents } from '../game/event-catalog.mjs';
import { maplibregl } from './maplibre.mjs';
import { $, $$, escapeHTML, fmt } from '../core/dom.mjs';
import { ROUTE } from '../game/content.mjs';
import { currentNode } from '../game/context.mjs';
import { terrainKindNow } from '../game/context.mjs';
import { MAP_POINTS, remainingNetworkPath } from '../game/network-plan.mjs';
import { showToast } from '../ui/inventory.mjs';

const OPTION_COLORS = ['#d1495b', '#2a7fba', '#d9930d', '#7b4fa3'];

const IGN_TILES = 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&FORMAT=image/png&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}';

const EMPTY_COLLECTION = { type: 'FeatureCollection', features: [] };

const MAP_PADDING = { top: 44, bottom: 40, left: 40, right: 72 };

const lonLat = coord => [Math.round(coord[0] * 1e6) / 1e6, Math.round(coord[1] * 1e6) / 1e6];

const lineFeature = (coords, properties = {}) => ({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates: coords.map(lonLat) } });

function loadMapLibre() {
  return Promise.resolve(maplibregl);
}

function addNetworkLayers(map) {
  for (const id of ['network', 'plan', 'walked', 'remaining', 'highlight', 'junctions']) map.addSource(id, { type: 'geojson', data: EMPTY_COLLECTION });
  const round = { 'line-cap': 'round', 'line-join': 'round' };
  const widthAt = (a, b) => ['interpolate', ['linear'], ['zoom'], 10, a, 16, b];
  map.addLayer({ id: 'network-base', type: 'line', source: 'network', layout: round, paint: { 'line-color': '#2f5d3a', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.8, 14, 1.5, 17, 2.6], 'line-opacity': 0.8 } });
  map.addLayer({ id: 'plan-line', type: 'line', source: 'plan', layout: round, paint: { 'line-color': '#e27d4a', 'line-width': widthAt(4, 10), 'line-opacity': 0.36 } });
  map.addLayer({ id: 'walked-casing', type: 'line', source: 'walked', layout: round, paint: { 'line-color': '#ffffff', 'line-width': widthAt(5, 9), 'line-opacity': 0.9 } });
  map.addLayer({ id: 'walked-line', type: 'line', source: 'walked', layout: round, paint: { 'line-color': '#2f7a45', 'line-width': widthAt(2.8, 5.2) } });
  map.addLayer({ id: 'remaining-line', type: 'line', source: 'remaining', layout: { 'line-join': 'round' }, paint: { 'line-color': '#bd4f1f', 'line-width': widthAt(2, 3.6), 'line-dasharray': [2, 1.6] } });
  map.addLayer({ id: 'highlight-casing', type: 'line', source: 'highlight', layout: round, paint: { 'line-color': '#ffffff', 'line-width': widthAt(9, 14), 'line-opacity': 0.95 } });
  map.addLayer({ id: 'highlight-line', type: 'line', source: 'highlight', layout: round, paint: { 'line-color': ['get', 'color'], 'line-width': widthAt(5, 8) } });
  map.addLayer({ id: 'junction-dots', type: 'circle', source: 'junctions', minzoom: 12.5, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 12.5, 1.6, 17, 3.4], 'circle-color': '#4f7a57', 'circle-opacity': 0.75 } });
}

function createNetworkMap() {
  if (appState.mapState.map) return Promise.resolve(appState.mapState.map);
  if (appState.mapState.creating) return appState.mapState.creating;
  appState.mapState.creating = loadMapLibre().then(lib => new Promise((resolve, reject) => {
    appState.mapState.lib = lib;
    const map = new lib.Map({
      container: 'maplibre-map',
      style: {
        version: 8,
        sources: { ign: { type: 'raster', tiles: [window.PAS_TILE_URL || IGN_TILES], tileSize: 256, minzoom: 0, maxzoom: 18, attribution: '© IGN — PLAN IGN V2' } },
        layers: [
          { id: 'background', type: 'background', paint: { 'background-color': '#edf1e8' } },
          { id: 'ign', type: 'raster', source: 'ign', layout: { visibility: appState.mapState.tilesOn ? 'visible' : 'none' } }
        ]
      },
      center: [-0.6, 43.0], zoom: 10, minZoom: 4, maxZoom: 19.5,
      dragRotate: false, pitchWithRotate: false, touchPitch: false, renderWorldCopies: false,
      fadeDuration: 120, attributionControl: { compact: true }
    });
    map.touchZoomRotate.disableRotation();
    map.addControl(new lib.ScaleControl({ maxWidth: 90, unit: 'metric' }), 'bottom-left');
    map.on('data', event => { if (event.sourceId === 'ign' && event.tile) appState.mapState.tileLoads++; });
    map.on('error', event => {
      if (event.sourceId !== 'ign') return;
      appState.mapState.tileErrors++;
      if (appState.mapState.tileErrors >= 4 && !appState.mapState.tileLoads && !appState.mapState.warned) {
        appState.mapState.warned = true;
        showToast('Fond IGN indisponible : le réseau reste affiché sur fond neutre.');
      }
    });
    map.once('load', () => {
      try { addNetworkLayers(map); } catch (error) { reject(error); return; }
      bindMapControls(map);
      appState.mapState.map = map; appState.mapState.ready = true;
      resolve(map);
    });
  })).catch(error => {
    appState.mapState.failed = true; appState.mapState.creating = null;
    console.error('Carte interactive :', error);
    const status = $('#ign-status');
    if (status) {
      status.classList.remove('hidden'); status.classList.add('error');
      status.textContent = `La carte interactive n’a pas pu démarrer (${error.message || 'WebGL indisponible ?'}). Le jeu reste jouable sans carte.`;
    }
    throw error;
  });
  return appState.mapState.creating;
}

function makeMarkerElement(inner) {
  const element = document.createElement('div');
  element.className = 'mk';
  element.innerHTML = inner;
  return element;
}

function addMarker(lngLat, inner) {
  const marker = new appState.mapState.lib.Marker({ element: makeMarkerElement(inner), anchor: 'center' }).setLngLat(lngLat).addTo(appState.mapState.map);
  return marker;
}

function pointInView(lngLat, margin = 36) {
  const map = appState.mapState.map;
  const point = map.project(lngLat);
  const box = map.getContainer().getBoundingClientRect();
  const width = box.width || map.getCanvas().clientWidth, height = box.height || map.getCanvas().clientHeight;
  return point.x >= margin && point.x <= width - margin && point.y >= margin && point.y <= height - margin;
}

function resetNetworkMap() {
  for (const entry of appState.mapState.markers.waypoints) entry.marker.remove();
  for (const marker of appState.mapState.markers.options) marker.remove();
  appState.mapState.markers.current?.remove();
  appState.mapState.markers = { current: null, waypoints: [], options: [] };
  appState.mapState.net = null; appState.mapState.options = []; appState.mapState.hover = null; appState.mapState.current = null; appState.mapState.planBounds = null;
  if (appState.mapState.ready) {
    // Lots de réseau ajoutés pendant une partie libre : retirés avec leurs couches.
    for (const id of appState.mapState.batches || []) {
      for (const layer of [`${id}-line`, `${id}-dots`]) if (appState.mapState.map.getLayer(layer)) appState.mapState.map.removeLayer(layer);
      for (const source of [id, `${id}-j`]) if (appState.mapState.map.getSource(source)) appState.mapState.map.removeSource(source);
    }
    for (const id of ['network', 'plan', 'walked', 'remaining', 'highlight', 'junctions']) appState.mapState.map.getSource(id).setData(EMPTY_COLLECTION);
  }
  appState.mapState.batches = [];
}

function loadNetworkData(map, net, graph) {
  const pendingOptions = appState.mapState.options;
  resetNetworkMap();
  appState.mapState.options = pendingOptions; // les options du carrefour courant ont déjà été calculées par renderChoices
  const edges = [];
  for (const edge of TrailNetwork.allEdges()) if (!edge.virtual) edges.push(lineFeature(edge.coords, { kind: edge.kind }));
  map.getSource('network').setData({ type: 'FeatureCollection', features: edges });
  const planCoords = net.free ? [] : TrailNetwork.pathCoords(net.plan.path);
  map.getSource('plan').setData(net.free ? EMPTY_COLLECTION : lineFeature(planCoords));
  map.getSource('junctions').setData({ type: 'FeatureCollection', features: Object.values(graph.nodes).filter(node => node.edges.length >= 3).map(node => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: lonLat([node.lon, node.lat]) } })) });
  appState.mapState.planBounds = net.free ? aroundStartBounds(net) : (() => { const lons = planCoords.map(c => c[0]), lats = planCoords.map(c => c[1]); return [[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]]; })();
  net.waypoints.forEach(waypoint => {
    const node = TrailNetwork.node(waypoint.nodeId);
    if (!node) return;
    const label = waypoint.key === 'finish' ? '' : `<span class="mk-label">${escapeHTML(waypoint.name)}</span>`;
    appState.mapState.markers.waypoints.push({ key: waypoint.key, marker: addMarker(lonLat([node.lon, node.lat]), `<span class="mk-wp"></span>${label}`) });
  });
  map.resize();
  map.fitBounds(appState.mapState.planBounds, { padding: MAP_PADDING, duration: 0, maxZoom: 17 });
  appState.mapState.net = net;
}

function syncNetworkMap(map) {
  const net = appState.game?.network;
  if (!net?.enabled) return;
  const graph = TrailNetwork.getGraph();
  if (appState.mapState.net !== net) loadNetworkData(map, net, graph);
  const walked = net.visitedEdgeIds.map(id => TrailNetwork.edge(id)).filter(Boolean).map(edge => edge.coords.map(lonLat));
  map.getSource('walked').setData({ type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: walked } });
  const remaining = net.free ? null : remainingNetworkPath();
  map.getSource('remaining').setData(remaining ? lineFeature(TrailNetwork.pathCoords(remaining)) : EMPTY_COLLECTION);
  const node = TrailNetwork.node(net.currentNodeId);
  if (!node) return;
  appState.mapState.current = lonLat([node.lon, node.lat]);
  if (!appState.mapState.markers.current) appState.mapState.markers.current = addMarker(appState.mapState.current, '<span class="mk-current"></span>');
  else appState.mapState.markers.current.setLngLat(appState.mapState.current);
  const targetKey = net.waypoints[net.targetIndex]?.key;
  for (const { key, marker } of appState.mapState.markers.waypoints) {
    const el = marker.getElement().firstElementChild;
    el.classList.toggle('passed', net.reachedWaypoints.includes(key));
    el.classList.toggle('active', key === targetKey || key === 'start');
  }
  renderOptionMarkers();
  // La carte ne suit le joueur que s'il sort du cadre (ou si les options n'y tiennent plus) : un zoom choisi n'est pas écrasé.
  if (appState.mapState.options.length) revealOptions();
  else if (!pointInView(appState.mapState.current, 40)) map.easeTo({ center: appState.mapState.current, duration: 450 });
}

function aroundStartBounds(net) {
  const node = TrailNetwork.node(net.waypoints[0].nodeId);
  const dLat = 0.0055, dLon = 0.0055 / Math.cos(node.lat * Math.PI / 180);
  return [[node.lon - dLon, node.lat - dLat], [node.lon + dLon, node.lat + dLat]];
}

function overviewBounds() {
  const net = appState.game?.network;
  if (!net?.free) return appState.mapState.planBounds;
  const points = net.traversedNodeIds.map(id => TrailNetwork.node(id)).filter(Boolean);
  if (points.length < 2) return aroundStartBounds(net);
  return [[Math.min(...points.map(p => p.lon)), Math.min(...points.map(p => p.lat))], [Math.max(...points.map(p => p.lon)), Math.max(...points.map(p => p.lat))]];
}

function extendNetworkMap(result) {
  if (!appState.mapState.ready || !result?.addedEdgeIds?.length) return;
  const id = `ext-${result.generation}`;
  const edges = [], junctionIds = new Set();
  for (const edgeId of result.addedEdgeIds) {
    const edge = TrailNetwork.edge(edgeId);
    if (!edge || edge.virtual) continue;
    edges.push(lineFeature(edge.coords, { kind: edge.kind }));
    for (const nodeId of [edge.from, edge.to]) if (TrailNetwork.node(nodeId).edges.length >= 3) junctionIds.add(nodeId);
  }
  const map = appState.mapState.map;
  map.addSource(id, { type: 'geojson', data: { type: 'FeatureCollection', features: edges } });
  map.addSource(`${id}-j`, { type: 'geojson', data: { type: 'FeatureCollection', features: [...junctionIds].map(nodeId => { const n = TrailNetwork.node(nodeId); return { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: lonLat([n.lon, n.lat]) } }; }) } });
  // Les nouvelles couches se glissent sous l'itinéraire, le parcouru et les surbrillances.
  map.addLayer({ id: `${id}-line`, type: 'line', source: id, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#2f5d3a', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.8, 14, 1.5, 17, 2.6], 'line-opacity': 0.8 } }, 'plan-line');
  map.addLayer({ id: `${id}-dots`, type: 'circle', source: `${id}-j`, minzoom: 12.5, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 12.5, 1.6, 17, 3.4], 'circle-color': '#4f7a57', 'circle-opacity': 0.75 } }, 'highlight-casing');
  appState.mapState.batches.push(id);
}

function applyNetworkMap() {
  if (!appState.game?.network?.enabled) return;
  createNetworkMap()
    .then(map => { if (appState.game?.network?.enabled) syncNetworkMap(map); })
    .catch(error => { if (!appState.mapState.failed) console.error('Synchronisation de la carte :', error); });
}

function renderOptionMarkers() {
  if (!appState.mapState.ready) return;
  for (const marker of appState.mapState.markers.options) marker.remove();
  appState.mapState.markers.options = appState.mapState.options.map(option => {
    const marker = addMarker(option.end, `<span class="mk-badge" style="--c:${option.color}">${option.number}</span>`);
    marker.optionIndex = option.index;
    return marker;
  });
  applyHighlight();
}

function applyHighlight() {
  if (!appState.mapState.ready) return;
  const hovered = appState.mapState.options.find(option => option.index === appState.mapState.hover);
  appState.mapState.map.getSource('highlight').setData(hovered ? lineFeature(hovered.coords, { color: hovered.color }) : EMPTY_COLLECTION);
  for (const marker of appState.mapState.markers.options) marker.getElement().firstElementChild.classList.toggle('on', marker.optionIndex === appState.mapState.hover);
}

function setMapHover(index) {
  appState.mapState.hover = index;
  applyHighlight();
}

function setNetworkOptions(options) {
  if (!appState.game?.network?.enabled) return;
  appState.mapState.options = options.filter(option => option.nodeIds?.length && option.edgeIds?.length).map(option => {
    const coords = TrailNetwork.pathCoords({ nodeIds: option.nodeIds, edgeIds: option.edgeIds });
    return { ...option, coords, end: lonLat(coords[coords.length - 1]) };
  });
  appState.mapState.hover = null;
  if (appState.mapState.ready && appState.mapState.net === appState.game.network) renderOptionMarkers();
}

function revealOptions() {
  const map = appState.mapState.map;
  if (!map || !appState.mapState.options.length || !appState.mapState.current) return;
  const points = [appState.mapState.current, ...appState.mapState.options.map(option => option.end)];
  if (points.every(point => pointInView(point, 30))) return;
  const bounds = points.reduce((box, p) => [[Math.min(box[0][0], p[0]), Math.min(box[0][1], p[1])], [Math.max(box[1][0], p[0]), Math.max(box[1][1], p[1])]], [[Infinity, Infinity], [-Infinity, -Infinity]]);
  const zoom = map.getZoom();
  const camera = map.cameraForBounds(bounds, { padding: { top: 60, bottom: 60, left: 60, right: 60 }, maxZoom: zoom });
  if (camera && camera.zoom >= zoom - 1.58) map.easeTo({ center: camera.center, zoom: Math.min(camera.zoom, zoom), duration: 450 });
  else map.easeTo({ center: appState.mapState.current, duration: 450 });
}

function bindMapControls(map) {
  $$('#map-controls button').forEach(button => button.addEventListener('click', () => {
    const action = button.dataset.map;
    if (action === 'in') map.zoomIn({ duration: 300 });
    else if (action === 'out') map.zoomOut({ duration: 300 });
    else if (action === 'all') map.fitBounds(overviewBounds(), { padding: MAP_PADDING, duration: 500, maxZoom: 17 });
    else if (action === 'here' && appState.mapState.current) {
      const points = [appState.mapState.current, ...appState.mapState.options.map(option => option.end)];
      if (points.length > 1) {
        const bounds = points.reduce((box, p) => [[Math.min(box[0][0], p[0]), Math.min(box[0][1], p[1])], [Math.max(box[1][0], p[0]), Math.max(box[1][1], p[1])]], [[Infinity, Infinity], [-Infinity, -Infinity]]);
        map.fitBounds(bounds, { padding: { top: 70, bottom: 70, left: 70, right: 70 }, duration: 500, maxZoom: 17 });
      } else map.easeTo({ center: appState.mapState.current, zoom: Math.max(map.getZoom(), 14), duration: 500 });
    }
  }));
}

function toggleNetworkTiles() {
  appState.mapState.tilesOn = !appState.mapState.tilesOn;
  syncTilesUi();
  if (appState.mapState.ready) appState.mapState.map.setLayoutProperty('ign', 'visibility', appState.mapState.tilesOn ? 'visible' : 'none');
  const status = $('#ign-status');
  status.classList.remove('hidden', 'error');
  status.textContent = appState.mapState.tilesOn ? 'Fond PLAN IGN affiché sous le réseau BD TOPO.' : 'Fond IGN masqué : seul le réseau BD TOPO est affiché.';
}

function syncTilesUi() {
  $('#map-wrap')?.classList.toggle('tiles-on', appState.mapState.tilesOn);
  const button = $('#toggle-ign');
  if (button) button.textContent = appState.mapState.tilesOn ? 'Masquer le fond IGN' : 'Afficher le fond IGN';
}

function renderNetworkMap() {
  const graph = TrailNetwork.getGraph();
  const wrap = $('#map-wrap');
  wrap?.classList.add('network-mode');
  const mapTitle = $('.route-panel .panel-title h3');
  if (mapTitle) mapTitle.textContent = 'Réseau pédestre IGN';
  if (!graph) return;
  const net = appState.game.network;
  syncTilesUi();
  const nodeAlt = currentNode().altitude;
  $('#map-altitude').textContent = Number.isFinite(nodeAlt) ? `${fmt(nodeAlt, 0)} m` : '—';
  $('#map-distance').textContent = net.free ? `${fmt(net.distanceKm)} km parcourus` : `${fmt(net.distanceKm)} / ${fmt(net.plannedKm)} km`;
  $('#map-terrain').textContent = (PasEvents.CONTEXT_LABELS[terrainKindNow()] || '—');
  $('.map-legend').innerHTML = net.free
    ? '<span><i class="lg lg-base"></i> Réseau IGN</span><span><i class="lg lg-walked"></i> Parcouru</span><span><i class="legend-dot"></i> Position</span>'
    : '<span><i class="lg lg-base"></i> Réseau IGN</span><span><i class="lg lg-plan"></i> Itinéraire proposé</span><span><i class="lg lg-walked"></i> Parcouru</span><span><i class="lg lg-rest"></i> À faire</span><span><i class="legend-dot"></i> Position</span>';
  const status = $('#ign-status');
  if (status && !appState.mapState.failed) {
    status.classList.remove('hidden', 'error');
    status.classList.add('network-status');
    status.textContent = `${graph.stats.edgeCount.toLocaleString('fr-FR')} tronçons BD TOPO · ${graph.stats.junctionCount.toLocaleString('fr-FR')} intersections · altitudes ${graph.elevation} · source ${net.source}${net.free ? ` · ${TrailNetwork.loadedTileCount()} zones chargées${net.loading ? ' · chargement des chemins alentour…' : ''}` : ''}. Zoom : molette, boutons ou double-clic ; survole une option pour voir son tronçon.`;
  }
  applyNetworkMap();
}

function renderMap() {
  if (appState.game.network?.enabled) { renderNetworkMap(); return; }
  $('#map-wrap')?.classList.remove('network-mode');
  const mapTitle = $('.route-panel .panel-title h3');
  if (mapTitle) mapTitle.textContent = 'Carte du parcours';
  $('#route-map')?.setAttribute('aria-label', 'Carte schématique de l’itinéraire de randonnée');
  $('.map-legend').innerHTML = '<span><i class="legend-line"></i> Itinéraire prévu</span><span><i class="legend-dot"></i> Position</span>';
  const path = MAP_POINTS.map(pair => pair.join(',')).join(' ');
  const routeLayer = $('#map-route-layer');
  routeLayer.innerHTML = `<polyline points="${path}" fill="none" stroke="#fbfff4" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" opacity=".8"/><polyline id="route-base" points="${path}" fill="none" stroke="#577c59" stroke-width="3" stroke-dasharray="6 5" stroke-linecap="round" stroke-linejoin="round"/>`;
  const active = appState.game.nodeIndex;
  $('#map-markers').innerHTML = MAP_POINTS.map((pair, index) => {
    const [x, y] = pair; const node = ROUTE[index];
    const done = index < active; const current = index === active;
    return `<g><circle cx="${x}" cy="${y}" r="${current ? 8 : 5}" fill="${current ? '#bd7959' : done ? '#66846b' : '#f9fbf4'}" stroke="${current ? '#fff9ed' : '#779178'}" stroke-width="${current ? 2.5 : 1.7}"/><text x="${x + 10}" y="${y - 7}" class="map-label" font-size="${current ? 10 : 8}" fill="#526651" font-family="DM Mono, monospace">${escapeHTML(node.short)}</text>${current ? `<circle cx="${x}" cy="${y}" r="13" fill="none" stroke="#bd7959" stroke-width="1" opacity=".6"/>` : ''}</g>`;
  }).join('');
  $('#map-altitude').textContent = Number.isFinite(currentNode().altitude) ? `${fmt(currentNode().altitude, 0)} m` : '—';
  const mapGoalKm = appState.game.network?.enabled ? appState.game.network.plannedKm : appState.game.goal === 'bergout' ? 6 : appState.game.goal === 'hourquet' ? 14 : 29.6;
  $('#map-distance').textContent = `${fmt(appState.game.totalKm)} / ${fmt(mapGoalKm)} km`;
  $('#map-terrain').textContent = 'Montagne';
}

export { OPTION_COLORS, IGN_TILES, EMPTY_COLLECTION, MAP_PADDING, lonLat, lineFeature, loadMapLibre, addNetworkLayers, createNetworkMap, makeMarkerElement, addMarker, pointInView, resetNetworkMap, loadNetworkData, syncNetworkMap, aroundStartBounds, overviewBounds, extendNetworkMap, applyNetworkMap, renderOptionMarkers, applyHighlight, setMapHover, setNetworkOptions, revealOptions, bindMapControls, toggleNetworkTiles, syncTilesUi, renderNetworkMap, renderMap };

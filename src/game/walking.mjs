/**
 * game/walking.mjs
 * Responsabilité : captureVitals, WALK_ACTIONS, walkSpeedOf, walkGuide, planWalk, applyWalk, ensureFreeCoverage, onNetworkExtended, activateChoice.
 */
import { TrailNetwork } from '../network/trail-network.mjs';
import { appState } from '../core/state.mjs';
import { performChoice } from './actions.mjs';
import { makeNetworkJunctionEvent } from './network-events.mjs';
import { loadShops } from './shops.mjs';
import { FREE_PREFETCH_M, advanceAlongPlan, plannedPathFromHere } from './network-plan.mjs';
import { extendNetworkMap } from '../map/network-map.mjs';
import { renderAll } from '../ui/game-render.mjs';
import { showToast } from '../ui/inventory.mjs';

function captureVitals() {
  return {
    global: appState.game.global, medium: appState.game.medium, short: appState.game.short,
    satiety: appState.game.satiety, hydration: appState.game.hydration, mental: appState.game.mental,
    urine: appState.game.urine, stool: appState.game.stool, heat: appState.game.heat, cold: appState.game.cold,
    elapsedMinutes: appState.game.elapsedMinutes
  };
}

const WALK_ACTIONS = { rain_walk: 1, hot_walk: 1, slow_walk: 0.6, wind_walk: 0.8, wind_force: 1.1, night_push: 0.8, pass_hikers: 1, pass_animals: 1 };

function walkSpeedOf(choice) {
  if (!appState.game?.network?.enabled || choice.action === 'network_travel' || choice.action === 'network_backtrack') return 0;
  return Number(choice.walk ?? WALK_ACTIONS[choice.action] ?? 0) || 0;
}

function walkGuide() {
  const net = appState.game.network;
  if (net.free) return TrailNetwork.walkStraight(net.currentNodeId, net.arrivalEdgeId, { maxMeters: 12000, avoidEdges: new Set(net.visitedEdgeIds) });
  return plannedPathFromHere(true)?.path || null;
}

function planWalk(choice) {
  const speed = walkSpeedOf(choice);
  if (!(speed > 0) || !(choice.minutes > 0)) return null;
  const net = appState.game.network;
  const budget = choice.minutes * speed + (net.walkResidual || 0);
  const guide = walkGuide();
  if (!guide?.edgeIds?.length) return null;
  let cumulative = 0, best = { count: 0, minutes: 0 };
  for (let i = 0; i < guide.edgeIds.length; i++) {
    const edge = TrailNetwork.edge(guide.edgeIds[i]);
    if (edge.kind === 'hors') break;   // on s'arrête devant la traversée
    cumulative += TrailNetwork.edgeMinutes(edge, edge.from === guide.nodeIds[i]);
    if (Math.abs(cumulative - budget) <= Math.abs(best.minutes - budget)) best = { count: i + 1, minutes: cumulative };
    if (cumulative > budget) break;
  }
  const nodeIds = guide.nodeIds.slice(0, best.count + 1), edgeIds = guide.edgeIds.slice(0, best.count);
  const distance = edgeIds.reduce((sum, id) => sum + TrailNetwork.edge(id).distance, 0);
  return { nodeIds, edgeIds, distance, km: distance / 1000, budget, residual: budget - best.minutes };
}

function applyWalk(walk) {
  const net = appState.game.network;
  net.walkResidual = walk.residual;
  if (!walk.edgeIds.length) return { km: 0, progress: { reached: [], skipped: [] } };
  const visitedBefore = new Set(net.visitedEdgeIds);
  net.visitedEdgeIds.push(...walk.edgeIds);
  net.traversedNodeIds.push(...walk.nodeIds.slice(1));
  net.previousNodeId = walk.nodeIds[walk.nodeIds.length - 2];
  net.arrivalEdgeId = walk.edgeIds[walk.edgeIds.length - 1];
  net.currentNodeId = walk.nodeIds[walk.nodeIds.length - 1];
  appState.game.totalKm += walk.km; net.distanceKm += walk.km;
  const progress = net.free ? { reached: [], skipped: [] } : advanceAlongPlan(walk.nodeIds, walk.edgeIds, visitedBefore);
  ensureFreeCoverage();
  return { km: walk.km, progress };
}

function ensureFreeCoverage() {
  const net = appState.game?.network;
  if (!net?.free || !net.enabled || appState.game.ended) return null;
  if (net.loading) return net.loading;
  const node = TrailNetwork.node(net.currentNodeId);
  if (!node || !TrailNetwork.missingTiles(node.lon, node.lat, FREE_PREFETCH_M).length) return null;
  let promise;
  promise = TrailNetwork.extendArea({ lon: node.lon, lat: node.lat, radiusM: FREE_PREFETCH_M })
    .then(async result => {
      if (!result || appState.game?.network !== net) return result;
      if (net.elevationWanted && result.addedEdgeIds.length) await TrailNetwork.enrichElevation({ edgeIds: new Set(result.addedEdgeIds) }).catch(() => {});
      return result;
    })
    .then(result => { if (result && appState.game?.network === net) onNetworkExtended(net, result); return result; })
    .catch(error => console.warn('Extension du réseau :', error))
    .finally(() => {
      if (net.loading === promise) net.loading = null;
      if (appState.game?.network === net) { renderAll(); ensureFreeCoverage(); }   // le joueur a pu avancer pendant le chargement
    });
  net.loading = promise;
  // Un « fin de chemin » affiché au bord de la zone annonce désormais que la suite est en cours de chargement.
  if (appState.game.activeEvent?.type === 'junction' && appState.game.activeEvent.tag === 'FIN DE CHEMIN') appState.game.activeEvent = makeNetworkJunctionEvent();
  renderAll();
  return promise;
}

function onNetworkExtended(net, result) {
  extendNetworkMap(result);
  loadShops(net);
  const node = TrailNetwork.node(net.currentNodeId);
  if (appState.game.activeEvent?.type === 'junction' && node && appState.game.activeEvent.nodeDegree !== node.edges.length) appState.game.activeEvent = makeNetworkJunctionEvent();
}

async function activateChoice(choice) {
  const net = appState.game?.network;
  if (net?.free && net.loading && choice.action === 'network_travel') {
    showToast('Chargement des chemins alentour…');
    await Promise.race([net.loading, new Promise(resolve => setTimeout(resolve, 15000))]);
    if (!appState.game || appState.game.ended || appState.game.network !== net) return;
  }
  performChoice(choice);
}

export { captureVitals, WALK_ACTIONS, walkSpeedOf, walkGuide, planWalk, applyWalk, ensureFreeCoverage, onNetworkExtended, activateChoice };

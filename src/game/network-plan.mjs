/**
 * game/network-plan.mjs
 * Responsabilité : FREE_INITIAL_MARGIN_KM, FREE_PREFETCH_M, buildFreeNetworkGame, networkFinished, buildNetworkGamePlan, MAP_POINTS, advanceAlongPlan, plannedPathFromHere, remainingNetworkPath.
 */
import { TrailNetwork } from '../network/trail-network.mjs';
import { appState } from '../core/state.mjs';
import { GAME_CONTENT } from './content.mjs';

const FREE_INITIAL_MARGIN_KM = GAME_CONTENT.freePlay.initialMarginKm;

const FREE_PREFETCH_M = GAME_CONTENT.freePlay.prefetchDistanceM;

function buildFreeNetworkGame(state) {
  const graph = TrailNetwork.getGraph();
  const free = state.freeStart;
  if (!graph || !free) throw new Error('La zone de départ n’est pas chargée.');
  const node = TrailNetwork.node(free.nodeId);
  if (!node) throw new Error('Le point de départ est introuvable dans le réseau chargé.');
  return {
    enabled: true, free: true, source: TrailNetwork.getSource(), layer: graph.layer,
    currentNodeId: node.id, previousNodeId: null, arrivalEdgeId: null, targetIndex: 0,
    waypoints: [{ key: 'start', name: free.name, targetName: free.name, nodeId: node.id, lon: node.lon, lat: node.lat, altitude: node.z, snapDistance: free.snap || 0, settlement: true, planIndex: 0 }],
    plan: { title: 'Jeu libre', path: { nodeIds: [node.id], edgeIds: [], distance: 0, cost: 0 }, stats: { distance: 0, up: 0, down: 0, minutes: 0, elevationKnown: false } },
    planEdgeIds: [], planProgress: 0, planMinutes: [0], justSkipped: [], plannedKm: 0, distanceKm: 0,
    visitedEdgeIds: [], traversedNodeIds: [node.id], edgeScenarios: {}, reachedWaypoints: ['start'],
    days: null, shape: 'free', startName: free.name, goalName: null, objectiveName: 'Jeu libre',
    elevationWanted: Boolean(state.freeElevation), loading: null, frame: null, cache: null
  };
}

function networkFinished() {
  const net = appState.game?.network;
  return Boolean(net?.enabled && !net.free && net.targetIndex >= net.waypoints.length);
}

function buildNetworkGamePlan(state) {
  const graph = TrailNetwork.getGraph();
  if (!graph) throw new Error('Le réseau IGN n’est pas chargé.');
  const itinerary = state.selected;
  if (!itinerary?.path?.nodeIds?.length) throw new Error('Aucun itinéraire sélectionné.');
  const path = itinerary.path;
  const startId = path.nodeIds[0];
  const endId = path.nodeIds[path.nodeIds.length - 1];
  const goalName = state.goal?.name || null;
  const waypoints = [];
  const add = (key, name, nodeId, extra = {}) => {
    const node = TrailNetwork.node(nodeId);
    waypoints.push({ key, name, targetName: name, nodeId, lon: node.lon, lat: node.lat, altitude: node.z, snapDistance: 0, settlement: false, ...extra });
  };
  add('start', state.start.name, startId, { snapDistance: state.start.snap || 0, settlement: true });
  if (itinerary.viaNodeId) add('via', 'Point de passage intermédiaire', itinerary.viaNodeId);
  if (itinerary.farNodeId && itinerary.farNodeId !== startId) {
    const isFinal = endId === itinerary.farNodeId;
    add('far', goalName || (isFinal ? 'Point d’arrivée' : 'Point le plus éloigné'), itinerary.farNodeId, { settlement: Boolean(goalName && state.goal.kind === 'ville'), snapDistance: state.goal?.snap || 0 });
  }
  if (endId === startId && waypoints.length > 1) add('finish', `Retour à ${state.start.name}`, startId, { settlement: true, returnLeg: true });
  if (waypoints.length < 2) throw new Error('Itinéraire trop court : aucun point de passage.');
  // Position de chaque point de passage le long de l'itinéraire prévu (dans l'ordre), pour savoir où l'on en est du plan.
  let cursor = 0;
  waypoints.forEach((waypoint, index) => {
    if (index === 0) { waypoint.planIndex = 0; return; }
    const isLast = index === waypoints.length - 1;
    const found = isLast ? path.nodeIds.length - 1 : path.nodeIds.indexOf(waypoint.nodeId, cursor + 1);
    waypoint.planIndex = found >= 0 ? found : Math.min(path.nodeIds.length - 1, cursor + 1);
    cursor = waypoint.planIndex;
  });
  const planMinutes = [0];
  path.edgeIds.forEach((edgeId, i) => {
    const edge = TrailNetwork.edge(edgeId);
    planMinutes.push(planMinutes[i] + TrailNetwork.edgeMinutes(edge, edge.from === path.nodeIds[i]));
  });
  const days = state.params.days;
  const plural = days > 1 ? 's' : '';
  return {
    enabled: true, source: TrailNetwork.getSource(), layer: graph.layer,
    currentNodeId: startId, previousNodeId: null, targetIndex: 1,
    waypoints, plan: itinerary, planEdgeIds: [...new Set(path.edgeIds)], planProgress: 0, planMinutes, justSkipped: [],
    plannedKm: itinerary.stats.distance / 1000, distanceKm: 0, visitedEdgeIds: [], traversedNodeIds: [startId], edgeScenarios: {},
    arrivalEdgeId: null, reachedWaypoints: ['start'], days, shape: state.params.shape, startName: state.start.name, goalName,
    objectiveName: goalName ? (state.params.shape === 'loop' ? `Boucle via ${goalName}` : goalName) : state.params.shape === 'loop' ? `Boucle de ${days} jour${plural}` : `Itinéraire de ${days} jour${plural}`,
    frame: null, cache: null
  };
}

const MAP_POINTS = [
  [54, 350], [92, 286], [133, 188], [158, 177], [191, 226], [237, 165], [266, 123], [265, 291], [319, 350]
];

/** Part minimale de la distance prévue à avoir marchée pour reprendre le plan plus loin. */
const MIN_WALKED_SHARE = 0.5;
const planMeters = (plan, index) => plan.edgeIds.slice(0, index).reduce((sum, id) => sum + TrailNetwork.edge(id).distance, 0);

function advanceAlongPlan(nodeIds, edgeIds, visitedBefore) {
  const net = appState.game.network;
  const plan = net.plan.path;
  const last = plan.nodeIds.length - 1;
  for (let i = 0; i < edgeIds.length; i++) {
    const u = nodeIds[i], v = nodeIds[i + 1], e = edgeIds[i], p = net.planProgress;
    if (plan.nodeIds[p] === u && plan.edgeIds[p] === e && plan.nodeIds[p + 1] === v) { net.planProgress = p + 1; continue; }
    if (visitedBefore.has(e)) continue;
    const j = plan.nodeIds.indexOf(v, p + 1);
    if (j < 0) continue;
    // Revenir au point de départ ne termine une boucle que lorsque la ligne d'arrivée est bien le prochain objectif.
    if (j === last && net.targetIndex < net.waypoints.length - 1) continue;
    // Sauter une partie du plan n'est un raccourci que si l'on a réellement assez marché : sans cela, une rue commune
    // à l'aller et au retour d'une boucle validait tout le parcours après quelques centaines de mètres.
    if (j > p + 1 && net.distanceKm * 1000 < MIN_WALKED_SHARE * planMeters(plan, j)) continue;
    net.planProgress = j;
  }
  const reached = [], skipped = [];
  while (net.targetIndex < net.waypoints.length) {
    const waypoint = net.waypoints[net.targetIndex];
    const onNode = nodeIds.includes(waypoint.nodeId);
    if (onNode) net.planProgress = Math.max(net.planProgress, waypoint.planIndex);
    else if (waypoint.planIndex > net.planProgress) break;
    net.reachedWaypoints.push(waypoint.key);
    (onNode ? reached : skipped).push(waypoint);
    net.targetIndex += 1;
  }
  if (reached.length) net.justReached = reached[reached.length - 1].key;
  net.justSkipped = skipped.map(waypoint => waypoint.name);
  return { reached, skipped };
}

function plannedPathFromHere(toEnd = false) {
  const net = appState.game.network;
  const plan = net.plan.path;
  const target = net.waypoints[net.targetIndex];
  if (!target) return null;
  const last = plan.nodeIds.length - 1;
  const progress = net.planProgress;
  const limit = Math.min(last, Math.max(target.planIndex, progress + 1));
  const endIndex = toEnd ? last : limit;
  const slice = (from, to) => {
    const edgeIds = plan.edgeIds.slice(from, to);
    return { nodeIds: plan.nodeIds.slice(from, to + 1), edgeIds, distance: edgeIds.reduce((sum, id) => sum + TrailNetwork.edge(id).distance, 0), cost: 0 };
  };
  if (plan.nodeIds[progress] === net.currentNodeId) {
    return endIndex > progress ? { path: slice(progress, endIndex), onPlan: true } : null;
  }
  // Hors plan : on cherche le nœud du plan à rejoindre qui minimise « chemin pour y aller + reste du plan jusqu'au prochain repère ».
  const penalty = new Map(net.visitedEdgeIds.map(id => [id, 5]));
  const tree = TrailNetwork.reachTree(net.currentNodeId, 'time', { penalty });
  let best = null;
  for (let j = progress; j <= limit; j++) {
    const distance = tree.dist.get(plan.nodeIds[j]);
    if (distance === undefined) continue;
    const total = distance + (net.planMinutes[limit] - net.planMinutes[j]);
    if (!best || total < best.total) best = { j, total };
  }
  if (!best) return null;
  const toPlan = TrailNetwork.pathFromTree(tree, plan.nodeIds[best.j]);
  if (!toPlan) return null;
  const joined = TrailNetwork.joinPaths(toPlan, slice(best.j, endIndex));
  return joined.edgeIds.length ? { path: joined, onPlan: false, rejoinIndex: best.j } : null;
}

function remainingNetworkPath() {
  const net = appState.game.network;
  const key = `${net.currentNodeId}|${net.targetIndex}|${net.visitedEdgeIds.length}|${net.planProgress}`;
  if (net.remainingKey === key) return net.remainingPath;
  const fromPlan = plannedPathFromHere(true);
  if (fromPlan) { net.remainingKey = key; net.remainingPath = fromPlan.path; return fromPlan.path; }
  const visited = new Set(net.visitedEdgeIds);
  const parts = [];
  let from = net.currentNodeId;
  for (let i = net.targetIndex; i < net.waypoints.length; i++) {
    const leg = TrailNetwork.shortestPath(from, net.waypoints[i].nodeId, 'time', { penalizeEdgeIds: visited, factor: 5 });
    if (!leg) break;
    parts.push(leg);
    leg.edgeIds.forEach(id => visited.add(id));
    from = net.waypoints[i].nodeId;
  }
  net.remainingKey = key;
  net.remainingPath = parts.length ? TrailNetwork.joinPaths(...parts) : null;
  return net.remainingPath;
}

export { FREE_INITIAL_MARGIN_KM, FREE_PREFETCH_M, buildFreeNetworkGame, networkFinished, buildNetworkGamePlan, MAP_POINTS, advanceAlongPlan, plannedPathFromHere, remainingNetworkPath };

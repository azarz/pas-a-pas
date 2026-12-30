/**
 * Carrefours du réseau pédestre : aléas de tronçon, orientation et choix de branche.
 */
import { TrailNetwork } from '../network/trail-network.mjs';
import { appState } from '../core/state.mjs';
import { fmt } from '../core/dom.mjs';
import { random } from '../core/random.mjs';
import { dayNumber } from './context.mjs';
import { plannedPathFromHere } from './network-plan.mjs';
import { makeArrivalEvent } from './arrival-event.mjs';
import { makeOffTrailEvent } from './offtrail.mjs';


function networkHazardFor(edge) {
  const network = appState.game.network;
  if (Object.prototype.hasOwnProperty.call(network.edgeScenarios, edge.id)) return network.edgeScenarios[edge.id];
  const wet = appState.game.weather.rain || appState.game.season === 'autumn' || appState.game.season === 'winter';
  if (edge.accessDifficulty) { network.edgeScenarios[edge.id] = 'access-difficult'; return 'access-difficult'; }
  const roll = random();
  let hazard = 'none';
  if (edge.kind === 'sentier' && wet && roll < 0.18) hazard = 'mud';
  else if (edge.kind === 'sentier' && roll < 0.11) hazard = 'stones';
  else if (edge.kind === 'chemin' && wet && roll < 0.14) hazard = 'mud';
  else if (edge.kind === 'chemin' && roll < 0.09) hazard = 'herd';
  else if (edge.kind === 'route' && roll < (edge.busy ? 0.14 : 0.05)) hazard = 'traffic';
  else if (edge.distance > 850 && roll < 0.07) hazard = 'fallen-tree';
  network.edgeScenarios[edge.id] = hazard;
  return hazard;
}

function networkHazardInfo(hazard) {
  return ({
    'access-difficult': { label: 'passage difficile', delay: 18, effort: 9, risk: 0.11, detail: 'La BD TOPO signale ici un passage difficile pour les piétons ; cette indication est descriptive et ne garantit pas les conditions actuelles.' },
    mud: { label: 'boue', delay: 12, effort: 5, risk: 0.055, detail: 'Le sol est gras et les appuis demandent de l’attention.' },
    stones: { label: 'pierres instables', delay: 8, effort: 7, risk: 0.09, detail: 'Quelques pierres roulent sous les chaussures dans ce passage.' },
    traffic: { label: 'circulation dense', delay: 4, effort: 0, risk: 0.02, detail: 'Une route passante : il faut longer la chaussée avec prudence.' },
    herd: { label: 'troupeau', delay: 10, effort: 0, risk: 0.015, detail: 'Un troupeau occupe une partie du chemin ; il faudra le contourner calmement.' },
    'fallen-tree': { label: 'arbre tombé', delay: 15, effort: 4, risk: 0.035, detail: 'Un arbre tombé oblige à franchir un petit obstacle en bordure du sentier.' }
  })[hazard] || { label: 'passage libre', delay: 0, effort: 0, risk: 0.0002, detail: 'Aucun aléa particulier n’est signalé sur ce tronçon.' };
}

function edgeCostForGame(edge, mode) {
  const factors = mode === 'footpath'
    ? { sentier: 0.9, chemin: 1.0, empierr: 1.42, escalier: 1.32, route: 2.0 }
    : { sentier: 1.0, chemin: 1.05, empierr: 1.22, escalier: 1.35, route: 1.75 };
  return edge.distance * (factors[edge.kind] || 1.2);
}

function compassName(from, edge) {
  const points = edge.from === from.id ? edge.coords : [...edge.coords].reverse();
  const k = Math.cos(from.lat * Math.PI / 180);
  let target = points[points.length - 1];
  for (const point of points.slice(1)) { target = point; if (Math.hypot((point[0] - from.lon) * k, point[1] - from.lat) >= 0.0005) break; }
  const bearing = (Math.atan2((target[0] - from.lon) * k, target[1] - from.lat) * 180 / Math.PI + 360) % 360;
  return ['nord', 'nord-est', 'est', 'sud-est', 'sud', 'sud-ouest', 'ouest', 'nord-ouest'][Math.round(bearing / 45) % 8];
}

function ringAdjustedLabel(label, arrivalEdgeId, edge, mode) {
  if (mode !== 'branch') return label;
  const arrival = arrivalEdgeId ? TrailNetwork.edge(arrivalEdgeId) : null;
  if (edge.ring) return arrival?.ring ? 'Continuer sur le rond-point' : 'Prendre le rond-point';
  return arrival?.ring ? 'Sortir du rond-point' : label;
}

function makeNetworkJunctionEvent() {
  const network = appState.game.network;
  const current = TrailNetwork.node(network.currentNodeId);
  if (!current) return makeArrivalEvent();
  const free = Boolean(network.free);
  const target = free ? null : network.waypoints[network.targetIndex];
  if (!free && !target) return makeArrivalEvent();
  if (!free && network.plan.path.nodeIds[network.planProgress] === current.id) {
    const next = TrailNetwork.edge(network.plan.path.edgeIds[network.planProgress]);
    if (next?.kind === 'hors') return makeOffTrailEvent(next);
  }
  const reached = network.justReached;
  network.justReached = null;

  const strategies = [
    { mode: 'direct', label: 'Suivre la variante la plus directe' },
    { mode: 'footpath', label: 'Privilégier les sentiers pédestres' },
    { mode: 'easy', label: 'Privilégier les chemins plus roulants' }
  ];
  const candidates = [];
  const plan = network.plan.path;
  const onPlanNow = !free && plan.nodeIds[network.planProgress] === current.id;
  const nextPlanEdge = onPlanNow ? plan.edgeIds[network.planProgress] : null;
  const nextPlanNode = onPlanNow ? plan.nodeIds[network.planProgress + 1] : null;
  // Les tronçons déjà parcourus sont découragés (sans être interdits) : c'est ce qui fait une vraie boucle.
  const routeOptions = { penalizeEdgeIds: new Set(network.visitedEdgeIds), factor: 5 };
  // Nœuds qui comptent : une branche qui y mène n'est jamais un cul-de-sac (objectif au bout d'une impasse, reste du plan…).
  const protectedNodes = free ? new Set() : new Set([...network.waypoints.slice(network.targetIndex).map(point => point.nodeId), ...plan.nodeIds.slice(network.planProgress)]);
  const arrivalEdgeId = network.arrivalEdgeId || null;
  // Historique : les carrefours déjà traversés redeviennent des décisions et les rues déjà parcourues sont évitées par le pilote automatique.
  const knownNodes = new Set(network.traversedNodeIds), avoidEdges = new Set(network.visitedEdgeIds);
  const here = TrailNetwork.decisionInfo(current.id, arrivalEdgeId, Infinity, protectedNodes);
  // Branches utiles : on écarte les culs-de-sac ; s'il n'en reste aucune, on montre tout plutôt que de bloquer le joueur.
  const usefulBranches = here.effective.length ? here.effective : here.all;
  const addCandidate = (path, mode, label, isPlan = false, givenSegment = null) => {
    if (!path?.edgeIds?.length) return;
    // Le segment s'arrête à la prochaine vraie décision : les petites intersections et les culs-de-sac sont traversés sans question.
    const segment = givenSegment || TrailNetwork.walkToDecision(path.nodeIds[0], path.edgeIds[0], { guide: path, targetNodeId: target?.nodeId, protectedNodes, knownNodes, avoidEdges });
    if (!segment?.edgeIds?.length) return;
    const firstEdgeId = segment.edgeIds[0];
    if (candidates.some(item => item.edgeId === firstEdgeId)) return;
    const segmentStats = TrailNetwork.getRouteStats(segment);
    const hazardDetails = [];
    let hazardDelay = 0;
    let hazardEffort = 0;
    let survival = 1;
    const hazardLabels = [];
    for (const edgeId of segment.edgeIds) {
      const edge = TrailNetwork.edge(edgeId);
      const hazard = networkHazardInfo(networkHazardFor(edge));
      hazardDelay += hazard.delay;
      hazardEffort += hazard.effort;
      survival *= (1 - hazard.risk);
      if (hazard.label !== 'passage libre') {
        if (!hazardLabels.includes(hazard.label)) hazardLabels.push(hazard.label);
        if (!hazardDetails.includes(hazard.detail)) hazardDetails.push(hazard.detail);
      }
      if (edge.restriction) hazardDetails.push(`Nature de restriction enregistrée : ${edge.restriction}${edge.restrictionDescentOnly && !edge.elevationKnown ? ' ; le sens de pente ne peut pas être contrôlé car le WFS ne fournit pas de Z pour ce tronçon' : ''}.`);
      if (edge.closure) hazardDetails.push(`Période de fermeture renseignée dans la donnée : ${edge.closure} (à vérifier pour la date de passage).`);
    }
    const minutes = Math.max(1, Math.round(segmentStats.minutes) + hazardDelay);
    const effort = Math.max(0, Math.round(segmentStats.effort + hazardEffort));
    const toNodeId = segment.nodeIds[segment.nodeIds.length - 1];
    const toNode = TrailNetwork.node(toNodeId);
    const details = hazardDetails.length ? hazardDetails.join(' ') : 'Aucun aléa particulier n’est signalé sur ce tronçon.';
    const bridge = TrailNetwork.leadsToBridge(current.id, firstEdgeId);
    candidates.push({
      bridge,
      edgeId: firstEdgeId,
      targetNodeId: toNodeId,
      segmentEdgeIds: segment.edgeIds,
      segmentNodeIds: segment.nodeIds,
      pathDistance: path.distance,
      pathCost: path.cost,
      segmentDistance: segment.distance,
      label: `${bridge && mode === 'branch' ? 'Prendre le pont' : ringAdjustedLabel(label, arrivalEdgeId, TrailNetwork.edge(firstEdgeId), mode)} · ${TrailNetwork.edge(firstEdgeId).label.toLowerCase()}${free ? ` · cap ${compassName(current, TrailNetwork.edge(firstEdgeId))}` : ''}`,
      detail: `${segment.edgeIds.length} tronçon(s) jusqu’au prochain carrefour important (${fmt(segment.distance / 1000)} km)${segment.skipped ? `, dont ${segment.skipped} intersection(s) secondaire(s) traversée(s) sans choix` : ''}. ${details}`,
      meta: free
        ? `${fmt(segment.distance / 1000)} km · ~${minutes} min${segmentStats.elevationKnown ? ` · +${fmt(segmentStats.up, 0)} m / −${fmt(segmentStats.down, 0)} m` : ''}`
        : `${fmt(segment.distance / 1000)} km · ~${minutes} min · ${fmt(path.distance / 1000)} km jusqu’à l’étape${segmentStats.elevationKnown ? ` · +${fmt(segmentStats.up, 0)} m` : ''}`,
      onPlan: isPlan || (firstEdgeId === nextPlanEdge && segment.nodeIds[1] === nextPlanNode),
      action: 'network_travel', minutes, effort, risk: Math.min(0.6, Math.max(0, 1 - survival)),
      routeMode: mode, hazard: hazardLabels.join(', ') || 'aucun', dangerous: (1 - survival) >= 0.06,
      destinationName: toNode?.edges?.length >= 3 || !target ? 'prochain carrefour' : target.name
    });
  };

  // L'option « itinéraire prévu » suit le plan depuis l'endroit où l'on est réellement, ou propose de le rejoindre.
  const planned = free ? null : plannedPathFromHere(false);
  if (planned) addCandidate(planned.path, 'time', planned.onPlan ? 'Suivre l’itinéraire prévu' : 'Rejoindre l’itinéraire prévu', true);
  for (const strategy of free ? [] : strategies) {
    const path = TrailNetwork.shortestPath(current.id, target.nodeId, strategy.mode, routeOptions);
    if (path?.edgeIds?.length) addCandidate(path, strategy.mode, strategy.label);
  }
  // Faire apparaître les autres branches utiles, même lorsqu'elles ne sont pas retenues par les calculs de plus court chemin.
  // Une branche choisie est suivie tout droit à travers les petites intersections, pas en revenant vers le plan.
  for (const branch of usefulBranches) {
    const segment = TrailNetwork.walkToDecision(current.id, branch.edgeId, { guide: null, targetNodeId: target?.nodeId, protectedNodes, knownNodes, avoidEdges });
    if (!segment?.edgeIds?.length) continue;
    if (free) { addCandidate({ ...segment, cost: 0 }, 'branch', 'Suivre ce chemin', false, segment); continue; }
    const tail = TrailNetwork.shortestPath(segment.nodeIds[segment.nodeIds.length - 1], target.nodeId, 'footpath', routeOptions);
    if (!tail) continue;
    const combined = {
      nodeIds: [...segment.nodeIds, ...tail.nodeIds.slice(1)],
      edgeIds: [...segment.edgeIds, ...tail.edgeIds],
      distance: segment.distance + tail.distance,
      cost: tail.cost
    };
    addCandidate(combined, 'branch', 'Explorer cette branche', false, segment);
  }
  // Demi-tour : le pilote automatique a pu dépasser la rue qu'on voulait prendre, et la rue d'arrivée n'est jamais une « branche ».
  // On revient en arrière jusqu'au premier carrefour déjà traversé (qui redevient une décision), c'est-à-dire là où il fallait tourner.
  let uturnChoice = null;
  if (arrivalEdgeId && TrailNetwork.edge(arrivalEdgeId)) {
    const back = TrailNetwork.walkToDecision(current.id, arrivalEdgeId, { guide: null, targetNodeId: target?.nodeId, protectedNodes, knownNodes });
    if (back?.edgeIds?.length) {
      const tail = free ? { nodeIds: [back.nodeIds[back.nodeIds.length - 1]], edgeIds: [], distance: 0, cost: 0 } : TrailNetwork.shortestPath(back.nodeIds[back.nodeIds.length - 1], target.nodeId, 'footpath', routeOptions);
      const before = candidates.length;
      if (tail) addCandidate({ nodeIds: [...back.nodeIds, ...tail.nodeIds.slice(1)], edgeIds: [...back.edgeIds, ...tail.edgeIds], distance: back.distance + tail.distance, cost: tail.cost || 0 }, 'uturn', 'Faire demi-tour', false, back);
      if (candidates.length > before) { uturnChoice = candidates.pop(); uturnChoice.detail = `Revenir sur tes pas jusqu’au prochain carrefour déjà traversé (${fmt(back.distance / 1000)} km). ${uturnChoice.detail.split('. ').slice(1).join('. ')}`.trim(); }
    }
  }
  candidates.sort((a, b) => (b.onPlan ? 1 : 0) - (a.onPlan ? 1 : 0) || (free ? b.bridge - a.bridge : 0) || a.pathDistance - b.pathDistance);

  const choices = candidates.slice(0, 4);
  const forwardCount = choices.length;   // chemins pour avancer, sans le demi-tour ni « mettre fin »
  if (uturnChoice) choices.push(uturnChoice);
  if (free) choices.push({ label: 'Mettre fin à la randonnée ici', detail: 'Terminer l’expédition et consulter le bilan : le jeu libre n’a pas d’autre fin que celle que tu choisis.', meta: 'fin de partie', action: 'finish_free', minutes: 0, effort: 0 });
  if (appState.game.medium < 48) choices.push({ label: 'Faire une pause assise au carrefour', detail: 'Récupérer l’endurance à moyen terme avant de repartir.', meta: 'pause · 15 min', action: 'rest', minutes: 15, effort: 0 });
  if (free && forwardCount === 0) {
    const loadingNote = TrailNetwork.isLoading() ? ' Le réseau voisin est en cours de chargement : un nouveau choix pourrait apparaître dans un instant.' : '';
    return {
      type: 'junction', nodeDegree: current.edges.length, kicker: 'RÉSEAU BD TOPO V3', tag: 'FIN DE CHEMIN',
      title: 'Le chemin s’arrête ici',
      description: `Aucun chemin utile ne se poursuit depuis ce point dans les données chargées.${loadingNote}`,
      context: 'Il peut s’agir d’une vraie impasse ou d’une limite des données : ce n’est pas une fermeture vérifiée sur le terrain.',
      choices: [{ label: 'Revenir sur tes pas', detail: 'Retourner vers le carrefour précédent.', meta: 'retour', action: 'network_backtrack', minutes: 5, effort: 4 }, ...choices.filter(choice => choice !== uturnChoice)]
    };
  }
  if (!forwardCount && !uturnChoice) {
    return {
      type: 'junction', kicker: 'RÉSEAU BD TOPO V3', tag: 'ITINÉRAIRE BLOQUÉ',
      title: 'Aucun chemin pédestre continu',
      description: `Le graphe ne trouve plus de liaison jusqu’à ${target.name}. Cette branche ne permet pas de terminer l’itinéraire prévu.`,
      context: 'Il s’agit d’une limite des données ou de l’emprise téléchargée, pas d’une fermeture vérifiée sur le terrain.',
      choices: [{ label: network.previousNodeId ? 'Revenir vers le carrefour précédent' : `Recalculer un retour vers ${network.startName}`, detail: 'Rechercher une liaison de retour dans le graphe chargé.', meta: 'retour', action: 'network_backtrack', minutes: 2, effort: 0 }]
    };
  }
  const skippedNames = network.justSkipped || [];
  network.justSkipped = [];
  const stageText = (reached ? `Tu viens d’atteindre ${network.waypoints.find(point => point.key === reached)?.name || 'un point de passage'}. ` : '')
    + (skippedNames.length ? `Ton raccourci te ramène sur l’itinéraire prévu : ${skippedNames.join(', ')} ${skippedNames.length > 1 ? 'sont dépassés' : 'est dépassé'} sans être visité${skippedNames.length > 1 ? 's' : ''}. ` : '');
  const atJunction = usefulBranches.length >= 2;
  const dense = here.spacing > 0;
  const dayInfo = free ? ` Jour ${dayNumber()} · ${fmt(network.distanceKm)} km parcourus.` : ` Jour ${dayNumber()} sur ${network.days} prévu${network.days > 1 ? 's' : ''}${dayNumber() > network.days ? ' : tu as dépassé la durée prévue' : ''}. Prochain repère : ${target.name}, à ${fmt((candidates[0]?.pathDistance ?? 0) / 1000)} km.`;
  return {
    type: 'junction', nodeDegree: current.edges.length, kicker: atJunction ? 'INTERSECTION · RÉSEAU BD TOPO V3' : 'PROGRESSION · RÉSEAU BD TOPO V3',
    tag: `${usefulBranches.length} DIRECTION${usefulBranches.length > 1 ? 'S' : ''} · IGN`,
    title: free ? (atJunction ? 'Plusieurs chemins se présentent' : 'Le sentier se poursuit') : reached ? `Étape atteinte : ${network.waypoints.find(point => point.key === reached)?.name || 'point de passage'}` : atJunction ? 'Plusieurs chemins se rejoignent' : 'Le sentier se poursuit',
    description: `${stageText}Les données BD TOPO définissent les tronçons et leurs jonctions. ${free ? 'Chaque choix te fait avancer jusqu’au prochain carrefour important. Aucune destination n’est fixée : tu décides où aller.' : `Chaque choix fait avancer jusqu’au prochain carrefour important ou point d’étape. Objectif suivant : ${target.name}.`}${dayInfo}`,
    context: `${dense ? 'Dans ce secteur dense, les petites intersections et les impasses sont traversées sans te demander ton avis : seuls les carrefours importants te proposent un choix. ' : ''}Les distances, géométries, natures de voies et attributs d’accès proviennent de la BD TOPO. Les obstacles temporaires et aléas météo sont simulés ; ils ne décrivent pas l’état réel du sentier.`,
    choices
  };
}

export { networkHazardFor, networkHazardInfo, edgeCostForGame, compassName, ringAdjustedLabel, makeNetworkJunctionEvent };

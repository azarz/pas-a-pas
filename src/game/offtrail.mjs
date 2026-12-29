/**
 * Événement de traversée difficile : portion de trace GPX sans chemin BD TOPO.
 */
import { TrailNetwork } from '../network/trail-network.mjs';
import { appState } from '../core/state.mjs';
import { fmt } from '../core/dom.mjs';

const SCENES = {
  'steep-down': { title: 'Descente difficile', text: 'La trace plonge hors de tout sentier dans une pente raide. Chaque appui doit être testé.', go: 'Descendre prudemment dans la pente', risk: 0.17 },
  'steep-up': { title: 'Montée raide hors sentier', text: 'La trace attaque la pente sans chemin. La montée sera lente et épuisante.', go: 'Monter lentement, droit dans la pente', risk: 0.08 },
  scree: { title: 'Un pierrier barre la route', text: 'Des blocs instables à perte de vue : la progression sera lente et pénible.', go: 'Traverser le pierrier bloc après bloc', risk: 0.13 },
  field: { title: 'La trace coupe à travers champs', text: 'Plus de chemin : herbes hautes, clôtures et fossés.', go: 'Traverser les champs', risk: 0.02 },
  forest: { title: 'Forêt sans sentier', text: 'Sous les arbres, aucun repère : ronces, troncs couchés et orientation difficile.', go: 'S’orienter à travers la forêt', risk: 0.06 }
};

export function makeOffTrailEvent(edge) {
  const net = appState.game.network;
  const plan = net.plan.path;
  const km = edge.distance / 1000;
  const scene = SCENES[edge.terrain] || SCENES.field;
  const forward = edge.from === net.currentNodeId;
  const minutes = Math.max(2, Math.round(TrailNetwork.edgeMinutes(edge, forward)));
  const effort = Math.max(2, Math.round(km * edge.effort + (forward ? edge.up : edge.down) * 0.06));
  const nodes = plan.nodeIds.slice(net.planProgress, net.planProgress + 2);
  const cross = (label, detail, extraMinutes, risk) => ({
    label, detail, action: 'network_travel', edgeId: edge.id, segmentEdgeIds: [edge.id], segmentNodeIds: nodes, targetNodeId: nodes[1],
    minutes: minutes + extraMinutes, effort, risk, dangerous: risk >= 0.06, hazard: scene.title.toLowerCase(),
    meta: `${fmt(km)} km hors sentier · ~${minutes + extraMinutes} min`
  });
  const choices = [];
  if (edge.cattle) {
    choices.push(cross('Contourner largement le troupeau', 'Un troupeau occupe le pré : tu longes la clôture à bonne distance.', 12, 0.02));
    choices.push(cross('Passer au milieu du bétail', 'Plus court, mais les bêtes surveillent chacun de tes gestes.', 0, 0.1));
  } else choices.push(cross(scene.go, 'Suivre la trace hors sentier.', 0, scene.risk));

  // Détour : rejoindre la suite de la trace uniquement par les chemins (les tronçons « hors » sont infranchissables au calcul).
  const tree = TrailNetwork.reachTree(net.currentNodeId, 'time');
  for (let j = net.planProgress + 1; j < plan.nodeIds.length; j++) {
    if (plan.nodeIds[j] === net.currentNodeId || !tree.dist.has(plan.nodeIds[j])) continue;
    const path = TrailNetwork.pathFromTree(tree, plan.nodeIds[j]);
    if (!path?.edgeIds.length) continue;
    const stats = TrailNetwork.getRouteStats(path);
    choices.push({
      label: 'Faire un détour par les chemins', detail: 'Rejoindre la trace plus loin en restant sur le réseau BD TOPO.',
      action: 'network_travel', edgeId: path.edgeIds[0], segmentEdgeIds: path.edgeIds, segmentNodeIds: path.nodeIds, targetNodeId: plan.nodeIds[j],
      minutes: Math.max(1, Math.round(stats.minutes)), effort: Math.round(stats.effort), risk: 0.001,
      meta: `${fmt(path.distance / 1000)} km · ~${Math.round(stats.minutes)} min · +${fmt(stats.up, 0)} m`
    });
    break;
  }
  if (net.previousNodeId) choices.push({ label: 'Revenir sur tes pas', detail: 'Retourner au carrefour précédent.', meta: 'retour', action: 'network_backtrack', minutes: 5, effort: 2 });
  if (appState.game.medium < 48) choices.push({ label: 'Faire une pause avant la traversée', detail: 'Récupérer avant de repartir.', meta: 'pause · 15 min', action: 'rest', minutes: 15, effort: 0 });
  return {
    type: 'junction', nodeDegree: TrailNetwork.node(net.currentNodeId).edges.length, kicker: 'HORS SENTIER · TRACE GPX', tag: 'TRAVERSÉE DIFFICILE',
    title: scene.title, description: scene.text,
    context: 'Aucun chemin BD TOPO ne suit la trace sur cette portion. Le terrain décrit est simulé et ne dit rien de sa praticabilité réelle.',
    choices
  };
}

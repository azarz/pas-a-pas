/**
 * Construction de l'événement de fin d'itinéraire, commun à la démo et au mode réseau.
 */
import { appState } from '../core/state.mjs';
import { fmt } from '../core/dom.mjs';
import { dayNumber, objectiveLabel } from './context.mjs';

function makeArrivalEvent() {
  const net = appState.game.network?.enabled ? appState.game.network : null;
  const loop = net ? net.shape === 'loop' : appState.game.goal === 'loop';
  const networkText = net
    ? `Tu as parcouru ${fmt(net.distanceKm)} km sur les tronçons BD TOPO V3 (${fmt(net.plannedKm)} km prévus) en ${dayNumber()} jour${dayNumber() > 1 ? 's' : ''}. Les variantes choisies ont réellement modifié le chemin suivi.`
    : appState.game.goal === 'loop' ? 'Tu retrouves Bedous après trois jours sur les sentiers. La fatigue est là, mais tu as terminé ton itinéraire.' : `Tu as rejoint ${objectiveLabel()}. L’objectif fixé au départ est atteint.`;
  return {
    type: 'arrival', kicker: 'OBJECTIF ATTEINT', tag: 'ÉTAPE VALIDÉE', title: loop ? 'La boucle est bouclée.' : 'Ton objectif est atteint.',
    description: networkText,
    context: 'La randonnée est terminée. Tu peux consulter le journal et le détail de ton état final.',
    choices: [{ label: 'Terminer cette randonnée', detail: 'Clore l’expédition et consulter le bilan.', meta: 'fin de partie', action: 'finish' }]
  };
}

export { makeArrivalEvent };

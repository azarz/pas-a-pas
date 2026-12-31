/**
 * game/actions.mjs
 * Responsabilité : performChoice, showFeedback, endGame.
 */
import { recordAchievements } from './achievements.mjs';
import { shortBonus } from './pause.mjs';
import { TrailNetwork } from '../network/trail-network.mjs';
import { appState } from '../core/state.mjs';
import { $, clamp, escapeHTML, fmt } from '../core/dom.mjs';
import { random } from '../core/random.mjs';
import { ROUTE } from './content.mjs';
import { clockString, currentNode, dayNumber, isNight, maxGlobal, minutesUntilSunset, objectiveLabel, objectiveTargetIndex } from './context.mjs';
import { applyEventEffect } from './event-effects.mjs';
import { makeEndOfDayEvent, makeNodeEvent } from './demo-events.mjs';
import { makeArrivalEvent } from './arrival-event.mjs';
import { makeNetworkJunctionEvent } from './network-events.mjs';
import { maybeEncounterEvent } from './context-events.mjs';
import { applyMishap, rollMishap } from './incidents.mjs';
import { consumeFood, consumeWater, fillWater, findItem, hasGear, campQuality } from './inventory.mjs';
import { advanceAlongPlan, networkFinished } from './network-plan.mjs';
import { addJournal } from './session.mjs';
import { buy, makeShopEvent, shopEventFor } from './shops.mjs';
import { GAME_CONTENT } from './content.mjs';
import { applyChoiceStatuses, drainStatusNews, updateStatuses } from './status.mjs';
import { advanceTime, sleepNight } from './time.mjs';
import { applyWalk, captureVitals, ensureFreeCoverage, planWalk, walkSpeedOf } from './walking.mjs';
import { renderAll } from '../ui/game-render.mjs';

import { buildRecap } from '../ui/recap.mjs';

function performChoice(choice) {
  if (appState.game.ended) return;
  if (choice.action === 'finish') return endGame('success');
  const mishap = rollMishap(choice);
  if (mishap === 'gameover') return;
  const beforeVitals = captureVitals();
  const beforeNode = appState.game.nodeIndex;
  const walkedBefore = appState.game.network?.visitedEdgeIds?.length || 0;
  const eventBeingResolved = appState.game.activeEvent?.type || 'junction';
  appState.game.hourEventQueued = false;
  appState.game.queuedHourlyEvent = null;
  const startTime = clockString();
  let feedback = '';
  let journalTitle = choice.label;
  let journalText = '';
  let keepNodeEvent = false;
  let preserveEvent = false;

  switch (choice.action) {
    case 'network_backtrack': {
      const from = TrailNetwork.node(appState.game.network.currentNodeId);
      const previousId = appState.game.network.previousNodeId || appState.game.network.waypoints[0]?.nodeId;
      const route = previousId ? TrailNetwork.shortestPath(from?.id, previousId, 'direct') : null;
      if (!from || !route || !route.edgeIds.length) { feedback = 'Aucun chemin de retour n’est disponible dans les données chargées. Le parcours réseau ne peut pas continuer.'; keepNodeEvent = true; break; }
      const segment = TrailNetwork.walkToDecision(route.nodeIds[0], route.edgeIds[0], { guide: route, targetNodeId: previousId });
      const stats = TrailNetwork.getRouteStats(segment);
      const backTo = TrailNetwork.node(segment.nodeIds[segment.nodeIds.length - 1]);
      const backKm = segment.distance / 1000;
      const minutes = Math.max(1, Math.round(stats.minutes));
      advanceTime(minutes, Math.max(0, Math.round(stats.effort)), 'walk');
      appState.game.totalKm += backKm;
      appState.game.network.distanceKm += backKm;
      const visitedBefore = new Set(appState.game.network.visitedEdgeIds);
      appState.game.network.visitedEdgeIds.push(...segment.edgeIds);
      appState.game.network.traversedNodeIds.push(...segment.nodeIds.slice(1));
      appState.game.network.previousNodeId = segment.nodeIds.length > 1 ? segment.nodeIds[segment.nodeIds.length - 2] : from.id;
      appState.game.network.arrivalEdgeId = segment.edgeIds.length ? segment.edgeIds[segment.edgeIds.length - 1] : null;
      appState.game.network.walkResidual = 0;
      appState.game.network.currentNodeId = backTo.id;
      if (!appState.game.network.free) advanceAlongPlan(segment.nodeIds, segment.edgeIds, visitedBefore);
      appState.game.activeEvent = networkFinished() ? makeArrivalEvent() : makeNetworkJunctionEvent();
      feedback = `Tu reviens sur ${fmt(backKm)} km de chemin pour retrouver un embranchement connu.`;
      journalText = `Retour sur le réseau BD TOPO · ${fmt(backKm)} km.`;
      break;
    }
    case 'network_travel': {
      const from = TrailNetwork.node(appState.game.network.currentNodeId);
      const edgeIds = choice.segmentEdgeIds || [choice.edgeId];
      const nodeIds = choice.segmentNodeIds || [appState.game.network.currentNodeId, choice.targetNodeId];
      const to = TrailNetwork.node(nodeIds[nodeIds.length - 1]);
      const edges = edgeIds.map(id => TrailNetwork.edge(id));
      if (!from || !to || !edges.length || edges.some(edge => !edge)) { feedback = 'Ce tronçon IGN n’est plus disponible dans le graphe chargé.'; keepNodeEvent = true; break; }
      const km = edges.reduce((sum, edge) => sum + edge.distance, 0) / 1000;
      const minutes = choice.minutes ?? Math.max(1, Math.round(edges.reduce((sum, edge) => sum + edge.distance / 1000 / (3.4 / edge.walkFactor) * 60, 0)));
      const effort = choice.effort ?? Math.max(0, Math.round(edges.reduce((sum, edge) => sum + edge.distance / 1000 * edge.effort, 0)));
      const spent = advanceTime(minutes, effort, 'walk').minutes;
      appState.game.totalKm += km;
      appState.game.network.distanceKm += km;
      const visitedBefore = new Set(appState.game.network.visitedEdgeIds);
      appState.game.network.visitedEdgeIds.push(...edgeIds);
      appState.game.network.traversedNodeIds.push(...nodeIds.slice(1));
      appState.game.network.previousNodeId = nodeIds.length > 1 ? nodeIds[nodeIds.length - 2] : from.id;
      appState.game.network.arrivalEdgeId = edgeIds.length ? edgeIds[edgeIds.length - 1] : null;
      appState.game.network.walkResidual = 0;
      appState.game.network.currentNodeId = to.id;
      const progress = appState.game.network.free ? { reached: [], skipped: [] } : advanceAlongPlan(nodeIds, edgeIds, visitedBefore);
      if (networkFinished()) appState.game.activeEvent = makeArrivalEvent();
      else appState.game.activeEvent = maybeEncounterEvent(minutes) || makeNetworkJunctionEvent();
      feedback = `Tu parcours ${edges.length} tronçon(s) BD TOPO (${fmt(km)} km) jusqu’au prochain carrefour. ${to.edges.length} branchement(s) à l’arrivée.`;
      journalText = `${edges.length} tronçon(s) · ${fmt(km)} km · ${spent} min · ${TrailNetwork.getSource()}.`;
      if (progress.skipped.length) {
        const names = progress.skipped.map(waypoint => waypoint.name).join(', ');
        feedback += ` Tu rejoins l’itinéraire prévu en évitant : ${names}.`;
        journalText += ` Raccourci : ${names} ${progress.skipped.length > 1 ? 'ne seront pas visités' : 'ne sera pas visité'}.`;
      }
      appState.game.branchHistory.push({ from: from.id, to: to.id, route: choice.label, km, minutes, source: 'BD TOPO V3' });
      ensureFreeCoverage();
      break;
    }
    case 'shop_all':
    case 'shop_water':
    case 'shop_item': {
      const name = appState.game.activeEvent.shopName;
      buy(choice); advanceTime(choice.minutes, 0, 'rest', { suppressHourly: true });
      feedback = choice.action === 'shop_item' ? `${GAME_CONTENT.foods[choice.itemId].name} dans le sac.` : choice.action === 'shop_water' ? 'Gourdes pleines.' : 'Gourdes pleines et provisions refaites.';
      journalText = `Supérette : ${feedback}`;
      appState.game.activeEvent = makeShopEvent(name, true); break;
    }
    case 'shop_leave': {
      feedback = 'Tu reprends la route.'; journalText = 'Départ de la supérette.';
      appState.game.activeEvent = makeNodeEvent(); break;
    }
    case 'finish_free': {
      endGame('free');
      return;
    }
    case 'travel': {
      const target = choice.target ?? Math.min(appState.game.nodeIndex + 1, objectiveTargetIndex());
      const from = currentNode();
      const to = ROUTE[target];
      const segmentKm = Math.max(0, to.km - from.km);
      const km = segmentKm * (choice.distanceFactor || 1);
      advanceTime(choice.minutes || 60, choice.effort || 18, 'walk');
      appState.game.totalKm += km;
      appState.game.branchHistory.push({ from: from.id, to: to.id, route: choice.label, km, minutes: choice.minutes || 60 });
      appState.game.nodeIndex = target;
      appState.game.pendingNode = true;
      appState.game.pendingHour = false;
      feedback = `Tu rejoins ${to.name}. ${fmt(km)} km supplémentaires parcourus.`;
      journalText = `${fmt(km)} km · ${choice.minutes || 60} min · altitude ${to.altitude} m. ${to.description}`;
      if (target === 6 && appState.game.goal === 'hourquet') appState.game.activeEvent = makeArrivalEvent();
      else if (target >= objectiveTargetIndex()) appState.game.activeEvent = makeArrivalEvent();
      else if (appState.game.activeEvent?.type === 'hourly') appState.game.activeEvent = makeNodeEvent();
      else appState.game.activeEvent = makeNodeEvent();
      break;
    }
    case 'shortcut': {
      const from = currentNode();
      const target = choice.target || Math.min(appState.game.nodeIndex + 1, objectiveTargetIndex());
      const to = ROUTE[target];
      const km = Math.max(0, to.km - from.km) * (choice.distanceFactor || 0.72);
      advanceTime(choice.minutes || 45, choice.effort || 30, 'hard');
      appState.game.totalKm += km;
      appState.game.branchHistory.push({ from: from.id, to: to.id, route: choice.label, km, minutes: choice.minutes || 45 });
      appState.game.nodeIndex = target;
      appState.game.branchTaken = true;
      appState.game.routeVariant = 'shortcut';
      feedback = 'La sente coupe dans la pente. Tu gagnes du temps, mais l’effort est important.';
      journalText = `Raccourci raide emprunté. ${fmt(km)} km gagnés sur un terrain instable.`;
      appState.game.activeEvent = makeNodeEvent();
      break;
    }
    case 'rest': {
      advanceTime(choice.minutes || 20, 0, 'rest');
      appState.game.short = clamp(appState.game.short + shortBonus(choice.minutes || 20), 0, 35);
      appState.game.medium = clamp(appState.game.medium + (choice.minutes || 20) * 0.42, 0, 60);
      appState.game.mental = clamp(appState.game.mental - (choice.minutes || 20) * 0.18);
      feedback = 'Tu t’assieds, relâches les épaules et récupères un peu. Les endurances à court et moyen terme remontent.';
      journalText = `Pause assise de ${choice.minutes || 20} minutes. La fatigue musculaire redescend.`;
      keepNodeEvent = true;
      break;
    }
    case 'rest_sheltered': {
      advanceTime(choice.minutes || 20, 0, 'shelter');
      const minutes = choice.minutes || 20, ratio = minutes / 20;   // effets proportionnels à la durée choisie
      appState.game.short = clamp(appState.game.short + shortBonus(minutes), 0, 35);
      appState.game.medium = clamp(appState.game.medium + 12 * ratio, 0, 60); appState.game.mental = clamp(appState.game.mental - 5 * ratio); appState.game.heat = clamp(appState.game.heat - 5 * ratio); appState.game.cold = clamp(appState.game.cold - 3 * ratio);
      feedback = 'Le relief coupe le vent. La pause est récupératrice.'; journalText = 'Pause à l’abri du vent.'; keepNodeEvent = true; break;
    }
    case 'orient': {
      advanceTime(choice.minutes || 10, 0, 'rest'); appState.game.mental = clamp(appState.game.mental - 2); feedback = 'La carte confirme la direction à suivre. Tu reprends confiance.'; journalText = 'Temps consacré à l’orientation.'; keepNodeEvent = true; break;
    }
    case 'drink': {
      const water = findItem('water');
      if (!water || water.qty < 250) { feedback = 'Il ne reste pas assez d’eau dans les gourdes.'; keepNodeEvent = true; break; }
      consumeWater(250); advanceTime(2, 0, 'rest');
      feedback = 'Tu bois 250 ml. Hydratation et endurance globale remontent légèrement.'; journalText = 'Pause boisson : 250 ml.'; keepNodeEvent = true; break;
    }
    case 'eat': case 'eat_meal': case 'eat_hot': {
      const eaten = consumeFood(choice.action === 'eat' ? 'food' : 'meal');
      keepNodeEvent = true;
      if (!eaten) { feedback = 'Impossible : il manque la nourriture, ou l’eau pour la réhydrater.'; break; }
      if (choice.action === 'eat_hot') { appState.game.cold = clamp(appState.game.cold - 12); appState.game.mental = clamp(appState.game.mental - 5); }
      advanceTime(choice.minutes || 5, 0, 'rest'); feedback = `${eaten.name} : ${eaten.kcal} kcal.`; journalText = `Repas : ${eaten.name}.`; break;
    }
    case 'search_dry_tank': {
      advanceTime(choice.minutes || 20, 3, 'walk'); appState.game.mental = clamp(appState.game.mental + 3); feedback = 'Le bac est vide. Tu perds un peu de temps et le moral en prend un coup.'; journalText = 'Le bac du Soum de Bergout est à sec.'; keepNodeEvent = true; break;
    }
    case 'camp': case 'fill_water_camp': {
      if (choice.action === 'fill_water_camp') fillWater(choice.waterLimit || 1800);
      const node = currentNode();
      const quality = campQuality(choice.shelter || node.shelter);
      advanceTime(25, 0, 'shelter');
      appState.game.medium = clamp(appState.game.medium + 15, 0, 60); appState.game.mental = clamp(appState.game.mental - 5);
      const success = random() < quality;
      if (!success) {
        feedback = 'L’emplacement est mal protégé. Tu dors dehors, exposé au vent et au froid.';
        sleepNight(false);
        journalText = 'Bivouac exposé ; nuit peu réparatrice.';
      } else {
        feedback = 'Le bivouac est installé dans un emplacement correct. La nuit permet de récupérer.';
        sleepNight(true);
        if (!hasGear('mat')) appState.game.cold = clamp(appState.game.cold + 6);
        journalText = 'Bivouac installé dans un emplacement abrité. Nuit de récupération.';
      }
      appState.game.campedToday = true; appState.game.lastCampNode = currentNode().id; appState.game.bivouacSearched = true;
      if (appState.game.goal === 'bergout' && appState.game.nodeIndex >= 2) appState.game.activeEvent = makeArrivalEvent();
      else if (appState.game.goal === 'hourquet' && appState.game.nodeIndex >= 6) appState.game.activeEvent = makeArrivalEvent();
      else if (appState.game.nodeIndex < objectiveTargetIndex()) appState.game.activeEvent = makeNodeEvent();
      break;
    }
    case 'search_camp': {
      advanceTime(choice.minutes || 25, 2, 'walk'); appState.game.mental = clamp(appState.game.mental - 3); appState.game.activeEvent = makeNodeEvent(); feedback = 'Tu trouves une zone un peu mieux protégée derrière un repli du terrain.'; journalText = 'Repérage d’un emplacement de bivouac.'; keepNodeEvent = true; break;
    }
    case 'wait_evening': {
      advanceTime(choice.minutes || 60, 0, 'rest'); appState.game.medium = clamp(appState.game.medium + 8, 0, 60); appState.game.mental = clamp(appState.game.mental - 2); feedback = 'Tu laisses passer une heure au calme.'; journalText = 'Attente de la fin de la battue.'; keepNodeEvent = true; break;
    }
    case 'wait_sunset': {
      const minutes = minutesUntilSunset();
      advanceTime(minutes, 0, 'rest', { suppressHourly: true });
      appState.game.medium = clamp(appState.game.medium + Math.min(14, minutes * 0.18), 0, 60);
      appState.game.mental = clamp(appState.game.mental - Math.min(8, minutes * 0.08));
      appState.game.activeEvent = makeEndOfDayEvent();
      feedback = minutes > 0 ? `Tu attends jusqu’au coucher du soleil (${clockString()}). Aucun événement intermédiaire ne vient interrompre ce temps de repos.` : 'Le soleil est déjà couché. Tu prépares la fin de journée.';
      journalText = `Repos jusqu’au crépuscule · ${minutes} min.`;
      preserveEvent = true;
      break;
    }
    case 'night_push': {
      advanceTime(choice.minutes || 50, choice.effort || 35, 'hard'); appState.game.mental = clamp(appState.game.mental + 8); feedback = 'Tu avances dans la pénombre. Les appuis deviennent difficiles à lire.'; journalText = 'Progression risquée à la tombée de la nuit.'; keepNodeEvent = true; break;
    }
    case 'fill_water': {
      const amount = fillWater(1500);
      if (!hasGear('filter') && random() < 0.2) { appState.game.stool = clamp(appState.game.stool + 30); appState.game.hydration = clamp(appState.game.hydration - 10); } advanceTime(choice.minutes || 20, 0, 'rest'); feedback = amount > 0 ? `${hasGear('filter') ? 'Tu filtres' : 'Sans filtre, tu prends un risque'} et ajoutes ${fmt(amount, 0)} ml à tes réserves.` : 'Les gourdes sont déjà pleines ou la source ne donne plus.'; journalText = 'Remplissage des gourdes à la source.'; keepNodeEvent = true; break;
    }
    case 'drink_source': {
      consumeWater(250, 'source'); advanceTime(choice.minutes || 5, 0, 'rest'); feedback = 'Tu bois à la source. Ta réserve en bouteille n’a pas diminué.'; journalText = 'Hydratation à la source.'; keepNodeEvent = true; break;
    }
    case 'skip_source': {
      advanceTime(choice.minutes || 0, 0, 'rest'); feedback = 'Tu repars sans utiliser la source.'; journalText = 'Source ignorée.'; appState.game.activeEvent = makeNodeEvent(); break;
    }
    case 'stargaze': {
      advanceTime(choice.minutes || 30, 0, 'rest'); appState.game.mental = clamp(appState.game.mental - 8); feedback = 'Le calme du bivouac apaise ton esprit. Tu profites de quelques minutes sous le ciel.'; journalText = 'Observation du ciel au bivouac.'; keepNodeEvent = true; break;
    }
    case 'village_water': {
      const amount = fillWater(1000); advanceTime(choice.minutes || 10, 0, 'rest'); appState.game.mental = clamp(appState.game.mental - 2); feedback = amount > 0 ? 'Tu refais une partie des réserves au village.' : 'Tes gourdes sont déjà pleines.'; journalText = 'Halte eau à Aydius.'; keepNodeEvent = true; break;
    }
    case 'toilet_urine': {
      advanceTime(choice.minutes || 8, 0, 'rest'); appState.game.urine = 6; appState.game.mental = clamp(appState.game.mental - 1); feedback = 'Tu prends quelques minutes à l’écart du chemin. La pression retombe.'; journalText = 'Pause pour satisfaire un besoin naturel.'; keepNodeEvent = true; break;
    }
    case 'toilet_stool': {
      if (!currentNode().forest) { feedback = 'Il n’y a pas de couvert boisé adapté ici.'; keepNodeEvent = true; break; }
      advanceTime(choice.minutes || 12, 0, 'rest'); appState.game.stool = 5; appState.game.mental = clamp(appState.game.mental - 2); feedback = 'Tu trouves un couvert boisé à l’écart du sentier. L’inconfort disparaît.'; journalText = 'Pause à couvert pour les selles.'; keepNodeEvent = true; break;
    }
    case 'emergency_sleep': {
      sleepNight(currentNode().shelter > 0.55); appState.game.exhaustionDeadline = null; appState.game.global = clamp(appState.game.global + 12, 0, maxGlobal()); feedback = 'Tu t’arrêtes sans attendre. Le sommeil permet de sortir de la zone d’épuisement.'; journalText = 'Sommeil d’urgence pour éviter l’épuisement.'; keepNodeEvent = true; break;
    }
    case 'wear_rain': {
      advanceTime(choice.minutes || 5, 0, 'rest'); appState.game.wearingRain = true; appState.game.cold = clamp(appState.game.cold - 3);
      feedback = 'La veste imperméable est enfilée. Elle limite durablement les pertes de chaleur sous la pluie.';
      journalText = 'Veste imperméable enfilée.'; keepNodeEvent = true; break;
    }
    case 'wear_insulation': {
      advanceTime(choice.minutes || 5, 0, 'rest'); appState.game.wearingInsulation = true; appState.game.cold = clamp(appState.game.cold - 5);
      feedback = 'La veste isolante conserve la chaleur, mais peut accentuer la surchauffe pendant un effort au soleil.';
      journalText = 'Veste isolante enfilée.'; keepNodeEvent = true; break;
    }
    case 'rain_walk': {
      advanceTime(choice.minutes || 45, choice.effort || 18, 'walk'); appState.game.cold = clamp(appState.game.cold + 8); feedback = 'Tu marches sous la pluie. Les vêtements commencent à se charger d’humidité.'; journalText = 'Marche sous la pluie.'; break;
    }
    case 'shelter': case 'wind_shelter': {
      advanceTime(choice.minutes || 20, 0, 'shelter'); appState.game.cold = clamp(appState.game.cold - 7); appState.game.heat = clamp(appState.game.heat - 8); appState.game.mental = clamp(appState.game.mental - 3); feedback = 'Tu te mets à l’abri, le temps que les conditions s’améliorent.'; journalText = 'Arrêt à l’abri du vent et de la pluie.'; keepNodeEvent = true; break;
    }
    case 'shade_drink': {
      advanceTime(choice.minutes || 15, 0, 'shelter');
      const drank = consumeWater(250); appState.game.heat = clamp(appState.game.heat - 12); appState.game.medium = clamp(appState.game.medium + 4);
      feedback = drank ? 'À l’ombre, ton corps se refroidit et l’hydratation remonte.' : 'Tu te reposes à l’ombre, mais il ne te reste plus d’eau à boire.';
      journalText = drank ? 'Pause à l’ombre avec une boisson.' : 'Pause à l’ombre sans réserve d’eau.'; keepNodeEvent = true; break;
    }
    case 'hot_walk': case 'slow_walk': case 'wind_walk': case 'wind_force': {
      advanceTime(choice.minutes || 40, choice.effort || 18, choice.action === 'wind_force' ? 'hard' : 'walk');
      if (choice.action === 'hot_walk') appState.game.heat = clamp(appState.game.heat + 10);
      if (choice.action === 'wind_force') appState.game.mental = clamp(appState.game.mental + 5);
      feedback = choice.action === 'slow_walk' ? 'Tu réduis l’allure pour limiter la dépense énergétique.' : 'Tu poursuis ta progression malgré les conditions.';
      journalText = `Progression dans des conditions difficiles (${choice.action}).`; break;
    }
    case 'scenic_pause': {
      advanceTime(choice.minutes || 10, 0, 'rest');
      appState.game.mental = clamp(appState.game.mental - 7); appState.game.medium = clamp(appState.game.medium + 2, 0, 60);
      feedback = 'Tu prends le temps de profiter du paysage. La pause allège la fatigue mentale.';
      journalText = 'Pause contemplative face au panorama.'; keepNodeEvent = true; break;
    }
    case 'shepherd_chat': {
      advanceTime(choice.minutes || 8, 0, 'rest');
      appState.game.mental = clamp(appState.game.mental - 5);
      feedback = 'Le berger t’indique que le sentier reste praticable plus haut. La rencontre te rassure.';
      journalText = 'Échange avec un berger sur les conditions du sentier.'; keepNodeEvent = true; break;
    }
    case 'observe_animals': {
      advanceTime(choice.minutes || 10, 0, 'rest'); appState.game.mental = clamp(appState.game.mental - 7); appState.game.short = clamp(appState.game.short + 3); feedback = 'Le moment suspendu te fait du bien. Les animaux s’éloignent tranquillement.'; journalText = 'Observation silencieuse de la faune.'; keepNodeEvent = true; break;
    }
    case 'pass_animals': case 'pass_hikers': {
      advanceTime(choice.minutes || 35, choice.effort || 13, 'walk'); feedback = 'Tu continues à ton rythme, sans perturber les personnes ou les animaux rencontrés.'; journalText = 'Rencontre sur le sentier.'; break;
    }
    case 'approach_animals': {
      advanceTime(choice.minutes || 15, 5, 'walk'); appState.game.mental = clamp(appState.game.mental + 5); feedback = 'Les animaux s’éloignent brusquement. Tu as pris un risque inutile.'; journalText = 'Approche trop proche de la faune.'; keepNodeEvent = true; break;
    }
    case 'talk_hikers': {
      advanceTime(choice.minutes || 10, 0, 'rest'); appState.game.mental = clamp(appState.game.mental - 8); feedback = 'L’échange est agréable et tu récupères une information utile sur le terrain.'; journalText = 'Échange positif avec des randonneurs.'; keepNodeEvent = true; break;
    }
    case 'ask_water': {
      advanceTime(choice.minutes || 5, 0, 'rest');
      if (random() < 0.5) { consumeWater(250, 'source'); feedback = 'Ils acceptent de partager un peu d’eau.'; }
      else { appState.game.mental = clamp(appState.game.mental + 2); feedback = 'Ils n’ont pas de réserve suffisante pour dépanner.'; }
      journalText = 'Demande d’eau à des randonneurs.'; keepNodeEvent = true; break;
    }
    case 'leave_found': case 'check_gear': {
      advanceTime(choice.minutes || 5, 0, 'rest'); appState.game.mental = clamp(appState.game.mental - 1); feedback = choice.action === 'leave_found' ? 'Tu laisses le sachet sur place.' : 'Tout est en ordre dans le sac.'; journalText = choice.action === 'leave_found' ? 'Objet trouvé laissé sur le sentier.' : 'Vérification du matériel.'; keepNodeEvent = true; break;
    }
    case 'take_found': {
      advanceTime(choice.minutes || 2, 0, 'rest'); appState.game.inventory.push({ id: `found-${Date.now()}`, name: 'Sachet de fruits secs trouvé', category: 'Objet trouvé', weight: 0.12, volume: 0.2, slot: 'quick', icon: '◒', type: 'found', qty: 1, initialQty: 1 }); appState.game.mental = clamp(appState.game.mental - 1); feedback = 'Tu le ranges dans une poche rapide pour le déposer au prochain refuge.'; journalText = 'Petit objet trouvé récupéré.'; keepNodeEvent = true; break;
    }
    case 'event_effect': {
      const outcome = applyEventEffect(choice);
      feedback = outcome.feedback; journalText = outcome.journal; keepNodeEvent = true; break;
    }
    case 'inn': {
      advanceTime(30, 0, 'shelter');
      fillWater(1500);
      appState.game.satiety = clamp(appState.game.satiety + 30); appState.game.hydration = clamp(appState.game.hydration + 16);
      appState.game.heat = clamp(appState.game.heat - 10); appState.game.cold = clamp(appState.game.cold - 12);
      appState.game.mental = clamp(appState.game.mental - 8); appState.game.medium = clamp(appState.game.medium + 15, 0, 60);
      sleepNight(true);
      appState.game.injury = Math.max(0, (appState.game.injury || 0) - 1);   // soins et vrai lit : une blessure de plus guérit
      appState.game.global = clamp(appState.game.global + 6, 0, maxGlobal());
      appState.game.campedToday = true; appState.game.lastCampNode = currentNode().id; appState.game.bivouacSearched = true;
      feedback = 'Une douche chaude, un repas, un vrai lit : la nuit est excellente.';
      journalText = 'Nuit en hébergement (gîte ou hôtel).';
      appState.game.activeEvent = makeNodeEvent();
      break;
    }
    default: {
      advanceTime(choice.minutes || 10, choice.effort || 0, 'rest'); feedback = 'Tu prends le temps de réfléchir à la suite.'; journalText = choice.label; keepNodeEvent = true;
    }
  }

  if (appState.game.ended) return;
  if (appState.game.network?.enabled && walkSpeedOf(choice) > 0) {
    const walk = planWalk(choice);
    if (walk) {
      const { km, progress } = applyWalk(walk);
      if (!walk.edgeIds.length) feedback = `${feedback} Le prochain carrefour est encore loin : ce temps de marche sera compté dans la suite.`.trim();
      if (km > 0) {
        const note = `Tu avances de ${fmt(km)} km${appState.game.network.free ? '' : ' sur l’itinéraire'}.${progress.skipped.length ? ` Tu rejoins le plan en évitant : ${progress.skipped.map(point => point.name).join(', ')}.` : ''}`;
        feedback = `${feedback} ${note}`.trim();
        journalText = `${journalText || choice.label} ${note}`.trim();
      }
    }
  }
  applyChoiceStatuses(choice.status, choice.cure);
  if (mishap) {
    const incident = applyMishap(mishap);
    feedback = `${incident} ${feedback}`.trim();
    addJournal(clockString(), mishap.tier === 'stumble' ? 'Faux pas' : 'Incident : blessure', incident);
    if (appState.game.ended) return;
  }
  if (!appState.game.network?.enabled && appState.game.goal === 'bergout' && appState.game.nodeIndex >= 2 && appState.game.activeEvent?.type !== 'arrival') appState.game.activeEvent = makeArrivalEvent();
  if (!appState.game.network?.enabled && appState.game.goal === 'hourquet' && appState.game.nodeIndex >= 6 && appState.game.activeEvent?.type !== 'arrival') appState.game.activeEvent = makeArrivalEvent();
  if (networkFinished()) appState.game.activeEvent = makeArrivalEvent();
  if (choice.action === 'travel' || choice.action === 'shortcut' || choice.action === 'network_travel') addJournal(startTime, journalTitle, `${journalText} Variante choisie : ${choice.label}.`);
  else addJournal(startTime, journalTitle, journalText || feedback);

  // Un événement horaire déclenché pendant l'action a priorité sur le prochain embranchement.
  if (networkFinished()) {
    appState.game.activeEvent = makeArrivalEvent();
  } else if (appState.game.hourEventQueued) {
    appState.game.activeEvent = appState.game.queuedHourlyEvent;
  } else if (appState.game.activeEvent?.type !== 'arrival') {
    if (eventBeingResolved === 'endofday') {
      if (isNight() && !['camp', 'fill_water_camp'].includes(choice.action)) appState.game.activeEvent = makeEndOfDayEvent();
    } else if (eventBeingResolved === 'hourly') {
      appState.game.activeEvent = isNight() ? makeEndOfDayEvent() : makeNodeEvent();
    } else if (!preserveEvent && isNight() && choice.action !== 'camp' && choice.action !== 'fill_water_camp') {
      appState.game.activeEvent = makeEndOfDayEvent();
    } else if (!preserveEvent && (choice.action === 'travel' || choice.action === 'shortcut' || keepNodeEvent)) {
      appState.game.activeEvent = makeNodeEvent();
    }
  }
  // Le passage dans un village s'impose sur tout autre événement, sauf l'arrivée.
  if (appState.game.network?.enabled && appState.game.activeEvent?.type !== 'arrival') {
    const shop = shopEventFor(appState.game.network.visitedEdgeIds.slice(walkedBefore));
    if (shop) appState.game.activeEvent = shop;
  }
  if (appState.game.activeEvent?.type === 'arrival') appState.game.pendingNode = false;
  if (!appState.game.activeEvent) appState.game.activeEvent = makeNodeEvent();
  updateStatuses();
  const news = drainStatusNews();
  if (news) { feedback = `${feedback} ${news}`; addJournal(clockString(), 'État du randonneur', news); }
  recordAchievements({ choice });
  showFeedback(feedback, beforeVitals);
  renderAll();
}

function showFeedback(text, before = null) {
  const box = $('#decision-feedback');
  const labels = {
    global: ['Endurance globale', 1], medium: ['Endurance moyen terme', 1], short: ['Endurance court terme', 1],
    satiety: ['Satiété', 1], hydration: ['Hydratation', 1], mental: ['Fatigue mentale', -1],
    urine: ['Pression urinaire', -1], stool: ['Pression intestinale', -1], heat: ['Surchauffe', -1], cold: ['Froid', -1]
  };
  let changes = '';
  let duration = '';
  if (before) {
    const after = captureVitals();
    const rows = Object.entries(labels).map(([key, info]) => {
      const delta = after[key] - before[key];
      if (Math.abs(delta) < 0.25) return '';
      const good = delta * info[1] > 0;
      const sign = delta > 0 ? '+' : '−';
      return '<span class="feedback-delta ' + (good ? 'good' : 'bad') + '"><b>' + escapeHTML(info[0]) + '</b> ' + sign + fmt(Math.abs(delta)) + ' <small>→ ' + fmt(after[key]) + '</small></span>';
    }).filter(Boolean);
    changes = rows.length ? '<div class="feedback-deltas">' + rows.join('') + '</div>' : '<div class="feedback-deltas"><span class="feedback-nochange">Aucune variation notable des jauges.</span></div>';
    const spent = Math.max(0, after.elapsedMinutes - before.elapsedMinutes);
    if (spent > 0) { const hours = Math.floor(spent / 60); const rest = spent % 60; duration = '<span class="feedback-duration">Temps écoulé : ' + (hours ? hours + ' h ' : '') + (rest ? rest + ' min' : '') + '</span>'; }
  }
  box.innerHTML = '<p class="feedback-message">' + escapeHTML(text) + '</p>' + duration + changes;
  box.classList.remove('hidden');
  $('.center-column').scrollTop = 0; // le résultat du choix s'affiche en haut sur téléphone
  box.classList.toggle('danger', appState.game.global < 20 || appState.game.hydration < 15);
}

function endGame(reason) {
  if (appState.game.ended) return;
  appState.game.ended = true;
  const messages = {
    fall: ['Chute sur terrain difficile', 'Un passage risqué, tenté malgré un état physique dégradé, se termine par une chute grave. La randonnée s’arrête ici.'],
    'fall-injured': ['Chute sur un corps déjà blessé', 'Déjà blessé, tu retentes un passage risqué : une nouvelle chute met fin à ta randonnée.'],
    dehydration: ['Déshydratation sévère', 'L’hydratation est restée nulle trop longtemps. Sans eau ni aide immédiate, tu ne peux plus poursuivre.'],
    exhaustion: ['Épuisement', 'L’endurance globale est tombée à zéro et tu n’as pas pu rejoindre un abri pour dormir dans l’heure.'],
    hypothermia: ['Hypothermie', 'Le froid a atteint un niveau critique et tu n’as pas trouvé d’abri chaud à temps.'],
    collapse: ['Malaise en montagne', 'Les réserves d’effort et d’eau sont épuisées. La randonnée doit être interrompue.'],
    free: ['Randonnée terminée', appState.game.network?.enabled ? `Tu as marché ${fmt(appState.game.network.distanceKm)} km en ${dayNumber()} jour${dayNumber() > 1 ? 's' : ''} sur les chemins BD TOPO. Le carnet de route garde la trace de tes décisions.` : 'Randonnée terminée.'],
    success: ['Expédition terminée', appState.game.network?.enabled ? `Tu as accompli ton itinéraire : ${appState.game.network.objectiveName}. Le carnet de route garde la trace de tes décisions.` : appState.game.goal === 'loop' ? 'Tu as terminé la boucle autour du Pic de Bergon. La vallée d’Aspe est derrière toi, et le carnet de route garde la trace de tes décisions.' : `Tu as atteint ton objectif : ${objectiveLabel()}.`]
  };
  const [title, text] = messages[reason] || messages.success;
  $('#gameover-title').textContent = title;
  $('#gameover-text').textContent = text;
  const happy = reason === 'success' || reason === 'free';
  $('#outcome-symbol').textContent = happy ? '✓' : '!';
  $('#outcome-symbol').style.background = happy ? '#edf3e9' : '#f7eae4';
  $('#outcome-symbol').style.color = happy ? '#608065' : '#b66e53';
  addJournal(clockString(), reason === 'success' ? 'Objectif atteint' : 'Fin de randonnée', text);
  recordAchievements({ outcome: reason });
  appState.game.recap = buildRecap(reason, title, text);
  $('#gameover-modal').classList.remove('hidden');
  $('#top-status').textContent = happy ? 'EXPÉDITION TERMINÉE' : 'EXPÉDITION INTERROMPUE';
  renderAll();
}

export { performChoice, showFeedback, endGame };

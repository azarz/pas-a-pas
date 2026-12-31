/** Choix réellement proposés : ceux de l'événement et les gestes de survie toujours possibles (interface et statistiques). */
import { appState } from '../core/state.mjs';
import { currentNode } from './context.mjs';
import { findItem, hasGear } from './inventory.mjs';
import { PAUSE_ACTIONS } from './pause.mjs';

function availableChoices(event) {
  const choices = [...(event.choices || [])];
  if (!['arrival', 'shop'].includes(event.type)) {
    const water = findItem('water');
    if (appState.game.hydration < 76 && water && water.qty >= 250 && !choices.some(choice => choice.action === 'drink')) {
      choices.push({ label: 'Boire 250 ml d’eau', detail: 'Prendre une boisson depuis la poche latérale.', meta: 'eau · 250 ml', action: 'drink', minutes: 2, effort: 0 });
    }
    if (appState.game.satiety < 85 && findItem('food') && !choices.some(choice => choice.action === 'eat')) {
      const next = findItem('food');
      choices.push({ label: `Manger : ${next.name.toLowerCase()}`, detail: 'Encas sans préparation.', meta: `${next.kcal} kcal · 5 min`, action: 'eat', minutes: 5, effort: 0 });
    }
    const meal = findItem('meal');
    if (appState.game.satiety < 75 && meal && water && water.qty >= meal.water && !choices.some(choice => choice.action.startsWith('eat_'))) {
      choices.push({ label: 'Préparer un lyophilisé', detail: 'À réhydrater avant de manger.', meta: `${meal.kcal} kcal · ${meal.water} ml d’eau`, action: 'eat_meal', minutes: 20, effort: 0 });
      if (hasGear('stove')) choices.push({ label: 'Cuisiner un lyophilisé chaud', detail: 'Le réchaud réchauffe et remonte le moral.', meta: `${meal.kcal} kcal · ${meal.water} ml d’eau`, action: 'eat_hot', minutes: 30, effort: 0 });
    }
    if (appState.game.urine > 35 && !choices.some(choice => choice.action === 'toilet_urine')) {
      choices.push({ label: 'Faire une pause urine', detail: currentNode().exposure === 'sun' ? 'Terrain exposé : trouver un endroit discret.' : 'Vider la vessie pour éviter l’inconfort.', meta: 'pause · 5 à 10 min', action: 'toilet_urine', minutes: currentNode().forest ? 5 : 10, effort: 0 });
    }
    if (appState.game.stool > 52 && currentNode().forest && !choices.some(choice => choice.action === 'toilet_stool')) {
      choices.push({ label: 'Trouver un couvert pour les selles', detail: 'S’éloigner du sentier et utiliser un endroit adapté.', meta: 'pause · 12 min', action: 'toilet_stool', minutes: 12, effort: 0 });
    }
    if (appState.game.weather.rain && !appState.game.wearingRain && !choices.some(choice => choice.action === 'wear_rain')) {
      choices.push({ label: 'Enfiler la veste imperméable', detail: 'Réduire le refroidissement dû à la pluie et au vent.', meta: 'équipement · 5 min', action: 'wear_rain', minutes: 5, effort: 0 });
    }
    if (appState.game.cold > 25 && !appState.game.wearingInsulation && !choices.some(choice => choice.action === 'wear_insulation')) {
      choices.push({ label: 'Enfiler la veste isolante', detail: 'Conserver la chaleur dans le vent et à l’altitude.', meta: 'équipement · 5 min', action: 'wear_insulation', minutes: 5, effort: 0 });
    }
    if (appState.game.short < 25 && !choices.some(choice => PAUSE_ACTIONS.includes(choice.action))) {
      choices.push({ label: 'Faire une pause pour souffler', detail: 'S’arrêter le temps de récupérer l’endurance à court terme.', meta: 'pause', action: 'rest', minutes: 10, effort: 0 });
    }
    if (appState.game.global <= 12 && !choices.some(choice => choice.action === 'emergency_sleep')) {
      choices.push({ label: 'S’arrêter et dormir immédiatement', detail: 'Priorité absolue : éviter de rester sans endurance globale.', meta: 'sommeil d’urgence', action: 'emergency_sleep' });
    }
  }
  return choices.filter(c => !c.needs || hasGear(c.needs));
}

export { availableChoices };

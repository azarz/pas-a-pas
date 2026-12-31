/**
 * Point d'entrée navigateur de Pas à Pas.
 * Les modules sont regroupés ici pour exposer une petite API de diagnostic.
 */
import { appState } from './core/state.mjs';
import { dayNumber } from './game/context.mjs';
import { makeEndOfDayEvent, makeNodeEvent, makeContextEvent, eventContext, maybeEncounterEvent, terrainKindNow, compassName } from './game/events.mjs';
import { vulnerability, mishapChance, mishapTier, riskPreview, rollMishap, applyMishap } from './game/incidents.mjs';
import { performChoice, endGame } from './game/actions.mjs';
import { planWalk, walkSpeedOf, ensureFreeCoverage, activateChoice } from './game/walking.mjs';
import { startGame } from './game/session.mjs';
import { advanceTime, sleepNight } from './game/time.mjs';
import { renderAll } from './ui/game-render.mjs';
import { applyNetworkMap } from './map/network-map.mjs';
import { setPlayMode, wireEvents } from './ui/setup.mjs';
import { wireAchievements } from './game/achievements.mjs';
import { wireRecap } from './ui/recap.mjs';
import { availableChoices } from './game/available-choices.mjs';
import { wireTooltips } from './ui/tooltip.mjs';
import { wireLandscape } from './ui/landscape.mjs';

// Construit l’API de diagnostic et branche les interactions une fois les dépendances initialisées.
export function initializeApp() {
  window.PasAPas = {
    getGame: () => appState.game,
    performChoice,
    availableChoices,
    dayNumber,
    mapState: appState.mapState,
    applyNetworkMap,
    setup: appState.setup,
    startGame,
    makeContextEvent,
    eventContext,
    maybeEncounterEvent,
    terrainKindNow,
    makeEndOfDayEvent,
    makeNodeEvent,
    planWalk,
    walkSpeedOf,
    setPlayMode,
    ensureFreeCoverage,
    activateChoice,
    compassName,
    vulnerability,
    mishapChance,
    mishapTier,
    riskPreview,
    rollMishap,
    applyMishap,
    renderAll,
    sleepNight,
    advanceTime,
    endGame
  };
  wireEvents();
  wireLandscape();
  wireAchievements();
  wireRecap();
  wireTooltips();
}

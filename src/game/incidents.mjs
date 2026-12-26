/**
 * game/incidents.mjs
 * Responsabilité : VULNERABILITY_FATAL, VULNERABILITY_INJURY, MAX_INJURY, vulnerability, mishapChance, mishapTier, riskPreview, rollMishap, applyMishap, injuryLabel.
 */
import { appState } from '../core/state.mjs';
import { clamp } from '../core/dom.mjs';
import { random } from '../core/random.mjs';
import { endGame } from './actions.mjs';
import { isNight, maxGlobal } from './context.mjs';
import { statusModifiers } from './status.mjs';
import { advanceTime } from './time.mjs';

const VULNERABILITY_FATAL = 0.62, VULNERABILITY_INJURY = 0.22, MAX_INJURY = 3;

function vulnerability() {
  const ramp = (value, from, to) => clamp((from - value) / (from - to), 0, 1);
  let v = 0;
  v += 0.32 * ramp(appState.game.global, 55, 15);
  v += 0.12 * ramp(appState.game.medium, 20, 3);
  v += 0.14 * ramp(appState.game.short, 14, 2);
  v += 0.14 * ramp(appState.game.hydration, 35, 10);
  v += 0.18 * clamp((appState.game.mental - 60) / 35, 0, 1);
  v += 0.12 * clamp((Math.max(appState.game.heat, appState.game.cold) - 70) / 30, 0, 1);
  v += statusModifiers().vulnerability;
  if (isNight()) v += 0.08;
  return clamp(v, 0, 1);
}

function mishapChance(choice, v = vulnerability()) {
  return choice.risk ? clamp(choice.risk * (0.55 + 1.6 * v), 0, 0.85) : 0;
}

function mishapTier(v = vulnerability()) {
  if (v >= VULNERABILITY_FATAL || (appState.game.injury || 0) >= MAX_INJURY) return 'fatal';
  return v >= VULNERABILITY_INJURY ? 'injury' : 'stumble';
}

function riskPreview(choice) {
  const v = vulnerability(), chance = mishapChance(choice, v);
  if (chance < 0.03) return null;
  const tier = mishapTier(v);
  return {
    chance, tier,
    text: tier === 'fatal' ? `⚠ chute grave possible (${Math.round(chance * 100)} %)` : tier === 'injury' ? `blessure possible (${Math.round(chance * 100)} %)` : `faux pas possible (${Math.round(chance * 100)} %)`
  };
}

function rollMishap(choice) {
  if (!choice.risk) return null;
  const v = vulnerability();
  if (random() >= mishapChance(choice, v)) return null;
  const tier = mishapTier(v);
  if (tier === 'fatal') { endGame((appState.game.injury || 0) >= MAX_INJURY ? 'fall-injured' : 'fall'); return 'gameover'; }
  return { tier };
}

function applyMishap(mishap) {
  appState.game.mishaps = (appState.game.mishaps || 0) + 1;
  if (mishap.tier === 'stumble') {
    advanceTime(6, 0, 'rest');
    appState.game.short = clamp(appState.game.short - 5, 0, 35); appState.game.mental = clamp(appState.game.mental + 3);
    return 'Un faux pas : tu te rattrapes de justesse, sans mal, mais l’alerte était chaude.';
  }
  appState.game.injury = Math.min(MAX_INJURY, (appState.game.injury || 0) + 1);
  advanceTime(25, 0, 'rest');
  appState.game.global = clamp(appState.game.global - 8, 0, maxGlobal()); appState.game.short = clamp(appState.game.short - 8, 0, 35); appState.game.mental = clamp(appState.game.mental + 7);
  return ({
    1: 'Tu glisses et te tords la cheville. Rien de cassé, mais chaque pas rappelle la douleur : tout coûte plus d’effort jusqu’à une bonne nuit de repos.',
    2: 'Le genou lâche sur un appui. La marche devient douloureuse et lente : un nouvel incident serait lourd de conséquences.',
    3: 'Une nouvelle chute sur un corps déjà meurtri. Tu avances en serrant les dents : un dernier faux pas ne serait plus rattrapable.'
  })[appState.game.injury];
}

function injuryLabel() { return ['', 'Blessure légère', 'Blessure sérieuse', 'Blessure grave'][appState.game.injury || 0]; }

export { VULNERABILITY_FATAL, VULNERABILITY_INJURY, MAX_INJURY, vulnerability, mishapChance, mishapTier, riskPreview, rollMishap, applyMishap, injuryLabel };

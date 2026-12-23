/**
 * core/random.mjs
 * Responsabilité : hashSeed, randomSeedLabel, random, randomInt, pick, weightedPick, roundToFive.
 */
import { appState } from './state.mjs';

function hashSeed(value) {
  let hash = 2166136261;
  for (const char of String(value)) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0 || 1;
}

function randomSeedLabel() {
  const values = new Uint32Array(1);
  if (window.crypto?.getRandomValues) window.crypto.getRandomValues(values);
  else values[0] = (Date.now() ^ Math.floor(performance.now() * 1000)) >>> 0;
  return values[0].toString(36).toUpperCase().padStart(7, '0');
}

function random() {
  if (!appState.game || !Number.isInteger(appState.game.rngState)) return Math.random();
  appState.game.rngState = (appState.game.rngState + 0x6D2B79F5) >>> 0;
  let t = appState.game.rngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function randomInt(min, max) { return Math.floor(random() * (max - min + 1)) + min; }

function pick(values) { return values[Math.floor(random() * values.length)]; }

function weightedPick(entries) {
  const total = entries.reduce((sum, entry) => sum + entry.weight, 0);
  let roll = random() * total;
  for (const entry of entries) { roll -= entry.weight; if (roll <= 0) return entry.value; }
  return entries[entries.length - 1].value;
}

function roundToFive(value) { return Math.max(5, Math.round(value / 5) * 5); }

export { hashSeed, randomSeedLabel, random, randomInt, pick, weightedPick, roundToFive };

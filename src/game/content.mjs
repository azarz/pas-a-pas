/**
 * game/content.mjs
 * Responsabilité : loadGameContent, GAME_CONTENT, ROUTE, PROFILE_DAYS, PACKS, BASE_ITEMS, PROCEDURAL_CONTENT.
 */

import APP_DATA from '../data/content.cjs';

function loadGameContent() {
  return APP_DATA.gameContent;
}

const GAME_CONTENT = loadGameContent();

const ROUTE = GAME_CONTENT.demoRoute;

const PROFILE_DAYS = GAME_CONTENT.demoProfileDays;

const PACKS = GAME_CONTENT.packs;


const BASE_ITEMS = GAME_CONTENT.baseItems;

const PROCEDURAL_CONTENT = GAME_CONTENT.procedural;

export { loadGameContent, GAME_CONTENT, ROUTE, PROFILE_DAYS, PACKS, BASE_ITEMS, PROCEDURAL_CONTENT };

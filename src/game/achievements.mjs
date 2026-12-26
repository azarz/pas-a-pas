/**
 * game/achievements.mjs
 * Succès et badges : définitions, suivi des actions, déblocage, persistance (localStorage) et panneau.
 * Définitions dans data/achievements.json (compteur `stat` + seuil `goal`).
 */
import content from '../data/content.cjs';
import { appState } from '../core/state.mjs';
import { currentNode, dayNumber } from './context.mjs';

const definitions = content.achievements;
const KEY = 'pas-a-pas:achievements:v1';
export const ACHIEVEMENTS = definitions.achievements;
const ACTION_STATS = definitions.actionStats;

let store = null;
function load() {
  if (store) return store;
  store = { unlocked: {}, totalKm: 0 };
  try { Object.assign(store, JSON.parse(localStorage.getItem(KEY)) || {}); } catch { /* stockage indisponible */ }
  return store;
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* idem */ } }

/** Compteurs propres à la partie en cours. */
function stats(game) {
  return (game.achievementStats ||= { km: 0, hurtKm: 0, altitude: 0, day: 1, injured: false });
}

/** À appeler après chaque choix résolu (choice) et en fin de partie (outcome). */
export function recordAchievements({ choice, outcome } = {}) {
  const game = appState.game;
  if (!game) return [];
  const data = load(), s = stats(game);
  const walked = Math.max(0, game.totalKm - s.km);
  s.km = game.totalKm;
  data.totalKm += walked;
  if (game.injury) { s.hurtKm += s.injured ? walked : 0; s.injured = true; s.everInjured = true; } else s.injured = false;
  const altitude = currentNode()?.altitude;
  if (Number.isFinite(altitude)) s.altitude = Math.max(s.altitude, altitude);
  s.day = Math.max(s.day, dayNumber());
  if (choice) {
    const stat = ACTION_STATS[choice.action];
    if (stat) s[stat] = (s[stat] || 0) + 1;
    if (choice.cure && Object.keys(choice.cure).length) s.cure = 1;
  }
  if (outcome === 'success') {
    s.success = 1;
    if (!s.everInjured && s.km >= 5) s.clean = 1;
  }
  const values = { ...s, totalKm: data.totalKm };
  const fresh = ACHIEVEMENTS.filter(a => !data.unlocked[a.id] && (values[a.stat] || 0) >= a.goal);
  fresh.forEach(a => { data.unlocked[a.id] = new Date().toISOString(); });
  (game.unlocked ||= []).push(...fresh.map(a => a.id));
  save();
  if (fresh.length) { fresh.forEach(announce); refreshButton(); }
  return fresh;
}

const $id = id => (typeof document === 'undefined' ? null : document.getElementById(id));

function announce(achievement) {
  const stack = $id('achievement-toasts');
  if (!stack) return;
  const node = document.createElement('div');
  node.className = `achievement-toast ${achievement.tier}`;
  node.innerHTML = `<span>${achievement.icon}</span><div><small>SUCCÈS DÉBLOQUÉ</small><strong>${achievement.title}</strong></div>`;
  stack.append(node);
  setTimeout(() => node.remove(), 4500);
}

function refreshButton() {
  const count = $id('achievements-count');
  if (count) count.textContent = `${ACHIEVEMENTS.filter(a => load().unlocked[a.id]).length}/${ACHIEVEMENTS.length}`;
}

function renderPanel() {
  const data = load();
  const values = { ...(appState.game?.achievementStats || {}), totalKm: data.totalKm };
  const groups = [...new Set(ACHIEVEMENTS.map(a => a.group))];
  $id('achievements-list').innerHTML = groups.map(group => `<h3>${group}</h3><div class="badge-grid">${ACHIEVEMENTS.filter(a => a.group === group).map(a => {
    const done = Boolean(data.unlocked[a.id]);
    const value = Math.min(a.goal, values[a.stat] || 0);
    const progress = !done && a.goal > 1 ? `<progress max="${a.goal}" value="${value}"></progress><em>${Math.floor(value)} / ${a.goal}</em>` : '';
    return `<article class="badge ${a.tier}${done ? ' unlocked' : ''}"><span class="badge-icon">${done ? a.icon : '🔒'}</span><div><strong>${a.title}</strong><p>${a.text}</p>${progress}</div></article>`;
  }).join('')}</div>`).join('');
}

export function wireAchievements() {
  document.body.insertAdjacentHTML('beforeend', `<div id="achievement-toasts" aria-live="polite"></div>
  <div id="achievements-modal" class="modal hidden" role="dialog" aria-modal="true" aria-labelledby="achievements-title">
    <div class="modal-backdrop"></div><section class="modal-card">
      <div class="modal-heading"><div><span class="panel-kicker">CARNET DE BADGES</span><h2 id="achievements-title">Succès</h2></div><button class="close-button" type="button" aria-label="Fermer">×</button></div>
      <div id="achievements-list"></div></section></div>`);
  $id('restart-top').insertAdjacentHTML('beforebegin', '<button id="achievements-open" class="quiet-button" type="button" title="Succès">🏅 <span>Succès</span> <b id="achievements-count"></b></button>');
  const modal = $id('achievements-modal');
  const close = () => modal.classList.add('hidden');
  $id('achievements-open').addEventListener('click', () => { renderPanel(); modal.classList.remove('hidden'); });
  modal.querySelector('.modal-backdrop').addEventListener('click', close);
  modal.querySelector('.close-button').addEventListener('click', close);
  document.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
  refreshButton();
}

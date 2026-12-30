/**
 * game/status.mjs — effets de statut, décrits dans data/status-effects.json.
 */
import APP_DATA from '../data/content.cjs';
import { appState } from '../core/state.mjs';
import { random } from '../core/random.mjs';

const STATUSES = APP_DATA.statusEffects;
const byId = new Map(STATUSES.map(def => [def.id, def]));

const active = () => (appState.game.statuses ||= {});
const announce = text => (appState.game.statusNews ||= []).push(text);

function crosses(value, { above, below }) {
  return (above !== undefined && value >= above) || (below !== undefined && value <= below);
}

/** Donne (ou prolonge) un statut à durée propre. */
function addStatus(id) {
  const def = byId.get(id);
  if (!def || def.source) return;
  if (!active()[id]) announce(`Nouvel effet : ${def.label}.`);
  active()[id] = { hours: def.recovery?.hours ?? null, nights: def.recovery?.nights ?? null };
}

function removeStatus(id) {
  if (!active()[id]) return;
  delete active()[id];
  announce(`Effet dissipé : ${byId.get(id).label}.`);
}

/** Choix d’événement : [{ id, chance }] pour subir, [{ id, chance }] pour soigner. */
function applyChoiceStatuses(gains = [], cures = []) {
  const hit = entry => entry.chance === undefined || entry.chance >= 1 || random() < entry.chance;
  for (const entry of cures) if (active()[entry.id] && hit(entry)) removeStatus(entry.id);
  for (const entry of gains) if (hit(entry)) addStatus(entry.id);
}

/** Seuils de jauges et expiration. `hours` = temps éveillé écoulé (0 : simple synchronisation). */
function updateStatuses(hours = 0) {
  if (!appState.game) return;
  for (const def of STATUSES) {
    const current = active()[def.id];
    const trigger = def.trigger;
    if (current?.hours != null && hours > 0) {
      current.hours -= hours;
      if (current.hours <= 0) { removeStatus(def.id); continue; }
    }
    if (!trigger) continue;
    const value = appState.game[trigger.gauge];
    if (trigger.chancePerHour !== undefined) {
      if (!current && hours > 0 && crosses(value, trigger) && random() < 1 - (1 - trigger.chancePerHour) ** hours) addStatus(def.id);
    } else if (!current) {
      if (crosses(value, trigger)) { active()[def.id] = {}; announce(`Nouvel effet : ${def.label}.`); }
    } else if (def.until ? crosses(value, def.until) : !crosses(value, trigger)) removeStatus(def.id);
  }
}

/** Une nuit à l’abri fait avancer la guérison. */
function sleepStatuses(sheltered) {
  if (!sheltered) return;
  for (const [id, current] of Object.entries(active())) {
    if (current.nights != null && --current.nights <= 0) removeStatus(id);
  }
}

/** Statuts en cours, blessure comprise (son niveau reste porté par game.injury). */
function activeStatuses() {
  if (!appState.game) return [];
  return STATUSES.flatMap(def => {
    if (def.source) {
      const level = appState.game[def.source] || 0;
      return level ? [{ id: def.id, icon: def.icon, ...def.levels[Math.min(level, def.levels.length) - 1] }] : [];
    }
    return active()[def.id] ? [{ ...def, ...active()[def.id] }] : [];
  });
}

function statusModifiers() {
  const total = { effort: 1, walkTime: 1, vulnerability: 0, perHour: {} };
  for (const { modifiers = {} } of activeStatuses()) {
    total.effort *= modifiers.effort ?? 1;
    total.walkTime *= modifiers.walkTime ?? 1;
    total.vulnerability += modifiers.vulnerability ?? 0;
    for (const [gauge, delta] of Object.entries(modifiers.perHour || {})) total.perHour[gauge] = (total.perHour[gauge] || 0) + delta;
  }
  return total;
}

const GAUGE_NAMES = { short: 'court terme', hydration: 'hydratation', mental: 'fatigue mentale', stool: 'selles' };

/** Résumé lisible des malus, déduit des modificateurs. */
function describeModifiers({ effort = 1, walkTime = 1, vulnerability = 0, perHour = {} } = {}) {
  const percent = factor => `+${Math.round((factor - 1) * 100)} %`;
  return [
    effort > 1 && `effort ${percent(effort)}`,
    walkTime > 1 && `durée de marche ${percent(walkTime)}`,
    vulnerability > 0 && 'risque d’accident accru',
    ...Object.entries(perHour).map(([gauge, delta]) => `${GAUGE_NAMES[gauge] || gauge} ${delta > 0 ? '+' : '−'}${String(Math.abs(delta)).replace('.', ',')}/h`)
  ].filter(Boolean).join(', ');
}

const percentOf = { satiety: 'la satiété', cold: 'le froid', heat: 'la surchauffe' };

/** Détail affiché au survol ou au tap : description, effets puis façon de s’en remettre. */
function statusDetails(status) {
  const effects = describeModifiers(status.modifiers).split(', ').filter(Boolean).map(line => `• ${line}`);
  const recovery = [];
  if (status.id === 'blessure') recovery.push('Chaque nuit la réduit d’un niveau.');
  if (status.hours != null) recovery.push(`Passe dans ${Math.ceil(status.hours)} h au plus.`);
  if (status.nights != null) recovery.push(`Guérit après ${status.nights} nuit${status.nights > 1 ? 's' : ''} à l’abri.`);
  if (status.until) {
    const { above, below } = status.until;
    recovery.push(`Disparaît quand ${percentOf[status.trigger.gauge]} ${above !== undefined ? `remonte à ${above}` : `redescend à ${below}`} %.`);
  }
  return [status.description, ...effects, ...recovery].join('\n');
}

const drainStatusNews = () => (appState.game.statusNews || []).splice(0).join(' ');

export { STATUSES, addStatus, removeStatus, applyChoiceStatuses, updateStatuses, sleepStatuses, activeStatuses, statusModifiers, describeModifiers, statusDetails, drainStatusNews };

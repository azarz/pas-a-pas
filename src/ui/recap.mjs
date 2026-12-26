/** Récapitulatif de fin de partie : affichage, enregistrement local, historique et partage. */
import { appState } from '../core/state.mjs';
import { fmt } from '../core/dom.mjs';
import { dayNumber, currentSeasonName, objectiveLabel } from '../game/context.mjs';
import { ACHIEVEMENTS } from '../game/achievements.mjs';
import { TrailNetwork } from '../network/trail-network.mjs';

const KEY = 'pas-a-pas:recaps:v1';
let shown = null;
const $id = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function history() {
  try { const list = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(list) ? list : []; } catch { return []; }
}
function store(list) {
  try { localStorage.setItem(KEY, JSON.stringify(list)); return true; } catch { return false; }
}

/** Photographie la partie terminée (données autonomes, sérialisables). */
export function buildRecap(reason, title, text) {
  const game = appState.game, net = game.network?.enabled ? game.network : null, s = game.achievementStats || {};
  const happy = reason === 'success' || reason === 'free';
  const trace = !net ? [] : net.visitedEdgeIds.map(id => TrailNetwork.edge(id)).filter(Boolean)
    .map(edge => edge.coords.map(c => [+c[0].toFixed(5), +c[1].toFixed(5)]));
  const reached = net ? net.waypoints.filter(w => w.key !== 'start' && net.reachedWaypoints.includes(w.key)) : [];
  const missed = net ? net.waypoints.filter(w => w.key !== 'start' && !net.reachedWaypoints.includes(w.key)) : [];
  const wins = reached.map(w => `Étape atteinte : ${w.name}`), fails = missed.map(w => `Étape manquée : ${w.name}`);
  if (happy) wins.unshift(title); else fails.unshift(`${title} : ${text}`);
  if (game.mishaps) fails.push(`${game.mishaps} incident(s) sur terrain difficile`);
  if (s.everInjured) fails.push('Blessure en cours de route'); else if (happy) wins.push('Aucune blessure');
  const stats = [
    ['Distance', `${fmt(game.totalKm)} km`], ['Jours', dayNumber()],
    ['Temps écoulé', `${Math.floor(game.elapsedMinutes / 60)} h`],
    ['Altitude max', s.altitude ? `${Math.round(s.altitude)} m` : '—'],
    ['Endurance', `${Math.round(game.global)} %`], ['Hydratation', `${Math.round(game.hydration)} %`]
  ];
  return {
    id: `${Date.now()}-${game.seedLabel}`, date: new Date().toISOString(), happy, title,
    place: net ? net.startName : 'Bedous', season: currentSeasonName(), objective: objectiveLabel(), seed: game.seedLabel,
    stats, wins, fails, trace,
    achievements: ACHIEVEMENTS.filter(a => game.unlocked?.includes(a.id)).map(a => `${a.icon} ${a.title}`),
    journal: game.journal.map(({ time, title, text }) => ({ time, title, text }))
  };
}

/** Projette la trace dans un cadre w × h (longitude corrigée par la latitude). */
function project(trace, w, h, pad = 16) {
  const all = trace.flat();
  if (!all.length) return [];
  const k = Math.cos(all[0][1] * Math.PI / 180);
  const xs = all.map(p => p[0] * k), ys = all.map(p => p[1]);
  const min = a => a.reduce((m, v) => Math.min(m, v)), max = a => a.reduce((m, v) => Math.max(m, v));
  const x0 = min(xs), y0 = min(ys), dx = max(xs) - x0, dy = max(ys) - y0;
  const scale = Math.min((w - 2 * pad) / (dx || 1e-4), (h - 2 * pad) / (dy || 1e-4));
  return trace.map(line => line.map(([x, y]) => [(w - dx * scale) / 2 + (x * k - x0) * scale, (h + dy * scale) / 2 - (y - y0) * scale]));
}

function traceSvg(recap) {
  const lines = project(recap.trace, 600, 340);
  if (!lines.length) return '<p class="recap-empty">Pas de trace cartographique pour cette randonnée.</p>';
  const d = lines.map(l => 'M' + l.map(p => p.map(Math.round).join(' ')).join('L')).join('');
  const [x, y] = lines[0][0];
  return `<svg class="recap-trace" viewBox="0 0 600 340" role="img" aria-label="Trace du parcours"><path d="${d}"/><circle cx="${x}" cy="${y}" r="7"/></svg>`;
}

const when = recap => new Date(recap.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
const list = (title, items) => items.length ? `<h3>${title}</h3><ul>${items.map(i => `<li>${esc(i)}</li>`).join('')}</ul>` : '';

function open(title, html) {
  $id('recap-title').textContent = title;
  $id('recap-body').innerHTML = html;
  $id('recap-modal').classList.remove('hidden');
}

export function showRecap(recap) {
  shown = recap;
  const saved = history().some(r => r.id === recap.id);
  open(recap.title, `<p>${esc(recap.place)}, ${esc(recap.season.toLowerCase())}, ${when(recap)}. Objectif : ${esc(recap.objective)}. Graine ${esc(recap.seed)}.</p>
    ${traceSvg(recap)}
    <dl class="recap-stats">${recap.stats.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
    ${list('Réussites', recap.wins)}${list('Échecs', recap.fails)}${list('Succès obtenus', recap.achievements)}
    <details><summary>Carnet de route</summary>${list('', recap.journal.slice().reverse().map(j => `${j.time} · ${j.title}. ${j.text}`))}</details>
    <div class="recap-actions">
      <button class="primary-button" type="button" data-recap="share">Partager</button>
      <button class="quiet-button" type="button" data-recap="${saved ? 'delete' : 'save'}">${saved ? 'Supprimer' : 'Enregistrer'}</button>
      <button class="quiet-button" type="button" data-recap="history">Mes randonnées</button>
    </div><p id="recap-status" role="status"></p>`);
}

function showHistory() {
  const items = history();
  open('Mes randonnées', items.length
    ? items.map(r => `<button class="recap-row" type="button" data-id="${esc(r.id)}"><strong>${r.happy ? '✓' : '!'} ${esc(r.place)} : ${esc(r.title)}</strong><small>${when(r)}, ${esc(r.stats[0][1])}</small></button>`).join('')
    : '<p class="recap-empty">Aucune randonnée enregistrée. Termine une partie puis choisis « Enregistrer ».</p>');
}

/** Image PNG partageable : titre, trace, statistiques, succès. */
function image(recap) {
  const canvas = Object.assign(document.createElement('canvas'), { width: 1080, height: 1350 });
  const c = canvas.getContext('2d');
  const write = (t, y, size = 36, x = 70) => { c.font = `${size}px sans-serif`; c.fillText(t, x, y, 1080 - x - 50); };
  c.fillStyle = '#f5f6f0'; c.fillRect(0, 0, 1080, 1350);
  c.fillStyle = '#1d2b24';
  write('Pas à Pas', 90, 32); write(recap.title, 165, 58); write(`${recap.place}, ${recap.season.toLowerCase()}, ${when(recap)}`, 225, 32);
  c.strokeStyle = '#2f7a45'; c.lineWidth = 8; c.lineCap = c.lineJoin = 'round';
  for (const line of project(recap.trace, 940, 620)) {
    c.beginPath(); line.forEach(([x, y], i) => c[i ? 'lineTo' : 'moveTo'](x + 70, y + 260)); c.stroke();
  }
  recap.stats.forEach(([k, v], i) => { const x = 70 + (i % 3) * 320, y = 950 + Math.floor(i / 3) * 120; write(k, y, 28, x); write(String(v), y + 52, 48, x); });
  write(recap.achievements.length ? `${recap.achievements.length} succès obtenu(s)` : '', 1210);
  write(recap.achievements.slice(0, 3).join('   '), 1265, 30);
  return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
}

async function share(recap) {
  const text = `Pas à Pas : ${recap.title} (${recap.place}). ${recap.stats.slice(0, 2).map(s => s.join(' : ')).join(', ')}.`;
  const status = message => { if ($id('recap-status')) $id('recap-status').textContent = message; };
  try {
    const blob = await image(recap);
    const file = new File([blob], 'pas-a-pas.png', { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) return await navigator.share({ files: [file], text });
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: file.name });
    link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    try { await navigator.clipboard.writeText(text); status('Image téléchargée et résumé copié.'); } catch { status('Image téléchargée.'); }
  } catch (error) {
    if (error.name !== 'AbortError') status('Le partage a échoué. Réessaie.');
  }
}

export function wireRecap() {
  document.body.insertAdjacentHTML('beforeend', `<div id="recap-modal" class="modal hidden" role="dialog" aria-modal="true" aria-labelledby="recap-title">
    <div class="modal-backdrop"></div><section class="modal-card recap-card">
      <div class="modal-heading"><h2 id="recap-title"></h2><button class="close-button" type="button" aria-label="Fermer">×</button></div>
      <div id="recap-body"></div></section></div>`);
  $id('try-again').insertAdjacentHTML('beforebegin', '<button id="recap-open" class="primary-button" type="button">Voir le récapitulatif</button>');
  document.querySelector('.setup-card .section-heading').insertAdjacentHTML('beforeend', '<button id="history-open" class="quiet-button" type="button">Mes randonnées</button>');
  const modal = $id('recap-modal'), close = () => modal.classList.add('hidden');
  $id('recap-open').addEventListener('click', () => appState.game?.recap && showRecap(appState.game.recap));
  $id('history-open').addEventListener('click', showHistory);
  document.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
  modal.addEventListener('click', event => {
    if (event.target.closest('.modal-backdrop, .close-button')) return close();
    const row = event.target.closest('[data-id]');
    if (row) return showRecap(history().find(r => r.id === row.dataset.id));
    const action = event.target.closest('[data-recap]')?.dataset.recap;
    if (action === 'share') share(shown);
    if (action === 'history') showHistory();
    if (action === 'save') {
      if (store([shown, ...history()].slice(0, 30))) showRecap(shown);
      else $id('recap-status').textContent = 'Enregistrement impossible : stockage plein ou bloqué.';
    }
    if (action === 'delete' && window.confirm('Supprimer cette randonnée ?')) { store(history().filter(r => r.id !== shown.id)); showHistory(); }
  });
}

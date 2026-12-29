/**
 * ui/setup.mjs
 * Responsabilité : setSetupStatus, wirePlaceField, clearProposals, previewSvg, hoursText, renderProposals, setPlayMode, prepareFreePlay, prepareItineraries, wireEvents.
 */
import { TrailNetwork } from '../network/trail-network.mjs';
import { appState } from '../core/state.mjs';
import { $, $$, escapeHTML, fmt } from '../core/dom.mjs';
import { FREE_INITIAL_MARGIN_KM } from '../game/network-plan.mjs';
import { startGame } from '../game/session.mjs';
import { toggleIgnLayer } from '../map/ign.mjs';
import { planFromGpx, readGpxFile } from '../network/gpx.mjs';
import { resetNetworkMap } from '../map/network-map.mjs';
import { openInventory, showToast, toggleModal } from './inventory.mjs';

function setSetupStatus(message, tone = '') {
  const status = $('#network-setup-status');
  if (!status) return;
  status.classList.remove('error', 'success');
  if (tone) status.classList.add(tone);
  status.textContent = message;
}

function wirePlaceField({ input, list, hint, key, bias }) {
  const field = $(input), box = $(list), note = $(hint);
  let timer = null, serial = 0;
  const close = () => { box.classList.add('hidden'); box.innerHTML = ''; };
  const choose = place => {
    appState.setup[key] = { name: place.name, lon: place.lon, lat: place.lat, kind: place.kind, subtitle: place.subtitle, offline: Boolean(place.offline) };
    field.value = place.name;
    note.textContent = `${place.kind === 'ville' ? 'Commune' : 'Lieu'} · ${place.subtitle || 'position trouvée'}${place.offline ? ' · géocodeur injoignable, position approximative' : ''}`;
    close();
    clearProposals();
  };
  const search = async (immediate = false) => {
    const text = field.value.trim();
    const mine = ++serial;
    if (text.length < 2) { close(); return []; }
    if (!immediate) await new Promise(resolve => { clearTimeout(timer); timer = setTimeout(resolve, 320); });
    if (mine !== serial) return [];
    note.textContent = 'Recherche…';
    const results = await TrailNetwork.geocode(text, { bias: bias?.() || undefined });
    if (mine !== serial) return [];
    note.textContent = results.length ? 'Choisis un lieu dans la liste.' : 'Aucun lieu trouvé : essaie un autre nom ou ajoute le département.';
    box.innerHTML = '';
    results.forEach(place => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'place-option';
      button.innerHTML = `<strong>${escapeHTML(place.name)}</strong><small>${escapeHTML(place.kind === 'ville' ? 'Commune' : 'Lieu')}${place.subtitle ? ' · ' + escapeHTML(place.subtitle) : ''}</small>`;
      button.addEventListener('click', () => choose(place));
      box.appendChild(button);
    });
    box.classList.toggle('hidden', !results.length);
    return results;
  };
  field.addEventListener('input', () => { appState.setup[key] = null; clearProposals(); search(); });
  field.addEventListener('keydown', async event => {
    if (event.key === 'Enter') { event.preventDefault(); const results = await search(true); if (results[0]) choose(results[0]); }
    if (event.key === 'Escape') close();
  });
  document.addEventListener('click', event => { if (!box.contains(event.target) && event.target !== field) close(); });
  // Résolution à la volée si la personne a tapé un nom sans cliquer sur une suggestion.
  return async () => {
    if (appState.setup[key]) return appState.setup[key];
    const results = await search(true);
    if (results[0]) choose(results[0]);
    return appState.setup[key];
  };
}

function clearProposals() {
  appState.setup.itineraries = []; appState.setup.selected = null; appState.setup.freeStart = null;
  const box = $('#route-proposals');
  if (box) box.innerHTML = '';
  const start = $('#start-game');
  if (start) start.disabled = true;
}

function previewSvg(path) {
  const coords = TrailNetwork.pathCoords(path);
  if (coords.length < 2) return '';
  const box = coords.reduce((b, c) => ({ w: Math.min(b.w, c[0]), e: Math.max(b.e, c[0]), s: Math.min(b.s, c[1]), n: Math.max(b.n, c[1]) }), { w: Infinity, e: -Infinity, s: Infinity, n: -Infinity });
  const kx = Math.cos(((box.s + box.n) / 2) * Math.PI / 180);
  const width = Math.max((box.e - box.w) * kx, 1e-6), height = Math.max(box.n - box.s, 1e-6);
  const scale = Math.min(104 / width, 64 / height);
  const ox = (120 - width * scale) / 2, oy = (76 - height * scale) / 2;
  const d = coords.filter((_, i) => i % Math.ceil(coords.length / 160) === 0 || i === coords.length - 1)
    .map((c, i) => `${i ? 'L' : 'M'}${(ox + (c[0] - box.w) * kx * scale).toFixed(1)},${(76 - oy - (c[1] - box.s) * scale).toFixed(1)}`).join(' ');
  const first = coords[0];
  return `<svg viewBox="0 0 120 76" aria-hidden="true"><path d="${d}" fill="none" stroke="#577c59" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${(ox + (first[0] - box.w) * kx * scale).toFixed(1)}" cy="${(76 - oy - (first[1] - box.s) * scale).toFixed(1)}" r="3.2" fill="#bd7959"/></svg>`;
}

function hoursText(minutes) {
  const h = Math.floor(minutes / 60), m = Math.round(minutes % 60);
  return `${h} h ${String(m).padStart(2, '0')}`;
}

function renderProposals(plan) {
  const box = $('#route-proposals');
  box.innerHTML = '';
  plan.itineraries.forEach((it, index) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'proposal';
    card.setAttribute('aria-pressed', 'false');
    const elevation = it.stats.elevationKnown ? `+${fmt(it.stats.up, 0)} m / −${fmt(it.stats.down, 0)} m` : 'altitude non calculée';
    const perDay = it.days.map((d, i) => `<li><b>Jour ${i + 1}</b> ${fmt(d.km)} km${it.stats.elevationKnown ? ` · +${fmt(d.up, 0)} m` : ''} · ${hoursText(d.minutes)}</li>`).join('');
    card.innerHTML = `<div class="proposal-art">${previewSvg(it.path)}</div><div class="proposal-body"><div class="proposal-head"><strong>${escapeHTML(it.title)}</strong>${index === 0 ? '<span class="proposal-badge">Recommandé</span>' : ''}</div><p>${escapeHTML(it.summary)}</p><div class="proposal-stats"><span>${fmt(it.stats.distance / 1000)} km</span><span>${elevation}</span><span>≈ ${hoursText(it.stats.minutes)} de marche</span><span>${Math.round(it.trailShare * 100)} % chemins et sentiers</span></div><ul class="proposal-days">${perDay}</ul></div>`;
    card.addEventListener('click', () => {
      appState.setup.selected = it;
      $$('.proposal', box).forEach(el => { el.classList.toggle('selected', el === card); el.setAttribute('aria-pressed', String(el === card)); });
      $('#start-game').disabled = false;
    });
    box.appendChild(card);
  });
  appState.setup.itineraries = plan.itineraries;
  // Présélection de la meilleure proposition : un clic de moins pour les joueurs pressés.
  box.firstElementChild?.click();
}

function setPlayMode(mode) {
  appState.setup.mode = mode;
  $('#setup-grid').classList.toggle('free-mode', mode === 'free');
  $('#setup-grid').classList.toggle('gpx-mode', mode === 'gpx');
  $('#prepare-routes').textContent = mode === 'free' ? 'Charger la zone de départ' : 'Rechercher des itinéraires';
  $('#network-setup-label').textContent = mode === 'free' ? 'Zone de départ · réseau pédestre BD TOPO V3' : 'Itinéraires · réseau pédestre BD TOPO V3';
  $('#start-game').innerHTML = mode === 'free' ? 'Partir en jeu libre <span>→</span>' : 'Partir avec cet itinéraire <span>→</span>';
  clearProposals();
  if (mode === 'gpx') {
    $('#prepare-routes').textContent = 'Recaler la trace';
    $('#network-setup-label').textContent = 'Trace GPX · recalage sur la BD TOPO V3';
    setSetupStatus('Choisis un fichier GPX. Une connexion Internet est nécessaire.');
    return;
  }
  setSetupStatus(mode === 'free'
    ? 'Renseigne un point de départ, puis charge la zone : le réseau se prolongera ensuite au fil de ta marche, sans limite de temps. Une connexion Internet est nécessaire.'
    : 'Renseigne un départ et une durée, puis lance la recherche. Une connexion Internet est nécessaire.');
}

async function prepareFreePlay() {
  if (appState.setup.busy) return;
  const button = $('#prepare-routes');
  appState.setup.busy = true; button.disabled = true; clearProposals();
  try {
    setSetupStatus('Recherche du point de départ…');
    const start = await appState.resolveStart();
    if (!start) throw new Error('Choisis un point de départ : une commune, un village ou un lieu connu.');
    const graph = await TrailNetwork.loadArea({ points: [start], marginKm: FREE_INITIAL_MARGIN_KM, onProgress: message => setSetupStatus(message) });
    const snap = TrailNetwork.nearestNode(start.lon, start.lat, { maxDistance: 5000 });
    if (!snap) throw new Error(`Aucun chemin à moins de 5 km de « ${start.name} » dans les données chargées. Essaie un lieu plus proche d’un sentier ou d’une route.`);
    const wantElevation = $('#use-elevation').checked;
    if (wantElevation) {
      setSetupStatus('Calcul des altitudes (API altimétrique IGN)…');
      await TrailNetwork.enrichElevation({ onProgress: message => setSetupStatus(message) });
    }
    appState.setup.freeStart = { name: start.name, nodeId: snap.node.id, snap: snap.distance, kind: start.kind };
    appState.setup.freeElevation = wantElevation;
    const stats = graph.stats;
    const notes = [];
    if (snap.distance > 600) notes.push(`départ raccordé au réseau à ${Math.round(snap.distance)} m`);
    if (stats.failedTiles) notes.push(`${stats.failedTiles} zone(s) non chargée(s), retentées pendant la partie`);
    notes.push(`altitudes ${graph.elevation}`);
    setSetupStatus(`Zone de départ chargée : ${stats.edgeCount.toLocaleString('fr-FR')} tronçons, ${fmt(stats.mainComponentKm, 0)} km de réseau relié · ${notes.join(' · ')}. Le réseau se prolongera au fil de ta marche.`, 'success');
    $('#start-game').disabled = false;
  } catch (error) {
    console.error('Préparation du jeu libre :', error);
    setSetupStatus(`${error.message} Tu peux réessayer, ou lancer la démo hors-ligne.`, 'error');
    const details = $('#network-diagnostic');
    if (details) { details.textContent = TrailNetwork.getDiagnostic().join('\n'); details.classList.toggle('hidden', !details.textContent); }
  } finally {
    appState.setup.busy = false; button.disabled = false;
  }
}

async function prepareGpx() {
  if (appState.setup.busy) return;
  const file = $('#gpx-file').files[0];
  if (!file) { setSetupStatus('Choisis d’abord un fichier GPX.', 'error'); return; }
  const button = $('#prepare-routes');
  appState.setup.busy = true; button.disabled = true; clearProposals();
  try {
    setSetupStatus('Lecture de la trace GPX…');
    const trace = await readGpxFile(file);
    const season = $('#season-select').value, pace = $('#pace-select').value;
    const plan = await planFromGpx(trace, { season, pace, onProgress: message => setSetupStatus(message) });
    if (appState.setup.mode !== 'gpx') return;
    Object.assign(appState.setup, { start: plan.start, goal: null, params: { days: plan.days, shape: plan.shape, season, pace } });
    renderProposals({ itineraries: [plan.itinerary] });
    setSetupStatus(`Trace recalée : ${fmt(plan.itinerary.stats.distance / 1000)} km, dont ${fmt(plan.offKm)} km hors sentier (${plan.offCount} traversée(s)) · trace d’origine : ${fmt(plan.traceKm)} km.`, 'success');
  } catch (error) {
    console.error('Import GPX :', error);
    setSetupStatus(error.message, 'error');
  } finally {
    appState.setup.busy = false; button.disabled = false;
  }
}

async function prepareItineraries() {
  if (appState.setup.mode === 'gpx') return prepareGpx();
  if (appState.setup.mode === 'free') return prepareFreePlay();
  if (appState.setup.busy) return;
  const button = $('#prepare-routes');
  appState.setup.busy = true; button.disabled = true; clearProposals();
  try {
    const days = Number($('#days-select').value);
    const pace = $('#pace-select').value;
    const season = $('#season-select').value;
    const shape = $('#shape-select').value;
    const wantsGoal = $('input[name="objective-mode"]:checked')?.value === 'place';
    setSetupStatus('Recherche du point de départ…');
    const start = await appState.resolveStart();
    if (!start) throw new Error('Choisis un point de départ : une commune, un village ou un lieu connu.');
    let goal = null;
    if (wantsGoal) {
      goal = await appState.resolveGoal();
      if (!goal) throw new Error('Choisis un objectif dans la liste, ou sélectionne « Laisse-moi surprendre ».');
    }
    appState.setup.goal = goal;
    const points = [start, ...(goal ? [goal] : [])];
    const marginKm = goal ? 5 + days * 1.5 : Math.min(16, 4 + days * 3);
    const box = TrailNetwork.bboxAround(points, marginKm);
    const tiles = TrailNetwork.countTiles(box);
    if (tiles > 140) throw new Error(`La zone à charger serait trop grande (${tiles} zones). Rapproche l’objectif du départ ou réduis la durée.`);
    const graph = await TrailNetwork.loadArea({ points, marginKm, onProgress: message => setSetupStatus(message) });
    const snap = TrailNetwork.nearestNode(start.lon, start.lat, { maxDistance: 5000 });
    if (!snap) throw new Error(`Aucun chemin à moins de 5 km de « ${start.name} » dans les données chargées. Essaie un lieu plus proche d’un sentier ou d’une route.`);
    start.snap = snap.distance;
    let goalNodeId = null;
    if (goal) {
      const goalSnap = TrailNetwork.nearestNode(goal.lon, goal.lat, { maxDistance: 4000, component: snap.node.comp });
      if (!goalSnap) throw new Error(`« ${goal.name} » n’est pas relié à « ${start.name} » par les chemins chargés (ou se trouve à plus de 4 km du réseau). Essaie un objectif plus proche, ou vérifie son orthographe.`);
      goal.snap = goalSnap.distance;
      goalNodeId = goalSnap.node.id;
    }
    if ($('#use-elevation').checked) {
      setSetupStatus('Calcul des altitudes (API altimétrique IGN)…');
      const result = await TrailNetwork.enrichElevation({ onProgress: message => setSetupStatus(message) });
      if (!result.ok && result.reason !== 'graphe absent' && result.total) setSetupStatus('Altitudes indisponibles : la planification se fait sans dénivelé.');
    }
    setSetupStatus('Construction des itinéraires…');
    await new Promise(resolve => setTimeout(resolve, 30));
    appState.setup.params = { days, pace, season, shape };
    const plan = TrailNetwork.planItineraries({ startNodeId: snap.node.id, goalNodeId, goalName: goal?.name, days, season, pace, shape });
    const stats = graph.stats;
    const notes = [];
    if (snap.distance > 600) notes.push(`départ raccordé au réseau à ${Math.round(snap.distance)} m`);
    if (goal && goal.snap > 600) notes.push(`objectif accroché à ${Math.round(goal.snap)} m du point exact`);
    if (stats.failedTiles) notes.push(`${stats.failedTiles} zone(s) du réseau non chargée(s)`);
    if (stats.repairs.snapped + stats.repairs.linked) notes.push(`${stats.repairs.snapped + stats.repairs.linked} jonction(s) manquante(s) réparée(s)`);
    notes.push(`altitudes ${graph.elevation}`);
    setSetupStatus(`${plan.itineraries.length} itinéraire(s) proposé(s) sur ${stats.edgeCount.toLocaleString('fr-FR')} tronçons (${fmt(stats.mainComponentKm, 0)} km de réseau relié) · ${notes.join(' · ')}.${plan.warnings.length ? ' ' + plan.warnings.join(' ') : ''}`, 'success');
    renderProposals(plan);
  } catch (error) {
    console.error('Préparation de l’itinéraire :', error);
    setSetupStatus(`${error.message} Tu peux réessayer, ou lancer la démo hors-ligne.`, 'error');
    const details = $('#network-diagnostic');
    if (details) { details.textContent = TrailNetwork.getDiagnostic().join('\n'); details.classList.toggle('hidden', !details.textContent); }
  } finally {
    appState.setup.busy = false; button.disabled = false;
  }
}

function wireEvents() {
  $$('.pack-option').forEach(button => button.addEventListener('click', () => {
    appState.chosenPack = button.dataset.pack;
    $$('.pack-option').forEach(el => el.classList.toggle('selected', el === button));
  }));
  $('#start-game').addEventListener('click', () => startGame());
  $('#start-demo')?.addEventListener('click', () => startGame({ schematic: true }));
  $('#prepare-routes').addEventListener('click', prepareItineraries);
  appState.resolveStart = wirePlaceField({ input: '#start-input', list: '#start-suggestions', hint: '#start-hint', key: 'start' });
  appState.resolveGoal = wirePlaceField({ input: '#goal-input', list: '#goal-suggestions', hint: '#goal-hint', key: 'goal', bias: () => appState.setup.start });
  $$('input[name="play-mode"]').forEach(radio => radio.addEventListener('change', () => setPlayMode($('input[name="play-mode"]:checked').value)));
  $$('input[name="objective-mode"]').forEach(radio => radio.addEventListener('change', () => {
    const place = $('input[name="objective-mode"]:checked').value === 'place';
    $('#goal-field').classList.toggle('hidden', !place);
    clearProposals();
  }));
  ['#days-select', '#pace-select', '#season-select', '#shape-select'].forEach(id => $(id)?.addEventListener('change', clearProposals));
  $('#restart-top').addEventListener('click', () => {
    if (appState.game && !appState.game.ended && !window.confirm('Recommencer et perdre la progression actuelle ?')) return;
    $('#game-screen').classList.add('hidden'); $('#setup-screen').classList.remove('hidden'); $('#gameover-modal').classList.add('hidden'); $('#top-status').textContent = 'PRÊT POUR LE DÉPART'; appState.game = null; resetNetworkMap();
  });
  $('#try-again').addEventListener('click', () => {
    $('#gameover-modal').classList.add('hidden'); $('#game-screen').classList.add('hidden'); $('#setup-screen').classList.remove('hidden'); $('#top-status').textContent = 'PRÊT POUR LE DÉPART'; appState.game = null; resetNetworkMap();
  });
  $('#open-inventory').addEventListener('click', openInventory);
  $('#inventory-dock').addEventListener('click', openInventory);
  // Sur téléphone, le profil altimétrique rejoint la zone qui défile.
  const phone = window.matchMedia?.('(max-width:760px) and (min-height:560px)');
  if (phone) {
    const placeProfile = () => $(phone.matches ? '.center-column' : '.left-column').append($('.profile-panel'));
    placeProfile();
    phone.addEventListener('change', placeProfile);
  }
  $('#journal-dock').addEventListener('click', () => { $('#journal-list').scrollIntoView({ behavior: 'smooth', block: 'center' }); showToast('Journal de bord'); });
  $$('[data-close="inventory"]').forEach(button => button.addEventListener('click', () => toggleModal('inventory', false)));
  $('#toggle-ign').addEventListener('click', toggleIgnLayer);
  $('#gpx-file').addEventListener('change', prepareGpx);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') toggleModal('inventory', false);
  });
}

export { setSetupStatus, wirePlaceField, clearProposals, previewSvg, hoursText, renderProposals, setPlayMode, prepareFreePlay, prepareItineraries, wireEvents };

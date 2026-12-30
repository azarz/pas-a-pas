/**
 * ui/game-render.mjs
 * Responsabilité : renderChoices, renderAll, renderHeader, renderEvent, renderVitals, renderInventorySummary, renderJournal.
 */
import { appState } from '../core/state.mjs';
import { $, clamp, escapeHTML, fmt } from '../core/dom.mjs';
import { clockString, currentNode, dayNumber, maxGlobal } from '../game/context.mjs';
import { makeNodeEvent } from '../game/demo-events.mjs';
import { activeStatuses, statusDetails, updateStatuses } from '../game/status.mjs';
import { injuryLabel, riskPreview } from '../game/incidents.mjs';
import { findItem, hasGear, campQuality, inventoryStats } from '../game/inventory.mjs';
import { activateChoice, planWalk } from '../game/walking.mjs';
import { pauseOptions, PAUSE_ACTIONS } from '../game/pause.mjs';
import { OPTION_COLORS, renderMap, setMapHover, setNetworkOptions } from '../map/network-map.mjs';
import { hideTooltip } from './tooltip.mjs';
import { renderProfile } from './inventory.mjs';
import { renderLandscape } from './landscape.mjs';

function renderChoices(event) {
  const box = $('#choices');
  box.innerHTML = '';
  const mapOptions = [];
  event.choices.forEach((choice, index) => {
    const survivalActions = ['rest', 'drink', 'eat', 'camp', 'fill_water_camp', 'emergency_sleep', 'toilet_urine', 'toilet_stool'];
    const disabledByMind = appState.game.mental >= 90 && ['travel', 'night_push'].includes(choice.action);
    const severeMindLock = appState.game.mental >= 96 && !survivalActions.includes(choice.action) && choice.action !== 'shortcut';
    const forcedRouteChoice = appState.game.mental >= 88 && (event.choices || []).some(option => option.forceOnMental);
    const isRouteChoice = ['travel', 'shortcut', 'night_push'].includes(choice.action);
    const disabled = disabledByMind || severeMindLock || (forcedRouteChoice && isRouteChoice && !choice.forceOnMental);
    const button = document.createElement('button');
    button.className = `choice-button${choice.dangerous ? ' danger' : ''}`;
    button.type = 'button';
    button.disabled = disabled;
    const num = String(index + 1).padStart(2, '0');
    const preview = riskPreview(choice);
    const walkInfo = appState.game.network?.enabled && !choice.segmentEdgeIds?.length ? planWalk(choice) : null;
    const walkNote = walkInfo?.edgeIds.length ? ` · avance de ${fmt(walkInfo.km)} km` : '';
    const routeNodes = choice.segmentNodeIds || (walkInfo?.edgeIds.length ? walkInfo.nodeIds : null);
    const routeEdges = choice.segmentEdgeIds || (walkInfo?.edgeIds.length ? walkInfo.edgeIds : null);
    const pauses = pauseOptions(choice, appState.game.short);
    button.innerHTML = `<span class="choice-index">${num}</span><span class="choice-copy"><strong>${escapeHTML(choice.label)}${disabled ? ' · indisponible' : ''}</strong><small>${escapeHTML(choice.detail || '')}</small></span><span class="choice-cost">${escapeHTML(pauses.length ? 'pause · durée au choix' : choice.meta || '')}${escapeHTML(walkNote)}${preview ? `<b class="choice-risk risk-${preview.tier}">${escapeHTML(preview.text)}</b>` : ''}</span>`;
    let panel = null;
    if (pauses.length) {
      panel = document.createElement('div');
      panel.className = 'pause-options hidden';
      pauses.forEach(option => {
        const sub = document.createElement('button');
        sub.type = 'button';
        sub.className = 'pause-option';
        sub.innerHTML = `<strong>Attendre ${option.minutes} min</strong><small>${escapeHTML(option.label)}</small>`;
        sub.addEventListener('click', () => activateChoice({ ...choice, minutes: option.minutes }));
        panel.appendChild(sub);
      });
      button.setAttribute('aria-expanded', 'false');
      button.addEventListener('click', () => button.setAttribute('aria-expanded', String(!panel.classList.toggle('hidden'))));
    } else button.addEventListener('click', () => activateChoice(choice));
    if (appState.game.network?.enabled && routeEdges?.length) {
      // Chaque option qui suit un tronçon a sa couleur : survol ou focus → le tronçon s'allume sur la carte.
      const color = OPTION_COLORS[index % OPTION_COLORS.length];
      button.classList.add('has-route');
      button.style.setProperty('--opt-color', color);
      mapOptions.push({ index, number: String(index + 1), color, nodeIds: routeNodes, edgeIds: routeEdges });
      const on = () => setMapHover(index), off = () => setMapHover(null);
      button.addEventListener('pointerenter', on); button.addEventListener('pointerleave', off);
      button.addEventListener('focus', on); button.addEventListener('blur', off);
    }
    box.appendChild(button);
    if (panel) box.appendChild(panel);
  });
  setNetworkOptions(mapOptions);
  if (appState.game.mental >= 88 && (event.choices || []).some(choice => choice.forceOnMental)) {
    const note = document.createElement('div');
    note.className = 'decision-feedback';
    note.textContent = 'La fatigue mentale brouille ton jugement : le passage risqué mais plus court devient irrésistible. Les autres itinéraires sont grisés.';
    box.appendChild(note);
  }
}

function renderAll() {
  if (!appState.game) return;
  if (!appState.game.ended) updateStatuses();
  renderHeader(); renderMap(); renderProfile(); renderEvent(); renderVitals(); renderInventorySummary(); renderJournal(); renderLandscape();
}

function renderHeader() {
  const day = dayNumber();
  $('#day-chip').textContent = appState.game.network?.free
    ? `JOUR ${String(day).padStart(2, '0')}`
    : appState.game.network?.enabled
    ? `JOUR ${String(day).padStart(2, '0')} / ${String(appState.game.network.days).padStart(2, '0')}`
    : `JOUR ${String(day).padStart(2, '0')} / ${appState.game.goal === 'bergout' ? '01' : appState.game.goal === 'hourquet' ? '02' : '03'}`;
  $('#clock-time').textContent = clockString();
  const injuryChip = $('#injury-chip');
  if (injuryChip) { injuryChip.textContent = injuryLabel(); injuryChip.classList.toggle('hidden', !appState.game.injury); injuryChip.dataset.level = String(appState.game.injury || 0); }
  $('#clock-weather').textContent = `${appState.game.weather.icon} ${appState.game.weather.label}`;
  const place = currentNode();
  const altitudeText = Number.isFinite(place.altitude) ? `${fmt(place.altitude, 0)} m` : 'altitude non calculée';
  $('#location-name').textContent = `${place.name} · ${altitudeText}`;
  $('#dock-place').textContent = place.short;
  const goalKm = appState.game.network?.enabled ? appState.game.network.plannedKm : appState.game.goal === 'bergout' ? 6 : appState.game.goal === 'hourquet' ? 14 : 29.6;
  const progress = clamp((appState.game.totalKm / Math.max(0.1, goalKm)) * 100);
  $('#progress-value').textContent = `${Math.round(progress)} %`;
  $('#progress-fill').style.width = `${progress}%`;
}

function renderEvent() {
  const event = appState.game.activeEvent || makeNodeEvent();
  $('#decision-kicker').textContent = event.kicker || 'CHOIX SUR LE PARCOURS';
  $('#event-tag').textContent = event.tag || 'ÉTAPE';
  $('#event-title').textContent = event.title;
  $('#event-description').textContent = event.description;
  $('#choice-hint').textContent = event.type === 'arrival' ? 'Valide pour terminer la randonnée' : 'Une décision peut modifier tes réserves';
  const choices = [...(event.choices || [])];
  if (event.type !== 'arrival') {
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
  renderChoices({ ...event, choices: choices.filter(c => !c.needs || hasGear(c.needs)).map(c => !['camp', 'fill_water_camp'].includes(c.action) ? c : {
    ...c, ...(hasGear('shelter') ? {} : { label: 'Dormir à la belle étoile ici', detail: 'Sans tente : la pluie et le vent comptent beaucoup.' }),
    meta: `bonne nuit : ${Math.round(campQuality(c.shelter || currentNode().shelter) * 100)} %`
  }) });
  if (event.type === 'arrival') $('#decision-kicker').textContent = 'OBJECTIF ATTEINT';
}

function renderVitals() {
  const values = [
    ['global', appState.game.global, maxGlobal(), 'v-global-value', 'g-global'],
    ['medium', appState.game.medium, 60, 'v-medium-value', 'g-medium'],
    ['short', appState.game.short, 35, 'v-short-value', 'g-short'],
    ['satiety', appState.game.satiety, 100, 'v-satiety-value', 'g-satiety'],
    ['hydration', appState.game.hydration, 100, 'v-hydration-value', 'g-hydration'],
    ['mental', appState.game.mental, 100, 'v-mental-value', 'g-mental'],
    ['urine', appState.game.urine, 100, 'v-urine-value', 'g-urine'],
    ['stool', appState.game.stool, 100, 'v-stool-value', 'g-stool'],
    ['heat', appState.game.heat, 100, 'v-heat-value', 'g-heat'],
    ['cold', appState.game.cold, 100, 'v-cold-value', 'g-cold']
  ];
  values.forEach(([key, value, max, labelId, barId]) => {
    $( `#${labelId}` ).textContent = key === 'global' || key === 'medium' || key === 'short' ? `${Math.round(value)} / ${max}` : `${Math.round(value)} %`;
    $(`#${barId}`).style.width = `${clamp((value / max) * 100)}%`;
  });
  const list = activeStatuses();
  hideTooltip();
  $('#status-effects').innerHTML = list.map(status => `<li><button type="button" class="status-effect" data-status="${escapeHTML(status.id)}" data-tip="${escapeHTML(statusDetails(status))}"><span aria-hidden="true">${escapeHTML(status.icon)}</span><strong>${escapeHTML(status.label)}</strong><span class="status-more" aria-hidden="true">ⓘ</span></button></li>`).join('');
  const injuryChip = $('#injury-chip');
  const injury = list.find(status => status.id === 'blessure');
  if (injuryChip && injury) injuryChip.dataset.tip = statusDetails(injury);
  const critical = $('#critical-note');
  const statuses = [];
  if (appState.game.global < 25) statuses.push('endurance basse');
  if (appState.game.hydration < 25) statuses.push('déshydratation');
  if (appState.game.satiety < 20) statuses.push('faim');
  if (appState.game.mental > 78) statuses.push('fatigue mentale');
  if (appState.game.heat > 75) statuses.push('surchauffe');
  if (appState.game.cold > 70) statuses.push('froid');
  if (statuses.length) {
    critical.textContent = `Attention : ${statuses.join(' · ')}.`;
    critical.className = `critical-note ${statuses.length > 1 || appState.game.global < 12 || appState.game.hydration < 12 ? 'danger' : 'warning'}`;
    $('#vitals-status').textContent = 'VIGILANCE';
    $('#vitals-status').style.color = '#a06c4e';
    $('#vitals-status').style.background = '#faf0e7';
  } else {
    critical.textContent = 'Tout va bien. Garde un œil sur tes réserves.';
    critical.className = 'critical-note';
    $('#vitals-status').textContent = 'STABLE';
    $('#vitals-status').style.color = '';
    $('#vitals-status').style.background = '';
  }
}

function renderInventorySummary() {
  const stats = inventoryStats();
  $('#pack-weight').textContent = `${fmt(stats.weight)} kg`;
  $('#pack-capacity').textContent = `Sac ${stats.capacity} L · ${fmt(stats.volume)} L occupés`;
  const percent = clamp(stats.volume / stats.capacity * 100);
  $('#pack-percent').textContent = `${Math.round(percent)} %`;
  $('#pack-fill').style.width = `${percent}%`;
  const provisions = `${fmt(stats.water / 1000)} / ${fmt(stats.maxWater / 1000)} L · ${fmt(stats.kcal, 0)} kcal`;
  $('#quick-items').innerHTML = `<span class="quick-item">◍ ${provisions}</span>`;
  $('#inventory-dock span').textContent = provisions;
  $('#inventory-weight').textContent = `${fmt(stats.weight)} kg`;
  $('#inventory-volume').textContent = `${fmt(stats.volume)} / ${stats.capacity} L`;
  $('#inventory-count').textContent = stats.count;
}

function renderJournal() {
  $('#log-count').textContent = `${String(appState.game.journal.length).padStart(2, '0')} ENTRÉE${appState.game.journal.length > 1 ? 'S' : ''}`;
  $('#journal-list').innerHTML = appState.game.journal.slice(0, 5).map(entry => `<div class="journal-entry"><div class="journal-time">${escapeHTML(entry.time)}</div><div><strong>${escapeHTML(entry.title)}</strong><p>${escapeHTML(entry.text)}</p></div></div>`).join('');
}

export { renderChoices, renderAll, renderHeader, renderEvent, renderVitals, renderInventorySummary, renderJournal };

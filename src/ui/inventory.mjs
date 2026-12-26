/**
 * ui/inventory.mjs
 * Responsabilité : renderProfile, openInventory, renderInventoryModal, toggleModal, showToast.
 */
import { TrailNetwork } from '../network/trail-network.mjs';
import { appState } from '../core/state.mjs';
import { $, escapeHTML, fmt } from '../core/dom.mjs';
import { PROFILE_DAYS } from '../game/content.mjs';
import { clockString, dayNumber } from '../game/context.mjs';
import { inventoryStats, isExpired, itemCurrentVolume, itemCurrentWeight } from '../game/inventory.mjs';
import { remainingNetworkPath } from '../game/network-plan.mjs';
import { addJournal } from '../game/session.mjs';
import { renderAll } from './game-render.mjs';

function renderProfile(profile = null) {
  const day = Math.min(3, dayNumber());
  if (!profile && appState.game?.network?.enabled) {
    const remaining = appState.game.network.free ? null : remainingNetworkPath();
    const nodeIds = [...(appState.game.network.traversedNodeIds || [appState.game.network.waypoints[0].nodeId])];
    const edgeIds = [...appState.game.network.visitedEdgeIds];
    if (remaining?.edgeIds?.length) {
      edgeIds.push(...remaining.edgeIds);
      nodeIds.push(...remaining.nodeIds.slice(1));
    }
    profile = TrailNetwork.getRouteProfile({ nodeIds, edgeIds });
  }
  if (!profile && appState.game?.network?.enabled) {
    $('#profile-day').textContent = 'RÉSEAU IGN';
    $('#profile-up').textContent = 'Altitude non disponible';
    $('#profile-down').textContent = 'Géométrie 2D seule';
    $('#profile-length').textContent = `${fmt(appState.game.network.free ? appState.game.network.distanceKm : appState.game.network.plannedKm)} km`;
    return;
  }
  const data = profile || PROFILE_DAYS[day];
  const svg = $('#elevation-profile');
  if (!data || !data.alt) return;
  const values = data.alt;
  const min = Math.min(...values) - 80;
  const max = Math.max(...values) + 100;
  const xs = values.map((_, i) => 12 + i * (306 / Math.max(1, values.length - 1)));
  const ys = values.map(v => 92 - ((v - min) / Math.max(1, max - min)) * 70);
  const points = xs.map((x, i) => `${x},${ys[i]}`).join(' ');
  const area = `12,100 ${points} 318,100`;
  svg.innerHTML = `<defs><linearGradient id="profileFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#aabd9f" stop-opacity=".55"/><stop offset="1" stop-color="#e7eee2" stop-opacity=".15"/></linearGradient></defs><path d="M ${area}" fill="url(#profileFill)"/><path d="M ${points}" fill="none" stroke="#648568" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 101 H318" stroke="#e1e8dd" stroke-width="1"/>${xs.map((x, i) => `<circle cx="${x}" cy="${ys[i]}" r="3" fill="#fffefa" stroke="#66896b" stroke-width="1.5"/><text x="${x}" y="114" text-anchor="middle" font-size="7" fill="#8b988c" font-family="DM Mono, monospace">${escapeHTML((data.labels || [])[i] || '')}</text>`).join('')}`;
  $('#profile-day').textContent = data.title || `JOUR ${day}`;
  $('#profile-up').textContent = `↗ +${fmt(data.up || 0, 0)} m`;
  $('#profile-down').textContent = `↘ −${fmt(data.down || 0, 0)} m`;
  $('#profile-length').textContent = `${fmt(data.length || 0)} km`;
}

function openInventory() {
  renderInventoryModal();
  $('#inventory-modal').classList.remove('hidden');
}

function renderInventoryModal() {
  const stats = inventoryStats();
  const detail = item => item.type === 'water' ? `${fmt(item.qty, 0)} / ${fmt(stats.maxWater, 0)} ml`
    : item.kcal ? `${item.qty} × ${item.kcal} kcal · ${item.expiresDay == null ? 'sans péremption' : isExpired(item) ? 'périmé' : `à manger avant la fin du jour ${item.expiresDay}`}${item.water ? ` · ${item.water} ml d’eau` : ''}` : 'Matériel';
  const total = `<p>Provisions : ${fmt(stats.water / 1000)} L d’eau · ${fmt(stats.kcal, 0)} / ${fmt(stats.maxKcal, 0)} kcal</p>`;
  $('#inventory-list').innerHTML = total + appState.game.inventory.filter(item => item.qty !== 0).map(item => `<div class="inventory-item"><div><strong>${escapeHTML(item.icon || '·')} ${escapeHTML(item.name)}</strong><small>${escapeHTML(detail(item))} · ${fmt(itemCurrentVolume(item))} L</small></div><div class="item-mass">${fmt(itemCurrentWeight(item))} kg</div></div>`).join('');
}

function toggleModal(name, show) {
  const modal = $(`#${name}-modal`);
  modal.classList.toggle('hidden', !show);
}

function showToast(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(appState.toastTimer);
  appState.toastTimer = setTimeout(() => toast.classList.remove('show'), 2200);
}

export { renderProfile, openInventory, renderInventoryModal, toggleModal, showToast };

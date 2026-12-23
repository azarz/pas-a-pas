/**
 * game/context.mjs
 * Responsabilité : currentNode, dayNumber, clockString, clockFromMinute, absoluteHour, maxGlobal, currentWeather, currentSeasonName, sunsetMinute, minuteOfDay, minutesUntilSunset, isNight, objectiveTargetIndex, objectiveLabel, terrainKindNow.
 */
import { TrailNetwork } from '../network/trail-network.mjs';
import { appState } from '../core/state.mjs';
import { ROUTE } from './content.mjs';

function currentNode() {
  if (appState.game?.network?.enabled) {
    const node = TrailNetwork.node(appState.game.network.currentNodeId);
    if (node) {
      const waypoint = appState.game.network.waypoints.find(point => point.nodeId === node.id);
      const connected = node.edges.map(id => TrailNetwork.edge(id)).filter(Boolean);
      const mostlyTrail = connected.length && connected.every(edge => ['sentier', 'chemin'].includes(edge.kind));
      // Le contexte (montagne, ville, plaine) vient du voisinage du nœud ; un point d'étape habité est toujours « ville ».
      const kind = waypoint?.settlement ? 'city' : TrailNetwork.terrainContext(node.id).kind;
      const highTrail = mostlyTrail && (node.z ?? 0) > 1700;
      return {
        terrain: kind,
        id: `ign-${node.id}`, networkId: node.id,
        name: waypoint?.name || (node.edges.length >= 3 ? 'Intersection du réseau IGN' : 'Tronçon BD TOPO'),
        short: waypoint?.name || `Carrefour · ${node.edges.length} sortie${node.edges.length > 1 ? 's' : ''}`,
        altitude: node.z ?? null,
        km: appState.game.totalKm, day: dayNumber(), forest: kind !== 'city' && Boolean(mostlyTrail) && !highTrail,
        shelter: kind === 'city' ? 0.45 : mostlyTrail ? 0.62 : 0.32,
        exposure: kind === 'city' ? 'village' : highTrail ? 'wind' : mostlyTrail ? 'shade' : kind === 'plain' ? 'sun' : (node.z ?? 0) > 1500 ? 'wind' : 'mixed',
        description: `Position calculée sur le réseau de chemins BD TOPO V3. ${node.edges.length} branchement(s) disponibles.`,
        networkNode: true, settlement: Boolean(waypoint?.settlement)
      };
    }
  }
  return ROUTE[appState.game.nodeIndex];
}

function terrainKindNow() {
  return appState.game.network?.enabled ? currentNode().terrain || 'plain' : 'mountain';
}

function dayNumber() {
  const day = Math.floor((7 * 60 + appState.game.elapsedMinutes) / 1440) + 1;
  return appState.game.network?.enabled ? day : Math.min(3, day);
}

function clockString() {
  const absolute = (7 * 60 + appState.game.elapsedMinutes) % 1440;
  return `${String(Math.floor(absolute / 60)).padStart(2, '0')}:${String(absolute % 60).padStart(2, '0')}`;
}

function clockFromMinute(minute) { return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`; }

function absoluteHour() { return Math.floor((7 * 60 + appState.game.elapsedMinutes) / 60); }

function maxGlobal() { return Math.max(62, 100 - Math.max(0, dayNumber() - 1) * 8); }

function currentWeather() { return appState.game.weather; }

function currentSeasonName() { return ({ spring: 'Printemps', summer: 'Été', autumn: 'Automne', winter: 'Hiver' })[appState.game.season]; }

function sunsetMinute() {
  return ({ spring: 19 * 60 + 45, summer: 21 * 60, autumn: 18 * 60 + 30, winter: 17 * 60 })[appState.game.season] || 19 * 60;
}

function minuteOfDay() { return (7 * 60 + appState.game.elapsedMinutes) % 1440; }

function minutesUntilSunset() {
  const now = minuteOfDay();
  const sunset = sunsetMinute();
  return now < sunset ? sunset - now : 0;
}

function isNight() {
  const now = minuteOfDay();
  return now >= sunsetMinute() || now < 6 * 60 + 30;
}

function objectiveTargetIndex() {
  if (appState.game.goal === 'bergout') return 2;
  if (appState.game.goal === 'hourquet') return 6;
  return ROUTE.length - 1;
}

function objectiveLabel() {
  if (appState.game.network?.enabled) return appState.game.network.objectiveName;
  if (appState.game.goal === 'bergout') return 'Soum de Bergout';
  if (appState.game.goal === 'hourquet') return 'Cabane de Hourquet';
  return 'Boucle complète';
}

export { currentNode, dayNumber, clockString, clockFromMinute, absoluteHour, maxGlobal, currentWeather, currentSeasonName, sunsetMinute, minuteOfDay, minutesUntilSunset, isNight, objectiveTargetIndex, objectiveLabel, terrainKindNow };

/**
 * game/route-generation.mjs
 * Responsabilité : generateProceduralRoute, varyRouteChoices.
 */
import { appState } from '../core/state.mjs';
import { pick, random, roundToFive, weightedPick } from '../core/random.mjs';
import { PROCEDURAL_CONTENT } from './content.mjs';

function generateProceduralRoute() {
  const config = PROCEDURAL_CONTENT;
  const segments = {};
  config.nodeIds.forEach(id => {
    segments[id] = {
      timeFactor: 0.88 + random() * 0.27,
      effortFactor: 0.88 + random() * 0.25,
      riskDelta: random() * 0.045,
      distanceFactor: 0.96 + random() * 0.12
    };
  });
  return {
    mood: pick(config.moods),
    segments,
    nodes: {
      poey: { hazard: weightedPick(config.hazards.poey) },
      bergout: { hazard: weightedPick(config.hazards.bergout) },
      lourtica: { hazard: weightedPick(config.hazards.lourtica) },
      'water-line': { flow: weightedPick(config.hazards.waterLine) },
      hourquet: {
        reservoir: weightedPick(config.hazards.hourquetReservoir),
        occupancy: pick(config.hazards.hourquetOccupancy)
      },
      aydius: {
        fountain: weightedPick(config.hazards.aydiusFountain),
        works: pick(config.hazards.aydiusWorks)
      }
    }
  };
}

function varyRouteChoices(choices, nodeId) {
  const profile = appState.game.procedural?.segments?.[nodeId];
  if (!profile) return choices.map(choice => ({ ...choice }));
  return choices.map(choice => {
    const varied = { ...choice };
    if (['travel', 'shortcut'].includes(varied.action) && varied.minutes) {
      varied.minutes = roundToFive(varied.minutes * profile.timeFactor);
      varied.effort = Math.max(0, Math.round((varied.effort || 0) * profile.effortFactor));
      if (varied.risk) varied.risk = Math.min(0.85, varied.risk + profile.riskDelta);
      if (varied.action === 'travel') varied.distanceFactor = (varied.distanceFactor || 1) * profile.distanceFactor;
      if (varied.action === 'shortcut') varied.distanceFactor = (varied.distanceFactor || 0.72) * (0.94 + profile.distanceFactor * 0.12);
      varied.meta = `${varied.meta || 'itinéraire'} · ${varied.minutes} min`;
    }
    return varied;
  });
}

export { generateProceduralRoute, varyRouteChoices };

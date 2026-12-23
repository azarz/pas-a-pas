/**
 * État mutable partagé entre les domaines de l'application.
 * Les modules importent cet objet plutôt que de dépendre de variables globales.
 */
export const appState = {
  chosenPack: 'balanced',
  game: null,
  toastTimer: null,
  ignLayerLoaded: false,
  importedGpxProfile: null,
  setup: { start: null, goal: null, itineraries: [], selected: null, params: null, busy: false, mode: 'planned', freeStart: null, freeElevation: true },
  resolveStart: async () => null,
  resolveGoal: async () => null,
  mapState: {
  lib: null, map: null, creating: null, ready: false, failed: false, net: null,
  tilesOn: true, tileErrors: 0, tileLoads: 0, warned: false,
  options: [], hover: null, planBounds: null, current: null, batches: [],
  markers: { current: null, waypoints: [], options: [] }
}
};

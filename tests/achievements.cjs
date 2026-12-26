// Vérifie le déblocage des succès (sans navigateur).
const assert = require('node:assert');
(async () => {
  const { appState } = await import('../src/core/state.mjs');
  const { recordAchievements } = await import('../src/game/achievements.mjs');
  appState.game = { totalKm: 12, injury: 0, elapsedMinutes: 0, nodeIndex: 0, network: null, goal: 'loop' };
  const ids = list => list.map(a => a.id);
  const first = ids(recordAchievements({ choice: { action: 'camp' } }));
  for (const id of ['km1', 'km10', 'camp']) assert(first.includes(id), id);
  assert.deepStrictEqual(ids(recordAchievements({ choice: { action: 'camp' } })), []);
  assert(ids(recordAchievements({ outcome: 'success' })).includes('clean'));
  console.log('Succès : OK');
})().catch(error => { console.error(error); process.exit(1); });

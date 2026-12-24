/* Effets de statut : cohérence des JSON et règles de base. */
const assert = require('assert');
(async () => {
  const data = require('../src/data/content.cjs');
  const { appState } = await import('../src/core/state.mjs');
  const S = await import('../src/game/status.mjs');
  const ids = new Set(data.statusEffects.filter(d => !d.source).map(d => d.id));
  (function walk(node) {
    if (!node || typeof node !== 'object') return;
    for (const key of ['status', 'cure']) if (node.action && node[key]) for (const e of node[key]) assert.ok(ids.has(e.id), `statut inconnu ${e.id}`);
    Object.values(node).forEach(walk);
  })(data.events);
  appState.game = { statuses: {}, rngState: 1, injury: 0, cold: 70, heat: 0, satiety: 70, hydration: 70, medium: 40 };
  S.updateStatuses();
  assert.ok(appState.game.statuses.engourdi);
  appState.game.cold = 50; S.updateStatuses(); assert.ok(appState.game.statuses.engourdi, 'hystérésis');
  appState.game.cold = 40; S.updateStatuses(); assert.ok(!appState.game.statuses.engourdi);
  S.applyChoiceStatuses([{ id: 'malade' }]);
  assert.ok(S.statusModifiers().effort > 1);
  S.sleepStatuses(false); S.sleepStatuses(true); assert.ok(appState.game.statuses.malade);
  S.sleepStatuses(true); assert.ok(!appState.game.statuses.malade);
  appState.game.injury = 2; assert.equal(S.statusModifiers().effort, 1.3);
  console.log('Effets de statut : OK');
})().catch(error => { console.error(error); process.exit(1); });

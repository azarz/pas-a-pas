/**
 * Façade publique du domaine événementiel.
 * Les implémentations sont réparties par responsabilité dans les modules voisins.
 */
export * from './network-events.mjs';
export * from './demo-events.mjs';
export * from './arrival-event.mjs';
export { terrainKindNow } from './context.mjs';
export * from './context-events.mjs';
export * from './event-effects.mjs';

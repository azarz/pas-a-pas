/**
 * Données éditoriales et de configuration du jeu.
 * Ce module CommonJS permet à la fois à Webpack et aux tests Node de charger
 * les fichiers JSON sans dépendre des import attributes JSON d'ESM.
 */
module.exports = Object.freeze({
  achievements: require('../../data/achievements.json'),
  events: require('../../data/events.json'),
  gameContent: require('../../data/game-content.json'),
  statusEffects: require('../../data/status-effects.json').statuses,
  places: require('../../data/places.json').places || []
});

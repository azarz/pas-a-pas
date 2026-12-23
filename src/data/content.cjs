/**
 * Données éditoriales et de configuration du jeu.
 * Ce module CommonJS permet à la fois à Webpack et aux tests Node de charger
 * les fichiers JSON sans dépendre des import attributes JSON d'ESM.
 */
module.exports = Object.freeze({
  events: require('../../data/events.json'),
  gameContent: require('../../data/game-content.json'),
  places: require('../../data/places.json').places || []
});

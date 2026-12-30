/* Nourriture : tout aliment donné par un événement a des calories, sinon le total affiche NaN. */
const fs = require('fs'), path = require('path'), assert = require('assert');

const events = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data/events.json'), 'utf8'));
JSON.stringify(events, (key, value) => {
  if (key === 'give' && ['food', 'meal'].includes(value.type)) assert.ok(Number.isFinite(value.kcal), `${value.name} sans calories`);
  return value;
});
console.log('Calories : OK');

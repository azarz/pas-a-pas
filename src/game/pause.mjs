/** Pauses à durée choisie, en fonction de l'endurance court terme à récupérer. */
const SHORT_MAX = 35;
/** Récupération court terme en pause : points par minute assise (0 → 100 % en 35 min environ). */
const SHORT_PER_MINUTE = 1;
/** Part déjà apportée par advanceTime au repos (6 points par heure). */
const BASE_PER_MINUTE = 0.1;
const PAUSE_ACTIONS = ['rest', 'rest_sheltered'];

const shortBonus = minutes => minutes * (SHORT_PER_MINUTE - BASE_PER_MINUTE);
const minutesFor = (current, target) => Math.ceil((target - current) / SHORT_PER_MINUTE / 5) * 5;

/** Sous-choix d'une pause ; liste vide quand il n'y a rien à récupérer. */
function pauseOptions(choice, short) {
  if (!PAUSE_ACTIONS.includes(choice.action) || short >= SHORT_MAX - 0.5) return [];
  const targets = [];
  if (short < SHORT_MAX / 2) targets.push({ label: 'Court terme jusqu’à 50 %', minutes: minutesFor(short, SHORT_MAX / 2) });
  targets.push({ label: 'Court terme entièrement récupéré', minutes: minutesFor(short, SHORT_MAX) });
  const base = choice.minutes || 20;
  if (!targets.some(option => option.minutes === base)) {
    const gain = Math.round(Math.min(100, (short + base * SHORT_PER_MINUTE) / SHORT_MAX * 100));
    targets.push({ label: `Pause habituelle (court terme ≈ ${gain} %)`, minutes: base });
  }
  return targets.sort((a, b) => a.minutes - b.minutes);
}

export { pauseOptions, shortBonus, PAUSE_ACTIONS };

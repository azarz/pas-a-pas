/* Moteur générique du catalogue d'événements.
 *
 * Le contenu et les règles de déclenchement vivent dans data/events.json.
 * Ce fichier ne contient que l'interpréteur des expressions et le moteur de tirage.
 */
import APP_DATA from '../data/content.cjs';

'use strict';

  const SEASONS = ['spring', 'summer', 'autumn', 'winter'];
  const CONTEXT_LABELS = { mountain: 'Montagne', city: 'Ville', plain: 'Plaine' };

  const DATA = APP_DATA.events;

  function getPath(object, path) {
    return String(path).split('.').reduce((value, part) => value == null ? undefined : value[part], object);
  }

  function altitudeOf(ctx) {
    return ctx.altitude ?? (ctx.kind === 'mountain' ? 1100 : 250);
  }

  /* Langage d'expressions JSON : ["if", condition, alors, sinon], ["gt", a, b], etc. */
  function evaluate(expression, ctx) {
    if (typeof expression === 'string') {
      return expression.startsWith('$') ? getPath(ctx, expression.slice(1)) : expression;
    }
    if (!Array.isArray(expression)) return expression;
    if (!expression.length) return [];

    const [operator, ...args] = expression;
    switch (operator) {
      case 'if': return evaluate(args[0], ctx) ? evaluate(args[1], ctx) : evaluate(args[2], ctx);
      case 'and': return args.every(arg => Boolean(evaluate(arg, ctx)));
      case 'or': return args.some(arg => Boolean(evaluate(arg, ctx)));
      case 'not': return !evaluate(args[0], ctx);
      case 'eq': return evaluate(args[0], ctx) === evaluate(args[1], ctx);
      case 'neq': return evaluate(args[0], ctx) !== evaluate(args[1], ctx);
      case 'gt': return evaluate(args[0], ctx) > evaluate(args[1], ctx);
      case 'gte': return evaluate(args[0], ctx) >= evaluate(args[1], ctx);
      case 'lt': return evaluate(args[0], ctx) < evaluate(args[1], ctx);
      case 'lte': return evaluate(args[0], ctx) <= evaluate(args[1], ctx);
      case 'in': {
        const value = evaluate(args[0], ctx);
        const values = evaluate(args[1], ctx);
        return Array.isArray(values) && values.includes(value);
      }
      case 'add': return args.reduce((sum, arg) => sum + Number(evaluate(arg, ctx) || 0), 0);
      case 'daytime': {
        const from = args.length > 0 ? Number(evaluate(args[0], ctx)) : 7;
        const to = args.length > 1 ? Number(evaluate(args[1], ctx)) : 19.5;
        return !ctx.night && ctx.hour >= from && ctx.hour < to;
      }
      case 'mild': return ['spring', 'summer', 'autumn'].includes(ctx.season);
      case 'wetGround': return Boolean(ctx.weather?.rain) || ['autumn', 'winter', 'spring'].includes(ctx.season);
      case 'altitude': return altitudeOf(ctx);
      default:
        // Les tableaux littéraux (par exemple une liste de saisons) sont conservés.
        return expression.map(item => evaluate(item, ctx));
    }
  }

  function compare(value, condition) {
    if (condition && typeof condition === 'object' && !Array.isArray(condition) && condition.op) {
      switch (condition.op) {
        case 'gt': return value > condition.value;
        case 'gte': return value >= condition.value;
        case 'lt': return value < condition.value;
        case 'lte': return value <= condition.value;
        case 'eq': return value === condition.value;
        case 'neq': return value !== condition.value;
        default: throw new Error(`Opérateur de condition inconnu : ${condition.op}`);
      }
    }
    if (Array.isArray(condition)) return condition.includes(value);
    return value === condition;
  }

  function matches(conditions, ctx, randomValue) {
    for (const [path, condition] of Object.entries(conditions || {})) {
      let value;
      if (path === 'random') value = randomValue;
      else if (path === 'altitude') value = altitudeOf(ctx);
      else if (path === 'weather.rain') value = Boolean(getPath(ctx, path));
      else value = getPath(ctx, path);
      if (!compare(value, condition)) return false;
    }
    return true;
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function compileEntry(raw) {
    const variants = raw.variants || [];
    const usesRandom = variants.some(variant =>
      (variant.whenAny || []).some(conditions => Object.hasOwn(conditions, 'random'))
    );

    return {
      id: raw.id,
      contexts: raw.contexts,
      triggers: raw.triggers,
      weight(ctx) {
        return Number(evaluate(raw.weight, ctx)) || 0;
      },
      build(ctx) {
        // Un seul tirage aléatoire, uniquement pour les événements dont le contenu varie au hasard.
        const randomValue = usesRandom ? ctx.rng() : undefined;
        const variant = variants.find(candidate =>
          (candidate.whenAny || [{}]).some(conditions => matches(conditions, ctx, randomValue))
        );
        if (!variant) {
          throw new Error(`Aucune variante pour l'événement "${raw.id}" (contexte ${ctx.kind}, saison ${ctx.season}).`);
        }
        return clone(variant.event);
      }
    };
  }

  function validateData(data) {
    if (!data || data.schemaVersion !== 1 || !Array.isArray(data.events)) {
      throw new Error('data/events.json : format attendu schemaVersion=1 et tableau events.');
    }
    const ids = new Set();
    for (const event of data.events) {
      if (!event.id || ids.has(event.id)) throw new Error(`Identifiant d'événement absent ou dupliqué : ${event.id || '(vide)'}`);
      ids.add(event.id);
      if (!Array.isArray(event.contexts) || !event.contexts.length) throw new Error(`${event.id} : contexts doit être un tableau non vide.`);
      if (!Array.isArray(event.triggers) || !event.triggers.length) throw new Error(`${event.id} : triggers doit être un tableau non vide.`);
      if (!Array.isArray(event.variants) || !event.variants.length) throw new Error(`${event.id} : variants doit être un tableau non vide.`);
      for (const variant of event.variants) {
        if (!variant.event || !Array.isArray(variant.event.choices)) throw new Error(`${event.id} : variante sans event.choices.`);
      }
    }
  }

  validateData(DATA);
  const CATALOG = DATA.events.map(compileEntry);
  const byId = Object.fromEntries(CATALOG.map(entry => [entry.id, entry]));

  /* Tirage pondéré déterministe, avec évitement des événements récents. */
  function pick(ctx) {
    const pool = CATALOG
      .filter(entry => entry.contexts.includes(ctx.kind) && entry.triggers.includes(ctx.trigger))
      .map(entry => ({ entry, weight: Math.max(0, entry.weight(ctx)) }))
      .filter(item => item.weight > 0);

    if (!pool.length) return null;

    const recent = ctx.recent || [];
    let eligible = pool.filter(item => !recent.includes(item.entry.id));
    if (!eligible.length) eligible = pool;

    const total = eligible.reduce((sum, item) => sum + item.weight, 0);
    let roll = ctx.rng() * total;
    let chosen = eligible[eligible.length - 1];
    for (const item of eligible) {
      roll -= item.weight;
      if (roll <= 0) { chosen = item; break; }
    }
    return { id: chosen.entry.id, event: chosen.entry.build(ctx) };
  }

export const PasEvents = { CATALOG, CONTEXT_LABELS, byId, pick, schemaVersion: DATA.schemaVersion };

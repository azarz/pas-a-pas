/**
 * core/dom.mjs
 * Responsabilité : $, $$, clamp, fmt, escapeHTML.
 */

const $ = (selector, root = document) => root.querySelector(selector);

const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const clamp = (n, min = 0, max = 100) => Math.max(min, Math.min(max, n));

const fmt = (n, digits = 1) => Number(n).toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits });

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

export { $, $$, clamp, fmt, escapeHTML };

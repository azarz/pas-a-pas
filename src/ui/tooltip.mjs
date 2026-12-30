/**
 * ui/tooltip.mjs — infobulle des éléments portant data-tip :
 * survol à la souris, focus au clavier, tap (puis second tap ou tap ailleurs pour fermer).
 */
let bubble = null;
let anchor = null;
let pinned = false;

function showTooltip(element) {
  if (!bubble) {
    bubble = document.createElement('div');
    bubble.className = 'tooltip';
    bubble.id = 'tooltip';
    bubble.setAttribute('role', 'tooltip');
    document.body.append(bubble);
  }
  if (anchor !== element) hideTooltip();
  anchor = element;
  anchor.setAttribute('aria-describedby', 'tooltip');
  bubble.textContent = element.dataset.tip;
  bubble.hidden = false;
  const target = element.getBoundingClientRect();
  const { width, height } = bubble.getBoundingClientRect();
  const left = Math.max(8, Math.min(target.left, window.innerWidth - width - 8));
  const below = target.bottom + 6;
  const top = below + height > window.innerHeight - 8 ? Math.max(8, target.top - height - 6) : below;
  bubble.style.left = `${left}px`;
  bubble.style.top = `${top}px`;
}

function hideTooltip() {
  if (bubble) bubble.hidden = true;
  anchor?.removeAttribute('aria-describedby');
  anchor = null;
  pinned = false;
}

const tipOf = event => event.target.closest?.('[data-tip]');

function wireTooltips() {
  document.addEventListener('pointerover', event => {
    const element = tipOf(event);
    if (element && event.pointerType === 'mouse' && element !== anchor) showTooltip(element);
  });
  document.addEventListener('pointerout', event => {
    if (event.pointerType !== 'mouse' || pinned || !anchor || tipOf(event) !== anchor) return;
    if (!anchor.contains(event.relatedTarget)) hideTooltip();
  });
  document.addEventListener('focusin', event => { const element = tipOf(event); if (element) showTooltip(element); });
  document.addEventListener('focusout', event => { if (tipOf(event) === anchor) hideTooltip(); });
  document.addEventListener('click', event => {
    const element = tipOf(event);
    if (!element || (element === anchor && pinned)) return hideTooltip();
    showTooltip(element);
    pinned = true;
  });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') hideTooltip(); });
  window.addEventListener('scroll', hideTooltip, true);
  window.addEventListener('resize', hideTooltip);
}

export { showTooltip, hideTooltip, wireTooltips };

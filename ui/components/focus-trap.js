/* Pure DOM focus-trap helpers shared by modal overlays (zero React imports). */

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

const POSITION_PRECEDING = 2;
const POSITION_FOLLOWING = 4;

function inCollapsedDetails(element) {
  let details = element.tagName === 'DETAILS'
    ? element.parentElement?.closest?.('details')
    : element.closest?.('details');
  let depth = 0;
  while (details && depth++ < 16) {
    if (!details.open) {
      const summary = element.closest?.('summary');
      if (!summary || (summary.parentElement && summary.parentElement !== details)) return true;
    }
    details = details.parentElement?.closest?.('details') || null;
  }
  return false;
}

function isFocusableVisible(element) {
  if (!element || element.hidden || element.getAttribute?.('aria-hidden') === 'true') return false;
  if (element.closest?.('[hidden], [inert], [aria-hidden="true"]')) return false;
  if (inCollapsedDetails(element)) return false;
  if (typeof element.checkVisibility === 'function') {
    if (!element.checkVisibility({ visibilityProperty: true })) return false;
  } else {
    if (typeof getComputedStyle === 'function') {
      const style = getComputedStyle(element);
      if (style?.display === 'none' || style?.visibility === 'hidden') return false;
    }
    if (typeof element.getClientRects === 'function' && element.getClientRects().length === 0) return false;
  }
  return true;
}

/** Visible, enabled, non-inert, tabbable (`tabIndex >= 0`) elements inside `container`. */
export function focusableIn(container) {
  if (!container || typeof container.querySelectorAll !== 'function') return [];
  return [...container.querySelectorAll(FOCUSABLE_SELECTOR)].filter((element) => {
    if (element.disabled || element.hasAttribute?.('disabled') || element.matches?.(':disabled')) return false;
    const rawTab = element.getAttribute?.('tabindex');
    if (rawTab !== null && rawTab !== undefined) {
      const parsed = rawTab.trim() === '' ? Number.NaN : Number(rawTab);
      if (Number.isNaN(parsed) || parsed < 0) return false;
    }
    if (typeof element.tabIndex === 'number' && element.tabIndex < 0) return false;
    return isFocusableVisible(element);
  });
}

/**
 * Keep `Tab` / `Shift+Tab` inside `container`. Wraps at the first/last focusable, pulls
 * stray focus back in, holds an empty container so focus never escapes behind a shade,
 * and leaves inner Tab movement and modified shortcuts alone. Returns true when handled.
 */
export function trapTabInContainer(event, container) {
  if (!event || !container || event.key !== 'Tab' || event.defaultPrevented) return false;
  if (event.ctrlKey || event.metaKey || event.altKey) return false;

  const list = focusableIn(container);
  if (list.length === 0) {
    event.preventDefault?.();
    container.focus?.({ preventScroll: true });
    return true;
  }

  const first = list[0];
  const last = list[list.length - 1];
  const doc = container.ownerDocument || (typeof document !== 'undefined' ? document : null);
  const active = doc?.activeElement ?? null;

  if (!active || active === container || !container.contains?.(active)) {
    event.preventDefault?.();
    (event.shiftKey ? last : first).focus?.({ preventScroll: true });
    return true;
  }

  if (event.shiftKey) {
    if (active === first || (!list.includes(active) && typeof first.compareDocumentPosition === 'function'
      && (first.compareDocumentPosition(active) & POSITION_PRECEDING))) {
      event.preventDefault?.();
      last.focus?.({ preventScroll: true });
      return true;
    }
    return false;
  }

  if (active === last || (!list.includes(active) && typeof last.compareDocumentPosition === 'function'
    && (last.compareDocumentPosition(active) & POSITION_FOLLOWING))) {
    event.preventDefault?.();
    first.focus?.({ preventScroll: true });
    return true;
  }

  return false;
}

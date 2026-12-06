import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import canvasCss from './canvas.css';
import { useComponentCss } from '../components/css.js';

/**
 * Ask the browser to make `element` the fullscreen element. Hosts that disallow
 * the Fullscreen API (DSH's plugin pane) refuse or lack it; the answer is then
 * 'popover': the caller expands the element in the top layer instead.
 */
export async function requestCanvasFullscreen(element) {
  if (typeof element?.requestFullscreen === 'function') {
    try { await element.requestFullscreen(); return 'native'; } catch { /* blocked by the host: fall through */ }
  }
  return 'popover';
}

const TABBABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not(:disabled)',
  'input:not(:disabled):not([type="hidden"])',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  'summary',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

// Matches ui/components/use-dismiss.js (excluding bare [role="dialog"], which is checked inside container).
const EXTERNAL_OVERLAY_SELECTOR = [
  'dialog[open]',
  '.sh-pop__popup:not([data-closed])',
  '.sh-menu',
  '.sh-popover',
  '.shortcut-sheet',
  '.sh-confirm',
].join(', ');

const INNER_OVERLAY_SELECTOR = [
  '[role="dialog"]',
  '[role="menu"]',
  '[role="listbox"]',
  EXTERNAL_OVERLAY_SELECTOR,
].join(', ');

function isComposingEvent(event) {
  return Boolean(event?.isComposing || event?.nativeEvent?.isComposing || event?.keyCode === 229);
}

function isElementHidden(node) {
  if (!node || node.hidden || node.disabled) return true;
  if (node.getAttribute?.('aria-hidden') === 'true') return true;
  if (node.closest?.('[hidden], [inert], [aria-hidden="true"]')) return true;
  if (typeof globalThis.getComputedStyle === 'function') {
    const style = globalThis.getComputedStyle(node);
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return true;
  }
  if (typeof node.getClientRects === 'function' && node.getClientRects().length === 0) return true;
  return false;
}

function getFocusableElements(container) {
  if (!container || typeof container.querySelectorAll !== 'function') return [];
  return [...container.querySelectorAll(TABBABLE_SELECTOR)].filter((node) => {
    if (node.hasAttribute?.('disabled')) return false;
    const rawTabIndex = node.getAttribute?.('tabindex');
    if (rawTabIndex !== null && rawTabIndex !== undefined && Number(rawTabIndex) < 0) return false;
    if (typeof node.tabIndex === 'number' && node.tabIndex < 0) return false;
    return !isElementHidden(node);
  });
}

function hasExternalOverlay(container) {
  if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return false;
  const external = [...document.querySelectorAll(EXTERNAL_OVERLAY_SELECTOR)];
  return external.some((node) => (
    node !== container
    && !(container && container.contains?.(node))
    && !(container && node.contains?.(container))
    && !isElementHidden(node)
  ));
}

function hasOpenOverlay(container) {
  if (container && typeof container.querySelectorAll === 'function') {
    const inner = [...container.querySelectorAll(INNER_OVERLAY_SELECTOR)];
    if (inner.some((node) => node !== container && !isElementHidden(node))) return true;
  }
  return hasExternalOverlay(container);
}

function restoreFocus(openerRef) {
  const back = openerRef.current;
  openerRef.current = null;
  if (back?.isConnected && typeof back.focus === 'function') {
    back.focus({ preventScroll: true });
  }
}

/**
 * Fullscreen for a canvas: the Fullscreen API where the host allows it, else a
 * manual popover that enters the top layer (above any z-index and outside the
 * host's paint containment). Attach `ref`, spread `dialogProps`, and add
 * `className` to the canvas container. `full` is true in either mode, `enter()`
 * / `exit()` / `toggle()` change it. While expanded, focus enters the container,
 * Tab/Shift+Tab stays trapped inside, document-level Escape respects IME and
 * open inner overlays before closing, and focus returns to what opened it on
 * both popover and native fullscreen exit.
 */
export function useCanvasFullscreen({ label } = {}) {
  useComponentCss(canvasCss, 'study-canvas');
  const ref = useRef(null), opener = useRef(null), wasFull = useRef(false), mounted = useRef(true), entering = useRef(false);
  const [expanded, setExpanded] = useState(false);
  const [native, setNative] = useState(false);
  const full = expanded || native;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (wasFull.current) {
        wasFull.current = false;
        restoreFocus(opener);
      } else {
        opener.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const sync = () => setNative(document.fullscreenElement === ref.current);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!expanded || !el?.showPopover) return undefined;
    el.setAttribute('popover', 'manual');
    el.showPopover();
    return () => {
      try { el.hidePopover(); } catch { /* popover already closed */ }
      el.removeAttribute('popover');
    };
  }, [expanded]);

  useLayoutEffect(() => {
    if (full) {
      wasFull.current = true;
      const el = ref.current;
      const active = typeof document !== 'undefined' ? document.activeElement : null;
      if (el && (!active || !el.contains?.(active)) && typeof el.focus === 'function') {
        el.focus({ preventScroll: true });
      }
      return undefined;
    }
    if (wasFull.current) {
      wasFull.current = false;
      restoreFocus(opener);
    }
    return undefined;
  }, [full]);

  useEffect(() => {
    if (!expanded || typeof document === 'undefined') return undefined;
    const onKeyDown = (event) => {
      if (event.defaultPrevented || isComposingEvent(event)) return;
      const el = ref.current;
      if (!el) return;
      if (event.key === 'Tab' && !event.altKey && !event.ctrlKey && !event.metaKey) {
        if (hasExternalOverlay(el)) return;
        const focusables = getFocusableElements(el);
        if (!focusables.length) {
          event.preventDefault();
          el.focus?.({ preventScroll: true });
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        if (!active || !el.contains?.(active) || active === el) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus?.({ preventScroll: true });
          return;
        }
        if (event.shiftKey && active === first) {
          event.preventDefault();
          last.focus?.({ preventScroll: true });
          return;
        }
        if (!event.shiftKey && active === last) {
          event.preventDefault();
          first.focus?.({ preventScroll: true });
          return;
        }
        if (!focusables.includes(active) && typeof active.compareDocumentPosition === 'function') {
          if (!event.shiftKey && (last.compareDocumentPosition(active) & 4)) {
            event.preventDefault();
            first.focus?.({ preventScroll: true });
          } else if (event.shiftKey && (active.compareDocumentPosition(first) & 4)) {
            event.preventDefault();
            last.focus?.({ preventScroll: true });
          }
        }
        return;
      }
      if (event.key === 'Escape') {
        if (hasOpenOverlay(el)) return;
        event.preventDefault();
        event.stopPropagation();
        setExpanded(false);
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [expanded]);

  const enter = async () => {
    if (typeof document !== 'undefined' && document.fullscreenElement === ref.current) return true;
    if (expanded || entering.current) return true;
    entering.current = true;
    opener.current = typeof document !== 'undefined' ? document.activeElement : null;
    try {
      const how = await requestCanvasFullscreen(ref.current);
      if (!mounted.current) return false;
      if (how === 'popover') setExpanded(true);
      else if (typeof document !== 'undefined') setNative(document.fullscreenElement === ref.current);
      return true;
    } finally {
      entering.current = false;
    }
  };
  const exit = async () => {
    if (typeof document !== 'undefined' && document.fullscreenElement === ref.current) {
      await document.exitFullscreen();
    } else {
      setExpanded(false);
    }
  };
  const dialogProps = full
    ? {
        role: 'dialog',
        'aria-modal': 'true',
        ...(label ? { 'aria-label': label } : {}),
        tabIndex: -1,
      }
    : { tabIndex: -1 };
  return {
    ref, expanded, native, full, enter, exit, dialogProps,
    toggle: () => (full ? exit() : enter()),
    close: () => setExpanded(false),
    className: expanded ? 'canvas-expanded' : '',
    onEscape: (event) => {
      if (!expanded || event.key !== 'Escape' || event.defaultPrevented || isComposingEvent(event)) return false;
      if (hasOpenOverlay(ref.current)) return false;
      event.preventDefault();
      event.stopPropagation();
      setExpanded(false);
      return true;
    },
  };
}

export default useCanvasFullscreen;

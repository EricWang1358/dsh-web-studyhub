import { useCallback, useEffect, useRef, useState } from 'react';
import { hasVisibleOverlayOutside, isImeComposing } from '../../components/use-dismiss.js';

const PANEL_FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

const BLOCKING_OVERLAYS = [
  'dialog[open]',
  '[role="dialog"]:not([hidden]):not([aria-hidden="true"])',
  '.sh-pop__popup:not([data-closed])',
  '.sh-menu:not([hidden])',
  '.sh-popover:not([data-closed]):not([role="tooltip"])',
  '.shortcut-sheet',
  '.sh-confirm',
].join(', ');

const EXTRA_ESCAPE_OVERLAYS = 'dialog[open], [role="tooltip"]:not(.reader-explain):not([hidden]):not([aria-hidden="true"]):not([data-closed])';

const FIND_GLOBAL_ESCAPE_OVERLAYS = [
  'dialog[open]',
  '[role="dialog"]:not(.page-peek):not([aria-modal="false"]):not(.sh-popover):not([hidden]):not([aria-hidden="true"])',
  '.sh-pop__popup:not([data-closed])',
  '.sh-menu:not([hidden])',
  '.shortcut-sheet',
  '[role="tooltip"]:not(.reader-explain):not([hidden]):not([aria-hidden="true"]):not([data-closed])',
].join(', ');

const FIND_SCOPED_DIALOG_OVERLAYS = '.page-peek, [role="dialog"][aria-modal="false"]:not([hidden]):not([aria-hidden="true"]), .sh-confirm';
const FIND_POPOVER_OVERLAYS = '.sh-popover:not([data-closed]):not([role="tooltip"])';

function isElementVisible(element) {
  if (!element || element.hidden || element.getAttribute?.('aria-hidden') === 'true') return false;
  if (element.closest?.('[hidden], [inert]')) return false;
  const details = element.closest?.('details');
  if (details && !details.open && !element.closest?.('summary')) return false;
  if (typeof element.checkVisibility === 'function') return element.checkVisibility({ visibilityProperty: true });
  if (typeof getComputedStyle === 'function') {
    const style = getComputedStyle(element);
    if (style?.display === 'none' || style?.visibility === 'hidden') return false;
  }
  return typeof element.getClientRects === 'function' ? element.getClientRects().length > 0 : true;
}

function isLayerVisible(layer) {
  if (!layer || layer.hidden || layer.getAttribute?.('aria-hidden') === 'true') return false;
  if (layer.closest?.('[hidden], [inert]')) return false;
  if (typeof layer.getClientRects === 'function') {
    return layer.getClientRects().length > 0 || (layer.tagName === 'DIALOG' && layer.hasAttribute?.('open'));
  }
  return true;
}

function isInsideOtherDialog(node, panelEl) {
  const dialog = node?.closest?.('dialog[open], [role="dialog"]:not([hidden]):not([aria-hidden="true"])');
  if (!dialog || !panelEl) return false;
  if (dialog === panelEl || dialog.contains?.(panelEl)) return false;
  return true;
}

function hasBlockingOverlayOutside(panelEl) {
  if (typeof document === 'undefined' || !document.querySelectorAll) return false;
  return [...document.querySelectorAll(BLOCKING_OVERLAYS)].some((layer) => {
    if (layer.getAttribute?.('role') === 'tooltip') return false;
    if (panelEl && (layer === panelEl || layer.contains?.(panelEl))) return false;
    return isLayerVisible(layer);
  });
}

function hasEscapeOverlayAbove(panelEl) {
  if (typeof document === 'undefined' || !document.querySelectorAll) return false;
  if (hasVisibleOverlayOutside(panelEl)) return true;
  return [...document.querySelectorAll(EXTRA_ESCAPE_OVERLAYS)].some((layer) => {
    if (layer.classList?.contains?.('reader-explain')) return false;
    if (panelEl && (layer === panelEl || layer.contains?.(panelEl))) return false;
    return isLayerVisible(layer);
  });
}

function hasEscapeLayerAboveFind(viewerEl, target) {
  if (typeof document === 'undefined' || !document.querySelectorAll) return false;
  const isSelfOrAncestor = (layer) => Boolean(viewerEl && (layer === viewerEl || layer.contains?.(viewerEl)));
  const hasGlobal = [...document.querySelectorAll(FIND_GLOBAL_ESCAPE_OVERLAYS)].some((layer) => {
    if (isSelfOrAncestor(layer)) return false;
    if (layer.classList?.contains?.('reader-explain')) return false;
    if (layer.classList?.contains?.('page-peek') || layer.getAttribute?.('aria-modal') === 'false') return false;
    if (layer.classList?.contains?.('sh-popover') && layer.getAttribute?.('role') !== 'tooltip') return false;
    return isLayerVisible(layer);
  });
  if (hasGlobal) return true;
  const hasScoped = [...document.querySelectorAll(FIND_SCOPED_DIALOG_OVERLAYS)].some((layer) => {
    if (isSelfOrAncestor(layer) || !isLayerVisible(layer)) return false;
    return Boolean(target && layer.contains?.(target));
  });
  if (hasScoped) return true;
  return [...document.querySelectorAll(FIND_POPOVER_OVERLAYS)].some((layer) => {
    if (isSelfOrAncestor(layer) || !isLayerVisible(layer)) return false;
    if (layer.getAttribute?.('role') === 'tooltip') return false;
    const anchor = layer.closest?.('.sh-popover-anchor') || layer;
    return !target || target === document.body || target === document.documentElement || Boolean(anchor.contains?.(target));
  });
}

function focusableInPanel(panelEl) {
  if (!panelEl?.querySelectorAll) return [];
  return [...panelEl.querySelectorAll(PANEL_FOCUSABLE)].filter((element) => {
    if (element.disabled || element.hasAttribute?.('disabled')) return false;
    const rawTab = element.getAttribute?.('tabindex');
    if (rawTab === '-1' || (typeof element.tabIndex === 'number' && element.tabIndex < 0)) return false;
    return isElementVisible(element);
  });
}

function tryHandleOverlayEscape(event, panel, closeOverlay) {
  if (event.key !== 'Escape' || event.defaultPrevented || isImeComposing(event)) return false;
  if (!panel || isInsideOtherDialog(event.target, panel) || hasEscapeOverlayAbove(panel)) return false;
  event.preventDefault();
  event.stopPropagation();
  closeOverlay({ restoreFocus: true });
  return true;
}

function tryHandleFindEscape(event, viewerEl, closeFind, { fromViewer = false } = {}) {
  if (event.key !== 'Escape' || event.defaultPrevented || isImeComposing(event)) return false;
  if (!fromViewer && !viewerEl) return false;
  if (viewerEl && !isElementVisible(viewerEl)) return false;
  if (isInsideOtherDialog(event.target, viewerEl) || hasEscapeLayerAboveFind(viewerEl, event.target)) return false;
  if (!fromViewer && typeof document !== 'undefined') {
    const enclosingDialog = viewerEl?.closest?.('dialog[open]') || null;
    const target = event.target;
    const inScope = enclosingDialog
      ? (!target || enclosingDialog.contains?.(target) || target === document.body || target === document.documentElement)
      : Boolean(target && viewerEl?.contains?.(target));
    if (!inScope) return false;
  }
  event.preventDefault();
  event.stopPropagation();
  closeFind?.();
  return true;
}

/**
 * Manages the reader's side panels (目录 and 学习工具) across wide docked and narrow slide-over
 * modes. In narrow mode the active drawer gets modal dialog ARIA, initial focus entry, Tab/Shift+Tab
 * focus trapping, document-level Escape layering (isolating enclosing SourceReaderDialog while
 * yielding to IME composition, tooltips, popovers, Select popups, and inner dialogs), and focus
 * restoration to its opener on dismiss. Also layers Escape for an open FindBar beneath narrow
 * drawers and overlays so Escape closes FindBar instead of closing the enclosing SourceReaderDialog
 * even when focus sits outside the find input.
 */
export function useReaderOverlay({ narrow, canOutline, hasOutline, localMode, settings, updateSettings, outlineId, findActive = false, onCloseFind = null, viewerRef = null }) {
  const [overlay, setOverlay] = useState(null);
  const [emptyOpen, setEmptyOpen] = useState(false);
  const outlinePanelRef = useRef(null);
  const toolsPanelRef = useRef(null);
  const outlineTriggerRef = useRef(null);
  const moreTriggerRef = useRef(null);
  const openerRef = useRef(null);
  const restoreOnCloseRef = useRef(true);
  const nextOverlayRef = useRef(null);
  const narrowRef = useRef(narrow);
  narrowRef.current = narrow;

  useEffect(() => {
    restoreOnCloseRef.current = false;
    nextOverlayRef.current = null;
    setOverlay(null);
  }, [narrow]);

  const outlineOn = canOutline && (narrow ? overlay === 'outline' : hasOutline ? settings.outline : emptyOpen);
  const toolsOn = !localMode && (narrow ? overlay === 'tools' : settings.tools);
  const activeOverlay = narrow ? (outlineOn ? 'outline' : toolsOn ? 'tools' : null) : null;
  const activeOverlayRef = useRef(activeOverlay);
  activeOverlayRef.current = activeOverlay;
  const onCloseFindRef = useRef(onCloseFind);
  onCloseFindRef.current = onCloseFind;

  const openOverlay = useCallback((panel, explicitOpener = null) => {
    const fallback = panel === 'outline' ? outlineTriggerRef.current : moreTriggerRef.current;
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    const targetPanel = panel === 'outline' ? outlinePanelRef.current : toolsPanelRef.current;
    const useActive = active && active !== document.body && active !== document.documentElement
      && (!targetPanel || !targetPanel.contains?.(active));
    openerRef.current = explicitOpener || (useActive ? active : fallback);
    restoreOnCloseRef.current = true;
    nextOverlayRef.current = panel;
    setOverlay(panel);
  }, []);

  const closeOverlay = useCallback(({ restoreFocus = true } = {}) => {
    restoreOnCloseRef.current = restoreFocus;
    nextOverlayRef.current = null;
    setOverlay(null);
  }, []);

  const toggle = (panel, explicitOpener = null) => {
    if (narrow) {
      if (overlay === panel) closeOverlay({ restoreFocus: true });
      else openOverlay(panel, explicitOpener);
      return;
    }
    if (panel === 'outline' && !hasOutline) setEmptyOpen((open) => !open);
    else updateSettings({ [panel]: !settings[panel] });
  };

  const setToolsOpen = (explicitOpener = null) => {
    if (narrow) openOverlay('tools', explicitOpener);
    else if (!settings.tools) updateSettings({ tools: true });
  };

  const onOverlayKeyDown = useCallback((event) => {
    if (activeOverlay) {
      const panel = activeOverlay === 'outline' ? outlinePanelRef.current : toolsPanelRef.current;
      return tryHandleOverlayEscape(event, panel, closeOverlay);
    }
    if (findActive) {
      return tryHandleFindEscape(event, viewerRef?.current, onCloseFindRef.current, { fromViewer: true });
    }
    return false;
  }, [activeOverlay, findActive, closeOverlay, viewerRef]);

  useEffect(() => {
    if (!activeOverlay || typeof document === 'undefined') return undefined;
    nextOverlayRef.current = null;
    const panel = activeOverlay === 'outline' ? outlinePanelRef.current : toolsPanelRef.current;
    const fallbackTrigger = activeOverlay === 'outline' ? outlineTriggerRef.current : moreTriggerRef.current;
    if (!panel) return undefined;

    panel.focus?.({ preventScroll: true });

    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        tryHandleOverlayEscape(event, panel, closeOverlay);
        return;
      }
      if (event.defaultPrevented || isImeComposing(event)) return;
      if (isInsideOtherDialog(event.target, panel)) return;

      if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return;
      if (isInsideOtherDialog(document.activeElement, panel)) return;
      if (hasBlockingOverlayOutside(panel)) return;

      const list = focusableInPanel(panel);
      if (list.length === 0) {
        event.preventDefault();
        panel.focus?.({ preventScroll: true });
        return;
      }

      const first = list[0];
      const last = list[list.length - 1];
      const active = document.activeElement;
      if (active === panel || !active || !panel.contains?.(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus?.();
        return;
      }

      if (event.shiftKey) {
        if (active === first || (!list.includes(active) && typeof Node !== 'undefined'
          && (first.compareDocumentPosition?.(active) & Node.DOCUMENT_POSITION_PRECEDING))) {
          event.preventDefault();
          last.focus?.();
        }
      } else if (active === last || (!list.includes(active) && typeof Node !== 'undefined'
        && (last.compareDocumentPosition?.(active) & Node.DOCUMENT_POSITION_FOLLOWING))) {
        event.preventDefault();
        first.focus?.();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (!narrowRef.current || !restoreOnCloseRef.current || nextOverlayRef.current) return;
      const recipient = openerRef.current?.isConnected ? openerRef.current : fallbackTrigger?.isConnected ? fallbackTrigger : null;
      recipient?.focus?.({ preventScroll: true });
    };
  }, [activeOverlay, closeOverlay]);

  useEffect(() => {
    if (!findActive || typeof document === 'undefined') return undefined;
    const onKeyDown = (event) => {
      if (activeOverlayRef.current) return;
      tryHandleFindEscape(event, viewerRef?.current, onCloseFindRef.current, { fromViewer: false });
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [findActive, viewerRef]);

  const outlineTriggerProps = narrow
    ? { 'aria-pressed': outlineOn, 'aria-haspopup': 'dialog', 'aria-expanded': outlineOn, 'aria-controls': outlineOn ? outlineId : undefined }
    : { 'aria-pressed': outlineOn, 'aria-controls': outlineOn ? outlineId : undefined };
  const toolsDialogProps = narrow && toolsOn ? { role: 'dialog', 'aria-modal': 'true', tabIndex: -1 } : {};

  return {
    outlineOn,
    toolsOn,
    hasOverlay: narrow && (outlineOn || toolsOn),
    toggle,
    setToolsOpen,
    closeOverlay,
    onOverlayKeyDown,
    outlinePanelRef,
    toolsPanelRef,
    outlineTriggerRef,
    moreTriggerRef,
    outlineTriggerProps,
    toolsDialogProps,
  };
}

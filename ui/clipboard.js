/**
 * Copy plain text to the system clipboard.
 * Uses the async Clipboard API when available (secure contexts), and falls back to an offscreen
 * textarea + document.execCommand('copy') on non-HTTPS LAN hosts or restricted WebViews.
 * Mounts the temporary textarea inside the topmost open modal <dialog> when one is active
 * (because showModal() marks document.body inert), verifies focus, and restores focus + selection.
 * Pass `{ clipboard }` to target an injected clipboard instance directly (without DOM fallback).
 * Always removes any temporary textarea in `finally` and returns `true` only when a copy succeeded.
 */
function fallbackMountTarget(doc) {
  try {
    const modals = doc.querySelectorAll?.('dialog:modal');
    if (modals?.length) {
      const topModal = modals[modals.length - 1];
      if (typeof topModal?.appendChild === 'function') return topModal;
    }
  } catch { /* ignore unsupported :modal selector in minimal or legacy DOM */ }
  return doc.body;
}

function captureSelection() {
  try {
    const selection = globalThis.getSelection?.() ?? globalThis.window?.getSelection?.() ?? null;
    if (!selection || typeof selection.getRangeAt !== 'function' || !selection.rangeCount) return null;
    const ranges = [];
    for (let i = 0; i < selection.rangeCount; i += 1) {
      const range = selection.getRangeAt(i);
      if (range) ranges.push(typeof range.cloneRange === 'function' ? range.cloneRange() : range);
    }
    return ranges.length ? { selection, ranges } : null;
  } catch {
    return null;
  }
}

export async function copyTextToClipboard(text, options) {
  const payload = String(text ?? '');
  if (!payload) return false;
  if (options && Object.hasOwn(options, 'clipboard') && options.clipboard !== undefined) {
    try {
      if (typeof options.clipboard?.writeText === 'function') {
        await options.clipboard.writeText(payload);
        return true;
      }
    } catch { /* injected clipboard refused */ }
    return false;
  }
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
      await navigator.clipboard.writeText(payload);
      return true;
    }
  } catch { /* fall back to execCommand when clipboard API is blocked */ }
  const doc = typeof document !== 'undefined' ? document : null;
  const container = doc ? fallbackMountTarget(doc) : null;
  if (
    doc
    && typeof doc.createElement === 'function'
    && container
    && typeof container.appendChild === 'function'
    && typeof doc.execCommand === 'function'
  ) {
    const prevActive = doc.activeElement ?? null;
    const savedSelection = captureSelection();
    let textarea = null;
    let attached = false;
    try {
      textarea = doc.createElement('textarea');
      textarea.value = payload;
      textarea.setAttribute?.('readonly', '');
      if (textarea.style) {
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        textarea.style.pointerEvents = 'none';
      }
      container.appendChild(textarea);
      attached = true;
      textarea.focus?.({ preventScroll: true });
      textarea.select?.();
      textarea.setSelectionRange?.(0, payload.length);
      if (doc.activeElement && doc.activeElement !== textarea) return false;
      return Boolean(doc.execCommand('copy'));
    } catch {
      return false;
    } finally {
      if (attached && textarea) {
        try {
          if (typeof container.removeChild === 'function') container.removeChild(textarea);
          else textarea.remove?.();
        } catch { /* ignore cleanup failure if already detached */ }
      }
      if (prevActive && prevActive !== textarea) {
        try {
          prevActive.focus?.({ preventScroll: true });
        } catch { /* ignore focus restore failure */ }
      }
      if (savedSelection) {
        try {
          savedSelection.selection.removeAllRanges?.();
          for (const range of savedSelection.ranges) savedSelection.selection.addRange?.(range);
        } catch { /* ignore selection restore failure */ }
      }
    }
  }
  return false;
}

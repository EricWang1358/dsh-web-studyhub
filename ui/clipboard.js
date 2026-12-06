/**
 * Copy plain text to the system clipboard.
 * Uses the async Clipboard API when available (secure contexts), and falls back to an offscreen
 * textarea + document.execCommand('copy') on non-HTTPS LAN hosts or restricted WebViews.
 * Pass `{ clipboard }` to target an injected clipboard instance directly (without DOM fallback).
 * Always removes any temporary textarea in `finally` and returns `true` only when a copy succeeded.
 */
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
  if (
    typeof document !== 'undefined'
    && typeof document.createElement === 'function'
    && document.body
    && typeof document.body.appendChild === 'function'
    && typeof document.execCommand === 'function'
  ) {
    let textarea = null;
    let attached = false;
    try {
      textarea = document.createElement('textarea');
      textarea.value = payload;
      textarea.setAttribute?.('readonly', '');
      if (textarea.style) {
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        textarea.style.pointerEvents = 'none';
      }
      document.body.appendChild(textarea);
      attached = true;
      textarea.select?.();
      textarea.setSelectionRange?.(0, payload.length);
      return Boolean(document.execCommand('copy'));
    } catch {
      return false;
    } finally {
      if (attached && textarea) {
        try {
          if (typeof document.body?.removeChild === 'function') document.body.removeChild(textarea);
          else textarea.remove?.();
        } catch { /* ignore cleanup failure if already detached */ }
      }
    }
  }
  return false;
}

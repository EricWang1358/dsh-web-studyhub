/** Returns `true` when `event` is a Ctrl/Cmd+S shortcut without Alt/Shift. */
export function isSaveShortcut(event) {
  return Boolean(
    event
    && (event.ctrlKey || event.metaKey)
    && !event.altKey
    && !event.shiftKey
    && String(event.key ?? '').toLowerCase() === 's',
  );
}

/** Container `keydown` helper for Ctrl/Cmd+S outside CodeMirror (skips if already prevented or inside a dialog). */
export function handleSaveKeyDown(event, onSave) {
  if (!event || event.defaultPrevented || !isSaveShortcut(event)) return false;
  if (event.target?.closest?.('dialog')) return false;
  event.preventDefault?.();
  onSave?.();
  return true;
}

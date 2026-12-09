export function onRowsKeyDown(event, groupRowsList, { expanded, busy, onPractice, rowByCardId, resolveSourceForRow, openModal, handlers }) {
  if (event.metaKey || event.ctrlKey || event.altKey || event.nativeEvent?.isComposing || event.isComposing || event.keyCode === 229) return;
  const target = event.target;
  if (target?.closest?.("input, textarea, select, [contenteditable='true']")) return;
  if (event.key === "Escape") {
    const rowEl = target?.closest?.(".wb-row");
    const toggleBtn = rowEl?.querySelector?.(".wb-row-toggle");
    const cardId = toggleBtn?.dataset?.cardId;
    if (cardId && expanded.has(cardId)) {
      const item = groupRowsList.find((row) => row.cardId === cardId);
      if (item) {
        event.preventDefault();
        event.stopPropagation();
        handlers.open(item);
        toggleBtn?.focus?.();
        return;
      }
    }
  }
  const toggleEl = target?.closest?.(".wb-row-toggle");
  if (!toggleEl) return;
  if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
    const toggles = [...event.currentTarget.querySelectorAll(".wb-row-toggle")];
    const index = toggles.indexOf(toggleEl);
    if (index < 0 || !toggles.length) return;
    event.preventDefault();
    const nextIndex = event.key === "ArrowDown" ? Math.min(toggles.length - 1, index + 1)
      : event.key === "ArrowUp" ? Math.max(0, index - 1)
      : event.key === "Home" ? 0
      : toggles.length - 1;
    toggles[nextIndex]?.focus?.();
    return;
  }
  if (event.key === "l" || event.key === "L") {
    const cardId = toggleEl.dataset?.cardId;
    const item = cardId ? groupRowsList.find((row) => row.cardId === cardId) : null;
    if (item && !busy && onPractice) {
      event.preventDefault();
      handlers.practice(item);
    }
    return;
  }
  if (event.key === "o" || event.key === "O") {
    const cardId = toggleEl.dataset?.cardId;
    const item = cardId ? rowByCardId.get(cardId) : null;
    const srcTarget = item ? resolveSourceForRow(item) : null;
    if (srcTarget?.source && openModal) {
      event.preventDefault();
      handlers.openSource(srcTarget);
    }
  }
}

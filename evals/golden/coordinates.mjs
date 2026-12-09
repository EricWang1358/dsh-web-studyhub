export function pageFor(pageBreaks, offset) {
  return pageBreaks.filter(pageBreak => offset >= pageBreak).length + 1;
}

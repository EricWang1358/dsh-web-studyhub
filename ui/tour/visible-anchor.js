import { inLayer, layerScale } from './geometry.js';

/** The anchor's clipping rectangle, in the layer's coordinates. Scrollports clip at their
 * client edges (inside borders and scrollbars). The sticky bar also covers the main page. */
export function anchorClip(element, view, scale, scope) {
  if (element.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) === false) return null;
  let left = view.left + 2 * scale, top = view.top + 2 * scale;
  let right = view.right - 2 * scale, bottom = view.bottom - 2 * scale;
  const main = element.closest('main');
  const bar = main?.querySelector('.topbar');
  if (bar && !bar.contains(element) && scope.contains(bar)) {
    top = Math.max(top, bar.getBoundingClientRect().bottom);
  }
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflowX, overflowY, display } = getComputedStyle(node);
    if (display !== 'contents' && (overflowX !== 'visible' || overflowY !== 'visible')) {
      const rect = node.getBoundingClientRect(), zoom = layerScale(rect, node);
      const x = rect.left + node.clientLeft * zoom, y = rect.top + node.clientTop * zoom;
      if (overflowX !== 'visible') {
        left = Math.max(left, x);
        right = Math.min(right, x + node.clientWidth * zoom);
      }
      if (overflowY !== 'visible') {
        top = Math.max(top, y);
        bottom = Math.min(bottom, y + node.clientHeight * zoom);
      }
    }
    if (node === scope) break;
  }
  return right > left && bottom > top ? inLayer({ left, top, width: right - left, height: bottom - top }, view, scale) : null;
}

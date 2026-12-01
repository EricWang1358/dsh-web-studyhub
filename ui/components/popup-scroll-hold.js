import { useLayoutEffect } from 'react';

/* The nearest box that scrolls what the trigger sits in (StudyHub's own surface, .study-app, when the app is taller than its window). */
function scrollingAncestor(node) {
  for (let at = node?.parentElement; at; at = at.parentElement) {
    const style = getComputedStyle(at);
    if (/(auto|scroll)/.test(style.overflowY) && at.scrollHeight > at.clientHeight) return at;
  }
  return null;
}

/* Opening a list must not move the page (#1957). Base UI brings the chosen option into view with `scrollIntoView`, which walks every scrollable
   ancestor: the popup is drawn inside StudyHub's own scroller, so the page jumped by the distance from that scroller's top to the option — a field
   far down a long settings page left the window, the popup opened off screen, and the press that should have chosen an option missed instead.
   Holding the scroller where it was for the two frames the list takes to open keeps the page under the person's finger; the list still scrolls its
   own box to the chosen option, and a press on the surface can move the scroller as usual once the hold is over. */
export function usePopupScrollHold(open, trigger) {
  useLayoutEffect(() => {
    if (!open) return undefined;
    const host = scrollingAncestor(trigger?.current);
    if (!host) return undefined;
    const top = host.scrollTop, left = host.scrollLeft;
    const hold = () => { if (host.scrollTop !== top) host.scrollTop = top; if (host.scrollLeft !== left) host.scrollLeft = left; };
    host.addEventListener('scroll', hold);
    let inner = 0;
    const outer = requestAnimationFrame(() => { inner = requestAnimationFrame(() => host.removeEventListener('scroll', hold)); });
    return () => { cancelAnimationFrame(outer); cancelAnimationFrame(inner); host.removeEventListener('scroll', hold); };
  }, [open, trigger]);
}

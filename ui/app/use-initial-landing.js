import { useEffect, useLayoutEffect, useRef } from 'react';
import { pageAvailable } from '../capabilities.js';
import { PAGES, PAGE_IDS } from '../pages.js';

const useInitialEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/** First available page when the default 学习库 ('library') is disabled in modular installations. */
export function fallbackLandingPage(data) {
  if (pageAvailable(data, 'library')) return 'library';
  return PAGE_IDS.find(id => PAGES[id].main && pageAvailable(data, id))
    || PAGE_IDS.find(id => PAGES[id].group && pageAvailable(data, id))
    || 'settings';
}

/** A fresh open starts at Library. Explicit navigation and restored warm views own their routes. */
export function useInitialLanding({ loading, data, nav, navigationCount, restoredPage = false }) {
  const decided = useRef(Boolean(restoredPage));
  useInitialEffect(() => {
    if (decided.current || loading || !data) return;
    decided.current = true;
    if (navigationCount() === 0 && nav.page === 'library' && !pageAvailable(data, 'library')) {
      nav.forcePage(fallbackLandingPage(data));
    }
  }, [loading, data, nav, navigationCount]);
}

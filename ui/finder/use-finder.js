import { useCallback, useRef, useState } from 'react';
import { ANCHOR_WAIT_MS, findAnchor, locateAnchor, scrollToAnchor } from '../tour/anchor.js';
import { keepBook } from '../book/model.js';
import { opensFinder } from './keys.js';
import { planTrip, tripNotice } from './trip.js';
import { liteViewStore, resetSimpleViews } from '../use-lite-view.js';
import { appearanceStore } from '../use-appearance.js';

/* 找功能 (#653): opening the finder and what 「带我去」 does. The sheet (FinderSheet.jsx) only asks; this hook moves.

   The keys are read on the app's own root element (ui/App.jsx passes `onKeyDown`), never on window or document, so the keys of the DSH host stay the host's;
   the rules are ui/finder/keys.js (Ctrl K / ⌘K anywhere in the app, / outside a text field). Nothing opens while another dialog is up (the finder would sit on
   top of work in progress) or while the feature tour is running.

   A trip, step by step (ui/finder/trip.js decides where to stand and what to say):
     1. the control is on this page already: light it;
     2. otherwise go to the page: a settings anchor is a settings link (it selects the category), any other page is nav.navigate, as the tour does it;
     3. wait for the anchor (the tour's ANCHOR_WAIT_MS), opening the <details> around it (ui/tour/anchor.js locateAnchor);
     4. scroll it to the middle of the view and put the focus on it (or its first focusable part). No ring is drawn around it: the owner found it
        superfluous and, with folds and drawers moving things, often in the wrong place (2026-11-05);
     5. say in a toast where the control is when it could not simply be lit. */

/** A fold that was opened draws its content over the length of --dur-slow: the control is scrolled to after that, not while it is still moving. */
const FOLD_SETTLE_MS = 350;
const frames = (count) => new Promise((resolve) => { const step = (left) => (left <= 0 ? resolve() : requestAnimationFrame(() => step(left - 1))); step(count); });
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const TEXT_TARGET = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
const FOCUSABLE = 'button:not(:disabled), [href], input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])';

/** The element itself when it can take the focus, else its first part that can; a plain block takes it for the moment (tabindex -1). */
export function focusTarget(element) {
  const part = element.matches(FOCUSABLE) ? element : element.querySelector(FOCUSABLE);
  if (part) { part.focus({ preventScroll: true }); return part; }
  element.setAttribute('tabindex', '-1');
  element.focus({ preventScroll: true });
  return element;
}

/** Poll `look()` until it gives something, `timeout` ms pass or `aborted()` (a newer trip started). */
const waitFor = (look, timeout, aborted) => new Promise((resolve) => {
  const started = Date.now();
  const tick = () => {
    if (aborted()) { resolve(null); return; }
    const hit = look();
    if (hit || Date.now() - started >= timeout) { resolve(hit || null); return; }
    setTimeout(tick, 80);
  };
  tick();
});

export function useFinder({ nav, settingsEntry, core, tour, rootRef, learn }) {
  const [view, setView] = useState(null);
  const open = view !== null;
  const trip = useRef(0), latest = useRef({});
  latest.current = { page: nav.page, touring: !!tour.tourStep, open, openTarget: learn?.openLearningTarget, openSourceAt: learn?.openSourceAt, core };
  const { notify } = core, { navigate } = nav, { openSettings } = settingsEntry, { startTour } = tour;

  const drawerOpener = useRef(null);
  const openView = useCallback((event, next) => {
    if (latest.current.touring) return;
    // Choosing a row dismisses the narrow navigation drawer together with its focused button.
    drawerOpener.current = event?.currentTarget?.closest('.nav-drawer')
      ? rootRef.current?.querySelector('[data-tour="nav-menu"]') : null;
    setView(next);
  }, [rootRef]);
  const openFinder = useCallback((event) => openView(event, 'features'), [openView]);
  const openGlossary = useCallback((event) => openView(event, 'terms'), [openView]);
  const closeFinder = useCallback(() => {
    setView(null);
    const opener = drawerOpener.current;
    if (opener) requestAnimationFrame(() => {
      if (opener.isConnected && document.activeElement === document.body) opener.focus({ preventScroll: true });
    });
  }, []);

  /** The root's key handler. */
  const onKeyDown = useCallback((event) => {
    if (event.defaultPrevented) return;
    if (!opensFinder(event.nativeEvent || event, { typing: !!event.target.closest?.(TEXT_TARGET) })) return;
    // Open already: Ctrl K must not reach the browser, and nothing else opens. Another dialog: the keys are that dialog's.
    if (latest.current.open) { event.preventDefault(); return; }
    if (latest.current.touring || rootRef.current?.querySelector('dialog[open]')) return;
    event.preventDefault();
    openFinder();
  }, [openFinder, rootRef]);

  /** 带我去. */
  const go = useCallback(async (entry) => {
    setView(null);
    if ((entry?.kind === 'library' || entry?.kind === 'content') && entry.target) {
      ++trip.current;
      const target = entry.target;
      if (target.kind === 'book') {
        const snapshot = latest.current.core?.refs?.dataRef?.current;
        const root = snapshot?.root || '';
        const targetCourse = target.course ?? snapshot?.focus?.course ?? '';
        const switched = targetCourse !== (snapshot?.focus?.course ?? null);
        if (switched && latest.current.core?.act) {
          const ok = await latest.current.core.act('focus.set', { course: targetCourse });
          if (!ok) return;
        }
        keepBook(root, targetCourse, {
          target: target.chapterId || null,
          paragraphIndex: Number.isInteger(entry.paragraphIndex) ? entry.paragraphIndex : (Number.isInteger(target.paragraphIndex) ? target.paragraphIndex : null),
          query: entry.query || target.query || '',
          snippet: entry.snippet || target.snippet || '',
          switched,
        });
        navigate('book', { keepTrail: false, scroll: true });
        return;
      }
      if (target.kind === 'source' && entry.kind === 'content') {
        if (target.quote && latest.current.openTarget) {
          await latest.current.openTarget({ kind: 'source', id: target.id, quote: target.quote });
        } else if (latest.current.openSourceAt) {
          latest.current.openSourceAt(target.id, target.matchOffset ?? 0);
        } else {
          await latest.current.openTarget?.({ kind: 'source', id: target.id });
        }
        return;
      }
      await latest.current.openTarget?.(target);
      return;
    }
    const mine = ++trip.current, aborted = () => trip.current !== mine;
    const root = rootRef.current, plan = planTrip(entry, { page: latest.current.page });
    let hit = plan.here ? locateAnchor(root, entry.anchors) : null, linked = false;
    if (!hit) {
      if (plan.settings) { openSettings(plan.settings); linked = true; }
      else if (plan.land) navigate(plan.land, { keepTrail: false, enter: 'tour', scroll: true });
      hit = await waitFor(() => locateAnchor(root, entry.anchors), ANCHOR_WAIT_MS, aborted);
    }
    if (aborted()) return;
    // A trip never starts during a tour, so the saved choice is what is on screen.
    const notice = tripNotice(entry, hit ? hit.index : -1, { lite: liteViewStore.get() || appearanceStore.get().minimal === 'on', showFull: resetSimpleViews });
    if (hit) {
      // The fold we opened has told its page by now (its toggle event); the page draws what it holds. Settings scrolls to its own anchor (unless the control sat in a fold we opened).
      await frames(2);
      if (hit.opened && !reducedMotion()) await new Promise((resolve) => setTimeout(resolve, FOLD_SETTLE_MS));
      if (aborted()) return;
      const element = hit.element.isConnected ? hit.element : findAnchor(root, entry.anchors);
      if (element) {
        // Settings scrolls to the anchor of its own link, but not when the page was already there (no link) and not to a control inside a fold it could not see yet (hit.opened).
        // In one scroll, not an animation, and re-checked once frames settle in case an open chunked list right above appended a batch (#900, #930).
        const scrolling = !linked || hit.opened ? scrollToAnchor(element, { block: 'center', inline: 'nearest' }, aborted) : null;
        focusTarget(element);
        if (scrolling) await scrolling;
      }
    }
    if (notice) notify(notice);
  }, [rootRef, navigate, openSettings, notify]);

  /** The empty state's way on: the feature tour. */
  const startFinderTour = useCallback(() => { setView(null); startTour(); }, [startTour]);

  return { view, open, openFinder, openGlossary, closeFinder, onKeyDown, go, startTour: startFinderTour };
}

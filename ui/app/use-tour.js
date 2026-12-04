import { useEffect, useMemo, useRef, useState } from 'react';
import { ui, uiFormat, getUiLanguage, errorMessage } from '../i18n.js';
import { useLiveEffect } from '../use-async.js';
import { hasContext, pageAvailable } from '../capabilities.js';
import { readTourProgress, writeTourProgress, hideWelcomeFor, welcomeLater } from '../tour/progress.js';
import { practiceArgs } from '../learning-navigation.js';
import { importForFirstRun } from './import-handoff.js';
import { firstRunLine } from '../first-run/line.js';
import { hasOwnDeck } from '../study-map/home-plan.js';

let cachedTourStepsMod = null;
let loadingTourStepsMod = null;

function loadTourStepsMod() {
  if (cachedTourStepsMod) return Promise.resolve(cachedTourStepsMod);
  loadingTourStepsMod ||= import('../tour/steps.js').then(
    (mod) => {
      cachedTourStepsMod = mod;
      return mod;
    },
    (error) => {
      loadingTourStepsMod = null;
      throw error;
    },
  );
  return loadingTourStepsMod;
}

/**
 * Refresh until `seen()` holds for the snapshot on screen, at most `tries` times. A poll that overtakes a refresh drops that refresh's answer (only the newest
 * request sets the snapshot, ui/app/use-library-connection.js) and brings its own a moment later; whoever waits for a write to show asks again.
 */
export async function refreshUntil(refresh, seen, tries = 20) {
  for (let left = tries; !seen() && left > 0; left--) await refresh();
  return !!seen();
}

/**
 * 载入示例并开始导览 once the sample is written: wait for the snapshot that has it (refreshUntil), then start the tour. A snapshot that cannot be read while
 * waiting is said with setError and the tour does not start; the click never ends in a silent rejection.
 */
export async function tourAfterSample({ refresh, seen, start, setError }) {
  try {
    await refreshUntil(refresh, seen);
  } catch (failure) {
    setError(errorMessage(failure));
    return false;
  }
  await start();
  return true;
}

/* ── Onboarding (plan §5 WP5) ───────────────────────────────────────────────
   Whether the first-run line was put away (以后再说), the sample course (sample.* host actions, C6) and the feature tour that switches to
   each key page. Hosts without sample support send no `sample` in the snapshot; then the tour still runs and the steps that
   need sample data are left out. */
export function useTour({ core, lib, nav, session, drafts, intents, data, rootRef, canChat = true }) {
  const { call, act, setError, notify, refresh, refs } = core;
  const { setModal, setDraft, setSelectedSources, setSkeletonFocus, setBoardView } = lib.set;
  const [tourStep, setTourStep] = useState(null), [sampleBusy, setSampleBusy] = useState(false);
  // 载入示例并开始导览 is loading the sample for a tour: until the tour starts (in the same render), the first-run line holds still (no banner above it).
  const [sampleForTour, setSampleForTour] = useState(false);
  // Which tour is running: the short one (the core chain) or, when the learner asked for it, the full one.
  const [fullTour, setFullTour] = useState(false);
  const [removingSample, setRemovingSample] = useState(false), [hiddenWelcome, setHiddenWelcome] = useState(null);
  const tourOrigin = useRef(null), tourRound = useRef(null);
  const latest = useRef(null);
  latest.current = { page: nav.page, run: session.run };
  const page = nav.page;
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const [stepsMod, setStepsMod] = useState(() => cachedTourStepsMod);
  const modelState = data ? data.model || { ready: !!data.modelReady } : null;
  const savedTour = data?.root && !tourStep ? readTourProgress(data.root) : null;
  const needsSteps = Boolean(tourStep || (savedTour && !savedTour.done));
  useLiveEffect((isLive) => {
    if (!needsSteps || stepsMod) return;
    loadTourStepsMod().then((mod) => { if (isLive()) setStepsMod(mod); }).catch(() => {});
  }, [needsSteps, stepsMod]);
  /** The steps of the short tour or of the full one, for what this library and host can show; while the first-run line is up (the sample never counts in it),
      the short tour ends on its step 2. */
  const stepsFor = (full, mod = stepsMod || cachedTourStepsMod, snapshot = data) => (snapshot && mod ? mod.availableTourSteps(mod.TOUR_STEPS, { sample: snapshot.sample, full, line: firstRunLine(snapshot).show, canChat,
    hasDeck: snapshot.decks.some((deck) => !deck.archived),
    pageAvailable: (id) => pageAvailable(snapshot, id), hasContext: (id) => hasContext(snapshot, id) }) : []);
  // While paused, the tour on offer is the one that was paused (the sidebar says "继续 3/8" for it).
  const shownFull = tourStep ? fullTour : !!savedTour?.full;
  const tourSteps = useMemo(() => stepsFor(shownFull), [data, shownFull, stepsMod]); // eslint-disable-line react-hooks/exhaustive-deps
  const resumeAt = savedTour && !savedTour.done ? tourSteps.findIndex((step) => step.id === savedTour.stepId) : -1;
  const tourResume = resumeAt > 0 ? { index: resumeAt, total: tourSteps.length } : null;
  /* The first-run line (ui/first-run) is the library's whole first screen until 「以后再说」 puts it away for this library; then, and while a tour shows the
     home, it is the compact card in the today slot. */
  // Stored and held for the visit; 设置 › 引导's 再显示一次 in this tab undoes both (ui/tour/progress.js welcomeLater).
  const lineLater = welcomeLater(data?.root, hiddenWelcome);
  function hideWelcome(root) {
    const target = typeof root === 'string' && root ? root : data?.root;
    if (!target) return;
    setHiddenWelcome(hideWelcomeFor(target));
  }
  // While the first-run line is up, the first import comes back to it (ui/app/import-handoff.js, 3.6 D4): its third step makes the first deck, so neither
  // 创建题组 nor 资料 with a toast to press is in the way; from elsewhere (the tour's last step ended on another page) it lands on the library home. Once the
  // line is gone (a deck of the learner's own), the tour's 添加资料 keeps the old way: on to 创建题组 with the file ticked.
  const openFirstImport = () => setModal(importForFirstRun(firstRunLine(data).show, {
    back: () => { if (latest.current.page !== 'library') nav.show.page('library'); }, goGenerate: intents.goGenerate }));
  /** The tour switches pages at once: no leave animation, no stale context trail, each step starts at the top of its page. */
  const showPage = (id) => nav.navigate(id, { keepTrail: false, enter: 'tour', scroll: true });

  /** Start (or resume) a tour. It is the short one unless `full` says so; a paused tour comes back as the kind it was. */
  async function startTour({ restart = false, full } = {}) {
    if (!data) return;
    const opener = !tourStep && rootRef.current?.contains(document.activeElement) ? document.activeElement : null;
    let mod = stepsMod || cachedTourStepsMod;
    if (!mod) {
      try {
        mod = await loadTourStepsMod();
        if (mountedRef.current) setStepsMod(mod);
      } catch (failure) {
        if (mountedRef.current) setError(errorMessage(failure));
        return;
      }
    }
    if (!mountedRef.current) return;
    const snapshot = refs.dataRef?.current || data;
    const saved = readTourProgress(snapshot.root);
    const paused = saved && !saved.done ? saved : null;
    const wantFull = full ?? !!paused?.full;
    const steps = stepsFor(wantFull, mod, snapshot);
    if (!steps.length) return;
    // The full tour offered from the end of the short one carries on past the welcome step, unless the sample still has to be chosen there.
    const skipWelcome = full === true && (!snapshot.sample || snapshot.sample.loaded) && steps[0].id === 'welcome' && steps.length > 1;
    const first = !restart && paused && !!paused.full === wantFull && steps.some((step) => step.id === paused.stepId) ? paused.stepId : steps[skipWelcome ? 1 : 0].id;
    const currentPage = latest.current?.page ?? page;
    if (!tourStep) tourOrigin.current = { page: currentPage, runId: currentPage === 'review' ? latest.current?.run?.id ?? null : null, opener };
    setError('');
    setFullTour(wantFull);
    setTourStep(first);
    writeTourProgress(snapshot.root, { stepId: first, full: wantFull });
  }
  /** 看完整导览: the explicit extra, from the end of the short tour or from Settings. */
  const startFullTour = () => startTour({ restart: true, full: true });
  /** Show step `id` and remember it: 下一步, 上一步 and 跳到下一章 all end here. */
  function jumpTour(id) {
    setTourStep(id);
    if (data?.root) writeTourProgress(data.root, { stepId: id, full: fullTour });
  }
  function moveTour(direction) {
    const mod = stepsMod || cachedTourStepsMod;
    if (!mod) return;
    const next = mod.tourNeighbour(tourSteps, tourStep, direction);
    if (!next) {
      if (direction > 0) finishTour();
      return;
    }
    jumpTour(next);
  }
  /** Leave the tour: close what it opened, go back to where it started, return focus. */
  function endTour({ then } = {}) {
    const origin = tourOrigin.current;
    tourOrigin.current = null;
    setTourStep(null);
    // A practice round the tour opened and nobody answered should not become "pick up where you left off".
    const round = tourRound.current;
    tourRound.current = null;
    if (round) void call('review.get', { runId: round }).then((value) => !value.complete && !value.answered && !value.feedback
      ? call('review.end', { runId: round }).then(() => refresh()) : null).catch(() => {});
    setModal((current) => (current?.tour ? null : current));
    if (origin?.page === 'review' && origin.runId) void act('review.get', { runId: origin.runId }, session.enterRun);
    else showPage(origin?.page && origin.page !== 'draft' && origin.page !== 'review' ? origin.page : 'library');
    then?.();
    requestAnimationFrame(() => {
      const target = origin?.opener?.isConnected ? origin.opener : rootRef.current?.querySelector('[data-tour="tour-reopen"]');
      target?.focus?.({ preventScroll: true });
    });
  }
  function closeTour(reason) {
    const why = typeof reason === 'string' ? reason : undefined;
    const snapshot = refs.dataRef?.current || data;
    if (snapshot?.root) writeTourProgress(snapshot.root, { stepId: tourStep, done: why === 'skip', full: fullTour });
    // Finishing or closing a sample-backed tour with no own deck puts the full-screen first-run line aside so the learner lands on the sample library they just toured.
    if (snapshot?.sample?.loaded && !hasOwnDeck(snapshot)) hideWelcome(snapshot.root);
    endTour();
    if (why !== 'skip') notify({ text: ui('导览已暂停，可以从侧栏「功能导览」接着看。'), tone: 'info' });
  }
  function finishTour() {
    const snapshot = refs.dataRef?.current || data;
    if (snapshot?.root) writeTourProgress(snapshot.root, { stepId: tourStep, done: true, full: fullTour });
    if (snapshot?.sample?.loaded && !hasOwnDeck(snapshot)) hideWelcome(snapshot.root);
    endTour();
    notify({ text: ui('导览完成。想再看一遍，点侧栏的「功能导览」。'), tone: 'success' });
  }
  /** The tour's practice round on the sample deck: the open one if there is one, otherwise a fresh round. */
  async function openSamplePractice(sample) {
    if (!sample?.deckId) return;
    const { page: here, run: current } = latest.current;
    if (here === 'review' && current && !current.complete && current.deckId === sample.deckId) return;
    const scope = sample.practice?.length ? sample.practice : [{ deckId: sample.deckId }];
    const sameScope = (item) => JSON.stringify(item.scope || []) === JSON.stringify(scope);
    const open = (refs.dataRef.current?.runs || []).find((item) => item.deckIds?.length === 1 && item.deckIds[0] === sample.deckId &&
      item.index < item.total && !item.purpose && sameScope(item));
    try {
      let next = open ? await call('review.get', { runId: open.id }) : null;
      if (!next || next.complete) {
        next = await call('review.start', practiceArgs(scope));
        tourRound.current = next.id;
      }
      session.enterRun(next);
    } catch (failure) {
      showPage('library');
      setError(errorMessage(failure));
    }
  }
  /** Each step's page, prepared with sample content where the step shows it. */
  async function enterTourStep(step) {
    const sample = refs.dataRef.current?.sample;
    if (step.prepare !== 'openSampleDocument') setModal((current) => (current?.tour ? null : current));
    if (step.prepare === 'openSampleDocument') {
      const source = refs.dataRef.current?.sources.find((item) => item.id === sample?.sourceId);
      showPage(step.page);
      if (source) setModal({ type: 'source', source, tour: true });
      return;
    }
    if (step.prepare === 'prepareGenerate') {
      intents.setGenSource('files');
      if (sample?.sourceId) setSelectedSources([sample.sourceId]);
    }
    if (step.prepare === 'openSampleDraft') {
      const sampleDraft = refs.dataRef.current?.drafts.find((item) => item.id === sample?.draftId);
      if (sampleDraft) {
        drafts.openDraft(sampleDraft);
        return;
      }
    }
    if (step.prepare === 'openBoardToday') setBoardView('today');
    if (step.prepare === 'openSampleSkeleton' && sample?.skeletonId) setSkeletonFocus(sample.skeletonId);
    if (step.prepare === 'startSamplePractice') {
      await openSamplePractice(sample);
      return;
    }
    if (step.page) showPage(step.page);
  }

  const sampleInFlightRef = useRef(false);
  async function loadSample() {
    if (sampleInFlightRef.current) return null;
    sampleInFlightRef.current = true;
    setSampleBusy(true);
    setError('');
    try {
      const status = await call('sample.load', { language: getUiLanguage() });
      await refresh();
      return status;
    } catch (failure) {
      setError(uiFormat('示例数据没能载入：{0}', [errorMessage(failure)]));
      return null;
    } finally {
      sampleInFlightRef.current = false;
      setSampleBusy(false);
    }
  }
  // The line's own 载入示例并开始导览: the flag is set before the sample is written (a poll may bring it back first) and cleared together with the tour's first step.
  // The tour starts only once the snapshot on screen has the sample: started on the old one (a poll overtook the refresh), its home was drawn without the
  // sample banner, which then came in above it and pushed the whole page down (CLS 0.12 at 420 px under load).
  const sampleTourInFlightRef = useRef(false);
  async function loadSampleAndTour() {
    if (sampleTourInFlightRef.current || sampleInFlightRef.current) return;
    sampleTourInFlightRef.current = true;
    setSampleForTour(true);
    try { if (await loadSample()) await tourAfterSample({ refresh, seen: () => !!refs.dataRef.current?.sample?.loaded, start: () => startTour({ restart: true }), setError }); } finally { sampleTourInFlightRef.current = false; setSampleForTour(false); }
  }
  async function loadSampleInTour() { if (await loadSample()) moveTour(1); }
  async function loadSampleOnly() { if (await loadSample()) notify({ text: ui('示例课程已载入，在学习库里就能看到。'), tone: 'success' }); }
  async function removeSampleData() {
    setSampleBusy(true);
    setError('');
    try {
      const deckId = refs.dataRef.current?.sample?.deckId;
      const sampleSources = new Set((refs.dataRef.current?.sources || []).filter((source) => source.sample).map((source) => source.id));
      await call('sample.remove', {});
      if (deckId && latest.current.run?.deckId === deckId) session.clearRun();
      setDraft((current) => (current?.sample ? null : current));
      setModal((current) => (current?.source && sampleSources.has(current.source.id) ? null : current));
      setSelectedSources((ids) => ids.filter((id) => !sampleSources.has(id)));
      if (['review', 'draft'].includes(latest.current.page)) showPage('library');
      if (data?.root) writeTourProgress(data.root, null);
      await refresh();
      setRemovingSample(false);
      notify({ text: ui('示例数据已移除，你自己的资料和记录都还在。'), tone: 'success' });
    } catch (failure) {
      setError(uiFormat('示例数据没能移除：{0}', [errorMessage(failure)]));
    } finally {
      setSampleBusy(false);
    }
  }

  return { tourStep, fullTour, sampleBusy, sampleForTour, removingSample, setRemovingSample, modelState, tourSteps, tourResume, lineLater, hideWelcome, openFirstImport, startTour,
    startFullTour, moveTour, jumpTour, endTour, closeTour, finishTour, enterTourStep, loadSampleAndTour, loadSampleInTour, loadSampleOnly, removeSampleData };
}

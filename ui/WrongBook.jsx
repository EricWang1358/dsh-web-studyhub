import { ui, errorMessage } from "./i18n.js";
import React, { useCallback, useContext, useEffect, useRef, useState } from "react";
import { usePolling } from "./use-polling.js";
import { courseMatcher, courseParked, usePageScope, useShowInactive, scopeArgs } from './PageScope.jsx';
import { useToast } from './components/index.js';
import { STATUS_KINDS, rescueCall, rescueNote, takeArrival, undoPauseCall, readSignature, statusCounts } from './wrongbook-model.js';
import { useStudy } from './study-context.jsx';
import { AppContext } from './app/app-context.js';
import { peekQuery, refreshQuery, setQueryData, useHostQuery } from './host-query.js';
import { useRescueExperiments } from "./companions/use-rescue-experiments.js";
import { WrongBookView } from './wrongbook/WrongBookView.jsx';
import { FETCH_LIMIT, PAGE_CACHE_LIMIT, PAGE_FETCH_CONCURRENCY, PAGE_SIZE, POLL_MS, RECOMMENDATION_LIMIT, WATCH_MS, createWrongDetailLoader, fetchWrongBookPage } from './wrongbook/wrongbook-data.js';

export { WrongBookView } from './wrongbook/WrongBookView.jsx';
export { WeaknessBar, weaknessFacts, wrongBookHeadline } from './wrongbook/WrongBookDiagnostics.jsx';
export { createWrongDetailLoader, fetchWrongBookPage } from './wrongbook/wrongbook-data.js';

// How long the offer to undo a suspend stays (hovering or focusing it holds it).
const UNDO_TIMEOUT = 8000;

/** Compute the narrowest course + inactive scope that still includes all arrived question refs. */
export function resolveArrivalScope(refs, data, pinnedCourse, pinnedInactive) {
  if (!Array.isArray(refs) || !refs.length) return { course: pinnedCourse, showInactive: pinnedInactive };
  const deckById = new Map((data?.decks || []).map((deck) => [deck.id, deck]));
  const matched = [];
  let allFound = true;
  for (const ref of refs) {
    const deck = ref?.deckId ? deckById.get(ref.deckId) : null;
    if (!deck) { allFound = false; continue; }
    matched.push(deck);
  }
  if (!matched.length || !allFound) return { course: '*', showInactive: true };
  const anyInactive = matched.some((deck) => !!deck.inactive);
  const courses = [...new Set(matched.map((deck) => deck.course ?? deck.folder ?? ''))];
  const pinnedMatch = courseMatcher(data, pinnedCourse);
  const fitsPinned = courses.every((name) => pinnedMatch(name))
    && (!anyInactive || pinnedInactive || courseParked(data, pinnedCourse));
  if (fitsPinned) return { course: pinnedCourse, showInactive: pinnedInactive };
  if (courses.length === 1) return { course: courses[0], showInactive: anyInactive ? true : pinnedInactive };
  return { course: '*', showInactive: anyInactive ? true : pinnedInactive };
}

export default function WrongBook({ data, onPractice, onPracticePrepared, onPracticeRecheck, onOpenSettings, onLibrary, onCreate, onSources, onOpenBook }) {
  const { call, act, openSettings, busy } = useStudy();
  const app = useContext(AppContext);
  const [pinnedCourse, setCourse] = usePageScope(data?.root, 'wrongbook', data?.focus?.course ?? '*');
  const [pinnedInactive, setShowInactive] = useShowInactive(data?.root, 'wrongbook');
  // The result page's line about 顽固题 / 本轮错题 asked this page to open on exactly those questions (ui/Review.jsx).
  // Keep the narrowest scope that contains those questions (staying inside the active course when they belong to one).
  const [arrival, setArrival] = useState(null);
  const [released, setReleased] = useState(false);
  useEffect(() => {
    const taken = takeArrival(data?.root);
    if (taken.refs) { setArrival(taken); setReleased(false); }
  }, [data?.root]);
  const arrived = !!arrival && !released;
  const arrivalScope = arrived ? resolveArrivalScope(arrival.refs, data, pinnedCourse, pinnedInactive) : { course: pinnedCourse, showInactive: pinnedInactive };
  const course = arrivalScope.course, showInactive = arrivalScope.showInactive;
  const chooseCourse = (value) => { setReleased(true); setCourse(value); };
  chooseCourse.scope = setCourse.scope;
  const chooseInactive = (value) => { setReleased(true); setShowInactive(value); };
  // 待巩固 is the page and 已订正 the mistakes it kept: the service reads the chosen view, so neither list is filtered apart here.
  const [view, setView] = useState('weak');
  const toast = useToast();
  const scopeKey = JSON.stringify(scopeArgs(course, showInactive));
  const key = JSON.stringify([scopeKey, view]);
  const [page, setPage] = useState(0);
  const [result, setResult] = useState(null),
    [viewCounts, setViewCounts] = useState({ scope: '', weak: 0, history: 0 }),
    [loading, setLoading] = useState(true),
    [err, setErr] = useState(""),
    [recs, setRecs] = useState(null),
    [details, setDetails] = useState({});
  // The coach status is the host's shared answer (ui/host-query.js): the review debrief and this page see the same copy while variants are written.
  const coachQuery = useHostQuery("coach.status", {}, { call, enabled: false });
  const coachLive = coachQuery.data ?? null;
  const setCoachLive = (value) => setQueryData("coach.status", {}, value);
  useEffect(() => {
    if (peekQuery("coach.status", {})) void refreshQuery(call, "coach.status", {});
  }, [call]);
  const seq = useRef(0);
  // What the list looked like at the last full read, whether a read is going on, and the page the learner is on: the watch below compares and reloads from these.
  const signature = useRef('');
  const pageCacheRef = useRef(new Map());
  const detailLoaderRef = useRef(null);
  if (!detailLoaderRef.current || detailLoaderRef.current.call !== call) {
    detailLoaderRef.current = { call, loader: createWrongDetailLoader({ call }) };
  }
  const reading = useRef(false);
  const pageRef = useRef(0);
  pageRef.current = page;
  const busyRef = useRef(false);
  busyRef.current = !!busy;
  const current = result?.key === key ? result : null;
  const items = current?.items;
  const counts = current?.counts || { total: 0, graded: 0, self: 0, oral: 0, rubric: 0 };
  // Both views' counts, as last read in this scope: the switch keeps its numbers while the other view loads, and the header stops at the scope edge.
  const knownViewCounts = viewCounts.scope === scopeKey ? viewCounts : null;
  const coach = coachLive || data?.coach || null;

  // `quiet` is the page re-reading its own list (the watch): nothing flashes, the rows that were opened and the details already read stay, and an answer that
  // says nothing changed leaves the page untouched.
  const load = useCallback(async (requestedPage = 0, { quiet = false, force = false } = {}) => {
    const request = ++seq.current;
    reading.current = true;
    if (!quiet) {
      setLoading(true);
      setErr("");
    }
    try {
      let targetPage = requestedPage;
      const scope = scopeArgs(course, showInactive);
      const readPage = async (at) => {
        const cacheKey = `${scopeKey}\0${view}\0${at}`;
        if (!force && pageCacheRef.current.has(cacheKey)) {
          const cached = pageCacheRef.current.get(cacheKey);
          const probe = await call("wrongbook", { ...scope, view, offset: at * PAGE_SIZE, limit: 1 });
          if (request !== seq.current) return cached.res;
          if (readSignature(probe) === cached.signature) {
            pageCacheRef.current.delete(cacheKey);
            pageCacheRef.current.set(cacheKey, cached);
            return cached.res;
          }
        }
        const fetched = await fetchWrongBookPage(call, {
          scope,
          view,
          page: at,
          pageSize: PAGE_SIZE,
          fetchLimit: FETCH_LIMIT,
          concurrency: PAGE_FETCH_CONCURRENCY,
          isStale: () => request !== seq.current,
        });
        if (request === seq.current) {
          pageCacheRef.current.delete(cacheKey);
          pageCacheRef.current.set(cacheKey, { signature: readSignature(fetched), res: fetched });
          while (pageCacheRef.current.size > PAGE_CACHE_LIMIT) {
            pageCacheRef.current.delete(pageCacheRef.current.keys().next().value);
          }
        }
        return fetched;
      };
      let res = await readPage(targetPage);
      if (targetPage > 0 && !res?.items?.length) {
        targetPage = Math.max(0, Math.ceil((res?.total || 0) / PAGE_SIZE) - 1);
        res = await readPage(targetPage);
      }
      if (request !== seq.current) return;
      signature.current = readSignature(res);
      setErr("");
      // An older service returns no view: read its answer as the weak list, with no history to offer.
      const knownView = ["weak", "history", "recheck"].includes(res?.view);
      const answerView = knownView ? res.view : "weak";
      const viewTotal = res?.total ?? res?.items?.length ?? 0;
      const numberOf = (value, fallback) => (Number.isFinite(value) ? value : fallback);
      const both = knownView
        ? { weak: numberOf(res?.counts?.weak, answerView === "weak" ? viewTotal : 0), history: numberOf(res?.counts?.history, 0),
            recheck: numberOf(res?.recheck?.total, 0), recheckReady: numberOf(res?.recheck?.ready, 0) }
        : { weak: viewTotal, history: 0 };
      const storedKey = JSON.stringify([scopeKey, answerView]);
      setViewCounts({ scope: scopeKey, ...both });
      const raw = res?.items || [];
      const fb = statusCounts(raw);
      const nextCounts = { total: viewTotal };
      for (const k of STATUS_KINDS) nextCounts[k] = res?.[`${k}Total`] ?? fb[k];
      setResult({ key: storedKey, view: answerView, viewCounts: both, counts: nextCounts, skills: res?.rubricSkills,
      // Keep this guard for older service versions that still return suspended cards.
        items: raw.filter((it) => it && it.deckId && it.cardId && !it.suspended) });
      setPage(targetPage);
      if (!quiet) {
        asked.current = new Set();
        setDetails({});
      }
      // Similar questions are a bonus of the weak list: a library without the read just shows none.
      if (viewTotal && answerView === "weak") call("wrongbook.recommend", { ...scope, limit: RECOMMENDATION_LIMIT })
        .then((found) => request === seq.current && setRecs({ key: storedKey, items: found?.items || [] }))
        .catch(() => request === seq.current && setRecs({ key: storedKey, items: [] }));
      else setRecs(null);
    } catch (e) {
      if (request === seq.current && !quiet) setErr(errorMessage(e));
    } finally {
      if (request === seq.current) {
        reading.current = false;
        setLoading(false);
      }
    }
  }, [call, course, showInactive, scopeKey, view]);
  useEffect(() => {
    load(0);
  }, [load]);

  // The list keeps itself up to date: while the page is showing, ask for one row (cheap) every WATCH_MS and read the list again only when its counts or its
  // newest row changed. Nothing is asked while the page is reading, busy, or hidden (usePolling), and it comes back to ask at once.
  const watch = useCallback(async () => {
    if (reading.current || busyRef.current) return { unchanged: true };
    const probe = await call("wrongbook", { ...scopeArgs(course, showInactive), view, offset: pageRef.current * PAGE_SIZE, limit: 1 });
    if (readSignature(probe) === signature.current) return { unchanged: true };
    await load(pageRef.current, { quiet: true, force: true });
    return {};
  }, [call, course, showInactive, view, load]);
  usePolling(watch, { intervalMs: WATCH_MS, backoff: true });

  // While variants are being written, watch the cheap status call until they land.
  const preparing = !!coach?.preparing;
  usePolling(coachQuery.refresh, { intervalMs: POLL_MS, enabled: preparing });

  // Track inline row-level & clinic cluster 3–4 slide rescue experiment builds non-blockingly via shared poller.
  const onRescueCompleted = useCallback(() => {
    Promise.resolve(app?.core?.refresh?.()).catch(() => {});
    void load(pageRef.current, { quiet: true, force: true });
  }, [app?.core, load]);
  const { jobs: experimentJobs, start: startRescueJob } = useRescueExperiments({ call, onCompleted: onRescueCompleted });

  const startExperiment = useCallback(async (item, _detail, itemCourse) => {
    const errorReason = item.errorReason || item.triage?.reason || '';
    await startRescueJob(item.cardId, {
      course: itemCourse || '',
      deckId: item.deckId,
      cardIds: [item.cardId],
      ...(item.hid ? { hid: item.hid } : {}),
      ...(errorReason ? { errorReason } : {}),
    });
  }, [startRescueJob]);

  const startClusterExperiment = useCallback(async (lane, jobKey, clusterCourse) => {
    await startRescueJob(jobKey, {
      course: clusterCourse || '',
      ...(lane.deckIds?.length === 1 ? { deckId: lane.deckIds[0] } : {}),
      cardIds: Array.isArray(lane.cardIds) ? lane.cardIds.slice(0, 4) : [],
      ...(lane.hid ? { hid: lane.hid } : {}),
      ...(lane.pointTitle || lane.sourceTitle ? { topic: lane.pointTitle || lane.sourceTitle } : {}),
    });
  }, [startRescueJob]);

  // Starting variants is a write that starts background work: it goes the app's write way (act), which reads the library again after it, so the 任务
  // console and its badge show the day's 为你定制 row at once instead of after the next quiet poll.
  const generate = useCallback(async (cards, { consent } = {}) => {
    const res = await act("coach.variants", { cards, ...(consent ? { consent: true } : {}) }, undefined, { rethrow: true });
    if (res?.status) setCoachLive(res.status);
    return res;
  }, [act]);
  // 顽固题's four ways out, each the action that exists elsewhere: the thumbs-down record that sends a question to the background repair or prepares a
  // prerequisite card (coach.feedback, ui/ThumbFeedback.jsx), the hand-off to the main chat (drawn by the row itself) and 暂停此题 (card.suspend, ui/Manage.jsx).
  // Nothing here starts on its own: each runs from one click, and says what became of it.
  const rescuing = useRef(false);
  const rescue = useCallback(async (kind, item, options = {}) => {
    if (rescuing.current) return;
    rescuing.current = true;
    const { action, args } = rescueCall(kind, { deckId: item.deckId, cardId: item.cardId }, {
      consent: !!options.consent,
      flush: kind === 'easier',
    });
    try {
      if (kind === 'pause') {
        const done = await act(action, args, undefined, { rethrow: true });
        if (done === undefined) { toast.info(ui('上一个操作还没结束，等它完成后再点一次。')); return; }
        pageCacheRef.current.clear();
        await load(pageRef.current, { quiet: true, force: true });
        // The row is gone from the page at once, so the way back is here, not only on the manage page.
        toast.show({ tone: 'success', message: rescueNote(kind, done).text, undo: true, timeout: UNDO_TIMEOUT,
          action: { label: ui('撤销'), onClick: async () => {
            const back = undoPauseCall({ deckId: item.deckId, cardId: item.cardId });
            try {
              const restored = await act(back.action, back.args, undefined, { rethrow: true });
              if (restored === undefined) { toast.info(ui('上一个操作还没结束，等它完成后再点一次。')); return; }
              toast.dismiss();
              pageCacheRef.current.clear();
              await load(pageRef.current, { quiet: true, force: true });
              toast.info(ui('已恢复这道题。'));
            } catch (failure) { toast.error(failure); }
          } } });
        return;
      }
      const done = options.consent
        ? await act(action, args, undefined, { rethrow: true })
        : await call(action, args);
      if (options.consent && done === undefined) {
        toast.info(ui('上一个操作还没结束，等它完成后再点一次。'));
        return;
      }
      if (done?.status) setCoachLive(done.status);
      const note = rescueNote(kind, done);
      const openModel = onOpenSettings || (openSettings ? () => openSettings('settings-model') : undefined);
      const needsModel = !done?.scheduled?.length && done?.status?.enabled === false && openModel;
      toast.show({
        tone: note.tone,
        message: note.text,
        ...(needsModel ? { action: { label: ui('打开模型设置'), iconEnd: 'arrow-right', onClick: openModel } } : {}),
      });
    } catch (failure) { toast.error(failure); }
    finally { rescuing.current = false; }
  }, [act, call, load, onOpenSettings, openSettings, toast]);
  const asked = useRef(new Set());
  const loadDetail = useCallback((ref) => {
    if (asked.current.has(ref.cardId)) return;
    asked.current.add(ref.cardId);
    const cacheKey = `${signature.current}\0${view}\0${ref.deckId}\0${ref.cardId}`;
    const loader = detailLoaderRef.current.loader;
    const cached = loader.getCached(cacheKey);
    if (cached !== undefined) {
      setDetails((known) => ({ ...known, [ref.cardId]: cached }));
      return;
    }
    setDetails((known) => ({ ...known, [ref.cardId]: "loading" }));
    // A history row opens on the answer that was wrong, so the detail is asked in the same view as the list.
    loader.load(cacheKey, { ...ref, ...(view !== "weak" ? { view } : {}) })
      .then((detail) => setDetails((now) => ({ ...now, [ref.cardId]: detail })))
      .catch((e) => {
        asked.current.delete(ref.cardId);
        setDetails((now) => ({ ...now, [ref.cardId]: { error: e.message || true } }));
      });
  }, [view]);

  const reloadPage = useCallback((requestedPage = 0) => load(requestedPage, { force: true }), [load]);

  return (
    <WrongBookView data={data} course={course} onCourse={chooseCourse} showInactive={showInactive} onShowInactive={chooseInactive} items={items} counts={counts} skills={current?.skills}
      view={view} onView={setView} viewCounts={current?.viewCounts || knownViewCounts} loading={loading} err={err}
      page={page} pageSize={PAGE_SIZE} hasMore={counts.total > PAGE_SIZE} onReload={reloadPage} onPage={load}
      recs={recs?.key === key ? recs : null} recsLoading={view === "weak" && !!items?.length && recs?.key !== key} coach={coach} details={details} onLoadDetail={loadDetail}
      onPractice={onPractice} onPracticePrepared={onPracticePrepared} onGenerate={generate} onOpenSettings={onOpenSettings} onSettings={openSettings}
      onPracticeRecheck={onPracticeRecheck ? () => onPracticeRecheck(scopeArgs(course, showInactive)) : undefined}
      onLibrary={onLibrary} onCreate={onCreate} onSources={onSources} onOpenBook={onOpenBook} onRescue={rescue} onStartExperiment={startExperiment} onStartClusterExperiment={startClusterExperiment} experimentJobs={experimentJobs} onNotify={(text) => toast.info(text)} arrival={arrived ? arrival : null} openKey={`study-wrongbook-open:v1:${data?.root || ""}`} />
  );
}

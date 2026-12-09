import { ui, uiFormat } from "./i18n.js";
import React, { useContext, useEffect, useMemo, useRef, useState } from "react";
import { courseScope } from "../lib/contracts/course-scope.js";
import { Button, Icon, useToast } from "./components/index.js";
import { useStudy } from "./study-context.jsx";
import { ModelSettingsContext, useModelSettingsLabel } from "./ModelErrorNote.jsx";
import { dismissJobs, useQuickActions } from "./quick-actions.js";
import { offerDeckArchived, openRunsOn } from "./archive-entries.js";
import { isActiveJob, isDeckJob, visibleGenerationJobs } from "./job-visibility.js";
import { modelReadiness } from "./generation-status.js";
import { hostPart } from "./host-parts.js";
import focusCss from "./focus.css";
import homeCss from "./generate-home.css";
import tiersCss from "./home-tiers.css";
import mapCss from "./study-map/study-map.css";
import { useInjectCss } from "./shared.js";
import { lazyBoundary } from "./lazy-boundary.jsx";
import SetupChecklist from "./SetupChecklist.jsx";
import { EMPTY_PROGRESS } from "./study-map/map-model.js";
import { sameScope } from "./study-map/scope.js";
import { useDeckTree } from "./study-map/useDeckTree.js";
import { useCourseFolders } from "./study-map/useCourseFolders.js";
import { useCourseMastery } from "./study-map/useCourseMastery.js";
import { buildHomePlan, hasOwnDeck } from "./study-map/home-plan.js";
import { openReaderForPages } from "./document-preview/practice/open-reader-pages.js";
import DeskIntro from "./study-map/DeskIntro.jsx";
import TodayCard from "./study-map/TodayCard.jsx";
import RereadLine from "./study-map/RereadLine.jsx";
import CourseHeading from "./study-map/CourseHeading.jsx";
import OutlineEntry from "./study-map/OutlineEntry.jsx";
import { HomeDailyProgress } from "./DailyPlan.jsx";
import { nextCardView } from "./study-map/next-card-view.js";
import { nextStep, nextStepFacts } from "./study-map/next-step.js";
import { useNextCardDismissal } from "./study-map/next-dismiss.js";

import CatalogHeading from "./study-map/CatalogHeading.jsx";
import CatalogToolbar from "./study-map/CatalogToolbar.jsx";
import TopicGroupReminder from "./study-map/TopicGroupReminder.jsx";
import BookBackupHint from "./study-map/BookBackupHint.jsx";
import MergeSuggestions, { useMergeSuggestions } from "./study-map/MergeSuggestions.jsx";
import DeckTree from "./study-map/DeckTree.jsx";
import NotebookDirectory from "./study-map/NotebookDirectory.jsx";
import SelectionBar from "./study-map/SelectionBar.jsx";
import { JOB_TYPES } from '../lib/contracts/job-contract.js';
import { useFirstRunLine } from "./first-run/use-first-run-line.js";
import { AppContext } from "./app/app-context.js";
import LazyDeskPlayStrip from "./desk-play/LazyDeskPlayStrip.jsx";
import { liteShows, liteShowsNext } from "./lite-view.js";
import { setInterfaceMode, useInterfaceMode } from "./use-lite-view.js";
import LiteViewLine from "./study-map/LiteViewLine.jsx";

const loadHomePanels = () => import("./study-map/LazyHomePanels.jsx");
const HomeActivity = lazyBoundary(loadHomePanels, { pick: (mod) => mod.HomeActivity, loading: null });
const HomeDrafts = lazyBoundary(loadHomePanels, { pick: (mod) => mod.HomeDrafts, loading: null });
const FirstRunLine = lazyBoundary(loadHomePanels, { pick: (mod) => mod.FirstRunLineWithDeck, loading: null });
const CourseCompanionsBar = lazyBoundary(loadHomePanels, { pick: (mod) => mod.CourseCompanionsBar, loading: null });

export const preloadHomePanels = () => Promise.all([
  HomeActivity.preload(),
  HomeDrafts.preload(),
  FirstRunLine.preload(),
  CourseCompanionsBar.preload(),
]);

/* The library home: the day's one card, the course heading, generation
   progress and drafts, and the catalogue of decks by course. Each part lives in
   ui/study-map; this component wires the data to them and owns the few
   switches (search, archived, other and parked courses).
   The services (call, act, busy, host) come from useStudy(); what is left to pass is the
   library snapshot and the verbs only the app can do:
     actions        { start, confirmStart (asks before a row's ▶ starts), resume, manage, removeDeck, openDraft, topUpDraft, retryGeneration, addSource, createManual,
                      importLibrary, generateFromSources, startCourseFlow, onCoachPractice, onWeakPoints, onShowGraph,
                      onCourseSettings, onShowOutline } (see ui/app/page-views.jsx)
     setupHandlers  the 课程准备 checklist's handlers (createSetupHandlers)
     notebooks      the cross-workspace notebook directory (useNotebooks: notebooks, notebookError, publish, unpublish, open,
                    loadNotebooks, search)
     reveal / onRevealed   scroll the progress card into view after a generation starts
     firstRun       until the learner's first own deck is published, the first-run line (ui/first-run): { form: 'page' | 'compact', on, plan } where `on` adds the
                    line's own verbs to the ones taken from `actions` (see FirstRunLine). 'page' is the whole home (the line, with the runs of its third step);
                    'compact' puts the line's card in the today slot; `plan` is the third step's summary and estimate (useFirstDeck). Left out, the line is the
                    compact card.
     daily          the home's today plan (ui/DailyPlan.jsx), as the page composes it: { plan (useDailyPlan), showProposal, modelReady, openModelSettings, onBoard }.
                    Left out, the desk shows no daily card; the page builds it (ui/app/page-views.jsx) because the tour step and the settings entry decide it. */
export default function StudyMap({ data, actions = {}, setupHandlers, notebooks, reveal, onRevealed, firstRun, daily, children }) {
  const { call, act, host, openModal } = useStudy();
  const app = useContext(AppContext) || {};
  const publishDraft = app.drafts?.publishAndPractice;
  const refreshLibrary = app.core?.refresh;
  const toast = useToast();
  const quick = useQuickActions();
  // 界面模式 (ui/lite-view.js): which blocks of this page are left out in 简洁 and 极简. Nothing else changes: the same data, the same verbs.
  const mode = useInterfaceMode(), lite = mode !== "full", shows = (part) => liteShows(mode, part);
  const [fullAgain, setFullAgain] = useState(false);
  const openModelSettings = useContext(ModelSettingsContext) || undefined;
  const { start, confirmStart, resume, manage, removeDeck, openDraft, topUpDraft, retryGeneration, addSource, createManual, importLibrary,
    generateFromSources, onCoachPractice, onWeakPoints, onOpenExamBook, onShowGraph, onOpenMasteryMap, onCourseSettings, onGenerateFocus, onShowOutline } = actions;
  const endRun = (runId) => act("review.end", { runId });
  const restoreDeck = (id) => act("deck.archive", { id, archived: false }, () => toast.success(ui("题组已恢复。")));
  /* 归档 from the deck row's ⋯ menu: the same call, the same notice (撤销, then 永久删除…) as the Manage page's button (ui/archive-entries.js).
     The row leaves the list, so the keyboard focus after 撤销 is the row's menu again and after the dialog is closed it is that row or, when the
     row stays away, the 已归档 switch. */
  const archiveDeck = async (deck) => {
    const done = await act("deck.archive", { id: deck.id, archived: true });
    if (!done) return;
    const row = `[data-deck-id="${CSS.escape(deck.id)}"] .map-menu-wrap button`;
    offerDeckArchived({ toast, deck, done, runs,
      // A plain call (not the single-flight act(): 撤销 stays usable while another write runs), then the library reads again.
      restore: async () => { await call("deck.archive", { id: deck.id, archived: false }); Promise.resolve(refreshLibrary?.()).catch(() => {}); return true; },
      focus: () => document.querySelector(row), onRemove: removeDeck, returnFocus: `${row}, .map-tools__archived` });
  };
  const cancelJob = (jobId) => act("job.cancel", jobId ? { jobId } : { all: true });
  const dismissJob = (jobId, alsoIds) => dismissJobs(quick, jobId, alsoIds);
  const onFocus = (next) => act("focus.set", next);

  const suggestMerges = (args) => call("deck.merge.suggest", args);
  const mergeDecks = (args) => act("deck.merge", args, (moved) => {
    if (moved?.moved) toast.success(uiFormat("已合并 {0} 道题，全部保留", [moved.moved]));
  }, { rethrow: true });
  useInjectCss(focusCss, "study-focus");
  useInjectCss(homeCss, "study-generate-home");
  useInjectCss(tiersCss, "study-home-tiers");
  useInjectCss(mapCss, "study-map");
  const pageRef = useRef(null), activityRef = useRef(null);
  // After a generation starts, land with its progress card in view (P26).
  useEffect(() => {
    if (!reveal) return;
    (activityRef.current || pageRef.current)?.scrollIntoView?.({ block: "start" });
    onRevealed?.();
  }, [reveal]); // eslint-disable-line react-hooks/exhaustive-deps
  const [search, setSearch] = useState(""),
    [showOtherCourses, setShowOtherCourses] = useState(false),
    [showParked, setShowParked] = useState(false),
    [showArchived, setShowArchived] = useState(false);
  const tree = useDeckTree(data.root, data.decks);
  const merge = useMergeSuggestions({ suggestMerges, mergeDecks, course: data.focus?.course, root: data.root });

  const query = search.trim().toLowerCase();
  const folders = useCourseFolders(data, { query, showArchived, showOtherCourses, showParked });
  const progress = data.progress || EMPTY_PROGRESS, runs = data.runs || [];
  const mastery = useCourseMastery(data, progress);
  const runFor = (scope) => runs.find((run) => run.mode === "path" && sameScope(run.scope, scope));
  // Only deck jobs belong in the home's question-generation banner; search-index builds, PDF/audio conversions, installs, outlines, etc. report on their own pages and in 任务.
  const jobs = (data.jobs || []).filter(isDeckJob);
  const activeJobs = jobs.filter((job) => isActiveJob(job) && job.type !== JOB_TYPES.DRAFT_PUBLISH);
  // Top of the home: what is still running first, then the newest finished cards.
  const shown = visibleGenerationJobs(jobs);
  const visibleJobs = [...shown.filter(isActiveJob), ...shown.filter((job) => !isActiveJob(job)).reverse()];
  const showFullHome = () => { setInterfaceMode("full"); setFullAgain(true); };
  // After 切回完整版 the blocks come back above the line the learner pressed (which is gone): the page returns to its top, and the keys stay with the app, on
  // the course switcher where there is one (the app's root focused from the keyboard would be ringed all round the window).
  useEffect(() => {
    if (!fullAgain) return;
    setFullAgain(false);
    const page = pageRef.current;
    (page?.querySelector?.('[data-tour="home-course"] button') || page?.closest?.(".study-app"))?.focus?.({ preventScroll: true });
    page?.scrollIntoView?.({ block: "start" });
  }, [fullAgain]);
  const revealActivity = () => (activityRef.current || pageRef.current)?.scrollIntoView?.({ block: "start", behavior: "smooth" });
  const revealDrafts = () => {
    const el = pageRef.current?.querySelector?.("details.home-drafts");
    if (el) { el.open = true; el.scrollIntoView?.({ block: "start", behavior: "smooth" }); el.querySelector?.(".draft-open")?.focus?.(); }
  };
  const today = data.today || { due: 0, weak: 0, new: 0, size: 0 };
  const home = buildHomePlan({ data, today, runs, runFor, activeJobs, inFocus: folders.inFocus, revealActivity, revealDrafts, guidedSession: app.lib?.guidedSession, host,
    actions: { start, resume, openDraft, addSource, importLibrary, generateFromSources, onCoachPractice, onWeakPoints, onCourseSettings,
      onPickPages: (sourceIds) => openReaderForPages({ sources: data.sources, sourceIds, openModal }) } });
  const drafts = data.drafts || [];
  const showNotebooks = data.decks.length > 0 || (notebooks?.notebooks?.notebooks || []).some((notebook) => !notebook.current);
  const selectedRun = tree.scope.length ? runFor(tree.scope) : null;
  // One way to the graph on the home (#1695): 掌握图谱 under the desk's mastery while it is drawn (its tabs reach 知识结构), else the 学习目录 heading's 查看图谱.
  const deskGraph = shows("home.course-extras") && !!mastery.primary && !!onOpenMasteryMap;
  const openVoicePack = typeof openModal === "function" ? (opts) => openModal({ type: "voicePack", ...opts }) : undefined;
  const deckActions = { start, confirmStart, resume, manage, restoreDeck, removeDeck, archiveDeck, openVoicePack, runsOn: (deckId) => data.decks.find((deck) => deck.id === deckId)?.openRuns ?? openRunsOn(runs, deckId) };
  const line = useFirstRunLine(data);
  /* The one 下一步 card (ui/study-map/next-step.js): worked out from the snapshot alone. Before a first deck of the learner's own its three states are the first-run line
     (drawn below, as the whole first screen or as the compact card), so this draws only the states after it; 「今天先不」 hides it for the local day. */
  const settingsLabel = useModelSettingsLabel(), [nextDismissed, dismissNext] = useNextCardDismissal(data.root);
  const resumeOpen = home.plan.kind === "resume", canWrong = !!onWeakPoints, canExam = !!onOpenExamBook;
  const nextFacts = useMemo(() => nextStepFacts(data, { line, resumeOpen, canWrong, canExam }), [data, line.show, line.step, resumeOpen, canWrong, canExam]); // eslint-disable-line react-hooks/exhaustive-deps
  const next = nextStep(nextFacts);
  const ownDeck = hasOwnDeck(data);
  const nextView = !line.show && next.surface === "card" && (ownDeck || next.id === "draft")
    ? nextCardView(next.id, nextFacts, { plan: home.plan, today: home.todayAction, openDraft, viewDrafts: revealDrafts, generate: generateFromSources, wrong: onWeakPoints, exam: onOpenExamBook, modelSettings: openModelSettings, settingsLabel })
    : null;
  const guidance = nextView && liteShowsNext(mode, nextView.id) && !nextDismissed ? nextView : null;
  const dailyOn = daily?.showProposal && !line.show && !resumeOpen && !nextDismissed;
  // Hold the paper slot while the day first loads, so a saved proposal does not change a visible Start button under the pointer.
  const dailyLoading = !!dailyOn && !daily.plan.state && !daily.plan.error;
  const proposed = dailyOn ? daily.plan.state?.proposal : null;
  const proposal = proposed?.items.length ? proposed : null;
  const alternateAction = (proposal || (guidance?.action && guidance.action.label !== home.plan.action?.label)) && !home.plan.action?.disabled
    ? home.plan.action : undefined;
  const shownDraftIds = new Set(visibleJobs.map((job) => job.draftId).filter(Boolean));
  const autoOpenDrafts = !activeJobs.length && nextFacts.drafts.draftIds.some((id) => !shownDraftIds.has(id)) && (next.id === "draft" || !ownDeck || !today.size || !!today.ahead);
  // 出第一组题 runs the request itself (firstRun.on.generate, the app's); without it the step offers only 改题型和题数, which opens 创建题组 with the materials ticked.
  const practiseSample = start && ((deckId) => start({ mode: "path", scope: [{ deckId }] }));
  const lineOn = { importFirst: addSource, tune: generateFromSources, openDraft, publish: publishDraft, practiseSample, ...firstRun?.on };
  // What the host puts first on the home, on the first-run page and on the normal one alike (ui/host-parts.js HomeLead); the DSH plugin registers none.
  const lead = hostPart("HomeLead") && React.createElement(hostPart("HomeLead"), { data });
  if (line.show && firstRun?.form === "page") {
    // The first screen is the line alone: its third step carries the runs of the first deck (their cards are not drawn anywhere else on it), running first;
    // the line chose them, so a run that stands over its draft is carried even when newer finished jobs push it out of the home's recent cards.
    const carried = new Set(line.steps[2].jobIds), deckJobs = [...jobs.filter((job) => carried.has(job.id) && isActiveJob(job)), ...jobs.filter((job) => carried.has(job.id) && !isActiveJob(job))];
    // Its own element (key): the home that replaces it (a tour, 以后再说, the first publish) is new content, not this page moved down under a banner.
    return (
      <section key="first-run" className="page library-page map-page first-run-page" ref={pageRef}>
        {lead}
        {children}
        <FirstRunLine line={line} form="page" data={data} sample={data.sample} sampleBusy={firstRun?.sampleBusy} on={lineOn} plan={firstRun?.plan} deckProps={firstRun?.deckProps}
          jobs={deckJobs.length ? <HomeActivity sectionRef={activityRef} jobs={deckJobs} drafts={drafts} data={data} modelReady={modelReadiness(data).ready} draftLink
            start={start} manage={manage} openDraft={openDraft} openAgent={host.openAgent} cancelJob={cancelJob} dismissJob={dismissJob}
            retryGeneration={retryGeneration} openModelSettings={openModelSettings} topUpDraft={topUpDraft} /> : null} />
      </section>
    );
  }
  return (
    <section className="page library-page map-page" ref={pageRef}>
      {lead}
      <div className="desk" data-tour="home-hero">
        <CourseHeading data={data} headline={home.headline} onFocus={onFocus} onCourseSettings={onCourseSettings}
          aside={shows("home.course-extras") && home.route?.chapters?.length && onShowOutline ? <OutlineEntry onShowOutline={onShowOutline} /> : undefined} />
        {line.show
          ? <div className="today-stack" data-depth={0} data-tour="home-today"><FirstRunLine line={line} form="compact" data={data} todayLabel={home.todayLabel} on={lineOn} plan={firstRun?.plan} deckProps={firstRun?.deckProps} /></div>
          : <TodayCard plan={home.plan} todayLabel={home.todayLabel} guidance={guidance} onDismiss={dismissNext} daily={daily} loading={dailyLoading} proposal={proposal} />}
        <DeskIntro data={data} home={home} mastery={mastery} start={start} resume={resume} endRun={endRun} alternateAction={alternateAction}
          onCourseSettings={onCourseSettings} onGenerateFocus={onGenerateFocus} onOpenMasteryMap={onOpenMasteryMap} lite={lite}
          reread={line.show ? null : <RereadLine data={data} />} />
      </div>
      {daily && <HomeDailyProgress plan={daily.plan} onBoard={daily.onBoard} />}
      {children}
      {visibleJobs.length > 0 && <HomeActivity sectionRef={activityRef} jobs={visibleJobs} drafts={drafts} data={data} modelReady={modelReadiness(data).ready}
        start={start} manage={manage} openDraft={openDraft} openAgent={host.openAgent} cancelJob={cancelJob} dismissJob={dismissJob}
        retryGeneration={retryGeneration} openModelSettings={openModelSettings} topUpDraft={topUpDraft} />}
      {shows("home.setup") && hasOwnDeck(data) && <SetupChecklist key={`${data.root}:${data.focus?.course ?? ""}`} data={data} on={setupHandlers} />}
      {shows("home.desk-play") && <LazyDeskPlayStrip key={data.root} data={data} onPracticeDeck={(deckId) => start?.({ mode: "path", scope: [{ deckId }] })} />}
      {/* 待发布 sits under the day's work; it opens on its own when unpublished drafts wait and today's round is empty or finished. */}
      {drafts.length > 0 && <HomeDrafts drafts={drafts} data={data} modelReady={modelReadiness(data).ready} openDraft={openDraft} topUpDraft={topUpDraft} defaultOpen={autoOpenDrafts} />}
      {(() => {
        const target = data.focus?.course;
        if (!target) return null;
        const courses = data.courses || [];
        const within = courseScope(target, courses.map((c) => c?.name).filter(Boolean));
        return courses.some((c) => c?.companions?.length > 0 && (within(c.name) || (c.aliases || []).some(within)))
          ? <CourseCompanionsBar course={target} data={data} />
          : null;
      })()}
      <CatalogHeading count={data.decks.filter((deck) => !!deck.archived === showArchived).length} showArchived={showArchived} hasDecks={data.decks.length > 0}
        hasSources={data.sources.length > 0} course={data.focus?.course} merge={merge} slain={data.decks.find((deck) => deck.systemKind === "slain")}
        addSource={addSource} createManual={createManual} importLibrary={importLibrary} manage={manage} onShowGraph={!deskGraph ? onShowGraph : undefined}
        maps={shows("home.catalog-maps")} />
      {shows("home.topic-groups") && <TopicGroupReminder grouping={data.topicGrouping} root={data.root} />}
      <BookBackupHint key={`book-backup:${data.root}`} needed={data.needsBookBackup} root={data.root} />
      <MergeSuggestions merge={merge} />
      {data.decks.length > 0 && <CatalogToolbar search={search} onSearch={setSearch} showArchived={showArchived}
        onToggleArchived={() => { setShowArchived((value) => !value); tree.clearSelection(); }} />}
      {showArchived && <p className="muted archive-explanation">{ui('已归档题组不参与学习。恢复后可继续学习；永久删除会保留原始资料和作答记录。')}</p>}
      {folders.visible.length ? (
        <DeckTree data={data} folders={folders.shownFolders} tree={tree} query={query} showArchived={showArchived} singleCourse={folders.singleCourse}
          inFocus={folders.inFocus} parkedByName={folders.parkedByName} progress={progress} runFor={runFor} actions={deckActions} />
      ) : data.decks.length ? (
        <p className="muted map-empty">{ui("没有符合条件的题组。")}</p>
      ) : (
        // The desk above already says what to do first; the catalogue only explains itself.
        <p className="muted map-empty">{ui("发布第一组题后，这里会按课程列出题组和掌握度。")}</p>
      )}
      {folders.otherCourseCount > 0 && <Button variant="quiet" size="sm" className="show-other-courses" onClick={() => setShowOtherCourses(true)}>{uiFormat("查看其他课程 · {0}", [folders.otherCourseCount])}</Button>}
      {folders.parkedFolders.length > 0 && !query && <Button variant="quiet" size="sm" className="show-other-courses parked-toggle" aria-expanded={showParked}
        icon={<Icon name="caret" size={14} className="sh-caret" />}
        onClick={() => setShowParked((value) => !value)}>{uiFormat("未激活的课程 ({0})", [folders.parkedFolders.length])}</Button>}
      {/* Cross-workspace notebooks are for people with decks, or with notebooks elsewhere (P12). */}
      {showNotebooks && <NotebookDirectory key={lite ? "lite" : "full"} folded={!shows("home.notebooks-open")} notebooks={notebooks?.notebooks} error={notebooks?.notebookError} onPublish={notebooks?.publish}
        onUnpublish={notebooks?.unpublish} onOpen={notebooks?.open} refresh={notebooks?.loadNotebooks} onSearch={notebooks?.search} />}
      {/* The one line that says the page is shorter than it can be, with the way back (never during a tour: that is the full view). */}
      {lite && <LiteViewLine mode={mode} onFull={showFullHome} />}
      <SelectionBar scope={tree.scope} run={selectedRun} onClear={tree.clearSelection} onShowGraph={onShowGraph} onStart={start} onResume={resume}
        onOpenVoicePack={openVoicePack ? (scope) => openVoicePack({ scope }) : undefined} />
    </section>
  );
}

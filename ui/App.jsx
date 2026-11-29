/* StudyHub for DeepSeek Harness (DSH): the workbench page.
   Contributed by ericwang1358 (https://github.com/EricWang1358).
   App composes: its hooks (ui/app/use-*.js, ui/review/useReviewSession.js) own the state and the verbs, the shell parts
   (ui/app/App*.jsx) draw the sidebar, top bar and dialogs, and ui/app/page-views.jsx maps each page of ui/pages.js to its component. */
import React, { useMemo, useRef } from 'react';
import { Board, LiveClass } from './workspace-views.jsx';
import { pageAvailable } from './capabilities.js';
import { ui, uiFormat, useUiLanguage } from './i18n.js';
import { abandonUndoable } from './undoable.js';
import Tour from './tour/Tour.jsx';
import { boardSyncsOnPage, useBoard } from './board/use-board.js';
import DailyPlan from './DailyPlan.jsx';
import ShortcutHelp from './ShortcutHelp.jsx';
import ActionFeedback, { useNotice, reviewNoticeScope } from './ActionFeedback.jsx';
import { useDailyPlan } from './daily-plan.js';
import { dueSummary, isMemoCard } from '../lib/board-model.js';
import { appearanceStyle } from './appearance-prefs.js';
import { scienceVars } from './science-settings.js';
import { SciencePreferencesContext } from './SciencePreferences.jsx';
import { CourseActiveProvider } from './CourseActive.jsx';
import { QuickActionsContext } from './quick-actions.js';
import { ToastContext } from './components/Feedback.jsx';
import { LoadingState } from './components/Loading.jsx';
import { StudyBusyProvider } from './study-context.jsx';
import { ModelSettingsContext } from './ModelErrorNote.jsx';
import { useInjectCss } from './shared.js';
import sideGroupsCss from './side-groups.css';
import quickCss from './quick-actions.css';
import coachCss from './coach.css';
import libraryChipCss from './library-location.css';
import localeCss from './language.css';
import { AppContext, AppStoreContext, useAppStore } from './app/app-context.js';
import { practiseRound } from './app/practise-round.js';
import { useAppShell } from './app/use-app-shell.js';
import { useAppCore } from './app/use-app-core.js';
import { libraryRootOf } from './app/library-root.js';
import { useLibraryReset, useLibraryState } from './app/library-state.js';
import { useNavigation } from './app/use-navigation.js';
import { useSessionPerformance } from './use-session-performance.js';
import { useLearningNavigation } from './app/use-learning-navigation.js';
import { useIntents } from './app/use-intents.js';
import { useDrafts } from './app/use-drafts.js';
import { useInbox } from './app/use-inbox.js';
import { useNotebooks } from './app/use-notebooks.js';
import { useSettingsEntry } from './app/use-settings-entry.js';
import { useSourceImport } from './app/use-source-import.js';
import { useSelectionNotices } from './app/use-selection-notices.js';
import { useHostLinks } from './app/use-host-links.js';
import HandOffSheet from './hand-off/HandOffSheet.jsx';
import { useTour } from './app/use-tour.js';
import { useFinder } from './finder/use-finder.js';
import FinderSheet from './finder/lazy-sheet.jsx';
import { freshGeneration, useLibraryConnection } from './app/use-library-connection.js';
import { useWarmEntry, useWarmSync } from './app/use-warm-session.js';
import { useReviewSession } from './review/useReviewSession.js';
import { shellTitleOf, useTabTitle } from './app/shell-title.js';
import { isActiveJob } from './job-visibility.js';
import AppSidebar from './app/AppSidebar.jsx';
import { UpdateWatch } from './UpdateCenter.jsx';
import AppTopbar from './app/AppTopbar.jsx';
import AppModalHost, { readerOpen } from './app/AppModalHost.jsx';
import { ContextReturn, IngestBanner, PracticeEndedNotice, StorageIssuesBanner } from './app/AppBanners.jsx';
import { DisabledPage, PageView, StartPage } from './app/page-views.jsx';
import { useInitialLanding } from './app/use-initial-landing.js';
import { refuseLeavingPress } from './app/leave-guard.js';
import { keepBook } from './book/model.js';
import { writeText } from './storage.js';
import { installInterFace } from './fonts/inter-face.js';

export { LibraryChip, libraryFolderName } from './app/AppTopbar.jsx';

/* The bundled Inter for digits and Latin letters (ui/fonts/inter-face.js): fetched as its own chunk when StudyHub opens, injected once. */
installInterFace();

const LANG_ATTR = { en: 'en', zh: 'zh-CN' };

/** One empty host for previews and tests, so the services and model-settings contexts keep a stable value across renders. */
const NO_HOST = Object.freeze({});
export default function App({ call: transportCall, host = NO_HOST }) {
  const language = useUiLanguage();
  useInjectCss(localeCss, 'study-language');
  useInjectCss(sideGroupsCss, 'study-side-groups');
  useInjectCss(coachCss, 'study-coach');
  useInjectCss(libraryChipCss, 'study-library-location');
  useInjectCss(quickCss, 'study-quick-actions');
  const shell = useAppShell();
  const warmEntry = useWarmEntry(host, language);
  const core = useAppCore(transportCall, host, warmEntry.warm);
  const [lib, set] = useLibraryState(warmEntry.initialLib);
  const handle = { state: lib, set };
  const late = useRef({});
  const nav = useNavigation({ core, lib: handle, motion: shell.motion, rootRef: shell.rootRef, initialPage: warmEntry.initialPage });
  useSessionPerformance(nav.page); // here, not in PageView: the board and the start page are drawn beside it, and the observer stays for the whole session
  const session = useReviewSession({ core, nav, modalOpen: !!(lib.modal || lib.startConfirm), host, rootRef: shell.rootRef, late });
  const resetLibraryState = useLibraryReset({ core, libApi: set, nav, session, defaultGen: () => freshGeneration(core.refs.dataRef.current?.settings),
    abandonPending: abandonUndoable, unsentText: (count) => uiFormat('学习库已更换：刚才的 {0} 项删除没有执行，它们还在原来的学习库里。', [count]),
    onReset: warmEntry.clear });
  const connection = useLibraryConnection({ core, libApi: set, resetLibraryState, session, nav, host, language, warm: warmEntry.warm });
  const { data } = connection;
  const [notice, setNotice] = useNotice(reviewNoticeScope(connection.binding.root, nav.page, session.run));
  core.refs.noticeRef.current = setNotice;
  const learn = useLearningNavigation({ core, lib: handle, nav, session, rootRef: shell.rootRef });
  const intents = useIntents({ core, lib: handle, nav, session, learn });
  late.current.resume = intents.resumeOrStart;
  const drafts = useDrafts({ core, lib: handle, nav, data, session });
  const inbox = useInbox({ core, lib: handle, nav, session, learn, data });
  const settingsEntry = useSettingsEntry({ nav, host });
  const notebooks = useNotebooks({ core, lib: handle, nav, host, root: connection.binding.root });
  const sources = useSourceImport({ core, lib: handle, nav, drafts, intents, data });
  const tour = useTour({ core, lib: handle, nav, session, drafts, intents, data, rootRef: shell.rootRef, canChat: host.capabilities?.chat !== false });
  const finder = useFinder({ nav, settingsEntry, core, tour, rootRef: shell.rootRef, learn });
  const selectionNotices = useSelectionNotices({ core, learn, data });
  const { courseActive } = useHostLinks({ host, core, nav, session, learn, lib: handle, rootRef: shell.rootRef, data, loading: connection.loading });
  const boardState = useBoard(core.call, boardSyncsOnPage(nav.page), {
    initialBoard: warmEntry.warm?.board ?? null,
    onBoard: (next) => warmEntry.saveBoard(libraryRootOf(core.refs), next),
  });
  useInitialLanding({ loading: connection.loading, data, boardState, nav, setBoardView: set.setBoardView, navigationCount: () => core.refs.navigation.current, restoredPage: warmEntry.restoredPage });
  const liveReady = useWarmSync({ host, placement: warmEntry.placement, loading: connection.loading, root: connection.binding.root, board: boardState.board, page: nav.page, boardView: lib.boardView });
  // Cards due today or overdue light the badge, so a deadline shows from any page.
  const board = useMemo(() => ({
    state: boardState,
    count: boardState.board?.columns.reduce((total, column) => total + (column.done ? 0 : column.cardIds.filter((id) => !isMemoCard(boardState.board.cards?.[id])).length), 0),
    due: boardState.board ? dueSummary(boardState.board) : { overdue: 0, today: 0 },
  }), [boardState]);
  const dailyPlan = useDailyPlan({ call: core.call, root: data && pageAvailable(data, 'review') ? data.root : null, navigation: () => core.refs.navigation.current,
    progressKey: session.run ? `${session.run.id}:${session.run.answered}:${session.run.complete}` : '',
    visible: ['library', 'board', 'review', 'workflows'].includes(nav.page) || readerOpen(lib.modal),
    initialSnapshot: warmEntry.warm?.dailyPlan ?? null,
    onSnapshot: (next) => warmEntry.saveDailyPlan(data?.root || connection.binding.root, next),
    onLaunch: async (result) => { if (result.run) session.enterRun(result.run); else if (result.studyRef) await learn.openBoardReference(result.studyRef); },
    onChanged: () => boardState.refresh({ force: true }) });

  const study = useMemo(() => ({ call: core.call, act: core.act, busy: false, notify: core.notify, askInChat: core.askInChat, host,
    openSettings: settingsEntry.openSettings, navigate: nav.navigate, openModal: set.setModal }),
  [core.call, core.act, core.notify, core.askInChat, host, settingsEntry.openSettings, nav.navigate, set.setModal]);
  const canChat = host.capabilities?.chat ?? !!host.askInChat;
  const app = useMemo(() => ({ language, host, data, canChat, connection, core, shell, nav, lib, set, session, learn, intents, drafts,
    notebooks, inbox, sources, tour, finder, settingsEntry, dailyPlan, board, selectionNotices, resetLibraryState }),
  [language, host, data, canChat, connection, core, shell, nav, lib, set, session, learn, intents, drafts,
    notebooks, inbox, sources, tour, finder, settingsEntry, dailyPlan, board, selectionNotices, resetLibraryState]);
  const appStore = useAppStore(app);

  const runningJobs = Array.isArray(data?.jobs) ? data.jobs.filter(isActiveJob).length : 0;
  const activePageTitle = shellTitleOf(nav.page, { run: session.run, decks: data?.decks });
  useTabTitle(activePageTitle ? `${activePageTitle} · StudyHub` : 'StudyHub', { runningJobs });

  if (connection.loading) return <div className="study-app"><LoadingState className="app-loading" label={connection.connecting || ui('正在打开学习工作区…')} /></div>;
  const { run } = session, page = nav.page;
  const feedback = <ActionFeedback error={core.error} notice={notice} onCloseError={() => core.setError('')} onCloseNotice={() => setNotice('')} />;
  return (
    <SciencePreferencesContext.Provider value={shell.sciencePrefs}>
      <QuickActionsContext.Provider value={core.quickApi}>
        <CourseActiveProvider value={courseActive}>
          <ToastContext.Provider value={core.toast}>
            <StudyBusyProvider store={core.busyStore} study={study}>
            <ModelSettingsContext.Provider value={settingsEntry.openModelSettings}>
              <AppStoreContext.Provider value={appStore}>
              <AppContext.Provider value={app}>
                <div className="study-app" {...shell.appearanceAttrs} style={{ ...scienceVars(shell.sciencePrefs), ...appearanceStyle(shell.appearance) }}
                  lang={LANG_ATTR[language]} ref={shell.attachRoot} data-usage-area={page} tabIndex={-1} onKeyDown={finder.onKeyDown}
                  onPointerDown={(event) => { if (!event.target.closest('button,input,textarea,select,a')) shell.rootRef.current?.focus(); }}>
                  <AppSidebar />
                  <UpdateWatch />
                  <main className={nav.pageTarget ? 'is-leaving' : undefined} onClickCapture={nav.pageTarget ? refuseLeavingPress : undefined}>
                    <AppTopbar title={shellTitleOf(page, { run, decks: data?.decks })} />
                    <IngestBanner />
                    <StorageIssuesBanner />
                    <PracticeEndedNotice />
                    <ContextReturn />
                    {data && pageAvailable(data, 'live') && liveReady && <LiveClass key={connection.binding.root} data={data} visible={page === 'live'}
                      onSettings={() => nav.navigate('settings')} onSources={() => nav.navigate('sources')}
                      onGenerateSaved={pageAvailable(data, 'generate') ? async (sourceIds, course) => {
                        await core.refresh();
                        intents.goGenerate({ sourceIds, genPatch: { course }, remember: true });
                      } : undefined}
                      onWarmup={pageAvailable(data, 'review') ? (course) => practiseRound(app, undefined, { extra: { course, classWarmup: true } }) : undefined}
                      onQueued={() => { void core.refresh().catch((failure) => core.setError(failure.message)); }} />}
                    {page === 'board' ? (
                      <Board state={boardState} library={data} view={lib.boardView} onViewChange={set.setBoardView}
                        onOrigin={host.openWorkspaceNotebook} studyRef={lib.boardStudyRef}
                        composeOnArrive={lib.boardCompose} onComposeOpened={() => set.setBoardCompose(false)}
                        dailyTaskIds={dailyPlan.state?.tasks?.map((task) => task.id)}
                        dailyBudgetMinutes={dailyPlan.state?.budgetMinutes}
                        onBoardChanged={() => dailyPlan.refresh?.()}
                        onPracticeScope={data && pageAvailable(data, 'review') ? (scope) => practiseRound(app, scope) : undefined}
                        onOpenPlan={data && (pageAvailable(data, 'book') || pageAvailable(data, 'outline')) ? async (courseName) => {
                          const targetCourse = courseName ?? data.focus?.course ?? null;
                          const switched = targetCourse !== null && targetCourse !== (data.focus?.course ?? null);
                          if (switched && !await core.act('focus.set', { course: targetCourse })) return;
                          const hasBook = targetCourse !== null && Array.isArray(data.bookCourses) && data.bookCourses.includes(targetCourse);
                          if (hasBook && pageAvailable(data, 'book')) {
                            writeText(`study-book-plan:${data.root}:${targetCourse}`, 'open');
                            keepBook(data.root, targetCourse, { switched });
                            nav.navigate('book');
                            return;
                          }
                          if (pageAvailable(data, 'outline')) nav.navigate('outline');
                        } : undefined}
                        dailyPlan={data && pageAvailable(data, 'review') ? <DailyPlan key={`${data.root}:${dailyPlan.date}`} plan={dailyPlan}
                          modelReady={data.model?.ready !== false} openModelSettings={settingsEntry.openModelSettings} autoPropose={!tour.tourStep} /> : null}
                        onClearStudyRef={() => set.setBoardStudyRef(null)} onStudyRef={learn.openBoardReference} />
                    ) : !data ? <StartPage />
                      : !pageAvailable(data, page) ? <DisabledPage page={page} />
                        : <PageView page={page} feedback={feedback} />}
                    {/* Page toasts stick to the bottom of the view: the top-right is where every PageHeader keeps its actions. */}
                    {!(page === 'review' && run && !run.complete) && feedback}
                  </main>
                  {session.shortcutHelp && <ShortcutHelp page={page} onClose={session.actions.closeShortcutHelp} />}
                  {tour.tourStep && data && (
                    <Tour steps={tour.tourSteps} stepId={tour.tourStep} rootRef={shell.rootRef} model={tour.modelState} sampleLoaded={!data.sample || !!data.sample.loaded}
                      busy={tour.sampleBusy} onEnter={tour.enterTourStep} onMove={tour.moveTour} onJump={tour.fullTour ? tour.jumpTour : undefined} onClose={tour.closeTour} onFinish={tour.finishTour}
                      onLoadSample={data.sample ? tour.loadSampleInTour : undefined} onBrowse={() => tour.moveTour(1)}
                      onImport={() => tour.endTour({ then: tour.openFirstImport })} onFullTour={tour.fullTour ? undefined : tour.startFullTour}
                      onRemoveSample={data.sample?.loaded ? () => tour.endTour({ then: () => tour.setRemovingSample(true) }) : undefined} />
                  )}
                  {finder.open && <FinderSheet data={data} onGo={finder.go} onClose={finder.closeFinder} onTour={finder.startTour} />}
                  <AppModalHost />
                  {core.handOffSheet && <HandOffSheet key={core.handOffSheet.text} sheet={core.handOffSheet} onClose={core.closeHandOffSheet} />}
                </div>
              </AppContext.Provider>
              </AppStoreContext.Provider>
            </ModelSettingsContext.Provider>
            </StudyBusyProvider>
          </ToastContext.Provider>
        </CourseActiveProvider>
      </QuickActionsContext.Provider>
    </SciencePreferencesContext.Provider>
  );
}

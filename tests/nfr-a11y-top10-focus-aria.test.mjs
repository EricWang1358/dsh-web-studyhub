import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, parseCss } from '../scripts/qa/guardrail-baseline.mjs';
import { click, loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

const noop = () => {};

const baseServices = {
  call: async () => ({}),
  act: async () => undefined,
  busy: false,
  notify: noop,
  askInChat: noop,
  host: {},
  openSettings: noop,
  navigate: noop,
  openModal: noop,
  refresh: noop,
};

function hasClass(node, cls) {
  return typeof node?.props?.className === 'string'
    && node.props.className.split(/\s+/).includes(cls);
}

test('1. AppSidebar docked <aside> exposes localized accessible landmark label in ZH and EN', async () => {
  const ui = await loadInteractiveUi(`
    export { default as AppSidebar } from './ui/app/AppSidebar.jsx';
    export { AppContext } from './ui/app/app-context.js';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { ENGLISH_SOURCES, mergeCatalogues, setUiLanguage, uiCatalogue } from './ui/i18n.js';
  `);
  Object.assign(ui.exports.uiCatalogue(), ui.exports.mergeCatalogues(ui.exports.ENGLISH_SOURCES).catalogue);
  const h = ui.React.createElement;

  const appValue = {
    data: { root: 'r', decks: [], sources: [], jobs: [], assist: [], focus: {}, today: { due: 0 } },
    core: { call: baseServices.call, notify: noop, refresh: noop },
    shell: {
      navDrawer: false,
      navOpen: false,
      narrowWindow: false,
      rootRef: { current: null },
      setSidebarCollapsed: noop,
      setNavOpen: noop,
      resolvedTheme: 'light',
    },
    nav: { navPage: 'home', page: 'home', pageTarget: null, navigate: noop },
    session: { run: null, onCoachPractice: noop, actions: { openShortcutHelp: noop } },
    intents: { resumeOrStart: noop },
    board: { count: 0, due: { overdue: 0, today: 0 } },
    tour: { tourStep: null, tourResume: null, sampleBusy: false, startTour: noop },
    finder: { openFinder: noop, openGlossary: noop },
    set: { setFocusRequest: noop },
  };

  await withBrowserGlobals(async () => {
    ui.exports.setUiLanguage('zh');
    const mounted = ui.mount(() => h(
      ui.exports.StudyServicesContext.Provider,
      { value: baseServices },
      h(
        ui.exports.AppContext.Provider,
        { value: appValue },
        h(ui.exports.AppSidebar),
      ),
    ));
    try {
      const asideZh = mounted.find((n) => n.type === 'aside' && hasClass(n, 'sidebar'));
      assert.ok(asideZh, 'docked <aside class="sidebar"> renders');
      assert.equal(asideZh.props['aria-label'], '侧栏');

      ui.exports.setUiLanguage('en');
      mounted.rerender();
      const asideEn = mounted.find((n) => n.type === 'aside' && hasClass(n, 'sidebar'));
      assert.ok(asideEn, 'docked <aside class="sidebar"> renders in EN');
      assert.equal(asideEn.props['aria-label'], 'Sidebar');
    } finally {
      ui.exports.setUiLanguage('zh');
      mounted.unmount();
    }
  });
});

test('2. SkeletonCanvas sequence play/pause toggle exposes aria-pressed and flips on click', async () => {
  const ui = await loadInteractiveUi(`
    export { default as SkeletonCanvas } from './ui/SkeletonCanvas.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const h = ui.React.createElement;

  const skeleton = {
    id: 'sk-1',
    nodes: [
      { id: 'n1', term: 'Client', meaning: 'Caller', attributes: [], cards: [] },
      { id: 'n2', term: 'Server', meaning: 'Handler', attributes: [], cards: [] },
    ],
    relations: [{ from: 'n1', to: 'n2', type: 'uses', note: 'calls' }],
    sequences: [{
      title: 'Request flow',
      participants: [
        { id: 'p1', label: 'Client', node: 'n1' },
        { id: 'p2', label: 'Server', node: 'n2' },
      ],
      steps: [
        { from: 'p1', to: 'p2', kind: 'call', message: 'GET /items' },
        { from: 'p2', to: 'p1', kind: 'return', message: '200 OK' },
      ],
    }],
  };

  await withBrowserGlobals(async () => {
    ui.exports.setUiLanguage('zh');
    const mounted = ui.mount(() => h(ui.exports.SkeletonCanvas, { skeleton, onPractice: noop }));
    try {
      const findPlayBtn = () => mounted.find((n) => n.type === 'button' && hasClass(n, 'skc-tool-btn') && /播放|暂停|重播/.test(mounted.text(n)));
      const initialBtn = findPlayBtn();
      assert.ok(initialBtn, 'sequence play/pause button renders');
      assert.equal(initialBtn.props['aria-pressed'], false, 'play button starts unpressed');

      await mounted.act(() => click(initialBtn));
      const playingBtn = findPlayBtn();
      assert.equal(playingBtn.props['aria-pressed'], true, 'play button becomes aria-pressed=true while playing');

      await mounted.act(() => click(playingBtn));
      const pausedBtn = findPlayBtn();
      assert.equal(pausedBtn.props['aria-pressed'], false, 'pausing returns aria-pressed=false');
    } finally {
      mounted.unmount();
    }
  });
});

test('3. BookConfusables per-pair reveal toggle exposes aria-expanded and flips on click', async () => {
  const ui = await loadInteractiveUi(`
    export { default as BookConfusables } from './ui/book/BookConfusables.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const h = ui.React.createElement;

  const confusables = [{
    id: 'C1',
    items: ['K1', 'K2'],
    names: ['TCP', 'UDP'],
    hids: ['h1', 'h2'],
    rows: [
      { aspect: 'what', cells: ['Reliable stream', 'Connectionless datagram'] },
      { aspect: 'difference', cells: ['Ordered delivery', 'No handshake'] },
    ],
  }];

  await withBrowserGlobals(async () => {
    ui.exports.setUiLanguage('zh');
    const mounted = ui.mount(() => h(ui.exports.BookConfusables, {
      confusables,
      drill: true,
      initialMode: 'names',
      onGo: noop,
    }));
    try {
      const findPairToggle = () => {
        const pair = mounted.find((n) => n.type === 'article' && n.props['data-confusable'] === 'C1');
        assert.ok(pair, 'confusable pair article renders');
        return mounted.find((n) => n.type === 'button' && hasClass(n, 'book-conf__toggle'), pair);
      };
      const btnBefore = findPairToggle();
      assert.ok(btnBefore, 'per-pair reveal button renders');
      assert.equal(btnBefore.props['aria-expanded'], false, 'masked pair starts aria-expanded=false');

      await mounted.act(() => click(btnBefore));
      const btnRevealed = findPairToggle();
      assert.equal(btnRevealed.props['aria-expanded'], true, 'revealed pair sets aria-expanded=true');

      await mounted.act(() => click(btnRevealed));
      const btnHidden = findPairToggle();
      assert.equal(btnHidden.props['aria-expanded'], false, 're-masking sets aria-expanded=false');
    } finally {
      mounted.unmount();
    }
  });
});

test('4. CompanionViewer drawer toggle exposes aria-expanded matching drawer state', async () => {
  const ui = await loadInteractiveUi(`
    export { default as CompanionViewer } from './ui/companions/CompanionViewer.jsx';
    export { AppContext } from './ui/app/app-context.js';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const h = ui.React.createElement;

  const modal = {
    id: 'sample-geography-sea-breeze',
    preview: true,
    initialState: {
      status: 'ready',
      html: '<p>Demo slide</p>',
      companion: { id: 'sample-geography-sea-breeze', title: 'Sea Breeze', slideCount: 1 },
      lesson: { slideCount: 1, slides: [{ title: 'Intro', beat: 'hook' }] },
      bootConfig: {},
    },
  };

  await withBrowserGlobals(async () => {
    ui.exports.setUiLanguage('zh');
    const mounted = ui.mount(() => h(
      ui.exports.StudyServicesContext.Provider,
      { value: baseServices },
      h(
        ui.exports.AppContext.Provider,
        { value: { core: { refresh: noop }, shell: { resolvedTheme: 'light' }, data: { decks: [] } } },
        h(ui.exports.CompanionViewer, { modal, onClose: noop }),
      ),
    ));
    try {
      const findDrawerBtn = () => mounted.find((n) => n.type === 'button' && /查前置|收起解惑栏/.test(mounted.text(n)));
      const closedBtn = findDrawerBtn();
      assert.ok(closedBtn, 'drawer toggle button renders');
      assert.equal(closedBtn.props['aria-expanded'], false, 'drawer toggle starts aria-expanded=false');
      assert.equal(mounted.find((n) => n.type === 'aside' && hasClass(n, 'sh-comp-drawer')), null);

      await mounted.act(() => click(closedBtn));
      const openBtn = findDrawerBtn();
      assert.equal(openBtn.props['aria-expanded'], true, 'drawer toggle becomes aria-expanded=true when open');
      assert.ok(mounted.find((n) => n.type === 'aside' && hasClass(n, 'sh-comp-drawer')), 'drawer renders when expanded');

      await mounted.act(() => click(openBtn));
      const closedAgain = findDrawerBtn();
      assert.equal(closedAgain.props['aria-expanded'], false, 'drawer toggle returns to aria-expanded=false when closed');
    } finally {
      mounted.unmount();
    }
  });
});

test('5. DoubtLedger reveal and re-mask buttons expose aria-expanded in recall veil mode', async () => {
  const ui = await loadInteractiveUi(`
    export { default as DoubtLedger } from './ui/document-preview/DoubtLedger.jsx';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const h = ui.React.createElement;

  const doubts = [{
    id: 'doubt-1',
    question: 'Why does Raft need term numbers?',
    answer: 'To detect stale leaders.',
    kept: false,
  }];

  await withBrowserGlobals(async () => {
    ui.exports.setUiLanguage('zh');
    const mounted = ui.mount(() => h(
      ui.exports.StudyServicesContext.Provider,
      { value: baseServices },
      h(ui.exports.DoubtLedger, { doubts }),
    ));
    try {
      const veilBtn = mounted.find((n) => n.type === 'button' && mounted.text(n).includes('遮住答案自测'));
      assert.ok(veilBtn, 'recall veil toggle renders');
      await mounted.act(() => click(veilBtn));

      const revealBtn = mounted.find((n) => n.type === 'button' && mounted.text(n).includes('揭晓回答'));
      assert.ok(revealBtn, 'reveal button renders when answer is veiled');
      assert.equal(revealBtn.props['aria-expanded'], false, 'veiled reveal button has aria-expanded=false');

      await mounted.act(() => click(revealBtn));
      const maskAgainBtn = mounted.find((n) => n.type === 'button' && mounted.text(n).includes('重新遮住'));
      assert.ok(maskAgainBtn, 're-mask button renders when answer is revealed');
      assert.equal(maskAgainBtn.props['aria-expanded'], true, 'revealed re-mask button has aria-expanded=true');

      await mounted.act(() => click(maskAgainBtn));
      const revealAgainBtn = mounted.find((n) => n.type === 'button' && mounted.text(n).includes('揭晓回答'));
      assert.ok(revealAgainBtn, 'reveal button returns after re-masking');
      assert.equal(revealAgainBtn.props['aria-expanded'], false);
    } finally {
      mounted.unmount();
    }
  });
});

test('6. SimilarTry similar-list toggle exposes aria-expanded and updates when list opens/closes', async () => {
  const ui = await loadInteractiveUi(`
    export { default as SimilarTry } from './ui/review/SimilarTry.jsx';
    export { AppContext } from './ui/app/app-context.js';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const h = ui.React.createElement;

  const services = {
    ...baseServices,
    call: async (action) => {
      if (action === 'review.similar') {
        return { items: [{ deckId: 'd1', cardId: 'c2', prompt: 'Another quorum question', topic: 'Consensus' }] };
      }
      return {};
    },
  };
  const session = {
    run: {
      id: 'run-1',
      mode: 'path',
      deckId: 'd1',
      card: { id: 'c1', prompt: 'What is quorum?', topic: 'Consensus' },
      feedback: { correct: false },
    },
    actions: { studyPrerequisites: noop, assistCard: noop },
  };

  await withBrowserGlobals(async () => {
    ui.exports.setUiLanguage('zh');
    const mounted = ui.mount(() => h(
      ui.exports.StudyServicesContext.Provider,
      { value: services },
      h(
        ui.exports.AppContext.Provider,
        { value: { learn: null } },
        h(ui.exports.SimilarTry, { session, data: { decks: [], assist: [] }, model: { ready: false } }),
      ),
    ));
    try {
      const findListBtn = () => mounted.find((n) => n.type === 'button' && n.props['data-usage'] === 'review.similar-list');
      const closedBtn = findListBtn();
      assert.ok(closedBtn, 'similar list button renders');
      assert.equal(closedBtn.props['aria-expanded'], false, 'similar list toggle starts aria-expanded=false');

      await mounted.act(() => click(closedBtn));
      await mounted.flush(4);
      const openBtn = findListBtn();
      assert.equal(openBtn.props['aria-expanded'], true, 'similar list toggle becomes aria-expanded=true when list opens');
      assert.ok(mounted.find((n) => n.props?.['data-similar-list'] !== undefined), 'similar list region renders');

      await mounted.act(() => click(openBtn));
      const closedAgain = findListBtn();
      assert.equal(closedAgain.props['aria-expanded'], false, 'similar list toggle returns to aria-expanded=false when closed');
    } finally {
      mounted.unmount();
    }
  });
});

test('7. LazyReviewFocusPill exposes aria-haspopup="dialog" + aria-expanded before chunk load, matching loaded ReviewFocusPill', async () => {
  // Keep ./ReviewFocusPill.jsx dynamic import pending via a custom resolver plugin so we test the real fallback button.
  const holdLazyPlugin = {
    name: 'hold-review-focus-pill-chunk',
    setup(builder) {
      builder.onResolve({ filter: /^\.\/ReviewFocusPill\.jsx$/ }, () => ({ path: 'pending-pill', namespace: 'hold-pill' }));
      builder.onLoad({ filter: /.*/, namespace: 'hold-pill' }, () => ({
        contents: 'export default null;',
        loader: 'js',
      }));
    },
  };
  const lazyUi = await loadInteractiveUi(`
    export { default as LazyReviewFocusPill } from './ui/review/LazyReviewFocusPill.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `, { plugins: [holdLazyPlugin] });
  const lh = lazyUi.React.createElement;
  const boardState = { board: { timer: null, readOnly: false }, mutate: async () => ({ ok: true }) };

  await withBrowserGlobals(async () => {
    lazyUi.exports.setUiLanguage('zh');
    const mounted = lazyUi.mount(() => lh(lazyUi.exports.LazyReviewFocusPill, { boardState }));
    try {
      const findFallback = () => mounted.find((n) => n.type === 'button' && n.props['data-testid'] === 'review-focus-pill');
      const before = findFallback();
      assert.ok(before, 'LazyReviewFocusPill renders fallback trigger button');
      assert.equal(before.props['aria-haspopup'], 'dialog');
      assert.equal(before.props['aria-expanded'], false);

      await mounted.act(() => click(before));
      const after = findFallback();
      assert.equal(after.props['aria-haspopup'], 'dialog');
      assert.equal(after.props['aria-expanded'], true);
    } finally {
      mounted.unmount();
    }
  });

  // Verify loaded ReviewFocusPill already receives aria-haspopup="dialog" & aria-expanded from Popover at runtime.
  const loadedUi = await loadInteractiveUi(`
    export { default as ReviewFocusPill } from './ui/review/ReviewFocusPill.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const rh = loadedUi.React.createElement;
  await withBrowserGlobals(async () => {
    loadedUi.exports.setUiLanguage('zh');
    const mounted = loadedUi.mount(() => rh(loadedUi.exports.ReviewFocusPill, { boardState, nowMs: 1_700_000_000_000 }));
    try {
      const findTrigger = () => mounted.find((n) => n.type === 'button' && hasClass(n, 'rfp__more'));
      const closed = findTrigger();
      assert.ok(closed, 'ReviewFocusPill Popover trigger renders');
      assert.equal(closed.props['aria-haspopup'], 'dialog');
      assert.equal(closed.props['aria-expanded'], false);

      await mounted.act(() => click(closed));
      const opened = findTrigger();
      assert.equal(opened.props['aria-expanded'], true);
    } finally {
      mounted.unmount();
    }
  });
});

test('8. AnswerCard BookButton and BookQaButton expose aria-pressed and toggle on click', async () => {
  const ui = await loadInteractiveUi(`
    export { default as AnswerCardSection } from './ui/AnswerCard.jsx';
    export { default as BookQaButton, useBookQa } from './ui/book/BookQaButton.jsx';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const h = ui.React.createElement;

  const services = {
    ...baseServices,
    call: async (action) => {
      if (action === 'book.qa.list') return { courses: ['CS101'], answerCards: [], followups: [] };
      if (action === 'book.qa.add' || action === 'book.qa.remove') return { ok: true };
      return {};
    },
  };

  await withBrowserGlobals(async () => {
    ui.exports.setUiLanguage('zh');

    // 8a: AnswerCard BookButton
    const run = {
      deckId: 'd1',
      card: { id: 'c1' },
      solution: {
        answerCard: {
          title: 'Quorum Proof',
          conclusion: 'Any two quorums intersect.',
          points: [{ label: 'Step 1', body: 'R + W > N.' }],
        },
      },
    };
    const data = { decks: [{ id: 'd1', course: 'CS101' }] };
    const cardMount = ui.mount(() => h(
      ui.exports.StudyServicesContext.Provider,
      { value: services },
      h(ui.exports.AnswerCardSection, { run, data }),
    ));
    try {
      await cardMount.flush(5);
      const findBookBtn = () => cardMount.find((n) => n.type === 'button' && n.props['data-answer-card-book']);
      const before = findBookBtn();
      assert.ok(before, 'AnswerCard book toggle button renders');
      assert.equal(before.props['data-answer-card-book'], 'add');
      assert.equal(before.props['aria-pressed'], false);

      await cardMount.act(() => click(before));
      await cardMount.flush(4);
      const added = findBookBtn();
      assert.equal(added.props['data-answer-card-book'], 'added');
      assert.equal(added.props['aria-pressed'], true);

      await cardMount.act(() => click(added));
      await cardMount.flush(4);
      const removed = findBookBtn();
      assert.equal(removed.props['data-answer-card-book'], 'add');
      assert.equal(removed.props['aria-pressed'], false);
    } finally {
      cardMount.unmount();
    }

    // 8b: BookQaButton
    function QaHost() {
      const book = ui.exports.useBookQa();
      return h(ui.exports.BookQaButton, {
        refOf: { deckId: 'd1', cardId: 'c1', followupId: 'f1' },
        book,
      });
    }
    const qaMount = ui.mount(() => h(
      ui.exports.StudyServicesContext.Provider,
      { value: services },
      h(QaHost),
    ));
    try {
      await qaMount.flush(5);
      const findQaBtn = () => qaMount.find((n) => n.type === 'button' && n.props['data-book-qa']);
      const before = findQaBtn();
      assert.ok(before, 'BookQaButton renders');
      assert.equal(before.props['data-book-qa'], 'add');
      assert.equal(before.props['aria-pressed'], false);

      await qaMount.act(() => click(before));
      await qaMount.flush(4);
      const added = findQaBtn();
      assert.equal(added.props['data-book-qa'], 'added');
      assert.equal(added.props['aria-pressed'], true);

      await qaMount.act(() => click(added));
      await qaMount.flush(4);
      const removed = findQaBtn();
      assert.equal(removed.props['data-book-qa'], 'add');
      assert.equal(removed.props['aria-pressed'], false);
    } finally {
      qaMount.unmount();
    }
  });
});

test('9. Live status/alert indicators in PdfDetail, LiveClass Sentence, and TranslationBlock expose polite live regions and alert roles', async () => {
  const ui = await loadInteractiveUi(`
    export { PdfDetail } from './ui/PdfConvertJob.jsx';
    export { Sentence } from './ui/LiveClass.jsx';
    export { default as TranslationBlock } from './ui/document-preview/translation/TranslationBlock.jsx';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const h = ui.React.createElement;

  await withBrowserGlobals(async () => {
    ui.exports.setUiLanguage('zh');

    // 9a: PdfDetail LocalWindow .pdf-live__state uses aria-live="polite" + aria-atomic="true"
    const job = {
      id: 'job-1',
      status: 'running',
      route: 'local',
      phase: 'local',
      local: { window: { startPage: 1, endPage: 10, pages: 10, startedAt: '2026-01-01T00:00:00Z' } },
      liveness: { state: 'parsing' },
    };
    const pdfMount = ui.mount(() => h(
      ui.exports.StudyServicesContext.Provider,
      { value: baseServices },
      h(ui.exports.PdfDetail, { job }),
    ));
    try {
      const stateEl = pdfMount.find((n) => n.type === 'p' && hasClass(n, 'pdf-live__state'));
      assert.ok(stateEl, '.pdf-live__state renders for active local window');
      assert.equal(stateEl.props['aria-live'], 'polite');
      assert.equal(stateEl.props['aria-atomic'], 'true');

      pdfMount.rerender(() => h(
        ui.exports.StudyServicesContext.Provider,
        { value: baseServices },
        h(ui.exports.PdfDetail, { job: { ...job, liveness: { state: 'stopped' } } }),
      ));
      const stoppedEl = pdfMount.find((n) => n.type === 'p' && hasClass(n, 'pdf-live__state'));
      assert.ok(stoppedEl, '.pdf-live__state stays mounted when liveness state changes');
      assert.equal(stoppedEl.props['aria-live'], 'polite');
      assert.equal(stoppedEl.props['aria-atomic'], 'true');
      assert.equal(stoppedEl.props['data-state'], 'stopped');
    } finally {
      pdfMount.unmount();
    }

    // 9b: LiveClass Sentence .live-zh-state is announced via a polite role="status" wrapper
    const liveMount = ui.mount(() => h(ui.exports.Sentence, {
      segment: { id: 's1', t: 12_000, en: 'Distributed consensus is hard.', zh: '', zhState: 'pending' },
      selected: false,
      generated: false,
      checked: false,
      onToggle: noop,
    }));
    try {
      const pendingStatus = liveMount.find((n) => n.props?.role === 'status');
      assert.ok(pendingStatus, 'role="status" live region wraps pending .live-zh-state');
      const pendingEl = liveMount.find((n) => n.type === 'small' && hasClass(n, 'live-zh-state'), pendingStatus);
      assert.ok(pendingEl, '.live-zh-state renders inside role="status" when translation is pending');
      assert.equal(pendingEl.props['data-zh-state'], 'pending');

      liveMount.rerender(() => h(ui.exports.Sentence, {
        segment: { id: 's1', t: 12_000, en: 'Distributed consensus is hard.', zh: '', zhState: 'error' },
        selected: false,
        generated: false,
        checked: false,
        onToggle: noop,
      }));
      const errStatus = liveMount.find((n) => n.props?.role === 'status');
      assert.ok(errStatus, 'role="status" live region wraps error .live-zh-state');
      const errEl = liveMount.find((n) => n.type === 'small' && hasClass(n, 'live-zh-state'), errStatus);
      assert.ok(errEl, '.live-zh-state renders inside role="status" on translation error');
      assert.equal(errEl.props['data-zh-state'], 'error');

      liveMount.rerender(() => h(ui.exports.Sentence, {
        segment: { id: 's2', t: 15_000, en: '分区可以减少数据量。', zh: '', zhState: 'error' },
        selected: false,
        generated: false,
        checked: false,
        onToggle: noop,
      }));
      assert.equal(liveMount.find((n) => n.props?.role === 'status'), null, 'Chinese sentence renders no translation status live region');
    } finally {
      liveMount.unmount();
    }

    // 9c: TranslationBlock error container already exposes single role="alert" (no nested duplicate alert)
    const trMount = ui.mount(() => h(ui.exports.TranslationBlock, {
      state: 'error',
      target: 'zh',
      open: true,
      error: { code: 'format', message: 'bad format' },
      onDismiss: noop,
    }));
    try {
      const alertContainers = trMount.findAll((n) => n.props?.role === 'alert');
      assert.equal(alertContainers.length, 1, 'TranslationBlock renders exactly one role="alert" container without nesting');
      assert.ok(hasClass(alertContainers[0], 'tr-block'));
    } finally {
      trMount.unmount();
    }
  });
});

test('10. graph.css and socratic-inline.css guard transitions and animations under @media (prefers-reduced-motion: reduce)', () => {
  const declsOf = (relPath) => parseCss(readFileSync(join(ROOT, relPath), 'utf8')).declarations;
  const inReducedMotion = (d) => d.ctx.some((c) => /@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/.test(c));

  const graphDecls = declsOf('ui/graph.css');
  assert.ok(
    graphDecls.some((d) => inReducedMotion(d) && /\.gn-node\b/.test(d.ctx.at(-1)) && d.prop === 'transition' && d.value === 'none'),
    'ui/graph.css disables .gn-node transition under prefers-reduced-motion: reduce',
  );
  assert.ok(
    graphDecls.some((d) => inReducedMotion(d) && /\.cloze-blank--input\b/.test(d.ctx.at(-1)) && d.prop === 'transition' && d.value === 'none'),
    'ui/graph.css disables .cloze-blank--input transition under prefers-reduced-motion: reduce',
  );
  assert.ok(
    graphDecls.some((d) => inReducedMotion(d) && /\.question-card\s+\.cloze\b/.test(d.ctx.at(-1)) && d.prop === 'animation' && d.value === 'none'),
    'ui/graph.css disables .question-card .cloze animation under prefers-reduced-motion: reduce',
  );

  const socraticDecls = declsOf('ui/review/socratic-inline.css');
  assert.ok(
    socraticDecls.some((d) => inReducedMotion(d) && /\.socratic-inline__copy\b/.test(d.ctx.at(-1)) && d.prop === 'transition' && d.value === 'none'),
    'ui/review/socratic-inline.css disables .socratic-inline__copy transition under prefers-reduced-motion: reduce',
  );
  assert.ok(
    socraticDecls.some((d) => inReducedMotion(d) && /\.socratic-inline__busy-dots\s*>\s*i\b/.test(d.ctx.at(-1)) && d.prop === 'animation' && d.value === 'none'),
    'ui/review/socratic-inline.css disables .socratic-inline__busy-dots > i animation under prefers-reduced-motion: reduce',
  );
});

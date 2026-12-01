import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadInteractiveUi, syntheticEvent, withBrowserGlobals } from './helpers/react-harness.mjs';
import { createOperations } from '../lib/contexts/study/operations.js';

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(String(key), String(value)); },
    removeItem: (key) => { map.delete(String(key)); },
  };
}

async function withLocalStorage(storage, fn) {
  const hadOwn = Object.prototype.hasOwnProperty.call(globalThis, 'localStorage');
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: storage });
  try {
    return await fn();
  } finally {
    if (hadOwn && prev) Object.defineProperty(globalThis, 'localStorage', prev);
    else delete globalThis.localStorage;
  }
}

function makeServices(overrides = {}) {
  return {
    call: async () => ({}),
    act: async () => true,
    busy: false,
    notify: () => {},
    askInChat: () => {},
    host: {},
    openSettings: () => {},
    navigate: () => {},
    openModal: () => {},
    ...overrides,
  };
}

function findButtonByText(mounted, label) {
  return mounted.find((node) => node.type === 'button' && mounted.text(node).includes(label));
}

function findByAttr(mounted, attr, value) {
  return mounted.find((node) => (value === undefined ? node.props?.[attr] !== undefined : node.props?.[attr] === value));
}

test('W3-01: CaseWorkspace onJumpFirstBlank switches narrow view to questions before scrolling', async () => {
  const ui = await loadInteractiveUi(`
    export { CasePaper } from './ui/CaseWorkspace.jsx';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const { CasePaper, StudyServicesContext, setUiLanguage } = ui.exports;
  const h = ui.React.createElement;

  const prevRaf = globalThis.requestAnimationFrame;
  const prevCaf = globalThis.cancelAnimationFrame;
  const rafQueue = [];
  globalThis.requestAnimationFrame = (cb) => { rafQueue.push(cb); return rafQueue.length; };
  globalThis.cancelAnimationFrame = () => {};

  const events = [];
  const storage = makeMemoryStorage();
  try {
    await withLocalStorage(storage, () => withBrowserGlobals(async () => {
      setUiLanguage('zh');
      const runPayload = {
        id: 'run-case-1',
        closed: false,
        startedAt: new Date(Date.now() - 120_000).toISOString(),
        paper: { deckId: 'deck-1', minutesPerMark: 3, readingMinutes: 0, writingMinutes: 60, handwriting: false },
        paperCards: [
          { id: 'c1', prompt: 'Question 1', marks: 10 },
          { id: 'c2', prompt: 'Question 2', marks: 10 },
        ],
        responses: [],
        highlights: [],
      };
      const services = makeServices({
        call: async (action) => (action === 'review.get' ? runPayload : {}),
      });
      const data = {
        root: '/lib',
        courses: [{ id: 'LAW', name: 'LAW' }],
        sources: [{ id: 'src-1', title: 'Case Scenario', text: 'Paragraph one.\n\nParagraph two.' }],
        decks: [{ id: 'deck-1', title: 'Case Deck', format: 'case-study', course: 'LAW', count: 2, caseMarks: 20, caseSourceId: 'src-1' }],
        runs: [{ id: 'run-case-1', mode: 'exam' }],
        focus: { course: 'LAW' },
        model: { ready: true, session: 'gpt-5', route: 'direct' },
      };

      const mounted = ui.mount(() => h(StudyServicesContext.Provider, { value: services },
        h(CasePaper, { data, course: 'LAW', initialRunId: 'run-case-1', onExit: () => {} })));
      try {
        await mounted.flush(5);

        // Switch narrow view from "questions" to "case".
        const caseTabBtn = mounted.find((node) => node.type === 'button' && mounted.text(node).trim() === '案例');
        assert.ok(caseTabBtn, 'case tab button is rendered in running phase');
        await mounted.act(() => caseTabBtn.props.onClick(syntheticEvent()));
        assert.ok(mounted.find((node) => String(node.props?.className || '').includes('show-case')), 'view switches to case');

        // Submit with blank questions to open SubmitBlanksDialog.
        await mounted.act(() => findButtonByText(mounted, '交卷批改').props.onClick(syntheticEvent()));
        const jumpBtn = findByAttr(mounted, 'data-testid', 'exam-jump-first-blank');
        assert.ok(jumpBtn, 'SubmitBlanksDialog shows jump to first blank button');

        // Trigger onJumpFirstBlank while rafQueue is deferred so we verify state updated before rAF scroll/focus.
        rafQueue.length = 0;
        await mounted.act(() => jumpBtn.props.onClick(syntheticEvent()));

        assert.equal(findByAttr(mounted, 'data-testid', 'exam-jump-first-blank'), null, 'confirm dialog closes');
        assert.ok(
          mounted.find((node) => String(node.props?.className || '').includes('show-questions')),
          'view switches back to questions before rAF scroll runs',
        );
        const firstCard = findByAttr(mounted, 'data-case-question', 'c1');
        assert.match(firstCard.props.className, /\bis-active\b/, 'first blank question becomes active');

        // Now flush the queued rAF callback and verify scrollIntoView + focus target c1.
        for (const cb of rafQueue.splice(0)) cb();
        assert.deepEqual(events, [
          { type: 'scroll', id: 'c1' },
          { type: 'focus', id: 'c1', opts: { preventScroll: true } },
        ]);
      } finally {
        mounted.unmount();
      }
    }, {
      window: { innerWidth: 420 },
      document: {
        querySelectorAll: (selector) => {
          if (selector !== '[data-case-question]') return [];
          const makeCardEl = (id) => ({
            getAttribute: (attr) => (attr === 'data-case-question' ? id : null),
            scrollIntoView: () => { events.push({ type: 'scroll', id }); },
            querySelector: () => ({ focus: (opts) => { events.push({ type: 'focus', id, opts }); } }),
          });
          return [makeCardEl('c1'), makeCardEl('c2')];
        },
      },
    }));
  } finally {
    if (prevRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = prevRaf;
    if (prevCaf === undefined) delete globalThis.cancelAnimationFrame;
    else globalThis.cancelAnimationFrame = prevCaf;
  }
});

test('W3-02: Sources import landing relaxes blocking archive/filter/search states and reopens folded groups', async () => {
  const ui = await loadInteractiveUi(`
    export { default as Sources } from './ui/Sources.jsx';
    export { ToastContext } from './ui/components/index.js';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const { Sources, ToastContext, StudyServicesContext, setUiLanguage } = ui.exports;
  const h = ui.React.createElement;

  const storage = makeMemoryStorage();
  const toastApi = { show: () => {}, success: () => {}, info: () => {}, error: () => {} };

  await withLocalStorage(storage, () => withBrowserGlobals(async () => {
    setUiLanguage('zh');
    const services = makeServices();
    const baseSources = [
      { id: 's-arch', title: 'Archived Note', courses: ['OS'], format: 'md', text: 'old archived', archived: true, createdAt: '2026-09-01T00:00:00Z' },
      { id: 's-os', title: 'OS Notes', courses: ['OS'], format: 'md', text: 'operating systems', archived: false, createdAt: '2026-09-02T00:00:00Z' },
      { id: 's-math', title: 'Calculus Summary', courses: ['Math'], document: { format: 'txt' }, text: 'integrals', archived: false, createdAt: '2026-09-03T00:00:00Z' },
    ];
    const baseData = {
      root: '/lib-sources',
      courses: [{ id: 'OS', name: 'OS' }, { id: 'Math', name: 'Math' }],
      sources: baseSources,
      decks: [],
      jobs: [],
      settings: {
        materialFolders: { folders: ['Core'], items: { 'source:s-os': 'Core' } },
      },
      focus: { course: '*', courses: [{ name: 'OS' }, { name: 'Math' }] },
      materialMastery: {
        'source:s-os': { document: { total: 5, weak: 2, due: 1, fresh: 0, draftCards: 0, percent: 60 } },
      },
      model: { ready: true },
    };

    let currentData = baseData;
    let currentHighlight = null;
    const origCreateElement = ui.React.createElement;
    // react-harness host element stubs omit parentElement; patch stub only for ref callbacks that read parentElement.style.
    ui.React.createElement = (type, props, ...children) => {
      if (typeof type === 'string' && typeof props?.ref === 'function') {
        const origRef = props.ref;
        const patchedProps = {
          ...props,
          ref: (el) => {
            if (el && !el.parentElement) el.parentElement = { style: { setProperty() {} } };
            return origRef(el);
          },
        };
        return origCreateElement(type, patchedProps, ...children);
      }
      return origCreateElement(type, props, ...children);
    };
    const renderSources = () => h(ToastContext.Provider, { value: toastApi },
      h(StudyServicesContext.Provider, { value: services },
        h(Sources, { data: currentData, highlight: currentHighlight })));

    const mounted = ui.mount(renderSources);
    try {
      await mounted.flush(4);

      // 1. Activate showArchived, then land an active source s-landed-1 -> showArchived relaxes to false.
      const archiveToggle = findByAttr(mounted, 'data-archive-toggle');
      await mounted.act(() => archiveToggle.props.onClick(syntheticEvent()));
      assert.ok(mounted.text().includes('Archived Note'), 'archived view shows archived source');

      currentData = {
        ...baseData,
        sources: [
          ...baseSources,
          { id: 's-landed-1', title: 'Landed Active', courses: ['OS'], format: 'md', text: 'fresh active', archived: false, createdAt: '2026-10-01T00:00:00Z' },
        ],
      };
      currentHighlight = { ids: ['s-landed-1'], at: 1001 };
      mounted.rerender(renderSources);
      await mounted.flush(4);
      assert.ok(mounted.text().includes('Landed Active'), 'showArchived relaxed when landing on active source');

      // 2. Now fold the Math group, enable reviewOnly, set search query, and narrow type/category facets.
      const mathGroupHead = mounted.find((node) => node.type === 'button'
        && String(node.props?.className || '').includes('source-group-head')
        && mounted.text(node).includes('Math'));
      assert.equal(mathGroupHead.props['aria-expanded'], true);
      await mounted.act(() => mathGroupHead.props.onClick(syntheticEvent()));
      assert.equal(
        mounted.find((node) => node.type === 'button' && String(node.props?.className || '').includes('source-group-head') && mounted.text(node).includes('Math')).props['aria-expanded'],
        false,
        'Math group is folded before import',
      );

      await mounted.act(() => findByAttr(mounted, 'data-tour', 'sources-tools').props.onClick(syntheticEvent()));
      await mounted.act(() => mounted.find((node) => String(node.props?.className || '').includes('sources-view-bar__review')).props.onClick(syntheticEvent()));
      const facetSelects = () => mounted.findAll((node) => typeof node.type === 'function' && node.props?.className === 'material-category-bar__select');
      await mounted.act(() => {
        facetSelects()[0].props.onChange('fmt:md');
        facetSelects()[1].props.onChange('Core');
      });
      const searchInput = mounted.find((node) => node.type === 'input' && node.props?.type === 'search');
      await mounted.act(() => searchInput.props.onChange({ target: { value: 'zzzz-unmatched-query' } }));
      assert.equal(facetSelects()[0].props.value, 'fmt:md');
      assert.equal(facetSelects()[1].props.value, 'Core');
      assert.equal(mounted.text().includes('Linear Algebra PDF'), false);

      // 3. Land a new PDF source in the folded Math group without urgent mastery -> filters relax and Math group reopens.
      currentData = {
        ...currentData,
        sources: [
          ...currentData.sources,
          { id: 's-landed-2', title: 'Linear Algebra PDF', courses: ['Math'], document: { format: 'pdf', page: 1 }, text: 'eigenvalues', archived: false, createdAt: '2026-10-02T00:00:00Z' },
        ],
      };
      currentHighlight = { ids: ['s-landed-2'], at: 2002 };
      mounted.rerender(renderSources);
      await mounted.flush(5);

      assert.equal(facetSelects()[0].props.value, '*', 'blocking typeScope facet relaxes on import landing');
      assert.equal(facetSelects()[1].props.value, '*', 'blocking categoryScope facet relaxes on import landing');

      assert.equal(
        mounted.find((node) => node.type === 'input' && node.props?.type === 'search').props.value,
        '',
        'blocking search query clears on import landing',
      );
      assert.equal(
        mounted.find((node) => String(node.props?.className || '').includes('sources-view-bar__review')).props['aria-pressed'],
        false,
        'reviewOnly relaxes when landed source has no urgent review items',
      );
      assert.equal(
        mounted.find((node) => node.type === 'button' && String(node.props?.className || '').includes('source-group-head') && mounted.text(node).includes('Math')).props['aria-expanded'],
        true,
        'folded Math group reopens for landed source',
      );
      assert.ok(mounted.text().includes('Linear Algebra PDF'), 'landed source is visible after filter relaxation');

      // 4. Folding Math again and rerendering with the same highlight.at must NOT reopen it (reopenedFor guard).
      await mounted.act(() => mounted.find((node) => node.type === 'button' && String(node.props?.className || '').includes('source-group-head') && mounted.text(node).includes('Math')).props.onClick(syntheticEvent()));
      assert.equal(
        mounted.find((node) => node.type === 'button' && String(node.props?.className || '').includes('source-group-head') && mounted.text(node).includes('Math')).props['aria-expanded'],
        false,
        'Math group can be folded again after landing',
      );
      mounted.rerender(renderSources);
      await mounted.flush(4);
      assert.equal(
        mounted.find((node) => node.type === 'button' && String(node.props?.className || '').includes('source-group-head') && mounted.text(node).includes('Math')).props['aria-expanded'],
        false,
        'same highlight.at does not re-open folded Math group (reopenedFor guard)',
      );
    } finally {
      ui.React.createElement = origCreateElement;
      mounted.unmount();
    }
  }));
});

test('W3-03: Generate sticky bar hides optimistic summary/estimate and shows explicit warning on invalidQuota or referenceState.reason', async () => {
  const ui = await loadInteractiveUi(`
    export { default as Generate } from './ui/Generate.jsx';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const { Generate, StudyServicesContext, setUiLanguage } = ui.exports;
  const h = ui.React.createElement;

  await withBrowserGlobals(async () => {
    setUiLanguage('zh');
    const services = makeServices({
      call: async (action) => {
        if (action === 'generate.estimate') {
          return {
            status: 'ready',
            rounds: 1,
            leaves: 1,
            goal: 5,
            calls: 2,
            totalTokens: 1200,
          };
        }
        return {};
      },
    });
    const baseData = {
      root: '/lib',
      courses: [{ id: 'CS', name: 'CS' }],
      sources: [
        { id: 's1', title: 'Lecture 1', course: 'CS', format: 'md', text: 'Notes text', chars: 500, archived: false },
      ],
      decks: [],
      jobs: [],
      settings: {},
      focus: { course: 'CS' },
      model: { ready: true, session: 'gpt-5', route: 'direct' },
    };

    const renderGen = (gen) => h(StudyServicesContext.Provider, { value: services },
      h(Generate, {
        data: baseData,
        running: false,
        genSource: 'files',
        setGenSource: () => {},
        gen,
        setGen: () => {},
        selectedSources: ['s1'],
        setSelectedSources: () => {},
        setModal: () => {},
        setPage: () => {},
        initialRetrieval: { available: false },
      }));

    // 1. Valid form: summary & estimate render, submit enabled.
    const validMount = ui.mount(() => renderGen({ kinds: ['quiz', 'open'], kindCounts: { quiz: 3, open: 2 }, customCount: '5' }));
    try {
      await validMount.flush(4);
      const summary = validMount.find((node) => node.props?.className === 'generate-summary');
      assert.ok(summary && validMount.text(summary).length > 0, 'valid form shows summary');
      assert.ok(findByAttr(validMount, 'data-generate-coverage'), 'valid form shows coverage estimate');
      assert.equal(findByAttr(validMount, 'data-tour', 'generate-submit').props.disabled, false);
    } finally {
      validMount.unmount();
    }

    // 2. invalidQuota: summary and estimate hidden, explicit quota warning shown, submit disabled.
    const invalidQuotaMount = ui.mount(() => renderGen({ kinds: ['quiz', 'open'], kindCounts: { quiz: 0, open: 0 }, customCount: '5' }));
    try {
      await invalidQuotaMount.flush(4);
      assert.equal(invalidQuotaMount.find((node) => node.props?.className === 'generate-summary'), null, 'invalidQuota hides optimistic summary');
      assert.equal(findByAttr(invalidQuotaMount, 'data-generate-coverage'), null, 'invalidQuota hides coverage estimate');
      assert.equal(invalidQuotaMount.text(findByAttr(invalidQuotaMount, 'data-generate-estimate')), '', 'invalidQuota hides token estimate');
      assert.ok(
        invalidQuotaMount.text().includes('请到「更多选项 › 定制 › 考察方式」为至少一种题型分配 1 道题。'),
        'invalidQuota shows explicit warning',
      );
      assert.equal(findByAttr(invalidQuotaMount, 'data-tour', 'generate-submit').props.disabled, true);
    } finally {
      invalidQuotaMount.unmount();
    }

    // 3. referenceState.reason (reference overlaps selected source): summary & estimate hidden, explicit reason shown, submit disabled.
    const refBlockedMount = ui.mount(() => renderGen({ kinds: ['quiz'], referenceSourceIds: ['s1'] }));
    try {
      await refBlockedMount.flush(4);
      assert.equal(refBlockedMount.find((node) => node.props?.className === 'generate-summary'), null, 'referenceState.reason hides optimistic summary');
      assert.equal(findByAttr(refBlockedMount, 'data-generate-coverage'), null, 'referenceState.reason hides coverage estimate');
      const warn = refBlockedMount.find((node) => node.type === 'div' && String(node.props?.className || '').includes('sh-inline--warning'));
      assert.ok(warn && refBlockedMount.text(warn).includes('overlap'), 'referenceState.reason renders explicit warning');
      assert.equal(findByAttr(refBlockedMount, 'data-tour', 'generate-submit').props.disabled, true);
    } finally {
      refBlockedMount.unmount();
    }
  });
});

test('W3-04: useVoiceInput resets cached readiness on audio.settings.get update and rechecks when not ready', async () => {
  const ui = await loadInteractiveUi(`
    export { useVoiceInput, voiceReadiness, forgetVoiceReadiness } from './ui/voice/useVoiceInput.js';
    export { setQueryData, resetHostQueries } from './ui/host-query-store.js';
  `);
  const { useVoiceInput, voiceReadiness, forgetVoiceReadiness, setQueryData, resetHostQueries } = ui.exports;

  resetHostQueries();
  forgetVoiceReadiness();
  try {
    let ready = false;
    let calls = 0;
    const call = async (action) => {
      if (action === 'audio.settings.get') return { paidOnlyByDefault: false };
      if (action === 'audio.preflight') {
        calls += 1;
        return { transcription: ready, reason: ready ? '' : 'no-provider' };
      }
      return {};
    };

    const first = await voiceReadiness(call);
    assert.equal(first.ready, false);
    assert.equal(calls, 1);

    ready = true;
    setQueryData('audio.settings.get', {}, { paidOnlyByDefault: false });
    const afterSettings = await voiceReadiness(call);
    assert.equal(afterSettings.ready, true, 'audio.settings.get change invalidates cached voice readiness');
    assert.equal(calls, 2);

    // Mount useVoiceInput hook and verify start() rechecks when cached status is !ready && !unavailable.
    resetHostQueries();
    forgetVoiceReadiness();
    ready = false;
    calls = 0;
    await withBrowserGlobals(async () => {
      const hook = ui.mountHook(({ fn }) => useVoiceInput({ call: fn, onText: () => {} }), { fn: call });
      try {
        await hook.flush(4);
        assert.equal(calls, 1, 'initial mount caches not-ready status');

        // Provider becomes ready without a settings cache push; start() must force recheck (voiceReadiness(call, true)).
        ready = true;
        await hook.act(() => hook.current.start());
        await hook.flush(3);
        assert.equal(calls, 2, 'useVoiceInput start() rechecks readiness when cached status was not ready and not unavailable');
        assert.equal(hook.current.setup, null, 'recheck succeeds without opening setup prompt');
      } finally {
        hook.unmount();
      }
    });
  } finally {
    forgetVoiceReadiness();
    resetHostQueries();
  }
});

test('W3-06: ControlRow and AudioFiles use reactive useStudyBusy, rethrow errors, and guard busy-dropped undefined replies', async () => {
  const ui = await loadInteractiveUi(`
    export { default as ControlRow } from './ui/tasks/ControlRow.jsx';
    export { default as AudioFiles } from './ui/tasks/AudioFiles.jsx';
    export { AppContext } from './ui/app/app-context.js';
    export { StudyBusyContext } from './ui/study-context.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const { ControlRow, AudioFiles, AppContext, StudyBusyContext, setUiLanguage } = ui.exports;
  const h = ui.React.createElement;

  await withBrowserGlobals(async () => {
    setUiLanguage('zh');

    const actCalls = [];
    let actBehavior = () => Promise.resolve(undefined);
    const makeAppValue = () => ({
      core: {
        busy: false,
        call: async () => ({ efforts: [] }),
        act: (action, args, after, options) => {
          actCalls.push({ action, args, options });
          return actBehavior(action, args, after, options);
        },
      },
      data: { model: { session: 'gpt-5' } },
      host: {},
    });

    const job = {
      id: 'job-gen-1',
      type: 'generate',
      status: 'running',
      contract: {
        jobId: 'job-gen-1',
        kind: 'generation',
        status: 'running',
        actions: {
          set: {
            available: true,
            settings: [{ key: 'concurrency', type: 'int', value: 2, min: 1, max: 6 }],
          },
          pause: { available: true },
          resume: { available: false },
          cancel: { available: true },
          retry: { available: false },
        },
      },
    };
    const audioContract = {
      jobId: 'job-audio-1',
      attemptId: 'att-1',
      kind: 'audio-import',
      status: 'failed',
      actions: {
        retry: { available: true },
      },
      detail: {
        files: [{ index: 0, filename: 'lecture1.mp3', status: 'blocked', steps: {} }],
        blocked: { index: 0 },
      },
    };

    let busyFlag = false;
    const renderBoth = () => h(AppContext.Provider, { value: makeAppValue() },
      h(StudyBusyContext.Provider, { value: busyFlag },
        h('div', null,
          h(ControlRow, { job }),
          h(AudioFiles, { contract: audioContract }))));

    const mounted = ui.mount(renderBoth);
    try {
      // 1. Reactive StudyBusyContext disables both buttons even while core.busy is false.
      assert.equal(findButtonByText(mounted, '存为默认').props.disabled, false);
      assert.equal(findButtonByText(mounted, '跳过这个文件继续').props.disabled, false);

      busyFlag = true;
      mounted.rerender(renderBoth);
      assert.equal(findButtonByText(mounted, '存为默认').props.disabled, true, 'ControlRow save button reacts to StudyBusyContext');
      assert.equal(findButtonByText(mounted, '跳过这个文件继续').props.disabled, true, 'AudioFiles skip button reacts to StudyBusyContext');

      busyFlag = false;
      mounted.rerender(renderBoth);

      // 2. Undefined reply (busy-dropped) shows explicit wait message and passes { rethrow: true } with exact action/args.
      actBehavior = async () => undefined;
      await mounted.act(() => findButtonByText(mounted, '存为默认').props.onClick(syntheticEvent()));
      await mounted.flush();
      assert.deepEqual(actCalls.at(-1), {
        action: 'settings',
        args: { generation: { concurrency: 2 } },
        options: { rethrow: true },
      });
      assert.ok(mounted.text(mounted.find((n) => n.props?.className === 'tc-controls__applied')).includes('上一个操作还没结束，等它完成后再点一次。'));

      await mounted.act(() => findButtonByText(mounted, '跳过这个文件继续').props.onClick(syntheticEvent()));
      await mounted.flush();
      assert.deepEqual(actCalls.at(-1), {
        action: 'audio.retry',
        args: { jobId: 'att-1', skip: [0] },
        options: { rethrow: true },
      });
      assert.ok(mounted.text(mounted.find((n) => n.props?.className === 'tc-strip__problem')).includes('上一个操作还没结束，等它完成后再点一次。'));

      // 3. Rethrown error is caught and formatted in both ControlRow and AudioFiles.
      actBehavior = async () => { throw new Error('disk permission denied'); };
      await mounted.act(() => findButtonByText(mounted, '存为默认').props.onClick(syntheticEvent()));
      await mounted.flush();
      assert.match(mounted.text(mounted.find((n) => n.props?.className === 'tc-controls__applied')), /disk permission denied/);

      await mounted.act(() => findButtonByText(mounted, '跳过这个文件继续').props.onClick(syntheticEvent()));
      await mounted.flush();
      assert.match(mounted.text(mounted.find((n) => n.props?.className === 'tc-strip__problem')), /disk permission denied/);
    } finally {
      mounted.unmount();
    }
  });
});

test('W3-07: GuidedStudy supports pause->resume end-to-end, unwraps session intent, locks card buttons, and maps course name', async (t) => {
  // 1. Real lib/contexts/study/operations.js study.session.resume resumes a paused session.
  const { mutations: ops } = createOperations({ state: { root: '/tmp/study-ops-test' } });
  const state = {
    decks: [],
    attempts: [],
    studySessions: [{
      id: 'gs-op-1',
      courseId: 'c1',
      status: 'paused',
      version: 2,
      goal: { title: 'OS Sync', items: [] },
      usage: [],
    }],
  };
  const opResult = ops['study.session.resume'](state, { sessionId: 'gs-op-1' });
  assert.equal(opResult.found, true);
  assert.equal(opResult.session.status, 'active');
  assert.equal(opResult.session.version, 3);

  // 2. Real lib/index.js unwraps value.session when queueing guidedStudy panel intent.
  const index = await import('../lib/index.js');
  const { createHostHandler } = await import('../lib/host.js');
  const tools = [];
  const disposers = [];
  const ctx = {
    tools: { register: (tool) => { tools.push(tool); return () => {}; } },
    commands: { register: () => {} },
    llm: {},
    systemPrompt: { section: () => {} },
    sessions: { get: () => undefined },
    get: (name) => (name === 'connection' ? { fetch: { register: () => () => {} } } : undefined),
    inject: (_deps, fn) => fn(ctx),
    effect: (fn) => disposers.push(fn()),
  };
  await index.apply(ctx, {});
  const cwd = await mkdtemp(join(tmpdir(), 'w3-07-cwd-'));
  const home = await mkdtemp(join(tmpdir(), 'w3-07-home-'));
  const prevHome = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  const agent = { id: 'agent-w3-07', session: { header: { cwd } } };
  t.after(async () => {
    for (const dispose of disposers.reverse()) await dispose?.();
    if (prevHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prevHome;
    await rm(cwd, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  });
  const workspaceTool = tools.find((tool) => tool.name === 'study_workspace');
  const runTool = (action, payload) => workspaceTool.execute(
    { action, ...(payload === undefined ? {} : { payload_json: JSON.stringify(payload) }) },
    { agent },
  );
  const panel = createHostHandler({ sessions: { get: () => agent.session } }, {}, undefined, { owner: ctx });
  const nextIntent = async () => (await panel('call', { sessionId: agent.id, action: 'panel.intent.next' })).value.intent;

  const started = await runTool('study.session.start', {
    courseId: 'c1',
    goal: { title: 'Deadlock', items: [{ id: 'i1', title: 'Coffman' }] },
  });
  const sid = started.id || started.session?.id;
  assert.ok(sid, 'started study session has id');
  await nextIntent(); // consume start intent
  await runTool('study.session.pause', { sessionId: sid });
  const resumedTool = await runTool('study.session.resume', { sessionId: sid });
  assert.equal(resumedTool.status, 'queued_for_sidebar');
  const queuedIntent = await nextIntent();
  assert.equal(queuedIntent.type, 'guidedStudy');
  assert.equal(queuedIntent.sessionId, sid);
  assert.equal(queuedIntent.session.id, sid, 'intent.session must be unwrapped session object, not { found, session }');
  assert.equal(queuedIntent.session.status, 'active');

  // 3. Real GuidedStudyWorkbench + GuidedStudyView (ui/app/page-views.jsx) behavioral checks.
  const ui = await loadInteractiveUi(`
    export { default as GuidedStudyWorkbench, handleGuidedWorkbenchKeyDown } from './ui/guided-study/GuidedStudyWorkbench.jsx';
    export { PAGE_VIEWS } from './ui/app/page-views.jsx';
    export { AppContext } from './ui/app/app-context.js';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const { GuidedStudyWorkbench, handleGuidedWorkbenchKeyDown, PAGE_VIEWS, AppContext, StudyServicesContext, setUiLanguage } = ui.exports;
  const h = ui.React.createElement;

  await withBrowserGlobals(async () => {
    setUiLanguage('zh');

    // handleGuidedWorkbenchKeyDown ignores event.repeat and busy, and reveals on clean Enter.
    let revealed = 0;
    const repeatHandled = handleGuidedWorkbenchKeyDown(
      syntheticEvent({ key: 'Enter', repeat: true }),
      { currentCard: { id: 'q1', kind: 'open' }, onReveal: () => { revealed += 1; } },
    );
    assert.equal(repeatHandled, false, 'key handler ignores held-key repeat events');
    assert.equal(revealed, 0);

    const busyHandled = handleGuidedWorkbenchKeyDown(
      syntheticEvent({ key: 'Enter', repeat: false }),
      { currentCard: { id: 'q1', kind: 'open' }, busy: true, onReveal: () => { revealed += 1; } },
    );
    assert.equal(busyHandled, false, 'key handler ignores Enter while busy');
    assert.equal(revealed, 0);

    const cleanHandled = handleGuidedWorkbenchKeyDown(
      syntheticEvent({ key: 'Enter', repeat: false }),
      { currentCard: { id: 'q1', kind: 'open' }, busy: false, onReveal: () => { revealed += 1; } },
    );
    assert.equal(cleanHandled, true, 'key handler reveals on clean Enter');
    assert.equal(revealed, 1);

    // GuidedStudyWorkbench maps course name, triggers onResume via onTogglePause, and locks buttons when busy.
    const resumedIds = [];
    const pausedSession = { id: 'gs-ui-1', courseId: 'c1', status: 'paused', goal: { title: 'IPC' } };
    const wbMount = ui.mount(() => h(GuidedStudyWorkbench, {
      session: pausedSession,
      courses: [{ id: 'c1', name: '操作系统' }],
      busy: false,
      onResume: (id) => resumedIds.push(id),
    }));
    try {
      assert.ok(wbMount.text().includes('操作系统'), 'maps courseId to course name');
      await wbMount.act(() => findButtonByText(wbMount, '继续').props.onClick(syntheticEvent()));
      assert.deepEqual(resumedIds, ['gs-ui-1'], 'onTogglePause falls back to onResume');

      wbMount.rerender(() => h(GuidedStudyWorkbench, {
        session: pausedSession,
        courses: [{ id: 'c1', name: '操作系统' }],
        busy: true,
        onResume: (id) => resumedIds.push(id),
      }));
      assert.equal(findButtonByText(wbMount, '继续').props.disabled, true, 'card resume button locks when busy');
      assert.equal(findButtonByText(wbMount, '结束').props.disabled, true, 'card end button locks when busy');
    } finally {
      wbMount.unmount();
    }

    // GuidedStudyView in ui/app/page-views.jsx wires onResume -> core.act('study.session.resume', { sessionId }).
    const viewActs = [];
    const appValue = {
      data: { courses: [{ id: 'c1', name: '操作系统' }], modelReady: true, model: { ready: true } },
      core: {
        call: async () => ({ session: pausedSession }),
        act: async (action, args, after) => {
          viewActs.push({ action, args });
          await after?.();
          return true;
        },
        refresh: () => {},
      },
      session: { run: null, enterRun: () => {}, clearRun: () => {}, actions: {} },
      lib: { guidedSession: pausedSession, set: { setGuidedSession: () => {} } },
      set: { setGuidedSession: () => {} },
      nav: { navigate: () => {} },
      host: {},
    };
    const GuidedView = PAGE_VIEWS.guided;
    const viewMount = ui.mount(() => h(AppContext.Provider, { value: appValue },
      h(StudyServicesContext.Provider, { value: makeServices({ call: appValue.core.call, act: appValue.core.act }) },
        h(GuidedView))));
    try {
      await viewMount.flush(6);
      await viewMount.act(() => findButtonByText(viewMount, '继续').props.onClick(syntheticEvent()));
      await viewMount.flush(3);
      assert.ok(
        viewActs.some((entry) => entry.action === 'study.session.resume' && entry.args.sessionId === 'gs-ui-1'),
        'GuidedStudyView wires resume click to core.act(study.session.resume)',
      );
    } finally {
      viewMount.unmount();
    }
  });
});

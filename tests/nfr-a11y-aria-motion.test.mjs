import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseTree, readText, walkTree } from '../scripts/qa/css-tools.mjs';
import { checkStructure, optionsOf } from '../scripts/qa/css-layers.mjs';
import { loadUi } from './helpers/ui-module.mjs';
import { inApp } from './helpers/fake-app.mjs';
import { click, loadInteractiveUi, textOf, withBrowserGlobals } from './helpers/react-harness.mjs';

const h = React.createElement;
const noop = () => {};

const m = await loadUi(`
  export { setUiLanguage } from './ui/i18n.js';
  export { AppContext } from './ui/app/app-context.js';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { default as AudioImport } from './ui/AudioImport.jsx';
  export { default as Skeleton } from './ui/Skeleton.jsx';
  export { default as CourseCompanionsBar } from './ui/companions/CourseCompanionsBar.jsx';
  export { StudyProgressPanel } from './ui/guided-study/StudyProgressPanel.jsx';
  export { TeachingArtifactBlock } from './ui/guided-study/TeachingArtifactBlock.jsx';
  export { default as MasteryMap } from './ui/mastery-map/MasteryMap.jsx';
  export { default as BookFlip } from './ui/book/BookFlip.jsx';
  export { default as ExamCoachPage } from './ui/ExamCoachPage.jsx';
`);

const interactive = await loadInteractiveUi(`
  export { setUiLanguage } from './ui/i18n.js';
  export { AppContext } from './ui/app/app-context.js';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { default as CourseCompanionsBar } from './ui/companions/CourseCompanionsBar.jsx';
  export { StudyProgressPanel } from './ui/guided-study/StudyProgressPanel.jsx';
  export { TeachingArtifactBlock } from './ui/guided-study/TeachingArtifactBlock.jsx';
  export { default as MasteryMap } from './ui/mastery-map/MasteryMap.jsx';
  export { default as BookFlip } from './ui/book/BookFlip.jsx';
  export { default as ExamCoachPage } from './ui/ExamCoachPage.jsx';
`);
const hi = interactive.React.createElement;

const render = (element, { lang = 'zh', data = {}, services = {} } = {}) => {
  m.setUiLanguage(lang);
  try {
    return renderToStaticMarkup(inApp(m, element, { data, services }));
  } finally {
    m.setUiLanguage('zh');
  }
};

const makeServices = (overrides = {}) => ({
  call: async () => ({}),
  act: async () => undefined,
  busy: false,
  notify: noop,
  askInChat: noop,
  host: {},
  openSettings: noop,
  navigate: noop,
  openModal: noop,
  ...overrides,
});

const wrapInteractive = (node, { data = {}, services = {} } = {}) => hi(
  interactive.exports.StudyServicesContext.Provider,
  { value: makeServices(services) },
  hi(
    interactive.exports.AppContext.Provider,
    {
      value: {
        data,
        core: { call: services.call || (async () => ({})), act: services.act || (async () => undefined), refresh: noop },
        nav: { navigate: noop },
        session: { run: null, enterRun: noop, actions: {} },
        lib: { set: {} },
        host: null,
      },
    },
    node,
  ),
);

/* ---------- 1. AudioImport: paste-path input accessible name ---------- */

test('AudioImport: paste-path input exposes localized aria-label in zh and en', () => {
  const data = { focus: { course: 'OS', courses: [{ name: 'OS' }] }, decks: [] };
  const props = { data, initialReadiness: { transcription: true, text: true } };

  const zhHtml = render(h(m.AudioImport, props), { lang: 'zh', data });
  assert.match(
    zhHtml,
    /<input[^>]*class="audio-path-input"[^>]*aria-label="粘贴文件路径（高级）"[^>]*>/,
    'zh AudioImport paste-path input must have aria-label="粘贴文件路径（高级）"',
  );

  const enHtml = render(h(m.AudioImport, props), { lang: 'en', data });
  assert.match(
    enHtml,
    /<input[^>]*class="audio-path-input"[^>]*aria-label="Paste a file path \(advanced\)"[^>]*>/,
    'en AudioImport paste-path input must have aria-label="Paste a file path (advanced)"',
  );
});

/* ---------- 2. Skeleton: topic search input accessible name ---------- */

test('Skeleton: search input exposes localized aria-label in zh and en', () => {
  const data = { root: 'r', focus: { course: 'OS', courses: [{ name: 'OS' }] }, decks: [] };

  const zhHtml = render(h(m.Skeleton, { data, onPractice: noop, onFocus: noop }), { lang: 'zh', data });
  assert.match(
    zhHtml,
    /<input[^>]*class="sk-search"[^>]*aria-label="搜索主题或题组…"[^>]*>/,
    'zh Skeleton search input must have aria-label="搜索主题或题组…"',
  );

  const enHtml = render(h(m.Skeleton, { data, onPractice: noop, onFocus: noop }), { lang: 'en', data });
  assert.match(
    enHtml,
    /<input[^>]*class="sk-search"[^>]*aria-label="Search topics or decks…"[^>]*>/,
    'en Skeleton search input must have aria-label="Search topics or decks…"',
  );
});

/* ---------- 3. CourseCompanionsBar: expand/collapse button aria-expanded ---------- */

test('CourseCompanionsBar: expand/collapse list button exposes and toggles aria-expanded in zh and en', async () => {
  const companions = Array.from({ length: 7 }, (_, i) => ({
    id: `comp-${i + 1}`,
    title: `Lesson ${i + 1}`,
    relPath: `lessons/l-${i + 1}.html`,
  }));
  const data = {
    courses: [{ id: 'c1', name: 'OS', companions }],
    decks: [],
    sources: [],
  };

  const zhHtml = render(h(m.CourseCompanionsBar, { course: 'OS', data }), { lang: 'zh', data });
  assert.match(zhHtml, /<button[^>]*aria-expanded="false"[^>]*>[^<]*展开全部 7 节/, 'zh SSR starts collapsed with aria-expanded="false"');

  const enHtml = render(h(m.CourseCompanionsBar, { course: 'OS', data }), { lang: 'en', data });
  assert.match(enHtml, /<button[^>]*aria-expanded="false"[^>]*>[^<]*Show all 7/, 'en SSR starts collapsed with aria-expanded="false"');

  await withBrowserGlobals(async () => {
    for (const [lang, expandLabel, collapseLabel] of [
      ['zh', '展开全部 7 节', '收起列表'],
      ['en', 'Show all 7', 'Collapse'],
    ]) {
      interactive.exports.setUiLanguage(lang);
      const mounted = interactive.mount(() => wrapInteractive(
        hi(interactive.exports.CourseCompanionsBar, { course: 'OS', data }),
        { data },
      ));
      try {
        const btnBefore = mounted.find((n) => n.type === 'button' && textOf(n).includes(expandLabel));
        assert.ok(btnBefore, `${lang}: expand button renders`);
        assert.equal(btnBefore.props['aria-expanded'], false, `${lang}: aria-expanded starts false`);
        await mounted.act(() => click(btnBefore));
        const btnAfter = mounted.find((n) => n.type === 'button' && textOf(n).includes(collapseLabel));
        assert.ok(btnAfter, `${lang}: collapse button renders after click`);
        assert.equal(btnAfter.props['aria-expanded'], true, `${lang}: aria-expanded toggles to true`);
      } finally {
        mounted.unmount();
        interactive.exports.setUiLanguage('zh');
      }
    }
  });
});

/* ---------- 4. StudyProgressPanel: details toggle aria-expanded ---------- */

test('StudyProgressPanel: details toggle button exposes and toggles aria-expanded in zh and en', async () => {
  const progress = {
    totalCount: 2,
    independentPassedCount: 1,
    independentRatio: 0.5,
    pendingCount: 1,
    displayLine: '独立检验 1/2（50%）；1 项待检验',
    items: [{ id: 'k1', title: 'Topic A', status: 'passed', evidenceAttemptIds: [] }],
    lectureCoveredCount: 1,
    nextDayDueCount: 0,
  };
  const estimate = { status: 'estimating', minMinutes: null, maxMinutes: null, remainingItems: 1 };

  const zhCollapsed = render(h(m.StudyProgressPanel, { progress, estimate }), { lang: 'zh' });
  assert.match(zhCollapsed, /<button[^>]*class="[^"]*guided-study-btn[^"]*"[^>]*aria-expanded="false"/, 'zh collapsed panel sets aria-expanded="false"');

  const enExpanded = render(h(m.StudyProgressPanel, { progress, estimate, defaultExpanded: true }), { lang: 'en' });
  assert.match(enExpanded, /<button[^>]*class="[^"]*guided-study-btn[^"]*"[^>]*aria-expanded="true"/, 'en expanded panel sets aria-expanded="true"');

  await withBrowserGlobals(async () => {
    for (const [lang, openText, closeText] of [
      ['zh', '展开依据', '收起依据'],
      ['en', 'Show evidence', 'Hide evidence'],
    ]) {
      interactive.exports.setUiLanguage(lang);
      const mounted = interactive.mount(() => hi(interactive.exports.StudyProgressPanel, { progress, estimate }));
      try {
        const btnBefore = mounted.find((n) => n.type === 'button' && textOf(n).includes(openText));
        assert.ok(btnBefore, `${lang}: toggle button renders`);
        assert.equal(btnBefore.props['aria-expanded'], false, `${lang}: aria-expanded starts false`);
        await mounted.act(() => click(btnBefore));
        const btnAfter = mounted.find((n) => n.type === 'button' && textOf(n).includes(closeText));
        assert.ok(btnAfter, `${lang}: toggle button switches to collapse label`);
        assert.equal(btnAfter.props['aria-expanded'], true, `${lang}: aria-expanded toggles to true`);
      } finally {
        mounted.unmount();
        interactive.exports.setUiLanguage('zh');
      }
    }
  });
});

/* ---------- 5. TeachingArtifactBlock: collapse toggle aria-expanded ---------- */

test('TeachingArtifactBlock: collapse toggle button exposes and toggles aria-expanded in zh and en', async () => {
  const artifact = {
    id: 'art-1',
    title: 'Deadlock Conditions',
    topic: 'Sync',
    markdown: 'Long explanation paragraph. '.repeat(16),
  };

  const zhHtml = render(h(m.TeachingArtifactBlock, { artifact }), { lang: 'zh' });
  assert.match(zhHtml, /<button[^>]*aria-expanded="true"[^>]*>收起<\/button>/, 'zh TeachingArtifactBlock starts expanded with aria-expanded="true"');

  const enHtml = render(h(m.TeachingArtifactBlock, { artifact }), { lang: 'en' });
  assert.match(enHtml, /<button[^>]*aria-expanded="true"[^>]*>Collapse<\/button>/, 'en TeachingArtifactBlock starts expanded with aria-expanded="true"');

  await withBrowserGlobals(async () => {
    for (const [lang, expandedLabel, collapsedLabel] of [
      ['zh', '收起', '展开'],
      ['en', 'Collapse', 'Expand'],
    ]) {
      interactive.exports.setUiLanguage(lang);
      const mounted = interactive.mount(() => hi(interactive.exports.TeachingArtifactBlock, { artifact }));
      try {
        const btnBefore = mounted.find((n) => n.type === 'button' && textOf(n) === expandedLabel);
        assert.ok(btnBefore, `${lang}: collapse button renders`);
        assert.equal(btnBefore.props['aria-expanded'], true, `${lang}: aria-expanded starts true`);
        await mounted.act(() => click(btnBefore));
        const btnAfter = mounted.find((n) => n.type === 'button' && textOf(n) === collapsedLabel);
        assert.ok(btnAfter, `${lang}: expand button renders after collapse`);
        assert.equal(btnAfter.props['aria-expanded'], false, `${lang}: aria-expanded toggles to false`);
      } finally {
        mounted.unmount();
        interactive.exports.setUiLanguage('zh');
      }
    }
  });
});

/* ---------- 6. MasteryMap: chapter list & inspector subset toggles aria-expanded ---------- */

test('MasteryMap: showAll chapters and showAllPoints inspector toggles expose and toggle aria-expanded in zh and en', async () => {
  const decks = Array.from({ length: 25 }, (_, i) => ({
    id: `d-${i + 1}`,
    title: `Chapter ${i + 1}`,
    course: 'OS',
    available: 4,
  }));
  const progress = {
    'd-1': {
      total: 4,
      mastery: 50,
      due: 1,
      counts: { mastered: 2, familiar: 0, learning: 0, weak: 2, new: 0 },
      topics: [
        { name: 'Weak Topic', total: 2, mastery: 20, due: 1, counts: { mastered: 0, familiar: 0, learning: 0, weak: 2, new: 0 } },
        { name: 'Strong Topic', total: 2, mastery: 95, due: 0, counts: { mastered: 2, familiar: 0, learning: 0, weak: 0, new: 0 } },
      ],
    },
  };
  const data = { decks, progress, courses: [{ name: 'OS' }], focus: { course: 'OS' } };

  const zhHtml = render(h(m.MasteryMap, { course: 'OS', decks, progress }), { lang: 'zh', data });
  assert.match(zhHtml, /<button[^>]*aria-expanded="false"[^>]*>展开全部 25 章/, 'zh SSR chapter toggle starts with aria-expanded="false"');

  const enHtml = render(h(m.MasteryMap, { course: 'OS', decks, progress }), { lang: 'en', data });
  assert.match(enHtml, /<button[^>]*aria-expanded="false"[^>]*>Show all 25 chapters/, 'en SSR chapter toggle starts with aria-expanded="false"');

  await withBrowserGlobals(async () => {
    for (const [lang, showAllCh, showFirstCh, weakFilter, showAllPts, showMatchedPts] of [
      ['zh', '展开全部 25 章', '只看前 24 章', '薄弱与到期', '查看本章全部', '只看筛选命中'],
      ['en', 'Show all 25 chapters', 'Show first 24 chapters', 'Weak & due', 'Show all in chapter', 'Matches only'],
    ]) {
      interactive.exports.setUiLanguage(lang);
      const mounted = interactive.mount(() => wrapInteractive(
        hi(interactive.exports.MasteryMap, { course: 'OS', decks, progress }),
        { data },
      ));
      try {
        // 6a. Root chapter list toggle (showAll)
        const chBtnBefore = mounted.find((n) => n.type === 'button' && textOf(n).includes(showAllCh));
        assert.ok(chBtnBefore, `${lang}: showAll chapters button renders`);
        assert.equal(chBtnBefore.props['aria-expanded'], false, `${lang}: showAll starts false`);
        await mounted.act(() => click(chBtnBefore));
        const chBtnAfter = mounted.find((n) => n.type === 'button' && textOf(n).includes(showFirstCh));
        assert.ok(chBtnAfter, `${lang}: showFirst chapters button renders after click`);
        assert.equal(chBtnAfter.props['aria-expanded'], true, `${lang}: showAll toggles to true`);

        // 6b. Inspector subset toggle (showAllPoints)
        const filterBtn = mounted.find((n) => n.type === 'button' && n.props?.['data-mm-filter'] === 'weak' && textOf(n).includes(weakFilter));
        assert.ok(filterBtn, `${lang}: weak filter button renders`);
        await mounted.act(() => click(filterBtn));
        const chapterBtn = mounted.find((n) => n.type === 'button' && n.props?.['data-mm-chapter'] === 'd-1');
        assert.ok(chapterBtn, `${lang}: d-1 chapter cell renders under weak filter`);
        await mounted.act(() => click(chapterBtn));

        const ptsBtnBefore = mounted.find((n) => n.type === 'button' && textOf(n) === showAllPts);
        assert.ok(ptsBtnBefore, `${lang}: showAllPoints button renders in ChapterInspector`);
        assert.equal(ptsBtnBefore.props['aria-expanded'], false, `${lang}: showAllPoints starts false`);
        await mounted.act(() => click(ptsBtnBefore));
        const ptsBtnAfter = mounted.find((n) => n.type === 'button' && textOf(n) === showMatchedPts);
        assert.ok(ptsBtnAfter, `${lang}: showMatchedPoints button renders after click`);
        assert.equal(ptsBtnAfter.props['aria-expanded'], true, `${lang}: showAllPoints toggles to true`);
      } finally {
        mounted.unmount();
        interactive.exports.setUiLanguage('zh');
      }
    }
  });
});

/* ---------- 7. BookFlip: active-recall toggle aria-expanded ---------- */

test('BookFlip: active-recall reveal button exposes and toggles aria-expanded in zh and en', async () => {
  const book = {
    status: 'ok',
    nodes: [{
      hid: 'h1',
      number: '1',
      title: 'Sync',
      leaf: false,
      children: [{
        hid: 'h2',
        key: 'bk:p1',
        number: '1.1',
        title: 'Mutex',
        leaf: true,
        gen: '**一句话** Mutex enforces strict single-thread ownership.',
        mine: '',
        qa: '',
        cards: [{ code: 'K001', name: 'Mutex', plain: 'Binary lock.' }],
        children: [],
      }],
    }],
    answerCards: [],
  };
  const crunch = {
    status: 'no-exam',
    plan: { order: { flip: ['h2'] }, today: null },
    points: [{ id: 'h2', pitfalls: 0, questions: 0, weakness: 0.6, seen: null }],
  };
  const handlers = { gone: new Set(), qaOpen: () => false, toggleQa: noop, source: noop, card: noop, practice: noop, create: noop };

  const zhHtml = render(h(m.BookFlip, { book, crunch, course: 'OS', handlers, drill: true, onMark: noop, onMarkStuck: noop, onGo: noop }), { lang: 'zh' });
  assert.match(zhHtml, /<button[^>]*aria-expanded="false"[^>]*>揭晓要点<\/button>/, 'zh BookFlip recall button starts with aria-expanded="false"');

  const enHtml = render(h(m.BookFlip, { book, crunch, course: 'OS', handlers, drill: true, onMark: noop, onMarkStuck: noop, onGo: noop }), { lang: 'en' });
  assert.match(enHtml, /<button[^>]*aria-expanded="false"[^>]*>Reveal takeaway<\/button>/, 'en BookFlip recall button starts with aria-expanded="false"');

  await withBrowserGlobals(async () => {
    for (const [lang, revealLabel, hideLabel] of [
      ['zh', '揭晓要点', '重新遮住'],
      ['en', 'Reveal takeaway', 'Hide again'],
    ]) {
      interactive.exports.setUiLanguage(lang);
      const mounted = interactive.mount(() => hi(interactive.exports.BookFlip, {
        book, crunch, course: 'OS', handlers, drill: true, onMark: noop, onMarkStuck: noop, onGo: noop,
      }));
      try {
        const btnBefore = mounted.find((n) => n.type === 'button' && textOf(n) === revealLabel);
        assert.ok(btnBefore, `${lang}: reveal button renders`);
        assert.equal(btnBefore.props['aria-expanded'], false, `${lang}: aria-expanded starts false`);
        await mounted.act(() => click(btnBefore));
        const btnAfter = mounted.find((n) => n.type === 'button' && textOf(n) === hideLabel);
        assert.ok(btnAfter, `${lang}: hide button renders after reveal`);
        assert.equal(btnAfter.props['aria-expanded'], true, `${lang}: aria-expanded toggles to true`);
      } finally {
        mounted.unmount();
        interactive.exports.setUiLanguage('zh');
      }
    }
  });
});

/* ---------- 8a. ExamCoachPage: dynamic warning banners expose role="status" ---------- */

test('ExamCoachPage: dynamic warning banners expose role="status" in analyze and evidence stages', async () => {
  const spec = {
    specVersion: 1,
    stage: 'evidence',
    templateName: 'OS Exam',
    taskFamilies: [{
      id: 'fam-1',
      title: 'Deadlock Analysis',
      origin: 'source-fact',
      primaryFormat: 'open',
      allowedFormats: ['open'],
      reasoningSteps: ['Check four Coffman conditions'],
      defects: [{ message: 'Missing worked example anchor' }],
      sample: { stem: 'Analyze deadlock', rubric: 'Check all 4 conditions', redacted: true },
      confirmations: {},
      calibrated: false,
      quota: 2,
      timeBudgetSec: 90,
      allowFormSubstitute: false,
    }],
  };
  const built = {
    coachSpecVersion: 1,
    totalCount: 2,
    kindCounts: { open: 2 },
    zeroQuotaFamilies: [],
    deferredFamilies: [{ id: 'fam-2', title: 'Scheduling Proof' }],
    uncalibratedFamilies: [{ id: 'fam-1', title: 'Deadlock Analysis' }],
    shortfallWarnings: ['Requested count exceeds current material evidence'],
    request: { course: 'OS', sourceIds: [] },
  };
  const pageData = {
    sources: [{ id: 's1', title: 'OS Notes', course: 'OS' }],
    decks: [],
    courses: [{ name: 'OS' }],
    focus: { course: 'OS' },
    model: { ready: true },
  };

  await withBrowserGlobals(async () => {
    for (const [lang, stage1Btn, previewBtn] of [
      ['zh', '1. 分析考法与样卷', '预览生效要求与配额'],
      ['en', '1. Analyze patterns & samples', 'Preview effective requirements & quotas'],
    ]) {
      interactive.exports.setUiLanguage(lang);
      const mounted = interactive.mount(() => wrapInteractive(
        hi(interactive.exports.ExamCoachPage, { data: pageData, onGoGenerate: noop }),
        {
          data: pageData,
          services: {
            call: async (action) => {
              if (action === 'coach.calibration.get') return { spec, evidence: null };
              if (action === 'coach.calibration.buildRequest') return built;
              return {};
            },
          },
        },
      ));
      try {
        await mounted.flush(5);
        // Trigger compiledPreview in evidence stage -> deferredFamilies, uncalibratedFamilies, shortfallWarnings
        const buildBtn = mounted.find((n) => n.type === 'button' && textOf(n).includes(previewBtn));
        assert.ok(buildBtn, `${lang}: build preview button renders`);
        await mounted.act(() => click(buildBtn));
        await mounted.flush(5);

        const previewWarns = mounted.findAll((n) => typeof n.props?.className === 'string' && n.props.className.includes('exam-coach-note--warn'));
        assert.equal(previewWarns.length, 3, `${lang}: 3 compiledPreview warning banners render`);
        for (const warnNode of previewWarns) {
          assert.equal(warnNode.props.role, 'status', `${lang}: compiledPreview warning banner must have role="status"`);
        }

        // Switch to analyze stage -> f.defects warning banner
        const analyzeTabBtn = mounted.find((n) => n.type === 'button' && textOf(n).includes(stage1Btn));
        assert.ok(analyzeTabBtn, `${lang}: stage 1 tab renders`);
        await mounted.act(() => click(analyzeTabBtn));
        const defectWarn = mounted.find((n) => typeof n.props?.className === 'string' && n.props.className.includes('exam-coach-note--warn') && textOf(n).includes('Missing worked example anchor'));
        assert.ok(defectWarn, `${lang}: f.defects warning banner renders`);
        assert.equal(defectWarn.props.role, 'status', `${lang}: f.defects warning banner must have role="status"`);
      } finally {
        mounted.unmount();
        interactive.exports.setUiLanguage('zh');
      }
    }
  });
});

/* ---------- 8b. ui/workflows.css: .wf-retell prefers-reduced-motion inside study.features ---------- */

test('ui/workflows.css: .wf-retell disables animation under prefers-reduced-motion inside study.features', () => {
  const cssSource = readText('ui/workflows.css');
  assert.deepEqual(checkStructure(cssSource, optionsOf('ui/workflows.css')), [], 'ui/workflows.css passes css-layers structure check');

  const tree = parseTree(cssSource);
  let found = false;
  walkTree(tree, (node, ancestors) => {
    if (node.kind !== 'rule') return;
    const hasLayer = ancestors.some((a) => a.kind === 'at' && a.prelude === '@layer study.features');
    const hasReduce = ancestors.some((a) => a.kind === 'at' && /^@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)$/.test(a.prelude));
    const hasScope = ancestors.some((a) => a.kind === 'rule' && /^:(?:where|is)\(\.study-app,\s*\.study-seat\)$/.test(a.prelude));
    const isRetell = node.prelude.split(',').some((s) => s.trim() === '.wf-retell');
    const stopsAnimation = node.decls.some((d) => d.prop === 'animation' && d.value === 'none');
    if (hasLayer && hasReduce && hasScope && isRetell && stopsAnimation) {
      found = true;
    }
  });
  assert.equal(found, true, 'ui/workflows.css must declare .wf-retell { animation: none; } inside @layer study.features, @media (prefers-reduced-motion: reduce), and :where(.study-app, .study-seat)');
});

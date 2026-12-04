import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { jobContract } from '../lib/job-contract.js';
import { presentGeneration } from '../lib/contexts/generation/jobs/generation-view.js';
import { loadUi } from './helpers/ui-module.mjs';
import { inApp, fakeApp } from './helpers/fake-app.mjs';
import { draftView, seedView } from './helpers/coverage-view.mjs';
import { loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

const iso = (minutes) => new Date(Date.UTC(2026, 11, 4, 10, minutes)).toISOString();
const noop = () => {};

const m = await loadUi(`
  export { AppContext } from './ui/app/app-context.js';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { default as TaskConsole } from './ui/tasks/TaskConsole.jsx';
  export { default as Draft } from './ui/Draft.jsx';
  export { eventText, logLines } from './ui/tasks/call-model.js';
  export { taskFacts } from './ui/tasks/task-facts.js';
  export { cardLine } from './ui/tasks/CompactJobCard.jsx';
  export { noticeLine } from './ui/tasks/LogPanel.jsx';
  export { seedCoverage, forgetCoverage } from './ui/coverage/use-coverage.js';
  export { setUiLanguage } from './ui/i18n.js';
`);

const DEGRADED_VISION = {
  status: 'degraded',
  degraded: true,
  reason: 'model-no-vision',
  detectedPages: [2, 3, 5],
  extractedPages: [],
  unreadablePages: [],
  unrenderablePages: [],
  failedPages: [],
  candidatesCount: 0,
  warnings: ['这 3 页课件以图片/公式为主（第 2–3、5 页），当前模型不支持看图，已跳过视觉识别；请切换支持视觉的模型，或将 PPT 导出为 PDF 后再导入。'],
  documents: [{ documentId: 'doc-pptx-1', title: '信号与系统', status: 'degraded', detectedPages: [2, 3, 5], extractedPages: [], reason: 'model-no-vision' }],
};

const PARTIAL_VISION = {
  status: 'partial',
  degraded: false,
  reason: 'unrenderable',
  detectedPages: [2, 3, 4],
  extractedPages: [2],
  unreadablePages: [],
  unrenderablePages: [3, 4],
  failedPages: [],
  candidatesCount: 2,
  warnings: ['第 3–4 页包含矢量图形或无预览图的嵌入对象，无法直接提取图片；建议将 PPT 导出为 PDF 后再导入。'],
  documents: [{ documentId: 'doc-pptx-1', title: '信号与系统', status: 'partial', detectedPages: [2, 3, 4], extractedPages: [2], reason: 'unrenderable' }],
};

const ENRICHED_VISION = {
  status: 'enriched',
  degraded: false,
  detectedPages: [2, 3],
  extractedPages: [2, 3],
  unreadablePages: [],
  unrenderablePages: [],
  failedPages: [],
  candidatesCount: 4,
  warnings: [],
  documents: [{ documentId: 'doc-pptx-1', title: '信号与系统', status: 'enriched', detectedPages: [2, 3], extractedPages: [2, 3] }],
};

function makeGenerationJob(extra = {}) {
  return {
    id: 'gen-vision-1',
    type: 'generate',
    kind: 'quiz',
    status: 'complete',
    deckTitle: '信号与系统第 1 章',
    requestedTotal: 8,
    savedCount: 8,
    startedAt: iso(10),
    finishedAt: iso(15),
    ...extra,
  };
}

// ---------------------------------------------------------------------------
// Case 1: Backend snapshot & job-contract plumbing
// ---------------------------------------------------------------------------

test('Case 1: presentGeneration and jobContract preserve vision, visionWarning, detail.vision, and detail.warnings across console helpers', () => {
  const view = makeGenerationJob({
    vision: DEGRADED_VISION,
    visionWarning: DEGRADED_VISION.warnings[0],
  });
  const observed = {
    legacyId: view.id,
    status: 'complete',
    startedAt: view.startedAt,
    finishedAt: view.finishedAt,
    attemptId: 'att-1',
    calls: [],
  };

  const presented = presentGeneration(view, new Map())(observed);
  assert.deepEqual(presented.legacy.vision, DEGRADED_VISION, 'presentGeneration legacy keeps vision');
  assert.equal(presented.legacy.visionWarning, DEGRADED_VISION.warnings[0], 'presentGeneration legacy keeps visionWarning');
  assert.deepEqual(presented.detail.vision, DEGRADED_VISION, 'presentGeneration detail keeps vision');
  assert.deepEqual(presented.detail.warnings, DEGRADED_VISION.warnings, 'presentGeneration detail exposes warnings');

  const contract = jobContract(view);
  assert.deepEqual(contract.detail.vision, DEGRADED_VISION);
  assert.deepEqual(contract.detail.warnings, DEGRADED_VISION.warnings);

  // taskFacts, CompactJobCard cardLine, and LogPanel noticeLine all surface the warning automatically
  m.setUiLanguage('zh');
  try {
    const factsZh = m.taskFacts(view);
    const noticeFactZh = factsZh.find((f) => f.key === 'warnings');
    assert.equal(noticeFactZh?.value, '1 条', 'taskFacts reports 1 warning in zh');
    assert.match(m.cardLine(view), /1 条提醒/, 'CompactJobCard cardLine reports 1 warning');
    assert.match(m.noticeLine(contract), /不支持看图/, 'LogPanel noticeLine surfaces the vision warning');

    m.setUiLanguage('en');
    const factsEn = m.taskFacts(view);
    const noticeFactEn = factsEn.find((f) => f.key === 'warnings');
    assert.equal(noticeFactEn?.value, '1', 'taskFacts reports 1 warning in en');
    assert.match(m.cardLine(view), /1 notice/, 'CompactJobCard cardLine reports 1 notice in en');
  } finally {
    m.setUiLanguage('zh');
  }

  // Fallback: visionWarning without vision.warnings (or whitespace-only vision.warnings) still populates detail.warnings without duplicating existing job.warnings
  const fallbackJob = makeGenerationJob({
    warnings: ['已有提醒'],
    vision: { ...DEGRADED_VISION, warnings: ['   ', ''] },
    visionWarning: '视觉识图降级提示',
  });
  const fallbackContract = jobContract(fallbackJob);
  assert.deepEqual(fallbackContract.detail.warnings, ['已有提醒', '视觉识图降级提示']);

  // Clean / non-vision job emits NO spurious detail.vision or detail.warnings
  const cleanView = makeGenerationJob({ id: 'gen-clean-1' });
  const cleanPresented = presentGeneration(cleanView, new Map())({ ...observed, legacyId: cleanView.id });
  assert.equal('vision' in cleanPresented.legacy, false, 'clean job legacy has no vision');
  assert.equal('visionWarning' in cleanPresented.legacy, false, 'clean job legacy has no visionWarning');
  assert.equal('vision' in cleanPresented.detail, false, 'clean job detail has no vision');
  assert.equal('warnings' in cleanPresented.detail, false, 'clean job detail has no spurious warnings');

  // Enriched vision job with zero warnings preserves detail.vision but emits NO spurious warnings
  const enrichedContract = jobContract(makeGenerationJob({ id: 'gen-enriched-1', vision: ENRICHED_VISION }));
  assert.deepEqual(enrichedContract.detail.vision, ENRICHED_VISION);
  assert.equal('warnings' in enrichedContract.detail, false, 'enriched job with empty warnings emits no detail.warnings');
});

// ---------------------------------------------------------------------------
// Case 2: Log event formatting (zh & en)
// ---------------------------------------------------------------------------

test('Case 2: eventText and logLines localize vision-unsupported, vision-partial, and vision-enriched in zh & en without leaking raw codes', () => {
  const events = [
    {
      id: 'ev-1',
      at: iso(11),
      level: 'warn',
      code: 'vision-unsupported',
      args: { detected: 3, extracted: 0, pages: [2, 3, 5] },
      text: DEGRADED_VISION.warnings[0],
    },
    {
      id: 'ev-2',
      at: iso(12),
      level: 'warn',
      code: 'vision-partial',
      args: { detected: 3, extracted: 1, pages: [2, 3, 4] },
      text: PARTIAL_VISION.warnings[0],
    },
    {
      id: 'ev-3',
      at: iso(13),
      level: 'info',
      code: 'vision-enriched',
      args: { count: 2, pages: [2, 3], candidates: 4 },
    },
    {
      id: 'ev-4',
      at: iso(14),
      level: 'info',
      code: 'vision-enriched',
      // missing args edge case — must still never leak raw code
    },
  ];

  const contract = jobContract(makeGenerationJob({ events }));

  try {
    m.setUiLanguage('zh');
    const unsupZh = m.eventText(events[0]);
    const partialZh = m.eventText(events[1]);
    const enrichedZh = m.eventText(events[2]);
    const enrichedEmptyZh = m.eventText(events[3]);

    assert.match(unsupZh, /图片\/公式/);
    assert.match(unsupZh, /切换支持视觉的模型/);
    assert.match(unsupZh, /导出为 PDF/);
    assert.match(partialZh, /1 \/ 3|部分/);
    assert.match(enrichedZh, /2 页/);
    assert.match(enrichedZh, /2–3/);
    assert.doesNotMatch(enrichedZh, /vision-enriched/);
    assert.doesNotMatch(enrichedEmptyZh, /vision-enriched/);
    assert.ok(enrichedEmptyZh.length > 0);

    const linesZh = m.logLines(contract, 'all');
    assert.ok(linesZh.some((line) => line.kind === 'vision-enriched' && !line.text.includes('vision-enriched') && line.text.includes('2 页')));

    m.setUiLanguage('en');
    const unsupEn = m.eventText(events[0]);
    const partialEn = m.eventText(events[1]);
    const enrichedEn = m.eventText(events[2]);
    const enrichedEmptyEn = m.eventText(events[3]);

    assert.match(unsupEn, /vision-capable model/i);
    assert.match(unsupEn, /export.*PDF/i);
    assert.doesNotMatch(unsupEn, /[\u4e00-\u9fff]/, 'zh characters must not leak into en vision-unsupported');
    assert.match(partialEn, /1 \/ 3|partially|PDF/i);
    assert.doesNotMatch(partialEn, /[\u4e00-\u9fff]/, 'zh characters must not leak into en vision-partial');
    assert.match(enrichedEn, /2.*slide|visual/i);
    assert.doesNotMatch(enrichedEn, /vision-enriched/);
    assert.doesNotMatch(enrichedEn, /[\u4e00-\u9fff]/, 'zh characters must not leak into en vision-enriched');
    assert.doesNotMatch(enrichedEmptyEn, /vision-enriched/);
    assert.doesNotMatch(enrichedEmptyEn, /[\u4e00-\u9fff]/);

    // Singular EN pluralization: 1 slide + 1 candidate point
    const singularEn = m.eventText({ code: 'vision-enriched', args: { count: 1, pages: [3], candidates: 1 } });
    assert.match(singularEn, /Read 1 visual slide via the vision model \(slide 3\), adding 1 candidate knowledge point\./);
  } finally {
    m.setUiLanguage('zh');
  }
});

// ---------------------------------------------------------------------------
// Case 3: TaskConsole UI (zh & en)
// ---------------------------------------------------------------------------

test('Case 3: TaskConsole visibly renders [data-task-vision] for degraded/partial ended jobs and omits it for clean/enriched jobs', () => {
  const renderConsole = (job, language = 'zh') => {
    m.setUiLanguage(language);
    try {
      const data = { jobs: [job], drafts: [], decks: [] };
      return renderToStaticMarkup(inApp(m, React.createElement(m.TaskConsole, {
        data,
        openers: { resultOf: () => null },
      }), { data, app: { lib: { taskFocus: null } } }));
    } finally {
      m.setUiLanguage('zh');
    }
  };

  // Degraded (model-no-vision) ended job — warning visible directly in Detail (not hidden inside closed 运行记录)
  const degradedJob = makeGenerationJob({ vision: DEGRADED_VISION, visionWarning: DEGRADED_VISION.warnings[0] });
  const htmlDegradedZh = renderConsole(degradedJob, 'zh');
  const beforeLogZh = htmlDegradedZh.slice(0, htmlDegradedZh.indexOf('运行记录'));
  assert.match(beforeLogZh, /data-task-vision/, 'degraded job renders [data-task-vision] above/outside folded 运行记录');
  assert.match(beforeLogZh, /切换支持视觉的模型/);
  assert.match(beforeLogZh, /导出为 PDF/);

  const htmlDegradedEn = renderConsole(degradedJob, 'en');
  assert.match(htmlDegradedEn, /data-task-vision/);
  assert.match(htmlDegradedEn, /vision-capable model/i);
  assert.match(htmlDegradedEn, /PDF/i);

  // Partial vision ended job
  const partialJob = makeGenerationJob({ id: 'gen-partial-1', vision: PARTIAL_VISION, visionWarning: PARTIAL_VISION.warnings[0] });
  const htmlPartialZh = renderConsole(partialJob, 'zh');
  assert.match(htmlPartialZh, /data-task-vision/);
  assert.match(htmlPartialZh, /3–4/);

  const htmlPartialEn = renderConsole(partialJob, 'en');
  assert.match(htmlPartialEn, /data-task-vision/);
  assert.match(htmlPartialEn, /3–4/);

  // Clean job (no vision) -> NO [data-task-vision]
  const cleanHtml = renderConsole(makeGenerationJob({ id: 'gen-clean-2' }), 'zh');
  assert.doesNotMatch(cleanHtml, /data-task-vision/);

  // Enriched job with zero warnings -> NO [data-task-vision]
  const enrichedHtml = renderConsole(makeGenerationJob({ id: 'gen-enriched-2', vision: ENRICHED_VISION }), 'zh');
  assert.doesNotMatch(enrichedHtml, /data-task-vision/);
});

// ---------------------------------------------------------------------------
// Case 4: Draft UI (zh & en)
// ---------------------------------------------------------------------------

test('Case 4: Draft renders <Banner data-draft-vision> inside .draft-notices for degraded/partial vision and omits it for clean/enriched drafts', () => {
  const card = (id, prompt) => ({ id, kind: 'quiz', topic: 't', prompt, answer: 'a', hint: 'h', explanation: 'e', misconception: 'x', options: [], citations: [] });
  const renderDraft = (vision, language = 'zh') => {
    const draft = {
      id: 'd-vision-1',
      title: '信号与系统草稿',
      draftVersion: 2,
      cards: [card('c1', '傅里叶变换的性质是什么？')],
      editorial: {
        requested: 1,
        generation: { sourceIds: ['s1'], kind: 'quiz' },
        reviewedCards: {},
        ...(vision !== undefined ? { vision } : {}),
      },
    };
    const data = { sources: [{ id: 's1', title: 'S1' }], decks: [], drafts: [draft], jobs: [], modelReady: true, runs: [] };
    m.setUiLanguage(language);
    try {
      m.forgetCoverage();
      seedView(m, draftView({ draftId: 'd-vision-1', draftVersion: 2, covered: ['r1.p1'] }));
      return renderToStaticMarkup(inApp(m, React.createElement(m.Draft, {
        data,
        draft,
        draftLoaded: JSON.stringify(draft),
        setDraft: noop,
        draftText: '',
        setDraftText: noop,
        jsonMode: false,
        setJsonMode: noop,
        openDraft: noop,
        onOpenPublished: noop,
        onStartPublished: noop,
        clearRecovery: noop,
        setPage: noop,
        setModal: noop,
        blankCard: noop,
        patchCard: noop,
        parseDraft: JSON.parse,
        topUpDraft: noop,
      }), { data }));
    } finally {
      m.setUiLanguage('zh');
    }
  };

  // Degraded vision -> Banner inside .draft-notices
  const degradedZh = renderDraft(DEGRADED_VISION, 'zh');
  const noticesStart = degradedZh.indexOf('class="draft-notices"');
  const coverageStart = degradedZh.indexOf('data-coverage-summary');
  const noticesSliceZh = degradedZh.slice(noticesStart, coverageStart);
  assert.match(noticesSliceZh, /data-draft-vision/, 'degraded draft shows [data-draft-vision] inside .draft-notices');
  assert.match(noticesSliceZh, /sh-banner--warning/);
  assert.match(noticesSliceZh, /切换支持视觉的模型/);

  const degradedEn = renderDraft(DEGRADED_VISION, 'en');
  assert.match(degradedEn, /data-draft-vision/);
  assert.match(degradedEn, /vision-capable model/i);

  // Partial vision -> Banner inside .draft-notices
  const partialZh = renderDraft(PARTIAL_VISION, 'zh');
  assert.match(partialZh, /data-draft-vision/);
  assert.match(partialZh, /3–4/);

  const partialEn = renderDraft(PARTIAL_VISION, 'en');
  assert.match(partialEn, /data-draft-vision/);
  assert.match(partialEn, /PDF/i);

  // Clean draft (no vision) -> NO [data-draft-vision]
  const cleanHtml = renderDraft(undefined, 'zh');
  assert.doesNotMatch(cleanHtml, /data-draft-vision/);

  // Enriched draft with zero warnings -> NO warning Banner [data-draft-vision], shows quiet summary in 生成详情
  const enrichedHtml = renderDraft(ENRICHED_VISION, 'zh');
  assert.doesNotMatch(enrichedHtml, /data-draft-vision/);
  assert.match(enrichedHtml.slice(enrichedHtml.indexOf('draft-generation-details')), /data-vision-enriched/);
});

// ---------------------------------------------------------------------------
// Case 5: Generate pre-gen helper & interactive UI behavior (zh & en)
// ---------------------------------------------------------------------------

test('Case 5a: selectedVisualPptxInfo and preGenVisionWarning detect selected visual PPTX slides and ignore PDF/text/unselected sources', async () => {
  const v = await loadUi(`
    export { selectedVisualPptxInfo, preGenVisionWarning } from './ui/vision-copy.js';
    export { setUiLanguage } from './ui/i18n.js';
  `);

  const sources = [
    { id: 'pptx-1', title: 'Lecture · p.1', text: 'Intro text', document: { format: 'pptx', materialId: 'doc-pptx', materialRevision: 1, page: 1, hasImages: false } },
    { id: 'pptx-2', title: 'Lecture · p.2', text: 'Fig', document: { format: 'pptx', materialId: 'doc-pptx', materialRevision: 1, page: 2, hasImages: true, omittedVisuals: ['image'] } },
    { id: 'pptx-3', title: 'Lecture · p.3', text: 'Already read', document: { format: 'pptx', materialId: 'doc-pptx', materialRevision: 1, page: 3, hasImages: true, visualExtracted: true } },
    { id: 'pptx-unselected', title: 'Other · p.1', text: 'Img', document: { format: 'pptx', materialId: 'doc-other', materialRevision: 1, page: 1, hasImages: true } },
    { id: 'pdf-1', title: 'Book · p.1', text: 'PDF page', document: { format: 'pdf', materialId: 'doc-pdf', page: 1, hasImages: true } },
    { id: 'txt-1', title: 'Notes.md', text: 'Plain notes' },
  ];
  const documents = [
    { id: 'doc-pptx', currentRevision: 1, versions: [{ revision: 1, sourceIds: ['pptx-1', 'pptx-2', 'pptx-3'], skippedPages: [4, 5] }] },
  ];

  // Text + PDF only -> false
  const nonPptx = v.selectedVisualPptxInfo(sources, ['pdf-1', 'txt-1'], { documents });
  assert.equal(nonPptx.hasVisualSlides, false, 'ignores PDF with hasImages and plain text');
  assert.equal(nonPptx.slideCount, 0);

  // Text-only PPTX slide or already-extracted PPTX slide (partial selection, not whole doc) -> false
  const cleanPptx = v.selectedVisualPptxInfo(sources, ['pptx-1', 'pptx-3'], { documents });
  assert.equal(cleanPptx.hasVisualSlides, false, 'ignores text-only and already visualExtracted PPTX slides');

  // Unselected visual PPTX slide is ignored
  assert.equal(v.selectedVisualPptxInfo(sources, ['txt-1'], { documents }).hasVisualSlides, false);

  // Single visual PPTX slide selected -> true, count 1
  const singleVisual = v.selectedVisualPptxInfo(sources, ['pptx-2'], { documents });
  assert.equal(singleVisual.hasVisualSlides, true);
  assert.equal(singleVisual.slideCount, 1);

  // Whole PPTX document selected -> detects both visual page 2 and skippedPages [4, 5]
  const wholeDoc = v.selectedVisualPptxInfo(sources, ['pptx-1', 'pptx-2', 'pptx-3'], { documents });
  assert.equal(wholeDoc.hasVisualSlides, true);
  assert.equal(wholeDoc.slideCount, 3);
  assert.deepEqual(wholeDoc.skippedPages, [4, 5]);

  // Real snapshotSources() shape (no data.documents; skippedPages stamped onto the first active source of materialId):
  // strictly mirrors backend scopeOf() — skippedPages count ONLY when all active sources of that materialId are selected AND wholeVisualDocumentIds allows it.
  const snapshotShapedSources = [
    { id: 'snap-p1', title: 'Deck · p.1', text: 'Text only', document: { format: 'pptx', materialId: 'doc-snap', materialRevision: 1, page: 1, skippedPages: [3, 4] } },
    { id: 'snap-p2', title: 'Deck · p.2', text: 'More text', document: { format: 'pptx', materialId: 'doc-snap', materialRevision: 1, page: 2 } },
  ];
  assert.equal(
    v.selectedVisualPptxInfo(snapshotShapedSources, ['snap-p1'], { wholeVisualDocumentIds: [] }).hasVisualSlides,
    false,
    'partial page selection of first source with stamped skippedPages does not trigger vision warning',
  );
  assert.equal(
    v.selectedVisualPptxInfo(snapshotShapedSources, ['snap-p1', 'snap-p2'], { wholeVisualDocumentIds: [] }).hasVisualSlides,
    false,
    'all pages selected as page selection (wholeVisualDocumentIds: []) does not include document-level skippedPages',
  );
  assert.equal(
    v.selectedVisualPptxInfo(snapshotShapedSources, ['snap-p1'], { wholeVisualDocumentIds: ['doc-snap'] }).hasVisualSlides,
    false,
    'AND guard: partial selection even with wholeVisualDocumentIds naming doc does not include skippedPages',
  );
  const snapWhole = v.selectedVisualPptxInfo(snapshotShapedSources, ['snap-p1', 'snap-p2'], { wholeVisualDocumentIds: ['doc-snap'] });
  assert.equal(snapWhole.hasVisualSlides, true, 'whole-doc selection includes stamped skippedPages');
  assert.deepEqual(snapWhole.skippedPages, [3, 4]);
  assert.equal(snapWhole.slideCount, 2);

  // Single-readable-page PPTX with skippedPages: page selection (wholeVisualDocumentIds: []) -> false, whole doc -> true
  const oneReadablePage = [
    { id: 'one-p1', title: 'Single · p.1', text: 'Cover', document: { format: 'pptx', materialId: 'doc-one', materialRevision: 1, page: 1, skippedPages: [2] } },
  ];
  assert.equal(
    v.selectedVisualPptxInfo(oneReadablePage, ['one-p1'], { wholeVisualDocumentIds: [] }).hasVisualSlides,
    false,
    '1-readable-page PPTX selected as page selection does not include skippedPages',
  );
  assert.equal(
    v.selectedVisualPptxInfo(oneReadablePage, ['one-p1'], { wholeVisualDocumentIds: ['doc-one'] }).hasVisualSlides,
    true,
    '1-readable-page PPTX explicitly selected as whole document includes skippedPages',
  );

  // documents fallback also obeys AND with explicit wholeVisualDocumentIds: []
  assert.equal(
    v.selectedVisualPptxInfo(
      [
        { id: 'pptx-a', title: 'L · p.1', text: 'A', document: { format: 'pptx', materialId: 'doc-a', page: 1 } },
      ],
      ['pptx-a'],
      { documents: [{ id: 'doc-a', currentRevision: 1, versions: [{ revision: 1, sourceIds: ['pptx-a'], skippedPages: [2] }] }], wholeVisualDocumentIds: [] },
    ).hasVisualSlides,
    false,
    'documents fallback respects explicit empty wholeVisualDocumentIds',
  );

  // Source-level skippedPages without materialId (standalone fixture, wholeVisualDocumentIds omitted)
  const withInlineSkipped = v.selectedVisualPptxInfo([
    { id: 's-inline', title: 'Deck · p.1', text: 'Text', document: { format: 'pptx', page: 1, skippedPages: [2] } },
  ], ['s-inline']);
  assert.equal(withInlineSkipped.hasVisualSlides, true);
  assert.equal(withInlineSkipped.slideCount, 1);

  // Localized zh & en guidance (including singular 1-slide EN copy)
  try {
    v.setUiLanguage('zh');
    assert.equal(v.preGenVisionWarning(nonPptx), '');
    const warnZh = v.preGenVisionWarning(wholeDoc);
    assert.match(warnZh, /3 页/);
    assert.match(warnZh, /切换支持视觉的模型/);
    assert.match(warnZh, /导出为 PDF/);

    v.setUiLanguage('en');
    const warnEn = v.preGenVisionWarning(wholeDoc);
    assert.match(warnEn, /3 image\/formula-heavy slides/);
    assert.match(warnEn, /vision-capable model/i);
    assert.match(warnEn, /PDF/i);
    assert.doesNotMatch(warnEn, /[\u4e00-\u9fff]/);

    const warnSingleEn = v.preGenVisionWarning(singleVisual);
    assert.match(warnSingleEn, /1 image\/formula-heavy slide,/);
  } finally {
    v.setUiLanguage('zh');
  }
});

test('Case 5b: mounting Generate probes chat.model.images only for visual PPTX selections and renders [data-generate-vision-warn] iff takes === false', async () => {
  await withBrowserGlobals(async () => {
    const harness = await loadInteractiveUi(`
      export { AppContext } from './ui/app/app-context.js';
      export { StudyServicesContext } from './ui/study-context.jsx';
      export { default as Generate } from './ui/Generate.jsx';
      export { setUiLanguage } from './ui/i18n.js';
    `);
    const { exports: E, React: HReact, mount } = harness;

    const pptxVisualSource = {
      id: 'pptx-vis-1',
      title: '信号与系统 · p.2',
      text: '图 1',
      document: { format: 'pptx', materialId: 'doc-1', materialRevision: 1, page: 2, hasImages: true, omittedVisuals: ['image'] },
    };
    const textOnlySource = {
      id: 'txt-only-1',
      title: '课堂笔记.md',
      text: '这是一段足够长的纯文本课堂笔记，不包含 PPTX 视觉幻灯片。',
    };

    const baseGen = {
      kind: 'quiz',
      kinds: ['quiz'],
      count: 6,
      difficulty: 'medium',
      focus: '',
      notation: 'auto',
      role: '',
      learnerLevel: '',
      coverageLevel: 'standard',
      customCount: '',
      depth: 'standard',
      tokenBudget: '',
    };

    async function mountGenerate({
      sources,
      selectedSources,
      takes,
      onProbe,
      genSource = 'files',
      model = { ready: true, reason: 'ok', label: 'OpenAI · gpt-4', provider: 'openai', model: 'gpt-4' },
      language = 'zh',
    }) {
      const calls = [];
      let state = { sources, selectedSources, genSource, model };
      const call = async (action, args) => {
        calls.push({ action, args });
        if (action === 'chat.model.images') return onProbe ? onProbe(args) : { takes };
        if (action === 'coach.profile') return { goal: '' };
        if (action === 'index.coverage') return { documents: {} };
        if (action === 'retrieval.status') return { available: false };
        if (action === 'generate.estimate') return { coverage: { goal: 6, goalLow: 4 }, calls: 2, tokens: { low: 1000, high: 2000 } };
        return {};
      };
      E.setUiLanguage(language);
      const study = {
        call,
        act: async () => undefined,
        busy: false,
        notify: noop,
        askInChat: noop,
        host: {},
        openSettings: noop,
        navigate: noop,
        openModal: noop,
      };
      const renderTree = () => {
        const data = {
          root: '/tmp/lib',
          sources: state.sources,
          decks: [],
          drafts: [],
          jobs: [],
          courses: [],
          modelReady: state.model.ready,
          model: state.model,
          settings: {},
        };
        const appValue = fakeApp({ data, call });
        return HReact.createElement(
          E.StudyServicesContext.Provider,
          { value: study },
          HReact.createElement(
            E.AppContext.Provider,
            { value: appValue },
            HReact.createElement(E.Generate, {
              data,
              running: false,
              openDraft: noop,
              setPage: noop,
              genSource: state.genSource,
              setGenSource: noop,
              gen: baseGen,
              setGen: noop,
              selectedSources: state.selectedSources,
              setSelectedSources: noop,
              setModal: noop,
              initialRetrieval: { available: false },
            }),
          ),
        );
      };
      const mounted = mount(renderTree);
      await mounted.flush(6);
      const update = async (patch) => {
        state = { ...state, ...patch };
        mounted.rerender(renderTree);
        await mounted.flush(6);
      };
      return { mounted, calls, update };
    }

    try {
      // 1. Visual PPTX + model takes === false -> warning renders in zh and en
      const rFalseZh = await mountGenerate({ sources: [pptxVisualSource], selectedSources: ['pptx-vis-1'], takes: false, language: 'zh' });
      const warnNodeZh = rFalseZh.mounted.find((n) => n.props && 'data-generate-vision-warn' in n.props);
      assert.ok(warnNodeZh, 'renders [data-generate-vision-warn] when visual PPTX selected and takes === false');
      assert.match(rFalseZh.mounted.text(warnNodeZh), /切换支持视觉的模型/);
      assert.match(rFalseZh.mounted.text(warnNodeZh), /导出为 PDF/);
      assert.ok(rFalseZh.calls.some((c) => c.action === 'chat.model.images' && c.args?.provider === 'openai' && c.args?.model === 'gpt-4'));
      rFalseZh.mounted.unmount();

      const rFalseEn = await mountGenerate({ sources: [pptxVisualSource], selectedSources: ['pptx-vis-1'], takes: false, language: 'en' });
      const warnNodeEn = rFalseEn.mounted.find((n) => n.props && 'data-generate-vision-warn' in n.props);
      assert.ok(warnNodeEn, 'renders [data-generate-vision-warn] in English');
      assert.match(rFalseEn.mounted.text(warnNodeEn), /vision-capable model/i);
      assert.doesNotMatch(rFalseEn.mounted.text(warnNodeEn), /[\u4e00-\u9fff]/);
      rFalseEn.mounted.unmount();

      // 2. Visual PPTX + model takes === true -> NO warning
      const rTrue = await mountGenerate({ sources: [pptxVisualSource], selectedSources: ['pptx-vis-1'], takes: true });
      assert.equal(rTrue.mounted.find((n) => n.props && 'data-generate-vision-warn' in n.props), null, 'no warning when takes === true');
      rTrue.mounted.unmount();

      // 3. Visual PPTX + model takes === null (unknown capability) -> NO warning
      const rNull = await mountGenerate({ sources: [pptxVisualSource], selectedSources: ['pptx-vis-1'], takes: null });
      assert.equal(rNull.mounted.find((n) => n.props && 'data-generate-vision-warn' in n.props), null, 'no warning when takes === null');
      rNull.mounted.unmount();

      // 4. Text-only source -> NO warning AND does not even probe chat.model.images
      const rText = await mountGenerate({ sources: [textOnlySource], selectedSources: ['txt-only-1'], takes: false });
      assert.equal(rText.mounted.find((n) => n.props && 'data-generate-vision-warn' in n.props), null, 'no warning for text-only sources');
      assert.equal(rText.calls.some((c) => c.action === 'chat.model.images'), false, 'skips chat.model.images probe when no visual PPTX selected');
      rText.mounted.unmount();

      // 5. Non-files tab (json) or missing provider/model -> skips probe & shows NO warning
      const rJsonTab = await mountGenerate({ sources: [pptxVisualSource], selectedSources: ['pptx-vis-1'], takes: false, genSource: 'json' });
      assert.equal(rJsonTab.calls.some((c) => c.action === 'chat.model.images'), false, 'skips chat.model.images probe off the files tab');
      assert.equal(rJsonTab.mounted.find((n) => n.props && 'data-generate-vision-warn' in n.props), null);
      rJsonTab.mounted.unmount();

      const rNoRoute = await mountGenerate({
        sources: [pptxVisualSource],
        selectedSources: ['pptx-vis-1'],
        takes: false,
        model: { ready: true, reason: 'ok', label: 'Legacy', provider: '', model: '' },
      });
      assert.equal(rNoRoute.calls.some((c) => c.action === 'chat.model.images'), false, 'skips chat.model.images probe when provider/model are absent');
      rNoRoute.mounted.unmount();

      // 6. Stale async response suppression across route switch & PPTX deselection
      const resolvers = [];
      const rStale = await mountGenerate({
        sources: [pptxVisualSource, textOnlySource],
        selectedSources: ['pptx-vis-1'],
        onProbe: (args) => new Promise((resolve) => { resolvers.push({ args, resolve }); }),
        model: { ready: true, reason: 'ok', label: 'OpenAI · gpt-text', provider: 'openai', model: 'gpt-text' },
      });
      assert.equal(resolvers.length, 1, 'initial probe fired for route A');
      // Switch to vision-capable route B before route A resolves
      await rStale.update({
        model: { ready: true, reason: 'ok', label: 'Anthropic · claude-vision', provider: 'anthropic', model: 'claude-vision' },
      });
      assert.equal(resolvers.length, 2, 'second probe fired for route B');
      // Resolve route B as vision-capable, then resolve STALE route A as { takes: false }
      resolvers[1].resolve({ takes: true });
      await rStale.mounted.flush(6);
      resolvers[0].resolve({ takes: false });
      await rStale.mounted.flush(6);
      assert.equal(
        rStale.mounted.find((n) => n.props && 'data-generate-vision-warn' in n.props),
        null,
        'stale takes:false from prior route must never overwrite active vision-capable route',
      );
      // Switch back to a slow non-vision route C, then deselect PPTX before C resolves
      await rStale.update({
        model: { ready: true, reason: 'ok', label: 'DeepSeek · text-only', provider: 'deepseek', model: 'text-only' },
      });
      assert.equal(resolvers.length, 3);
      await rStale.update({ selectedSources: ['txt-only-1'] });
      resolvers[2].resolve({ takes: false });
      await rStale.mounted.flush(6);
      assert.equal(
        rStale.mounted.find((n) => n.props && 'data-generate-vision-warn' in n.props),
        null,
        'stale takes:false after deselecting visual PPTX must not render warning',
      );
      rStale.mounted.unmount();
    } finally {
      E.setUiLanguage('zh');
    }
  });
});

// Behavioral regression tests for GitHub Issue #2394:
// TUI GeneratePathModal -> GenerateView Web/Desktop parity:
//   1. Exact per-step sourceIds isolation (multi-doc: applying Doc B p.1-5 never leaks Doc A p.1-5)
//   2. Exact non-preset targetCount preservation (local step count 13 & AI-refined count 12)
//   3. Clean manual override clearing ([n], [p], [Space]/[a], [c])
// Run: node --test packages/studyhub-tui/tests/tui-generate-path-parity.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { render } from 'ink';
import React from 'react';
import { StudyService } from '../../../lib/service.js';
import {
  UNICODE_UI_CHROME_RE,
  createTempTracker,
  createVirtualTty,
  disposeTerminalPool,
  distDir,
  loadDistRuntime,
} from './helpers/virtual-tty.mjs';

const runtime = await loadDistRuntime();
const { StudyHubTuiApp, createTuiHost, saveTuiPreferences } = runtime;
assert.ok(StudyHubTuiApp, 'dist/ must export StudyHubTuiApp');
assert.ok(createTuiHost, 'dist/ must export createTuiHost');

const distFiles = (await readdir(distDir)).filter((f) => f.endsWith('.mjs') && f !== 'cli.mjs');
const storeFile = distFiles.find((f) => f.startsWith('store-') && f.endsWith('.mjs'));
assert.ok(storeFile, 'dist/ must include store-*.mjs');
const { useTuiStore, DEFAULT_PREFERENCES } = await import(pathToFileURL(join(distDir, storeFile)).href);

const genViewChunk = distFiles.find((f) => f.startsWith('GenerateView-') && f.endsWith('.mjs'));
assert.ok(genViewChunk, `dist/ must emit GenerateView-*.mjs chunk, found: ${distFiles.join(', ')}`);
const { resolveEffectiveSourceIds, resolveTargetCountSelection } = await import(
  pathToFileURL(join(distDir, genViewChunk)).href
);
assert.equal(typeof resolveEffectiveSourceIds, 'function', `${genViewChunk} must export resolveEffectiveSourceIds`);
assert.equal(typeof resolveTargetCountSelection, 'function', `${genViewChunk} must export resolveTargetCountSelection`);

const pathModalChunk = distFiles.find((f) => f.startsWith('GeneratePathModal-') && f.endsWith('.mjs'));
assert.ok(pathModalChunk, `dist/ must emit lazy GeneratePathModal-*.mjs chunk, found: ${distFiles.join(', ')}`);
const pathModalChunkCode = fs.readFileSync(join(distDir, pathModalChunk), 'utf8');
assert.equal(/\bmarked\b/.test(pathModalChunkCode), false, `${pathModalChunk} must stay marked-free`);
const { buildLocalPathSteps, mergePathRefinement } = await import(
  pathToFileURL(join(distDir, pathModalChunk)).href
);
assert.equal(typeof buildLocalPathSteps, 'function', `${pathModalChunk} must export buildLocalPathSteps`);
assert.equal(typeof mergePathRefinement, 'function', `${pathModalChunk} must export mergePathRefinement`);

const PREV_DSH_HOME = process.env.DSH_HOME;
const temps = createTempTracker('studyhub-tui-genpath-parity-');

after(async () => {
  disposeTerminalPool();
  if (PREV_DSH_HOME === undefined) delete process.env.DSH_HOME;
  else process.env.DSH_HOME = PREV_DSH_HOME;
  await temps.cleanup();
});

function resetTuiStore(language = 'en', asciiMode = true) {
  useTuiStore.setState({
    page: 'library',
    navContext: {},
    history: [],
    snapshot: null,
    binding: null,
    config: null,
    desktopConfig: null,
    loading: false,
    refreshing: false,
    lastError: null,
    toasts: [],
    footerHints: [],
    commandPaletteOpen: false,
    helpOpen: false,
    coursePickerOpen: false,
    inboxOpen: false,
    notificationHistoryOpen: false,
    voicePackOpen: false,
    showLaunchpad: false,
    inputCaptured: false,
    activeRunId: null,
    preferences: {
      ...DEFAULT_PREFERENCES,
      recentCommands: [...DEFAULT_PREFERENCES.recentCommands],
      language,
      asciiMode,
    },
  });
}

function makeDocGroup(key, title, idPrefix, pageCount, charsPerPage) {
  const sourceIds = Array.from({ length: pageCount }, (_, i) => `${idPrefix}-p${i + 1}`);
  return {
    key,
    title,
    format: 'pdf',
    pageCount,
    sourceIds,
    pages: sourceIds.map((sourceId, i) => ({
      sourceId,
      page: i + 1,
      title: `${title} · p. ${i + 1}`,
      chars: charsPerPage,
    })),
    courses: ['Algorithms'],
    cardCount: 0,
    chars: pageCount * charsPerPage,
    pinned: false,
    archived: false,
  };
}

async function seedTwoDocLibrary(root) {
  await mkdir(root, { recursive: true });
  const service = new StudyService(root);
  await service.call('snapshot');
  const docAIds = [];
  const docBIds = [];
  const pad4000 = 'A'.repeat(3950);
  const pad1200 = 'B'.repeat(1150);

  await service.store.update((state) => {
    state.courses = Array.isArray(state.courses) ? state.courses : [];
    if (!state.courses.some((c) => c.name === 'Algorithms')) {
      state.courses.push({ name: 'Algorithms', createdAt: '2026-10-01T00:00:00.000Z' });
    }
    for (let p = 1; p <= 25; p += 1) {
      const id = `docA-p${p}`;
      docAIds.push(id);
      state.sources.push({
        id,
        title: `Doc A · p. ${p}`,
        createdAt: `2026-10-01T00:${String(p).padStart(2, '0')}:00.000Z`,
        courses: ['Algorithms'],
        text: `DOC_A_PAGE_${p} ${pad4000}`,
        document: {
          materialId: 'doc-a-25',
          page: p,
          totalPages: 25,
          format: 'pdf',
          origin: 'converted',
          converter: 'marker',
          filename: 'doc-a-algorithms.pdf',
          extractionVersion: 2,
        },
      });
    }
    for (let p = 1; p <= 5; p += 1) {
      const id = `docB-p${p}`;
      docBIds.push(id);
      state.sources.push({
        id,
        title: `Doc B · p. ${p}`,
        createdAt: `2026-10-02T00:${String(p).padStart(2, '0')}:00.000Z`,
        courses: ['Algorithms'],
        text: `DOC_B_PAGE_${p} ${pad1200}`,
        document: {
          materialId: 'doc-b-5',
          page: p,
          totalPages: 5,
          format: 'pdf',
          origin: 'converted',
          converter: 'marker',
          filename: 'doc-b-notes.pdf',
          extractionVersion: 2,
        },
      });
    }
  });
  return { docAIds, docBIds };
}

function spyHostCalls(host) {
  const previewCalls = [];
  const generateCalls = [];
  const origCall = host.call.bind(host);
  host.call = async (action, params) => {
    if (action === 'generate.preview') {
      previewCalls.push({
        sourceIds: Array.isArray(params?.sourceIds) ? [...params.sourceIds] : [],
        count: params?.count,
        kind: params?.kind,
        course: params?.course,
        focus: params?.focus,
      });
      return origCall(action, params);
    }
    if (action === 'generate') {
      generateCalls.push({
        sourceIds: Array.isArray(params?.sourceIds) ? [...params.sourceIds] : [],
        count: params?.count,
        kind: params?.kind,
        course: params?.course,
        focus: params?.focus,
      });
      return { ok: true, value: { jobId: `job-parity-${generateCalls.length}` } };
    }
    return origCall(action, params);
  };
  return { previewCalls, generateCalls };
}

describe('Issue #2394: TUI GeneratePathModal -> GenerateView Web/Desktop parity', () => {
  test('1) Pure planner: buildLocalPathSteps populates per-step deduped sourceIds and mergePathRefinement preserves them', () => {
    const docA = makeDocGroup('pdf:doc-a-25', 'Doc A', 'docA', 25, 4000);
    const docB = makeDocGroup('pdf:doc-b-5', 'Doc B', 'docB', 5, 1200);
    const selected = new Set([...docA.sourceIds, ...docB.sourceIds]);

    const steps = buildLocalPathSteps([docA, docB], selected);
    assert.equal(steps.length, 3, 'Doc A (25p) + Doc B (5p) must produce 3 steps');

    // Step 1: Doc A p.1-20, 80k chars -> round(80000 / 6000) = 13 questions
    assert.equal(steps[0].id, 'step-1');
    assert.equal(steps[0].pageScope, '1-20');
    assert.equal(steps[0].count, 13, '80k-char step-1 must compute exact non-preset count 13');
    assert.deepEqual(
      steps[0].sourceIds,
      docA.sourceIds.slice(0, 20),
      'step-1 sourceIds must match Doc A p.1-20 exactly',
    );

    // Step 2: Doc A p.21-25
    assert.equal(steps[1].id, 'step-2');
    assert.equal(steps[1].pageScope, '21-25');
    assert.deepEqual(steps[1].sourceIds, docA.sourceIds.slice(20, 25));

    // Step 3: Doc B p.1-5 (isolated from Doc A p.1-5!)
    assert.equal(steps[2].id, 'step-3');
    assert.equal(steps[2].pageScope, '1-5');
    assert.equal(steps[2].count, 5);
    assert.deepEqual(steps[2].sourceIds, docB.sourceIds, 'step-3 sourceIds must contain ONLY Doc B pages');

    // mergePathRefinement preserves exact sourceIds across reordering, count refinement (including 21..30), and unreferenced steps
    const refined = mergePathRefinement(steps, {
      source: 'model',
      steps: [
        {
          id: 'step-3',
          title: 'Quick Warmup (Doc B)',
          count: 12,
          focus: 'Start with concise Doc B overview',
          // Malicious/unexpected field from model must NOT overwrite base.sourceIds
          sourceIds: ['tampered-id'],
        },
        {
          id: 'step-1',
          title: 'Core Algorithms (Doc A 1-20)',
          count: 25,
          focus: 'Shortest paths & greedy proofs',
        },
        {
          id: 'step-2',
          title: 'Extended Graphs (Doc A 21-25)',
          count: 45,
        },
      ],
    });
    assert.equal(refined.length, 3);
    assert.equal(refined[0].id, 'step-3');
    assert.equal(refined[0].order, 1);
    assert.equal(refined[0].count, 12);
    assert.deepEqual(refined[0].sourceIds, docB.sourceIds, 'refined step-3 must preserve original Doc B sourceIds');

    assert.equal(refined[1].id, 'step-1');
    assert.equal(refined[1].order, 2);
    assert.equal(refined[1].count, 25, 'AI-refined count in 21..30 (25) must be preserved, not clamped to 20');
    assert.deepEqual(refined[1].sourceIds, docA.sourceIds.slice(0, 20), 'refined step-1 must preserve Doc A p.1-20 sourceIds');

    assert.equal(refined[2].id, 'step-2');
    assert.equal(refined[2].order, 3);
    assert.equal(refined[2].count, 30, 'AI-refined count > 30 must clamp to MAX_REFINED_STEP_COUNT = 30');
    assert.deepEqual(refined[2].sourceIds, docA.sourceIds.slice(20, 25), 'refined step-2 must preserve sourceIds');

    // Unreferenced step retains its original sourceIds and count
    const partialRefined = mergePathRefinement(steps, {
      source: 'model',
      steps: [{ id: 'step-1', count: 24 }],
    });
    assert.equal(partialRefined[0].count, 24);
    assert.deepEqual(partialRefined[1].sourceIds, docA.sourceIds.slice(20, 25), 'unreferenced step-2 must preserve sourceIds');
    assert.deepEqual(partialRefined[2].sourceIds, docB.sourceIds, 'unreferenced step-3 must preserve sourceIds');

    // Pure GenerateView helpers: resolveEffectiveSourceIds & resolveTargetCountSelection
    assert.deepEqual(
      resolveEffectiveSourceIds([docA, docB], selected, '1-5', steps[2].sourceIds),
      docB.sourceIds,
      'stepSourceIds isolation must return ONLY Doc B pages even when Doc A is also selected',
    );
    assert.deepEqual(
      resolveEffectiveSourceIds([docA, docB], new Set(docA.sourceIds), '1-5', steps[2].sourceIds),
      [],
      'empty stepSourceIds intersection must return [] and NEVER fall back to Doc A pages',
    );
    assert.equal(
      resolveEffectiveSourceIds([docA, docB], selected, '1-5', null).length,
      10,
      'null stepSourceIds falls back to pageScope across all selected docs (5 from Doc A + 5 from Doc B)',
    );
    assert.deepEqual(resolveTargetCountSelection(13), { countIndex: 2, customCount: 13, effectiveCount: 13 });
    assert.deepEqual(resolveTargetCountSelection(12), { countIndex: 1, customCount: 12, effectiveCount: 12 });
    assert.deepEqual(resolveTargetCountSelection(25), { countIndex: 3, customCount: 25, effectiveCount: 25 });
    assert.deepEqual(resolveTargetCountSelection(15), { countIndex: 2, customCount: null, effectiveCount: 15 });
    assert.equal(resolveTargetCountSelection(0), null);
    assert.equal(resolveTargetCountSelection(501), null);
    assert.equal(resolveTargetCountSelection(12.5), null);
  });

  test('2) PTY E2E: multi-doc isolation — applying Step 3 (Doc B p.1-5) sends ONLY Doc B sourceIds (0 Doc A pages) to preview & generate', async () => {
    const base = await temps.make('pty-multidoc-isolation');
    const env = { DSH_HOME: join(base, 'dsh-home') };
    process.env.DSH_HOME = env.DSH_HOME;
    await saveTuiPreferences({ language: 'en', asciiMode: true }, { env });
    resetTuiStore('en', true);

    const libraryRoot = join(base, 'library');
    const { docAIds, docBIds } = await seedTwoDocLibrary(libraryRoot);

    const host = await createTuiHost({
      libraryRoot,
      env,
      home: base,
      documentsDir: base,
      skipAutoProbe: true,
      language: 'en',
      injectedComplete: async () => JSON.stringify({ steps: [] }),
    });
    const { previewCalls, generateCalls } = spyHostCalls(host);

    const tty = createVirtualTty(120, 36);
    let inkInstance = null;
    try {
      inkInstance = render(React.createElement(StudyHubTuiApp, { host, asciiMode: true }), {
        stdin: tty.stdin,
        stdout: tty.stdout,
        stderr: tty.stderr,
        interactive: true,
        exitOnCtrlC: false,
        patchConsole: false,
      });
      await tty.firstFramePromise;
      await tty.waitFor(() => useTuiStore.getState().page === 'library' && Boolean(useTuiStore.getState().snapshot), {
        label: 'LibraryView ready',
      });

      // Open GenerateView ('3')
      tty.send('3');
      await tty.waitFor(
        (s) =>
          useTuiStore.getState().page === 'generate' &&
          s.includes('doc-a-algorithms.pdf') &&
          s.includes('doc-b-notes.pdf'),
        { label: 'GenerateView with both Doc A and Doc B visible' },
      );

      // Select all visible materials ('a') -> 30p selected (25p Doc A + 5p Doc B)
      tty.send('a');
      await tty.waitFor((s) => s.includes('30p'), { label: 'Both Doc A (25p) and Doc B (5p) selected = 30p' });

      // Open GeneratePathModal ('P') -> 3 steps (Doc A 1-20, Doc A 21-25, Doc B 1-5)
      tty.send('P');
      await tty.waitFor(
        (s) => s.includes('Generation Path Planner') && s.includes('p.1-20') && s.includes('p.21-25') && s.includes('p.1-5'),
        { label: 'Path planner lists 3 steps across Doc A and Doc B' },
      );

      // Navigate to Step 3 (Doc B p.1-5) one key at a time and apply with Enter
      tty.send('j');
      await tty.waitFor((s) => s.includes('Step: p.21-25'), { label: 'Cursor on Step 2 (Doc A p.21-25)' });
      tty.send('j');
      await tty.waitFor((s) => s.includes('Step: p.1-5'), { label: 'Cursor on Step 3 (Doc B p.1-5)' });

      previewCalls.length = 0;
      tty.send('\r');
      const appliedScreen = await tty.waitFor(
        (s) =>
          !s.includes('Generation Path Planner') &&
          s.includes('1-5') &&
          s.includes('step 5p') &&
          s.includes('5p'),
        { label: 'Step 3 applied with 5p scope lock' },
      );
      tty.assertHealthyScreen(appliedScreen, 120, 36, 'GenerateView after Step 3 apply');
      assert.equal(UNICODE_UI_CHROME_RE.test(appliedScreen), false, 'asciiMode=true screen must have zero Unicode UI chrome');

      // Wait for debounced generate.preview call and verify ONLY Doc B sourceIds were sent
      await tty.waitFor(() => previewCalls.length > 0, {
        timeoutMs: 4000,
        label: 'generate.preview called after Step 3 apply',
      });
      const lastPreview = previewCalls.at(-1);
      assert.deepEqual(
        lastPreview.sourceIds,
        docBIds,
        `generate.preview must send ONLY Doc B sourceIds (${docBIds.join(',')}), got: ${lastPreview.sourceIds.join(',')}`,
      );
      assert.equal(
        lastPreview.sourceIds.some((id) => docAIds.includes(id)),
        false,
        'generate.preview must contain ZERO Doc A pages when Step 3 (Doc B) is applied',
      );
      assert.equal(lastPreview.count, 5);

      // Submit generation with Ctrl+S -> verify generate receives ONLY Doc B's 5 sourceIds
      tty.send('\x13');
      await tty.waitFor(() => generateCalls.length === 1, {
        timeoutMs: 4000,
        label: 'generate RPC called on Ctrl+S',
      });
      assert.deepEqual(
        generateCalls[0].sourceIds,
        docBIds,
        `generate must receive ONLY Doc B sourceIds, got: ${generateCalls[0].sourceIds.join(',')}`,
      );
      assert.equal(
        generateCalls[0].sourceIds.some((id) => docAIds.includes(id)),
        false,
        'generate must contain ZERO Doc A pages',
      );
      assert.equal(generateCalls[0].count, 5);
    } finally {
      inkInstance?.unmount();
      inkInstance = null;
      tty.dispose();
      await host.dispose();
    }
  });

  test('3) PTY E2E: exact count preservation (local 13 & AI-refined 25/12) + 80x24 layout + manual clearing via [n], [p], [Space], [a], [c]', async () => {
    const base = await temps.make('pty-exact-count-and-clear');
    const env = { DSH_HOME: join(base, 'dsh-home') };
    process.env.DSH_HOME = env.DSH_HOME;
    await saveTuiPreferences({ language: 'en', asciiMode: true }, { env });
    resetTuiStore('en', true);

    const libraryRoot = join(base, 'library');
    const { docAIds, docBIds } = await seedTwoDocLibrary(libraryRoot);
    const docAPages1To20 = docAIds.slice(0, 20);

    const host = await createTuiHost({
      libraryRoot,
      env,
      home: base,
      documentsDir: base,
      skipAutoProbe: true,
      language: 'en',
      injectedComplete: async () =>
        JSON.stringify({
          steps: [
            {
              id: 'step-1',
              title: 'Refined Doc A Core',
              focus: 'Greedy invariants and relaxation proofs',
              count: 25,
              reason: 'Deep comprehensive first pass (21..30 parity)',
            },
            {
              id: 'step-2',
              title: 'Refined Doc A Tail',
              focus: 'Amortized edge cases',
              count: 12,
              reason: 'Targeted follow-up',
            },
          ],
        }),
    });
    const { previewCalls, generateCalls } = spyHostCalls(host);

    const tty = createVirtualTty(120, 36);
    let inkInstance = null;
    try {
      inkInstance = render(React.createElement(StudyHubTuiApp, { host, asciiMode: true }), {
        stdin: tty.stdin,
        stdout: tty.stdout,
        stderr: tty.stderr,
        interactive: true,
        exitOnCtrlC: false,
        patchConsole: false,
      });
      await tty.firstFramePromise;
      await tty.waitFor(() => useTuiStore.getState().page === 'library' && Boolean(useTuiStore.getState().snapshot), {
        label: 'LibraryView ready',
      });

      // Open GenerateView and select both documents (30p)
      tty.send('3');
      await tty.waitFor(
        (s) => useTuiStore.getState().page === 'generate' && s.includes('doc-a-algorithms.pdf') && s.includes('doc-b-notes.pdf'),
        { label: 'GenerateView ready with both docs' },
      );
      tty.send('a');
      await tty.waitFor((s) => s.includes('30p'), { label: '30p selected' });

      // A) Apply local Step 1 (Doc A p.1-20, 80k chars -> exact count 13)
      tty.send('P');
      await tty.waitFor((s) => s.includes('Generation Path Planner') && s.includes('13q'), {
        label: 'Path planner shows local Step 1 with exact count 13q',
      });

      previewCalls.length = 0;
      useTuiStore.setState({ toasts: [] });
      tty.send('\r');
      const localStep1Screen = await tty.waitFor(
        (s) =>
          !s.includes('Generation Path Planner') &&
          s.includes('13 (step)') &&
          s.includes('step 20p') &&
          useTuiStore.getState().toasts.some((toast) => toast.text.includes('13 questions')),
        { label: 'Local Step 1 displays exact count 13 (step) and step 20p' },
      );
      tty.assertHealthyScreen(localStep1Screen, 120, 36, 'GenerateView with local step count 13');
      assert.equal(UNICODE_UI_CHROME_RE.test(localStep1Screen), false, 'asciiMode=true must have zero Unicode chrome');

      await tty.waitFor(() => previewCalls.length > 0, { timeoutMs: 4000, label: 'preview for local step 1' });
      assert.equal(previewCalls.at(-1).count, 13, 'generate.preview must send exact local count 13 (not snapped to 15)');
      assert.deepEqual(
        previewCalls.at(-1).sourceIds,
        docAPages1To20,
        'generate.preview must send ONLY Doc A p.1-20 (zero Doc B pages)',
      );

      // Submit via Ctrl+S -> verify exact count 13 & Doc A p.1-20 only, and wait for TasksView paint
      tty.send('\x13');
      await tty.waitFor(
        (s) => generateCalls.length === 1 && useTuiStore.getState().page === 'tasks' && s.includes('Background Jobs'),
        { timeoutMs: 8000, label: 'generate called for local step 1 and TasksView rendered' },
      );
      assert.equal(generateCalls[0].count, 13, 'generate must receive exact count 13');
      assert.deepEqual(generateCalls[0].sourceIds, docAPages1To20, 'generate must receive ONLY Doc A p.1-20');

      // Return to GenerateView from TasksView (TasksView claims 1/2/3 for filter tabs)
      useTuiStore.getState().navigate('generate');
      await tty.waitFor(
        (s) =>
          useTuiStore.getState().page === 'generate' &&
          s.includes('doc-a-algorithms.pdf') &&
          s.includes(' 0p ') &&
          s.includes('Page Scope: all'),
        { label: 'Returned to freshly mounted GenerateView (0p)' },
      );
      tty.send('a');
      await tty.waitFor((s) => s.includes(' 30p '), { label: '30p selected for AI refinement' });

      tty.send('P');
      await tty.waitFor((s) => s.includes('Generation Path Planner'), { label: 'Path modal opened for AI refine' });
      tty.send('g');
      await tty.waitFor((s) => s.includes('AI Path Refinement'), { label: 'ConfirmDialog opened' });
      tty.send('y');
      await tty.waitFor((s) => s.includes('Refined Doc A Core') && s.includes('25q'), {
        label: 'AI-refined Step 1 shows exact count 25q (21..30 parity)',
      });

      previewCalls.length = 0;
      tty.send('\r');
      const refinedStepScreen = await tty.waitFor(
        (s) => !s.includes('Generation Path Planner') && s.includes('25 (step)') && s.includes('step 20p'),
        { label: 'AI-refined Step 1 displays exact count 25 (step) and step 20p' },
      );
      tty.assertHealthyScreen(refinedStepScreen, 120, 36, 'GenerateView with AI-refined count 25');

      // [C03] Verify narrow 80x24 layout with both stepSourceIds and customCount=25 active
      tty.resize(80, 24);
      const narrowScreen = await tty.waitFor(
        (s) => s.includes('25 (step)') && s.includes('step 20p'),
        { label: 'GenerateView healthy at 80x24 with customCount=25 and step 20p' },
      );
      tty.assertHealthyScreen(narrowScreen, 80, 24, 'GenerateView 80x24 with customCount=25 & step 20p');
      tty.resize(120, 36);
      await tty.waitFor((s) => s.includes('doc-a-algorithms.pdf') && s.includes('25 (step)'), {
        label: 'GenerateView restored to 120x36',
      });

      await tty.waitFor(() => previewCalls.length > 0, { timeoutMs: 4000, label: 'preview for AI step 25' });
      assert.equal(previewCalls.at(-1).count, 25, 'generate.preview must send exact AI-refined count 25 (not clamped to 20)');
      assert.deepEqual(previewCalls.at(-1).sourceIds, docAPages1To20, 'AI-refined step must keep exact Doc A p.1-20 sourceIds');

      // Submit AI-refined step (count 25) via Ctrl+S -> verify generate receives exact count 25 & Doc A p.1-20 only
      tty.send('\x13');
      await tty.waitFor(
        (s) => generateCalls.length === 2 && useTuiStore.getState().page === 'tasks' && s.includes('Background Jobs'),
        { timeoutMs: 8000, label: 'generate called for AI-refined step 25 and TasksView rendered' },
      );
      assert.equal(generateCalls[1].count, 25, 'generate must receive exact AI-refined count 25');
      assert.deepEqual(generateCalls[1].sourceIds, docAPages1To20, 'generate must receive ONLY Doc A p.1-20 for AI-refined step');

      // Return to GenerateView from TasksView, re-apply AI-refined Step 2 (12 (step) + step 5p), then test manual clearing
      useTuiStore.getState().navigate('generate');
      await tty.waitFor(
        (s) =>
          useTuiStore.getState().page === 'generate' &&
          s.includes('doc-a-algorithms.pdf') &&
          s.includes(' 0p ') &&
          s.includes('Page Scope: all'),
        { label: 'Returned to freshly mounted GenerateView (0p) for override clearing checks' },
      );
      tty.send('a');
      await tty.waitFor((s) => s.includes(' 30p '), { label: '30p selected for override clearing checks' });
      tty.send('P');
      await tty.waitFor((s) => s.includes('Generation Path Planner'), { label: 'Path modal opened for override clearing' });
      tty.send('g');
      await tty.waitFor((s) => s.includes('AI Path Refinement'), { label: 'ConfirmDialog opened for override clearing' });
      tty.send('y');
      await tty.waitFor((s) => s.includes('Refined Doc A Tail') && s.includes('12q'), {
        label: 'AI-refined Step 2 shows exact count 12q',
      });
      tty.send('j');
      await tty.waitFor((s) => s.includes('Step: p.21-25') && s.includes('12 questions'), {
        label: 'Cursor on AI-refined Step 2 (count 12)',
      });
      tty.send('\r');
      await tty.waitFor(
        (s) => !s.includes('Generation Path Planner') && s.includes('12 (step)') && s.includes('step 5p'),
        { label: 'AI-refined Step 2 applied (12 (step) + step 5p) before override clearing checks' },
      );

      // B) Manual override clearing:
      // 1. Pressing [n] clears customCount (12 -> nearest preset index 1 = 10 -> next cycle = 15)
      previewCalls.length = 0;
      tty.send('n');
      await tty.waitFor((s) => !s.includes('12 (step)'), { label: '[n] clears customCount badge' });
      await tty.waitFor(() => previewCalls.length > 0, { timeoutMs: 4000, label: 'preview after [n] press' });
      assert.equal(previewCalls.at(-1).count, 15, 'pressing [n] from customCount=12 (nearest 10) must clear customCount and cycle to 15');

      // 2. Editing [p] pageScope clears stepSourceIds -> 1-5 now spans both Doc A p.1-5 and Doc B p.1-5 (10p)
      previewCalls.length = 0;
      tty.send('p');
      await tty.waitFor((s) => s.includes('Enter "all" or page ranges'), { label: 'Page Scope modal open' });
      // Clear '21-25' (5 backspaces), type '1-5', then Enter
      for (let i = 0; i < 5; i += 1) {
        tty.send('\x7f');
        await tty.flush();
      }
      tty.send('1-5');
      await tty.flush();
      tty.send('\r');
      await tty.waitFor((s) => !s.includes('step 5p') && s.includes(' 10p '), {
        label: 'Editing [p] pageScope clears stepSourceIds lock (now 10p across both docs)',
      });
      await tty.waitFor(() => previewCalls.length > 0, { timeoutMs: 4000, label: 'preview after editing [p]' });
      const manualPreviewIds = previewCalls.at(-1).sourceIds;
      assert.equal(manualPreviewIds.length, 10, 'manual pageScope 1-5 across Doc A + Doc B must include 10 pages');
      assert.deepEqual(
        manualPreviewIds,
        [...docAIds.slice(0, 5), ...docBIds],
        'cleared stepSourceIds must include both Doc A p.1-5 and Doc B p.1-5',
      );

      // 3. Re-apply Step 3 (Doc B p.1-5 -> step 5p), then toggle [Space] -> clears stepSourceIds
      tty.send('P');
      await tty.waitFor((s) => s.includes('Generation Path Planner'), { label: 'Reopen path modal' });
      tty.send('j');
      await tty.waitFor((s) => s.includes('Step: p.21-25'), { label: 'Cursor on Step 2' });
      tty.send('j');
      await tty.waitFor((s) => s.includes('Step: p.1-5'), { label: 'Cursor on Step 3' });
      tty.send('\r');
      await tty.waitFor((s) => !s.includes('Generation Path Planner') && s.includes('step 5p'), {
        label: 'Step 3 re-applied (step 5p)',
      });
      tty.send(' ');
      await tty.waitFor((s) => !s.includes('step 5p'), { label: 'Space material toggle clears stepSourceIds' });

      // 4. Re-select all ('a'), apply Step 1 (13 (step) + step 20p), test [a] clears stepSourceIds, then re-apply and test [c] clears BOTH
      tty.send('a');
      await tty.waitFor((s) => s.includes(' 10p ') || s.includes(' 30p '), { label: 'Re-selected all materials' });
      tty.send('P');
      await tty.waitFor((s) => s.includes('Generation Path Planner') && s.includes('13q'), {
        label: 'Path modal opened for [a] clear check',
      });
      tty.send('\r');
      await tty.waitFor(
        (s) => !s.includes('Generation Path Planner') && s.includes('13 (step)') && s.includes('step 20p'),
        { label: 'Step 1 applied before [a] toggle' },
      );
      tty.send('a');
      await tty.waitFor((s) => !s.includes('step 20p') && s.includes(' 0p '), {
        label: '[a] toggle-all clears stepSourceIds',
      });

      // Re-select all ('a'), apply Step 1 (13 (step) + step 20p), then press [c] course cycle -> clears BOTH customCount & stepSourceIds
      tty.send('a');
      await tty.waitFor((s) => !s.includes(' 0p '), { label: 'Re-selected materials for [c] check' });
      tty.send('P');
      await tty.waitFor((s) => s.includes('Generation Path Planner') && s.includes('13q'), {
        label: 'Path modal opened for [c] clear check',
      });
      tty.send('\r');
      await tty.waitFor(
        (s) => !s.includes('Generation Path Planner') && s.includes('13 (step)') && s.includes('step 20p'),
        { label: 'Step 1 applied before [c] course switch' },
      );

      tty.send('c');
      await tty.waitFor((s) => !s.includes('13 (step)') && !s.includes('step 20p'), {
        label: '[c] course switch clears both customCount and stepSourceIds',
      });
    } finally {
      inkInstance?.unmount();
      inkInstance = null;
      tty.dispose();
      await host.dispose();
    }
  });

  test('4) PTY E2E [C03]: zh locale at 80x24 narrow viewport renders 路径 20p & 13 (步骤) cleanly without overflow', async () => {
    const base = await temps.make('pty-zh-80x24');
    const env = { DSH_HOME: join(base, 'dsh-home') };
    process.env.DSH_HOME = env.DSH_HOME;
    await saveTuiPreferences({ language: 'zh', asciiMode: false }, { env });
    resetTuiStore('zh', false);

    const libraryRoot = join(base, 'library');
    const { docAIds } = await seedTwoDocLibrary(libraryRoot);
    const docAPages1To20 = docAIds.slice(0, 20);

    const host = await createTuiHost({
      libraryRoot,
      env,
      home: base,
      documentsDir: base,
      skipAutoProbe: true,
      language: 'zh',
      injectedComplete: async () => JSON.stringify({ steps: [] }),
    });
    const { previewCalls } = spyHostCalls(host);

    const tty = createVirtualTty(80, 24);
    let inkInstance = null;
    try {
      inkInstance = render(React.createElement(StudyHubTuiApp, { host, asciiMode: false }), {
        stdin: tty.stdin,
        stdout: tty.stdout,
        stderr: tty.stderr,
        interactive: true,
        exitOnCtrlC: false,
        patchConsole: false,
      });
      await tty.firstFramePromise;
      await tty.waitFor(() => useTuiStore.getState().page === 'library' && Boolean(useTuiStore.getState().snapshot), {
        label: 'zh LibraryView ready at 80x24',
      });

      tty.send('3');
      await tty.waitFor(
        (s) => useTuiStore.getState().page === 'generate' && s.includes('新建出题任务') && s.includes('doc-b-notes.pdf'),
        { label: 'zh GenerateView ready at 80x24' },
      );
      tty.send('a');
      await tty.waitFor((s) => s.includes(' 30p '), { label: 'zh 30p selected at 80x24' });

      tty.send('P');
      await tty.waitFor((s) => s.includes('分步出题路径规划') && s.includes('13 题'), {
        label: 'zh GeneratePathModal opened at 80x24 with 13 题',
      });

      previewCalls.length = 0;
      tty.send('\r');
      const zhApplied = await tty.waitFor(
        (s) => !s.includes('分步出题路径规划') && s.includes('路径 20p') && s.includes('13 (步骤)'),
        { label: 'zh GenerateView 80x24 renders 路径 20p and 13 (步骤)' },
      );
      tty.assertHealthyScreen(zhApplied, 80, 24, 'zh 80x24 GenerateView with stepSourceIds & customCount=13');

      await tty.waitFor(() => previewCalls.length > 0, { timeoutMs: 4000, label: 'zh preview after Step 1 apply' });
      assert.equal(previewCalls.at(-1).count, 13);
      assert.deepEqual(previewCalls.at(-1).sourceIds, docAPages1To20);
    } finally {
      inkInstance?.unmount();
      inkInstance = null;
      tty.dispose();
      await host.dispose();
    }
  });
});

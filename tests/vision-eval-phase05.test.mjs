// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { TUNED_VISION_DEFAULTS, resolveTunedVisionConfig, canonicalJson } from '../lib/vision/tuned-defaults.js';
import { sha256Hex } from '../lib/vision/schema.js';
import { estimateImageTokens, estimateDualViewImageTokens, computeNormalizedTokens, computeNormalizedTokensPer100Pages } from '../lib/vision/token-meter.js';
import { MAX_HEADER_SCAN_BYTES, scanImageHeader, scanImageHeaderIncremental } from '../lib/vision/header-scan.js';
import {
  detectFastPath0, runStage1A, computeDhash64, dhashHammingDistance, dedupProgressiveBuilds,
  computeHNormFromRgba32, computeENormFromRgba32, computeANorm, computeVComposite,
  hasCaptionOrRef, computeSInfo, classifyStage1B, selectChapterStratifiedTopK, filterAssetsStage1,
} from '../lib/vision/filter-stage1.js';
import { MERMAID_LIMITS, checkMermaid, synthesizeMermaidFromIr } from '../lib/vision/mermaid-check.js';
import { buildTriagePrompt, parseTriageResponse } from '../lib/vision/prompts/triage.js';
import { buildExtractIrPrompt, parseAndValidateExtractIrResponse } from '../lib/vision/prompts/extract-ir.js';
import { checkC4NumericHallucination } from '../evals/vision/hungarian.mjs';
import {
  normalizeLabel, tokenizeMixed, jaccardSimilarity, hungarianMaxWeightMatch, computeEce,
  evaluateM1, evaluateM2Graph, evaluateM3Vhr, evaluateM4CardIntegrity, evaluateM5Coverage,
  computeNormTokPer100p, evaluateM6CostLatency, mulberry32, clusterBootstrapCI, evaluateGates,
} from '../evals/vision/vision-eval.mjs';
import {
  makeGifHeader, makeJpegWithExif, makePattern9x8, makePngHeader, makeStripeRgba32,
  makeUniformRgba32, makeWebpVp8, makeWebpVp8l, makeWebpVp8x,
} from './vision-eval-phase05-helpers.mjs';

const REPO_ROOT = resolve(fileURLToPath(new URL('../', import.meta.url)));
const PUBLIC_FIXTURES_DIR = join(REPO_ROOT, 'tests', 'fixtures', 'vision-eval', 'public');
const PUBLIC_MANIFEST = join(PUBLIC_FIXTURES_DIR, 'manifest.json');
const EVAL_CLI = join(REPO_ROOT, 'scripts', 'eval-vision.mjs');

/* ---------- 1. header-scan & Stage 1A + Fast-Path 0 ---------- */

test('header-scan parses PNG, GIF, WebP (VP8/VP8L/VP8X), and JPEG with >4KiB EXIF, zero-length markers & 0xFF fill', async () => {
  assert.equal(MAX_HEADER_SCAN_BYTES, 65536);
  assert.deepEqual(scanImageHeader(makePngHeader(1280, 720)), {
    width: 1280, height: 720, mimeType: 'image/png', scanLimitExceeded: false, corrupted: false,
  });
  assert.deepEqual(scanImageHeader(makeGifHeader(320, 240)), {
    width: 320, height: 240, mimeType: 'image/gif', scanLimitExceeded: false, corrupted: false,
  });
  assert.deepEqual(scanImageHeader(makeWebpVp8(800, 600)), {
    width: 800, height: 600, mimeType: 'image/webp', scanLimitExceeded: false, corrupted: false,
  });
  assert.deepEqual(scanImageHeader(makeWebpVp8l(640, 480)), {
    width: 640, height: 480, mimeType: 'image/webp', scanLimitExceeded: false, corrupted: false,
  });
  assert.deepEqual(scanImageHeader(makeWebpVp8x(1920, 1080)), {
    width: 1920, height: 1080, mimeType: 'image/webp', scanLimitExceeded: false, corrupted: false,
  });

  const bigExifJpeg = makeJpegWithExif({
    width: 1024, height: 768, exifSegmentLength: 32768, sofMarker: 0xc2, fillBytes: 4, includeZeroLenMarkers: true,
  });
  assert.deepEqual(scanImageHeader(bigExifJpeg), {
    width: 1024, height: 768, mimeType: 'image/jpeg', scanLimitExceeded: false, corrupted: false,
  });

  // Incremental bounded slice reader must first read 4 KiB then expand to <= 64 KiB for large EXIF
  const readSizes = [];
  const incResult = await scanImageHeaderIncremental(async (n) => {
    readSizes.push(n);
    return bigExifJpeg.subarray(0, Math.min(n, bigExifJpeg.length));
  });
  assert.deepEqual(readSizes, [4096, 65536]);
  assert.equal(incResult.width, 1024);
  assert.equal(incResult.height, 768);

  // Real public C6 fixture with >4KiB EXIF + RST0/TEM
  const fixtureExif = new Uint8Array(readFileSync(join(PUBLIC_FIXTURES_DIR, 'c6/large-exif-rst.jpg')));
  const fixtureExifScan = scanImageHeader(fixtureExif);
  assert.equal(fixtureExifScan.corrupted, false);
  assert.equal(fixtureExifScan.scanLimitExceeded, false);
  assert.ok(fixtureExifScan.width !== null && fixtureExifScan.width > 0);
  assert.ok(fixtureExifScan.height !== null && fixtureExifScan.height > 0);
});

test('header-scan and Stage 1A enforce fail-open on >64KiB EXIF, corrupted, SOS-before-SOF, and 0-byte inputs', () => {
  const over64k = new Uint8Array(readFileSync(join(PUBLIC_FIXTURES_DIR, 'c6/corrupt-over64k.jpg')));
  const zeroByte = new Uint8Array(readFileSync(join(PUBLIC_FIXTURES_DIR, 'c6/zero-byte.jpg')));
  const sosBeforeSof = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0x00, 0x04, 0x00, 0x00]);
  const badSegLen = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x01, 0x00, 0x00]);

  const overRes = scanImageHeader(over64k);
  assert.equal(overRes.width, null);
  assert.equal(overRes.height, null);
  assert.equal(overRes.scanLimitExceeded, true);

  // Exact 64 KiB slice of a >64 KiB JPEG MUST report scanLimitExceeded: true, corrupted: false
  const exact64kSlice = over64k.subarray(0, MAX_HEADER_SCAN_BYTES);
  assert.equal(exact64kSlice.byteLength, 65536);
  assert.deepEqual(scanImageHeader(exact64kSlice), {
    width: null, height: null, mimeType: 'image/jpeg', scanLimitExceeded: true, corrupted: false,
  });

  assert.equal(scanImageHeader(zeroByte).corrupted, true);
  assert.equal(scanImageHeader(sosBeforeSof).corrupted, true);
  assert.equal(scanImageHeader(badSegLen).corrupted, true);

  const stage1a = runStage1A([
    { id: 'over64k', page: 1, bytes: over64k },
    { id: 'zero', page: 2, bytes: zeroByte },
    { id: 'sos', page: 3, bytes: sosBeforeSof },
    { id: 'badseg', page: 4, bytes: badSegLen },
  ], { totalPages: 10 });

  for (const r of stage1a) {
    assert.equal(r.keep, true, `${r.id} must fail-open`);
    assert.equal(r.decision, 'core-candidate');
    assert.equal(r.failOpen, true);
    assert.notEqual(r.reason, 'decorative:too-small');
    assert.notEqual(r.reason, 'decorative:thin-strip');
  }
});

test('Stage 1A enforces [C21] equation strip exemption, small-icon guard, repeat-asset, and margin-logo clustering', () => {
  const repeatBytes = makePngHeader(400, 300);
  const res = runStage1A([
    // [C21] Single-line equation strips (aspect > 8.0) exempted by height 28..160, type='equation', or caption
    { id: 'eq-height', page: 1, width: 640, height: 48 },
    { id: 'eq-type', page: 1, width: 400, height: 24, type: 'equation' },
    { id: 'eq-caption', page: 1, width: 500, height: 20, caption: 'Eq. 1: Maxwell equation' },
    { id: 'cjk-caption-small', page: 1, width: 64, height: 64, caption: '图1 状态图' },
    // True decorative thin-strip & small-icon
    { id: 'thin-divider', page: 1, width: 640, height: 8 },
    { id: 'vertical-rule', page: 1, width: 8, height: 640 },
    { id: 'tiny-icon', page: 1, width: 64, height: 64 },
    // Repeat asset across 3 pages out of 10 -> max(3, ceil(1.5)) = 3
    { id: 'rep-1', page: 1, bytes: repeatBytes },
    { id: 'rep-2', page: 4, bytes: repeatBytes },
    { id: 'rep-3', page: 8, bytes: repeatBytes },
    // Margin logo across 3 pages within ±0.02 (y < 0.12 && area < 0.06)
    { id: 'logo-1', page: 2, width: 200, height: 100, bbox: { x: 0.82, y: 0.03, w: 0.12, h: 0.08 } },
    { id: 'logo-2', page: 5, width: 200, height: 100, bbox: { x: 0.83, y: 0.04, w: 0.12, h: 0.08 } },
    { id: 'logo-3', page: 9, width: 200, height: 100, bbox: { x: 0.825, y: 0.035, w: 0.115, h: 0.08 } },
    // Non-matching position in top band (>0.02 drift) must NOT be tagged margin-logo
    { id: 'header-diagram', page: 6, width: 200, height: 100, bbox: { x: 0.20, y: 0.03, w: 0.12, h: 0.08 } },
  ], { totalPages: 10 });

  const byId = Object.fromEntries(res.map((r) => [r.id, r]));
  assert.equal(byId['eq-height'].keep, true);
  assert.equal(byId['eq-type'].keep, true);
  assert.equal(byId['eq-caption'].keep, true);
  assert.equal(byId['cjk-caption-small'].keep, true);
  assert.equal(byId['thin-divider'].keep, false);
  assert.equal(byId['thin-divider'].reason, 'decorative:thin-strip');
  assert.equal(byId['vertical-rule'].reason, 'decorative:thin-strip');
  assert.equal(byId['tiny-icon'].reason, 'decorative:too-small');
  assert.equal(byId['rep-1'].reason, 'decorative:repeat-asset');
  assert.equal(byId['rep-2'].reason, 'decorative:repeat-asset');
  assert.equal(byId['rep-3'].reason, 'decorative:repeat-asset');
  assert.equal(byId['logo-1'].reason, 'decorative:margin-logo');
  assert.equal(byId['logo-2'].reason, 'decorative:margin-logo');
  assert.equal(byId['logo-3'].reason, 'decorative:margin-logo');
  assert.equal(byId['header-diagram'].keep, true);
});

test('Fast-Path 0 accepts closed LaTeX/OOXML/PPTX vectors and returns structuralScaffoldHint on non-closed composites', () => {
  const latexOk = detectFastPath0({
    kind: 'latex',
    latex: '\\begin{tikzpicture}\\node (A) {Fetch};\\node (B) {Decode};\\draw (A) -- node {next} (B);\\end{tikzpicture}',
  });
  assert.equal(latexOk.eligible, true);
  assert.equal(latexOk.extractionPath, 'fast-path-0');
  assert.equal(latexOk.viewMode, 'fast-path-0');
  assert.equal(latexOk.ir?.payload.archetype, 'flowchart');

  const latexComposite = detectFastPath0({
    kind: 'latex',
    latex: '\\begin{tikzpicture}\\node (A) {\\includegraphics{bg.png}};\\end{tikzpicture}',
  });
  assert.equal(latexComposite.eligible, false);
  assert.ok(latexComposite.structuralScaffoldHint);

  const chartXml = '<c:chart><c:ser><c:tx><c:v>Loss</c:v></c:tx><c:cat><c:v>1</c:v><c:v>2</c:v></c:cat><c:val><c:v>0.9</c:v><c:v>0.2</c:v></c:val></c:ser></c:chart>';
  const chartOk = detectFastPath0({ kind: 'ooxml-chart', chartXml });
  assert.equal(chartOk.eligible, true);
  assert.equal(chartOk.ir?.payload.archetype, 'chart_plot');

  const pptxClosed = detectFastPath0({
    kind: 'pptx-vector',
    cxnSp: 2,
    unconnectedArrowOrLineShapes: 0,
    embeddedRasters: 0,
    allTextBoxesBound: true,
    nodes: [{ id: 'S', label: 'Start' }, { id: 'E', label: 'End' }],
    edges: [{ from: 'S', to: 'E', guard: 'ok', directed: true }],
  });
  assert.equal(pptxClosed.eligible, true);
  assert.equal(checkMermaid(pptxClosed.ir?.payload.mermaid).ok, true);
  // Canonical digest is key-order-invariant and matches shared canonicalJson
  const { digest: fpDigest, ...fpCore } = /** @type {Record<string, unknown>} */ (pptxClosed.ir);
  const reordered = { payload: fpCore.payload, assertions: fpCore.assertions, summary1L: fpCore.summary1L, confidence: fpCore.confidence };
  assert.equal(fpDigest, sha256Hex(canonicalJson(reordered)));

  const pptxComposite = detectFastPath0({
    kind: 'pptx-vector',
    cxnSp: 2,
    unconnectedArrowOrLineShapes: 1,
    embeddedRasters: 0,
    allTextBoxesBound: true,
    nodes: [{ id: 'S', label: 'Start' }],
  });
  assert.equal(pptxComposite.eligible, false);
  assert.equal(pptxComposite.structuralScaffoldHint?.unconnectedArrowOrLineShapes, 1);
});

/* ---------- 2. Stage 1B S_info, dHash, Headless & Top-K ---------- */

test('Stage 1B computes exact S_info, neutral bbox prior 0.50, progressive-build dHash dedup, headless fallback, and chapter-stratified Top-K', async () => {
  // Exact A_norm piecewise & null prior
  assert.equal(computeANorm(null), 0.5);
  assert.equal(computeANorm({ w: 0.1, h: 0.1 }), 0); // r=0.01 < 0.02
  assert.ok(Math.abs(computeANorm({ w: 0.2, h: 0.175 }) - 0.25) < 1e-9); // r=0.035 -> 0.25
  assert.equal(computeANorm({ w: 0.5, h: 0.5 }), 1.0); // r=0.25
  assert.ok(Math.abs(computeANorm({ w: 1.0, h: 0.925 }) - 0.6) < 1e-9); // r=0.925 -> 1 - 0.5*0.8 = 0.6

  // V_composite & B_caption
  assert.equal(computeVComposite({ hasCxnSp: true }), 1);
  assert.equal(computeVComposite({ hasImages: true, sparseText: true }), 0.5);
  assert.equal(computeVComposite({}), 0);
  assert.equal(hasCaptionOrRef({ caption: 'Figure 3: Pipeline' }), 1);
  assert.equal(hasCaptionOrRef({ contextBefore: '见图 2 所示' }), 1);
  assert.equal(hasCaptionOrRef({ caption: 'Company logo' }), 0);

  // Exact S_info weighted sum
  const sExact = computeSInfo({ hNorm: 0.8, eNorm: 0.6, bCaption: 1, aNorm: 0.5, vComposite: 0.5 });
  const expected = 0.25 * 0.8 + 0.30 * 0.6 + 0.20 * 1 + 0.15 * 0.5 + 0.10 * 0.5;
  assert.ok(sExact !== null && Math.abs(sExact - expected) < 1e-12);

  // Pixel signal operators
  const stripe = makeStripeRgba32();
  const flat = makeUniformRgba32(100);
  assert.equal(computeHNormFromRgba32(flat), 0);
  assert.equal(computeENormFromRgba32(flat), 0);
  assert.ok(Math.abs(computeHNormFromRgba32(stripe) - (1 / 6)) < 1e-6);
  assert.equal(computeENormFromRgba32(stripe), 1);

  // Headless degradation: H_norm=null, E_norm=null
  assert.equal(computeSInfo({ hNorm: null, eNorm: null, bCaption: 1, aNorm: 0.5, vComposite: 0 }), null);
  assert.equal(classifyStage1B({ hNorm: null, eNorm: null, bCaption: 1, aNorm: 0.5, vComposite: 0 }).decision, 'core-candidate');
  assert.equal(classifyStage1B({ hNorm: null, eNorm: null, bCaption: 0, aNorm: 0.5, vComposite: 0.5 }).decision, 'core-candidate');
  assert.equal(classifyStage1B({ hNorm: null, eNorm: null, bCaption: 0, aNorm: 0.5, vComposite: 0 }).decision, 'triage-gray');

  // Progressive-build dHash deduplication keeps highest E_norm frame
  const h1 = computeDhash64(makePattern9x8(1));
  const hFar = (BigInt(`0x${h1}`) ^ 0xffffffffffffffffn).toString(16).padStart(16, '0');
  assert.equal(dhashHammingDistance(h1, hFar), 64);
  const deduped = dedupProgressiveBuilds([
    { id: 'slide-1', page: 1, dhash: h1, eNorm: 0.35, keep: true },
    { id: 'slide-2', page: 2, dhash: h1, eNorm: 0.78, keep: true },
    { id: 'slide-3', page: 3, dhash: hFar, eNorm: 0.50, keep: true },
  ], { tauDhash: 6 });
  assert.equal(deduped[0].keep, false);
  assert.equal(deduped[0].supersededBy, 'slide-2');
  assert.equal(deduped[1].keep, true);
  assert.equal(deduped[2].keep, true);

  // Chapter-stratified vs global Top-K
  const pool = [
    { id: 'c1-a', chapter: 'ch1', sInfo: 0.95, page: 1 },
    { id: 'c1-b', chapter: 'ch1', sInfo: 0.90, page: 2 },
    { id: 'c2-a', chapter: 'ch2', sInfo: 0.65, page: 5 },
    { id: 'c3-a', chapter: 'ch3', sInfo: 0.60, page: 9 },
  ];
  assert.deepEqual(
    selectChapterStratifiedTopK(pool, { topK: 3, policy: 'chapter-stratified' }).map((x) => x.id),
    ['c1-a', 'c2-a', 'c3-a'],
  );
  assert.deepEqual(
    selectChapterStratifiedTopK(pool, { topK: 3, policy: 'global' }).map((x) => x.id),
    ['c1-a', 'c1-b', 'c2-a'],
  );

  // Full Stage 1 pipeline with flat decorative image vs high-edge diagram
  const pipe = await filterAssetsStage1([
    { id: 'bg-flat', page: 1, width: 600, height: 400, rgba32: flat, bbox: { x: 0.1, y: 0.1, w: 0.05, h: 0.1 } },
    { id: 'rich-diag', page: 2, width: 600, height: 400, rgba32: stripe, caption: 'Fig 2. FSM' },
  ], { totalPages: 4 });
  assert.equal(pipe.decorative.map((x) => x.id).includes('bg-flat'), true);
  assert.equal(pipe.coreCandidates.map((x) => x.id).includes('rich-diag'), true);
});

/* ---------- 3. mermaid-check & prompts/{triage,extract-ir} ---------- */

test('mermaid-check enforces syntax, limits, XSS/injection blocking, and deterministic synthesis', () => {
  assert.deepEqual(MERMAID_LIMITS, { MAX_NODES: 40, MAX_EDGES: 80, MAX_PARTICIPANTS: 12, MAX_STEPS: 36 });
  assert.equal(checkMermaid('flowchart TD\n  A["Start"] -->|"ok"| B["Done"]').ok, true);
  assert.equal(checkMermaid('stateDiagram-v2\n  [*] --> Idle\n  Idle --> Run : start').ok, true);
  assert.equal(checkMermaid('sequenceDiagram\n  participant C as Client\n  C->>S: Req').ok, true);

  // Injection & syntax rejections
  assert.equal(checkMermaid('flowchart TD\n  A["<script>alert(1)</script>"] --> B').ok, false);
  assert.equal(checkMermaid('flowchart TD\n  A --> B\n  click A "javascript:alert(1)"').ok, false);
  assert.equal(checkMermaid('flowchart TD\n  A --> B\n  click A callbackFn').ok, false);
  assert.equal(checkMermaid('flowchart TD\n  A --> B; click A foo').ok, false);
  assert.equal(checkMermaid('flowchart TD\n  A["<img src=x onerror=alert(1)>"] --> B').ok, false);
  assert.equal(checkMermaid('flowchart TD\n  A["unclosed --> B').ok, false);
  assert.equal(checkMermaid('flowchart TD').ok, false);

  // Exceeding MAX_NODES=40 fails
  const tooMany = ['flowchart TD', ...Array.from({ length: 42 }, (_, i) => `  n${i}["N${i}"] --> n${i + 1}["N${i + 1}"]`)].join('\n');
  const overCheck = checkMermaid(tooMany);
  assert.equal(overCheck.ok, false);
  assert.ok(overCheck.errors.some((e) => e.code === 'max-nodes-exceeded'));

  // Deterministic synthesis strips dangerous payloads & passes checkMermaid
  const synthesized = synthesizeMermaidFromIr({
    archetype: 'flowchart',
    nodes: [
      { id: 'start', label: 'Start <script>x</script>', kind: 'start' },
      { id: 'check', label: 'Check "x"', kind: 'decision' },
    ],
    edges: [{ from: 'start', to: 'check', guard: 'javascript:bad | ok', directed: true }],
  });
  assert.equal(checkMermaid(synthesized).ok, true);
});

test('triage [C46] fail-open and extract-ir prompt + schema validation across archetypes', () => {
  const cfg = resolveTunedVisionConfig({ contextParagraphs: 1 });
  assert.equal(cfg.contextParagraphs, 1);
  assert.equal(TUNED_VISION_DEFAULTS.contextParagraphs, 2);

  // Triage single & 2x2 fail-open on malformed JSON or low confidence
  const singlePrompt = buildTriagePrompt({ batchMode: 'single-512px-low', items: [{ id: 'f1', page: 3 }] });
  assert.ok(singlePrompt.user.includes('f1'));
  const malformed = parseTriageResponse('not valid json');
  assert.equal(malformed.keep, true);
  assert.equal(malformed.failOpen, true);

  const lowConf = parseTriageResponse(JSON.stringify({ keep: false, confidence: 0.64, reason: 'uncertain' }), { minConfidence: 0.65 });
  assert.equal(lowConf.keep, true);
  assert.equal(lowConf.lowConfidenceOverride, true);
  assert.equal(lowConf.rawKeep, false);

  const highConfDrop = parseTriageResponse(JSON.stringify({ keep: false, confidence: 0.92, reason: 'logo', archetypeHint: null }), { minConfidence: 0.65 });
  assert.equal(highConfDrop.keep, false);
  assert.equal(highConfDrop.failOpen, false);

  const sheetFailOpen = parseTriageResponse('{bad', { batchMode: '2x2-contact-sheet', expectedIds: ['a', 'b'] });
  assert.equal(sheetFailOpen.items.length, 2);
  assert.ok(sheetFailOpen.items.every((it) => it.keep === true && it.failOpen === true));

  // Extract-IR prompt bounds ±N context & includes scaffold hint
  const prompt = buildExtractIrPrompt({
    archetype: 'flowchart',
    viewMode: 'dual-view',
    contextBefore: ['p1', 'p2', 'p3'],
    contextAfter: ['a1', 'a2', 'a3'],
    contextParagraphs: 2,
    structuralScaffoldHint: { kind: 'pptx-composite', cxnSp: 2 },
    caption: 'Fig 4. Raft',
  });
  assert.ok(prompt.user.includes('p2') && prompt.user.includes('p3') && !prompt.user.includes('p1'));
  assert.ok(prompt.user.includes('a1') && prompt.user.includes('a2') && !prompt.user.includes('a3'));
  assert.ok(prompt.user.includes('pptx-composite'));

  // Extract-IR fallback synthesizes valid Mermaid when VLM emits broken Mermaid
  const graphParsed = parseAndValidateExtractIrResponse(JSON.stringify({
    confidence: 0.91,
    summary1L: 'Raft election',
    assertions: [{ id: 'A1', statement: 'Follower becomes Candidate on timeout' }],
    payload: {
      archetype: 'state',
      mermaid: 'BROKEN <script>',
      graph: {
        nodes: [{ id: 'Follower', label: 'Follower' }, { id: 'Candidate', label: 'Candidate' }],
        edges: [{ from: 'Follower', to: 'Candidate', guard: 'timeout', directed: true }],
      },
    },
  }), { viewMode: 'crop-only' });
  assert.equal(graphParsed.ok, true);
  assert.equal(graphParsed.mermaidSynthesized, true);
  assert.equal(graphParsed.mermaidCheck?.ok, true);

  // Invalid schema payload is rejected cleanly
  const badIr = parseAndValidateExtractIrResponse(JSON.stringify({
    confidence: 1.5, // out of [0,1]
    summary1L: 'bad',
    assertions: [],
    payload: { archetype: 'formula', latex: 'x=1', variables: [] },
  }));
  assert.equal(badIr.ok, false);
});

/* ---------- 4. evals/vision/vision-eval.mjs & token-meter.js ---------- */

test('CJK+ASCII tokenizer, <0.80 pre-pruned Hungarian matching, reversed edges, empty-graph boundary & BranchCond_Acc', () => {
  assert.equal(normalizeLabel('  收到高Term心跳！ '), '收到高term心跳');
  const toks = tokenizeMixed('收到高Term心跳');
  assert.deepEqual([...toks].sort(), ['term', '到高', '心跳', '收到']);
  // Single-char CJK run retains 1-gram
  assert.deepEqual([...tokenizeMixed('图 A')].sort(), ['a', '图']);
  assert.equal(jaccardSimilarity(new Set(), new Set()), 1.0);
  assert.equal(jaccardSimilarity(new Set(['a']), new Set()), 0.0);

  // Crucial < 0.80 pre-pruning test:
  // Without pruning: (0->0: 0.79) + (1->1: 0.79) = 1.58 beats (0->1: 0.90) = 0.90!
  // With >= 0.80 pre-pruning: 0.79 entries become 0, so (0->1: 0.90) MUST win!
  const unpruned = hungarianMaxWeightMatch([[0.79, 0.90], [0.00, 0.79]], { threshold: 0 });
  assert.equal(unpruned.matches.length, 2);
  const pruned = hungarianMaxWeightMatch([[0.79, 0.90], [0.00, 0.79]], { threshold: 0.80 });
  assert.deepEqual(pruned.matches, [{ predIndex: 0, goldIndex: 1, weight: 0.90 }]);

  // Reversed edge (v, u) vs (u, v) counts as 1 FP + 1 FN -> directedEdgeF1 === 0
  const reversed = evaluateM2Graph(
    { nodes: [{ id: 'a', label: 'Candidate' }, { id: 'b', label: 'Follower' }], edges: [{ from: 'b', to: 'a', guard: '收到高Term心跳', directed: true }] },
    { nodes: [{ id: 'g1', label: 'Candidate' }, { id: 'g2', label: 'Follower' }], edges: [{ from: 'g1', to: 'g2', guard: '收到高Term心跳', directed: true }] },
  );
  assert.equal(reversed.nodeF1, 1.0);
  assert.equal(reversed.tpEdges, 0);
  assert.equal(reversed.directedEdgeF1, 0.0);

  // Empty-graph boundary: both empty -> 1.0; one-sided empty -> 0.0
  const bothEmpty = evaluateM2Graph({ nodes: [], edges: [] }, { nodes: [], edges: [] });
  assert.equal(bothEmpty.nodeF1, 1.0);
  assert.equal(bothEmpty.directedEdgeF1, 1.0);
  const oneEmpty = evaluateM2Graph({ nodes: [{ id: 'a', label: 'A' }], edges: [] }, { nodes: [], edges: [] });
  assert.equal(oneEmpty.nodeF1, 0.0);

  // BranchCond_Acc >= 0.70 threshold
  const guardCheck = evaluateM2Graph(
    {
      nodes: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }],
      edges: [
        { from: 'a', to: 'b', guard: 'timeout > 5s', directed: true },
        { from: 'b', to: 'c', guard: 'completely wrong guard', directed: true },
      ],
    },
    {
      nodes: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }],
      edges: [
        { from: 'a', to: 'b', guard: 'timeout > 5s', directed: true },
        { from: 'b', to: 'c', guard: 'ack received', directed: true },
      ],
    },
  );
  assert.equal(guardCheck.branchCondAcc, 0.5);
});

test('ECE, NormTok/100p (with reasoningTokens), multi-vendor image tokens, Cluster Bootstrap CI, and evaluateGates 3-step fallback', () => {
  // 10-bin ECE exact check: 2 samples in bin [0.8, 0.9): conf=0.85, acc=0.5 -> |0.5 - 0.85| = 0.35
  const eceRes = computeEce([{ confidence: 0.85, correct: true }, { confidence: 0.85, correct: false }], 10);
  assert.ok(Math.abs(eceRes.ece - 0.35) < 1e-6);

  // NormTok/100p: explicitly verify cacheRead=0.1x, visibleOut=4x, reasoningTokens=4x
  const usage = { uncachedIn: 1000, cacheRead: 2000, visibleOut: 150, reasoningTokens: 250, pages: 25 };
  const expectedNorm = ((1000 + 0.1 * 2000 + 4 * (150 + 250)) / 25) * 100; // (1000 + 200 + 1600)/25*100 = 11200
  assert.equal(computeNormalizedTokens(usage), 2800);
  assert.equal(computeNormalizedTokensPer100Pages(usage), expectedNorm);
  assert.equal(computeNormTokPer100p(usage), expectedNorm);
  // Changing reasoningTokens by +100 MUST raise NormTok/100p by +400/25*100 = +1600
  assert.equal(computeNormalizedTokensPer100Pages({ ...usage, reasoningTokens: 350 }) - expectedNorm, 1600);

  // Multi-vendor image token estimation
  assert.equal(estimateImageTokens({ provider: 'openai', width: 1024, height: 1024, detail: 'low' }), 85);
  assert.equal(estimateImageTokens({ provider: 'openai', width: 1024, height: 1024, detail: 'high' }), 85 + 4 * 170);
  assert.equal(estimateImageTokens({ provider: 'gemini', width: 384, height: 384 }), 258);
  assert.equal(estimateImageTokens({ provider: 'gemini', width: 1024, height: 1024 }), 4 * 258);
  assert.equal(estimateImageTokens({ provider: 'anthropic', width: 1024, height: 768 }), Math.ceil((1024 * 768) / 750));
  assert.ok(estimateDualViewImageTokens({ provider: 'openai', cropWidth: 1024, cropHeight: 1024, pageWidth: 1024, pageHeight: 1024 }) > 85);

  // mulberry32(20261206) deterministic Cluster Bootstrap CI
  const seqA = [mulberry32(20261206)(), mulberry32(20261206)()];
  assert.equal(seqA[0], seqA[1]);
  const sampleItems = [
    { documentId: 'd1', val: 0.8 },
    { documentId: 'd1', val: 0.82 },
    { documentId: 'd2', val: 0.9 },
    { documentId: 'd3', val: 0.96 },
  ];
  const meanFn = (arr) => arr.reduce((s, x) => s + x.val, 0) / arr.length;
  const ci1 = clusterBootstrapCI(sampleItems, meanFn, { clusterKey: 'documentId', B: 200, seed: 20261206 });
  const ci2 = clusterBootstrapCI(sampleItems, meanFn, { clusterKey: 'documentId', B: 200, seed: 20261206 });
  assert.deepEqual(ci1, ci2);
  assert.equal(ci1.clusterCount, 3);
  assert.ok(ci1.low !== null && ci1.mean !== null && ci1.high !== null && ci1.low <= ci1.mean && ci1.mean <= ci1.high);

  // M1, M3, M4, M5, M6 + evaluateGates pass & 3-step fallback tree
  const m1 = evaluateM1([
    { isCore: true, predictedKeep: true, confidence: 0.95, category: 'C5' },
    { isCore: false, predictedKeep: false, confidence: 0.95, category: 'C5' },
    { isCore: false, predictedKeep: false, confidence: 0.95, category: 'C5' },
  ]);
  assert.equal(m1.recallCore, 1);
  assert.ok(m1.c5TokenSavings > 0.6);

  const m3Bad = evaluateM3Vhr([{
    category: 'C4',
    archetype: 'chart_plot',
    pred: { archetype: 'chart_plot', series: [{ name: 's', points: [{ x: 1, y: 9.9 }] }], extrema: [], readouts: [] },
    gold: { archetype: 'chart_plot', series: [{ name: 's', points: [{ x: 1, y: 1.0 }] }], extrema: [], readouts: [] },
  }]);
  assert.equal(m3Bad.vhr, 1);
  // C4 numeric check: hyphen bit-range "0-15" parses as [0, 15] (not -15) & enforces 1-to-1 multiset matching
  assert.equal(checkC4NumericHallucination(
    { archetype: 'table_bit_layout', bitWidth: 16, markdownTable: '| Bits | Field |\n|---|---|\n| 0-15 | Src |' },
    { archetype: 'table_bit_layout', bitWidth: 16, markdownTable: '| Bits | Field |\n|---|---|\n| 0..15 | Src |' },
  ), false);
  assert.equal(checkC4NumericHallucination(
    { archetype: 'chart_plot', series: [{ name: 's', points: [{ x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 }] }], extrema: [], readouts: [] },
    { archetype: 'chart_plot', series: [{ name: 's', points: [{ x: 0, y: 0 }, { x: 1, y: 0.88 }, { x: 2, y: 1 }] }], extrema: [], readouts: [] },
  ), true);

  const m4 = evaluateM4CardIntegrity([{ figureRefs: [{ figureId: 'missing' }], unanswerableWithoutImage: false, imageMismatch: false }], { validFigureIds: ['fig-1'] });
  assert.equal(m4.danglingRefRate, 1);

  const m5 = evaluateM5Coverage([{ totalVisualFacts: 10, visionCovered: 9, textCovered: 2, baseline2080Covered: 5 }]);
  assert.equal(m5.deltaCoverageVsText, 0.7);
  assert.equal(m5.deltaCoverageVs2080, 0.4);

  const m6Fail = evaluateM6CostLatency({
    arms: {
      'exp-a': { uncachedIn: 1000, visibleOut: 100, reasoningTokens: 100, pages: 10 },
      'exp-b': { uncachedIn: 600, visibleOut: 80, reasoningTokens: 50, pages: 10 },
      'exp-c': { uncachedIn: 900, visibleOut: 100, reasoningTokens: 100, pages: 10 },
    },
    singleImageLatenciesMs: [2000],
    c5100pLatenciesMs: [50000],
  });
  const gatesFail = evaluateGates({
    m1,
    m2: { nodeF1: 0.95, directedEdgeF1: 0.75, branchCondAcc: 0.9, mermaidRenderable: 1.0 },
    m3: { vhr: 0.08 },
    m4: { danglingRefRate: 0, unanswerableWithoutImageRate: 0, imageMismatchRate: 0 },
    m5,
    m6: m6Fail,
    expBComparison: { vhrB: 0.04, normTokB: m6Fail.expBNormTokPer100p, m2GainCvsB: 0.01, m5GainCvsB: 0.01 },
  });
  assert.equal(gatesFail.passed, false);
  assert.deepEqual(gatesFail.fallbackRecommendations.map((r) => r.step), [1, 2, 3]);
});

/* ---------- 5. End-to-end CLI tests (scripts/eval-vision.mjs) ---------- */

test('CLI dry-run on public manifest succeeds and non-public manifest without --yes is blocked', (t) => {
  assert.ok(existsSync(EVAL_CLI), 'scripts/eval-vision.mjs must exist');
  const tmpDir = mkdtempSync(join(tmpdir(), 'vision-eval-cli-'));
  t.after(() => rmSync(tmpDir, { recursive: true, force: true }));

  const outJson = join(tmpDir, 'report.json');
  execFileSync(process.execPath, [
    EVAL_CLI,
    PUBLIC_MANIFEST,
    '--dry-run',
    '--signal-provider', 'headless',
    '--seed', '20261206',
    '--out', outJson,
  ], { cwd: REPO_ROOT, encoding: 'utf8' });

  const report = JSON.parse(readFileSync(outJson, 'utf8'));
  assert.equal(report.mode, 'dry-run');
  assert.ok(report.metrics?.m1 && report.metrics?.m2 && report.metrics?.m3 && report.metrics?.m4 && report.metrics?.m5 && report.metrics?.m6);
  assert.ok(report.bootstrapCI && typeof report.bootstrapCI === 'object');
  assert.equal(typeof report.gatesPassed, 'boolean');
  assert.equal(report.gatesPassed, true);

  // Non-public manifest outside tests/fixtures/vision-eval/public/ MUST fail without --yes
  const privateManifest = join(tmpDir, 'private-manifest.json');
  writeFileSync(privateManifest, readFileSync(PUBLIC_MANIFEST, 'utf8'));
  let blocked = false;
  let errOutput = '';
  try {
    execFileSync(process.execPath, [EVAL_CLI, privateManifest, '--dry-run'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    blocked = true;
    errOutput = `${err.stdout || ''}\n${err.stderr || ''}`;
  }
  assert.equal(blocked, true, 'Non-public manifest without --yes must exit non-zero');
  assert.match(errOutput, /--yes|privacy|private|non-public/i);

  // Path traversal in asset.path, missing flag value (--out --dry-run), and unknown --suite must exit non-zero
  const runExpectFail = (cliArgs, label) => {
    let failed = false;
    try { execFileSync(process.execPath, [EVAL_CLI, ...cliArgs], { cwd: REPO_ROOT, encoding: 'utf8', stdio: 'pipe' }); }
    catch { failed = true; }
    assert.equal(failed, true, label);
  };
  const travManifest = join(tmpDir, 'trav.json');
  const pubJson = JSON.parse(readFileSync(PUBLIC_MANIFEST, 'utf8'));
  pubJson.datasets[0].assets[0].path = '../../package.json';
  writeFileSync(travManifest, JSON.stringify(pubJson));
  runExpectFail([travManifest, '--dry-run', '--yes'], 'asset.path traversal must be rejected');
  runExpectFail([PUBLIC_MANIFEST, '--out', '--dry-run'], '--out --dry-run must be rejected');
  runExpectFail(['--suite', 'bogus', '--dry-run'], 'unknown --suite must be rejected');
});

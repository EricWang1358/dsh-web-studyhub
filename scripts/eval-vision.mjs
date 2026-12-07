#!/usr/bin/env node
// @ts-check
/**
 * Offline & live Phase 0.5 Vision IR evaluation CLI runner (`02-algo-eval-tuning.md §3.4`).
 * Mirrors `scripts/eval-jev.mjs` privacy (`--yes` outside public fixtures) & zero-spend guardrails.
 */

import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TUNED_VISION_DEFAULTS, resolveTunedVisionConfig } from '../lib/vision/tuned-defaults.js';
import { filterAssetsStage1 } from '../lib/vision/filter-stage1.js';
import { checkMermaid } from '../lib/vision/mermaid-check.js';
import { buildTriagePrompt, parseTriageResponse } from '../lib/vision/prompts/triage.js';
import { buildExtractIrPrompt, parseAndValidateExtractIrResponse } from '../lib/vision/prompts/extract-ir.js';
import { computeNormalizedTokensPer100Pages } from '../lib/vision/token-meter.js';
import { createEvalSignalPort } from '../evals/vision/signal-provider.mjs';
import {
  clusterBootstrapCI,
  evaluateGates,
  evaluateM1,
  evaluateM2Suite,
  evaluateM3Vhr,
  evaluateM4CardIntegrity,
  evaluateM5Coverage,
  evaluateM6CostLatency,
} from '../evals/vision/vision-eval.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_ROOT = resolve(REPO_ROOT, 'tests/fixtures/vision-eval/public');
const PUBLIC_MANIFEST = resolve(PUBLIC_ROOT, 'manifest.json');

const args = process.argv.slice(2);
const stop = (code, msg) => {
  (code === 0 ? console.log : console.error)(msg);
  process.exit(code);
};
const flag = (name) => {
  const at = args.indexOf(`--${name}`);
  if (at < 0) return undefined;
  const val = args[at + 1];
  if (val === undefined || val.startsWith('--')) {
    stop(2, `Missing or invalid value for --${name}`);
  }
  return val;
};
const has = (name) => args.includes(`--${name}`);
const valueFlags = new Set([
  '--suite', '--arm', '--res', '--view', '--ctx', '--dhash', '--route', '--effort',
  '--topk-policy', '--signal-provider', '--repeats', '--seed', '--judge-model', '--cache-dir', '--out',
]);
const positional = args.filter((arg, i) => !arg.startsWith('--') && !valueFlags.has(args[i - 1]));

if (has('help')) {
  stop(0, 'Usage: node scripts/eval-vision.mjs [<manifest.json> | --suite public] [--arm exp-a|exp-b|exp-c|all] [--res 1024] [--view dual] [--ctx 2] [--dhash 6] [--route r2] [--effort low] [--topk-policy stratified:40] [--signal-provider headless|playwright] [--repeats 1] [--seed 20261206] [--judge-model ID] [--cache-dir .local/vision-eval-cache] [--out report.json] [--dry-run] [--yes]');
}

const suite = flag('suite');
if (suite !== undefined && suite !== 'public') {
  stop(2, `Unknown --suite "${suite}" (expected "public").`);
}
const rawManifest = suite === 'public' ? PUBLIC_MANIFEST : positional[0];
if (!rawManifest) stop(2, 'Missing manifest path or --suite public. Run with --help for usage.');

const isWithin = (childReal, parentReal) => childReal === parentReal || childReal.startsWith(parentReal + sep);
const realPublicRoot = await realpath(PUBLIC_ROOT).catch(() => PUBLIC_ROOT);
const manifestPath = resolve(rawManifest);
if (!isWithin(manifestPath, PUBLIC_ROOT) && !has('yes')) {
  stop(2, `Privacy guardrail: "${manifestPath}" is outside tests/fixtures/vision-eval/public/. Re-run with --yes to confirm evaluation on non-public material.`);
}

let realManifestPath;
let manifest;
try {
  realManifestPath = await realpath(manifestPath);
  if (!isWithin(realManifestPath, realPublicRoot) && !has('yes')) {
    stop(2, `Privacy guardrail: "${realManifestPath}" resolves outside tests/fixtures/vision-eval/public/. Re-run with --yes to confirm evaluation on non-public material.`);
  }
  manifest = JSON.parse(await readFile(realManifestPath, 'utf8'));
} catch (err) {
  stop(2, `Unable to read manifest (${err?.code === 'ENOENT' ? 'not found' : 'invalid JSON'}): ${manifestPath}`);
}
if (!manifest || !Array.isArray(manifest.datasets) || manifest.datasets.length === 0) {
  stop(2, 'Invalid manifest: expected non-empty datasets[] array.');
}

const armArg = (flag('arm') ?? TUNED_VISION_DEFAULTS.arm).toLowerCase();
if (!['exp-a', 'exp-b', 'exp-c', 'all'].includes(armArg)) stop(2, `Invalid --arm: ${armArg}`);

const viewRaw = (flag('view') ?? TUNED_VISION_DEFAULTS.viewMode).toLowerCase();
const viewMode = viewRaw === 'dual' ? 'dual-view' : viewRaw === 'crop' ? 'crop-only' : viewRaw === 'full' ? 'full-page' : viewRaw;
const resArg = flag('res') ? (flag('res') === 'native' ? 'native' : Number(flag('res'))) : TUNED_VISION_DEFAULTS.resolutionEdge;
const ctxArg = flag('ctx') !== undefined ? Number(flag('ctx')) : TUNED_VISION_DEFAULTS.contextParagraphs;
const dhashArg = flag('dhash') !== undefined ? Number(flag('dhash')) : TUNED_VISION_DEFAULTS.tauDhash;
const routeArg = (flag('route') ?? TUNED_VISION_DEFAULTS.routingPolicy).toLowerCase();
const effortArg = (flag('effort') ?? TUNED_VISION_DEFAULTS.stage1ReasoningEffort).toLowerCase();
const topkRaw = flag('topk-policy') ?? `${TUNED_VISION_DEFAULTS.topKPolicy}:${TUNED_VISION_DEFAULTS.defaultTopK}`;
const [topkKind, topkNumStr] = topkRaw.split(':');
const topKPolicy = topkKind === 'global' ? 'global' : 'chapter-stratified';
const defaultTopK = topkNumStr !== undefined && Number.isFinite(Number(topkNumStr)) ? Number(topkNumStr) : TUNED_VISION_DEFAULTS.defaultTopK;

const signalProvider = (flag('signal-provider') ?? 'headless').toLowerCase();
const repeats = flag('repeats') !== undefined ? Math.max(1, Math.trunc(Number(flag('repeats')))) : 1;
const seed = flag('seed') !== undefined ? Math.trunc(Number(flag('seed'))) : 20261206;
const cacheDir = resolve(flag('cache-dir') ?? '.local/vision-eval-cache');
const judgeModel = flag('judge-model') ?? null;
const apiKey = process.env.VISION_EVAL_API_KEY ?? '';
const isDryRun = has('dry-run') || !apiKey;
if (!has('dry-run') && !apiKey) {
  console.log('VISION_EVAL_API_KEY is not set: running 100% zero-network deterministic dry-run.');
}

const config = resolveTunedVisionConfig({
  arm: armArg === 'all' ? 'exp-c' : /** @type {'exp-b' | 'exp-c'} */ (armArg),
  resolutionEdge: /** @type {any} */ (resArg),
  viewMode: /** @type {any} */ (viewMode),
  contextParagraphs: /** @type {any} */ (ctxArg),
  tauDhash: dhashArg,
  routingPolicy: /** @type {any} */ (routeArg),
  stage1ReasoningEffort: /** @type {any} */ (effortArg),
  topKPolicy,
  defaultTopK,
});

const joinCtx = (v) => (Array.isArray(v) ? v.join('\n') : (typeof v === 'string' ? v : ''));

async function resolveSafeAssetBytes(assetPath, realManifestDir) {
  if (typeof assetPath !== 'string' || !assetPath.trim() || isAbsolute(assetPath)) {
    throw new Error(`Invalid or absolute asset.path "${String(assetPath)}"`);
  }
  const candidate = resolve(realManifestDir, assetPath);
  if (!isWithin(candidate, realManifestDir)) {
    throw new Error(`Path traversal rejected for asset.path "${assetPath}"`);
  }
  const realAsset = await realpath(candidate);
  if (!isWithin(realAsset, realManifestDir)) {
    throw new Error(`Symlink escape rejected for asset.path "${assetPath}"`);
  }
  if (!has('yes') && !isWithin(realAsset, realPublicRoot)) {
    throw new Error(`Privacy guardrail: asset.path "${assetPath}" escapes public fixtures without --yes`);
  }
  return new Uint8Array(await readFile(realAsset));
}

async function callLiveVisionModel({ system, user, bytes, mimeType, model }) {
  const endpoint = process.env.VISION_EVAL_ENDPOINT;
  if (!endpoint) {
    throw new Error('Live VLM mode requires VISION_EVAL_ENDPOINT (or pass --dry-run for zero-network fixture replay).');
  }
  const b64 = Buffer.from(bytes).toString('base64');
  const content = bytes?.length
    ? [{ type: 'text', text: user }, { type: 'image_url', image_url: { url: `data:${mimeType || 'image/png'};base64,${b64}` } }]
    : user;
  const started = performance.now();
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model: model || process.env.VISION_EVAL_MODEL || 'gpt-4.1-mini', messages: [{ role: 'system', content: system }, { role: 'user', content }], temperature: 0 }),
  });
  if (!res.ok) throw new Error(`Live VLM HTTP ${res.status}: ${await res.text()}`);
  const data = await res.json();
  const u = data.usage ?? {};
  return {
    text: data.choices?.[0]?.message?.content ?? '',
    usage: {
      uncachedIn: Number(u.prompt_tokens ?? 0),
      cacheRead: Number(u.prompt_tokens_details?.cached_tokens ?? 0),
      visibleOut: Number(u.completion_tokens ?? 0),
      reasoningTokens: Number(u.completion_tokens_details?.reasoning_tokens ?? 0),
      latencyMs: Math.round(performance.now() - started),
    },
  };
}

async function runSingleEval(signalPort) {
  const realManifestDir = await realpath(dirname(realManifestPath));
  const m1Items = [];
  const m2Items = [];
  const m3Items = [];
  const allCards = [];
  const validFigureMap = new Map();
  const coverageItems = [];
  const m6Runs = [];
  const c5100pLatenciesMs = [];
  const stage1Summary = [];
  const armsToScore = armArg === 'all' ? ['exp-a', 'exp-b', 'exp-c'] : ['exp-a', 'exp-b', 'exp-c'].filter((a) => a === armArg || a === 'exp-a');

  for (const ds of manifest.datasets) {
    const loadedAssets = await Promise.all(
      (ds.assets ?? []).map(async (asset) => {
        const bytes = await resolveSafeAssetBytes(asset.path, realManifestDir);
        return {
          raw: asset,
          input: {
            id: asset.figureId,
            page: asset.page,
            mimeType: asset.mimeType,
            bytes,
            bbox: asset.bbox ?? null,
            caption: asset.caption ?? '',
            contextBefore: joinCtx(asset.contextBefore),
            contextAfter: joinCtx(asset.contextAfter),
            type: asset.type,
            chapter: asset.chapterBreadcrumb ?? ds.id,
          },
        };
      }),
    );

    const stage1 = await filterAssetsStage1(loadedAssets.map((a) => a.input), {
      totalPages: ds.totalPages,
      tauDhash: config.tauDhash,
      sInfoLow: config.sInfoLow,
      sInfoHigh: config.sInfoHigh,
      topK: config.defaultTopK,
      topKPolicy: config.topKPolicy,
      imageSignalPort: signalPort.port,
    });

    const stageById = new Map(stage1.items.map((it) => [it.id, it]));
    stage1Summary.push({
      datasetId: ds.id,
      total: stage1.items.length,
      coreCandidates: stage1.coreCandidates.length,
      triage: stage1.triage.length,
      decorative: stage1.decorative.length,
      superseded: stage1.superseded.length,
    });

    let c5DocLatencyMs = 0;
    for (const { raw, input } of loadedAssets) {
      const assetSha = stageById.get(raw.figureId)?.sha256;
      validFigureMap.set(raw.figureId, { ...raw, assetSha256: assetSha, sha256: assetSha });
      const s1 = stageById.get(raw.figureId);
      const dryPred = raw.dryRunPrediction ?? {};
      let predictedKeep = Boolean(s1?.keep);
      let triageConf = s1?.failOpen ? 0.60 : (s1?.keep ? 0.95 : 0.98);

      let liveTriageUsage = null;
      if (s1?.needsTriage || (isDryRun && dryPred.triage)) {
        const triagePrompt = buildTriagePrompt({ batchMode: config.triageBatchMode, items: [{ id: raw.figureId, page: raw.page, caption: raw.caption }], context: { chapterBreadcrumb: raw.chapterBreadcrumb, pageTextSnippet: input.contextBefore } });
        let rawTriageText = JSON.stringify(dryPred.triage ?? { keep: predictedKeep, confidence: triageConf });
        if (!isDryRun) {
          const live = await callLiveVisionModel({ system: triagePrompt.system, user: triagePrompt.user, bytes: input.bytes, mimeType: raw.mimeType, model: judgeModel });
          rawTriageText = live.text;
          liveTriageUsage = live.usage;
        }
        const parsedTriage = parseTriageResponse(rawTriageText, { minConfidence: config.triageMinConfidence });
        if (s1?.needsTriage || !isDryRun) {
          predictedKeep = parsedTriage.keep;
          triageConf = parsedTriage.confidence ?? 0.65;
        } else if (dryPred.triage?.confidence !== undefined) {
          triageConf = dryPred.triage.confidence;
        }
      }

      const baselineTokens = raw.dryRunUsage?.['exp-a']?.uncachedIn ?? 0;
      const actualTokens = !predictedKeep ? 0 : (raw.dryRunUsage?.[config.arm]?.uncachedIn ?? baselineTokens);
      m1Items.push({
        documentId: ds.documentId,
        page: raw.page,
        category: ds.category,
        isCore: Boolean(raw.isCore),
        predictedKeep,
        confidence: triageConf,
        baselineTokens,
        actualTokens,
      });

      let liveIrUsage = null;
      if (raw.goldIr && (dryPred.ir || !isDryRun)) {
        const archetype = raw.archetype ?? raw.goldIr?.payload?.archetype ?? 'flowchart';
        const irPrompt = buildExtractIrPrompt({
          archetype,
          viewMode: config.viewMode,
          contextBefore: raw.contextBefore,
          contextAfter: raw.contextAfter,
          chapterBreadcrumb: raw.chapterBreadcrumb ?? ds.id,
          caption: raw.caption,
        });
        let rawIrText = dryPred.ir ? JSON.stringify(dryPred.ir) : '';
        if (!isDryRun) {
          const live = await callLiveVisionModel({ system: irPrompt.system, user: irPrompt.user, bytes: input.bytes, mimeType: raw.mimeType, model: judgeModel });
          rawIrText = live.text;
          liveIrUsage = live.usage;
        }
        const validated = parseAndValidateExtractIrResponse(rawIrText, {
          documentId: ds.documentId,
          baseRevision: isDryRun ? 'eval-dry' : 'eval-live',
          page: raw.page,
          figureId: raw.figureId,
          assetSha256: assetSha ?? '0'.repeat(64),
          mimeType: raw.mimeType,
          extractionPath: 'converter-crop',
          viewMode: config.viewMode === 'crop-only' ? 'crop' : config.viewMode,
        });

        if (validated.ok) {
          const predIr = validated.baseline;
          if (raw.goldIr?.payload?.graph) m2Items.push({ documentId: ds.documentId, pred: predIr, gold: raw.goldIr });
          if (ds.category === 'C1' || ds.category === 'C4') m3Items.push({ documentId: ds.documentId, category: ds.category, pred: predIr, gold: raw.goldIr });
        } else {
          if (raw.goldIr?.payload?.graph) m2Items.push({ documentId: ds.documentId, pred: { nodes: [], edges: [], mermaid: '' }, gold: raw.goldIr });
          if (ds.category === 'C1' || ds.category === 'C4') m3Items.push({ documentId: ds.documentId, category: ds.category, hallucinated: true });
        }
      }

      if (isDryRun) {
        for (const arm of armsToScore) {
          const u = raw.dryRunUsage?.[arm];
          if (u) m6Runs.push({ arm, ...u, pages: ds.totalPages / loadedAssets.length });
        }
        if (String(ds.category ?? '').toUpperCase() === 'C5') {
          const uArm = raw.dryRunUsage?.[config.arm];
          if (uArm?.latencyMs) c5DocLatencyMs += uArm.latencyMs;
        }
      } else if (liveTriageUsage || liveIrUsage) {
        const lat = (liveTriageUsage?.latencyMs ?? 0) + (liveIrUsage?.latencyMs ?? 0);
        m6Runs.push({
          arm: config.arm,
          uncachedIn: (liveTriageUsage?.uncachedIn ?? 0) + (liveIrUsage?.uncachedIn ?? 0),
          cacheRead: (liveTriageUsage?.cacheRead ?? 0) + (liveIrUsage?.cacheRead ?? 0),
          visibleOut: (liveTriageUsage?.visibleOut ?? 0) + (liveIrUsage?.visibleOut ?? 0),
          reasoningTokens: (liveTriageUsage?.reasoningTokens ?? 0) + (liveIrUsage?.reasoningTokens ?? 0),
          latencyMs: lat,
          pages: ds.totalPages / loadedAssets.length,
        });
        if (String(ds.category ?? '').toUpperCase() === 'C5') c5DocLatencyMs += lat;
      }
    }

    if (String(ds.category ?? '').toUpperCase() === 'C5' && c5DocLatencyMs > 0 && ds.totalPages > 0) {
      c5100pLatenciesMs.push(Math.round((c5DocLatencyMs / ds.totalPages) * 100));
    }
    for (const c of ds.cards ?? []) allCards.push(c);
    for (const f of ds.coverageFacts ?? []) coverageItems.push(f);
  }

  const m1 = evaluateM1(m1Items);
  const m2 = evaluateM2Suite(m2Items, { checkMermaid });
  const m3 = evaluateM3Vhr(m3Items);
  const m4 = evaluateM4CardIntegrity(allCards, { validFigureMap });
  const m5 = evaluateM5Coverage(coverageItems);
  const m6 = evaluateM6CostLatency({ runs: m6Runs, c5100pLatenciesMs });

  const normTokCheck = computeNormalizedTokensPer100Pages({
    uncachedIn: m6.arms?.[config.arm]?.uncachedIn ?? 0,
    cacheRead: m6.arms?.[config.arm]?.cacheRead ?? 0,
    visibleOut: m6.arms?.[config.arm]?.visibleOut ?? 0,
    reasoningTokens: m6.arms?.[config.arm]?.reasoningTokens ?? 0,
    pages: Math.max(1, m6.arms?.[config.arm]?.pages ?? 1),
  });

  const bootstrapCI = {
    recallCore: clusterBootstrapCI(m1Items, (s) => evaluateM1(s).recallCore, { clusterKey: 'documentId', B: 1000, seed }),
    precisionCore: clusterBootstrapCI(m1Items, (s) => evaluateM1(s).precisionCore, { clusterKey: 'documentId', B: 1000, seed }),
    nodeF1: clusterBootstrapCI(m2Items, (s) => evaluateM2Suite(s, { checkMermaid }).nodeF1, { clusterKey: 'documentId', B: 1000, seed }),
    directedEdgeF1: clusterBootstrapCI(m2Items, (s) => evaluateM2Suite(s, { checkMermaid }).directedEdgeF1, { clusterKey: 'documentId', B: 1000, seed }),
    vhr: clusterBootstrapCI(m3Items, (s) => evaluateM3Vhr(s).vhr, { clusterKey: 'documentId', B: 1000, seed }),
  };

  const gates = evaluateGates({ m1, m2, m3, m4, m5, m6 });
  return {
    mode: isDryRun ? 'dry-run' : 'live',
    manifest: realManifestPath,
    signalProvider: signalPort.provider,
    signalCacheStats: signalPort.stats,
    judgeModel,
    repeats,
    seed,
    config,
    stage1Summary,
    metrics: { m1, m2, m3, m4, m5, m6: { ...m6, normTokCheck: Math.round(normTokCheck * 100) / 100 } },
    bootstrapCI,
    gatesPassed: gates.passed,
    gates,
  };
}

let signalPort;
try {
  signalPort = await createEvalSignalPort({ provider: signalProvider, cacheDir });
  let report;
  for (let r = 0; r < repeats; r += 1) report = await runSingleEval(signalPort);
  const outPath = flag('out');
  if (outPath) {
    const resolvedOut = resolve(outPath);
    await mkdir(dirname(resolvedOut), { recursive: true });
    await writeFile(resolvedOut, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }
  console.log(JSON.stringify({
    mode: report.mode,
    signalProvider: report.signalProvider,
    gatesPassed: report.gatesPassed,
    failedGates: report.gates.failedGates,
    m1: { recallCore: report.metrics.m1.recallCore, precisionCore: report.metrics.m1.precisionCore, ece: report.metrics.m1.ece, c5TokenSavings: report.metrics.m1.c5TokenSavings },
    m2: { nodeF1: report.metrics.m2.nodeF1, directedEdgeF1: report.metrics.m2.directedEdgeF1, branchCondAcc: report.metrics.m2.branchCondAcc, mermaidRenderable: report.metrics.m2.mermaidRenderable },
    m3: { vhr: report.metrics.m3.vhr },
    m4: { danglingRefRate: report.metrics.m4.danglingRefRate, unanswerableWithoutImageRate: report.metrics.m4.unanswerableWithoutImageRate, imageMismatchRate: report.metrics.m4.imageMismatchRate },
    m5: { deltaCoverageVsText: report.metrics.m5.deltaCoverageVsText, deltaCoverageVs2080: report.metrics.m5.deltaCoverageVs2080 },
    m6: { expCSavingsVsExpA: report.metrics.m6.expCSavingsVsExpA, normTokPer100p: report.metrics.m6.normTokPer100p, singleImageP95Ms: report.metrics.m6.singleImageP95Ms, c5100pP95Ms: report.metrics.m6.c5100pP95Ms },
  }, null, 2));
  if (!report.gatesPassed) process.exitCode = 1;
} catch (err) {
  stop(2, err instanceof Error ? err.message : String(err));
} finally {
  if (signalPort) await signalPort.dispose();
}

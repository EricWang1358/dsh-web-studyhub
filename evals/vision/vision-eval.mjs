// @ts-check
/**
 * Phase 0.5 Offline Evaluation Math Engine (M1-M6, ECE, Cluster Bootstrap CI, Gates).
 * Pure ESM with zero external/native dependencies; excluded from production package.
 */

import { checkMermaid } from '../../lib/vision/mermaid-check.js';
import { computeNormalizedTokensPer100Pages } from '../../lib/vision/token-meter.js';
import {
  checkC4NumericHallucination,
  extractGraph,
  hungarianMaxWeightMatch,
  jaccardSimilarity,
  normalizeLabel,
  tokenizeMixed,
} from './hungarian.mjs';

export { hungarianMaxWeightMatch, jaccardSimilarity, normalizeLabel, tokenizeMixed };

export const VISION_GATE_THRESHOLDS = Object.freeze({
  recallCore: 0.96,
  precisionCore: 0.85,
  ece: 0.10,
  c5TokenSavings: 0.45,
  nodeF1: 0.92,
  directedEdgeF1: 0.85,
  branchCondAcc: 0.85,
  mermaidRenderable: 0.98,
  vhr: 0.05,
  danglingRefRate: 0.0,
  unanswerableWithoutImageRate: 0.02,
  imageMismatchRate: 0.03,
  deltaCoverageVsText: 0.60,
  deltaCoverageVs2080: 0.35,
  expCSavingsVsExpA: 0.35,
  singleImageP95Ms: 12000,
  c5100pP95Ms: 180000,
});

const round = (v, places = 6) =>
  v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 10 ** places) / 10 ** places;
const clamp01 = (v) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
const p95Of = (values) => {
  const nums = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  return nums.length ? nums[Math.min(nums.length - 1, Math.floor(nums.length * 0.95))] : null;
};

/**
 * Equal-width 10-bin Expected Calibration Error matching `lib/jev-eval.js:30-39`.
 * @param {Array<{ confidence: number, correct: boolean }>} samples
 * @param {number} [binCount=10]
 */
export function computeEce(samples, binCount = 10) {
  const list = Array.isArray(samples) ? samples : [];
  if (!list.length) return { ece: 0, bins: [] };
  const bins = Array.from({ length: binCount }, (_, index) => ({
    from: round(index / binCount, 6) ?? 0,
    to: round((index + 1) / binCount, 6) ?? 1,
    n: 0,
    confidence: 0,
    accuracy: 0,
  }));
  for (const sample of list) {
    const conf = clamp01(Number(sample?.confidence));
    const bin = bins[Math.min(binCount - 1, Math.floor(conf * binCount))];
    bin.n += 1;
    bin.confidence += conf;
    bin.accuracy += sample?.correct ? 1 : 0;
  }
  let ece = 0;
  for (const bin of bins) {
    if (!bin.n) continue;
    bin.confidence /= bin.n;
    bin.accuracy /= bin.n;
    ece += (Math.abs(bin.accuracy - bin.confidence) * bin.n) / list.length;
  }
  return {
    ece: round(ece, 6) ?? 0,
    bins: bins.filter((b) => b.n > 0).map((b) => ({ ...b, confidence: round(b.confidence, 4) ?? 0, accuracy: round(b.accuracy, 4) ?? 0 })),
  };
}

/**
 * M1: Gating quality (`Recall_core`, `Precision_core`, `F2`, 10-bin `ECE`, C5 `TokenSavings%`).
 * @param {Array<{ isCore: boolean, predictedKeep: boolean, confidence?: number, correct?: boolean, category?: string, baselineTokens?: number, actualTokens?: number }>} items
 * @param {{ c5Items?: typeof items }} [opts]
 */
export function evaluateM1(items, opts = {}) {
  const list = Array.isArray(items) ? items : [];
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  const calSamples = [];

  for (const item of list) {
    const truth = Boolean(item?.isCore);
    const pred = Boolean(item?.predictedKeep);
    if (truth && pred) tp += 1;
    else if (!truth && pred) fp += 1;
    else if (!truth && !pred) tn += 1;
    else fn += 1;
    if (typeof item?.confidence === 'number' && Number.isFinite(item.confidence)) {
      calSamples.push({ confidence: clamp01(item.confidence), correct: item.correct !== undefined ? Boolean(item.correct) : pred === truth });
    }
  }

  const recallCore = tp + fn > 0 ? tp / (tp + fn) : 1.0;
  const precisionCore = tp + fp > 0 ? tp / (tp + fp) : 1.0;
  const f2Denom = 4 * precisionCore + recallCore;
  const f2 = f2Denom > 0 ? (5 * precisionCore * recallCore) / f2Denom : 0;
  const { ece, bins: eceBins } = computeEce(calSamples, 10);

  const c5List = Array.isArray(opts?.c5Items) ? opts.c5Items : list.filter((it) => String(it?.category ?? '').toUpperCase() === 'C5');
  const c5Total = c5List.length;
  const c5Kept = c5List.filter((it) => Boolean(it?.predictedKeep)).length;
  const baseSum = c5List.reduce((acc, it) => acc + (Number.isFinite(it?.baselineTokens) ? Number(it.baselineTokens) : 0), 0);
  const actualSum = c5List.reduce((acc, it) => acc + (Number.isFinite(it?.actualTokens) ? Number(it.actualTokens) : 0), 0);
  const c5TokenSavings = baseSum > 0 ? 1 - actualSum / baseSum : (c5Total > 0 ? 1 - c5Kept / c5Total : 0);

  return {
    total: list.length, tp, fp, tn, fn,
    recallCore: round(recallCore) ?? 0,
    precisionCore: round(precisionCore) ?? 0,
    f2: round(f2) ?? 0,
    ece, eceBins, c5Total, c5Kept,
    c5TokenSavings: round(c5TokenSavings) ?? 0,
    c5TokenSavingsPct: round(c5TokenSavings * 100, 2) ?? 0,
  };
}

function f1FromCounts(tp, predCount, goldCount) {
  if (predCount === 0 && goldCount === 0) return { p: 1.0, r: 1.0, f1: 1.0 };
  if (predCount === 0 || goldCount === 0) return { p: 0.0, r: 0.0, f1: 0.0 };
  const p = tp / predCount;
  const r = tp / goldCount;
  return { p, r, f1: p + r > 0 ? (2 * p * r) / (p + r) : 0 };
}

/**
 * M2: CJK+ASCII >= 0.80 pre-pruned Hungarian node & directed-edge evaluation for one graph.
 * @param {unknown} predInput
 * @param {unknown} goldInput
 * @param {{ nodeThreshold?: number, guardThreshold?: number, checkMermaid?: (src: string) => boolean | { ok?: boolean, valid?: boolean } }} [opts]
 */
export function evaluateM2Graph(predInput, goldInput, opts = {}) {
  const nodeThreshold = opts?.nodeThreshold ?? 0.80;
  const guardThreshold = opts?.guardThreshold ?? 0.70;
  const pred = extractGraph(predInput);
  const gold = extractGraph(goldInput);
  const pNodes = pred.nodes;
  const gNodes = gold.nodes;
  const pTokens = pNodes.map((n) => tokenizeMixed(n?.label ?? n?.id ?? ''));
  const gTokens = gNodes.map((n) => tokenizeMixed(n?.label ?? n?.id ?? ''));
  const weights = pTokens.map((pt) => gTokens.map((gt) => (pt.size === 0 && gt.size === 0 ? 1.0 : jaccardSimilarity(pt, gt))));

  const { matches } = hungarianMaxWeightMatch(weights, { threshold: nodeThreshold });
  const predToGold = new Map();
  for (const m of matches) {
    const pid = pNodes[m.predIndex]?.id;
    const gid = gNodes[m.goldIndex]?.id;
    if (pid !== undefined && gid !== undefined) predToGold.set(String(pid), String(gid));
  }
  const nodeScores = f1FromCounts(matches.length, pNodes.length, gNodes.length);

  const pEdges = pred.edges;
  const gEdges = gold.edges;
  const matchedEdges = [];
  const usedGold = new Set();
  for (const pe of pEdges) {
    const mappedFrom = predToGold.get(String(pe?.from));
    const mappedTo = predToGold.get(String(pe?.to));
    if (mappedFrom === undefined || mappedTo === undefined) continue;
    let bestIdx = -1;
    let bestScore = -1;
    for (let j = 0; j < gEdges.length; j += 1) {
      if (usedGold.has(j)) continue;
      const ge = gEdges[j];
      if (String(ge?.from) === mappedFrom && String(ge?.to) === mappedTo) {
        const score = jaccardSimilarity(tokenizeMixed(pe?.guard ?? ''), tokenizeMixed(ge?.guard ?? ''));
        if (score > bestScore) { bestScore = score; bestIdx = j; }
      }
    }
    if (bestIdx >= 0) {
      usedGold.add(bestIdx);
      matchedEdges.push({ predEdge: pe, goldEdge: gEdges[bestIdx] });
    }
  }
  const edgeScores = f1FromCounts(matchedEdges.length, pEdges.length, gEdges.length);

  let guardTotal = 0;
  let guardMatched = 0;
  for (const { predEdge, goldEdge } of matchedEdges) {
    const gGuard = String(goldEdge?.guard ?? '').trim();
    if (!gGuard) continue;
    guardTotal += 1;
    if (jaccardSimilarity(tokenizeMixed(predEdge?.guard ?? ''), tokenizeMixed(gGuard)) >= guardThreshold) guardMatched += 1;
  }

  let mermaidRenderable = null;
  if (pred.mermaid !== null) {
    const checkFn = typeof opts?.checkMermaid === 'function' ? opts.checkMermaid : checkMermaid;
    const res = checkFn(pred.mermaid);
    mermaidRenderable = typeof res === 'boolean' ? res : Boolean(res?.ok ?? res?.valid);
  }

  return {
    nodeF1: round(nodeScores.f1) ?? 0,
    nodePrecision: round(nodeScores.p) ?? 0,
    nodeRecall: round(nodeScores.r) ?? 0,
    tpNodes: matches.length,
    predNodeCount: pNodes.length,
    goldNodeCount: gNodes.length,
    directedEdgeF1: round(edgeScores.f1) ?? 0,
    edgePrecision: round(edgeScores.p) ?? 0,
    edgeRecall: round(edgeScores.r) ?? 0,
    tpEdges: matchedEdges.length,
    predEdgeCount: pEdges.length,
    goldEdgeCount: gEdges.length,
    branchCondAcc: guardTotal > 0 ? round(guardMatched / guardTotal) : null,
    guardMatched,
    guardTotal,
    mermaidRenderable,
    nodeMapping: Object.fromEntries(predToGold),
  };
}

/**
 * Aggregate M2 metrics across a suite of graph items.
 * @param {Array<{ pred?: unknown, gold?: unknown, prediction?: unknown, goldIr?: unknown }>} items
 * @param {{ nodeThreshold?: number, guardThreshold?: number, checkMermaid?: (src: string) => boolean | { ok?: boolean, valid?: boolean } }} [opts]
 */
export function evaluateM2Suite(items, opts = {}) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) {
    return { count: 0, nodeF1: 1.0, directedEdgeF1: 1.0, branchCondAcc: 1.0, mermaidRenderable: 1.0, guardMatched: 0, guardTotal: 0, perItem: [] };
  }
  const perItem = list.map((item) => evaluateM2Graph(item.pred ?? item.prediction, item.gold ?? item.goldIr, opts));
  const mean = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;
  const guardMatched = perItem.reduce((s, r) => s + r.guardMatched, 0);
  const guardTotal = perItem.reduce((s, r) => s + r.guardTotal, 0);
  const guardItems = perItem.filter((r) => r.branchCondAcc !== null);
  const mermaidItems = perItem.filter((r) => r.mermaidRenderable !== null);
  return {
    count: perItem.length,
    nodeF1: round(mean(perItem.map((r) => r.nodeF1))) ?? 0,
    directedEdgeF1: round(mean(perItem.map((r) => r.directedEdgeF1))) ?? 0,
    branchCondAcc: guardTotal > 0 ? round(guardMatched / guardTotal) : 1.0,
    macroBranchCondAcc: guardItems.length ? round(mean(guardItems.map((r) => r.branchCondAcc ?? 0))) : 1.0,
    mermaidRenderable: mermaidItems.length ? round(mermaidItems.filter((r) => r.mermaidRenderable).length / mermaidItems.length) : 1.0,
    guardMatched,
    guardTotal,
    perItem,
  };
}

/**
 * M3: Visual Hallucination Rate (`VHR`) with deterministic edge-table (C1) & numeric (C4) checks.
 * @param {Array<{ category?: string, archetype?: string, pred?: unknown, gold?: unknown, prediction?: unknown, goldIr?: unknown, hallucinated?: boolean }>} items
 * @param {{ relTol?: number }} [opts]
 */
export function evaluateM3Vhr(items, opts = {}) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return { total: 0, hallucinatedCount: 0, vhr: 0, perCategory: {} };
  const relTol = opts?.relTol ?? 0.02;
  let hallucinatedCount = 0;
  const perCategory = {};

  for (const item of list) {
    const cat = String(item?.category ?? 'UNKNOWN').toUpperCase();
    const predRaw = item?.pred ?? item?.prediction;
    const goldRaw = item?.gold ?? item?.goldIr;
    const predP = predRaw?.payload ?? predRaw;
    const goldP = goldRaw?.payload ?? goldRaw;
    const archetype = item?.archetype ?? goldP?.archetype ?? predP?.archetype;

    let hallucinated = Boolean(item?.hallucinated);
    if (item?.hallucinated === undefined && predP && goldP) {
      if (archetype === 'flowchart' || archetype === 'sequence' || archetype === 'state') {
        const gRes = evaluateM2Graph(predP, goldP);
        hallucinated = (gRes.predNodeCount - gRes.tpNodes) > 0 || (gRes.predEdgeCount - gRes.tpEdges) > 0 || (gRes.guardTotal - gRes.guardMatched) > 0;
      } else if (archetype === 'chart_plot' || archetype === 'table_bit_layout') {
        hallucinated = checkC4NumericHallucination(predP, goldP, relTol);
      }
    }

    if (hallucinated) hallucinatedCount += 1;
    const entry = (perCategory[cat] ??= { total: 0, hallucinatedCount: 0, vhr: 0 });
    entry.total += 1;
    if (hallucinated) entry.hallucinatedCount += 1;
    entry.vhr = round(entry.hallucinatedCount / entry.total) ?? 0;
  }
  return { total: list.length, hallucinatedCount, vhr: round(hallucinatedCount / list.length) ?? 0, perCategory };
}

/**
 * M4: Card figure integrity — dangling references, text-blind unanswerability, and image mismatch rate.
 * @param {Array<{ id?: string, figureRefs?: Array<{ figureId: string, assetSha256?: string }>, danglingRef?: boolean, unanswerableWithoutImage?: boolean, answerableWithoutImage?: boolean, imageMismatch?: boolean }>} cards
 * @param {{ validFigureIds?: Set<string> | string[], validFigureMap?: Map<string, { assetSha256?: string }> | Record<string, { assetSha256?: string }> }} [opts]
 */
export function evaluateM4CardIntegrity(cards, opts = {}) {
  const list = Array.isArray(cards) ? cards : [];
  if (!list.length) {
    return { totalCards: 0, totalRefs: 0, danglingRefCount: 0, danglingRefRate: 0, unanswerableCount: 0, unanswerableWithoutImageRate: 0, mismatchCount: 0, imageMismatchRate: 0 };
  }
  const validIds = opts?.validFigureIds instanceof Set ? opts.validFigureIds : (Array.isArray(opts?.validFigureIds) ? new Set(opts.validFigureIds) : null);
  const validMap = opts?.validFigureMap instanceof Map ? opts.validFigureMap : (opts?.validFigureMap && typeof opts.validFigureMap === 'object' ? new Map(Object.entries(opts.validFigureMap)) : null);

  let totalRefs = 0;
  let danglingRefCount = 0;
  let unanswerableCount = 0;
  let mismatchCount = 0;

  for (const card of list) {
    const refs = Array.isArray(card?.figureRefs) ? card.figureRefs : [];
    totalRefs += refs.length;
    let dangling = Boolean(card?.danglingRef);
    let mismatch = Boolean(card?.imageMismatch);
    for (const ref of refs) {
      if (validIds && !validIds.has(ref?.figureId)) dangling = true;
      if (validMap) {
        const fig = validMap.get(ref?.figureId);
        const figSha = fig?.assetSha256 ?? fig?.sha256;
        if (!fig) dangling = true;
        else if (ref?.assetSha256 && figSha && ref.assetSha256 !== figSha) mismatch = true;
      }
    }
    if (dangling) danglingRefCount += 1;
    if (mismatch) mismatchCount += 1;
    if (card?.unanswerableWithoutImage === true || card?.answerableWithoutImage === false) unanswerableCount += 1;
  }

  return {
    totalCards: list.length,
    totalRefs,
    danglingRefCount,
    danglingRefRate: round(danglingRefCount / list.length) ?? 0,
    unanswerableCount,
    unanswerableWithoutImageRate: round(unanswerableCount / list.length) ?? 0,
    mismatchCount,
    imageMismatchRate: round(mismatchCount / list.length) ?? 0,
  };
}

/**
 * M5: Visual-only golden fact coverage delta vs text-only and #2080 (`ownChars >= 200`) baselines.
 * @param {Array<Record<string, unknown>>} items
 */
export function evaluateM5Coverage(items) {
  const list = Array.isArray(items) ? items : [];
  let totalVisualFacts = 0;
  let visionCovered = 0;
  let textCovered = 0;
  let baseline2080Covered = 0;

  for (const item of list) {
    if (typeof item?.totalVisualFacts === 'number') {
      totalVisualFacts += item.totalVisualFacts;
      visionCovered += Number(item.visionCovered ?? 0);
      textCovered += Number(item.textCovered ?? 0);
      baseline2080Covered += Number(item.baseline2080Covered ?? 0);
    } else if (item?.visualOnly !== false) {
      totalVisualFacts += 1;
      if (item?.coveredByVision) visionCovered += 1;
      if (item?.coveredByText) textCovered += 1;
      if (item?.coveredBy2080) baseline2080Covered += 1;
    }
  }
  if (!totalVisualFacts) {
    return { totalVisualFacts: 0, visionCoverage: 0, textCoverage: 0, baseline2080Coverage: 0, deltaCoverageVsText: 0, deltaCoverageVs2080: 0 };
  }
  const visionCoverage = visionCovered / totalVisualFacts;
  const textCoverage = textCovered / totalVisualFacts;
  const baseline2080Coverage = baseline2080Covered / totalVisualFacts;
  return {
    totalVisualFacts,
    visionCoverage: round(visionCoverage) ?? 0,
    textCoverage: round(textCoverage) ?? 0,
    baseline2080Coverage: round(baseline2080Coverage) ?? 0,
    deltaCoverageVsText: round(visionCoverage - textCoverage) ?? 0,
    deltaCoverageVs2080: round(visionCoverage - baseline2080Coverage) ?? 0,
  };
}

/**
 * Pure token normalization formula (`02 §3.2`):
 * `NormTok/100p = (uncachedIn + 0.1 * cacheRead + 4 * (visibleOut + reasoningTokens)) / pages * 100`.
 */
export function computeNormTokPer100p({ uncachedIn = 0, cacheRead = 0, visibleOut = 0, reasoningTokens = 0, pages = 1 }) {
  const safePages = pages > 0 ? pages : 1;
  return computeNormalizedTokensPer100Pages({ uncachedIn, cacheRead, visibleOut, reasoningTokens, pages: safePages });
}

/**
 * M6: Normalized token cost (including reasoningTokens) and P95 wall-clock latency.
 * @param {{ runs?: Array<Record<string, any>>, arms?: Record<string, Record<string, number>>, singleImageLatenciesMs?: number[], c5100pLatenciesMs?: number[] }} input
 */
export function evaluateM6CostLatency(input = {}) {
  const armsAgg = {
    'exp-a': { uncachedIn: 0, cacheRead: 0, visibleOut: 0, reasoningTokens: 0, pages: 0 },
    'exp-b': { uncachedIn: 0, cacheRead: 0, visibleOut: 0, reasoningTokens: 0, pages: 0 },
    'exp-c': { uncachedIn: 0, cacheRead: 0, visibleOut: 0, reasoningTokens: 0, pages: 0 },
  };
  const singleLatencies = [...(input.singleImageLatenciesMs ?? [])];
  const c5Latencies = [...(input.c5100pLatenciesMs ?? [])];
  const addUsage = (armKey, u) => {
    const slot = (armsAgg[armKey] ??= { uncachedIn: 0, cacheRead: 0, visibleOut: 0, reasoningTokens: 0, pages: 0 });
    slot.uncachedIn += Number(u?.uncachedIn ?? 0);
    slot.cacheRead += Number(u?.cacheRead ?? 0);
    slot.visibleOut += Number(u?.visibleOut ?? 0);
    slot.reasoningTokens += Number(u?.reasoningTokens ?? 0);
    slot.pages += Number(u?.pages ?? 0);
  };

  if (input.arms && typeof input.arms === 'object') {
    for (const [armName, u] of Object.entries(input.arms)) addUsage(armName.toLowerCase(), u);
  }
  for (const r of input.runs ?? []) {
    addUsage(String(r?.arm ?? 'exp-c').toLowerCase(), r);
    if (typeof r?.latencyMs === 'number' && Number.isFinite(r.latencyMs)) {
      if (String(r?.category ?? '').toUpperCase() === 'C5_100P') c5Latencies.push(r.latencyMs);
      else singleLatencies.push(r.latencyMs);
    }
  }

  const normFor = (key) => (armsAgg[key]?.pages > 0 ? round(computeNormTokPer100p(armsAgg[key]), 2) : null);
  const expANormTokPer100p = normFor('exp-a');
  const expBNormTokPer100p = normFor('exp-b');
  const expCNormTokPer100p = normFor('exp-c');
  const normTokRatioCtoA = expANormTokPer100p && expCNormTokPer100p !== null ? round(expCNormTokPer100p / expANormTokPer100p) : null;
  const expCSavingsVsExpA = normTokRatioCtoA !== null ? round(1 - normTokRatioCtoA) : null;

  return {
    normTokPer100p: expCNormTokPer100p ?? expBNormTokPer100p ?? expANormTokPer100p,
    expANormTokPer100p,
    expBNormTokPer100p,
    expCNormTokPer100p,
    normTokRatioCtoA,
    expCSavingsVsExpA,
    singleImageP95Ms: round(p95Of(singleLatencies), 1),
    c5100pP95Ms: round(p95Of(c5Latencies), 1),
    arms: armsAgg,
  };
}

/** Deterministic 32-bit PRNG (Mulberry32). */
export function mulberry32(seed = 20261206) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function quantile(sorted, q) {
  if (!sorted.length) return null;
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  return sorted[base] + (pos - base) * (sorted[Math.min(sorted.length - 1, base + 1)] - sorted[base]);
}

/**
 * Cluster-level non-parametric bootstrap 95% CI (`[q_0.025, q_0.975]`).
 * @template T
 * @param {T[]} items
 * @param {(sample: T[]) => number | null | undefined} metricFn
 * @param {{ clusterKey?: string | string[] | ((item: T, index: number) => string), B?: number, seed?: number }} [opts]
 */
export function clusterBootstrapCI(items, metricFn, { clusterKey = 'documentId', B = 1000, seed = 20261206 } = {}) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return { mean: null, low: null, high: null, pointEstimate: null, B, seed, clusterCount: 0 };

  const groups = new Map();
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    const key = typeof clusterKey === 'function'
      ? String(clusterKey(item, i))
      : (Array.isArray(clusterKey) ? clusterKey.map((k) => String(item?.[k] ?? '')).join('\0') : String(item?.[clusterKey] ?? `item-${i}`));
    let bucket = groups.get(key);
    if (!bucket) { bucket = []; groups.set(key, bucket); }
    bucket.push(item);
  }

  const clusters = Array.from(groups.values());
  const k = clusters.length;
  const rng = mulberry32(seed);
  const pointRaw = metricFn(list);
  const pointEstimate = typeof pointRaw === 'number' && Number.isFinite(pointRaw) ? round(pointRaw) : null;
  const stats = [];

  for (let b = 0; b < B; b += 1) {
    const sample = [];
    for (let c = 0; c < k; c += 1) sample.push(...clusters[Math.floor(rng() * k)]);
    const val = metricFn(sample);
    if (typeof val === 'number' && Number.isFinite(val)) stats.push(val);
  }
  if (!stats.length) return { mean: null, low: null, high: null, pointEstimate, B, seed, clusterCount: k };
  stats.sort((a, b) => a - b);
  return {
    mean: round(stats.reduce((a, b) => a + b, 0) / stats.length),
    low: round(quantile(stats, 0.025)),
    high: round(quantile(stats, 0.975)),
    pointEstimate,
    B,
    seed,
    clusterCount: k,
  };
}

/**
 * Evaluate M1-M6 release gates and emit the 3-step Exp-C fallback decision tree (`02 §3.3`).
 */
export function evaluateGates(summary = {}) {
  const m1 = summary.m1 ?? {};
  const m2 = summary.m2 ?? {};
  const m3 = summary.m3 ?? {};
  const m4 = summary.m4 ?? {};
  const m5 = summary.m5 ?? {};
  const m6 = summary.m6 ?? {};
  const t = VISION_GATE_THRESHOLDS;
  const check = (name, actual, op, threshold) => {
    if (actual === null || actual === undefined || !Number.isFinite(actual)) return { name, actual: null, op, threshold, passed: null, skipped: true };
    return { name, actual, op, threshold, passed: op === '>=' ? actual >= threshold : actual <= threshold, skipped: false };
  };

  const checks = [
    check('m1.recallCore', m1.recallCore, '>=', t.recallCore),
    check('m1.precisionCore', m1.precisionCore, '>=', t.precisionCore),
    check('m1.ece', m1.ece, '<=', t.ece),
    check('m1.c5TokenSavings', m1.c5TokenSavings, '>=', t.c5TokenSavings),
    check('m2.nodeF1', m2.nodeF1, '>=', t.nodeF1),
    check('m2.directedEdgeF1', m2.directedEdgeF1, '>=', t.directedEdgeF1),
    check('m2.branchCondAcc', m2.branchCondAcc, '>=', t.branchCondAcc),
    check('m2.mermaidRenderable', m2.mermaidRenderable, '>=', t.mermaidRenderable),
    check('m3.vhr', m3.vhr, '<=', t.vhr),
    check('m4.danglingRefRate', m4.danglingRefRate, '<=', t.danglingRefRate),
    check('m4.unanswerableWithoutImageRate', m4.unanswerableWithoutImageRate, '<=', t.unanswerableWithoutImageRate),
    check('m4.imageMismatchRate', m4.imageMismatchRate, '<=', t.imageMismatchRate),
    check('m5.deltaCoverageVsText', m5.deltaCoverageVsText, '>=', t.deltaCoverageVsText),
    check('m5.deltaCoverageVs2080', m5.deltaCoverageVs2080, '>=', t.deltaCoverageVs2080),
    check('m6.expCSavingsVsExpA', m6.expCSavingsVsExpA, '>=', t.expCSavingsVsExpA),
    check('m6.singleImageP95Ms', m6.singleImageP95Ms, '<=', t.singleImageP95Ms),
    check('m6.c5100pP95Ms', m6.c5100pP95Ms, '<=', t.c5100pP95Ms),
  ];

  const failedGates = checks.filter((c) => c.passed === false).map((c) => c.name);
  const fallbackRecommendations = [];
  const ratioCtoA = m6.normTokRatioCtoA ?? (m6.expCSavingsVsExpA !== null && m6.expCSavingsVsExpA !== undefined ? 1 - m6.expCSavingsVsExpA : null);
  if (ratioCtoA !== null && ratioCtoA > 0.65) {
    fallbackRecommendations.push({
      step: 1,
      trigger: 'M6 NormTok_C / NormTok_A > 0.65 (< 35% token savings vs Exp-A)',
      action: "Lock stage1ReasoningEffort='low' and tighten Exp-C secondary crop thresholds to spatial_schematic || nodes > 10 || conf < 0.80.",
    });
  }
  if ((typeof m2.directedEdgeF1 === 'number' && m2.directedEdgeF1 < t.directedEdgeF1) || (typeof m3.vhr === 'number' && m3.vhr > t.vhr)) {
    fallbackRecommendations.push({
      step: 2,
      trigger: 'M2 DirectedEdge_F1 < 0.85 or M3 VHR > 0.05',
      action: 'Enable default dual-view for flowchart/state and split extraction into JSON nodes/edges -> deterministic Mermaid synthesis.',
    });
  }
  const cmp = summary.expBComparison;
  if (cmp && ((typeof m3.vhr === 'number' && typeof cmp.vhrB === 'number' && m3.vhr > cmp.vhrB) ||
      (typeof m6.expCNormTokPer100p === 'number' && typeof cmp.normTokB === 'number' && m6.expCNormTokPer100p > cmp.normTokB)) &&
      Math.max(cmp.m2GainCvsB ?? 0, cmp.m5GainCvsB ?? 0) < 0.03) {
    fallbackRecommendations.push({
      step: 3,
      trigger: 'Exp-C remains worse than Exp-B on M3/M6 with < +0.03 M2/M5 gain',
      action: 'Fallback main route to Exp-B (text-only IR downstream), keeping mandatory secondary crop only for spatial_schematic.',
    });
  }
  return { passed: failedGates.length === 0, checks, failedGates, fallbackRecommendations };
}

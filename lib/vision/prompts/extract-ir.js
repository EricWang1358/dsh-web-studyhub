// @ts-check
/* Stage 1/Deep Vision Archetype-Typed IR extraction prompt builder & schema-backed validator (Phase 0.5).
   Pure browser-safe leaf module: zero Node built-ins, zero lib/contexts/*, lib/jobs/*, or ui/* imports.
   Integrates lib/vision/schema.js (single source of truth) and lib/vision/mermaid-check.js. */

import { isPlainObject } from '../../shared/primitives.js';
import { checkMermaid, synthesizeMermaidFromIr } from '../mermaid-check.js';
import {
  VISUAL_IR_SCHEMA_VERSION,
  VISION_ARCHETYPES,
  normalizeVisualIrPage,
  sha256Hex,
  visualIrPageId,
} from '../schema.js';
import { TUNED_VISION_DEFAULTS, canonicalJson } from '../tuned-defaults.js';

export { canonicalJson };
export const EXTRACT_IR_PROMPT_VERSION = 'vision-extract-ir/v1';

const ARCHETYPE_SET = new Set(VISION_ARCHETYPES);
const GRAPH_ARCHETYPES = new Set(['flowchart', 'sequence', 'state']);
const ZERO_SHA256 = '0'.repeat(64);
const MAX_SUMMARY_1L_CHARS = 160;

const ARCHETYPE_PAYLOAD_HINTS = Object.freeze({
  flowchart: [
    'payload: {"archetype":"flowchart","mermaid":"flowchart TD\\n  A[\\"Start\\"] --> B[\\"Next\\"]","graph":{"nodes":[{"id":"A","label":"Start","kind":"start|end|decision|state|actor"}],"edges":[{"from":"A","to":"B","guard":"optional condition","directed":true}]}}',
    'Preserve exact arrow direction (`from -> to`), every branch guard/condition, and printed node identifiers.',
  ].join('\n'),
  sequence: [
    'payload: {"archetype":"sequence","mermaid":"sequenceDiagram\\n  Client->>Server: Request","graph":{"nodes":[{"id":"Client","label":"Client","kind":"actor"}],"edges":[{"from":"Client","to":"Server","guard":"Request","directed":true}]}}',
    'Preserve exact chronological message order, sender -> receiver direction, and request/response labels.',
  ].join('\n'),
  state: [
    'payload: {"archetype":"state","mermaid":"stateDiagram-v2\\n  Idle --> Active : start","graph":{"nodes":[{"id":"Idle","label":"Idle","kind":"state"}],"edges":[{"from":"Idle","to":"Active","guard":"start","directed":true}]}}',
    'Preserve exact transition direction, trigger/guard expressions, and initial/terminal states.',
  ].join('\n'),
  chart_plot: [
    'payload: {"archetype":"chart_plot","axes":{"xLabel":"...","xUnit":"...","yLabel":"...","yUnit":"...","scale":"linear|log"},"series":[{"name":"...","points":[{"x":0,"y":1.2}]}],"extrema":[{"series":"...","kind":"min|max|inflection","x":0,"y":1.2}],"trends":["..."],"readouts":[{"label":"...","value":"..."}]}',
    'Preserve exact axis labels, units, linear/log scale, key data points, and extrema without inventing unshown values.',
  ].join('\n'),
  table_bit_layout: [
    'payload: {"archetype":"table_bit_layout","markdownTable":"| Field | Bits | ... |","bitWidth":32,"invariants":["..."]}',
    'Preserve exact column headers, cell values, bit offsets/widths (omit bitWidth if not a bit-field layout), and structural invariants.',
  ].join('\n'),
  formula: [
    'payload: {"archetype":"formula","latex":"...","variables":[{"symbol":"x","meaning":"...","unit":"..."}],"derivationSteps":["..."]}',
    'Use valid LaTeX without unbalanced braces; list every symbol appearing in the equation with its exact printed notation.',
  ].join('\n'),
  spatial_schematic: [
    'payload: {"archetype":"spatial_schematic","components":[{"id":"C1","label":"...","bbox":{"x":0.1,"y":0.2,"w":0.2,"h":0.2}}],"spatialRelations":[{"subject":"C1","relation":"left-of|above|connected-to","object":"C2"}],"callouts":[{"marker":"1","targetId":"C1","description":"..."}]}',
    'Preserve every labeled component, callout marker (e.g. ①/②/A/B), and relative spatial relation accurately.',
  ].join('\n'),
});

/**
 * Normalize an external viewMode alias (`'crop-only'` -> `'crop'`) to `schema.js` `VISION_VIEW_MODES`.
 * @param {unknown} viewMode
 * @returns {'crop' | 'dual-view' | 'full-page' | 'fast-path-0'}
 */
function normalizeSchemaViewMode(viewMode) {
  if (viewMode === 'dual-view' || viewMode === 'full-page' || viewMode === 'fast-path-0' || viewMode === 'crop') {
    return viewMode;
  }
  if (viewMode === 'crop-only') return 'crop';
  return 'dual-view';
}

/**
 * Normalize context paragraph input to an array bounded by `maxParagraphs`.
 * @param {string | string[] | null | undefined} input
 * @param {number} maxParagraphs
 * @param {'tail' | 'head'} side
 * @returns {string[]}
 */
function boundContextParagraphs(input, maxParagraphs, side) {
  const limit = Math.max(0, Math.trunc(Number(maxParagraphs) || 0));
  if (limit === 0 || input == null) return [];
  const list = Array.isArray(input)
    ? input.map((p) => String(p ?? '').trim()).filter(Boolean)
    : String(input).split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  return side === 'tail' ? list.slice(-limit) : list.slice(0, limit);
}

/**
 * Build the Archetype-Typed Visual IR v1 extraction prompt.
 * Supports all 5+2 `VISION_ARCHETYPES`, `dual-view`/`crop-only`/`full-page`, `±N` context paragraphs,
 * chapter breadcrumb, caption, and optional Fast-Path 0 `structuralScaffoldHint`.
 * @param {{
 *   archetype?: (typeof VISION_ARCHETYPES)[number] | 'auto' | null,
 *   viewMode?: 'dual-view' | 'crop-only' | 'crop' | 'full-page',
 *   contextBefore?: string | string[],
 *   contextAfter?: string | string[],
 *   contextParagraphs?: number,
 *   chapterBreadcrumb?: string,
 *   structuralScaffoldHint?: Record<string, unknown> | string | null,
 *   caption?: string,
 *   twoStepGraphSynthesis?: boolean,
 * }} [params]
 */
export function buildExtractIrPrompt({
  archetype = 'auto',
  viewMode = TUNED_VISION_DEFAULTS.viewMode,
  contextBefore = [],
  contextAfter = [],
  contextParagraphs = TUNED_VISION_DEFAULTS.contextParagraphs,
  chapterBreadcrumb = '',
  structuralScaffoldHint = null,
  caption = '',
  twoStepGraphSynthesis = false,
} = {}) {
  const resolvedArchetype = typeof archetype === 'string' && ARCHETYPE_SET.has(/** @type {(typeof VISION_ARCHETYPES)[number]} */ (archetype))
    ? /** @type {(typeof VISION_ARCHETYPES)[number]} */ (archetype)
    : 'auto';

  const resolvedView = viewMode === 'crop-only' || viewMode === 'crop'
    ? 'crop-only'
    : (viewMode === 'full-page' ? 'full-page' : 'dual-view');

  const viewGuidance = resolvedView === 'dual-view'
    ? 'Visual input is DUAL-VIEW: Image 1 is the high-resolution figure crop; Image 2 is the 512px full-page context for external callouts/labels.'
    : resolvedView === 'crop-only'
      ? 'Visual input is CROP-ONLY: a single cropped figure image.'
      : 'Visual input is FULL-PAGE: extract the primary technical figure shown on the page.';

  const payloadSpec = resolvedArchetype === 'auto'
    ? [
        `Select the single best archetype from: ${VISION_ARCHETYPES.join(', ')}.`,
        'NEVER force charts, bit-layout tables, formulas, or spatial schematics into Mermaid.',
        ...VISION_ARCHETYPES.map((key) => `[${key}]\n${ARCHETYPE_PAYLOAD_HINTS[key]}`),
      ].join('\n\n')
    : ARCHETYPE_PAYLOAD_HINTS[resolvedArchetype];

  const system = [
    `You extract Archetype-Typed Visual IR v${VISUAL_IR_SCHEMA_VERSION} as strict JSON.`,
    viewGuidance,
    'Rules:',
    '1. Preserve exact printed identifiers, units, numbers, and arrow directions verbatim; never fabricate missing labels.',
    `2. summary1L must be <= ${MAX_SUMMARY_1L_CHARS} characters and learner-readable.`,
    '3. assertions[] lists verifiable factual statements (`{ id: "A1", statement, regionBbox?, bboxConfidence?, highlightPath? }`). Normalized bboxes satisfy 0<=x,y,w,h<=1 and 0.01<=w*h<=0.80.',
    twoStepGraphSynthesis
      ? '4. For graph archetypes, construct `payload.graph.nodes[]` and `payload.graph.edges[]` first with exact directed edges and guards, then emit matching `payload.mermaid`.'
      : '4. For graph archetypes (`flowchart|sequence|state`), keep `payload.mermaid` and `payload.graph` strictly consistent.',
    '5. Output ONLY valid JSON matching `VisualIrBaselineV1`: {"confidence":0..1,"summary1L":"...","assertions":[...],"payload":{...}}.',
  ].join('\n');

  const before = boundContextParagraphs(contextBefore, contextParagraphs, 'tail');
  const after = boundContextParagraphs(contextAfter, contextParagraphs, 'head');

  const userParts = [];
  if (chapterBreadcrumb) userParts.push(`Chapter breadcrumb: ${chapterBreadcrumb}`);
  if (caption) userParts.push(`Figure caption: ${caption}`);
  if (before.length > 0) userParts.push(`Context before (−${before.length}p):\n${before.join('\n\n')}`);
  if (after.length > 0) userParts.push(`Context after (+${after.length}p):\n${after.join('\n\n')}`);
  if (structuralScaffoldHint != null) {
    const hintStr = typeof structuralScaffoldHint === 'string'
      ? structuralScaffoldHint
      : JSON.stringify(structuralScaffoldHint);
    userParts.push(`Structural scaffold hint (verify against pixels; do NOT trust blindly):\n${hintStr}`);
  }
  userParts.push(`Target payload schema (${resolvedArchetype}):\n${payloadSpec}`);
  userParts.push('Return ONLY the VisualIrBaselineV1 JSON object.');

  return {
    version: EXTRACT_IR_PROMPT_VERSION,
    archetype: resolvedArchetype,
    viewMode: resolvedView,
    system,
    user: userParts.join('\n\n'),
  };
}

/**
 * Extract JSON object from raw model output (handles optional markdown code fences).
 * @param {unknown} rawText
 * @returns {{ ok: boolean, value: Record<string, unknown> | null, error: string | null }}
 */
function extractJson(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return { ok: false, value: null, error: 'Empty extract-ir response' };
  }
  const text = rawText.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidate = fenced ? fenced[1].trim() : text;
  try {
    const parsed = JSON.parse(candidate);
    if (isPlainObject(parsed)) return { ok: true, value: /** @type {Record<string, unknown>} */ (parsed), error: null };
    return { ok: false, value: null, error: 'Extract-IR response JSON must be a plain object' };
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const sliced = JSON.parse(candidate.slice(start, end + 1));
        if (isPlainObject(sliced)) return { ok: true, value: /** @type {Record<string, unknown>} */ (sliced), error: null };
      } catch (err) {
        return { ok: false, value: null, error: err instanceof Error ? err.message : 'Invalid JSON in extract-ir response' };
      }
    }
    return { ok: false, value: null, error: 'Invalid JSON in extract-ir response' };
  }
}

/**
 * Parse, deterministically repair/check Mermaid (for graph archetypes), compute canonical `digest`,
 * and validate a `VisualIrBaselineV1` response against `lib/vision/schema.js`.
 * @param {unknown} rawText
 * @param {{
 *   documentId?: string,
 *   baseRevision?: string,
 *   page?: number,
 *   figureId?: string,
 *   assetSha256?: string,
 *   mimeType?: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif',
 *   extractionPath?: 'converter-crop' | 'zip-media' | 'webview-raster' | 'pdf-xobject' | 'fast-path-0',
 *   viewMode?: 'crop' | 'crop-only' | 'dual-view' | 'full-page' | 'fast-path-0',
 *   caption?: string,
 *   allowMermaidSynthesisFallback?: boolean,
 * }} [ctx]
 */
export function parseAndValidateExtractIrResponse(rawText, ctx = {}) {
  const extracted = extractJson(rawText);
  if (!extracted.ok || !extracted.value) {
    return { ok: false, baseline: null, mermaidCheck: null, warnings: [], error: extracted.error ?? 'Invalid JSON' };
  }

  /** @type {string[]} */
  const warnings = [];
  const raw = { ...extracted.value };

  if (typeof raw.summary1L === 'string' && raw.summary1L.length > MAX_SUMMARY_1L_CHARS) {
    raw.summary1L = `${raw.summary1L.slice(0, MAX_SUMMARY_1L_CHARS - 1)}…`;
    warnings.push(`summary1L truncated to ${MAX_SUMMARY_1L_CHARS} chars`);
  }

  let mermaidCheck = null;
  let mermaidSynthesized = false;
  if (isPlainObject(raw.payload)) {
    const payload = { .../** @type {Record<string, unknown>} */ (raw.payload) };
    if (typeof payload.archetype === 'string' && GRAPH_ARCHETYPES.has(payload.archetype)) {
      const initialCheck = typeof payload.mermaid === 'string' ? checkMermaid(payload.mermaid) : { ok: false, kind: null, errors: [{ code: 'missing-mermaid', message: 'Missing mermaid source' }], stats: { nodes: 0, edges: 0, directedEdges: 0, participants: 0, steps: 0 } };
      mermaidCheck = initialCheck;
      if (!initialCheck.ok && ctx.allowMermaidSynthesisFallback !== false && isPlainObject(payload.graph)) {
        const synthesized = synthesizeMermaidFromIr(payload);
        const recheck = checkMermaid(synthesized);
        if (recheck.ok) {
          payload.mermaid = synthesized;
          mermaidCheck = recheck;
          mermaidSynthesized = true;
          warnings.push('Synthesized valid Mermaid deterministically from payload.graph');
        }
      }
    }
    raw.payload = payload;
  }

  if (typeof raw.digest !== 'string' || !raw.digest.trim()) {
    const { digest: _ignored, ...core } = raw;
    raw.digest = sha256Hex(canonicalJson(core));
  }

  const documentId = ctx.documentId || 'eval-doc';
  const baseRevision = ctx.baseRevision || 'rev-1';
  const page = typeof ctx.page === 'number' && Number.isSafeInteger(ctx.page) && ctx.page >= 1 ? ctx.page : 1;
  const envelope = {
    id: visualIrPageId(documentId, baseRevision, page),
    schemaVersion: VISUAL_IR_SCHEMA_VERSION,
    documentId,
    baseRevision,
    page,
    status: 'ok',
    figures: [
      {
        figureId: ctx.figureId || `fig-p${page}-1`,
        assetSha256: ctx.assetSha256 || ZERO_SHA256,
        mimeType: ctx.mimeType || 'image/png',
        page,
        ...(ctx.caption !== undefined ? { caption: ctx.caption } : {}),
        extractionPath: ctx.extractionPath || 'converter-crop',
        viewMode: normalizeSchemaViewMode(ctx.viewMode),
        status: 'ok',
        vlmBaseline: raw,
      },
    ],
    updatedAt: '2026-12-07T00:00:00.000Z',
  };

  try {
    const normalizedPage = normalizeVisualIrPage(envelope, { requireId: true });
    const figure = normalizedPage.figures[0];
    return {
      ok: true,
      baseline: figure.vlmBaseline,
      mermaidCheck,
      mermaidSynthesized,
      warnings,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      baseline: null,
      mermaidCheck,
      mermaidSynthesized,
      warnings,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

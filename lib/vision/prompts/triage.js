// @ts-check
/* Stage 2 Vision Triage prompt builder & fail-open [C46] response parser (Phase 0.5).
   Pure browser-safe leaf module: zero Node built-ins, zero lib/contexts/*, lib/jobs/*, or ui/* imports.
   Supports `single-512px-low` and `2x2-contact-sheet` batch modes. */

import { isPlainObject } from '../../shared/primitives.js';
import { VISION_ARCHETYPES } from '../schema.js';
import { TUNED_VISION_DEFAULTS } from '../tuned-defaults.js';

export const TRIAGE_PROMPT_VERSION = 'vision-triage/v1';
export const TRIAGE_BATCH_MODES = Object.freeze(['single-512px-low', '2x2-contact-sheet']);

const ARCHETYPE_SET = new Set(VISION_ARCHETYPES);
const TILE_LABELS = Object.freeze(['TL', 'TR', 'BL', 'BR']);

/**
 * Extract the first JSON object from raw LLM output (supports fenced ```json blocks).
 * @param {unknown} rawText
 * @returns {{ ok: boolean, value: Record<string, unknown> | null, error: string | null }}
 */
function extractJsonObject(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return { ok: false, value: null, error: 'Empty triage response' };
  }
  const text = rawText.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidate = fenced ? fenced[1].trim() : text;
  try {
    const parsed = JSON.parse(candidate);
    if (isPlainObject(parsed)) {
      return { ok: true, value: /** @type {Record<string, unknown>} */ (parsed), error: null };
    }
    return { ok: false, value: null, error: 'Parsed triage JSON is not an object' };
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const sliced = JSON.parse(candidate.slice(start, end + 1));
        if (isPlainObject(sliced)) {
          return { ok: true, value: /** @type {Record<string, unknown>} */ (sliced), error: null };
        }
      } catch (err) {
        return { ok: false, value: null, error: err instanceof Error ? err.message : 'Invalid JSON in triage response' };
      }
    }
    return { ok: false, value: null, error: 'Invalid JSON in triage response' };
  }
}

/**
 * Normalize an `archetypeHint` string against `VISION_ARCHETYPES`.
 * @param {unknown} value
 * @returns {(typeof VISION_ARCHETYPES)[number] | null}
 */
function normalizeArchetypeHint(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return ARCHETYPE_SET.has(/** @type {(typeof VISION_ARCHETYPES)[number]} */ (trimmed))
    ? /** @type {(typeof VISION_ARCHETYPES)[number]} */ (trimmed)
    : null;
}

/**
 * Build Stage 2 visual triage prompt for `single-512px-low` or `2x2-contact-sheet`.
 * @param {{
 *   batchMode?: 'single-512px-low' | '2x2-contact-sheet',
 *   items?: Array<{ id?: string, page?: number, caption?: string, tile?: string }>,
 *   context?: { chapterBreadcrumb?: string, pageTextSnippet?: string, documentTitle?: string },
 * }} [params]
 * @returns {{
 *   version: string,
 *   batchMode: 'single-512px-low' | '2x2-contact-sheet',
 *   system: string,
 *   user: string,
 * }}
 */
export function buildTriagePrompt({
  batchMode = TUNED_VISION_DEFAULTS.triageBatchMode,
  items = [],
  context = {},
} = {}) {
  const mode = batchMode === '2x2-contact-sheet' ? '2x2-contact-sheet' : 'single-512px-low';
  const archetypeList = VISION_ARCHETYPES.join(' | ');

  const system = [
    'You are a strict visual triage classifier for educational documents (slides, textbooks, papers).',
    'Decide whether each figure carries substantive instructional content (`keep: true`) or is purely decorative noise (logos, watermarks, background textures, empty frames, stock clip-art: `keep: false`).',
    'High-recall rule: when uncertain or when the figure could be a formula, diagram, chart, table, or technical schematic, set `keep: true` and report honest calibrated `confidence` in [0, 1].',
    `Valid archetypeHint values: ${archetypeList} (or null if decorative/unknown).`,
    'Output ONLY valid JSON matching the exact schema requested; do not include prose outside JSON.',
  ].join('\n');

  const ctxLines = [];
  if (context?.documentTitle) ctxLines.push(`Document: ${context.documentTitle}`);
  if (context?.chapterBreadcrumb) ctxLines.push(`Chapter: ${context.chapterBreadcrumb}`);
  if (context?.pageTextSnippet) ctxLines.push(`Surrounding text: ${String(context.pageTextSnippet).slice(0, 300)}`);

  if (mode === '2x2-contact-sheet') {
    const tiles = (Array.isArray(items) && items.length > 0 ? items.slice(0, 4) : [{ id: 'item-1' }]).map((item, idx) => {
      const tile = item.tile || TILE_LABELS[idx] || `T${idx + 1}`;
      const id = item.id || `item-${idx + 1}`;
      const cap = item.caption ? ` | caption: "${item.caption}"` : '';
      const page = item.page ? ` | page ${item.page}` : '';
      return `- [${tile}] id="${id}"${page}${cap}`;
    });
    const user = [
      ...ctxLines,
      'Classify each tile in the attached 2x2 contact sheet (Top-Left=TL, Top-Right=TR, Bottom-Left=BL, Bottom-Right=BR):',
      ...tiles,
      'Return JSON:',
      '{"items":[{"id":"<id>","keep":true|false,"confidence":0.0..1.0,"reason":"<brief>","archetypeHint":"<archetype>|null"}]}',
    ].join('\n');
    return { version: TRIAGE_PROMPT_VERSION, batchMode: mode, system, user };
  }

  const single = Array.isArray(items) && items[0] ? items[0] : {};
  const metaLines = [];
  if (single.id) metaLines.push(`Figure ID: ${single.id}`);
  if (single.page) metaLines.push(`Page: ${single.page}`);
  if (single.caption) metaLines.push(`Caption: ${single.caption}`);

  const user = [
    ...ctxLines,
    ...metaLines,
    'Classify this single figure (512px low-detail preview). Return JSON:',
    '{"keep":true|false,"confidence":0.0..1.0,"reason":"<brief>","archetypeHint":"<archetype>|null"}',
  ].join('\n');
  return { version: TRIAGE_PROMPT_VERSION, batchMode: mode, system, user };
}

/**
 * Normalize one triage verdict enforcing `[C46]` fail-open:
 * - Missing/invalid `keep` or invalid `confidence` -> `keep: true, failOpen: true`.
 * - `confidence < minConfidence` -> force `keep: true, failOpen: true, lowConfidenceOverride: true`.
 * @param {unknown} raw
 * @param {number} minConfidence
 * @param {string} [fallbackId]
 */
function normalizeSingleVerdict(raw, minConfidence, fallbackId) {
  if (!isPlainObject(raw)) {
    return {
      ...(fallbackId ? { id: fallbackId } : {}),
      keep: true,
      rawKeep: null,
      confidence: 0,
      reason: 'triage-parse-fail-open',
      archetypeHint: null,
      failOpen: true,
      lowConfidenceOverride: false,
      parseError: 'Malformed triage verdict item',
    };
  }
  const rec = /** @type {Record<string, unknown>} */ (raw);
  const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : fallbackId;
  const rawKeep = typeof rec.keep === 'boolean' ? rec.keep : null;
  const confidence = typeof rec.confidence === 'number' && Number.isFinite(rec.confidence) && rec.confidence >= 0 && rec.confidence <= 1
    ? rec.confidence
    : null;
  const reason = typeof rec.reason === 'string' && rec.reason.trim() ? rec.reason.trim() : '';
  const archetypeHint = normalizeArchetypeHint(rec.archetypeHint);

  if (rawKeep === null || confidence === null) {
    return {
      ...(id ? { id } : {}),
      keep: true,
      rawKeep,
      confidence: confidence ?? 0,
      reason: reason || 'triage-invalid-fields-fail-open',
      archetypeHint,
      failOpen: true,
      lowConfidenceOverride: false,
      parseError: rawKeep === null ? 'Missing boolean keep field' : 'Confidence must be finite in [0, 1]',
    };
  }

  const lowConfidenceOverride = confidence < minConfidence;
  return {
    ...(id ? { id } : {}),
    keep: lowConfidenceOverride ? true : rawKeep,
    rawKeep,
    confidence,
    reason: reason || (lowConfidenceOverride ? 'low-confidence-fail-open' : 'classified'),
    archetypeHint,
    failOpen: lowConfidenceOverride,
    lowConfidenceOverride,
    parseError: null,
  };
}

/**
 * Parse Stage 2 triage LLM output strictly following `[C46]` fail-open invariant:
 * parse errors or `confidence < minConfidence` ALWAYS resolve to `keep: true`.
 * @param {unknown} rawText
 * @param {{
 *   minConfidence?: number,
 *   batchMode?: 'single-512px-low' | '2x2-contact-sheet',
 *   expectedIds?: string[],
 * }} [options]
 */
export function parseTriageResponse(rawText, {
  minConfidence = TUNED_VISION_DEFAULTS.triageMinConfidence,
  batchMode = TUNED_VISION_DEFAULTS.triageBatchMode,
  expectedIds = [],
} = {}) {
  const threshold = typeof minConfidence === 'number' && Number.isFinite(minConfidence)
    ? minConfidence
    : TUNED_VISION_DEFAULTS.triageMinConfidence;
  const extracted = extractJsonObject(rawText);

  if (batchMode === '2x2-contact-sheet') {
    const ids = Array.isArray(expectedIds) ? expectedIds : [];
    if (!extracted.ok || !extracted.value || !Array.isArray(extracted.value.items)) {
      const errorMsg = extracted.ok ? 'Missing items[] array in 2x2 triage response' : (extracted.error ?? 'Invalid JSON');
      const items = (ids.length > 0 ? ids : ['item-1']).map((id) => ({
        id,
        keep: true,
        rawKeep: null,
        confidence: 0,
        reason: 'triage-parse-fail-open',
        archetypeHint: null,
        failOpen: true,
        lowConfidenceOverride: false,
        parseError: errorMsg,
      }));
      return { ok: false, batchMode, items, keep: true, failOpen: true, parseError: errorMsg };
    }
    const rawItems = extracted.value.items;
    const byId = new Map();
    for (const entry of rawItems) {
      if (isPlainObject(entry) && typeof entry.id === 'string' && entry.id.trim()) {
        byId.set(entry.id.trim(), entry);
      }
    }
    const items = ids.length > 0
      ? ids.map((id, idx) => normalizeSingleVerdict(byId.get(id) ?? rawItems[idx], threshold, id))
      : rawItems.map((entry, idx) => normalizeSingleVerdict(entry, threshold, `item-${idx + 1}`));
    return {
      ok: items.every((item) => item.parseError === null),
      batchMode,
      items,
      failOpen: items.some((item) => item.failOpen),
      parseError: items.find((item) => item.parseError)?.parseError ?? null,
    };
  }

  if (!extracted.ok || !extracted.value) {
    return {
      keep: true,
      rawKeep: null,
      confidence: 0,
      reason: 'triage-parse-fail-open',
      archetypeHint: null,
      failOpen: true,
      lowConfidenceOverride: false,
      parseError: extracted.error ?? 'Invalid JSON',
    };
  }

  return normalizeSingleVerdict(extracted.value, threshold);
}

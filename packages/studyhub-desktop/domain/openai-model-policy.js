// @ts-check
/** Direct API levels offered in Desktop and TUI settings. Empty follows the model default. */
export const OPENAI_EFFORT_OPTIONS = Object.freeze([
  { value: '', tier: 'modelDefault' },
  { value: 'low', tier: 'low' },
  { value: 'medium', tier: 'medium' },
  { value: 'high', tier: 'high' },
  { value: 'xhigh', tier: 'extraHigh' },
  { value: 'max', tier: 'highest' },
]);

const OPENAI_REASONING = /^(?:o[134]|gpt-5)(?:$|[-.:])/i;
const OTHER_REASONING = /^(?:deepseek-reasoner|(?:deepseek[-_])?r1|qwq|glm-z1|gemini-2\.5)(?:$|[-.:_])/i;

/** @param {unknown} model */
const modelName = (model) => String(model ?? '').trim().split('/').at(-1) ?? '';

/** @param {unknown} model */
export const isOpenAiReasoningModel = (model) => OPENAI_REASONING.test(modelName(model));

/** @param {unknown} model */
export const skipsConnectionTokenCap = (model) =>
  isOpenAiReasoningModel(model) || OTHER_REASONING.test(modelName(model));

/**
 * The optional fields of a chat request: `stream_options` (usage at the end of a stream) and the reasoning level. A provider may refuse either; the
 * adapter then drops or changes it (adapters/http/openai-adapter.mjs).
 * @param {boolean} stream
 * @param {string} effort
 * @returns {Record<string, unknown>}
 */
export const optionalChatFields = (stream, effort) => ({
  ...(stream ? { stream_options: { include_usage: true } } : {}),
  ...(effort ? { reasoning_effort: effort } : {}),
});

/**
 * The optional fields a 400's text says the provider does not take: `stream_options` when it is named, the reasoning level when it is named as unsupported
 * (a 400 that only finds its value wrong lists the values it takes instead: lib/effort-rejection.js).
 * @param {string} detail
 * @returns {string[]}
 */
export function rejectedOptionalFields(detail) {
  const rejected = [];
  if (/\bstream_options\b/i.test(detail)) rejected.push('stream_options');
  if (/\breasoning_effort\b/i.test(detail)
    && /unsupported|not support|unknown|unrecognized|not (?:allowed|permitted)|unexpected|extra inputs|不支持/i.test(detail)) {
    rejected.push('reasoning_effort');
  }
  return rejected;
}

/**
 * `fields` with its reasoning level set to `level`, or without one when `level` is ''.
 * @param {Record<string, unknown>} fields
 * @param {string} level
 * @returns {Record<string, unknown>}
 */
export function withEffort(fields, level) {
  const { reasoning_effort: _replaced, ...rest } = fields;
  return level ? { ...rest, reasoning_effort: level } : rest;
}

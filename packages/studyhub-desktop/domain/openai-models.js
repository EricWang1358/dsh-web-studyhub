// @ts-check

const OPENAI_REASONING_MODEL_RE = /^(?:o[134](?:$|[-.])|gpt-5(?:$|[-.]))/i;

/**
 * Whether a model is one of OpenAI's own reasoning models (o1/o3/o4, gpt-5), also behind a gateway's vendor prefix (`openai/o3`). Only these take
 * `max_completion_tokens` in place of `max_tokens`; other thinking models (deepseek-reasoner, DeepSeek-R1, QwQ, GLM-Z1) keep `max_tokens`.
 * @param {unknown} model
 * @returns {boolean}
 */
export function isOpenAiReasoningModel(model) {
  const name = String(model ?? '').trim();
  return OPENAI_REASONING_MODEL_RE.test(name.slice(name.lastIndexOf('/') + 1));
}

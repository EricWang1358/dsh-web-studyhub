// @ts-check
const OPENAI_REASONING = /^(?:o[134]|gpt-5)(?:$|[-.:])/i;
const OTHER_REASONING = /^(?:deepseek-reasoner|(?:deepseek[-_])?r1|qwq|glm-z1|gemini-2\.5)(?:$|[-.:_])/i;

const modelName = (model) => String(model ?? '').trim().split('/').at(-1);

export const isOpenAiReasoningModel = (model) => OPENAI_REASONING.test(modelName(model));

export const skipsConnectionTokenCap = (model) =>
  isOpenAiReasoningModel(model) || OTHER_REASONING.test(modelName(model));

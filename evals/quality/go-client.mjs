import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';

export const MODEL = 'hy4-flash';
export const REASONING_EFFORT = 'high';
const BASE = 'https://opencode.ai/inference/go';
const WINDOWS = ['rolling', 'weekly', 'monthly'];
const HEADROOM_PERCENT = 95;
const MICROS_PER_USD = 1_000_000;
const value = number => typeof number === 'number' && Number.isFinite(number) && number >= 0;
const tokens = number => Number.isSafeInteger(number) && number >= 0;

export function createGoClient({ apiKey, budgetUsd, inputRate, outputRate, maxInputTokens, maxOutputTokens, requestCap,
  fetchImpl = fetch, timeoutMs = 90_000 }) {
  if (!apiKey || ![budgetUsd, inputRate, outputRate].every(number => value(number) && number > 0)
      || ![maxInputTokens, maxOutputTokens, requestCap].every(number => tokens(number) && number > 0))
    throw new Error('Missing or invalid live budget settings.');
  const limit = Math.floor(budgetUsd * MICROS_PER_USD);
  const reserve = Math.ceil(maxInputTokens * inputRate) + Math.ceil(maxOutputTokens * outputRate);
  if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(reserve) || reserve < 1)
    throw new Error('Live budget settings exceed safe accounting precision.');
  const abort = new AbortController();
  const headers = { authorization: `Bearer ${apiKey}`, 'user-agent': 'StudyHub-evals/1.0' };
  const records = [];
  const sessions = new Map();
  let attempts = 0;
  let spent = 0;
  let pending = false;
  let unknownLiability = 0;

  function stop(code) {
    if (!abort.signal.aborted) abort.abort(Object.assign(new Error(code), { code }));
    throw abort.signal.reason;
  }

  async function response(path, init) {
    try {
      const requestSignal = AbortSignal.any([abort.signal, AbortSignal.timeout(timeoutMs)]);
      const res = await fetchImpl(BASE + path, { ...init, redirect: 'error', signal: requestSignal });
      if (!res.ok) stop(`go-http-${res.status}`);
      return await res.json();
    } catch {
      stop('go-response-unavailable');
    }
  }

  async function headroom() {
    const result = await response('/v1/usage', { headers });
    for (const window of WINDOWS) {
      const state = result?.usage?.[window];
      if (!value(state?.percent) || typeof state?.status !== 'string') stop('go-usage-unavailable');
      if (state.status !== 'ok' || state.percent >= HEADROOM_PERCENT) stop('go-allowance-stop');
    }
  }

  async function call(system, prompt, context) {
    abort.signal.throwIfAborted();
    if (pending) stop('go-concurrent-call');
    if (attempts >= requestCap || spent + reserve > limit) stop('budget-stop');
    // UTF-8 bytes plus room for message framing is intentionally conservative. Refuse oversized prompts before any inference.
    if (Buffer.byteLength(system) + Buffer.byteLength(prompt) + 1_024 > maxInputTokens) stop('go-input-reserve-exceeded');

    pending = true;
    try {
      await headroom();
      const started = performance.now();
      const key = `${context.arm}:${context.id}`;
      if (!sessions.has(key)) sessions.set(key, randomUUID());
      attempts += 1;
      unknownLiability = reserve;
      const result = await response('/openai/v1/chat/completions', {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json', 'x-opencode-session': sessions.get(key) },
        body: JSON.stringify({
          model: MODEL, reasoning_effort: REASONING_EFFORT, max_completion_tokens: maxOutputTokens,
          messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
        }),
      });
      const usage = result?.usage, go = usage?.opencode;
      const inputTokens = usage?.prompt_tokens, outputTokens = usage?.completion_tokens;
      if (go?.billing_source !== 'go') stop('go-unexpected-billing');
      if (!tokens(inputTokens) || !tokens(outputTokens) || !value(go.list_cost) || !value(go.allowance))
        stop('go-inference-usage-unavailable');
      const reportedCost = value(usage.cost) ? usage.cost : null;
      const amount = Math.max(Math.ceil(inputTokens * inputRate + outputTokens * outputRate),
        Math.ceil(Math.max(go.list_cost, reportedCost ?? 0) * MICROS_PER_USD));
      if (!Number.isSafeInteger(amount) || !Number.isSafeInteger(spent + amount)) stop('go-inference-usage-unavailable');
      spent += amount;
      unknownLiability = 0;
      records.push({
        ...context, inputTokens, outputTokens,
        reasoningTokens: tokens(go.tokens?.reasoning) ? go.tokens.reasoning : null,
        billingSource: 'go', listCostUsd: go.list_cost, allowanceUsd: go.allowance, reportedCostUsd: reportedCost,
        shadowUsd: amount / MICROS_PER_USD, wallMs: performance.now() - started,
        finish: result?.choices?.[0]?.finish_reason ?? null,
      });
      if (amount > reserve || inputTokens > maxInputTokens || outputTokens > maxOutputTokens || spent > limit)
        stop('go-reserve-exceeded');
      if (reportedCost !== null && reportedCost > 0) stop('go-reported-charge');
      const answer = result?.choices?.[0]?.message?.content;
      if (typeof answer !== 'string' || !answer.trim()) stop('go-no-text');
      return answer;
    } finally {
      pending = false;
    }
  }

  return {
    call,
    signal: abort.signal,
    cancel: () => abort.abort(Object.assign(new Error('cancelled'), { code: 'cancelled' })),
    receipts: () => ({
      attempts,
      reservedPerCallUsd: reserve / MICROS_PER_USD,
      shadowUsd: spent / MICROS_PER_USD,
      unknownLiabilityUsd: unknownLiability / MICROS_PER_USD,
      records: [...records],
    }),
  };
}

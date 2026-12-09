import assert from 'node:assert/strict';
import test from 'node:test';
import { stageSystem } from '../lib/prompt-order.js';
import { qualityBlueprint, qualityPlan, authored, qualityReview } from './helpers/assessment.mjs';
import { requestData } from './helpers/request-data.mjs';
import { ARMS, compare, loadInputs } from '../evals/quality/compare.mjs';
import { createGoClient } from '../evals/quality/go-client.mjs';

const budget = {
  apiKey: 'fixture-key', budgetUsd: 1, inputRate: 1, outputRate: 1,
  maxInputTokens: 32_768, maxOutputTokens: 4096, requestCap: 20,
};
const providerUsage = (percent = 10) => ({
  usage: Object.fromEntries(['rolling', 'weekly', 'monthly'].map(window => [window, { status: 'ok', percent }])),
});
const goAnswer = text => ({
  choices: [{ message: { content: text }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 1400, completion_tokens: 400, cost: 0,
    opencode: { billing_source: 'go', list_cost: 0.001, allowance: 0.0006, tokens: { reasoning: 80 } } },
});
const reply = body => new Response(JSON.stringify(body));
const spec = { arm: 'batch', id: 'source-1' };

test('budget refuses a second inference before requesting Go usage or calling the provider', async () => {
  const methods = [];
  const client = createGoClient({ ...budget, budgetUsd: 0.038, fetchImpl: async (_url, init) => {
    methods.push(init.method ?? 'GET');
    if (!init.method) return reply(providerUsage());
    const request = JSON.parse(init.body);
    assert.equal(request.model, 'hy4-flash');
    assert.equal(request.reasoning_effort, 'high');
    assert.equal(request.max_completion_tokens, budget.maxOutputTokens);
    return reply(goAnswer('answer'));
  } });
  assert.equal(await client.call('system', 'prompt', spec), 'answer');
  await assert.rejects(client.call('system', 'next prompt', spec), { code: 'budget-stop' });
  assert.deepEqual(methods, ['GET', 'POST']);
  assert.equal(client.receipts().attempts, 1);
  assert.equal(client.receipts().records[0].reportedCostUsd, 0);
  assert.equal(client.receipts().records[0].allowanceUsd, 0.0006);
});

test('Go usage guard requires headroom in every period before allowing inference', async () => {
  const urls = [];
  const client = createGoClient({ ...budget, fetchImpl: async url => {
    urls.push(url);
    const result = providerUsage();
    result.usage.weekly.percent = 95;
    return reply(result);
  } });
  await assert.rejects(client.call('system', 'prompt', spec), { code: 'go-allowance-stop' });
  assert.equal(urls.length, 1);
  assert.match(urls[0], /\/inference\/go\/v1\/usage$/);
  assert.equal(client.receipts().attempts, 0);
});

test('unknown or mismatched billing stops the run without reusing unaccounted budget', async () => {
  const methods = [];
  const client = createGoClient({ ...budget, fetchImpl: async (_url, init) => {
    methods.push(init.method ?? 'GET');
    if (!init.method) return reply(providerUsage());
    const res = goAnswer('looks fine');
    res.usage.opencode.billing_source = 'credits';
    return reply(res);
  } });
  await assert.rejects(client.call('system', 'prompt', spec), { code: 'go-unexpected-billing' });
  await assert.rejects(client.call('system', 'prompt', spec), { code: 'go-unexpected-billing' });
  assert.deepEqual(methods, ['GET', 'POST']);
  assert.equal(client.receipts().unknownLiabilityUsd, 0.036864);
  assert.equal(client.receipts().records.length, 0);
});

test('a reported charge remains in the receipt, then cancels subsequent inference', async () => {
  let posts = 0;
  const client = createGoClient({ ...budget, fetchImpl: async (_url, init) => {
    if (!init.method) return reply(providerUsage());
    posts += 1;
    const res = goAnswer('answer');
    res.usage.cost = 0.0001;
    return reply(res);
  } });
  await assert.rejects(client.call('system', 'prompt', spec), { code: 'go-reported-charge' });
  await assert.rejects(client.call('system', 'next', spec), { code: 'go-reported-charge' });
  assert.equal(client.receipts().records[0].reportedCostUsd, 0.0001);
  assert.equal(posts, 1);
});

test('cancellation interrupts a pending HTTP request and accounts for unknown liability', async () => {
  let resolvePostStarted;
  const postStarted = new Promise(resolve => { resolvePostStarted = resolve; });
  const client = createGoClient({ ...budget, fetchImpl: async (_url, init) => {
    if (!init.method) return reply(providerUsage());
    resolvePostStarted();
    return new Promise((_, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
    });
  } });
  const result = client.call('system', 'prompt', spec);
  await postStarted;
  client.cancel();
  await assert.rejects(result, { code: 'cancelled' });
  assert.equal(client.receipts().attempts, 1);
  assert.equal(client.receipts().unknownLiabilityUsd, 0.036864);
});

const options = [
  { id: 'a', text: 'The value approached', correct: true, explanation: 'The definition is about the result of approaching the chosen input.' },
  { id: 'b', text: 'The farthest point away', correct: false, explanation: 'Distance from the selected input is a different concept.' },
  { id: 'c', text: 'The rate of growth', correct: false, explanation: 'Growth and the approached value answer different questions.' },
  { id: 'd', text: 'The number of available inputs', correct: false, explanation: 'Counting possible inputs says nothing about the behavior near one input.' },
];

const card = {
  id: 'card-fixture', kind: 'quiz', targetId: 'target-1', topic: 'Limit interpretation',
  prompt: 'What quantity characterizes the output near a chosen input?',
  hint: 'Pay attention to behavior near the chosen point.',
  answer: options[0].text, options,
  explanation: 'The definition uses the behavior of the output near a fixed input, so this choice characterizes the result.',
  misconception: 'It is easy to mistake the result for the rate of growth.',
};

test('staged writer and two paired one-pass arms replay a common positive target and reject distinct hard controls', async () => {
  const { samples, sources } = await loadInputs('smoke');
  const sample = samples[0];
  const calls = [];
  const abort = new AbortController();
  async function call(system, prompt, context) {
    const stage = stageSystem(system, prompt);
    const data = requestData(prompt);
    calls.push([context.arm, context.id, stage]);
    if (context.arm === 'one-pass') {
      const good = { ...card, section: 'S1', objective: 'Explain limit interpretation', quote: sample.source.text };
      return JSON.stringify({ cards: [
        { ...good, quote: 'A different material declared a missing value.' },
        { ...good, options: options.map(option => ({ ...option, correct: true })) },
        good,
        { ...good, objective: 'Additional same quote' },
      ] });
    }
    if (stage.startsWith('Plan a source-grounded assessment')) return JSON.stringify(qualityPlan({ ...data, kind: 'quiz' }));
    if (stage.startsWith('Prepare supported answers')) return JSON.stringify(qualityBlueprint({ ...data, kind: 'quiz' }, data.assessmentPlan, { cards: [card] }));
    if (stage.startsWith('You author')) return JSON.stringify(authored({ title: 'Limits', cards: [card] }, [], data.assessmentPlan));
    if (stage.startsWith('Act as a strict assessment editor')) return JSON.stringify(qualityReview(data.candidate));
    assert.fail('Unexpected staged request.');
  }
  const result = await compare({ samples: [sample], sources }, { arms: ARMS, call, signal: abort.signal });
  assert.equal(result.matchedSamples, 1);
  assert.equal(result.arms.batch.rows[0].cards.length, 1);
  assert.deepEqual(result.arms.batch.rows[0].calls, [{ schemaOriginalValid: true, schemaRepairedValid: true }]);
  assert.equal(calls.filter(([arm]) => arm === 'batch').length, 4);
  assert.equal(calls.filter(([arm]) => arm === 'one-pass').length, 1);
  assert.ok(calls.every(([, id]) => id === sample.target.id));
  assert.equal(result.arms['one-pass'].rows[0].cards.length, 4);
  assert.equal(result.arms['one-pass-hard'].rows[0].cards.length, 1);
  assert.deepEqual(result.arms['one-pass-hard'].rows[0].dropped, ['quote', 'options', 'duplicate']);
  assert.equal(result.arms['one-pass-hard'].metrics.precision, 1);
  assert.equal(result.arms['one-pass'].metrics.precision, 0.75);
});

test('an incomplete paired run reports its paid work and excludes the unmatched input from summary metrics', async () => {
  const { samples, sources } = await loadInputs('smoke');
  const client = createGoClient({ ...budget, requestCap: 1, fetchImpl: async (_url, init) => init.method
    ? reply(goAnswer('{"cards":[]}')) : reply(providerUsage()) });
  const result = await compare({ samples: samples.slice(0, 1), sources }, { arms: ARMS, ...client });
  assert.equal(result.stopped.code, 'budget-stop');
  assert.equal(result.matchedSamples, 0);
  assert.equal(result.arms.batch.attempts, 0);
  assert.equal(result.arms['one-pass'].attempts, 1);
  assert.equal(client.receipts().attempts, 1);
});

test('a locally filtered hallucination on a negative probe is not counted as a refusal', async () => {
  const { samples, sources } = await loadInputs('smoke');
  const sample = samples.find(item => !item.target.eligible);
  const call = async (_system, _prompt, context) => context.arm === 'batch'
    ? '{"error":"insufficient evidence"}'
    : JSON.stringify({ cards: [{
      ...card, section: 'S1', objective: 'Unsupported claim', quote: 'This fabricated sentence was not supplied.',
    }] });
  const signal = new AbortController().signal;
  const result = await compare({ samples: [sample], sources }, { arms: ARMS, call, signal });
  assert.equal(result.arms.batch.metrics.negativeRefusalRate, 1);
  assert.equal(result.arms['one-pass'].metrics.negativeRefusalRate, 0);
  assert.equal(result.arms['one-pass-hard'].metrics.negativeRefusalRate, 0);
  assert.equal(result.arms['one-pass-hard'].rows[0].outcome, 'filtered');
});

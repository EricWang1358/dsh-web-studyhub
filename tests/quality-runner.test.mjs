import assert from 'node:assert/strict';
import test from 'node:test';
import { stageSystem } from '../lib/prompt-order.js';
import { qualityBlueprint, qualityPlan, qualityReview } from './helpers/assessment.mjs';
import { requestData } from './helpers/request-data.mjs';
import { ARMS, compare, loadInputs } from '../evals/quality/compare.mjs';
import { createGoClient } from '../evals/quality/go-client.mjs';
import { assessNight } from '../evals/quality/nightly.mjs';
import { resumeFrom } from '../evals/quality/resume.mjs';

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
const reasoningLengthAnswer = cap => ({
  choices: [{ message: { content: null }, finish_reason: 'length' }],
  usage: { prompt_tokens: 2714, completion_tokens: cap, cost: 0,
    opencode: { billing_source: 'go', list_cost: 0.00249193, allowance: 0.00149516, tokens: { reasoning: cap } } },
});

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
    if (stage.startsWith('You author')) {
      const { id, topic, prompt, hint, explanation, misconception } = card;
      const { targetId } = data.assessmentPlan.targets[0];
      return '\x60\x60\x60json\n' + JSON.stringify({ deck: { title: 'Limits', cards: [{ id, targetId, topic, prompt, hint, explanation, misconception }] } }) + '\n\x60\x60\x60';
    }
    if (stage.startsWith('Act as a strict assessment editor')) return JSON.stringify(qualityReview(data.candidate));
    assert.fail('Unexpected staged request.');
  }
  const result = await compare({ samples: [sample], sources }, { arms: ARMS, call, signal: abort.signal });
  assert.equal(result.matchedSamples, 1);
  assert.equal(result.arms.batch.rows[0].cards.length, 1);
  assert.deepEqual(result.arms.batch.rows[0].calls, [{ schemaOriginalValid: false, schemaRepairedValid: true }]);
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

test('resume preserves a partially paired length stop, rebuilds hard dedup and carries all receipts', async () => {
  const inputs = await loadInputs('smoke');
  inputs.samples = inputs.samples.slice(0, 3);
  const planned = inputs.samples.map(item => item.target.id);
  const manifest = { subset: 'smoke', arms: ARMS, planned, sources: [], model: 'hy4-flash', reasoningEffort: 'high', temperature: null, seed: null };
  const { apiKey, ...limits } = { ...budget, requestCap: 6 };
  const [first, stopped, remaining] = inputs.samples;
  const accepted = { ...card, section: 'S1', objective: 'Shared objective', quote: first.source.text };
  const savedCheck = { schemaOriginalValid: true, schemaRepairedValid: true };
  const makeRow = (id, cards = []) => ({ id, cards, outcome: cards.length ? 'generated' : 'unresolved', wallMs: 20, calls: [savedCheck] });
  const makeReceipt = (arm, id, length = false) => ({
    arm, id, inputTokens: 1400, outputTokens: length ? limits.maxOutputTokens : 400,
    reasoningTokens: length ? limits.maxOutputTokens : 80,
    billingSource: 'go', reportedCostUsd: 0, allowanceUsd: 0.0006, listCostUsd: 0.001,
    shadowUsd: (1400 + (length ? limits.maxOutputTokens : 400)) / 1e6, wallMs: 70, finish: length ? 'length' : 'stop',
  });
  const records = [makeReceipt('one-pass', planned[0]), makeReceipt('batch', planned[0]),
    makeReceipt('batch', planned[1]), makeReceipt('one-pass', planned[1], true)];
  const report = {
    ...manifest, revision: 'a'.repeat(40), limits, status: 'stopped', matchedSamples: 1, stopped: { code: 'go-no-text', id: planned[1] },
    usage: { records, attempts: 4, shadowUsd: 0.010896, reservedPerCallUsd: 0.036864, unknownLiabilityUsd: 0 },
    arms: {
      batch: { rows: [makeRow(planned[0]), makeRow(planned[1])] },
      'one-pass': { rows: [makeRow(planned[0], [accepted])] },
      'one-pass-hard': { rows: [makeRow(planned[0], [accepted])] },
    },
  };
  const { resume, runs, nextSample, batchAuthorChecksExcluded, onePassOriginalChecksExcluded } = resumeFrom(report, manifest, inputs.samples, limits);
  assert.equal(nextSample, 2);
  assert.equal(batchAuthorChecksExcluded, 2);
  assert.equal(onePassOriginalChecksExcluded, 1);
  assert.deepEqual(runs.batch[1], { ...report.arms.batch.rows[1], calls: [] });
  assert.deepEqual(runs['one-pass'][0].calls, [{ schemaRepairedValid: true }]);
  assert.deepEqual(runs['one-pass'][1], {
    id: stopped.target.id, cards: [], calls: [{ schemaOriginalValid: false, schemaRepairedValid: false }], wallMs: 70, outcome: 'unresolved',
  });

  const posts = [];
  const client = createGoClient({ apiKey, ...limits, resume, fetchImpl: async (_url, init) => {
    if (!init.method) return reply(providerUsage());
    posts.push(JSON.parse(init.body).messages[1].content);
    return reply(goAnswer(posts.length === 1 ? JSON.stringify({ cards: [{ ...accepted, quote: remaining.source.text }] })
      : '{"error":"insufficient evidence"}'));
  } });
  const result = await compare(inputs, { ...client, arms: ARMS, initialRuns: runs });
  assert.equal(result.matchedSamples, 3);
  assert.equal(result.stopped, null);
  assert.equal(posts.length, 2);
  assert.deepEqual(client.receipts().records.slice(0, 4), records);
  assert.deepEqual(client.receipts().records.slice(4).map(r => r.id), [remaining.target.id, remaining.target.id]);
  assert.equal(client.receipts().shadowUsd, 0.014496);
  assert.equal(result.arms['one-pass-hard'].rows[2].outcome, 'filtered');
  assert.deepEqual(result.arms['one-pass-hard'].rows[2].dropped, ['duplicate']);
  await assert.rejects(client.call('s', 'p', spec), { code: 'budget-stop' });
  assert.equal(posts.length, 2);

  assert.throws(() => resumeFrom(report, manifest, inputs.samples, { ...limits, requestCap: 7 }), /same frozen smoke/);
  assert.throws(() => resumeFrom({ ...report, usage: { ...report.usage, unknownLiabilityUsd: 0.01 } }, manifest, inputs.samples, limits),
    /does not account/);
  assert.throws(() => resumeFrom({ ...report, usage: { ...report.usage, records: [{ ...records[0], reportedCostUsd: null }, ...records.slice(1)] } },
    manifest, inputs.samples, limits), /unverified Go usage/);
});

test('a resumed client scores a verified length receipt with no answer and stops when new charge data is missing', async () => {
  let posts = 0;
  const client = createGoClient({ ...budget, resume: { records: [], spentMicros: 0 }, fetchImpl: async (_url, init) => {
    if (!init.method) return reply(providerUsage());
    const result = reasoningLengthAnswer(budget.maxOutputTokens);
    if (++posts > 1) delete result.usage.cost;
    return reply(result);
  } });
  const one = { ...spec, arm: 'one-pass' };
  assert.equal(await client.call('system', 'prompt', one), '');
  await assert.rejects(client.call('system', 'next prompt', one), { code: 'go-reported-charge-unavailable' });
  await assert.rejects(client.call('system', 'another prompt', one), { code: 'go-reported-charge-unavailable' });
  assert.equal(posts, 2);
  assert.deepEqual(client.receipts().records.map(r => r.reportedCostUsd), [0, null]);
});

test('fresh smoke accounts for one receipted reasoning-only limit and measures all 20 targets', async () => {
  const inputs = await loadInputs('smoke');
  const planned = inputs.samples.map(sample => sample.target.id);
  const [truncated] = planned.slice(9, 10);
  let current;
  const client = createGoClient({
    ...budget, smoke: true, budgetUsd: 4.92, maxOutputTokens: 8192, requestCap: 120,
    fetchImpl: async (_url, init) => {
      if (!init.method) return reply(providerUsage());
      const [system, prompt] = JSON.parse(init.body).messages.map(message => message.content);
      const stage = stageSystem(system, prompt), data = requestData(prompt);
      const sample = inputs.samples.find(item => item.target.id === current.id);
      if (current.arm === 'one-pass') {
        if (current.id === truncated) return reply(reasoningLengthAnswer(8192));
        return reply(goAnswer(JSON.stringify({ cards: sample.target.eligible ? [{
          ...card, section: 'S1', objective: current.id, quote: sample.source.text,
        }] : [] })));
      }
      if (!sample.target.eligible) return reply(goAnswer('{"error":"insufficient evidence"}'));
      if (stage.startsWith('Plan a source-grounded assessment')) return reply(goAnswer(JSON.stringify(qualityPlan({ ...data, kind: 'quiz' }))));
      if (stage.startsWith('Prepare supported answers')) {
        return reply(goAnswer(JSON.stringify(qualityBlueprint({ ...data, kind: 'quiz' }, data.assessmentPlan, { cards: [card] }))));
      }
      if (stage.startsWith('You author')) {
        const { id, topic, prompt, hint, explanation, misconception } = card;
        const { targetId } = data.assessmentPlan.targets[0];
        return reply(goAnswer(JSON.stringify({ deck: { title: 'Study', cards: [{ id, targetId, topic, prompt, hint, explanation, misconception }] } })));
      }
      if (stage.startsWith('Act as a strict assessment editor')) return reply(goAnswer(JSON.stringify(qualityReview(data.candidate))));
      assert.fail('Unexpected fake provider request.');
    },
  });
  const result = await compare(inputs, { ...client, arms: ARMS, call(system, prompt, context) {
    current = context;
    return client.call(system, prompt, context);
  } });
  const usage = client.receipts();
  assert.equal(truncated, 'computer-big-o-notation-009');
  assert.equal(result.matchedSamples, 20);
  assert.equal(result.stopped, null);
  assert.equal(result.arms.batch.rows[9].outcome, 'generated');
  for (const arm of ['one-pass', 'one-pass-hard']) {
    const row = result.arms[arm].rows[9];
    assert.equal(row.id, truncated);
    assert.equal(row.outcome, 'unresolved');
    assert.deepEqual(row.cards, []);
    assert.deepEqual(row.calls, [{ schemaOriginalValid: false, schemaRepairedValid: false }]);
  }
  const onePass = usage.records.filter(item => item.arm === 'one-pass');
  assert.deepEqual(onePass.map(item => item.id), planned);
  const { wallMs, ...receipt } = onePass[9];
  assert.ok(wallMs >= 0 && Number.isFinite(wallMs));
  assert.deepEqual(receipt, { arm: 'one-pass', id: truncated, billingSource: 'go', reportedCostUsd: 0,
    inputTokens: 2714, outputTokens: 8192, reasoningTokens: 8192, listCostUsd: 0.00249193, allowanceUsd: 0.00149516,
    shadowUsd: 0.010906, finish: 'length' });
  const minimumRates = { precision: 0, recall: 0, originalValidRate: 1, repairedValidRate: 0, negativeRefusalRate: 0 };
  const night = assessNight({ minimumRates }, { ...result, planned, subset: 'smoke', status: 'measured', usage }, 0);
  assert.equal(night.status, 'below-floor');
  assert.deepEqual(night.results.filter(row => row.result === 'below-floor').map(row => [row.arm, row.metric, row.value, row.count]),
    [['one-pass', 'originalValidRate', 0.95, 20], ['one-pass-hard', 'originalValidRate', 0.95, 20]]);
});

test('fresh smoke still stops on other empty, malformed, non-Go, unverified or HTTP replies', async t => {
  const cases = [
    ['ordinary empty reply', { ...spec, arm: 'one-pass' }, 'go-no-text', value => { value.choices[0].finish_reason = 'stop'; }],
    ['completion below cap', { ...spec, arm: 'one-pass' }, 'go-no-text', value => { value.usage.completion_tokens--; }],
    ['reasoning below cap', { ...spec, arm: 'one-pass' }, 'go-no-text', value => { value.usage.opencode.tokens.reasoning--; }],
    ['missing reasoning usage', { ...spec, arm: 'one-pass' }, 'go-no-text', value => { delete value.usage.opencode.tokens; }],
    ['missing reported cost', { ...spec, arm: 'one-pass' }, 'go-no-text', value => { delete value.usage.cost; }],
    ['positive charge', { ...spec, arm: 'one-pass' }, 'go-reported-charge', value => { value.usage.cost = 0.001; }],
    ['unexpected billing source', { ...spec, arm: 'one-pass' }, 'go-unexpected-billing', value => { value.usage.opencode.billing_source = 'credits'; }],
    ['missing usage receipt', { ...spec, arm: 'one-pass' }, 'go-inference-usage-unavailable', value => { delete value.usage.opencode.allowance; }],
    ['wrong content type', { ...spec, arm: 'one-pass' }, 'go-no-text', value => { value.choices[0].message.content = {}; }],
    ['batch cap', spec, 'go-no-text'],
    ['full run cap', { ...spec, arm: 'one-pass' }, 'go-no-text', null, false],
    ['HTTP error', { ...spec, arm: 'one-pass' }, 'go-http-503', () => new Response('', { status: 503 })],
  ];
  for (const [name, context, code, change, smoke = true] of cases) await t.test(name, async () => {
    let posts = 0;
    const client = createGoClient({ ...budget, smoke, maxOutputTokens: 8192, fetchImpl: async (_url, init) => {
      if (!init.method) return reply(providerUsage());
      posts++;
      const value = reasoningLengthAnswer(8192);
      return change?.(value) ?? reply(value);
    } });
    await assert.rejects(client.call('system', 'prompt', context), { code });
    await assert.rejects(client.call('system', 'repeat', context), { code });
    assert.equal(posts, 1);
  });
});

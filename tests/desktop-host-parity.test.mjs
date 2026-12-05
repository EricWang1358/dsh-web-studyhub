/* The desktop sidecar stands in for the DSH host (lib/runtime/host-model.js). Where the two decide the same thing (which reasoning level a call is sent
   with, whether a light call carries an output cap, what a provider's stream says about how it ended, what a failed call cost), the desktop must
   decide it the same way. Fake providers and fake CLI processes only: no network, no real model, no real CLI. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createOpenAiCompleteAdapter } from '../packages/studyhub-desktop/adapters/http/openai-adapter.mjs';
import { createAgyCompleteAdapter } from '../packages/studyhub-desktop/adapters/cli/agy-adapter.mjs';
import { createCodexCompleteAdapter } from '../packages/studyhub-desktop/adapters/cli/codex-adapter.mjs';
import { createDesktopCompletePort } from '../packages/studyhub-desktop/application/complete-port.js';
import { defaultDesktopConfig } from '../packages/studyhub-desktop/domain/config-policy.js';
import { createModelGateway } from '../lib/jobs/gateway.js';
import { createParallel } from '../lib/contexts/generation/inventory/parallel.js';
import { modelServices, preparedModelHost } from '../lib/runtime/models.js';
import { policyOf } from '../lib/contexts/generation/inventory/policy.js';
import { classifyFailure } from '../lib/generation-failure.js';
import { isTransientModelError } from '../lib/model-retry.js';
import { createDesktopHost } from '../packages/studyhub-desktop/application/desktop-host.js';
import { createProviderDiscovery } from '../packages/studyhub-desktop/application/provider-discovery.js';
import { createConfigStore } from '../packages/studyhub-desktop/adapters/storage/config-store.mjs';
import { createInProcessJobExecutor } from '../packages/studyhub-desktop/adapters/runtime/job-executor.mjs';
import { goldenRuntimeContracts } from './fixtures/unified-runtime-contract.mjs';

const OPENAI = { providerId: 'custom', baseUrl: 'https://api.example.com/v1', model: 'deepseek-reasoner', apiKey: 'sk-parity-test-1234567890' };

function jsonResponse(body, status = 200) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  return { ok: status >= 200 && status < 300, status, headers: new Headers({ 'content-type': 'application/json' }), async text() { return raw; } };
}

/** A CLI process that answers at once; `args` collects the flags it was started with. */
function cliRunner(lines) {
  const args = [];
  return {
    args,
    run: async (req) => {
      args.push(req.args);
      for (const line of lines) req.onStdoutLine?.(line);
      return { code: 0, stdout: lines.join('\n'), stderr: '', timedOut: false, aborted: false, truncated: false };
    },
  };
}
const codexLines = [
  JSON.stringify({ type: 'thread.started', thread_id: 't1' }),
  JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'OK' } }),
  JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 2 } }),
];
const agyLines = [JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: 'OK' } })];

/** The desktop's complete port in a CLI mode, over the real CLI adapter and a fake process. */
function cliPort(mode, effort) {
  const runner = cliRunner(mode === 'codex' ? codexLines : agyLines);
  const config = { ...defaultDesktopConfig(), mode, [mode]: { ...defaultDesktopConfig()[mode], executablePath: mode, effort } };
  const port = createDesktopCompletePort({
    getConfig: () => config,
    getAgyExecutablePath: () => '',
    getCodexExecutablePath: () => '',
    openaiComplete: () => undefined,
    agyComplete: (cfg, opts) => createAgyCompleteAdapter(cfg, { ...opts, runner, report: () => {} }),
    codexComplete: (cfg, opts) => createCodexCompleteAdapter(cfg, { ...opts, runner, report: () => {} }),
  });
  return { complete: port.makeComplete(null, ''), runner };
}
const codexLevel = (args) => args.find((arg) => arg.startsWith('model_reasoning_effort='))?.match(/"(.*)"/)?.[1] ?? null;
const agyLevel = (args) => (args.includes('--effort') ? args[args.indexOf('--effort') + 1] : null);

test('a CLI keeps the reasoning level the learner chose in Settings when a call asks for "the model default"', async () => {
  const codex = cliPort('codex', 'high');
  await codex.complete('s', 'p', { reasoningEffort: 'default' });
  assert.equal(codexLevel(codex.runner.args[0]), 'high', 'codex: the learner\'s level, not codex\'s own default');
  const agy = cliPort('agy', 'max');
  await agy.complete('s', 'p', { reasoningEffort: 'default' });
  assert.equal(agyLevel(agy.runner.args[0]), 'max', 'agy: the learner\'s level, not agy\'s own default');
});

test('a relative strength a call asks for is mapped onto the CLI\'s levels, as DSH maps it onto the model\'s', async () => {
  const codex = cliPort('codex', 'high');
  await codex.complete('s', 'p', { reasoningEffort: 'lowest' });
  await codex.complete('s', 'p', { reasoningEffort: 'highest' });
  await codex.complete('s', 'p', { reasoningEffort: 'medium' });
  assert.deepEqual(codex.runner.args.map(codexLevel), ['low', 'xhigh', 'medium']);
  const agy = cliPort('agy', '');
  await agy.complete('s', 'p', { reasoningEffort: 'lowest' });
  await agy.complete('s', 'p', { reasoningEffort: 'something-unknown' });
  assert.deepEqual(agy.runner.args.map(agyLevel), ['low', null], 'an unknown name leaves the level unset when the learner chose none');
});

test('an API provider that refuses the level sent is asked once more with the nearest level it names as accepted, as on DSH', async () => {
  const sent = [];
  const complete = createOpenAiCompleteAdapter({ ...OPENAI, reasoningEffort: 'minimal' }, {
    report: () => {},
    fetch: async (_url, init) => {
      const body = JSON.parse(init.body);
      sent.push(body.reasoning_effort);
      if (body.reasoning_effort === 'minimal') {
        return jsonResponse({ error: { message: 'Invalid option: expected one of "off"|"low"|"medium"|"high"', param: 'reasoning_effort' } }, 400);
      }
      return jsonResponse({ choices: [{ message: { content: 'answer' }, finish_reason: 'stop' }] });
    },
  });
  assert.equal(await complete('s', 'p', { stream: false }), 'answer');
  assert.deepEqual(sent, ['minimal', 'off'], 'the provider\'s own list is all the desktop knows of the levels: its nearest one is sent');
});

test('an API refusal that names no accepted levels, or another 400, is not asked again', async () => {
  let calls = 0;
  const complete = createOpenAiCompleteAdapter({ ...OPENAI, reasoningEffort: 'high' }, {
    report: () => {},
    fetch: async () => { calls += 1; return jsonResponse({ error: { message: 'context length exceeded' } }, 400); },
  });
  await assert.rejects(() => complete('s', 'p', { stream: false }), (error) => error.status === 400);
  assert.equal(calls, 1);
});

/** The desktop's complete port in API mode over the real OpenAI adapter; `answer(body)` is the provider. */
function apiPort(answer, { reasoningEffort = '' } = {}) {
  const config = { ...defaultDesktopConfig(), mode: 'openai', reasoningEffort, openai: OPENAI };
  return createDesktopCompletePort({
    getConfig: () => config,
    getAgyExecutablePath: () => '',
    openaiComplete: (cfg, opts) => createOpenAiCompleteAdapter(cfg, { ...opts, report: () => {}, fetch: async (_url, init) => answer(JSON.parse(init.body)) }),
    agyComplete: () => undefined,
  });
}
/** A model that thinks before it answers: a small output cap is spent on thinking and the reply is cut before its first word. */
const thinksFirst = (body) => {
  const cap = body.max_tokens ?? body.max_completion_tokens;
  return cap !== undefined && cap < 2000
    ? jsonResponse({ choices: [{ message: { content: '', reasoning_content: 'thinking…' }, finish_reason: 'length' }] })
    : jsonResponse({ choices: [{ message: { content: '{"point":"p","explain":"e"}' }, finish_reason: 'stop' }] });
};

test('a light call (陪学, 追问, outline pick) is sent without its small output cap when thinking cannot be turned off, as on DSH', async () => {
  const sent = [];
  const port = apiPort((body) => { sent.push(body); return thinksFirst(body); });
  const light = port.makeComplete(null, '', { light: true });
  assert.equal(await light('s', 'p', { maxTokens: 450, task: 'coach.nudge', stream: false }), '{"point":"p","explain":"e"}');
  assert.equal(sent[0].max_tokens ?? sent[0].max_completion_tokens, undefined, 'no cap sent');
});

test('a light correction and a gateway call keep their output cap, as on DSH', async () => {
  const sent = [];
  const port = apiPort((body) => { sent.push(body); return jsonResponse({ choices: [{ message: { content: 'fixed' }, finish_reason: 'stop' }] }); });
  await port.makeComplete(null, '', { light: true })('s', 'p', { maxTokens: 4096, task: 'live.correct.batch', stream: false });
  await port.makeComplete(null, '', { light: true })('s', 'p', { maxTokens: 900, reasoningEffort: 'low', stream: false });
  await port.makeComplete(null, '')('s', 'p', { maxTokens: 800, task: 'gateway', stream: false });
  assert.deepEqual(sent.map((body) => body.max_tokens ?? body.max_completion_tokens), [4096, 900, 800]);
});

test('a light call ends at the light time limit DSH gives it, not after ten minutes', async () => {
  const seen = [];
  const config = { ...defaultDesktopConfig(), mode: 'openai', openai: OPENAI };
  const port = createDesktopCompletePort({
    getConfig: () => config,
    getAgyExecutablePath: () => '',
    openaiComplete: () => async (_system, _prompt, execution) => { seen.push(execution.timeoutMs); return 'ok'; },
    agyComplete: () => undefined,
  });
  await port.makeComplete(null, '', { light: true })('s', 'p', { task: 'coach.nudge' });
  await port.makeComplete(null, '', { light: true })('s', 'p', { task: 'coach.nudge', timeoutMs: 5000 });
  await port.makeComplete(null, '')('s', 'p', { task: 'gateway' });
  assert.deepEqual(seen, [90_000, 5000, undefined], 'light: 90 s unless the caller says; other calls keep the adapter default');
});

/** An SSE response that sends `events` (each one `data:` line) and then ends. */
function sseResponse(events) {
  const chunks = events.map((event) => Buffer.from(`data: ${typeof event === 'string' ? event : JSON.stringify(event)}\n\n`, 'utf8'));
  let at = 0;
  return {
    ok: true, status: 200, headers: new Headers({ 'content-type': 'text/event-stream' }),
    body: { getReader: () => ({ read: async () => (at < chunks.length ? { value: chunks[at++], done: false } : { value: undefined, done: true }), releaseLock() {} }) },
    async text() { return Buffer.concat(chunks).toString('utf8'); },
  };
}
const delta = (content, finish) => ({ choices: [{ delta: { content }, ...(finish ? { finish_reason: finish } : {}) }] });
const streamAdapter = (events, report = () => {}) => createOpenAiCompleteAdapter(OPENAI, { report, fetch: async () => sseResponse(events) });

test('an error the provider sends inside a 200 stream fails the call with the provider\'s reason, as DSH\'s error finish does', async () => {
  const complete = streamAdapter([delta('half an ans'), { error: { message: 'upstream overloaded, please retry', code: 503 } }]);
  await assert.rejects(() => complete('s', 'p'), (error) => {
    assert.match(error.message, /upstream overloaded/);
    assert.equal(error.status, 503);
    assert.equal(error.modelFailure, true);
    return true;
  });
});

test('a stream that stops with neither a finish reason nor [DONE] is a failure, not half an answer', async () => {
  const complete = streamAdapter([delta('{"questions":["one", "tw')]);
  await assert.rejects(() => complete('s', 'p'), (error) => error.modelFailure === true && error.code === 'TRANSPORT');
});

test('a provider that ends its stream with only a finish reason, or only [DONE], still succeeds', async () => {
  assert.equal(await streamAdapter([delta('a'), delta('b', 'stop')])('s', 'p'), 'ab');
  assert.equal(await streamAdapter([delta('a'), delta('b'), '[DONE]'])('s', 'p'), 'ab');
});

test('what a provider billed for an API call that failed is recorded once, as DSH records every attempt', async () => {
  const billed = { prompt_tokens: 1200, completion_tokens: 450 };
  const cases = [
    ['cut at its output cap, streamed', () => sseResponse([{ choices: [{ delta: { reasoning_content: 'hmm' }, finish_reason: 'length' }] }, { choices: [], usage: billed }, '[DONE]'])],
    ['cut at its output cap, one JSON reply', () => jsonResponse({ choices: [{ message: { content: '' }, finish_reason: 'length' }], usage: billed })],
    ['an error inside the stream', () => sseResponse([delta('part'), { choices: [], usage: billed }, { error: { message: 'internal error', code: 500 } }])],
  ];
  for (const [name, respond] of cases) {
    const reported = [];
    const complete = createOpenAiCompleteAdapter(OPENAI, { report: (usage) => reported.push(usage), fetch: async () => respond() });
    await assert.rejects(() => complete('s', 'p'), (error) => error.modelFailure === true, name);
    assert.deepEqual(reported.map((usage) => [usage.inputTokens, usage.outputTokens]), [[1200, 450]], `${name}: recorded once`);
  }
});

test('an API call that succeeds is still recorded exactly once, also when it was asked again without stream options', async () => {
  const reported = [];
  let calls = 0;
  const complete = createOpenAiCompleteAdapter(OPENAI, {
    report: (usage) => reported.push(usage),
    fetch: async () => (++calls === 1
      ? jsonResponse({ error: { message: 'Unknown parameter: stream_options' } }, 400)
      : jsonResponse({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 2 } })),
  });
  assert.equal(await complete('s', 'p'), 'ok');
  assert.equal(reported.length, 1);
});

test('what a CLI billed for a call that gave no answer is recorded once', async () => {
  const codexReported = [];
  const codexEmpty = [JSON.stringify({ type: 'thread.started', thread_id: 't' }), JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 900, output_tokens: 300 } })];
  const codex = createCodexCompleteAdapter({ executablePath: 'codex' }, { runner: cliRunner(codexEmpty), report: (usage) => codexReported.push(usage) });
  await assert.rejects(() => codex('s', 'p'), (error) => error.code === 'EMPTY_RESPONSE');
  assert.deepEqual(codexReported.map((usage) => usage.outputTokens), [300]);

  const agyReported = [];
  const agyFailed = [JSON.stringify({ event: 'result', result: { status: 'ERROR', error: 'model overloaded', usage: { input_tokens: 800, output_tokens: 120 } } })];
  const agy = createAgyCompleteAdapter({ executablePath: 'agy' }, { runner: cliRunner(agyFailed), report: (usage) => agyReported.push(usage) });
  await assert.rejects(() => agy('s', 'p'), /model overloaded/);
  assert.deepEqual(agyReported.map((usage) => usage.outputTokens), [120]);
});

/** `codex exec --json` as the desktop runs it: `thread.started` at once, then nothing until the whole answer (item.completed) after `answerMs`;
    `answerMs: null` never answers. A stop ends the process, as the real runner reports it. */
function slowCodexRunner(answerMs) {
  return {
    run: (req) => new Promise((resolve) => {
      req.onStdoutLine?.(JSON.stringify({ type: 'thread.started', thread_id: 't' }));
      const lines = [JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '{"ok":true}' } }),
        JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 2 } })];
      const timer = answerMs === null ? null : setTimeout(() => {
        for (const line of lines) req.onStdoutLine?.(line);
        resolve({ code: 0, stdout: lines.join('\n'), stderr: '', timedOut: false, aborted: false, truncated: false });
      }, answerMs);
      req.signal?.addEventListener('abort', () => { clearTimeout(timer); resolve({ code: null, stdout: '', stderr: '', timedOut: false, aborted: true, truncated: false }); }, { once: true });
    }),
  };
}

/** A parallel book stage (整理总纲's 清点) on the real gateway, whose host model is the desktop's complete port in Codex mode. */
function codexStage(runner, options) {
  const config = { ...defaultDesktopConfig(), mode: 'codex', codex: { ...defaultDesktopConfig().codex, executablePath: 'codex' } };
  const port = createDesktopCompletePort({
    getConfig: () => config, getAgyExecutablePath: () => '', getCodexExecutablePath: () => '', openaiComplete: () => undefined, agyComplete: () => undefined,
    codexComplete: (cfg, opts) => createCodexCompleteAdapter(cfg, { ...opts, runner, report: () => {} }),
  });
  const record = structuredClone(goldenRuntimeContracts.running); record.calls = []; record.runtime.steps = [];
  const controller = new AbortController();
  // As the product builds it: the runtime wraps the desktop port (language, footnotes, the light lane's retry) before a Job's gateway sees it
  // (lib/runtime.js hands preparedModelHost's result to the Job). A wrapper that drops what the port declares puts the silence limit back.
  const host = preparedModelHost({ language: 'zh', jobModelHost: { ctx: {}, sessionId: 'desktop', route: () => ({ provider: 'codex', model: 'gpt-5' }),
    complete: port.makeComplete(null, 'desktop') } });
  const context = { jobId: record.jobId, attemptId: record.attemptId, signal: controller.signal, pauseRequested: false, assertCurrent() { controller.signal.throwIfAborted(); } };
  context.gateway = createModelGateway({ context, record, host });
  const ctx = { context, kept: { results: new Map() }, state: { reused: 0 }, show: () => {}, boundary: () => false, plan: { language: 'zh' } };
  const parallel = createParallel(ctx, { limit: 2, ...options });
  const run = (count) => parallel.each(Array.from({ length: count }, (_, at) => at), (at) => parallel.ask(`inv:${at}`, { stage: 'inventory', part: at + 1, parts: count },
    policyOf('inventory', {}), { system: 's', prompt: 'p' }, (text) => JSON.parse(text)), 'inventory');
  return { run, record };
}

test('a Codex call that says nothing until its whole answer is not cut for silence: the desktop declares that Codex streams no progress', async () => {
  const stage = codexStage(slowCodexRunner(150), { silentMs: 40 });
  const answers = await stage.run(2);
  assert.deepEqual(answers, [{ ok: true }, { ok: true }]);
  assert.equal(stage.record.calls.filter((call) => call.reason === 'no-output').length, 0, 'no call was cut');
});

test('a Codex call that never answers still ends at one whole-call limit, not never', async () => {
  const stage = codexStage(slowCodexRunner(null), { silentMs: 40, quietMs: 120, deadRun: 2 });
  const started = Date.now();
  await assert.rejects(stage.run(1), (error) => error.code === 'model-failing');
  assert.ok(Date.now() - started >= 200, 'not cut at the silence limit: two whole-call limits (asked once more)');
  assert.ok(stage.record.calls.some((call) => call.reason === 'no-output' && call.status === 'failed'), 'recorded as a call that sent nothing');
});

test('every wrapper the runtime puts around a model keeps what the model declares about its output', () => {
  const silent = Object.assign(async () => 'x', { streamsOutput: false }), plain = async () => 'x';
  for (const [options, expected] of [[{ complete: silent }, false], [{ complete: silent, completeLight: silent }, false], [{ complete: plain }, undefined]]) {
    const services = modelServices(options);
    assert.deepEqual([services.complete.streamsOutput, services.light.streamsOutput], [expected, expected], JSON.stringify(Object.keys(options)));
  }
});

test('the light time limit is the API mode\'s: a CLI starts a process first (agy takes about 40 s), so its light calls keep the adapter\'s own limit', async () => {
  for (const mode of ['agy', 'codex']) {
    const sent = [];
    const config = { ...defaultDesktopConfig(), mode, [mode]: { ...defaultDesktopConfig()[mode], executablePath: mode } };
    const runner = () => async (_system, _prompt, execution) => { sent.push(execution); return 'ok'; };
    const port = createDesktopCompletePort({ getConfig: () => config, getAgyExecutablePath: () => mode, getCodexExecutablePath: () => mode,
      openaiComplete: () => undefined, agyComplete: runner, codexComplete: runner });
    await port.makeComplete(null, 'desktop', { light: true })('s', 'p', { task: 'coach.nudge' });
    assert.equal(sent[0].timeoutMs, undefined, `${mode}: ${sent[0].timeoutMs}`);
  }
});

/* #1455 item 6: the API key mode's test and its thinking models. */
const hasHan = (text) => /[一-鿿]/.test(text);

test('Go connection testing uses the draft effort or model default without changing the saved effort', async () => {
  const baseUrl = 'https://opencode.ai/inference/go/openai/v1';
  const config = { ...defaultDesktopConfig(), mode: 'openai', reasoningEffort: 'low',
    openai: { ...OPENAI, providerId: 'opencode-go', baseUrl, model: 'beam-contributor' } };
  const sent = [];
  const port = createDesktopCompletePort({
    getConfig: () => config, getAgyExecutablePath: () => '', agyComplete: () => undefined,
    openaiComplete: (cfg, options) => createOpenAiCompleteAdapter(cfg, { ...options, report: () => {}, fetch: async (_url, init) => {
      sent.push(JSON.parse(init.body).reasoning_effort);
      return jsonResponse({ choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] });
    } }),
  });
  for (const reasoningEffort of ['xhigh', 'max', '', undefined]) {
    assert.equal((await port.testConnection({ mode: 'openai', reasoningEffort })).ok, true);
  }
  await port.makeComplete()('s', 'p', { stream: false });
  assert.deepEqual(sent, ['xhigh', 'max', undefined, 'low', 'low']);
});

test('保存并测试 on a thinking model succeeds: a known name is asked without the cap, any other name cut at the cap is asked once more without it', async () => {
  // domain/openai-model-policy.js skipsConnectionTokenCap names deepseek-reasoner, R1, QwQ, GLM-Z1, gemini-2.5 and OpenAI's reasoning models.
  for (const [model, requests] of [['deepseek-reasoner', 1], ['deepseek-ai/DeepSeek-R1', 1], ['Qwen/QwQ-32B', 1], ['acme/house-thinker-7b', 2]]) {
    const sent = [];
    const config = { ...defaultDesktopConfig(), mode: 'openai', openai: { ...OPENAI, baseUrl: `https://test-${sent.length}.example.com/v1`, model } };
    const port = createDesktopCompletePort({
      getConfig: () => config, getAgyExecutablePath: () => '', agyComplete: () => undefined,
      openaiComplete: (cfg, opts) => createOpenAiCompleteAdapter(cfg, { ...opts, report: () => {}, fetch: async (_url, init) => {
        const body = JSON.parse(init.body); sent.push(body);
        const cap = body.max_tokens ?? body.max_completion_tokens;
        return jsonResponse({ choices: [cap !== undefined && cap < 2000 ? { message: { content: '' }, finish_reason: 'length' } : { message: { content: 'OK' }, finish_reason: 'stop' }] });
      } }),
    });
    const result = await port.testConnection(null, 'en');
    assert.equal(result.ok, true, `${model}: ${result.message}`);
    assert.equal(sent.length, requests, `${model}: at most one more try`);
    assert.equal(sent.at(-1).max_tokens ?? sent.at(-1).max_completion_tokens, undefined);
  }
});

test('a reply cut at its output cap says so in the language of the interface, keeping its code', async () => {
  const cut = async () => jsonResponse({ choices: [{ message: { content: '' }, finish_reason: 'length' }] });
  for (const language of ['zh', 'en']) {
    const complete = createOpenAiCompleteAdapter(OPENAI, { report: () => {}, language, fetch: cut });
    await assert.rejects(() => complete('s', 'p', { stream: false }), (error) => {
      assert.equal(error.code, 'MAX_TOKENS');
      assert.equal(error.modelFailure, true);
      assert.equal(hasHan(error.message), language === 'zh', `${language}: ${error.message}`);
      return true;
    });
  }
});

test('only an OpenAI o-series or gpt-5 model, also behind a vendor prefix, takes max_completion_tokens; other thinking models keep max_tokens', async () => {
  const fieldFor = async (model) => {
    let body;
    const complete = createOpenAiCompleteAdapter({ ...OPENAI, model }, { report: () => {}, fetch: async (_url, init) => {
      body = JSON.parse(init.body); return jsonResponse({ choices: [{ message: { content: 'x' }, finish_reason: 'stop' }] });
    } });
    await complete('s', 'p', { maxTokens: 300, stream: false });
    return body.max_completion_tokens !== undefined ? 'max_completion_tokens' : 'max_tokens';
  };
  assert.deepEqual(await Promise.all(['o3', 'openai/o3', 'openai/gpt-5-mini', 'deepseek-reasoner', 'THUDM/GLM-Z1-9B', 'gpt-4o', 'google/gemini-2.5-flash'].map(fieldFor)),
    ['max_completion_tokens', 'max_completion_tokens', 'max_completion_tokens', 'max_tokens', 'max_tokens', 'max_tokens', 'max_tokens']);
});

test('a provider that refuses stream_options and then reasoning_effort is asked again without each, once each; a model the level was stripped for is not sent it again', async () => {
  const sent = [];
  const endpoint = { ...OPENAI, baseUrl: 'https://strip.example.com/v1', model: 'deepseek-chat', reasoningEffort: 'high' };
  const complete = createOpenAiCompleteAdapter(endpoint, { report: () => {}, fetch: async (_url, init) => {
    const body = JSON.parse(init.body); sent.push(body);
    if (body.stream_options) return jsonResponse({ error: { message: 'Unknown parameter: stream_options' } }, 400);
    if (body.reasoning_effort) return jsonResponse({ error: { message: 'Unrecognized request argument supplied: reasoning_effort' } }, 400);
    return jsonResponse({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] });
  } });
  assert.equal(await complete('s', 'p'), 'ok');
  assert.deepEqual(sent.map((body) => [Boolean(body.stream_options), body.reasoning_effort ?? null]), [[true, 'high'], [false, 'high'], [false, null]]);
  sent.length = 0;
  assert.equal(await complete('s', 'p'), 'ok');
  assert.ok(sent.every((body) => body.reasoning_effort === undefined), 'the stripped level is remembered for this model');
});

test('a 400 that names stream_options again after it was stripped is not asked a third time', async () => {
  let calls = 0;
  const complete = createOpenAiCompleteAdapter({ ...OPENAI, baseUrl: 'https://bound.example.com/v1' }, { report: () => {},
    fetch: async () => { calls += 1; return jsonResponse({ error: { message: 'stream_options is not allowed' } }, 400); } });
  await assert.rejects(() => complete('s', 'p'), (error) => error.status === 400);
  assert.equal(calls, 2);
});

test('a one-piece reply that names its thinking `reasoning` (not `reasoning_content`) still shows that the model is thinking', async () => {
  const sizes = [];
  const complete = createOpenAiCompleteAdapter(OPENAI, { report: () => {}, fetch: async () => jsonResponse({ choices: [{ message: { content: 'a', reasoning: 'four' }, finish_reason: 'stop' }] }) });
  assert.equal(await complete('s', 'p', { stream: false, onReasoning: (n) => sizes.push(n) }), 'a');
  assert.deepEqual(sizes, [4]);
});

/* #1943: the API mode's own error sentences (by HTTP status, no connection, no reply in time, a reply that is not JSON) follow the interface's language. */
const ERROR_CASES = [
  ['401', () => jsonResponse('invalid_request', 401), { status: 401, code: 'AUTHENTICATION' }],
  ['403', () => jsonResponse('denied', 403), { status: 403, code: 'AUTHENTICATION' }],
  ['404', () => jsonResponse('', 404), { status: 404 }],
  ['429', () => jsonResponse('slow down', 429), { status: 429, code: 'RATE_LIMIT' }],
  ['503', () => jsonResponse('busy', 503), { status: 503, code: 'SERVER_ERROR' }],
  ['400', () => jsonResponse('bad field', 400), { status: 400 }],
  ['not JSON', () => jsonResponse('<html>gateway</html>', 200), {}],
  ['an empty 200 body', () => jsonResponse('', 200), {}],
  ['no connection', () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); }, { code: 'TRANSPORT' }],
  ['no reply in time', () => { throw Object.assign(new Error('late'), { name: 'TimeoutError' }); }, { name: 'TimeoutError' }],
];
const failureOf = (respond, language) => createOpenAiCompleteAdapter(OPENAI, { report: () => {}, language, fetch: async () => respond() })('s', 'p', { stream: false })
  .then(() => assert.fail('the call succeeded'), (error) => error);

test('an API-mode failure is said in the interface\'s language, keeping its code and status', async () => {
  for (const [name, respond, fields] of ERROR_CASES) {
    for (const language of ['zh', 'en']) {
      const error = await failureOf(respond, language);
      assert.equal(hasHan(error.message), language === 'zh', `${name} ${language}: ${error.message}`);
      assert.equal(error.modelFailure, true, name);
      for (const [key, value] of Object.entries(fields)) assert.equal(error[key], value, `${name} ${language}: ${key}`);
    }
  }
});

test('the English sentences are read by the failure table as the Chinese ones are, so the same next step is offered', async () => {
  for (const [name, respond] of ERROR_CASES) {
    const [zh, en] = [await failureOf(respond, 'zh'), await failureOf(respond, 'en')];
    assert.deepEqual([classifyFailure(en).code, isTransientModelError(en)], [classifyFailure(zh).code, isTransientModelError(zh)], name);
  }
});

test('the desktop host gives every model it builds the language of the request, not only the one 保存并测试 builds', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'study-api-language-'));
  const env = { DSH_HOME: join(work, 'dsh-home') };
  const previousHome = process.env.DSH_HOME;
  process.env.DSH_HOME = env.DSH_HOME;
  const built = [];
  const configStore = createConfigStore({ env, home: join(work, 'home'), documentsDir: join(work, 'Documents') });
  await configStore.save({ ...(await configStore.load()).config, mode: 'openai', openai: OPENAI });
  const providerDiscovery = createProviderDiscovery({
    listCandidates: async () => [], probeVersion: async () => ({ ok: false, version: '', reason: '' }),
    listAgyModels: async () => ({ ok: true, unauthenticated: false, models: [], reason: '' }),
    checkCodexAuth: async () => ({ ok: true, authenticated: true, detail: '' }),
  });
  const host = await createDesktopHost({
    configStore, providerDiscovery, jobExecutor: createInProcessJobExecutor(), openExternal: async () => ({ ok: true }),
    ensureDir: (p) => mkdir(p, { recursive: true }), agyComplete: () => undefined,
    openaiComplete: (config, options) => {
      const complete = createOpenAiCompleteAdapter(config, { ...options, report: () => {}, fetch: async () => jsonResponse('no', 401) });
      built.push(complete);
      return complete;
    },
  });
  t.after(async () => {
    await host.dispose();
    if (previousHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previousHome;
    await rm(work, { recursive: true, force: true });
  });
  const failureAfter = async (action, args) => {
    built.length = 0;
    const answer = await host.call(action, args);
    assert.equal(answer.ok, true, `${action}: ${answer.error}`);
    assert.ok(built.length, `${action} built a model`);
    return (await built.at(-1)('s', 'p').catch((error) => error)).message;
  };
  assert.equal(hasHan(await failureAfter('snapshot', { uiLanguage: 'en' })), false, 'an English panel');
  // The terminal edition sends its language only with its own desktop.* requests: a library request that names none keeps the last one.
  assert.equal(hasHan(await failureAfter('snapshot', {})), false, 'a request that names no language keeps the last one');
  assert.equal(hasHan(await failureAfter('snapshot', { uiLanguage: 'zh' })), true, 'switched to Chinese');
  await host.call('desktop.config.get', { uiLanguage: 'en' });
  await host.call('desktop.config.get', {});
  assert.equal(hasHan(await failureAfter('snapshot', {})), true, 'a desktop.* request without a language is a Chinese one');
});

test('a host that is told its interface language says it from the first model it builds, and follows a switch', async (t) => {
  // The terminal edition: its first model call can come before any desktop.* request, and its library requests name no language.
  const work = await mkdtemp(join(tmpdir(), 'study-host-language-'));
  const env = { DSH_HOME: join(work, 'dsh-home') };
  const previousHome = process.env.DSH_HOME;
  process.env.DSH_HOME = env.DSH_HOME;
  const built = [];
  const configStore = createConfigStore({ env, home: join(work, 'home'), documentsDir: join(work, 'Documents') });
  await configStore.save({ ...(await configStore.load()).config, mode: 'openai', openai: OPENAI });
  const providerDiscovery = createProviderDiscovery({
    listCandidates: async () => [], probeVersion: async () => ({ ok: false, version: '', reason: '' }),
    listAgyModels: async () => ({ ok: true, unauthenticated: false, models: [], reason: '' }),
    checkCodexAuth: async () => ({ ok: true, authenticated: true, detail: '' }),
  });
  const host = await createDesktopHost({
    configStore, providerDiscovery, jobExecutor: createInProcessJobExecutor(), openExternal: async () => ({ ok: true }),
    ensureDir: (p) => mkdir(p, { recursive: true }), agyComplete: () => undefined, language: 'en',
    openaiComplete: (config, options) => {
      const complete = createOpenAiCompleteAdapter(config, { ...options, report: () => {}, fetch: async () => jsonResponse('no', 401) });
      built.push(complete);
      return complete;
    },
  });
  t.after(async () => {
    await host.dispose();
    if (previousHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previousHome;
    await rm(work, { recursive: true, force: true });
  });
  const failure = async () => {
    built.length = 0;
    const answer = await host.call('snapshot', {});
    assert.equal(answer.ok, true, String(answer.error));
    return (await built.at(-1)('s', 'p').catch((error) => error)).message;
  };
  assert.equal(hasHan(await failure()), false, 'English from the start');
  host.setInterfaceLanguage('zh');
  assert.equal(hasHan(await failure()), true, 'switched to Chinese with no request in between');
  host.setInterfaceLanguage('en');
  assert.equal(hasHan(await failure()), false, 'and back');
});

test('a one-piece 200 reply that carries an `error` fails with the provider\'s reason, as the same error inside a stream does', async () => {
  const billed = { prompt_tokens: 30, completion_tokens: 0 };
  const replies = [
    ['an object with a status', { error: { message: 'upstream overloaded, please retry', code: 503 }, usage: billed }, /upstream overloaded/, 503, 'SERVER_ERROR'],
    ['an object with a named code', { error: { message: 'You exceeded your current quota', code: 'insufficient_quota' }, usage: billed }, /exceeded your current quota insufficient_quota/, undefined, undefined],
    ['a bare string', { error: 'model is not loaded', choices: [], usage: billed }, /model is not loaded/, undefined, undefined],
    ['beside a half answer', { error: { message: 'internal error', code: 500 }, choices: [{ message: { content: '{"questions":[' }, finish_reason: 'stop' }], usage: billed }, /internal error/, 500, 'SERVER_ERROR'],
    ['an error that repeats the key', { error: { message: `bad key ${OPENAI.apiKey}`, code: 401 }, usage: billed }, /bad key/, 401, 'AUTHENTICATION'],
  ];
  for (const [name, body, reason, status, code] of replies) {
    const said = [];
    for (const language of ['zh', 'en']) {
      const reported = [], emitted = [];
      const complete = createOpenAiCompleteAdapter(OPENAI, { report: (usage) => reported.push(usage), language, fetch: async () => jsonResponse(body) });
      // A provider may answer a streaming request with one JSON body.
      const error = await complete('s', 'p', { onOutput: (text) => emitted.push(text) }).then(() => assert.fail(`${name}: succeeded`), (caught) => caught);
      assert.match(error.message, reason, `${name} ${language}`);
      assert.ok(!error.message.includes(OPENAI.apiKey), `${name}: the key is redacted`);
      assert.deepEqual([error.modelFailure, error.status, error.code], [true, status, code], `${name} ${language}`);
      assert.equal(hasHan(error.message), language === 'zh', `${name} ${language}: ${error.message}`);
      assert.deepEqual([reported.length, emitted.length], [1, 0], `${name}: billed once, nothing passed on as an answer`);
      said.push(error.message);
    }
    const streamed = await streamAdapter([{ error: body.error }])('s', 'p').catch((caught) => caught);
    assert.equal(streamed.message, said[0], `${name}: one sentence for the same fact`);
  }
});

test('a one-piece reply with an empty `error` field still answers', async () => {
  // Some gateways send an `error` field on every reply and leave it empty: it says nothing went wrong, so a complete answer beside it is kept.
  for (const empty of [null, '', '   ', {}, [], [{}], { message: null }, { message: '' }, { code: 0, message: '' }, { code: '0', message: '' }, { code: 200 },
    { code: '200', message: '' }, { code: 'success' }, { code: 'OK' }, { code: 0, message: 'success' }, { type: '' }]) {
    const complete = createOpenAiCompleteAdapter(OPENAI, { report: () => {}, fetch: async () => jsonResponse({ error: empty, choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }) });
    assert.equal(await complete('s', 'p', { stream: false }), 'ok', JSON.stringify(empty));
    assert.equal(await streamAdapter([{ error: empty }, { choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }])('s', 'p'), 'ok', `streamed ${JSON.stringify(empty)}`);
  }
});

test('a stream keeps the first error that names a problem: a later empty or second one does not replace it', async () => {
  // A gateway that puts an empty `error` on every chunk (the usage chunk included) must not wipe the real failure and pass half an answer off as whole.
  const real = { error: { message: 'upstream died mid-answer', code: 503 } };
  const usage = { choices: [], usage: { prompt_tokens: 3, completion_tokens: 1 }, error: {} };
  for (const [name, events] of [
    ['an empty one after it', [delta('par'), real, usage, '[DONE]']],
    ['an empty one before it', [{ ...delta('par'), error: {} }, real, '[DONE]']],
    ['a second one after it', [delta('par'), real, { error: { message: 'stream closed' } }, '[DONE]']],
  ]) {
    await assert.rejects(() => streamAdapter(events)('s', 'p'), (error) => /upstream died mid-answer/.test(error.message) && error.status === 503, name);
  }
});

test('an `error` that names a problem still fails the reply, whichever field names it', async () => {
  for (const named of ['model is not loaded', { message: 'boom' }, { code: 'insufficient_quota' }, { status: 503 }, { code: 429, message: '' },
    { type: 'server_error' }, [{ message: 'bad' }]]) {
    const complete = createOpenAiCompleteAdapter(OPENAI, { report: () => {}, fetch: async () => jsonResponse({ error: named, choices: [{ message: { content: 'partial' }, finish_reason: 'stop' }] }) });
    await assert.rejects(() => complete('s', 'p', { stream: false }), (error) => error.modelFailure === true, JSON.stringify(named));
  }
});

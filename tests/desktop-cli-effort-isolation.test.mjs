/* Cross-surface CLI effort isolation (#2241): leftover OpenAI top-level `reasoningEffort` in shared desktop.json
   must not silently override `agy.effort` or `codex.effort` in complete-port, desktop-host (route / assist.start),
   or agy pre-warming, while OpenAI mode and explicit per-call `execution.reasoningEffort` keep their exact semantics. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createOpenAiCompleteAdapter } from '../packages/studyhub-desktop/adapters/http/openai-adapter.mjs';
import { createAgyCompleteAdapter } from '../packages/studyhub-desktop/adapters/cli/agy-adapter.mjs';
import { createCodexCompleteAdapter } from '../packages/studyhub-desktop/adapters/cli/codex-adapter.mjs';
import { createDesktopCompletePort } from '../packages/studyhub-desktop/application/complete-port.js';
import { createDesktopHost } from '../packages/studyhub-desktop/application/desktop-host.js';
import { createProviderDiscovery } from '../packages/studyhub-desktop/application/provider-discovery.js';
import { createConfigStore } from '../packages/studyhub-desktop/adapters/storage/config-store.mjs';
import { createInProcessJobExecutor } from '../packages/studyhub-desktop/adapters/runtime/job-executor.mjs';
import * as configPolicy from '../packages/studyhub-desktop/domain/config-policy.js';
import { agyConfigSpec, agyWarmSpec, canServeAgyCall } from '../packages/studyhub-desktop/domain/agy-warm-policy.js';
import { StudyService } from '../lib/service.js';
import { until } from './helpers/wait.mjs';

const { defaultDesktopConfig } = configPolicy;
const OPENAI = { providerId: 'custom', baseUrl: 'https://api.example.com/v1', model: 'deepseek-reasoner', apiKey: 'sk-effort-isolation-123456' };

function jsonResponse(body, status = 200) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  return { ok: status >= 200 && status < 300, status, headers: new Headers({ 'content-type': 'application/json' }), async text() { return raw; } };
}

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

const agyLines = (text = 'OK') => [JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: text } })];
const codexLines = (text = 'OK') => [
  JSON.stringify({ type: 'thread.started', thread_id: 't1' }),
  JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text } }),
  JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 2 } }),
];

const agyLevel = (args) => (args.includes('--effort') ? args[args.indexOf('--effort') + 1] : null);
const codexLevel = (args) => args.find((arg) => arg.startsWith('model_reasoning_effort='))?.match(/"(.*)"/)?.[1] ?? null;

function makeCliPort({ mode, cliEffort, leftoverReasoningEffort, responseText = 'OK' }) {
  const runner = cliRunner(mode === 'codex' ? codexLines(responseText) : agyLines(responseText));
  const base = defaultDesktopConfig();
  const config = {
    ...base,
    mode,
    reasoningEffort: leftoverReasoningEffort,
    [mode]: { ...base[mode], executablePath: mode, effort: cliEffort },
  };
  const port = createDesktopCompletePort({
    getConfig: () => config,
    getAgyExecutablePath: () => '',
    getCodexExecutablePath: () => '',
    openaiComplete: () => undefined,
    agyComplete: (cfg, opts) => createAgyCompleteAdapter(cfg, { ...opts, runner, report: () => {} }),
    codexComplete: (cfg, opts) => createCodexCompleteAdapter(cfg, { ...opts, runner, report: () => {} }),
  });
  return { port, runner, config };
}

test('activeReasoningEffortOf selects the effort belonging to the active mode and isolates distinct mode values', () => {
  assert.equal(typeof configPolicy.activeReasoningEffortOf, 'function', 'config-policy must export activeReasoningEffortOf');
  const { activeReasoningEffortOf } = configPolicy;
  const base = defaultDesktopConfig();
  const shared = {
    ...base,
    reasoningEffort: '  high  ',
    agy: { ...base.agy, effort: '  max  ' },
    codex: { ...base.codex, effort: '  xhigh  ' },
  };
  assert.equal(activeReasoningEffortOf({ ...shared, mode: 'openai' }), 'high');
  assert.equal(activeReasoningEffortOf({ ...shared, mode: 'agy' }), 'max');
  assert.equal(activeReasoningEffortOf({ ...shared, mode: 'codex' }), 'xhigh');
  assert.equal(activeReasoningEffortOf({ ...shared, mode: 'agy', agy: { ...shared.agy, effort: '' } }), '');
  assert.equal(activeReasoningEffortOf({ ...shared, mode: 'codex', codex: { ...shared.codex, effort: '' } }), '');
  assert.equal(activeReasoningEffortOf(null), '');
  assert.equal(activeReasoningEffortOf(undefined), '');
});

test('agy mode ignores leftover OpenAI reasoningEffort across makeComplete, light calls, and testConnection', async () => {
  // 1. Explicit agy.effort ('max') with leftover OpenAI reasoningEffort ('high')
  const withEffort = makeCliPort({ mode: 'agy', cliEffort: 'max', leftoverReasoningEffort: 'high' });
  await withEffort.port.makeComplete(null, '')('s', 'p', {});
  await withEffort.port.makeComplete(null, '', { light: true })('s', 'p', { task: 'coach.nudge' });
  const testRes1 = await withEffort.port.testConnection();
  assert.equal(testRes1.ok, true, testRes1.message);
  assert.deepEqual(
    withEffort.runner.args.map(agyLevel),
    ['max', 'max', 'max'],
    'normal, light, and testConnection must all use agy.effort (max), never leftover OpenAI high or forced low',
  );

  // 2. Empty agy.effort ('', CLI default) with leftover OpenAI reasoningEffort ('high')
  const cliDefault = makeCliPort({ mode: 'agy', cliEffort: '', leftoverReasoningEffort: 'high' });
  await cliDefault.port.makeComplete(null, '')('s', 'p', {});
  await cliDefault.port.makeComplete(null, '', { light: true })('s', 'p', { task: 'coach.nudge' });
  const testRes2 = await cliDefault.port.testConnection();
  assert.equal(testRes2.ok, true, testRes2.message);
  assert.deepEqual(
    cliDefault.runner.args.map(agyLevel),
    [null, null, null],
    'empty agy.effort must omit --effort across normal, light, and testConnection even when OpenAI reasoningEffort is set',
  );
});

test('codex mode ignores leftover OpenAI reasoningEffort across makeComplete, light calls, and testConnection', async () => {
  // 1. Explicit codex.effort ('xhigh') with leftover OpenAI reasoningEffort ('low')
  const withEffort = makeCliPort({ mode: 'codex', cliEffort: 'xhigh', leftoverReasoningEffort: 'low' });
  await withEffort.port.makeComplete(null, '')('s', 'p', {});
  await withEffort.port.makeComplete(null, '', { light: true })('s', 'p', { task: 'coach.nudge' });
  const testRes1 = await withEffort.port.testConnection();
  assert.equal(testRes1.ok, true, testRes1.message);
  assert.deepEqual(
    withEffort.runner.args.map(codexLevel),
    ['xhigh', 'xhigh', 'xhigh'],
    'normal, light, and testConnection must all use codex.effort (xhigh), never leftover OpenAI low',
  );

  // 2. Empty codex.effort ('', CLI default) with leftover OpenAI reasoningEffort ('high')
  const cliDefault = makeCliPort({ mode: 'codex', cliEffort: '', leftoverReasoningEffort: 'high' });
  await cliDefault.port.makeComplete(null, '')('s', 'p', {});
  await cliDefault.port.makeComplete(null, '', { light: true })('s', 'p', { task: 'coach.nudge' });
  const testRes2 = await cliDefault.port.testConnection();
  assert.equal(testRes2.ok, true, testRes2.message);
  assert.deepEqual(
    cliDefault.runner.args.map(codexLevel),
    [null, null, null],
    'empty codex.effort must omit model_reasoning_effort even when OpenAI reasoningEffort is set',
  );
});

test('explicit per-call execution.reasoningEffort still works in CLI modes despite leftover OpenAI reasoningEffort', async () => {
  const agy = makeCliPort({ mode: 'agy', cliEffort: 'max', leftoverReasoningEffort: 'low' });
  const agyComplete = agy.port.makeComplete(null, '');
  await agyComplete('s', 'p', { reasoningEffort: 'lowest' });
  await agyComplete('s', 'p', { reasoningEffort: 'highest' });
  await agyComplete('s', 'p', { reasoningEffort: 'default' });
  await agyComplete('s', 'p', { reasoningEffort: 'medium' });
  await agyComplete('s', 'p', { reasoningEffort: 'max' });
  assert.deepEqual(agy.runner.args.map(agyLevel), ['low', 'xhigh', 'max', 'medium', 'max']);

  const codex = makeCliPort({ mode: 'codex', cliEffort: 'xhigh', leftoverReasoningEffort: 'low' });
  const codexComplete = codex.port.makeComplete(null, '');
  await codexComplete('s', 'p', { reasoningEffort: 'lowest' });
  await codexComplete('s', 'p', { reasoningEffort: 'highest' });
  await codexComplete('s', 'p', { reasoningEffort: 'default' });
  await codexComplete('s', 'p', { reasoningEffort: 'medium' });
  assert.deepEqual(codex.runner.args.map(codexLevel), ['low', 'xhigh', 'xhigh', 'medium']);
});

test('openai mode keeps using top-level reasoningEffort and light downgrade regardless of saved CLI efforts', async () => {
  const sent = [];
  const base = defaultDesktopConfig();
  const config = {
    ...base,
    mode: 'openai',
    reasoningEffort: 'high',
    openai: OPENAI,
    agy: { ...base.agy, effort: 'low' },
    codex: { ...base.codex, effort: 'xhigh' },
  };
  const port = createDesktopCompletePort({
    getConfig: () => config,
    getAgyExecutablePath: () => '',
    openaiComplete: (cfg, opts) => createOpenAiCompleteAdapter(cfg, {
      ...opts,
      report: () => {},
      fetch: async (_url, init) => {
        sent.push(JSON.parse(init.body).reasoning_effort ?? null);
        return jsonResponse({ choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] });
      },
    }),
    agyComplete: () => undefined,
  });

  await port.makeComplete(null, '')('s', 'p', { stream: false });
  await port.makeComplete(null, '', { light: true })('s', 'p', { stream: false });
  await port.makeComplete(null, '')('s', 'p', { stream: false, reasoningEffort: 'medium' });
  assert.equal((await port.testConnection()).ok, true);
  assert.deepEqual(sent, ['high', 'low', 'medium', 'high']);
});

test('desktop-host route and assist.start isolate CLI effort from leftover OpenAI reasoningEffort', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'study-cli-effort-host-'));
  const env = { DSH_HOME: join(work, 'dsh-home') };
  const prevHome = process.env.DSH_HOME;
  process.env.DSH_HOME = env.DSH_HOME;

  const agyRunner = cliRunner(agyLines('{"answer":"Isolated CLI effort answer."}'));
  const codexRunner = cliRunner(codexLines('{"answer":"Codex isolated answer."}'));
  const configStore = createConfigStore({ env, home: join(work, 'home'), documentsDir: join(work, 'Documents') });
  const providerDiscovery = createProviderDiscovery({
    listCandidates: async (id) => (id === 'agy' ? ['fake-agy'] : id === 'codex' ? ['fake-codex'] : []),
    probeVersion: async () => ({ ok: true, version: '1.0.0', reason: '' }),
    listAgyModels: async () => ({ ok: true, unauthenticated: false, models: [{ id: 'gemini-test', name: 'Gemini Test' }], reason: '' }),
    checkCodexAuth: async () => ({ ok: true, authenticated: true, authMethod: 'account', detail: 'Logged in using ChatGPT' }),
  });
  const host = await createDesktopHost({
    configStore,
    providerDiscovery,
    jobExecutor: createInProcessJobExecutor(),
    openExternal: async () => ({ ok: true }),
    ensureDir: (p) => mkdir(p, { recursive: true }),
    openaiComplete: () => async () => 'OK',
    agyComplete: (cfg, opts) => createAgyCompleteAdapter(cfg, { ...opts, runner: agyRunner, report: () => {} }),
    codexComplete: (cfg, opts) => createCodexCompleteAdapter(cfg, { ...opts, runner: codexRunner, report: () => {} }),
  });
  t.after(async () => {
    await host.dispose();
    if (prevHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prevHome;
    await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  // Seed a minimal deck/card so assist.start executes the real host + complete-port + agy-adapter path.
  const seeder = new StudyService(host.library.root, {});
  t.after(() => seeder.dispose());
  await seeder.store.update((state) => {
    state.sources.push({ id: 'src-1', title: 'Notes', text: 'TCP uses three-way handshake.' });
    state.decks.push({
      id: 'deck-1',
      title: 'Networking',
      course: 'CS',
      cards: [{
        id: 'card-1',
        kind: 'flashcard',
        topic: 'TCP',
        objective: 'Explain handshake',
        prompt: 'What is the TCP handshake?',
        answer: 'SYN, SYN-ACK, ACK.',
        hint: 'Three packets.',
        explanation: 'Synchronizes sequence numbers.',
        misconception: 'Not two packets.',
        citations: [{ sourceId: 'src-1', quote: 'TCP uses three-way handshake.' }],
      }],
    });
  });

  // 1. User configures OpenAI with reasoningEffort: 'high'
  const saveOpenAi = await host.call('desktop.config.save', { mode: 'openai', openai: OPENAI, reasoningEffort: 'high' });
  assert.equal(saveOpenAi.ok, true, saveOpenAi.error);
  const openAiBinding = await host.call('binding.get', {});
  assert.equal(openAiBinding.value.route.reasoningEffort, 'high');

  // 2. Switch to agy with agy.effort: 'max' (top-level reasoningEffort remains 'high' in desktop.json)
  const saveAgyMax = await host.call('desktop.config.save', {
    mode: 'agy',
    agy: { executablePath: 'fake-agy', model: 'gemini-test', effort: 'max' },
  });
  assert.equal(saveAgyMax.ok, true, saveAgyMax.error);
  const agyMaxBinding = await host.call('binding.get', {});
  assert.equal(agyMaxBinding.value.reasoningEffort, 'high', 'top-level OpenAI reasoningEffort stays persisted');
  assert.equal(agyMaxBinding.value.route.reasoningEffort, 'max', 'active route exposes agy.effort, not leftover OpenAI reasoningEffort');

  const askMax = await host.call('assist.start', { deckId: 'deck-1', cardId: 'card-1', mode: 'ask', text: 'Why 3 steps?', helpChoices: [] });
  assert.equal(askMax.ok, true, askMax.error);
  await until(async () => {
    const snap = await host.call('snapshot', {});
    return snap.value?.assist?.find((item) => item.id === askMax.value.id && item.status !== 'running');
  }, 'assist.start (agy max) to finish');
  assert.equal(agyRunner.args.length, 1);
  assert.equal(agyLevel(agyRunner.args[0]), 'max', 'assist.start must invoke agy with --effort max');

  // 3. Switch agy.effort to '' (CLI default) while leftover OpenAI reasoningEffort is still 'high'
  const saveAgyDefault = await host.call('desktop.config.save', {
    mode: 'agy',
    agy: { executablePath: 'fake-agy', model: 'gemini-test', effort: '' },
  });
  assert.equal(saveAgyDefault.ok, true, saveAgyDefault.error);
  const agyDefaultBinding = await host.call('binding.get', {});
  assert.equal(agyDefaultBinding.value.route.reasoningEffort, undefined, 'empty agy.effort must omit route.reasoningEffort');

  const askDefault = await host.call('assist.start', { deckId: 'deck-1', cardId: 'card-1', mode: 'ask', text: 'Give an analogy.', helpChoices: [] });
  assert.equal(askDefault.ok, true, askDefault.error);
  await until(async () => {
    const snap = await host.call('snapshot', {});
    return snap.value?.assist?.find((item) => item.id === askDefault.value.id && item.status !== 'running');
  }, 'assist.start (agy default) to finish');
  assert.equal(agyRunner.args.length, 2);
  assert.equal(agyLevel(agyRunner.args[1]), null, 'assist.start with empty agy.effort must omit --effort');

  // 4. Switch to codex with codex.effort: 'xhigh' while leftover OpenAI reasoningEffort is still 'high'
  const saveCodex = await host.call('desktop.config.save', {
    mode: 'codex',
    codex: { executablePath: 'fake-codex', model: 'gpt-5', effort: 'xhigh' },
  });
  assert.equal(saveCodex.ok, true, saveCodex.error);
  const codexBinding = await host.call('binding.get', {});
  assert.equal(codexBinding.value.route.reasoningEffort, 'xhigh', 'active route exposes codex.effort, not leftover OpenAI reasoningEffort');

  const askCodex = await host.call('assist.start', { deckId: 'deck-1', cardId: 'card-1', mode: 'ask', text: 'Explain SYN-ACK.', helpChoices: [] });
  assert.equal(askCodex.ok, true, askCodex.error);
  await until(async () => {
    const snap = await host.call('snapshot', {});
    return snap.value?.assist?.find((item) => item.id === askCodex.value.id && item.status !== 'running');
  }, 'assist.start (codex xhigh) to finish');
  assert.equal(codexRunner.args.length, 1);
  assert.equal(codexLevel(codexRunner.args[0]), 'xhigh', 'assist.start must invoke codex with model_reasoning_effort="xhigh"');
});

test('agy pre-warm spec uses agy.effort and matches real agy calls when leftover OpenAI reasoningEffort is present', async () => {
  const base = defaultDesktopConfig();
  const config = {
    ...base,
    mode: 'agy',
    reasoningEffort: 'high',
    agy: { executablePath: 'fake-agy', model: 'gemini-test', effort: 'low', prewarm: 'always' },
  };
  const spareSpec = agyConfigSpec(config, { executablePath: '', timeoutMs: 600_000 });
  assert.equal(spareSpec.effort, 'low', 'pre-warmed spare must start with agy.effort, not leftover OpenAI reasoningEffort');

  const claims = [];
  const runner = cliRunner(agyLines('OK'));
  const warm = {
    claim(callSpec) { claims.push(callSpec); return null; },
    fault() {},
  };
  const port = createDesktopCompletePort({
    getConfig: () => config,
    getAgyExecutablePath: () => '',
    openaiComplete: () => undefined,
    agyComplete: (cfg, opts) => createAgyCompleteAdapter(cfg, { ...opts, runner, warm, report: () => {} }),
  });
  await port.makeComplete(null, '')('s', 'p', {});
  assert.equal(claims.length, 1);
  assert.equal(canServeAgyCall(spareSpec, claims[0]), true, 'pre-warmed spare spec must match the actual agy call spec');
  assert.deepEqual(
    claims[0],
    agyWarmSpec({ executablePath: 'fake-agy', model: 'gemini-test', effort: 'low' }, claims[0].timeoutMs),
  );
});

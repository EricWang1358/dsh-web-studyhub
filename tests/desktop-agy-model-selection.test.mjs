import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import test from 'node:test';

import { withModelRetry } from '../lib/model-retry.js';
import { createAgyCompleteAdapter } from '../packages/studyhub-desktop/adapters/cli/agy-adapter.mjs';
import { createAgyWarm } from '../packages/studyhub-desktop/adapters/cli/agy-spare.mjs';

const config = Object.freeze({ executablePath: 'fake-agy', model: 'gemini-4-hydrogen-medium', effort: 'medium' });
const result = (overrides = {}) => ({ code: 0, stdout: '', stderr: '', timedOut: false, aborted: false, truncated: false, ...overrides });
const invalidSelection = 'invalid model selection';
const invalidResult = result({
  code: 1,
  stdout: JSON.stringify({ event: 'result', result: { status: 'ERROR', error: invalidSelection } }),
});
const invalidStderr = result({ code: 1, stderr: `Error: ${invalidSelection}` });
const availableModels = 'gemini-4-neon-medium\tGemini 4 Neon Medium\n';

test('Antigravity diagnoses an invalid selection once without resending the prompt or changing the model', async (t) => {
  const cases = [
    { name: 'selected model missing from a successful catalogue', failed: invalidResult, catalogue: result({ stdout: availableModels }), status: 'missing' },
    { name: 'selected model still listed', failed: { ...invalidResult, code: 0 }, catalogue: result({ stdout: `${availableModels}${config.model}\tGemini 4 Hydrogen Medium\n` }), status: 'listed' },
    { name: 'standalone JSON result reports an invalid selection', failed: result({ stdout: JSON.stringify({ status: 'ERROR', error: invalidSelection }) }), catalogue: result({ stdout: availableModels }), status: 'missing' },
    { name: 'catalogue command failed', failed: invalidStderr, catalogue: result({ code: 1, stderr: 'Fetch failed', stdout: availableModels }), status: 'unavailable' },
    { name: 'catalogue command timed out', failed: invalidStderr, catalogue: result({ code: null, timedOut: true, stdout: availableModels }), status: 'unavailable' },
    { name: 'catalogue was empty', failed: invalidStderr, catalogue: result(), status: 'unavailable' },
    { name: 'catalogue was truncated', failed: invalidStderr, catalogue: result({ stdout: availableModels, truncated: true }), status: 'unavailable' },
    { name: 'catalogue contains both a model and a warning', failed: invalidStderr, catalogue: result({ stdout: `${availableModels}Warning: incomplete model catalogue\n` }), status: 'unavailable' },
  ];
  for (const { name, failed, catalogue, status } of cases) {
    await t.test(name, async () => {
      const calls = [];
      const { signal } = new AbortController();
      const complete = createAgyCompleteAdapter(config, {
        runner: { run: async (request) => {
          calls.push({ ...request, directoryExists: await access(request.cwd).then(() => true, () => false) });
          return request.args[0] === 'models' ? catalogue : failed;
        } },
        report: null,
      });

      await assert.rejects(() => complete('System', 'Private question', { signal }), {
        code: 'AGY_INVALID_MODEL_SELECTION', modelCatalog: status, modelFailure: true,
      });
      assert.equal(calls.length, 2, 'one model call and one catalogue lookup');
      const [completion, lookup] = calls;
      assert.deepEqual(completion.args.slice(-4), ['--model', config.model, '--effort', config.effort]);
      assert.match(completion.stdinText, /Private question/);
      assert.equal(lookup.command, config.executablePath);
      assert.equal(lookup.cwd, completion.cwd);
      assert.equal(lookup.directoryExists, true);
      assert.equal(lookup.signal, signal);
      assert.deepEqual(lookup.args, ['models']);
      assert.equal(lookup.stdinText, undefined, 'a catalogue lookup sends no user input');
      assert.ok(lookup.timeoutMs > 0 && lookup.timeoutMs <= 15_000, 'catalogue lookup has a short timeout');
      await assert.rejects(() => access(completion.cwd), { code: 'ENOENT' });
    });
  }
});

test('Antigravity diagnoses an early pre-warmed failure in the claimed spare’s directory', async () => {
  const lookups = [];
  const holds = [];
  const turns = [];
  const { signal } = new AbortController();
  const runner = {
    hold(request) {
      const exited = Promise.withResolvers();
      holds.push(request);
      return {
        exited: exited.promise,
        async run(turn) {
          turns.push({ request, turn });
          return { ...invalidResult, silentTurn: true };
        },
        async terminate() { exited.resolve(); },
      };
    },
    async run(request) {
      lookups.push({ ...request, directoryExists: await access(request.cwd).then(() => true, () => false) });
      return request.args[0] === 'models' ? result({ stdout: availableModels }) : invalidResult;
    },
  };
  const warm = createAgyWarm({ runner, getConfig: () => ({ mode: 'agy', agy: { ...config, prewarm: 'always' } }), findExecutablePath: () => config.executablePath });
  try {
    warm.sync();
    const complete = createAgyCompleteAdapter(config, { runner, warm, report: null });
    await assert.rejects(() => complete('System', 'Private question', { signal }), {
      code: 'AGY_INVALID_MODEL_SELECTION', modelCatalog: 'missing',
    });
    assert.equal(turns.length, 1, 'only the original turn receives the prompt');
    const [{ request, turn }] = turns;
    assert.match(turn.stdinText, /Private question/);
    assert.deepEqual(lookups.map((item) => item.args), [['models']]);
    assert.equal(lookups[0].cwd, request.cwd);
    assert.equal(lookups[0].command, request.command);
    assert.equal(lookups[0].directoryExists, true);
    assert.equal(lookups[0].signal, signal);
    assert.equal(lookups[0].stdinText, undefined);
    await assert.rejects(() => access(request.cwd), { code: 'ENOENT' });
  } finally {
    await warm.dispose();
  }
  for (const request of holds) await assert.rejects(() => access(request.cwd), { code: 'ENOENT' });
});

test('Antigravity does not look up the catalogue for an unrelated CLI error', async () => {
  const commands = [];
  const complete = createAgyCompleteAdapter(config, {
    runner: { run: async ({ args }) => {
      commands.push(args[0]);
      return result({ code: 1, stderr: 'Error: account quota exhausted' });
    } },
    report: null,
  });
  await assert.rejects(() => complete('System', 'Question'), /account quota exhausted/);
  assert.deepEqual(commands, ['--input-format']);
});

test('Antigravity returns model text containing the diagnostic phrase as a normal reply', async () => {
  const commands = [];
  const answer = 'The CLI says "invalid model selection" when a model is retired.';
  const complete = createAgyCompleteAdapter(config, {
    runner: { run: async ({ args }) => {
      commands.push(args[0]);
      return result({ stdout: JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: answer } }) });
    } },
    report: null,
  });
  assert.equal(await complete('System', 'Explain the warning'), answer);
  assert.deepEqual(commands, ['--input-format']);
});

test('cancelling during the Antigravity catalogue lookup preserves the cancellation', async () => {
  const controller = new AbortController();
  const reason = new Error('stopped by the learner');
  const calls = [];
  const complete = createAgyCompleteAdapter(config, {
    runner: { run: async (request) => {
      calls.push(request);
      if (request.args[0] !== 'models') return invalidResult;
      controller.abort(reason);
      return result({ code: null, aborted: true });
    } },
    report: null,
  });

  await assert.rejects(() => complete('System', 'Question', { signal: controller.signal }), (error) => error === reason);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].signal, controller.signal);
  await assert.rejects(() => access(calls[0].cwd), { code: 'ENOENT' });
});

test('the desktop retry helper treats Antigravity model rejection as permanent even when the catalogue is unavailable', async () => {
  const rejection = Object.assign(new Error('Antigravity model catalogue unavailable'), { code: 'AGY_INVALID_MODEL_SELECTION' });
  let calls = 0;
  await assert.rejects(() => withModelRetry(async () => {
    calls += 1;
    throw rejection;
  }, { delays: [0, 0] }), (error) => error === rejection);
  assert.equal(calls, 1);
});

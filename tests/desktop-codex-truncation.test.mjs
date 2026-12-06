import test from 'node:test';
import assert from 'node:assert/strict';
import { createCodexCompleteAdapter, probeCodexModels } from '../packages/studyhub-desktop/adapters/cli/codex-adapter.mjs';
import { createProcessRunner } from '../packages/studyhub-desktop/adapters/cli/process-runner.mjs';

const CJK_RE = /[\u4e00-\u9fff]/;

function jsonl(...events) {
  return events.map((event) => JSON.stringify(event)).join('\n');
}

function makeStubRunner(result) {
  return {
    async run() {
      return result;
    },
  };
}

test('codexComplete rejects with localized truncation error when code=0 and stdoutTruncated=true even with earlier complete agent_message, reporting usage at most once', async () => {
  const truncatedStdout = `${jsonl(
    { type: 'thread.started', thread_id: 't-trunc-1' },
    { type: 'item.completed', item: { id: 'item_1', type: 'agent_message', text: 'Partial first answer' } },
    { type: 'turn.completed', usage: { input_tokens: 800, cached_input_tokens: 200, output_tokens: 120 } },
  )}\n{"type":"item.completed","item":{"id":"item_2","type":"agent_message","text":"cut off mid-stream`;

  const stubResult = {
    code: 0,
    signal: null,
    stdout: truncatedStdout,
    stderr: '',
    timedOut: false,
    aborted: false,
    truncated: true,
    stdoutTruncated: true,
    stderrTruncated: false,
    errorCode: null,
    errorMessage: null,
    durationMs: 25,
  };

  // ZH mode: rejects with localized ZH truncation error and reports parsed usage once
  const zhReported = [];
  const zhComplete = createCodexCompleteAdapter(
    { executablePath: 'codex', model: 'gpt-5.4' },
    { runner: makeStubRunner(stubResult), report: (usage) => zhReported.push(usage), language: 'zh' },
  );
  await assert.rejects(
    () => zhComplete('sys', 'prompt'),
    (error) => error?.modelFailure === true && /截断/.test(error.message),
  );
  assert.equal(zhReported.length, 1, 'parsed usage must be reported exactly once in zh mode');
  assert.equal(zhReported[0].inputTokens, 600);
  assert.equal(zhReported[0].cacheReadTokens, 200);
  assert.equal(zhReported[0].outputTokens, 120);

  // EN mode: rejects with localized EN truncation error (no CJK characters) and reports parsed usage once
  const enReported = [];
  const enComplete = createCodexCompleteAdapter(
    { executablePath: 'codex', model: 'gpt-5.4' },
    { runner: makeStubRunner(stubResult), report: (usage) => enReported.push(usage), language: 'en' },
  );
  await assert.rejects(
    () => enComplete('sys', 'prompt'),
    (error) => error?.modelFailure === true && /truncated/i.test(error.message) && !CJK_RE.test(error.message),
  );
  assert.equal(enReported.length, 1, 'parsed usage must be reported exactly once in en mode');

  // When turn.completed itself was cut off (no usage parsed), report must not be called with null/undefined
  const noUsageStdout = `${jsonl(
    { type: 'item.completed', item: { id: 'item_1', type: 'agent_message', text: 'Partial before usage' } },
  )}\n{"type":"turn.completed","usage":{"input_tokens":`;
  const noUsageReported = [];
  const noUsageComplete = createCodexCompleteAdapter(
    { executablePath: 'codex' },
    {
      runner: makeStubRunner({ ...stubResult, stdout: noUsageStdout }),
      report: (usage) => noUsageReported.push(usage),
      language: 'en',
    },
  );
  await assert.rejects(
    () => noUsageComplete('sys', 'prompt'),
    (error) => error?.modelFailure === true && /truncated/i.test(error.message) && !CJK_RE.test(error.message),
  );
  assert.equal(noUsageReported.length, 0, 'unparsed usage must not be reported');
});

test('codexComplete rejects with localized truncation error when code=0 and stdoutTruncated=true with unparseable or empty stdout', async () => {
  const baseResult = {
    code: 0,
    signal: null,
    stderr: '',
    timedOut: false,
    aborted: false,
    truncated: true,
    stdoutTruncated: true,
    stderrTruncated: false,
    errorCode: null,
    errorMessage: null,
    durationMs: 12,
  };

  for (const stdout of ['', '{"type":"item.completed","item":{"type":"agent_message","text":"unterminated']) {
    for (const language of ['zh', 'en']) {
      const reported = [];
      const complete = createCodexCompleteAdapter(
        { executablePath: 'codex' },
        { runner: makeStubRunner({ ...baseResult, stdout }), report: (u) => reported.push(u), language },
      );
      await assert.rejects(
        () => complete('sys', 'prompt'),
        (error) => {
          if (error?.modelFailure !== true) return false;
          if (language === 'en') return /truncated/i.test(error.message) && !CJK_RE.test(error.message);
          return /截断/.test(error.message);
        },
      );
      assert.equal(reported.length, 0);
    }
  }

  // Unparseable message tail after a parsed turn.completed still reports usage once and throws truncation error
  const usageBeforeBrokenMsg = `${jsonl(
    { type: 'thread.started', thread_id: 't-trunc-2' },
    { type: 'turn.completed', usage: { input_tokens: 400, output_tokens: 55 } },
  )}\n{"type":"item.completed","item":{"type":"agent_message","text":"cut off`;
  const reported = [];
  const complete = createCodexCompleteAdapter(
    { executablePath: 'codex' },
    {
      runner: makeStubRunner({ ...baseResult, stdout: usageBeforeBrokenMsg }),
      report: (u) => reported.push(u),
      language: 'en',
    },
  );
  await assert.rejects(
    () => complete('sys', 'prompt'),
    (error) => error?.modelFailure === true && /truncated/i.test(error.message) && !CJK_RE.test(error.message),
  );
  assert.equal(reported.length, 1);
  assert.equal(reported[0].outputTokens, 55);
});

test('codexComplete backward-compatibly rejects legacy runners returning truncated=true without stdoutTruncated', async () => {
  const partialStdout = `${jsonl(
    { type: 'item.completed', item: { id: 'item_1', type: 'agent_message', text: 'Earlier message' } },
  )}\n{"type":"item.completed","item":{"text":"cut`;

  const legacyPartialComplete = createCodexCompleteAdapter(
    { executablePath: 'codex' },
    {
      runner: makeStubRunner({ code: 0, stdout: partialStdout, stderr: '', timedOut: false, aborted: false, truncated: true }),
      report: () => {},
      language: 'en',
    },
  );
  await assert.rejects(
    () => legacyPartialComplete('sys', 'prompt'),
    (error) => error?.modelFailure === true && /truncated/i.test(error.message) && !CJK_RE.test(error.message),
  );

  const legacyBrokenComplete = createCodexCompleteAdapter(
    { executablePath: 'codex' },
    {
      runner: makeStubRunner({ code: 0, stdout: '{"broken', stderr: '', timedOut: false, aborted: false, truncated: true }),
      report: () => {},
      language: 'zh',
    },
  );
  await assert.rejects(
    () => legacyBrokenComplete('sys', 'prompt'),
    (error) => error?.modelFailure === true && /截断/.test(error.message),
  );
});

test('codexComplete succeeds without false positive when stderrTruncated=true but stdoutTruncated=false and stdout JSONL is intact', async () => {
  const intactStdout = jsonl(
    { type: 'thread.started', thread_id: 't-stderr-only' },
    { type: 'item.completed', item: { id: 'item_1', type: 'agent_message', text: 'Complete intact answer' } },
    { type: 'turn.completed', usage: { input_tokens: 500, cached_input_tokens: 100, output_tokens: 42 } },
  );
  const reported = [];
  const complete = createCodexCompleteAdapter(
    { executablePath: 'codex' },
    {
      runner: makeStubRunner({
        code: 0,
        signal: null,
        stdout: intactStdout,
        stderr: 'noisy warning '.repeat(200),
        timedOut: false,
        aborted: false,
        truncated: true,
        stdoutTruncated: false,
        stderrTruncated: true,
        errorCode: null,
        errorMessage: null,
        durationMs: 30,
      }),
      report: (usage) => reported.push(usage),
      language: 'en',
    },
  );

  const text = await complete('sys', 'prompt');
  assert.equal(text, 'Complete intact answer');
  assert.equal(reported.length, 1);
  assert.equal(reported[0].inputTokens, 400);
  assert.equal(reported[0].outputTokens, 42);

  // When stdout is NOT truncated but carries a fatal turn.failed error, preserve that real error rather than misreporting truncation
  const failedStdout = jsonl({ type: 'turn.failed', error: { message: 'rate limit exceeded' } });
  const failedComplete = createCodexCompleteAdapter(
    { executablePath: 'codex' },
    {
      runner: makeStubRunner({
        code: 0,
        stdout: failedStdout,
        stderr: 'noisy stderr',
        timedOut: false,
        aborted: false,
        truncated: true,
        stdoutTruncated: false,
        stderrTruncated: true,
      }),
      report: () => {},
      language: 'en',
    },
  );
  await assert.rejects(
    () => failedComplete('sys', 'prompt'),
    (error) => error?.modelFailure === true && /rate limit exceeded/.test(error.message),
  );
});

test('probeCodexModels ignores stderr-only truncation and rejects stdout-truncated catalog output', async () => {
  const catalog = JSON.stringify({
    models: [{ slug: 'gpt-5.4', display_name: 'GPT-5.4', visibility: 'list', priority: 1 }],
  });

  const stderrOnly = await probeCodexModels(
    makeStubRunner({ code: 0, stdout: catalog, stderr: 'noise', truncated: true, stdoutTruncated: false, stderrTruncated: true }),
    'codex',
  );
  assert.equal(stderrOnly.ok, true);
  assert.deepEqual(stderrOnly.models.map((m) => m.id), ['gpt-5.4']);

  const stdoutTrunc = await probeCodexModels(
    makeStubRunner({ code: 0, stdout: catalog, stderr: '', truncated: true, stdoutTruncated: true, stderrTruncated: false }),
    'codex',
  );
  assert.equal(stdoutTrunc.ok, false);
  assert.deepEqual(stdoutTrunc.models, []);
  assert.match(stdoutTrunc.reason, /truncated/i);
});

test('createProcessRunner integration: stdout cap vs stderr-only cap and timeout/abort/spawn-error boolean flags', async () => {
  const runner = createProcessRunner();
  const capBytes = 512;

  // Case A: child writes valid initial agent_message + turn.completed followed by > cap stdout
  const stdoutOverflowScript = [
    'process.stdout.write(JSON.stringify({ type: "item.completed", item: { id: "m1", type: "agent_message", text: "FIRST_OK" } }) + "\\n");',
    'process.stdout.write(JSON.stringify({ type: "turn.completed", usage: { input_tokens: 150, output_tokens: 25 } }) + "\\n");',
    'process.stdout.write(JSON.stringify({ type: "item.completed", item: { id: "m2", type: "agent_message", text: "Z".repeat(4096) } }) + "\\n");',
  ].join(' ');

  const rawStdoutOverflow = await runner.run({
    command: process.execPath,
    args: ['-e', stdoutOverflowScript],
    maxOutputBytes: capBytes,
    timeoutMs: 10_000,
  });
  assert.equal(rawStdoutOverflow.code, 0);
  assert.equal(rawStdoutOverflow.stdoutTruncated, true);
  assert.equal(rawStdoutOverflow.stderrTruncated, false);
  assert.equal(rawStdoutOverflow.truncated, true);

  const overflowReported = [];
  const overflowAdapter = createCodexCompleteAdapter(
    { executablePath: 'codex' },
    {
      runner: {
        run: (req) => runner.run({
          ...req,
          command: process.execPath,
          args: ['-e', stdoutOverflowScript],
          maxOutputBytes: capBytes,
        }),
      },
      report: (u) => overflowReported.push(u),
      language: 'en',
      timeoutMs: 10_000,
    },
  );
  await assert.rejects(
    () => overflowAdapter('sys', 'prompt'),
    (error) => error?.modelFailure === true && /truncated/i.test(error.message) && !CJK_RE.test(error.message),
  );
  assert.equal(overflowReported.length, 1);
  assert.equal(overflowReported[0].outputTokens, 25);

  // Case B: child writes intact JSONL on stdout (< cap) and > cap noise on stderr
  const stderrOverflowScript = [
    'process.stderr.write("E".repeat(4096));',
    'process.stdout.write(JSON.stringify({ type: "item.completed", item: { id: "m1", type: "agent_message", text: "INTACT_FROM_CHILD" } }) + "\\n");',
    'process.stdout.write(JSON.stringify({ type: "turn.completed", usage: { input_tokens: 300, output_tokens: 33 } }) + "\\n");',
  ].join(' ');

  const rawStderrOverflow = await runner.run({
    command: process.execPath,
    args: ['-e', stderrOverflowScript],
    maxOutputBytes: capBytes,
    timeoutMs: 10_000,
  });
  assert.equal(rawStderrOverflow.code, 0);
  assert.equal(rawStderrOverflow.stdoutTruncated, false);
  assert.equal(rawStderrOverflow.stderrTruncated, true);
  assert.equal(rawStderrOverflow.truncated, true);

  const stderrReported = [];
  const stderrAdapter = createCodexCompleteAdapter(
    { executablePath: 'codex' },
    {
      runner: {
        run: (req) => runner.run({
          ...req,
          command: process.execPath,
          args: ['-e', stderrOverflowScript],
          maxOutputBytes: capBytes,
        }),
      },
      report: (u) => stderrReported.push(u),
      language: 'en',
      timeoutMs: 10_000,
    },
  );
  const answer = await stderrAdapter('sys', 'prompt');
  assert.equal(answer, 'INTACT_FROM_CHILD');
  assert.equal(stderrReported.length, 1);
  assert.equal(stderrReported[0].outputTokens, 33);

  // Case C: timeout, abort, and spawn-error paths all expose boolean stdoutTruncated and stderrTruncated
  const timeoutRes = await runner.run({
    command: process.execPath,
    args: ['-e', 'setTimeout(() => {}, 30000);'],
    timeoutMs: 150,
  });
  assert.equal(timeoutRes.timedOut, true);
  assert.equal(typeof timeoutRes.stdoutTruncated, 'boolean');
  assert.equal(typeof timeoutRes.stderrTruncated, 'boolean');
  assert.equal(timeoutRes.stdoutTruncated, false);
  assert.equal(timeoutRes.stderrTruncated, false);

  const controller = new AbortController();
  const abortRes = await runner.run({
    command: process.execPath,
    args: ['-e', 'console.log("READY"); setTimeout(() => {}, 30000);'],
    timeoutMs: 10_000,
    signal: controller.signal,
    onStdoutLine: (line) => {
      if (line.trim() === 'READY') controller.abort(new Error('abort-trunc-test'));
    },
  });
  assert.equal(abortRes.aborted, true);
  assert.equal(typeof abortRes.stdoutTruncated, 'boolean');
  assert.equal(typeof abortRes.stderrTruncated, 'boolean');
  assert.equal(abortRes.stdoutTruncated, false);
  assert.equal(abortRes.stderrTruncated, false);

  const spawnErrRes = await runner.run({
    command: 'nonexistent-codex-binary-for-issue-2344-test',
    args: ['--version'],
    timeoutMs: 5_000,
  });
  assert.ok(spawnErrRes.errorCode, 'spawn error should populate errorCode');
  assert.equal(typeof spawnErrRes.stdoutTruncated, 'boolean');
  assert.equal(typeof spawnErrRes.stderrTruncated, 'boolean');
  assert.equal(spawnErrRes.stdoutTruncated, false);
  assert.equal(spawnErrRes.stderrTruncated, false);
});

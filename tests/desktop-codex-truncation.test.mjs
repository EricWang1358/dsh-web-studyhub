import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createCodexCompleteAdapter } from '../packages/studyhub-desktop/adapters/cli/codex-adapter.mjs';
import { runProcess } from '../packages/studyhub-desktop/adapters/cli/process-runner.mjs';

const AGENT_MSG = (text) => JSON.stringify({
  type: 'item.completed',
  item: { type: 'agent_message', text },
});

const TURN_COMPLETED = (inputTokens = 120, outputTokens = 30) => JSON.stringify({
  type: 'turn.completed',
  usage: {
    input_tokens: inputTokens,
    cached_input_tokens: 20,
    output_tokens: outputTokens,
  },
});

const TURN_FAILED = (message) => JSON.stringify({
  type: 'turn.failed',
  error: { message },
});

function stubRunner(result) {
  return {
    async run() {
      return {
        code: 0,
        signal: null,
        stdout: '',
        stderr: '',
        timedOut: false,
        aborted: false,
        truncated: false,
        errorCode: null,
        errorMessage: null,
        durationMs: 5,
        ...result,
      };
    },
  };
}

test('codexComplete rejects code=0 truncated stdout even when an earlier agent_message parsed cleanly', async () => {
  const reported = [];
  const runner = stubRunner({
    code: 0,
    truncated: true,
    stdout: `${AGENT_MSG('first-part')}\n{"type":"item.completed","item":{"type":"agent_message","text":"cut`,
  });
  const complete = createCodexCompleteAdapter(
    { executablePath: 'codex' },
    { runner, report: (usage, exec) => reported.push({ usage, exec }), language: 'zh' },
  );

  await assert.rejects(
    () => complete('System', 'Prompt', { task: 'summary' }),
    (err) => {
      assert.equal(err?.modelFailure, true);
      assert.equal(err?.message, 'Codex CLI 输出超出上限被截断，未能读取最终结果');
      return true;
    },
  );
  assert.equal(reported.length, 0, 'must not report null usage when turn.completed was cut off');
});

test('codexComplete rejects code=0 stdoutTruncated with trailing cut-off in both zh and en while reporting usage once', async () => {
  const stdout = [
    AGENT_MSG('complete-first-part'),
    TURN_COMPLETED(200, 50),
    '{"type":"turn.failed","error":{"message":"cut-off',
  ].join('\n');

  for (const [language, expectedMsg] of [
    ['zh', 'Codex CLI 输出超出上限被截断，未能读取最终结果'],
    ['en', 'Codex CLI output exceeded buffer cap and was truncated'],
  ]) {
    const reported = [];
    const execution = { task: `test-${language}` };
    const runner = stubRunner({
      code: 0,
      truncated: true,
      stdoutTruncated: true,
      stderrTruncated: false,
      stdout,
    });
    const complete = createCodexCompleteAdapter(
      { executablePath: 'codex' },
      { runner, report: (usage, exec) => reported.push({ usage, exec }), language },
    );

    await assert.rejects(
      () => complete('System', 'Prompt', execution),
      (err) => {
        assert.equal(err?.modelFailure, true);
        assert.equal(err?.message, expectedMsg);
        return true;
      },
    );
    assert.equal(reported.length, 1, `usage must be reported exactly once (${language})`);
    assert.equal(reported[0].exec, execution);
    assert.deepEqual(reported[0].usage, {
      inputTokens: 180,
      uncachedInputTokens: 180,
      outputTokens: 50,
      cacheReadTokens: 20,
      cacheWriteTokens: 0,
      reasoningTokens: 0,
    });
  }
});

test('codexComplete preserves truncation error and single usage report when parseCodexJsonlOutput throws', async () => {
  const reportedWithUsage = [];
  const billedRunner = stubRunner({
    code: 0,
    truncated: true,
    stdoutTruncated: true,
    stderrTruncated: false,
    stdout: `${TURN_COMPLETED(100, 10)}\n{"type":"item.completed","item":{"type":"agent_message","text":"cut`,
  });
  const completeBilled = createCodexCompleteAdapter(
    { executablePath: 'codex' },
    { runner: billedRunner, report: (usage, exec) => reportedWithUsage.push({ usage, exec }), language: 'en' },
  );

  await assert.rejects(
    () => completeBilled('System', 'Prompt', { task: 'assist' }),
    (err) => {
      assert.equal(err?.modelFailure, true);
      assert.equal(err?.message, 'Codex CLI output exceeded buffer cap and was truncated');
      return true;
    },
  );
  assert.equal(reportedWithUsage.length, 1);
  assert.equal(reportedWithUsage[0].usage.outputTokens, 10);

  const reportedEmpty = [];
  const unbilledRunner = stubRunner({
    code: 0,
    truncated: true,
    stdoutTruncated: true,
    stderrTruncated: false,
    stdout: '{"type":"thread.started","thread_id":"t-1"}\n{"type":"item.completed","item":{"type":"agent_message"',
  });
  const completeUnbilled = createCodexCompleteAdapter(
    { executablePath: 'codex' },
    { runner: unbilledRunner, report: (usage, exec) => reportedEmpty.push({ usage, exec }), language: 'zh' },
  );

  await assert.rejects(
    () => completeUnbilled('System', 'Prompt'),
    (err) => {
      assert.equal(err?.modelFailure, true);
      assert.equal(err?.message, 'Codex CLI 输出超出上限被截断，未能读取最终结果');
      return true;
    },
  );
  assert.equal(reportedEmpty.length, 0);
});

test('codexComplete avoids false positive when only stderr overflows and stdout JSONL is intact', async () => {
  const reported = [];
  const okRunner = stubRunner({
    code: 0,
    truncated: true,
    stdoutTruncated: false,
    stderrTruncated: true,
    stdout: `${AGENT_MSG('intact-answer')}\n${TURN_COMPLETED(90, 15)}`,
    stderr: 'W'.repeat(512),
  });
  const completeOk = createCodexCompleteAdapter(
    { executablePath: 'codex' },
    { runner: okRunner, report: (usage) => reported.push(usage), language: 'en' },
  );

  const text = await completeOk('System', 'Prompt');
  assert.equal(text, 'intact-answer');
  assert.equal(reported.length, 1);
  assert.equal(reported[0].outputTokens, 15);

  // When stdout is NOT truncated and reports turn.failed, surface the real failure instead of blaming stdout cap.
  const failedRunner = stubRunner({
    code: 0,
    truncated: true,
    stdoutTruncated: false,
    stderrTruncated: true,
    stdout: TURN_FAILED('rate limit reached'),
    stderr: 'W'.repeat(512),
  });
  const completeFailed = createCodexCompleteAdapter(
    { executablePath: 'codex' },
    { runner: failedRunner, report: () => {}, language: 'en' },
  );

  await assert.rejects(
    () => completeFailed('System', 'Prompt'),
    (err) => {
      assert.equal(err?.modelFailure, true);
      assert.match(err?.message, /rate limit reached/);
      return true;
    },
  );
});

test('codexComplete preserves normal multi-message completion and non-zero/timeout/abort errors', async () => {
  const reported = [];
  const normalRunner = stubRunner({
    code: 0,
    truncated: false,
    stdoutTruncated: false,
    stderrTruncated: false,
    stdout: `${AGENT_MSG('part-1')}\n${AGENT_MSG('part-2')}\n${TURN_COMPLETED(150, 25)}`,
  });
  const completeNormal = createCodexCompleteAdapter(
    { executablePath: 'codex' },
    { runner: normalRunner, report: (usage) => reported.push(usage), language: 'en' },
  );

  const text = await completeNormal('System', 'Prompt');
  assert.equal(text, 'part-1\npart-2');
  assert.equal(reported.length, 1);
  assert.equal(reported[0].outputTokens, 25);

  const nonZeroComplete = createCodexCompleteAdapter(
    { executablePath: 'codex' },
    {
      runner: stubRunner({
        code: 1,
        truncated: true,
        stdoutTruncated: true,
        stdout: AGENT_MSG('partial-on-crash'),
        stderr: 'fatal crash',
      }),
      report: () => {},
      language: 'en',
    },
  );
  await assert.rejects(
    () => nonZeroComplete('System', 'Prompt'),
    (err) => {
      assert.equal(err?.modelFailure, true);
      assert.match(err?.message, /exit code 1/);
      return true;
    },
  );

  const timeoutComplete = createCodexCompleteAdapter(
    { executablePath: 'codex' },
    {
      runner: stubRunner({ code: null, timedOut: true, truncated: true }),
      report: () => {},
      timeoutMs: 5000,
      language: 'en',
    },
  );
  await assert.rejects(
    () => timeoutComplete('System', 'Prompt'),
    (err) => {
      assert.equal(err?.name, 'TimeoutError');
      assert.equal(err?.modelFailure, true);
      return true;
    },
  );

  const controller = new AbortController();
  const reason = new Error('cancelled-by-user');
  controller.abort(reason);
  const abortComplete = createCodexCompleteAdapter(
    { executablePath: 'codex' },
    {
      runner: stubRunner({ code: null, aborted: true, truncated: true }),
      report: () => {},
      language: 'en',
    },
  );
  await assert.rejects(() => abortComplete('System', 'Prompt', { signal: controller.signal }), (err) => err === reason);
});

test('real process-runner integration: capped stdout rejects partial reply while capped stderr succeeds', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'studyhub-codex-trunc-'));
  t.after(() => rm(work, { recursive: true, force: true }));

  const stdoutCapScript = join(work, 'stdout-cap.mjs');
  await writeFile(stdoutCapScript, [
    'for await (const _ of process.stdin) { /* drain */ }',
    'process.stdout.write(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "first-part" } }) + "\\n");',
    'process.stdout.write(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "X".repeat(600) } }) + "\\n");',
  ].join('\n'), 'utf8');

  const stderrCapScript = join(work, 'stderr-cap.mjs');
  await writeFile(stderrCapScript, [
    'for await (const _ of process.stdin) { /* drain */ }',
    'process.stderr.write("W".repeat(600) + "\\n");',
    'process.stdout.write(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "ok-despite-stderr" } }) + "\\n");',
    'process.stdout.write(JSON.stringify({ type: "turn.completed", usage: { input_tokens: 50, output_tokens: 12 } }) + "\\n");',
  ].join('\n'), 'utf8');

  let lastRawResult = null;
  const cappedRunner = {
    async run(req) {
      lastRawResult = await runProcess({ ...req, maxOutputBytes: 256 });
      return lastRawResult;
    },
  };

  // 1. Real stdout overflow with an earlier complete agent_message -> MUST reject
  const stdoutOverflowAdapter = createCodexCompleteAdapter(
    { executablePath: stdoutCapScript },
    { runner: cappedRunner, report: () => {}, timeoutMs: 10_000, language: 'en' },
  );
  await assert.rejects(
    () => stdoutOverflowAdapter('System', 'Prompt'),
    (err) => {
      assert.equal(err?.modelFailure, true);
      assert.equal(err?.message, 'Codex CLI output exceeded buffer cap and was truncated');
      return true;
    },
  );
  assert.equal(lastRawResult.code, 0);
  assert.equal(lastRawResult.truncated, true);
  assert.equal(lastRawResult.stdoutTruncated, true);
  assert.equal(lastRawResult.stderrTruncated, false);

  // 2. Real stderr-only overflow with intact stdout -> MUST resolve cleanly
  const reported = [];
  const stderrOverflowAdapter = createCodexCompleteAdapter(
    { executablePath: stderrCapScript },
    { runner: cappedRunner, report: (usage) => reported.push(usage), timeoutMs: 10_000, language: 'en' },
  );
  const reply = await stderrOverflowAdapter('System', 'Prompt');
  assert.equal(reply, 'ok-despite-stderr');
  assert.equal(lastRawResult.code, 0);
  assert.equal(lastRawResult.truncated, true);
  assert.equal(lastRawResult.stdoutTruncated, false);
  assert.equal(lastRawResult.stderrTruncated, true);
  assert.equal(reported.length, 1);
  assert.equal(reported[0].outputTokens, 12);
});

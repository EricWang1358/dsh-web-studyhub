import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createAgyCompleteAdapter,
  probeAgyModels,
  probeCliVersion,
} from '../packages/studyhub-desktop/adapters/cli/agy-adapter.mjs';
import { createDesktopCompletePort } from '../packages/studyhub-desktop/application/complete-port.js';
import {
  parseAgyJsonResult,
  parseAgyStreamOutput,
} from '../packages/studyhub-desktop/domain/agy-protocol.js';

const HAN_RE = /[\u4e00-\u9fff]/;
const AGY_CFG = Object.freeze({ executablePath: 'fake-agy', model: 'gemini-test', effort: 'medium' });
const baseResult = (overrides = {}) => ({
  code: 0,
  stdout: '',
  stderr: '',
  timedOut: false,
  aborted: false,
  truncated: false,
  ...overrides,
});

function assertZeroHan(text, context) {
  assert.equal(HAN_RE.test(text), false, `${context} must not contain Han characters, got: ${text}`);
}

function assertHasHan(text, context) {
  assert.equal(HAN_RE.test(text), true, `${context} must contain Chinese text, got: ${text}`);
}

test('domain/agy-protocol localizes parseAgyJsonResult failures in en/zh and defaults to zh', () => {
  const usage = { input_tokens: 10, output_tokens: 2 };
  const cases = [
    { name: 'non-object payload', payload: null, enMatch: /invalid JSON result/i, zhMatch: /无效的 JSON 结果/ },
    { name: 'ERROR status with detail', payload: { status: 'ERROR', error: 'quota hit', usage }, enMatch: /Antigravity CLI failed: quota hit/, zhMatch: /Antigravity CLI 执行失败：quota hit/, detail: 'quota hit', checkUsage: true },
    { name: 'ERROR status without detail', payload: { status: 'ERROR' }, enMatch: /Antigravity CLI failed: unknown error/, zhMatch: /Antigravity CLI 执行失败：未知错误/, detail: '' },
    { name: 'unknown status', payload: { status: 'PENDING' }, enMatch: /unknown status: PENDING/, zhMatch: /未知状态：PENDING/ },
    { name: 'empty status', payload: {}, enMatch: /unknown status: empty/, zhMatch: /未知状态：空/ },
    { name: 'empty response text', payload: { status: 'SUCCESS', response: '   ', usage }, enMatch: /returned no text/, zhMatch: /没有返回文字/, code: 'EMPTY_RESPONSE', checkUsage: true },
  ];

  for (const c of cases) {
    assert.throws(() => parseAgyJsonResult(c.payload, { language: 'en' }), (err) => {
      assertZeroHan(err.message, `parseAgyJsonResult(en) ${c.name}`);
      assert.match(err.message, c.enMatch);
      assert.equal(err.modelFailure, true);
      if (c.code) assert.equal(err.code, c.code);
      if (c.detail !== undefined) assert.equal(err.agyDetail, c.detail);
      if (c.checkUsage) assert.equal(err.usage?.inputTokens, 10);
      return true;
    });
    for (const opts of [{ language: 'zh' }, undefined]) {
      assert.throws(() => parseAgyJsonResult(c.payload, opts), (err) => {
        assertHasHan(err.message, `parseAgyJsonResult(${opts?.language ?? 'default'}) ${c.name}`);
        assert.match(err.message, c.zhMatch);
        return true;
      });
    }
  }
});

test('domain/agy-protocol localizes parseAgyStreamOutput failures in en/zh and defaults to zh', () => {
  const errorResultLine = JSON.stringify({ event: 'result', result: { status: 'ERROR', error: 'bad request' } });
  const emptyResultLine = JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: '' } });
  const singleErrorJson = JSON.stringify({ status: 'ERROR', error: 'rate limited' });

  const cases = [
    { name: 'empty output', raw: '   ', enMatch: /returned no output/, zhMatch: /没有返回输出/ },
    { name: 'unparseable output', raw: 'plain text not json', enMatch: /Could not parse Antigravity CLI output/, zhMatch: /无法解析 Antigravity CLI 输出/ },
    { name: 'stream result ERROR', raw: errorResultLine, enMatch: /Antigravity CLI failed: bad request/, zhMatch: /Antigravity CLI 执行失败：bad request/ },
    { name: 'stream empty response', raw: emptyResultLine, enMatch: /returned no text/, zhMatch: /没有返回文字/, code: 'EMPTY_RESPONSE' },
    { name: 'single JSON ERROR', raw: singleErrorJson, enMatch: /Antigravity CLI failed: rate limited/, zhMatch: /Antigravity CLI 执行失败：rate limited/ },
  ];

  for (const c of cases) {
    assert.throws(() => parseAgyStreamOutput(c.raw, { language: 'en' }), (err) => {
      assertZeroHan(err.message, `parseAgyStreamOutput(en) ${c.name}`);
      assert.match(err.message, c.enMatch);
      if (c.code) assert.equal(err.code, c.code);
      return true;
    });
    for (const opts of [{ language: 'zh' }, undefined]) {
      assert.throws(() => parseAgyStreamOutput(c.raw, opts), (err) => {
        assertHasHan(err.message, `parseAgyStreamOutput(${opts?.language ?? 'default'}) ${c.name}`);
        assert.match(err.message, c.zhMatch);
        return true;
      });
    }
  }
});

test('adapters/cli/agy-adapter localizes all completion failure paths in en/zh and defaults to zh', async () => {
  const cases = [
    {
      name: 'timeout',
      run: () => baseResult({ code: null, timedOut: true }),
      enMatch: /did not reply within 12s/,
      zhMatch: /在 12 秒内没有回复/,
      extraCheck: (err) => { assert.equal(err.name, 'TimeoutError'); assert.equal(err.modelFailure, true); },
    },
    {
      name: 'spawn error',
      run: () => baseResult({ code: null, errorCode: 'ENOENT', errorMessage: 'spawn agy ENOENT' }),
      enMatch: /Failed to start Antigravity CLI: spawn agy ENOENT/,
      zhMatch: /无法启动 Antigravity CLI：spawn agy ENOENT/,
    },
    {
      name: 'broken shim with Chinese unwrap reason',
      run: () => baseResult({ code: null, errorCode: 'BROKEN_SHIM', errorMessage: '无法读取启动脚本：missing.cmd' }),
      enMatch: /Failed to start Antigravity CLI: broken launch shim or missing target/,
      zhMatch: /无法启动 Antigravity CLI：无法读取启动脚本：missing\.cmd/,
    },
    {
      name: 'non-zero exit with stderr',
      run: () => baseResult({ code: 2, stderr: 'auth failed' }),
      enMatch: /Antigravity CLI failed \(exit code 2\): auth failed/,
      zhMatch: /Antigravity CLI 执行失败（退出码 2）：auth failed/,
    },
    {
      name: 'non-zero exit with null code and empty streams',
      run: () => baseResult({ code: null }),
      enMatch: /Antigravity CLI failed \(exit code unknown\): no details/,
      zhMatch: /Antigravity CLI 执行失败（退出码 未知）：无错误详情/,
    },
    {
      name: 'non-zero exit with structured JSON error on stdout',
      run: () => baseResult({
        code: 1,
        stdout: JSON.stringify({ event: 'result', result: { status: 'ERROR', error: 'upstream 503' } }),
      }),
      enMatch: /Antigravity CLI failed: upstream 503/,
      zhMatch: /Antigravity CLI 执行失败：upstream 503/,
    },
    {
      name: 'truncated stdout',
      run: () => baseResult({ code: 0, stdout: '{partial', truncated: true }),
      enMatch: /exceeded buffer cap and was truncated/,
      zhMatch: /输出超出上限被截断/,
    },
    {
      name: 'invalid JSON stdout',
      run: () => baseResult({ code: 0, stdout: 'not valid json' }),
      enMatch: /Could not parse Antigravity CLI output/,
      zhMatch: /无法解析 Antigravity CLI 输出/,
    },
    {
      name: 'empty response stdout',
      run: () => baseResult({ code: 0, stdout: JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: ' ' } }) }),
      enMatch: /returned no text/,
      zhMatch: /没有返回文字/,
      extraCheck: (err) => assert.equal(err.code, 'EMPTY_RESPONSE'),
    },
    {
      name: 'aborted without signal reason',
      run: () => baseResult({ code: null, aborted: true }),
      enMatch: /Model request cancelled/,
      zhMatch: /模型调用已取消/,
    },
    {
      name: 'visual payload rejected',
      execution: { images: [{ dataUrl: 'data:image/png;base64,AA==' }] },
      run: () => { throw new Error('must not spawn'); },
      enMatch: /does not support image input/,
      zhMatch: /暂不支持图片输入/,
      extraCheck: (err) => assert.equal(err.code, 'VISION_UNSUPPORTED'),
    },
  ];

  for (const c of cases) {
    const runWithLang = async (language) => {
      const complete = createAgyCompleteAdapter(AGY_CFG, {
        runner: { run: async () => c.run() },
        report: null,
        timeoutMs: 12_000,
        ...(language !== undefined ? { language } : {}),
      });
      return complete('sys', 'prompt', c.execution || {}).then(
        () => { assert.fail(`expected rejection for ${c.name}`); },
        (err) => err,
      );
    };

    const enErr = await runWithLang('en');
    assertZeroHan(enErr.message, `agyComplete(en) ${c.name}`);
    assert.match(enErr.message, c.enMatch);
    c.extraCheck?.(enErr);

    for (const lang of ['zh', undefined]) {
      const zhErr = await runWithLang(lang);
      assertHasHan(zhErr.message, `agyComplete(${lang ?? 'default'}) ${c.name}`);
      assert.match(zhErr.message, c.zhMatch);
    }
  }
});

test('adapters/cli/agy-adapter localizes model rejection diagnosis in en and zh', async () => {
  const invalidResult = baseResult({
    code: 1,
    stdout: JSON.stringify({ event: 'result', result: { status: 'ERROR', error: 'invalid model selection' } }),
  });
  const scenarios = [
    { name: 'missing', catalogue: baseResult({ stdout: 'other-model\tOther Model\n' }), enMatch: /current list omits it/, zhMatch: /当前列表也没有它/ },
    { name: 'listed', catalogue: baseResult({ stdout: `${AGY_CFG.model}\tGemini Test\n` }), enMatch: /although the model is listed/, zhMatch: /仍在 Antigravity 的列表中/ },
    { name: 'unavailable', catalogue: baseResult({ code: 1, stderr: 'network down' }), enMatch: /model list is unavailable/, zhMatch: /暂时无法核对模型列表/ },
  ];

  for (const s of scenarios) {
    const run = async (req) => (req.args[0] === 'models' ? s.catalogue : invalidResult);
    const enComplete = createAgyCompleteAdapter(AGY_CFG, { runner: { run }, report: null, language: 'en' });
    await assert.rejects(() => enComplete('s', 'p'), (err) => {
      assertZeroHan(err.message, `rejection(en) ${s.name}`);
      assert.match(err.message, s.enMatch);
      assert.equal(err.code, 'AGY_INVALID_MODEL_SELECTION');
      assert.equal(err.modelCatalog, s.name);
      return true;
    });

    const zhComplete = createAgyCompleteAdapter(AGY_CFG, { runner: { run }, report: null });
    await assert.rejects(() => zhComplete('s', 'p'), (err) => {
      assertHasHan(err.message, `rejection(default) ${s.name}`);
      assert.match(err.message, s.zhMatch);
      return true;
    });
  }
});

test('adapters/cli/agy-adapter localizes probeCliVersion and probeAgyModels failures in en and zh', async () => {
  const versionCases = [
    { name: 'broken shim Chinese msg', res: baseResult({ code: null, errorCode: 'BROKEN_SHIM', errorMessage: '无法读取启动脚本' }), enMatch: /Broken launch shim/, zhMatch: /无法读取启动脚本/ },
    { name: 'probe timeout', res: baseResult({ code: null, timedOut: true }), enMatch: /Version probe timed out/, zhMatch: /版本检测超时/ },
    { name: 'spawn error', res: baseResult({ code: null, errorCode: 'EACCES' }), enMatch: /Failed to launch \(EACCES\)/, zhMatch: /无法启动程序 \(EACCES\)/ },
    { name: 'exit error', res: baseResult({ code: 1, stderr: 'bad flag' }), enMatch: /Exit code 1: bad flag/, zhMatch: /退出码 1：bad flag/ },
    { name: 'unparsed version', res: baseResult({ code: 0, stdout: 'no semver here' }), enMatch: /Could not parse CLI version/, zhMatch: /未能解析 CLI 版本号/ },
  ];

  for (const vc of versionCases) {
    const runner = { run: async () => vc.res };
    const en = await probeCliVersion(runner, 'agy', { language: 'en' });
    assert.equal(en.ok, false);
    assertZeroHan(en.reason, `probeCliVersion(en) ${vc.name}`);
    assert.match(en.reason, vc.enMatch);

    const zh = await probeCliVersion(runner, 'agy');
    assert.equal(zh.ok, false);
    assertHasHan(zh.reason, `probeCliVersion(default) ${vc.name}`);
    assert.match(zh.reason, vc.zhMatch);
  }

  const truncatedRunner = { run: async () => baseResult({ code: 0, truncated: true }) };
  const enTrunc = await probeAgyModels(truncatedRunner, 'agy', { language: 'en' });
  assert.equal(enTrunc.ok, false);
  assertZeroHan(enTrunc.reason, 'probeAgyModels(en) truncated');
  assert.match(enTrunc.reason, /output was truncated/);

  const zhTrunc = await probeAgyModels(truncatedRunner, 'agy');
  assertHasHan(zhTrunc.reason, 'probeAgyModels(default) truncated');
  assert.match(zhTrunc.reason, /输出被截断/);

  const exitRunner = { run: async () => baseResult({ code: 3 }) };
  const enExit = await probeAgyModels(exitRunner, 'agy', { language: 'en' });
  assertZeroHan(enExit.reason, 'probeAgyModels(en) exit');
  assert.match(enExit.reason, /exited with code 3/);
});

test('application/complete-port threads language into agyComplete for makeComplete and testConnection', async () => {
  const runner = { run: async () => baseResult({ code: 1, stderr: 'service unavailable' }) };
  const port = createDesktopCompletePort({
    getConfig: () => ({ mode: 'agy', agy: AGY_CFG, openai: {} }),
    getAgyExecutablePath: () => 'fake-agy',
    openaiComplete: () => undefined,
    agyComplete: (cfg, opts) => createAgyCompleteAdapter(cfg, { ...opts, runner, report: null }),
  });

  const enComplete = port.makeComplete(null, '', { language: 'en' });
  await assert.rejects(() => enComplete('s', 'p'), (err) => {
    assertZeroHan(err.message, 'complete-port makeComplete(en)');
    assert.match(err.message, /Antigravity CLI failed \(exit code 1\): service unavailable/);
    return true;
  });

  const enTest = await port.testConnection(null, 'en');
  assert.equal(enTest.ok, false);
  assertZeroHan(enTest.message, 'complete-port testConnection(en)');
  assert.match(enTest.message, /Antigravity CLI failed \(exit code 1\): service unavailable/);

  const zhTest = await port.testConnection(null, 'zh');
  assert.equal(zhTest.ok, false);
  assertHasHan(zhTest.message, 'complete-port testConnection(zh)');
  assert.match(zhTest.message, /Antigravity CLI 执行失败/);
});

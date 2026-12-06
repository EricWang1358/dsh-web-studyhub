// Behavioral anti-drift tests for Issue #2301:
// `studyhub-tui --doctor` and `Launchpad` parity with the supported local `codex` CLI provider.
// Run: node --test packages/studyhub-tui/tests/tui-doctor-launchpad-codex.test.mjs
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Box, render } from 'ink';
import React from 'react';
import stripAnsi from 'strip-ansi';
import { register } from 'tsx/esm/api';

const execFileAsync = promisify(execFile);
const unregisterTsx = register();
const tempDirs = [];

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN_PATH = path.join(PKG_ROOT, 'bin', 'studyhub-tui.mjs');
const CJK_RE = /[\u3400-\u9FFF]/;

after(async () => {
  unregisterTsx?.();
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }).catch(() => {})));
});

const [
  { buildDoctorReport, cliHelpText, formatDoctorReport, parseCliArgs },
  { runDoctorFastPath },
  { Launchpad },
  dataMod,
  { useTuiStore, DEFAULT_PREFERENCES },
  { useKeyDispatcherBridge },
  { ShellActionsContext },
] = await Promise.all([
  import('../src/cli-args.js'),
  import('../src/cli-commands.js'),
  import('../src/shell/Launchpad.js'),
  import('../src/shell/data.js'),
  import('../src/state/store.js'),
  import('../src/input/hooks.js'),
  import('../src/shell/actions.js'),
]);

async function makeTempDir(label) {
  const dir = await mkdtemp(path.join(os.tmpdir(), `studyhub-codex-${label}-`));
  tempDirs.push(dir);
  return dir;
}

async function createFakeExecutable(dir, baseName, ext = process.platform === 'win32' ? '.cmd' : '') {
  await mkdir(dir, { recursive: true });
  const filePath = path.join(dir, `${baseName}${ext}`);
  const content = process.platform === 'win32' ? '@echo off\r\necho ok\r\n' : '#!/bin/sh\necho ok\n';
  await writeFile(filePath, content, 'utf8');
  if (process.platform !== 'win32') {
    await chmod(filePath, 0o755);
  }
  return filePath;
}

function resetLaunchpadStore({ language = 'zh', asciiMode = false, desktopConfig = null, binding = null } = {}) {
  useTuiStore.setState({
    page: 'library',
    navContext: {},
    history: [],
    snapshot: { revision: 1, experimental: false, sample: { loaded: false }, decks: [] },
    binding,
    desktopConfig,
    loading: false,
    refreshing: false,
    lastError: null,
    toasts: [],
    footerHints: [],
    commandPaletteOpen: false,
    helpOpen: false,
    coursePickerOpen: false,
    inboxOpen: false,
    notificationHistoryOpen: false,
    voicePackOpen: false,
    quitConfirmOpen: false,
    assistantOpen: false,
    assistantFocused: false,
    assistantFullscreen: false,
    showLaunchpad: true,
    inputCaptured: false,
    activeRunId: null,
    practiceStack: [],
    preferences: { ...DEFAULT_PREFERENCES, recentCommands: [...DEFAULT_PREFERENCES.recentCommands], language, asciiMode },
  });
}

function LaunchpadHarness({ cols, rows, children }) {
  useKeyDispatcherBridge();
  return React.createElement(
    ShellActionsContext.Provider,
    {
      value: {
        refresh: async () => {},
        loadSample: async () => {},
        importSource: () => {},
        openModelSettings: () => {},
      },
    },
    React.createElement(Box, { width: cols, height: rows }, children),
  );
}

async function renderLaunchpadFrame({ cols = 100, rows = 30, language = 'zh', asciiMode = false, desktopConfig = null, binding = null } = {}) {
  resetLaunchpadStore({ language, asciiMode, desktopConfig, binding });
  const stdout = new PassThrough();
  const stdin = new PassThrough();
  stdout.columns = cols;
  stdout.rows = rows;
  stdout.isTTY = true;
  stdin.isTTY = true;
  stdin.setRawMode = () => {};
  stdin.ref = () => {};
  stdin.unref = () => {};

  let latest = '';
  stdout.on('data', (chunk) => {
    latest = stripAnsi(chunk.toString('utf8'));
  });

  const instance = render(
    React.createElement(
      LaunchpadHarness,
      { cols, rows },
      React.createElement(Launchpad, { width: cols, height: rows, isActive: true }),
    ),
    { stdout, stdin, patchConsole: false, debug: true },
  );
  try {
    await new Promise((resolve) => setImmediate(resolve));
    const lines = latest.split('\n');
    assert.ok(lines.length > 0 && latest.trim().length > 0, 'Launchpad rendered non-empty frame');
    return { text: latest, lines };
  } finally {
    instance.unmount();
    stdout.end();
    stdin.end();
  }
}

async function captureDoctorRun(parsedArgs, envOverrides = {}) {
  const prevEnv = {};
  for (const [k, v] of Object.entries(envOverrides)) {
    prevEnv[k] = Object.prototype.hasOwnProperty.call(process.env, k) ? process.env[k] : undefined;
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  const chunks = [];
  const origWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk) => {
    chunks.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
    return true;
  };
  try {
    await runDoctorFastPath(parsedArgs, '1.0.0');
    return chunks.join('');
  } finally {
    process.stdout.write = origWrite;
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

describe('Issue #2301: TUI --doctor & Launchpad codex CLI parity', () => {
  test('1. path-probe helper discovers agy and codex executables across PATH entries', async () => {
    const { candidateExecutableNames, findExecutableInPath, LOCAL_CLI_PROVIDERS } = await import(
      '../src/host/path-probe.js'
    );
    assert.deepEqual([...LOCAL_CLI_PROVIDERS], ['agy', 'codex']);
    assert.deepEqual([...candidateExecutableNames('codex', 'linux')], ['codex']);
    assert.deepEqual([...candidateExecutableNames('codex', 'win32')], ['codex.cmd', 'codex.exe', 'codex.bat', 'codex']);

    const binDir = await makeTempDir('path-probe');
    const codexBin = await createFakeExecutable(binDir, 'codex');
    const missingDir = await makeTempDir('path-empty');

    const joinedPath = [missingDir, binDir].join(path.delimiter);
    assert.equal(findExecutableInPath('codex', joinedPath, process.platform), codexBin);
    assert.equal(findExecutableInPath('agy', joinedPath, process.platform), null);

    // Non-executable file on POSIX must be skipped
    if (process.platform !== 'win32') {
      const nonExecDir = await makeTempDir('non-exec');
      await writeFile(path.join(nonExecDir, 'codex'), '#!/bin/sh\n', 'utf8');
      await chmod(path.join(nonExecDir, 'codex'), 0o644);
      assert.equal(findExecutableInPath('codex', nonExecDir, process.platform), null);
    }
  });

  test('2. buildDoctorReport and formatDoctorReport include codex CLI in JSON, Unicode, and pure ASCII modes', async () => {
    const { LOCAL_CLI_PROVIDERS } = await import('../src/host/path-probe.js');
    const help = cliHelpText('1.0.0');
    for (const id of LOCAL_CLI_PROVIDERS) {
      assert.match(help, new RegExp(`\\b${id} CLI\\b`), `cliHelpText must advertise ${id} CLI`);
    }

    const withCodex = buildDoctorReport({
      env: { COLORTERM: 'truecolor' },
      platform: 'linux',
      arch: 'x64',
      nodeVersion: 'v22.19.0',
      isTty: true,
      stdoutCols: 100,
      stdoutRows: 30,
      version: '1.0.0',
      args: parseCliArgs(['--doctor']),
      dshHome: '/tmp/dsh',
      tuiPrefsPath: '/tmp/dsh/study/tui.json',
      tuiPrefsExists: false,
      desktopRoot: '/tmp/desktop',
      agyPath: null,
      codexPath: '/usr/local/bin/codex',
    });

    for (const id of LOCAL_CLI_PROVIDERS) {
      assert.equal(typeof withCodex.providers[`${id}InPath`], 'boolean', `DoctorReport.providers.${id}InPath must be boolean`);
      assert.ok(`${id}Path` in withCodex.providers, `DoctorReport.providers.${id}Path must exist`);
    }
    assert.equal(withCodex.providers.agyInPath, false);
    assert.equal(withCodex.providers.agyPath, null);
    assert.equal(withCodex.providers.codexInPath, true);
    assert.equal(withCodex.providers.codexPath, '/usr/local/bin/codex');

    const unicodeOut = formatDoctorReport(withCodex, false);
    assert.match(unicodeOut, /agy CLI:\s+✗ not found in PATH/);
    assert.match(unicodeOut, /codex CLI:\s+✓ \/usr\/local\/bin\/codex/);

    const asciiOut = formatDoctorReport(withCodex, true);
    assert.ok(!/[^\x00-\x7f]/.test(asciiOut), 'formatDoctorReport(--ascii) must stay 100% pure ASCII');
    assert.match(asciiOut, /agy CLI:\s+\[--\] not found in PATH/);
    assert.match(asciiOut, /codex CLI:\s+\[ok\] \/usr\/local\/bin\/codex/);

    const withoutCodex = buildDoctorReport({
      env: {},
      platform: 'win32',
      arch: 'x64',
      nodeVersion: 'v22.19.0',
      isTty: true,
      stdoutCols: 80,
      stdoutRows: 24,
      version: '1.0.0',
      args: parseCliArgs(['--doctor', '--ascii']),
      dshHome: 'C:\\Users\\Test\\.dsh',
      tuiPrefsPath: 'C:\\Users\\Test\\.dsh\\study\\tui.json',
      tuiPrefsExists: false,
      desktopRoot: null,
      agyPath: null,
      codexPath: null,
    });
    assert.equal(withoutCodex.providers.codexInPath, false);
    assert.equal(withoutCodex.providers.codexPath, null);
    const absentAscii = formatDoctorReport(withoutCodex, true);
    assert.ok(!/[^\x00-\x7f]/.test(absentAscii), 'absent codex ASCII report must stay 100% pure ASCII');
    assert.match(absentAscii, /codex CLI:\s+\[--\] not found in PATH/);
  });

  test('3. runDoctorFastPath detects fake codex, both agy+codex, and absent codex across JSON & ASCII text', async () => {
    const dshHome = await makeTempDir('doctor-dsh');
    const codexOnlyDir = await makeTempDir('codex-only');
    const bothDir = await makeTempDir('both-clis');
    const emptyDir = await makeTempDir('empty-path');

    const codexOnlyBin = await createFakeExecutable(codexOnlyDir, 'codex');
    const agyBothBin = await createFakeExecutable(bothDir, 'agy');
    const codexBothBin = await createFakeExecutable(bothDir, 'codex');

    // Case A: codex present, agy absent (--json)
    const jsonCodexOnly = await captureDoctorRun(parseCliArgs(['--doctor', '--json']), {
      DSH_HOME: dshHome,
      PATH: codexOnlyDir,
      Path: undefined,
    });
    const parsedA = JSON.parse(jsonCodexOnly);
    assert.equal(parsedA.providers.agyInPath, false);
    assert.equal(parsedA.providers.agyPath, null);
    assert.equal(parsedA.providers.codexInPath, true);
    assert.equal(parsedA.providers.codexPath, codexOnlyBin);

    // Case B: both agy and codex present (--ascii text)
    const asciiBoth = await captureDoctorRun(parseCliArgs(['--doctor', '--ascii']), {
      DSH_HOME: dshHome,
      PATH: bothDir,
      Path: undefined,
    });
    assert.ok(!/[^\x00-\x7f]/.test(asciiBoth), 'runDoctorFastPath --ascii must emit pure ASCII');
    assert.ok(asciiBoth.includes(`agy CLI: [ok] ${agyBothBin}`), `expected agy path in:\n${asciiBoth}`);
    assert.ok(asciiBoth.includes(`codex CLI: [ok] ${codexBothBin}`), `expected codex path in:\n${asciiBoth}`);

    // Case C: neither present (--json)
    const jsonNone = await captureDoctorRun(parseCliArgs(['--doctor', '--json']), {
      DSH_HOME: dshHome,
      PATH: emptyDir,
      Path: undefined,
    });
    const parsedC = JSON.parse(jsonNone);
    assert.equal(parsedC.providers.agyInPath, false);
    assert.equal(parsedC.providers.codexInPath, false);
    assert.equal(parsedC.providers.codexPath, null);
  });

  test('4. detectLocalCli and Launchpad render codex ready/unauthenticated/missing states cleanly in zh/en & 80x24/100x30', async () => {
    assert.equal(typeof dataMod.detectLocalCli, 'function', 'data.ts must export detectLocalCli');

    const codexReadyCfg = {
      mode: 'codex',
      openai: { providerId: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
      agy: { executablePath: '', model: '', effort: '' },
      codex: { executablePath: '/usr/local/bin/codex', model: 'gpt-5.4', effort: 'medium' },
      libraryRoot: '/tmp/study-lib',
      libraryPlaceConfirmed: true,
      reasoningEffort: 'medium',
      providers: [
        { id: 'agy', name: 'Antigravity CLI', ready: false, status: 'not-installed' },
        { id: 'codex', name: 'Codex CLI', ready: true, version: '0.2.0', executablePath: '/usr/local/bin/codex', models: [{ id: 'gpt-5.4' }] },
      ],
      effective: { ready: true, label: 'codex', reason: '', provider: 'codex', model: 'gpt-5.4' },
    };

    const detectedReady = dataMod.detectLocalCli(codexReadyCfg);
    assert.equal(detectedReady.provider, 'codex');
    assert.equal(detectedReady.state, 'ready');
    assert.equal(detectedReady.version, '0.2.0');

    // Render zh 100x30 and en 80x24 with codex ready: must NOT mislead with "agy not found"
    const zhReady = await renderLaunchpadFrame({ cols: 100, rows: 30, language: 'zh', desktopConfig: codexReadyCfg });
    assert.match(zhReady.text, /codex CLI 已就绪/);
    assert.doesNotMatch(zhReady.text, /未检测到 agy/);
    assert.match(zhReady.text, /配置模型 \(agy \/ codex \/ OpenAI\)/);

    const enReadyNarrow = await renderLaunchpadFrame({ cols: 80, rows: 24, language: 'en', desktopConfig: codexReadyCfg });
    assert.match(enReadyNarrow.text, /codex CLI ready/);
    assert.doesNotMatch(enReadyNarrow.text, /agy.*not found/i);
    assert.match(enReadyNarrow.text, /Configure model \(agy \/ codex \/ OpenAI\)/);
    assert.equal(CJK_RE.test(enReadyNarrow.text), false, `CJK leak in en Launchpad:\n${enReadyNarrow.text}`);
    for (const line of enReadyNarrow.lines) {
      assert.ok(line.length <= 80, `80x24 line overflow (${line.length} > 80): ${line}`);
    }

    // Codex installed but unauthenticated
    const codexUnauthCfg = {
      ...codexReadyCfg,
      providers: [
        { id: 'agy', name: 'Antigravity CLI', ready: false, status: 'not-installed' },
        { id: 'codex', name: 'Codex CLI', ready: false, unauthenticated: true, executablePath: '/usr/local/bin/codex' },
      ],
      effective: { ready: false, label: 'codex', reason: 'not signed in', provider: 'codex', model: '' },
    };
    const zhUnauth = await renderLaunchpadFrame({ cols: 80, rows: 24, language: 'zh', asciiMode: true, desktopConfig: codexUnauthCfg });
    assert.match(zhUnauth.text, /codex.*codex login/);
    const enUnauthAscii = await renderLaunchpadFrame({ cols: 80, rows: 24, language: 'en', asciiMode: true, desktopConfig: codexUnauthCfg });
    assert.match(enUnauthAscii.text, /codex.*codex login/);
    assert.ok(!/[^\x00-\x7f]/.test(enUnauthAscii.text), `en --ascii Launchpad must be pure ASCII:\n${enUnauthAscii.text}`);

    // Neither agy nor codex installed
    const neitherCfg = {
      ...codexReadyCfg,
      mode: 'openai',
      providers: [
        { id: 'agy', name: 'Antigravity CLI', ready: false, status: 'not-installed' },
        { id: 'codex', name: 'Codex CLI', ready: false, status: 'not-installed' },
      ],
      effective: { ready: false, label: 'OpenAI', reason: 'missing key', provider: 'openai', model: '' },
    };
    const prevDeepseek = process.env.DEEPSEEK_API_KEY;
    const prevOpenai = process.env.OPENAI_API_KEY;
    delete process.env.DEEPSEEK_API_KEY;
    delete process.env.OPENAI_API_KEY;
    try {
      const zhNone = await renderLaunchpadFrame({ cols: 80, rows: 24, language: 'zh', desktopConfig: neitherCfg });
      assert.match(zhNone.text, /agy \/ codex/);
      const enNone = await renderLaunchpadFrame({ cols: 80, rows: 24, language: 'en', desktopConfig: neitherCfg });
      assert.match(enNone.text, /agy \/ codex/);
      assert.equal(CJK_RE.test(enNone.text), false, `CJK leak in en missing-CLI Launchpad:\n${enNone.text}`);
      for (const line of enNone.lines) {
        assert.ok(line.length <= 80, `80x24 missing-CLI line overflow (${line.length} > 80): ${line}`);
      }
    } finally {
      if (prevDeepseek !== undefined) process.env.DEEPSEEK_API_KEY = prevDeepseek;
      if (prevOpenai !== undefined) process.env.OPENAI_API_KEY = prevOpenai;
    }
  });

  test('5. Subprocess studyhub-tui --doctor --json reports codexInPath & codexPath end-to-end', async () => {
    const dshHome = await makeTempDir('subproc-dsh');
    const codexDir = await makeTempDir('subproc-codex');
    const codexBin = await createFakeExecutable(codexDir, 'codex');

    const env = {
      ...process.env,
      DSH_HOME: dshHome,
      PATH: [codexDir, path.dirname(process.execPath)].join(path.delimiter),
    };
    delete env.Path;

    const { stdout, stderr } = await execFileAsync(process.execPath, [BIN_PATH, '--doctor', '--json'], {
      env,
      timeout: 15_000,
    });
    assert.equal(stderr.trim(), '');
    const parsed = JSON.parse(stdout);
    assert.equal(parsed.providers.codexInPath, true);
    assert.equal(parsed.providers.codexPath, codexBin);
  });
});

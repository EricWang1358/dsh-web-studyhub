// Behavioral & live-export anti-drift guard for Issue #2290:
// Aligns StudyHub TUI Settings/Models shortcuts, config-problem recovery [R],
// in-app ? HelpOverlay & guide, provider/preset inventory, and CLI flags/env docs.
// Run: node --test packages/studyhub-tui/tests/settings-models-docs-parity.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Box, render } from 'ink';
import React from 'react';
import { register } from 'tsx/esm/api';
import { createVirtualTty, disposeTerminalPool } from './helpers/virtual-tty.mjs';

const unregister = register();
const [
  { SettingsView },
  { SETTINGS_TABS, AGY_EFFORTS, CODEX_EFFORTS, OPENAI_EFFORTS },
  { HelpOverlay, featureShortcuts, buildInAppGuideLines },
  { TUI_OPENAI_PRESETS, KNOWN_PROVIDER_ENV_KEYS },
  { parseCliArgs, cliHelpText },
  { useTuiStore, DEFAULT_PREFERENCES },
  { useKeyDispatcherBridge },
  { ShellActionsContext },
] = await Promise.all([
  import('../src/views/settings/SettingsView.tsx'),
  import('../src/views/settings/types.ts'),
  import('../src/shell/HelpOverlay.tsx'),
  import('../src/host/presets.ts'),
  import('../src/cli-args.ts'),
  import('../src/state/store.ts'),
  import('../src/input/hooks.ts'),
  import('../src/shell/actions.ts'),
]);

after(() => {
  unregister();
  disposeTerminalPool();
});

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(__dirname, '..');

function readDoc(relPath) {
  return fs.readFileSync(path.join(PKG_ROOT, relPath), 'utf8');
}

function extractSection(doc, headingPrefix, nextPattern, docLabel) {
  const start = doc.indexOf(headingPrefix);
  assert.notEqual(start, -1, `Missing section "${headingPrefix}" in ${docLabel}`);
  const rest = doc.slice(start + headingPrefix.length);
  const nextIdx = rest.search(nextPattern);
  return nextIdx === -1 ? doc.slice(start) : doc.slice(start, start + headingPrefix.length + nextIdx);
}

function resetStoreState(overrides = {}) {
  useTuiStore.setState({
    page: 'settings',
    navContext: {},
    history: [],
    snapshot: { revision: 1, experimental: false, sample: { loaded: false } },
    binding: null,
    desktopConfig: null,
    loading: false,
    refreshing: false,
    lastError: null,
    toasts: [],
    footerHints: [],
    commandPaletteOpen: false,
    helpOpen: false,
    helpTab: 'shortcuts',
    coursePickerOpen: false,
    inboxOpen: false,
    notificationHistoryOpen: false,
    voicePackOpen: false,
    quitConfirmOpen: false,
    assistantOpen: false,
    assistantFocused: false,
    assistantFullscreen: false,
    showLaunchpad: false,
    inputCaptured: false,
    activeRunId: null,
    practiceStack: [],
    preferences: { ...DEFAULT_PREFERENCES, recentCommands: [...DEFAULT_PREFERENCES.recentCommands] },
    ...overrides,
  });
}

function TestHarness({ cols, rows, children }) {
  useKeyDispatcherBridge();
  return React.createElement(
    ShellActionsContext.Provider,
    { value: { refresh: async () => {} } },
    React.createElement(Box, { width: cols, height: rows }, children),
  );
}

function mountSettingsView(t, { cols = 90, rows = 24, language = 'en', asciiMode = true, config, binding = null, call }) {
  const tty = createVirtualTty(cols, rows);
  resetStoreState({
    desktopConfig: config,
    binding,
    preferences: { ...DEFAULT_PREFERENCES, recentCommands: [], language, asciiMode },
  });
  const host = {
    getLibraryRoot: () => '/tmp/fake-studyhub',
    getConfig: () => config,
    subscribeEvents: () => () => {},
    dispose: async () => {},
    call: async (action, args) => {
      if (action === 'desktop.config.get') return { ok: true, value: config };
      if (action === 'binding.get') return binding ? { ok: true, value: binding } : { ok: false };
      return call ? call(action, args) : { ok: true, value: {} };
    },
  };
  const instance = render(
    React.createElement(
      TestHarness,
      { cols, rows },
      React.createElement(SettingsView, { host, width: cols, height: rows, isActive: true }),
    ),
    { stdin: tty.stdin, stdout: tty.stdout, stderr: tty.stderr, interactive: true, exitOnCtrlC: false, patchConsole: false },
  );
  t.after(() => {
    instance.unmount();
    tty.dispose();
  });
  return tty;
}

const CLI_FLAG_SAMPLES = [
  { flag: '-h', argv: ['-h'] },
  { flag: '--help', argv: ['--help'] },
  { flag: '-v', argv: ['-v'] },
  { flag: '--version', argv: ['--version'] },
  { flag: '-r', argv: ['-r', '/tmp/lib'] },
  { flag: '--root', argv: ['--root', '/tmp/lib'] },
  { flag: '--library', argv: ['--library', '/tmp/lib'] },
  { flag: '-p', argv: ['-p', 'settings'] },
  { flag: '--page', argv: ['--page', 'settings'] },
  { flag: '--theme', argv: ['--theme', 'dsh-dark'] },
  { flag: '--lang', argv: ['--lang', 'zh'] },
  { flag: '--no-alt-screen', argv: ['--no-alt-screen'] },
  { flag: '--no-launchpad', argv: ['--no-launchpad'] },
  { flag: '--skip-probe', argv: ['--skip-probe'] },
  { flag: '--ascii', argv: ['--ascii'] },
  { flag: '--unicode', argv: ['--unicode'] },
  { flag: '--mouse', argv: ['--mouse'] },
  { flag: '--no-mouse', argv: ['--no-mouse'] },
  { flag: '--mouse-alt', argv: ['--mouse-alt=0'] },
  { flag: '--doctor', argv: ['--doctor'] },
  { flag: '--stats', argv: ['--stats'] },
  { flag: '--due', argv: ['--due'] },
  { flag: '--board', argv: ['--board'] },
  { flag: '--course', argv: ['--course', 'Math'] },
  { flag: '--export', argv: ['--export'] },
  { flag: '--search', argv: ['--search', 'fsrs'] },
  { flag: '--limit', argv: ['--limit', '15'] },
  { flag: '--json', argv: ['--json'] },
];

const RUNTIME_ENV_VARS = [
  'DSH_HOME',
  'STUDYHUB_LIBRARY',
  'STUDYHUB_TUI_ASCII',
  'STUDYHUB_TUI_MOUSE',
  'STUDYHUB_TUI_MOUSE_ALT',
  'OPENAI_BASE_URL',
  'OPENAI_API_BASE',
  'OPENAI_MODEL',
];

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasStandaloneFlag(text, flag) {
  return new RegExp(`(?<![A-Za-z0-9-])${escapeRegExp(flag)}(?![A-Za-z0-9-])`).test(text);
}

function presetDocToken(preset) {
  if (preset.id === 'siliconflow') return '硅基流动';
  if (preset.id === 'zhipu') return '智谱 GLM';
  if (preset.id === 'custom') return '自定义';
  return preset.nameEn;
}

/**
 * Pure parity checker shared between the live docs/exports guard and the [C59] defect-injection test.
 */
function assertSettingsModelsDocsParity({
  keybindingsDoc,
  guideDoc,
  readmeDoc,
  zhShortcuts,
  enShortcuts,
  zhGuide,
  enGuide,
  presets,
  settingsTabs,
  cliHelp,
}) {
  // 1) KEYBINDINGS.md Settings › Models (1) & Config Recovery R
  const kbSettings = extractSection(keybindingsDoc, '### `,` Settings', /\n## /, 'docs/KEYBINDINGS.md');
  assert.equal(
    /`m`\s+edit Codex model\s*·/.test(kbSettings),
    false,
    'KEYBINDINGS.md Settings must not falsely narrow `m` to Codex-only',
  );
  assert.ok(
    kbSettings.includes('OpenAiModelPicker') || kbSettings.includes('/models'),
    'KEYBINDINGS.md Settings Models (1) must document live OpenAI model picker (`m`)',
  );
  assert.ok(
    kbSettings.includes('`/`') && kbSettings.includes('`r`'),
    'KEYBINDINGS.md Settings Models (1) must document OpenAiModelPicker `/` filter and `r` retry keys',
  );
  assert.ok(
    /OpenAI[\s\S]*Reasoning Effort|OPENAI_EFFORTS/i.test(kbSettings),
    'KEYBINDINGS.md Settings Models (1) must document OpenAI Reasoning Effort cycling',
  );
  assert.ok(
    /`h`\s*\/\s*`←`[\s\S]*routes?|`←`\s*\/\s*`h`[\s\S]*routes?/i.test(kbSettings),
    'KEYBINDINGS.md Settings Models (1) must document `h`/`←` returning to routes list on OpenAI row 0',
  );
  assert.ok(
    /`R`/.test(kbSettings) && /desktop\.json|config|recover/i.test(kbSettings),
    'KEYBINDINGS.md Settings must document `R` corrupt desktop.json recovery shortcut',
  );

  // 2) HelpOverlay featureShortcuts (zh & en) + buildInAppGuideLines (zh & en)
  for (const [lang, sections] of [
    ['zh', zhShortcuts],
    ['en', enShortcuts],
  ]) {
    assert.equal(sections.length, 15, `HelpOverlay.featureShortcuts(${lang}) must preserve 15 sections`);
    const settingsSec = sections.find((s) => s.title.includes('Settings'));
    assert.ok(settingsSec, `HelpOverlay.featureShortcuts(${lang}) missing Settings section`);
    const keys = settingsSec.items.map((item) => item.key);
    assert.equal(new Set(keys).size, keys.length, `Duplicate key in Settings HelpOverlay (${lang})`);
    for (const item of settingsSec.items) {
      assert.match(item.key, /^[\x20-\x7e]+$/, `Non-ASCII key in Settings HelpOverlay (${lang}): ${item.key}`);
      assert.ok(item.key.length <= 9, `Settings HelpOverlay key "${item.key}" exceeds 9-char keyW budget (${lang})`);
    }
    for (const requiredKey of ['1: m', '1: e', '1: a/t/s', '1: Ctrl+S', 'R']) {
      assert.ok(
        keys.includes(requiredKey),
        `HelpOverlay Settings (${lang}) missing required Models/Recovery key "${requiredKey}"`,
      );
    }
    // Workspace `a` and `t` must be scoped (`2: a`, `2: t`) so Tab 1 users are not misled
    assert.equal(keys.includes('a'), false, `HelpOverlay Settings (${lang}) must scope Workspace key "a" as "2: a"`);
    assert.equal(keys.includes('t'), false, `HelpOverlay Settings (${lang}) must scope Workspace key "t" as "2: t"`);
    assert.ok(keys.includes('2: a') && keys.includes('2: t'), `HelpOverlay Settings (${lang}) missing scoped "2: a" / "2: t"`);
    if (lang === 'zh') {
      assert.ok(
        settingsSec.items.some((item) => item.label.includes('语义检索诊断/试搜/镜像源')),
        'HelpOverlay Settings (zh) must preserve "语义检索诊断/试搜/镜像源" label',
      );
    } else {
      assert.ok(
        settingsSec.items.some((item) => item.label.includes('Cycle retrieval provider')),
        'HelpOverlay Settings (en) must preserve "Cycle retrieval provider" label',
      );
    }
  }
  assert.ok(zhGuide.includes('codex'), 'HelpOverlay.buildInAppGuideLines(zh) must mention codex CLI');
  assert.ok(enGuide.includes('codex'), 'HelpOverlay.buildInAppGuideLines(en) must mention codex CLI');

  // 3) Provider & Preset inventory + Tab 3 label in GUIDE.md & README.md
  const guideModels = extractSection(guideDoc, '### 1.2 ', /\n### 1\.3 /, 'docs/GUIDE.md');
  assert.ok(guideModels.includes('codex'), 'GUIDE.md §1.2 must document codex CLI alongside agy CLI');
  assert.ok(guideModels.includes('auto'), 'GUIDE.md §1.2 must mention `auto` reasoning effort');
  assert.ok(guideModels.includes('`m`') || guideModels.includes('[m]'), 'GUIDE.md §1.2 must mention `m` live OpenAI model fetch');
  for (const preset of presets) {
    const token = presetDocToken(preset);
    assert.ok(
      guideModels.includes(token),
      `GUIDE.md §1.2 missing TUI_OPENAI_PRESETS entry "${preset.id}" (expected "${token}")`,
    );
  }
  for (const overrideEnv of ['OPENAI_BASE_URL', 'OPENAI_API_BASE', 'OPENAI_MODEL']) {
    assert.ok(guideModels.includes(overrideEnv), `GUIDE.md §1.2 missing OpenAI env override "${overrideEnv}"`);
  }

  const guideSettings = extractSection(guideDoc, '### 4.16 ', /\n---/, 'docs/GUIDE.md');
  const studyTab = settingsTabs.find((tab) => tab.id === 'study');
  assert.ok(studyTab, 'SETTINGS_TABS must include study tab');
  assert.ok(
    guideSettings.includes(studyTab.labelZh),
    `GUIDE.md §4.16 must use exact SETTINGS_TABS tab 3 label "${studyTab.labelZh}"`,
  );
  assert.equal(
    guideSettings.includes('学习与出题'),
    false,
    'GUIDE.md §4.16 must not use stale tab 3 label "学习与出题"',
  );
  assert.ok(
    guideSettings.includes('`R`') && guideSettings.includes('desktop.json'),
    'GUIDE.md §4.16 must document `R` corrupt desktop.json recovery',
  );
  assert.ok(
    readmeDoc.includes('codex'),
    'packages/studyhub-tui/README.md must document codex CLI alongside agy CLI',
  );

  // 4) CLI Launch Flags & Runtime Env Vars in GUIDE.md §7 & KEYBINDINGS.md §1
  const guideCli = extractSection(guideDoc, '## 7. ', /\n---/, 'docs/GUIDE.md');
  const kbGlobal = extractSection(keybindingsDoc, '## 1. ', /\n### Page Jump Shortcuts/, 'docs/KEYBINDINGS.md');

  for (const { flag, argv } of CLI_FLAG_SAMPLES) {
    const parsed = parseCliArgs(argv);
    assert.equal(parsed.error, undefined, `parseCliArgs(${JSON.stringify(argv)}) unexpectedly failed: ${parsed.error}`);
    assert.ok(hasStandaloneFlag(guideCli, flag), `GUIDE.md §7 missing live CLI flag "${flag}"`);
    assert.ok(hasStandaloneFlag(kbGlobal, flag), `KEYBINDINGS.md §1 missing live CLI flag "${flag}"`);
  }
  assert.ok(
    guideCli.includes('10') && guideCli.includes('20'),
    'GUIDE.md §7 must state `--limit` defaults (10 for --search, 20 for --due)',
  );
  assert.ok(
    kbGlobal.includes('10') && kbGlobal.includes('20'),
    'KEYBINDINGS.md §1 CLI Launch Flags must state `--limit` defaults (10 for --search, 20 for --due)',
  );
  for (const envVar of RUNTIME_ENV_VARS) {
    assert.ok(cliHelp.includes(envVar), `cliHelpText() expected to list runtime env var "${envVar}"`);
    assert.ok(guideCli.includes(envVar), `GUIDE.md §7 missing runtime env var "${envVar}" from cliHelpText()`);
  }
}

describe('Issue #2290: Settings/Models shortcuts, recovery [R], HelpOverlay & CLI flags parity', () => {
  test('1) Live Ink <SettingsView>: OpenAI [m] OpenAiModelPicker + row 3 OPENAI_EFFORTS + row 0 [h] back to routes', async (t) => {
    const calls = [];
    const tty = mountSettingsView(t, {
      cols: 67,
      rows: 20,
      language: 'en',
      asciiMode: true,
      config: {
        mode: 'openai',
        openai: { providerId: 'custom', baseUrl: 'https://model.example/v1', model: 'saved-model', hasKey: true, keyLast4: '1234' },
        reasoningEffort: '',
        providers: [],
      },
      call: async (action, args) => {
        calls.push({ action, args });
        if (action === 'desktop.openai.models') {
          return {
            ok: true,
            value: {
              models: [
                { id: 'saved-model', name: 'Saved' },
                { id: 'opencode-go-flash', name: 'Go Flash' },
              ],
            },
          };
        }
        return { ok: true, value: {} };
      },
    });

    await tty.waitFor(/Routes & Presets/);
    tty.send('\t');
    const detailScreen = await tty.waitFor(/\[m\] Fetch Models/);
    tty.assertHealthyScreen(detailScreen, 67, 20);

    // Row 0 -> press 'h' returns to routes list
    tty.send('h');
    await tty.waitFor(/Routes & Presets/);
    tty.send('\t');
    await tty.waitFor(/\[m\] Fetch Models/);

    // Plain 'm' opens OpenAiModelPicker via desktop.openai.models, '/' filters, Enter selects
    tty.send('m');
    await tty.waitFor(/2 models/);
    tty.send('/');
    await tty.waitFor(/Model ID or name/);
    for (const ch of 'flash') tty.send(ch);
    await tty.waitFor(/opencode-go-flash/);
    tty.send('\r');
    await tty.waitFor(/1 model/);
    tty.send('\r');
    await tty.waitFor(/Model ID\s+opencode-go-flash/);
    assert.deepEqual(
      calls.map(({ action, args }) => ({ action, baseUrl: args.openai?.baseUrl })),
      [{ action: 'desktop.openai.models', baseUrl: 'https://model.example/v1' }],
    );

    // Row 3 (Reasoning Effort) cycles OPENAI_EFFORTS via arrow/Enter
    assert.ok(OPENAI_EFFORTS.includes('') && OPENAI_EFFORTS.includes('low') && OPENAI_EFFORTS.includes('max'));
    tty.send('j');
    await tty.waitFor(/> Reasoning Effort/);
    tty.send('l');
    await tty.waitFor(/Reasoning Effort\s+low/);
    tty.send('\r');
    await tty.waitFor(/Reasoning Effort\s+medium/);
  });

  test('2) Live Ink <SettingsView>: codex CLI [e] cycles CODEX_EFFORTS, [m] edits model & [a] saves', async (t) => {
    const saved = [];
    const tty = mountSettingsView(t, {
      cols: 96,
      rows: 24,
      language: 'en',
      asciiMode: true,
      config: {
        mode: 'codex',
        codex: { executablePath: '/usr/local/bin/codex', model: '', effort: '' },
        providers: [
          {
            id: 'codex',
            name: 'Codex CLI',
            ready: true,
            executablePath: '/usr/local/bin/codex',
            version: '0.1.0',
            reason: 'ready',
            models: [],
          },
        ],
      },
      call: async (action, args) => {
        if (action === 'desktop.config.save') saved.push(args);
        return { ok: true, value: {} };
      },
    });

    await tty.waitFor(/codex CLI/);
    tty.send('\x1b[C');
    await tty.flush(40);

    assert.ok(AGY_EFFORTS.includes('') && AGY_EFFORTS.includes('max'));
    assert.ok(CODEX_EFFORTS.includes('') && CODEX_EFFORTS.includes('xhigh'));

    // 'e' cycles CODEX_EFFORTS from auto ('') -> 'low'
    tty.send('e');
    await tty.flush(40);
    // 'm' enters Codex model edit input
    tty.send('m');
    await tty.waitFor(/Model >/, { label: 'Codex Model > input' });
    tty.send('gpt-5-codex');
    await tty.waitFor(/Model > gpt-5-codex/, { label: 'Codex model typed' });
    tty.send('\r');
    await tty.waitFor((s) => !s.includes('Model >') && s.includes('gpt-5-codex'), { label: 'Codex model updated' });

    tty.send('a');
    await tty.waitFor(() => saved.length > 0, { label: 'Codex config saved' });
    assert.equal(saved[0].mode, 'codex');
    assert.equal(saved[0].codex?.model, 'gpt-5-codex');
    assert.equal(saved[0].codex?.effort, 'low');
  });

  test('3) Live Ink <SettingsView>: corrupt desktop.json enables [R] -> ConfirmDialog and cancels cleanly on [n]', async (t) => {
    let recoverCalls = 0;
    const problem = { code: 'config-corrupt', path: '/tmp/.dsh/study/desktop.json', reason: 'Unexpected token }' };
    const tty = mountSettingsView(t, {
      cols: 96,
      rows: 26,
      language: 'en',
      asciiMode: true,
      config: {
        mode: 'openai',
        openai: { providerId: '', baseUrl: '', model: '' },
        configPath: problem.path,
        configProblem: problem,
        providers: [],
      },
      binding: { root: '/tmp/fake-studyhub', configProblem: problem },
      call: async (action) => {
        if (action === 'desktop.config.recover') recoverCalls += 1;
        return { ok: true, value: {} };
      },
    });

    await tty.waitFor(/\[R\] Back up & reset config/);
    tty.send('R');
    const confirmScreen = await tty.waitFor(/Back Up & Reset \(y\)/);
    tty.assertHealthyScreen(confirmScreen, 96, 26);
    tty.send('n');
    await tty.waitFor((s) => !s.includes('Back Up & Reset (y)') && s.includes('[R] Back up & reset config'));
    assert.equal(recoverCalls, 0);
  });

  test('4) Live runtime exports stay synchronized with KEYBINDINGS.md, GUIDE.md, README.md & HelpOverlay', () => {
    assert.ok(TUI_OPENAI_PRESETS.length >= 9, `Expected >= 9 TUI_OPENAI_PRESETS, got ${TUI_OPENAI_PRESETS.length}`);
    assert.ok(KNOWN_PROVIDER_ENV_KEYS.length >= 10, `Expected >= 10 KNOWN_PROVIDER_ENV_KEYS, got ${KNOWN_PROVIDER_ENV_KEYS.length}`);

    assertSettingsModelsDocsParity({
      keybindingsDoc: readDoc('docs/KEYBINDINGS.md'),
      guideDoc: readDoc('docs/GUIDE.md'),
      readmeDoc: readDoc('README.md'),
      zhShortcuts: featureShortcuts('zh'),
      enShortcuts: featureShortcuts('en'),
      zhGuide: buildInAppGuideLines('zh', 100, false).join('\n'),
      enGuide: buildInAppGuideLines('en', 100, true).join('\n'),
      presets: TUI_OPENAI_PRESETS,
      settingsTabs: SETTINGS_TABS,
      cliHelp: cliHelpText('1.0.0'),
    });
  });

  test('5) Live Ink <HelpOverlay> renders Settings Models/Recovery keys cleanly at standard (104x30) and narrow (67x24) widths', async (t) => {
    for (const { cols, rows, lang, asciiMode, expectedLabel } of [
      { cols: 104, rows: 30, lang: 'zh', asciiMode: false, expectedLabel: '语义检索诊断/试搜/镜像源' },
      { cols: 67, rows: 24, lang: 'en', asciiMode: true, expectedLabel: 'Cycle retrieval provider' },
    ]) {
      const tty = createVirtualTty(cols, rows);
      resetStoreState({
        page: 'settings',
        helpOpen: true,
        helpTab: 'shortcuts',
        preferences: { ...DEFAULT_PREFERENCES, recentCommands: [], language: lang, asciiMode },
      });
      const inst = render(
        React.createElement(
          TestHarness,
          { cols, rows },
          React.createElement(HelpOverlay, { isActive: true, onClose: () => {} }),
        ),
        { stdin: tty.stdin, stdout: tty.stdout, stderr: tty.stderr, interactive: true, exitOnCtrlC: false, patchConsole: false },
      );
      t.after(() => {
        inst.unmount();
        tty.dispose();
      });

      await tty.waitFor((s) => s.includes('快捷键') || s.includes('Keyboard Shortcuts'));
      tty.send('G');
      if (cols < 74) {
        // Single-column layout places Pages (16 rows) and Palette (7 rows) after Settings at the bottom.
        await tty.waitFor((s) => s.includes('Review'));
        for (let step = 0; step < 6; step += 1) {
          if (tty.readScreen().includes(expectedLabel)) break;
          tty.send('\x15'); // Ctrl+U half-page scroll up
          await tty.flush(40);
        }
      }
      const settingsView = await tty.waitFor((s) => s.includes(expectedLabel), {
        label: `HelpOverlay Settings visible (${lang} ${cols}x${rows})`,
      });
      tty.assertHealthyScreen(settingsView, cols, rows, `HelpOverlay Settings ${lang} ${cols}x${rows}`);
      if (asciiMode) tty.assertAsciiPure(settingsView, `HelpOverlay ascii ${lang} ${cols}x${rows}`);
      let combined = settingsView;
      if (cols < 74 && !combined.includes('1: m')) {
        tty.send('\x15'); // one more Ctrl+U to see top of Settings section in 24-row viewport
        await tty.flush(40);
        const upperSettings = tty.readScreen();
        tty.assertHealthyScreen(upperSettings, cols, rows, `HelpOverlay Settings upper ${lang} ${cols}x${rows}`);
        if (asciiMode) tty.assertAsciiPure(upperSettings, `HelpOverlay ascii upper ${lang} ${cols}x${rows}`);
        combined = `${upperSettings}\n${settingsView}`;
      }
      assert.ok(combined.includes('1: m'), `HelpOverlay (${lang} ${cols}x${rows}) missing "1: m"`);
      assert.ok(combined.includes('1: e'), `HelpOverlay (${lang} ${cols}x${rows}) missing "1: e"`);
      assert.ok(combined.includes('1: a/t/s'), `HelpOverlay (${lang} ${cols}x${rows}) missing "1: a/t/s"`);
      assert.ok(combined.includes('1: Ctrl+S'), `HelpOverlay (${lang} ${cols}x${rows}) missing "1: Ctrl+S"`);
      assert.match(combined, /\bR\s+/, `HelpOverlay (${lang} ${cols}x${rows}) missing "R" config recovery`);
    }
  });

  test('6) [C59] Defect-injection: mutating any single doc/HelpOverlay parity invariant causes the guard to fail', () => {
    const baseline = {
      keybindingsDoc: readDoc('docs/KEYBINDINGS.md'),
      guideDoc: readDoc('docs/GUIDE.md'),
      readmeDoc: readDoc('README.md'),
      zhShortcuts: featureShortcuts('zh'),
      enShortcuts: featureShortcuts('en'),
      zhGuide: buildInAppGuideLines('zh', 100, false).join('\n'),
      enGuide: buildInAppGuideLines('en', 100, true).join('\n'),
      presets: TUI_OPENAI_PRESETS,
      settingsTabs: SETTINGS_TABS,
      cliHelp: cliHelpText('1.0.0'),
    };
    // Sanity: baseline must pass before injecting single-change defects
    assertSettingsModelsDocsParity(baseline);

    const mutations = [
      {
        name: 'drop OpenCode Go from GUIDE.md',
        mutate: (b) => ({ ...b, guideDoc: b.guideDoc.replaceAll('OpenCode Go', 'REMOVED_PRESET') }),
      },
      {
        name: 'revert Tab 3 label in GUIDE.md to stale 学习与出题',
        mutate: (b) => ({ ...b, guideDoc: b.guideDoc.replaceAll('复习与出题', '学习与出题') }),
      },
      {
        name: 'drop codex from README.md',
        mutate: (b) => ({ ...b, readmeDoc: b.readmeDoc.replaceAll(/codex/gi, 'REMOVED_CLI') }),
      },
      {
        name: 'drop codex from zh in-app guide',
        mutate: (b) => ({ ...b, zhGuide: b.zhGuide.replaceAll(/codex/gi, 'REMOVED_CLI') }),
      },
      {
        name: 'drop R recovery key from HelpOverlay en Settings',
        mutate: (b) => ({
          ...b,
          enShortcuts: b.enShortcuts.map((sec) =>
            sec.title.includes('Settings') ? { ...sec, items: sec.items.filter((i) => i.key !== 'R') } : sec,
          ),
        }),
      },
      {
        name: 'drop -r flag from GUIDE.md CLI section',
        mutate: (b) => ({ ...b, guideDoc: b.guideDoc.replaceAll('`-r`', '`-X`').replaceAll('-r,', '-X,') }),
      },
      {
        name: 'drop OpenAiModelPicker from KEYBINDINGS.md Settings',
        mutate: (b) => ({
          ...b,
          keybindingsDoc: b.keybindingsDoc.replaceAll('OpenAiModelPicker', 'REMOVED').replaceAll('/models', 'REMOVED'),
        }),
      },
    ];

    for (const { name, mutate } of mutations) {
      assert.throws(
        () => assertSettingsModelsDocsParity(mutate(baseline)),
        assert.AssertionError,
        `Expected parity guard to fail when defect is injected: ${name}`,
      );
    }
  });
});

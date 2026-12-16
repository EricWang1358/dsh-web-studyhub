// Fail-first runtime-to-docs drift guard for StudyHub TUI `HelpOverlay.tsx` & `README.md` (#2345).
// Extracts ground-truth key bindings, CommandPalette slash commands, and CLI flags/env vars
// directly from runtime TypeScript/TSX sources and asserts exact single-row / single-section parity.
// Run: node --test packages/studyhub-tui/tests/tui-help-readme-drift.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { register } from 'tsx/esm/api';

const unregisterTsx = register();
after(() => {
  unregisterTsx?.();
});

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(__dirname, '..');
const SRC_ROOT = path.join(PKG_ROOT, 'src');
const TUI_README_DOC = fs.readFileSync(path.join(PKG_ROOT, 'README.md'), 'utf8');

const [helpOverlayMod, paletteMod, cliArgsMod, storeMod] = await Promise.all([
  import('../src/shell/HelpOverlay.tsx'),
  import('../src/shell/CommandPalette.tsx'),
  import('../src/cli-args.ts'),
  import('../src/state/store.ts'),
]);

const { buildInAppGuideLines, featureShortcuts, globalShortcuts } = helpOverlayMod;
const { buildPaletteItems } = paletteMod;
const { parseCliArgs } = cliArgsMod;
const { useTuiStore } = storeMod;

const HAN_CHAR_RE = /\p{Script=Han}/u;

function parseAst(relPath) {
  const fullPath = path.join(SRC_ROOT, relPath);
  const kind = fullPath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return ts.createSourceFile(fullPath, fs.readFileSync(fullPath, 'utf8'), ts.ScriptTarget.Latest, true, kind);
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasStandaloneToken(text, token) {
  return new RegExp(`(?<![A-Za-z0-9_-])${escapeRegExp(token)}(?![A-Za-z0-9_-])`).test(text);
}

function extractH2Section(doc, headingPrefix, docLabel) {
  const start = doc.indexOf(headingPrefix);
  assert.notEqual(start, -1, `Missing section "${headingPrefix}" in ${docLabel}`);
  const rest = doc.slice(start + headingPrefix.length);
  const nextHeading = rest.search(/\n## /);
  return nextHeading === -1 ? doc.slice(start) : doc.slice(start, start + headingPrefix.length + nextHeading);
}

function parseMarkdownTableRows(sectionText) {
  const rows = [];
  for (const rawLine of sectionText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('|') || !line.endsWith('|')) continue;
    const cells = line
      .slice(1, -1)
      .split('|')
      .map((cell) => cell.trim());
    if (cells.every((cell) => /^:?-{3,}:?$/.test(cell))) continue;
    rows.push(cells);
  }
  return rows.slice(1);
}

/** Extract `input === '<k>'` and `key.ctrl && input === 's'` checks from `useKeyScope` callbacks in a TSX file. */
function extractKeyScopeBindingsFromAst(relPath) {
  const sf = parseAst(relPath);
  const plainInputs = new Set();
  const ctrlInputs = new Set();

  function walkExpr(expr) {
    let hasCtrl = false;
    const inputs = [];
    function scan(n, negated = false) {
      if (
        ts.isPrefixUnaryExpression(n) &&
        n.operator === ts.SyntaxKind.ExclamationToken
      ) {
        scan(n.operand, true);
        return;
      }
      if (
        !negated &&
        ts.isPropertyAccessExpression(n) &&
        ts.isIdentifier(n.expression) &&
        n.expression.text === 'key' &&
        n.name.text === 'ctrl'
      ) {
        hasCtrl = true;
      }
      if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken) {
        if (ts.isIdentifier(n.left) && n.left.text === 'input' && ts.isStringLiteral(n.right)) {
          inputs.push(n.right.text);
        } else if (ts.isIdentifier(n.right) && n.right.text === 'input' && ts.isStringLiteral(n.left)) {
          inputs.push(n.left.text);
        }
      }
      ts.forEachChild(n, (child) => scan(child, false));
    }
    scan(expr);
    return { hasCtrl, inputs };
  }

  function visitScopeBody(node) {
    if (ts.isIfStatement(node)) {
      const { hasCtrl, inputs } = walkExpr(node.expression);
      for (const k of inputs) {
        if (hasCtrl) ctrlInputs.add(k);
        else plainInputs.add(k);
      }
    }
    ts.forEachChild(node, visitScopeBody);
  }

  function visit(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'useKeyScope' && node.arguments[0]) {
      const arg = node.arguments[0];
      if (ts.isObjectLiteralExpression(arg)) {
        for (const prop of arg.properties) {
          if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name) && prop.name.text === 'onKey') {
            visitScopeBody(prop.initializer);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sf);
  return { plainInputs, ctrlInputs };
}

/** Extract all `--<flag>` tokens checked in `parseCliArgs()` and `STUDYHUB_*` / `DSH_HOME` env vars in `cli-args.ts`. */
function extractCliSurfaceFromAst() {
  const sf = parseAst('cli-args.ts');
  let parseFn = null;
  const envVars = new Set();

  function findEnvAndParse(node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === 'parseCliArgs') {
      parseFn = node;
    }
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'env') {
      const name = node.name.text;
      if (name === 'DSH_HOME' || name.startsWith('STUDYHUB_')) envVars.add(name);
    }
    ts.forEachChild(node, findEnvAndParse);
  }
  findEnvAndParse(sf);
  assert.ok(parseFn, 'Expected parseCliArgs() in src/cli-args.ts');

  const helpText = cliArgsMod.cliHelpText('1.0.0');
  const envMatches = helpText.match(/\b(?:DSH_HOME|STUDYHUB_[A-Z0-9_]+)\b/g) ?? [];
  for (const name of envMatches) envVars.add(name);

  const flags = new Set();
  function walkFlags(node) {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken) {
      const checkPair = (idNode, litNode) => {
        if (
          ts.isIdentifier(idNode) &&
          (idNode.text === 'token' || idNode.text === 'flag') &&
          ts.isStringLiteral(litNode) &&
          litNode.text.startsWith('--')
        ) {
          flags.add(litNode.text);
        }
      };
      checkPair(node.left, node.right);
      checkPair(node.right, node.left);
    }
    ts.forEachChild(node, walkFlags);
  }
  walkFlags(parseFn);

  return { flags: [...flags].sort(), envVars: [...envVars].sort() };
}

/** Expand a HelpOverlay key spec such as `1 / 2 / 3` or `c / t / k` into individual key tokens. */
function expandShortcutKeyTokens(rawKey) {
  return rawKey
    .split(/\s*\/\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/** Collect live `/` commands from CommandPalette.tsx. */
function getLivePaletteSlashCommands() {
  const noopAsync = async () => {};
  const noop = () => {};
  const items = buildPaletteItems(useTuiStore.getState(), {
    refresh: noopAsync,
    loadSample: noopAsync,
    importSource: noop,
    openModelSettings: noop,
    setCourse: noopAsync,
    createCourse: noopAsync,
    quit: noop,
  });
  return new Set(items.filter((it) => it.id.startsWith('cmd:') && it.label.startsWith('/')).map((it) => it.label));
}

const EXPECTED_GUIDE_SLASH_COMMANDS = [
  '/due',
  '/guide',
  '/theme',
  '/lang',
  '/ascii',
  '/math',
  '/density',
  '/proactive',
  '/terminal',
  '/pin',
  '/model',
  '/recover',
  '/help',
  '/quit',
];

const EXPECTED_GUIDE_CLI_FLAGS = [
  '--doctor',
  '--stats',
  '--due',
  '--board',
  '--search',
  '--export',
  '--course',
  '--limit',
  '--json',
  '--ascii',
];

const EXPECTED_EXAM_SETUP_KEYS = ['1', '2', '3', 'c', 't', 'k', 'R', 'x'];
const EXPECTED_EXAM_RUNNER_PLAIN_KEYS = ['s', 'H', 'f'];
const EXPECTED_WORKSPACE_KEYS = ['x', 'f', 'u', 'U', 'i', 'a', 'A', 'v', 't', 'L'];
const EXPECTED_LIBRARY_KEYS = ['[', ']', 'x'];

function assertHelpOverlayParity({ zhShortcuts, enShortcuts, zhGlobals, enGlobals, zhGuide, enGuide }) {
  // 1. Bilingual structural parity & zero Han characters in EN output
  assert.equal(zhShortcuts.length, 15, 'HelpOverlay featureShortcuts(zh) must keep 15 sections');
  assert.equal(enShortcuts.length, 15, 'HelpOverlay featureShortcuts(en) must keep 15 sections');

  for (const [label, list] of [
    ['globalShortcuts(en)', enGlobals],
    ['featureShortcuts(en)', enShortcuts.flatMap((s) => [s.title, ...s.items.flatMap((i) => [i.key, i.label])])],
  ]) {
    const joined = Array.isArray(list) ? list.map((x) => (typeof x === 'string' ? x : `${x.key} ${x.label}`)).join('\n') : '';
    assert.equal(HAN_CHAR_RE.test(joined), false, `${label} must not contain any Han characters`);
  }
  assert.equal(HAN_CHAR_RE.test(enGuide.join('\n')), false, 'buildInAppGuideLines(en) must not contain any Han characters');
  assert.ok(zhGlobals.length > 0 && enGlobals.length > 0);

  // 2. Mock Exam (5) & Dashboard (6) featureShortcuts parity in both languages
  for (const [lang, sections] of [
    ['zh', zhShortcuts],
    ['en', enShortcuts],
  ]) {
    for (const sec of sections) {
      const rawKeys = sec.items.map((item) => item.key);
      assert.equal(new Set(rawKeys).size, rawKeys.length, `${lang} section "${sec.title}" has duplicate key strings`);
    }

    const examSec = sections.find((s) => s.title === 'Mock Exam' || s.title.includes('模拟考'));
    assert.ok(examSec, `HelpOverlay featureShortcuts(${lang}) missing Mock Exam section`);
    for (const item of examSec.items) {
      assert.ok(item.key.length <= 12, `HelpOverlay Mock Exam key "${item.key}" exceeds 12-char keyW budget (${lang})`);
    }
    const examTokens = new Set(examSec.items.flatMap((item) => expandShortcutKeyTokens(item.key)));
    for (const k of [...EXPECTED_EXAM_SETUP_KEYS, ...EXPECTED_EXAM_RUNNER_PLAIN_KEYS, 'Ctrl+S']) {
      assert.ok(
        examTokens.has(k),
        `HelpOverlay Mock Exam (${lang}) missing runtime shortcut "${k}" (found: ${[...examTokens].join(', ')})`,
      );
    }

    const dashSec = sections.find((s) => s.title.includes('Dashboard'));
    assert.ok(dashSec, `HelpOverlay featureShortcuts(${lang}) missing Dashboard section`);
    const dashTokens = new Set(dashSec.items.flatMap((item) => expandShortcutKeyTokens(item.key)));
    assert.ok(
      dashTokens.has('w'),
      `HelpOverlay Dashboard (${lang}) missing runtime shortcut "w" (found: ${[...dashTokens].join(', ')})`,
    );
  }

  // 3. In-app Guide section 4 (EN & ZH) slash commands & CLI fast-path flags
  for (const [lang, lines, headingPrefix, cmdPrefix, cliPrefix] of [
    ['en', enGuide, '4. Command Palette', 'Ctrl+K prefixes:', 'CLI fast paths'],
    ['zh', zhGuide, '四、命令面板', 'Ctrl+K 前缀：', '无头 CLI：'],
  ]) {
    const startIdx = lines.findIndex((line) => line.startsWith(headingPrefix));
    assert.notEqual(startIdx, -1, `buildInAppGuideLines(${lang}) missing section "${headingPrefix}"`);
    const secText = lines.slice(startIdx).join('\n');
    const secCompact = secText.replace(/\n\s*/g, ' ');

    assert.ok(secCompact.includes(cmdPrefix), `buildInAppGuideLines(${lang}) missing "${cmdPrefix}"`);
    const cliIdx = secCompact.indexOf(cliPrefix);
    assert.notEqual(cliIdx, -1, `buildInAppGuideLines(${lang}) missing "${cliPrefix}"`);
    const cmdOnly = secCompact.slice(secCompact.indexOf(cmdPrefix), cliIdx);
    const cliOnly = secCompact.slice(cliIdx);

    for (const cmd of EXPECTED_GUIDE_SLASH_COMMANDS) {
      assert.ok(
        new RegExp(`(?:^|[\\s,(（/])${escapeRegExp(cmd)}(?=$|[\\s,)）、/])`).test(cmdOnly),
        `buildInAppGuideLines(${lang}) Command Palette bullet missing "${cmd}"`,
      );
    }
    for (const flag of EXPECTED_GUIDE_CLI_FLAGS) {
      assert.ok(
        hasStandaloneToken(cliOnly, flag),
        `buildInAppGuideLines(${lang}) CLI fast-path bullet missing "${flag}"`,
      );
    }
  }
}

function assertReadmeParity(readmeDoc) {
  // 1. ## 快速开始 CLI flags & runtime env vars
  const quickStart = extractH2Section(readmeDoc, '## 快速开始', 'packages/studyhub-tui/README.md');
  const { flags: astFlags, envVars: astEnvVars } = extractCliSurfaceFromAst();

  for (const flag of astFlags) {
    if (flag === '--help' || flag === '--version') continue;
    assert.ok(
      hasStandaloneToken(quickStart, flag),
      `packages/studyhub-tui/README.md ## 快速开始 missing live CLI flag "${flag}"`,
    );
  }
  assert.ok(hasStandaloneToken(quickStart, '-p'), 'packages/studyhub-tui/README.md ## 快速开始 missing short flag "-p"');
  assert.ok(quickStart.includes('--mouse-alt=0'), 'packages/studyhub-tui/README.md ## 快速开始 missing "--mouse-alt=0"');

  for (const envVar of astEnvVars) {
    assert.ok(
      hasStandaloneToken(quickStart, envVar),
      `packages/studyhub-tui/README.md ## 快速开始 missing runtime env var "${envVar}"`,
    );
  }

  // 2. ## 常用快捷键 single-row assertions
  const shortcutsSection = extractH2Section(readmeDoc, '## 常用快捷键', 'packages/studyhub-tui/README.md');
  const rows = parseMarkdownTableRows(shortcutsSection);

  // Settings (`,`) row must include all WorkspaceTab (`2:`) shortcuts
  const settingsRow = rows.find(([scope]) => /^设置\s*\(`?`?,`?`?\)/.test(scope) || scope === '设置 (`,`)');
  assert.ok(settingsRow, 'README.md ## 常用快捷键 missing Settings (`,`) row');
  const settingsKeyCell = settingsRow[1];
  const twoGroupMatch = settingsKeyCell.match(/`2:\s*([^`]+)`/);
  assert.ok(twoGroupMatch, `README.md Settings row missing \`2: ...\` group (got: ${settingsKeyCell})`);
  const twoKeys = new Set(twoGroupMatch[1].split('/').map((s) => s.trim()).filter(Boolean));
  for (const wsKey of EXPECTED_WORKSPACE_KEYS) {
    assert.ok(
      twoKeys.has(wsKey),
      `README.md Settings row \`2:\` group missing WorkspaceTab shortcut "${wsKey}" (found: ${[...twoKeys].join('/')})`,
    );
  }

  // Library (`1`) row must include `[ / ]` deck reorder override and `x` deck export
  const libraryRow = rows.find(([scope]) => scope === '学习库 (`1`)');
  assert.ok(libraryRow, 'README.md ## 常用快捷键 missing 学习库 (`1`) row');
  assert.ok(
    libraryRow[1].includes('[') && libraryRow[1].includes(']'),
    `README.md 学习库 row key cell must document [ / ] deck reorder (got: ${libraryRow[1]})`,
  );
  assert.ok(
    /(?:^|[\s/`])x(?=$|[\s/`])/.test(libraryRow[1]),
    `README.md 学习库 row key cell must document "x" deck export (got: ${libraryRow[1]})`,
  );
  assert.ok(
    libraryRow[2].includes('题组顺序') || libraryRow[2].includes('排序'),
    `README.md 学习库 row action cell must explain [ / ] deck reorder (got: ${libraryRow[2]})`,
  );
  assert.ok(
    libraryRow[2].includes('导出'),
    `README.md 学习库 row action cell must explain x deck export (got: ${libraryRow[2]})`,
  );

  // Global `[` / `]` row must mention Library (`1`) override
  const globalMoveRow = rows.find(([scope, keys]) => scope === '全局' && keys.includes('`[`') && keys.includes('`]`'));
  assert.ok(globalMoveRow, 'README.md ## 常用快捷键 missing 全局 [ / ] row');
  assert.ok(
    globalMoveRow[2].includes('学习库') && globalMoveRow[2].includes('`1`'),
    `README.md 全局 [ / ] row must note Library (1) deck-reorder override (got: ${globalMoveRow[2]})`,
  );
}

describe('TUI HelpOverlay & README.md Runtime Drift Guard (#2345)', () => {
  test('1. Ground-truth AST & live exports verify all audited runtime shortcuts, commands & CLI flags exist', () => {
    const examSetup = extractKeyScopeBindingsFromAst('views/exam/ExamSetup.tsx');
    for (const k of EXPECTED_EXAM_SETUP_KEYS) {
      assert.ok(examSetup.plainInputs.has(k), `Expected ExamSetup.tsx to handle "${k}"`);
    }

    const examRunner = extractKeyScopeBindingsFromAst('views/exam/ExamRunner.tsx');
    assert.ok(examRunner.ctrlInputs.has('s'), 'Expected ExamRunner.tsx to handle Ctrl+S');
    for (const k of EXPECTED_EXAM_RUNNER_PLAIN_KEYS) {
      assert.ok(examRunner.plainInputs.has(k), `Expected ExamRunner.tsx to handle "${k}"`);
    }

    const dashboard = extractKeyScopeBindingsFromAst('views/dashboard/DashboardView.tsx');
    assert.ok(dashboard.plainInputs.has('w'), 'Expected DashboardView.tsx to handle "w"');

    const workspace = extractKeyScopeBindingsFromAst('views/settings/WorkspaceTab.tsx');
    for (const k of EXPECTED_WORKSPACE_KEYS) {
      assert.ok(workspace.plainInputs.has(k), `Expected WorkspaceTab.tsx to handle "${k}"`);
    }

    const library = extractKeyScopeBindingsFromAst('views/library/LibraryView.tsx');
    for (const k of EXPECTED_LIBRARY_KEYS) {
      assert.ok(library.plainInputs.has(k), `Expected LibraryView.tsx to handle "${k}"`);
    }

    const liveSlashCmds = getLivePaletteSlashCommands();
    for (const cmd of EXPECTED_GUIDE_SLASH_COMMANDS) {
      assert.ok(liveSlashCmds.has(cmd), `Expected CommandPalette.tsx to register "${cmd}"`);
    }

    const { flags, envVars } = extractCliSurfaceFromAst();
    for (const flag of EXPECTED_GUIDE_CLI_FLAGS) {
      assert.ok(flags.includes(flag), `Expected cli-args.ts parseCliArgs() to support "${flag}"`);
    }
    const parsedCheck = parseCliArgs(['--page', 'exam', '--no-alt-screen', '--no-launchpad', '--skip-probe', '--unicode', '--mouse-alt=0']);
    assert.equal(parsedCheck.error, undefined);
    for (const envKey of ['DSH_HOME', 'STUDYHUB_LIBRARY', 'STUDYHUB_TUI_ASCII', 'STUDYHUB_TUI_MOUSE', 'STUDYHUB_TUI_MOUSE_ALT']) {
      assert.ok(envVars.includes(envKey), `Expected cli-args.ts to read env var "${envKey}"`);
    }
  });

  test('2. HelpOverlay.tsx featureShortcuts & buildInAppGuideLines (EN/ZH) match runtime without EN Han leakage', () => {
    const zhGlobals = globalShortcuts('zh', true);
    const enGlobals = globalShortcuts('en', true);
    for (const hints of [zhGlobals, enGlobals]) {
      assert.ok(hints.some(hint => hint.key === 'Bksp'), 'ASCII help spells out Backspace in both languages');
    }
    assertHelpOverlayParity({
      zhShortcuts: featureShortcuts('zh'),
      enShortcuts: featureShortcuts('en'),
      zhGlobals,
      enGlobals,
      zhGuide: buildInAppGuideLines('zh', 100, false),
      enGuide: buildInAppGuideLines('en', 100, true),
    });
  });

  test('3. packages/studyhub-tui/README.md matches CLI flags, env vars, Settings 2: keys & Library overrides', () => {
    const quickStart = extractH2Section(TUI_README_DOC, '## 快速开始', 'README.md');
    assert.ok(hasStandaloneToken(quickStart, '-r'), 'Quick Start documents the short library flag');
    assert.equal(parseCliArgs(['-r', 'my library']).libraryRoot, 'my library');
    assertReadmeParity(TUI_README_DOC);
  });

  test('4. [C59] Defect-injection: dropping any single key, command, or flag fails HelpOverlay & README guards', () => {
    const baselineHelp = {
      zhShortcuts: featureShortcuts('zh'),
      enShortcuts: featureShortcuts('en'),
      zhGlobals: globalShortcuts('zh', true),
      enGlobals: globalShortcuts('en', true),
      zhGuide: buildInAppGuideLines('zh', 100, false),
      enGuide: buildInAppGuideLines('en', 100, true),
    };

    const helpMutants = [
      {
        name: 'drop f from Mock Exam en',
        mutate: (b) => ({
          ...b,
          enShortcuts: b.enShortcuts.map((s) =>
            s.title === 'Mock Exam' ? { ...s, items: s.items.filter((i) => !expandShortcutKeyTokens(i.key).includes('f')) } : s,
          ),
        }),
      },
      {
        name: 'drop w from Dashboard zh',
        mutate: (b) => ({
          ...b,
          zhShortcuts: b.zhShortcuts.map((s) =>
            s.title.includes('Dashboard') ? { ...s, items: s.items.filter((i) => !expandShortcutKeyTokens(i.key).includes('w')) } : s,
          ),
        }),
      },
      {
        name: 'drop /density from enGuide',
        mutate: (b) => ({ ...b, enGuide: b.enGuide.map((line) => line.replaceAll('/density', '/removed')) }),
      },
      {
        name: 'drop --course from zhGuide',
        mutate: (b) => ({ ...b, zhGuide: b.zhGuide.map((line) => line.replaceAll('--course', '--removed')) }),
      },
      {
        name: 'leak Han char into enGuide',
        mutate: (b) => ({ ...b, enGuide: [...b.enGuide, 'Leak 汉字'] }),
      },
    ];

    assertHelpOverlayParity(baselineHelp);
    assertReadmeParity(TUI_README_DOC);

    for (const m of helpMutants) {
      assert.throws(() => assertHelpOverlayParity(m.mutate(baselineHelp)), /AssertionError/, `HelpOverlay mutant "${m.name}" must fail`);
    }

    const readmeMutants = [
      {
        name: 'drop 2: v from README Settings row',
        mutate: (doc) => doc.replace(/(`2:\s*[^`]*?)\bv\/?([^`]*`)/, '$1$2'),
      },
      {
        name: 'drop --skip-probe from README Quick Start',
        mutate: (doc) => doc.replaceAll('--skip-probe', '--skip-removed'),
      },
      {
        name: 'drop DSH_HOME from README Quick Start',
        mutate: (doc) => doc.replaceAll('DSH_HOME', 'REMOVED_HOME'),
      },
      {
        name: 'drop x from README Library row',
        mutate: (doc) => doc.replace(/(\| 学习库 \(`1`\) \|[^\n]*?)\/\s*`?x`?/, '$1'),
      },
    ];

    for (const m of readmeMutants) {
      assert.throws(() => assertReadmeParity(m.mutate(TUI_README_DOC)), /AssertionError/, `README mutant "${m.name}" must fail`);
    }
  });
});

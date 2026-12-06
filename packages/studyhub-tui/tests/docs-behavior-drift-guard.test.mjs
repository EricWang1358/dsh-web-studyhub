// Automated behavioral + AST drift-prevention guard between StudyHub TUI docs
// (`docs/ARCHITECTURE.md`, `docs/KEYBINDINGS.md`, `docs/GUIDE.md`, `README.md`, `HelpOverlay.tsx`, `cliHelpText()`)
// and actual input/routing behavior (`src/input/*`, `src/shell/*`, `src/views/*`).
// Run: node --test tests/docs-behavior-drift-guard.test.mjs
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

const ARCHITECTURE_DOC = fs.readFileSync(path.join(PKG_ROOT, 'docs/ARCHITECTURE.md'), 'utf8');
const KEYBINDINGS_DOC = fs.readFileSync(path.join(PKG_ROOT, 'docs/KEYBINDINGS.md'), 'utf8');
const GUIDE_DOC = fs.readFileSync(path.join(PKG_ROOT, 'docs/GUIDE.md'), 'utf8');
const ASSISTANT_UX_DOC = fs.readFileSync(path.join(PKG_ROOT, 'docs/ASSISTANT-UX.md'), 'utf8');
const TUI_README_DOC = fs.readFileSync(path.join(PKG_ROOT, 'README.md'), 'utf8');

const [
  paletteMod,
  reviewKeyMod,
  appShellMod,
  helpOverlayMod,
  cliArgsMod,
  presetsMod,
  contractsMod,
  dispatcherMod,
  globalRouterMod,
] = await Promise.all([
  import('../src/shell/CommandPalette.tsx'),
  import('../src/views/review/review-key-handler.ts'),
  import('../src/shell/AppShell.tsx'),
  import('../src/shell/HelpOverlay.tsx'),
  import('../src/cli-args.ts'),
  import('../src/host/presets.ts'),
  import('../src/types/contracts.ts'),
  import('../src/input/dispatcher.ts'),
  import('../src/input/global-router.ts'),
]);

const { buildNaturalLanguagePaletteItem } = paletteMod;
const { handleReviewCardKey } = reviewKeyMod;
const { shellLayout } = appShellMod;
const { buildInAppGuideLines, featureShortcuts } = helpOverlayMod;
const { buildDoctorReport, cliHelpText } = cliArgsMod;
const { TUI_OPENAI_PRESETS } = presetsMod;
const { PAGE_REGISTRY } = contractsMod;
const { KEY_LAYER_GLOBAL } = dispatcherMod;
const { GLOBAL_SINGLE_KEY_ROUTES, SHELL_KEY_ROUTER } = globalRouterMod;

const EMPTY_KEY = {
  upArrow: false,
  downArrow: false,
  leftArrow: false,
  rightArrow: false,
  pageDown: false,
  pageUp: false,
  home: false,
  end: false,
  return: false,
  escape: false,
  ctrl: false,
  shift: false,
  tab: false,
  backspace: false,
  delete: false,
  meta: false,
};

function parseAst(relPath) {
  const fullPath = path.join(SRC_ROOT, relPath);
  const kind = fullPath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return ts.createSourceFile(fullPath, fs.readFileSync(fullPath, 'utf8'), ts.ScriptTarget.Latest, true, kind);
}

function extractH3Section(doc, headingPrefix, docLabel) {
  const start = doc.indexOf(headingPrefix);
  assert.notEqual(start, -1, `Missing section "${headingPrefix}" in ${docLabel}`);
  const rest = doc.slice(start + headingPrefix.length);
  const nextHeading = rest.search(/\n### /);
  return nextHeading === -1 ? doc.slice(start) : doc.slice(start, start + headingPrefix.length + nextHeading);
}

function makeReviewCardCtx(overrides = {}) {
  const calls = [];
  const noop = () => {};
  const asyncNoop = async () => {};
  const ctx = {
    run: { id: 'run-1', mode: 'review', card: { id: 'c1', kind: 'open' }, index: 0, total: 3 },
    busy: false,
    lang: 'zh',
    mathUnicode: true,
    kind: 'open',
    isRubricEligibleKind: true,
    needsRating: false,
    canSelfReport: false,
    feedback: null,
    canAdjustGrade: false,
    canAckCorrection: false,
    canCoachNudge: false,
    citation: null,
    options: [],
    cursorOpt: 0,
    selectedIds: [],
    stuckNudgeVisible: false,
    setStuckNudgeVisible: noop,
    bumpStuckActivity: noop,
    setSkipUnmountPush: noop,
    loadInitialRun: asyncNoop,
    goBack: () => calls.push('goBack'),
    navigate: noop,
    notify: noop,
    setPreferences: noop,
    setAiDrawerOpen: noop,
    setRetellModalOpen: noop,
    setGradeAdjustModalOpen: noop,
    setNudgeModalOpen: noop,
    setSimilarModalOpen: noop,
    setCardToolsModalOpen: noop,
    setQueueModalOpen: noop,
    setAnswerCardModalOpen: noop,
    setFlagReason: noop,
    setFlagModalOpen: noop,
    setConfirmEndOpen: noop,
    setOpenEditing: (v) => calls.push(`setOpenEditing:${v}`),
    setClozeEditing: (v) => calls.push(`setClozeEditing:${v}`),
    setCursorOpt: noop,
    setSelectedIds: noop,
    openQuestionTutor: () => calls.push('openQuestionTutor'),
    openGuidedStudy: () => calls.push('openGuidedStudy'),
    pushCurrentToPracticeStack: noop,
    handleToggleFocus: asyncNoop,
    handleRubricGrade: asyncNoop,
    handleAckCorrection: asyncNoop,
    handleToggleTranslate: asyncNoop,
    handleRedoCard: asyncNoop,
    handleUndo: noop,
    handleSkip: noop,
    handleMove: noop,
    handleFsrsGrade: noop,
    handleSelfReport: () => calls.push('handleSelfReport'),
    handleReveal: () => calls.push('handleReveal'),
    handleSubmitChoice: noop,
    ...overrides,
  };
  return { ctx, calls };
}

describe('Docs vs Behavior Drift-Prevention Guard', () => {
  test('1. CommandPalette buildNaturalLanguagePaletteItem suppresses all 5 scoped prefixes (including ?)', () => {
    const nlCtx = { snapshot: null, lang: 'zh', asciiMode: true, cardId: null, deckId: null };
    for (const prefix of ['/', '#', '?', '@', ':']) {
      assert.equal(
        buildNaturalLanguagePaletteItem(`${prefix}打开错题本`, nlCtx),
        null,
        `Scoped prefix "${prefix}" must suppress natural-language palette items`,
      );
      assert.equal(
        buildNaturalLanguagePaletteItem(`${prefix}open wrongbook`, { ...nlCtx, lang: 'en' }),
        null,
        `Scoped prefix "${prefix}" (en) must suppress natural-language palette items`,
      );
    }
    const unprefixed = buildNaturalLanguagePaletteItem('打开错题本', nlCtx);
    assert.ok(unprefixed, 'Unprefixed natural-language command should still produce a palette item');
  });

  test('2. Review behavior (fill_blank Space, open Space, Esc back, focus layout, hands-on task P & end-round dialog) matches docs', () => {
    // Space does NOT reveal fill_blank; it DOES reveal open/rubric-eligible questions
    const fillBlank = makeReviewCardCtx({ kind: 'fill_blank', isRubricEligibleKind: false });
    assert.equal(handleReviewCardKey(' ', EMPTY_KEY, fillBlank.ctx), false);
    assert.deepEqual(fillBlank.calls, []);

    const openCard = makeReviewCardCtx({ kind: 'open', isRubricEligibleKind: true });
    assert.equal(handleReviewCardKey(' ', EMPTY_KEY, openCard.ctx), true);
    assert.deepEqual(openCard.calls, ['handleReveal']);

    // Esc on active card leaves Review cleanly via goBack()
    const escCard = makeReviewCardCtx();
    assert.equal(handleReviewCardKey('', { ...EMPTY_KEY, escape: true }, escCard.ctx), true);
    assert.deepEqual(escCard.calls, ['goBack']);

    // P on hands-on task calls handleSelfReport()
    const taskCard = makeReviewCardCtx({ kind: 'short_answer', isRubricEligibleKind: true, canSelfReport: true });
    assert.equal(handleReviewCardKey('P', EMPTY_KEY, taskCard.ctx), true);
    assert.deepEqual(taskCard.calls, ['handleSelfReport']);

    // Focus layout hides SideNav during active card practice
    const focus = shellLayout(120, 36, { sidebarCollapsed: false, showKeyHints: true, practiceFocus: true });
    const normal = shellLayout(120, 36, { sidebarCollapsed: false, showKeyHints: true, practiceFocus: false });
    assert.equal(focus.navW, 0, 'Active review focus layout must hide SideNav (navW === 0)');
    assert.ok(normal.navW > 0, 'Non-focus layout must show SideNav');

    // KEYBINDINGS.md, GUIDE.md, README.md & HelpOverlay stay aligned with the verified behaviors above
    const kbReview = extractH3Section(KEYBINDINGS_DOC, '### `r` Review', 'docs/KEYBINDINGS.md');
    assert.equal(kbReview.includes('open/fill-blank'), false, 'KEYBINDINGS.md must not falsely claim Space reveals fill-blank');
    assert.equal(kbReview.includes('Shift+Tab'), false, 'KEYBINDINGS.md must not falsely claim Shift+Tab cycles blanks');
    assert.ok(kbReview.includes('`Esc`') && kbReview.includes('SideNav'), 'KEYBINDINGS.md Review section must document active-card Esc and SideNav focus layout');
    assert.ok(kbReview.includes('`P`'), 'KEYBINDINGS.md Review section must document hands-on task P');
    assert.match(kbReview, /`X` open end-round confirmation.*`p` returns to Library.*`Esc` keeps practising/);

    assert.ok(GUIDE_DOC.includes('| `P` |'), 'docs/GUIDE.md §3.2 must document hands-on task key P');
    assert.ok(GUIDE_DOC.includes('`Esc`'), 'docs/GUIDE.md must document active-card Esc');
    assert.ok(GUIDE_DOC.includes('专注布局'), 'docs/GUIDE.md must document Review focus layout hiding SideNav');
    assert.equal(GUIDE_DOC.includes('插队、重排或移除'), false, 'docs/GUIDE.md must not claim non-existent QueueModal reorder');

    assert.ok(TUI_README_DOC.includes('`P`'), 'packages/studyhub-tui/README.md must document hands-on task key P');
    assert.ok(TUI_README_DOC.includes('专注布局'), 'packages/studyhub-tui/README.md must document Review focus layout');

    for (const lang of ['zh', 'en']) {
      const guideText = buildInAppGuideLines(lang, 100, true).join('\n');
      assert.ok(guideText.includes('[P]'), `HelpOverlay buildInAppGuideLines(${lang}) must document [P] hands-on task`);
      assert.ok(guideText.includes('[Esc]'), `HelpOverlay buildInAppGuideLines(${lang}) must document [Esc] back`);
    }
    assert.equal(
      buildInAppGuideLines('zh', 100, true).join('\n').includes('[*]收藏'),
      false,
      'HelpOverlay ZH in-app guide must use [*]重点 rather than stale [*]收藏',
    );

    // The end-round dialog keeps [1] reserved for answering and exposes its own pause action.
    const overlaysSf = parseAst('views/review/ReviewOverlays.tsx');
    let sawConfirmEnd = false;
    function visitOverlays(node) {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        if (ts.isIdentifier(node.tagName) && node.tagName.text === 'ConfirmDialog') {
          const text = node.getText(overlaysSf);
          if (text.includes('End This Round') || text.includes('结束本轮练习')) {
            sawConfirmEnd = true;
            assert.equal(text.includes('[1]'), false, 'ReviewOverlays end-round ConfirmDialog must not advertise blocked key [1]');
            const alternative = node.attributes.properties.find((attribute) =>
              ts.isJsxAttribute(attribute) && ts.isIdentifier(attribute.name) && attribute.name.text === 'alternative',
            )?.initializer;
            assert.ok(alternative && ts.isJsxExpression(alternative) && ts.isObjectLiteralExpression(alternative.expression));
            const properties = alternative.expression.properties.filter(ts.isPropertyAssignment);
            const key = properties.find((property) => ts.isIdentifier(property.name) && property.name.text === 'key')?.initializer;
            assert.ok(key && ts.isStringLiteral(key) && key.text === 'p', 'End-round dialog must use the documented p shortcut');
            const action = properties.find((property) => ts.isIdentifier(property.name) && property.name.text === 'onSelect')?.initializer;
            assert.ok(action && ts.isIdentifier(action) && action.text === 'onPauseRound', 'p must call the pause action');
          }
        }
      }
      ts.forEachChild(node, visitOverlays);
    }
    visitOverlays(overlaysSf);
    assert.ok(sawConfirmEnd, 'Expected end-round ConfirmDialog in ReviewOverlays.tsx');
  });

  test('3. AST guard: every key claimed by DraftEditor draftClaimedKeys is handled in its onKey callback', () => {
    const sf = parseAst('views/generate/DraftEditor.tsx');
    const claimed = new Set();
    const handled = new Set();

    function collectStringLiterals(node, out) {
      if (ts.isStringLiteral(node)) out.add(node.text);
      ts.forEachChild(node, (child) => collectStringLiterals(child, out));
    }

    function collectInputChecks(node, out) {
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken) {
        if (ts.isIdentifier(node.left) && node.left.text === 'input' && ts.isStringLiteral(node.right)) {
          out.add(node.right.text);
        } else if (ts.isIdentifier(node.right) && node.right.text === 'input' && ts.isStringLiteral(node.left)) {
          out.add(node.left.text);
        }
      }
      ts.forEachChild(node, (child) => collectInputChecks(child, out));
    }

    function visit(node) {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'draftClaimedKeys' && node.initializer) {
        collectStringLiterals(node.initializer, claimed);
      }
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'useKeyScope' && node.arguments[0]) {
        const arg = node.arguments[0];
        if (ts.isObjectLiteralExpression(arg)) {
          for (const prop of arg.properties) {
            if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name) && prop.name.text === 'onKey') {
              collectInputChecks(prop.initializer, handled);
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(sf);

    assert.ok(claimed.size >= 10, `Expected DraftEditor draftClaimedKeys to have >= 10 entries, got ${claimed.size}`);
    const deadClaims = [...claimed].filter((k) => !handled.has(k));
    assert.deepEqual(deadClaims, [], `DraftEditor claims unhandled key(s) blocking global navigation: ${deadClaims.join(', ')}`);
  });

  test('4. AST guard: plain-letter d/u/f/b handlers in audited views & modals exclude key.ctrl so Vim scrolling works', () => {
    const guardedTargets = [
      { file: 'views/examcoach/CoachPreferencesModal.tsx', keys: ['d'] },
      { file: 'views/examprep/ExamPrepView.tsx', keys: ['d'] },
      { file: 'views/tasks/TasksView.tsx', keys: ['d'] },
      { file: 'views/tasks/WorkflowHistoryModal.tsx', keys: ['b'] },
      { file: 'views/audio/AudioView.tsx', keys: ['u'] },
      { file: 'views/notes/NotesView.tsx', keys: ['f', 'd'] },
      { file: 'views/dashboard/DashboardView.tsx', keys: ['d', 'f'] },
      { file: 'views/examcoach/ExamCoachView.tsx', keys: ['f'] },
      { file: 'views/book/BookQaModal.tsx', keys: ['d'] },
      { file: 'views/skeleton/SkeletonDiagramsModal.tsx', keys: ['b', 'd'] },
      { file: 'views/examprep/StudyPlanModal.tsx', keys: ['f'] },
      { file: 'views/book/BookView.tsx', keys: ['u'] },
      { file: 'views/board/BoardView.tsx', keys: ['d'] },
    ];

    function exprMatchesInputKey(expr, targetKey) {
      let matched = false;
      function walk(n) {
        if (
          ts.isBinaryExpression(n) &&
          n.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
          ((ts.isIdentifier(n.left) && n.left.text === 'input' && ts.isStringLiteral(n.right) && n.right.text === targetKey) ||
            (ts.isIdentifier(n.right) && n.right.text === 'input' && ts.isStringLiteral(n.left) && n.left.text === targetKey))
        ) {
          matched = true;
        }
        ts.forEachChild(n, walk);
      }
      walk(expr);
      return matched;
    }

    function exprExcludesCtrl(expr) {
      let excludesCtrl = false;
      function walk(n) {
        if (
          ts.isPrefixUnaryExpression(n) &&
          n.operator === ts.SyntaxKind.ExclamationToken &&
          ts.isPropertyAccessExpression(n.operand) &&
          ts.isIdentifier(n.operand.expression) &&
          n.operand.expression.text === 'key' &&
          n.operand.name.text === 'ctrl'
        ) {
          excludesCtrl = true;
        }
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'isPlainKey') {
          excludesCtrl = true;
        }
        ts.forEachChild(n, walk);
      }
      walk(expr);
      return excludesCtrl;
    }

    const violations = [];
    for (const { file, keys } of guardedTargets) {
      const sf = parseAst(file);
      const sawKeys = new Set();
      function visit(node) {
        if (ts.isIfStatement(node)) {
          for (const k of keys) {
            if (exprMatchesInputKey(node.expression, k)) {
              sawKeys.add(k);
              if (!exprExcludesCtrl(node.expression)) {
                const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
                violations.push(`${file}:${line + 1} handles input === '${k}' without !key.ctrl`);
              }
            }
          }
        }
        ts.forEachChild(node, visit);
      }
      visit(sf);
      for (const k of keys) {
        assert.ok(sawKeys.has(k), `Expected ${file} to contain an input === '${k}' branch`);
      }
    }
    assert.deepEqual(violations, [], `Plain-letter branches intercept Vim Ctrl+D/U/F/B scrolling:\n${violations.join('\n')}`);
  });

  test('5. ExamCoach TABS, ExamPrep Tab/T, ExamRunner Esc, HelpOverlay & cliHelpText stay synced with docs', () => {
    // ExamCoach TABS AST -> KEYBINDINGS.md & GUIDE.md
    const coachSf = parseAst('views/examcoach/ExamCoachView.tsx');
    const coachTabs = [];
    function visitCoach(node) {
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.name.text === 'TABS' &&
        node.initializer &&
        ts.isArrayLiteralExpression(node.initializer)
      ) {
        for (const el of node.initializer.elements) {
          if (!ts.isObjectLiteralExpression(el)) continue;
          const tab = {};
          for (const prop of el.properties) {
            if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name) && ts.isStringLiteral(prop.initializer)) {
              tab[prop.name.text] = prop.initializer.text;
            }
          }
          if (tab.en && tab.zh) coachTabs.push(tab);
        }
      }
      ts.forEachChild(node, visitCoach);
    }
    visitCoach(coachSf);
    assert.equal(coachTabs.length, 4, 'Expected 4 ExamCoach tabs');

    const kbCoach = extractH3Section(KEYBINDINGS_DOC, '### `9` Exam Coach', 'docs/KEYBINDINGS.md');
    const guideCoach = extractH3Section(GUIDE_DOC, '### 4.10 `9` 考试教练', 'docs/GUIDE.md');
    for (const tab of coachTabs) {
      assert.ok(kbCoach.includes(tab.en), `KEYBINDINGS.md Exam Coach section missing live tab "${tab.en}"`);
      assert.ok(guideCoach.includes(tab.zh), `GUIDE.md §4.10 missing live Exam Coach tab "${tab.zh}"`);
    }

    // ExamPrep Tab switches focusPane (not Focus/Crunch tabs)
    const kbPrep = extractH3Section(KEYBINDINGS_DOC, '### `0` Exam Prep', 'docs/KEYBINDINGS.md');
    assert.equal(
      kbPrep.includes('`1` / `2` / `Tab` switch Focus / Crunch tabs'),
      false,
      'KEYBINDINGS.md Exam Prep must not claim Tab switches Focus/Crunch tabs',
    );
    assert.ok(kbPrep.includes('`Tab` switch left/right pane'), 'KEYBINDINGS.md Exam Prep must document Tab switches pane');

    // ExamRunner Esc returns to setup without claiming exit confirmation
    const kbExam = extractH3Section(KEYBINDINGS_DOC, '### `5` Mock Exam', 'docs/KEYBINDINGS.md');
    assert.equal(kbExam.includes('`Esc` exit confirmation'), false, 'KEYBINDINGS.md Mock Exam must not falsely claim Esc shows exit confirmation');

    // HelpOverlay Exam Prep includes T
    for (const lang of ['zh', 'en']) {
      const prepSec = featureShortcuts(lang).find((s) => s.title.includes('Exam Prep'));
      assert.ok(prepSec, `HelpOverlay featureShortcuts(${lang}) missing Exam Prep section`);
      assert.ok(
        prepSec.items.some((item) => item.key === 'T'),
        `HelpOverlay featureShortcuts(${lang}) Exam Prep section missing T`,
      );
    }

    // cliHelpText() covers --unicode, all TUI_OPENAI_PRESETS labels, and key global shortcuts
    const help = cliHelpText('1.0.0');
    assert.ok(help.includes('--unicode'), 'cliHelpText() must mention --unicode');
    for (const preset of TUI_OPENAI_PRESETS) {
      const token = preset.id === 'zhipu' ? 'Zhipu' : preset.id === 'moonshot' ? 'Moonshot' : preset.id === 'siliconflow' ? 'SiliconFlow' : preset.id === 'custom' ? 'Custom' : preset.nameEn.split(' ')[0];
      assert.ok(help.toLowerCase().includes(token.toLowerCase()), `cliHelpText() missing OpenAI preset "${token}"`);
    }
    for (const shortcut of ['r', 'Ctrl+Space', 'Ctrl+G', 'Ctrl+O', 'q', 'Ctrl+C']) {
      assert.ok(help.includes(shortcut), `cliHelpText() Shortcuts section missing "${shortcut}"`);
    }
  });

  test('6. Review t (QuestionTutorModal) vs T (Guided Study) behavior stays separated across KEYBINDINGS.md, GUIDE.md & ASSISTANT-UX.md', () => {
    // Runtime behavior: lowercase `t` opens QuestionTutorModal (non-exam only), NEVER Guided Study
    const lowerReview = makeReviewCardCtx({ run: { id: 'run-1', mode: 'review', card: { id: 'c1', kind: 'open' }, index: 0, total: 3 } });
    assert.equal(handleReviewCardKey('t', EMPTY_KEY, lowerReview.ctx), true);
    assert.deepEqual(lowerReview.calls, ['openQuestionTutor']);

    const lowerExam = makeReviewCardCtx({ run: { id: 'run-exam', mode: 'exam', card: { id: 'c1', kind: 'open' }, index: 0, total: 3 } });
    assert.equal(handleReviewCardKey('t', EMPTY_KEY, lowerExam.ctx), true);
    assert.deepEqual(lowerExam.calls, [], 'lowercase t must not open QuestionTutorModal or Guided Study during exam mode');

    // Runtime behavior: uppercase `T` opens Guided Study, NEVER QuestionTutorModal
    const upperReview = makeReviewCardCtx({ run: { id: 'run-1', mode: 'review', card: { id: 'c1', kind: 'open' }, index: 0, total: 3 } });
    assert.equal(handleReviewCardKey('T', EMPTY_KEY, upperReview.ctx), true);
    assert.deepEqual(upperReview.calls, ['openGuidedStudy']);

    // KEYBINDINGS.md Review section separates `t` and `T`
    const kbReview = extractH3Section(KEYBINDINGS_DOC, '### `r` Review', 'docs/KEYBINDINGS.md');
    assert.equal(
      /`t`\s*\/\s*`T`/.test(kbReview),
      false,
      'docs/KEYBINDINGS.md Review section must not conflate `t` / `T` into one action',
    );
    assert.match(kbReview, /`t`[^\n]*(?:Ask about this question|QuestionTutorModal)/);
    assert.match(kbReview, /`T`[^\n]*Guided Study/);

    // GUIDE.md §3.1 and §8 lookup table distinguish `t` vs `T` without stale `t（兼容 T）`
    const guideLookupStart = GUIDE_DOC.indexOf('## 8.');
    assert.notEqual(guideLookupStart, -1, 'Missing ## 8. lookup section in docs/GUIDE.md');
    const guideLookup = GUIDE_DOC.slice(guideLookupStart);
    assert.equal(
      /`?t`?（兼容\s*`?T`?）/.test(guideLookup),
      false,
      'docs/GUIDE.md §8 must not claim stale `t（兼容 T）` conflation',
    );
    assert.equal(
      GUIDE_DOC.includes('`t` 留给带学'),
      false,
      'docs/GUIDE.md §3.1 must not claim lowercase `t` is reserved for Guided Study',
    );
    assert.match(guideLookup, /`t`[^\n]*(?:围绕本题接着问|QuestionTutorModal)/);
    assert.match(guideLookup, /`T`[^\n]*带学/);

    // ASSISTANT-UX.md §4 also distinguishes `[t]` vs `[T]`
    assert.equal(
      /`?\[?t\]?`?（兼容\s*`?T`?）/.test(ASSISTANT_UX_DOC),
      false,
      'docs/ASSISTANT-UX.md must not claim stale `[t]（兼容 T）` conflation',
    );
    assert.match(ASSISTANT_UX_DOC, /`\[t\]`[^\n]*(?:围绕本题接着问|QuestionTutorModal)/);
    assert.match(ASSISTANT_UX_DOC, /`\[T\]`[^\n]*带学/);
  });

  test('7. cliHelpText() & buildDoctorReport() stay synced with all TUI_OPENAI_PRESETS envKeys, codex CLI & runtime env vars', () => {
    const presetEnvKeys = [...new Set(TUI_OPENAI_PRESETS.flatMap((preset) => preset.envKeys))];
    assert.ok(presetEnvKeys.length >= 10, `Expected >= 10 provider envKeys from TUI_OPENAI_PRESETS, got ${presetEnvKeys.length}`);

    const help = cliHelpText('1.0.0');
    for (const envKey of presetEnvKeys) {
      const report = buildDoctorReport({ env: { [envKey]: 'sk-test-1234' }, isTty: false });
      assert.ok(
        report.providers.envKeysPresent.includes(envKey),
        `buildDoctorReport() must recognize preset envKey "${envKey}"`,
      );
      assert.equal(
        JSON.stringify(report).includes('sk-test-1234'),
        false,
        `buildDoctorReport() must never leak secret value for "${envKey}"`,
      );
      assert.ok(
        help.includes(envKey),
        `cliHelpText() must document supported provider env var "${envKey}"`,
      );
    }

    for (const token of [
      'agy',
      'codex',
      'OPENAI_BASE_URL',
      'OPENAI_API_BASE',
      'OPENAI_MODEL',
      'DSH_HOME',
      'STUDYHUB_LIBRARY',
      'STUDYHUB_TUI_ASCII',
      'STUDYHUB_TUI_MOUSE',
      'STUDYHUB_TUI_MOUSE_ALT',
    ]) {
      assert.ok(help.includes(token), `cliHelpText() missing supported CLI route or env var "${token}"`);
    }
  });

  test('8. ARCHITECTURE.md KEY_LAYER_GLOBAL shortcut inventory stays in exact bidirectional parity with SHELL_KEY_ROUTER.resolveGlobal', () => {
    const baseCtx = {
      overlayOpen: false,
      inputCaptured: false,
      showLaunchpad: false,
      page: 'library',
      passiveAssistantOpen: false,
      isKeyClaimed: () => false,
    };

    // Behavioral checks against live SHELL_KEY_ROUTER.resolveGlobal
    assert.deepEqual(
      SHELL_KEY_ROUTER.resolveGlobal(',', EMPTY_KEY, baseCtx),
      { action: 'navigate-page', page: 'settings' },
      'SHELL_KEY_ROUTER.resolveGlobal must route "," to settings page',
    );
    assert.deepEqual(
      SHELL_KEY_ROUTER.resolveGlobal('', { ...EMPTY_KEY, backspace: true }, baseCtx),
      { action: 'go-back' },
      'SHELL_KEY_ROUTER.resolveGlobal must route unclaimed Backspace to go-back',
    );
    assert.equal(
      SHELL_KEY_ROUTER.resolveGlobal('', { ...EMPTY_KEY, backspace: true }, {
        ...baseCtx,
        isKeyClaimed: (k) => k === 'backspace',
      }),
      null,
      'SHELL_KEY_ROUTER.resolveGlobal must defer Backspace when claimed by the active view',
    );
    assert.deepEqual(
      SHELL_KEY_ROUTER.resolveGlobal('', { ...EMPTY_KEY, escape: true }, {
        ...baseCtx,
        passiveAssistantOpen: true,
      }),
      { action: 'fold-passive-assistant' },
      'SHELL_KEY_ROUTER.resolveGlobal must fold passive assistant on Esc',
    );
    assert.equal(
      SHELL_KEY_ROUTER.resolveGlobal('', { ...EMPTY_KEY, escape: true }, baseCtx),
      null,
      'SHELL_KEY_ROUTER.resolveGlobal must ignore Esc when passive assistant is closed',
    );
    assert.equal(
      SHELL_KEY_ROUTER.resolveGlobal('z', EMPTY_KEY, baseCtx),
      null,
      'SHELL_KEY_ROUTER.resolveGlobal must return null for unmapped keys',
    );

    for (const entry of PAGE_REGISTRY) {
      const expected = entry.id === 'review' ? { action: 'navigate-review' } : { action: 'navigate-page', page: entry.id };
      assert.deepEqual(
        SHELL_KEY_ROUTER.resolveGlobal(entry.shortcut, EMPTY_KEY, baseCtx),
        expected,
        `SHELL_KEY_ROUTER.resolveGlobal must route PAGE_REGISTRY shortcut "${entry.shortcut}" to ${entry.id}`,
      );
    }
    for (const [keyChar, action] of Object.entries(GLOBAL_SINGLE_KEY_ROUTES)) {
      assert.deepEqual(
        SHELL_KEY_ROUTER.resolveGlobal(keyChar, EMPTY_KEY, baseCtx),
        { action },
        `SHELL_KEY_ROUTER.resolveGlobal must route GLOBAL_SINGLE_KEY_ROUTES "${keyChar}" to ${action}`,
      );
    }

    // Parse docs/ARCHITECTURE.md KEY_LAYER_GLOBAL line and assert exact bidirectional parity
    const match = ARCHITECTURE_DOC.match(
      /KEY_LAYER_GLOBAL\s+\((\d+)\)\s+──►\s+AppShell:global\s+\(SHELL_KEY_ROUTER\.resolveGlobal:\s*([^)]+)\)/,
    );
    assert.ok(match, 'docs/ARCHITECTURE.md must document KEY_LAYER_GLOBAL with SHELL_KEY_ROUTER.resolveGlobal key list');
    assert.equal(
      Number(match[1]),
      KEY_LAYER_GLOBAL,
      `docs/ARCHITECTURE.md KEY_LAYER_GLOBAL priority (${match[1]}) must match live KEY_LAYER_GLOBAL (${KEY_LAYER_GLOBAL})`,
    );

    const expandedDocKeys = [];
    for (const rawToken of match[2].trim().split(/\s+/)) {
      if (rawToken === '1-9') {
        expandedDocKeys.push('1', '2', '3', '4', '5', '6', '7', '8', '9');
      } else {
        expandedDocKeys.push(rawToken);
      }
    }
    const docKeySet = new Set(expandedDocKeys);
    assert.equal(
      docKeySet.size,
      expandedDocKeys.length,
      `docs/ARCHITECTURE.md KEY_LAYER_GLOBAL lists duplicate key token(s): ${expandedDocKeys.join(' ')}`,
    );

    const liveKeySet = new Set([
      ...PAGE_REGISTRY.map((p) => p.shortcut),
      ...Object.keys(GLOBAL_SINGLE_KEY_ROUTES),
      'Backspace',
      'Esc',
    ]);
    const missingFromDoc = [...liveKeySet].filter((k) => !docKeySet.has(k));
    const phantomInDoc = [...docKeySet].filter((k) => !liveKeySet.has(k));

    assert.deepEqual(
      missingFromDoc,
      [],
      `docs/ARCHITECTURE.md KEY_LAYER_GLOBAL is missing live resolveGlobal key(s): ${missingFromDoc.join(', ')}`,
    );
    assert.deepEqual(
      phantomInDoc,
      [],
      `docs/ARCHITECTURE.md KEY_LAYER_GLOBAL documents phantom key(s) not in resolveGlobal: ${phantomInDoc.join(', ')}`,
    );
  });
});

// Behavior regression tests for Issue #1964:
// Global color restraint, shell/chrome de-noising, border/focus hierarchy, and unified selection/footer styling.
process.env.FORCE_COLOR = '3';

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { after, describe, test } from 'node:test';
import React from 'react';
import { register } from 'tsx/esm/api';

const unregisterTsx = register();
const { render } = await import('ink');

const [
  tokensMod,
  badgeMod,
  confirmMod,
  panelMod,
  layoutMod,
  topBarMod,
  sideNavMod,
  libraryMod,
  wrongBookMod,
  dashboardMod,
  settingsMod,
  appearanceMod,
  modelsMod,
  storeMod,
] = await Promise.all([
  import('../src/theme/tokens.ts'),
  import('../src/components/Badge.tsx'),
  import('../src/components/ConfirmDialog.tsx'),
  import('../src/components/Panel.tsx'),
  import('../src/components/Layout.tsx'),
  import('../src/shell/TopBar.tsx'),
  import('../src/shell/SideNav.tsx'),
  import('../src/views/library/LibraryView.tsx'),
  import('../src/views/wrongbook/WrongBookView.tsx'),
  import('../src/views/dashboard/DashboardView.tsx'),
  import('../src/views/settings/SettingsView.tsx'),
  import('../src/views/settings/AppearanceTab.tsx'),
  import('../src/views/settings/ModelsTab.tsx'),
  import('../src/state/store.ts'),
]);

const { THEME_IDS, getTheme, onSolidColor, toneColor } = tokensMod;
const { Badge, KeyHintBar, computeKeyHintBarLayout } = badgeMod;
const { ConfirmDialog } = confirmMod;
const { Panel } = panelMod;
const { SectionHeader } = layoutMod;
const { TopBar } = topBarMod;
const { SideNav } = sideNavMod;
const { LibraryView } = libraryMod;
const { WrongBookView } = wrongBookMod;
const { DashboardView } = dashboardMod;
const { SettingsView } = settingsMod;
const { AppearanceTab } = appearanceMod;
const { ModelsTab } = modelsMod;
const { useTuiStore, DEFAULT_PREFERENCES } = storeMod;

const ANSI_RE = /\u001B\][\s\S]*?(?:\u0007|\u001B\\)|\u001B\[[0-9;?]*[A-Za-z]/g;
const stripAnsi = (s) => String(s).replace(ANSI_RE, '');

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function relLum([r, g, b]) {
  const lin = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
function contrastRatio(a, b) {
  const la = relLum(hexToRgb(a));
  const lb = relLum(hexToRgb(b));
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
function bgAnsi(hex) {
  const [r, g, b] = hexToRgb(hex);
  return `\u001B[48;2;${r};${g};${b}m`;
}
function fgAnsi(hex) {
  const [r, g, b] = hexToRgb(hex);
  return `\u001B[38;2;${r};${g};${b}m`;
}

function renderDebugToString(element, cols = 120, rows = 36) {
  let out = '';
  const stdout = Object.assign(new EventEmitter(), {
    columns: cols,
    rows,
    isTTY: true,
    getColorDepth: () => 24,
    write(chunk) {
      out += String(chunk);
      return true;
    },
  });
  const stdin = Object.assign(new EventEmitter(), {
    isTTY: true,
    setRawMode() {},
    resume() {},
    pause() {},
    ref() {},
    unref() {},
    read() {
      return null;
    },
  });
  const inst = render(element, { stdout, stdin, debug: true, exitOnCtrlC: false });
  inst.unmount();
  return out;
}

function mountLive(element, { cols = 120, rows = 36 } = {}) {
  const stdin = new PassThrough();
  stdin.isTTY = true;
  stdin.setRawMode = () => stdin;
  stdin.ref = () => stdin;
  stdin.unref = () => stdin;

  const stdout = new PassThrough();
  stdout.isTTY = true;
  stdout.columns = cols;
  stdout.rows = rows;
  stdout.getColorDepth = () => 24;

  const frames = [];
  const waiters = new Set();
  const notify = () => {
    const latest = frames.at(-1) ?? '';
    for (const w of [...waiters]) {
      if (w.predicate(stripAnsi(latest), latest)) {
        waiters.delete(w);
        clearTimeout(w.timer);
        w.resolve({ plain: stripAnsi(latest), raw: latest });
      }
    }
  };
  stdout.on('data', (chunk) => {
    const text = String(chunk);
    if (stripAnsi(text).trim().length > 0) {
      frames.push(text);
      notify();
    }
  });

  const inst = render(element, { stdout, stdin, interactive: true, exitOnCtrlC: false, patchConsole: false });
  return {
    waitFor(predicate, timeoutMs = 4000, label = 'frame') {
      const latest = frames.at(-1);
      if (latest !== undefined && predicate(stripAnsi(latest), latest)) {
        return Promise.resolve({ plain: stripAnsi(latest), raw: latest });
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiters.delete(entry);
          reject(new Error(`Timed out waiting for ${label}. Last plain frame:\n${stripAnsi(frames.at(-1) ?? '')}`));
        }, timeoutMs);
        const entry = { predicate, resolve, reject, timer };
        waiters.add(entry);
      });
    },
    cleanup() {
      for (const w of waiters) clearTimeout(w.timer);
      waiters.clear();
      inst.unmount();
    },
  };
}

const initialStoreState = useTuiStore.getState();
after(() => {
  useTuiStore.setState(initialStoreState);
  unregisterTsx?.();
});

describe('Issue #1964: Global Visual Polish & Shell De-noising', () => {
  test('1. tokens.ts exports onSolidColor(theme) with WCAG AA (>= 4.5:1) across all 6 themes and calibrates DSH_DARK', () => {
    assert.equal(typeof onSolidColor, 'function', 'onSolidColor helper must be exported from tokens.ts');
    const tones = ['primary', 'accent', 'info', 'success', 'warning', 'error', 'ai'];
    for (const id of THEME_IDS) {
      const th = getTheme(id);
      const fg = onSolidColor(th);
      assert.match(fg, /^#[0-9a-f]{6}$/i, `${id}: onSolidColor must return hex color`);
      for (const tone of tones) {
        const bg = toneColor(th, tone);
        const ratio = contrastRatio(fg, bg);
        assert.ok(ratio >= 4.5, `${id}: onSolidColor (${fg}) on ${tone} (${bg}) = ${ratio.toFixed(2)}:1 < 4.5:1`);
      }
    }

    const dark = getTheme('dsh-dark');
    assert.notEqual(dark.primary, '#5b7dff', 'DSH_DARK primary must be calibrated away from neon #5b7dff');
    assert.notEqual(dark.success, '#38d39f', 'DSH_DARK success must be calibrated away from neon #38d39f');
    assert.notEqual(dark.warning, '#f5b841', 'DSH_DARK warning must be calibrated away from neon #f5b841');
    assert.notEqual(dark.error, '#f06478', 'DSH_DARK error must be calibrated away from neon #f06478');
    assert.equal(dark.borderActive, dark.primary, 'DSH_DARK borderActive must match calibrated primary');

    const sage = getTheme('soft-sage');
    assert.ok(contrastRatio(sage.text, sage.bg) < contrastRatio(dark.text, dark.bg), 'soft-sage must stay gentler than dsh-dark');
  });

  test('2. TopBar renders brand & model status without solid primary/success/warning background blocks', () => {
    const dark = getTheme('dsh-dark');
    const baseState = {
      page: 'library',
      preferences: { ...DEFAULT_PREFERENCES, theme: 'dsh-dark', language: 'zh', asciiMode: false },
      snapshot: {
        focus: { course: '设计模式' },
        courses: [{ name: '设计模式' }],
        decks: [{ id: 'd1', title: 'Memento', course: '设计模式', cardCount: 5 }],
        progress: { d1: { total: 5, mastery: 40, due: 3, counts: { mastered: 2, weak: 1 } } },
        jobs: [],
        inbox: [],
      },
      binding: null,
      refreshing: false,
      practiceStack: [],
    };

    for (const ready of [false, true]) {
      useTuiStore.setState({
        ...baseState,
        desktopConfig: {
          mode: 'openai',
          openai: { providerId: 'deepseek', model: 'deepseek-chat' },
          presets: [{ id: 'deepseek', name: 'DeepSeek' }],
          effective: { mode: 'openai', provider: 'DeepSeek', model: 'deepseek-chat', ready },
        },
      });

      const raw = renderDebugToString(React.createElement(TopBar, { width: 120 }), 120, 2);
      const plain = stripAnsi(raw);
      assert.match(raw, /\u001B\[38;2;\d+;\d+;\d+m/, 'Expected truecolor ANSI output in TopBar test');
      assert.ok(plain.includes('▙▟ StudyHub'), `TopBar must keep brand text: ${plain}`);
      assert.ok(plain.includes('DeepSeek'), `TopBar must keep model text: ${plain}`);
      assert.ok(!raw.includes(bgAnsi(dark.primary)), 'TopBar must not paint solid primary background block on brand');
      assert.ok(!raw.includes(bgAnsi(dark.warning)), 'TopBar must not paint solid warning background block on model');
      assert.ok(!raw.includes(bgAnsi(dark.success)), 'TopBar must not paint solid success background block on model');
    }
  });

  test('3. SideNav, Panel & SectionHeader render quiet count badges without solid accent/warning/error blocks', () => {
    const dark = getTheme('dsh-dark');
    useTuiStore.setState({
      page: 'library',
      preferences: { ...DEFAULT_PREFERENCES, theme: 'dsh-dark', language: 'zh', asciiMode: false },
      snapshot: {
        focus: { course: 'OS' },
        courses: [{ name: 'OS' }],
        decks: [{ id: 'd1', title: 'VM', course: 'OS', cardCount: 5 }],
        progress: { d1: { total: 5, mastery: 40, due: 3, counts: { mastered: 2, weak: 3 } } },
        drafts: [{ id: 'dr1', title: 'Draft 1', questions: [1] }],
        jobs: [],
      },
      activeRunId: null,
      practiceStack: [],
    });

    const navRaw = renderDebugToString(React.createElement(SideNav, { width: 22, height: 24 }), 22, 24);
    assert.match(navRaw, /\u001B\[38;2;\d+;\d+;\d+m/, 'Expected truecolor ANSI output in SideNav test');
    const navPlain = stripAnsi(navRaw);
    assert.ok(navPlain.includes('3') && navPlain.includes('1'), `SideNav must still show counts: ${navPlain}`);
    assert.ok(!navRaw.includes(bgAnsi(dark.warning)), 'SideNav due badge must not use solid warning bg');
    assert.ok(!navRaw.includes(bgAnsi(dark.error)), 'SideNav wrong badge must not use solid error bg');
    assert.ok(!navRaw.includes(bgAnsi(dark.accent)), 'SideNav draft badge must not use solid accent bg');

    const panelRaw = renderDebugToString(
      React.createElement(Panel, { title: '题目', badge: 5, badgeTone: 'primary', width: 40, height: 4 }, null),
      40,
      4,
    );
    assert.ok(stripAnsi(panelRaw).includes('5'), 'Panel must keep badge count');
    assert.ok(!panelRaw.includes(bgAnsi(dark.primary)), 'Panel title badge must not use solid primary bg');

    const secRaw = renderDebugToString(
      React.createElement(SectionHeader, { title: '预览', badge: 2, badgeTone: 'warning', width: 40 }),
      40,
      2,
    );
    assert.ok(stripAnsi(secRaw).includes('2'), 'SectionHeader must keep badge count');
    assert.ok(!secRaw.includes(bgAnsi(dark.warning)), 'SectionHeader badge must not use solid warning bg');
  });

  test('4. KeyHintBar removes per-key surface background blocks while keeping compact ?+3 overflow math', () => {
    const dark = getTheme('dsh-dark');
    useTuiStore.setState({ preferences: { ...DEFAULT_PREFERENCES, theme: 'dsh-dark', language: 'en', asciiMode: true } });

    const hints = [
      { key: 'a', label: 'New' },
      { key: 'e', label: 'Edit' },
      { key: 'g', label: 'AI Draft' },
      { key: 'o', label: 'Open Ref' },
      { key: 'L', label: 'Link' },
      { key: 'M', label: 'To Sources' },
      { key: 'R', label: 'Recap' },
      { key: 'x', label: 'Export' },
      { key: 'd', label: 'Del' },
    ];
    const layout80 = computeKeyHintBarLayout(hints, 80, { asciiMode: true, lang: 'en' });
    assert.equal(layout80.overflowText, '?+3');
    assert.ok(layout80.shown.some((h) => h.label === 'To Sources'));

    const raw = renderDebugToString(React.createElement(KeyHintBar, { hints, width: 80 }), 80, 2);
    assert.match(raw, /\u001B\[38;2;\d+;\d+;\d+m/, 'Expected truecolor ANSI output in KeyHintBar test');
    assert.ok(stripAnsi(raw).includes('?+3'), 'KeyHintBar must render ?+3');
    assert.ok(!raw.includes(bgAnsi(dark.surface)), 'KeyHintBar must not wrap each key in surface background blocks');
  });

  test('5. LibraryView has single focused border, soft course badge, unified action key colors, and cursor indicator', async (t) => {
    const dark = getTheme('dsh-dark');
    useTuiStore.setState({
      page: 'library',
      preferences: { ...DEFAULT_PREFERENCES, theme: 'dsh-dark', language: 'zh', asciiMode: false },
      snapshot: {
        focus: { course: '设计模式' },
        courses: [{ name: '设计模式' }],
        decks: [
          { id: 'd1', title: 'Memento 与 Bridge', course: '设计模式', cardCount: 9, topics: ['Memento', 'Bridge'] },
        ],
        progress: {
          d1: { total: 9, mastery: 41, due: 2, counts: { mastered: 1, familiar: 2, learning: 2, new: 2, weak: 2 } },
        },
        drafts: [],
        jobs: [],
      },
      activeRunId: null,
    });

    const host = {
      mode: 'embedded',
      getLibraryRoot: () => '',
      call: async () => ({ ok: true, value: {} }),
      getConfig: () => ({ effective: { ready: false } }),
      close: async () => {},
    };

    const h = mountLive(React.createElement(LibraryView, { host, width: 96, height: 34, isActive: true }), {
      cols: 96,
      rows: 34,
    });
    t.after(() => h.cleanup());

    const { plain, raw } = await h.waitFor((s) => s.includes('Memento 与 Bridge') && s.includes('快捷操作'), 4000, 'LibraryView');
    assert.ok(plain.includes('❯'), `LibraryView selected row must show ❯ cursor:\n${plain}`);

    const activeFg = fgAnsi(dark.borderActive);
    const panelHeaderLine = raw.split('\n').find((l) => stripAnsi(l).includes('题组列表') && stripAnsi(l).includes('Memento'));
    assert.ok(panelHeaderLine, 'Expected LibraryView side-by-side panel header line');
    const activeBorderHits = panelHeaderLine.split(activeFg).length - 1;
    assert.equal(activeBorderHits > 0, true, 'Left Decks panel should be focused');
    const rightPart = panelHeaderLine.slice(panelHeaderLine.indexOf('╮'));
    assert.ok(!rightPart.includes(activeFg), 'Right detail panel must NOT have borderActive focus color');

    const kpiLine = raw.split('\n').find((l) => stripAnsi(l).includes('今日到期'));
    assert.ok(kpiLine && !kpiLine.includes(bgAnsi(dark.primary)), 'LibraryView KPI course pill must not use solid primary bg');

    const qaRaw = raw.split('\n').filter((l) => /\[(?:a|d|s|g|v)\]/.test(stripAnsi(l))).join('\n');
    assert.ok(qaRaw.length > 0, 'Quick Actions rows must be rendered');
    assert.ok(!qaRaw.includes(fgAnsi(dark.error)), 'Quick Actions [d] must not use error key color');
    assert.ok(!qaRaw.includes(fgAnsi(dark.warning)), 'Quick Actions [a] must not use warning key color');
  });

  test('6. WrongBookView has no triple vertical bars (│ │ │), no nested single-border triage box, and shows cursor', async (t) => {
    const dark = getTheme('dsh-dark');
    useTuiStore.setState({
      page: 'wrongbook',
      preferences: { ...DEFAULT_PREFERENCES, theme: 'dsh-dark', language: 'zh', asciiMode: false },
      snapshot: {
        focus: { course: '设计模式' },
        courses: [{ name: '设计模式' }],
        decks: [{ id: 'd1', title: 'Memento', course: '设计模式', cardCount: 5 }],
        progress: {},
        sources: [],
      },
    });

    const host = {
      mode: 'embedded',
      getLibraryRoot: () => '',
      call: async (action) => {
        if (action === 'wrongbook') {
          return {
            ok: true,
            value: {
              items: [
                {
                  cardId: 'c1',
                  deckId: 'd1',
                  deckTitle: '示例 · Memento 与 Bridge',
                  topic: 'Bridge',
                  kind: 'short_answer',
                  prompt: '在报表渲染系统中，Bridge 模式如何解耦？',
                  wrongCount: 2,
                  lastGrade: 1,
                  errorReason: 'concept',
                  _view: 'weak',
                },
              ],
              counts: { weak: 1, history: 0 },
            },
          };
        }
        if (action === 'wrongbook.recommend') return { ok: true, value: { items: [] } };
        if (action === 'wrongbook.detail') {
          return {
            ok: true,
            value: { cardId: 'c1', deckId: 'd1', prompt: '在报表渲染系统中，Bridge 模式如何解耦？', answer: '分离抽象与实现' },
          };
        }
        return { ok: true, value: {} };
      },
      getConfig: () => ({ effective: { ready: false } }),
      close: async () => {},
    };

    const h = mountLive(React.createElement(WrongBookView, { host, width: 100, height: 32, isActive: true }), {
      cols: 100,
      rows: 32,
    });
    t.after(() => h.cleanup());

    const { plain, raw } = await h.waitFor((s) => s.includes('在报表渲染系统中') && s.includes('分流建议'), 4000, 'WrongBookView');
    assert.ok(!/│\s{0,2}│\s{0,2}│/.test(plain), `WrongBookView must not render triple vertical bars │ │ │:\n${plain}`);
    assert.ok(!/┌─+┐/.test(plain), `WrongBookView must not render nested single-border triage box:\n${plain}`);
    assert.ok(plain.includes('❯'), `WrongBookView selected item must show ❯ cursor:\n${plain}`);
    const statusLine = raw.split('\n').find((l) => stripAnsi(l).includes('待巩固'));
    assert.ok(statusLine && !statusLine.includes(bgAnsi(dark.warning)), 'WrongBookView Weak badge must use soft variant, not solid warning bg');
  });

  test('7. DashboardView flattens read-only KPI & middle panels while keeping bottom drill-down panel focused', async (t) => {
    const dark = getTheme('dsh-dark');
    useTuiStore.setState({
      page: 'dashboard',
      preferences: { ...DEFAULT_PREFERENCES, theme: 'dsh-dark', language: 'zh', asciiMode: false },
      snapshot: {
        focus: { course: 'OS' },
        courses: [{ name: 'OS' }],
        decks: [{ id: 'd1', title: 'VM', course: 'OS', cardCount: 10 }],
        progress: { d1: { total: 10, mastery: 50, due: 3, counts: { mastered: 5, weak: 2 } } },
      },
    });

    const host = {
      async call(action) {
        if (action === 'stats') {
          return {
            ok: true,
            value: {
              totals: { attempts: 10, activeDays: 3, streak: 2, correctRate: 0.7, cards: 10, due: 3, mastered: 5, weak: 2 },
              heatmap: [],
              weakTopics: [{ topic: 'TLB', course: 'OS', wrong: 3, cardCount: 2, cards: ['c1'] }],
              forecast: { days: [] },
            },
          };
        }
        return { ok: true, value: {} };
      },
    };

    const h = mountLive(React.createElement(DashboardView, { host, width: 100, height: 34, isActive: true }), {
      cols: 100,
      rows: 34,
    });
    t.after(() => h.cleanup());

    const { plain, raw } = await h.waitFor((s) => s.includes('TLB') && s.includes('12 周学习热力图'), 4000, 'DashboardView');
    const lines = plain.split('\n');
    const drillHeaderIdx = lines.findIndex((l) => l.includes('薄弱点与课程钻取'));
    assert.ok(drillHeaderIdx > 5, 'Expected bottom drill-down panel header');
    const upperSection = lines.slice(0, drillHeaderIdx).join('\n');
    assert.ok(!upperSection.includes('╭─'), `DashboardView read-only KPI & middle panels must be quiet/borderless:\n${upperSection}`);
    assert.ok(lines[drillHeaderIdx].includes('╭─'), 'Bottom interactive drill-down panel keeps rounded focused border');

    const selectedDrillRaw = raw.split('\n').find((l) => stripAnsi(l).includes('TLB'));
    assert.ok(selectedDrillRaw && !selectedDrillRaw.includes(fgAnsi(dark.warning)), 'Selected drill row meta must not use warning yellow on selectionBg');
  });

  test('8. AppearanceTab removes nested single-border boxes inside Panel and tones down unselected values; ModelsTab banner is quiet', async (t) => {
    const dark = getTheme('dsh-dark');
    useTuiStore.setState({
      preferences: { ...DEFAULT_PREFERENCES, theme: 'dsh-dark', language: 'zh', asciiMode: false },
    });

    const host = {
      async call() {
        return { ok: true, value: {} };
      },
    };

    const h = mountLive(React.createElement(AppearanceTab, { host, width: 96, height: 30, isActive: true }), {
      cols: 96,
      rows: 30,
    });
    t.after(() => h.cleanup());

    const { plain, raw } = await h.waitFor((s) => s.includes('主题色板实时预览') && s.includes('终端能力与运行诊断'), 4000, 'AppearanceTab');
    assert.ok(!/┌─+┐/.test(plain), `AppearanceTab must not render nested ┌──┐ boxes inside Panel:\n${plain}`);

    const unselectedRowRaw = raw.split('\n').find((l) => stripAnsi(l).includes('界面语言') && !stripAnsi(l).includes('❯'));
    assert.ok(unselectedRowRaw, 'Expected unselected Language row in AppearanceTab');
    const langValIdx = unselectedRowRaw.indexOf('[ 简体中文');
    assert.ok(langValIdx > 0, 'Expected [ 简体中文 ] value slice');
    const langValSlice = unselectedRowRaw.slice(Math.max(0, langValIdx - 24), langValIdx + 12);
    assert.ok(!langValSlice.includes(fgAnsi(dark.primary)), `AppearanceTab unselected [ value ] must not use primary accent color: ${JSON.stringify(langValSlice)}`);

    const modelRaw = renderDebugToString(
      React.createElement(ModelsTab, {
        host,
        config: { mode: 'openai', provider: 'DeepSeek', model: 'deepseek-chat', effective: { mode: 'openai', provider: 'DeepSeek', model: 'deepseek-chat', ready: true } },
        width: 96,
        height: 30,
        isActive: true,
      }),
      96,
      30,
    );
    const modelLines = stripAnsi(modelRaw).split('\n');
    const bannerLine = modelLines.find((l) => l.includes('当前生效模型'));
    assert.ok(bannerLine && !bannerLine.includes('╭─'), `ModelsTab Active Model Route banner must use quiet borderless style:\n${bannerLine}`);
  });

  test('9. Solid controls (Badge, ConfirmDialog with alternative, SettingsView active tab) render onSolidColor foreground across dark and light themes', () => {
    const host = {
      mode: 'embedded',
      getLibraryRoot: () => '',
      call: async () => ({ ok: true, value: {} }),
      getConfig: () => ({ mode: 'openai', effective: { mode: 'openai', ready: true } }),
      close: async () => {},
    };

    for (const themeId of ['dsh-dark', 'warm-paper', 'high-contrast', 'soft-sage']) {
      const th = getTheme(themeId);
      const expectedFg = fgAnsi(onSolidColor(th));
      useTuiStore.setState({
        page: 'settings',
        preferences: { ...DEFAULT_PREFERENCES, theme: themeId, language: 'zh', asciiMode: false },
        commandPaletteOpen: false,
        helpOpen: false,
        coursePickerOpen: false,
        inboxOpen: false,
        notificationHistoryOpen: false,
      });

      const badgeRaw = renderDebugToString(React.createElement(Badge, { label: 'SOLID', tone: 'primary', variant: 'solid' }), 40, 2);
      assert.ok(badgeRaw.includes(bgAnsi(th.primary)), `${themeId}: solid Badge must paint primary bg`);
      assert.ok(badgeRaw.includes(expectedFg), `${themeId}: solid Badge must paint onSolidColor fg`);

      const confirmRaw = renderDebugToString(
        React.createElement(ConfirmDialog, {
          title: '确认操作',
          message: '是否继续？',
          alternative: { key: 'a', label: '备选', onSelect: () => {} },
          onConfirm: () => {},
          onCancel: () => {},
          overlay: false,
          width: 60,
        }),
        80,
        14,
      );
      const confirmPlain = stripAnsi(confirmRaw);
      assert.ok(confirmPlain.includes('备选 (a)'), `${themeId}: ConfirmDialog must preserve alternative button`);
      const confirmBtnLine = confirmRaw.split('\n').find((l) => stripAnsi(l).includes('确认 (y)'));
      assert.ok(confirmBtnLine && confirmBtnLine.includes(bgAnsi(th.primary)), `${themeId}: focused ConfirmDialog button must paint primary bg`);
      assert.ok(confirmBtnLine.includes(expectedFg), `${themeId}: focused ConfirmDialog button must paint onSolidColor fg`);

      const settingsRaw = renderDebugToString(
        React.createElement(SettingsView, { host, width: 96, height: 24, isActive: true }),
        96,
        24,
      );
      const tabLine = settingsRaw.split('\n').find((l) => stripAnsi(l).includes('1 模型配置'));
      assert.ok(tabLine && tabLine.includes(bgAnsi(th.primary)), `${themeId}: SettingsView active tab must paint primary bg`);
      assert.ok(tabLine.includes(expectedFg), `${themeId}: SettingsView active tab must paint onSolidColor fg`);
    }
  });

  test('10. Selected rows in high-contrast & warm-paper use selectionFg on selectionBg, and unfocused lists suppress ❯ and selectionFg', async (t) => {
    const host = {
      mode: 'embedded',
      getLibraryRoot: () => '',
      call: async (action) => {
        if (action === 'wrongbook') {
          return {
            ok: true,
            value: {
              items: [
                {
                  cardId: 'c1',
                  deckId: 'd1',
                  deckTitle: 'Memento',
                  topic: 'Bridge',
                  kind: 'short_answer',
                  prompt: 'Bridge pattern question',
                  wrongCount: 2,
                  lastGrade: 1,
                  errorReason: 'concept',
                  _view: 'weak',
                },
              ],
              counts: { weak: 1, history: 0 },
            },
          };
        }
        if (action === 'wrongbook.recommend') return { ok: true, value: { items: [] } };
        if (action === 'wrongbook.detail') return { ok: true, value: { cardId: 'c1', deckId: 'd1', prompt: 'Bridge pattern question', answer: 'Ans' } };
        return { ok: true, value: {} };
      },
      getConfig: () => ({ effective: { ready: false } }),
      close: async () => {},
    };

    for (const themeId of ['high-contrast', 'warm-paper']) {
      const th = getTheme(themeId);
      const forbiddenOnSel = [th.primary, th.accent, th.muted, th.dim].filter((c) => c !== th.selectionFg);

      useTuiStore.setState({
        page: 'library',
        preferences: { ...DEFAULT_PREFERENCES, theme: themeId, language: 'zh', asciiMode: false },
        snapshot: {
          focus: { course: 'OS' },
          courses: [{ name: 'OS' }],
          decks: [{ id: 'd1', title: 'VM', course: 'OS', cardCount: 5, archived: true }],
          progress: { d1: { total: 5, mastery: 40, due: 3, counts: { mastered: 2, weak: 3 } } },
          drafts: [{ id: 'dr1', title: 'Draft Job', course: 'OS', cardCount: 2 }],
          jobs: [],
        },
        activeRunId: null,
        practiceStack: [],
      });
      const navRaw = renderDebugToString(React.createElement(SideNav, { width: 22, height: 24 }), 22, 24);
      const activeNavLine = navRaw.split('\n').find((l) => stripAnsi(l).includes('学习库'));
      assert.ok(activeNavLine && activeNavLine.includes(bgAnsi(th.selectionBg)), `${themeId} SideNav active row must use selectionBg`);
      assert.ok(activeNavLine.includes(fgAnsi(th.selectionFg)), `${themeId} SideNav active row must use selectionFg`);
      for (const bad of forbiddenOnSel) {
        assert.ok(!activeNavLine.includes(fgAnsi(bad)), `${themeId} SideNav active row must not paint ${bad} on selectionBg`);
      }

      const appH = mountLive(React.createElement(AppearanceTab, { host, width: 96, height: 30, isActive: true }), { cols: 96, rows: 30 });
      t.after(() => appH.cleanup());
      const { raw: appRaw } = await appH.waitFor((s) => s.includes('配色主题'), 4000, `AppearanceTab ${themeId}`);
      const selAppLine = appRaw.split('\n').find((l) => stripAnsi(l).includes('❯'));
      assert.ok(selAppLine && selAppLine.includes(bgAnsi(th.selectionBg)), `${themeId} AppearanceTab selected row must use selectionBg`);
      const appBgStart = selAppLine.indexOf(bgAnsi(th.selectionBg));
      const appBgEnd = selAppLine.indexOf('\u001B[49m', appBgStart);
      const appInnerSlice = selAppLine.slice(appBgStart, appBgEnd > appBgStart ? appBgEnd : selAppLine.lastIndexOf('│'));
      assert.ok(appInnerSlice.includes(fgAnsi(th.selectionFg)), `${themeId} AppearanceTab selected row must use selectionFg`);
      for (const bad of forbiddenOnSel) {
        assert.ok(!appInnerSlice.includes(fgAnsi(bad)), `${themeId} AppearanceTab selected row must not paint ${bad} on selectionBg`);
      }
      appH.cleanup();

      useTuiStore.setState({
        snapshot: {
          focus: { course: 'OS' },
          courses: [{ name: 'OS' }],
          decks: [{ id: 'd1', title: 'VM', course: 'OS', cardCount: 5 }],
          progress: { d1: { total: 5, mastery: 40, due: 3, counts: { mastered: 2, weak: 3 } } },
          drafts: [{ id: 'dr1', title: 'Draft Job', course: 'OS', cardCount: 2 }],
          jobs: [],
        },
      });
      const libH = mountLive(React.createElement(LibraryView, { host, width: 96, height: 34, isActive: true }), { cols: 96, rows: 34 });
      t.after(() => libH.cleanup());
      const { raw: libRaw } = await libH.waitFor((s) => s.includes('VM') && s.includes('Draft Job'), 4000, `LibraryView ${themeId}`);
      const deckRow = libRaw.split('\n').find((l) => stripAnsi(l).includes('VM') && stripAnsi(l).includes('40%'));
      assert.ok(deckRow && stripAnsi(deckRow).includes('❯'), `${themeId} focused LibraryView deck row must show ❯`);
      const deckBgStart = deckRow.indexOf(bgAnsi(th.selectionBg));
      assert.ok(deckBgStart >= 0, `${themeId} LibraryView selected deck row must use selectionBg`);
      const deckLeftSlice = deckRow.slice(deckBgStart, deckRow.indexOf('│', deckBgStart));
      assert.ok(deckLeftSlice.includes(fgAnsi(th.selectionFg)), `${themeId} LibraryView selected deck row must use selectionFg`);
      const workRow = libRaw.split('\n').find((l) => stripAnsi(l).includes('Draft Job') && stripAnsi(l).includes('[草稿]'));
      assert.ok(workRow, `${themeId} LibraryView work row expected`);
      const workLeftPlain = stripAnsi(workRow).split('│')[1] ?? '';
      assert.ok(!workLeftPlain.includes('❯'), `${themeId} unfocused LibraryView work row must NOT show ❯: ${workLeftPlain}`);
      const workLeftRaw = workRow.slice(workRow.indexOf('['), workRow.indexOf('题') + 10);
      assert.ok(
        !workLeftRaw.includes(fgAnsi(th.selectionFg)) || th.selectionFg === th.text,
        `${themeId} unfocused LibraryView work row must not paint selectionFg on surface`,
      );
      libH.cleanup();

      const wbH = mountLive(React.createElement(WrongBookView, { host, width: 100, height: 32, isActive: true }), { cols: 100, rows: 32 });
      t.after(() => wbH.cleanup());
      const { raw: wbRaw } = await wbH.waitFor((s) => s.includes('Bridge pattern question'), 4000, `WrongBookView ${themeId}`);
      const wbRow = wbRaw.split('\n').find((l) => stripAnsi(l).includes('❯'));
      assert.ok(wbRow && wbRow.includes(bgAnsi(th.selectionBg)), `${themeId} WrongBookView selected row must use selectionBg`);
      const wbBgStart = wbRow.indexOf(bgAnsi(th.selectionBg));
      const wbInner = wbRow.slice(wbBgStart, wbRow.indexOf('[概念]', wbBgStart) + 20);
      assert.ok(wbInner.includes(fgAnsi(th.selectionFg)), `${themeId} WrongBookView selected row must use selectionFg`);
      for (const bad of forbiddenOnSel) {
        assert.ok(!wbInner.includes(fgAnsi(bad)), `${themeId} WrongBookView selected row must not paint ${bad} on selectionBg`);
      }
      wbH.cleanup();
    }
  });
});

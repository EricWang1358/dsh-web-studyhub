/* 设置 › 练习: the category in the registry, the three personal defaults the pane draws, saving at once, 恢复默认. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { nativeSelects } from './helpers/native-selects.mjs';
import { PRACTICE_DEFAULTS, PRACTICE_LIMITS } from '../lib/practice-settings.js';

const require = createRequire(import.meta.url);
const built = await build({ stdin: { contents: `export { default as PracticePane, ROUND_SIZES, NEW_CARD_ORDER_LABELS, LEECH_FAILURES, LEECH_RATES } from './ui/settings/PracticePane.jsx';
  export { SETTINGS_CATEGORIES, categoriesFor, categoryForAnchor } from './ui/settings-groups.js';
  export { setUiLanguage } from './ui/i18n.js';`, resolveDir: process.cwd() }, bundle: true, write: false, platform: 'node',
  format: 'cjs', external: ['react', 'react-dom'], plugins: [nativeSelects], loader: { '.css': 'text' }, logLevel: 'silent' });
const load = requireFn => {
  const module = { exports: {} };
  new Function('require', 'module', 'exports', built.outputFiles[0].text)(requireFn, module, module.exports);
  return module.exports;
};
const ssr = load(require), h = React.createElement, noop = () => {};
const han = /[㐀-鿿]/;
const words = html => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
const input = (html, name) => html.match(new RegExp(`<input[^>]*name="${name}"[^>]*>`))?.[0] ?? '';

test('练习 is a category of the common group with its own anchor, available on every host', async () => {
  const entry = ssr.SETTINGS_CATEGORIES.find(category => category.id === 'practice');
  assert.ok(entry);
  assert.equal(entry.group, 'common');
  assert.equal(entry.title, '练习与复习节奏');
  assert.deepEqual(entry.anchors, ['settings-practice', 'settings-data', 'settings-exam-alignment']);
  assert.equal(entry.needs, undefined);
  assert.equal(ssr.categoryForAnchor('settings-practice'), 'practice');
  assert.ok(ssr.categoriesFor({}).some(category => category.id === 'practice'));
  assert.equal(typeof (await entry.load()).default, 'function');
});

const pane = (props = {}) => renderToStaticMarkup(h(ssr.PracticePane, { data: { settings: {} }, busy: false, act: noop, ...props }));

test('nothing saved: the defaults show as the contract says, and there is nothing to reset', () => {
  ssr.setUiLanguage('zh');
  const html = pane();
  assert.match(html, /data-tour="settings-practice"/);
  assert.doesNotMatch(input(html, 'autopilot'), /checked/);
  assert.match(input(html, 'debrief'), /checked/);
  assert.match(input(html, 'rereadMarks'), /checked/, '今日 「重读 N 段」 is on by default');
  assert.equal(input(html, 'wrongbookClinic'), '', 'the contextual clinic has no setting');
  assert.match(html, /<option[^>]*value="20"[^>]*selected|<option[^>]*selected[^>]*value="20"/);
  assert.match(words(html), /每轮题数/);
  assert.match(words(html), /当前是 20 题一轮，新题最多 10 道/);
  assert.match(words(html), /自动跳下一步/);
  assert.match(words(html), /本轮点评由模型来写/);
  assert.match(html.match(/<button[^>]*>(?:(?!<\/button>).)*恢复默认/)[0], /disabled/);
});

test('the hints say what the code does: the countdowns, and the one place the practice asks the model', () => {
  ssr.setUiLanguage('zh');
  const text = words(pane());
  assert.match(text, /等 1\.5 秒自动进入下一题/);
  assert.match(text, /5 秒后自动开始建议的下一步/);
  assert.match(text, /唯一自动调用模型的地方/);
  assert.match(text, /关掉后不再调用模型/);
});

test('saved choices are shown, a size outside the list is kept, and 恢复默认 is available', () => {
  const html = pane({ data: { settings: { practice: { autopilot: true, roundSize: 25, debrief: false } } } });
  assert.match(input(html, 'autopilot'), /checked/);
  assert.doesNotMatch(input(html, 'debrief'), /checked/);
  assert.match(html, /<option[^>]*value="25"[^>]*selected|<option[^>]*selected[^>]*value="25"/);
  assert.doesNotMatch(html.match(/<button[^>]*>(?:(?!<\/button>).)*恢复默认/)[0], /disabled/);
});

test('PracticePane renders inside one shared SettingsSection with no inline styles or raw colours', () => {
  const states = [
    { lang: 'zh', data: { settings: {} } },
    { lang: 'zh', data: { settings: { practice: { autopilot: true, roundSize: 30, debrief: false, wrongbookClinic: true } } } },
    { lang: 'en', data: { settings: {} } },
  ];
  try {
    for (const { lang, data } of states) {
      ssr.setUiLanguage(lang);
      const html = pane({ data });
      assert.equal((html.match(/<fieldset\b[^>]*class="settings-section"/g) || []).length, 1, 'exactly one shared SettingsSection fieldset');
      assert.match(html, /<fieldset\b[^>]*class="settings-section"[^>]*data-tour="settings-practice"/);
      assert.match(html, /<legend class="settings-section__title">/);
      assert.match(html, /<p class="settings-section__lead">/);
      assert.doesNotMatch(html, /<style\b/i, 'no embedded raw <style> blocks in rendered PracticePane markup');
      for (const tag of html.match(/<[^>]+>/g) || []) {
        assert.doesNotMatch(tag, /\sstyle\s*=/i, `no inline styles in rendered PracticePane tag: ${tag}`);
        assert.doesNotMatch(tag, /\s(?:style|color|bgcolor|fill|stroke)\s*=\s*"[^"]*(?:#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\()/i, `no raw colour attributes in rendered PracticePane tag: ${tag}`);
      }
    }
  } finally {
    ssr.setUiLanguage('zh');
  }
});

test('English: every word of the pane is translated', () => {
  ssr.setUiLanguage('en');
  try {
    for (const data of [{ settings: {} }, { settings: { practice: { autopilot: true, roundSize: 30, debrief: false } } }]) assert.doesNotMatch(words(pane({ data })), han);
    assert.match(words(pane()), /Auto-advance/);
    assert.match(words(pane()), /questions per round/i);
  } finally { ssr.setUiLanguage('zh'); }
});

/* ---------- saving ---------- */

let active;
const hook = initial => { const index = active.cursor++; if (!(index in active.slots)) active.slots[index] = initial(); return [index, active.slots[index]]; };
const hooks = { ...React,
  useState: initial => { const owner = active, [index, value] = hook(() => typeof initial === 'function' ? initial() : initial);
    return [value, next => { owner.slots[index] = typeof next === 'function' ? next(owner.slots[index]) : next; }]; },
  useContext: () => null, useRef: value => hook(() => ({ current: value }))[1], useId: () => hook(() => `field-${active.cursor}`)[1],
  useInsertionEffect: () => {}, useEffect: (callback, deps) => { const [, slot] = hook(() => ({ deps: undefined, cleanup: null }));
    if (!slot.deps || deps.some((value, index) => value !== slot.deps[index])) { active.effects.push(() => { slot.cleanup?.(); slot.cleanup = callback(); }); slot.deps = deps; } },
};
const live = load(name => name === 'react' ? hooks : require(name));
function editor(component, props) {
  let current = props;
  const owner = { cursor: 0, slots: [], effects: [] };
  return { render(next = {}) { current = { ...current, ...next }; owner.cursor = 0; active = owner; try { return component(current); } finally { active = null; } },
    effects() { owner.effects.splice(0).forEach(callback => callback()); },
    dismiss() { for (const slot of owner.slots) slot?.cleanup?.(); } };
}
const find = (tree, predicate) => {
  if (!tree || typeof tree !== 'object') return null;
  if (predicate(tree)) return tree;
  for (const child of React.Children.toArray(tree.props?.children)) { const match = find(child, predicate); if (match) return match; }
  return null;
};
const named = (view, name) => find(view.render(), node => node.props?.name === name);
const button = (view, label) => find(view.render(), node => node.props?.onClick && node.props.children === label);
const paneView = (extra = {}) => {
  const calls = [], act = async (action, args, after, options) => {
    calls.push([action, args, options]);
    if (extra.fail) throw new Error(extra.fail);
    const result = action.endsWith('reset') ? { ...PRACTICE_DEFAULTS } : { ...PRACTICE_DEFAULTS, ...args.patch };
    await after?.(result, { isCurrent: () => true });
    return result;
  };
  const view = editor(live.PracticePane, { data: extra.data ?? { settings: {} }, busy: false, act });
  view.render(); view.effects();
  return { view, calls };
};

test('PracticePane switches save just their own practice field at once without waiting for the library', async () => {
  const { view, calls } = paneView();
  await named(view, 'autopilot').props.onChange(true);
  assert.deepEqual(calls.map(call => call.slice(0, 2)), [['settings.practice.set', { patch: { autopilot: true } }]]);
  assert.equal(calls[0][2].rethrow, true, 'a refusal reaches the pane');
  assert.equal(named(view, 'autopilot').props.checked, true);
  await named(view, 'debrief').props.onChange(false);
  assert.deepEqual(calls[1].slice(0, 2), ['settings.practice.set', { patch: { debrief: false } }]);
  assert.equal(named(view, 'debrief').props.checked, false);
  await named(view, 'rereadMarks').props.onChange(false);
  assert.deepEqual(calls[2].slice(0, 2), ['settings.practice.set', { patch: { rereadMarks: false } }]);
  assert.equal(named(view, 'autopilot').props.checked, true, 'the earlier choice stays');
});

test('the round size select offers the sizes and saves a number', async () => {
  const { view, calls } = paneView();
  assert.deepEqual(named(view, 'roundSize').props.options.map(option => option.value), ssr.ROUND_SIZES.map(String));
  await named(view, 'roundSize').props.onChange('30');
  assert.deepEqual(calls[0].slice(0, 2), ['settings.practice.set', { patch: { roundSize: 30 } }]);
  assert.equal(named(view, 'roundSize').props.value, '30');
});

test('a refused save puts the control back and says why', async () => {
  const { view } = paneView({ fail: '练习设置无效' });
  await named(view, 'autopilot').props.onChange(true);
  assert.equal(named(view, 'autopilot').props.checked, false);
  assert.ok(find(view.render(), node => node.props?.role === 'alert'));
});

test('dismissing the practice pane during a pending save leaves the reopened pane on the host snapshot', async () => {
  let refuse;
  const props = { data: { settings: {} }, busy: false, act: () => new Promise((_resolve, reject) => { refuse = reject; }) };
  const opened = editor(live.PracticePane, props);
  opened.render(); opened.effects();
  const pending = named(opened, 'autopilot').props.onChange(true);
  assert.equal(named(opened, 'autopilot').props.checked, true);
  opened.dismiss();
  refuse(new Error('Save refused by host'));
  await pending;
  assert.equal(find(opened.render(), node => node.props?.role === 'alert'), null);
  const reopened = editor(live.PracticePane, props);
  assert.equal(named(reopened, 'autopilot').props.checked, false);
});

test('恢复默认 forgets the saved choices', async () => {
  const { view, calls } = paneView({ data: { settings: { practice: { autopilot: true } } } });
  await button(view, '恢复默认').props.onClick();
  assert.deepEqual(calls[0].slice(0, 2), ['settings.practice.reset', {}]);
});

/* ---------- 顽固题 (#884): the two thresholds, off the main path ---------- */

test('顽固题: the two thresholds are plain selects with the defaults, choices inside the limits, and the saved values shown', () => {
  ssr.setUiLanguage('zh');
  const html = pane();
  assert.match(words(html), /多少次答错算顽固题/);
  assert.match(words(html), /最近几次里答错的占多少算顽固题/);
  assert.match(html, /<option[^>]*value="4"[^>]*selected|<option[^>]*selected[^>]*value="4"/);
  assert.match(html, /<option[^>]*value="60"[^>]*selected|<option[^>]*selected[^>]*value="60"/);
  for (const [key, choices] of [['leechFailures', ssr.LEECH_FAILURES], ['leechRate', ssr.LEECH_RATES]]) {
    const { min, max } = PRACTICE_LIMITS[key];
    assert.ok(choices.includes(PRACTICE_DEFAULTS[key]), `${key}: the default is a choice`);
    assert.ok(choices.every(value => value >= min && value <= max), `${key}: every choice is inside the limits`);
  }
  const saved = pane({ data: { settings: { practice: { leechFailures: 6, leechRate: 80 } } } });
  assert.match(saved, /<option[^>]*value="6"[^>]*selected|<option[^>]*selected[^>]*value="6"/);
  assert.match(saved, /<option[^>]*value="80"[^>]*selected|<option[^>]*selected[^>]*value="80"/);
});

test('顽固题: the hint says what the numbers mean, with the window the settings hold', () => {
  ssr.setUiLanguage('zh');
  assert.match(words(pane()), /最近 5 次/);
  assert.match(words(pane({ data: { settings: { practice: { leechWindow: 8 } } } })), /最近 8 次/);
});

test('顽固题: choosing saves just that number at once', async () => {
  const { view, calls } = paneView();
  await named(view, 'leechFailures').props.onChange('6');
  assert.deepEqual(calls[0].slice(0, 2), ['settings.practice.set', { patch: { leechFailures: 6 } }]);
  assert.equal(named(view, 'leechFailures').props.value, '6');
  await named(view, 'leechRate').props.onChange('80');
  assert.deepEqual(calls[1].slice(0, 2), ['settings.practice.set', { patch: { leechRate: 80 } }]);
  assert.equal(named(view, 'leechFailures').props.value, '6', 'the earlier choice stays');
});

test('顽固题: English words, and a saved value outside the choices is kept', () => {
  ssr.setUiLanguage('en');
  try {
    assert.doesNotMatch(words(pane()), han);
    assert.match(words(pane()), /stubborn/i);
  } finally { ssr.setUiLanguage('zh'); }
  assert.match(pane({ data: { settings: { practice: { leechFailures: 7 } } } }), /<option[^>]*value="7"[^>]*selected|<option[^>]*selected[^>]*value="7"/);
});

test('新题出场顺序 (#976): defaults to reading order, offers focus and shuffle, saves at once, and translates cleanly', async () => {
  ssr.setUiLanguage('zh');
  const html = pane();
  assert.match(words(html), /新题出场顺序/);
  assert.match(words(html), /按资料顺序（从前往后）/);
  assert.match(html, /<option[^>]*value="reading"[^>]*selected|<option[^>]*selected[^>]*value="reading"/);
  const savedFocus = pane({ data: { settings: { practice: { newCardOrder: 'focus' } } } });
  assert.match(savedFocus, /<option[^>]*value="focus"[^>]*selected|<option[^>]*selected[^>]*value="focus"/);
  assert.doesNotMatch(savedFocus.match(/<button[^>]*>(?:(?!<\/button>).)*恢复默认/)[0], /disabled/);

  const { view, calls } = paneView();
  assert.deepEqual(named(view, 'newCardOrder').props.options.map(option => option.value), ['reading', 'focus', 'shuffle']);
  await named(view, 'newCardOrder').props.onChange('shuffle');
  assert.deepEqual(calls[0].slice(0, 2), ['settings.practice.set', { patch: { newCardOrder: 'shuffle' } }]);
  assert.equal(named(view, 'newCardOrder').props.value, 'shuffle');

  ssr.setUiLanguage('en');
  try {
    assert.doesNotMatch(words(pane({ data: { settings: { practice: { newCardOrder: 'focus' } } } })), han);
    assert.match(words(pane()), /New-question order/i);
  } finally { ssr.setUiLanguage('zh'); }
});

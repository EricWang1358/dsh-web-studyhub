/* 设置 › 引导 (3.7 guidance, step 0): the category, the master switch (what it hides and leaves, said exactly), every registered item with its state,
   再显示一次 and 重新显示全部提示 with toasts that only promise what can happen (master off, an item switched off, a library with its own deck), in both
   languages, with a blocked storage, and the clicks (they change only the registered keys). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { nativeSelects } from './helpers/native-selects.mjs';

const require = createRequire(import.meta.url);
const built = await build({ stdin: { contents: `export { default as GuidancePane } from './ui/settings/GuidancePane.jsx';
  export { SETTINGS_CATEGORIES, categoriesFor, categoryForAnchor } from './ui/settings-groups.js';
  export { GUIDANCE_ITEMS, guidanceItemsFor } from './ui/guidance/registry.js';
  export { GUIDANCE_KEY } from './ui/guidance/budget.js';
  export { setUiLanguage } from './ui/i18n.js';`, resolveDir: process.cwd() }, bundle: true, write: false, platform: 'node',
  format: 'cjs', external: ['react', 'react-dom'], plugins: [nativeSelects], loader: { '.css': 'text' }, logLevel: 'silent' });
const load = requireFn => {
  const module = { exports: {} };
  new Function('require', 'module', 'exports', built.outputFiles[0].text)(requireFn, module, module.exports);
  return module.exports;
};
const ssr = load(require), h = React.createElement;
const han = /[㐀-鿿]/;
const words = html => html.replace(/<[^>]*>/g, ' ').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/\s+/g, ' ');
const esc = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return { map, get length() { return map.size; }, key: i => [...map.keys()][i] ?? null, getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); }, removeItem: k => { map.delete(k); } };
}
const storagesOf = (initial) => ({ local: memoryStorage(initial), session: memoryStorage() });
const pane = (storages, props = {}) => renderToStaticMarkup(h(ssr.GuidancePane, { storages, ...props }));
const rowOf = (html, id) => html.match(new RegExp(`<li[^>]*data-guidance-item="${esc(id)}"[\\s\\S]*?</li>`))[0];
const SEEN = { 'study-welcome:/lib': 'dismissed', 'study-reader-hints': JSON.stringify(['pdf-page']), 'study-setup-done:/lib:Cloud': '1' };
const OWN_DECK = { decks: [{ id: 'mine', title: 'Mine' }] };
const OFF = { [ssr.GUIDANCE_KEY]: JSON.stringify({ off: true }) };

test('引导 is a section of the once group (inside 学习画像与引导) with its own anchor, on every host', async () => {
  const entry = ssr.SETTINGS_CATEGORIES.find(category => category.sections.some(section => section.id === 'guidance'));
  assert.ok(entry);
  assert.equal(entry.group, 'once');
  assert.equal(entry.title, '学习画像与引导');
  const section = entry.sections.find(item => item.id === 'guidance');
  assert.deepEqual(section.anchors, ['settings-guidance']);
  assert.equal(section.needs, undefined, '引导 shows on every host');
  assert.equal(ssr.categoryForAnchor('settings-guidance'), 'profile');
  assert.ok(ssr.categoriesFor({}).some(category => category.id === 'profile'));
  assert.equal(typeof (await section.load()).default, 'function');
});

test('nothing seen: the master switch is on and says exactly what it hides and leaves; one primary button (disabled); a row per item', () => {
  ssr.setUiLanguage('zh');
  const html = pane(storagesOf());
  assert.match(html, /data-tour="settings-guidance"/);
  const master = html.match(/<input[^>]*name="guidanceOn"[^>]*>/)[0];
  assert.match(master, /checked/);
  assert.match(master, /role="switch"/);
  assert.match(words(html), /显示引导提示/);
  // The master switch hint summarizes proactive entries by category and names what stays visible.
  const hint = words(html).match(/关掉后，[^。]*。/)[0];
  assert.ok(hint.includes('下方标有「主动出现」的提示与提醒都不再自动出现'), hint);
  assert.deepEqual(ssr.GUIDANCE_ITEMS.filter(item => item.proactive).map(item => item.id).sort(),
    ['book.moves', 'library.topic-groups', 'practice.chapter-basics', 'practice.fix-first', 'practice.help-first', 'practice.prereq-first', 'reader.original-notice', 'reader.page-presets', 'reader.pdf-page', 'skeleton.archify'], 'proactive entries stay in sync');
  for (const phrase of ['首页的入门三步', '「下一步」卡', '模型设置的引导', '出错与空页面的说明', '课程准备「全部完成」']) assert.ok(hint.includes(phrase), `${phrase} stays`);
  const primaries = html.match(/<button[^>]*sh-btn--primary[^>]*>/g) || [];
  assert.equal(primaries.length, 1, 'one primary button on the page');
  assert.match(primaries[0], /disabled/);
  assert.match(words(html), /现在没有可以重新显示的提示/);
  const listed = ssr.guidanceItemsFor();
  assert.equal((html.match(/data-guidance-item="/g) || []).length, listed.length);
  assert.doesNotMatch(html, /Jev/);
  assert.doesNotMatch(html, /功能导览看到哪一步/, 'the tour resume point is not listed');
  for (const item of listed) {
    const row = rowOf(html, item.id);
    assert.match(words(row), new RegExp(esc(item.trigger.slice(0, 8))), `${item.id}: the trigger in plain words`);
    assert.match(row, /data-guidance-state="unseen"/);
    assert.equal(/role="switch"/.test(row), item.proactive, `${item.id}: a switch only for what appears by itself`);
    assert.doesNotMatch(row, /再显示一次/, `${item.id}: nothing to bring back, no button`);
  }
  assert.doesNotMatch(html, /data-guidance="no-storage"|data-guidance="master-off"/);
});

test('seen items: the state says so, 再显示一次 and the reset are on, the count is said', () => {
  ssr.setUiLanguage('zh');
  const html = pane(storagesOf(SEEN));
  assert.equal((html.match(/data-guidance-state="seen"/g) || []).length, 3);
  assert.match(words(html), /有 3 项可以重新显示/);
  assert.doesNotMatch(html.match(/<button[^>]*sh-btn--primary[^>]*>/)[0], /disabled/);
  assert.match(rowOf(html, 'first-run.later'), /aria-label="再显示一次：首页的入门三步"/, 'the button says which item');
  assert.equal((html.match(/aria-label="再显示一次：/g) || []).length, 3, 'a button only where something was seen');
});

test('a library with its own deck: 入门三步 cannot come back, so it is not counted, has no button, and says why', () => {
  ssr.setUiLanguage('zh');
  const html = pane(storagesOf(SEEN), { data: OWN_DECK });
  const row = rowOf(html, 'first-run.later');
  assert.match(row, /data-guidance-state="seen"/);
  assert.doesNotMatch(row, /再显示一次/);
  assert.match(words(row), /这个学习库已经有自己的题组，入门三步不会再出现/);
  assert.match(words(html), /有 2 项可以重新显示/);
});

test('own deck, 入门三步 and one other item seen: the summary counts what can be brought back, and says so', () => {
  const stored = { 'study-welcome:/lib': 'dismissed', 'study-reader-hints': JSON.stringify(['pdf-page']) };
  ssr.setUiLanguage('zh');
  const html = pane(storagesOf(stored), { data: OWN_DECK });
  assert.equal((html.match(/data-guidance-state="seen"/g) || []).length, 2, 'two rows carry 已看过');
  assert.match(words(html), /有 1 项可以重新显示。/, 'the number is what the sentence says it counts');
  assert.equal((html.match(/aria-label="再显示一次：/g) || []).length, 1, 'one button, for the one that can come back');
  ssr.setUiLanguage('en');
  try { assert.match(words(pane(storagesOf(stored), { data: OWN_DECK })), /1 can be brought back\./); } finally { ssr.setUiLanguage('zh'); }
});

test('experiments: the Jev walk-through only with the experiments switch AND the system component; hidden, it is not counted', () => {
  ssr.setUiLanguage('zh');
  const seenJev = { 'study-jev-guide-seen': '1' };
  const shown = pane(storagesOf(seenJev), { data: { experimental: true }, capabilities: { system: true } });
  assert.match(rowOf(shown, 'jev.guide'), /data-guidance-state="seen"/);
  for (const props of [{}, { data: { experimental: true } }, { capabilities: { system: true } }]) {
    const hidden = pane(storagesOf(seenJev), props);
    assert.doesNotMatch(hidden, /jev/i, JSON.stringify(props));
    assert.match(words(hidden), /现在没有可以重新显示的提示/, 'a hidden experiment is not counted');
  }
});

test('master switch off: the reason sits right under it and each disabled item switch points to it (aria-describedby)', () => {
  ssr.setUiLanguage('zh');
  const html = pane(storagesOf(OFF));
  assert.doesNotMatch(html.match(/<input[^>]*name="guidanceOn"[^>]*>/)[0], /checked/);
  const note = html.match(/<p[^>]*data-guidance="master-off"[^>]*>/)[0];
  const id = note.match(/id="([^"]+)"/)[1];
  assert.ok(html.indexOf(note) < html.indexOf('data-guidance="reset-all"'), 'the reason is under the master switch, above the list');
  assert.match(words(html), /下面每一项才按自己的开关显示/);
  for (const item of ssr.guidanceItemsFor().filter(entry => entry.proactive)) {
    const input = html.match(new RegExp(`<input[^>]*name="guidance-${esc(item.id)}"[^>]*>`))[0];
    assert.doesNotMatch(input, /checked/);
    assert.match(input, /disabled/);
    assert.match(input, new RegExp(`aria-describedby="${esc(id)}(?: [^"]*)?"`), `${item.id} points to the reason`);
  }
});

test('a browser without storage: the page renders, warns that nothing is kept, and never throws', () => {
  ssr.setUiLanguage('zh');
  const html = pane({ local: null, session: null });
  assert.match(html, /data-guidance="no-storage"/);
  assert.match(html.match(/<input[^>]*name="guidanceOn"[^>]*>/)[0], /checked/, 'the default stays');
});

test('GuidancePane in English: every word of the guidance settings pane is translated', () => {
  ssr.setUiLanguage('en');
  try {
    for (const initial of [{}, SEEN, OFF]) assert.doesNotMatch(words(pane(storagesOf(initial))), han);
    assert.doesNotMatch(words(pane(storagesOf(SEEN), { data: OWN_DECK })), han);
    assert.doesNotMatch(words(pane({ local: null, session: null })), han);
    assert.match(words(pane(storagesOf())), /Show guidance tips/);
    assert.match(words(pane(storagesOf())), /The first three steps on the home page/);
  } finally { ssr.setUiLanguage('zh'); }
});

test('the pane renders shared SettingsSection, Switch, and Tooltip primitives with no native title= or inline styles', () => {
  ssr.setUiLanguage('zh');
  const html = pane(storagesOf(SEEN));
  // SettingsSection renders <fieldset class="settings-section"> with <legend class="settings-section__title">.
  const sections = [...html.matchAll(/<fieldset[^>]*class="[^"]*settings-section[^"]*"[^>]*>[\s\S]*?<legend[^>]*class="[^"]*settings-section__title[^"]*"[^>]*>([^<]+)<\/legend>/g)];
  assert.deepEqual(sections.map(match => match[1]), ['引导', 'AI 带学', '每一项提示']);
  // Switch renders role="switch" checkbox inputs for the master switch and every proactive item.
  const switches = [...html.matchAll(/<input\b[^>]*role="switch"[^>]*>/g)].map(match => match[0]);
  const proactiveCount = ssr.guidanceItemsFor().filter(item => item.proactive).length;
  assert.equal(switches.length, 1 + proactiveCount, 'master switch + one switch per proactive item');
  for (const tag of switches) assert.match(tag, /type="checkbox"/);
  // Tooltip renders role="tooltip" with the proactive explanation and links its keyboard-focusable anchor via aria-describedby.
  const tooltips = [...html.matchAll(/<[^>]*role="tooltip"[^>]*>([^<]*)<\/[^>]+>/g)].map(match => ({
    tag: match[0],
    id: match[0].match(/id="([^"]+)"/)?.[1] || '',
    text: match[1],
  }));
  const proactiveTip = tooltips.find(tip => /没有点它也会出现/.test(tip.text));
  assert.ok(proactiveTip && proactiveTip.id, 'proactive badge carries a rendered Tooltip with an id');
  assert.match(html, new RegExp(`aria-describedby="[^"]*${esc(proactiveTip.id)}[^"]*"`));
  // No native title tooltips, no inline style attributes, and no legacy 主对话 wording.
  assert.doesNotMatch(html, /\stitle="/, 'no native title tooltip on rendered controls');
  assert.doesNotMatch(html, /\sstyle="/, 'no inline style attributes on rendered pane');
  assert.doesNotMatch(words(html), /主对话/);
});

/* ---------- the clicks ---------- */

let active;
const hook = initial => { const index = active.cursor++; if (!(index in active.slots)) active.slots[index] = initial(); return [index, active.slots[index]]; };
const toasts = [];
const hooks = { ...React,
  useState: initial => { const owner = active, [index, value] = hook(() => typeof initial === 'function' ? initial() : initial);
    return [value, next => { owner.slots[index] = typeof next === 'function' ? next(owner.slots[index]) : next; }]; },
  useContext: () => ({ success: text => toasts.push(['success', text]), info: text => toasts.push(['info', text]), show() {}, warning() {}, error() {}, dismiss() {} }),
  useRef: value => hook(() => ({ current: value }))[1], useId: () => hook(() => `field-${active.cursor}`)[1], useInsertionEffect: () => {}, useEffect: () => {},
};
const live = load(name => name === 'react' ? hooks : require(name));
function view(props) {
  const owner = { cursor: 0, slots: [] };
  return () => { owner.cursor = 0; active = owner; try { return live.GuidancePane(props); } finally { active = null; } };
}
const find = (tree, predicate) => {
  if (!tree || typeof tree !== 'object') return null;
  if (predicate(tree)) return tree;
  for (const child of React.Children.toArray(tree.props?.children)) { const match = find(child, predicate); if (match) return match; }
  return null;
};
const lastToast = () => toasts.at(-1)?.[1] ?? '';

test('重新显示全部提示 clears the seen items only, says honestly when they appear, and opens nothing', () => {
  live.setUiLanguage('zh');
  toasts.length = 0;
  const storages = storagesOf({ ...SEEN, 'study-ui-language': 'zh', 'study-tour:/lib': '{"stepId":"practice"}' });
  const render = view({ storages });
  find(render(), node => node.props?.['data-guidance'] === 'reset-all').props.onClick();
  for (const key of Object.keys(SEEN)) assert.equal(storages.local.getItem(key), null, `${key} cleared`);
  assert.equal(storages.local.getItem('study-ui-language'), 'zh');
  assert.equal(storages.local.getItem('study-tour:/lib'), '{"stepId":"practice"}', 'a paused tour keeps its resume point');
  assert.equal(toasts.length, 1);
  assert.equal(lastToast(), '已重新显示 3 项：「首页的入门三步」、「课程准备「全部完成」」、「提问的是哪一页」。它们不会马上弹出来，而是在各自该出现的时候再出现。');
  assert.equal(find(render(), node => node.props?.['data-guidance'] === 'reset-all').props.disabled, true, 'nothing left to bring back');
});

test('master switch off: the reset says which items stay hidden until it is on (and only when a proactive item was cleared)', () => {
  live.setUiLanguage('zh');
  toasts.length = 0;
  const render = view({ storages: storagesOf({ ...SEEN, ...OFF }) });
  find(render(), node => node.props?.['data-guidance'] === 'reset-all').props.onClick();
  assert.match(lastToast(), /其中「提问的是哪一页」要等「显示引导提示」打开后才会出现。$/);
  toasts.length = 0;
  const quiet = view({ storages: storagesOf({ 'study-welcome:/lib': 'dismissed', ...OFF }) });
  find(quiet(), node => node.props?.['data-guidance'] === 'reset-all').props.onClick();
  assert.doesNotMatch(lastToast(), /显示引导提示/, 'nothing proactive was cleared: no caveat');
  toasts.length = 0;
  const one = view({ storages: storagesOf({ 'study-reader-hints': JSON.stringify(['pdf-page']), ...OFF }) });
  find(one(), node => node.props?.['aria-label'] === '再显示一次：提问的是哪一页').props.onClick();
  assert.equal(lastToast(), '「提问的是哪一页」已重置，但「显示引导提示」现在关着；打开后，下次在原始 PDF 旁提问时会再出现。');
});

test('an item switched off: 再显示一次 and the reset say its own switch keeps it hidden', () => {
  live.setUiLanguage('zh');
  toasts.length = 0;
  const stored = { 'study-original-notice': JSON.stringify(['doc-1']), [ssr.GUIDANCE_KEY]: JSON.stringify({ muted: ['reader.original-notice'] }) };
  const render = view({ storages: storagesOf(stored) });
  find(render(), node => node.props?.['aria-label'] === '再显示一次：「补全原文件」的说明').props.onClick();
  assert.equal(lastToast(), '「「补全原文件」的说明」已重置，但它自己的开关现在关着；打开后，下次打开只保存了文字的资料时会再出现。');
  toasts.length = 0;
  const all = view({ storages: storagesOf(stored) });
  find(all(), node => node.props?.['data-guidance'] === 'reset-all').props.onClick();
  assert.match(lastToast(), /「「补全原文件」的说明」自己的开关关着，打开后才会出现。$/);
});

test('a library with its own deck: the reset leaves 入门三步 alone and does not promise it', () => {
  live.setUiLanguage('zh');
  toasts.length = 0;
  const storages = storagesOf(SEEN);
  const render = view({ storages, data: OWN_DECK });
  find(render(), node => node.props?.['data-guidance'] === 'reset-all').props.onClick();
  assert.equal(storages.local.getItem('study-welcome:/lib'), 'dismissed', 'kept: it cannot come back here anyway');
  assert.doesNotMatch(lastToast(), /入门三步/);
  assert.match(lastToast(), /已重新显示 2 项/);
});

test('English toasts quote the titles and agree in number', () => {
  live.setUiLanguage('en');
  try {
    toasts.length = 0;
    const one = view({ storages: storagesOf({ 'study-reader-hints': JSON.stringify(['pdf-page']), ...OFF }) });
    find(one(), node => node.props?.['data-guidance'] === 'reset-all').props.onClick();
    assert.equal(lastToast(), 'Brought back: “Which page you are asking about”. It does not pop up now; it appears again at its own moment. “Which page you are asking about” waits until “Show guidance tips” is on.');
    toasts.length = 0;
    const two = view({ storages: storagesOf({ 'study-reader-hints': JSON.stringify(['pdf-page', 'page-presets']), ...OFF }) });
    find(two(), node => node.props?.['data-guidance'] === 'reset-all').props.onClick();
    assert.match(lastToast(), /^2 brought back: “Which page you are asking about”, “Preset questions and Send to the main chat”\. .* wait until “Show guidance tips” is on\.$/);
    toasts.length = 0;
    const both = view({ storages: storagesOf({ 'study-reader-hints': JSON.stringify(['pdf-page']), [ssr.GUIDANCE_KEY]: JSON.stringify({ off: true, muted: ['reader.pdf-page'] }) }) });
    find(both(), node => node.props?.['aria-label'] === 'Show again: Which page you are asking about').props.onClick();
    assert.equal(lastToast(), '“Which page you are asking about” is reset, but “Show guidance tips” and its own switch are both off; once both are on, it appears again the next time you ask beside the original PDF.');
  } finally { live.setUiLanguage('zh'); }
});

test('the master switch and an item switch write the one guidance key; 再显示一次 clears one item; a refused write says nothing changed', () => {
  live.setUiLanguage('zh');
  toasts.length = 0;
  const storages = storagesOf(SEEN);
  const render = view({ storages });
  find(render(), node => node.props?.name === 'guidanceOn').props.onChange(false);
  assert.equal(JSON.parse(storages.local.getItem(ssr.GUIDANCE_KEY)).off, true);
  assert.match(lastToast(), /^引导提示已关闭：下方标有「主动出现」的提示与提醒将不再自动出现。$/);
  assert.equal(find(render(), node => node.props?.name === 'guidance-reader.pdf-page').props.disabled, true);
  find(render(), node => node.props?.name === 'guidanceOn').props.onChange(true);
  find(render(), node => node.props?.name === 'guidance-library.topic-groups').props.onChange(false);
  assert.deepEqual(JSON.parse(storages.local.getItem(ssr.GUIDANCE_KEY)).muted, ['library.topic-groups']);
  assert.equal(find(render(), node => node.props?.name === 'guidance-library.topic-groups').props.checked, false);
  find(render(), node => node.props?.['aria-label'] === '再显示一次：首页的入门三步').props.onClick();
  assert.equal(storages.local.getItem('study-welcome:/lib'), null);
  assert.equal(storages.local.getItem('study-setup-done:/lib:Cloud'), '1', 'only that item');
  assert.equal(lastToast(), '「首页的入门三步」：还没有自己的题组时，下次打开学习库首页时会再出现。');
  const full = storagesOf(SEEN); full.local.setItem = () => { throw new Error('full'); };
  const refused = view({ storages: full });
  find(refused(), node => node.props?.name === 'guidanceOn').props.onChange(false);
  assert.ok(find(refused(), node => node.props?.role === 'alert' && /这次的改动没有生效/.test(node.props.children)));
});

import test from 'node:test';
import { warmSettingsPanes } from './helpers/settings-panes.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseCss } from '../scripts/qa/guardrail-baseline.mjs';
import { readAppSource } from './helpers/app-source.mjs';
import { inApp } from './helpers/fake-app.mjs';

/* Settings by when a setting is touched (docs/feature-tiers.md): 常用 (language, appearance, the model: touched whenever
   something is off) and 一次性设置 (keys, search extension, MinerU, audio, courses, import and backup: set once). A group is
   closed while what the library needs is set up, and open, with a plain marker, when something is missing. Deep links
   (the audio key, the search extension) and the tour open what they point at; every data-tour anchor stays. */
const han = /[㐀-鿿]/;
const require = createRequire(import.meta.url);
const compiled = await build({
  stdin: { contents: `export { settingsGroupState, SETTINGS_GROUPS, categoriesFor, categoryForAnchor } from './ui/settings-groups.js';
    export { default as Settings, SettingsNav } from './ui/Settings.jsx';
    export { CourseList } from './ui/CourseSettings.jsx';
    export { AppContext } from './ui/app/app-context.js';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { OnboardingPanel } from './ui/tour/SampleControls.jsx';
    export { setUiLanguage } from './ui/i18n.js';`, resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react'], loader: { '.css': 'text' }, logLevel: 'silent',
});
const mod = { exports: {} };
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(require, mod, mod.exports);
const { settingsGroupState, SETTINGS_GROUPS, categoriesFor, categoryForAnchor, Settings, SettingsNav, setUiLanguage } = mod.exports;
const h = React.createElement;
const noop = () => {};
await warmSettingsPanes(Settings);
const defaults = { request_retention: 0.9, maximum_interval: 36500 };

const big = () => Array.from({ length: 320 }, (_, i) => ({ id: `b${i}`, title: `Book · p.${i + 1}`, text: 'x', courses: ['A'],
  document: { id: 'a'.repeat(64), materialId: `document-${'a'.repeat(64)}-pdf`, format: 'pdf', page: i + 1, totalPages: 320, extractionVersion: 2 } }));
const data = (extra = {}) => ({ root: 'D:\\Study\\library', settings: { ...defaults }, sources: [], decks: [], drafts: [], courses: [], model: { ready: true }, focus: { mode: 'class', course: 'A', courses: [{ name: 'A' }] }, ...extra });
const all = { audio: { configured: true }, mineru: { configured: true }, retrieval: { status: { extension: { installed: true, canInstall: true }, companion: { running: true } }, plan: null } };

test('three groups, in this order, each with a plain title (the page draws only the title: nothing else is kept for a group)', () => {
  assert.deepEqual(SETTINGS_GROUPS.map((group) => [group.id, group.title]), [['common', '常用'], ['once', '课程与扩展'], ['advanced', '高级']]);
  for (const group of SETTINGS_GROUPS) assert.deepEqual(Object.keys(group), ['id', 'title'], group.id);
});

test('everything the library needs is set up: nothing is marked', () => {
  const state = settingsGroupState({ data: data({ sources: [{ id: 'n', title: 'Note', text: 't', courses: ['A'] }] }), status: all });
  assert.deepEqual(state.common, { missing: [] });
  assert.deepEqual(state.once, { missing: [] });
});

test('no AI model: the common group says the model is not set up', () => {
  const state = settingsGroupState({ data: data({ model: { ready: false } }), status: all });
  assert.deepEqual(state.common, { missing: ['model'] });
});

test('what only a feature the library already uses needs is marked: audio for recordings, MinerU for a book, search for a big book', () => {
  const audio = settingsGroupState({ data: data({ sources: [{ id: 'a1', title: 'Lecture', text: 't', courses: ['A'], audio: { fileName: 'l.m4a' } }] }), status: { ...all, audio: { configured: false } } });
  assert.deepEqual(audio.once, { missing: ['materials'] });
  const noAudioUse = settingsGroupState({ data: data(), status: { ...all, audio: { configured: false } } });
  assert.deepEqual(noAudioUse.once, { missing: [] }, 'a library with no recordings has no use for a transcription key');
  const book = settingsGroupState({ data: data({ sources: big() }), status: { ...all, mineru: { configured: false } } });
  assert.deepEqual(book.once.missing, ['materials']);
  const search = settingsGroupState({ data: data({ sources: big().map((page) => ({ ...page, document: { ...page.document, origin: 'converted', converter: 'mineru', chapter: { index: 0, title: 'One', level: 1 } } })) }),
    status: { ...all, retrieval: { status: { extension: { installed: false, canInstall: true } }, plan: null } } });
  assert.deepEqual(search.once.missing, ['materials']);
});

test('a status that has not arrived yet marks nothing; the state names what is missing and nothing else (groups no longer fold)', () => {
  const unknown = settingsGroupState({ data: data({ sources: big() }), status: {} });
  assert.deepEqual(unknown.once.missing, []);
  const missingModel = settingsGroupState({ data: data({ model: { ready: false } }), status: all });
  assert.deepEqual(missingModel.common, { missing: ['model'] });
  for (const group of Object.values(missingModel)) assert.deepEqual(Object.keys(group), ['missing']);
});

test('the category list sits under the three group headings, marks the selected one and says in words which need attention', () => {
  setUiLanguage('zh');
  const available = categoriesFor({ audio: true, generation: true, system: true });
  const html = renderToStaticMarkup(h(SettingsNav, { available, active: 'materials', missing: ['model', 'materials'], onSelect: noop }));
  assert.match(html, /<nav class="[^"]*\bsettings-nav\b[^"]*"[^>]*aria-label="设置分类"/);
  assert.match(html, /<nav class="[^"]*\bsh-fade-x\b/, 'the narrow strip fades its scrolled edge (#747)');
  for (const group of SETTINGS_GROUPS) assert.match(html, new RegExp(`<p class="settings-nav__label">${group.title}</p>`));
  assert.equal((html.match(/class="settings-nav__item"/g) || []).length, available.length);
  assert.match(html, /data-category="materials"[^>]*aria-current="page"|aria-current="page"[^>]*data-category="materials"/);
  assert.equal((html.match(/aria-current="page"/g) || []).length, 1);
  assert.equal((html.match(/class="settings-nav__todo">待设置</g) || []).length, 2, 'one marker per category that needs attention, in words');
  setUiLanguage('en');
  try {
    const english = renderToStaticMarkup(h(SettingsNav, { available, active: 'model', missing: ['model'], onSelect: noop }));
    assert.doesNotMatch(english, han);
    for (const word of ['Everyday', 'Courses and extensions', 'Advanced', 'To set up', 'Settings categories']) assert.match(english, new RegExp(word));
  } finally { setUiLanguage('zh'); }
});

const page = (props = {}, app) => {
  const view = props.data || data();
  return renderToStaticMarkup(inApp(mod.exports, h(Settings, { settings: { ...defaults }, setSettings: noop, legacy: '', setLegacy: noop, exportData: noop, onRestored: noop,
    initialProfile: { consent: true, goal: 'exam', summary: '', signals: {}, ready: 0 }, ...props, data: view }), { data: view, call: noop, act: noop, app }));
};

test('the page is the category list and ONE category: the first one by default, the one a deep link points at, everything for the tour', () => {
  setUiLanguage('zh');
  const appearance = { language: 'zh', onLanguage: noop, theme: 'dark', themes: [['auto', '跟随系统'], ['dark', '深色'], ['light', '浅色']], onTheme: noop };
  const first = page({ appearance });
  assert.match(first, /<div class="settings-layout">/);
  assert.match(first, /class="settings-pane"/);
  assert.match(first, /界面语言/, 'the first category is the interface');
  assert.doesNotMatch(first, /数据备份与恢复|间隔复习 · FSRS-6/, 'the other categories are not on the page');
  // No folded groups of settings any more; the one fold is 更多外观选项 inside the appearance section (#679), which keeps the main path short.
  assert.equal((first.match(/<details/g) || []).length, 1, 'no folded groups any more, only the appearance fold');
  assert.match(first, /更多外观选项/);
  const model = page({ focusSection: 'settings-model', appearance });
  assert.match(model, /data-tour="settings-model"/);
  assert.match(model, /aria-current="page"[^>]*data-category="model"|data-category="model"[^>]*aria-current="page"/);
  const notACategory = page({ appearance, focusSection: 'settings-nowhere' });
  assert.doesNotMatch(notACategory, /数据备份与恢复/, 'an anchor that is not a category does not open one');
  const tour = page({ tourActive: true, appearance });
  assert.doesNotMatch(tour, /settings-nav/, 'the tour shows the sections one after another, without the list');
  for (const title of ['学习库与模型', '课程', '上手与示例', '学习画像与陪学', '间隔复习 · FSRS-6', '数据备份与恢复'])
    assert.match(tour, new RegExp(`<legend class="settings-section__title">${title}</legend>`), title);
  assert.match(tour, /从旧版 study-lib-spar 导入/);
  for (const anchor of ['settings-model', 'settings-extensions', 'settings-update', 'settings-sample'])
    assert.match(tour, new RegExp(`data-tour="${anchor}"`), `${anchor} stays`);
});

test('a missing model: the list says so and the model category is the one on first render', () => {
  setUiLanguage('zh');
  const html = page({ data: data({ model: { ready: false } }) });
  assert.match(html, /data-category="model"[^>]*>(?:(?!<\/button>).)*待设置/);
  assert.match(html, /data-tour="settings-model"/, 'the model category is shown, not the first one');
  assert.match(html, /aria-current="page"[^>]*data-category="model"|data-category="model"[^>]*aria-current="page"/);
});

test('the English page has no Han outside user data', () => {
  setUiLanguage('en');
  try {
    const appearance = { language: 'en', onLanguage: noop, theme: 'dark', themes: [['auto', '跟随系统'], ['dark', '深色'], ['light', '浅色']], onTheme: noop };
    for (const props of [{ tourActive: true, appearance }, { appearance }, { appearance, focusSection: 'settings-model' }]) {
      const html = page(props, { language: 'en' });
      // The language names are written in their own language, on purpose (the sidebar's switch does the same).
      assert.doesNotMatch(html.replace(/D:\\Study\\library/g, '').replaceAll('>中文<', '><')
        .replace(/\bvalue="(?:中文|中英双语)"/g, ''), han);
    }
  } finally { setUiLanguage('zh'); }
});

test('every "open settings" link that points at a one-time setting names its section, and Settings turns the name into its category', async () => {
  const source = (await readAppSource()).replace(/\r/g, '');
  const route = /openSettings\(section === 'settings-marker' \? section : 'settings-mineru'\)/;
  assert.match(source, route, 'the import portal routes to the selected converter');
  assert.equal((source.match(new RegExp(route.source, 'g')) || []).length, 2, 'the dialog and materials page route to either converter');
  assert.match(source, /openSettings\('settings-extensions'\)/, 'the checklist points at the search settings');
  assert.match(source, /const openSettings = useCallback\(\(section\) => \{ setSettingsFocus\(section \|\| ''\); navigate\('settings'\); \}/, 'one way into a Settings section');
  assert.match(source, /host\.openModelSettings \? host\.openModelSettings\(\) : openSettings\('settings-model'\)/);
  for (const anchor of ['settings-mineru', 'settings-extensions', 'settings-model']) assert.ok(categoryForAnchor(anchor), anchor);
});

test('Settings uses shared buttons for the category list and never nests a fieldset group', async () => {
  setUiLanguage('zh');
  const html = page({ tourActive: true });
  assert.deepEqual(html.match(/<button(?![^>]*class="sh-)[^>]*>/g) || [], [], 'every button is a shared Button');
  assert.doesNotMatch(html, /<fieldset[^>]*settings-group/);
  const withList = page({});
  const rows = withList.match(/<button[^>]*class="settings-nav__item"[^>]*>/g) || [];
  assert.ok(rows.length);
  assert.ok(rows.every(row => row.includes('data-button-surface=')), 'category rows retain their shape and use shared button semantics');
  assert.deepEqual(withList.match(/<button(?![^>]*(?:class="sh-|data-button-surface=))[^>]*>/g) || [], []);
  const source = (await readAppSource()).replace(/\r/g, '');
  assert.match(source, /focusSection=\{settingsEntry\.settingsFocus\}/);
  assert.match(source, /tourActive=\{!!tour\.tourStep\}/);
});

test('ui/settings.css aligns SettingsNav via hanging padding, queries @container main, and keeps neutral hierarchy tokens (#1968)', () => {
  const { declarations, blocks } = parseCss(readFileSync(new URL('../ui/settings.css', import.meta.url), 'utf8'));
  const atMain = blocks.filter((b) => b.prelude === '@container main (max-width: 900px)');
  assert.equal(atMain.length, 1, 'switches layout on @container main (max-width: 900px)');
  assert.equal(blocks.filter((b) => b.prelude === '@container study (max-width: 860px)').length, 0, 'legacy outer study breakpoint removed');

  const declsFor = (selector, inMainNarrow = false) => declarations.filter(
    (d) => d.ctx.at(-1) === selector && d.ctx.includes('@container main (max-width: 900px)') === inMainNarrow,
  );
  const propOf = (selector, prop, inMainNarrow = false) => declsFor(selector, inMainNarrow).find((d) => d.prop === prop)?.value;

  assert.equal(propOf('.settings-nav', 'margin-inline-start'), 'calc(var(--space-3) * -1)');
  assert.equal(propOf('.settings-nav', 'border-right'), '1px solid var(--line-soft)');
  assert.equal(propOf('.settings-nav__group + .settings-nav__group', 'border-top'), '1px solid var(--line-soft)');
  assert.equal(propOf('.settings-nav__label', 'padding'), '0 var(--space-3)');
  assert.equal(propOf('.settings-nav__item', 'padding'), 'var(--space-2) calc(var(--space-3) - var(--hairline))');
  assert.equal(propOf('.settings-nav__item', 'border'), '1px solid transparent');
  assert.equal(propOf(".settings-nav__item[aria-current='page']", 'background'), 'var(--bg-selected)');
  assert.equal(propOf(".settings-nav__item[aria-current='page']", 'border-color'), 'var(--line-strong)');
  assert.equal(propOf('.settings-nav', 'margin-inline-start', true), '0');
  assert.equal(propOf('.settings-nav', 'border-right', true), '0');
});

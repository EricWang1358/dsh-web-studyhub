/* The first run's small fixes (onboarding wave 2, slice D1): with no model the top bar does not say 已连接 (that word is about the library), and a way back
   that leads to the page the learner is already on is dropped. */
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadUi } from './helpers/ui-module.mjs';
import { inApp } from './helpers/fake-app.mjs';

const m = await loadUi(`
  export { AppContext } from './ui/app/app-context.js';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { default as AppTopbar, openLibrarySettings } from './ui/app/AppTopbar.jsx';
  export { registerHostParts } from './ui/host-parts.js';
  export { firstRunLine } from './ui/first-run/line.js';
  export { stepSentence } from './ui/first-run/FirstRunLine.jsx';
  export { modelReadiness } from './ui/generation-status.js';
  export { withoutSelfReturn } from './ui/learning-navigation.js';
  export { setUiLanguage } from './ui/i18n.js';
`);
const noop = () => {};
const han = /[\u3400-\u9fff]/;
const bar = ({ data = { root: '/lib', inbox: [] }, connection = {}, busy = false, language = 'zh' } = {}) => {
  m.setUiLanguage(language);
  try {
    const app = { nav: { navigate: noop }, inbox: { openInboxItem: noop },
      core: { call: noop, act: noop, busy, notify: noop, setError: noop, quick: {}, quickApi: { failures: {} } },
      connection: { binding: { root: '/lib' }, running: false, publishing: false, syncIssue: '', ...connection },
      settingsEntry: { setSettingsFocus: noop, openModelSettings: noop } };
    return renderToStaticMarkup(inApp(m, React.createElement(m.AppTopbar, { title: '学习库' }), { data: data || {}, app: { ...app, data } }));
  } finally { m.setUiLanguage('zh'); }
};
const label = (html) => /environment-status__label"[^>]*>([^<]*)</.exec(html)?.[1]?.replaceAll('&#x27;', "'");

test('with no usable model the top bar says 还没配模型, not 已连接; with a model nothing changes', () => {
  assert.equal(label(bar({ data: { root: '/lib', inbox: [], model: { ready: false, reason: 'no-route' } } })), '还没配模型');
  assert.equal(label(bar({ data: { root: '/lib', inbox: [], modelReady: false } })), '还没配模型', 'the older flag says the same');
  assert.equal(label(bar({ data: { root: '/lib', inbox: [], model: { ready: true, label: 'DeepSeek' } } })), '已连接');
  assert.equal(label(bar({ data: { root: '/lib', inbox: [] } })), '已连接', 'a host that does not report the model is not accused');
  assert.equal(label(bar({ data: null })), '没有连上学习库');
});

test('only the connected state shows the online dot', () => {
  const none = bar({ data: { root: '/lib', inbox: [], model: { ready: false } } }), ready = bar({ data: { root: '/lib', inbox: [], model: { ready: true } } });
  assert.doesNotMatch(none, /environment-status__dot is-online/);
  assert.match(ready, /environment-status__dot is-online/);
});

test('a failing library keeps its own words before the model is mentioned, busy work too', () => {
  const data = { root: '/lib', inbox: [], model: { ready: false } };
  assert.equal(label(bar({ data, connection: { syncIssue: '读取失败' } })), '读不出学习库');
  assert.equal(label(bar({ data, busy: true })), '正在处理…');
});

test('any running job (PDF, audio, index, translation, not only questions) is a background task; only publishing is named', () => {
  const data = { root: '/lib', inbox: [], model: { ready: true } };
  assert.equal(label(bar({ data, connection: { running: true } })), '后台处理中');
  assert.equal(label(bar({ data, connection: { running: true, publishing: true } })), '正在发布…');
  assert.doesNotMatch(label(bar({ data, connection: { running: true } })), /生成/, 'not every job generates questions');
  assert.equal(label(bar({ data, connection: { running: true }, language: 'en' })), 'In background');
  assert.equal(label(bar({ data, busy: true, language: 'en' })), 'Working…');
  assert.doesNotMatch(label(bar({ data, busy: true })), /保存/, 'every action takes the bar, not only a save');
});

const capsule = (html) => /<button[^>]*data-tour="topbar-environment"[\s\S]*?<\/button>/.exec(html)?.[0] || '';
const details = (html) => /<span[^>]*class="[^"]*environment-status-tip"[^>]*>([^<]*)<\/span>/.exec(html)?.[1] || '';
const tip = (html) => details(html).split('\n')[0];
const TRANSIENT = 'Failed to fetch';

test('the labels are short enough to fit a narrow pane; the long sentence is the Tooltip', () => {
  const data = { root: '/lib', inbox: [], model: { ready: true } };
  const failed = bar({ data, connection: { syncIssue: '读取失败' } }), running = bar({ data, connection: { running: true } });
  assert.equal(tip(failed), '学习库读不出来，正在重试：读取失败');
  assert.equal(tip(running), '有后台任务在进行（转换、转写、出题等）');
  assert.equal(tip(bar({ data })), '已连接');
  for (const html of [failed, running]) {
    assert.match(capsule(html), /^<button type="button"/, 'the status is keyboard accessible');
    assert.match(capsule(html), /aria-describedby=/);
    assert.doesNotMatch(capsule(html), /\stitle=/, 'the shared Tooltip reaches keyboard and touch');
  }
  assert.equal(tip(bar({ data, connection: { syncIssue: TRANSIENT } })), '连接中断，正在重试…');
  assert.equal(tip(bar({ data, busy: true })), '正在处理…');
});

test('every status label stays at seven characters or fewer in Chinese and at most 18 in English, the transient one included', () => {
  const data = { root: '/lib', inbox: [], model: { ready: true } }, noModel = { ...data, model: { ready: false } };
  const states = [{ data }, { data: noModel }, { data: null }, { data, busy: true }, { data, connection: { running: true } }, { data, connection: { running: true, publishing: true } },
    { data, connection: { syncIssue: '读取失败' } }, { data, connection: { syncIssue: TRANSIENT } }];
  for (const state of states) {
    const zh = label(bar(state)), en = label(bar({ ...state, language: 'en' }));
    assert.ok([...zh].length <= 7, `zh「${zh}」`);
    assert.ok([...en].length <= 18, `en "${en}"`);
    assert.doesNotMatch(en, han, `en "${en}" has no Chinese`);
  }
  assert.equal(label(bar({ data, connection: { syncIssue: TRANSIENT } })), '重新连接中…');
  assert.equal(label(bar({ data, connection: { syncIssue: TRANSIENT }, language: 'en' })), 'Reconnecting…');
});

test('English: a failed read is not called offline, a running job is not the busy word, and the Tooltip words are English with the transport\'s own messages', () => {
  const data = { root: '/lib', inbox: [], model: { ready: true } };
  const en = (state) => bar({ data, ...state, language: 'en' });
  assert.equal(label(en({ connection: { syncIssue: '读取失败' } })), "Library error");
  assert.equal(label(en({ connection: { running: true } })), 'In background');
  assert.equal(label(en({ busy: true })), 'Working…');
  assert.equal(tip(en({ connection: { running: true } })), 'Background tasks are running (conversion, transcription, question generation…)');
  for (const message of ['StudyHub 还没有启动好（DSH 可能刚重启）。等几秒再点一次。', 'StudyHub 的请求没有成功，也没有拿到具体原因。可以再试一次。',
    'StudyHub 只对这台电脑上的 DSH 主人开放；通过远程访问打开的浏览器不能使用它。StudyHub is only available to the owner of this DSH, not to remote-access browsers.']) {
    const words = tip(en({ connection: { syncIssue: message } }));
    assert.match(words, /^Cannot read the library, retrying: /);
    assert.doesNotMatch(words, han, message);
  }
});

test('a host that is not up yet (the poll says so by the error\'s code) reads 重新连接中…, and its Tooltip never asks for a click', () => {
  const data = { root: '/lib', inbox: [], model: { ready: true } };
  const restart = 'StudyHub 还没有启动好（DSH 可能刚重启）。等几秒再点一次。';
  const coded = bar({ data, connection: { syncIssue: restart, syncTransient: true } });
  assert.equal(label(coded), '重新连接中…');
  assert.equal(tip(coded), '连接中断，正在重试…');
  assert.doesNotMatch(tip(coded), /点一次/);
  assert.equal(label(bar({ data, connection: { syncIssue: restart, syncTransient: false } })), '读不出学习库', 'the code decides, not the words');
  assert.equal(label(bar({ data, connection: { syncIssue: restart, syncTransient: true }, language: 'en' })), 'Reconnecting…');
  assert.equal(tip(bar({ data, connection: { syncIssue: restart, syncTransient: true }, language: 'en' })), 'Connection interrupted; retrying…');
});

test('the capsule names its purpose and a live region reports the connection state in English', () => {
  const data = { root: '/lib', inbox: [], model: { ready: true } };
  const failed = bar({ data, connection: { syncIssue: '读取失败' }, language: 'en' });
  assert.match(capsule(failed), /aria-label="Library error\. Open Library &amp; model settings"/);
  assert.match(failed, /role="status">Library error</);
  const words = tip(failed);
  assert.equal(words, 'Cannot read the library, retrying');
  assert.doesNotMatch(words, han);
});

test('in English the top bar has no Chinese', () => {
  const html = bar({ data: { root: '/lib', inbox: [], model: { ready: false } }, language: 'en' });
  assert.equal(label(html), 'No model yet');
  assert.doesNotMatch(label(html), han);
});

test('a way back to the page the learner is on is dropped; any other stays, and so does a reader dialog', () => {
  const library = { page: 'library' }, sources = { page: 'sources' }, reader = { page: 'library', modal: { sourceId: 's' } };
  assert.deepEqual(m.withoutSelfReturn([library], 'library'), [], 'a first import remembered the library and generating landed on it');
  assert.deepEqual(m.withoutSelfReturn([sources, library], 'library'), [sources], 'only the last one, which is the way back shown');
  assert.deepEqual(m.withoutSelfReturn([sources], 'library'), [sources], 'a way back to another page stays');
  assert.deepEqual(m.withoutSelfReturn([reader], 'library'), [reader], 'a reader dialog is part of the place it leads to');
  const trail = [sources];
  assert.equal(m.withoutSelfReturn(trail, 'library'), trail, 'nothing to drop: the same list, so nothing re-renders');
  assert.deepEqual(m.withoutSelfReturn([], 'library'), []);
});

const LABEL = 'agy · gemini-4-hydrogen-high';
const modelData = { root: '/lib', inbox: [], model: { ready: true, label: LABEL } };

test('the environment capsule is a single entry point to Settings › 学习库与模型 in every status', () => {
  const calls = [];
  m.openLibrarySettings({ setSettingsFocus: (id) => calls.push(id) }, { navigate: (page, how) => calls.push([page, how]) });
  assert.deepEqual(calls, ['settings-model', ['settings', { animate: true, keepTrail: false }]]);

  const noModel = { root: '/lib', inbox: [], model: { ready: false, label: LABEL } };
  for (const state of [{ data: modelData }, { data: noModel }, { data: noModel, busy: true },
    { data: noModel, connection: { syncIssue: '读取失败' } }, { data: noModel, connection: { running: true } }]) {
    const html = bar(state);
    assert.equal([...html.matchAll(/data-tour="topbar-environment"/g)].length, 1);
    assert.match(capsule(html), /aria-label="[^"]+。打开「学习库与模型」设置"/);
    assert.doesNotMatch(html, /library-location|model-in-use|top-status__fix/);
  }
  assert.doesNotMatch(capsule(bar({ data: noModel })), /environment-status__model/);
  assert.equal(label(bar({ data: noModel })), '还没配模型');
  const offline = capsule(bar({ data: null }));
  assert.match(offline, /aria-disabled="true"/);
  assert.match(offline, /aria-label="没有连上学习库"/, 'Settings is unavailable before the library loads');
});

test('the capsule names the bound library and model and explains the actual host billing', () => {
  const root = '/home/workspaces/Algorithms/.dsh-study';
  const connection = { binding: { root, modelVia: { kind: 'cli', name: 'agy' } } };
  m.registerHostParts({ modelCostNote: (binding) => (binding.modelVia?.kind === 'cli' ? '通过本机 agy 调用。' : '按用量计费。') });
  try {
    const html = bar({ data: modelData, connection });
    assert.match(capsule(html), /学习库：Algorithms/);
    assert.match(capsule(html), /模型：agy · gemini-4-hydrogen-high/);
    assert.equal(details(html).split('\n').at(-1), '通过本机 agy 调用。');
    assert.ok(details(html).includes(root), 'the full path is available with the keyboard');
    assert.ok(details(html).includes('出题、讲解和批改都会调用这个模型。'));
  } finally { m.registerHostParts({ modelCostNote: undefined }); }
  const en = bar({ data: modelData, language: 'en' });
  assert.match(capsule(en), /Model: agy · gemini-4-hydrogen-high/);
  assert.match(details(en), /Questions, explanations and grading all call this model\./);
  assert.doesNotMatch(capsule(en) + details(en), han);
});

test('the English chip names the model in English: the host\'s Chinese provider names are translated, and the home says the same words', () => {
  const named = (label) => ({ root: '/lib', inbox: [], sources: [], decks: [], model: { ready: true, reason: 'ok', label } });
  for (const [label, english] of [['智谱 GLM · glm-4-flash', 'Zhipu GLM · glm-4-flash'], ['硅基流动 · deepseek-ai/DeepSeek-V3', 'SiliconFlow · deepseek-ai/DeepSeek-V3'],
    ['OpenAI 兼容接口 · my-model', 'OpenAI-compatible · my-model'], ['DeepSeek · deepseek-chat', 'DeepSeek · deepseek-chat'], ['agy · default', 'agy · default']]) {
    const data = named(label);
    const chip = capsule(bar({ data, language: 'en' }));
    assert.ok(chip.includes(`>Model: ${english}<`), `${label}: ${chip}`);
    assert.doesNotMatch(chip, han, `${label}: no Chinese in an English chip`);
    assert.ok(capsule(bar({ data })).includes(`>模型：${label}<`), `${label}: the Chinese page keeps the host's words`);
    // The home's 已连接 line takes its label from the same place, so the two name the model in the same words.
    m.setUiLanguage('en');
    try {
      assert.equal(m.modelReadiness(data).label, english);
      assert.equal(m.firstRunLine(data).steps[0].label, english);
      assert.ok(m.stepSentence(m.firstRunLine(data).steps[0]).includes(english), 'the first-run line says it');
    } finally { m.setUiLanguage('zh'); }
    assert.equal(m.modelReadiness(data).label, label);
  }
});

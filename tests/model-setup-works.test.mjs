import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadUi } from './helpers/ui-module.mjs';
import { inApp } from './helpers/fake-app.mjs';
import { loadInteractiveUi, click, withBrowserGlobals } from './helpers/react-harness.mjs';

/* Model setup that works (the model-setup batch of the learner-flow work): the gate says WHERE the key is set (DSH keeps it, StudyHub has no key field),
   the button is named for where it goes (打开模型设置 only when the host opens DSH's own panel, else 前往设置), Settings › 学习库与模型 shows
   whether a model is connected and, when it is not, the same gate with the exact steps, a compact one-line form of the gate stands where there was
   plain text or a silently disabled button, and 创建题组 shows the gate on top like 备考补习 does. Static markup, Chinese and English. */

const m = await loadUi(`
  export { default as ModelSetupGate, gateTitle, gateMessage, modelFact, MODEL_GATE_FEATURES } from './ui/ModelSetupGate.jsx';
  export { default as ModelErrorNote, ModelSettingsContext, modelSettingsLabel } from './ui/ModelErrorNote.jsx';
  export { default as AiHelperNote } from './ui/AiHelperNote.jsx';
  export { default as ModelPane } from './ui/settings/ModelPane.jsx';
  export { default as Generate } from './ui/Generate.jsx';
  export { default as MergeSuggestions } from './ui/study-map/MergeSuggestions.jsx';
  export { default as FirstRunLine } from './ui/first-run/FirstRunLine.jsx';
  export { firstRunLine } from './ui/first-run/line.js';
  export { default as DailyPlan } from './ui/DailyPlan.jsx';
  export { default as WorkflowLesson } from './ui/WorkflowLesson.jsx';
  export { default as Workflows } from './ui/Workflows.jsx';
  export { AppContext } from './ui/app/app-context.js';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { setUiLanguage } from './ui/i18n.js';
`);
const h = React.createElement;
const noop = () => {};
const han = /[㐀-鿿]/;
const read = file => readFileSync(file, 'utf8');
const text = html => html.replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim();
const render = (element, { language = 'zh', ...options } = {}) => {
  m.setUiLanguage(language);
  try { return renderToStaticMarkup(inApp(m, element, options)); } finally { m.setUiLanguage('zh'); }
};
const gate = (props, options) => render(h(m.ModelSetupGate, props), options);
const READY = { ready: true, reason: 'ok', label: 'DeepSeek · V4 Flash' };
const NO_ROUTE = { ready: false, reason: 'no-route', label: '' };
const NO_KEY = { ready: false, reason: 'no-credential', label: 'DeepSeek · V4 Flash' };
const NO_PROVIDER = { ready: false, reason: 'no-route', label: 'Acme · acme-1' };
const NO_CALL = { ready: false, reason: 'unknown', label: 'DeepSeek · V4 Flash' };
const buttons = html => [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].map(match => ({ variant: /sh-btn--(primary|secondary|quiet|link|danger)/.exec(match[1])?.[1], text: text(match[2]) }));
const labelOf = (html, variant) => buttons(html).find(button => button.variant === variant)?.text;
// The one quiet line under the key step: where to get a key and whether to top up (the install guide's model section).
const KEY_LINE = ' 去哪拿 Key、要不要充值：看 安装说明 （在新标签页打开） （以服务商页面为准）';
const steps = html => [...html.matchAll(/<li><span class="sh-setup__num"[^>]*>\d+<\/span><span class="sh-setup__step">([\s\S]*?)<\/span><\/li>/g)].map(match => text(match[1]));

test('the block gate says where the key is set in DSH, for each reason, and never promises a key field', () => {
  const none = gate({ variant: 'block', feature: 'generate', model: NO_ROUTE, onOpenSettings: noop });
  assert.deepEqual(steps(none), [
    '在 DSH 打开「设置 › 模型」，选一个服务商，填入它的 API Key 并保存' + KEY_LINE,
    '选一个模型：用主会话输入框里的模型选择器，或到 StudyHub「设置 › 学习库与模型」的「生成模型」里选',
    '回到这里，点「生成并检查题组」']);
  assert.doesNotMatch(none, /打开模型设置，选择一个服务商|填入这个服务商的 API Key/, 'the old steps promised a button that led nowhere');

  const key = gate({ variant: 'block', feature: 'generate', model: NO_KEY, onOpenSettings: noop });
  assert.deepEqual(steps(key), ['在 DSH 打开「设置 › 模型」，在「DeepSeek」卡片填入 API Key 并保存' + KEY_LINE, '回到这里，点「生成并检查题组」'], 'a chosen model needs only its key');
  assert.match(text(key), /已选择「DeepSeek · V4 Flash」，但 DSH 里还没有它的 API Key/);

  const provider = gate({ variant: 'block', feature: 'generate', model: NO_PROVIDER, onOpenSettings: noop });
  assert.match(text(provider), /已选择「Acme · acme-1」，但 DSH 里没有这个服务商/);
  assert.equal(steps(provider).length, 2, 'choose another model, then come back');

  const noCall = gate({ variant: 'block', feature: 'generate', model: NO_CALL, onOpenSettings: noop });
  assert.match(text(noCall), /已选择「DeepSeek · V4 Flash」，但这个 DSH 没有开放模型调用给 StudyHub，所以现在用不了它。可以先对照安装说明/);
  assert.deepEqual(steps(noCall), [], 'no key step for a host that did not give StudyHub the model');

  // A reason the host did not give (a bare "not ready") makes no claim about the cause.
  assert.doesNotMatch(text(gate({ variant: 'block', feature: 'generate', model: { ready: false, reason: 'unknown', label: '' }, onOpenSettings: noop })), /没有让 StudyHub 调用模型|没有这个服务商/);
  assert.equal(m.modelFact({ ready: false, reason: 'no-route', label: '' }), '');
  assert.equal(m.modelFact(READY), '');
  assert.equal(gate({ variant: 'block', feature: 'generate', model: READY, onOpenSettings: noop }), '', 'a ready model draws nothing');
  for (const model of [NO_ROUTE, NO_KEY, NO_PROVIDER, NO_CALL])
    assert.doesNotMatch(gate({ variant: 'block', feature: 'generate', model, onOpenSettings: noop }, { language: 'en' }), han, `English: ${model.reason}`);
});

test('the button is named for where it goes: 打开模型设置 only when the host opens DSH\'s own panel, else 前往设置', () => {
  assert.equal(labelOf(gate({ variant: 'block', model: NO_ROUTE, onOpenSettings: noop }), 'primary'), '前往设置');
  assert.equal(labelOf(gate({ variant: 'block', model: NO_ROUTE, onOpenSettings: noop }, { host: { openModelSettings: noop } }), 'primary'), '打开模型设置');
  assert.equal(m.modelSettingsLabel({}), '前往设置');
  assert.equal(m.modelSettingsLabel({ openModelSettings: noop }), '打开模型设置');
  assert.equal(m.modelSettingsLabel(undefined), '前往设置');
  m.setUiLanguage('en');
  try { assert.equal(m.modelSettingsLabel({}), 'Go to settings'); assert.equal(m.modelSettingsLabel({ openModelSettings: noop }), 'Open model settings'); } finally { m.setUiLanguage('zh'); }
  const english = html => html.match(/<button[^>]*sh-inline__action[^>]*>([^<]+)<\/button>/)?.[1];
  assert.equal(english(gate({ variant: 'inline', feature: 'ingest', model: NO_ROUTE, onOpenSettings: noop })), '前往设置');
});

test('the gate opens the model settings the page offers, from the page\'s context when none is passed, and draws no button when there is none', () => {
  const withContext = (value, element) => h(m.ModelSettingsContext.Provider, { value }, element);
  const props = { variant: 'compact', feature: 'organize', model: NO_ROUTE };
  assert.match(render(withContext(noop, h(m.ModelSetupGate, props))), /<button/, 'the app\'s context carries openModelSettings');
  assert.doesNotMatch(render(h(m.ModelSetupGate, props)), /<button/, 'no handler, no button');
  assert.doesNotMatch(render(withContext(noop, h(m.ModelSetupGate, { ...props, onOpenSettings: false }))), /<button/, 'false: the page IS the settings, a link to itself would do nothing');
  const own = [];
  assert.match(render(withContext(noop, h(m.ModelSetupGate, { ...props, onOpenSettings: () => own.push(1) }))), /<button/);
});

test('the compact gate is one line with a link, for a control that cannot work', () => {
  const html = gate({ variant: 'compact', feature: 'organize', model: NO_ROUTE, onOpenSettings: noop });
  assert.match(html, /data-model-gate="compact"/);
  assert.match(html, /role="status"/);
  assert.match(text(html), /^请 AI 建议课程归属需要先配置模型；手动选择课程不需要。 前往设置$/);
  assert.doesNotMatch(html, /sh-setup|sh-inline|sh-banner/, 'no box: it stands next to the control');
  assert.equal(gate({ variant: 'compact', feature: 'organize', model: READY, onOpenSettings: noop }), '');
  assert.match(gate({ variant: 'compact', feature: 'organize', model: NO_ROUTE, className: 'mine' }), /class="[^"]*\bmine\b/);
  assert.ok(m.MODEL_GATE_FEATURES.length >= 16, 'every feature has its own wording');
  for (const feature of m.MODEL_GATE_FEATURES) {
    for (const variant of ['compact', 'inline', 'banner', 'block']) {
      const zh = gate({ variant, feature, model: NO_ROUTE, onOpenSettings: noop }), en = gate({ variant, feature, model: NO_ROUTE, onOpenSettings: noop }, { language: 'en' });
      assert.ok(text(zh).length > 10, `${feature}/${variant}: says something`);
      assert.doesNotMatch(en, han, `${feature}/${variant}: English`);
    }
    assert.match(m.gateMessage(feature), /模型/, `${feature}: a one-line message for a toast`);
  }
});

const pane = (model, { host = {}, refresh, language = 'zh' } = {}) => render(h(m.ModelPane, { data: { root: 'r', model, modelReady: model.ready, sources: [], decks: [] }, host }),
  { language, host, app: { core: { call: noop, act: noop, busy: false, notify: noop, setError: noop, refresh }, host } });

test('Settings › 学习库与模型 starts with whether a model is connected', () => {
  const ok = pane(READY);
  assert.match(text(ok), /模型已连接：DeepSeek · V4 Flash/);
  assert.match(text(ok), /密钥是否有效，要到真正用的时候才会知道/, 'what "connected" does and does not know');
  assert.doesNotMatch(ok, /sh-setup/, 'connected: no gate');
  assert.ok(ok.indexOf('模型已连接：') < ok.indexOf('binding-panel'), 'the status is at the top of the pane');

  const guess = pane({ ready: true, reason: 'unknown', label: 'DeepSeek · V4 Flash' });
  assert.match(text(guess), /已选择模型：DeepSeek · V4 Flash/);
  assert.doesNotMatch(text(guess), /已连接/, 'a model nobody could check is not called connected');
  assert.match(text(guess), /还不能确认可用/);
});

test('Settings › 学习库与模型: not connected shows the reason and the gate with the exact steps, and a re-check', () => {
  const none = pane(NO_ROUTE, { refresh: noop });
  assert.match(none, /class="sh-setup__badge">模型未连接</);
  assert.match(none, /先配置一个 AI 模型/);
  assert.match(text(none), /还没有选择 AI 模型。/);
  assert.deepEqual(steps(none), [
    '在 DSH 打开「设置 › 模型」，选一个服务商，填入它的 API Key 并保存' + KEY_LINE,
    '在下面的「生成模型」里选一个模型，或用主会话输入框里的模型选择器选',
    '回到这里，状态会变成「模型已连接」；没有变就点「重新检查」']);
  assert.equal(labelOf(none, 'quiet'), '重新检查', 'one click to read the state again');
  assert.equal(buttons(none).filter(button => /前往设置|打开模型设置/.test(button.text)).length, 0, 'this host cannot open DSH\'s panel: no button that would only land here');
  assert.ok(none.indexOf('sh-setup') < none.indexOf('binding-panel'), 'the gate is above the folder and the model choice');
  assert.doesNotMatch(none, /name="[^"]*(?:key|Key)|type="password"/, 'StudyHub has no key field: none is drawn');

  const key = pane(NO_KEY);
  assert.match(text(key), /已选择「DeepSeek · V4 Flash」，但 DSH 里还没有它的 API Key/);
  assert.deepEqual(steps(key), ['在 DSH 打开「设置 › 模型」，在「DeepSeek」卡片填入 API Key 并保存' + KEY_LINE, '回到这里，状态会变成「模型已连接」']);
  assert.doesNotMatch(key, /重新检查/, 'no re-check without a refresh to call: the last step does not promise one');

  const opens = pane(NO_ROUTE, { host: { openModelSettings: noop }, refresh: noop });
  assert.equal(labelOf(opens, 'primary'), '打开模型设置', 'the host offers DSH\'s model panel: the button opens it');

  for (const model of [NO_ROUTE, NO_KEY, READY, { ready: true, reason: 'unknown', label: 'A · b' }])
    assert.doesNotMatch(text(pane(model, { language: 'en', refresh: noop })).replace(/[‘’“”]/g, ''), han, `English: ${model.reason}`);
});

const generateProps = data => ({ data, busy: false, running: false, act: noop, call: noop, openDraft: noop, setPage: noop, setNotice: noop, genSource: 'files', setGenSource: noop,
  gen: { kind: 'mixed', count: 10, difficulty: 'mixed', language: '中文', focus: '', role: '' }, setGen: noop, selectedSources: ['a'], setSelectedSources: noop, setModal: noop,
  askInChat: noop, openModelSettings: noop });
const library = over => ({ root: 'lib', decks: [], drafts: [], jobs: [], sources: [{ id: 'a', title: '索引笔记', text: '数据库索引加快查找。', courses: ['数据库'] }],
  focus: { course: '数据库', courses: [{ name: '数据库' }] }, ...over });

test('创建题组 shows the gate on top as a banner, like 备考补习, and the submit is only off', () => {
  const off = render(h(m.Generate, generateProps(library({ model: NO_ROUTE, modelReady: false }))));
  const form = off.indexOf('<form');
  assert.ok(off.indexOf('sh-banner') > -1 && off.indexOf('sh-banner') < form, 'the banner comes before the form');
  assert.equal((off.match(/sh-banner--warning/g) || []).length, 1);
  assert.doesNotMatch(off, /sh-setup/, 'no block gate under the form any more');
  assert.match(text(off), /还没有可用的 AI 模型 可以先选好资料和题型；生成前需要先配置模型。 前往设置/);
  const submit = off.match(/<button[^>]*data-tour="generate-submit"[^>]*>/)?.[0] || '';
  assert.match(submit, /disabled/, 'the submit stays where it was, off');
  assert.match(submit, /type="submit"/);
  assert.equal(off.split('先配置一个 AI 模型').length - 1, 0, 'one statement: the banner, not the block title too');
  const on = render(h(m.Generate, generateProps(library({ model: READY, modelReady: true }))));
  assert.doesNotMatch(on, /sh-banner--warning|sh-setup/);
  assert.doesNotMatch(on.match(/<button[^>]*data-tour="generate-submit"[^>]*>/)?.[0] || '', /disabled/);
  const jsonTab = render(h(m.Generate, { ...generateProps(library({ model: NO_ROUTE, modelReady: false })), genSource: 'json' }));
  assert.doesNotMatch(jsonTab, /sh-banner--warning/, 'importing a deck needs no model: no banner on that tab');
  assert.doesNotMatch(render(h(m.Generate, generateProps(library({ model: NO_ROUTE, modelReady: false }))), { language: 'en' }), /先配置|模型/);
});

test('资料 › 请 AI 建议: the disabled button says why and links to the settings', () => {
  const off = gate({ variant: 'compact', feature: 'organize', model: NO_ROUTE });
  assert.match(off, /data-model-gate="compact"/);
  assert.match(text(off), /请 AI 建议课程归属需要先配置模型；手动选择课程不需要。/);
  assert.doesNotMatch(gate({ variant: 'compact', feature: 'organize', model: READY }), /data-model-gate/, 'a ready model: nothing to say');
});

test('合并建议 without a model is the compact gate, not plain text', () => {
  const merge = { suggestions: { course: 'DB', method: 'unavailable', proposals: [] }, busy: false, error: '', close: noop };
  const html = render(h(m.MergeSuggestions, { merge, busy: false }));
  assert.match(html, /data-model-gate="compact"/);
  assert.match(text(html), /合并建议需要先配置模型；也可以在题组管理中手动合并。/);
  assert.doesNotMatch(html, /当前没有可用模型/);
  const none = render(h(m.MergeSuggestions, { merge: { ...merge, suggestions: { ...merge.suggestions, method: 'model' } }, busy: false }));
  assert.match(none, /没有发现值得合并的题组/);
  assert.doesNotMatch(none, /data-model-gate/);
});

test('学习流 and the daily plan use the compact gate where they had plain text, and the portal keeps the app\'s way to the settings', async () => {
  // 1. DailyPlan renders the compact plan gate when modelReady is false and omits legacy plain text
  const planStub = {
    state: { date: '2026-10-01', budgetMinutes: 30, spentMinutes: 10, tasks: [], warnings: [], accepted: false, proposal: null },
    busy: false,
    error: '',
    suggest: noop,
    accept: noop,
    start: noop,
    complete: noop,
    refresh: noop,
  };
  const planNoModel = render(h(m.DailyPlan, { plan: planStub, modelReady: false, openModelSettings: noop, autoPropose: false }));
  assert.match(planNoModel, /data-model-gate="compact"/, 'DailyPlan draws the compact ModelSetupGate when modelReady is false');
  assert.match(text(planNoModel), new RegExp(m.gateMessage('plan').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'DailyPlan uses gateMessage("plan")');
  assert.doesNotMatch(planNoModel, /配置模型后可以协商安排/, 'DailyPlan omits legacy plain-text model hint');
  const planReady = render(h(m.DailyPlan, { plan: planStub, modelReady: true, openModelSettings: noop, autoPropose: false }));
  assert.doesNotMatch(planReady, /data-model-gate/, 'DailyPlan draws no model gate when modelReady is true');

  // 2. WorkflowLesson (retired read-only lesson) renders no model gate and no legacy generation hint
  const lessonHtml = render(h(m.WorkflowLesson, { content: '', record: {}, resources: { sources: [] } }));
  assert.doesNotMatch(lessonHtml, /data-model-gate/, 'retired read-only lesson offers no generation gate');
  assert.doesNotMatch(lessonHtml, /连接模型后即可生成讲解/, 'retired lesson omits legacy model hint');

  // 3. Workflows renders read-only archive without legacy unmodelled copy
  const flowsHtml = render(h(m.Workflows, {
    data: { root: 'lib', revision: 1, model: NO_ROUTE, modelReady: false },
    initialListing: { sessions: [{ id: 'wf-1', topic: '进程调度', title: '学习流', stepTitle: '讲解', status: 'completed', updatedAt: '2026-10-01T08:00:00.000Z' }] },
  }));
  assert.doesNotMatch(flowsHtml, /还没有连接模型：会按主题/, 'Workflows omits legacy unmodelled copy');

  // 4. WorkflowPortal falls back to ModelSettingsContext from the app instead of masking it with null
  const interactive = await loadInteractiveUi(`
    export { default as WorkflowPortal } from './ui/WorkflowPortal.jsx';
    export { ModelSettingsContext } from './ui/ModelErrorNote.jsx';
    export { StudyServicesContext } from './ui/study-context.jsx';
  `);
  const { WorkflowPortal, ModelSettingsContext: InteractiveModelCtx, StudyServicesContext: InteractiveStudyCtx } = interactive.exports;
  const ih = interactive.React.createElement;
  const openedFromContext = [];
  const portalStudy = {
    call: async (action) => {
      if (action === 'workflow.session.get') throw new Error('NO_ADAPTER: Configure a model provider');
      return {};
    },
    act: async () => ({}),
    busy: false,
    notify: noop,
    askInChat: noop,
    host: {},
    openSettings: noop,
    navigate: noop,
    openModal: noop,
  };
  const initialResult = {
    session: {
      id: 'wf-1',
      topic: '进程调度',
      template: {
        title: '学习流',
        steps: [
          { id: 'st-skel', kind: 'skeleton', title: '搭建骨架' },
          { id: 'st-lesson', kind: 'lesson', title: '概念讲解' },
        ],
      },
      currentStepId: 'st-skel',
      records: {},
      history: [],
    },
    resources: { readings: [], sources: [], cardCount: 0 },
  };
  await withBrowserGlobals(async () => {
    const portal = interactive.mount(() => ih(
      InteractiveStudyCtx.Provider,
      { value: portalStudy },
      ih(
        InteractiveModelCtx.Provider,
        { value: () => openedFromContext.push('app-model-settings') },
        ih(WorkflowPortal, { id: 'wf-1', onBack: noop, initialResult }),
      ),
    ));
    try {
      await portal.flush(6);
      assert.doesNotMatch(portal.text(), /连接模型后可以一键生成/, 'WorkflowPortal omits legacy skeleton generation copy');
      const settingsBtn = portal.find((n) => n.type === 'button' && interactive.textOf(n).includes('前往设置'));
      assert.ok(settingsBtn, 'WorkflowPortal preserves app ModelSettingsContext so ModelErrorNote renders settings action');
      await portal.act(() => click(settingsBtn));
      assert.deepEqual(openedFromContext, ['app-model-settings'], 'clicking ModelErrorNote action invokes app ModelSettingsContext callback');
    } finally {
      portal.unmount();
    }
  });

  for (const [feature, line] of [['workflow', '讲解、复述反馈和后台骨架需要先配置模型；现在会按主题和题组名匹配材料。'], ['lesson', '生成讲解需要先配置模型；也可以在下方请主会话补充材料。'],
    ['skeleton', '一键生成骨架需要先配置模型；也可以请主会话帮你设计骨架。'], ['plan', '协商安排需要先配置模型；已接受的行动可以继续。']])
    assert.equal(m.gateMessage(feature), line, feature);
});

test('every page that said "no model" in its own words says it with the gate\'s words and the one link wording', () => {
  // The first screen (the first-run line, ui/first-run): step 1 lays out the gate's own words; it re-reads the state instead of bouncing to the settings.
  const firstRun = (model, options) => render(h(m.FirstRunLine, { line: m.firstRunLine({ root: '/l', model, decks: [], sources: [], drafts: [], jobs: [] }), form: 'page',
    on: { recheck: noop, openModelSettings: noop, importFirst: noop } }), options);
  const welcome = firstRun(NO_KEY);
  assert.match(text(welcome), /在 DSH 打开「设置 › 模型」，在「DeepSeek」卡片填入 API Key 并保存/);
  assert.doesNotMatch(welcome, /连接一个 AI 模型|打开模型设置，选择一个服务商和模型/);
  assert.doesNotMatch(firstRun(READY), /data-body="model"/, 'a usable model is a ticked row');
  assert.equal(labelOf(welcome, 'primary'), '重新检查', 'the open step re-reads the state');
  assert.doesNotMatch(text(welcome), /前往设置/, 'a missing key has no model to pick: no settings link at all');
  assert.match(firstRun(NO_ROUTE, { host: { openModelSettings: noop } }), />打开模型设置(?:<svg[\s\S]*?<\/svg>)?<\/button>/, 'the one quiet link is named for where it goes');
  const note = render(h(m.ModelErrorNote, { error: 'NO_ADAPTER: Configure a model provider', onSettings: noop }));
  assert.match(note, />前往设置(?:<svg[\s\S]*?<\/svg>)?<\/button>/);
  assert.match(render(h(m.ModelErrorNote, { error: 'NO_ADAPTER: Configure a model provider', onSettings: noop }), { host: { openModelSettings: noop } }), />打开模型设置(?:<svg[\s\S]*?<\/svg>)?<\/button>/);
  const helper = render(h(m.AiHelperNote, { unavailable: { reason: 'no-model' }, fallback: '先用按章节做的路径', onSettings: noop }));
  assert.match(helper, />前往设置(?:<svg[\s\S]*?<\/svg>)?<\/button>/);
  assert.match(text(helper), /还没有可用的 AI 模型。先用按章节做的路径。/);
});

test('the install docs and the READMEs say where the status is, not that a button is always there', () => {
  for (const file of ['docs/install.zh-CN.md', 'README.zh-CN.md']) {
    const doc = read(file);
    assert.doesNotMatch(doc, /(?:配置提示和|先显示)「打开模型设置」/, `${file}: the button is not always there`);
    assert.match(doc, /设置 › 学习库与模型/, `${file}: names the page that shows the state`);
    assert.match(doc, /模型已连接/, `${file}: names the word the learner looks for`);
  }
  for (const file of ['docs/install.md', 'README.md']) {
    const doc = read(file);
    assert.doesNotMatch(doc, /shows (?:a setup card with|\*\*Open model settings\*\*)|\*\*Open model settings\*\* wherever/, `${file}: the button is not always there`);
    assert.match(doc, /Settings › Library & model/, `${file}: names the page that shows the state`);
    assert.match(doc, /Model connected/, `${file}: names the word the learner looks for`);
  }
});

test('the key step carries one quiet line to the install guide\'s model section, in both languages, and only the key step does', () => {
  const zh = gate({ variant: 'block', feature: 'generate', model: NO_ROUTE, onOpenSettings: noop });
  assert.match(zh, /<a href="https:\/\/github\.com\/EricWang1358\/dsh-web-studyhub\/blob\/main\/docs\/install\.zh-CN\.md#%E9%85%8D%E7%BD%AE%E6%A8%A1%E5%9E%8B%E6%9C%8D%E5%8A%A1%E5%95%86" target="_blank" rel="noreferrer">安装说明/);
  assert.equal([...zh.matchAll(/sh-setup__hint/g)].length, 1, 'one line, not one per step');
  assert.ok(zh.indexOf('sh-setup__hint') < zh.indexOf('选一个模型：'), 'it sits right under the first step');
  const en = gate({ variant: 'block', feature: 'generate', model: NO_ROUTE, onOpenSettings: noop }, { language: 'en' });
  assert.match(en, /href="https:\/\/github\.com\/EricWang1358\/dsh-web-studyhub\/blob\/main\/docs\/install\.md#configure-a-model-provider"/);
  assert.match(text(en), /Where to get a key and whether to top up: see the install guide/);
  assert.doesNotMatch(en, han, 'the English line has no Chinese');
  assert.equal(buttons(zh).length, 1, 'no new button');
  // No key step, no line: a provider DSH does not know, and a host that did not hand over the model.
  assert.doesNotMatch(gate({ variant: 'block', feature: 'generate', model: NO_PROVIDER, onOpenSettings: noop }), /sh-setup__hint/);
  assert.doesNotMatch(gate({ variant: 'block', feature: 'generate', model: NO_CALL, onOpenSettings: noop }), /sh-setup__hint/);
  // Both anchors exist in the guides this line links to.
  assert.match(read('docs/install.zh-CN.md'), /^## 配置模型服务商\s*$/m);
  assert.match(read('docs/install.md'), /^## Configure a model provider\s*$/m);
});

test('the install guide names the three names and the channel that carries the newest version', () => {
  for (const file of ['docs/install.md', 'docs/install.zh-CN.md']) {
    const doc = read(file);
    assert.match(doc, /@ericwang1358\/dsh-daily-flashcard/, `${file}: the package name`);
    assert.match(doc, /dsh-web-studyhub/, `${file}: the repository name`);
    assert.match(doc, /npm/, `${file}: npm is named as the channel that may lag`);
    assert.match(doc, file.endsWith('zh-CN.md') ? /发布页/ : /release page/, `${file}: the release page is named`);
  }
  // The install step says it too, so a version read from npm is not taken for the newest one.
  for (const file of ['README.md', 'README.zh-CN.md']) {
    const doc = read(file);
    assert.match(doc, /npm/, `${file}: the install step says npm may lag the release page`);
    assert.match(doc, file.endsWith('zh-CN.md') ? /发布页/ : /release page/, `${file}: and names the newest channel`);
  }
});


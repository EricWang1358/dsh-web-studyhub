/* The desktop edition has no DSH and no main chat (host.capabilities.chat === false): what a learner reads there must not name either, and what a DSH
   learner reads does not change. The last test is the guard over the whole set, so a new sentence that forgets the desktop fails here. */
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadUi } from './helpers/ui-module.mjs';
import { loadInteractiveUi } from './helpers/react-harness.mjs';
import { inApp } from './helpers/fake-app.mjs';
import { jobContract } from '../lib/job-contract.js';

const h = React.createElement;
const m = await loadUi(`
  export { TOUR_STEPS, availableTourSteps, tourStepCopy } from './ui/tour/steps.js';
  export { default as FocusIntakeDialog } from './ui/FocusIntakeDialog.jsx';
  export { default as BookBackupHint } from './ui/study-map/BookBackupHint.jsx';
  export { SourceHint, liveClientOn } from './ui/LiveClass.jsx';
  export { uiMessage } from './ui/i18n.js';
  export { default as DeskIntro } from './ui/study-map/DeskIntro.jsx';
  export { default as Board } from './ui/Board.jsx';
  export { StartPage } from './ui/app/page-views.jsx';
  export { default as TaskConsole } from './ui/tasks/TaskConsole.jsx';
  export { controlItems, appliedText } from './ui/tasks/task-control.js';
  export { logLines } from './ui/tasks/call-model.js';
  export { default as LogPanel } from './ui/tasks/LogPanel.jsx';
  export { methodNote } from './ui/token-usage.js';
  export { TokenEstimateView } from './ui/TokenUsage.jsx';
  export { AudioDashboardView } from './ui/AudioDashboard.jsx';
  export { default as MineruSettings } from './ui/MineruSettings.jsx';
  export { CONVERT_TEXT } from './lib/contexts/audio/convert-support.js';
  export { localizeAppMessage } from './lib/application-messages.js';
  export { WrongBookView } from './ui/WrongBook.jsx';
  export { rescueGate } from './ui/wrongbook-model.js';
  export { IngestBanner } from './ui/app/AppBanners.jsx';
  export { StatsView } from './ui/Dashboard.jsx';
  export { handOffText } from './ui/agent-prompts/index.js';
  export { TOOL_REPAIRS } from './ui/agent-prompts/setup-repairs.js';
  export { default as NotebookDirectory } from './ui/study-map/NotebookDirectory.jsx';
  export { useNotebooks } from './ui/app/use-notebooks.js';
  export { default as Skeleton, SkeletonHandOffs } from './ui/Skeleton.jsx';
  export { ExtendBox } from './ui/SkeletonCanvas.jsx';
  export { default as TaskCardRun } from './ui/TaskCardRun.jsx';
  export { default as Generate } from './ui/Generate.jsx';
  export { default as CompanionViewer } from './ui/companions/CompanionViewer.jsx';
  export { HandOff, HandOffForm } from './ui/hand-off/HandOff.jsx';
  export { useHandOff, handOffTip } from './ui/hand-off/use-hand-off.js';
  export { default as FrontDoor } from './ui/study-map/FrontDoor.jsx';
  export { default as StudyMap } from './ui/StudyMap.jsx';
  export { dismissToday } from './ui/study-map/next-dismiss.js';
  export { default as TopicGroupReminder } from './ui/study-map/TopicGroupReminder.jsx';
  export { buildHomePlan } from './ui/study-map/home-plan.js';
  export { default as TodayCard } from './ui/study-map/TodayCard.jsx';
  export { useCustomLink } from './ui/custom-convert-link.js';
  export { SETUP_FAILED_WHAT } from './ui/install/install-diagnostics.js';
  export { default as PageAsk, pageWords, pageReasons } from './ui/document-preview/PageAsk.jsx';
  export { UnreadImageNotice } from './ui/document-preview/reader/ReadingSections.jsx';
  export { FINDER_ENTRIES, entryTags } from './ui/finder/entries.js';
  export { withAvailability } from './ui/finder/availability.js';
  export { guidanceItemsFor } from './ui/guidance/registry.js';
  export { default as SidebarFooter } from './ui/app/SidebarFooter.jsx';
  export { ASSIST_COPY } from './ui/review/QuestionRun.jsx';
  export { default as ModelSetupGate, MODEL_GATE_FEATURES } from './ui/ModelSetupGate.jsx';
  export { default as GenerationPath } from './ui/GenerationPath.jsx';
  export { runImport, importSummary, importDoneMessage, AllImagesNotice } from './ui/ImportHub.jsx';
  export { PdfDetail } from './ui/PdfConvertJob.jsx';
  export { failureHint } from './ui/marker-install-flow.js';
  export { default as LargeDocumentCard } from './ui/LargeDocumentCard.jsx';
  export { DESKTOP_PARTS, preloadDesktopParts } from './ui/desktop/parts.jsx';
  export { registerHostParts } from './ui/host-parts.js';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { AppContext } from './ui/app/app-context.js';
  export { default as GuidedStudyWorkbench } from './ui/guided-study/GuidedStudyWorkbench.jsx';
  export { StudyProgressPanel } from './ui/guided-study/StudyProgressPanel.jsx';
  export { applyAskTutorMessage } from './ui/agent-prompts/guided-study.js';
  export { deliverToChat } from './ui/hand-off/use-hand-off.js';
  export { setUiLanguage, ui } from './ui/i18n.js';
`);
await m.preloadDesktopParts();

const DESKTOP_HOST = { capabilities: { edition: 'desktop', chat: false, agentTasks: false, landing: false } };
const DSH_HOST = { capabilities: { edition: 'dsh', chat: true, agentTasks: true, landing: true } };
const noop = () => {};

const withHost = (host, node) => h(m.StudyServicesContext.Provider, {
  value: { call: async () => ({}), act: async () => undefined, busy: false, notify: noop, askInChat: noop, host, openSettings: noop, navigate: noop, openModal: noop },
}, node);
const inLanguage = (language, run) => {
  m.setUiLanguage(language);
  try { return run(); } finally { m.setUiLanguage('zh'); }
};
const render = (node, language = 'zh') => inLanguage(language, () => renderToStaticMarkup(node));

/* What a chat-less host must never say. Learner data in the fixtures names neither. */
const FORBIDDEN = { zh: /主会话|DSH/, en: /main[ -]chat(?![\w-])|main conversation|\bDSH\b/i };
/* data-testid="task-check-main-chat" and a link's address (the repository is called dsh-web-studyhub) are not words a learner reads. */
const words = (html) => html.replace(/\s(?:data-[\w-]+|href)="[^"]*"/g, '');
const clean = (text, language, where) => {
  const hit = FORBIDDEN[language].exec(words(text));
  assert.equal(hit, null, hit ? `${where} (${language}) says “${hit[0]}”: …${words(text).slice(Math.max(0, hit.index - 60), hit.index + 60)}…` : '');
};
/** Render `node()` on the desktop in both languages and check the words; -> { zh, en }. `except`: a part of the page that is not checked, with its reason below. */
const desktopClean = (node, where, except = (html) => html) => Object.fromEntries(['zh', 'en'].map((language) => {
  const html = render(withHost(DESKTOP_HOST, node()), language);
  clean(except(html), language, where);
  return [language, html];
}));

const SAMPLE = { loaded: true, deckId: 'd1', sourceId: 's1', draftId: 'dr1' };
const tour = (canChat, full) => m.availableTourSteps(m.TOUR_STEPS, { sample: SAMPLE, full, canChat });

/* ── 1. the tour ─────────────────────────────────────────────────────────────────────────────────────────────────────── */

test('the tour on a chat-less host, short and full, in zh and en, sends nobody to DSH or the main chat', () => {
  for (const full of [false, true]) {
    for (const step of tour(false, full)) {
      for (const text of m.tourStepCopy(step)) {
        clean(text, 'zh', `tour step ${step.id}`);
        const en = inLanguage('en', () => m.ui(text));
        assert.doesNotMatch(en, /[㐀-鿿]/, `tour step ${step.id} has its English`);
        clean(en, 'en', `tour step ${step.id}`);
      }
    }
  }
});

test('the DSH tour keeps its words', () => {
  const by = Object.fromEntries(tour(true, true).map((step) => [step.id, step]));
  assert.match(by['settings-model'].body, /模型的密钥在 DSH 的「设置 › 模型」里填，不在这里填。$/);
  assert.equal(by['settings-model'].modelNote, '还没有可用的模型：先在 DSH 的「设置 › 模型」里填好密钥，再回到这里选用它。');
  assert.match(by.document.body, /图表或扫描页可以发给主会话，截图只在主会话能看图片时有用。$/);
  // 资料解析与检索扩展's step names neither the chat nor DSH since the settings regrouping (#1917): one sentence for both hosts.
  assert.equal(by['settings-extensions'].desktop, undefined);
});

/* ── 2. 录入课程重点 ────────────────────────────────────────────────────────────────────────────────────────────────── */

const focusData = { focus: { courses: [], course: '' }, courses: [], sources: [] };
const focusDialog = (host) => inApp(m, h(m.FocusIntakeDialog, { data: focusData, initialTab: 'image', onClose: noop }), { host });

test('录入课程重点 on the desktop names the button it has, says nothing is saved by copying, and what to do next', () => {
  const zh = render(focusDialog(DESKTOP_HOST));
  clean(zh, 'zh', 'FocusIntakeDialog');
  assert.match(zh, /点「复制提示词」/);
  assert.match(zh, /复制本身不会把重点存进课程/);
  assert.match(zh, /文字 \/ 资料提炼重点」里点「保存重点」/);
  const en = render(focusDialog(DESKTOP_HOST), 'en');
  clean(en, 'en', 'FocusIntakeDialog');
  assert.match(en, /Copying does not save/);
});

test('录入课程重点 in DSH keeps its words', () => {
  const zh = render(focusDialog(DSH_HOST));
  assert.match(zh, /点「发给主会话」会把重点图片存到工作区 studyhub-work\/focus-intake\/，主会话可直接看图或调用本机文字识别整理入库。/);
  assert.match(zh, /告诉主会话哪些要重点记、哪些不考，或者指定课程名。/);
  assert.match(zh, /把重点图片存到工作区并把录入请求填进主会话输入框/);
});

/* ── 3. places that draw their own button or sentence ────────────────────────────────────────────────────────────────── */

const skeletonPage = () => h(m.Skeleton, { data: { root: 'lib', focus: { course: '*', courses: [] } }, onPractice: noop, focusId: null, onFocus: noop });
const viewing = { id: 'k1', title: '示例骨架', scope: [{ deckId: 'd1', topic: 'a' }], nodes: [], relations: [] };
const extendBox = () => h(m.ExtendBox, { node: { id: 'n1', term: 'CAP' }, skeleton: viewing });
const card = { id: 'c1', kind: 'task', topic: 't', prompt: 'Write the script.', rubric: 'atomic', rubricCriteria: [{ id: 'r1', label: 'atomic' }] };
const taskRun = { id: 'run1', deckId: 'd1', card };
const taskOpen = () => h(m.TaskCardRun, { run: taskRun, data: { decks: [] }, value: 'a.lua' });
const taskSelfReported = () => h(m.TaskCardRun, { run: { ...taskRun, feedback: { selfReported: true, grade: 3 } }, data: { decks: [] }, value: '' });
const gen = { kind: 'task', kinds: ['task'], count: 3, difficulty: 'mixed', language: '中文', focus: '', role: '', coverageLevel: 'standard', customCount: '', notation: 'auto' };
const material = { id: 'a', title: '笔记', text: '索引加快查找。', courses: [], usedBy: [], chars: 8 };
const generatePage = (canChat) => h(m.Generate, { data: { root: 'lib', decks: [], drafts: [], jobs: [], sources: [material], modelReady: true, focus: { course: '', courses: [] } },
  busy: false, running: false, act: noop, call: noop, openDraft: noop, setPage: noop, setNotice: noop, genSource: 'files', setGenSource: noop, gen, setGen: noop,
  selectedSources: ['a'], setSelectedSources: noop, setModal: noop, askInChat: noop, openModelSettings: noop, canChat });
const readyLesson = {
  status: 'ready',
  companion: { id: 'comp-1', lessonId: 'l-1', title: 'Lesson', course: 'Course', slideCount: 2, linkedRoot: '/lab' },
  html: '<!doctype html><html><body>Slide</body></html>', file: '/lab/l.html',
  lesson: { id: 'l-1', title: 'Lesson', slideCount: 2, slides: [{ title: 'One', beat: 'open' }, { title: 'Two', beat: 'open' }], terms: {} },
  bootConfig: { channelToken: 'tok', theme: 'dark', initialAnchor: '#1', initialSlide: 1, memory: {} }, relatedCards: [],
};
const viewer = (host) => h(m.StudyServicesContext.Provider, { value: { host, busy: false, call: () => new Promise(noop), act: async () => ({}), notify: noop, openModal: noop, askInChat: noop } },
  h(m.AppContext.Provider, { value: { data: { courses: [], sources: [], decks: [] }, core: { refresh: noop } } },
    h(m.CompanionViewer, { modal: { id: 'comp-1', course: 'Course', openDrawer: true, initialState: readyLesson }, onClose: noop })));

test('知识骨架: the page, its empty line, the extension fold and the concept box copy a prompt on the desktop', () => {
  const page = desktopClean(skeletonPage, 'Skeleton');
  assert.match(page.zh, /复制骨架设计提示词/);
  assert.match(desktopClean(() => h(m.SkeletonHandOffs, { viewing }), 'SkeletonHandOffs').zh, /placeholder="写下想怎么扩展/);
  assert.match(page.zh, /还没有骨架。选好主题后点「复制骨架设计提示词」/);
  const box = desktopClean(extendBox, 'SkeletonCanvas ExtendBox');
  assert.match(box.zh, /<h5>扩展这个概念<\/h5>/);
});

test('知识骨架 in DSH keeps its words', () => {
  const page = render(withHost(DSH_HOST, skeletonPage()));
  for (const text of ['再发给主会话把名词串成结构、修掉只能死记的题。', '在主会话里生成骨架', '还没有骨架。选好主题后点「在主会话里生成骨架」。',
    '让主会话设计骨架并直接改有问题的题卡；保存后骨架出现在下方，改好题卡时信箱会提醒你']) assert.ok(page.includes(text), text);
  const fold = render(withHost(DSH_HOST, h(m.SkeletonHandOffs, { viewing })));
  for (const text of ['更新这份骨架：', '让主会话按现在的题目更新这份骨架', '告诉主会话怎么扩展，例如：加上 CAP 定理', '发给主会话']) assert.ok(fold.includes(text), text);
  const box = render(withHost(DSH_HOST, extendBox()));
  assert.match(box, /<h5>让主会话扩展<\/h5>/);
  assert.match(box, /让主会话按你选的做法扩展这个概念；改好后图会自动刷新并高亮变化/);
});

test('动手任务 on the desktop: hint, placeholder, hover, button and the self-report note copy a prompt', () => {
  const open = desktopClean(taskOpen, 'TaskCardRun before the check');
  assert.match(open.zh, />复制检查提示词</);
  assert.match(desktopClean(taskSelfReported, 'TaskCardRun after a self-report').zh, /想补做验收也可以复制检查提示词交给外部 AI。/);
});

test('动手任务 in DSH keeps its words', () => {
  const open = render(withHost(DSH_HOST, taskOpen()));
  for (const text of ['主会话只读你指定的文件，不扫整个仓库、不跑测试，最多指出 3 处问题，也不会替你改文件。', '例如：src/stock.lua、queries.sql、proof.md（也可切到主会话再选文件）',
    '让主会话只读你指定的文件，按验收标准逐条静态检查并把结果写回这张卡', '在主会话里检查']) assert.ok(open.includes(text), text);
  const after = render(withHost(DSH_HOST, taskSelfReported()));
  assert.match(after, /想补做验收也可以发给主会话检查。/);
});

test('创建题组 passes the host to the note of the chosen question type', () => {
  const zh = render(withHost(DESKTOP_HOST, generatePage(false)));
  assert.match(zh, /复制提示词到外部 AI 做静态验收/);
  assert.doesNotMatch(zh, /完成后在主会话做静态验收/);
  assert.match(render(withHost(DSH_HOST, generatePage(true))), /完成后在主会话做静态验收（不跑测试）。/);
});

test('伴学课: the drawer’s way to dig deeper copies a prompt on the desktop; DSH keeps 发给主会话深挖', () => {
  for (const language of ['zh', 'en']) clean(render(viewer(DESKTOP_HOST), language), language, 'CompanionViewer drawer');
  assert.match(render(viewer(DESKTOP_HOST)), /复制深挖提示词/);
  assert.match(render(viewer(DSH_HOST)), />发给主会话深挖</);
});

/* ── 4. the shared unit: a chat-less host never falls back to the chat's words ────────────────────────────────────────── */

const handOff = (props) => () => h(m.HandOff, { id: 'review.weakTopics', input: {}, ...props });
const formProps = { id: 'skeleton.extend', input: () => ({}), label: '怎么扩展这个骨架', placeholder: '告诉主会话怎么扩展，例如：加上 CAP 定理，并和 BASE 对比；为 RPO/RTO 补两道计算题',
  what: '让主会话按你写的要求扩展这个骨架', submitLabel: '发给主会话' };
function ActionTip({ what, copyWhat }) {
  const handOffApi = m.useHandOff();
  const action = handOffApi.action('import.file', {}, { what, copyWhat });
  return h('p', null, `${action.label}｜${action.tip}`);
}

test('HandOff, HandOffForm and action() drop a sentence that names the main chat when the place has no copy words', () => {
  desktopClean(handOff({ what: '让主会话逐个讲清这一轮还没掌握稳的主题', lead: '想先和主会话聊聊怎么学：' }), 'HandOff what + lead');
  desktopClean(() => h(m.HandOffForm, formProps), 'HandOffForm');
  desktopClean(() => h(m.HandOffForm, { ...formProps, label: '' }), 'HandOffForm without a label');
  desktopClean(() => h(ActionTip, { what: '让主会话抽出或转换音频再导入；文件在输入框里用 @ 选' }), 'useHandOff().action()');
  desktopClean(handOff({ what: m.SETUP_FAILED_WHAT }), 'setup.failed hover');
  for (const language of ['zh', 'en']) clean(inLanguage(language, () => m.handOffTip('让主会话看看', false)), language, 'handOffTip');
});

test('the shared unit keeps a neutral sentence and a place’s own copy words on the desktop, and the chat words in DSH', () => {
  assert.match(render(withHost(DESKTOP_HOST, handOff({ lead: '讲解薄弱点：' })())), /讲解薄弱点：/);
  assert.match(render(withHost(DESKTOP_HOST, h(ActionTip, { what: '让主会话看看', copyWhat: '复制这一步的提示词' }))), /复制提示词｜复制这一步的提示词。复制提示词到剪贴板/);
  const dsh = render(withHost(DSH_HOST, handOff({ what: '让主会话逐个讲清', lead: '想先和主会话聊聊怎么学：' })()));
  assert.match(dsh, /想先和主会话聊聊怎么学：/);
  assert.match(dsh, /让主会话逐个讲清。只填进主会话的输入框/);
  assert.match(render(withHost(DSH_HOST, h(ActionTip, { what: '让主会话看看', copyWhat: '复制这一步的提示词' }))), /发给主会话｜让主会话看看。只填进主会话的输入框/);
  assert.match(render(withHost(DSH_HOST, h(m.HandOffForm, formProps))), /placeholder="告诉主会话怎么扩展/);
});

const pageAsk = (empty) => () => h(m.PageAsk, { scope: { page: 2, empty, chars: 10 }, handOff: { title: '讲义', page: 2 }, thread: { nodes: [] }, askReady: true, modelReady: true, total: 9 });

test('阅读器: no hover text of the desktop’s “复制给 agy CLI” speaks of a workspace', () => {
  const unread = skipped => () => h(m.UnreadImageNotice, { page: 2, text: '一页文字', skipped, unreadImages: { title: '讲义', format: 'pdf', canRenderImage: true } });
  for (const [name, view] of [['PageAsk with text', pageAsk(false)], ['PageAsk without text', pageAsk(true)], ['unread page', unread(false)], ['skipped page', unread(true)]]) {
    const shown = desktopClean(view, name);
    assert.match(shown.zh, /复制给 agy CLI/, `${name}: the control is drawn`);
    assert.doesNotMatch(shown.zh, /工作区/, name);
    assert.doesNotMatch(shown.en, /workspace/i, name);
  }
});

test('阅读器按页提问: the forward line, lead, first hint and refusal name no main chat on the desktop', () => {
  assert.match(desktopClean(pageAsk(false), 'PageAsk with text').zh, /想让外部 AI 接着讲（连这一页的截图路径一起复制）：/);
  assert.match(desktopClean(pageAsk(true), 'PageAsk without text').zh, /点「复制给 agy CLI」：提示词里带上存好的页面截图路径/);
  assert.match(desktopClean(() => h(m.PageAsk, { scope: { page: 2, chars: 10 }, refusal: { status: 'missing' }, thread: { nodes: [] }, askReady: true, modelReady: true }), 'PageAsk refusal').zh,
    /这一页没有能核对的文字：换一页再问，或用「复制给 agy CLI」/);
  assert.match(render(withHost(DSH_HOST, pageAsk(false)())), /想让主会话接着讲（主会话能看图片时可附截图）：/);
  assert.match(render(withHost(DSH_HOST, pageAsk(true)())), /先点按钮，再截这一页的图；主会话能看图片时，把截图粘贴到消息最后。/);
  assert.equal(m.pageReasons.missing, '这一页没有能核对的文字：换一页再问，或用「发给主会话」，截图只在主会话能看图片时有用。');
});

test('the home’s front door and the topic-group reminder name no main chat on the desktop', () => {
  assert.match(desktopClean(() => h(m.FrontDoor), 'FrontDoor').zh, /复制「怎么开始」的话/);
  assert.match(desktopClean(() => h(m.TopicGroupReminder, { grouping: { groups: 0, topics: 20, ungrouped: 20 }, root: 'lib' }), 'TopicGroupReminder').zh, /复制「归并主题」的话/);
});

/* ── 5. 找功能, the glossary and the guidance list ───────────────────────────────────────────────────────────────────── */

const finderData = { contexts: ['study', 'bank', 'generation', 'audio', 'system'], features: {} };
const shownOf = (entry) => [entry.title, entry.what, ...entry.path, entry.unavailable, ...m.entryTags(entry, m.ui, { canChat: false })].filter(Boolean);

test('找功能 on a chat-less host, every entry, shown words in zh and en: no DSH, no main chat', () => {
  for (const data of [finderData, { contexts: [], features: {} }]) {
    for (const language of ['zh', 'en']) {
      inLanguage(language, () => {
        for (const entry of m.withAvailability(m.FINDER_ENTRIES, data, { canChat: false })) {
          for (const text of shownOf(entry)) clean(m.ui(text), language, `finder entry ${entry.id}`);
        }
      });
    }
  }
});

test('找功能: AI 带学 stays listed as unavailable, the term 主会话 is left out as in the sidebar, and DSH keeps its words', () => {
  const desktop = new Map(m.withAvailability(m.FINDER_ENTRIES, finderData, { canChat: false }).map((entry) => [entry.id, entry]));
  assert.ok(desktop.get('guided-study').unavailable);
  assert.equal(desktop.has('term-mainChat'), false);
  assert.equal(desktop.get('hand-off').title, '复制提示词');
  assert.equal(desktop.get('hand-off').unavailable, '');
  const dsh = new Map(m.withAvailability(m.FINDER_ENTRIES, finderData, { canChat: true }).map((entry) => [entry.id, entry]));
  assert.ok(dsh.has('term-mainChat'));
  assert.equal(dsh.get('hand-off').title, '发给主会话');
  assert.match(dsh.get('setting-model').what, /模型的密钥在 DSH 的「设置 › 模型」里填$/);
  // 引导 is a part of 学习画像与引导 since the settings regrouping (#1917), whose line names no chat-only feature: one line for both hosts.
  assert.equal(desktop.get('setting-profile').what, dsh.get('setting-profile').what);
  for (const entry of m.FINDER_ENTRIES) assert.equal(dsh.get(entry.id).what, entry.what, `${entry.id}: DSH reads the source sentence`);
  assert.ok(m.entryTags({ needs: { flag: 'x' } }, (text) => text).some((tag) => tag.startsWith('需要 DSH 开启')));
});

test('every desktop sentence of 找功能 has its English', () => {
  inLanguage('en', () => {
    for (const entry of m.withAvailability(m.FINDER_ENTRIES, { contexts: [], features: {} }, { canChat: false })) {
      for (const text of [entry.title, entry.what, ...entry.path]) assert.doesNotMatch(m.ui(text), /[㐀-鿿]{4,}/, `${entry.id}: ${text}`);
    }
  });
});

test('名词解释 and the guidance list name no main chat on the desktop', () => {
  const footer = (host) => inApp(m, h(m.SidebarFooter), { host, app: { host, nav: { navPage: '' }, session: { actions: {} }, tour: {}, finder: {} } });
  for (const language of ['zh', 'en']) clean(render(footer(DESKTOP_HOST), language), language, 'SidebarFooter');
  assert.match(render(footer(DESKTOP_HOST)), /data-tour="nav-glossary"/);
  for (const item of m.guidanceItemsFor({ experimental: true, system: true, canChat: false, isDesktop: true })) {
    for (const key of ['title', 'trigger', 'where', 'again']) {
      clean(item[key], 'zh', `guidance ${item.id}`);
      clean(inLanguage('en', () => m.ui(item[key])), 'en', `guidance ${item.id}`);
    }
  }
});

/* ── 6. lines that do not go through HandOff ─────────────────────────────────────────────────────────────────────────── */

test('帮我弄懂 form: the note under it names no main chat on the desktop; DSH keeps it', () => {
  for (const language of ['zh', 'en']) clean(inLanguage(language, () => m.ASSIST_COPY.askNote({ canChat: false })), language, 'askNote');
  assert.equal(m.ASSIST_COPY.askNote({ canChat: true }), '提交后才启动后台助教。讲解会出现在这道题下面的问答里，完成时信箱会提醒你；做题和主会话可以继续。');
});

test('the model gate, every feature and shape, with the desktop parts: no main chat, no DSH', () => {
  m.registerHostParts(m.DESKTOP_PARTS);
  try {
    for (const feature of m.MODEL_GATE_FEATURES) {
      for (const variant of ['block', 'inline', 'banner', 'compact']) {
        // The desktop's own form inside the block gate is its own component with its own tests: this is about the gate's words.
        m.registerHostParts({ ModelGateForm: undefined });
        desktopClean(() => h(m.ModelSetupGate, { variant, feature, model: { ready: false, reason: 'no-route' }, onRecheck: noop }), `ModelSetupGate ${feature} ${variant}`);
      }
    }
    const gate = (feature) => render(withHost(DESKTOP_HOST, h(m.ModelSetupGate, { variant: 'block', feature, model: { ready: false, reason: 'no-route' } })));
    assert.match(gate('bookAi'), /读书页、改书页、复制提示词不需要模型。/);
    assert.match(gate('lesson'), /生成讲解要调用 AI 模型。/);
    assert.match(gate('skeleton'), /生成知识骨架要调用 AI 模型。/);
  } finally { m.registerHostParts(Object.fromEntries(Object.keys(m.DESKTOP_PARTS).map((name) => [name, undefined]))); }
  const dsh = render(withHost(DSH_HOST, h(m.ModelSetupGate, { variant: 'block', feature: 'bookAi', model: { ready: false, reason: 'no-route' } })));
  assert.match(dsh, /弄懂和写进这个知识点要调用 AI 模型；读书页、改书页、发给主会话不需要模型。/);
});

const path = { available: true, steps: [{ id: 's1', title: 'One', pages: [], included: true }], included: [], questions: 3, indexed: true, ai: false,
  aiState: { phase: 'idle' }, queueing: false, report: null, patch: noop, refine: noop, brief: () => ({}), queue: noop, groups: [] };

test('分步出题: the line about the built index names no main chat on the desktop', () => {
  assert.match(desktopClean(() => h(m.GenerationPath, { path }), 'GenerationPath').zh, /这些资料的检索索引已建好。/);
  assert.match(render(withHost(DSH_HOST, h(m.GenerationPath, { path }))), /这些资料的检索索引已建好：主会话里的 AI 可以按主题挑页面来定制章节。/);
});

test('the home’s first-stage card with nothing yet names no main chat on the desktop', () => {
  const plan = () => m.buildHomePlan({
    data: { decks: [], sources: [], drafts: [], jobs: [], focus: { method: { own: true, index: 0, counts: { answered: 0, cards: 0 } } } },
    today: { size: 0, due: 0, weak: 0, new: 0, scope: [] }, runs: [], runFor: () => null, activeJobs: [], inFocus: () => true,
    actions: { start: noop, resume: noop, openDraft: noop, addSource: noop },
  }).plan;
  const card = () => h(m.TodayCard, { plan: plan(), todayLabel: '今天' });
  for (const language of ['zh', 'en']) {
    const html = inLanguage(language, () => renderToStaticMarkup(inApp(m, card(), { host: DESKTOP_HOST })));
    clean(html, language, 'TodayCard stage one');
  }
  assert.match(renderToStaticMarkup(inApp(m, card(), { host: DESKTOP_HOST })), /还没有资料 · 导入，或复制提示词让外部 AI 起草/);
  assert.match(renderToStaticMarkup(inApp(m, card(), { host: DSH_HOST })), /还没有资料 · 导入，或请主会话起草/);
});

/* The stage card's 「也可以」 on the home: a finished day of a course whose stage offers AI 带学. Whether it is offered is the same on both hosts; only its words differ. */
const explainData = () => ({
  root: 'lib', sources: [{ id: 's1', title: 'Notes', courses: ['Algorithms'], text: 'Heaps.', chars: 6 }], drafts: [], jobs: [], runs: [], attempts: [], modelReady: true,
  decks: [{ id: 'd1', title: 'DP', course: 'Algorithms', topics: [], cards: [{ id: 'k1', topic: 'DP' }] }],
  courses: [{ id: 'c1', name: 'Algorithms', method: { version: 1, name: 'm', stageIndex: 0, stages: [{ name: '课后消化', activity: 'practice', alternatives: ['explain'] }] } }],
  focus: { mode: 'class', course: 'Algorithms', courses: ['Algorithms'], fresh: [] },
  today: { course: 'Algorithms', size: 1, due: 0, weak: 0, new: 1, ahead: true, scope: [{ deckId: 'd1' }] },
});
const CHAT_EXPLAIN = '把这一阶段的资料交给主会话一步步讲清楚、边讲边问，不懂的地方当场追问。';
const DESKTOP_EXPLAIN = '把这一阶段的资料一步步讲清楚、边讲边问，不懂的地方当场追问。';
const explainPlan = (host) => {
  const data = explainData();
  return m.buildHomePlan({ data, today: data.today, runs: [], runFor: () => null, activeJobs: [], inFocus: () => true, host,
    actions: { start: noop, resume: noop, openDraft: noop, addSource: noop } }).plan;
};

test('the stage card’s 「也可以」 on the desktop reads the desktop words, and is offered on both hosts as before', () => {
  const desktop = explainPlan(DESKTOP_HOST).methodAlt, dsh = explainPlan(DSH_HOST).methodAlt;
  assert.equal(desktop?.activity, 'explain');
  assert.equal(dsh?.activity, 'explain');
  assert.equal(desktop.detail, DESKTOP_EXPLAIN);
  assert.equal(dsh.detail, CHAT_EXPLAIN);
  assert.equal(desktop.title, dsh.title);
  for (const language of ['zh', 'en']) {
    const { methodAlt } = inLanguage(language, () => explainPlan(DESKTOP_HOST));
    clean(`${methodAlt.title} ${methodAlt.detail}`, language, 'home 也可以');
    if (language === 'en') assert.doesNotMatch(methodAlt.detail, /[㐀-鿿]/);
  }
});

/** Run with the 下一步 card already put off for today, which is when the home draws the 「也可以」 line (kept by the app's own dismissToday). */
function withNextCardPutOff(run) {
  const kept = new Map(), before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true,
    value: { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, String(value)), removeItem: (key) => kept.delete(key) } });
  try { m.dismissToday('lib'); return run(); } finally {
    if (before) Object.defineProperty(globalThis, 'localStorage', before); else delete globalThis.localStorage;
  }
}

test('the home page tells its plan which host it is on: the hover beside 「也可以」 is the host’s own', () => withNextCardPutOff(() => {
  const home = (host) => inApp(m, h(m.StudyMap, { data: explainData() }), { host, data: explainData() });
  for (const language of ['zh', 'en']) {
    const html = render(home(DESKTOP_HOST), language);
    assert.match(html, /today-method-alt/, `${language}: the line is drawn`);
    const line = html.slice(html.indexOf('today-method-alt'), html.indexOf('</p>', html.indexOf('today-method-alt')));
    clean(line, language, 'StudyMap today-method-alt');
  }
  assert.ok(render(home(DESKTOP_HOST)).includes(DESKTOP_EXPLAIN));
  assert.ok(render(home(DSH_HOST)).includes(CHAT_EXPLAIN));
}));

function LinkTip() {
  const link = m.useCustomLink({ status: 'complete', documentId: 'doc-1', sourceIds: Array.from({ length: 200 }, (_, i) => `s${i}`), filename: 'book.pdf' });
  return h('p', { 'data-link-icon': link.icon }, `${link.label}｜${link.tip}`);
}

test('深度定制 on a finished job card: the desktop hover copies a prompt with the copy mark; DSH keeps its words and the external mark', () => {
  const desktop = desktopClean(() => h(LinkTip), 'useCustomLink');
  assert.match(desktop.zh, /data-link-icon="copy"/);
  assert.match(desktop.zh, /复制提示词到剪贴板/);
  const dsh = render(withHost(DSH_HOST, h(LinkTip)));
  assert.match(dsh, /data-link-icon="external"/);
  assert.match(dsh, /深度定制这本书｜让主会话问你几个选项，再决定这本书做什么；确认之前不生成任何东西<\/p>/);
});

const pptx = () => new File([new Uint8Array([1])], 'slides.pptx');
const emptyImport = async (canChat) => (await m.runImport([pptx()], { call: async () => ({ sourceIds: [], document: { format: 'pptx' } }), canChat }))[0].error;
const imageDocument = (format) => ({ kind: 'document', format, title: 'x', pages: 3, sourceIds: ['a'], imagePages: [2], courses: [] });

test('导入: an all-picture deck and the done message offer only what the desktop can do', async () => {
  for (const language of ['zh', 'en']) {
    m.setUiLanguage(language);
    try {
      clean(await emptyImport(false), language, 'all-picture slides');
      for (const documents of [[imageDocument('pptx')], [imageDocument('pdf')], [imageDocument('pdf'), imageDocument('pdf')]]) {
        const summary = m.importSummary(documents.map((result) => ({ status: 'done', result })), { canChat: false });
        const message = m.importDoneMessage(summary);
        clean(message, language, 'import done message');
        assert.match(message, /agy CLI/);
      }
    } finally { m.setUiLanguage('zh'); }
  }
  assert.equal(await emptyImport(true), '没有读到可用的文字，这份幻灯片里的图片不会自动识别。可以发给主会话或 agy CLI 看图，或先导出为带文字的 PDF 再导入。');
  assert.match(m.importDoneMessage(m.importSummary([{ status: 'done', result: imageDocument('pdf') }])), /可在阅读器发给主会话或 agy CLI/);
});

test('添加资料: the notice for a file of pictures names who can read it on this host', () => {
  const notice = () => h(m.AllImagesNotice, { item: { id: 1, name: 'slides.pptx', file: pptx(), status: 'error', error: 'x', allImages: true }, courses: [] });
  assert.match(desktopClean(notice, 'AllImagesNotice').zh, /可以把文件交给 agy CLI 来读图并整理导入。/);
  assert.match(render(withHost(DSH_HOST, notice())), /可以把文件交给主会话或 agy CLI 来读图并整理导入。/);
});

const pdfJob = { id: 'j1', status: 'complete', route: 'local', converter: 'mineru', imagePages: [2], skippedPages: [3], chunk: {} };

test('PDF 解析详情: the picture-page hints name no main chat on the desktop', () => {
  const desktop = desktopClean(() => h(m.PdfDetail, { job: pdfJob }), 'PdfDetail').zh;
  assert.match(desktop, /第 2 页含未识别图片，打开资料后可在阅读器复制给 agy CLI 看图。/);
  assert.match(desktop, /第 3 页仅含图片或没有可读文字，已跳过；打开资料后可在阅读器复制给 agy CLI 看图。/);
  const dsh = render(withHost(DSH_HOST, h(m.PdfDetail, { job: pdfJob })));
  assert.match(dsh, /第 2 页含未识别图片，打开资料后可直接发给主会话或 agy CLI 看图。/);
  assert.match(dsh, /第 3 页仅含图片或没有可读文字，已跳过；打开资料后可发给主会话或 agy CLI 看图。/);
});

const largeCard = () => h(m.LargeDocumentCard, { reason: 'pdf-pages', detail: { name: 'book.pdf', file: pptx() }, runnable: true });

test('Marker build failure and the big-textbook card name no main chat on the desktop', () => {
  const plan = { minPython: '3.10', maxPython: '3.13', recommendedPython: '3.12' };
  const hint = (canChat) => m.failureHint('pip-build', { plan, python: '3.12.1', canChat });
  for (const language of ['zh', 'en']) clean(inLanguage(language, () => hint(false)), language, 'marker pip-build');
  assert.match(hint(false), /本机缺少编译工具。点「复制提示词」，把日志贴给外部 AI 让它给出办法。$/);
  assert.match(hint(true), /本机缺少编译工具。点「发给主会话」让主会话看日志、给出办法。$/);
  assert.match(desktopClean(largeCard, 'LargeDocumentCard').zh, /在线解析、复制提示词、高级工具/);
});

test('a hand-off whose input cannot be read says 复制提示词 failed, not 发给主会话, on the desktop', async () => {
  const notices = [];
  let send;
  function Grab() { send = m.useHandOff().send; return null; }
  render(h(m.StudyServicesContext.Provider, { value: { host: DESKTOP_HOST, askInChat: async () => 'copied', notify: (notice) => notices.push(notice) } }, h(Grab)));
  assert.equal(await send('import.file', async () => { throw new Error('读不到'); }), 'failed');
  assert.equal(notices[0].text, '没能复制提示词：读不到');
});

/* ── 7. data safety: which program to close before copying the library folder ───────────────────────────────────────── */

const backupHint = () => h(m.BookBackupHint, { needed: true, root: 'lib' });

test('复习全书的备份说明 on the desktop says to quit StudyHub, never DSH, before copying the library folder', () => {
  const html = desktopClean(backupHint, 'BookBackupHint');
  assert.match(html.zh, /备份：退出 StudyHub（还有别的程序在用这个学习库的话，也一起退出），复制文件夹 lib。恢复：同样先退出，用复制的那份换回原来的文件夹。/);
  assert.match(html.en, /Back up: quit StudyHub \(and any other program using this library\), then copy the folder lib\./);
});

test('复习全书的备份说明 in DSH keeps its words', () => {
  assert.match(render(withHost(DSH_HOST, backupHint())), /备份：关掉 DSH，复制文件夹 lib。恢复：关掉 DSH，用复制的那份换回原来的文件夹。/);
});

/* ── 8. 全局笔记本: the desktop cannot open another library from a row, so a row is not a button ────────────────────── */

const notebook = (extra) => ({ root: 'n1', workspace: 'D:\notes', title: '笔记本一', exists: true, current: false, publishedAt: '2026-01-01', deckCount: 2, dueToday: 3,
  decks: [{ id: 'd1', title: '题组一', due: 3, archived: false }], ...extra });
const shelf = (host, list, onOpen) => withHost(host, h(m.NotebookDirectory, { notebooks: list, onOpen, onPublish: noop, onUnpublish: noop, refresh: noop, onSearch: noop }));
const elsewhere = [notebook({ root: 'here', title: '这里', current: true }), notebook({})];
const alone = [notebook({ root: 'here', title: '这里', current: true, publishedAt: null, decks: [] })];
/* Rows are only drawn when the section is open, and with another notebook it opens by itself. */
const ROW_BUTTON = /<button[^>]*class="nb-row/;

function Opener({ host, onValue }) {
  const core = { call: async () => ({}), act: noop, setError: noop, refs: { notebookRequest: { current: 0 } } };
  onValue(m.useNotebooks({ core, lib: { set: { setNotebooks: noop, setNotebookError: noop }, state: {} }, nav: { page: 'settings' }, host, root: 'lib' }));
  return null;
}
const notebooksOn = (host) => { let value; render(h(Opener, { host, onValue: (next) => { value = next; } })); return value; };

test('全局笔记本: a host that cannot open another workspace gives no open(), so no row pretends to be a link', () => {
  assert.equal(notebooksOn(DESKTOP_HOST).open, undefined);
  assert.equal(typeof notebooksOn({ ...DSH_HOST, openWorkspaceNotebook: async () => 'id' }).open, 'function');
});

test('全局笔记本 on the desktop: rows are read only, say where to change the library, and name no workspace, new chat or ~/.dsh', () => {
  const html = desktopClean(() => h(m.NotebookDirectory, { notebooks: elsewhere, onPublish: noop, onUnpublish: noop, refresh: noop, onSearch: noop }), 'NotebookDirectory');
  assert.doesNotMatch(html.zh, ROW_BUTTON);
  assert.match(html.zh, /D:\notes/);
  assert.match(html.zh, /这些行只能看，点不开。要练别的学习库里的题，到「设置 › 学习库与模型」点「更换目录…」，选那一行写着的文件夹。/);
  assert.match(html.zh, />当前学习库</);
  for (const language of ['zh', 'en']) assert.doesNotMatch(html[language], language === 'zh' ? /工作区|新对话|新建|~\/\.dsh/ : /workspace(?!-)|new conversation|~\/\.dsh/i);
  const empty = desktopClean(() => h(m.NotebookDirectory, { notebooks: alone, folded: false, onPublish: noop, refresh: noop }), 'NotebookDirectory empty');
  assert.doesNotMatch(empty.zh, /工作区|~\/\.dsh/);
  assert.match(empty.zh, /把当前学习库记进本机的笔记本目录/);
});

test('全局笔记本 in DSH keeps its rows as buttons and its words', () => {
  const html = render(shelf(DSH_HOST, elsewhere, noop));
  assert.match(html, ROW_BUTTON);
  for (const text of ['title="在新对话中打开：D:\notes"', '全局到期 · 跨工作区', '>本工作区<']) assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /点不开/);
});

/* ── 9. the repair prompt a desktop learner pastes into an outside AI ──────────────────────────────────────────────── */

/** The text a hand-off button builds on `host` (useHandOff().send, the one way every button hands over), as it reaches askInChat. */
async function handedOver(host, id, input, language = 'zh') {
  let send, text;
  function Grab() { send = m.useHandOff().send; return null; }
  m.setUiLanguage(language);
  try {
    render(h(m.StudyServicesContext.Provider, { value: { host, notify: noop, askInChat: async (value) => { text = value; return 'copied'; } } }, h(Grab)), language);
    m.setUiLanguage(language);
    assert.equal(await send(id, input), 'copied');
  } finally { m.setUiLanguage('zh'); }
  return text;
}
const repairPrompt = (host, failure, language) => handedOver(host, 'setup.failed', failure, language);
const everyFailure = Object.entries(m.TOOL_REPAIRS).flatMap(([tool, codes]) => [...Object.keys(codes), 'some-new-code', 'unsupported']
  .map((code) => ({ tool, code, status: 'failed (install)', summary: 'it stopped', log: 'line' })));
const OTHERS_MINERU = ['home-permissions', 'not-writable'].map((code) => ({ tool: 'mineru', code, status: 'failed (service)', installedBy: 'other' }));

test('修复提示词 on the desktop, every tool and failure code, zh and en: no main chat, no DSH, no workspace, no permission menu of DSH', async () => {
  for (const failure of [...everyFailure, ...OTHERS_MINERU]) {
    for (const language of ['zh', 'en']) {
      const text = await repairPrompt(DESKTOP_HOST, failure, language);
      const where = `${failure.tool}/${failure.code}`;
      clean(text, language, where);
      assert.doesNotMatch(text, language === 'zh' ? /工作区|完全权限|权限菜单|独立浏览器/ : /\bworkspace(?!\w)|full access|permission menu|separate browser/i, where);
      if (language === 'en') assert.doesNotMatch(text.replace(/「[^」]*」/g, ''), /[\u3400-\u9fff]/, `${where} is all English`);
    }
  }
});

test('修复提示词 on the desktop says what to do instead', async () => {
  const writes = await repairPrompt(DESKTOP_HOST, { tool: 'mineru', code: 'not-writable', status: 'failed (install)' });
  assert.match(writes, /告诉我被拒绝的是哪一步、哪个路径，以及在你这个工具里怎么放开这一步的权限（不要提权）/);
  assert.match(writes, /不要读取或修改学习库（[^）]*）和 StudyHub 自己的设置/);
  assert.match(writes, /先帮我把转换结果写到我在 StudyHub 设置里选的那个文件夹里的 studyhub-work\//);
  assert.match(writes, /如果这次放开过权限，最后提醒我改回去/);
  const service = await repairPrompt(DESKTOP_HOST, { tool: 'retrieval-extension', code: 'companion-not-started', status: 'not-started' });
  assert.match(service, /日志、端口、StudyHub 的运行状态）；需要重启 StudyHub 的话告诉我/);
  assert.match(service, /先点「重试启动」，卡片还显示出错的话再点「修复」/);
});

test('修复提示词 in DSH is the same text as before', async () => {
  for (const failure of everyFailure) assert.equal(await repairPrompt(DSH_HOST, failure), m.handOffText('setup.failed', failure, 'zh'));
  const writes = await repairPrompt(DSH_HOST, { tool: 'mineru', code: 'not-writable', status: 'failed (install)' });
  assert.match(writes, /告诉我在主会话输入框左下角的权限菜单里选「完全权限」/);
  assert.match(writes, /和 DSH 自己的设置/);
  assert.match(await repairPrompt(DSH_HOST, { tool: 'retrieval-extension', code: 'companion-not-started' }), /重启 DSH 后这张卡片会自己消失/);
});

/* ── 10. Archify on 知识骨架: its card installs a DSH plugin ────────────────────────────────────────────────────────── */

test('知识骨架 on the desktop recommends no DSH plugin; DSH keeps the card and its install command', () => {
  assert.doesNotMatch(render(withHost(DESKTOP_HOST, skeletonPage())), /data-archify-card|dsh plugin/);
  const dsh = render(withHost(DSH_HOST, skeletonPage()));
  assert.match(dsh, /data-archify-card/);
  assert.match(dsh, /安装到 DSH/);
});

test('用 Archify 画骨架 on the desktop gives the outside AI the project page, not a DSH install command; DSH keeps the command', async () => {
  const input = { skeleton: { id: 'k1', title: '示例骨架' } };
  for (const language of ['zh', 'en']) {
    const text = await handedOver(DESKTOP_HOST, 'skeleton.archify', input, language);
    clean(text.replace(/https:\/\/github\.com\/[\w./-]+/g, ''), language, 'skeleton.archify prompt');
    assert.doesNotMatch(text, /dsh plugin|profile/i);
    assert.match(text, /https:\/\/github\.com\/tt-a1i\/archify/);
  }
  assert.match(await handedOver(DSH_HOST, 'skeleton.archify', input), /给我这条安装命令（命令里的 web 换成我在用的 profile，桌面版通常是 desktop），不要自己画别的图代替：`dsh plugin --profile web add /);
});

/* ── 11. sentences outside the hand-off buttons: 错题本, the recording banner, the old study-flow records ─────────────── */

const leechRow = { deckId: 'd1', deckTitle: '题组', cardId: 'c1', topic: '主题', prompt: '第一题？', assessment: 'graded', lastGrade: 1, lastAt: '2026-10-01T10:00:00Z', kind: 'quiz', leech: true };
const wrongBook = () => h(m.WrongBookView, {
  data: { root: 'r', decks: [{ id: 'd1', course: 'C', title: '题组' }], focus: { course: 'C', courses: [{ name: 'C' }] }, model: { ready: true }, settings: {} },
  course: 'C', items: [leechRow], counts: { total: 1, graded: 1, self: 0, oral: 0, rubric: 0 }, loading: false, err: '', page: 0, pageSize: 100, hasMore: false, recs: null,
  coach: { enabled: true, consent: true, ready: 0, preparing: false, preparingCards: [], readyCards: [], failedCards: [], tasks: [] },
  details: { c1: { deckId: 'd1', cardId: 'c1', correctAnswer: 'A', explanation: '因为…', yourAnswer: 'B', missedAt: '2026-10-01T10:00:00Z' } },
  initial: { expanded: ['c1'] }, onCourse: noop, onReload: noop, onPage: noop, onLoadDetail: noop, onPractice: noop, onPracticePrepared: noop,
  onGenerate: async () => ({}), onOpenSettings: noop, onRescue: noop, onStartExperiment: noop });

test('错题本: the experiment button’s hover on the desktop offers no main-chat way; DSH keeps it', () => {
  const desktop = desktopClean(wrongBook, 'WrongBookView with an opened 顽固题');
  assert.match(desktop.zh, /约 15–30 秒，1–2 次模型调用）；要先配好生成模型。/);
  assert.match(render(withHost(DSH_HOST, wrongBook())), /1–2 次模型调用）；没配生成模型时可走主会话零密钥编译。/);
});

test('错题本 and 复习全书: a host with no main chat is never given the main-chat hand-off box for the experiment', () => {
  assert.equal(m.rescueGate('experiment', { modelReady: false, canChat: false }).type, 'no-model');
});

const ingestBanner = (host) => inApp(m, h(m.IngestBanner), { host, data: { ingest: { deckTitle: '错题', added: 2 } } });

test('录题中 on the desktop does not send the learner to the main chat; DSH keeps the line', () => {
  for (const language of ['zh', 'en']) clean(render(ingestBanner(DESKTOP_HOST), language), language, 'IngestBanner');
  assert.match(render(ingestBanner(DESKTOP_HOST)), /桌面版里没有对话可以贴题；用不到时点「停止录题」。/);
  assert.match(render(ingestBanner(DSH_HOST)), /在主会话里直接贴题目或截图即可/);
});

const statsPage = () => h(m.StatsView, { course: '*', onOpenWorkflowSession: noop, onStartScope: noop,
  data: { decks: [], courses: [], attempts: [], workflowSessions: [{ id: 'w1', title: '一次学习记录', course: '', updatedAt: '2026-09-01T00:00:00Z' }] },
  stats: { today: '2026-10-01', streak: 0, totalAttempts: 0, rates: {}, heatmap: [], trend: [], forecast: [], mastery: { total: 0, counts: { mastered: 0, familiar: 0, learning: 0, weak: 0, new: 0 } }, weak: [], rubricSkills: [] } });

test('历史学习流记录 on the desktop says the course’s 学法 took over, without the main chat; DSH keeps the line', () => {
  const desktop = desktopClean(statsPage, 'StatsView with old study-flow records');
  assert.match(desktop.zh, /学习流已退役，现由每门课的「学法」替代；此前的学习记录保留供随时查阅。/);
  assert.match(render(withHost(DSH_HOST, statsPage())), /现由每门课的「学法」与主会话带学替代/);
});

test('创建题组 on the desktop has no 在主会话里录题 way in, so its page is not reachable', () => {
  assert.doesNotMatch(render(withHost(DESKTOP_HOST, generatePage(false))), /在主会话里录题/);
  assert.match(render(withHost(DSH_HOST, generatePage(true))), /在主会话里录题/);
});

/* ── 12. jobs, usage and keys: no DSH, and no conversation to follow ─────────────────────────────────────────────────── */

const audioReview = () => {
  const contract = { ...jobContract({ type: 'audio-import', id: 'job-1', status: 'complete', filename: 'x', startedAt: '2026-10-08T10:00:00.000Z', finishedAt: '2026-10-08T10:05:00.000Z' }),
    kind: 'audio-review', detail: { files: [], textProvider: 'host' } };
  contract.progress.segments = [{ stage: 'proofread', done: 1, total: 1 }];
  return { id: 'job-1', type: 'audio-import', status: 'complete', contract };
};
const consoleOn = (host) => inApp(m, h(m.TaskConsole, { data: { jobs: [audioReview()], drafts: [], decks: [] }, openers: { resultOf: () => null } }),
  { data: { jobs: [audioReview()] }, host, app: { lib: { taskFocus: null }, canChat: host === DSH_HOST } });

test('任务页 on the desktop: who did the text steps is the generation model set in StudyHub; DSH keeps 由 DSH 模型完成', () => {
  for (const language of ['zh', 'en']) clean(render(consoleOn(DESKTOP_HOST), language), language, 'TaskConsole audio-review');
  assert.match(render(consoleOn(DESKTOP_HOST)), /文字处理由 StudyHub 设置的生成模型完成/);
  assert.match(render(consoleOn(DSH_HOST)), /文字处理由 DSH 模型完成/);
});

const run = { id: 'g1', status: 'running', deckTitle: 'Deck', requestedTotal: 10, savedCount: 2, startedAt: '2026-10-08T10:00:00.000Z', paused: false,
  control: { values: { effortPlanning: 'follow' }, limits: { effortPlanning: { type: 'enum', values: ['follow', 'default', 'low', 'high'] } } } };
const session = { provider: 'p', model: 'some-model', reasoningEffort: 'high' };
const effortLabels = (env) => m.controlItems(run, session, env)[0].options.map((option) => option.label);

test('即时控制 on a chat-less host: the level follows 模型设置, with or without the model’s own levels; DSH keeps 跟随当前会话', () => {
  for (const efforts of [null, [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }]]) {
    assert.equal(effortLabels({ canChat: false, efforts })[0], '跟随模型设置');
    assert.equal(effortLabels({ efforts })[0], '跟随当前会话 · some-model · high');
  }
  assert.equal(m.appliedText({ effortPlanning: 'follow' }, [], false), '已生效 · 规划推理 → 跟随模型设置');
  assert.equal(m.appliedText({ effortPlanning: 'follow' }), '已生效 · 规划推理 → 跟随当前会话');
});

const changed = { events: [{ id: 'e1', at: '2026-10-08T10:00:00.000Z', level: 'info', code: 'control', args: { changed: { effortPlanning: 'follow' } } }], calls: [] };

test('任务日志 names no conversation on a chat-less host', () => {
  assert.match(render(withHost(DESKTOP_HOST, h(m.LogPanel, { contract: changed }))), /规划推理 → 跟随模型设置/);
  assert.match(render(withHost(DSH_HOST, h(m.LogPanel, { contract: changed }))), /规划推理 → 跟随当前会话/);
});

const tokens = (low) => ({ low, high: low });
const estimate = { feature: 'classify', uncachedInputTokens: tokens(4800), cacheReadTokens: tokens(0), outputTokens: tokens(400), inputTokens: tokens(4800), totalTokens: tokens(5200),
  calls: tokens(1), stages: [{ id: 'classify', calls: 1, inputTokens: tokens(4800), outputTokens: tokens(400) }], notes: [] };
const openEstimate = () => h(m.TokenEstimateView, { state: { status: 'ready', estimate }, defaultOpen: true });

test('用量估算的算法说明 names no DSH on the desktop', () => {
  desktopClean(openEstimate, 'TokenEstimateView opened');
  assert.match(render(withHost(DSH_HOST, openEstimate())), /下限按 DSH 的固定估算/);
  assert.equal(m.methodNote(false), '下限按固定估算；上限按 DeepSeek 公布的换算（中文每字约 0.6 token，英文每字符约 0.3）。');
  for (const language of ['zh', 'en']) inLanguage(language, () => clean(m.methodNote(false), language, 'methodNote'));
  assert.equal(m.methodNote(), '下限按 DSH 的固定估算；上限按 DeepSeek 公布的换算（中文每字约 0.6 token，英文每字符约 0.3）。');
});

const emptyUsage = { providers: [], trend: [], timings: [] };
const audioPage = () => h(m.AudioDashboardView, { data: emptyUsage, settings: { dailyLimits: {} }, busy: false, refresh: noop, save: noop });
const cloudMineru = () => h(m.MineruSettings, { initialSettings: { mode: 'cloud', token: { set: false } }, initialLocal: { state: 'not-installed' } });

test('音频用量 and the MinerU key note on the desktop name no DSH; DSH keeps both sentences', () => {
  const audio = desktopClean(audioPage, 'AudioDashboardView');
  assert.match(audio.zh, /课堂实时音频与生成模型的 Token 不计入。/);
  assert.match(render(withHost(DSH_HOST, audioPage())), /课堂实时音频与 DSH Token 不计入。/);
  const key = desktopClean(cloudMineru, 'MineruSettings cloud');
  assert.match(key.zh, /密钥只保存在本机 StudyHub 的设置文件夹里，不进学习库、备份或快照。/);
  assert.match(render(withHost(DSH_HOST, cloudMineru())), /密钥只保存在 DSH 主目录里，不进学习库、备份或快照。/);
});

test('转换后临时文件没清干净: the library’s sentence names no host and has its English', () => {
  assert.equal(m.CONVERT_TEXT.cleanupLeft, '临时文件没能全部清理；它们在本机 StudyHub 的工作文件夹里，不在学习库里，之后会自动清除。');
  const english = m.localizeAppMessage(m.CONVERT_TEXT.cleanupLeft, 'en');
  assert.doesNotMatch(english, /[㐀-鿿]|DSH/);
});

/* ── 13. there is no 工作区 on the desktop ───────────────────────────────────────────────────────────────────────────── */

const noWorkspace = (html, language, where) => assert.doesNotMatch(words(html), language === 'zh' ? /工作区/ : /workspace(?![-\w])/i, where);
const bothLanguages = (node, where) => Object.fromEntries(['zh', 'en'].map((language) => {
  const html = render(node(), language);
  clean(html, language, where);
  noWorkspace(html, language, where);
  return [language, html];
}));

const audioUi = await loadInteractiveUi(`
  export { default as AudioWorkspace } from './ui/audio/AudioWorkspace.jsx';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { setUiLanguage } from './ui/i18n.js';
`);

/** The list opened on `host`, with what `audio.files` answers: everything the fold then says. */
async function audioSearch(host, answer, language = 'zh') {
  const { AudioWorkspace, StudyServicesContext, setUiLanguage } = audioUi.exports, R = audioUi.React;
  setUiLanguage(language);
  const value = { host, call: async () => answer() };
  const mounted = audioUi.mount(() => R.createElement(StudyServicesContext.Provider, { value }, R.createElement(AudioWorkspace, { onPick: noop })));
  try {
    await mounted.act(() => mounted.find((node) => node.type === 'details').props.onToggle({ currentTarget: { open: true } }));
    await new Promise((done) => setTimeout(done, 20));
    await mounted.flush(5);
    const said = (node) => [node.props?.placeholder, node.props?.['aria-label']].filter((text) => typeof text === 'string');
    return [mounted.text(), ...mounted.findAll((node) => !!node.props).flatMap(said)].join(' | ');
  } finally { mounted.unmount(); setUiLanguage('zh'); }
}
const noFiles = () => ({ files: [] });
const oneFile = () => ({ files: [{ path: 'D:\\lib\\talk.mp3', rel: 'talk.mp3', name: 'talk.mp3', size: 10, modified: 0 }] });
const failing = () => { throw new Error('boom'); };

/* The folder the desktop scans for audio and reads staged pictures' relative paths from is the one the learner picked (packages/studyhub-desktop/domain/
   library-place.js workspaceFolderOf). It is the library itself, or the folder around the plugin's hidden .dsh-study, which IS the library then and which the scan
   skips: 「学习库文件夹」 would send a recording where it is never found. */
const NOT_THE_LIBRARY = { zh: /学习库文件夹/, en: /library folder/i };

test('阅读器与录入课程重点 on the desktop say pictures are saved in the folder picked in Settings, not in the library folder', () => {
  const views = [['PageAsk with text', pageAsk(false)], ['PageAsk without text', pageAsk(true)],
    ['unread page', () => h(m.UnreadImageNotice, { page: 2, text: '一页文字', skipped: false, unreadImages: { title: '讲义', format: 'pdf', canRenderImage: true } })]];
  for (const [name, view] of views) {
    const shown = desktopClean(view, name);
    for (const language of ['zh', 'en']) assert.doesNotMatch(shown[language], NOT_THE_LIBRARY[language], `${name}/${language}`);
    assert.match(shown.zh, /设置里所选的文件夹/, name);
  }
  for (const language of ['zh', 'en']) {
    const shown = render(focusDialog(DESKTOP_HOST), language);
    assert.doesNotMatch(shown, NOT_THE_LIBRARY[language], `FocusIntakeDialog/${language}`);
    assert.match(shown, language === 'zh' ? /设置里所选的文件夹里的 studyhub-work\/focus-intake\// : /studyhub-work\/focus-intake\/ in the folder you chose in Settings/);
  }
});

test('the copied prompts that give relative paths or name studyhub-work/ say which folder: the one picked in Settings', async () => {
  const cases = [
    ['reader.page', { title: 'OS', page: 3, stagedImages: ['studyhub-work/focus-intake/b1/01-page-3.png'] }],
    ['course.focus', { course: 'SA', files: ['studyhub-work/focus-intake/b1/01-scope.png'], attached: false }],
    ['course.focus', { course: 'SA', files: ['studyhub-work/focus-intake/b1/01-scope.png'], attached: true }],
    ['method.draftMaterial', { course: 'SA', stage: 'One' }],
    ['setup.failed', { tool: 'mineru', code: 'not-writable', status: 'failed (install)' }],
    ['import.file', { purpose: 'material' }],
  ];
  for (const [id, input] of cases) {
    for (const language of ['zh', 'en']) {
      const text = await handedOver(DESKTOP_HOST, id, input, language);
      assert.doesNotMatch(text, NOT_THE_LIBRARY[language], `${id}/${language}`);
      assert.match(text, language === 'zh' ? /我在 StudyHub 设置里选的那个文件夹/ : /the folder I chose in StudyHub’s Settings/, `${id}/${language}`);
    }
  }
});

test('添加音频 on the desktop searches the folder picked in Settings and says so; DSH keeps 从工作区里找', async () => {
  for (const answer of [noFiles, oneFile, failing]) {
    for (const language of ['zh', 'en']) noWorkspace(await audioSearch(DESKTOP_HOST, answer, language), language, `AudioWorkspace ${answer.name}`);
  }
  assert.match(await audioSearch(DESKTOP_HOST, noFiles), /在设置里选的文件夹里找.*在设置里选的那个文件夹里没有找到音频文件。把录音放进那个文件夹，或用上面的方式选择。/);
  for (const answer of [noFiles, oneFile, failing]) {
    for (const language of ['zh', 'en']) assert.doesNotMatch(await audioSearch(DESKTOP_HOST, answer, language), NOT_THE_LIBRARY[language], language);
  }
  assert.match(await audioSearch(DESKTOP_HOST, oneFile), /所选文件夹根目录/);
  assert.match(await audioSearch(DESKTOP_HOST, failing), /无法列出所选文件夹里的文件：boom/);
  assert.match(await audioSearch(DSH_HOST, noFiles), /从工作区里找.*工作区里没有找到音频文件。把录音放进工作区，或用上面的方式选择。/);
  assert.match(await audioSearch(DSH_HOST, oneFile), /工作区根目录/);
  assert.match(await audioSearch(DSH_HOST, failing), /无法列出工作区里的文件：boom/);
});

const emptyHome = () => {
  const data = { decks: [], sources: [], drafts: [], focus: {} };
  const actions = { start: noop, resume: noop, openDraft: noop, addSource: noop };
  return { data: { ...data, next: null }, home: m.buildHomePlan({ data, today: { due: 0, weak: 0, new: 0, size: 0 }, runs: [], runFor: () => null, activeJobs: [], inFocus: () => true, actions }) };
};
const deskIntro = (host) => { const { data, home } = emptyHome(); return inApp(m, h(m.DeskIntro, { data, home, mastery: {}, start: noop, resume: noop, endRun: noop }), { data, host }); };

test('首页「其他开始方式」 on the desktop speaks of a file on this computer; DSH keeps 用工作区里的文件出题', () => {
  const desktop = bothLanguages(() => deskIntro(DESKTOP_HOST), 'DeskIntro with an empty library');
  assert.match(desktop.zh, /用这台电脑上的文件出题：/);
  assert.match(desktop.zh, /复制提示词交给能读这台电脑文件的外部 AI：让它把你指定的文件加为资料，再出 10 道题。/);
  const dsh = render(deskIntro(DSH_HOST));
  assert.match(dsh, /用工作区里的文件出题：/);
  assert.match(dsh, /让主会话把工作区里的文件加为资料，再出 10 道题/);
});

const startPage = (host) => inApp(m, h(m.StartPage), { host });

/* As the desktop app draws it: with its own host parts (its model setup replaces the session's model choice) and a binding as its sidecar reports one. */
const desktopStartPage = () => inApp(m, h(m.StartPage), { host: DESKTOP_HOST, app: { connection: { binding: { root: 'D:\\lib', pickedRoot: 'D:\\lib', rootSource: 'default', defaultRoot: 'D:\\lib' },
  setBinding: noop, updateBinding: noop, running: false } } });

test('学习库打不开时的起始页 on the desktop names no workspace; DSH keeps its words', () => {
  // (The library notice is the intended DSH migration note, see ALLOWED below, so it is left out here.)
  m.registerHostParts({ ...m.DESKTOP_PARTS, ModelSetup: () => null, LibraryNotice: () => null });
  try {
    const desktop = bothLanguages(desktopStartPage, 'StartPage');
    assert.match(desktop.zh, /学习库还没有打开。下面写着现在用的学习库文件夹；打不开的话，换一个目录再点「重试」。/);
  } finally { m.registerHostParts(Object.fromEntries(Object.keys(m.DESKTOP_PARTS).map((name) => [name, undefined]))); }
  assert.match(render(startPage(DSH_HOST)), /它默认放在当前工作区；打不开的话/);
});

const board = () => h(m.Board, { state: { board: null }, library: { decks: [] } });

test('待办看板 on the desktop is shared by the libraries; DSH keeps 所有工作区', () => {
  const desktop = bothLanguages(() => withHost(DESKTOP_HOST, board()), 'Board header');
  assert.match(desktop.zh, /所有学习库共用。把想做的事记下来，逐步完成。/);
  assert.match(render(withHost(DSH_HOST, board())), /所有工作区共用。把想做的事记下来，逐步完成。/);
});

/* ── 14. 课堂实录: the desktop window has no address bar and is not a browser tab ─────────────────────────────────────── */

const BROWSER_ONLY = { zh: /浏览器|地址栏|chrome:\/\/|Chrome|Edge|localhost/, en: /browser|address bar|chrome:\/\/|Chrome|Edge|localhost/i };

/** What the live class says when starting `kind` fails with the DOMException `name` on `host`: the client the page builds, with the capture APIs refusing. */
async function captureRefusal(host, kind, name) {
  const refuse = async () => { throw Object.assign(new Error('refused'), { name }); };
  const before = { devices: Object.getOwnPropertyDescriptor(globalThis.navigator, 'mediaDevices'), AudioContext: globalThis.AudioContext };
  Object.defineProperty(globalThis.navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: refuse, getDisplayMedia: refuse } });
  globalThis.AudioContext = class {};
  try {
    const client = m.liveClientOn(async () => ({}), host);
    await client.start(kind, {}).catch(() => {});
    return client.getSnapshot().error;
  } finally {
    if (before.devices) Object.defineProperty(globalThis.navigator, 'mediaDevices', before.devices); else delete globalThis.navigator.mediaDevices;
    globalThis.AudioContext = before.AudioContext;
  }
}

test('课堂实录 refused on the desktop points at the system’s microphone permission and the other ways, never at a browser', async () => {
  for (const [kind, name] of [['microphone', 'NotAllowedError'], ['microphone', 'SecurityError'], ['microphone', 'NotSupportedError'], ['tab', 'NotAllowedError'], ['tab', 'TypeError']]) {
    const said = await captureRefusal(DESKTOP_HOST, kind, name);
    assert.ok(said, `${kind} ${name} says something`);
    assert.doesNotMatch(said, BROWSER_ONLY.zh, `${kind} ${name}: ${said}`);
    const english = inLanguage('en', () => m.uiMessage(said));
    assert.doesNotMatch(english, /[㐀-鿿]{4,}/, english);
    assert.doesNotMatch(english, BROWSER_ONLY.en, english);
  }
  assert.equal(await captureRefusal(DESKTOP_HOST, 'microphone', 'NotAllowedError'), '没有拿到麦克风的使用权限。请在系统的麦克风权限设置里允许应用使用麦克风，然后再试。');
  assert.match(await captureRefusal(DSH_HOST, 'microphone', 'NotAllowedError'), /点地址栏左侧的锁形图标/);
  assert.match(await captureRefusal(DSH_HOST, 'tab', 'NotAllowedError'), /浏览器/);
});

const tabBlocked = () => h(m.SourceHint, { kind: 'tab', tabAllowed: false, onUseMicrophone: noop });

test('课堂实录 note under 声音来源 on the desktop offers the microphone or a later import, not another browser window', () => {
  for (const language of ['zh', 'en']) assert.doesNotMatch(words(render(withHost(DESKTOP_HOST, tabBlocked()), language)), BROWSER_ONLY[language]);
  assert.match(render(withHost(DESKTOP_HOST, tabBlocked())), /这个窗口不允许共享标签页，点「开始实录」多半弹不出选择窗口。请改用麦克风；也可以课后在「音频转写」里导入录音。/);
  assert.match(render(withHost(DSH_HOST, tabBlocked())), /或在独立的浏览器窗口里打开 StudyHub/);
});

/* ── 15. AI 带学 的工作台: reachable on the desktop from the home page's 也可以 (ui/study-map/home-plan.js) ──────────────── */

const quizCard = { id: 'c1', deckId: 'd1', kind: 'quiz', topic: 't', prompt: 'Why?', options: [{ id: 'a', text: 'x' }, { id: 'b', text: 'y' }], answer: ['a'], explanation: 'because' };
const flashCard = { id: 'c2', deckId: 'd1', kind: 'flashcard', topic: 't', prompt: 'Why?', answer: 'because' };
const guidedSession = { id: 'gs1', courseId: 'C', status: 'active', goal: { title: 'G', checkItems: [{ id: 'i1', title: 'item' }] } };
const guidedRun = (card, feedback) => ({ id: 'r1', deckId: 'd1', card, revealed: !!feedback, feedback });
const workbench = (host, run) => inApp(m, h(m.GuidedStudyWorkbench, { session: guidedSession, run, host }), { host });
const WORKBENCH_CASES = {
  'a graded question missed': guidedRun(quizCard, { correct: false, grade: 1, selected: ['b'] }),
  'a self-graded question not mastered': guidedRun(flashCard, { correct: false, grade: 1 }),
  'a question not answered yet': guidedRun(quizCard, null),
  'no question yet': null,
};

test('the guided-study workbench on a chat-less host sends nobody to the main chat; DSH keeps its words', () => {
  for (const [where, run] of Object.entries(WORKBENCH_CASES)) {
    for (const language of ['zh', 'en']) {
      const html = render(workbench(DESKTOP_HOST, run), language);
      clean(html, language, `workbench, ${where}`);
      if (language === 'en') assert.doesNotMatch(words(html), /[㐀-鿿]/, `${where}: no Chinese left`);
    }
  }
  assert.match(render(workbench(DESKTOP_HOST, WORKBENCH_CASES['a graded question missed'])), /这道题还没过关，先看下方解析，或复制提示词请外部 AI 讲透/);
  assert.match(render(workbench(DESKTOP_HOST, WORKBENCH_CASES['a self-graded question not mastered'])), /已记入待巩固，先看解析，或复制提示词请外部 AI 讲透/);
  assert.match(render(workbench(DESKTOP_HOST, null)), /复制下面一句，贴给能在这台电脑上运行命令的 AI（比如本机 CLI）就能开始/);
  assert.match(render(workbench(DSH_HOST, WORKBENCH_CASES['a graded question missed'])), /这道题还没过关，先看下方解析或带回主会话讲透/);
  assert.match(render(workbench(DSH_HOST, WORKBENCH_CASES['a self-graded question not mastered'])), /已记入待巩固，先看解析或带回主会话/);
  assert.match(render(workbench(DSH_HOST, null)), /在主会话里说一句就能开始/);
});

test('what the guided session cost names no main chat or DSH panel on a chat-less host', () => {
  const cost = { breakdown: { tutoring: { measured: false }, reusedQuestions: { count: 2 }, generation: { tokens: 10 }, qaOrganize: {} },
    costPerIndependentCheckItem: { tokens: 100, includesTutoring: false } };
  const panel = (canChat) => h(m.StudyProgressPanel, { progress: { items: [] }, cost, defaultExpanded: true, canChat });
  for (const language of ['zh', 'en']) clean(render(panel(false), language), language, 'guided-study cost');
  assert.match(render(panel(false)), /教学讲解与读现场：外部 AI 的用量，StudyHub 记不到/);
  assert.match(render(panel(false)), /每道独立通过的题平均：100[^<]*（不含外部 AI）/);
  assert.match(render(panel(true)), /主会话的用量，见 DSH 的用量面板[\s\S]*（不含主会话）/);
});

test('请教 on a chat-less host: nothing is said before the delivery, and neither its receipt nor the copy names the main chat', async () => {
  assert.deepEqual(await m.applyAskTutorMessage(DESKTOP_HOST, 'x', 'zh'), { status: 'not_filled' });
  const question = { sessionId: 's1', runId: 'r1', deckId: 'd1', cardId: 'c1', stem: 'What is tree height?', answered: false };
  for (const language of ['zh', 'en']) {
    for (const works of [true, false]) {
      const said = [];
      let copied = '';
      m.setUiLanguage(language);
      try {
        await m.deliverToChat({ host: DESKTOP_HOST, prompt: m.handOffText('guided.ask', { ...question, host: 'desktop' }, language), notify: (notice) => said.push(notice),
          openSheet: (sheet) => { copied = sheet.text; },
          clipboard: { writeText: async (text) => { if (!works) throw new Error('refused'); copied = text; } } });
      } finally { m.setUiLanguage('zh'); }
      clean(copied, language, 'guided.ask copy');
      for (const notice of said) if (notice) clean(`${notice.title} ${notice.text}`, language, 'guided.ask receipt');
      if (works) assert.match(said.at(-1).text, language === 'zh' ? /已复制提示词，可粘贴到任意 AI 对话/ : /\S/);
      else assert.equal(said.filter(Boolean).length, 0, 'a refused clipboard opens the card and says nothing was copied');
    }
  }
});

/* ── the guard ───────────────────────────────────────────────────────────────────────────────────────────────────────── */

/* The one place that names DSH on purpose on the desktop. A new entry needs its reason. */
const ALLOWED = [
  { why: 'the folder the learner picked already holds the DSH plugin’s library: the page has to say whose library is being used (migration)',
    node: () => h(m.DESKTOP_PARTS.LibraryNotice, { binding: { root: 'D:\\notes\\.dsh-study', pickedRoot: 'D:\\notes' } }), says: /DSH/ },
];

test('the exceptions of the guard still say what they are excepted for', () => {
  for (const entry of ALLOWED) {
    assert.ok(entry.why.length > 20);
    assert.match(render(withHost(DESKTOP_HOST, entry.node())), entry.says, `${entry.why}: if it no longer names DSH, drop the exception`);
  }
});

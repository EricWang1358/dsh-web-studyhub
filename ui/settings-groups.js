import { createElement, Fragment, lazy } from 'react';
import { groupSourcesByDocument } from '../lib/contracts/materials/document-groups.js';
import { bigDocuments } from '../lib/contracts/materials/document-file.js';
import { JOB_TYPES } from '../lib/contracts/job-contract.js';

export const SETTINGS_GROUPS = Object.freeze([
  { id: 'common', title: '常用' },
  { id: 'once', title: '课程与扩展' },
  { id: 'advanced', title: '高级' },
]);

const section = (id, anchors, load, needs, partNeeds) => ({ id, anchors, load, needs, partNeeds });
const availableOn = (entry, capabilities) => !entry.needs || capabilities[entry.needs];

/** `desktop`: what a host with no main chat reads in place of the chat's own words (ui/host-copy.js forHost; 找功能 shows it). */
function category(id, group, title, sections, purpose, aliases = [], desktop = null) {
  const load = async () => {
    const panes = await Promise.all(sections.map(async (entry) => ({ entry, Pane: (await entry.load()).default })));
    function CategoryPane(services) {
      return createElement(Fragment, null, panes.filter(({ entry }) => availableOn(entry, services.capabilities))
        .map(({ entry, Pane }) => createElement(Pane, { ...services, key: entry.id })));
    }
    return { default: CategoryPane };
  };
  const needs = sections.every((entry) => entry.needs === sections[0].needs) ? sections[0].needs : undefined;
  return { id, group, title, purpose, aliases, ...(desktop ? { desktop } : {}), sections, needs, anchors: sections.flatMap((entry) => entry.anchors), load, Component: lazy(load) };
}

// The sidebar groups the existing panels. Each panel retains its deep links and host requirements.
export const SETTINGS_CATEGORIES = Object.freeze([
  category('appearance', 'common', '界面', [
    section('appearance', ['settings-appearance', 'settings-appearance-mode', 'settings-appearance-language', 'settings-appearance-theme', 'settings-appearance-accent', 'settings-appearance-scale', 'settings-appearance-sound', 'settings-appearance-font', 'settings-appearance-motion', 'settings-appearance-contrast', 'settings-appearance-density', 'settings-appearance-radius', 'settings-appearance-craft', 'settings-appearance-reset', 'settings-appearance-transfer'], () => import('./settings/AppearancePane.jsx')),
    section('science', ['settings-science'], () => import('./settings/SciencePane.jsx')),
  ], '界面模式（完整 / 简洁 / 极简）、语言、外观、公式和图片的显示，以及本地计算工具', ['公式、图片与计算工具']),
  category('model', 'common', '学习库与模型', [
    section('model', ['settings-model'], () => import('./settings/ModelPane.jsx')),
  ], '选择学习库文件夹和用于出题的 AI 模型；模型的密钥在 DSH 的「设置 › 模型」里填', [],
  { purpose: '选学习库放在哪个文件夹，也配置本机 CLI 或 API Key 模型来出题' }),
  category('practice', 'common', '练习与复习节奏', [
    section('practice', ['settings-practice'], () => import('./settings/PracticePane.jsx')),
    section('schedule', ['settings-data', 'settings-exam-alignment'], () => import('./settings/SchedulePane.jsx')),
  ], '每轮题数、自动跳下一步、顽固题标准、FSRS-6 间隔复习和考前安排', ['练习', '间隔复习 · FSRS-6', '复习调度']),
  category('generation', 'common', '出题与笔记偏好', [
    section('generation', ['settings-generation', 'settings-generation-time'], () => import('./settings/GenerationPane.jsx'), 'generation'),
    section('daily-recap', ['settings-daily-recap'], () => import('./settings/DailyRecapPane.jsx')),
  ], '题型、难度、覆盖强度和生成时限，以及每日讲解合集的默认设置', ['出题偏好', '每日讲解合集']),
  category('courses', 'once', '课程管理', [
    section('courses', ['settings-courses'], () => import('./settings/CoursesPane.jsx')),
    section('exam-prep', ['settings-exam-prep'], () => import('./settings/ExamPrepPane.jsx'), 'generation'),
  ], '管理课程的考试日期、重点知识点、课程合并及备考补习的默认值', ['课程', '备考补习']),
  category('materials', 'once', '资料解析与检索扩展', [
    section('mineru', ['settings-mineru', 'settings-marker'], () => import('./settings/MineruPane.jsx'), undefined, { routes: 'audio' }),
    section('retrieval', ['settings-extensions'], () => import('./settings/RetrievalPane.jsx'), 'generation'),
    section('audio', ['settings-audio', 'settings-live-pause'], () => import('./settings/AudioPane.jsx'), 'audio'),
  ], 'PDF 转换、长文档检索、本地索引和音频转写', ['PDF 转换', '检索扩展', '音频转写']),
  category('profile', 'once', '学习画像与引导', [
    section('profile', ['settings-profile', 'settings-sample'], () => import('./settings/ProfilePane.jsx')),
    section('guidance', ['settings-guidance'], () => import('./settings/GuidancePane.jsx')),
  ], '学习画像、示例课程、功能导览和各处提示', ['学习画像与导览', '引导']),
  category('data', 'once', '备份导入与更新', [
    section('data', ['settings-backup', 'settings-legacy-import'], () => import('./settings/DataPane.jsx')),
    section('update', ['settings-update', 'settings-diagnostic'], () => import('./settings/UpdatePane.jsx')),
  ], '备份与恢复、导入旧学习库、查看版本和检查更新', ['导入、计划与备份', '关于与更新']),
  category('advanced', 'advanced', '使用记录与实验功能', [
    section('usage', ['settings-usage'], () => import('./settings/UsagePane.jsx'), 'system'),
    section('experimental', ['settings-experimental', 'settings-jev'], () => import('./settings/ExperimentalPane.jsx'), 'system'),
  ], '本机使用频率记录和实验功能的独立开关', ['使用频率记录', '实验性功能']),
]);

/** The categories this host can show, in list order. */
export const categoriesFor = (capabilities = {}) => SETTINGS_CATEGORIES.filter(
  (entry) => entry.sections.some((pane) => availableOn(pane, capabilities)),
);

/** Is a separately gated part of a settings panel available on this host? */
export const partAvailable = (id, part, capabilities = {}) => {
  const needs = SETTINGS_CATEGORIES.flatMap((entry) => entry.sections).find((entry) => entry.id === id)?.partNeeds?.[part];
  return !needs || !!capabilities[needs];
};

/** The category a deep link or a tour anchor (a data-tour id) lives in, or null. */
export const categoryForAnchor = (anchor) => SETTINGS_CATEGORIES.find(category => category.anchors.includes(anchor))?.id ?? null;

/** Settings click handlers can also receive an event. Only registered anchor strings are targets. */
export const settingsSectionOr = (section, fallback) => (typeof section === 'string' && categoryForAnchor(section) ? section : fallback);

/** What starts selected: the deep link, else the first category that needs attention, else the one used last, else the first. */
export function initialCategory({ available, focusSection = '', missing = [], last = '' } = {}) {
  const choices = available ?? SETTINGS_CATEGORIES;
  const linked = choices.find((entry) => entry.anchors.includes(focusSection));
  const needing = choices.find((entry) => missing.includes(entry.id));
  const previous = choices.find((entry) => entry.id === last || entry.sections.some((pane) => pane.id === last));
  return (linked ?? needing ?? previous ?? choices[0])?.id;
}

/** What this library actually needs set up, by sidebar group. An unknown host status marks nothing. */
export function settingsGroupState({ data, status = {} } = {}) {
  const modelMissing = data?.model ? data.model.ready === false : data?.modelReady === false;
  const books = bigDocuments(groupSourcesByDocument(data?.sources || []));
  const hasRecordings = (data?.sources || []).some((source) => source.audio) || (data?.jobs || []).some((job) => job.type === JOB_TYPES.AUDIO_IMPORT);
  const audioMissing = hasRecordings && status.audio?.configured === false;
  const mineruMissing = books.some((item) => !item.converted && !item.chapters?.length) && status.mineru?.configured === false;
  const search = status.retrieval?.status;
  const retrievalMissing = books.length && search?.extension && !search.extension.installed && search.extension.canInstall !== false
    && (!search.effective || search.effective === 'builtin');
  const missing = { model: modelMissing, audio: audioMissing, mineru: mineruMissing, retrieval: retrievalMissing };
  return Object.fromEntries(SETTINGS_GROUPS.map(({ id }) => [id, {
    missing: SETTINGS_CATEGORIES.filter((entry) => entry.group === id && entry.sections.some((pane) => missing[pane.id])).map((entry) => entry.id),
  }]));
}

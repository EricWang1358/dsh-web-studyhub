/* Pure post-import toast and navigation outcome helpers shared by ImportHub, use-source-import and import-handoff
   so the app shell does not pull ImportHub.jsx (50 KB + import-hub.css + LargeDocumentCard) into the workspace closure. */

import { ui, uiFormat } from './i18n.js';
import { isPagedFormat, isSlideFormat } from '../lib/contracts/materials/document-file.js';
import { pageListText } from './unread-visuals.js';

/** The confirmation toast: “已导入「X」（N 页）” and what else happened. */
export function importDoneMessage({ documents = [], decks = [], conversions = [], chatless = false } = {}) {
  const parts = [];
  if (documents.length === 1) {
    const [document] = documents;
    parts.push(!isPagedFormat(document.format) ? uiFormat('已导入「{0}」', [document.title])
      : document.pages === 1 ? uiFormat('已导入「{0}」（1 页）', [document.title]) : uiFormat('已导入「{0}」（{1} 页）', [document.title, document.pages]));
    // A course the name of the file suggested is said (it was a guess); the learner's own choice is already on the screen.
    if (document.courseHow === 'file-name' && document.courses?.[0]) parts.push(uiFormat('归入「{0}」（文件名里有课程名）', [document.courses[0]]));
    const slide = isSlideFormat(document.format);
    if (document.skippedPages?.length) {
      parts.push(slide
        ? uiFormat('第 {0} 张仅含图片或没有文字已跳过', [pageListText(document.skippedPages)])
        : uiFormat('第 {0} 页仅含图片或没有文字已跳过', [pageListText(document.skippedPages)]));
    }
    if (document.imagePages?.length) {
      parts.push(slide
        ? uiFormat(chatless ? '第 {0} 张含未识别图片、图表或嵌入对象，可在阅读器复制给 agy CLI' : '第 {0} 张含未识别图片、图表或嵌入对象，可在阅读器发给主会话或 agy CLI', [pageListText(document.imagePages)])
        : uiFormat(chatless ? '第 {0} 页含未识别图片，可在阅读器复制给 agy CLI' : '第 {0} 页含未识别图片，可在阅读器发给主会话或 agy CLI', [pageListText(document.imagePages)]));
    }
  } else if (documents.length > 1) {
    parts.push(uiFormat('已导入 {0} 份资料', [documents.length]));
    const withUnread = documents.filter((document) => document.imagePages?.length || document.skippedPages?.length).length;
    if (withUnread > 0) parts.push(uiFormat(chatless ? '其中 {0} 份含未识别图片或仅图片页，可在阅读器复制给 agy CLI' : '其中 {0} 份含未识别图片或仅图片页，可在阅读器发给主会话或 agy CLI', [withUnread]));
  }
  if (decks.length === 1) parts.push(uiFormat('题组「{0}」已存为草稿（{1} 题）', [decks[0].title, decks[0].cards?.length || 0]));
  else if (decks.length > 1) parts.push(uiFormat('{0} 个题组已存为草稿', [decks.length]));
  const providers = new Set(conversions.map((job) => (job.converter === 'marker' ? 'Marker' : 'MinerU')));
  const provider = providers.size === 1 ? [...providers][0] : '';
  if (conversions.length === 1) parts.push(uiFormat('「{0}」正在后台用 {2} 解析（{1} 页），进度在资料页', [conversions[0].name, conversions[0].pages, provider]));
  else if (conversions.length > 1) parts.push(provider
    ? uiFormat('{0} 份 PDF 正在后台用 {1} 解析，进度在资料页', [conversions.length, provider])
    : uiFormat('{0} 份 PDF 正在后台解析，进度在资料页', [conversions.length]));
  return parts.join(ui('；'));
}

/**
 * What the App does once an import is complete. From 创建题组 the new material
 * is ticked where the learner is; otherwise 资料 opens with it highlighted.
 * A single JSON deck opens its draft. Returns { page?, highlight?, select?,
 * openDraft?, notice: { text, tone, action?: 'generate' } } or null.
 */
export function importOutcome(summary, { page } = {}) {
  if (!summary?.done) return null;
  const ids = summary.sourceIds || [], decks = summary.decks || [];
  const text = importDoneMessage(summary);
  if (ids.length && page === 'generate')
    return { select: ids, notice: { text: uiFormat('{0}。已勾选，可以直接生成题组。', [text]), tone: 'success' } };
  if (ids.length) return { page: 'sources', highlight: ids, select: ids, notice: { text, tone: 'success', action: 'generate' } };
  if (decks.length === 1)
    return { openDraft: decks[0], notice: { text: uiFormat('已导入「{0}」共 {1} 题。可检查后直接发布。', [decks[0].title, decks[0].cards?.length || 0]), tone: 'success' } };
  if (decks.length) return { page: 'library', notice: { text, tone: 'success' } };
  return { page: 'sources', notice: { text, tone: 'success' } };
}

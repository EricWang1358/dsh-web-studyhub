import React, { useContext, useState } from 'react';
import { ui, uiFormat } from '../i18n.js';
import { Button, HelpTip, IconButton, InlineMessage, TextArea, Tooltip } from '../components/index.js';
import { READER_HINTS, useReaderHint } from './reader/hints.js';
import { usePagePresets, visiblePagePresets } from './reader/page-presets.js';
import { HandOff } from '../hand-off/HandOff.jsx';
import { hasChatHost } from '../hand-off/use-hand-off.js';
import { hostWords } from '../host-copy.js';
import { stageImageFiles } from '../hand-off/stage-images.js';
import { StudyServicesContext } from '../study-context.jsx';
import { useLiveEffect } from '../use-async.js';
import AskThread from './AskThread.jsx';
import QuickIntents, { PAGE_INTENTS, PAGE_RANGE_INTENTS } from './QuickIntents.jsx';
import PageRange from './PageRange.jsx';
import { pagesLabel } from './page-scope.js';
import { PAGE_EVIDENCE_MAX, PAGE_RANGE_EVIDENCE_MAX } from '../../lib/contracts/reader-passage-contract.js';
import PagePresets from './PagePresets.jsx';
import ReaderModelGate from './ReaderModelGate.jsx';

const noop = () => {};
/** Why a page question could not be asked, in the words of a page, each with what to do next (a selection's reasons talk about selecting again). */
export const pageReasons = {
  missing: '这一页没有能核对的文字：换一页再问，或用「发给主会话」，截图只在主会话能看图片时有用。',
  stale: '这份资料刚更新过：关掉阅读器再打开，就能接着问这一页。',
  ambiguous: '这一页对应了好几段文字：切换到「阅读」，选中要问的那一段。',
  unavailable: '现在没有可用的模型：先在设置里连上模型，再回来问。',
};
export const PAGE_REFUSED = '这次没能提交关于这一页的问题。';
/* Where there is no main chat the page is copied for an AI that can read this computer's pictures (the 复制给 agy CLI button below). */
const COPY_PAGE_REASONS = { missing: '这一页没有能核对的文字：换一页再问，或用「复制给 agy CLI」交给能读本机图片的 AI。' };
export const pageReasonOf = (status, canChat = true) => hostWords(canChat, pageReasons[status] || '', COPY_PAGE_REASONS[status] || '') || PAGE_REFUSED;

/** The control after a hint in the panel (else the one before it): closing a hint must not drop the keyboard onto the page. */
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
function nextFocusable(panel, hint) {
  const candidates = [...panel.querySelectorAll(FOCUSABLE)].filter(el => !hint.contains(el) && (el.getClientRects?.().length ?? 1));
  const after = candidates.find(el => hint.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
  if (after) return after;
  // Nothing after the hint: the box before it is where a learner who just read the hint would type, not a preset chip that sends on Enter.
  const field = panel.querySelector('textarea:not([disabled]), input:not([disabled]):not([type="hidden"])');
  if (field?.getClientRects?.().length) return field;
  return candidates.filter(el => hint.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING).pop() ?? null;
}

/** A first-visit hint: one sentence, closed for good with its own explicitly named button (reader/hints.js); closing keeps the keyboard in the panel. */
function FirstHint({ id, dismiss, children }) {
  const [shown, close] = useReaderHint(id);
  if (!shown) return null;
  const onDismiss = event => {
    const hint = event.currentTarget.closest('[data-reader-hint]'), panel = hint?.closest('.study-page-ask');
    const next = hint && panel ? nextFocusable(panel, hint) : null;
    close();
    (next || panel)?.focus?.();
  };
  return <InlineMessage tone="info" className="study-page-ask__hint" data-reader-hint={id} onDismiss={onDismiss} dismissText={ui(dismiss)}>{children}</InlineMessage>;
}

/**
 * The learning panel in the 原始 PDF view (issue #456): the question is about the current page, which the panel names, never about an
 * old selection. One box and the thread of answers; keeping answers as annotations, saving them as cards and topping up a deck need a
 * selected passage and stay in 阅读. The model reads only the page's saved text, so figures are pointed to 看原页. The presets are the
 * four built-ins and the learner's own (#485, reader/page-presets.js); them being hidden or not is kept in this browser.
 */
/*
 * 发给主会话 of a page (registry id reader.page): the material's name, the page and its saved text, and the question typed on THIS page; the screenshot
 * is the learner's to paste, and helps only when their chat takes pictures. The hover says to press first and take the screenshot after: without a
 * chat (or with words already in its box) the message goes onto the clipboard and would replace a screenshot copied before.
 */
const HAND_OFF_WHAT = '把这一页的文字和你在上面写的问题发给主会话。先点这里，再截图：没有主会话时这段话会占用剪贴板。当前模型看不了图片时，带截图的消息发不出去';
const HAND_OFF_WHAT_EMPTY = '把资料名和页码发给主会话。先点这里，再截图：没有主会话时这段话会占用剪贴板。当前模型看不了图片时，带截图的消息发不出去';

/* With no main chat the page's picture is saved to disk and its path goes in the copied prompt (pagePicture), so nobody takes a screenshot either. */
const COPY_PAGE_WORDS = {
  forward: '点「复制给 agy CLI」：提示词里带上存好的页面截图路径，贴给能读这台电脑图片的 AI。',
  lead: '想让外部 AI 接着讲（连这一页的截图路径一起复制）：',
  hint: '点一个预设就直接提问；图表或扫描页可以点「复制给 agy CLI」，交给能读本机图片的 AI。',
};

/** The words of the way to the main chat: with the model the host says takes images the picture goes along (#488) and nobody takes a screenshot; otherwise the screenshot is the learner's. */
export const pageWords = (picture, canChat = true) => (!canChat ? COPY_PAGE_WORDS : picture ? {
  what: '把这一页的文字、这一页的图和你在上面写的问题放进主会话的输入框，由你按发送',
  whatEmpty: '把资料名、页码和这一页的图放进主会话的输入框，由你按发送',
  forward: '点按钮，这一页的图会放进主会话的输入框，由你按发送。',
  lead: '想让主会话接着讲（连这一页的图一起）：',
  hint: '点一个预设就直接提问；图表或扫描页可以「发给主会话」，这一页的图会一起放进输入框。',
} : {
  what: HAND_OFF_WHAT,
  whatEmpty: HAND_OFF_WHAT_EMPTY,
  forward: '先点按钮，再截这一页的图；主会话能看图片时，把截图粘贴到消息最后。',
  lead: '想让主会话接着讲（主会话能看图片时可附截图）：',
  hint: '点一个预设就直接提问；图表或扫描页可以「发给主会话」，截图只在主会话能看图片时有用。',
});

/** 4-state vision capability of the DSH main chat model: 'supported' | 'unsupported' | 'unknown' | 'none'. */
export function visionStateOf(takes) {
  if (takes === true) return 'supported';
  if (takes === false) return 'unsupported';
  if (takes === null) return 'none';
  return 'unknown';
}

/** Query and track the DSH main chat model's 4-state image capability when the host has a chat composer. */
export function useVisionState(host, enabled = true) {
  const canChat = hasChatHost(host);
  const model = host?.sessionModel;
  const [state, setState] = useState('none');
  useLiveEffect((isLive) => {
    if (!enabled || !canChat || typeof host?.chatTakesPictures !== 'function') { setState('none'); return; }
    Promise.resolve().then(() => host.chatTakesPictures()).then(
      takes => { if (isLive()) setState(visionStateOf(takes)); },
      () => { if (isLive()) setState('unknown'); },
    );
  }, [enabled, canChat, host, model?.provider, model?.model]);
  return state;
}

export const VISION_UNSUPPORTED_NOTICE = '当前主会话模型不支持看图，发过去只会带文字；如需看图请先在主会话换一个能看图的模型。';

/**
 * What goes with 发给主会话 / agy CLI of a page, asked at the press (the learner may have changed the model):
 * - In DSH (`hasChatHost(host)`): the host must say this model takes images, because a picture for one that does not blocks the whole message.
 *   Only then is anything drawn -> `{ picture: { images, wanted } | { refused } }`, or `{}` on a host without attachment faces.
 * - In Desktop / standalone (`!hasChatHost(host)`): render the page image(s) and stage them into the workspace via `focus.images.stage`
 *   -> `{ stagedImages: string[] }`, so `reader.page` carries disk paths for `agy CLI`.
 */
export async function pagePicture(host, handOff, onDrawing = noop, { call } = {}) {
  if (!handOff?.loadImages) return {};
  if (!hasChatHost(host)) {
    if (typeof host?.stageFocusImages !== 'function' && typeof call !== 'function') return {};
    onDrawing(true);
    try {
      const files = await handOff.loadImages().catch(() => []);
      if (!files?.length) return {};
      const staged = await stageImageFiles({ files, host, call, fallbackName: 'page.jpg' });
      return staged.files?.length ? { stagedImages: staged.files } : {};
    } finally { onDrawing(false); }
  }
  if (typeof host?.chatTakesPictures !== 'function') return {};
  let takes;
  try { takes = await host.chatTakesPictures(); } catch { takes = undefined; }
  if (takes === null) return {};
  if (takes !== true) return { picture: { refused: takes === false ? 'model' : 'unknown' } };
  onDrawing(true);
  try { return { picture: { images: await handOff.loadImages().catch(() => []), wanted: handOff.pages || 1 } }; } finally { onDrawing(false); }
}

/** 接着读 (#488): what the panel says of a cut part, and how much the next press sends (one press, one part, nothing read before goes again). */
function CutNote({ cut, range, disabled, onContinue }) {
  const end = (cut.offset || 0) + cut.used, next = Math.min(cut.chars - end, range ? PAGE_RANGE_EVIDENCE_MAX : PAGE_EVIDENCE_MAX);
  return <div className="study-page-ask__cut">
    <InlineMessage tone="info">{cut.offset ? uiFormat('这次读到第 {0} 字（共 {1} 字）。', [end, cut.chars]) : uiFormat('内容很长，回答只读了前 {0} 字（共 {1} 字）。', [end, cut.chars])}</InlineMessage>
    <Tooltip layer group="ask-help" content={ui('只发送后面这段文字和同一个问题，前面读过的不再发送；每按一次调用一次模型。')}>
      <Button size="sm" disabled={disabled} onClick={onContinue}>{uiFormat('接着读后面 {0} 字', [next])}</Button>
    </Tooltip>
  </div>;
}

/** The input of reader.page: the page and the question typed on it; a page without saved text has no box, so nothing typed goes with it. */
export const pageHandOffInput = ({ loadImages, pages, ...handOff }, question, empty) => ({ ...handOff, question: empty ? '' : question });

export default function PageAsk({ scope, handOff = null, onQuick, resolution, refusal = null, question = '', thread, notice = '', noticeWhy = '', cut = null, error = '', askReady = false, modelReady = false,
  list = null, sectionRef, total = 0, onPage, onRange, onContinue, onQuestion, onAsk, onAskInside, onRetryNode, onToggleNode }) {
  const asking = thread.nodes.some(node => node.parentId === null && node.status === 'asking');
  const refused = refusal || (resolution && resolution.status !== 'resolved' ? resolution : null);
  // Only where an app can take it (the reader also runs as a bare preview of the host, which has no chat and no notices).
  const services = useContext(StudyServicesContext), canHandOff = !!services && !!handOff;
  const host = services?.host, call = services?.call;
  // The words follow what a press will do: the panel asks when it opens and when the model changes; the press asks again (pagePicture).
  const visionState = useVisionState(host, canHandOff && !!handOff?.loadImages);
  const picture = visionState === 'supported';
  const visionUnsupported = canHandOff && hasChatHost(host) && visionState === 'unsupported';
  const [drawing, setDrawing] = useState(false);
  // The bare preview of the reader has no services: it keeps the chat's words, as before.
  const canChat = hasChatHost(host);
  const words = pageWords(picture, canChat);
  // The presets of this browser (#485): visiblePagePresets puts the built-ins not hidden before the learner's own; the dialog that adds and
  // changes them is outside the section, so it never nests a form inside the question form.
  const [presets, updatePresets] = usePagePresets(), [managing, setManaging] = useState(false);
  const locked = !askReady || asking || !!refused, range = !!scope.to, label = pagesLabel(scope);
  const handOffInput = async () => ({ ...pageHandOffInput(handOff, question, false), ...await pagePicture(host, handOff, setDrawing, { call }) });
  const handOffEmptyInput = async () => ({ ...pageHandOffInput(handOff, question, true), ...await pagePicture(host, handOff, setDrawing, { call }) });
  return <>
    <section className="study-document-learning study-page-ask" aria-label={ui('按页提问')} ref={sectionRef} data-scope="page" data-tour="reader-page-ask" tabIndex={-1}>
      {list}
      {/* The page can be turned from here too: on a narrow reader the panel covers the page controls. */}
      <div className="study-page-ask__scope">
        <strong role="status" aria-live="polite">{uiFormat('正在问：第 {0} 页', [label])}</strong>
        {onPage && <span className="study-page-ask__step">
          <IconButton size="sm" icon="chevron-left" label={ui('上一页')} disabled={scope.page <= 1} onClick={() => onPage(scope.page - 1)} />
          <IconButton size="sm" icon="chevron" label={ui('下一页')} disabled={!!total && scope.page >= total} onClick={() => onPage(scope.page + 1)} />
        </span>}
      </div>
      <PageRange scope={scope} total={total} onRange={onRange} />
      {range && !scope.empty && <p className="muted study-page-ask__range-note">{uiFormat('这几页共 {0} 字，一次回答最多读 {1} 字。', [scope.chars, PAGE_RANGE_EVIDENCE_MAX])}</p>}
      {range && !scope.empty && scope.emptyPages?.length > 0 && <InlineMessage tone="info">{uiFormat('第 {0} 页没有保存文字，模型读不到。', [scope.emptyPages.join('、')])}</InlineMessage>}
      <FirstHint id={READER_HINTS.page} dismiss="不再提示：问的是哪一页">{uiFormat('这里问的是第 {0} 页：用翻页按钮换页，在 PDF 里滚动不会改变要问的页。', [label])}</FirstHint>
      {scope.empty ? <>
        <InlineMessage tone="info">{picture ? uiFormat('第 {0} 页没有保存文字（多半是扫描页或图片页）：换一页再问，或发给主会话。', [label])
          : canHandOff ? uiFormat(canChat ? '第 {0} 页没有保存文字（多半是扫描页或图片页）：换一页再问，或发给主会话，截图只在主会话能看图片时有用。'
            : '第 {0} 页没有保存文字（多半是扫描页或图片页）：换一页再问，或点下面的「复制给 agy CLI」交给能读本机图片的 AI。', [label])
          : uiFormat('第 {0} 页没有保存文字（多半是扫描页或图片页）：换一页再问，或在「阅读」里点「看原页」看这一页的图。', [label])}</InlineMessage>
        {/* The page is only a picture: the main chat can read the screenshot the learner pastes; here it is the way forward, not a side link. */}
        {canHandOff && <div className="study-page-ask__forward">
          {visionUnsupported && <InlineMessage tone="warning" className="study-page-ask__vision-warn" data-vision-unsupported="true">{ui(VISION_UNSUPPORTED_NOTICE)}</InlineMessage>}
          <p className="muted">{ui(words.forward)}</p>
          <HandOff id="reader.page" shape="secondary" copyLabel="复制给 agy CLI" what={words.whatEmpty} copyWhat="把资料名、页码和已存到设置里所选的文件夹的页面截图路径复制到剪贴板，贴进 agy CLI 即可看图" input={handOffEmptyInput} />
        </div>}
      </> : <>
        {refused && <InlineMessage tone="warning">{ui(pageReasonOf(refused.status, canChat))}</InlineMessage>}
        {error && <InlineMessage tone="error">{error}</InlineMessage>}
        {!modelReady && <ReaderModelGate feature="passage" />}
        <form onSubmit={onAsk}>
          <label className="study-learning-label">{ui(range ? '针对这几页提问' : '针对这一页提问')}<TextArea className="study-learning-control" value={question} required rows={3} disabled={asking}
            onChange={event => onQuestion?.(event.target.value, '')} placeholder={ui('输入或粘贴问题，例如：这一页的主要结论是什么？')} /></label>
          <QuickIntents chips={visiblePagePresets(presets, range ? PAGE_RANGE_INTENTS : PAGE_INTENTS)} disabled={locked} onAsk={(text, label, intent) => onQuick?.(text, label, intent)} onCustom={() => setManaging(true)} />
          <FirstHint id={READER_HINTS.presets} dismiss={canChat ? '不再提示：预设和发给主会话' : '不再提示：预设和复制提示词'}>{ui(words.hint)}</FirstHint>
          <Button type="submit" className="study-learning-submit" busy={asking} busyLabel={ui('正在回答…')} disabled={!askReady || !question.trim() || !!refused}>{ui(range ? '依据这几页回答' : '依据这一页回答')}</Button>
        </form>
        {cut?.truncated && <CutNote cut={cut} range={range} disabled={locked} onContinue={onContinue} />}
        <AskThread thread={thread} notice={notice} noticeWhy={noticeWhy} onAsk={onAskInside || noop} onRetry={onRetryNode || noop} onToggle={onToggleNode || noop} />
        {/* A quiet way out where the built-in answer cannot help: a figure, a formula drawn as a picture. */}
        {visionUnsupported && <InlineMessage tone="warning" className="study-page-ask__vision-warn" data-vision-unsupported="true">{ui(VISION_UNSUPPORTED_NOTICE)}</InlineMessage>}
        {canHandOff && <HandOff id="reader.page" shape="quiet" copyLabel="复制给 agy CLI" lead={words.lead} what={words.what} copyWhat="把这一页的文字、你的问题和已存到设置里所选的文件夹的页面截图路径复制到剪贴板，贴进 agy CLI 即可看图" input={handOffInput} className="study-page-ask__handoff" />}
      </>}
      {drawing && <p className="muted" role="status">{uiFormat('正在画第 {0} 页的图…', [label])}</p>}
      {/* A page without saved text has no question box to paste into. */}
      {!scope.empty && <HelpTip label={ui('这里能问什么、不能问什么')}>{ui('在 PDF 里选中的文字可以复制，粘贴进问题框。模型只读这一页保存的文字，看不到图表；要看本页的图，请在「阅读」里点「看原页」查看。')}</HelpTip>}
    </section>
    {managing && <PagePresets presets={presets} onChange={updatePresets} onClose={() => setManaging(false)} />}
  </>;
}

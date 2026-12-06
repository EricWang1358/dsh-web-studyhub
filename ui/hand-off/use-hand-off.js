import { useCallback, useEffect, useMemo } from 'react';
import { copyTextToClipboard } from '../clipboard.js';
import { errorMessage, getUiLanguage, ui, uiFormat } from '../i18n.js';
import { useStudy } from '../study-context.jsx';
import { isHandOff } from '../agent-prompts/ids.js';
import { withExternalCliNote } from '../agent-prompts/message.js';
import { hasLanguageTail, languageTail } from '../agent-prompts/say.js';
import { hasChatHost, hostWords } from '../host-copy.js';

/* 「发给主会话」, the one shared unit (the hand-off plan, section 1): every page that hands work to the main chat goes through here, with an id of the
   registry (ui/agent-prompts/index.js). It only ever fills the chat's input box (the learner presses send), never over what the learner already typed,
   and says what happened with a receipt in the app's one notice slot (direction B 「盖章回执」: a seal, a title, one line, at most one action); a refused
   clipboard opens the full-text card (ui/hand-off/HandOffSheet.jsx) instead. A page writes no toast or inline line of its own about it.
   ui/hand-off/HandOff.jsx draws the button. */

/** The label of every button and menu item that hands over (one fact, one wording). */
export const HAND_OFF_LABEL = '发给主会话';
/** The fixed rule of its Tooltip (second sentence; a place may put its own `what` first). */
export const HAND_OFF_RULE = '只填进主会话的输入框，由你按发送；没有主会话时复制到剪贴板。';

/** The short form of the rule, for a menu item's one-line hint (the whole rule does not fit beside a label on a phone). */
export const HAND_OFF_MENU_HINT = '只填进输入框，不自动发送';

/** Copy-prompt degradation wording when the host declares `capabilities.chat === false` (e.g. StudyHub Desktop). */
export const COPY_PROMPT_LABEL = '复制提示词';
export const COPY_PROMPT_RULE = '复制提示词到剪贴板，可粘贴到外部 AI 对话使用。';
export const COPY_PROMPT_MENU_HINT = '复制提示词到剪贴板';
export const COPY_PROMPT_RECEIPT_LINE = '已复制提示词，可粘贴到任意 AI 对话';
export { hasChatHost };

/**
 * The receipt of each outcome: its title (the seal's character is in it: 填 留 复 手), the one line under it, its one action and how long it stays (ms; 0:
 * until it is closed). 'filled' and 'kept' offer 去主会话 only where the host can show the chat (a learner who came back to the reader finds the way again);
 * 'shown' is the slip left when the full-text card was closed without copying. The learner's own typed text is never called 草稿 (that word is a draft deck).
 */
export const HAND_OFF_RECEIPTS = Object.freeze({
  filled: { title: '已填进主会话的输入框', line: '看一眼，再由你按发送', timeout: 8000, action: '去主会话' },
  kept: { title: '输入框里你写的字都留着', line: '这段已复制，粘贴到合适的位置', timeout: 8000, action: '去主会话' },
  copied: { title: '已复制到剪贴板', line: '没找到主会话，粘贴到任意对话', timeout: 6000, action: '看看内容' },
  shown: { title: '需要手动复制', line: '浏览器没让复制，点「打开全文」', timeout: 0, action: '打开全文' },
});
/**
 * What became of the pictures of a page (reader.page, #488), said first on the receipt. picture: { images, wanted } (drawn, for how many pages) or { refused: 'model' | 'unknown' }
 * (not drawn: the host says this model takes no image, or cannot say; a picture for a text model would block the whole message).
 */
export function pictureLine(picture, attached) {
  if (picture.refused) return ui(picture.refused === 'model' ? '当前模型看不了图，这次只发了文字；要让它看图，先在主会话换一个能看图的模型，再按一次' : '没法确认当前模型能不能看图，这次只发了文字；需要的话自己截图贴上');
  const got = picture.images?.length || 0, wanted = picture.wanted || got;
  if (!attached || !got) return ui('没能附上这一页的图，需要的话自己截图贴上');
  if (got < wanted) return uiFormat('{0} 页里附上了 {1} 页的图，其余的没画出来', [wanted, got]);
  return wanted > 1 ? uiFormat('这 {0} 页的图都附上了', [wanted]) : ui('这一页的图也附上了');
}
/** The input of a hand-off could not be read: the app's error toast, no seal. */
export const HAND_OFF_FAILED = '没能发给主会话：{0}';
export const COPY_PROMPT_FAILED = '没能复制提示词：{0}';

/* Sentences one after another: one that does not end a sentence yet gets the language's full stop (a place's `what` may be a bare phrase), then a space
   after one that ends in a Latin character (English), none after a Chinese one. A closing quote or bracket after the end mark still counts as ended. */
const ENDED = /[.!?。！？…:：;；][\s"'”’」』)）]*$/;
const endSentence = text => (ENDED.test(text) ? text : `${text}${/^zh/i.test(getUiLanguage()) ? '。' : '.'}`);
export const joinSentences = parts => parts.filter(Boolean).reduce((text, part) => {
  if (!text) return part;
  const ended = endSentence(text);
  return `${ended}${/[!-~]$/.test(ended) ? ' ' : ''}${part}`;
}, '');

/** The Tooltip text: this place's `what` (optional, a catalogue key; `copyWhat` where there is no main chat, ui/host-copy.js) and the fixed rule. */
export const handOffTip = (what = '', canChat = true, copyWhat = '') => {
  const own = hostWords(canChat, what, copyWhat);
  return joinSentences([own ? ui(own) : '', ui(canChat ? HAND_OFF_RULE : COPY_PROMPT_RULE)]);
};

/** A prompt that does not say which language to answer in yet gets the one language sentence (a registered hand-off already ends with it). */
export const withLanguageTail = text => (hasLanguageTail(text) ? text : `${String(text).trimEnd()}\n${languageTail(getUiLanguage())}`);

/**
 * The receipt notice of `outcome`: { receipt, title, text (`lead`, what a write before it did, goes before the line), timeout, action? }. action: { label, run }.
 */
export function handOffReceipt(outcome, { lead = '', action = null } = {}) {
  const receipt = HAND_OFF_RECEIPTS[outcome];
  return { receipt: outcome, title: ui(receipt.title), text: joinSentences([lead, ui(receipt.line)]), ...(receipt.timeout ? { timeout: receipt.timeout } : { persistent: true }),
    ...(action ? { action } : {}) };
}

/**
 * The delivery behind askInChat (ui/app/use-app-core.js): host.askInChat(text) fills the composer ('filled' or true), keeps the learner's own text ('kept')
 * or has no chat (anything else). Filled and kept stay verbatim (zero extra tokens in DSH main chat); without a chat (copied/shown), the external copy
 * adds the study-cli.mjs fallback note with program-filled `studyCliPath` and `studyNodePath` (or the host's own) and `libraryRoot`; a host that reports no
 * study-cli path (the web demo) gets the prompt unchanged. A refused clipboard opens the
 * full-text card (`openSheet({ text, mode: 'shown', lead, onClosed(copied) })`), and only a card closed without copying leaves the 「需要手动复制」 slip,
 * whose action opens the card again; without a card (no app around it) the slip carries the whole text. `said`: what a write before the hand-off did
 * (「已保存。」), said first. `picture` (reader.page, pictureLine): its files join the box after the text (host.attachToChat, a picture never replaces the
 * learner's words), and the receipt, and the box's own line where the host has moved to the chat and the receipt is out of sight (host.noteInChat), say
 * what became of them.
 * Resolves to 'filled' | 'kept' | 'copied' | 'shown'.
 */
export async function deliverToChat({ host, prompt, said = '', picture, notify = () => {}, openSheet = null, clipboard, libraryRoot = '', studyCliPath = '', studyNodePath = '' }) {
  const text = withLanguageTail(String(prompt ?? ''));
  let outcome = false, lead = said ? ui(said) : '';
  try { outcome = await host?.askInChat?.(text); } catch { outcome = false; }
  const filled = outcome === true || outcome === 'filled', kept = outcome === 'kept';
  if (picture && (filled || kept)) {
    let attached = false;
    try { attached = picture.images?.length > 0 && !!await host?.attachToChat?.(picture.images); } catch { attached = false; }
    const line = pictureLine(picture, attached);
    lead = joinSentences([lead, line]);
    if (filled) host?.noteInChat?.(line);
  }
  // 去主会话 only where the host can show the chat (the top-level page covers it)
  const toChat = typeof host?.showChat === 'function' ? { label: ui(HAND_OFF_RECEIPTS.kept.action), icon: 'external', run: () => host.showChat() } : null;
  if (filled) { notify(handOffReceipt('filled', { lead, action: toChat })); return 'filled'; }
  const copyText = kept ? text : withExternalCliNote(text, { libraryRoot, studyCliPath: studyCliPath || host?.studyCliPath || '', studyNodePath: studyNodePath || host?.studyNodePath || '', language: getUiLanguage() });
  const look = mode => () => { notify(''); openSheet?.({ text: copyText, mode, lead }); };
  const copied = await copyTextToClipboard(copyText, clipboard !== undefined ? { clipboard } : undefined);
  if (copied) {
    // 看看内容 opens the card with what was copied
    const action = kept ? toChat : openSheet ? { label: ui(HAND_OFF_RECEIPTS.copied.action), run: look('copied') } : null;
    const notice = handOffReceipt(kept ? 'kept' : 'copied', { lead, action });
    if (!kept && !hasChatHost(host)) notice.text = joinSentences([lead, ui(COPY_PROMPT_RECEIPT_LINE)]);
    notify(notice);
    return kept ? 'kept' : 'copied';
  }
  if (!openSheet) { notify({ ...handOffReceipt('shown', { lead }), text: `${joinSentences([lead, ui(HAND_OFF_RECEIPTS.shown.line)])}\n\n${copyText}`, copy: true }); return 'shown'; }
  // the learner's own text in the box was kept: the card and its slip say so too, before why it was not copied
  const keptLead = joinSentences([lead, kept ? ui(HAND_OFF_RECEIPTS.kept.title) : '']);
  const reopen = { label: ui(HAND_OFF_RECEIPTS.shown.action), run: () => open() };
  const open = () => { notify(''); openSheet({ text: copyText, mode: 'shown', lead: keptLead, onClosed: didCopy => { if (!didCopy) notify(handOffReceipt('shown', { lead: keptLead, action: reopen })); } }); };
  open();
  return 'shown';
}

/* The prompt registry (ui/agent-prompts/index.js) is its own chunk, kept out of the first-load closure (#1997). A place that can hand off warms it once it
   mounts, so a click finds it loaded and fills the chat's input box in the same tick as before; a click before it arrived (or after a failed fetch) still
   loads it then. A failed fetch is forgotten, so the next try fetches again. */
let cachedPrompts = null, loadingPrompts = null;
export function loadPrompts() {
  if (cachedPrompts) return Promise.resolve(cachedPrompts);
  loadingPrompts ||= import('../agent-prompts/index.js').then(
    mod => { cachedPrompts = mod; return mod; },
    failure => { loadingPrompts = null; throw failure; },
  );
  return loadingPrompts;
}

/**
 * useHandOff() -> { send, action, item }.
 *   send(id, input, { said }) -> Promise<'filled'|'kept'|'copied'|'shown'|'failed'>: `input` may be an async function (read what the message needs first); `picture` in
 *     the input (reader.page, pictureLine) travels beside the text;
 *     a write before the hand-off stays at the call site (await act(..., { rethrow: true }), then send with `said`). 'failed': the input could not be read.
 *   action(id, input, { what, copyWhat, label, copyLabel, said }) -> { label, icon, onClick, tip }: for a Feedback action/secondary, a CompactJobCard link, a FileDrop
 *     rejectAction, and the places that keep their own primary Button (`label`: their own words; `copyLabel`: the same where the host copies).
 *   item(id, input) -> { id, label, hint (the short rule), run }: a Menu item; Menu runs it when chosen (it does not reach onSelect; no dialog of its own).
 * An id the registry does not have throws at once.
 */
export function useHandOff() {
  const { askInChat, notify, host } = useStudy();
  const canChat = hasChatHost(host);
  useEffect(() => { loadPrompts().catch(() => {}); }, []);
  const send = useCallback(async (id, input = {}, { said = '' } = {}) => {
    if (!isHandOff(id)) throw new Error(`Unknown hand-off: ${id}`);
    let text, picture;
    try {
      // Loaded already: no await before an object input, so the chat is filled inside the click, as when the registry was static.
      let prompts = cachedPrompts, value;
      if (typeof input === 'function') {
        if (prompts) value = await input();
        else [prompts, value] = await Promise.all([loadPrompts(), Promise.resolve().then(() => input())]);
      } else {
        prompts ||= await loadPrompts();
        value = input;
      }
      // The one place a prompt is told it is for a host with no main chat: the builders that say something else there read `host` (agent-prompts/setup.js, skeleton.js).
      text = prompts.handOffText(id, canChat ? value ?? {} : { ...value, host: 'desktop' }, getUiLanguage());
      picture = value?.picture;
    } catch (failure) {
      notify({ text: uiFormat(canChat ? HAND_OFF_FAILED : COPY_PROMPT_FAILED, [errorMessage(failure)]), tone: 'error' });
      return 'failed';
    }
    return (await askInChat(text, { said, ...(picture ? { picture } : {}) })) || 'failed';
  }, [askInChat, notify, canChat]);
  const action = useCallback((id, input, { what = '', copyWhat = '', label = HAND_OFF_LABEL, copyLabel = '', said = '' } = {}) => {
    if (!isHandOff(id)) throw new Error(`Unknown hand-off: ${id}`);
    return {
      label: ui(hostWords(canChat, label, copyLabel) || COPY_PROMPT_LABEL),
      icon: canChat ? 'external' : 'copy',
      onClick: () => send(id, input, { said }),
      tip: handOffTip(what, canChat, copyWhat),
    };
  }, [canChat, send]);
  const item = useCallback((id, input) => {
    if (!isHandOff(id)) throw new Error(`Unknown hand-off: ${id}`);
    return {
      id: `hand-off:${id}`,
      label: ui(canChat ? HAND_OFF_LABEL : COPY_PROMPT_LABEL),
      hint: ui(canChat ? HAND_OFF_MENU_HINT : COPY_PROMPT_MENU_HINT),
      run: () => send(id, input),
    };
  }, [canChat, send]);
  return useMemo(() => ({ send, action, item, canChat }), [send, action, item, canChat]);
}

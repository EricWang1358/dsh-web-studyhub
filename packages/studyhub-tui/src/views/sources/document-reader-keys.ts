import type { Key } from 'ink';
import { GLOBAL_PAGE_LEAVE_KEYS, isPlainKey } from '../../input/global-router.js';
import type { ReaderSubMode } from './reader-model.js';

/** Keys claimed while reading a document page (`subMode === 'read'`). */
export const READER_READ_CLAIMED_KEYS: readonly string[] = Object.freeze([
  '[',
  ']',
  '/',
  'g',
  'G',
  'm',
  'M',
  'a',
  't',
  'Q',
  'p',
  'O',
  'B',
  'H',
  'backspace',
]);

/**
 * Non-reserved global page-leave keys and `/` blocked while reading inline AI reply
 * (`ask-view`) or bilingual translation (`translate-view`) panes. Reserved global keys
 * (`r`, `q`, `?`) remain unblocked so return-to-review, quit, and help always work.
 */
export const READER_SUBVIEW_BLOCKED_KEYS: readonly string[] = Object.freeze([
  ...GLOBAL_PAGE_LEAVE_KEYS,
  '/',
]);

export const READER_ASK_VIEW_CLAIMED_KEYS: readonly string[] = Object.freeze([
  ...READER_SUBVIEW_BLOCKED_KEYS,
  's',
  'f',
]);

export const READER_TRANSLATE_VIEW_CLAIMED_KEYS: readonly string[] = Object.freeze([
  ...READER_SUBVIEW_BLOCKED_KEYS,
  'L',
  'R',
]);

export function getReaderClaimedKeys(subMode: ReaderSubMode): readonly string[] {
  if (subMode === 'ask-view') return READER_ASK_VIEW_CLAIMED_KEYS;
  if (subMode === 'translate-view') return READER_TRANSLATE_VIEW_CLAIMED_KEYS;
  return READER_READ_CLAIMED_KEYS;
}

export interface DocumentReaderKeyContext {
  subMode: ReaderSubMode;
  isTyping: boolean;
  drawerOpen: boolean;
  pendingTranslateConfirm: boolean;
  aiBusy: boolean;
  translateBusy: boolean;
  onExitSubMode: () => void;
  onCloseReader: () => void;
  onSaveAskToNote: () => void;
  onSaveAskToCard: () => void;
  onToggleTranslateTarget: () => void;
  onRetranslate: () => void;
  onPrevPage: () => void;
  onNextPage: () => void;
  onOpenJump: () => void;
  onOpenSearch: () => void;
  onToggleMath: () => void;
  onToggleChapterRead: () => void;
  onOpenAsk: () => void;
  onOpenTranslate: () => void;
  onOpenGlossary: () => void;
  onOpenOutline: () => void;
  onOpenNotes: () => void;
  onOpenMark: () => void;
  onGenerateFromPage: () => void;
  onPracticePage: () => void;
}

/**
 * Pure single-consumption key handler for `DocumentReader` (`KEY_LAYER_VIEW`).
 * Returns `true` for every handled keystroke so it never falls through to lower layers,
 * and `false` for unhandled/modifier keys so widgets (`ScrollView`) and reserved global
 * keys (`r`, `q`, `?`) continue routing normally.
 */
export function handleDocumentReaderKey(
  input: string,
  key: Key,
  ctx: DocumentReaderKeyContext,
): boolean {
  if (ctx.isTyping || ctx.drawerOpen || ctx.pendingTranslateConfirm) return false;

  const canBack =
    ctx.subMode === 'read' || ctx.subMode === 'ask-view' || ctx.subMode === 'translate-view';
  if (key.escape || (canBack && key.backspace && !key.ctrl && !key.meta)) {
    if (ctx.subMode !== 'read') {
      ctx.onExitSubMode();
    } else {
      ctx.onCloseReader();
    }
    return true;
  }

  if (!isPlainKey(input, key)) return false;

  if (ctx.subMode === 'ask-view') {
    if (input === 's') {
      if (!ctx.aiBusy) ctx.onSaveAskToNote();
      return true;
    }
    if (input === 'f') {
      if (!ctx.aiBusy) ctx.onSaveAskToCard();
      return true;
    }
    return false;
  }

  if (ctx.subMode === 'translate-view') {
    if (input === 'L') {
      if (!ctx.translateBusy) ctx.onToggleTranslateTarget();
      return true;
    }
    if (input === 'R') {
      if (!ctx.translateBusy) ctx.onRetranslate();
      return true;
    }
    return false;
  }

  if (ctx.subMode !== 'read') return false;

  switch (input) {
    case '[':
      ctx.onPrevPage();
      return true;
    case ']':
      ctx.onNextPage();
      return true;
    case 'g':
      ctx.onOpenJump();
      return true;
    case '/':
      ctx.onOpenSearch();
      return true;
    case 'm':
      ctx.onToggleMath();
      return true;
    case 'M':
      ctx.onToggleChapterRead();
      return true;
    case 'a':
      ctx.onOpenAsk();
      return true;
    case 't':
      ctx.onOpenTranslate();
      return true;
    case 'G':
      ctx.onOpenGlossary();
      return true;
    case 'O':
      ctx.onOpenOutline();
      return true;
    case 'B':
      ctx.onOpenNotes();
      return true;
    case 'H':
      ctx.onOpenMark();
      return true;
    case 'Q':
      ctx.onGenerateFromPage();
      return true;
    case 'p':
      ctx.onPracticePage();
      return true;
    default:
      return false;
  }
}

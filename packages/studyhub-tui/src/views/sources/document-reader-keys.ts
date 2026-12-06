import type { Key } from 'ink';
import { GLOBAL_PAGE_LEAVE_KEYS, isPlainKey } from '../../input/global-router.js';
import type { ReaderSubMode } from './reader-model.js';

function dedupeClaimedKeys(keys: readonly string[]): readonly string[] {
  return Object.freeze(Array.from(new Set(keys)));
}

/** Keys claimed in primary reading mode (`read`). */
export const READ_CLAIMED_KEYS: readonly string[] = dedupeClaimedKeys([
  '[', ']', '/', 'g', 'G', 'm', 'M', 'a', 't', 'Q', 'p', 'O', 'B', 'H', 'backspace',
]);

/** Keys claimed in `ask-view`: blocks global page-leave keys & `/` while keeping reserved keys (`r`, `q`, `?`, `Ctrl+K`). */
export const ASK_VIEW_CLAIMED_KEYS: readonly string[] = dedupeClaimedKeys([
  ...GLOBAL_PAGE_LEAVE_KEYS,
  '/',
  's',
  'f',
]);

/** Keys claimed in `translate-view`: blocks global page-leave keys & `/` while keeping reserved keys (`r`, `q`, `?`, `Ctrl+K`). */
export const TRANSLATE_VIEW_CLAIMED_KEYS: readonly string[] = dedupeClaimedKeys([
  ...GLOBAL_PAGE_LEAVE_KEYS,
  '/',
  'L',
  'R',
]);

export function getDocumentReaderClaimedKeys(subMode: ReaderSubMode): readonly string[] {
  if (subMode === 'ask-view') return ASK_VIEW_CLAIMED_KEYS;
  if (subMode === 'translate-view') return TRANSLATE_VIEW_CLAIMED_KEYS;
  return READ_CLAIMED_KEYS;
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
  onStepPage: (delta: -1 | 1) => void;
  onOpenJump: () => void;
  onOpenSearch: () => void;
  onToggleMath: () => void;
  onToggleChapterRead: () => void;
  onOpenAskInput: () => void;
  onOpenTranslate: () => void;
  onOpenGlossary: () => void;
  onOpenOutline: () => void;
  onOpenNotes: () => void;
  onOpenMark: () => void;
  onOpenGenerate: () => void;
  onPracticeLinkedCards: () => void;
}

/**
 * Pure key dispatcher for DocumentReader (`read`, `ask-view`, `translate-view`).
 * Enforces the single-consumption contract (every handled branch returns `true`) and
 * guards all plain-key branches with `!key.ctrl && !key.meta` via `isPlainKey`.
 */
export function dispatchDocumentReaderKey(
  input: string,
  key: Key,
  ctx: DocumentReaderKeyContext,
): boolean {
  if (ctx.isTyping || ctx.drawerOpen || ctx.pendingTranslateConfirm) return false;

  const { subMode } = ctx;
  if (subMode !== 'read' && subMode !== 'ask-view' && subMode !== 'translate-view') {
    return false;
  }

  if (key.escape || (key.backspace && !key.ctrl && !key.meta)) {
    if (subMode === 'read') ctx.onCloseReader();
    else ctx.onExitSubMode();
    return true;
  }

  if (!isPlainKey(input, key)) return false;

  if (subMode === 'ask-view') {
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

  if (subMode === 'translate-view') {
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

  switch (input) {
    case '[':
      ctx.onStepPage(-1);
      return true;
    case ']':
      ctx.onStepPage(1);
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
      ctx.onOpenAskInput();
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
      ctx.onOpenGenerate();
      return true;
    case 'p':
      ctx.onPracticeLinkedCards();
      return true;
    default:
      return false;
  }
}

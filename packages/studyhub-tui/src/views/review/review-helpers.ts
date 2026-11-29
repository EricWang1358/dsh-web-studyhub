import { buildUnifiedAiSystemPrompt } from '../../host/ai-dialogue.js';
import { currentCardId, type ReviewRun } from '../../host/sample-actions.js';
import { cardRefKey } from '../../state/card-ref.js';
import type { UiLanguage } from '../../types/contracts.js';
import { t } from '../../state/store.js';
import { expandTabs, wrapCode } from '../../render/cjk.js';

export type NormalizedKind =
  | 'single'
  | 'multiple'
  | 'true_false'
  | 'fill_blank'
  | 'short_answer'
  | 'flashcard';

export interface CardOptionItem {
  id: string;
  text: string;
}

export interface ClozeBlankItem {
  id: string;
  /** True when the blank sits inside a fenced code block of `cloze.text`. The host's public card sends blanks as `{ id }` only, so the fence is the signal; a `code: true` flag on a blank is honoured too but no host sends it today (#1460). */
  inCodeBlock?: boolean;
  /** Lowercased fence language tag ('' if untagged). */
  codeLang?: string;
}

export interface ClozeBlankDiff {
  id: string;
  index: number;
  userValue: string;
  expected: string;
  matched: boolean | null;
}

export interface CardFeedbackShape {
  correct?: boolean;
  grade?: number;
  selected?: string[];
  nextDue?: string;
  level?: string;
  hintGraded?: boolean;
  focusScheduled?: boolean;
  selfReported?: boolean;
  assessment?: string;
  credited?: number;
  answers?: Record<string, string>;
  details?: Array<{ id: string; correct?: boolean; expected?: string }>;
  hasRubric?: boolean;
  taskCheck?: boolean;
  gradeOriginal?: number;
  adjustedAt?: string;
  correctionPending?: boolean;
  correctionSeenAt?: string;
  [k: string]: unknown;
}

export interface CardSolutionShape {
  answer?: string;
  explanation?: string;
  misconception?: string;
  rubric?: string;
  citations?: Array<{ sourceId?: string; page?: number; pageNumber?: number; title?: string; quote?: string; [k: string]: unknown }>;
  options?: Array<{ id: string; text: string; correct?: boolean; explanation?: string }>;
  cloze?: { text?: string; answers?: Array<{ id: string; value: string; accept?: string[] }> };
  followups?: Array<{ id: string; question: string; answer: string; at?: string }>;
  [k: string]: unknown;
}

export interface CardSourceLocation {
  sourceId: string;
  pageNumber?: number;
  title?: string;
  unit?: string;
}

export interface AiTurn {
  role: 'user' | 'assistant';
  text: string;
}

export const MAX_AI_TURNS = 20;
export const MAX_TRANSLATION_CACHE = 32;

export interface CardTranslation {
  lang?: string;
  at?: string;
  digest?: string;
  prompt: string;
  answer: string;
  explanation: string;
  clozeText?: string;
  blanks?: Array<{ id: string; value: string }>;
  options?: Array<{ id: string; text: string; explanation?: string }>;
}

export interface SimilarCardReason {
  type: string;
  topic?: string;
  terms?: string[];
  sourceTitle?: string;
  [k: string]: unknown;
}

export interface SimilarCardItem {
  deckId: string;
  deckTitle?: string;
  cardId: string;
  topic?: string;
  kind?: string;
  prompt?: string;
  score?: number;
  reasons?: SimilarCardReason[];
  [k: string]: unknown;
}

export interface FsrsGradeSpec {
  key: '0' | '1' | '2' | '3' | '4' | '5';
  grade: number;
  intervalIndex: number;
  labelZh: string;
  labelEn: string;
  tone: 'error' | 'warning' | 'success' | 'primary';
}

/**
 * FSRS-6 6-grade selector aligned 1:1 with StudyHub web & backend 0-5 grade scale:
 * - 0 (Forgot) -> backend grade 0 (fails < 3, triggers tail retry)
 * - 1 (Again)  -> backend grade 1 (fails < 3, triggers tail retry)
 * - 2 (Fuzzy)  -> backend grade 2 (fails < 3, stays on card without tail retry)
 * - 3 (Hard)   -> backend grade 3 (passes >= 3)
 * - 4 (Good)   -> backend grade 4 (passes >= 3)
 * - 5 (Easy)   -> backend grade 5 (passes >= 3)
 */
export const FSRS_GRADES: readonly FsrsGradeSpec[] = Object.freeze([
  { key: '0', grade: 0, intervalIndex: 0, labelZh: '忘了', labelEn: 'Forgot', tone: 'error' },
  { key: '1', grade: 1, intervalIndex: 1, labelZh: '重来', labelEn: 'Again', tone: 'error' },
  { key: '2', grade: 2, intervalIndex: 2, labelZh: '模糊', labelEn: 'Fuzzy', tone: 'warning' },
  { key: '3', grade: 3, intervalIndex: 3, labelZh: '困难', labelEn: 'Hard', tone: 'warning' },
  { key: '4', grade: 4, intervalIndex: 4, labelZh: '良好', labelEn: 'Good', tone: 'success' },
  { key: '5', grade: 5, intervalIndex: 5, labelZh: '简单', labelEn: 'Easy', tone: 'primary' },
]);

export function normalizeCardKind(run: ReviewRun | null | undefined): NormalizedKind {
  if (!run?.card) return 'flashcard';
  if (run.mode === 'flashcard') return 'flashcard';
  const raw = String(run.card.kind || '').toLowerCase();
  if (raw === 'single' || raw === 'mcq' || raw === 'quiz') return 'single';
  if (raw === 'multiple' || raw === 'multi') return 'multiple';
  if (raw === 'true_false' || raw === 'boolean' || raw === 'truefalse') return 'true_false';
  if (raw === 'fill_blank' || raw === 'cloze') return 'fill_blank';
  if (raw === 'short_answer' || raw === 'open' || raw === 'task') return 'short_answer';
  return 'flashcard';
}

export function kindLabel(kind: NormalizedKind, lang: UiLanguage): string {
  switch (kind) {
    case 'single':
      return t(lang, '单选', 'Single');
    case 'multiple':
      return t(lang, '多选', 'Multi');
    case 'true_false':
      return t(lang, '判断', 'T/F');
    case 'fill_blank':
      return t(lang, '填空', 'Cloze');
    case 'short_answer':
      return t(lang, '简答', 'Open');
    case 'flashcard':
      return t(lang, '闪卡', 'Flashcard');
  }
}

export function resolveOptions(
  card: Record<string, unknown> | null | undefined,
  kind: NormalizedKind,
  lang: UiLanguage,
): CardOptionItem[] {
  const raw = Array.isArray(card?.options)
    ? (card.options as Array<{ id?: unknown; text?: unknown }>)
        .filter((o) => o && typeof o.id === 'string')
        .map((o) => ({ id: String(o.id), text: String(o.text ?? o.id) }))
    : [];
  if (raw.length > 0) return raw;
  if (kind === 'true_false') {
    return [
      { id: 'true', text: lang === 'en' ? 'True' : '对 / 正确' },
      { id: 'false', text: lang === 'en' ? 'False' : '错 / 错误' },
    ];
  }
  return [];
}

/** Mirror `lib/cloze-text.js` fenced-block & marker rules so TUI matches Web & `gradeCloze` (#1295/#1403/#1460). */
const FENCED_CLOZE_RE = /(^|\n)[ \t]*(`{3,}|~{3,})([^\n`]*)\n([\s\S]*?)\n?[ \t]*\2[ \t]*(?=\n|$)/g;
const CLOZE_MARK_RE = /\{\{\s*([^{}\s]+)\s*\}\}/g;

interface FencedSpan {
  start: number;
  end: number;
  lang: string;
  body: string;
}

/** CRLF and CR read as LF, as `codePieces` in lib/cloze-text.js does, so a CRLF code cloze is a code block here too (#1496). Spans index into the normalised text. */
function normalizeNewlines(text: string): string {
  return String(text ?? '').replace(/\r\n?/g, '\n');
}

function findFencedCodeSpans(text: string): FencedSpan[] {
  const spans: FencedSpan[] = [];
  for (const match of normalizeNewlines(text).matchAll(FENCED_CLOZE_RE)) {
    const leadNewline = match[1] || '';
    const start = (match.index ?? 0) + leadNewline.length;
    const end = (match.index ?? 0) + match[0].length;
    const lang = String(match[3] || '').trim().split(/\s+/)[0].toLowerCase();
    spans.push({ start, end, lang, body: match[4] ?? '' });
  }
  return spans;
}

/** Map of blank id -> fenced code block language ('' if untagged) for blanks inside fenced code blocks (#1460). */
export function codeBlockBlankLangs(text: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const span of findFencedCodeSpans(String(text ?? ''))) {
    for (const m of span.body.matchAll(CLOZE_MARK_RE)) {
      map.set(m[1], span.lang);
    }
  }
  return map;
}

function normalizeClozeDisplayValue(raw: string): string {
  const normalized = String(raw ?? '').replace(/\r\n?/g, '\n');
  if (!normalized.includes('\n')) return normalized.trim();
  const stripped = normalized.replace(/^\n+|\n+$/g, '');
  return stripped.trim().length > 0 ? stripped : '';
}

/**
 * Mirror of the grader's comparison in `lib/domain.js` (`norm` for prose blanks, `normCodeBlank` for code blanks, #1295),
 * so a reveal never shows "yours -> expected" for an answer the grader marked correct (#1736).
 * `lib/` is outside this package's contract, so the rules are copied and a test checks them against `gradeCloze`.
 */
const CASE_INSENSITIVE_CODE_LANGS = new Set(['sql', 'mysql', 'postgres', 'postgresql', 'pgsql', 'sqlite', 'plsql', 'tsql', 'html', 'css']);
const CODE_TAB_WIDTH = 2;
const FENCED_MARKUP_RE = /^[ \t]*(`{3,}|~{3,})[^\n`]*\n([\s\S]*?)\n?[ \t]*\1[ \t]*$/gm;
const INLINE_CODE_MARKUP_RE = /(`{1,2})(?!`)([^`\n]|[^`\n][^\n]*?[^`\n])\1(?!`)/g;

function stripClozeCodeMarkup(value: string): string {
  return value.replace(FENCED_MARKUP_RE, '$2').replace(INLINE_CODE_MARKUP_RE, '$2');
}

/**
 * Copy of `stripOuterCodeFence` in lib/cloze-text.js (#1496): a code answer loses one outer fence only, so syntax backticks
 * inside the code (template literals, SQL identifiers, shell `date`) stay part of the answer. Prose answers keep `stripClozeCodeMarkup`.
 */
function stripOuterCodeFence(value: string): string {
  const normalized = normalizeNewlines(value);
  const open = /^(`{3,}|~{3,})([^\n]*)\n([\s\S]*)$/.exec(normalized.trim());
  if (!open) return normalized;
  const fence = open[1];
  const fenceChar = fence[0];
  if (fenceChar === '`' && open[2].includes('`')) return normalized;
  const restLines = open[3].split('\n');
  const closeRe = new RegExp(`^[ \\t]*${fenceChar}{${fence.length},}[ \\t]*$`);
  const closeIdx = restLines.findIndex((line) => closeRe.test(line));
  if (closeIdx !== restLines.length - 1) return normalized;
  return restLines.slice(0, closeIdx).join('\n');
}

function expandCodeTabs(line: string): string {
  if (!line.includes('\t')) return line;
  let out = '';
  let col = 0;
  for (const ch of line) {
    if (ch === '\t') {
      const spaces = CODE_TAB_WIDTH - (col % CODE_TAB_WIDTH);
      out += ' '.repeat(spaces);
      col += spaces;
    } else {
      out += ch;
      col += 1;
    }
  }
  return out;
}

function normProseAnswer(value: string): string {
  return stripClozeCodeMarkup(value).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

function normCodeAnswer(value: string, caseSensitive: boolean): string {
  const raw = stripOuterCodeFence(value).normalize('NFKC').replace(/\r\n?/g, '\n');
  const lines: string[] = [];
  for (const line of raw.split('\n').map((l) => expandCodeTabs(l.replace(/[ \t]+$/g, '')))) {
    if (!line.trim() && lines.length === 0) continue;
    if (!line.trim() && lines[lines.length - 1] === '') continue;
    lines.push(line);
  }
  while (lines.length > 0 && !lines[lines.length - 1].trim()) lines.pop();
  if (lines.length === 0) return '';
  let result: string;
  if (lines.length === 1) {
    result = lines[0].trim().replace(/[ \t]+/g, ' ');
  } else {
    const indents = lines.filter((l) => l.trim()).map((l) => (/^[ \t]*/.exec(l)?.[0] ?? '').length);
    const minIndent = indents.length > 0 ? Math.min(...indents) : 0;
    result = lines.map((line) => (line.trim() ? line.slice(minIndent) : '')).join('\n');
  }
  return caseSensitive ? result : result.toLowerCase();
}

/** Whether the grader would accept `given` for a blank whose reference answers are `expected` (value first, then aliases). */
export function clozeAnswerMatches(given: string, expected: readonly string[], opts: { code: boolean; codeLang?: string }): boolean {
  const norm = opts.code
    ? (v: string) => normCodeAnswer(v, !CASE_INSENSITIVE_CODE_LANGS.has(opts.codeLang ?? ''))
    : normProseAnswer;
  const wanted = norm(String(given ?? ''));
  return wanted.length > 0 && expected.some((e) => norm(String(e ?? '')) === wanted);
}

/**
 * Wrap code lines to `width` columns, giving every wrapped piece the line's own leading indentation
 * (a plain wrap would flush continuation pieces to column 0 and make nested code unreadable, #1736).
 */
export function wrapIndentedCodeLines(lines: readonly string[], width: number): string[] {
  const max = Math.max(8, Math.floor(width) || 8);
  const out: string[] = [];
  for (const raw of lines) {
    const line = expandTabs(raw, 2);
    const lead = /^ */.exec(line)?.[0].length ?? 0;
    const keep = Math.min(lead, Math.floor(max / 2));
    const indent = ' '.repeat(keep);
    const body = line.slice(lead);
    const pieces = body ? wrapCode(body, max - keep) : [''];
    for (const piece of pieces) out.push(`${indent}${piece}`.replace(/\s+$/, ''));
  }
  return out;
}

function indentMultiline(value: string, indent: string): string {
  return value
    .split('\n')
    .map((line) => `${indent}${line}`)
    .join('\n');
}

export function resolveClozeBlanks(card: Record<string, unknown> | null | undefined): {
  text: string;
  blanks: ClozeBlankItem[];
} {
  const cloze = (card?.cloze as { text?: unknown; blanks?: unknown; answers?: unknown } | undefined) || {};
  const text = typeof cloze.text === 'string' && cloze.text ? cloze.text : String(card?.prompt ?? '');
  const codeLangs = codeBlockBlankLangs(text);
  const rawBlanks = Array.isArray(cloze.blanks)
    ? cloze.blanks
    : Array.isArray(cloze.answers)
      ? cloze.answers
      : [];
  const decorate = (id: string, explicitCode?: boolean): ClozeBlankItem => {
    const inFence = codeLangs.has(id);
    const inCodeBlock = inFence || explicitCode === true;
    const codeLang = codeLangs.get(id) ?? '';
    return inCodeBlock ? { id, inCodeBlock: true, codeLang } : { id };
  };
  const blanks: ClozeBlankItem[] = rawBlanks.map((b, idx) => {
    if (typeof b === 'string') return decorate(b);
    if (b && typeof b === 'object' && typeof (b as { id?: unknown }).id === 'string') {
      const obj = b as { id: string; code?: unknown };
      return decorate(String(obj.id), obj.code === true);
    }
    return decorate(`b${idx + 1}`);
  });
  if (blanks.length === 0) {
    const matches = [...text.matchAll(CLOZE_MARK_RE)];
    if (matches.length > 0) {
      const seen = new Set<string>();
      const extracted: ClozeBlankItem[] = [];
      for (const m of matches) {
        const id = m[1];
        if (!seen.has(id)) {
          seen.add(id);
          extracted.push(decorate(id));
        }
      }
      return { text, blanks: extracted };
    }
    return { text, blanks: [decorate('b1')] };
  }
  return { text, blanks };
}

export function formatClozeDisplay(
  clozeText: string,
  blanks: readonly ClozeBlankItem[],
  values: Record<string, string>,
  revealed: boolean,
  solution?: CardSolutionShape | null,
  ascii = false,
): string {
  clozeText = normalizeNewlines(clozeText);
  let idx = 0;
  const solAnswers = solution?.cloze?.answers ?? [];
  const fencedSpans = findFencedCodeSpans(clozeText);
  const isOffsetInFence = (offset: number): boolean =>
    fencedSpans.some((s) => offset >= s.start && offset < s.end);
  const lineIndentAt = (offset: number): string => {
    const lineStart = clozeText.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;
    const before = clozeText.slice(lineStart, offset);
    const m = /^([ \t]*)/.exec(before);
    return m ? m[1] : '';
  };

  const openBr = ascii ? '[' : '〔';
  const closeBr = ascii ? ']' : '〕';
  const blankMark = ascii ? '___' : '＿＿＿';
  const arrow = ascii ? '->' : '→';

  const replaceBlank = (offset: number, matchedId?: string) => {
    const blank =
      (matchedId ? blanks.find((b) => b.id === matchedId) : undefined) ?? blanks[idx];
    const num = matchedId
      ? Math.max(1, blanks.findIndex((b) => b.id === matchedId) + 1)
      : idx + 1;
    idx += 1;
    if (!blank) return `${openBr}${ascii ? '__' : '＿＿'}${closeBr}`;

    const inCode = isOffsetInFence(offset) || Boolean(blank.inCodeBlock);
    const indent = lineIndentAt(offset);
    const userVal = normalizeClozeDisplayValue(values[blank.id] ?? '');
    const rawExpected = solAnswers.find((a) => a.id === blank.id)?.value;
    const expected = rawExpected !== undefined ? normalizeClozeDisplayValue(rawExpected) : undefined;
    const isMultiline = Boolean((userVal && userVal.includes('\n')) || (expected && expected.includes('\n')));
    // The reveal shows "yours -> expected" only when the grader would call the answer wrong (indent, trailing space, CRLF, case rules).
    const aliases = solAnswers.find((a) => a.id === blank.id)?.accept ?? [];
    const graderAccepts =
      expected !== undefined &&
      clozeAnswerMatches(values[blank.id] ?? '', [rawExpected ?? '', ...aliases], { code: inCode, codeLang: blank.codeLang });

    if (isMultiline) {
      if (revealed && expected) {
        if (userVal && !graderAccepts) {
          return [
            `${openBr}#${num}${closeBr}`,
            indentMultiline(userVal, indent),
            `${indent}${arrow}`,
            indentMultiline(expected, indent),
          ].join('\n');
        }
        return `${openBr}#${num}${closeBr}\n${indentMultiline(expected, indent)}`;
      }
      if (userVal) {
        return `${openBr}#${num}${closeBr}\n${indentMultiline(userVal, indent)}`;
      }
      return `${openBr}#${num}: ${blankMark}${closeBr}`;
    }

    if (revealed && expected) {
      const expText = inCode ? expected : `**${expected}**`;
      if (userVal && !graderAccepts) return `${openBr}#${num}: ${userVal} ${arrow} ${expText}${closeBr}`;
      return `${openBr}#${num}: ${expText}${closeBr}`;
    }
    return userVal ? `${openBr}#${num}: ${userVal}${closeBr}` : `${openBr}#${num}: ${blankMark}${closeBr}`;
  };
  if (/\{\{[^{}]+\}\}/.test(clozeText)) {
    return clozeText.replace(/\{\{\s*([^{}\s]+)\s*\}\}|\{\{[^{}]+\}\}/g, (_m, id: string | undefined, offset: number) =>
      replaceBlank(offset, id),
    );
  }
  if (/_{3,}/.test(clozeText)) {
    return clozeText.replace(/_{3,}/g, (_m, offset: number) => replaceBlank(offset));
  }
  return clozeText;
}

export function buildClozeBlankDiffs(
  blanks: readonly ClozeBlankItem[],
  values: Record<string, string>,
  feedback?: CardFeedbackShape | null,
  solution?: CardSolutionShape | null,
): ClozeBlankDiff[] {
  const details = feedback?.details;
  const solAnswers = solution?.cloze?.answers;
  return blanks.map((blank, idx) => {
    const rawUser = values[blank.id] ?? feedback?.answers?.[blank.id] ?? '';
    const userValue = normalizeClozeDisplayValue(String(rawUser));
    const detail = Array.isArray(details) ? details.find((d) => d.id === blank.id) : undefined;
    const solAns = Array.isArray(solAnswers) ? solAnswers.find((a) => a.id === blank.id) : undefined;
    const rawExpected =
      typeof detail?.expected === 'string' && detail.expected.trim().length > 0
        ? detail.expected
        : (solAns?.value ?? '');
    const expected = normalizeClozeDisplayValue(String(rawExpected));

    let matched: boolean | null = null;
    if (typeof detail?.correct === 'boolean') {
      matched = detail.correct;
    } else {
      const candidates: string[] = [];
      if (expected) candidates.push(String(rawExpected));
      if (Array.isArray(solAns?.accept)) {
        for (const alias of solAns.accept) {
          if (typeof alias === 'string' && alias.trim()) {
            candidates.push(alias);
          }
        }
      }
      if (candidates.length > 0) {
        matched = clozeAnswerMatches(String(rawUser), candidates, {
          code: Boolean(blank.inCodeBlock),
          codeLang: blank.codeLang,
        });
      }
    }

    return {
      id: blank.id,
      index: idx + 1,
      userValue,
      expected,
      matched,
    };
  });
}

export function formatGapDays(days: unknown, lang: UiLanguage): string {
  const n = Number(days);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 1) return lang === 'en' ? '<1d' : '<1天';
  if (n < 60) {
    const d = Math.round(n);
    return lang === 'en' ? `${d}d` : `${d}天`;
  }
  if (n < 365) {
    const m = Math.round(n / 30);
    return lang === 'en' ? `${m}mo` : `${m}个月`;
  }
  const y = n / 365;
  const rounded = y < 10 ? Math.round(y * 10) / 10 : Math.round(y);
  return lang === 'en' ? `${rounded}y` : `${rounded}年`;
}

export function extractFeedback(run: ReviewRun | null | undefined): CardFeedbackShape | null {
  if (!run?.feedback || typeof run.feedback !== 'object') return null;
  const raw = run.feedback as Record<string, unknown>;
  return {
    ...(raw as CardFeedbackShape),
    hasRubric: Boolean(raw.rubric),
    taskCheck: Boolean(raw.taskCheck),
    ...(typeof raw.gradeOriginal === 'number' ? { gradeOriginal: raw.gradeOriginal } : {}),
    ...(typeof raw.adjustedAt === 'string' ? { adjustedAt: raw.adjustedAt } : {}),
    ...(typeof raw.correctionPending === 'boolean' ? { correctionPending: raw.correctionPending } : {}),
    ...(typeof raw.correctionSeenAt === 'string' ? { correctionSeenAt: raw.correctionSeenAt } : {}),
  };
}

export function canAdjustAiGrade(
  run: (Pick<ReviewRun, 'mode' | 'closed'> & { closedAt?: unknown }) | null | undefined,
  entry: { retry?: unknown; [k: string]: unknown } | null | undefined,
  feedback: CardFeedbackShape | null | undefined,
): boolean {
  return Boolean(
    run &&
      run.mode !== 'exam' &&
      !run.closed &&
      !run.closedAt &&
      entry &&
      !entry.retry &&
      feedback?.hasRubric &&
      !feedback?.taskCheck,
  );
}

export function extractSolution(run: ReviewRun | null | undefined): CardSolutionShape | null {
  const raw = (run as { solution?: unknown } | null | undefined)?.solution;
  if (!raw || typeof raw !== 'object') return null;
  return raw as CardSolutionShape;
}

export interface RunFollowupItem {
  id?: string;
  question?: string;
  answer?: string;
  at?: string;
}

/**
 * Extract saved follow-up explanations from both `run.followups` (exposed by the backend
 * before revealing the answer, except in exam mode) and `run.solution.followups`.
 */
export function extractRunFollowups(run: ReviewRun | null | undefined): RunFollowupItem[] {
  const sol = extractSolution(run)?.followups;
  const rawTop = (run as { followups?: unknown } | null | undefined)?.followups;
  const top = Array.isArray(rawTop) ? (rawTop as RunFollowupItem[]) : [];
  const solList = Array.isArray(sol) ? (sol as RunFollowupItem[]) : [];
  if (solList.length === 0) return top;
  if (top.length === 0) return solList;
  const merged: RunFollowupItem[] = [];
  const seen = new Set<string>();
  for (const list of [top, solList]) {
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const key = item.id || `${item.question ?? ''}\0${item.answer ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
    }
  }
  return merged;
}

export function extractReferenceAnswer(
  run: ReviewRun | null | undefined,
  kind: NormalizedKind,
  lang: UiLanguage,
): string {
  const sol = extractSolution(run);
  const card = run?.card as Record<string, unknown> | null | undefined;
  const opts = sol?.options ?? (Array.isArray(card?.options) ? (card.options as CardSolutionShape['options']) : undefined);
  if ((kind === 'single' || kind === 'multiple' || kind === 'true_false') && Array.isArray(opts)) {
    const correct = opts.filter((o) => o.correct);
    if (correct.length > 0) {
      return correct.map((o) => o.text || o.id).join(' / ');
    }
  }
  if (kind === 'fill_blank' && sol?.cloze?.answers?.length) {
    return sol.cloze.answers.map((a, i) => `#${i + 1}: ${a.value}`).join('  |  ');
  }
  if (typeof sol?.answer === 'string' && sol.answer.trim()) return sol.answer.trim();
  if (typeof card?.answer === 'string' && card.answer.trim()) return card.answer.trim();
  return t(lang, '（暂无标准答案）', '(No reference answer)');
}

export function extractUserAnswerText(
  run: ReviewRun | null | undefined,
  kind: NormalizedKind,
  localSelected: readonly string[],
  localCloze: Record<string, string>,
  localOpenText: string,
  lang: UiLanguage,
): string {
  const fb = extractFeedback(run);
  const card = run?.card as Record<string, unknown> | null | undefined;
  const opts = resolveOptions(card, kind, lang);
  if (kind === 'single' || kind === 'multiple' || kind === 'true_false') {
    const ids = Array.isArray(fb?.selected) && fb.selected.length > 0 ? fb.selected : localSelected;
    if (ids.length === 0) return '';
    return ids
      .map((id) => opts.find((o) => o.id === id)?.text || id)
      .join(' / ');
  }
  if (kind === 'fill_blank') {
    const map = fb?.answers && typeof fb.answers === 'object' ? fb.answers : localCloze;
    const entries = Object.entries(map).filter(([, v]) => String(v || '').trim());
    return entries
      .map(([k, v], i) => {
        const display = String(v).replace(/\r\n?/g, '\n').replace(/\n/g, ' / ');
        return `#${i + 1}(${k}): ${display}`;
      })
      .join('  |  ');
  }
  if (localOpenText.trim()) return localOpenText.trim();
  return '';
}

function toPositivePageNumber(raw: unknown): number | undefined {
  if (raw === null || raw === undefined || raw === '') return undefined;
  const n = typeof raw === 'number' ? raw : Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : undefined;
}

export function extractCitation(run: ReviewRun | null | undefined): CardSourceLocation | null {
  const cardSource = (run as { cardSource?: unknown } | null | undefined)?.cardSource as
    | { sourceId?: unknown; documentSourceId?: unknown; title?: unknown; page?: unknown; unit?: unknown }
    | undefined;
  if (cardSource && (typeof cardSource.documentSourceId === 'string' || typeof cardSource.sourceId === 'string')) {
    const sourceId = String(cardSource.documentSourceId || cardSource.sourceId);
    const pageNumber = toPositivePageNumber(cardSource.page);
    return {
      sourceId,
      pageNumber,
      title: typeof cardSource.title === 'string' ? cardSource.title : undefined,
      unit: typeof cardSource.unit === 'string' ? cardSource.unit : undefined,
    };
  }
  const sol = extractSolution(run);
  const cites = sol?.citations ?? (Array.isArray(run?.card?.citations) ? (run.card.citations as CardSolutionShape['citations']) : undefined);
  const first = cites?.find((c) => c && typeof c.sourceId === 'string' && c.sourceId);
  if (!first || !first.sourceId) return null;
  const pg = first.pageNumber ?? first.page;
  return {
    sourceId: first.sourceId,
    pageNumber: toPositivePageNumber(pg),
    title: typeof first.title === 'string' ? first.title : undefined,
  };
}

export function skipTargetIndex(run: ReviewRun | null | undefined): number | null {
  if (!run?.card || run.mode === 'exam' || run.feedback) return null;
  const nav = run.navigation ?? [];
  const waiting = (item: { answered?: boolean; index: number }) => !item.answered && item.index !== run.index;
  const next = nav.find((item) => item.index > run.index && waiting(item)) || nav.find(waiting);
  return next ? next.index : null;
}

export function currentDeckIdOf(run: ReviewRun | null | undefined): string | null {
  if (!run) return null;
  if (typeof run.deckId === 'string' && run.deckId) return run.deckId;
  if (typeof run.card?.deckId === 'string' && run.card.deckId) return run.card.deckId;
  if (typeof run.entry?.deckId === 'string' && run.entry.deckId) return run.entry.deckId;
  const nav = run.navigation?.find((item) => item.index === run.index);
  if (nav?.deckId) return nav.deckId;
  const rawScope = (run as Record<string, unknown>).scope;
  const firstScope = Array.isArray(rawScope)
    ? ((rawScope as Array<{ deckId?: string }>)[0]?.deckId ?? null)
    : null;
  return firstScope || null;
}

/** The current occurrence of a card: retries and a new run have their own transient state. */
export function reviewEntryKey(run: ReviewRun | null, cardId = currentCardId(run)): string {
  return JSON.stringify([run?.id, run?.index, cardId ? cardRefKey(currentDeckIdOf(run), cardId) : null]);
}

/** Build the daily course study-note title expected by `note.qa.save` / `note.qa.add` (mirrors `ui/review/question-note.js`). */
export function buildDailyQuestionNoteTitle(
  run: ReviewRun | null | undefined,
  decks: ReadonlyArray<{ id?: string; course?: string; folder?: string }> | undefined,
  lang: UiLanguage,
  now: Date = new Date(),
): string {
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const deckId = currentDeckIdOf(run);
  const deck = deckId && Array.isArray(decks) ? decks.find((d) => d.id === deckId) : null;
  const cardRec = run?.card as Record<string, unknown> | null | undefined;
  const runRec = run as Record<string, unknown> | null | undefined;
  const course = String(deck?.course ?? deck?.folder ?? cardRec?.course ?? runRec?.course ?? '').trim();
  if (lang === 'en') {
    return course ? `${day} · ${course} · Study Notes` : `Study Notes · ${day}`;
  }
  return course ? `${day} · ${course} · 学习笔记` : `学习笔记 · ${day}`;
}

export function buildCardHelpSystemPrompt(lang: UiLanguage, isFollowup = false): string {
  return buildUnifiedAiSystemPrompt(isFollowup ? 'explain_followup' : 'explain', lang);
}

export function buildCardHelpContext(params: {
  run: ReviewRun;
  kind: NormalizedKind;
  userAnswer: string;
  sourceExcerpt?: string;
  lang: UiLanguage;
}): string {
  const { run, kind, userAnswer, sourceExcerpt, lang } = params;
  const card = (run.card || {}) as Record<string, unknown>;
  const sol = extractSolution(run);
  const fb = extractFeedback(run);
  const lines: string[] = [];

  lines.push(`题目类型: ${kindLabel(kind, lang)}${card.topic ? ` | 知识点: ${String(card.topic)}` : ''}`);
  lines.push(`题干:\n${String(card.prompt || '')}`);
  const opts = resolveOptions(card, kind, lang);
  if (opts.length > 0) {
    lines.push('选项:\n' + opts.map((o, i) => `${i + 1}. ${o.text}`).join('\n'));
  }

  // Learner attempt & feedback record (#1422)
  const attemptParts: string[] = [];
  if (userAnswer) attemptParts.push(`作答内容: ${userAnswer}`);
  if (typeof fb?.correct === 'boolean') {
    attemptParts.push(`本次判定: ${fb.correct ? '答对' : '答错'}`);
  }
  if (typeof fb?.grade === 'number') {
    attemptParts.push(`自评/评分: ${fb.grade}/5`);
  }
  if (typeof fb?.assessment === 'string' && fb.assessment.trim()) {
    attemptParts.push(`判分反馈: ${fb.assessment.trim()}`);
  }
  if (Array.isArray(fb?.details) && fb.details.length > 0) {
    const wrongBlanks = fb.details.filter((d) => d && d.correct === false);
    if (wrongBlanks.length > 0) {
      attemptParts.push(
        `错空: ${wrongBlanks.map((d) => `${d.id}(应为 ${d.expected ?? ''})`).join(', ')}`,
      );
    }
  }
  const lapses = typeof card.lapses === 'number' ? card.lapses : undefined;
  const reps = typeof card.reps === 'number' ? card.reps : undefined;
  if (lapses !== undefined && lapses > 0) {
    attemptParts.push(
      reps !== undefined && reps > 0
        ? `历史记录: 复习 ${reps} 次，历史错题/遗忘 ${lapses} 次`
        : `历史错题/遗忘 ${lapses} 次`,
    );
  }
  if (attemptParts.length > 0) {
    lines.push(`学习者作答记录:\n${attemptParts.join('\n')}`);
  }

  if (run.revealed || run.feedback) {
    lines.push(`参考答案: ${extractReferenceAnswer(run, kind, lang)}`);
    if (sol?.explanation) lines.push(`原解析: ${sol.explanation}`);
    if (sol?.misconception) lines.push(`常见误区: ${sol.misconception}`);
  }

  // Citations & source passage excerpt (#1422)
  const rawCitations =
    sol?.citations ??
    (Array.isArray(card.citations) ? (card.citations as CardSolutionShape['citations']) : undefined);
  const citationLines: string[] = [];
  if (Array.isArray(rawCitations)) {
    for (const cite of rawCitations.slice(0, 3)) {
      if (!cite || typeof cite !== 'object') continue;
      const headParts: string[] = [];
      if (typeof cite.title === 'string' && cite.title.trim()) headParts.push(cite.title.trim());
      const pg = cite.pageNumber ?? cite.page;
      if (pg !== undefined && pg !== null && String(pg).trim() !== '') headParts.push(`P.${pg}`);
      const quote = typeof cite.quote === 'string' ? cite.quote.trim() : '';
      if (headParts.length > 0 || quote) {
        citationLines.push(
          headParts.length > 0 && quote
            ? `- ${headParts.join(' ')}: ${quote}`
            : headParts.length > 0
              ? `- ${headParts.join(' ')}`
              : `- ${quote}`,
        );
      }
    }
  }
  if (citationLines.length > 0) {
    lines.push(`引用出处:\n${citationLines.join('\n')}`);
  }
  const cleanExcerpt = typeof sourceExcerpt === 'string' ? sourceExcerpt.trim() : '';
  if (cleanExcerpt) {
    lines.push(`资料出处段落:\n${cleanExcerpt.slice(0, 800)}`);
  }

  return lines.join('\n\n');
}

export function buildCardHelpMessages(params: {
  run: ReviewRun;
  kind: NormalizedKind;
  userAnswer: string;
  sourceExcerpt?: string;
  history: readonly AiTurn[];
  question: string;
  lang: UiLanguage;
}): Array<{ role: 'user' | 'assistant'; content: string }> {
  const { run, kind, userAnswer, sourceExcerpt, history, question, lang } = params;
  const context = buildCardHelpContext({ run, kind, userAnswer, sourceExcerpt, lang });
  const qLabel = lang === 'en' ? 'Current question' : '当前问题';
  if (history.length === 0) {
    return [{ role: 'user', content: `${context}\n\n${qLabel}: ${question}` }];
  }
  const recent = history.slice(-MAX_AI_TURNS);
  const messages: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  const ctxHeader = lang === 'en' ? '[Card Context]' : '[题目与背景]';
  if (recent[0].role === 'user') {
    messages.push({ role: 'user', content: `${ctxHeader}\n${context}\n\n${recent[0].text}` });
    for (let i = 1; i < recent.length; i += 1) {
      messages.push({ role: recent[i].role, content: recent[i].text });
    }
  } else {
    messages.push({ role: 'user', content: `${ctxHeader}\n${context}` });
    for (const turn of recent) {
      messages.push({ role: turn.role, content: turn.text });
    }
  }
  messages.push({ role: 'user', content: question });
  return messages;
}

export function buildCardHelpUserPrompt(params: {
  run: ReviewRun;
  kind: NormalizedKind;
  userAnswer: string;
  sourceExcerpt?: string;
  history: readonly AiTurn[];
  question: string;
  lang: UiLanguage;
}): string {
  const { run, kind, userAnswer, sourceExcerpt, history, question, lang } = params;
  const lines: string[] = [buildCardHelpContext({ run, kind, userAnswer, sourceExcerpt, lang })];
  if (history.length > 0) {
    const recent = history.slice(-MAX_AI_TURNS);
    lines.push('此前对话:');
    for (const turn of recent) {
      lines.push(`${turn.role === 'user' ? '学生' : '助教'}: ${turn.text}`);
    }
  }
  lines.push(`当前问题: ${question}`);
  return lines.join('\n\n');
}

/* The {{id}} blanks of a cloze text and the formulas around them, with the scanner the cards draw with (lib/math-scan.js).
   A blank belongs in the prose: the learner types its value and the program compares the text (lib/domain.js gradeCloze), and the formula around a blank
   could not be drawn. Generation keeps to that (lib/assessment-quality.js clozeIssues); a text written before the rule still draws (clozeRuns). */
import { formulaAt } from './math-scan.js';
import { stripCodeMarkup } from './notation.js';
import { hasOptions } from './card-kinds.js';

/** @typedef {{kind: 'prose', code: false, v: string} | {kind: 'code', code: true, v: string} | {kind: 'code-block', code: true, lang: string, v: string}} CodePiece */
/** @typedef {{t: 'blank', id: string} | {t: 'code', v: string}} CodeRun */
/** @typedef {CodeRun | {t: 'text', v: string} | {t: 'code-block', lang: string, runs: CodeRun[]}} ClozeRun */
/** @typedef {{id?: string, value?: string | null, text?: unknown, accept?: unknown, code?: boolean}} BlankFields */
/** @typedef {BlankFields | (string & {id?: never, accept?: never, value?: never, text?: never, code?: never}) | null | undefined} StoredBlank */
/** @typedef {{text?: unknown, answers?: readonly StoredBlank[] | null}} StoredCloze */
/** @typedef {{id?: unknown, text?: unknown, label?: unknown, explanation?: unknown, correct?: unknown}} StoredOption */
/** @typedef {{kind?: unknown, prompt?: unknown, answer?: unknown, back?: unknown, cloze?: StoredCloze | null, options?: readonly (StoredOption | string | null | undefined)[] | null}} StoredCard */

export const CLOZE_MARK = /\{\{\s*([^{}\s]+)\s*\}\}/g;

/* A cloze cut out of a longer sentence (#cloze-whole-sentence): it opens on a word that answers a clause before it (但是…, 所以…, However…), or keeps
   the first half of a pair without its second (虽然… with no 但/却/也/还/仍). The half kept states one case as the rule. 但凡 and a hyphenated word
   (Thus-far) are not connectives. */
const LEADING = /^(?:但是|但(?!凡)|可是|然而|不过|却|而是|而且|并且|所以|因此|因而|于是|否则|不然|反而|(?:but|however|therefore|thus|hence|otherwise|whereas|yet)\b(?!-))/i;
const PAIRS = [[/虽然|尽管|虽说/, /但|却|也|还|仍|可是|然而|不过/], [/不仅|不但|不只/, /而且|也|还|更|并且/]];
const OPENING = /^[\s>*_"'“‘「『（(]+/;

/** The words that show a cloze text is half a sentence ('但是', '虽然…'), or null for a whole one. */
/** @param {unknown} text */
export function clozeFragment(text) {
  const body = String(text ?? '').replace(OPENING, '');
  const lead = body.match(LEADING);
  if (lead) return `${lead[0]}…`;
  for (const [first, second] of PAIRS) {
    const at = body.search(first);
    if (at >= 0 && !second.test(body.slice(at + 2))) return `${body.slice(at, at + 2)}…`;
  }
  return null;
}
const HAS_MARK = /\{\{\s*[^{}\s]+\s*\}\}/;

/** The formulas of `text` that hold a blank: [{ start, end, source }]. */
/** @param {string} text */
function formulasWithBlanks(text) {
  const found = [];
  for (let i = 0; i < text.length;) {
    const at = formulaAt(text, i);
    if (!at) { i++; continue; }
    if (HAS_MARK.test(at.formula.raw)) found.push({ start: i, end: at.end, source: at.formula.source });
    i = at.end;
  }
  return found;
}

/** The text as pieces: fenced code blocks (`code-block`), inline code spans (`code`), and prose (`prose`). Code is no formula scanner's business ($HOME, ${x}, $$ are code, not LaTeX). */
const FENCED_CLOZE_RE = /(^|\n)[ \t]*(`{3,}|~{3,})([^\n`]*)\n([\s\S]*?)\n?[ \t]*\2[ \t]*(?=\n|$)/g;

/** @param {string} text */
function inlineCodePieces(text) {
  /** @type {CodePiece[]} */
  const pieces = [];
  let last = 0;
  for (const match of text.matchAll(/(?<!`)`([^`\n]+)`(?!`)/g)) {
    if (match.index > last) pieces.push({ kind: 'prose', code: false, v: text.slice(last, match.index) });
    pieces.push({ kind: 'code', code: true, v: match[1] });
    last = match.index + match[0].length;
  }
  if (last < text.length) pieces.push({ kind: 'prose', code: false, v: text.slice(last) });
  return pieces;
}

/** @param {string} text */
function codePieces(text) {
  const normalized = String(text ?? '').replace(/\r\n?/g, '\n');
  /** @type {CodePiece[]} */
  const pieces = [];
  let last = 0;
  for (const match of normalized.matchAll(FENCED_CLOZE_RE)) {
    const leadNewline = match[1] || '';
    const blockStart = match.index + leadNewline.length;
    if (blockStart > last) pieces.push(...inlineCodePieces(normalized.slice(last, blockStart)));
    const lang = String(match[3] || '').trim().split(/\s+/)[0];
    pieces.push({ kind: 'code-block', code: true, lang, v: match[4] ?? '' });
    last = match.index + match[0].length;
  }
  if (last < normalized.length) pieces.push(...inlineCodePieces(normalized.slice(last)));
  return pieces;
}

/** Whether a cloze text contains at least one fenced multi-line code block (#1295). */
/** @param {unknown} text */
export function clozeHasCodeBlock(text) {
  return codePieces(String(text ?? '')).some((piece) => piece.kind === 'code-block');
}

/** Map of blank id -> fenced code block language ('' if untagged) for blanks inside fenced code blocks (#1295). */
/** @param {unknown} text */
export function codeBlockBlankLangs(text) {
  /** @type {Map<string, string>} */
  const map = new Map();
  for (const piece of codePieces(String(text ?? ''))) {
    if (piece.kind !== 'code-block') continue;
    for (const match of piece.v.matchAll(CLOZE_MARK)) {
      map.set(match[1], (piece.lang || '').toLowerCase());
    }
  }
  return map;
}

/** The ids of the blanks that sit inside a formula (never triggers on `$` inside inline or fenced code). */
/** @param {unknown} text */
export function blanksInFormula(text) {
  return codePieces(String(text ?? '')).filter((piece) => !piece.code)
    .flatMap((piece) => formulasWithBlanks(piece.v)).flatMap(({ source }) => [...source.matchAll(CLOZE_MARK)].map((match) => match[1]));
}

/**
 * The text as the review screen shows it: { t: 'text', v } runs (drawn with their formulas), { t: 'code', v } inline code runs,
 * { t: 'code-block', lang, runs } fenced multi-line code blocks (#1295), and { t: 'blank', id } slots.
 */
/** @param {unknown} source @returns {ClozeRun[]} */
export function clozeRuns(source) {
  const text = String(source ?? '');
  /** @type {ClozeRun[]} */
  const runs = [];
  /** @param {string} value */
  const add = (value) => {
    if (!value) return;
    const last = runs.at(-1);
    if (last?.t === 'text') last.v += value; else runs.push({ t: 'text', v: value });
  };
  /** @param {string} segment @param {(value: string) => string} wrap */
  const split = (segment, wrap) => {
    let last = 0;
    for (const match of segment.matchAll(CLOZE_MARK)) {
      add(wrap(segment.slice(last, match.index)));
      runs.push({ t: 'blank', id: match[1] });
      last = match.index + match[0].length;
    }
    add(wrap(segment.slice(last)));
  };
  /** @param {string} piece */
  const prose = (piece) => {
    let last = 0;
    for (const formula of formulasWithBlanks(piece)) {
      split(piece.slice(last, formula.start), (value) => value);
      split(formula.source, (value) => value.trim() ? `\\(${value}\\)` : '');
      last = formula.end;
    }
    split(piece.slice(last), (value) => value);
  };
  /** @param {string} codeText */
  const splitCode = (codeText) => {
    /** @type {CodeRun[]} */
    const out = [];
    let last = 0;
    for (const match of codeText.matchAll(CLOZE_MARK)) {
      if (match.index > last) out.push({ t: 'code', v: codeText.slice(last, match.index) });
      out.push({ t: 'blank', id: match[1] });
      last = match.index + match[0].length;
    }
    if (last < codeText.length) out.push({ t: 'code', v: codeText.slice(last) });
    return out;
  };
  for (const piece of codePieces(text)) {
    if (piece.kind === 'prose') { prose(piece.v); continue; }
    if (piece.kind === 'code-block') {
      runs.push({ t: 'code-block', lang: piece.lang || '', runs: splitCode(piece.v) });
      continue;
    }
    runs.push(...splitCode(piece.v));
  }
  return runs;
}

/**
 * Every blank id of a cloze text in reading order, code-block blanks included (#1295/#1403): the progress count (x/N 空), voice
 * answering and the input fields must all see the same blanks, so they read this one walk instead of filtering top-level runs.
 */
/** @param {unknown} source */
export function clozeBlankIds(source) {
  /** @type {string[]} */
  const ids = [];
  /** @param {Exclude<ClozeRun, {t: 'code-block'}>} run */
  const add = (run) => { if (run?.t === 'blank' && !ids.includes(run.id)) ids.push(run.id); };
  for (const run of clozeRuns(source)) {
    if (run.t === 'code-block') for (const inner of run.runs || []) add(inner);
    else add(run);
  }
  return ids;
}

/** Whether a blank's value is written as a formula or TeX, which a learner cannot type the way the program compares it. */
/** @param {unknown} value */
export const formulaValue = (value) => /\$|\\[A-Za-z()[\]]/.test(String(value ?? ''));

/** A value that is only a plain token in $…$ ("$12$", "$x$") without its dollars, and any code markup (backticks) dropped; anything else as it was. */
/** @template T @param {T} value */
export function plainValue(value) {
  if (typeof value !== 'string') return value;
  const bare = stripCodeMarkup(value);
  return /^\s*\$([^$\\{}^_]+)\$\s*$/.exec(bare)?.[1]?.trim() || bare;
}

/**
 * Strip a single outer Markdown fenced code wrapper (```lang\n...\n``` or ~~~lang\n...\n~~~) from a
 * code-blank answer without touching syntax backticks inside the code (JS template literals, SQL/Go/Bash).
 * Normalizes CRLF to LF and refuses to bridge two separate fenced blocks or strip non-fenced text (#1496).
 */
/** @template T @param {T} value */
export function stripOuterCodeFence(value) {
  if (typeof value !== 'string') return value;
  const normalized = value.replace(/\r\n?/g, '\n');
  const trimmed = normalized.trim();
  const open = /^(`{3,}|~{3,})([^\n]*)\n([\s\S]*)$/.exec(trimmed);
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

/* A cloze card has two stem fields and the card draws one of them: `cloze.text`, the sentence with its blanks. `prompt` is either that sentence stored a
   second time (every card the app generates, lib/generation.js bindSupportedAnswers) or, on a card written elsewhere, what is asked around it. */
const BLANK_SPELLING = /\{\{[^{}]*\}\}|_{2,}|＿+/g;
/** @param {unknown} value */
const sentenceKey = (value) => String(value ?? '').replace(BLANK_SPELLING, '□').normalize('NFKC').toLowerCase().replace(/[\s\p{P}]+/gu, '');

/** Whether `prompt` is the sentence over again: it carries one of this card's blanks (the sentence, now or as it was worded before; other double braces
 * are ordinary text of templates, code and TeX), it is the sentence or a piece of it with the blanks written any way, or it is the sentence with its
 * answers filled in. An empty prompt counts: it says nothing else. */
/** @param {unknown} prompt @param {StoredCloze | null | undefined} cloze */
export function isClozeStemCopy(prompt, cloze) {
  const blanks = new Set([...clozeBlankIds(cloze?.text), ...(Array.isArray(cloze?.answers) ? cloze.answers.map((answer) => answer?.id) : [])]);
  if ([...String(prompt ?? '').matchAll(CLOZE_MARK)].some((mark) => blanks.has(mark[1]))) return true;
  const key = sentenceKey(prompt), text = String(cloze?.text ?? '');
  if (!key || sentenceKey(text).includes(key)) return true;
  return key === sentenceKey(text.replace(CLOZE_MARK, (mark, id) => cloze?.answers?.find?.((answer) => answer?.id === id)?.value ?? mark));
}

/* One spelling for the comparison: formula delimiters off (a lone `$` is a symbol and stays), and a hyphen between letters reads as a space. */
/** @param {unknown} value */
const folded = (value) => String(value ?? '').normalize('NFKC').toLowerCase()
  .replace(/\$([^$]+)\$/g, '$1').replace(/\\[()[\]]/g, '')
  .replace(/(?<=[a-z])[-\u2010-\u2015](?=[a-z])/g, ' ').replace(/\s+/g, ' ').trim();

/* A Latin answer is matched as a word (`1` is not in `10`, `syn` not in `synchronisation`; its plural is it); other scripts have no word spaces. */
/** @param {string} text @param {string} answer */
function mentions(text, answer) {
  if (!/^[\x20-\x7e]+$/.test(answer)) return text.replace(/ /g, '').includes(answer.replace(/ /g, ''));
  return new RegExp(`(?<![a-z0-9])${answer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:e?s)?(?![a-z0-9])`).test(text);
}

/** What one blank of `cloze.answers` says, trimmed: its `value` (else its `text`), or the entry itself when it is a plain string (older cards stored `answers: ['CPU']`);
 * '' when it has none. The one place that reads an entry, so every helper below takes the same shapes. */
/** @param {StoredBlank} entry */
const blankValue = (entry) => {
  /** @param {unknown} value */
  const trimmed = (value) => (typeof value === 'string' ? value.trim() : '');
  return typeof entry === 'string' ? trimmed(entry) : trimmed(entry?.value) || trimmed(entry?.text);
};

/** @param {string} text @param {StoredCard} card */
function revealsAnswer(text, card) {
  const answers = [card.answer, ...(Array.isArray(card.cloze?.answers) ? card.cloze.answers : [])
    .flatMap((entry) => [blankValue(entry), ...(Array.isArray(entry?.accept) ? entry.accept : [])])];
  const read = folded(text);
  return answers.some((value) => typeof value === 'string' && folded(plainValue(value)) !== '' && mentions(read, folded(plainValue(value))));
}

/** What a cloze card shows above its sentence: `prompt`, when it is another text than the sentence and gives no answer away; else ''. It is decided
 * where the answers are (the host), never in the page. */
/** @param {StoredCard | null | undefined} card */
export function clozeContext(card) {
  const prompt = typeof card?.prompt === 'string' ? card.prompt.trim() : '';
  if (card?.kind !== 'cloze' || !prompt || !String(card.cloze?.text ?? '').trim()) return '';
  return isClozeStemCopy(prompt, card.cloze) || revealsAnswer(prompt, card) ? '' : prompt;
}

/** The translation of that background, when it gives no answer away either, in the card's words or in the translated ones; else ''. */
/** @param {StoredCard} card @param {{prompt?: unknown, blanks?: readonly StoredBlank[]} | null | undefined} translation */
export function clozeContextTranslation(card, translation) {
  const text = String(translation?.prompt ?? '').trim();
  if (!text || !clozeContext(card)) return '';
  const answers = [...(card.cloze?.answers ?? []), ...(Array.isArray(translation?.blanks) ? translation.blanks : [])];
  return revealsAnswer(text, { ...card, cloze: { ...card.cloze, answers } }) ? '' : text;
}

/**
 * A cloze card's current nonempty sentence, falling back to `prompt` for older cards. The default masks `{{id}}` as `＿＿`.
 * Pass `maskBlanks: false` when the consumer needs marker IDs, for example to align a sentence with its structured blanks.
 */
/** @param {{kind?: unknown, prompt?: unknown, cloze?: unknown} | null | undefined} card @param {{maskBlanks?: boolean}} [options] */
export function cardStemText(card, { maskBlanks = true } = {}) {
  const cloze = card?.cloze;
  if (card?.kind === 'cloze' && cloze && typeof cloze === 'object' && 'text' in cloze && typeof cloze.text === 'string' && cloze.text.trim()) {
    return maskBlanks ? cloze.text.replace(CLOZE_MARK, '＿＿') : cloze.text;
  }
  // A cloze card with no cloze sentence (an older card) keeps it in `prompt`, with the {{b1}} marks: shown as the blanks the other paths print.
  const prompt = typeof card?.prompt === 'string' ? card.prompt : '';
  return card?.kind === 'cloze' && maskBlanks ? prompt.replace(CLOZE_MARK, '＿＿') : prompt;
}

/** @param {unknown} value */
const trimmedText = (value) => typeof value === 'string' ? value.trim() : '';
/** @param {StoredBlank} entry @returns {string[]} */
const clozeAliases = (entry) => Array.isArray(entry?.accept) ? entry.accept.map(trimmedText).filter(Boolean) : [];

/** The current value of every blank of a cloze card, in blank order (trimmed, empty ones left out); [] for another kind of card or a cloze with none.
 * Older stores may hold a bare string or an object with `text` instead of `value`.
 * No fallback to `card.answer`: a caller that wants one says so (cardClozeAnswerText, clozeSearchAnswers do). */
/** @param {StoredCard | null | undefined} card */
export function clozePrimaryAnswers(card) {
  if (card?.kind !== 'cloze' || !Array.isArray(card.cloze?.answers)) return [];
  return card.cloze.answers.map(blankValue).filter(Boolean);
}

/**
 * Canonical answer text for a card: a cloze card formats its current `cloze.answers` values
 * (falling back to `card.answer` only when `cloze.answers` yields none), avoiding stale `card.answer`.
 */
/** @param {StoredCard | null | undefined} card */
export function cardClozeAnswerText(card) {
  const answers = clozePrimaryAnswers(card);
  if (answers.length) return answers.join(' / ');
  return typeof card?.answer === 'string' ? card.answer : '';
}

/**
 * Searchable cloze values and aliases in stored blank order, with exact repeats removed.
 * Fall back to `card.answer` only when no value or alias is available.
 */
/** @param {StoredCard | null | undefined} card */
export function clozeSearchAnswers(card) {
  if (card?.kind !== 'cloze') return [];
  const entries = Array.isArray(card.cloze?.answers) ? card.cloze.answers : [];
  const texts = entries.flatMap((entry) => [blankValue(entry), ...clozeAliases(entry)].filter(Boolean));
  if (texts.length) return [...new Set(texts)];
  return trimmedText(card.answer) ? [/** @type {string} */ (card.answer)] : [];
}

/**
 * Answer strings for searches that include every question kind. For a cloze, use `clozeSearchAnswers`; for other kinds, use `answer`
 * and all options, including distractors. `legacy` keeps Finder's `back` and option `label` fallbacks for older stored cards.
 */
/** @param {StoredCard | null | undefined} card @param {{legacy?: boolean}} [options] @returns {string[]} */
export function cardAnswerSearchTexts(card, { legacy = false } = {}) {
  const answer = legacy ? String(card?.answer || card?.back || '') : card?.answer;
  const out = trimmedText(answer) ? [/** @type {string} */ (answer)] : [];
  if (card?.kind === 'cloze') {
    const blanks = clozeSearchAnswers(card);
    return blanks.length ? blanks : out;
  }
  for (const option of Array.isArray(card?.options) ? card.options : []) {
    const text = typeof option === 'string' ? option : option?.text || (legacy ? option?.label : undefined);
    if (trimmedText(text)) out.push(/** @type {string} */ (text));
  }
  return out;
}

/** What a model or a note is told the question says: the background a cloze card shows above its sentence (clozeContext), then the sentence (cardStemText). */
/** @param {StoredCard | null | undefined} card */
export function cardStemWithContext(card) {
  return [clozeContext(card), cardStemText(card)].filter(Boolean).join('\n');
}

/** The options of a choice question (quiz, multi, truefalse); [] for any other kind, whatever stray `options` it carries. */
/** @param {StoredCard | null | undefined} card @returns {StoredOption[]} */
export function choiceOptions(card) {
  return hasOptions(card?.kind) && Array.isArray(card?.options) ? card.options.filter((option) => option && typeof option === 'object') : [];
}

/** Structured cloze values, with optional IDs on old cards and aliases distinct from the value (case-sensitive by default).
 * For a blank without a value, only the search projection includes its aliases. */
/** @param {StoredCard | null | undefined} card @param {{ignoreAliasCase?: boolean}} [options] */
export function clozeBlanks(card, { ignoreAliasCase = false } = {}) {
  if (card?.kind !== 'cloze' || !Array.isArray(card.cloze?.answers)) return [];
  /** @param {string} text */
  const key = (text) => ignoreAliasCase ? text.toLowerCase() : text;
  return card.cloze.answers.flatMap((entry) => {
    const value = blankValue(entry);
    if (!value) return [];
    const seen = new Set([key(value)]);
    const accept = clozeAliases(entry).filter((alias) => {
      const aliasKey = key(alias);
      if (seen.has(aliasKey)) return false;
      seen.add(aliasKey);
      return true;
    });
    return [{ id: entry?.id, value, accept }];
  });
}

/** The words a list of answers is joined with: the interface language's own semicolon (English `; `, any other language `；`). */
/** @param {unknown} language */
export const answerListSeparator = (language) => (/^en/i.test(String(language ?? '').trim()) ? '; ' : '；');

/** What the card answers now, one string per blank or right option. A reference answer can include each blank's accepted wordings in parentheses.
 * Returns [] for other kinds. The caller decides when to fall back to `card.answer`. */
/** @param {StoredCard | null | undefined} card @param {{includeAccepted?: boolean, ignoreAliasCase?: boolean}} [options] */
export function cardCurrentAnswers(card, { includeAccepted = false, ignoreAliasCase = false } = {}) {
  if (card?.kind === 'cloze') {
    return includeAccepted
      ? clozeBlanks(card, { ignoreAliasCase }).map(({ value, accept }) => accept.length ? `${value} (${accept.join(' / ')})` : value)
      : clozePrimaryAnswers(card);
  }
  return choiceOptions(card).filter((option) => option.correct === true).map((option) => (typeof option.text === 'string' ? option.text.trim() : '')).filter(Boolean);
}

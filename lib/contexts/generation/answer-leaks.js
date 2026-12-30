import { hasOptions } from '../../card-kinds.js';
import { CLOZE_MARK, clozeBlankIds } from '../../cloze-text.js';

const FENCED_BLOCK_RE = /^[ \t]*(`{3,}|~{3,})([^\n`]*)\n([\s\S]*?)\n?[ \t]*\1[ \t]*$/gm;
const C_LIKE_PREPROC_RE = /^\s*#\s*(?:include|define|ifdef|ifndef|endif|elif|else|if|pragma|undef|line|error|warning)\b/;
const HASH_COMMENT_LANGS = new Set(['', 'py', 'python', 'sh', 'bash', 'zsh', 'shell', 'rb', 'ruby', 'yml', 'yaml', 'pl', 'perl', 'r', 'toml', 'makefile', 'dockerfile', 'conf']);
const SQL_DASH_LANGS = new Set(['', 'sql', 'postgres', 'postgresql', 'pgsql', 'mysql', 'sqlite', 'tsql', 'plsql', 'lua', 'haskell', 'hs', 'ada', 'vhdl']);
const canonicalToken = (value) => String(value || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** True when `head` ends inside an open string literal, so a marker there is data, not a comment (`'#ff8800cc'`). */
function insideString(head) {
  let quote = '';
  for (let i = 0; i < head.length; i += 1) {
    const char = head[i];
    if (char === '\\') { i += 1; continue; }
    if (quote) { if (char === quote) quote = ''; continue; }
    if (char === "'" || char === '"' || char === '`') quote = char;
  }
  return quote !== '';
}

/** Index where `#` opens a comment in `line`, or -1. An untagged block names no language and JS/JSON snippets are common there, so only a
 * line-leading `#` (indent allowed) counts: `const accent = '#ff8800cc'` is a string value, not a comment (#1402 review). */
function hashCommentIndex(line, lang) {
  if (!HASH_COMMENT_LANGS.has(lang) || C_LIKE_PREPROC_RE.test(line)) return -1;
  for (let index = line.indexOf('#'); index >= 0; index = line.indexOf('#', index + 1)) {
    const head = line.slice(0, index);
    if (lang === '' && /\S/.test(head)) return -1; // untagged: a `#` after code may be data, and so may every later one
    if (!insideString(head)) return index;
  }
  return -1;
}

/** The single comment of `line` for `lang` (the first marker owns the rest of the line), or [] when there is none. */
function commentSegments(line, lang) {
  const candidates = [];
  const push = (index, text) => { if (text.trim() && !insideString(line.slice(0, index))) candidates.push({ index, text }); };
  // C/JS/Java/Go/Rust/TS `// ...` (never `http://`, `file://`).
  for (let index = line.indexOf('//'); index >= 0; index = line.indexOf('//', index + 2)) {
    if (index > 0 && /[\\:]/.test(line[index - 1])) continue;
    if (!insideString(line.slice(0, index))) { push(index, line.slice(index + 2)); break; }
  }
  const hash = hashCommentIndex(line, lang);
  if (hash >= 0) push(hash, line.slice(hash + 1));
  // SQL/Lua/Haskell `-- ...` (require whitespace after `--` to avoid `i--` / `--x`).
  if (SQL_DASH_LANGS.has(lang)) for (let index = line.indexOf('--'); index >= 0; index = line.indexOf('--', index + 2)) {
    if (!(index === 0 || /[\s;,)]/.test(line[index - 1])) || !/^\s/.test(line.slice(index + 2))) continue;
    if (!insideString(line.slice(0, index))) { push(index, line.slice(index + 2)); break; }
  }
  if (!candidates.length) return [];
  return [candidates.sort((a, b) => a.index - b.index)[0]];
}

/**
 * Extract comment text inside fenced code blocks of `text` (#1294), respecting language conventions:
 * ignores URLs (`https://`), C/C++ preprocessor directives (`#include`), and decrement operators (`i--`).
 */
export function extractFencedCodeComments(text) {
  if (typeof text !== 'string' || (!text.includes('```') && !text.includes('~~~'))) return [];
  const comments = [];
  for (const match of text.matchAll(FENCED_BLOCK_RE)) {
    const lang = String(match[2] || '').trim().split(/\s+/)[0].toLowerCase();
    const code = match[3] || '';
    // Block comments /* ... */
    const withoutBlock = code.replace(/\/\*([\s\S]*?)\*\//g, (_full, body) => {
      const clean = String(body || '').trim();
      if (clean) comments.push(clean);
      return ' ';
    });
    for (const line of withoutBlock.split('\n')) {
      for (const segment of commentSegments(line, lang)) comments.push(segment.text.trim());
    }
  }
  return comments;
}

function stripFencedComments(text) {
  if (typeof text !== 'string') return '';
  return text.replace(FENCED_BLOCK_RE, (full, fence, info, code) => {
    const lang = String(info || '').trim().split(/\s+/)[0].toLowerCase();
    const cleaned = String(code || '')
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .split('\n')
      .map(line => {
        const segment = commentSegments(line, lang)[0];
        return segment ? line.slice(0, segment.index) : line;
      })
      .join('\n');
    return `${fence}${info}\n${cleaned}\n${fence}`;
  });
}

/** The card's answer texts a leak check looks for: the correct options, the cloze answers or the single answer. */
function answerValuesOf(card) {
  if (hasOptions(card?.kind)) return (Array.isArray(card.options) ? card.options : []).filter(option => option?.correct === true).map(option => option.text);
  if (card?.kind === 'cloze') return (Array.isArray(card.cloze?.answers) ? card.cloze.answers : []).map(answer => answer?.value);
  return [card?.answer];
}

function answerTokens(card) {
  return answerValuesOf(card).map(canonicalToken)
    .filter((value) => value.length >= 8 || (/[\u3400-\u9fff]/.test(value) && value.length >= 4));
}

const sameStringList = (a, b) => a.length === b.length && a.every((item, index) => item === b[index]);
const clozeMarkSequence = (text) => [...String(text ?? '').matchAll(CLOZE_MARK)].map((match) => match[1]);
const sameClozeBlanks = (before, after) =>
  sameStringList(clozeBlankIds(before), clozeBlankIds(after)) && sameStringList(clozeMarkSequence(before), clozeMarkSequence(after));

/** Learner-visible fields of `card` that may carry fenced code blocks checked for comment leaks (`cloze.text` only on cloze cards). */
const cardCodeCommentFields = (card) => (card?.kind === 'cloze' ? [card?.prompt, card?.cloze?.text] : [card?.prompt]);

/** The answers long enough to be meaningful that the comment-free stem does not already state (both filters as in `codeCommentLeakIssues`). */
function distinctiveAnswers(card) {
  const values = answerTokens(card);
  if (!values.length) return [];
  const stems = cardCodeCommentFields(card).map((text) => canonicalToken(stripFencedComments(text))).filter(Boolean);
  return values.filter((value) => !stems.some((stem) => stem.includes(value)));
}

/**
 * Detect answers or correct options leaked inside comments of fenced code blocks in `card.prompt` (and `card.cloze.text` for cloze cards) (#1294/#1821).
 * Uses the same minimum-length threshold as `answerLeakIssues` to avoid short-token false positives,
 * and skips terms already present in the non-comment stem text.
 */
export function codeCommentLeakIssues(deck, constraints = {}) {
  if (constraints.codeCommentNoAnswer === false) return [];
  return (deck?.cards || []).flatMap((card, i) => {
    const commentGroups = cardCodeCommentFields(card).map(extractFencedCodeComments).filter((comments) => comments.length > 0);
    if (!commentGroups.length) return [];
    const answers = distinctiveAnswers(card);
    if (!answers.length) return [];
    const leaked = commentGroups.some((comments) => {
      const commentCanon = canonicalToken(comments.join(' '));
      return answers.some((value) => commentCanon.includes(value));
    });
    return leaked
      ? [`Card ${i + 1}: answerLeak in code comment: a comment inside the fenced code block reveals the answer or correct option verbatim; remove answer-bearing code comments`]
      : [];
  });
}

const leaksAnswer = (text, answers) => {
  const canon = canonicalToken(text);
  return answers.some((value) => canon.includes(value));
};

/** Trailing single-line `/* ... *\/` comment on `line` (outside strings, nothing non-whitespace after `*\/`), or null. */
function trailingBlockComment(line) {
  for (let open = line.indexOf('/*'); open >= 0; open = line.indexOf('/*', open + 2)) {
    if (insideString(line.slice(0, open))) continue;
    const close = line.indexOf('*/', open + 2);
    if (close < 0 || line.slice(close + 2).trim()) return null;
    return { index: open, text: line.slice(open + 2, close) };
  }
  return null;
}

/**
 * Single-source stripper for leaking comments inside fenced code blocks of `text`: whole-line comments lose their line,
 * trailing comments lose only themselves, and unrelated fenced blocks stay untouched (`blockRemoved` per block).
 * Returns the rewritten string, or null when nothing changed.
 */
function stripFencedTextLeakingComments(text, answers) {
  if (typeof text !== 'string' || (!text.includes('```') && !text.includes('~~~'))) return null;
  let removed = false;
  const candidate = text.replace(FENCED_BLOCK_RE, (full, fence, info, code) => {
    const lang = String(info || '').trim().split(/\s+/)[0].toLowerCase();
    const lines = String(code || '').split('\n');
    const kept = [];
    let blockRemoved = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const blockStart = /^[ \t]*\/\*/.exec(line);
      if (blockStart) {
        // A block comment that starts its line: whole-line when only whitespace follows its close.
        let end = i;
        while (end < lines.length && lines[end].indexOf('*/', end === i ? blockStart[0].length : 0) < 0) end += 1;
        if (end >= lines.length) return full; // unterminated: leave the card to the gate
        const close = lines[end].indexOf('*/', end === i ? blockStart[0].length : 0);
        const body = end === i
          ? lines[i].slice(blockStart[0].length, close)
          : [lines[i].slice(blockStart[0].length), ...lines.slice(i + 1, end), lines[end].slice(0, close)].join('\n');
        if (leaksAnswer(body, answers)) {
          if (lines[end].slice(close + 2).trim()) return full; // code follows on the closing line: too risky to cut
          i = end;
          blockRemoved = true;
          continue;
        }
        for (let at = i; at <= end; at += 1) kept.push(lines[at]);
        i = end;
        continue;
      }
      const segment = commentSegments(line, lang)[0];
      const trailingBlock = trailingBlockComment(line);
      const chosen = segment && (!trailingBlock || segment.index < trailingBlock.index) ? segment : trailingBlock;
      if (chosen && leaksAnswer(chosen.text, answers)) {
        const head = line.slice(0, chosen.index);
        if (head.trim()) kept.push(head.replace(/[ \t]+$/, ''));
        blockRemoved = true;
        continue;
      }
      kept.push(line);
    }
    if (!blockRemoved) return full;
    removed = true;
    return `${fence}${info}\n${kept.join('\n')}\n${fence}`;
  });
  return removed && candidate !== text ? candidate : null;
}

/**
 * Strip answer-leaking comments from every learner-visible fenced code block of `card` (`prompt`, plus `cloze.text` for cloze cards) (#1402/#1821).
 * Preserves all `{{...}}` blank markers on cloze cards (aborts if stripping would change the blank sequence) and verifies the full candidate
 * against `codeCommentLeakIssues`. Returns `{ prompt?, clozeText? }` with only changed fields, or null when nothing can be cleaned safely.
 */
export function stripLeakingCodeCommentsFromCard(card) {
  if (!card || typeof card !== 'object') return null;
  const answers = distinctiveAnswers(card);
  if (!answers.length) return null;
  const isCloze = card.kind === 'cloze';
  const nextPrompt = stripFencedTextLeakingComments(card.prompt, answers);
  const nextClozeText = isCloze ? stripFencedTextLeakingComments(card.cloze?.text, answers) : null;
  if (!nextPrompt && !nextClozeText) return null;
  // Never alter the cloze blank sequence (e.g. a leaking comment that accidentally holds `{{b1}}`); leave the card to the gate.
  if (isCloze && nextPrompt && !sameClozeBlanks(card.prompt, nextPrompt)) return null;
  if (isCloze && nextClozeText && !sameClozeBlanks(card.cloze.text, nextClozeText)) return null;
  const candidate = {
    ...card,
    ...(nextPrompt ? { prompt: nextPrompt } : {}),
    ...(nextClozeText ? { cloze: { ...card.cloze, text: nextClozeText } } : {}),
  };
  // A partial cut can still leave a leak (the answer split over two comments, or an uncleanable leak in the other field); keep the card then.
  if (codeCommentLeakIssues({ cards: [candidate] }).length) return null;
  return {
    ...(nextPrompt ? { prompt: nextPrompt } : {}),
    ...(nextClozeText ? { clozeText: nextClozeText } : {}),
  };
}

/**
 * `card.prompt` with the comments that reveal the answer deleted (#1402 review): a whole-line comment loses its line, a trailing comment loses
 * only itself, and the code stays. Returns null when nothing could be removed or the result still leaks (comments that only leak together, a
 * block comment around code), so the caller keeps the card and the existing gate drops it exactly as before.
 */
export function stripLeakingCodeComments(card) {
  return stripLeakingCodeCommentsFromCard(card)?.prompt ?? null;
}

export function answerLeakIssues(deck, constraints = {}) {
  return (deck?.cards || []).flatMap((card, i) => {
    const answers = answerTokens(card);
    // A named concept already in the stem is not itself a leaked requested answer.
    const distinctive = answers.filter((value) => !canonicalToken(card.prompt).includes(value));
    return ['topic', 'hint'].flatMap((field) => constraints[field + 'NoAnswer'] !== false && distinctive.some((value) => canonicalToken(card[field]).includes(value))
      ? [`Card ${i + 1}: answerLeak in ${field}: contains the answer or a correct option verbatim; use a neutral scope or non-answer-bearing hint`] : []);
  });
}

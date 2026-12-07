import { unescapeModelText } from '../lib/model-text.js';
import { safeRasterDataUri } from '../lib/study-image-policy.js';
import { formulaAt } from '../lib/math-scan.js';

export const STUDY_IMAGE_PATTERN = /!\[([^\]\n]*)\]\((?:<([^>\n]+)>|([^\s)]+))(?:\s+"[^"\n]*")?\)/;

const MARKER = /[\uE000\uE001]/g;

const BACKTICK = 96, TILDE = 126, BANG = 33, CLOSE_BRACKET = 93, LOWER_H = 104, NEWLINE = 10;
const SPACE = /\s/;
const ONLY_SPACE = /^\s*$/;
const FENCE_Y = /[^\S\n]*(`{3,}|~{3,})[^\n]*(?:\n|$)/y;
const TICKS_Y = /`+/y;
const IMAGE_Y = new RegExp(STUDY_IMAGE_PATTERN.source, STUDY_IMAGE_PATTERN.flags.includes('y') ? STUDY_IMAGE_PATTERN.flags : `${STUDY_IMAGE_PATTERN.flags}y`);
const LINK_ADDR_Y = /\]\([^\n]*?\)/y;
const URL_Y = /https?:\/\/[^\s<>]+/y;

function execAt(re, text, index) {
  re.lastIndex = index;
  return re.exec(text);
}

/** Whether a literal can start at `i` at all, read from its first character alone: a backtick (a span or a fence), "![" (an image), "](" (a link's
 * address), "http" (a bare URL), or, at the start of a line, the blank or "~" a fence may open with. Every other place is refused before any slice or
 * pattern is made: a reader's text is scanned one character at a time, and a book is millions of them. */
function mayOpenLiteral(text, i) {
  const code = text.charCodeAt(i);
  if (code === BACKTICK) return true;
  if (code === BANG) return text.charCodeAt(i + 1) === 91;
  if (code === CLOSE_BRACKET) return text.charCodeAt(i + 1) === 40;
  if (code === LOWER_H) return text.startsWith('http', i);
  return (i === 0 || text.charCodeAt(i - 1) === NEWLINE) && (code === TILDE || (code !== NEWLINE && SPACE.test(text[i])));
}

/** Code spans, fences, image/link addresses and bare URLs at `i`: literal text, never math. */
function literalAt(text, i) {
  if (!mayOpenLiteral(text, i)) return -1;
  const code = text.charCodeAt(i);
  if (code === BANG) {
    const image = execAt(IMAGE_Y, text, i);
    return image ? i + image[0].length : -1;
  }
  if (code === CLOSE_BRACKET) {
    const link = execAt(LINK_ADDR_Y, text, i);
    return link ? i + link[0].length : -1;
  }
  if (code === LOWER_H) {
    const url = execAt(URL_Y, text, i);
    return url ? i + url[0].length : -1;
  }
  const fence = (i === 0 || text.charCodeAt(i - 1) === NEWLINE) && execAt(FENCE_Y, text, i);
  const ticks = !fence && code === BACKTICK && execAt(TICKS_Y, text, i);
  if (fence || ticks) {
    const delimiter = fence ? fence[1] : ticks[0];
    const start = i + (fence ? fence[0].length : delimiter.length);
    let end = text.indexOf(delimiter, start);
    if (fence) {
      while (end >= 0 && !ONLY_SPACE.test(text.slice(text.lastIndexOf('\n', end) + 1, end))) end = text.indexOf(delimiter, end + delimiter.length);
    }
    if (end >= 0 || fence) return end < 0 ? text.length : end + delimiter.length;
  }
  return -1;
}

/** Shield formulas before Markdown/HTML normalization, including model newline repair.
 * Code is shielded only during newline repair and never interpreted as math. */
export function prepareStudyMath(source) {
  const formulas = [], code = [], out = [];
  const text = String(source || '').replace(MARKER, '');
  let last = 0, i = 0;
  while (i < text.length) {
    const literal = literalAt(text, i);
    if (literal >= 0) {
      if (i > last) out.push(text.slice(last, i));
      out.push(`c${code.length}`);
      code.push(text.slice(i, literal));
      i = last = literal;
      continue;
    }
    const found = formulaAt(text, i);
    if (found) {
      if (i > last) out.push(text.slice(last, i));
      out.push(`${formulas.length}`);
      formulas.push(found.formula);
      i = last = found.end;
      continue;
    }
    i++;
  }
  if (last < text.length) out.push(text.slice(last));
  const unescaped = unescapeModelText(out.length ? out.join('') : '');
  const value = code.length ? unescaped.replace(/c(\d+)/g, (_, index) => code[Number(index)]) : unescaped;
  return { value, formulas };
}

/** Stored text cut into strings and formulas, with nothing rewritten: joining the strings and each
 * formula.raw gives the text back, so readers that map selections to offsets stay exact. */
export function splitStudyMath(source) {
  const text = String(source ?? ''), pieces = [];
  let last = 0, i = 0;
  while (i < text.length) {
    const literal = literalAt(text, i);
    if (literal >= 0) { i = literal; continue; }
    const found = formulaAt(text, i);
    if (!found) { i++; continue; }
    if (i > last) pieces.push(text.slice(last, i));
    pieces.push(found.formula);
    i = last = found.end;
  }
  if (last < text.length) pieces.push(text.slice(last));
  return pieces;
}

/** Embedded raster content is portable; ambient filesystem/browser paths remain refused. */
export function safeStudyImage(src) {
  if (typeof src !== 'string' || !src) return null;
  if (src.startsWith('data:')) return safeRasterDataUri(src);
  if (/[\s\u0000-\u001f\u007f]/.test(src)) return null;
  try {
    const url = new URL(src);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

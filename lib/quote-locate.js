/* Where a quoted passage stands in a text. Pure, no Node modules (the browser bundle and the backend share it, like lib/sections.js).

   `createLocator(text)` returns `locate(quote, options?)` -> { start, end } (offsets into `text`, end exclusive) or null. A quote is found
     1. as it is written (the first occurrence);
     2. else by its letters and digits only, after NFKC and lower case, the rule lib/quote-match.js checks citations by: a model never echoes a
        converted page byte for byte (line breaks, hyphenation, typographic marks, spacing), and none of that carries meaning. The offsets then
        point at the first and the last matched character of the stored text, so the stored text between them is the verbatim passage. A footnote
        mark (`[^12]`, the book's own, often glued to a closing quotation mark) is not wording: neither side's key holds it;
     3. an elided quote ("first part … last part") when each part is found, in order;
     4. else, as a controlled approximate fallback via `approx-string-match` (MIT): strictly bounded by edit rate <= 10% (`MAX_APPROX_EDIT_RATE`),
        requiring a unique top candidate (or strictly highest prefix/suffix context score when multiple candidates tie) so ambiguous or
        contradictory matches never mis-anchor (`missing` / `ambiguous` -> null).
   The letters-and-digits index of a text is built once, when the first quote needs it, maintaining exact UTF-16 code-unit alignment. */

import approxSearch from 'approx-string-match';

/** @typedef {import('approx-string-match').Match} ApproxMatch */
/** @typedef {{start: number, end: number}} QuoteSpan */
/** @typedef {{from?: number, prefix?: string, suffix?: string, approx?: boolean, maxEditRate?: number}} LocatorOptions */
/** @typedef {QuoteSpan & {status: 'exact' | 'normalized'}} ExactLocation */
/** @typedef {QuoteSpan & {status: 'approx', errors: number, editRate: number, score: number}} ApproxLocation */
/** @typedef {ExactLocation | ApproxLocation | {status: 'ambiguous' | 'missing'}} QuoteLocation */
/** @typedef {{key: string, from: Int32Array, width: Uint8Array, approxCache: Map<string, QuoteLocation>}} QuoteIndex */

const KEEP = /[\p{L}\p{N}\p{M}]/u;
/**
 * A footnote mark of the book or of a converted document: never part of a quote's wording. Only keys as they are written (`[^12]`; a Word endnote's
 * `[^e3]`; a file's `[^h4g-3]`, a writer's `[^o2-3]`, a folded point's `[^3-f1]`), so a negated character class of a lecture (`[^0-9]`, `[^a-z]`) is
 * still wording and a changed one still differs; nor one written as regex code (after `(`, `/`, `\`, `|`, `[` or before `+`, `*`, `{`).
 * The limit: a digits-only class standing alone (`"[^01]"`) cannot be told from a footnote mark, so it is read as one.
 */
export const FOOTNOTE_MARK = /(?<![(/\\|[])\[\^(?:[a-z][a-z0-9]*-)?e?\d{1,3}(?:-f\d{1,3})?\](?![+*{])/g;
/**
 * What an older release stored for a material's own mark inside a footnote's quote (the brackets made spaces: `理由 ^4 都`). Left out of the quote
 * only as a second try, when the quote is not found with it (a quote may hold a real ` ^2 `).
 */
const LEGACY_MARK = /(^|\s)\^(?:[a-z][a-z0-9]*-)?e?\d{1,3}(?:-f\d{1,3})?(?=\s|$)/g;
const ELLIPSIS = /\[\s*(?:\.{3,}|…)\s*\]|\.{3,}|(?:\.\s){2,}\.|…|⋯/u;
/** A quote with fewer letters and digits than this proves nothing. */
export const MIN_KEY = 6;
/** Controlled approximate fallback bounds: never exceed 10% edit rate or run on tiny keys. */
export const MAX_APPROX_EDIT_RATE = 0.1;
export const MIN_APPROX_KEY = 10;
const CONTEXT_WINDOW_CHARS = 32;

/** @param {unknown} text */
const keyChars = (text) => {
  let key = '';
  for (const char of String(text ?? '').replace(FOOTNOTE_MARK, ' ').normalize('NFKC').toLowerCase()) if (KEEP.test(char)) key += char;
  return key;
};

/** Bounded LRU cache for `indexOfText(text)` so repeated snapshot rebuilds reuse the normalized index & approx results in O(1). */
const INDEX_CACHE_MAX_ENTRIES = 800;
const INDEX_CACHE_MAX_CHARS = 8_000_000;
const APPROX_CACHE_MAX_PER_TEXT = 256;
/** @type {Map<string, QuoteIndex>} */
const indexCache = new Map();
let indexCacheChars = 0;

/**
 * The letters-and-digits key of a text, with each UTF-16 code unit mapped back to its source offset and width.
 * @param {string} text
 * @returns {QuoteIndex}
 */
function indexOfText(text) {
  const cached = indexCache.get(text);
  if (cached) {
    indexCache.delete(text);
    indexCache.set(text, cached);
    return cached;
  }
  const hasMarks = text.includes('[^');
  const marks = hasMarks ? new Map([...text.matchAll(FOOTNOTE_MARK)].map(mark => [mark.index, mark.index + mark[0].length])) : null;
  let cap = text.length;
  let codesArr = new Uint16Array(cap);
  let fromArr = new Int32Array(cap);
  let widthArr = new Uint8Array(cap);
  let len = 0;
  /** @param {number} need */
  const ensure = (need) => {
    if (need <= cap) return;
    cap = Math.max(need, cap * 2, 64);
    const nextCodes = new Uint16Array(cap);
    nextCodes.set(codesArr.subarray(0, len));
    codesArr = nextCodes;
    const nextFrom = new Int32Array(cap);
    nextFrom.set(fromArr.subarray(0, len));
    fromArr = nextFrom;
    const nextWidth = new Uint8Array(cap);
    nextWidth.set(widthArr.subarray(0, len));
    widthArr = nextWidth;
  };
  /** @param {string} piece @param {number} at @param {number} size */
  const pushPiece = (piece, at, size) => {
    const n = piece.length;
    if (len + n > cap) ensure(len + n);
    for (let i = 0; i < n; i++) {
      codesArr[len] = piece.charCodeAt(i);
      fromArr[len] = at;
      widthArr[len] = size;
      len++;
    }
  };
  for (let at = 0; at < text.length;) {
    if (marks && marks.has(at)) { at = /** @type {number} */ (marks.get(at)); continue; }
    const code = text.charCodeAt(at);
    // CJK Unified Ideographs (U+4E00..U+9FFF) and lowercase ASCII / digits are invariant under NFKC + toLowerCase and always match KEEP.
    if ((code >= 0x4e00 && code <= 0x9fff) || (code >= 97 && code <= 122) || (code >= 48 && code <= 57)) {
      if (len >= cap) ensure(len + 1);
      codesArr[len] = code;
      fromArr[len] = at;
      widthArr[len] = 1;
      len++;
      at += 1;
      continue;
    }
    if (code >= 65 && code <= 90) {
      if (len >= cap) ensure(len + 1);
      codesArr[len] = code + 32;
      fromArr[len] = at;
      widthArr[len] = 1;
      len++;
      at += 1;
      continue;
    }
    if (code <= 127) { at += 1; continue; }
    // Common CJK/typographic punctuation ranges guaranteed to normalize to non-KEEP characters.
    if (
      (code >= 0x3000 && code <= 0x3002)
      || (code >= 0x3008 && code <= 0x3011)
      || (code >= 0xff01 && code <= 0xff0f)
      || (code >= 0xff1a && code <= 0xff20)
      || (code >= 0x2018 && code <= 0x2027)
    ) { at += 1; continue; }
    const cp = /** @type {number} */ (text.codePointAt(at));
    const size = cp > 0xffff ? 2 : 1, char = text.slice(at, at + size);
    const lowered = char.normalize('NFKC').toLowerCase();
    for (const piece of lowered) if (KEEP.test(piece)) pushPiece(piece, at, size);
    at += size;
  }
  let key = '';
  if (len > 0) {
    const CHUNK = 8192;
    if (len <= CHUNK) {
      key = Reflect.apply(String.fromCharCode, null, codesArr.subarray(0, len));
    } else {
      const parts = [];
      for (let i = 0; i < len; i += CHUNK) {
        parts.push(Reflect.apply(String.fromCharCode, null, codesArr.subarray(i, Math.min(i + CHUNK, len))));
      }
      key = parts.join('');
    }
  }
  /** @type {QuoteIndex} */
  const result = {
    key,
    from: fromArr.subarray(0, len),
    width: widthArr.subarray(0, len),
    approxCache: new Map(),
  };
  if (text.length <= INDEX_CACHE_MAX_CHARS) {
    while (indexCache.size >= INDEX_CACHE_MAX_ENTRIES || (indexCache.size > 0 && indexCacheChars + text.length > INDEX_CACHE_MAX_CHARS)) {
      const oldestKey = /** @type {string} */ (indexCache.keys().next().value);
      indexCache.delete(oldestKey);
      indexCacheChars -= oldestKey.length;
    }
    indexCache.set(text, result);
    indexCacheChars += text.length;
  }
  return result;
}

/**
 * Cluster overlapping approx-string-match hits into disjoint candidate spans, picking the best span per cluster.
 * @param {ApproxMatch[]} matches
 * @param {number} wantedLen
 */
function clusterApproxMatches(matches, wantedLen) {
  if (!matches.length) return [];
  const sorted = [...matches].sort((a, b) => a.start - b.start || a.errors - b.errors || Math.abs((a.end - a.start) - wantedLen) - Math.abs((b.end - b.start) - wantedLen));
  const clusters = [];
  let current = null;
  for (const hit of sorted) {
    if (!current || hit.start >= current.clusterEnd) {
      current = { best: hit, clusterEnd: hit.end };
      clusters.push(current);
      continue;
    }
    if (hit.end > current.clusterEnd) current.clusterEnd = hit.end;
    const best = current.best;
    const betterErrors = hit.errors < best.errors;
    const sameErrorsCloserLen = hit.errors === best.errors
      && Math.abs((hit.end - hit.start) - wantedLen) < Math.abs((best.end - best.start) - wantedLen);
    if (betterErrors || sameErrorsCloserLen) current.best = hit;
  }
  return clusters.map(c => c.best);
}

/**
 * Fraction of trailing prefixKey matching key immediately before absStart.
 * @param {string} key
 * @param {number} absStart
 * @param {string} prefixKey
 */
function scorePrefix(key, absStart, prefixKey) {
  if (!prefixKey) return 0;
  const tail = prefixKey.slice(-CONTEXT_WINDOW_CHARS);
  const avail = key.slice(Math.max(0, absStart - tail.length), absStart);
  if (!avail) return 0;
  let matched = 0;
  const len = Math.min(tail.length, avail.length);
  for (let i = 1; i <= len; i++) {
    if (avail[avail.length - i] === tail[tail.length - i]) matched++;
  }
  return matched / tail.length;
}

/**
 * Fraction of leading suffixKey matching key immediately after absEnd.
 * @param {string} key
 * @param {number} absEnd
 * @param {string} suffixKey
 */
function scoreSuffix(key, absEnd, suffixKey) {
  if (!suffixKey) return 0;
  const head = suffixKey.slice(0, CONTEXT_WINDOW_CHARS);
  const avail = key.slice(absEnd, absEnd + head.length);
  if (!avail) return 0;
  let matched = 0;
  const len = Math.min(head.length, avail.length);
  for (let i = 0; i < len; i++) {
    if (avail[i] === head[i]) matched++;
  }
  return matched / head.length;
}

/**
 * Controlled approximate fallback on normalized `key`:
 * - Enforces edit rate `errors / wanted.length <= maxEditRate` (capped at 10%).
 * - Clusters overlapping matches into disjoint spans and requires either a unique match
 *   or a strictly unique top context score (`prefix` / `suffix`) — otherwise reports `ambiguous` / `missing`.
 */
/** @param {string} a @param {string} b */
function sameDigitSequence(a, b) {
  const da = a.match(/\d+/g);
  const db = b.match(/\d+/g);
  if (!da && !db) return true;
  if (!da || !db || da.length !== db.length) return false;
  for (let i = 0; i < da.length; i++) if (da[i] !== db[i]) return false;
  return true;
}

/**
 * @param {QuoteIndex} indexed
 * @param {number} low
 * @param {string} wanted
 * @param {LocatorOptions} [options]
 * @returns {QuoteLocation}
 */
function findApproxDetailed(indexed, low, wanted, { prefix = '', suffix = '', maxEditRate = MAX_APPROX_EDIT_RATE } = {}) {
  const { key, from: where, width } = indexed;
  const clampedRate = Math.min(Math.max(0, Number(maxEditRate) || 0), MAX_APPROX_EDIT_RATE);
  if (wanted.length < MIN_APPROX_KEY || clampedRate <= 0) return { status: 'missing' };
  const maxErrors = Math.floor(wanted.length * clampedRate);
  if (maxErrors < 1 || low >= key.length) return { status: 'missing' };

  // Pigeonhole exact fast-reject: partitioning `wanted` into `maxErrors + 1` disjoint blocks guarantees that any
  // Levenshtein edit-distance <= maxErrors match contains at least one block verbatim. If none exist in `key[low..]`,
  // no valid match can exist; if any hits, fall back to exact `approxSearch`.
  const parts = maxErrors + 1;
  if (parts <= wanted.length) {
    let hasBlock = false;
    for (let i = 0; i < parts; i++) {
      const start = Math.floor((i * wanted.length) / parts);
      const end = Math.floor(((i + 1) * wanted.length) / parts);
      if (key.indexOf(wanted.slice(start, end), low) !== -1) {
        hasBlock = true;
        break;
      }
    }
    if (!hasBlock) return { status: 'missing' };
  }

  const slice = low === 0 ? key : key.slice(low);
  const rawMatches = approxSearch(slice, wanted, maxErrors).filter(hit =>
    hit.end > hit.start && hit.errors / wanted.length <= clampedRate && sameDigitSequence(slice.slice(hit.start, hit.end), wanted));
  if (!rawMatches.length) return { status: 'missing' };

  const disjoint = clusterApproxMatches(rawMatches, wanted.length);
  const prefixKey = keyChars(prefix);
  const suffixKey = keyChars(suffix);
  const hasContext = prefixKey.length > 0 || suffixKey.length > 0;

  const scored = disjoint.map(hit => {
    const absStart = low + hit.start;
    const absEnd = low + hit.end;
    const lastIdx = absEnd - 1;
    const editRate = hit.errors / wanted.length;
    const editScore = 1 - editRate;
    const pScore = scorePrefix(key, absStart, prefixKey);
    const sScore = scoreSuffix(key, absEnd, suffixKey);
    const contextScore = pScore + sScore;
    return {
      start: where[absStart],
      end: where[lastIdx] + width[lastIdx],
      errors: hit.errors,
      editRate,
      contextScore,
      score: editScore + contextScore,
    };
  }).sort((a, b) => b.score - a.score || a.errors - b.errors || b.contextScore - a.contextScore);

  const best = scored[0];
  if (scored.length === 1) {
    // When caller explicitly supplied surrounding context and it completely disagrees, refuse to mis-anchor.
    if (hasContext && best.contextScore === 0) return { status: 'missing' };
    return { status: 'approx', start: best.start, end: best.end, errors: best.errors, editRate: best.editRate, score: best.score };
  }

  const second = scored[1];
  // Multiple disjoint approximate occurrences: require distinguishing prefix/suffix context with a strictly higher score.
  if (hasContext && best.contextScore > 0 && best.contextScore > second.contextScore && best.score > second.score) {
    return { status: 'approx', start: best.start, end: best.end, errors: best.errors, editRate: best.editRate, score: best.score };
  }
  return { status: 'ambiguous' };
}

/**
 * Build a locator that can start at an offset or use surrounding context to disambiguate an approximate match.
 * @param {unknown} text
 */
export function createLocator(text) {
  const value = typeof text === 'string' ? text : '';
  /** @type {QuoteIndex | null} */
  let index = null;
  const keyed = () => (index ||= indexOfText(value));
  /** @param {Int32Array} where @param {number} from */
  const lowerBound = (where, from) => {
    let low = 0, high = where.length;
    while (low < high) { const middle = (low + high) >> 1; if (where[middle] < from) low = middle + 1; else high = middle; }
    return low;
  };
  /** @param {string} quote @returns {ExactLocation | null} */
  const findStrictOrNormalized = (quote, from = 0) => {
    const exact = quote.length >= 1 ? value.indexOf(quote, from) : -1;
    if (exact >= 0) return { status: 'exact', start: exact, end: exact + quote.length };
    const keys = [...new Set([keyChars(quote), keyChars(quote.replace(LEGACY_MARK, '$1'))])].filter(wanted => [...wanted].length >= MIN_KEY);
    if (!keys.length) return null;
    const indexed = keyed();
    const { key, from: where, width } = indexed;
    const low = lowerBound(where, from);
    for (const wanted of keys) {
      const hit = key.indexOf(wanted, low);
      if (hit >= 0) {
        const last = hit + wanted.length - 1;
        return { status: 'normalized', start: where[hit], end: where[last] + width[last] };
      }
    }
    return null;
  };
  /** @param {string} quote @param {LocatorOptions} [options] @returns {QuoteLocation} */
  const findApprox = (quote, { from = 0, prefix = '', suffix = '', maxEditRate = MAX_APPROX_EDIT_RATE } = {}) => {
    const keys = [...new Set([keyChars(quote), keyChars(quote.replace(LEGACY_MARK, '$1'))])].filter(wanted => wanted.length >= MIN_APPROX_KEY);
    if (!keys.length) return { status: 'missing' };
    const indexed = keyed();
    const low = lowerBound(indexed.from, from);
    const cacheable = low === 0 && !prefix && !suffix && maxEditRate === MAX_APPROX_EDIT_RATE;
    const cache = cacheable ? indexed.approxCache : null;
    let sawAmbiguous = false;
    for (const wanted of keys) {
      let res = cache ? cache.get(wanted) : undefined;
      if (res === undefined) {
        res = findApproxDetailed(indexed, low, wanted, { prefix, suffix, maxEditRate });
        if (cache) {
          if (cache.size >= APPROX_CACHE_MAX_PER_TEXT) cache.delete(/** @type {string} */ (cache.keys().next().value));
          cache.set(wanted, res);
        }
      }
      if (res.status === 'approx') return res;
      if (res.status === 'ambiguous') sawAmbiguous = true;
    }
    return { status: sawAmbiguous ? 'ambiguous' : 'missing' };
  };
  /** @param {unknown} quote @param {LocatorOptions | null} [options] @returns {QuoteLocation} */
  const detailed = (quote, options = {}) => {
    const raw = String(quote ?? '').trim();
    if (!raw || !value) return { status: 'missing' };
    const startAt = options?.from ?? 0;
    const from = Number.isInteger(startAt) && startAt > 0 ? startAt : 0;
    // A quote that was cut short with an ellipsis (what a record keeps of a long one) is its beginning.
    const cut = raw.replace(/\s*(?:…|\.{3})$/u, '');
    if (cut && cut !== raw) {
      const head = findStrictOrNormalized(cut, from);
      if (head) return head;
    }
    const whole = findStrictOrNormalized(raw, from);
    if (whole) return whole;
    const pieces = raw.split(ELLIPSIS).map((piece) => piece.trim()).filter(Boolean);
    if (pieces.length >= 2) {
      /** @type {QuoteSpan | null} */
      let first = null, last = null;
      let ok = true;
      for (const piece of pieces) {
        const found = findStrictOrNormalized(piece, last ? last.end : from);
        if (!found) { ok = false; break; }
        first ||= found; last = found;
      }
      if (ok && first && last) return { status: 'normalized', start: first.start, end: last.end };
      return { status: 'missing' };
    }
    if (options?.approx === false) return { status: 'missing' };
    return findApprox(cut && cut !== raw ? cut : raw, { ...options, from });
  };
  /** @param {unknown} quote @param {LocatorOptions | null} [options] @returns {QuoteSpan | null} */
  const locate = (quote, options = {}) => {
    const res = detailed(quote, options);
    return res.status === 'exact' || res.status === 'normalized' || res.status === 'approx'
      ? { start: res.start, end: res.end }
      : null;
  };
  locate.detailed = detailed;
  return locate;
}

/**
 * One-off: where the quote stands in the text, or null.
 * @param {unknown} text
 * @param {unknown} quote
 * @param {LocatorOptions | null} [options]
 */
export const locateQuote = (text, quote, options) => createLocator(text)(quote, options);

/**
 * One-off locator with match status, source offsets and approximate-match scores where available.
 * @param {unknown} text
 * @param {unknown} quote
 * @param {LocatorOptions | null} [options]
 */
export const locateQuoteDetailed = (text, quote, options) => createLocator(text).detailed(quote, options);

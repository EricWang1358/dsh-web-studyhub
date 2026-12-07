/* Markdown & inline HTML <img> figure extractor (PR 1.1).
   Parses `![alt](path "title")` (with balanced parens / `<...>` destinations) and `<img src="...">`
   references outside fenced/inline code, extracts captions and ±N surrounding paragraphs,
   enforces strict `rootDir` path/symlink containment via `converted-figures.js`, blocks remote/protocol
   URLs (anti-SSRF), and validates `data:image/*;base64,...` byte limits and magic headers. */

import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { detectRasterImageMime } from '../../study-image-policy.js';
import {
  ALLOWED_FIGURE_EXTENSIONS,
  resolveSafeFigurePath,
  validateSafeFigurePath,
} from '../converted-figures.js';
import { CAPTION_PREFIX_RE } from '../filter-stage1.js';
import { createVisionError } from '../ports.js';
import { TUNED_VISION_DEFAULTS } from '../tuned-defaults.js';

export const DEFAULT_MAX_DATA_URI_BYTES = 5 * 1024 * 1024;

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const DATA_URI_RE = /^data:([^,;]+)(?:;charset=[^;,]+)?(;base64)?,(.*)$/is;
const RASTER_DATA_MIME_SET = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif']);
const URI_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;

const MIME_BY_EXT = Object.freeze({
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
});

function isEscaped(text, index) {
  let backslashes = 0;
  for (let pos = index - 1; pos >= 0 && text[pos] === '\\'; pos -= 1) backslashes += 1;
  return backslashes % 2 === 1;
}

/**
 * Replace fenced code blocks and inline backtick spans with spaces (preserving `\n`)
 * so code examples are never parsed as figures while keeping character offsets exact.
 * @param {string} source
 * @returns {string}
 */
function maskMarkdownCode(source) {
  const lines = source.split('\n');
  const maskedLines = [];
  let fenceChar = '';
  let fenceLen = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!fenceChar) {
      const open = /^(`{3,}|~{3,})(.*)$/.exec(trimmed);
      if (open && !(open[1][0] === '`' && open[2].includes('`'))) {
        fenceChar = open[1][0];
        fenceLen = open[1].length;
        maskedLines.push(' '.repeat(line.length));
        continue;
      }
      maskedLines.push(maskInlineBackticks(line));
    } else {
      const closeRe = new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`);
      maskedLines.push(' '.repeat(line.length));
      if (closeRe.test(trimmed)) {
        fenceChar = '';
        fenceLen = 0;
      }
    }
  }
  return maskedLines.join('\n');
}

function maskInlineBackticks(line) {
  let out = '', i = 0;
  while (i < line.length) {
    if (line[i] === '`' && !isEscaped(line, i)) {
      let tickLen = 1;
      while (line[i + tickLen] === '`') tickLen += 1;
      const closer = '`'.repeat(tickLen);
      let searchFrom = i + tickLen, closeIdx = -1;
      while (searchFrom < line.length) {
        const hit = line.indexOf(closer, searchFrom);
        if (hit < 0) break;
        const after = hit + tickLen;
        if (line[hit - 1] !== '`' && line[after] !== '`') { closeIdx = after; break; }
        searchFrom = hit + 1;
      }
      if (closeIdx > 0) { out += ' '.repeat(closeIdx - i); i = closeIdx; continue; }
    }
    out += line[i++];
  }
  return out;
}

function decodeBasicHtmlEntities(value) {
  return String(value ?? '')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;/gi, "'");
}

function unescapeMarkdownText(value) {
  return String(value ?? '').replace(/\\([!"#$%&'()*+,./:;<=>?@[\\\]^_`{|}~-])/g, '$1').trim();
}

function readBalancedBrackets(text, pos) {
  if (text[pos] !== '[') return null;
  let depth = 1, i = pos + 1;
  while (i < text.length && depth > 0) {
    if (text[i] === '\\') { i += 2; continue; }
    if (text[i] === '[') depth += 1;
    else if (text[i] === ']') depth -= 1;
    i += 1;
  }
  return depth === 0 ? { body: text.slice(pos + 1, i - 1), end: i } : null;
}

function readOptionalTitle(text, pos) {
  const quote = text[pos];
  if (quote !== '"' && quote !== "'" && quote !== '(') return null;
  const close = quote === '(' ? ')' : quote;
  let i = pos + 1;
  while (i < text.length) {
    if (text[i] === '\\') { i += 2; continue; }
    if (text[i] === close) return { title: unescapeMarkdownText(text.slice(pos + 1, i)), end: i + 1 };
    if (quote === '(' && text[i] === '(') return null;
    i += 1;
  }
  return null;
}

function parseMarkdownImageAt(text, pos) {
  if (text[pos] !== '!' || text[pos + 1] !== '[' || isEscaped(text, pos)) return null;
  const altGroup = readBalancedBrackets(text, pos + 1);
  if (!altGroup || text[altGroup.end] !== '(') return null;

  let i = altGroup.end + 1;
  while (i < text.length && (text[i] === ' ' || text[i] === '\t' || text[i] === '\n')) i += 1;

  let rawTarget = '';
  if (text[i] === '<') {
    i += 1;
    const start = i;
    while (i < text.length && text[i] !== '>' && text[i] !== '\n') {
      if (text[i] === '\\') {
        i += 2;
        continue;
      }
      i += 1;
    }
    if (text[i] !== '>') return null;
    rawTarget = unescapeMarkdownText(text.slice(start, i));
    i += 1;
  } else {
    const start = i;
    let parenDepth = 0;
    while (i < text.length) {
      const ch = text[i];
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '(') {
        parenDepth += 1;
        i += 1;
        continue;
      }
      if (ch === ')') {
        if (parenDepth === 0) break;
        parenDepth -= 1;
        i += 1;
        continue;
      }
      if (ch === ' ' || ch === '\t' || ch === '\n') break;
      i += 1;
    }
    if (parenDepth !== 0) return null;
    rawTarget = unescapeMarkdownText(text.slice(start, i));
  }

  let title = '';
  const beforeWs = i;
  while (i < text.length && (text[i] === ' ' || text[i] === '\t' || text[i] === '\n')) i += 1;
  if (i > beforeWs && (text[i] === '"' || text[i] === "'" || text[i] === '(')) {
    const parsedTitle = readOptionalTitle(text, i);
    if (!parsedTitle) return null;
    title = parsedTitle.title;
    i = parsedTitle.end;
    while (i < text.length && (text[i] === ' ' || text[i] === '\t' || text[i] === '\n')) i += 1;
  }
  if (text[i] !== ')') return null;

  return {
    startOffset: pos,
    endOffset: i + 1,
    rawType: 'markdown-image',
    alt: unescapeMarkdownText(altGroup.body),
    title,
    rawTarget,
  };
}

function parseHtmlImgAt(text, pos) {
  if (text[pos] !== '<' || !/^<img(?=[\s/>])/i.test(text.slice(pos, pos + 6))) return null;
  let i = pos + 4, quote = '';
  while (i < text.length) {
    const ch = text[i];
    if (quote) { if (ch === quote) quote = ''; }
    else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '>') break;
    i += 1;
  }
  if (i >= text.length || text[i] !== '>') return null;
  const tag = text.slice(pos, i + 1), attrs = {};
  const attrRe = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match;
  while ((match = attrRe.exec(tag.slice(4, -1))) !== null) {
    attrs[match[1].toLowerCase()] = decodeBasicHtmlEntities(match[2] ?? match[3] ?? match[4] ?? '').trim();
  }
  if (!Object.hasOwn(attrs, 'src')) return null;
  return {
    startOffset: pos, endOffset: i + 1, rawType: 'html-img',
    alt: attrs.alt ?? '', title: attrs.title ?? '', rawTarget: attrs.src ?? '',
  };
}

function scanImageRefs(scannable) {
  const refs = [];
  let i = 0;
  while (i < scannable.length) {
    if (scannable[i] === '!' && scannable[i + 1] === '[') {
      const hit = parseMarkdownImageAt(scannable, i);
      if (hit) {
        refs.push(hit);
        i = hit.endOffset;
        continue;
      }
    }
    if (scannable[i] === '<' && (scannable[i + 1] === 'i' || scannable[i + 1] === 'I')) {
      const hit = parseHtmlImgAt(scannable, i);
      if (hit) {
        refs.push(hit);
        i = hit.endOffset;
        continue;
      }
    }
    i += 1;
  }
  return refs;
}

function cleanContextBlock(text) {
  const stripped = String(text ?? '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/<img\b[^>]*>/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return stripped;
}

function buildParagraphIndex(scannable) {
  const blocks = [];
  const sepRe = /\n[ \t]*\n+/g;
  let last = 0;
  let match;
  while ((match = sepRe.exec(scannable)) !== null) {
    blocks.push({ start: last, end: match.index, raw: scannable.slice(last, match.index) });
    last = match.index + match[0].length;
  }
  blocks.push({ start: last, end: scannable.length, raw: scannable.slice(last) });
  return blocks;
}

function extractContextAndCaption(blocks, ref, maxParagraphs) {
  let blockIdx = blocks.findIndex((b) => ref.startOffset >= b.start && ref.startOffset <= b.end);
  if (blockIdx < 0) blockIdx = 0;

  const before = [];
  for (let i = blockIdx - 1; i >= 0 && before.length < maxParagraphs; i -= 1) {
    const cleaned = cleanContextBlock(blocks[i].raw);
    if (cleaned) before.unshift(cleaned);
  }
  const after = [];
  let immediateAfterText = '';
  for (let i = blockIdx + 1; i < blocks.length && after.length < maxParagraphs; i += 1) {
    const cleaned = cleanContextBlock(blocks[i].raw);
    if (cleaned) {
      if (!immediateAfterText) immediateAfterText = cleaned;
      after.push(cleaned);
    }
  }

  const alt = ref.alt.trim();
  const title = ref.title.trim();
  let caption = '';
  if (alt && title) {
    caption = !CAPTION_PREFIX_RE.test(alt) && CAPTION_PREFIX_RE.test(title) ? title : alt;
  } else if (alt || title) {
    caption = alt || title;
  } else if (immediateAfterText) {
    const unwrapped = immediateAfterText.replace(/^[*_]+|[*_]+$/g, '').trim();
    if (CAPTION_PREFIX_RE.test(unwrapped)) caption = unwrapped;
  }

  return {
    caption,
    contextBefore: before.join('\n\n'),
    contextAfter: after.join('\n\n'),
  };
}

function decodeBase64Prefix(encoded, maxBytes = 12) {
  const charsNeeded = Math.min(encoded.length, Math.ceil(maxBytes / 3) * 4);
  const out = [];
  for (let i = 0; i < charsNeeded; i += 4) {
    const c0 = BASE64_ALPHABET.indexOf(encoded[i]);
    const c1 = BASE64_ALPHABET.indexOf(encoded[i + 1]);
    const c2 = encoded[i + 2] === '=' ? 0 : BASE64_ALPHABET.indexOf(encoded[i + 2]);
    const c3 = encoded[i + 3] === '=' ? 0 : BASE64_ALPHABET.indexOf(encoded[i + 3]);
    const word = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    out.push((word >> 16) & 0xff);
    if (encoded[i + 2] !== '=') out.push((word >> 8) & 0xff);
    if (encoded[i + 3] !== '=') out.push(word & 0xff);
  }
  return new Uint8Array(out.slice(0, maxBytes));
}

function validateDataUri(rawTarget, maxDataUriBytes) {
  const match = DATA_URI_RE.exec(rawTarget);
  if (!match) {
    return { ok: false, errorCode: 'ASSET_ACCESS_DENIED', reason: 'Malformed data URI' };
  }
  const rawMime = match[1].trim().toLowerCase();
  const isBase64 = Boolean(match[2]);
  const encoded = match[3] ?? '';

  if (!RASTER_DATA_MIME_SET.has(rawMime)) {
    return {
      ok: false,
      errorCode: 'ASSET_ACCESS_DENIED',
      reason: `Disallowed data URI MIME type: ${rawMime}`,
    };
  }
  const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
  if (!isBase64) {
    return {
      ok: false,
      errorCode: 'IMAGE_PAYLOAD_REJECTED',
      reason: 'Image data URI must use base64 encoding',
    };
  }
  const maxEncodedLen = Math.ceil(maxDataUriBytes / 3) * 4;
  if (!encoded.length || encoded.length > maxEncodedLen || encoded.length % 4 !== 0 || !BASE64_RE.test(encoded)) {
    return {
      ok: false,
      errorCode: 'IMAGE_PAYLOAD_REJECTED',
      reason: `Malformed or oversized base64 payload (limit ${maxDataUriBytes} bytes)`,
    };
  }
  const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
  const decodedLength = (encoded.length / 4) * 3 - padding;
  if (decodedLength < 1 || decodedLength > maxDataUriBytes) {
    return {
      ok: false,
      errorCode: 'IMAGE_PAYLOAD_REJECTED',
      reason: `Decoded data URI (${decodedLength} bytes) exceeds limit ${maxDataUriBytes}`,
    };
  }
  const lastIdx = BASE64_ALPHABET.indexOf(encoded[encoded.length - padding - 1]);
  if ((padding === 2 && (lastIdx & 15)) || (padding === 1 && (lastIdx & 3))) {
    return {
      ok: false,
      errorCode: 'IMAGE_PAYLOAD_REJECTED',
      reason: 'Non-canonical base64 padding bits',
    };
  }
  const prefix = decodeBase64Prefix(encoded, Math.min(decodedLength, 12));
  if (detectRasterImageMime(prefix) !== mimeType) {
    return {
      ok: false,
      errorCode: 'IMAGE_PAYLOAD_REJECTED',
      reason: `Data URI magic header does not match declared ${mimeType}`,
    };
  }
  return { ok: true, mimeType, encoded };
}

function lexicallyValidateRelativePath(rawTarget, allowedExtensions) {
  const candidate = String(rawTarget ?? '').trim();
  if (!candidate || candidate.includes('\0')) {
    return { ok: false, reason: 'Empty or null-byte figure path' };
  }
  if (URI_SCHEME_RE.test(candidate) || candidate.startsWith('//') || candidate.startsWith('\\\\')) {
    return { ok: false, reason: 'Remote or protocol URLs are rejected (anti-SSRF)' };
  }
  if (candidate.startsWith('/') || candidate.startsWith('\\') || /^[A-Za-z]:/.test(candidate)) {
    return { ok: false, reason: 'Absolute or drive-qualified figure paths are not allowed' };
  }
  if (/%2e/i.test(candidate)) {
    return { ok: false, reason: 'Encoded traversal segments are not allowed' };
  }
  const segments = candidate.split(/[\\/]+/);
  if (segments.includes('..')) {
    return { ok: false, reason: 'Path traversal segments are not allowed' };
  }
  const ext = extname(candidate).toLowerCase();
  if (!allowedExtensions.includes(ext)) {
    return { ok: false, reason: `Disallowed figure extension: ${ext || '(none)'}` };
  }
  const safeRelativePath = segments.filter((seg) => seg && seg !== '.').join('/');
  return {
    ok: true,
    safeRelativePath,
    mimeType: MIME_BY_EXT[ext] ?? null,
  };
}

function buildFailedCandidate(base, errorCode, reason, candidatePath) {
  return {
    ...base,
    mimeType: null,
    relativePath: null,
    status: 'failed',
    errorCode,
    loadBytes: async () => {
      throw createVisionError(errorCode, reason, { candidatePath });
    },
  };
}

/**
 * Extract Markdown (`![alt](path)`) and HTML (`<img src="...">`) candidate figures with
 * strict `rootDir` path/symlink containment, anti-SSRF URL blocking, and bounded base64 `data:` support.
 * @param {string} raw
 * @param {{
 *   rootDir?: string | null,
 *   page?: number,
 *   contextParagraphs?: number,
 *   allowedExtensions?: readonly string[],
 *   requireExists?: boolean,
 *   maxDataUriBytes?: number,
 *   includeFailed?: boolean,
 * }} [opts]
 * @returns {Array<Record<string, unknown>>}
 */
export function extractMarkdownFigures(raw, opts = {}) {
  const page = Number.isInteger(opts.page) && opts.page >= 1 ? opts.page : 1;
  const rootDir = typeof opts.rootDir === 'string' && opts.rootDir.trim() ? opts.rootDir : null;
  const allowedExtensions = Array.isArray(opts.allowedExtensions) && opts.allowedExtensions.length
    ? opts.allowedExtensions
    : ALLOWED_FIGURE_EXTENSIONS;
  const requireExists = opts.requireExists ?? true;
  const includeFailed = opts.includeFailed ?? true;
  const maxDataUriBytes = Number.isFinite(opts.maxDataUriBytes) && opts.maxDataUriBytes > 0
    ? Math.trunc(opts.maxDataUriBytes)
    : DEFAULT_MAX_DATA_URI_BYTES;
  const contextParagraphs = typeof opts.contextParagraphs === 'number' && opts.contextParagraphs >= 0
    ? Math.trunc(opts.contextParagraphs)
    : TUNED_VISION_DEFAULTS.contextParagraphs;

  const normalized = String(raw ?? '').replace(/^\uFEFF/, '').replace(/\u0000/g, '').replace(/\r\n?/g, '\n');
  const scannable = maskMarkdownCode(normalized);
  const refs = scanImageRefs(scannable);
  const blocks = buildParagraphIndex(scannable);
  const candidates = [];

  for (const ref of refs) {
    const { caption, contextBefore, contextAfter } = extractContextAndCaption(blocks, ref, contextParagraphs);
    const target = ref.rawTarget.trim();
    const base = {
      figureId: '',
      page,
      sourceFormat: 'markdown',
      extractionPath: 'converter-crop',
      caption,
      bbox: null,
      contextBefore,
      contextAfter,
      nativeVector: false,
      structuralScaffoldHint: null,
      rawType: ref.rawType,
      startOffset: ref.startOffset,
      endOffset: ref.endOffset,
    };

    if (/^data:/i.test(target)) {
      const dataCheck = validateDataUri(target, maxDataUriBytes);
      if (!dataCheck.ok) {
        candidates.push(buildFailedCandidate(base, dataCheck.errorCode, dataCheck.reason, 'data:...'));
        continue;
      }
      const { mimeType, encoded } = dataCheck;
      candidates.push({
        ...base,
        rawType: 'data-uri',
        mimeType,
        relativePath: null,
        status: 'ok',
        errorCode: null,
        loadBytes: async () => {
          const buf = Buffer.from(encoded, 'base64');
          const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
          if (bytes.byteLength < 1 || bytes.byteLength > maxDataUriBytes || detectRasterImageMime(bytes) !== mimeType) {
            throw createVisionError('IMAGE_PAYLOAD_REJECTED', 'Data URI payload failed decoded verification');
          }
          return bytes;
        },
      });
      continue;
    }

    if (rootDir) {
      const check = validateSafeFigurePath(rootDir, target, { allowedExtensions, requireExists });
      if (!check.ok) {
        candidates.push(
          buildFailedCandidate(
            base,
            check.errorCode || 'ASSET_ACCESS_DENIED',
            check.reason || `Figure path denied: ${target}`,
            target,
          ),
        );
        continue;
      }
      candidates.push({
        ...base,
        mimeType: check.mimeType ?? MIME_BY_EXT[extname(check.safeRelativePath || target).toLowerCase()] ?? null,
        relativePath: check.safeRelativePath ?? target,
        status: 'ok',
        errorCode: null,
        loadBytes: async () => {
          const resolved = resolveSafeFigurePath(rootDir, target, { allowedExtensions, requireExists: true });
          const buf = await readFile(resolved.resolvedPath);
          const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
          const detected = detectRasterImageMime(bytes);
          if (!detected) {
            throw createVisionError('IMAGE_PAYLOAD_REJECTED', `Figure bytes failed raster magic check: ${target}`, {
              candidatePath: target,
            });
          }
          return bytes;
        },
      });
      continue;
    }

    const lexical = lexicallyValidateRelativePath(target, allowedExtensions);
    if (!lexical.ok) {
      candidates.push(buildFailedCandidate(base, 'ASSET_ACCESS_DENIED', lexical.reason, target));
      continue;
    }
    candidates.push({
      ...base,
      mimeType: lexical.mimeType,
      relativePath: lexical.safeRelativePath,
      status: 'ok',
      errorCode: null,
      loadBytes: null,
    });
  }

  const filtered = includeFailed ? candidates : candidates.filter((item) => item.status !== 'failed');
  return filtered.map((item, idx) => ({
    ...item,
    figureId: `fig-md-${idx + 1}`,
  }));
}

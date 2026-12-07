/* LaTeX figure & TikZ extractor (PR 1.1) plus shared low-level LaTeX scanner primitives.
   Extracts `\begin{tikzpicture}...\end{tikzpicture}` blocks (invoking Fast-Path 0 when pure
   vector, or preserving `structuralScaffoldHint` when combined with `\includegraphics`) and
   `\includegraphics` candidates with strict `rootDir` realpath containment via `converted-figures.js`. */

import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { detectRasterImageMime } from '../../study-image-policy.js';
import {
  ALLOWED_FIGURE_EXTENSIONS,
  resolveSafeFigurePath,
  validateSafeFigurePath,
} from '../converted-figures.js';
import { detectFastPath0 } from '../fast-path0.js';
import { createVisionError } from '../ports.js';
import { TUNED_VISION_DEFAULTS } from '../tuned-defaults.js';

const MIME_BY_EXT = Object.freeze({
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
});
const URI_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;

/** Return true when `text[index]` is preceded by an odd number of backslashes. */
export function isEscaped(text, index) {
  let backslashes = 0;
  for (let pos = index - 1; pos >= 0 && text[pos] === '\\'; pos -= 1) backslashes += 1;
  return backslashes % 2 === 1;
}

/** Advance past horizontal whitespace and optionally a single newline. */
export function skipSpaces(text, pos, allowSingleNewline = true) {
  let i = pos, newlines = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === ' ' || ch === '\t') i += 1;
    else if (allowSingleNewline && ch === '\n' && newlines === 0) { newlines += 1; i += 1; }
    else break;
  }
  return i;
}

/** Trim trailing spaces and tabs from a single line without touching vertical whitespace. */
export function trimLineEnd(text) {
  let end = text.length;
  while (end > 0 && (text[end - 1] === ' ' || text[end - 1] === '\t')) end -= 1;
  return end === text.length ? text : text.slice(0, end);
}

/** Skip a Beamer `<...>` overlay specification if present at `pos`. */
export function skipOverlay(text, pos) {
  if (text[pos] !== '<') return pos;
  const hit = /^<[0-9A-Za-z@|+,.: -]{1,40}>/.exec(text.slice(pos, pos + 42));
  return hit ? pos + hit[0].length : pos;
}

/** Read a balanced delimiter pair starting at `pos` (`open`/`close`), respecting backslash escapes. */
export function readBalanced(text, pos, open, close) {
  if (text[pos] !== open) return null;
  let depth = 1, i = pos + 1;
  while (i < text.length && depth > 0) {
    if (text[i] === '\\') { i += 2; continue; }
    if (text[i] === open) depth += 1;
    else if (text[i] === close) depth -= 1;
    i += 1;
  }
  return depth === 0 ? { body: text.slice(pos + 1, i - 1), end: i } : null;
}

/** Read a balanced `{...}` group starting at `pos`. */
export function readBraced(text, pos) { return readBalanced(text, pos, '{', '}'); }

/** Read a balanced `[...]` optional group starting at `pos`, tracking inner `{...}` nesting. */
export function readBracketed(text, pos) {
  if (text[pos] !== '[') return null;
  let brackets = 1, braces = 0, i = pos + 1;
  while (i < text.length && brackets > 0) {
    if (text[i] === '\\') { i += 2; continue; }
    if (text[i] === '{') braces += 1;
    else if (text[i] === '}' && braces > 0) braces -= 1;
    else if (braces === 0 && text[i] === '[') brackets += 1;
    else if (braces === 0 && text[i] === ']') brackets -= 1;
    i += 1;
  }
  return brackets === 0 ? { body: text.slice(pos + 1, i - 1), end: i } : null;
}

/** Strip unescaped `%` comments line-by-line, dropping comment-only lines. */
export function stripComments(text) {
  const kept = [];
  for (const line of text.split('\n')) {
    let cut = -1;
    for (let i = 0; i < line.length; i += 1) {
      if (line[i] === '%' && !isEscaped(line, i)) { cut = i; break; }
    }
    if (cut < 0) kept.push(line);
    else if (line.slice(0, cut).trim() !== '') kept.push(trimLineEnd(line.slice(0, cut)));
  }
  return kept.join('\n');
}

/** Replace balanced `\\commandName` invocations (optionally allowing `*`, `<overlay>`, and `[opt]`). */
export function replaceBalancedCommand(text, commandName, replacer, { allowStar = false, allowOverlay = false, allowOpt = true } = {}) {
  const pattern = new RegExp(`\\\\${commandName}${allowStar ? '\\*?' : ''}(?![A-Za-z])`, 'g');
  let out = '', last = 0, match;
  while ((match = pattern.exec(text)) !== null) {
    const at = match.index;
    if (isEscaped(text, at)) continue;
    let pos = at + match[0].length;
    if (allowOverlay) pos = skipOverlay(text, pos);
    if (allowStar && !match[0].endsWith('*') && text[pos] === '*') pos += 1;
    if (allowOverlay) pos = skipOverlay(text, pos);
    if (allowOpt) {
      const opt = readBracketed(text, skipSpaces(text, pos));
      if (opt) pos = opt.end;
    }
    const arg = readBraced(text, skipSpaces(text, pos));
    if (!arg) continue;
    out += text.slice(last, at) + replacer(arg.body);
    last = arg.end;
    pattern.lastIndex = last;
  }
  return out + text.slice(last);
}

function maskSpanPreservingNewlines(source, start, end) {
  let masked = '';
  for (let i = start; i < end; i += 1) {
    masked += source[i] === '\n' ? '\n' : ' ';
  }
  return masked;
}

function maskNonContent(source) {
  let out = '', i = 0, inComment = false;
  while (i < source.length) {
    if (inComment) {
      if (source[i] === '\n') { inComment = false; out += '\n'; }
      else out += ' ';
      i += 1;
      continue;
    }
    if (source[i] === '%' && !isEscaped(source, i)) { inComment = true; out += ' '; i += 1; continue; }
    if (source[i] === '\\' && !isEscaped(source, i)) {
      const env = /^\\begin\{(verbatim\*?|lstlisting|minted)\}/.exec(source.slice(i, i + 28));
      if (env) {
        const closer = `\\end{${env[1]}}`;
        const endIdx = source.indexOf(closer, i + env[0].length);
        if (endIdx >= 0) {
          const fullEnd = endIdx + closer.length;
          out += maskSpanPreservingNewlines(source, i, fullEnd);
          i = fullEnd;
          continue;
        }
      }
      const verb = /^\\verb\*?([^\sA-Za-z])/.exec(source.slice(i, i + 8));
      if (verb) {
        const start = i + verb[0].length;
        const endIdx = source.indexOf(verb[1], start);
        if (endIdx >= 0 && !source.slice(start, endIdx).includes('\n')) {
          out += maskSpanPreservingNewlines(source, i, endIdx + 1);
          i = endIdx + 1;
          continue;
        }
      }
    }
    out += source[i++];
  }
  return out;
}

function cleanCaptionLatex(raw) {
  let text = String(raw ?? '');
  text = replaceBalancedCommand(text, 'label', () => '');
  for (const cmd of ['textbf', 'textit', 'emph', 'texttt', 'textrm', 'underline', 'mbox']) {
    text = replaceBalancedCommand(text, cmd, (body) => body);
  }
  return text.replace(/\s+/g, ' ').trim();
}

function extractFirstCommandArg(segment, commandName, opts) {
  let extracted = '';
  let found = false;
  replaceBalancedCommand(
    segment,
    commandName,
    (body) => {
      if (!found) {
        extracted = body;
        found = true;
      }
      return '';
    },
    opts,
  );
  return found ? extracted : '';
}

function findEnvironments(scannable, envNames) {
  const namePattern = envNames.map((n) => n.replace('*', '\\*')).join('|');
  const openRe = new RegExp(`\\\\begin\\{(${namePattern})\\}`, 'g');
  const spans = [];
  let match;
  while ((match = openRe.exec(scannable)) !== null) {
    const start = match.index;
    if (isEscaped(scannable, start)) continue;
    const env = match[1];
    const closer = `\\end{${env}}`;
    const endIdx = scannable.indexOf(closer, start + match[0].length);
    if (endIdx < 0) continue;
    const end = endIdx + closer.length;
    spans.push({ env, start, end, innerStart: start + match[0].length, innerEnd: endIdx });
    openRe.lastIndex = end;
  }
  return spans;
}

function findIncludeGraphicsCalls(scannable, baseOffset = 0) {
  const pattern = /\\includegraphics\*?(?![A-Za-z])/g;
  const calls = [];
  let match;
  while ((match = pattern.exec(scannable)) !== null) {
    const at = match.index;
    if (isEscaped(scannable, at)) continue;
    let pos = skipOverlay(scannable, at + match[0].length);
    if (!match[0].endsWith('*') && scannable[pos] === '*') pos += 1;
    pos = skipOverlay(scannable, pos);
    const opt = readBracketed(scannable, skipSpaces(scannable, pos));
    if (opt) pos = opt.end;
    const arg = readBraced(scannable, skipSpaces(scannable, pos));
    if (!arg) continue;
    calls.push({
      startOffset: baseOffset + at,
      endOffset: baseOffset + arg.end,
      rawPath: arg.body.trim(),
      options: opt ? opt.body.trim() : '',
    });
    pattern.lastIndex = arg.end;
  }
  return calls;
}

function cleanContextChunk(raw) {
  let text = String(raw ?? '');
  text = text.replace(/\\begin\{(?:figure\*?|table\*?|center)\}(?:\[[^\]]*\])?/g, ' ');
  text = text.replace(/\\end\{(?:figure\*?|table\*?|center)\}/g, ' ');
  text = text.replace(/\\(?:centering|raggedright|raggedleft|noindent)\b/g, ' ');
  text = replaceBalancedCommand(text, 'includegraphics', () => '', { allowStar: true, allowOverlay: true });
  text = replaceBalancedCommand(text, 'caption', (b) => b, { allowStar: true });
  text = replaceBalancedCommand(text, 'label', () => '');
  return text
    .split(/\n[ \t]*\n+/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

function extractContextAround(scannable, startOffset, endOffset, maxParagraphs) {
  if (!maxParagraphs || maxParagraphs <= 0) return { contextBefore: '', contextAfter: '' };
  const beforeSlice = scannable.slice(Math.max(0, startOffset - 2400), startOffset);
  const afterSlice = scannable.slice(endOffset, Math.min(scannable.length, endOffset + 2400));
  const beforeParagraphs = cleanContextChunk(beforeSlice);
  const afterParagraphs = cleanContextChunk(afterSlice);
  return {
    contextBefore: beforeParagraphs.slice(-maxParagraphs).join('\n\n'),
    contextAfter: afterParagraphs.slice(0, maxParagraphs).join('\n\n'),
  };
}

function lexicallyValidateRelativePath(rawPath, allowedExtensions) {
  const candidate = String(rawPath ?? '').trim();
  if (!candidate || candidate.includes('\0')) {
    return { ok: false, reason: 'Empty or null-byte figure path' };
  }
  if (URI_SCHEME_RE.test(candidate) || candidate.startsWith('//') || candidate.startsWith('\\\\')) {
    return { ok: false, reason: 'Remote or protocol URLs are not allowed in LaTeX figures' };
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
    ext,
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

function resolveIncludeGraphicsCandidate(base, rawPath, { rootDir, allowedExtensions, requireExists }) {
  if (typeof rootDir === 'string' && rootDir.trim()) {
    const check = validateSafeFigurePath(rootDir, rawPath, { allowedExtensions, requireExists });
    if (!check.ok) {
      return buildFailedCandidate(
        base,
        check.errorCode || 'ASSET_ACCESS_DENIED',
        check.reason || `Figure path denied: ${rawPath}`,
        rawPath,
      );
    }
    return {
      ...base,
      mimeType: check.mimeType ?? MIME_BY_EXT[extname(check.safeRelativePath || rawPath).toLowerCase()] ?? null,
      relativePath: check.safeRelativePath ?? rawPath,
      status: 'ok',
      errorCode: null,
      loadBytes: async () => {
        const resolved = resolveSafeFigurePath(rootDir, rawPath, { allowedExtensions, requireExists: true });
        const buf = await readFile(resolved.resolvedPath);
        const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
        const detected = detectRasterImageMime(bytes);
        if (!detected) {
          throw createVisionError('IMAGE_PAYLOAD_REJECTED', `Figure bytes failed raster magic check: ${rawPath}`, {
            candidatePath: rawPath,
          });
        }
        return bytes;
      },
    };
  }

  const lexical = lexicallyValidateRelativePath(rawPath, allowedExtensions);
  if (!lexical.ok) {
    return buildFailedCandidate(base, 'ASSET_ACCESS_DENIED', lexical.reason, rawPath);
  }
  return {
    ...base,
    mimeType: lexical.mimeType,
    relativePath: lexical.safeRelativePath,
    status: 'ok',
    errorCode: null,
    loadBytes: null,
  };
}

function findAdjacentMeta(scannable, afterOffset) {
  const tail = scannable.slice(afterOffset, Math.min(scannable.length, afterOffset + 400));
  const cap = extractFirstCommandArg(tail, 'caption', { allowStar: true });
  const lbl = extractFirstCommandArg(tail, 'label', { allowStar: false, allowOpt: false });
  return {
    caption: cap ? cleanCaptionLatex(cap) : '',
    label: lbl ? lbl.trim() : '',
  };
}

/**
 * Extract `tikzpicture` (Fast-Path 0 or compound scaffold) and `\includegraphics` figure
 * candidates from a LaTeX source string with strict `rootDir` path containment.
 * @param {string} raw
 * @param {{
 *   rootDir?: string | null,
 *   page?: number,
 *   contextParagraphs?: number,
 *   allowedExtensions?: readonly string[],
 *   requireExists?: boolean,
 *   includeFailed?: boolean,
 * }} [opts]
 * @returns {Array<Record<string, unknown>>}
 */
export function extractLatexFigures(raw, opts = {}) {
  const page = Number.isInteger(opts.page) && opts.page >= 1 ? opts.page : 1;
  const rootDir = typeof opts.rootDir === 'string' && opts.rootDir.trim() ? opts.rootDir : null;
  const allowedExtensions = Array.isArray(opts.allowedExtensions) && opts.allowedExtensions.length
    ? opts.allowedExtensions
    : ALLOWED_FIGURE_EXTENSIONS;
  const requireExists = opts.requireExists ?? true;
  const includeFailed = opts.includeFailed ?? true;
  const contextParagraphs = typeof opts.contextParagraphs === 'number' && opts.contextParagraphs >= 0
    ? Math.trunc(opts.contextParagraphs)
    : TUNED_VISION_DEFAULTS.contextParagraphs;

  const normalized = String(raw ?? '').replace(/\u0000/g, '').replace(/\r\n?/g, '\n');
  const scannable = maskNonContent(normalized);

  const figureEnvs = findEnvironments(scannable, ['figure', 'figure*']).map((span) => {
    const inner = scannable.slice(span.innerStart, span.innerEnd);
    const caption = cleanCaptionLatex(extractFirstCommandArg(inner, 'caption', { allowStar: true }));
    const label = extractFirstCommandArg(inner, 'label', { allowStar: false, allowOpt: false }).trim();
    const ctx = extractContextAround(scannable, span.start, span.end, contextParagraphs);
    return { ...span, caption, label, ...ctx };
  });

  const enclosingFigure = (start, end) =>
    figureEnvs.find((fig) => start >= fig.start && end <= fig.end) ?? null;

  const tikzBlocks = findEnvironments(scannable, ['tikzpicture']);
  const emitted = [];

  for (const tikz of tikzBlocks) {
    const tikzSource = scannable.slice(tikz.start, tikz.end);
    const innerImages = findIncludeGraphicsCalls(tikzSource, tikz.start);
    const hasIncludeGraphics = innerImages.length > 0 || /\\includegraphics\b/.test(tikzSource);
    const parentFig = enclosingFigure(tikz.start, tikz.end);
    const innerLabel = extractFirstCommandArg(tikzSource, 'label', { allowStar: false, allowOpt: false }).trim();
    const fallbackMeta = parentFig ? null : findAdjacentMeta(scannable, tikz.end);
    const caption = parentFig?.caption || fallbackMeta?.caption || '';
    const label = parentFig?.label || innerLabel || fallbackMeta?.label || '';
    const { contextBefore, contextAfter } = parentFig
      ? { contextBefore: parentFig.contextBefore, contextAfter: parentFig.contextAfter }
      : extractContextAround(scannable, tikz.start, tikz.end, contextParagraphs);

    const fp0 = detectFastPath0({ kind: 'latex', latex: tikzSource, hasIncludeGraphics });
    if (!hasIncludeGraphics && fp0.eligible) {
      emitted.push({
        figureId: '',
        page,
        sourceFormat: 'latex',
        extractionPath: 'fast-path-0',
        mimeType: null,
        caption,
        bbox: null,
        contextBefore,
        contextAfter,
        loadBytes: null,
        nativeVector: true,
        structuralScaffoldHint: null,
        fastPath0: fp0,
        relativePath: null,
        rawType: 'tikzpicture',
        label,
        startOffset: tikz.start,
        endOffset: tikz.end,
        hasIncludeGraphics: false,
        status: 'ok',
        errorCode: null,
      });
      continue;
    }

    const scaffoldHint = {
      ...(fp0.structuralScaffoldHint || { kind: 'latex-composite', hasIncludeGraphics: true }),
      startOffset: tikz.start,
      endOffset: tikz.end,
      ...(label ? { label } : {}),
      includeGraphicsCount: innerImages.length,
    };

    if (innerImages.length === 0) {
      emitted.push(
        buildFailedCandidate(
          {
            figureId: '',
            page,
            sourceFormat: 'latex',
            extractionPath: 'converter-crop',
            caption,
            bbox: null,
            contextBefore,
            contextAfter,
            nativeVector: false,
            structuralScaffoldHint: scaffoldHint,
            rawType: 'tikzpicture-composite',
            label,
            startOffset: tikz.start,
            endOffset: tikz.end,
            hasIncludeGraphics: true,
          },
          'ASSET_ACCESS_DENIED',
          'Compound tikzpicture contains \\includegraphics without a valid path',
          '',
        ),
      );
      continue;
    }

    for (const img of innerImages) {
      emitted.push(
        resolveIncludeGraphicsCandidate(
          {
            figureId: '',
            page,
            sourceFormat: 'latex',
            extractionPath: 'converter-crop',
            caption,
            bbox: null,
            contextBefore,
            contextAfter,
            nativeVector: false,
            structuralScaffoldHint: scaffoldHint,
            rawType: 'tikzpicture-composite',
            label,
            startOffset: img.startOffset,
            endOffset: img.endOffset,
            tikzStartOffset: tikz.start,
            tikzEndOffset: tikz.end,
            hasIncludeGraphics: true,
          },
          img.rawPath,
          { rootDir, allowedExtensions, requireExists },
        ),
      );
    }
  }

  const allIncludeCalls = findIncludeGraphicsCalls(scannable, 0);
  for (const img of allIncludeCalls) {
    const insideTikz = tikzBlocks.some((t) => img.startOffset >= t.start && img.endOffset <= t.end);
    if (insideTikz) continue;
    const parentFig = enclosingFigure(img.startOffset, img.endOffset);
    const fallbackMeta = parentFig ? null : findAdjacentMeta(scannable, img.endOffset);
    const caption = parentFig?.caption || fallbackMeta?.caption || '';
    const label = parentFig?.label || fallbackMeta?.label || '';
    const { contextBefore, contextAfter } = parentFig
      ? { contextBefore: parentFig.contextBefore, contextAfter: parentFig.contextAfter }
      : extractContextAround(scannable, img.startOffset, img.endOffset, contextParagraphs);

    emitted.push(
      resolveIncludeGraphicsCandidate(
        {
          figureId: '',
          page,
          sourceFormat: 'latex',
          extractionPath: 'converter-crop',
          caption,
          bbox: null,
          contextBefore,
          contextAfter,
          nativeVector: false,
          structuralScaffoldHint: null,
          rawType: 'includegraphics',
          label,
          startOffset: img.startOffset,
          endOffset: img.endOffset,
          hasIncludeGraphics: true,
        },
        img.rawPath,
        { rootDir, allowedExtensions, requireExists },
      ),
    );
  }

  emitted.sort((a, b) => Number(a.startOffset ?? 0) - Number(b.startOffset ?? 0));
  const filtered = includeFailed ? emitted : emitted.filter((item) => item.status !== 'failed');
  return filtered.map((item, idx) => ({
    ...item,
    figureId: `fig-latex-${idx + 1}`,
  }));
}

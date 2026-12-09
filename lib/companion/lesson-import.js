import { inferLessonLanguage } from '../companion-template/validate.js';

/** Extract embedded `<script type="application/json" id="lesson-data">` from an HTML document, if present. */
export function extractEmbeddedLesson(html) {
  if (typeof html !== 'string') return null;
  const match = /<script\b[^>]*\bid=["']lesson-data["'][^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[1]);
    return parsed && typeof parsed === 'object' && Array.isArray(parsed.slides) ? parsed : null;
  } catch {
    return null;
  }
}

/* ---------- Zero-Eval Safe Data Parser for `workshop-lab.html` & Structured `<section>` Drills (ADR-8) ---------- */

function parseSafeJsDataLiteral(source, startAt = 0) {
  let i = startAt;
  const n = source.length;

  function skipWsAndComments() {
    while (i < n) {
      if (/\s/.test(source[i])) { i++; continue; }
      if (source[i] === '/' && source[i + 1] === '/') {
        while (i < n && source[i] !== '\n') i++;
        continue;
      }
      if (source[i] === '/' && source[i + 1] === '*') {
        i += 2;
        while (i < n && !(source[i] === '*' && source[i + 1] === '/')) i++;
        i += 2;
        continue;
      }
      break;
    }
  }

  function readString(quote) {
    i++; // skip opening quote
    let out = '';
    while (i < n) {
      const ch = source[i++];
      if (ch === '\\') {
        if (i >= n) break;
        const esc = source[i++];
        if (esc === 'n') out += '\n';
        else if (esc === 'r') out += '\r';
        else if (esc === 't') out += '\t';
        else if (esc === 'u' && /^[0-9a-fA-F]{4}$/.test(source.slice(i, i + 4))) {
          out += String.fromCharCode(parseInt(source.slice(i, i + 4), 16));
          i += 4;
        } else out += esc;
        continue;
      }
      if (ch === quote) return out;
      out += ch;
    }
    throw new Error('Unterminated string');
  }

  function readValue() {
    skipWsAndComments();
    if (i >= n) throw new Error('Unexpected end');
    const ch = source[i];
    if (ch === '"' || ch === '\'' || ch === '`') return readString(ch);
    if (ch === '[') {
      i++;
      const arr = [];
      for (;;) {
        skipWsAndComments();
        if (i >= n) throw new Error('Unterminated array');
        if (source[i] === ']') { i++; return arr; }
        arr.push(readValue());
        skipWsAndComments();
        if (source[i] === ',') i++;
      }
    }
    if (ch === '{') {
      i++;
      const obj = {};
      for (;;) {
        skipWsAndComments();
        if (i >= n) throw new Error('Unterminated object');
        if (source[i] === '}') { i++; return obj; }
        let key;
        if (source[i] === '"' || source[i] === '\'') key = readString(source[i]);
        else {
          const idMatch = /^[A-Za-z_$][\w$]*/.exec(source.slice(i));
          if (!idMatch) throw new Error('Invalid object key');
          key = idMatch[0];
          i += key.length;
        }
        skipWsAndComments();
        if (source[i] !== ':') throw new Error('Expected colon');
        i++;
        obj[key] = readValue();
        skipWsAndComments();
        if (source[i] === ',') i++;
      }
    }
    const numMatch = /^-?\d+(?:\.\d+)?/.exec(source.slice(i));
    if (numMatch) { i += numMatch[0].length; return Number(numMatch[0]); }
    for (const [kw, val] of [['true', true], ['false', false], ['null', null]]) {
      if (source.startsWith(kw, i) && !/[\w$]/.test(source[i + kw.length] || '')) {
        i += kw.length;
        return val;
      }
    }
    throw new Error('Unsupported literal');
  }

  return readValue();
}

const stripHtmlTags = raw => String(raw ?? '')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'")
  .replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ')
  .trim();

/**
 * Extract a structured `studyhub-lesson/1` spec with hands-on `workshop` (`try`) drills from
 * `projects/workshop-lab.html` (`#workshop-data`, `const LESSONS = [...]`, or `<section data-drill|data-workshop>`),
 * using pure static parsing with zero script execution. Returns `null` on ordinary non-workshop HTML files.
 */
export function extractWorkshopLesson(html, fallbackId = 'workshop-lab') {
  if (typeof html !== 'string' || !html.trim()) return null;

  // 1. Explicit `<script type="application/json" id="workshop-data">`
  const jsonTag = /<script\b[^>]*\bid=["']workshop-data["'][^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (jsonTag) {
    try {
      const parsed = JSON.parse(jsonTag[1]);
      if (parsed && typeof parsed === 'object') {
        if (Array.isArray(parsed.slides)) return parsed;
        if (Array.isArray(parsed.drills) && parsed.drills.length) {
          return {
            format: 'studyhub-lesson/1',
            template: 'workshop',
            id: String(parsed.id || fallbackId),
            title: String(parsed.title || fallbackId),
            ...(parsed.course ? { course: String(parsed.course) } : {}),
            ...(parsed.language ? { language: parsed.language } : {}),
            slides: parsed.drills.map((d, idx) => ({
              beat: 'run',
              title: String(d.title || `Drill ${idx + 1}`),
              blocks: [{
                t: 'try',
                title: String(d.title || `Drill ${idx + 1}`),
                prompt: String(d.prompt || d.goal || d.mission || ''),
                criteria: Array.isArray(d.criteria || d.steps || d.points) ? (d.criteria || d.steps || d.points) : [],
                solution: String(d.solution || d.model || d.goodCode || ''),
                say: String(d.say || d.hood || ''),
              }],
            })),
          };
        }
      }
    } catch { /* fall through */ }
  }

  // 2. `workshop-lab.html` static `const LESSONS = [ { mission, sayPoints, goodCode, ... } ]`
  const lessonsDecl = /\bconst\s+LESSONS\s*=\s*\[/.exec(html);
  if (lessonsDecl) {
    const bracketPos = html.indexOf('[', lessonsDecl.index);
    if (bracketPos >= 0) {
      try {
        const items = parseSafeJsDataLiteral(html, bracketPos);
        if (Array.isArray(items) && items.length > 0 && items.some(it => it && (it.mission || it.prompt || it.goal))) {
          const docTitle = stripHtmlTags(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || '') || fallbackId;
          const slides = items.slice(0, 24).map((it, idx) => {
            const slideTitle = `${it.num ? `#${it.num} ` : ''}${String(it.title || `Module ${idx + 1}`)}`.trim();
            const blocks = [];
            if (it.goodCode) {
              blocks.push({
                t: 'code',
                path: it.proj ? `Project ${it.proj}` : 'Reference',
                lang: 'text',
                source: String(it.goodCode),
                say: String(it.hood || ''),
              });
            }
            const criteria = Array.isArray(it.criteria || it.sayPoints || it.steps)
              ? (it.criteria || it.sayPoints || it.steps).map(s => String(s || '').trim()).filter(Boolean)
              : [];
            if ((it.mission || it.prompt || it.goal) && criteria.length) {
              blocks.push({
                t: 'try',
                title: slideTitle,
                prompt: String(it.mission || it.prompt || it.goal).trim(),
                criteria,
                solution: String(it.goodCode || it.hood || '').trim(),
                say: String(it.sayPrompt || it.hood || ''),
              });
            }
            return { beat: 'run', title: slideTitle, blocks };
          }).filter(s => s.blocks.length > 0);

          if (slides.length > 0) {
            const lang = inferLessonLanguage({ title: docTitle, slides });
            return {
              format: 'studyhub-lesson/1',
              template: 'workshop',
              language: lang,
              id: fallbackId,
              title: docTitle,
              slides,
            };
          }
        }
      } catch { /* fall through */ }
    }
  }

  // 3. Structured `<section data-drill|data-workshop>` or `<section class="...workshop-drill...">`
  const sectionRe = /<(?:section|article)\b([^>]*)>([\s\S]*?)<\/(?:section|article)>/gi;
  const sectionDrills = [];
  for (let m = sectionRe.exec(html); m; m = sectionRe.exec(html)) {
    const attrs = m[1] || '';
    if (!/\bdata-(?:drill|workshop|task)\b/i.test(attrs) && !/\bclass=["'][^"']*\b(?:workshop-drill|hands-on-drill|drill-card)\b/i.test(attrs)) {
      continue;
    }
    const body = m[2] || '';
    const heading = stripHtmlTags(/<h[1-4]\b[^>]*>([\s\S]*?)<\/h[1-4]>/i.exec(body)?.[1] || '');
    const paragraphs = [...body.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map(p => stripHtmlTags(p[1])).filter(Boolean);
    const listItems = [...body.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map(li => stripHtmlTags(li[1])).filter(Boolean);
    const codeBlock = stripHtmlTags(/<pre\b[^>]*>([\s\S]*?)<\/pre>/i.exec(body)?.[1] || '');
    const prompt = paragraphs[0] || heading;
    if (prompt && listItems.length >= 1) {
      sectionDrills.push({
        beat: 'run',
        title: heading || `Hands-On Drill ${sectionDrills.length + 1}`,
        blocks: [{
          t: 'try',
          title: heading || `Drill ${sectionDrills.length + 1}`,
          prompt,
          criteria: listItems.slice(0, 6),
          solution: codeBlock || listItems.join('; '),
          say: paragraphs[1] || prompt,
        }],
      });
    }
  }
  if (sectionDrills.length > 0) {
    const docTitle = stripHtmlTags(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || '') || fallbackId;
    const lang = inferLessonLanguage({ title: docTitle, slides: sectionDrills });
    return {
      format: 'studyhub-lesson/1',
      template: 'workshop',
      language: lang,
      id: fallbackId,
      title: docTitle,
      slides: sectionDrills,
    };
  }

  return null;
}

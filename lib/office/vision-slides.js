import { readZip } from './zip.js';
import { parseXml, elements, element, attr, canonicalTag, isRelationshipType } from './xml.js';
import { extractPptx, resolveTarget } from './pptx.js';
import { ownPageLines } from './slide-text.js';
import { loneBackgrounds, normalizePages, normalizeVisuals } from '../contexts/materials/unread-visuals.js';
import { detectRasterImageMime, MAX_LOCAL_IMAGE_BYTES } from '../study-image-policy.js';
import { parseJson } from '../generation.js';

/* Minimal viable visual-slide channel for image/formula-heavy PPTX decks (#2080):
   1. Detect low-text / visually dominated slides using own-text length, omitted visual kinds, and visual bounding-box area ratio.
   2. Extract embedded raster images directly from the retained .pptx package (or call an optional host/external `renderSlide` hook; never implements a new slide renderer).
   3. Ask a vision-capable model (only the learner's configured model route) for structured slide understanding + LaTeX formulas + grounded candidate knowledge points.
   4. Merge grounded visual evidence blocks into slide sources so existing section coverage (`sectionsOf` / `coveragePlan` / `coverageOf`) and verbatim citation checks work unchanged.
   5. When the active model does not support image input (or a slide cannot be rasterized), emit an explicit, actionable warning — never silently drop pages. */

export const VISUAL_SLIDE_THRESHOLDS = Object.freeze({
  /** Below this many non-whitespace own characters, any slide carrying visuals is a visual candidate. */
  minOwnChars: 80,
  /** Below this many own characters, a slide whose visuals cover >= `minVisualAreaRatio` of the slide is a visual candidate. */
  sparseOwnChars: 200,
  /** Minimum fraction of slide area covered by visual shapes to classify a sparse slide (80..199 own chars) as visually dominated. */
  minVisualAreaRatio: 0.35,
  /** Cap extracted images per slide to keep token usage bounded. */
  maxImagesPerSlide: 4,
  /** Maximum visual slides processed in one enrichment pass. */
  maxSlidesPerRun: 80,
  /** Per-image byte limit (matches local study image policy). */
  maxImageBytes: MAX_LOCAL_IMAGE_BYTES,
});

const DEFAULT_SLIDE_CX = 9144000;
const DEFAULT_SLIDE_CY = 6858000;
const VISUAL_MARKER_ZH = '[视觉识图依据';
const VISUAL_MARKER_EN = '[Visual slide evidence';

const isEn = language => /^en/i.test(String(language ?? '').trim());
const say = (language, zh, en) => (isEn(language) ? en : zh);
const cleanText = value => String(value ?? '').replace(/\r\n?/g, '\n').trim();
const clip = (value, max) => {
  const text = cleanText(value).replace(/\s+/g, ' ');
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

/** Count non-whitespace characters that belong to the slide itself (excluding heading, page numbers, notes label, figure placeholders). */
export function ownTextChars(text) {
  if (typeof text !== 'string' || !text.trim()) return 0;
  return ownPageLines(text).join('').replace(/\s+/g, '').length;
}

/** Whether a slide source already contains merged visual-slide evidence. */
export function hasVisualEvidence(sourceOrText) {
  if (sourceOrText && typeof sourceOrText === 'object') {
    if (sourceOrText.document?.visualExtracted === true) return true;
    return hasVisualEvidence(sourceOrText.text);
  }
  const text = String(sourceOrText ?? '');
  return text.includes(VISUAL_MARKER_ZH) || text.includes(VISUAL_MARKER_EN);
}

/** Format page numbers concisely for learner-facing warnings (e.g. "2、3、5–8"). */
export function formatPageRanges(pages, language = 'zh') {
  const list = normalizePages(pages);
  if (!list.length) return '';
  const ranges = [];
  let start = list[0], end = list[0];
  for (let i = 1; i < list.length; i++) {
    if (list[i] === end + 1) { end = list[i]; continue; }
    ranges.push(start === end ? `${start}` : `${start}–${end}`);
    start = end = list[i];
  }
  ranges.push(start === end ? `${start}` : `${start}–${end}`);
  return ranges.join(isEn(language) ? ', ' : '、');
}

/**
 * Evaluate whether one slide is a low-text / visually dominated candidate.
 * Pure and boundary-deterministic: a slide without visuals (blank/cover/divider) is never flagged.
 */
export function classifyVisualSlide(slide, thresholds = VISUAL_SLIDE_THRESHOLDS) {
  const cfg = { ...VISUAL_SLIDE_THRESHOLDS, ...(thresholds || {}) };
  const page = Number(slide?.page ?? slide?.number);
  const ownChars = Number.isFinite(slide?.ownChars) ? Math.max(0, Math.floor(slide.ownChars)) : ownTextChars(slide?.text);
  const visualAreaRatio = Number.isFinite(slide?.visualAreaRatio) ? Math.max(0, Math.min(1, Number(slide.visualAreaRatio))) : 0;
  const omittedVisuals = normalizeVisuals(slide?.omittedVisuals || []);
  const hasVisuals = omittedVisuals.length > 0 || slide?.hasImages === true || visualAreaRatio > 0 || (Array.isArray(slide?.images) && slide.images.length > 0);
  const alreadyExtracted = slide?.visualExtracted === true || hasVisualEvidence(slide?.text);

  if (alreadyExtracted) {
    return { page, isCandidate: false, reason: 'already-extracted', ownChars, visualAreaRatio, omittedVisuals };
  }
  if (!hasVisuals) {
    return { page, isCandidate: false, reason: 'no-visuals', ownChars, visualAreaRatio, omittedVisuals };
  }
  if (ownChars === 0) {
    return { page, isCandidate: true, reason: 'image-only', ownChars, visualAreaRatio, omittedVisuals };
  }
  if (ownChars < cfg.minOwnChars) {
    return { page, isCandidate: true, reason: 'low-text', ownChars, visualAreaRatio, omittedVisuals };
  }
  if (ownChars < cfg.sparseOwnChars && visualAreaRatio >= cfg.minVisualAreaRatio) {
    return { page, isCandidate: true, reason: 'visual-dominant', ownChars, visualAreaRatio, omittedVisuals };
  }
  return { page, isCandidate: false, reason: 'sufficient-text', ownChars, visualAreaRatio, omittedVisuals };
}

/**
 * Detect visual-slide candidates across a list of slide descriptors (either from `inspectPptxVisualSlides` or from stored `sources` + `skippedPages`).
 */
export function detectVisualSlides(slides, thresholds = VISUAL_SLIDE_THRESHOLDS) {
  const list = Array.isArray(slides) ? slides : [];
  const classified = list
    .map(slide => ({ ...slide, ...classifyVisualSlide(slide, thresholds) }))
    .filter(item => Number.isInteger(item.page) && item.page >= 1)
    .sort((a, b) => a.page - b.page);
  const candidates = classified.filter(item => item.isCandidate);
  return {
    slides: classified,
    candidates,
    candidatePages: candidates.map(item => item.page),
  };
}

/* ---------- PPTX ZIP visual inspection & embedded raster extraction (zero new renderer) ---------- */

function relationships(zip, part) {
  const directory = part.slice(0, part.lastIndexOf('/') + 1);
  const rels = `${directory}_rels/${part.slice(part.lastIndexOf('/') + 1)}.rels`;
  const map = new Map();
  if (!zip.has(rels)) return map;
  for (const rel of elements(parseXml(zip.text(rels)), 'Relationship')) {
    if (attr(rel, 'TargetMode') !== 'External') {
      map.set(attr(rel, 'Id'), { type: attr(rel, 'Type'), target: resolveTarget(directory, attr(rel, 'Target') || '') });
    }
  }
  return map;
}

function slideCanvasArea(presentationRoot) {
  const sz = element(presentationRoot, 'p:sldSz');
  const cx = Number(attr(sz, 'cx')) || DEFAULT_SLIDE_CX;
  const cy = Number(attr(sz, 'cy')) || DEFAULT_SLIDE_CY;
  return cx > 0 && cy > 0 ? cx * cy : DEFAULT_SLIDE_CX * DEFAULT_SLIDE_CY;
}

function boxAreaOf(node) {
  const spPr = element(node, 'p:spPr') || element(node, 'p:grpSpPr');
  const xfrm = element(spPr, 'a:xfrm') || element(node, 'p:xfrm') || element(node, 'a:xfrm');
  const ext = element(xfrm, 'a:ext');
  const cx = Number(attr(ext, 'cx')) || 0;
  const cy = Number(attr(ext, 'cy')) || 0;
  return cx > 0 && cy > 0 ? cx * cy : 0;
}

function blipRelIds(node) {
  const ids = [];
  if (!node || typeof node !== 'object') return ids;
  const tag = canonicalTag(node);
  if (tag === 'a:blip') {
    const id = attr(node, 'r:embed') ?? attr(node, 'r:link');
    if (id) ids.push(id);
  }
  if (node.local === 'imagedata') {
    const id = attr(node, 'r:id') ?? attr(node, 'o:relid');
    if (id) ids.push(id);
  }
  for (const child of elements(node)) ids.push(...blipRelIds(child));
  return ids;
}

function collectVisualGeometry(container, out) {
  for (const child of elements(container)) {
    const tag = canonicalTag(child);
    if (tag === 'p:pic') {
      const area = boxAreaOf(child);
      out.area += area;
      for (const relId of blipRelIds(element(child, 'p:blipFill') || child)) out.refs.push({ relId, area });
    } else if (tag === 'p:sp') {
      const fill = element(element(child, 'p:spPr'), 'a:blipFill');
      if (fill) {
        const area = boxAreaOf(child);
        out.area += area;
        for (const relId of blipRelIds(fill)) out.refs.push({ relId, area });
      }
    } else if (tag === 'p:graphicFrame') {
      const data = element(element(child, 'a:graphic'), 'a:graphicData');
      const tbl = element(data, 'a:tbl');
      if (!tbl && data) {
        const area = boxAreaOf(child);
        out.area += area;
        for (const relId of blipRelIds(child)) out.refs.push({ relId, area });
      } else if (tbl) {
        for (const relId of blipRelIds(tbl)) out.refs.push({ relId, area: boxAreaOf(child) });
      }
    } else if (tag === 'p:grpSp') {
      const fill = element(element(child, 'p:grpSpPr'), 'a:blipFill');
      if (fill) {
        const area = boxAreaOf(child);
        out.area += area;
        for (const relId of blipRelIds(fill)) out.refs.push({ relId, area });
      }
      collectVisualGeometry(child, out);
    } else if (tag === 'mc:AlternateContent') {
      // Check both Choice and Fallback so OLE/MathType or newer graphic elements with raster Fallback images are extracted.
      const choice = element(child, 'mc:Choice');
      const fallback = element(child, 'mc:Fallback');
      const beforeRefs = out.refs.length, beforeArea = out.area;
      if (choice) collectVisualGeometry(choice, out);
      if (fallback) {
        const fb = { area: 0, refs: [] };
        collectVisualGeometry(fallback, fb);
        if (out.refs.length === beforeRefs && fb.refs.length) out.refs.push(...fb.refs);
        if (out.area === beforeArea && fb.area > 0) out.area += fb.area;
      }
    }
  }
  return out;
}

function backgroundRel(cSld, slideRels, part) {
  const fill = element(element(element(cSld, 'p:bg'), 'p:bgPr'), 'a:blipFill');
  if (!fill) return null;
  const blip = element(fill, 'a:blip');
  const relId = attr(blip, 'r:embed') ?? attr(blip, 'r:link');
  if (!relId) return null;
  return { relId, target: slideRels.get(relId)?.target ?? `${part}#${relId}` };
}

function readRasterImages(zip, slideRels, refs, { maxImagesPerSlide, maxImageBytes }) {
  const byTarget = new Map();
  for (const ref of refs) {
    const target = slideRels.get(ref.relId)?.target;
    if (!target || !zip.has(target)) continue;
    const prev = byTarget.get(target);
    if (!prev || ref.area > prev.area) byTarget.set(target, { target, area: ref.area });
  }
  const images = [];
  for (const { target, area } of byTarget.values()) {
    const bytes = zip.read(target);
    if (!bytes || !bytes.length || bytes.length > maxImageBytes) continue;
    const mimeType = detectRasterImageMime(bytes);
    if (!mimeType) continue;
    const name = target.split('/').pop() || 'slide-image';
    images.push({ name, target, mimeType, bytes, area });
  }
  images.sort((a, b) => b.area - a.area || b.bytes.length - a.bytes.length || a.target.localeCompare(b.target));
  return images.slice(0, maxImagesPerSlide);
}

/**
 * Inspect a .pptx Buffer using the existing ZIP/XML readers: returns per-slide text, ownChars,
 * omittedVisuals, visualAreaRatio, and extracted embedded raster images (in presentation order).
 */
export function inspectPptxVisualSlides(bytes, thresholds = VISUAL_SLIDE_THRESHOLDS, pages = null) {
  const cfg = { ...VISUAL_SLIDE_THRESHOLDS, ...(thresholds || {}) };
  const zip = readZip(bytes);
  const extracted = extractPptx(zip);
  const presentationRoot = parseXml(zip.text('ppt/presentation.xml'));
  const canvasArea = slideCanvasArea(presentationRoot);
  const list = element(presentationRoot, 'p:sldIdLst');
  const slideEntries = elements(list, 'p:sldId');
  const presRels = relationships(zip, 'ppt/presentation.xml');

  const raw = slideEntries.map((entry, index) => {
    const rel = presRels.get(attr(entry, 'r:id'));
    const part = rel && isRelationshipType(rel.type, 'slide') ? rel.target : null;
    const cSld = part && zip.has(part) ? element(parseXml(zip.text(part)), 'p:cSld') : null;
    const slideRels = part ? relationships(zip, part) : new Map();
    const geom = cSld ? collectVisualGeometry(element(cSld, 'p:spTree'), { area: 0, refs: [] }) : { area: 0, refs: [] };
    const bg = cSld ? backgroundRel(cSld, slideRels, part) : null;
    return { index, part, slideRels, geom, bg };
  });

  const lone = loneBackgrounds(raw.map(item => item.bg?.target ?? null));
  return extracted.flatMap((slide, index) => {
    if (pages && !pages.has(slide.number)) return [];
    const info = raw[index];
    const refs = [...(info?.geom.refs || [])];
    let area = info?.geom.area || 0;
    if (lone[index] && info?.bg) {
      area += canvasArea;
      refs.push({ relId: info.bg.relId, area: canvasArea });
    }
    const visualAreaRatio = canvasArea > 0 ? Math.min(1, Math.round((area / canvasArea) * 1000) / 1000) : 0;
    const images = info ? readRasterImages(zip, info.slideRels, refs, cfg) : [];
    const ownChars = ownTextChars(slide.text);
    return [{
      page: slide.number,
      text: slide.text,
      ownChars,
      omittedVisuals: slide.omittedVisuals || [],
      hasImages: Boolean(slide.omittedVisuals?.length || images.length),
      visualAreaRatio,
      images,
    }];
  });
}

/* ---------- Vision prompt, strict LaTeX/JSON parser & evidence formatting ---------- */

export function visionSlidePrompt(slide, { language = 'zh', deckTitle = '' } = {}) {
  const en = isEn(language);
  const system = en
    ? 'You extract verifiable study evidence from lecture slide images. Report ONLY concepts, formulas, diagrams, numbers, and conclusions visibly shown in the supplied slide image(s) and existing slide text. Convert every mathematical, physical, or chemical formula in the image into valid renderable LaTeX wrapped in $...$ (inline) or $$...$$ (display). Never invent content not visible on the slide. If the image is blank, purely decorative, or illegible, set "unreadable": true and leave candidatePoints empty. Return JSON only.'
    : '你负责从课件幻灯片图片中忠实提取可核验的学习依据。只能提取图片和该页已有文字中明确可见的概念、公式、图表读数与结论，严禁凭空编造图上没有的内容。图片中的所有数学、物理、化学公式都必须转为可渲染的 LaTeX（行内用 $...$，独立公式用 $$...$$）。若图片为空白、纯装饰或完全看不清，请返回 "unreadable": true 且 candidatePoints 为空数组。仅返回 JSON。';
  const shape = {
    unreadable: false,
    summary: en ? 'One-sentence topic summary visibly supported by the slide' : '一句话概括本页图面所讲的核心主题',
    formulas: [en ? '$\\text{visible formula in LaTeX}$' : '$X(j\\omega) = \\int_{-\\infty}^{\\infty} x(t)e^{-j\\omega t}\\,dt$'],
    keyFindings: [en ? 'Concrete rule, relation, or diagram takeaway visible on the slide' : '图面明确给出的关键结论、条件或图表读数'],
    candidatePoints: [
      {
        objective: en ? 'One testable knowledge point from this slide' : '本页可考的一个核心知识点',
        evidence: en ? 'Faithful transcription of the visible statement or LaTeX formula supporting this point' : '忠实转写自图面的原话、图表关系或 LaTeX 公式依据',
      },
    ],
  };
  const prompt = [
    en ? `Slide ${slide.page}${deckTitle ? ` of "${deckTitle}"` : ''}.` : `课件${deckTitle ? `《${deckTitle}》` : ''}第 ${slide.page} 页。`,
    slide.text?.trim() ? (en ? `Existing extracted text on this slide:\n${slide.text.trim()}` : `该页已提取的文本：\n${slide.text.trim()}`) : (en ? 'Existing extracted text: (none — image/formula-only slide).' : '该页已提取的文本：（无，纯图片/公式页）。'),
    en ? `Inspect the attached slide image(s) and return JSON matching this schema:\n${JSON.stringify(shape)}` : `请查看附带的本页图片，按如下 JSON 结构输出：\n${JSON.stringify(shape)}`,
  ].join('\n\n');
  return { system, prompt };
}

const HAS_MATH_DELIMITERS = /(?:^\$\$[\s\S]+\$\$$|^\$[^$\n]+\$$|^\\\([\s\S]+\\\)$|^\\\[[\s\S]+\\\]$)/;
const LOOKS_LIKE_LATEX = /\\[a-zA-Z]+|[_^]\{|[=<>≤≥≈∑∫∏]/;

/** Ensure a formula entry carries renderable LaTeX delimiters (`$...$` / `$$...$$`). */
export function normalizeLatexFormula(raw) {
  const text = cleanText(raw);
  if (!text) return '';
  if (HAS_MATH_DELIMITERS.test(text) || /\$[^$\n]+\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\]/.test(text)) return text;
  return LOOKS_LIKE_LATEX.test(text) ? `$${text}$` : text;
}

/** Parse and validate one vision-model reply for a visual slide. Never invents fields. */
export function parseVisionSlideReply(raw, slide = {}) {
  const parsed = typeof raw === 'string' ? parseJson(raw) : raw;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Vision slide reply is not a JSON object');
  }
  if (parsed.unreadable === true) {
    return { page: slide.page, unreadable: true, summary: '', formulas: [], keyFindings: [], candidatePoints: [] };
  }
  const summary = clip(parsed.summary || '', 240);
  const formulas = [...new Set((Array.isArray(parsed.formulas) ? parsed.formulas : [])
    .map(normalizeLatexFormula).filter(Boolean))].slice(0, 12);
  const keyFindings = [...new Set((Array.isArray(parsed.keyFindings) ? parsed.keyFindings : [])
    .map(item => clip(item, 320)).filter(Boolean))].slice(0, 12);
  const candidatePoints = [];
  const seen = new Set();
  for (const item of Array.isArray(parsed.candidatePoints) ? parsed.candidatePoints : []) {
    if (!item || typeof item !== 'object') continue;
    const objective = clip(item.objective || '', 180);
    const evidence = clip(item.evidence || '', 400);
    if (!objective || !evidence) continue;
    const key = `${objective}\0${evidence}`;
    if (seen.has(key)) continue;
    seen.add(key);
    candidatePoints.push({ page: slide.page, objective, evidence });
    if (candidatePoints.length >= 6) break;
  }
  const hasContent = Boolean(summary || formulas.length || keyFindings.length || candidatePoints.length);
  return {
    page: slide.page,
    unreadable: !hasContent,
    summary,
    formulas,
    keyFindings,
    candidatePoints,
  };
}

/** Format structured visual understanding into a verbatim-quotable slide evidence block. */
export function formatVisualSlideEvidence(slide, extracted, { language = 'zh' } = {}) {
  const en = isEn(language);
  const page = slide.page;
  const lines = [en ? `${VISUAL_MARKER_EN} · p.${page}]` : `${VISUAL_MARKER_ZH} · 第 ${page} 页]`];
  if (extracted.summary) lines.push(en ? `Topic: ${extracted.summary}` : `主题：${extracted.summary}`);
  if (extracted.formulas.length) {
    lines.push(en ? 'Formulas:' : '公式：');
    for (const formula of extracted.formulas) lines.push(`- ${formula}`);
  }
  if (extracted.keyFindings.length) {
    lines.push(en ? 'Key conclusions:' : '关键结论：');
    for (const finding of extracted.keyFindings) lines.push(`- ${finding}`);
  }
  if (extracted.candidatePoints.length) {
    lines.push(en ? 'Grounded points:' : '考点依据：');
    for (const point of extracted.candidatePoints) lines.push(`- ${point.objective}：${point.evidence}`);
  }
  const block = lines.join('\n');
  const existing = cleanText(slide.text || '');
  if (existing) return `${existing}\n\n${block}`;
  const heading = `## 第 ${page} 页${extracted.summary ? ` · ${clip(extracted.summary, 60)}` : ''}`;
  return `${heading}\n\n${block}`;
}

/** Explicit, learner-facing degradation message when visual slides cannot be read by vision. */
export function visionDegradationMessage({ reason, pages = [], language = 'zh', limit } = {}) {
  const list = normalizePages(pages);
  const range = formatPageRanges(list, language);
  const count = list.length;
  if (reason === 'model-no-vision') {
    return say(
      language,
      `这 ${count} 页课件以图片/公式为主（第 ${range} 页），当前模型不支持看图，已跳过视觉识别；请切换支持视觉的模型，或将 PPT 导出为 PDF 后再导入。`,
      `These ${count} slide(s) (slides ${range}) are image/formula-heavy, and the current model does not support image input; switch to a vision-capable model or export the presentation to PDF and re-import.`,
    );
  }
  if (reason === 'original-unavailable') {
    return say(
      language,
      `检测到 ${count} 页低文本视觉课件（第 ${range} 页），但原 PPTX 文件不可用，无法读取图片；请补全原文件或导出为 PDF 后再导入。`,
      `${count} low-text visual slide(s) (slides ${range}) were detected, but the original PPTX file is unavailable; re-attach the original file or export to PDF and re-import.`,
    );
  }
  if (reason === 'slide-limit') {
    return say(
      language,
      `每份课件一次最多识别 ${limit} 页，第 ${range} 页本次未做视觉识别。可将原课件拆成较小的文件后重新导入。`,
      `Vision processing is limited to ${limit} slides per document per run. Slides ${range} were skipped. Split the presentation into smaller files and re-import them.`,
    );
  }
  if (reason === 'revision-changed') {
    return say(
      language,
      `课件在识图期间已更新，第 ${range} 页的识图结果未写入。可以从最新版本重新出题。`,
      `The presentation changed during vision processing. The results for slides ${range} were not saved. You can generate again from the latest revision.`,
    );
  }
  if (reason === 'unrenderable') {
    return say(
      language,
      `第 ${range} 页包含矢量图形或无预览图的嵌入对象，无法直接提取图片；建议将 PPT 导出为 PDF 后再导入。`,
      `Slides ${range} contain vector graphics or embedded objects without raster previews and could not be extracted directly; export the presentation to PDF and re-import.`,
    );
  }
  return say(
    language,
    `第 ${range} 页视觉识图未成功，已保留原有文字内容。`,
    `Visual slide extraction did not succeed for slides ${range}; existing text content was kept.`,
  );
}

/**
 * Merge vision-extracted slide results into an ordered array of page-located sources,
 * keeping existing source ids/metadata intact and adding previously skipped slides in page order.
 */
export function mergeVisualSlideSources({ sources = [], skippedPages = [], results = [], documentMeta = {}, language = 'zh' } = {}) {
  const byPage = new Map();
  for (const source of Array.isArray(sources) ? sources : []) {
    const page = source?.document?.page;
    if (Number.isInteger(page)) byPage.set(page, source);
  }
  const totalPages = Number(documentMeta.totalPages)
    || Math.max(0, ...[...byPage.keys(), ...normalizePages(skippedPages), ...results.map(item => Number(item.page) || 0)]);
  const label = documentMeta.title || String(documentMeta.filename || '').replace(/^.*[\\/]/, '') || 'presentation.pptx';
  const idPrefix = documentMeta.documentId ? `${documentMeta.documentId}-vision` : 'vision-slide';

  const appliedSlides = [];
  const mergedMap = new Map(byPage);
  const extractedPages = [];
  const candidates = [];

  for (const result of Array.isArray(results) ? results : []) {
    if (!result || result.unreadable || !Number.isInteger(result.page)) continue;
    const existing = byPage.get(result.page);
    const mergedText = formatVisualSlideEvidence({ page: result.page, text: existing?.text || '' }, result, { language });
    const sourceId = existing?.id || `${idPrefix}-p${result.page}`;
    const mergedSource = existing
      ? {
          ...existing,
          text: mergedText,
          document: { ...existing.document, hasImages: true, visualExtracted: true },
        }
      : {
          id: sourceId,
          title: `${label} · p.${result.page}`,
          text: mergedText,
          ...(documentMeta.courses?.length ? { courses: [...documentMeta.courses] } : {}),
          document: {
            page: result.page,
            totalPages,
            ...(documentMeta.documentId ? { materialId: documentMeta.documentId } : {}),
            ...(documentMeta.revision ? { materialRevision: documentMeta.revision } : {}),
            format: documentMeta.format || 'pptx',
            ...(documentMeta.filename ? { filename: documentMeta.filename } : {}),
            hasImages: true,
            visualExtracted: true,
            ...(result.omittedVisuals?.length ? { omittedVisuals: result.omittedVisuals } : {}),
          },
        };
    mergedMap.set(result.page, mergedSource);
    extractedPages.push(result.page);
    appliedSlides.push({
      page: result.page,
      title: mergedSource.title,
      text: mergedText,
      visualExtracted: true,
      ...(mergedSource.document?.omittedVisuals?.length ? { omittedVisuals: mergedSource.document.omittedVisuals } : {}),
    });
    for (const point of result.candidatePoints || []) {
      candidates.push({ ...point, sourceId });
    }
  }

  const extractedSet = new Set(extractedPages);
  const remainingSkipped = normalizePages(skippedPages).filter(page => !extractedSet.has(page));
  const nonPaged = (Array.isArray(sources) ? sources : []).filter(source => !Number.isInteger(source?.document?.page));
  const paged = [...mergedMap.entries()].sort((a, b) => a[0] - b[0]).map(([, source]) => source);

  return {
    sources: [...paged, ...nonPaged],
    appliedSlides,
    extractedPages: normalizePages(extractedPages),
    skippedPages: remainingSkipped,
    candidates,
  };
}

/**
 * End-to-end minimal visual-slide enrichment pass for one PPTX document:
 *   detect candidates -> gate model vision capability -> extract/render slide images -> call vision model -> merge into sources.
 * Never silently skips pages when vision is unsupported or extraction fails.
 */
export async function enrichVisualSlides({
  pptxBytes = null,
  sources = [],
  skippedPages = [],
  pages = null,
  documentMeta = {},
  supportsImages,
  askVision,
  renderSlide,
  language = 'zh',
  signal,
  thresholds = VISUAL_SLIDE_THRESHOLDS,
} = {}) {
  const cfg = { ...VISUAL_SLIDE_THRESHOLDS, ...(thresholds || {}) };
  const sourceByPage = new Map();
  for (const source of Array.isArray(sources) ? sources : []) {
    if (Number.isInteger(source?.document?.page)) sourceByPage.set(source.document.page, source);
  }

  // Step 1: Build per-slide descriptors (using retained PPTX geometry when available, else stored sources + skippedPages).
  signal?.throwIfAborted?.();
  let inspectedSlides;
  if (pptxBytes && pptxBytes.length) {
    inspectedSlides = inspectPptxVisualSlides(pptxBytes, cfg, pages).map(slide => {
      const existing = sourceByPage.get(slide.page);
      return {
        ...slide,
        text: existing?.text ?? slide.text,
        ownChars: ownTextChars(existing?.text ?? slide.text),
        visualExtracted: existing?.document?.visualExtracted === true || hasVisualEvidence(existing?.text),
      };
    });
  } else {
    const pageSet = new Set([...sourceByPage.keys(), ...normalizePages(skippedPages)]);
    inspectedSlides = [...pageSet].filter(page => !pages || pages.has(page)).sort((a, b) => a - b).map(page => {
      const existing = sourceByPage.get(page);
      const isSkipped = !existing;
      return {
        page,
        text: existing?.text || '',
        ownChars: ownTextChars(existing?.text || ''),
        omittedVisuals: existing?.document?.omittedVisuals || (isSkipped ? ['image'] : []),
        hasImages: isSkipped || existing?.document?.hasImages === true || Boolean(existing?.document?.omittedVisuals?.length),
        visualAreaRatio: isSkipped ? 1 : 0,
        visualExtracted: existing?.document?.visualExtracted === true || hasVisualEvidence(existing?.text),
        images: [],
      };
    });
  }

  const detected = detectVisualSlides(inspectedSlides, cfg);
  const { candidatePages: detectedPages } = detected;

  if (!detectedPages.length) {
    return {
      sources: [...sources],
      appliedSlides: [],
      candidates: [],
      skippedPages: normalizePages(skippedPages),
      report: {
        status: 'none',
        detectedPages: [],
        extractedPages: [],
        unreadablePages: [],
        unrenderablePages: [],
        failedPages: [],
        degraded: false,
        reason: null,
        warnings: [],
      },
    };
  }

  // Step 2: Explicit vision capability gate — never silently skip when the model cannot confirm image input support.
  const visionSupported = typeof supportsImages === 'function' ? await supportsImages() : supportsImages;
  if (visionSupported !== true || typeof askVision !== 'function') {
    const warning = visionDegradationMessage({ reason: 'model-no-vision', pages: detectedPages, language });
    return {
      sources: [...sources],
      appliedSlides: [],
      candidates: [],
      skippedPages: normalizePages(skippedPages),
      report: {
        status: 'degraded',
        detectedPages,
        extractedPages: [],
        unreadablePages: [],
        unrenderablePages: [],
        failedPages: [],
        degraded: true,
        reason: 'model-no-vision',
        warnings: [warning],
      },
    };
  }

  if (!pptxBytes && typeof renderSlide !== 'function') {
    const warning = visionDegradationMessage({ reason: 'original-unavailable', pages: detectedPages, language });
    return {
      sources: [...sources],
      appliedSlides: [],
      candidates: [],
      skippedPages: normalizePages(skippedPages),
      report: {
        status: 'degraded',
        detectedPages,
        extractedPages: [],
        unreadablePages: [],
        unrenderablePages: detectedPages,
        failedPages: [],
        degraded: true,
        reason: 'original-unavailable',
        warnings: [warning],
      },
    };
  }

  // Step 3: Resolve slide images (optional external renderSlide hook first, else PPTX embedded raster images) and call vision model.
  const candidates = detected.candidates.slice(0, cfg.maxSlidesPerRun);
  const limitedPages = detectedPages.slice(cfg.maxSlidesPerRun);
  const results = [];
  const unreadablePages = [];
  const unrenderablePages = [];
  const failedPages = [];

  for (const slide of candidates) {
    signal?.throwIfAborted?.();
    let slideImages = [];
    if (typeof renderSlide === 'function') {
      const rendered = await renderSlide(slide.page, { slide, pptxBytes, signal });
      const list = Array.isArray(rendered) ? rendered : rendered ? [rendered] : [];
      slideImages = list.filter(img => img && img.bytes?.length && img.mimeType).slice(0, cfg.maxImagesPerSlide);
    }
    if (!slideImages.length && Array.isArray(slide.images) && slide.images.length) {
      slideImages = slide.images;
    }
    if (!slideImages.length) {
      unrenderablePages.push(slide.page);
      continue;
    }
    const { system, prompt } = visionSlidePrompt(slide, { language, deckTitle: documentMeta.title || '' });
    try {
      const raw = await askVision(system, prompt, {
        images: slideImages.map(img => ({ bytes: img.bytes, mimeType: img.mimeType, name: img.name || `slide-${slide.page}.png` })),
        page: slide.page,
        stage: `Vision reading slide ${slide.page}`,
        kind: 'plan',
        signal,
      });
      const parsed = parseVisionSlideReply(raw, slide);
      if (parsed.unreadable) unreadablePages.push(slide.page);
      else results.push({ ...parsed, omittedVisuals: slide.omittedVisuals });
    } catch (error) {
      if (signal?.aborted) throw error;
      failedPages.push(slide.page);
    }
  }

  // Step 4: Merge extracted visual evidence into slide sources and build an honest report.
  const merged = mergeVisualSlideSources({ sources, skippedPages, results, documentMeta, language });
  const warnings = [];
  if (unrenderablePages.length) warnings.push(visionDegradationMessage({ reason: 'unrenderable', pages: unrenderablePages, language }));
  if (failedPages.length) warnings.push(visionDegradationMessage({ reason: 'vision-failed', pages: failedPages, language }));
  if (limitedPages.length) warnings.push(visionDegradationMessage({ reason: 'slide-limit', pages: limitedPages, language, limit: cfg.maxSlidesPerRun }));

  const hasExtracted = merged.extractedPages.length > 0;
  const hasProblems = warnings.length > 0;
  const status = hasExtracted ? (hasProblems ? 'partial' : 'enriched') : (hasProblems ? 'degraded' : 'none');
  const reason = unrenderablePages.length ? 'unrenderable' : failedPages.length ? 'vision-failed' : limitedPages.length ? 'slide-limit' : null;

  return {
    ...merged,
    report: {
      status,
      detectedPages,
      extractedPages: merged.extractedPages,
      unreadablePages: normalizePages(unreadablePages),
      unrenderablePages: normalizePages(unrenderablePages),
      failedPages: normalizePages(failedPages),
      ...(limitedPages.length ? { limitedPages } : {}),
      degraded: !hasExtracted && hasProblems,
      reason,
      warnings,
    },
  };
}

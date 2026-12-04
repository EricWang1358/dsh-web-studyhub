import { ui, uiFormat, uiIsEnglish } from './i18n.js';

/* Single source of learner-facing copy for PPTX visual-slide degradation, partial extraction,
   enrichment summaries, log events, and pre-generation checks (#2080). Keeps zero heavy imports
   so the client UI bundle stays lean. */

const VISUAL_MARKER_ZH = '[视觉识图依据';
const VISUAL_MARKER_EN = '[Visual slide evidence';

function normalizePages(pages) {
  if (!Array.isArray(pages)) return [];
  const valid = pages.map(Number).filter((page) => Number.isInteger(page) && page >= 1);
  return [...new Set(valid)].sort((a, b) => a - b);
}

/** Format page numbers concisely for learner-facing notices (e.g. "2–3、5" or "2–3, 5"). */
export function formatVisionPages(pages) {
  const list = normalizePages(pages);
  if (!list.length) return '';
  const ranges = [];
  let start = list[0];
  let end = list[0];
  for (let i = 1; i < list.length; i += 1) {
    if (list[i] === end + 1) {
      end = list[i];
      continue;
    }
    ranges.push(start === end ? `${start}` : `${start}–${end}`);
    start = end = list[i];
  }
  ranges.push(start === end ? `${start}` : `${start}–${end}`);
  return ranges.join(uiIsEnglish() ? ', ' : '、');
}

/**
 * Learner-facing warning sentence for a degraded/partial visual-slide report (TaskConsole, Draft).
 * Returns '' for clean runs (no vision report, status === 'none', or status === 'enriched' without warnings).
 */
export function visionBannerCopy(vision) {
  if (!vision || typeof vision !== 'object') return '';
  const hasWarnings = Array.isArray(vision.warnings) && vision.warnings.some((item) => typeof item === 'string' && item.trim());
  const needsNotice = vision.degraded === true || vision.status === 'degraded' || vision.status === 'partial' || hasWarnings;
  if (!needsNotice) return '';

  const detected = normalizePages(vision.detectedPages);
  const extracted = normalizePages(vision.extractedPages);
  const unrenderable = normalizePages(vision.unrenderablePages);
  const failed = normalizePages(vision.failedPages);
  const limited = normalizePages(vision.limitedPages);
  const unreadable = normalizePages(vision.unreadablePages);

  if (vision.reason === 'model-no-vision') {
    return detected.length > 0
      ? uiFormat('这 {0} 页课件以图片/公式为主（第 {1} 页），当前模型不支持看图，已跳过视觉识别；请切换支持视觉的模型，或将 PPT 导出为 PDF 后再导入。', [detected.length, formatVisionPages(detected)])
      : ui('检测到以图片/公式为主的课件页，当前模型不支持看图，已跳过视觉识别；请切换支持视觉的模型，或将 PPT 导出为 PDF 后再导入。');
  }
  if (vision.reason === 'original-unavailable') {
    const pages = unrenderable.length ? unrenderable : detected;
    return pages.length > 0
      ? uiFormat('检测到 {0} 页低文本视觉课件（第 {1} 页），但原 PPTX 文件不可用，无法读取图片；请补全原文件或导出为 PDF 后再导入。', [pages.length, formatVisionPages(pages)])
      : ui('检测到低文本视觉课件，但原 PPTX 文件不可用，无法读取图片；请补全原文件或导出为 PDF 后再导入。');
  }
  if (vision.reason === 'revision-changed') {
    return detected.length > 0
      ? uiFormat('课件在识图期间已更新，{0} 页（第 {1} 页）的识图结果未写入。可以从最新版本重新出题。', [detected.length, formatVisionPages(detected)])
      : ui('课件在识图期间已更新，视觉识图结果未写入。可以从最新版本重新出题。');
  }

  const parts = [];
  if (extracted.length > 0 && (unrenderable.length || failed.length || limited.length || unreadable.length)) {
    parts.push(uiFormat('已通过视觉模型识别 {0} 页课件图片（第 {1} 页）。', [extracted.length, formatVisionPages(extracted)]));
  }
  if (unrenderable.length) {
    parts.push(uiFormat('有 {0} 页（第 {1} 页）包含矢量图形或无预览图的嵌入对象，无法直接提取图片；建议将 PPT 导出为 PDF 后再导入。', [unrenderable.length, formatVisionPages(unrenderable)]));
  }
  if (failed.length) {
    parts.push(uiFormat('有 {0} 页（第 {1} 页）视觉识图未成功，已保留原有文字内容。', [failed.length, formatVisionPages(failed)]));
  }
  if (limited.length) {
    parts.push(uiFormat('有 {0} 页（第 {1} 页）超出单次视觉识图页数上限，本次未做视觉识别；可将原课件拆成较小的文件后重新导入。', [limited.length, formatVisionPages(limited)]));
  }
  if (unreadable.length && !unrenderable.length && !failed.length && !limited.length) {
    parts.push(uiFormat('有 {0} 页（第 {1} 页）图面不清晰或无可识别内容，已保留原有文字内容。', [unreadable.length, formatVisionPages(unreadable)]));
  }
  if (parts.length > 0) return parts.join(' ');

  if (hasWarnings) return vision.warnings.filter((item) => typeof item === 'string' && item.trim()).join(' ');
  return ui('部分课件图片未能完成视觉识别，已保留原有文字内容；可切换支持视觉的模型，或将 PPT 导出为 PDF 后再导入。');
}

/** Concise localized summary for an enriched visual-slide run (optional hint inside 生成详情). */
export function visionEnrichedSummary(vision) {
  if (!vision || typeof vision !== 'object' || vision.status !== 'enriched') return '';
  const pages = normalizePages(vision.extractedPages);
  if (!pages.length) return '';
  const candidates = Number.isInteger(vision.candidatesCount) && vision.candidatesCount > 0 ? vision.candidatesCount : 0;
  return candidates > 0
    ? uiFormat('已通过视觉模型识别 {0} 页课件图片（第 {1} 页），补充 {2} 个候选知识点。', [pages.length, formatVisionPages(pages), candidates])
    : uiFormat('已通过视觉模型识别 {0} 页课件图片（第 {1} 页）。', [pages.length, formatVisionPages(pages)]);
}

/** Localized log sentence for vision-* job events. Returns null for unrelated event codes. */
export function visionEventText(event) {
  if (!event || typeof event !== 'object') return null;
  const a = event.args && typeof event.args === 'object' ? event.args : {};
  if (event.code === 'vision-unsupported') {
    const pages = normalizePages(a.pages);
    const detected = Number.isInteger(a.detected) && a.detected > 0 ? a.detected : pages.length;
    if (pages.length > 0) {
      return uiFormat('这 {0} 页课件以图片/公式为主（第 {1} 页），当前模型不支持看图，已跳过视觉识别；请切换支持视觉的模型，或将 PPT 导出为 PDF 后再导入。', [detected, formatVisionPages(pages)]);
    }
    if (detected > 0) {
      return uiFormat('这 {0} 页课件以图片/公式为主，当前模型不支持看图，已跳过视觉识别；请切换支持视觉的模型，或将 PPT 导出为 PDF 后再导入。', [detected]);
    }
    return ui('检测到以图片/公式为主的课件页，当前模型不支持看图，已跳过视觉识别；请切换支持视觉的模型，或将 PPT 导出为 PDF 后再导入。');
  }
  if (event.code === 'vision-partial') {
    const pages = normalizePages(a.pages);
    const detected = Number.isInteger(a.detected) && a.detected > 0 ? a.detected : pages.length;
    const extracted = Number.isInteger(a.extracted) && a.extracted >= 0 ? a.extracted : 0;
    if (extracted > 0 && detected > extracted) {
      return uiFormat('视觉识图部分完成：已识别 {0} / {1} 页课件图片，其余页已保留原有文字内容（建议将 PPT 导出为 PDF 后再导入）。', [extracted, detected]);
    }
    if (pages.length > 0) {
      return uiFormat('有 {0} 页（第 {1} 页）视觉识图未完全成功，已保留原有文字内容（建议将 PPT 导出为 PDF 后再导入）。', [pages.length, formatVisionPages(pages)]);
    }
    if (detected > 0) {
      return uiFormat('检测到 {0} 页视觉课件，但部分未能完成识图，已保留原有文字内容（建议将 PPT 导出为 PDF 后再导入）。', [detected]);
    }
    return ui('部分课件图片未能完成视觉识别，已保留原有文字内容；可切换支持视觉的模型，或将 PPT 导出为 PDF 后再导入。');
  }
  if (event.code === 'vision-enriched') {
    const pages = normalizePages(a.pages);
    const count = Number.isInteger(a.count) && a.count > 0 ? a.count : pages.length;
    const candidates = Number.isInteger(a.candidates) && a.candidates > 0 ? a.candidates : 0;
    if (pages.length > 0 && candidates > 0) {
      return uiFormat('已通过视觉模型识别 {0} 页课件图片（第 {1} 页），补充 {2} 个候选知识点。', [count, formatVisionPages(pages), candidates]);
    }
    if (pages.length > 0) {
      return uiFormat('已通过视觉模型识别 {0} 页课件图片（第 {1} 页）。', [count, formatVisionPages(pages)]);
    }
    if (count > 0) {
      return uiFormat('已通过视觉模型识别 {0} 页课件图片。', [count]);
    }
    return ui('已完成课件图片视觉识别。');
  }
  return null;
}

function isPptxSource(item) {
  const format = String(item?.document?.format || item?.format || '').toLowerCase();
  if (format === 'pptx') return true;
  if (format) return false;
  const filename = String(item?.document?.filename || item?.filename || '');
  return /\.pptx$/i.test(filename);
}

function alreadyVisuallyExtracted(source) {
  if (source?.document?.visualExtracted === true) return true;
  const text = typeof source?.text === 'string' ? source.text : '';
  return text.includes(VISUAL_MARKER_ZH) || text.includes(VISUAL_MARKER_EN);
}

/**
 * Inspect selected PPTX sources (or grouped material items) for unextracted visual slides or skipped image pages.
 * Aligns strictly with backend `scopeOf()` in `lib/contexts/generation/generate/vision-slides.js`:
 * document-level `skippedPages` (stamped onto the first active source by `snapshotSources()`, or supplied via `documents`)
 * are included ONLY when all active sources of that PPTX document are selected AND (`wholeVisualDocumentIds` is omitted
 * or explicitly contains that document's id). Ignores PDF, text-only, non-PPTX, already visually extracted, and unselected sources.
 */
export function selectedVisualPptxInfo(materials, selectedIds, { documents = null, wholeVisualDocumentIds = null } = {}) {
  const selected = new Set(Array.isArray(selectedIds) ? selectedIds : []);
  if (!selected.size || !Array.isArray(materials) || !materials.length) {
    return { hasVisualSlides: false, documentCount: 0, slideCount: 0, visualPages: [], skippedPages: [] };
  }

  const hasWholeFilter = Array.isArray(wholeVisualDocumentIds);
  const wholeSet = hasWholeFilter ? new Set(wholeVisualDocumentIds) : null;
  const wholeAllowedFor = (docId) => !hasWholeFilter || Boolean(docId && wholeSet.has(docId));

  const docKeys = new Set();
  const visualSlideKeys = new Set();
  const skippedSlideKeys = new Set();
  const visualPages = [];
  const skippedPages = [];
  const pptxGroups = new Map();

  for (const item of materials) {
    if (!item || typeof item !== 'object') continue;
    // Grouped material item shape (from groupSourcesByDocument)
    if (Array.isArray(item.sourceIds)) {
      if (!isPptxSource(item)) continue;
      const chosenIds = item.sourceIds.filter((id) => selected.has(id));
      if (!chosenIds.length) continue;
      const docKey = item.documentId || item.key || chosenIds[0];
      const allSelected = chosenIds.length === item.sourceIds.length;
      if (Array.isArray(item.pages) && item.pages.length > 0) {
        for (const page of item.pages) {
          if (!selected.has(page.sourceId)) continue;
          const hasVisual = page.hasImages === true || (Array.isArray(page.omittedVisuals) && page.omittedVisuals.length > 0);
          if (!hasVisual) continue;
          docKeys.add(docKey);
          const slideKey = Number.isInteger(page.page) ? `${docKey}:p:${page.page}` : `${docKey}:s:${page.sourceId}`;
          visualSlideKeys.add(slideKey);
          if (Number.isInteger(page.page)) visualPages.push(page.page);
        }
      } else {
        const imgPages = normalizePages(item.imagePages);
        if (imgPages.length > 0) {
          docKeys.add(docKey);
          for (const page of imgPages) {
            visualSlideKeys.add(`${docKey}:p:${page}`);
            visualPages.push(page);
          }
        } else if (item.hasImages === true || (Array.isArray(item.omittedVisuals) && item.omittedVisuals.length > 0)) {
          docKeys.add(docKey);
          visualSlideKeys.add(`${docKey}:any`);
        }
      }
      if (allSelected && wholeAllowedFor(item.documentId) && Array.isArray(item.skippedPages) && item.skippedPages.length > 0) {
        docKeys.add(docKey);
        for (const page of normalizePages(item.skippedPages)) {
          skippedSlideKeys.add(`${docKey}:p:${page}`);
          skippedPages.push(page);
        }
      }
      continue;
    }

    // Raw source record shape: track every active PPTX source by materialId so document-level skippedPages
    // obey the exact whole-document selection rule even when `data.documents` is absent (real `snapshotSources()`).
    if (item.archived === true || item.historical === true || !isPptxSource(item)) continue;
    const docId = item.document?.materialId || null;
    if (docId) {
      let group = pptxGroups.get(docId);
      if (!group) {
        group = { activeIds: [], selectedCount: 0, stampedSkipped: [] };
        pptxGroups.set(docId, group);
      }
      group.activeIds.push(item.id);
      if (Array.isArray(item.document?.skippedPages) && item.document.skippedPages.length > 0) {
        group.stampedSkipped.push(...item.document.skippedPages);
      }
      if (selected.has(item.id)) group.selectedCount += 1;
    }

    if (!selected.has(item.id)) continue;
    const docKey = docId || item.id;
    const page = Number.isInteger(item.document?.page) ? item.document.page : null;
    const hasVisual = !alreadyVisuallyExtracted(item) && (
      item.document?.hasImages === true
      || (Array.isArray(item.document?.omittedVisuals) && item.document.omittedVisuals.length > 0)
    );
    if (hasVisual) {
      docKeys.add(docKey);
      visualSlideKeys.add(page !== null ? `${docKey}:p:${page}` : `${docKey}:s:${item.id}`);
      if (page !== null) visualPages.push(page);
    }
    // Standalone fixture source without a materialId carrying inline skippedPages
    if (!docId && !hasWholeFilter && Array.isArray(item.document?.skippedPages) && item.document.skippedPages.length > 0) {
      docKeys.add(docKey);
      for (const skipped of normalizePages(item.document.skippedPages)) {
        skippedSlideKeys.add(`${docKey}:p:${skipped}`);
        skippedPages.push(skipped);
      }
    }
  }

  // Document-level skippedPages: included ONLY when all active sources of that PPTX materialId are selected
  // AND the document is allowed by `wholeVisualDocumentIds` (matching backend `scopeOf()`).
  const docVersionById = new Map();
  if (Array.isArray(documents)) {
    for (const doc of documents) {
      if (!doc || typeof doc.id !== 'string') continue;
      const version = Array.isArray(doc.versions) ? doc.versions.find((entry) => entry.revision === doc.currentRevision) : null;
      if (version) docVersionById.set(doc.id, version);
    }
  }
  for (const [docId, group] of pptxGroups.entries()) {
    if (group.selectedCount === 0) continue;
    const version = docVersionById.get(docId);
    const currentIds = Array.isArray(version?.sourceIds) && version.sourceIds.length > 0 ? version.sourceIds : group.activeIds;
    const allActiveSelected = currentIds.length > 0 && currentIds.every((id) => selected.has(id));
    if (!allActiveSelected || !wholeAllowedFor(docId)) continue;
    const skipped = normalizePages([
      ...group.stampedSkipped,
      ...(Array.isArray(version?.skippedPages) ? version.skippedPages : []),
    ]);
    if (!skipped.length) continue;
    docKeys.add(docId);
    for (const page of skipped) {
      skippedSlideKeys.add(`${docId}:p:${page}`);
      skippedPages.push(page);
    }
  }

  const allSlideKeys = new Set([...visualSlideKeys, ...skippedSlideKeys]);
  return {
    hasVisualSlides: allSlideKeys.size > 0,
    documentCount: docKeys.size,
    slideCount: allSlideKeys.size,
    visualPages: normalizePages(visualPages),
    skippedPages: normalizePages(skippedPages),
  };
}

/** Pre-generation warning shown on Generate when visual PPTX slides are selected and the active model cannot take images. */
export function preGenVisionWarning(info) {
  if (!info?.hasVisualSlides) return '';
  const count = Number.isInteger(info.slideCount) && info.slideCount > 0 ? info.slideCount : 0;
  return count > 0
    ? uiFormat('所选 PPTX 含 {0} 页以图片/公式为主的幻灯片，当前模型不支持看图，出题时会跳过视觉识别；建议切换支持视觉的模型，或将 PPT 导出为 PDF 后再导入。', [count])
    : ui('所选 PPTX 包含以图片/公式为主的幻灯片，当前模型不支持看图，出题时会跳过视觉识别；建议切换支持视觉的模型，或将 PPT 导出为 PDF 后再导入。');
}

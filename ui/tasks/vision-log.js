import { ui, uiFormat } from '../i18n.js';
import { formatVisionPages, normalizeVisionPages } from '../vision-copy.js';

/* The lines PPTX visual-slide enrichment writes into a generation job's log (#2080), as localized sentences.
   Kept beside convert-log.js and index-log.js so it loads only with the on-demand TaskConsole. */

/** Localized log sentence for vision-* job events. Returns null for unrelated event codes. */
export function visionEventText(event) {
  if (!event || typeof event !== 'object') return null;
  const a = event.args && typeof event.args === 'object' ? event.args : {};
  if (event.code === 'vision-unsupported') {
    const pages = normalizeVisionPages(a.pages);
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
    const pages = normalizeVisionPages(a.pages);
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
    const pages = normalizeVisionPages(a.pages);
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

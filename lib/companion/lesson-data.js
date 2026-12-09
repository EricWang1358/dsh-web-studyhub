import { inferLessonLanguage } from '../companion-template/validate.js';

function restoreMathString(text, mathTable) {
  const raw = String(text ?? '');
  if (!raw.includes('@@SHM_')) return raw;
  return raw.replace(/@@SHM_(\d+)@@/g, (_whole, idxStr) => {
    const entry = Array.isArray(mathTable) ? mathTable[Number(idxStr)] : null;
    if (entry && typeof entry.tex === 'string' && entry.tex.trim()) {
      return entry.display ? `$$${entry.tex}$$` : `$${entry.tex}$`;
    }
    return '[formula]';
  });
}

export function detokenizeLesson(rawLesson) {
  if (!rawLesson || typeof rawLesson !== 'object') return rawLesson;
  const mathTable = Array.isArray(rawLesson._math) ? rawLesson._math : null;
  if (!mathTable || !mathTable.length) return rawLesson;

  function visit(node, key = '') {
    if (key === '_math' || key === '_compiled') return node;
    if (typeof node === 'string') return restoreMathString(node, mathTable);
    if (Array.isArray(node)) return node.map(item => visit(item, key));
    if (node && typeof node === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(node)) {
        out[k] = k === 'terms' && v && typeof v === 'object' && !Array.isArray(v)
          ? Object.fromEntries(Object.entries(v).map(([tk, tv]) => [restoreMathString(tk, mathTable), typeof tv === 'string' ? restoreMathString(tv, mathTable) : visit(tv, tk)]))
          : visit(v, k);
      }
      return out;
    }
    return node;
  }

  return visit(rawLesson);
}

const stripMathTokens = (text, mathTable = null) => restoreMathString(text, mathTable).trim();

export const clip = (value, max = 220, mathTable = null) => {
  const clean = stripMathTokens(value, mathTable).replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
};

export function isHandsOnDrillBlock(block) {
  if (!block || (block.t !== 'workshop' && block.t !== 'try')) return false;
  const prompt = String(block.prompt || block.goal || block.mission || '').trim();
  const list = block.criteria || block.steps || block.points;
  return Boolean(prompt && Array.isArray(list) && list.some(it => (typeof it === 'string' ? it.trim() : (it?.descriptor || it?.label || it?.text))));
}

/** Find the best interactive slide number (1-based) to deep-link for visual remediation. */
export function primaryInteractiveSlide(rawLesson, language) {
  const lesson = detokenizeLesson(rawLesson);
  const lang = language === 'en' || language === 'zh' ? language : inferLessonLanguage(lesson);
  const slides = Array.isArray(lesson?.slides) ? lesson.slides : [];
  const priority = ['lanes', 'sandbox', 'experiment', 'matrix', 'schematic', 'inside', 'spot', 'decide', 'try', 'workshop'];
  for (const kind of priority) {
    const idx = slides.findIndex(s => Array.isArray(s?.blocks) && s.blocks.some(b => b?.t === kind));
    if (idx >= 0) {
      const slide = slides[idx];
      const n = idx + 1;
      return {
        slide: n,
        anchor: `#${n}`,
        label: lang === 'en' ? `Slide ${n} · ${clip(slide.title, 36)}` : `第 ${n} 页 · ${clip(slide.title, 28)}`,
      };
    }
  }
  return { slide: 1, anchor: '#1', label: lang === 'en' ? 'Slide 1' : '第 1 页' };
}

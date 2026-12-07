import { t } from '../../state/store.js';
import { type DocumentGroup, formatLabel } from '../sources/source-helpers.js';

export interface SuggestUnavailable {
  reason?: string;
  message?: string;
  sample?: string;
}

export interface GenerateSuggestResult {
  source?: 'model' | 'local';
  focus?: string[];
  coverage?: string;
  difficulty?: string;
  kind?: string;
  count?: number;
  why?: string;
  basis?: { sources?: number; weakTopics?: number };
  unavailable?: SuggestUnavailable;
}

export interface QuestionKindOption {
  id: string;
  zh: string;
  en: string;
}

export const QUESTION_KINDS: ReadonlyArray<QuestionKindOption> = [
  { id: 'quiz', zh: '单选', en: 'Quiz' },
  { id: 'multi', zh: '多选', en: 'Multi' },
  { id: 'truefalse', zh: '判断', en: 'True/False' },
  { id: 'cloze', zh: '填空', en: 'Cloze' },
  { id: 'open', zh: '简答', en: 'Open' },
  { id: 'flashcard', zh: '闪卡', en: 'Flashcard' },
  { id: 'mixed', zh: '混合', en: 'Mixed' },
];

export const TARGET_COUNTS = [5, 10, 15, 20] as const;
export const MIN_CUSTOM_COUNT = 1;
export const MAX_CUSTOM_COUNT = 500;

export interface TargetCountSelection {
  countIndex: number;
  customCount: number | null;
  effectiveCount: number;
}

export function dedupeSourceIds(ids: readonly string[] | null | undefined): string[] {
  if (!Array.isArray(ids) || ids.length === 0) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of ids) {
    if (typeof raw !== 'string') continue;
    const id = raw.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function resolveTargetCountSelection(rawCount: number): TargetCountSelection | null {
  if (!Number.isInteger(rawCount) || rawCount < MIN_CUSTOM_COUNT || rawCount > MAX_CUSTOM_COUNT) {
    return null;
  }
  const exactIdx = TARGET_COUNTS.findIndex((c) => c === rawCount);
  if (exactIdx >= 0) {
    return {
      countIndex: exactIdx,
      customCount: null,
      effectiveCount: TARGET_COUNTS[exactIdx],
    };
  }
  let bestIdx = 0;
  let bestDiff = Math.abs(TARGET_COUNTS[0] - rawCount);
  for (let i = 1; i < TARGET_COUNTS.length; i += 1) {
    const diff = Math.abs(TARGET_COUNTS[i] - rawCount);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = i;
    }
  }
  return {
    countIndex: bestIdx,
    customCount: rawCount,
    effectiveCount: rawCount,
  };
}

export function parsePageScope(scopeText: string): Set<number> | null {
  const clean = scopeText.trim().toLowerCase();
  if (!clean || clean === 'all' || clean === '*') return null;
  const pages = new Set<number>();
  for (const part of clean.split(/[,，\s]+/).filter(Boolean)) {
    const range = part.match(/^(\d+)-(\d+)$/);
    if (range) {
      const a = Number.parseInt(range[1], 10);
      const b = Number.parseInt(range[2], 10);
      const lo = Math.min(a, b);
      const hi = Math.min(Math.max(a, b), lo + 500);
      for (let p = lo; p <= hi; p += 1) pages.add(p);
    } else if (/^\d+$/.test(part)) {
      pages.add(Number.parseInt(part, 10));
    }
  }
  return pages.size > 0 ? pages : null;
}

export function resolveEffectiveSourceIds(
  allDocs: readonly DocumentGroup[],
  selectedSourceIds: ReadonlySet<string>,
  pageScope: string,
  stepSourceIds: readonly string[] | null,
): string[] {
  if (stepSourceIds !== null) {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const id of stepSourceIds) {
      if (selectedSourceIds.has(id) && !seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
    return out;
  }

  const scopeSet = parsePageScope(pageScope);
  if (!scopeSet) return [...selectedSourceIds];
  const out: string[] = [];
  for (const doc of allDocs) {
    const hasDocSelected = doc.sourceIds.some((id) => selectedSourceIds.has(id));
    if (!hasDocSelected) continue;
    for (const p of doc.pages) {
      if (selectedSourceIds.has(p.sourceId) && scopeSet.has(p.page)) {
        out.push(p.sourceId);
      }
    }
  }
  return out.length > 0 ? out : [...selectedSourceIds];
}

export function formatWeakTopicNames(raw: unknown): string[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { topics?: unknown }).topics)
      ? (raw as { topics: unknown[] }).topics
      : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    let candidate = '';
    if (typeof item === 'string') {
      candidate = item.trim();
    } else if (item && typeof item === 'object') {
      const obj = item as { topic?: unknown; name?: unknown };
      if (typeof obj.topic === 'string' && obj.topic.trim()) {
        candidate = obj.topic.trim();
      } else if (typeof obj.name === 'string' && obj.name.trim()) {
        candidate = obj.name.trim();
      }
    }
    if (!candidate || seen.has(candidate)) continue;
    seen.add(candidate);
    out.push(candidate);
    if (out.length >= 8) break;
  }
  return out;
}

export function mergeFocusText(current: string, items: readonly string[], lang: 'zh' | 'en'): string {
  const sep = lang === 'en' ? '; ' : '；';
  const existing = current
    .split(/[；;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  let next = current.trim();
  for (const raw of items) {
    const item = raw.trim();
    if (!item || existing.includes(item)) continue;
    existing.push(item);
    next = next ? `${next.replace(/[；;]+$/, '')}${sep}${item}` : item;
  }
  return next;
}

export function formatCoverageLabel(coverage: string | undefined, lang: 'zh' | 'en'): string {
  if (coverage === 'lean') return t(lang, '精简', 'Lean');
  if (coverage === 'standard') return t(lang, '标准', 'Standard');
  if (coverage === 'full') return t(lang, '完整', 'Full');
  return coverage ?? '';
}

export function formatDifficultyLabel(difficulty: string | undefined, lang: 'zh' | 'en'): string {
  if (difficulty === 'mixed') return t(lang, '混合难度', 'Mixed');
  if (difficulty === 'foundation') return t(lang, '基础理解', 'Foundation');
  if (difficulty === 'application') return t(lang, '应用迁移', 'Application');
  if (difficulty === 'advanced') return t(lang, '深入辨析', 'Advanced');
  return difficulty ?? '';
}

export function formatUnavailableReason(unavailable: SuggestUnavailable | undefined, lang: 'zh' | 'en'): string | null {
  if (!unavailable?.reason) return null;
  switch (unavailable.reason) {
    case 'no-signal':
      return t(
        lang,
        '所选资料暂未提取到标题/目录且暂无薄弱知识点记录，请先确认资料内容或先做一轮练习。',
        'No headings or weak topics found for the selected materials yet.',
      );
    case 'no-model':
      return t(
        lang,
        '当前未配置可用模型，已为你展示基于本地目录与薄弱点的参考建议。',
        'No AI model configured; showing local suggestions from outlines and weak topics.',
      );
    case 'nothing-usable':
      return t(
        lang,
        '模型返回内容未能解析，已回退为基于本地目录与薄弱点的建议。',
        'Model output could not be parsed; falling back to local suggestions.',
      );
    case 'failed':
      return t(
        lang,
        `AI 建议调用失败${unavailable.message ? ` (${unavailable.message})` : ''}，已回退为本地建议。`,
        `AI suggestion call failed${unavailable.message ? ` (${unavailable.message})` : ''}; falling back to local suggestions.`,
      );
    default:
      return t(
        lang,
        `AI 建议暂不可用 (${unavailable.reason})，已展示本地可用建议。`,
        `AI suggestion unavailable (${unavailable.reason}); showing local suggestions.`,
      );
  }
}

export function filterMaterialGroups(
  docs: readonly DocumentGroup[],
  query: string,
): readonly DocumentGroup[] {
  const q = query.trim().toLowerCase();
  if (!q) return docs;
  return docs.filter((doc) => {
    const hay = [doc.title, ...doc.courses, doc.folder ?? '', doc.format, formatLabel(doc.format)]
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });
}

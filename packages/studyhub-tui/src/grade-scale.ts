import type { UiLanguage } from './types/contracts.js';
import { LEVEL_WORDS } from '../../../ui/mastery-terms.js';

const levelEnglish: Record<keyof typeof LEVEL_WORDS, string> = {
  mastered: 'Mastered', familiar: 'Familiar', learning: 'Learning', weak: 'Needs practice', new: 'New',
};

export function cardLevelLabel(level: string, lang: UiLanguage): string {
  if (!Object.hasOwn(LEVEL_WORDS, level)) return level;
  const key = level as keyof typeof LEVEL_WORDS;
  return lang === 'en' ? levelEnglish[key] : LEVEL_WORDS[key];
}

/** Tags for tight rows (the study map), where the full English word does not fit. Chinese uses the one word `cardLevelLabel` gives. */
const levelTag: Record<keyof typeof LEVEL_WORDS, { zhCompact: string; en: string; enCompact: string }> = {
  mastered: { zhCompact: '掌', en: 'MST', enCompact: 'M' },
  familiar: { zhCompact: '熟', en: 'FAM', enCompact: 'F' },
  learning: { zhCompact: '学', en: 'LRN', enCompact: 'L' },
  weak: { zhCompact: '弱', en: 'WEAK', enCompact: 'W' },
  new: { zhCompact: '新', en: 'NEW', enCompact: 'N' },
};

/**
 * A mastery level for a row with little room: the same words `cardLevelLabel` uses (Chinese), or a short tag
 * (English); with `compact`, one character. A level the backend does not name reads as a new card.
 */
export function cardLevelTag(level: string | undefined, lang: UiLanguage, compact = false): string {
  const key = (level && Object.hasOwn(LEVEL_WORDS, level) ? level : 'new') as keyof typeof LEVEL_WORDS;
  const tag = levelTag[key];
  if (lang === 'en') return compact ? tag.enCompact : tag.en;
  return compact ? tag.zhCompact : cardLevelLabel(key, lang);
}

/**
 * The one place the 0–5 grade scale is described for learners (#1459).
 *
 * These words are display-only. The pass line is still `grade >= 3`, decided in the backend
 * (`lib/contexts/study/grading-ops.js`, `lib/insights.js`): 0, 1 and 2 count as not passed, 3, 4 and 5
 * as passed. Nothing here reschedules a review, rewrites a stored grade or moves a statistic, so an
 * existing library keeps the verdicts and numbers it already had.
 *
 * Shared by the assistant's grade-adjust confirm/preview, the review page's grade panel, the wrong
 * book and the exam coach — the same sentence in every surface, never hard-coded per view.
 */

export type GradeValue = 0 | 1 | 2 | 3 | 4 | 5;

/** The backend's unchanged pass line: this grade and above count as correct. */
export const GRADE_PASS_LINE = 3;

export interface GradeSemantics {
  grade: GradeValue;
  /** What the grade means, as the learner reads it. */
  labelZh: string;
  labelEn: string;
  /** A compact form for a narrow row or badge. */
  shortZh: string;
  shortEn: string;
  /** `grade >= 3` — the backend's line, repeated here so the words and the verdict agree. */
  countsCorrect: boolean;
}

export const GRADE_SEMANTICS: readonly GradeSemantics[] = Object.freeze([
  {
    grade: 0,
    labelZh: '没有作答 / 完全不对',
    labelEn: 'No answer / completely wrong',
    shortZh: '未作答/完全不会',
    shortEn: 'No answer',
    countsCorrect: false,
  },
  {
    grade: 1,
    labelZh: '答对一小部分（关键点缺失）',
    labelEn: 'A small part right (key points missing)',
    shortZh: '部分对',
    shortEn: 'Partly',
    countsCorrect: false,
  },
  {
    grade: 2,
    labelZh: '接近正确（缺一个关键点）',
    labelEn: 'Close (one key point missing)',
    shortZh: '接近正确',
    shortEn: 'Close',
    countsCorrect: false,
  },
  {
    grade: 3,
    labelZh: '正确（及格）',
    labelEn: 'Correct (pass)',
    shortZh: '正确',
    shortEn: 'Correct',
    countsCorrect: true,
  },
  {
    grade: 4,
    labelZh: '良好',
    labelEn: 'Good',
    shortZh: '良好',
    shortEn: 'Good',
    countsCorrect: true,
  },
  {
    grade: 5,
    labelZh: '完整',
    labelEn: 'Complete',
    shortZh: '完整',
    shortEn: 'Complete',
    countsCorrect: true,
  },
]);

const BY_GRADE = new Map<number, GradeSemantics>(GRADE_SEMANTICS.map((item) => [item.grade, item]));

/** The semantics of a stored grade, or `undefined` for a missing/out-of-range value (old or odd data reads as unknown, never throws). */
export function gradeSemantics(grade: number | null | undefined): GradeSemantics | undefined {
  return typeof grade === 'number' && Number.isInteger(grade) ? BY_GRADE.get(grade) : undefined;
}

/** The full meaning ("接近正确（缺一个关键点）"), empty when the grade is unknown. */
export function gradeLabel(grade: number | null | undefined, lang: UiLanguage): string {
  const semantics = gradeSemantics(grade);
  if (!semantics) return '';
  return lang === 'en' ? semantics.labelEn : semantics.labelZh;
}

/** The compact meaning ("部分对"), empty when the grade is unknown. */
export function gradeShortLabel(grade: number | null | undefined, lang: UiLanguage): string {
  const semantics = gradeSemantics(grade);
  if (!semantics) return '';
  return lang === 'en' ? semantics.shortEn : semantics.shortZh;
}

/** A single answer can pass. Mastery is the card's accumulated state (ui/mastery-terms.js). */
export function gradeVerdictLabel(passed: boolean, lang: UiLanguage): string {
  if (lang === 'en') return passed ? 'passed' : 'did not pass';
  return passed ? '本题达标' : '本题未达标';
}

export function askForGrade(lang: UiLanguage): string {
  return lang === 'en'
    ? 'Which grade should it be? Choose 0–5. A grade of 3 or higher passes.'
    : '改成几分？可选 0–5 分，本题 3 分及以上算达标。';
}

/** `grade >= 3`, matching `lib/contexts/study/grading-ops.js`; a missing or unknown grade is not a pass. */
export function countsAsCorrect(grade: number | null | undefined): boolean {
  return gradeSemantics(grade)?.countsCorrect === true;
}

export interface FsrsGradeSpec {
  key: '0' | '1' | '2' | '3' | '4' | '5';
  grade: number;
  intervalIndex: number;
  labelZh: string;
  labelEn: string;
  compactZh: string;
  compactEn: string;
  tone: 'error' | 'warning' | 'success' | 'primary';
}

/** The six Web self-assessments, with compact captions for a single terminal row. */
export const FSRS_GRADES: readonly FsrsGradeSpec[] = Object.freeze([
  { key: '0', grade: 0, intervalIndex: 0, labelZh: '完全忘记', labelEn: 'Forgot completely', compactZh: '全忘', compactEn: 'Forgot', tone: 'error' },
  { key: '1', grade: 1, intervalIndex: 1, labelZh: '记得一点', labelEn: 'Remembered a little', compactZh: '一点', compactEn: 'Little', tone: 'error' },
  { key: '2', grade: 2, intervalIndex: 2, labelZh: '有印象', labelEn: 'Some familiarity', compactZh: '印象', compactEn: 'Vague', tone: 'warning' },
  { key: '3', grade: 3, intervalIndex: 3, labelZh: '勉强答对', labelEn: 'Correct with effort', compactZh: '勉强', compactEn: 'Effort', tone: 'warning' },
  { key: '4', grade: 4, intervalIndex: 4, labelZh: '熟练', labelEn: 'Fluent', compactZh: '熟练', compactEn: 'Fluent', tone: 'success' },
  { key: '5', grade: 5, intervalIndex: 5, labelZh: '轻松掌握', labelEn: 'Easy recall', compactZh: '轻松', compactEn: 'Easy', tone: 'primary' },
]);

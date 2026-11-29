/**
 * One wording for a card's mastery level wherever the terminal UI names it (study map rows,
 * the feedback line after an answer). The backend sends the level as an English id.
 */
import type { UiLanguage } from './types/contracts.js';

interface LevelNames {
  zh: string;
  zhLetter: string;
  en: string;
  enTag: string;
  enLetter: string;
}

const NEW_LEVEL: LevelNames = { zh: '新题', zhLetter: '新', en: 'New', enTag: 'NEW', enLetter: 'N' };

const LEVELS: Readonly<Record<string, LevelNames>> = Object.freeze({
  mastered: { zh: '掌握', zhLetter: '掌', en: 'Mastered', enTag: 'MST', enLetter: 'M' },
  familiar: { zh: '熟悉', zhLetter: '熟', en: 'Familiar', enTag: 'FAM', enLetter: 'F' },
  learning: { zh: '学习', zhLetter: '学', en: 'Learning', enTag: 'LRN', enLetter: 'L' },
  weak: { zh: '薄弱', zhLetter: '弱', en: 'Weak', enTag: 'WEAK', enLetter: 'W' },
});

const namesOf = (level: string | undefined): LevelNames => (level && LEVELS[level]) || NEW_LEVEL;

/** Short tag for tight rows (study map): 掌握 / MST, or one character when `compact`. */
export function masteryLevelLabel(level: string | undefined, lang: UiLanguage, compact = false): string {
  const names = namesOf(level);
  if (lang === 'en') return compact ? names.enLetter : names.enTag;
  return compact ? names.zhLetter : names.zh;
}

/** The level as a word in reading text: 薄弱 / Weak. */
export function masteryLevelWord(level: string | undefined, lang: UiLanguage): string {
  const names = namesOf(level);
  return lang === 'en' ? names.en : names.zh;
}

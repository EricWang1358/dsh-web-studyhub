// PR #1917 put the card-level words (未学 / 学习中 / 熟悉 / 薄弱 / 已掌握, ui/mastery-terms.js) behind cardLevelLabel(),
// but only two screens used it, so one card read 未学 in one place and 新题 in another. This pins that every screen
// that captions a card level calls cardLevelLabel instead of hard-coding the old words.
//
// Run: node --test tests/level-words-consistency.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const srcDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'views');

// A level caption hard-coded as a bilingual literal, or built into a count summary ("新题 3").
const OLD_LEVEL_CAPTIONS = [
  /t\(lang,\s*'(新题|新题 New|熟悉|薄弱)'/,
  /`新题 \$\{/,
  /t\(lang,\s*'[^']*',\s*'(NEW|MST|FAM|WEAK)'\)/,
  // Summary count templates ("薄弱 ${linkedWeak}", "掌握 ${linkedMastered}", "mast ${n}"). Narrow on purpose: the mastery
  // percent ("掌握 ${item.masteryPct}%") and the 掌握/Done status badge are not card levels.
  /`(薄弱|掌握|新题|weak|mast|new) \$\{linked/,
  /t\(lang,\s*'(掌握|已掌握)',\s*'(Mastered|MST)'\)/,
  // Count before the label ("3 Needs practice") reads badly in English; the web puts the label first ("薄弱 {0}").
  /\$\{[^}]*\} \$\{cardLevelLabel\(/,
  /\$\{weakCount\} weak/,
  /t\(lang,\s*'(新题|未学|薄弱|学习中|熟悉)',\s*'(New|Weak|Learn|Learning|Famil|Familiar)'\)/,
];

const SCREENS = [
  'sources/SourceCoverageModal.tsx',
  'library/LibraryView.tsx',
  'dashboard/DashboardView.tsx',
  'dashboard/StudyMapModal.tsx',
  'examprep/ExamPrepView.tsx',
];

for (const file of SCREENS) {
  test(`${file} names card levels with cardLevelLabel`, async () => {
    const source = await readFile(join(srcDir, file), 'utf8');
    // cardLevelTag (the study map's tags) is built on cardLevelLabel, so either import names levels through it.
    assert.match(source, /import \{[^}]*\b(cardLevelLabel|cardLevelTag)\b[^}]*\} from '[./]+grade-scale\.js'/, 'imports cardLevelLabel or cardLevelTag');
    for (const re of OLD_LEVEL_CAPTIONS) {
      const hit = source.split(/\r?\n/).find((line) => re.test(line));
      assert.equal(hit, undefined, `hard-coded level caption: ${hit?.trim()}`);
    }
  });
}

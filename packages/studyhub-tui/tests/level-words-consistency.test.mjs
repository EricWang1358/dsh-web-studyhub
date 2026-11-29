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
    assert.match(source, /import \{[^}]*\bcardLevelLabel\b[^}]*\} from '[./]+grade-scale\.js'/, 'imports cardLevelLabel');
    for (const re of OLD_LEVEL_CAPTIONS) {
      const hit = source.split(/\r?\n/).find((line) => re.test(line));
      assert.equal(hit, undefined, `hard-coded level caption: ${hit?.trim()}`);
    }
  });
}

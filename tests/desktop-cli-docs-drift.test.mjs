import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLI_EFFORT_OPTIONS, OPENAI_PRESETS } from '../packages/studyhub-desktop/domain/config-policy.js';
import { cliEffortOptions } from '../ui/desktop/cli-draft.js';
import { libraryContracts } from '../lib/study-contracts.js';
import {
  VOICE_PACK_BANTER,
  VOICE_PACK_MAX_LIMIT,
  VOICE_PACK_MODES,
} from '../lib/contexts/study/voice-handoff.js';
import * as studyCli from '../scripts/study-cli.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

const PRESET_DOC_LABELS = Object.freeze({
  zhipu: Object.freeze({ en: 'Zhipu GLM', zh: '智谱 GLM' }),
  siliconflow: Object.freeze({ en: 'SiliconFlow', zh: '硅基流动' }),
  deepseek: Object.freeze({ en: 'DeepSeek', zh: 'DeepSeek' }),
  'opencode-go': Object.freeze({ en: 'OpenCode Go', zh: 'OpenCode Go' }),
});

function sliceSection(markdown, startHeading, endHeading) {
  const start = markdown.indexOf(startHeading);
  assert.notEqual(start, -1, `Missing heading: ${startHeading}`);
  const end = endHeading ? markdown.indexOf(endHeading, start + startHeading.length) : -1;
  return end === -1 ? markdown.slice(start) : markdown.slice(start, end);
}

test('docs/desktop.md and docs/desktop.zh-CN.md list every non-custom built-in OpenAI preset including OpenCode Go', async () => {
  const [enDoc, zhDoc] = await Promise.all([
    readFile(join(REPO_ROOT, 'docs/desktop.md'), 'utf8'),
    readFile(join(REPO_ROOT, 'docs/desktop.zh-CN.md'), 'utf8'),
  ]);

  const enSection = sliceSection(enDoc, '### 1. OpenAI-compatible API Key', '### 2.');
  const zhSection = sliceSection(zhDoc, '### 1. OpenAI 兼容 API Key', '### 2.');

  const nonCustomPresets = OPENAI_PRESETS.filter((preset) => preset.id !== 'custom');
  assert.ok(nonCustomPresets.length >= 4, 'expected at least 4 built-in non-custom OpenAI presets');

  for (const preset of nonCustomPresets) {
    const labels = PRESET_DOC_LABELS[preset.id];
    assert.ok(labels, `PRESET_DOC_LABELS must cover built-in preset "${preset.id}" (${preset.name})`);
    assert.ok(
      enSection.includes(labels.en) || enSection.includes(preset.name),
      `docs/desktop.md OpenAI preset section must document "${labels.en}" (${preset.id})`,
    );
    assert.ok(
      zhSection.includes(labels.zh) || zhSection.includes(preset.name),
      `docs/desktop.zh-CN.md OpenAI preset section must document "${labels.zh}" (${preset.id})`,
    );
  }
});

test('docs/desktop.md and docs/desktop.zh-CN.md document all UI CLI reasoning efforts without stale config-file-only wording', async () => {
  const [enDoc, zhDoc] = await Promise.all([
    readFile(join(REPO_ROOT, 'docs/desktop.md'), 'utf8'),
    readFile(join(REPO_ROOT, 'docs/desktop.zh-CN.md'), 'utf8'),
  ]);

  const enCli = sliceSection(enDoc, '### 2. Automatic local CLI detection', '#### Start agy ahead of time');
  const zhCli = sliceSection(zhDoc, '### 2. 自动检测本机 CLI', '#### 提前启动 agy');

  const codexLevels = cliEffortOptions('codex').map((opt) => opt.value).filter(Boolean);
  const agyLevels = cliEffortOptions('agy').map((opt) => opt.value).filter(Boolean);

  assert.deepEqual(codexLevels, CLI_EFFORT_OPTIONS.codex.map((o) => o.value).filter(Boolean));
  assert.deepEqual(agyLevels, CLI_EFFORT_OPTIONS.agy.map((o) => o.value).filter(Boolean));

  for (const [docLabel, section] of [['docs/desktop.md', enCli], ['docs/desktop.zh-CN.md', zhCli]]) {
    assert.doesNotMatch(
      section,
      /in the UI;\s*the config file also accepts|配置文件另兼容/,
      `${docLabel} must not claim xhigh/max are config-file-only when the UI selector exposes them`,
    );
    for (const level of new Set([...codexLevels, ...agyLevels])) {
      assert.match(
        section,
        new RegExp(`\\b${level}\\b`),
        `${docLabel} local CLI section must document effort level "${level}"`,
      );
    }
  }

  assert.match(enCli, /CLI default/i, 'docs/desktop.md local CLI section should mention CLI default option');
  assert.match(zhCli, /CLI 默认/, 'docs/desktop.zh-CN.md local CLI section should mention CLI 默认 option');
});

test('scripts/study-cli.mjs usage() advertises all live pack flags, voice modes/banter levels, and root resolution rules', () => {
  assert.equal(typeof studyCli.usage, 'function', 'scripts/study-cli.mjs must export usage()');
  assert.equal(typeof studyCli.parseArgv, 'function', 'scripts/study-cli.mjs must export parseArgv()');
  assert.equal(typeof studyCli.packPayloadFromFlags, 'function', 'scripts/study-cli.mjs must export packPayloadFromFlags()');
  assert.ok(Array.isArray(studyCli.PACK_FLAG_SPECS), 'scripts/study-cli.mjs must export PACK_FLAG_SPECS');

  // Exercise real CLI flag parsing -> study.voicePack payload conversion.
  const { flags } = studyCli.parseArgv([
    'pack',
    '--course', 'Networks',
    '--deck', 'd-1',
    '--topic', 'TCP',
    '--only', 'weak',
    '--banter', 'strict',
    '--limit', '25',
    '--minutes', '15',
    '--goal', 'interview',
    '--lang', 'en',
    '--include-mastered',
    '--raw', 'markdown',
    '--out', 'pack.md',
    '--root', '~/StudyHub',
    '--cwd', '/tmp/ws',
  ]);
  assert.deepEqual(studyCli.packPayloadFromFlags(flags), {
    course: 'Networks',
    deckId: 'd-1',
    topic: 'TCP',
    only: 'weak',
    banter: 'strict',
    limit: 25,
    minutes: 15,
    goal: 'interview',
    language: 'en',
    includeMastered: true,
  });

  const help = studyCli.usage();
  const packLine = help.split('\n').find((line) => /^\s*node scripts\/study-cli\.mjs pack\b/.test(line));
  assert.ok(packLine, 'usage() must contain a pack synopsis line');

  for (const spec of studyCli.PACK_FLAG_SPECS) {
    assert.ok(
      packLine.includes(`--${spec.flag}`),
      `usage() pack synopsis must document --${spec.flag}`,
    );
  }
  for (const outputFlag of ['--include-mastered', '--out <file.md>', '--raw <field>', '--root <dir>', '--cwd <dir>']) {
    assert.ok(packLine.includes(outputFlag), `usage() pack synopsis must include ${outputFlag}`);
  }
  assert.ok(
    packLine.includes(VOICE_PACK_MODES.join('|')),
    `usage() pack synopsis must list all VOICE_PACK_MODES (${VOICE_PACK_MODES.join('|')})`,
  );
  assert.ok(
    packLine.includes(VOICE_PACK_BANTER.join('|')),
    `usage() pack synopsis must list all VOICE_PACK_BANTER (${VOICE_PACK_BANTER.join('|')})`,
  );
  assert.ok(
    packLine.includes(`1-${VOICE_PACK_MAX_LIMIT}`),
    `usage() pack synopsis must document max limit ${VOICE_PACK_MAX_LIMIT}`,
  );
  assert.match(help, /--root\s*->\s*STUDYHUB_ROOT\s*->\s*STUDYHUB_LIBRARY\s*->\s*<cwd>\/\.dsh-study-binding\.json/);
  assert.match(help, /~/, 'usage() should mention ~ home expansion');
});

test('skills/study-coach-team/SKILL.md aligns root resolution order and study.voicePack schema with runtime contracts', async () => {
  const skill = await readFile(join(REPO_ROOT, 'skills/study-coach-team/SKILL.md'), 'utf8');

  const runtimeBridge = sliceSection(skill, '## Runtime Bridge', '## Orientation');
  const expectedOrder = ['--root', 'STUDYHUB_ROOT', 'STUDYHUB_LIBRARY', '.dsh-study-binding.json', '.dsh-study'];
  let cursor = -1;
  for (const token of expectedOrder) {
    const idx = runtimeBridge.indexOf(token, cursor + 1);
    assert.notEqual(idx, -1, `SKILL.md Runtime Bridge must document "${token}"`);
    assert.ok(idx > cursor, `SKILL.md Runtime Bridge must list "${token}" in live precedence order`);
    cursor = idx;
  }
  assert.match(runtimeBridge, /direct library|<cwd>/i, 'SKILL.md Runtime Bridge must document direct-library <cwd> detection');
  assert.match(runtimeBridge, /~/, 'SKILL.md Runtime Bridge must document leading ~ expansion');

  const modeA = sliceSection(skill, '## Mode A', '## Mode B');
  for (const mode of VOICE_PACK_MODES) {
    assert.match(modeA, new RegExp(`"${mode}"`), `SKILL.md Mode A must document voice pack mode "${mode}"`);
  }
  const voicePackLine = modeA.split('\n').find((line) => line.includes('study.voicePack'));
  assert.ok(voicePackLine, 'SKILL.md Mode A must include the study.voicePack call signature');
  assert.match(voicePackLine, /\bbanter\?\s*:/, 'SKILL.md study.voicePack schema must include banter?');
  for (const banter of VOICE_PACK_BANTER) {
    assert.match(voicePackLine, new RegExp(`"${banter}"`), `SKILL.md study.voicePack schema must include banter value "${banter}"`);
  }
  assert.match(voicePackLine, /\bincludeMastered\?/, 'SKILL.md study.voicePack schema must include includeMastered?');

  // Cross-check libraryContracts.cards agrees on study.voicePack modes, banter, and includeMastered?.
  assert.ok(libraryContracts.cards.includes(`only?:${VOICE_PACK_MODES.join('|')}`));
  assert.ok(libraryContracts.cards.includes(`banter?:${VOICE_PACK_BANTER.join('|')}`));
  assert.ok(libraryContracts.cards.includes('includeMastered?'));
});

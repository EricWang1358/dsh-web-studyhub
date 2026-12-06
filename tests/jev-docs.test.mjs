import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { JEV_PROVIDER_IDS, JEV_PROVIDERS } from '../lib/jev-providers.js';
import { JEV_FEATURES, JEV_THRESHOLD } from '../lib/jev-settings.js';
import { JEV_REPLACE_SITES } from '../lib/jev-sites.js';
import { FAKE_KEY, startFakeJev } from './helpers/fake-jev.mjs';

/* docs/jev-experimental.md says what the product guarantees. These tests keep its promises in step with the code. */

const doc = await readFile(new URL('../docs/jev-experimental.md', import.meta.url), 'utf8');

test('the document states the privacy facts exactly: no training commitment, enterprise-only zero retention, normal-account retention not documented', () => {
  assert.match(doc, /commits not to train models on user data/);
  assert.match(doc, /zero data retention is offered\s+to \*enterprise\* customers/);
  assert.match(doc, /How long a normal account's data is retained is not documented/);
  assert.match(doc, /off by\s+default/);
  assert.match(doc, /Not claimed anywhere in the product/);
});

test('every experiment of the settings is described', () => {
  for (const feature of JEV_FEATURES) assert.match(doc, new RegExp(`\`${feature}\``), feature);
});

test('the results template is blank: nobody has measured anything yet, so no number may be invented', () => {
  const rows = doc.split('\n').filter(line => /^\| (courseSuggest|preReview:|outlineNoise|levelCheck \()/.test(line));
  assert.equal(rows.length, 8);
  for (const row of rows) assert.equal(row.split('|').slice(2, -1).filter(cell => cell.trim()).length, 0, row);
  assert.match(doc, /nothing here is measured yet/);
});

test('it documents the seam, the outline hook and the evaluation commands that really exist', () => {
  assert.match(doc, /provider\.decide\(state, questions/);
  assert.match(doc, /applyOutlineLabels/);
  assert.match(doc, /scripts\/eval-jev\.mjs/);
  assert.match(doc, /scripts\/jev-live-check\.mjs/);
  assert.match(doc, /tests\/fixtures\/jev-eval\/README\.md/);
});

test('the providers section states the OpenCode facts exactly and what is unverified', () => {
  for (const id of ['typesafe', 'opencode-go', 'opencode-zen-free', 'opencode-zen']) assert.match(doc, new RegExp(`\`${id}\``), id);
  assert.match(doc, /https:\/\/opencode\.ai\/zen\/v1\/systemone/);
  assert.match(doc, /`jev-1\.13-free`/);
  assert.match(doc, /`jev-1\.13`/);
  assert.match(doc, /OPENCODE_GO_API_KEY_2/);
  assert.match(doc, /does not say whether prompts are retained or used for training/i);
  assert.match(doc, /limited time/i);
  assert.match(doc, /never stored/i);
  assert.match(doc, /Not verified/);
  assert.match(doc, /JEV_NOTICE_VERSION/);
  assert.match(doc, /--provider/);
});

test('the first paragraph says plainly that Jev is only ever an experimental feature, hidden unless shown, and promises nothing about its future', () => {
  const first = doc.replace(/\r\n/g, '\n').split('\n\n')[1];
  assert.match(first, /Jev is only ever an experimental feature of this plugin/);
  assert.match(first, /opt-in, off by default, hidden until a learner turns on \*Show experimental\s+features\*/);
  assert.match(first, /nothing in StudyHub depends on it/);
  assert.doesNotMatch(doc, /for now|until stable|will become the default|recommended provider/i);
});

test('the audit lists every replaceable site and marks which are wired and which are audited only', () => {
  for (const site of JEV_REPLACE_SITES) assert.ok(doc.includes(`**wired: \`${site}\``), `${site} is marked wired`);
  const rows = doc.split('\n').filter(line => /^\| (G\d|F\d|V\d) \|/.test(line));
  assert.ok(rows.length >= 18, `the audit has its rows (${rows.length})`);
  assert.ok(rows.every(row => /wired|not replaceable|audited, not wired/.test(row)), 'every row has a status');
  assert.match(doc, /Jev returns \*\*no free text\*\*/);
  assert.match(doc, /byte-identical/);
});

/* ---- Dynamic CLI flag & option drift guards against scripts/eval-jev.mjs, scripts/jev-live-check.mjs, lib/jev-providers.js ---- */

const [evalScriptSrc, liveCheckSrc, providersSrc] = await Promise.all([
  readFile(new URL('../scripts/eval-jev.mjs', import.meta.url), 'utf8'),
  readFile(new URL('../scripts/jev-live-check.mjs', import.meta.url), 'utf8'),
  readFile(new URL('../lib/jev-providers.js', import.meta.url), 'utf8'),
]);

const evalScriptPath = fileURLToPath(new URL('../scripts/eval-jev.mjs', import.meta.url));
const liveCheckScriptPath = fileURLToPath(new URL('../scripts/jev-live-check.mjs', import.meta.url));
const evalFixturePath = fileURLToPath(new URL('./fixtures/jev-eval/dataset.json', import.meta.url));

function stripJsComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|\s)\/\/.*$/gm, '$1');
}

function extractScriptKeySourceFlags(source) {
  const start = source.indexOf('export function scriptKeySource(');
  assert.ok(start >= 0, 'scriptKeySource must exist in lib/jev-providers.js');
  const end = source.indexOf('\n}', start);
  assert.ok(end > start, 'scriptKeySource closing brace must exist');
  const body = stripJsComments(source.slice(start, end + 2));
  const flags = new Set();
  for (const m of body.matchAll(/\bflag\(['"]([a-z0-9-]+)['"]\)/g)) flags.add(`--${m[1]}`);
  for (const m of body.matchAll(/\bargs\.includes\(['"](--[a-z0-9-]+)['"]\)/g)) flags.add(m[1]);
  return [...flags].sort();
}

function extractScriptCliFlags(source, sharedKeySourceFlags) {
  const code = stripJsComments(source);
  const flags = new Set();
  for (const setMatch of code.matchAll(/\bvalueFlags\s*=\s*new\s+Set\(\[([\s\S]*?)\]\)/g)) {
    for (const m of setMatch[1].matchAll(/['"](--[a-z0-9-]+)['"]/g)) flags.add(m[1]);
  }
  for (const m of code.matchAll(/\b(?:flag|has)\(['"]([a-z0-9-]+)['"]\)/g)) flags.add(`--${m[1]}`);
  for (const m of code.matchAll(/\b(?:process\.argv|args)\.includes\(['"](--[a-z0-9-]+)['"]\)/g)) flags.add(m[1]);
  if (/\bscriptKeySource\(/.test(code)) {
    for (const flag of sharedKeySourceFlags) flags.add(flag);
  }
  return [...flags].sort();
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasBacktickedFlag(text, flag) {
  return new RegExp(`\`${escapeRegExp(flag)}(?:\\s[^\`]*)?\``).test(text);
}

function findOptionBullet(bullets, flag) {
  const re = new RegExp(`^- \`${escapeRegExp(flag)}(?:\\s[^\`]*)?\``);
  return bullets.find(bullet => re.test(bullet));
}

function extractHeadingSection(markdown, headingLine) {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const levelMatch = /^(#+)\s/.exec(headingLine);
  assert.ok(levelMatch, `Invalid heading: ${headingLine}`);
  const level = levelMatch[1].length;
  const start = lines.findIndex(line => line.trim() === headingLine);
  assert.ok(start >= 0, `Heading not found in docs/jev-experimental.md: ${headingLine}`);
  const stopRe = new RegExp(`^#{1,${level}}\\s`);
  const out = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    if (stopRe.test(lines[i])) break;
    out.push(lines[i]);
  }
  return out.join('\n');
}

function extractBulletListAfterMarker(section, markerLine) {
  const lines = section.split('\n');
  const markerIndex = lines.findIndex(line => line.trim() === markerLine);
  assert.ok(markerIndex >= 0, `Marker not found: ${markerLine}`);
  let i = markerIndex + 1;
  while (i < lines.length && lines[i].trim() === '') i += 1;
  const bullets = [];
  for (; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.startsWith('- ')) {
      bullets.push(line);
    } else if (bullets.length > 0 && /^\s{2,}\S/.test(line)) {
      bullets[bullets.length - 1] += `\n${line}`;
    } else {
      break;
    }
  }
  assert.ok(bullets.length > 0, `No bullet items found after ${markerLine}`);
  return bullets;
}

function extractLiveCheckBlock(evalSection) {
  const lines = evalSection.split('\n');
  const start = lines.findIndex(line => line.trimStart().startsWith('`scripts/jev-live-check.mjs`'));
  assert.ok(start >= 0, 'scripts/jev-live-check.mjs block not found in ## Evaluation');
  const out = [];
  for (let i = start; i < lines.length; i += 1) {
    if (/^#{1,3}\s/.test(lines[i])) break;
    out.push(lines[i]);
  }
  return out.join('\n').trim();
}

function runScript(scriptPath, args, env = {}) {
  return new Promise((resolve, reject) => {
    const cleanEnv = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !/JEV|API_KEY|BASE_URL|OPENCODE/.test(key)),
    );
    const child = spawn(process.execPath, [scriptPath, ...args], {
      env: { ...cleanEnv, ...env },
      windowsHide: true,
    });
    let out = '';
    child.stdout.on('data', chunk => { out += chunk; });
    child.stderr.on('data', chunk => { out += chunk; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, out }));
  });
}

test('Providers section documents every JEV_PROVIDER_IDS entry (including custom) and its default key env var', () => {
  const providersSection = extractHeadingSection(doc, '## Providers');
  assert.ok(JEV_PROVIDER_IDS.includes('custom'), 'expected custom in JEV_PROVIDER_IDS');
  for (const id of JEV_PROVIDER_IDS) {
    assert.ok(providersSection.includes(`\`${id}\``), `Provider \`${id}\` missing from ## Providers`);
    const { defaultKeyEnv } = JEV_PROVIDERS[id];
    assert.ok(providersSection.includes(`\`${defaultKeyEnv}\``), `Default key env \`${defaultKeyEnv}\` for ${id} missing from ## Providers`);
  }
});

test('Evaluation Options section dynamically matches every CLI flag, default/range, and required pairing in scripts/eval-jev.mjs', () => {
  const sharedFlags = extractScriptKeySourceFlags(providersSrc);
  assert.deepEqual(sharedFlags, ['--endpoint', '--key-env', '--model', '--provider']);

  const evalFlags = extractScriptCliFlags(evalScriptSrc, sharedFlags);
  assert.ok(evalFlags.length >= 9, `Expected >= 9 eval-jev.mjs flags, got: ${evalFlags.join(', ')}`);

  const evalSection = extractHeadingSection(doc, '## Evaluation');
  const optionBullets = extractBulletListAfterMarker(evalSection, '**Options:**');
  const optionsText = optionBullets.join('\n');

  const missingEvalFlags = evalFlags.filter(flag => !hasBacktickedFlag(optionsText, flag));
  assert.deepEqual(
    missingEvalFlags,
    [],
    `scripts/eval-jev.mjs flags missing from ## Evaluation -> **Options:** (${missingEvalFlags.join(', ')})`,
  );

  const thresholdBullet = findOptionBullet(optionBullets, '--threshold');
  assert.ok(thresholdBullet, '--threshold bullet missing from **Options:**');
  assert.ok(
    thresholdBullet.includes(String(JEV_THRESHOLD.default))
      && thresholdBullet.includes(String(JEV_THRESHOLD.min))
      && thresholdBullet.includes(String(JEV_THRESHOLD.max)),
    `--threshold bullet must document default ${JEV_THRESHOLD.default} and range ${JEV_THRESHOLD.min}–${JEV_THRESHOLD.max}`,
  );

  const skeletonBullet = findOptionBullet(optionBullets, '--skeleton');
  assert.ok(skeletonBullet, '--skeleton bullet missing from **Options:**');
  assert.ok(
    hasBacktickedFlag(skeletonBullet, '--out') || /--skeleton[^`\n]*--out/.test(skeletonBullet),
    '--skeleton bullet in **Options:** must document required pairing with --out',
  );

  const ownDatasetLine = evalSection.split('\n').find(line => line.startsWith('**Your own dataset.**'));
  assert.ok(ownDatasetLine, '**Your own dataset.** paragraph missing from ## Evaluation');
  assert.ok(
    ownDatasetLine.includes('--skeleton') && ownDatasetLine.includes('--out'),
    '**Your own dataset.** paragraph must pair --skeleton with --out',
  );
});

test('jev-live-check.mjs section dynamically matches every CLI flag in scripts/jev-live-check.mjs without cross-section bleed', () => {
  const sharedFlags = extractScriptKeySourceFlags(providersSrc);
  const liveFlags = extractScriptCliFlags(liveCheckSrc, sharedFlags);
  assert.ok(liveFlags.includes('--check-only'), 'Expected --check-only in scripts/jev-live-check.mjs');

  const evalSection = extractHeadingSection(doc, '## Evaluation');
  const liveBlock = extractLiveCheckBlock(evalSection);

  const missingLiveFlags = liveFlags.filter(flag => !hasBacktickedFlag(liveBlock, flag));
  assert.deepEqual(
    missingLiveFlags,
    [],
    `scripts/jev-live-check.mjs flags missing from scripts/jev-live-check.mjs block (${missingLiveFlags.join(', ')})`,
  );
  assert.match(liveBlock, /key check/i, 'jev-live-check.mjs block must explain what --check-only does');
});

test('CLI behavior: eval-jev.mjs enforces --skeleton + --out pairing, --threshold bounds, and no-key no-op without network', async () => {
  const [missingOut, noKey, badThresholdHigh, badThresholdLow, missingDataset] = await Promise.all([
    runScript(evalScriptPath, ['--skeleton', 'tests/fixtures/jev-eval']),
    runScript(evalScriptPath, [evalFixturePath]),
    runScript(evalScriptPath, [evalFixturePath, '--threshold', '1.5'], { JEV_API_KEY: FAKE_KEY }),
    runScript(evalScriptPath, [evalFixturePath, '--threshold', '0.4'], { JEV_API_KEY: FAKE_KEY }),
    runScript(evalScriptPath, [], { JEV_API_KEY: FAKE_KEY }),
  ]);

  assert.equal(missingOut.code, 2, missingOut.out);
  assert.match(missingOut.out, /--skeleton/);
  assert.match(missingOut.out, /--out/);

  assert.equal(noKey.code, 0, noKey.out);
  assert.match(noKey.out, /JEV_API_KEY is not set: nothing was done/);

  assert.equal(badThresholdHigh.code, 2, badThresholdHigh.out);
  assert.match(badThresholdHigh.out, /--threshold must be a number from 0\.5 to 0\.99/);

  assert.equal(badThresholdLow.code, 2, badThresholdLow.out);
  assert.match(badThresholdLow.out, /--threshold must be a number from 0\.5 to 0\.99/);

  assert.equal(missingDataset.code, 2, missingDataset.out);
  assert.match(missingDataset.out, /Usage: node scripts\/eval-jev\.mjs <dataset\.json>/);
  assert.match(missingDataset.out, /--features/);
  assert.match(missingDataset.out, /--threshold/);
  assert.match(missingDataset.out, /--out/);
});

test('CLI behavior: jev-live-check.mjs --check-only is a no-op without key, validates custom flags, and runs only the key check against local fake server', async t => {
  const fake = await startFakeJev();
  t.after(() => fake.close());

  const [noKey, missingCustom, checkOnly] = await Promise.all([
    runScript(liveCheckScriptPath, ['--check-only']),
    runScript(liveCheckScriptPath, ['--provider', 'custom', '--check-only'], { JEV_CUSTOM_API_KEY: FAKE_KEY }),
    runScript(liveCheckScriptPath, ['--check-only'], { JEV_API_KEY: FAKE_KEY, JEV_BASE_URL: fake.baseUrl }),
  ]);

  assert.equal(noKey.code, 0, noKey.out);
  assert.match(noKey.out, /JEV_API_KEY is not set: nothing was done/);

  assert.equal(missingCustom.code, 2, missingCustom.out);
  assert.match(missingCustom.out, /--endpoint/);
  assert.match(missingCustom.out, /--model/);

  assert.equal(checkOnly.code, 0, checkOnly.out);
  assert.match(checkOnly.out, /OK\s+key check: the key is valid/);
  assert.equal(fake.requests.length, 1, '--check-only must send only the single key-check request');
  assert.ok(!checkOnly.out.includes(FAKE_KEY), 'must never print the key');
});

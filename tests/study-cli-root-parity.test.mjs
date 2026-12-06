import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { StudyService } from '../lib/service.js';
import { resolveLibraryRoot } from '../scripts/study-cli.mjs';

const execFileAsync = promisify(execFile);
const STUDY_CLI = fileURLToPath(new URL('../scripts/study-cli.mjs', import.meta.url));

async function createSeededLibrary(root, courseName) {
  const service = new StudyService(root);
  try {
    await service.call('course.save', { name: courseName });
  } finally {
    await service.dispose();
  }
}

async function runCli(args, { cwd, env = {} } = {}) {
  const cleanEnv = { ...process.env };
  delete cleanEnv.STUDYHUB_ROOT;
  delete cleanEnv.STUDYHUB_LIBRARY;
  Object.assign(cleanEnv, env);
  const { stdout } = await execFileAsync(process.execPath, [STUDY_CLI, ...args], {
    cwd,
    env: cleanEnv,
    windowsHide: true,
  });
  return stdout;
}

async function cliRoot(args, opts) {
  return JSON.parse(await runCli(['root', ...args], opts)).root;
}

async function cliSnapshotCourses(args, opts) {
  const snap = JSON.parse(await runCli(['call', 'snapshot', ...args], opts));
  return (snap.courses || []).map((course) => course.name);
}

test('study-cli --cwd detects direct Desktop/TUI library via workspaceLibrary and appends .dsh-study for plain workspaces', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'study-cli-parity-cwd-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const directLib = join(dir, 'StudyHub');
  await createSeededLibrary(directLib, 'Linear Algebra');

  const plainWorkspace = join(dir, 'fresh-workspace');
  await mkdir(plainWorkspace, { recursive: true });
  // Binding without `root` (e.g. model-only override) must still fall through to workspaceLibrary(cwd)
  await writeFile(join(directLib, '.dsh-study-binding.json'), JSON.stringify({ model: 'gpt-5' }), 'utf8');

  const [directRoot, courses, plainRoot] = await Promise.all([
    cliRoot(['--cwd', directLib], { cwd: dir }),
    cliSnapshotCourses(['--cwd', directLib], { cwd: dir }),
    cliRoot(['--cwd', plainWorkspace], { cwd: dir }),
  ]);

  assert.equal(directRoot, directLib);
  assert.deepEqual(courses, ['Linear Algebra']);
  assert.equal(plainRoot, join(plainWorkspace, '.dsh-study'));
});

test('study-cli honors STUDYHUB_LIBRARY for both direct libraries and DSH workspace folders', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'study-cli-parity-env-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const directLib = join(dir, 'StudyHub');
  const dshWorkspace = join(dir, 'dsh-project');
  const nestedLib = join(dshWorkspace, '.dsh-study');
  const unrelatedCwd = join(dir, 'unrelated');

  await Promise.all([
    createSeededLibrary(directLib, 'Operating Systems'),
    createSeededLibrary(nestedLib, 'Compilers'),
    mkdir(unrelatedCwd, { recursive: true }),
  ]);

  const [directRoot, directCourses, nestedRoot, nestedCourses] = await Promise.all([
    cliRoot(['--cwd', unrelatedCwd], { cwd: dir, env: { STUDYHUB_LIBRARY: directLib } }),
    cliSnapshotCourses(['--cwd', unrelatedCwd], { cwd: dir, env: { STUDYHUB_LIBRARY: directLib } }),
    cliRoot(['--cwd', unrelatedCwd], { cwd: dir, env: { STUDYHUB_LIBRARY: dshWorkspace } }),
    cliSnapshotCourses(['--cwd', unrelatedCwd], { cwd: dir, env: { STUDYHUB_LIBRARY: dshWorkspace } }),
  ]);

  assert.equal(directRoot, directLib);
  assert.deepEqual(directCourses, ['Operating Systems']);
  assert.equal(nestedRoot, nestedLib);
  assert.deepEqual(nestedCourses, ['Compilers']);
});

test('study-cli unwraps existing .dsh-study workspaces on explicit roots and preserves direct or empty roots', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'study-cli-parity-unwrap-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const dshWorkspace = join(dir, 'dsh-ws');
  const nestedLib = join(dshWorkspace, '.dsh-study');
  const bothLib = join(dir, 'both-direct-and-nested');
  const emptyDir = join(dir, 'brand-new-empty');
  const emptyNestedDir = join(dir, 'empty-dot-dsh-only');
  const nonexistentDir = join(dir, 'not-created-yet');
  const boundCwd = join(dir, 'bound-ws');

  await Promise.all([
    createSeededLibrary(nestedLib, 'Distributed Systems'),
    createSeededLibrary(bothLib, 'Direct Course'),
    createSeededLibrary(join(bothLib, '.dsh-study'), 'Shadowed Nested Course'),
    mkdir(emptyDir, { recursive: true }),
    mkdir(join(emptyNestedDir, '.dsh-study'), { recursive: true }),
    mkdir(boundCwd, { recursive: true }),
  ]);
  await writeFile(join(boundCwd, '.dsh-study-binding.json'), JSON.stringify({ root: '../dsh-ws' }), 'utf8');

  const [flagUnwrapped, flagCourses, boundUnwrapped, bothCourses, emptyRoot] = await Promise.all([
    cliRoot(['--root', dshWorkspace], { cwd: dir }),
    cliSnapshotCourses(['--root', dshWorkspace], { cwd: dir }),
    cliRoot(['--cwd', boundCwd], { cwd: dir }),
    cliSnapshotCourses(['--root', bothLib], { cwd: dir }),
    cliRoot(['--root', emptyDir], { cwd: dir }),
  ]);

  assert.equal(flagUnwrapped, nestedLib);
  assert.deepEqual(flagCourses, ['Distributed Systems']);
  assert.equal(boundUnwrapped, nestedLib);
  assert.deepEqual(bothCourses, ['Direct Course']);
  assert.equal(emptyRoot, emptyDir);

  // Additional explicit-root edge variants verified through resolveLibraryRoot directly
  assert.equal(await resolveLibraryRoot({ cwd: dir, env: { STUDYHUB_ROOT: dshWorkspace } }), nestedLib);
  assert.equal(await resolveLibraryRoot({ root: bothLib, cwd: dir, env: {} }), bothLib);
  assert.equal(await resolveLibraryRoot({ root: emptyNestedDir, cwd: dir, env: {} }), emptyNestedDir);
  assert.equal(await resolveLibraryRoot({ root: nonexistentDir, cwd: dir, env: {} }), nonexistentDir);
  assert.equal(await resolveLibraryRoot({ cwd: dir, env: { STUDYHUB_LIBRARY: emptyDir } }), emptyDir);
});

test('study-cli enforces precedence: --root > STUDYHUB_ROOT > STUDYHUB_LIBRARY > binding > workspaceLibrary(cwd)', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'study-cli-parity-order-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const flagRoot = join(dir, 'tier1-flag');
  const envRoot = join(dir, 'tier2-env-root');
  const envLibrary = join(dir, 'tier3-env-library');
  const boundRoot = join(dir, 'tier4-binding');
  const cwdLib = join(dir, 'tier5-cwd-direct');

  await Promise.all([
    createSeededLibrary(flagRoot, 'Tier 1'),
    createSeededLibrary(envRoot, 'Tier 2'),
    createSeededLibrary(envLibrary, 'Tier 3'),
    createSeededLibrary(boundRoot, 'Tier 4'),
    createSeededLibrary(cwdLib, 'Tier 5'),
  ]);
  await writeFile(join(cwdLib, '.dsh-study-binding.json'), JSON.stringify({ root: boundRoot }), 'utf8');

  const [t1, t2, t3, t4] = await Promise.all([
    cliRoot(['--cwd', cwdLib, '--root', flagRoot], {
      cwd: dir,
      env: { STUDYHUB_ROOT: envRoot, STUDYHUB_LIBRARY: envLibrary },
    }),
    cliRoot(['--cwd', cwdLib], {
      cwd: dir,
      env: { STUDYHUB_ROOT: envRoot, STUDYHUB_LIBRARY: envLibrary },
    }),
    // Whitespace-only STUDYHUB_ROOT falls through to STUDYHUB_LIBRARY
    cliRoot(['--cwd', cwdLib], {
      cwd: dir,
      env: { STUDYHUB_ROOT: '   ', STUDYHUB_LIBRARY: envLibrary },
    }),
    cliRoot(['--cwd', cwdLib], { cwd: dir }),
  ]);

  assert.equal(t1, flagRoot);
  assert.equal(t2, envRoot);
  assert.equal(t3, envLibrary);
  assert.equal(t4, boundRoot);

  await rm(join(cwdLib, '.dsh-study-binding.json'));
  assert.equal(await cliRoot(['--cwd', cwdLib], { cwd: dir }), cwdLib);
});

test('study-cli expands leading ~, ~/..., and ~\\... across flags, env vars, and binding without mangling ~user', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'study-cli-parity-tilde-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const fakeHome = join(dir, 'fake-home');
  const directLib = join(fakeHome, 'Documents', 'StudyHub');
  const dshWorkspace = join(fakeHome, 'dsh-ws');
  const nestedLib = join(dshWorkspace, '.dsh-study');
  const boundCwd = join(dir, 'caller-cwd');

  await Promise.all([
    createSeededLibrary(directLib, 'Computer Networks'),
    createSeededLibrary(nestedLib, 'Database Internals'),
    mkdir(boundCwd, { recursive: true }),
  ]);
  await writeFile(join(boundCwd, '.dsh-study-binding.json'), JSON.stringify({ root: '~/Documents/StudyHub' }), 'utf8');

  const homeEnv = { HOME: fakeHome, USERPROFILE: fakeHome };

  const [flagCourses, winTildeRoot, cwdTildeRoot, envLibRoot, bindingRoot, otherUserRoot] = await Promise.all([
    cliSnapshotCourses(['--root=~/Documents/StudyHub'], { cwd: dir, env: homeEnv }),
    cliRoot(['--root=~\\Documents\\StudyHub'], { cwd: dir, env: homeEnv }),
    cliRoot(['--cwd=~/Documents/StudyHub'], { cwd: dir, env: homeEnv }),
    cliRoot([], { cwd: dir, env: { ...homeEnv, STUDYHUB_LIBRARY: '~/Documents/StudyHub' } }),
    cliRoot(['--cwd', boundCwd], { cwd: dir, env: homeEnv }),
    cliRoot(['--root=~otheruser/StudyHub', '--cwd', boundCwd], { cwd: dir, env: homeEnv }),
  ]);

  assert.deepEqual(flagCourses, ['Computer Networks']);
  assert.equal(winTildeRoot, directLib);
  assert.equal(cwdTildeRoot, directLib);
  assert.equal(envLibRoot, directLib);
  assert.equal(bindingRoot, directLib);
  // ~otheruser/... must NOT be rewritten under fakeHome
  assert.equal(otherUserRoot, join(boundCwd, '~otheruser', 'StudyHub'));

  // Additional tilde edge cases (bare ~, ~//..., mixed ~/...\..., STUDYHUB_ROOT=~/dsh-ws)
  const getHome = () => fakeHome;
  assert.equal(await resolveLibraryRoot({ root: '~', cwd: dir, env: {}, getHome }), fakeHome);
  assert.equal(await resolveLibraryRoot({ root: '~//Documents/StudyHub', cwd: dir, env: {}, getHome }), directLib);
  assert.equal(await resolveLibraryRoot({ root: '~/Documents\\StudyHub', cwd: dir, env: {}, getHome }), directLib);
  assert.equal(await resolveLibraryRoot({ cwd: dir, env: { STUDYHUB_ROOT: '~/dsh-ws' }, getHome }), nestedLib);
});

test('study-cli parses UTF-8 BOM .dsh-study-binding.json and fails closed on null or array binding files', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'study-cli-parity-binding-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const directLib = join(dir, 'StudyHub');
  await createSeededLibrary(directLib, 'Computer Architecture');

  const bomCwd = join(dir, 'bom-ws');
  const nullCwd = join(dir, 'null-ws');
  const arrayCwd = join(dir, 'array-ws');
  await Promise.all([
    mkdir(bomCwd, { recursive: true }),
    mkdir(nullCwd, { recursive: true }),
    mkdir(arrayCwd, { recursive: true }),
  ]);

  await Promise.all([
    writeFile(join(bomCwd, '.dsh-study-binding.json'), `\ufeff${JSON.stringify({ root: directLib })}`, 'utf8'),
    writeFile(join(nullCwd, '.dsh-study-binding.json'), 'null', 'utf8'),
    writeFile(join(arrayCwd, '.dsh-study-binding.json'), '[]', 'utf8'),
  ]);

  assert.equal(await cliRoot(['--cwd', bomCwd], { cwd: dir }), directLib);
  await assert.rejects(
    runCli(['root', '--cwd', nullCwd], { cwd: dir }),
    (err) => err.code === 1 && /expected a JSON object/.test(err.stderr),
  );
  await assert.rejects(
    runCli(['root', '--cwd', arrayCwd], { cwd: dir }),
    (err) => err.code === 1 && /expected a JSON object/.test(err.stderr),
  );
});

test('study-cli --help documents STUDYHUB_LIBRARY, workspace root resolution, and pack flags', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'study-cli-parity-help-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const out = await runCli(['--help'], { cwd: dir });
  assert.match(out, /STUDYHUB_ROOT\s*->\s*STUDYHUB_LIBRARY/);
  assert.match(out, /direct library|\.dsh-study/i);
  assert.match(out, /pack\b.*--include-mastered.*--raw <field>.*--cwd <dir>/);
});

test('study-cli pack honors --include-mastered and --raw markdown against a real library', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'study-cli-parity-pack-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const libDir = join(dir, 'StudyHub');
  const service = new StudyService(libDir);
  let cardIds;
  try {
    await service.call('source.add', {
      id: 'src-cli-pack-1',
      title: 'CLI Pack Source',
      courses: ['Algorithms'],
      text: 'Binary search takes O(log n) time on sorted arrays. Merge sort takes O(n log n) time.',
    });
    await service.call('deck.import', {
      course: 'Algorithms',
      text: JSON.stringify({
        title: 'Complexity',
        course: 'Algorithms',
        cards: [
          {
            id: 'c-bsearch',
            kind: 'flashcard',
            topic: 'Search',
            objective: 'Know binary search complexity',
            prompt: 'Time complexity of binary search?',
            answer: 'O(log n)',
            citations: [{ sourceId: 'src-cli-pack-1', quote: 'Binary search takes O(log n) time on sorted arrays.' }],
          },
          {
            id: 'c-msort',
            kind: 'flashcard',
            topic: 'Sort',
            objective: 'Know merge sort complexity',
            prompt: 'Time complexity of merge sort?',
            answer: 'O(n log n)',
            citations: [{ sourceId: 'src-cli-pack-1', quote: 'Merge sort takes O(n log n) time.' }],
          },
        ],
      }),
    });
    const deck = (await service.store.read()).decks.find((d) => d.title === 'Complexity');
    cardIds = deck.cards.map((c) => c.id);
    await service.call('card.review.batch', {
      items: [{ cardId: cardIds[0], grade: 5, evidence: 'Explained binary search complexity accurately' }],
    });
  } finally {
    await service.dispose();
  }

  const [masteredId, newId] = cardIds;
  const defaultPack = JSON.parse(await runCli(['pack', '--only', 'cram', '--lang', 'en', '--root', libDir], { cwd: dir }));
  assert.equal(defaultPack.count, 1);
  assert.equal(defaultPack.totalAvailable, 2);
  assert.deepEqual(defaultPack.cards.map((c) => c.cardId), [newId]);

  const withMastered = JSON.parse(await runCli(['pack', '--only', 'cram', '--include-mastered', '--lang', 'en', '--root', libDir], { cwd: dir }));
  assert.equal(withMastered.count, 2);
  assert.ok(withMastered.cards.some((c) => c.cardId === masteredId));

  const rawMarkdown = await runCli(['pack', '--only', 'cram', '--include-mastered', '--raw', 'markdown', '--lang', 'en', '--root', libDir], { cwd: dir });
  assert.match(rawMarkdown, /^# /);
  assert.ok(rawMarkdown.includes(`[${masteredId}]`), 'raw markdown must include mastered card anchor');
  assert.ok(rawMarkdown.includes(`[${newId}]`), 'raw markdown must include new card anchor');
});

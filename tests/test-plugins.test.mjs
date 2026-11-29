import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { listTestFiles, parseTestArgs, repoRoot } from '../scripts/qa/test-schedule.mjs';
import { buildReverseDependencyGraph, CORE_GUARDRAIL_TESTS } from '../scripts/qa/test-smart.mjs';
import { matchesPattern, pluginConsumers, readPluginManifest, readTestSideFiles, selectPluginTests } from '../scripts/qa/test-plugins.mjs';

/* `--plugin=audio` (#1929) replays one changed path at a time against the real repository. A change inside the plugin runs every test of the
   plugin, a change of its public surface adds the consumers, and anything shared or unknown runs the full suite: it may run too much, never too little. */

const manifest = await readPluginManifest();
const allTestKeys = (await listTestFiles(join(repoRoot, 'tests'))).map(file => `tests/${file.split(/[\\/]/).at(-1)}`);
const reverseGraph = await buildReverseDependencyGraph(repoRoot);
const testSide = await readTestSideFiles(repoRoot);
const select = (changedPaths, extra = {}) => selectPluginTests({ plugin: 'audio', manifest, changedPaths, allTestKeys, reverseGraph, testSide,
  exists: path => existsSync(join(repoRoot, path)), ...extra });

const OWN = ['tests/audio-ogg.test.mjs', 'tests/audio-ogg-ffmpeg.test.mjs', 'tests/audio-batch.runtime.test.mjs', 'tests/unified-runtime-audio-contract.test.mjs'];
// Cross-plugin scenarios that a split by file name would miss.
const SCENARIOS = ['tests/generation-lifecycle.test.mjs', 'tests/plugin-composition.test.mjs', 'tests/context-standalone.test.mjs'];

test('the manifest names only things that exist', () => {
  for (const [name, entry] of Object.entries(manifest)) {
    for (const file of [...entry.contracts, ...entry.composition, ...Object.keys(entry.scenarios)]) {
      assert.ok(existsSync(join(repoRoot, file)), `${name}: ${file}`);
    }
    for (const pattern of entry.tests) assert.ok(allTestKeys.some(key => matchesPattern(pattern, key)), `${name}: ${pattern} matches no test`);
    for (const file of entry.contracts) assert.ok(entry.sources.some(pattern => matchesPattern(pattern, file)), `${name}: contract ${file} is not an owned source`);
  }
});

test('a pattern is a file, a folder ending in /, or one name with *', () => {
  assert.ok(matchesPattern('lib/audio-*.js', 'lib/audio-ogg.js'));
  assert.ok(!matchesPattern('lib/audio-*.js', 'lib/audio-template/x.js'), 'a star stays inside one name');
  assert.ok(matchesPattern('lib/contexts/audio/', 'lib/contexts/audio/jobs/view.js'));
  assert.ok(!matchesPattern('lib/contexts/audio/', 'lib/contexts/audio-extra/view.js'));
  assert.ok(!matchesPattern('lib/plugins/audio.js', 'lib/plugins/audioXjs'));
});

test('a change inside the plugin runs every test of the plugin, slow ones and scenarios included', () => {
  const picked = select(['lib/audio-ogg.js']);
  assert.equal(picked.full, false, picked.fullReasons.join('; '));
  assert.deepEqual(picked.changes, [{ path: 'lib/audio-ogg.js', kind: 'internal' }]);
  for (const key of [...OWN, ...SCENARIOS, ...CORE_GUARDRAIL_TESTS]) assert.ok(picked.selected.includes(key), key);
  assert.ok(!picked.selected.includes('tests/ask-prompt.test.mjs'));
  assert.ok(picked.selected.length < allTestKeys.length / 3, `${picked.selected.length} of ${allTestKeys.length}`);
  assert.ok(picked.selected.every(key => picked.reasons.get(key)), 'every selected file says why');
});

test('with nothing changed the entry runs the whole plugin', () => {
  const picked = select([]);
  assert.equal(picked.full, false);
  for (const key of [...OWN, ...SCENARIOS, ...CORE_GUARDRAIL_TESTS]) assert.ok(picked.selected.includes(key), key);
});

test('a changed source also brings the tests that reach it through modules outside the plugin', () => {
  const plugin = select([]).selected, picked = select(['lib/audio-ogg.js']);
  for (const key of plugin) assert.ok(picked.selected.includes(key), key);
  // lib/audio-ogg.js -> lib/audio-file.js -> lib/groq.js -> the host: this test names no audio action and imports no audio source.
  assert.ok(!plugin.includes('tests/web-gemini.test.mjs'));
  assert.ok(picked.selected.includes('tests/web-gemini.test.mjs'));
  assert.equal(picked.reasons.get('tests/web-gemini.test.mjs'), 'imports:lib/audio-ogg.js');
});

test('the consumers come from the runtime contracts', () => {
  assert.deepEqual(pluginConsumers('audio'), ['jobs', 'library']);
});

test('a change of the public surface adds the tests of the consumers', () => {
  const plugin = select([]).selected;
  for (const path of ['lib/contexts/audio/operations.js', 'lib/contexts/audio/jobs/view.js', 'lib/contexts/audio/jobs/single-import.js']) {
    const picked = select([path]);
    assert.equal(picked.full, false, `${path}: ${picked.fullReasons.join('; ')}`);
    assert.equal(picked.changes[0].kind, 'contract', path);
    for (const key of plugin) assert.ok(picked.selected.includes(key), `${path} keeps ${key}`);
    for (const key of ['tests/job-status.test.mjs', 'tests/job-archive-contract.test.mjs']) assert.ok(picked.selected.includes(key), `${path} adds the consumer test ${key}`);
    assert.ok(picked.selected.length > plugin.length);
    assert.match(picked.notes.join('\n'), /tui:test/);
  }
});

test('a shared, unowned or unreadable change runs the full suite', () => {
  const cases = {
    'lib/audio-pool.js': 'used by the job scheduler',
    'lib/audio-settings.js': 'used by generation and the host entry',
    'lib/runtime/domain-contracts.js': 'public runtime',
    'lib/store.js': 'storage',
    'package-lock.json': 'lock file',
    'scripts/qa/run-tests.mjs': 'test runner',
    'tests/plugin-tests.json': 'the manifest itself',
    'ui/AudioImport.jsx': 'no plugin owns the interface yet',
    'lib/brand-new-module.js': 'unknown',
    'docs/audio-import.md': 'unknown',
    'tests/helpers/ui-module.mjs': 'a helper that tests outside the plugin use',
    'lib/audio-removed-module.js': 'a removed file: nobody can say who used it',
  };
  for (const [path, why] of Object.entries(cases)) {
    // One doubtful path is enough, next to a plainly internal one.
    const picked = select(['lib/audio-ogg.js', path]);
    assert.equal(picked.full, true, `${path} (${why})`);
    assert.ok(picked.fullReasons.some(reason => reason.startsWith(`${path}:`)), `${path}: ${picked.fullReasons.join('; ')}`);
    assert.deepEqual(picked.selected, [...allTestKeys].sort(), path);
  }
});

test('when git cannot say what changed, the full suite runs', () => {
  const picked = select(null, { changeError: 'no merge base with origin/main' });
  assert.equal(picked.full, true);
  assert.match(picked.fullReasons[0], /no merge base/);
});

test('a changed test, a plugin helper and a changelog fragment need no full run', () => {
  const picked = select(['tests/ask-prompt.test.mjs', 'tests/helpers/audio-fakes.mjs', 'changes/unreleased/x.en.md']);
  assert.equal(picked.full, false, picked.fullReasons.join('; '));
  assert.ok(picked.selected.includes('tests/ask-prompt.test.mjs'), 'a changed test runs, whoever owns it');
  assert.ok(picked.selected.includes('tests/changelog-fragments.test.mjs'));
});

test('a change under packages/ runs the root suite and names the tests this command does not run', () => {
  const picked = select(['packages/studyhub-tui/src/App.tsx']);
  assert.equal(picked.full, true);
  assert.match(picked.notes.join('\n'), /packages\/studyhub-tui/);
});

test('an unknown plugin is an error, not an empty run', () => {
  assert.throws(() => select([], { plugin: 'bank' }), /audio/);
});

test('--plugin is scheduled by the ordered runner, in both spellings', () => {
  assert.deepEqual(parseTestArgs(['--plugin=audio', '--list', '--explain']), { files: false, ordered: true });
  assert.deepEqual(parseTestArgs(['--plugin', 'audio']), { files: false, ordered: true });
});

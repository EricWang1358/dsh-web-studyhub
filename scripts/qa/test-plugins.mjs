/* `--plugin=NAME` (#1929): which test files a change needs when one plugin owns it, from tests/plugin-tests.json and the imports.
   - every changed path inside the plugin: the core guardrails and every test of the plugin, slow ones included, plus the tests that reach a
     changed source through the imports;
   - the plugin's public surface (a listed contract, or a file only the composition root registers): the same, plus the tests of its consumers;
   - anything shared, removed, unknown or unreadable: the full suite. When in doubt, more runs.
   A plugin's tests are the ones its entry names (file patterns and cross-plugin scenarios) and every test that, itself or through a file under
   tests/, refers to one of its sources, names one of its actions or reads one of its records: a new test needs no new line here.
   Free of node:child_process like test-smart.mjs; the changed paths come from test-smart-git.mjs. */
import { readFile, readdir } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { actionGrants, reads } from '../../lib/runtime/domain-contracts.js';
import { CORE_GUARDRAIL_TESTS, extractLiteralPathRefs, selectSmartTests } from './test-smart.mjs';
import { repoRoot } from './test-schedule.mjs';

export const pluginManifestFile = join(repoRoot, 'tests', 'plugin-tests.json');
export const readPluginManifest = async (file = pluginManifestFile) => JSON.parse(await readFile(file, 'utf8'));

const TEST_FILE_RE = /^tests\/[^/]+\.test\.mjs$/;
const CODE_RE = /\.(?:[cm]?[jt]sx?)$/;
const IMPORT_RE = /(?:\bfrom|\bimport)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g;
const escaped = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A file, a folder (ending in /) or one name with `*`. */
export function matchesPattern(pattern, path) {
  if (pattern.endsWith('/')) return path.startsWith(pattern);
  return new RegExp(`^${pattern.split('*').map(escaped).join('[^/]*')}$`).test(path);
}

/** The domains that use a plugin's domain, as the runtime declares it: they may call its actions or read its records. */
export function pluginConsumers(plugin) {
  const callers = Object.keys(actionGrants).filter(domain => actionGrants[domain][plugin]);
  const readers = Object.keys(reads).filter(domain => reads[domain].includes(plugin));
  return [...new Set([...callers, ...readers])].filter(domain => domain !== plugin).sort();
}

/** The code files under tests/ (test files, helpers and fixtures) with their text. */
export async function readTestSideFiles(root = repoRoot) {
  const paths = [];
  async function walk(dir) {
    for (const entry of await readdir(join(root, dir), { withFileTypes: true })) {
      if (entry.name === 'node_modules') continue;
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) await walk(path);
      else if (CODE_RE.test(entry.name)) paths.push(path);
    }
  }
  await walk('tests');
  const found = new Map();
  // Some thousands of files: read a few dozen at a time (one after another takes seconds on Windows).
  for (let at = 0; at < paths.length; at += 64) {
    const part = paths.slice(at, at + 64);
    const texts = await Promise.all(part.map(path => readFile(join(root, path), 'utf8')));
    part.forEach((path, i) => found.set(path, texts[i]));
  }
  return found;
}

/** What each file under tests/ refers to: relative imports and quoted repository paths (`new URL('../lib/x.js', ...)`, `loadUi` contents). */
function referencesOf(testSide) {
  return new Map([...testSide].map(([path, text]) => {
    const imports = [...text.matchAll(IMPORT_RE)].map(match => posix.join(posix.dirname(path), match[1]));
    return [path, [...imports, ...extractLiteralPathRefs(text, path)]];
  }));
}

/** The files under tests/ that match `wanted(reference)` or `mention`, and every file under tests/ that refers to one of those. */
function reaching(testSide, references, wanted, mention) {
  const hit = new Set([...testSide].filter(([path, text]) => references.get(path).some(wanted) || mention?.test(text)).map(([path]) => path));
  for (let grew = true; grew;) {
    grew = false;
    for (const [path, refs] of references) {
      if (!hit.has(path) && refs.some(ref => hit.has(ref))) { hit.add(path); grew = true; }
    }
  }
  return hit;
}

function mentionOf(actions = [], records = []) {
  const parts = [...actions.map(prefix => `['"\`]${escaped(prefix)}[a-z]`), ...records.map(name => `\\b${escaped(name)}\\b`)];
  return parts.length ? new RegExp(parts.join('|')) : null;
}

/**
 * `changedPaths`: repository paths, or null when nobody can say what changed (`changeError` says why).
 * Returns { full, fullReasons, changes: [{path, kind}], selected, reasons: Map(test -> why), notes }.
 */
export function selectPluginTests({ plugin, manifest, changedPaths, changeError = '', allTestKeys, reverseGraph, testSide, exists }) {
  if (!Object.hasOwn(manifest, plugin)) throw new Error(`Unknown plugin "${plugin}": tests/plugin-tests.json knows ${Object.keys(manifest).join(', ')}`);
  const entry = manifest[plugin];
  const owned = path => entry.sources.some(pattern => matchesPattern(pattern, path));
  const references = referencesOf(testSide);
  const available = new Set(allTestKeys);
  const reasons = new Map();
  const add = (key, why) => { if (available.has(key) && !reasons.has(key)) reasons.set(key, why); };

  for (const key of allTestKeys) if (entry.tests.some(pattern => matchesPattern(pattern, key))) add(key, `${plugin} test`);
  for (const [key, why] of Object.entries(entry.scenarios)) add(key, `scenario: ${why}`);
  for (const key of reaching(testSide, references, owned)) add(key, `uses a source of ${plugin}`);
  for (const key of reaching(testSide, references, () => false, mentionOf(entry.actions, entry.records))) add(key, `names an action or record of ${plugin}`);
  const members = new Set(reasons.keys());
  for (const key of CORE_GUARDRAIL_TESTS) add(key, 'core');

  const fullReasons = [], changes = [], notes = [], ownedChanges = [], contracts = [], contractUsers = new Set();
  const full = (path, why) => { changes.push({ path, kind: 'full' }); fullReasons.push(`${path}: ${why}`); };
  if (changedPaths === null) fullReasons.push(`what changed is not known (${changeError || 'no reason given'})`);
  for (const path of changedPaths || []) {
    if (/^changes\/unreleased\/[^/]+\.md$/.test(path)) changes.push({ path, kind: 'covered' }); // tests/changelog-fragments.test.mjs, a core one
    else if (path.startsWith('packages/')) {
      const name = path.split('/')[1];
      notes.push(`NOT run by this command: the own tests of packages/${name}${name === 'studyhub-tui' ? ' (npm run tui:test)' : ''}`);
      full(path, 'a separate package');
    } else if (TEST_FILE_RE.test(path)) {
      changes.push({ path, kind: 'test' });
      add(path, 'changed-test');
      for (const key of reaching(testSide, references, ref => ref === path)) add(key, `imports the changed ${path}`);
    } else if (path.startsWith('tests/helpers/') && exists(path)) {
      const users = [...reaching(testSide, references, ref => ref === path)].filter(key => available.has(key));
      const others = users.filter(key => !members.has(key));
      if (users.length && !others.length) changes.push({ path, kind: 'helper' });
      else full(path, users.length ? `${others.length} test(s) outside ${plugin} use this helper` : 'no test is seen to use this helper');
    } else if (owned(path)) {
      if (!exists(path)) { full(path, 'removed: nobody can say who used it'); continue; }
      const importers = [...reverseGraph.get(path) || []].filter(from => !from.startsWith('tests/'));
      const outside = importers.filter(from => !owned(from));
      const registeredOnly = outside.length > 0 && outside.every(from => entry.composition.includes(from));
      if (entry.contracts.includes(path) || registeredOnly) {
        changes.push({ path, kind: 'contract' });
        contracts.push(path);
        for (const from of outside) contractUsers.add(from);
      } else if (outside.length) { full(path, `shared: also imported by ${outside.sort().join(', ')}`); continue; }
      else if (!importers.length) { full(path, 'no import of it can be read, so its users are unknown'); continue; }
      else changes.push({ path, kind: 'internal' });
      ownedChanges.push(path);
    } else full(path, `not a source the ${plugin} plugin owns`);
  }

  if (contracts.length) {
    const consumers = pluginConsumers(plugin);
    const consumed = ref => contractUsers.has(ref) || consumers.some(domain => ref.startsWith(`lib/contexts/${domain}/`));
    for (const key of reaching(testSide, references, consumed)) add(key, `consumer (${consumers.join(', ')} or an importer)`);
    for (const key of reaching(testSide, references, () => false, mentionOf(entry.contractActions))) add(key, 'consumer: names a job action');
    for (const command of entry.alsoRun || []) notes.push(`The public surface changed; NOT run by this command: ${command}`);
  }
  if (ownedChanges.length) {
    // Also what test:smart's walk up the imports finds, with no cap and slow files included: tests that reach the change through a module outside the plugin.
    const affected = selectSmartTests({ changedPaths: ownedChanges, allTestKeys, reverseGraph, includeSlow: true, maxAffected: Infinity });
    for (const key of affected.selected) add(key, affected.reasons.get(key));
  }
  if (fullReasons.length) {
    notes.push('The full root suite does not include the packages\' own tests (npm run tui:test for packages/studyhub-tui).');
    const selected = [...allTestKeys].sort();
    return { full: true, fullReasons, changes, notes, selected, reasons: new Map(selected.map(key => [key, 'full suite'])) };
  }
  return { full: false, fullReasons, changes, notes, selected: [...reasons.keys()].sort(), reasons };
}

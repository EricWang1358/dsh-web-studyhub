import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const checkout = await realpath(fileURLToPath(new URL('../../', import.meta.url)));
const work = await mkdtemp(join(await realpath(tmpdir()), 'studyhub-core-install-'));
const app = join(work, 'checkout');
const manifest = ['package.json', 'package-lock.json', 'lib', 'references', 'experiments/core', 'scripts/fake-model.mjs'];
const env = { ...process.env, NODE_PATH: '', NODE_OPTIONS: '' };

try {
  const fromCheckout = relative(checkout, app);
  assert.ok(isAbsolute(fromCheckout) || fromCheckout.split(sep)[0] === '..', 'the probe must run outside the source checkout');
  const tracked = execFileSync('git', ['ls-files', '-z', '--', ...manifest], { cwd: checkout, encoding: 'utf8' })
    .split('\0').filter(Boolean);
  for (const file of tracked) {
    const target = join(app, file);
    await mkdir(dirname(target), { recursive: true });
    await cp(join(checkout, file), target);
  }

  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  execFileSync(npm, ['ci', '--offline', '--omit=dev', '--legacy-peer-deps', '--ignore-scripts', '--no-audit', '--no-fund'],
    { cwd: app, env, stdio: 'inherit', shell: process.platform === 'win32' });
  const installed = await readdir(join(app, 'node_modules'), { recursive: true });
  assert.ok(installed.every(path => !/(?:^|[/\\])@deepseek-ai[/\\][^/\\]+[/\\]package\.json$/.test(path)),
    'the isolated production install must contain no DSH peer packages');

  const graphPath = join(work, 'imports.json');
  const reopenPath = join(work, 'reopen-imports.json');
  const stdout = execFileSync(process.execPath, ['--import', './experiments/core/without-dsh.mjs', './experiments/core/example.mjs'],
    { cwd: app, env: { ...env, STUDYHUB_CORE_GRAPH: graphPath, STUDYHUB_CORE_REOPEN_GRAPH: reopenPath }, encoding: 'utf8' });
  const { fakeModelCalls, ...result } = JSON.parse(stdout);
  assert.deepEqual(result, { importedSources: 1, generatedCards: 1, publishedCards: 1, reviewedCards: 1, repetitions: 1, reopenedCards: 1 });
  assert.ok(fakeModelCalls > 0, 'the example must use the injected model');
  const graph = JSON.parse(await readFile(graphPath, 'utf8'));
  const targets = new Set(graph.map(([, , target]) => target));
  for (const required of ['lib/service.js', 'lib/contexts/bank/api.js', 'lib/sm2.js', 'scripts/fake-model.mjs']) {
    assert.ok(targets.has(required), 'the runtime graph must reach ' + required);
  }
  const reopened = JSON.parse(await readFile(reopenPath, 'utf8'));
  const readTargets = new Set(reopened.map(([, , target]) => target));
  for (const required of ['experiments/core/reopen.mjs', 'lib/service.js', 'lib/contexts/bank/api.js', 'lib/store.js']) {
    assert.ok(readTargets.has(required), 'the fresh process must read through ' + required);
  }
  assert.ok(!readTargets.has('scripts/fake-model.mjs'), 'reading the saved review requires no injected model');
  for (const modules of [targets, readTargets]) assert.ok(!modules.has('lib/host.js'), 'the example must run without the plugin host');
  console.log(JSON.stringify({ ...result, fakeModelCalls, importEdges: graph.length, resolvedModules: targets.size,
    reopenEdges: reopened.length, reopenModules: readTargets.size }, null, 2));
} finally {
  await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';

// Runs a shipped sidecar with a disposable profile. The PowerShell probe separately proves MSI registration.
const [mode, executable, profile, receipt] = process.argv.slice(2);
assert.ok(['write', 'read'].includes(mode) && [executable, profile, receipt].every(path => path && isAbsolute(path)),
  'Expected write|read, packaged app path, scratch profile and receipt');
const home = join(profile, 'UserProfile');
const library = join(home, 'Documents', 'StudyHub');
const runtime = join(dirname(executable), 'resources', 'runtime');
const node = join(runtime, 'node.exe');
const sidecar = join(runtime, 'packages', 'studyhub-desktop', 'entry', 'sidecar.mjs');
const windows = process.env.SystemRoot;
assert.ok(windows && isAbsolute(windows), 'Windows SystemRoot is required');
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
  /^(SystemRoot|WINDIR|SystemDrive|ComSpec|PATHEXT|PROCESSOR_ARCHITECTURE|ProgramFiles|ProgramFiles\(x86\)|ProgramW6432|CommonProgramFiles|OS|NUMBER_OF_PROCESSORS)$/i.test(name)));
Object.assign(env, {
  PATH: [join(windows, 'System32'), windows].join(';'),
  USERPROFILE: home, HOME: home, HOMEDRIVE: home.slice(0, 2), HOMEPATH: home.slice(2),
  APPDATA: join(profile, 'Roaming'), LOCALAPPDATA: join(profile, 'Local'),
  DSH_HOME: join(profile, 'DSH'), TEMP: join(profile, 'Temp'), TMP: join(profile, 'Temp'),
  HTTP_PROXY: 'http://127.0.0.1:9', HTTPS_PROXY: 'http://127.0.0.1:9',
  NO_PROXY: '127.0.0.1,localhost', NODE_USE_ENV_PROXY: '1',
});
for (const path of [env.APPDATA, env.LOCALAPPDATA, env.DSH_HOME, env.TEMP, join(home, 'Documents')])
  await mkdir(path, { recursive: true });
const samePath = (a, b) => resolve(a).toLowerCase() === resolve(b).toLowerCase();
const title = 'Disposable Windows MSI JSON verification';
const prompt = 'Which card survived the install and restart?';
const answer = 'The synthetic flashcard in the isolated JSON library.';
const manifest = join(library, 'study-workspace.json');

async function withSidecar(work) {
  const token = randomBytes(32).toString('hex');
  const child = spawn(node, [sidecar], { cwd: dirname(executable), env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = createInterface({ input: child.stdout });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr = (stderr + chunk).slice(-4000); });
  child.stdin.on('error', () => {});
  const closed = once(child, 'close');
  child.stdin.write(JSON.stringify({ token }) + '\n');
  let failure = null;
  try {
    const port = await Promise.race([
      once(lines, 'line').then(([line]) => JSON.parse(line).port),
      closed.then(([code]) => { throw new Error('Packaged sidecar exited before readiness with ' + code); }),
      delay(45_000, null, { ref: false }).then(() => { throw new Error('Timed out waiting for packaged sidecar'); }),
    ]);
    assert.ok(Number.isInteger(port) && port > 0 && port <= 65535, 'Invalid loopback port');
    const call = async (action, args = {}) => {
      const resp = await fetch('http://127.0.0.1:' + port + '/api/call', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Study-Token': token },
        body: JSON.stringify({ action, args }), signal: AbortSignal.timeout(20_000),
      });
      const data = await resp.json();
      assert.ok(resp.ok && data.ok, action + ' failed, HTTP ' + resp.status + ': ' + JSON.stringify(data.error));
      return data.value;
    };
    const binding = await call('binding.get');
    assert.ok(samePath(binding.root, library) && binding.rootSource === 'default', 'Sidecar must use the scratch default library');
    assert.ok(samePath(binding.studyNodePath, node), 'Sidecar must use the registered product’s bundled Node');
    return await work(call);
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    lines.close();
    child.stdin.end();
    const status = await Promise.race([closed, delay(5000, null, { ref: false })]).catch(() => null);
    if (!status) {
      child.kill();
      await Promise.race([closed, delay(5000, null, { ref: false })]).catch(() => {});
      if (!failure) throw new Error('Packaged sidecar did not close on stdin EOF: ' + stderr);
    } else if (!failure) assert.equal(status[0], 0, stderr);
  }
}

const previous = mode === 'read' ? JSON.parse(await readFile(receipt, 'utf8')) : null;
const snapshot = await withSidecar(async call => {
  if (mode === 'write') {
    const empty = await call('snapshot');
    assert.equal(empty.revision, 0);
    assert.deepEqual(empty.decks, []);
    await call('desktop.library.confirm');
    await call('deck.import', { draft: false, text: JSON.stringify({ title, cards: [{
      kind: 'flashcard', topic: 'Storage', objective: 'Verify the JSON fixture', prompt, answer,
      explanation: 'This synthetic card should survive the release switch.',
    }] }) });
  }
  return call('export');
});
assert.equal(snapshot.revision, 1);
assert.equal(snapshot.decks.length, 1);
const deck = snapshot.decks[0];
assert.equal(deck.title, title);
assert.equal(deck.cards.length, 1);
assert.equal(deck.cards[0].prompt, prompt);
assert.equal(deck.cards[0].answer, answer);
const bytes = await readFile(manifest);
const disk = JSON.parse(bytes);
assert.equal(disk.version, 5);
assert.equal(disk.revision, snapshot.revision);
assert.ok(Array.isArray(disk.shards.decks) && disk.shards.decks.length === 1);
const shard = disk.shards.decks[0];
assert.match(shard, /^decks\/[A-Za-z0-9.-]+\.json$/u);
const shardBytes = await readFile(join(library, 'shards', shard));
assert.ok(shardBytes.includes(prompt) && shardBytes.includes(answer));
assert.ok(!(await readdir(library, { recursive: true })).some(name => /\.sqlite(?:3)?(?:-wal|-shm)?$|\.db$/iu.test(name)));
const sha = content => createHash('sha256').update(content).digest('hex');
const evidence = { revision: disk.revision, schema: disk.version, deckId: deck.id, cardId: deck.cards[0].id,
  manifestSha256: sha(bytes), shard, shardSha256: sha(shardBytes), defaultLibrary: relative(profile, library) };
if (mode === 'write') await writeFile(receipt, JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' });
else assert.deepEqual(evidence, previous, 'Reopens must preserve the card and exact library bytes');
console.log(JSON.stringify({ mode, ...evidence }));

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { createReplica, STRATEGIES } from '../experiments/sync/contract.mjs';
import { createJobQueue } from '../experiments/sync/job-queue.mjs';
import { simulate } from '../experiments/sync/simulate.mjs';

const run = promisify(execFile);

test('two offline processes converge on 1,000 card IDs after 100 edits each with duplicate and reordered delivery', async () => {
  for (const strategy of STRATEGIES) {
    const report = await simulate(strategy);
    assert.equal(report.operations, 1200);
    assert.equal(new Set(report.state.map(card => card.id)).size, 1000);
    assert.equal(report.state.filter(card => card.deleted).length, 10);
    const get = number => report.state.find(card => card.id === 'card-' + String(number).padStart(4, '0'));
    for (let index = 1; index <= 1000; index += 1) {
      const current = get(index);
      assert.ok(current, 'each initial ID is recoverable');
      if (index >= 91 && index <= 100) {
        assert.equal(current.deleted, true);
        assert.deepEqual(current.fields, {});
        const deleted = report.conflicts.find(item => item.cardId === current.id && item.reason === 'delete');
        assert.equal(deleted.previous.prompt, 'B prompt ' + index);
      } else if (index >= 81 && index <= 90) {
        assert.equal(current.fields.hint, 'A hint ' + index);
        if (strategy === 'lww') {
          assert.equal(current.fields.answer, undefined);
          const lost = report.conflicts.find(item => item.cardId === current.id && item.reason === 'lww-snapshot-replaced');
          assert.equal(lost.previous, 'B answer ' + index);
        } else {
          assert.equal(current.fields.answer, 'B answer ' + index);
        }
      } else {
        const expected = index <= 60 ? 'A prompt ' : index <= 80 && strategy !== 'queue' ? 'A prompt '
          : index <= 160 ? 'B prompt ' : 'Base ';
        assert.equal(current.fields.prompt, expected + index);
      }
    }
    const name = { lww: 'lww-overwrite', fieldMerge: 'field-merge-overwrite', queue: 'manual-queue' }[strategy];
    for (let index = 61; index <= 80; index += 1) {
      const found = report.conflicts.find(item => item.cardId === get(index).id && item.reason === name
        && item.previous === 'B prompt ' + index && item.next === 'A prompt ' + index);
      assert.ok(found, 'the losing and retained versions remain inspectable');
    }
  }
});

test('Lamport ordering uses stable ID ties, only conflicting field edits queue, and a resolution replays', () => {
  const a = createReplica('a', 'queue');
  a.edit('one', 'prompt', 'Base');
  const b = createReplica('b', 'queue', a.journal());
  const second = a.edit('one', 'prompt', 'A');
  assert.equal(a.project().conflicts.length, 0, 'sequential edits are not queued');
  const other = b.edit('one', 'prompt', 'B');
  assert.equal(second.clock, other.clock);
  b.receive(a.journal());
  a.receive(b.journal().reverse());
  assert.deepEqual(a.project(), b.project());
  const [conflict] = a.project().conflicts;
  assert.deepEqual([conflict.reason, conflict.previous, conflict.next], ['manual-queue', 'A', 'B']);
  assert.equal(a.project().state[0].fields.prompt, 'A');
  const chose = a.resolve(conflict, conflict.nextOpId);
  assert.ok(chose.clock > other.clock);
  b.receive([chose, chose]);
  assert.deepEqual(a.project(), b.project());
  assert.equal(b.project().state[0].fields.prompt, 'B');
  assert.equal(b.project().conflicts[0].resolvedBy, chose.opId);
});

test('collision refuses the entire delivery and a newer edit still cannot resurrect a tombstone', () => {
  const a = createReplica('a', 'fieldMerge');
  const first = a.edit('one', 'prompt', 'Base');
  const b = createReplica('b', 'fieldMerge', a.journal());
  const other = b.edit('two', 'prompt', 'Other');
  assert.throws(() => a.receive([other, { ...first, value: 'Wrong', snapshot: { prompt: 'Wrong' } }]), /Conflicting content/);
  assert.equal(a.journal().length, 1);
  a.remove('one');
  b.edit('two', 'hint', 'Increase clock');
  const newer = b.edit('one', 'answer', 'Late answer');
  a.receive([newer, newer]);
  assert.equal(a.project().state.find(card => card.id === 'one').deleted, true);
  assert.ok(a.project().conflicts.some(conflict => conflict.reason === 'update-after-delete' && conflict.next === 'Late answer'));
});

async function queueRoot(t) {
  const root = await mkdtemp(join(tmpdir(), 'studyhub-sync-job-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

const queueFile = new URL('../experiments/sync/job-queue.mjs', import.meta.url).href;
const childStep = `
  import { createJobQueue } from ${JSON.stringify(queueFile)};
  const [root, id, exit] = process.argv.slice(1);
  const queue = createJobQueue(root);
  const calls = [];
  const result = await queue.advance(id, async ({ input, stepId }) => {
    calls.push(stepId);
    return input.toUpperCase();
  });
  if (exit === 'terminate') process.exit(77);
  console.log(JSON.stringify({ calls, result }));
`;

test('committed checkpoints survive worker process termination and resume from the next stable step in a new process', async t => {
  const root = await queueRoot(t);
  const queue = createJobQueue(root);
  const initial = await queue.enqueue(['plan', 'author']);
  assert.equal((await queue.enqueue(['plan', 'author'])).id, initial.id);
  const args = ['--input-type=module', '--eval', childStep, root, initial.id];
  await assert.rejects(run(process.execPath, [...args, 'terminate']), error => error.code === 77);
  assert.deepEqual((await queue.inspect(initial.id)).checkpoints, [{ id: initial.id + ':0', value: 'PLAN' }]);
  const { stdout } = await run(process.execPath, args);
  const resumed = JSON.parse(stdout);
  assert.deepEqual(resumed.calls, [initial.id + ':1']);
  assert.equal(resumed.result.status, 'completed');
  assert.deepEqual(resumed.result.checkpoints.map(record => record.value), ['PLAN', 'AUTHOR']);
  const third = JSON.parse((await run(process.execPath, args)).stdout);
  assert.deepEqual(third.calls, []);
});

test('transient backoff uses its persisted policy and permanent errors never run again', async t => {
  const root = await queueRoot(t);
  let time = 100;
  const queue = createJobQueue(root, { now: () => time, baseDelayMs: 10 });
  const initial = await queue.enqueue(['one']);
  const attempts = [];
  const temporary = ({ stepId }) => {
    attempts.push(stepId);
    throw Object.assign(new Error('temporary fake response'), { code: 'TRANSIENT' });
  };
  const first = await queue.advance(initial.id, temporary);
  assert.equal(first.nextAt, 110);
  time = 109;
  const reopened = createJobQueue(root, { now: () => time });
  await reopened.advance(initial.id, temporary);
  assert.equal(attempts.length, 1);
  time = 110;
  const second = await reopened.advance(initial.id, temporary);
  assert.equal(second.nextAt, 130);
  time = 130;
  const third = await reopened.advance(initial.id, temporary);
  assert.deepEqual([third.status, third.reason], ['failed', 'transient-exhausted']);
  assert.deepEqual(attempts, Array(3).fill(initial.id + ':0'));
  const permanent = await queue.enqueue(['two']);
  const failed = await queue.advance(permanent.id, () => { throw new Error('invalid fixed request'); });
  assert.equal(failed.reason, 'permanent');
  assert.equal((await queue.advance(permanent.id, () => assert.fail('terminal job restarted'))).status, 'failed');
});

test('competing worker processes commit distinct units of the same job', async t => {
  const root = await queueRoot(t);
  const queue = createJobQueue(root);
  const job = await queue.enqueue(['first', 'second']);
  const args = ['--input-type=module', '--eval', childStep, root, job.id];
  const results = await Promise.all([run(process.execPath, args), run(process.execPath, args)]);
  const attempted = results.flatMap(({ stdout }) => JSON.parse(stdout).calls).sort();
  assert.deepEqual(attempted, [job.id + ':0', job.id + ':1']);
  assert.deepEqual((await queue.inspect(job.id)).checkpoints.map(step => step.value), ['FIRST', 'SECOND']);
});

test('cancellation aborts the active fake worker and no checkpoint is committed after cancellation', async t => {
  const root = await queueRoot(t);
  const queue = createJobQueue(root);
  const initial = await queue.enqueue(['one']);
  let notifyStarted, cleaned = false;
  const started = new Promise(resolve => { notifyStarted = resolve; });
  const pending = queue.advance(initial.id, ({ signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => { cleaned = true; reject(signal.reason); }, { once: true });
    notifyStarted();
  }));
  await started;
  assert.equal((await queue.cancel(initial.id)).status, 'canceled');
  assert.equal((await pending).status, 'canceled');
  assert.equal(cleaned, true);
  const reopen = createJobQueue(root);
  assert.deepEqual((await reopen.advance(initial.id, () => assert.fail('canceled job restarted'))).checkpoints, []);
});

test('future and damaged checkpoints fail closed and remain byte-identical', async t => {
  const root = await queueRoot(t);
  const queue = createJobQueue(root);
  const job = await queue.enqueue(['one']);
  const path = join(root, 'sync-prototype', 'ledger', job.id + '.json');
  for (const raw of ['{"version":2}', '{"version":1,"status":"completed"}', '{']) {
    await writeFile(path, raw);
    await assert.rejects(queue.enqueue(['one']));
    assert.equal(await readFile(path, 'utf8'), raw);
  }
});

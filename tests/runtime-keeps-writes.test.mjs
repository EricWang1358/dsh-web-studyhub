import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudyRuntime } from '../lib/runtime.js';

/* An operation that must record something and still fail (a prepared variant found unusable) marks its error with the operation that owns the
   mark. Only that operation's caller may keep what it wrote: the same error reaching somebody else is an ordinary failure. */

async function fixture(t, tag) {
  const root = await mkdtemp(join(tmpdir(), 'study-keeps-writes-'));
  const runtime = new StudyRuntime(root);
  t.after(async () => { await runtime.dispose(); await rm(root, { recursive: true, force: true }); });
  runtime.register({ id: 'callee', collections: ['calleeRecords'], readFields: ['calleeRecords'], defaults: { calleeRecords: [] }, writes: { fail: ['calleeRecords'] },
    mutate: (operation, state) => {
      state.calleeRecords.push({ id: 'half-done' });
      throw Object.assign(new Error('could not be used'), { keepsWrites: tag });
    } });
  runtime.register({ id: 'caller', collections: ['callerRecords'], dependencies: ['callee.v1'], grants: { 'callee.v1': ['fail'] }, operations: {
    // catches the failure, as inbox.open does, and reports what the callee left in its own working state
    call: (_args, context) => context.state.update((state) => {
      state.calleeRecords ||= [];
      try { context.mutate('callee.v1', 'fail', state, {}); } catch (error) { return { message: error.message, records: state.calleeRecords.map((item) => item.id) }; }
      return { message: null, records: [] };
    }),
    uncaught: (_args, context) => context.state.update((state) => {
      state.callerRecords.push({ id: 'caller-write' });
      context.mutate('callee.v1', 'fail', state, {});
    }),
  } });
  return runtime;
}

test('a caller that catches the failure of the operation named in the mark keeps what that operation wrote', async (t) => {
  const runtime = await fixture(t, 'fail');
  assert.deepEqual(await runtime.call('caller.call'), { message: 'could not be used', records: ['half-done'] });
});

test('the mark of another operation, or a bare true, keeps nothing', async (t) => {
  for (const tag of [true, 'other.operation']) {
    const runtime = await fixture(t, tag);
    assert.deepEqual(await runtime.call('caller.call'), { message: 'could not be used', records: [] }, `tag ${String(tag)} is an ordinary failure`);
  }
});

test('a marked nested error that escapes its caller rolls back the whole transaction', async (t) => {
  const runtime = await fixture(t, 'fail');
  const before = await runtime.storage.read();
  await assert.rejects(runtime.call('caller.uncaught'), /could not be used/);
  const after = await runtime.storage.read();
  assert.equal(after.revision, before.revision);
  assert.deepEqual(after.callerRecords, before.callerRecords);
  assert.deepEqual(after.calleeRecords, before.calleeRecords);
});

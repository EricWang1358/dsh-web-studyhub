import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

async function setupWorkspaceTool(t) {
  let index;
  try {
    index = await import('../lib/index.js');
  } catch (error) {
    if (error.code === 'ERR_MODULE_NOT_FOUND' && error.message.includes('@deepseek-ai')) {
      t.skip('Host SDK absent');
      return null;
    }
    throw error;
  }

  const cwd = await mkdtemp(join(tmpdir(), 'study-payload-cwd-'));
  const home = await mkdtemp(join(tmpdir(), 'study-payload-home-'));
  const previousHome = process.env.DSH_HOME;
  process.env.DSH_HOME = home;

  const tools = [];
  const disposers = [];
  const ctx = {
    tools: { register: (tool) => { tools.push(tool); return () => {}; } },
    commands: { register: () => {} },
    llm: {},
    systemPrompt: { section: () => {} },
    sessions: { get: () => undefined },
    get: (name) => (name === 'connection' ? { fetch: { register: () => () => {} } } : undefined),
    inject: (_deps, fn) => fn(ctx),
    effect: (fn) => disposers.push(fn()),
  };
  await index.apply(ctx, {});

  const workspace = tools.find((tool) => tool.name === 'study_workspace');
  assert.ok(workspace, 'study_workspace tool must be registered');
  const agent = { id: 'agent-payload-validation', session: { header: { cwd } } };

  t.after(async () => {
    for (const dispose of disposers.reverse()) await dispose?.();
    if (previousHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previousHome;
    await rm(cwd, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  });

  return {
    cwd,
    execute: (action, payloadJson) => {
      const input = payloadJson === undefined ? { action } : { action, payload_json: payloadJson };
      return workspace.execute(input, { agent });
    },
  };
}

test('study_workspace rejects non-object JSON and invalid JSON in payload_json without side effects', async (t) => {
  const world = await setupWorkspaceTool(t);
  if (!world) return;

  const nonObjectPayloads = ['null', '123', '"text"', '[1,2]', 'true'];
  const actions = ['notebook.search', 'binding.set', 'panel.open'];

  for (const action of actions) {
    for (const payload of nonObjectPayloads) {
      await assert.rejects(
        world.execute(action, payload),
        (err) => {
          assert.ok(err instanceof Error);
          assert.equal(err instanceof TypeError, false, `${action} with ${payload} must not throw TypeError`);
          assert.match(err.message, /payload_json must be a JSON object/);
          return true;
        },
        `${action} must reject non-object payload_json=${payload}`,
      );
    }

    await assert.rejects(
      world.execute(action, '{bad'),
      (err) => {
        assert.ok(err instanceof Error);
        assert.equal(err instanceof TypeError, false, `${action} with malformed JSON must not throw TypeError`);
        assert.match(err.message, /payload_json is not valid JSON/);
        return true;
      },
      `${action} must reject malformed JSON`,
    );
  }

  assert.deepEqual(
    await readdir(world.cwd),
    [],
    'rejected binding.set and panel.open calls must not create binding or workspace files',
  );
});

test('study_workspace rejects programmatic non-string payload_json cleanly', async (t) => {
  const world = await setupWorkspaceTool(t);
  if (!world) return;

  for (const nonString of [123, [], false, 0, null]) {
    await assert.rejects(
      world.execute('binding.set', nonString),
      (err) => {
        assert.ok(err instanceof Error);
        assert.equal(err instanceof TypeError, false);
        assert.match(err.message, /(?:payload_json" must be a string|payload_json must be a JSON object)/);
        return true;
      },
      `binding.set must reject non-string payload_json=${JSON.stringify(nonString)}`,
    );
  }

  assert.deepEqual(await readdir(world.cwd), []);
});

test('study_workspace defaults omitted/empty/whitespace payload_json to {} and accepts valid JSON object', async (t) => {
  const world = await setupWorkspaceTool(t);
  if (!world) return;

  for (const emptyPayload of [undefined, '', '   ', '\n\t ']) {
    const bindingResult = await world.execute('binding.get', emptyPayload);
    assert.equal(typeof bindingResult, 'object');
    assert.ok(bindingResult !== null);
    assert.equal(typeof bindingResult.root, 'string');
  }

  const searchResult = await world.execute('notebook.search', '{"query":"algebra"}');
  assert.deepEqual(searchResult, { items: [] });
});

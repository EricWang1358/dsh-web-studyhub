import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { createLazyRetrievalPort } from '../lib/runtime/host-lazy-deps.js';
import { retrievalPort } from '../lib/retrieval-host.js';
import { retrieveFromPort } from '../lib/retrieval.js';
import { readRetrievalSettings, retrievalSettingsPath, saveRetrievalSettings } from '../lib/retrieval-settings.js';

/* WP28: the host adapter (DSH ctx.tools / cordis service -> port) and the stored choice. */

test('the port lists only what DSH exposes, executes a tool through ctx.tools and reads the registered service', async () => {
  const executed = [];
  const service = { retrieve: async () => [] };
  const ctx = {
    tools: {
      schemas: () => [{ name: 'mcp__rag__query_documents', description: 'search', parameters: { type: 'object', properties: { query: { type: 'string' } } } },
        { name: 'read_file', description: 'x', parameters: {} }],
      execute: async input => {
        executed.push(input);
        return input.name === 'mcp__rag__fail' ? { isError: true, error: { message: 'index is empty' }, content: [] }
          : { isError: false, value: { content: [{ type: 'text', text: '[]' }] }, content: [] };
      },
    },
    get: name => (name === 'studyRetrieval' ? service : undefined),
  };
  const port = retrievalPort(ctx);
  assert.deepEqual(port.tools().map(tool => tool.name), ['mcp__rag__query_documents', 'read_file']);
  assert.equal(port.service(), service);
  const value = await port.call('mcp__rag__query_documents', { query: 'q' });
  assert.deepEqual(value, { content: [{ type: 'text', text: '[]' }] });
  assert.equal(executed[0].name, 'mcp__rag__query_documents');
  assert.deepEqual(executed[0].arguments, { query: 'q' });
  assert.ok(executed[0].signal instanceof AbortSignal);
  assert.match(String(executed[0].callId), /^study-retrieval-/);
  await assert.rejects(port.call('mcp__rag__fail', {}), /index is empty/);
});

test('both retrieval ports read the scoped DSH getAll registry as schemas, without leaking tool implementations', () => {
  const agent = {};
  const parameters = { type: 'object', properties: { query: { type: 'string' } } };
  const schema = { name: 'mcp__studyhub__query_documents', description: 'search', parameters };
  for (const makePort of [retrievalPort, createLazyRetrievalPort]) {
    const calls = [];
    let entries = [];
    const tools = { getAll(scope) { calls.push([this, scope]); return entries; } };
    const port = makePort({ get: name => name === 'tools' ? tools : undefined }, { agent });
    assert.deepEqual(port.tools(), []);
    entries = [{ ...schema, execute() {} }];
    assert.deepEqual(port.tools(), [schema]);
    assert.deepEqual(calls, [[tools, agent], [tools, agent]]);
    assert.deepEqual(makePort({ tools }).tools(), [schema]);
    assert.equal(calls.at(-1)[1], undefined);
    assert.deepEqual(makePort({ tools: { ...tools, schemas: () => [] } }).tools(), [], 'respect an empty scoped schema list');
    assert.deepEqual(makePort({ tools: { getAll() { throw new Error('registry unavailable'); } } }).tools(), []);
  }
});

test('a host without tools or services gives an empty, harmless port', async () => {
  const port = retrievalPort({});
  assert.deepEqual(port.tools(), []);
  assert.equal(port.service(), undefined);
  await assert.rejects(port.call('mcp__x__y', {}), /工具|tool/i);
  assert.deepEqual(retrievalPort(undefined).tools(), []);
});

test('a call can be cancelled by the caller', async () => {
  const ctx = { tools: { schemas: () => [], execute: async input => { await new Promise((_, reject) => input.signal.addEventListener('abort', () => reject(new Error('aborted')))); } } };
  const controller = new AbortController();
  const pending = retrievalPort(ctx).call('mcp__a__b', {}, { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, /aborted/);
});

test('the chosen provider is stored in the user DSH home (no secrets, never in the library)', async t => {
  const home = await mkdtemp(join(tmpdir(), 'wp28-home-'));
  const before = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  t.after(async () => { if (before === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = before; await rm(home, { recursive: true, force: true }); });
  assert.equal(retrievalSettingsPath(), join(home, 'study', 'retrieval.json'));
  assert.deepEqual(await readRetrievalSettings(), { provider: 'builtin' });
  assert.deepEqual(await saveRetrievalSettings({ provider: 'mcp:mcp__rag__query_documents', queryArg: 'question' }), { provider: 'mcp:mcp__rag__query_documents', queryArg: 'question' });
  assert.deepEqual(JSON.parse(await readFile(retrievalSettingsPath(), 'utf8')), { provider: 'mcp:mcp__rag__query_documents', queryArg: 'question' });
  assert.equal((await readRetrievalSettings()).queryArg, 'question');
  assert.deepEqual(await saveRetrievalSettings({ provider: 'service' }), { provider: 'service' });
  assert.deepEqual(await saveRetrievalSettings({ provider: 'builtin' }), { provider: 'builtin' });
  for (const bad of [{ provider: 'mcp:' }, { provider: 'https://evil.example/search' }, { provider: 'mcp:a b' }, { provider: 'service', queryArg: 'a b' }, null, []])
    await assert.rejects(saveRetrievalSettings(bad), /检索|settings|设置/i);
});

test('against the real DSH tool registry: an MCP-shaped tool is listed and runs without an agent', async t => {
  const require = createRequire(import.meta.url);
  let toolsPath;
  try { toolsPath = require.resolve('@deepseek-ai/dsh-tools'); }
  catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; t.skip('Optional DSH host SDK is not installed'); return; }
  const fromTools = createRequire(toolsPath);
  const load = name => import(pathToFileURL(fromTools.resolve(name)).href);
  const [{ Context }, tools] = await Promise.all([load('@deepseek-ai/cordis'), load('@deepseek-ai/dsh-tools')]);
  const ctx = new Context();
  ctx.provide('systemPrompt');
  ctx.set('systemPrompt', { tools: () => () => {}, section: () => () => {}, getSectionOrder: () => 0 });
  const runtime = new tools.default(ctx, { mode: 'native' });
  // The shape dsh-mcp-client registers: canonical value { content: [...] }.
  const mcp = (name, execute) => tools.defineTool({ name, description: 'Semantic search over ingested documents',
    parameters: { query: { type: 'string', required: true }, limit: { type: 'integer' } },
    output: { schema: { type: 'object', additionalProperties: true }, render: () => [{ type: 'text', text: 'ok' }] }, execute });
  runtime.register(mcp('mcp__rag__query_documents', async args => ({ content: [{ type: 'text', text: JSON.stringify([{ text: `答案：${args.query}`, page: 2, score: 0.9 }]) }] })));
  runtime.register(mcp('mcp__rag__broken', async () => { throw new Error('index is empty'); }));
  const port = retrievalPort({ tools: runtime });
  const listed = port.tools().find(tool => tool.name === 'mcp__rag__query_documents');
  assert.ok(listed, 'listed by ctx.tools.schemas()');
  assert.equal(listed.parameters.properties.query.type, 'string');
  const result = await retrieveFromPort(port, { provider: 'mcp:mcp__rag__query_documents' }, { query: '死锁', limit: 3,
    sources: [{ id: 'p1', title: 'b · p.1', text: '…', document: { id: 'h', page: 1 } }, { id: 'p2', title: 'b · p.2', text: '…', document: { id: 'h', page: 2 } }] });
  assert.deepEqual(result.passages.map(passage => [passage.sourceId, passage.text]), [['p2', '答案：死锁']]);
  await assert.rejects(port.call('mcp__rag__broken', { query: 'q' }), /index is empty/);
  await assert.rejects(port.call('mcp__rag__missing', { query: 'q' }), /./);
});

/* DSH nightly (11-2026): ctx.tools.execute runs a BATCH, { calls: [{ id, name, arguments: JSON text }], signal, agent? } -> { results: [{ callId, result }] },
   and an internal failure rejects with ToolBatchExecutionError ('Tool batch execution failed', the reason in `cause`). The old single-call shape made it
   read calls.map of undefined, so every index write failed with only the wrapper's words. A stand-in of that executor, as the host has it. */
function batchHost(tool) {
  const executed = [];
  class ToolBatchExecutionError extends Error { constructor(cause) { super('Tool batch execution failed', { cause }); this.name = 'ToolBatchExecutionError'; } }
  const execute = async input => {
    executed.push(input);
    try {
      const results = [];
      for (const block of input.calls.map(call => ({ ...call, parsed: call.arguments ? JSON.parse(call.arguments) : {} })))
        results.push({ callId: block.id, result: await tool(block.name, block.parsed) });
      return { results, additionalContexts: [], concluded: false };
    } catch (error) { throw new ToolBatchExecutionError(error); }
  };
  return { executed, ctx: { tools: { schemas: () => [{ name: 'mcp__studyhub__ingest_data', description: 'x', parameters: {} }], execute } } };
}

test('a host whose tools.execute runs a batch: the call is sent as a one-call batch and its own result is read', async () => {
  const host = batchHost(async (name, args) => (name === 'mcp__studyhub__ingest_data'
    ? { isError: false, content: [{ type: 'text', text: JSON.stringify({ chunkCount: 5, got: args.metadata.source }) }] }
    : { isError: true, content: [{ type: 'text', text: 'Error: nope' }], error: { message: 'unknown tool' } }));
  const port = retrievalPort(host.ctx);
  const value = await port.call('mcp__studyhub__ingest_data', { content: 'page', metadata: { source: 'studyhub://source/p1' } });
  assert.equal(host.executed[0].calls.length, 1);
  assert.equal(host.executed[0].calls[0].name, 'mcp__studyhub__ingest_data');
  assert.deepEqual(JSON.parse(host.executed[0].calls[0].arguments), { content: 'page', metadata: { source: 'studyhub://source/p1' } });
  assert.match(JSON.parse(value.content[0].text).got, /p1$/, 'the tool result as the old host gave it: { content }');
  await assert.rejects(port.call('mcp__studyhub__other', {}), /unknown tool/);
});

test('a batch that fails inside the host says the reason, not only "Tool batch execution failed"', async () => {
  const host = batchHost(async () => { throw new TypeError('lancedb: table "chunks" is locked'); });
  const port = retrievalPort(host.ctx);
  await assert.rejects(port.call('mcp__studyhub__ingest_data', {}), error => /Tool batch execution failed/.test(error.message) && /table "chunks" is locked/.test(error.message));
});

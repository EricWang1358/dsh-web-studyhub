import assert from 'node:assert/strict';
import test from 'node:test';
import { listOpenAiModels, openAiModelsUrl } from '../packages/studyhub-desktop/adapters/http/openai-models.mjs';
import { createChatRequest } from '../packages/studyhub-desktop/adapters/http/openai-request.mjs';

const baseUrl = 'https://models.example/tenant/v1';

test('model list uses the API prefix and keeps query parameters', () => {
  assert.equal(openAiModelsUrl(baseUrl + '/chat/completions/?api-version=2026-01-01'), baseUrl + '/models?api-version=2026-01-01');
  assert.equal(openAiModelsUrl(baseUrl + '/models'), baseUrl + '/models');
  assert.equal(openAiModelsUrl('https://opencode.ai.example/inference/openai/v1'), 'https://opencode.ai.example/inference/openai/v1/models');
  assert.equal(openAiModelsUrl('https://user:password@models.example/v1'), null);
});

test('model list renders safe identifiers and surfaces failures without provider response bodies', async () => {
  const apiKey = 'sk-example-secret';
  const draft = { baseUrl, apiKey };
  const list = (response) => listOpenAiModels(draft, { fetch: async () => response, language: 'en' });
  assert.deepEqual(await list(Response.json({ data: [
    { id: 'provider/model', name: 'Provider Model' },
    { id: 'second-model', name: apiKey },
    { id: 'model\u001b[1m' },
    { id: apiKey },
    {},
  ] })), [
    { id: 'provider/model', name: 'Provider Model' },
    { id: 'second-model', name: 'second-model' },
  ]);
  await assert.rejects(list(new Response(apiKey, { status: 401 })), (error) => {
    assert.equal(error.code, 'model-list-permission');
    assert.match(error.message, /API key/);
    assert.ok(!error.message.includes(apiKey));
    return true;
  });
  await assert.rejects(list(new Response('', { status: 404 })), { code: 'model-list-unavailable' });
  await assert.rejects(list(Response.json({ models: [] })), { code: 'model-list-invalid' });
  assert.deepEqual(await list(Response.json({ data: [] })), []);
});

test('OpenCode lists chat models for the chosen plan and omits its Console client-only free tier', async () => {
  const free = { text: { input: { price: 0 }, output: { price: 0 } } };
  const data = [
    { id: 'hy4-flash-free', type: 'chat', cost: free },
    { id: 'hy4-flash', type: 'chat', cost: { text: { input: { price: 0.07 }, output: { price: 0.28 } } } },
    { id: 'beam-contributor', type: 'chat', cost: free },
    { id: 'embed', type: 'embedding' },
    { id: 'unspecified' },
  ];
  const list = async (url) => (await listOpenAiModels({ baseUrl: url }, { fetch: async () => Response.json({ data }) })).map((model) => model.id);
  assert.deepEqual(await list('https://opencode.ai/inference/openai/v1'), ['hy4-flash', 'unspecified']);
  assert.deepEqual(await list('https://opencode.ai/inference/go/openai/v1'), ['hy4-flash-free', 'hy4-flash', 'beam-contributor', 'unspecified']);
  assert.deepEqual(await list(baseUrl), data.map((item) => item.id));
});

test('Chat Completions sends Go session headers only to the official Go endpoint', async () => {
  const requests = [];
  const fetch = async (url, init) => { requests.push({ url, init }); };
  const base = 'https://opencode.ai/inference/go/openai/v1';
  const conversationId = 'c3f32fe2-71b3-4aa3-86ce-929287a52ba7';
  const request = createChatRequest({ baseUrl: base + '/chat/completions?test=1', apiKey: 'go-key' }, fetch);
  await request('{}', undefined, conversationId);
  await request('{}', undefined, 'untrusted\r\nheader');
  await request('{}', undefined, 'untrusted\r\nheader');
  assert.equal(requests[0].url, base + '/chat/completions?test=1');
  assert.equal(requests[0].init.headers['x-opencode-session'], 'ses_' + conversationId);
  assert.notEqual(requests[1].init.headers['x-opencode-session'], 'ses_' + conversationId);
  assert.equal(requests[2].init.headers['x-opencode-session'], requests[1].init.headers['x-opencode-session']);
  for (const baseUrl of ['https://opencode.ai.example/inference/go/openai/v1', 'https://opencode.ai/inference/openai/v1']) {
    await createChatRequest({ baseUrl, apiKey: 'generic-key' }, fetch)('{}', undefined, conversationId);
    assert.equal(requests.at(-1).init.headers['x-opencode-session'], undefined);
    assert.equal(requests.at(-1).init.headers['user-agent'], undefined);
  }
});

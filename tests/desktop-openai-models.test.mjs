import assert from 'node:assert/strict';
import test from 'node:test';
import { listOpenAiModels, openAiModelsUrl } from '../packages/studyhub-desktop/adapters/http/openai-models.mjs';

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

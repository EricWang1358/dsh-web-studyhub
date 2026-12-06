import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  buildChatBody,
  cachedOpenAiVisionSupport,
  createOpenAiCompleteAdapter,
} from '../packages/studyhub-desktop/adapters/http/openai-adapter.mjs';
import { createAgyCompleteAdapter } from '../packages/studyhub-desktop/adapters/cli/agy-adapter.mjs';
import { createCodexCompleteAdapter } from '../packages/studyhub-desktop/adapters/cli/codex-adapter.mjs';
import { createDesktopCompletePort } from '../packages/studyhub-desktop/application/complete-port.js';
import { createDesktopHost } from '../packages/studyhub-desktop/application/desktop-host.js';
import { createProviderDiscovery } from '../packages/studyhub-desktop/application/provider-discovery.js';
import { defaultDesktopConfig } from '../packages/studyhub-desktop/domain/config-policy.js';
import {
  classifyVisionHttpError,
  MAX_CALL_IMAGE_BYTES,
  parseRetryAfterMs,
  rejectedOptionalFields,
  resolveDesktopVisionSupport,
} from '../packages/studyhub-desktop/domain/openai-model-policy.js';
import { createConfigStore } from '../packages/studyhub-desktop/adapters/storage/config-store.mjs';
import { createInProcessJobExecutor } from '../packages/studyhub-desktop/adapters/runtime/job-executor.mjs';
import { GENERATION_SYSTEM, REQUEST_DATA } from '../lib/prompt-order.js';

const TINY_PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
const TINY_PNG_B64 = TINY_PNG.toString('base64');

function jsonResponse(body, status = 200, extraHeaders = {}) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  const headers = new Headers({ 'content-type': 'application/json', ...extraHeaders });
  return {
    ok: status >= 200 && status < 300,
    status,
    headers,
    async text() {
      return raw;
    },
  };
}

const okReply = (content = 'ok') => jsonResponse({ choices: [{ message: { content }, finish_reason: 'stop' }] });

test('buildChatBody preserves 0-byte parity on plain-text calls and formats multimodal images and interleaved contentParts', () => {
  const expectedPlain = JSON.stringify({
    model: 'gpt-4o',
    stream: false,
    messages: [
      { role: 'system', content: 'You are helpful.' },
      { role: 'user', content: 'Summarize chapter 1.' },
    ],
    max_tokens: 512,
  });

  assert.equal(
    buildChatBody({ model: 'gpt-4o', system: 'You are helpful.', prompt: 'Summarize chapter 1.', maxTokens: 512, stream: false, fields: {} }),
    expectedPlain,
    'plain text without image fields is byte-identical',
  );
  assert.equal(
    buildChatBody({
      model: 'gpt-4o',
      system: 'You are helpful.',
      prompt: 'Summarize chapter 1.',
      maxTokens: 512,
      stream: false,
      fields: {},
      images: [],
      contentParts: [],
    }),
    expectedPlain,
    'empty images/contentParts arrays stay byte-identical to plain text',
  );

  const fromImages = JSON.parse(buildChatBody({
    model: 'gpt-4o',
    system: 'Inspect the figure.',
    prompt: 'What does this show?',
    stream: false,
    fields: {},
    images: [{ bytes: TINY_PNG, mimeType: 'image/png', detail: 'high' }],
  }));
  assert.deepEqual(fromImages.messages[1], {
    role: 'user',
    content: [
      { type: 'text', text: 'What does this show?' },
      { type: 'image_url', image_url: { url: `data:image/png;base64,${TINY_PNG_B64}`, detail: 'high' } },
    ],
  });

  const fromParts = JSON.parse(buildChatBody({
    model: 'gpt-4o',
    system: 'Compare.',
    prompt: 'ignored when contentParts given',
    stream: false,
    fields: {},
    imageDetail: 'low',
    contentParts: [
      { type: 'text', text: 'Before:' },
      { type: 'image', data: TINY_PNG_B64, mimeType: 'image/png' },
      { type: 'text', text: 'After:' },
      { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${TINY_PNG_B64}`, detail: 'high' } },
    ],
  }));
  assert.deepEqual(fromParts.messages[1].content, [
    { type: 'text', text: 'Before:' },
    { type: 'image_url', image_url: { url: `data:image/png;base64,${TINY_PNG_B64}`, detail: 'low' } },
    { type: 'text', text: 'After:' },
    { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${TINY_PNG_B64}`, detail: 'high' } },
  ]);

  const stripped = JSON.parse(buildChatBody({
    model: 'gpt-4o',
    system: 'Inspect.',
    prompt: 'Check',
    stream: false,
    fields: {},
    omitDetail: true,
    images: [{ bytes: TINY_PNG, mimeType: 'image/png', detail: 'high' }],
  }));
  assert.deepEqual(stripped.messages[1].content[1], {
    type: 'image_url',
    image_url: { url: `data:image/png;base64,${TINY_PNG_B64}` },
  });

  const imageOnlyParts = JSON.parse(buildChatBody({
    model: 'gpt-4o',
    system: 'Sys',
    prompt: 'Describe this slide.',
    stream: false,
    fields: {},
    contentParts: [{ type: 'image', data: TINY_PNG_B64, mimeType: 'image/png' }],
  }));
  assert.deepEqual(imageOnlyParts.messages[1].content, [
    { type: 'text', text: 'Describe this slide.' },
    { type: 'image_url', image_url: { url: `data:image/png;base64,${TINY_PNG_B64}` } },
  ], 'image-only contentParts preserves prompt as leading text part');
});

test('OpenAI 400 rejecting image_url.detail strips detail once, caches per (baseUrl, model), and isolates other tuples', async () => {
  const seen = [];
  const makeAdapter = (baseUrl, model) => createOpenAiCompleteAdapter(
    { baseUrl, model, apiKey: 'sk-vision-test' },
    {
      report: () => {},
      fetch: async (_url, init) => {
        const body = JSON.parse(init.body);
        const imagePart = body.messages[1].content.find((part) => part.type === 'image_url');
        const hasDetail = Object.hasOwn(imagePart.image_url, 'detail');
        seen.push({ baseUrl, model, detail: imagePart.image_url.detail ?? null });
        if (baseUrl.includes('gw-detail-a') && model === 'qwen-vl-max' && hasDetail) {
          return jsonResponse({ error: { message: "Unsupported parameter: 'image_url.detail'", param: 'image_url.detail' } }, 400);
        }
        return okReply('described');
      },
    },
  );

  const img = [{ bytes: TINY_PNG, mimeType: 'image/png', detail: 'high' }];
  const gwAModelA = makeAdapter('https://gw-detail-a.example.invalid/v1', 'qwen-vl-max');
  const gwAModelASlash = makeAdapter('https://gw-detail-a.example.invalid/v1/', 'qwen-vl-max');
  const gwAModelB = makeAdapter('https://gw-detail-a.example.invalid/v1', 'qwen-vl-plus');
  const gwBModelA = makeAdapter('https://gw-detail-b.example.invalid/v1', 'qwen-vl-max');

  assert.equal(await gwAModelA('sys', 'p1', { stream: false, images: img }), 'described');
  assert.equal(await gwAModelASlash('sys', 'p2', { stream: false, images: img }), 'described');
  assert.equal(await gwAModelB('sys', 'p3', { stream: false, images: img }), 'described');
  assert.equal(await gwBModelA('sys', 'p4', { stream: false, images: img }), 'described');

  assert.deepEqual(
    seen.map((entry) => [entry.baseUrl.includes('gw-detail-a') ? 'a' : 'b', entry.model, entry.detail]),
    [
      ['a', 'qwen-vl-max', 'high'],
      ['a', 'qwen-vl-max', null],
      ['a', 'qwen-vl-max', null],
      ['a', 'qwen-vl-plus', 'high'],
      ['b', 'qwen-vl-max', 'high'],
    ],
    'first call retries once without detail; trailing-slash same endpoint hits cache; other models/hosts keep detail',
  );
});

test('OpenAI 400 still naming detail after stripping stops after one retry and FastAPI detail wrapper is not misclassified', async () => {
  assert.deepEqual(rejectedOptionalFields('{"detail":"This model does not support image input"}'), []);
  assert.deepEqual(rejectedOptionalFields('{"msg":"Extra inputs are not permitted","detail":"model does not support images"}'), []);
  assert.deepEqual(rejectedOptionalFields('{"error":{"message":"Unknown field image_url.detail"}}'), ['detail']);
  assert.equal(
    classifyVisionHttpError(400, '{"error":{"message":"image_url.detail unsupported; this model does not support images"}}', { sentDetail: false }),
    'VISION_UNSUPPORTED',
    'when detail was not sent, vision-unsupported 400 classifies as VISION_UNSUPPORTED',
  );

  let calls = 0;
  const brokenGateway = createOpenAiCompleteAdapter(
    { baseUrl: 'https://gw-detail-loop.example.invalid/v1', model: 'vl-broken', apiKey: 'sk-test' },
    {
      report: () => {},
      fetch: async () => {
        calls += 1;
        return jsonResponse({ error: { message: 'Unsupported parameter: image_url.detail' } }, 400);
      },
    },
  );
  await assert.rejects(
    () => brokenGateway('sys', 'p', { stream: false, images: [{ bytes: TINY_PNG, mimeType: 'image/png', detail: 'low' }] }),
    (error) => error.status === 400,
  );
  assert.equal(calls, 2, 'detail rejection retries at most once');
});

test('OpenAI 429 parses Retry-After in both integer seconds and HTTP-Date formats into error.retryAfterMs', async () => {
  const baseNow = Date.UTC(2026, 11, 6, 8, 0, 0);
  assert.equal(parseRetryAfterMs('3', baseNow), 3000);
  assert.equal(parseRetryAfterMs('0', baseNow), 0);
  assert.equal(parseRetryAfterMs(new Date(baseNow + 12_000).toUTCString(), baseNow), 12_000);
  assert.equal(parseRetryAfterMs(new Date(baseNow - 5_000).toUTCString(), baseNow), 0);
  assert.equal(parseRetryAfterMs('not-a-date', baseNow), undefined);
  assert.equal(parseRetryAfterMs('-3', baseNow), undefined);

  const endpoint = { baseUrl: 'https://retry-after.example.invalid/v1', model: 'gpt-4o', apiKey: 'sk-test' };
  const callWithHeader = (header) => createOpenAiCompleteAdapter(endpoint, {
    report: () => {},
    fetch: async () => jsonResponse({ error: { message: 'rate limited' } }, 429, header === undefined ? {} : { 'Retry-After': header }),
  })('sys', 'prompt', { stream: false }).then(() => assert.fail('expected 429'), (err) => err);

  const errSeconds = await callWithHeader('3');
  assert.equal(errSeconds.status, 429);
  assert.equal(errSeconds.code, 'RATE_LIMIT');
  assert.equal(errSeconds.retryAfterMs, 3000);

  const errZero = await callWithHeader('0');
  assert.equal(errZero.retryAfterMs, 0);

  const futureDate = new Date(Date.now() + 15_000).toUTCString();
  const errDate = await callWithHeader(futureDate);
  assert.ok(errDate.retryAfterMs >= 10_000 && errDate.retryAfterMs <= 16_000, `expected ~15000ms, got ${errDate.retryAfterMs}`);

  const errPast = await callWithHeader(new Date(Date.now() - 10_000).toUTCString());
  assert.equal(errPast.retryAfterMs, 0);

  const errInvalid = await callWithHeader('invalid-header');
  assert.equal(errInvalid.retryAfterMs, undefined);
});

test('OpenAI 413 and single-image dimension errors classify as IMAGE_PAYLOAD_REJECTED without polluting visionSupport cache', async () => {
  const endpoint = { baseUrl: 'https://payload-413.example.invalid/v1', model: 'ep-20260401-vision', apiKey: 'sk-test' };
  let step = 0;
  const complete = createOpenAiCompleteAdapter(endpoint, {
    report: () => {},
    fetch: async () => {
      step += 1;
      if (step === 1) return jsonResponse({ error: { message: 'Request entity too large' } }, 413);
      if (step === 2) return jsonResponse({ error: { message: 'Image dimensions 9000x9000 exceed maximum allowed 4096x4096' } }, 400);
      return okReply('smaller image accepted');
    },
  });

  const img = [{ bytes: TINY_PNG, mimeType: 'image/png' }];
  await assert.rejects(
    () => complete('sys', 'huge image', { stream: false, images: img }),
    (error) => error.status === 413 && error.code === 'IMAGE_PAYLOAD_REJECTED',
  );
  assert.equal(cachedOpenAiVisionSupport(endpoint.baseUrl, endpoint.model), undefined, '413 must not pollute visionSupport cache');

  await assert.rejects(
    () => complete('sys', 'tall image', { stream: false, images: img }),
    (error) => error.status === 400 && error.code === 'IMAGE_PAYLOAD_REJECTED',
  );
  assert.equal(cachedOpenAiVisionSupport(endpoint.baseUrl, endpoint.model), undefined, 'dimension error must not pollute visionSupport cache');

  assert.equal(await complete('sys', 'normal image', { stream: false, images: img }), 'smaller image accepted');
  assert.equal(step, 3, 'third call still reached provider after 413 and dimension rejection');
  assert.equal(cachedOpenAiVisionSupport(endpoint.baseUrl, endpoint.model), 'yes');
});

test('OpenAI 400 model-unsupported-vision classifies as VISION_UNSUPPORTED and caches per (baseUrl, model) without breaking text calls', async () => {
  const endpoint = { baseUrl: 'https://text-only-gw.example.invalid/v1', model: 'deepseek-chat', apiKey: 'sk-test' };
  let fetchCalls = 0;
  const complete = createOpenAiCompleteAdapter(endpoint, {
    report: () => {},
    fetch: async (_url, init) => {
      fetchCalls += 1;
      const body = JSON.parse(init.body);
      if (Array.isArray(body.messages[1].content)) {
        return jsonResponse({ detail: 'This model does not support image input' }, 400);
      }
      return okReply('text ok');
    },
  });

  const img = [{ bytes: TINY_PNG, mimeType: 'image/png', detail: 'high' }];
  await assert.rejects(
    () => complete('sys', 'see image', { stream: false, images: img }),
    (error) => error.status === 400 && error.code === 'VISION_UNSUPPORTED',
  );
  assert.equal(fetchCalls, 1, 'FastAPI detail wrapper does not trigger spurious detail retry');
  assert.equal(cachedOpenAiVisionSupport(endpoint.baseUrl, endpoint.model), 'no');

  await assert.rejects(
    () => complete('sys', 'second image', { stream: false, images: img }),
    (error) => error.code === 'VISION_UNSUPPORTED',
  );
  assert.equal(fetchCalls, 1, 'cached VISION_UNSUPPORTED short-circuits repeat image calls on same (baseUrl, model)');

  assert.equal(await complete('sys', 'plain text still works', { stream: false }), 'text ok');
  assert.equal(fetchCalls, 2, 'plain-text requests are unaffected by cached VISION_UNSUPPORTED');

  assert.equal(await complete('sys', 'hi', { stream: false, contentParts: [{ type: 'text', text: 'text part only' }] }), 'text ok');
  assert.equal(fetchCalls, 3, 'text-only contentParts bypasses cached VISION_UNSUPPORTED');
});

test('text-only contentParts never pollutes visionSupportCache and malformed or >12 MiB images fail with IMAGE_PAYLOAD_REJECTED before fetch', async () => {
  const endpoint = { baseUrl: 'https://text-only-parts.example.invalid/v1', model: 'deepseek-chat', apiKey: 'sk-test' };
  let fetchCalls = 0;
  const complete = createOpenAiCompleteAdapter(endpoint, {
    report: () => {},
    fetch: async () => {
      fetchCalls += 1;
      return okReply('text ok');
    },
  });

  assert.equal(await complete('sys', 'hi', { stream: false, contentParts: [{ type: 'text', text: 'hi' }] }), 'text ok');
  assert.equal(fetchCalls, 1);
  assert.equal(cachedOpenAiVisionSupport(endpoint.baseUrl, endpoint.model), undefined, 'text-only contentParts must not cache visionSupport yes');

  const invalidCases = [
    ['empty data', { images: [{ mimeType: 'image/png', data: '' }] }],
    ['malformed base64', { images: [{ mimeType: 'image/png', data: 'not!base64' }] }],
    ['non-image data URI', { images: [{ data: 'data:text/html;base64,PGgxPmg8L2gxPg==' }] }],
    ['file scheme URL', { images: [{ url: 'file:///etc/passwd' }] }],
    ['empty bytes', { images: [{ bytes: Buffer.alloc(0), mimeType: 'image/png' }] }],
    ['over 12 MiB cap', { images: [{ bytes: Buffer.alloc(MAX_CALL_IMAGE_BYTES + 1), mimeType: 'image/png' }] }],
  ];
  for (const [label, execution] of invalidCases) {
    await assert.rejects(
      () => complete('sys', 'inspect', { stream: false, ...execution }),
      (error) => error.code === 'IMAGE_PAYLOAD_REJECTED' && error.modelFailure === true,
      label,
    );
  }
  assert.equal(fetchCalls, 1, 'malformed or oversized image payloads reject upfront without calling fetch');
  assert.equal(cachedOpenAiVisionSupport(endpoint.baseUrl, endpoint.model), undefined, 'rejected payloads must not touch visionSupportCache');
});

test('resolveDesktopVisionSupport applies 3-tier resolution across explicit config, known families, and opaque endpoints', () => {
  assert.equal(resolveDesktopVisionSupport({ model: 'ep-2026xxxx', visionSupport: 'yes' }), 'yes');
  assert.equal(resolveDesktopVisionSupport({ model: 'gpt-4o', visionSupport: 'no' }), 'no');
  assert.equal(resolveDesktopVisionSupport({ model: 'gpt-4o', visionSupport: 'auto' }), 'yes');

  for (const model of [
    'gpt-4o',
    'openai/gpt-4.1-mini',
    'gpt-5',
    'o3',
    'o4-mini',
    'google/gemini-2.5-pro',
    'claude-sonnet-4-5',
    'Qwen/Qwen2.5-VL-72B-Instruct',
    'glm-4v-plus',
    'doubao-1.5-vision-pro-32k',
    'kimi-vl-a3b-thinking',
    'llama-3.2-11b-vision-instruct',
    'pixtral-12b',
  ]) {
    assert.equal(resolveDesktopVisionSupport({ model, baseUrl: 'https://api.openai.com/v1' }), 'yes', `${model} -> yes`);
  }

  assert.equal(resolveDesktopVisionSupport({ model: 'ep-2026xxxx', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3' }), 'unknown');
  assert.equal(resolveDesktopVisionSupport({ model: 'ep-2026xxxx' }), 'unknown');
  assert.equal(
    resolveDesktopVisionSupport({ model: 'gpt-4o', baseUrl: 'https://my-org.openai.azure.com/openai/deployments/gpt-4o?api-version=2024-06-01' }),
    'unknown',
    'Azure deployment returns unknown',
  );
  assert.equal(
    resolveDesktopVisionSupport({ model: 'gpt-4o', baseUrl: 'https://litellm.corp.internal/v1' }),
    'unknown',
    'LiteLLM proxy returns unknown',
  );
  assert.equal(resolveDesktopVisionSupport({ model: 'deepseek-chat', baseUrl: 'https://api.deepseek.com' }), 'unknown');
  assert.equal(resolveDesktopVisionSupport({ model: 'o3-mini' }), 'unknown');
  assert.equal(resolveDesktopVisionSupport({ model: '' }), 'unknown');
});

test('desktop-host exposes llm.resolveModelInfo wired to chat.model.images across OpenAI, explicit config, opaque endpoints, and CLI modes', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'study-desktop-vision-info-'));
  const env = { DSH_HOME: join(work, 'dsh-home') };
  const previousHome = process.env.DSH_HOME;
  process.env.DSH_HOME = env.DSH_HOME;

  const configStore = createConfigStore({ env, home: join(work, 'home'), documentsDir: join(work, 'Documents') });
  const providerDiscovery = createProviderDiscovery({
    listCandidates: async () => [],
    probeVersion: async () => ({ ok: false, version: '', reason: '' }),
    listAgyModels: async () => ({ ok: true, unauthenticated: false, models: [], reason: '' }),
    checkCodexAuth: async () => ({ ok: true, authenticated: true, detail: '' }),
  });

  const host = await createDesktopHost({
    configStore,
    providerDiscovery,
    jobExecutor: createInProcessJobExecutor(),
    openExternal: async () => ({ ok: true }),
    ensureDir: (dir) => mkdir(dir, { recursive: true }),
    openaiComplete: () => undefined,
    agyComplete: () => undefined,
  });

  t.after(async () => {
    await host.dispose();
    if (previousHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previousHome;
    await rm(work, { recursive: true, force: true });
  });

  const base = (await configStore.load()).config;
  const saveAndAsk = async (nextConfig, query) => {
    await configStore.save(nextConfig);
    await host.call('binding.set', {});
    return host.call('chat.model.images', query);
  };

  assert.deepEqual(
    await saveAndAsk(
      { ...base, mode: 'openai', openai: { providerId: 'custom', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o', apiKey: 'sk-test' } },
      { provider: 'openai', model: 'gpt-4o' },
    ),
    { ok: true, value: { takes: true } },
  );

  assert.deepEqual(
    await saveAndAsk(
      { ...base, mode: 'openai', openai: { providerId: 'custom', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', model: 'ep-2026xxxx', apiKey: 'sk-test' } },
      { provider: 'ark', model: 'ep-2026xxxx' },
    ),
    { ok: true, value: { takes: null } },
  );

  assert.deepEqual(
    await saveAndAsk(
      { ...base, mode: 'openai', openai: { providerId: 'custom', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', model: 'ep-2026xxxx', apiKey: 'sk-test', visionSupport: 'yes' } },
      { provider: 'ark', model: 'ep-2026xxxx' },
    ),
    { ok: true, value: { takes: true } },
  );

  assert.deepEqual(
    await saveAndAsk(
      { ...base, mode: 'openai', openai: { providerId: 'custom', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o', apiKey: 'sk-test', visionSupport: 'no' } },
      { provider: 'openai', model: 'gpt-4o' },
    ),
    { ok: true, value: { takes: false } },
  );

  assert.deepEqual(
    await host.call('chat.model.images', { provider: 'agy', model: 'gemini-2.5-pro' }),
    { ok: true, value: { takes: false } },
  );
  assert.deepEqual(
    await host.call('chat.model.images', { provider: 'codex', model: 'gpt-5' }),
    { ok: true, value: { takes: false } },
  );
});

test('complete-port skips stageRequest when visual payload is present and preserves stageRequest for plain-text job calls', async () => {
  const seen = [];
  const config = {
    ...defaultDesktopConfig(),
    mode: 'openai',
    openai: { providerId: 'custom', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o', apiKey: 'sk-test' },
  };
  const port = createDesktopCompletePort({
    getConfig: () => config,
    getAgyExecutablePath: () => '',
    openaiComplete: () => async (system, prompt, execution) => {
      seen.push({ system, prompt, execution });
      return 'ok';
    },
    agyComplete: () => undefined,
  });

  const complete = port.makeComplete(null, 'desktop');
  const rawSystem = 'Stage-specific system instructions.';
  const rawPrompt = `${REQUEST_DATA}{"sources":[{"id":"s1","text":"hello"}]}\n\nWrite one question.`;

  await complete(rawSystem, rawPrompt, { jobId: 'job-plain' });
  await complete(rawSystem, rawPrompt, { jobId: 'job-empty-arrays', images: [], contentParts: [] });
  await complete(rawSystem, rawPrompt, { jobId: 'job-images', images: [{ bytes: TINY_PNG, mimeType: 'image/png' }] });
  await complete(rawSystem, rawPrompt, { jobId: 'job-parts', contentParts: [{ type: 'image', data: TINY_PNG_B64, mimeType: 'image/png' }] });

  assert.equal(seen[0].system, GENERATION_SYSTEM, 'plain-text job call applies stageRequest');
  assert.notEqual(seen[0].prompt, rawPrompt);
  assert.equal(seen[1].system, GENERATION_SYSTEM, 'empty visual arrays still apply stageRequest');
  assert.equal(seen[2].system, rawSystem, 'images payload skips stageRequest');
  assert.equal(seen[2].prompt, rawPrompt);
  assert.equal(seen[3].system, rawSystem, 'contentParts payload skips stageRequest');
  assert.equal(seen[3].prompt, rawPrompt);
});

test('agy-adapter and codex-adapter declare supportsImages === false and reject visual calls without spawning CLI', async () => {
  let spawned = 0;
  const runner = {
    run: async () => {
      spawned += 1;
      return { code: 0, stdout: '', stderr: '', timedOut: false, aborted: false, truncated: false };
    },
  };

  const agy = createAgyCompleteAdapter({ executablePath: 'agy' }, { runner, report: () => {} });
  const codex = createCodexCompleteAdapter({ executablePath: 'codex' }, { runner, report: () => {} });

  assert.equal(agy.supportsImages, false);
  assert.equal(codex.supportsImages, false);
  assert.equal(codex.streamsOutput, false);

  await assert.rejects(
    () => agy('sys', 'prompt', { images: [{ bytes: TINY_PNG, mimeType: 'image/png' }] }),
    (error) => error.code === 'VISION_UNSUPPORTED' && error.modelFailure === true,
  );
  await assert.rejects(
    () => codex('sys', 'prompt', { contentParts: [{ type: 'image', data: TINY_PNG_B64, mimeType: 'image/png' }] }),
    (error) => error.code === 'VISION_UNSUPPORTED' && error.modelFailure === true,
  );
  assert.equal(spawned, 0, 'CLI adapters reject visual calls before spawning a process');

  for (const mode of ['agy', 'codex']) {
    const config = { ...defaultDesktopConfig(), mode, [mode]: { ...defaultDesktopConfig()[mode], executablePath: mode } };
    const port = createDesktopCompletePort({
      getConfig: () => config,
      getAgyExecutablePath: () => '',
      getCodexExecutablePath: () => '',
      openaiComplete: () => undefined,
      agyComplete: (cfg, opts) => createAgyCompleteAdapter(cfg, { ...opts, runner, report: () => {} }),
      codexComplete: (cfg, opts) => createCodexCompleteAdapter(cfg, { ...opts, runner, report: () => {} }),
    });
    assert.equal(port.makeComplete(null, 'desktop').supportsImages, false, `${mode} port preserves supportsImages === false`);
  }
});

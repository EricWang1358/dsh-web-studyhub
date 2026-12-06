import test from 'node:test';
import assert from 'node:assert/strict';
import { modelServices } from '../lib/runtime/models.js';
import { buildUserContent, hasModelSdk, modelCompletion } from '../lib/runtime/host-model.js';
import { isModelFailure, isTransientModelError } from '../lib/model-retry.js';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const TINY_PNG_B64 = TINY_PNG.toString('base64');
const INLINE_IMAGE_PROMPT = `Study notes before figure.\n![diagram](data:image/png;base64,${TINY_PNG_B64})\nStudy notes after figure.`;
const OMITTED_WARNING = 'Local image bytes are omitted. Use only the surrounding text; do not infer or claim to see image contents.';
const TWELVE_MIB = 12 * 1024 * 1024;

test('modelServices suppresses omitted-image warning when images or contentParts are attached, and preserves it for text-only calls', async () => {
  const seen = [];
  const completeImpl = Object.assign(
    async (system, prompt, request) => {
      seen.push({ lane: 'complete', system, prompt, request });
      return 'ok';
    },
    {
      spawnCorrection: async (system, prompt, request) => {
        seen.push({ lane: 'spawnCorrection', system, prompt, request });
        return 'corrected';
      },
    },
  );

  const { complete, light } = modelServices({ complete: completeImpl });

  // 1. With images[] attached: inline data URI is still stripped, but prompt is NOT poisoned with "do not infer or claim to see".
  const imagePayload = [{ mimeType: 'image/png', bytes: TINY_PNG, name: 'fig-1.png' }];
  await complete('System prompt', INLINE_IMAGE_PROMPT, { images: imagePayload });
  const withImages = seen.at(-1);
  assert.equal(withImages.system, 'System prompt');
  assert.ok(!withImages.prompt.includes('base64,'), 'inline base64 data URI is still omitted from text prompt');
  assert.ok(withImages.prompt.includes('[local image payload omitted]'));
  assert.ok(!withImages.prompt.includes('Local image bytes are omitted'), 'must not poison multimodal call with images[]');
  assert.deepEqual(withImages.request.images, imagePayload);

  // 2. With contentParts[] attached: prompt is NOT poisoned either.
  const partsPayload = [
    { type: 'text', text: 'Inspect diagram:' },
    { type: 'image', mimeType: 'image/png', bytes: TINY_PNG, detail: 'high' },
  ];
  await complete('System prompt', INLINE_IMAGE_PROMPT, { contentParts: partsPayload });
  const withParts = seen.at(-1);
  assert.ok(!withParts.prompt.includes('Local image bytes are omitted'), 'must not poison multimodal call with contentParts[]');
  assert.deepEqual(withParts.request.contentParts, partsPayload);

  // 3. Light lane and spawnCorrection also receive request and avoid prompt poisoning when visual payload exists.
  await light('System prompt', INLINE_IMAGE_PROMPT, { images: imagePayload });
  assert.ok(!seen.at(-1).prompt.includes('Local image bytes are omitted'));
  await complete.spawnCorrection('System prompt', INLINE_IMAGE_PROMPT, { contentParts: partsPayload });
  assert.equal(seen.at(-1).lane, 'spawnCorrection');
  assert.ok(!seen.at(-1).prompt.includes('Local image bytes are omitted'));

  // 4. Text-only calls (no request, empty object, or empty images/contentParts arrays) MUST retain the exact warning.
  for (const textOnlyReq of [undefined, {}, { images: [] }, { contentParts: [] }, { images: [], contentParts: [] }]) {
    await complete('System prompt', INLINE_IMAGE_PROMPT, textOnlyReq);
    const call = seen.at(-1);
    assert.ok(
      call.prompt.endsWith(`\n${OMITTED_WARNING}`),
      `text-only call (${JSON.stringify(textOnlyReq)}) must still append omitted-image warning`,
    );
  }
});

test('modelServices and buildUserContent preserve 0-byte parity on plain-text requests', async () => {
  const seen = [];
  const { complete } = modelServices({
    complete: async (system, prompt, request) => {
      seen.push({ system, prompt, request });
      return 'plain-reply';
    },
  });

  const plainSystem = 'You are a concise study tutor.';
  const plainPrompt = 'Explain the difference between TCP and UDP in two sentences.';
  const req = { stage: 'Authoring', maxTokens: 512 };
  const reply = await complete(plainSystem, plainPrompt, req);

  assert.equal(reply, 'plain-reply');
  assert.equal(seen.length, 1);
  assert.equal(seen[0].system, plainSystem);
  assert.equal(seen[0].prompt, plainPrompt);
  assert.strictEqual(seen[0].request, req);

  // buildUserContent produces exact single-block shape for plain text (including empty arrays).
  assert.deepEqual(await buildUserContent(null, plainPrompt), [{ type: 'text', text: plainPrompt }]);
  assert.deepEqual(await buildUserContent(null, plainPrompt, [], []), [{ type: 'text', text: plainPrompt }]);

  // Legacy images[] without detail produces exact legacy block keys (no extra detail property).
  const legacyBlocks = await buildUserContent(null, plainPrompt, [
    { mimeType: 'image/png', bytes: TINY_PNG, name: 'legacy.png' },
  ]);
  assert.deepEqual(legacyBlocks, [
    { type: 'text', text: plainPrompt },
    { type: 'image', mimeType: 'image/png', data: TINY_PNG_B64, name: 'legacy.png' },
  ]);
  assert.equal(Object.hasOwn(legacyBlocks[1], 'detail'), false);
});

test('buildUserContent supports interleaved contentParts, image_url, attachment store, and detail pass-through', async () => {
  const storedInputs = [];
  const ctx = {
    get(key) {
      if (key !== 'attachments') return null;
      return {
        async storeImage(input) {
          storedInputs.push(input);
          return { id: `att-${storedInputs.length}` };
        },
      };
    },
  };

  // Sliced Uint8Array view verifies byteOffset/byteLength handling.
  const padded = new Uint8Array(TINY_PNG.length + 6);
  padded.set(TINY_PNG, 3);
  const slicedView = padded.subarray(3, 3 + TINY_PNG.length);

  const parts = [
    { type: 'text', text: 'Figure 1 (overview):' },
    { type: 'image', bytes: slicedView, mimeType: 'image/png', name: 'overview.png', detail: 'low' },
    { type: 'text', text: 'Figure 2 (detail crop):' },
    { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${TINY_PNG_B64}`, detail: 'high' }, name: 'crop.jpg' },
    { type: 'image_url', image_url: { url: 'https://example.com/diagram.png' } },
    { type: 'text', text: 'Compare both figures.' },
  ];

  const blocks = await buildUserContent(ctx, 'fallback prompt ignored when text parts exist', undefined, parts, 'auto');
  assert.deepEqual(blocks, [
    { type: 'text', text: 'Figure 1 (overview):' },
    { type: 'image', attachment: { id: 'att-1' }, detail: 'low' },
    { type: 'text', text: 'Figure 2 (detail crop):' },
    { type: 'image', mimeType: 'image/jpeg', data: TINY_PNG_B64, name: 'crop.jpg', detail: 'high' },
    { type: 'image_url', image_url: { url: 'https://example.com/diagram.png', detail: 'auto' } },
    { type: 'text', text: 'Compare both figures.' },
  ]);
  assert.equal(storedInputs.length, 1);
  assert.equal(storedInputs[0].bytes.byteLength, TINY_PNG.length);
  assert.deepEqual(storedInputs[0].bytes, TINY_PNG);

  // Image-only contentParts preserves a non-empty prompt as leading text block.
  const imageOnlyBlocks = await buildUserContent(null, 'Describe this slide.', undefined, [
    { type: 'image', data: TINY_PNG_B64, mimeType: 'image/png' },
  ], 'high');
  assert.deepEqual(imageOnlyBlocks, [
    { type: 'text', text: 'Describe this slide.' },
    { type: 'image', mimeType: 'image/png', data: TINY_PNG_B64, detail: 'high' },
  ]);
});

test('buildUserContent enforces the 12 MiB decoded per-call image byte cap atomically with IMAGE_PAYLOAD_REJECTED', async () => {
  const sixMiB = Buffer.alloc(6 * 1024 * 1024, 0x2a);
  const sixMiBPlusOne = Buffer.alloc(6 * 1024 * 1024 + 1, 0x2a);

  // Exactly 12 MiB across two images succeeds.
  const atLimit = await buildUserContent(null, 'At exact cap', [
    { mimeType: 'image/png', bytes: sixMiB },
    { mimeType: 'image/png', bytes: sixMiB },
  ]);
  assert.equal(atLimit.length, 3);
  assert.equal(atLimit[1].type, 'image');
  assert.equal(atLimit[2].type, 'image');

  // 12 MiB + 1 byte across two images fails BEFORE writing any image to the attachment store.
  let storeCalls = 0;
  const ctx = {
    attachments: {
      async storeImage() {
        storeCalls++;
        return { id: 'should-not-write' };
      },
    },
  };
  await assert.rejects(
    () => buildUserContent(ctx, 'Over cap', [
      { mimeType: 'image/png', bytes: sixMiB },
      { mimeType: 'image/png', bytes: sixMiBPlusOne },
    ]),
    (error) => {
      assert.equal(error.code, 'IMAGE_PAYLOAD_REJECTED');
      assert.equal(error.modelFailure, true);
      assert.equal(error.bytes, TWELVE_MIB + 1);
      assert.equal(error.maxBytes, TWELVE_MIB);
      assert.equal(isTransientModelError(error), false, 'payload rejection must not be retried as transient');
      assert.equal(isModelFailure(error), true);
      return true;
    },
  );
  assert.equal(storeCalls, 0, 'oversized call must fail fast before storing earlier images');

  // Cap also applies to base64 strings and data: URLs in contentParts (decoded bytes, not encoded chars).
  const overCapBase64 = `${'A'.repeat((TWELVE_MIB / 3) * 4)}AA==`; // decodes to 12 MiB + 1 byte
  await assert.rejects(
    () => buildUserContent(null, '', undefined, [
      { type: 'image_url', image_url: { url: `data:image/png;base64,${overCapBase64}`, detail: 'high' } },
    ]),
    (error) => error.code === 'IMAGE_PAYLOAD_REJECTED' && error.bytes === TWELVE_MIB + 1,
  );

  // Exactly 12 MiB in base64 (16 MiB encoded chars) passes because cap measures decoded bytes.
  const exactCapBase64 = 'A'.repeat((TWELVE_MIB / 3) * 4);
  const atBase64Limit = await buildUserContent(null, '', undefined, [
    { type: 'text', text: 'Exact 12 MiB base64' },
    { type: 'image', mimeType: 'image/png', data: exactCapBase64, detail: 'low' },
  ]);
  assert.equal(atBase64Limit.length, 2);
  assert.equal(atBase64Limit[1].detail, 'low');
});

test('buildUserContent rejects malformed base64 and invalid image data URLs with IMAGE_PAYLOAD_REJECTED', async () => {
  const invalidPayloads = [
    { images: [{ mimeType: 'image/png', data: 'not!valid@base64' }] },
    { images: [{ mimeType: 'image/png', data: 'abc' }] },
    { images: [{ mimeType: 'image/png', data: '' }] },
    { contentParts: [{ type: 'image', data: 'data:image/png;base64,%%%invalid%%%' }] },
    { contentParts: [{ type: 'image_url', image_url: { url: 'data:image/png,missing-base64-marker' } }] },
    { contentParts: [{ type: 'image_url', image_url: { url: 'data:image/png;base64' } }] },
    { contentParts: [{ type: 'image_url', image_url: { url: 'data:text/html;base64,PGh0bWw+' } }] },
    { contentParts: [{ type: 'image_url', image_url: { url: 'file:///etc/passwd' } }] },
  ];

  for (const payload of invalidPayloads) {
    await assert.rejects(
      () => buildUserContent(null, 'prompt', payload.images, payload.contentParts),
      (error) => error.code === 'IMAGE_PAYLOAD_REJECTED' && error.modelFailure === true,
      `expected IMAGE_PAYLOAD_REJECTED for ${JSON.stringify(payload)}`,
    );
  }
});

test('modelCompletion threads contentParts and imageDetail end-to-end, skips subagent/stageRequest on visual calls, and rejects >12 MiB before streaming', async (t) => {
  if (!hasModelSdk()) return t.skip('Host SDK absent');

  const streamCalls = [];
  let subagentStarts = 0;
  const ctx = {
    get(name) {
      if (name === 'subagents') {
        return {
          getProvider: () => ({ capabilities: { toolFilter: true, agentOptions: true } }),
          start: async () => {
            subagentStarts++;
            return { id: 'child-1', result: Promise.resolve({ stopReason: 'completed', output: [{ type: 'text', text: 'sub' }] }), dispose: async () => {} };
          },
        };
      }
      if (name === 'agents') return { get: (id) => (id === 'parent-1' ? { id: 'parent-1' } : undefined) };
      return undefined;
    },
    llm: {
      resolveModelInfo: async () => ({ reasoning: { efforts: [{ id: 'low', name: 'Low' }] } }),
      resolveCallConfig: async (config) => config,
      async *stream(options) {
        streamCalls.push(options);
        yield { type: 'block-start', index: 0, blockType: 'text' };
        yield { type: 'text-delta', index: 0, text: 'vision-ok' };
        yield { type: 'block-end', index: 0, block: { type: 'text', text: 'vision-ok' } };
        yield { type: 'finish', reason: { kind: 'stop' } };
      },
    },
  };

  const complete = modelCompletion(ctx, () => ({ provider: 'p', model: 'm' }), 'parent-1');

  // 1. Plain-text direct call sends exact single text block.
  const plainReply = await complete('Plain system', 'Plain user prompt');
  assert.equal(plainReply, 'vision-ok');
  assert.deepEqual(streamCalls[0].messages[0].content, [{ type: 'text', text: 'Plain user prompt' }]);

  // 2. Visual generation call with contentParts + imageDetail: stays direct (never subagent), skips stageRequest, forwards interleaved blocks.
  const visualReply = await complete('Stage system', 'Stage prompt\nSOURCES:\nsource text', {
    jobId: 'job-vis-1',
    stage: 'Planning',
    executionMode: 'subagent',
    imageDetail: 'high',
    contentParts: [
      { type: 'text', text: 'Check this chart:' },
      { type: 'image', mimeType: 'image/png', bytes: TINY_PNG, name: 'chart.png' },
    ],
  });
  assert.equal(visualReply, 'vision-ok');
  assert.equal(subagentStarts, 0, 'multimodal generation must stay direct, never spawn text subagent');
  assert.equal(streamCalls[1].system, 'Stage system', 'stageRequest must be skipped on visual calls');
  assert.deepEqual(streamCalls[1].messages[0].content, [
    { type: 'text', text: 'Check this chart:' },
    { type: 'image', mimeType: 'image/png', data: TINY_PNG_B64, name: 'chart.png', detail: 'high' },
  ]);

  // 3. Oversized >12 MiB payload fails before ctx.llm.stream is invoked.
  const beforeStreamCount = streamCalls.length;
  await assert.rejects(
    () => complete('Sys', 'Oversized', {
      images: [{ mimeType: 'image/png', bytes: Buffer.alloc(TWELVE_MIB + 1, 1) }],
    }),
    (error) => error.code === 'IMAGE_PAYLOAD_REJECTED' && error.modelFailure === true,
  );
  assert.equal(streamCalls.length, beforeStreamCount, 'stream must never be called when payload exceeds 12 MiB');
});

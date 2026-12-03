import test from 'node:test';
import assert from 'node:assert/strict';
import { createOpenAiCompleteAdapter } from '../packages/studyhub-desktop/adapters/http/openai-adapter.mjs';
import { normalizeReasoningEffort } from '../packages/studyhub-desktop/adapters/http/openai-stream.mjs';
import { rejectedOptionalFields } from '../packages/studyhub-desktop/domain/openai-model-policy.js';
import { acceptedEfforts } from '../lib/effort-rejection.js';

const jsonResponse = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: (name) => (String(name).toLowerCase() === 'content-type' ? 'application/json' : null) },
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
});

const okReply = (content = 'ok') => jsonResponse({ choices: [{ message: { content }, finish_reason: 'stop' }] });

test('normalizeReasoningEffort maps relative lowest/highest through shared providerLevel and preserves explicit wire levels', () => {
  assert.equal(normalizeReasoningEffort('lowest'), 'low');
  assert.equal(normalizeReasoningEffort('highest'), 'high');
  assert.equal(normalizeReasoningEffort('LOWEST'), 'low');
  assert.equal(normalizeReasoningEffort('  HIGHEST  '), 'high');
  assert.equal(normalizeReasoningEffort('default'), '');
  assert.equal(normalizeReasoningEffort('follow'), '');
  assert.equal(normalizeReasoningEffort('unknown-tier'), '');
  assert.equal(normalizeReasoningEffort(''), '');
  assert.equal(normalizeReasoningEffort(undefined), '');
  for (const protoKey of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    assert.equal(normalizeReasoningEffort(protoKey), '', `prototype key ${protoKey} must normalize to empty string`);
  }
  for (const explicit of ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']) {
    assert.equal(normalizeReasoningEffort(explicit), explicit, `explicit provider level ${explicit} stays intact`);
  }
});

test('OpenAI API adapter maps lowest/highest from config and execution and clears config effort on execution default', async () => {
  const sent = [];
  const captureFetch = async (_url, init) => {
    sent.push(JSON.parse(init.body));
    return okReply();
  };

  const baseEndpoint = { baseUrl: 'https://effort-map-1943.example.invalid/v1', model: 'o3-mini', apiKey: 'sk-test' };

  const fromExec = createOpenAiCompleteAdapter(baseEndpoint, { report: () => {}, fetch: captureFetch });
  await fromExec('sys', 'p1', { stream: false, reasoningEffort: 'lowest' });
  await fromExec('sys', 'p2', { stream: false, reasoningEffort: 'highest' });

  const fromConfigLowest = createOpenAiCompleteAdapter({ ...baseEndpoint, reasoningEffort: 'lowest' }, { report: () => {}, fetch: captureFetch });
  await fromConfigLowest('sys', 'p3', { stream: false });

  const fromConfigHighest = createOpenAiCompleteAdapter({ ...baseEndpoint, reasoningEffort: 'highest' }, { report: () => {}, fetch: captureFetch });
  await fromConfigHighest('sys', 'p4', { stream: false });
  await fromConfigHighest('sys', 'p5', { stream: false, reasoningEffort: 'default' });

  assert.deepEqual(
    sent.map((body) => body.reasoning_effort ?? null),
    ['low', 'high', 'low', 'high', null],
    'lowest/highest map to low/high; undefined inherits config high; execution default clears config effort',
  );
});

test('OpenAI 400 naming Supported values downgrades reasoning_effort to nearest accepted level and caches for next call', async () => {
  const sent = [];
  const endpoint = {
    baseUrl: 'https://effort-downgrade-1943.example.invalid/v1',
    model: 'reasoning-limited',
    apiKey: 'sk-test',
    reasoningEffort: 'highest',
  };
  const complete = createOpenAiCompleteAdapter(endpoint, {
    report: () => {},
    fetch: async (_url, init) => {
      const body = JSON.parse(init.body);
      sent.push(body.reasoning_effort ?? null);
      if (body.reasoning_effort === 'high') {
        return jsonResponse({
          error: {
            message: "Invalid value: 'high'. Supported values are: 'low' and 'medium'.",
            type: 'invalid_request_error',
            param: 'reasoning_effort',
          },
        }, 400);
      }
      return okReply('downgraded');
    },
  });

  assert.equal(await complete('sys', 'first', { stream: false }), 'downgraded');
  assert.deepEqual(sent, ['high', 'medium'], 'first call retries once with medium');

  sent.length = 0;
  assert.equal(await complete('sys', 'second', { stream: false }), 'downgraded');
  assert.deepEqual(sent, ['medium'], 'second call uses cached medium with zero extra round trip');
});

test('OpenAI 400 reporting Unsupported parameter reasoning_effort drops reasoning_effort and caches for next call', async () => {
  const sent = [];
  const endpoint = {
    baseUrl: 'https://effort-drop-1943.example.invalid/v1',
    model: 'chat-only-model',
    apiKey: 'sk-test',
    reasoningEffort: 'lowest',
  };
  const complete = createOpenAiCompleteAdapter(endpoint, {
    report: () => {},
    fetch: async (_url, init) => {
      const body = JSON.parse(init.body);
      sent.push(body.reasoning_effort ?? null);
      if (body.reasoning_effort !== undefined) {
        return jsonResponse({
          error: {
            message: 'Unsupported parameter: reasoning_effort',
            type: 'invalid_request_error',
          },
        }, 400);
      }
      return okReply('fallback-ok');
    },
  });

  assert.equal(await complete('sys', 'first', { stream: false }), 'fallback-ok');
  assert.deepEqual(sent, ['low', null], 'first call drops reasoning_effort after unsupported-parameter 400');

  sent.length = 0;
  assert.equal(await complete('sys', 'second', { stream: false }), 'fallback-ok');
  assert.deepEqual(sent, [null], 'second call omits reasoning_effort directly from cache');
});

test('unrelated parameter 400 and bare Invalid value for reasoning_effort without supported values are not retried', async () => {
  const nonRetriedMessages = [
    'Invalid option: expected one of "a"|"b" param: temperature',
    "Invalid value for parameter 'temperature'. Supported values are: '0' and '1'.",
    'Invalid value for reasoning_effort',
  ];
  for (const msg of nonRetriedMessages) {
    assert.deepEqual(rejectedOptionalFields(msg), []);
    assert.equal(acceptedEfforts(msg), null);
  }

  for (const [slug, errorBody] of [
    ['temperature', { error: { message: 'Invalid option: expected one of "a"|"b" param: temperature', type: 'invalid_request_error', param: 'temperature' } }],
    ['bare-invalid', { error: { message: 'Invalid value for reasoning_effort', type: 'invalid_request_error', param: 'reasoning_effort' } }],
    ['cross-clause-temp', { error: { message: "Invalid value for 'temperature'. Supported values are: '0' and '1'. (Note: reasoning_effort was accepted)", type: 'invalid_request_error', param: 'temperature' } }],
    ['cross-param-verbosity', { error: { message: "Invalid value for 'verbosity'. Supported values are: 'low' and 'medium'. (Note: reasoning_effort was accepted)", type: 'invalid_request_error', param: 'verbosity' } }],
    ['multi-errors', { errors: [{ param: 'response_format', message: "must be one of 'text', 'json_object'" }, { param: 'reasoning_effort', message: 'invalid value' }] }],
  ]) {
    const sent = [];
    let failOnce = true;
    const complete = createOpenAiCompleteAdapter({
      baseUrl: `https://effort-noretry-${slug}-1943.example.invalid/v1`,
      model: 'strict-model',
      apiKey: 'sk-test',
      reasoningEffort: 'highest',
    }, {
      report: () => {},
      fetch: async (_url, init) => {
        sent.push(JSON.parse(init.body).reasoning_effort ?? null);
        if (failOnce) {
          failOnce = false;
          return jsonResponse(errorBody, 400);
        }
        return okReply('clean');
      },
    });

    await assert.rejects(() => complete('sys', 'p1', { stream: false }), (error) => error.status === 400);
    assert.deepEqual(sent, ['high'], `${slug} 400 fails immediately without retrying`);
    assert.equal(await complete('sys', 'p2', { stream: false }), 'clean');
    assert.deepEqual(sent, ['high', 'high'], `${slug} 400 must not pollute refusedEfforts cache`);
  }
});

test('refusedEfforts cache isolates by baseUrl, model, and effort level', async () => {
  const sent = [];
  const makeAdapter = (baseUrl, model) => createOpenAiCompleteAdapter(
    { baseUrl, model, apiKey: 'sk-test' },
    {
      report: () => {},
      fetch: async (_url, init) => {
        const body = JSON.parse(init.body);
        sent.push({ baseUrl, model, effort: body.reasoning_effort ?? null });
        if (baseUrl.includes('host-a') && model === 'model-a' && body.reasoning_effort === 'high') {
          return jsonResponse({
            error: {
              message: "Supported values for 'reasoning_effort' are: 'low' and 'medium'.",
              type: 'invalid_request_error',
              param: 'reasoning_effort',
            },
          }, 400);
        }
        return okReply();
      },
    },
  );

  const hostAModelA = makeAdapter('https://cache-iso-host-a-1943.example.invalid/v1', 'model-a');
  const hostAModelB = makeAdapter('https://cache-iso-host-a-1943.example.invalid/v1', 'model-b');
  const hostBModelA = makeAdapter('https://cache-iso-host-b-1943.example.invalid/v1', 'model-a');

  // Trigger refusal on (host-a, model-a, high) -> downgrades to medium and caches only that tuple.
  await hostAModelA('sys', 'p1', { stream: false, reasoningEffort: 'highest' });
  await hostAModelA('sys', 'p2', { stream: false, reasoningEffort: 'highest' });
  // Different level on same host/model stays untouched.
  await hostAModelA('sys', 'p3', { stream: false, reasoningEffort: 'lowest' });
  // Different model on same host stays untouched.
  await hostAModelB('sys', 'p4', { stream: false, reasoningEffort: 'highest' });
  // Different baseUrl with same model stays untouched.
  await hostBModelA('sys', 'p5', { stream: false, reasoningEffort: 'highest' });

  assert.deepEqual(
    sent.map((entry) => [entry.baseUrl.includes('host-a') ? 'host-a' : 'host-b', entry.model, entry.effort]),
    [
      ['host-a', 'model-a', 'high'],
      ['host-a', 'model-a', 'medium'],
      ['host-a', 'model-a', 'medium'],
      ['host-a', 'model-a', 'low'],
      ['host-a', 'model-b', 'high'],
      ['host-b', 'model-a', 'high'],
    ],
  );
});

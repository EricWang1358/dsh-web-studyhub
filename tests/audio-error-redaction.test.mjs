import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  redactDiagnosticSecrets,
  redactSecretText,
} from '../lib/runtime/diagnostic-log.js';
import { GeminiTiers, describeFailure } from '../lib/gemini.js';
import { groqChat, groqCheck, groqTranscriber } from '../lib/groq.js';
import { siliconflowCheck, siliconflowTranscriber } from '../lib/siliconflow.js';
import { STAGE_CHARS, liveFinishFailed, stageText } from '../lib/audio-messages.js';
import { StudyService } from '../lib/service.js';

const GEMINI_KEY = 'AIzaSyD9876543210abcdefghijklmno12345';
const GROQ_KEY = 'gsk_live_9876543210abcdefghijkl123456';
const SF_KEY = 'sk-sf-9876543210abcdefghijkl123456';
const BEARER_TOKEN = 'tok_live_secret_9876543210abcdef';
const PROXY_USER = 'alice';
const PROXY_PASS = 's3cr3tProxyPass';
const PROXY_URL = `https://${PROXY_USER}:${PROXY_PASS}@proxy.corp:8080/v1?key=${GEMINI_KEY}&api_key=rawApiSecret999&token=rawTokSecret888`;
const CUSTOM_KEY = 'my-custom-provider-key-987654';
const FREE_CUSTOM_KEY = 'my-secondary-free-key-654321';
const REGEX_KEY = 'custom$key(with)[regex]+chars*99';

const ALL_SECRET_FRAGMENTS = [
  GEMINI_KEY,
  'AIzaSyD9876543210',
  GROQ_KEY,
  'gsk_live_98765432',
  SF_KEY,
  'sk-sf-9876543210',
  BEARER_TOKEN,
  PROXY_PASS,
  `${PROXY_USER}:${PROXY_PASS}`,
  'rawApiSecret999',
  'rawTokSecret888',
  CUSTOM_KEY,
  REGEX_KEY,
];

function assertNoSecrets(text, extra = []) {
  for (const fragment of [...ALL_SECRET_FRAGMENTS, ...extra]) {
    assert.ok(!text.includes(fragment), `secret fragment "${fragment}" leaked into: ${text}`);
  }
}

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers });
}

function tinyWav(seconds = 1, rate = 16000) {
  const data = Buffer.alloc(Math.round(seconds * rate) * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'latin1');
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVEfmt ', 8, 'latin1');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'latin1');
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

async function createIsolatedService(t, httpFetch) {
  const dir = await mkdtemp(join(tmpdir(), 'audio-err-redact-'));
  const envNames = [
    'DSH_HOME',
    'GEMINI_FREE_API_KEY',
    'GEMINI_PAID_API_KEY',
    'GROQ_API_KEY',
    'SILICONFLOW_API_KEY',
  ];
  const saved = Object.fromEntries(envNames.map((name) => [name, process.env[name]]));
  for (const name of envNames) delete process.env[name];
  process.env.DSH_HOME = join(dir, 'home');
  t.after(async () => {
    for (const name of envNames) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
    await rm(dir, { recursive: true, force: true });
  });
  return new StudyService(join(dir, 'library'), { httpFetch });
}

test('redactDiagnosticSecrets and redactSecretText strip prefixed, URL, Bearer, and literal secrets while keeping diagnostics', () => {
  const raw = [
    'HTTP 401 ECONNREFUSED',
    `gemini=${GEMINI_KEY}`,
    `groq=${GROQ_KEY}`,
    `sf=${SF_KEY}`,
    `Authorization: Bearer ${BEARER_TOKEN}`,
    `proxy=${PROXY_URL}`,
    `custom=${CUSTOM_KEY}`,
    `regex=${REGEX_KEY}`,
    `encoded=${encodeURIComponent(REGEX_KEY)}`,
  ].join(' ');

  const patternOnly = redactDiagnosticSecrets(raw);
  for (const fragment of [GEMINI_KEY, GROQ_KEY, SF_KEY, BEARER_TOKEN, PROXY_PASS, 'rawApiSecret999', 'rawTokSecret888']) {
    assert.ok(!patternOnly.includes(fragment), `pattern redactor must strip ${fragment}`);
  }
  // Pattern-only keeps custom non-prefixed keys until literal list is passed:
  assert.ok(patternOnly.includes(CUSTOM_KEY));

  const full = redactSecretText(raw, [CUSTOM_KEY, REGEX_KEY, '401', 'key', 'short7']);
  assertNoSecrets(full, [encodeURIComponent(REGEX_KEY)]);
  assert.match(full, /HTTP 401 ECONNREFUSED/, 'short strings (<8 chars) and status/error codes are not over-redacted');
  assert.match(full, /https:\/\/\*\*\*@proxy\.corp:8080\/v1\?key=\*\*\*&api_key=\*\*\*&token=\*\*\*/);

  // Ordinary diagnostic messages without credentials stay readable and exact.
  const benign = '429 rate limit exceeded; ECONNREFUSED 127.0.0.1:8080 at https://generativelanguage.googleapis.com/v1beta/models';
  assert.equal(redactSecretText(benign, [CUSTOM_KEY]), benign);

  // URL_USERINFO preserves credential-free URLs with '@' in query/hash and redacts userinfo containing unencoded '@'.
  const safeQueryAt = 'https://proxy.corp:8080?contact=ops@corp.com';
  assert.equal(redactDiagnosticSecrets(safeQueryAt), safeQueryAt);
  const atInPass = redactDiagnosticSecrets('https://alice:p@ssw0rd@proxy.corp:8080/v1');
  assert.equal(atInPass, 'https://***@proxy.corp:8080/v1');
  assert.ok(!atInPass.includes('ssw0rd') && !atInPass.includes('alice'));
});

test('describeFailure redacts error.message, body.message, raw string body, fieldViolations, and tier.key before slicing', () => {
  const fromErrorObj = describeFailure(
    401,
    { error: { message: `Invalid credential ${GEMINI_KEY} via ${PROXY_URL} with Bearer ${BEARER_TOKEN} and ${CUSTOM_KEY}` } },
    { tier: 'paid', key: CUSTOM_KEY },
  );
  assertNoSecrets(fromErrorObj);
  assert.match(fromErrorObj, /付费密钥被拒绝（401）/);
  assert.match(fromErrorObj, /proxy\.corp:8080/);

  const fromMessage = describeFailure(403, { message: `Rejected ${SF_KEY} and ${CUSTOM_KEY}` }, 'siliconflow', [CUSTOM_KEY]);
  assertNoSecrets(fromMessage);
  assert.match(fromMessage, /硅基流动密钥被拒绝（403）/);

  const fromRawString = describeFailure(500, `Upstream crash ${GROQ_KEY} via ${PROXY_URL}`, 'groq');
  assertNoSecrets(fromRawString);
  assert.match(fromRawString, /Groq 请求失败（500）/);

  const fromViolations = describeFailure(
    400,
    {
      error: {
        status: 'INVALID_ARGUMENT',
        message: 'Bad request',
        details: [{ fieldViolations: [{ field: 'auth', description: `echoed ${GEMINI_KEY} and ${CUSTOM_KEY}` }] }],
      },
    },
    'paid',
    [CUSTOM_KEY],
  );
  assertNoSecrets(fromViolations);
  assert.match(fromViolations, /400 INVALID_ARGUMENT/);
  assert.match(fromViolations, /涉及字段 auth/);

  // Secret starting near the 300-char slice boundary must be redacted BEFORE slicing.
  const boundaryPayload = `${'a'.repeat(290)} ${GEMINI_KEY} ${CUSTOM_KEY}`;
  const boundaryOut = describeFailure(401, { error: { message: boundaryPayload } }, { tier: 'paid', key: CUSTOM_KEY });
  assertNoSecrets(boundaryOut, ['AIzaSyD', 'AIza']);
  assert.ok(boundaryOut.includes('***'), 'boundary secret should be replaced with *** before truncation');

  // Ordinary diagnostic messages remain readable.
  const benign = describeFailure(0, { error: { message: 'connect ECONNREFUSED 127.0.0.1:8080' } }, 'paid');
  assert.match(benign, /ECONNREFUSED 127\.0\.0\.1:8080/);
});

test('GeminiTiers.request redacts caught transport/proxy errors and HTTP 401/429 provider bodies', async () => {
  // 1. Caught transport error with cause holding proxy credentials, Bearer token, and literal key.
  const transportTiers = new GeminiTiers({
    keys: { paid: CUSTOM_KEY },
    sleep: async () => {},
    httpFetch: async () => {
      const cause = Object.assign(
        new Error(`connect ECONNREFUSED ${PROXY_URL} Bearer ${BEARER_TOKEN} key=${CUSTOM_KEY}`),
        { code: 'ECONNREFUSED' },
      );
      throw Object.assign(new TypeError('fetch failed'), { cause });
    },
  });
  await assert.rejects(
    transportTiers.complete('gemini-3.8-flash', 'sys', 'user'),
    (error) => {
      assertNoSecrets(error.message);
      assert.match(error.message, /ECONNREFUSED/);
      assert.match(error.message, /proxy\.corp:8080/);
      return true;
    },
  );

  // 2. HTTP 401 echoing Gemini key + custom literal key.
  const rejectedTiers = new GeminiTiers({
    keys: { paid: CUSTOM_KEY },
    sleep: async () => {},
    httpFetch: async () => jsonResponse(
      { error: { message: `Rejected key ${CUSTOM_KEY} and ${GEMINI_KEY} Bearer ${BEARER_TOKEN}` } },
      401,
    ),
  });
  await assert.rejects(
    rejectedTiers.complete('gemini-3.8-flash', 'sys', 'user'),
    (error) => {
      assertNoSecrets(error.message);
      assert.match(error.message, /401/);
      return true;
    },
  );

  // 3. HTTP 429 echoing key on free tier then 401 on paid tier: neither warnings nor error leak secrets.
  const fallbackTiers = new GeminiTiers({
    keys: { free: GEMINI_KEY, paid: CUSTOM_KEY },
    sleep: async () => {},
    httpFetch: async (_url, init) => {
      if (init.headers['x-goog-api-key'] === GEMINI_KEY) {
        return jsonResponse(
          { error: { message: `PerDay quota exceeded for ${GEMINI_KEY}`, details: [{ quotaId: 'PerDay' }] } },
          429,
        );
      }
      return jsonResponse({ error: { message: `Denied ${CUSTOM_KEY}` } }, 401);
    },
  });
  await assert.rejects(
    fallbackTiers.complete('gemini-3.8-flash', 'sys', 'user'),
    (error) => {
      assertNoSecrets(error.message);
      for (const warning of fallbackTiers.warnings) assertNoSecrets(warning);
      return true;
    },
  );
});

test('GeminiTiers.check redacts returned failure messages for Gemini, Groq, and SiliconFlow', async () => {
  const tiers = new GeminiTiers({
    httpFetch: async (url) => {
      if (String(url).includes('api.groq.com')) {
        return jsonResponse({ error: { message: `Bad Groq key ${GROQ_KEY} and ${CUSTOM_KEY}` } }, 401);
      }
      if (String(url).includes('api.siliconflow.cn')) {
        return jsonResponse({ message: `Bad SiliconFlow token ${SF_KEY} and ${CUSTOM_KEY}` }, 401);
      }
      return jsonResponse({ error: { message: `Bad Gemini key ${GEMINI_KEY} and ${CUSTOM_KEY}` } }, 401);
    },
  });

  const paidResult = await tiers.check(CUSTOM_KEY, 'paid');
  assert.equal(paidResult.ok, false);
  assertNoSecrets(paidResult.message);
  assert.match(paidResult.message, /401/);

  const groqResult = await tiers.check(CUSTOM_KEY, 'groq');
  assert.equal(groqResult.ok, false);
  assertNoSecrets(groqResult.message);
  assert.match(groqResult.message, /Groq 密钥被拒绝（401）/);

  const sfResult = await tiers.check(CUSTOM_KEY, 'siliconflow');
  assert.equal(sfResult.ok, false);
  assertNoSecrets(sfResult.message);
  assert.match(sfResult.message, /硅基流动密钥被拒绝（401）/);

  // Direct transport throw in tiers.check, tiers.json, and tiers.upload redacts error.message and error.cause.message.
  const throwingTiers = new GeminiTiers({
    keys: { free: FREE_CUSTOM_KEY },
    httpFetch: async () => {
      const cause = Object.assign(
        new Error(`ECONNREFUSED ${PROXY_URL} Bearer ${BEARER_TOKEN} ${CUSTOM_KEY} ${FREE_CUSTOM_KEY}`),
        { code: 'ECONNREFUSED' },
      );
      throw Object.assign(new Error(`proxy connect failed ${PROXY_URL} ${CUSTOM_KEY} ${FREE_CUSTOM_KEY}`), { cause });
    },
  });
  for (const run of [
    () => throwingTiers.check(CUSTOM_KEY, 'paid'),
    () => throwingTiers.json('https://generativelanguage.googleapis.com/v1beta/models/m:generateContent', CUSTOM_KEY, {}, undefined, 1000, undefined, 'paid'),
    () => throwingTiers.upload(CUSTOM_KEY, Buffer.from('abc'), 'audio/wav', undefined, 'paid'),
  ]) {
    await assert.rejects(run, (error) => {
      assertNoSecrets(error.message, [FREE_CUSTOM_KEY]);
      assertNoSecrets(error.cause?.message || '', [FREE_CUSTOM_KEY]);
      assert.equal(error.cause?.code, 'ECONNREFUSED');
      assert.match(error.cause?.message || '', /ECONNREFUSED/);
      return true;
    });
  }
});

test('groqCheck, groqChat, groqTranscriber, siliconflowCheck, and siliconflowTranscriber redact bodies and transport errors', async () => {
  const secret401 = async () => jsonResponse(
    {
      message: `Invalid ${SF_KEY} ${CUSTOM_KEY} Bearer ${BEARER_TOKEN}`,
      error: { message: `Invalid ${GROQ_KEY} ${CUSTOM_KEY} via ${PROXY_URL}` },
    },
    401,
  );
  const secretThrow = async () => {
    const cause = Object.assign(
      new Error(`ECONNREFUSED ${PROXY_URL} Bearer ${BEARER_TOKEN} ${CUSTOM_KEY}`),
      { code: 'ECONNREFUSED' },
    );
    throw Object.assign(new Error(`proxy failed ${PROXY_URL} ${CUSTOM_KEY}`), { cause });
  };

  // groqCheck 401 & transport throw
  const gCheck401 = await groqCheck(secret401, CUSTOM_KEY);
  assert.equal(gCheck401.status, 401);
  assertNoSecrets(JSON.stringify(gCheck401.body));
  await assert.rejects(groqCheck(secretThrow, CUSTOM_KEY), (error) => {
    assertNoSecrets(error.message);
    assertNoSecrets(error.cause?.message || '');
    assert.equal(error.cause?.code, 'ECONNREFUSED');
    return true;
  });

  // groqChat 401 & transport throw
  const gChat401 = await groqChat({ httpFetch: secret401, key: CUSTOM_KEY, system: 's', prompt: 'p' });
  assert.equal(gChat401.status, 401);
  assertNoSecrets(JSON.stringify(gChat401.body));
  await assert.rejects(
    groqChat({ httpFetch: secretThrow, key: CUSTOM_KEY, system: 's', prompt: 'p' }),
    (error) => {
      assertNoSecrets(error.message);
      assertNoSecrets(error.cause?.message || '');
      return true;
    },
  );

  // groqTranscriber 401 & transport throw
  const wavBytes = tinyWav(1);
  const gTranscribe401 = await groqTranscriber({ httpFetch: secret401, bytes: wavBytes, kind: '.wav', seconds: 1 })(CUSTOM_KEY);
  assert.equal(gTranscribe401.status, 401);
  assertNoSecrets(JSON.stringify(gTranscribe401.body));
  await assert.rejects(
    groqTranscriber({ httpFetch: secretThrow, bytes: wavBytes, kind: '.wav', seconds: 1 })(CUSTOM_KEY),
    (error) => {
      assertNoSecrets(error.message);
      assertNoSecrets(error.cause?.message || '');
      return true;
    },
  );

  // siliconflowCheck 401 & transport throw
  const sfCheck401 = await siliconflowCheck(secret401, CUSTOM_KEY);
  assert.equal(sfCheck401.status, 401);
  assertNoSecrets(JSON.stringify(sfCheck401.body));
  await assert.rejects(siliconflowCheck(secretThrow, CUSTOM_KEY), (error) => {
    assertNoSecrets(error.message);
    assertNoSecrets(error.cause?.message || '');
    assert.equal(error.cause?.code, 'ECONNREFUSED');
    return true;
  });

  // siliconflowTranscriber 401 & transport throw
  const sfTranscribe401 = await siliconflowTranscriber({ httpFetch: secret401, bytes: wavBytes, kind: '.wav', seconds: 1 })(CUSTOM_KEY);
  assert.equal(sfTranscribe401.status, 401);
  assertNoSecrets(JSON.stringify(sfTranscribe401.body));
  await assert.rejects(
    siliconflowTranscriber({ httpFetch: secretThrow, bytes: wavBytes, kind: '.wav', seconds: 1 })(CUSTOM_KEY),
    (error) => {
      assertNoSecrets(error.message);
      assertNoSecrets(error.cause?.message || '');
      return true;
    },
  );
});

test('stageText and liveFinishFailed redact secrets before STAGE_CHARS truncation and preserve ordinary text', () => {
  // Secret straddling the STAGE_CHARS (400) boundary must be redacted BEFORE slicing.
  const prefix = `${'x'.repeat(STAGE_CHARS - 9)} `;
  const boundaryError = new Error(`${prefix}${GEMINI_KEY}`);
  const boundaryStage = stageText(boundaryError);
  assert.ok(boundaryStage.length <= STAGE_CHARS);
  assertNoSecrets(boundaryStage, ['AIzaSyD', 'AIza']);
  assert.ok(boundaryStage.endsWith('***'), `expected redacted suffix, got tail: ${boundaryStage.slice(-20)}`);

  // Multiple credential classes in one persisted job.stage string.
  const multiStage = stageText(
    new Error(`429 rate limit via ${PROXY_URL} Bearer ${BEARER_TOKEN} ${GROQ_KEY} ${SF_KEY} ${CUSTOM_KEY}`),
    [CUSTOM_KEY],
  );
  assertNoSecrets(multiStage);
  assert.match(multiStage, /429 rate limit/);
  assert.match(multiStage, /proxy\.corp:8080/);

  // Non-secret diagnostic text stays intact.
  const plain = 'ECONNREFUSED 127.0.0.1:8080 (429 rate limit exceeded)';
  assert.equal(stageText(new Error(plain)), plain);

  const finish = liveFinishFailed('补全译文', `failed with ${GEMINI_KEY} and Bearer ${BEARER_TOKEN}`);
  assertNoSecrets(finish);
  assert.match(finish, /^补全译文没有完成：/);

  // liveFinishFailed redacts a secret straddling the 160-char slice boundary BEFORE slicing.
  const finishBoundary = liveFinishFailed('补完润色', new Error(`${'x'.repeat(152)} ${GEMINI_KEY}`));
  assertNoSecrets(finishBoundary, ['AIzaSyD', 'AIza']);
  assert.ok(finishBoundary.endsWith('***'), `expected redacted suffix, got tail: ${finishBoundary.slice(-20)}`);
  assert.ok(finishBoundary.length <= '补完润色没有完成：'.length + 160);
});

test('audio.test IPC handler strips both prefixed and literal configured keys on thrown errors and HTTP failures', async (t) => {
  let mode = 'throw';
  const httpFetch = async (url) => {
    if (mode === 'throw') {
      // Realistic Node/longFetch TypeError('fetch failed', { cause }) with secret straddling the 200-char boundary
      // plus another configured tier's literal key (unknown to tiers.check, redacted by operations.js).
      const pad = 'ECONNREFUSED proxy.corp:8080 '.padEnd(185, '.');
      const cause = Object.assign(
        new Error(`${pad} ${FREE_CUSTOM_KEY} ${CUSTOM_KEY} ${GEMINI_KEY} Bearer ${BEARER_TOKEN} ${PROXY_URL}`),
        { code: 'ECONNREFUSED' },
      );
      throw new TypeError('fetch failed', { cause });
    }
    if (mode === 'directThrow') {
      const pad = 'ECONNREFUSED proxy.corp:8080 '.padEnd(185, '.');
      throw new Error(`${pad} ${FREE_CUSTOM_KEY}`);
    }
    if (String(url).includes('api.groq.com')) {
      return jsonResponse({ error: { message: `401 invalid ${GROQ_KEY}` } }, 401);
    }
    if (String(url).includes('api.siliconflow.cn')) {
      return jsonResponse({ message: `401 invalid ${SF_KEY}` }, 401);
    }
    return jsonResponse({ error: { message: `401 invalid ${CUSTOM_KEY} ${GEMINI_KEY}` } }, 401);
  };

  const service = await createIsolatedService(t, httpFetch);
  await service.call('audio.settings.set', {
    freeKey: FREE_CUSTOM_KEY,
    paidKey: CUSTOM_KEY,
    groqKey: GROQ_KEY,
    siliconflowKey: SF_KEY,
  });

  // 1. Thrown transport error (fetch failed + cause) goes through operations.js audio.test .catch(...) handler.
  const thrownReport = await service.call('audio.test', { tier: 'paid' });
  assert.equal(thrownReport.paid.ok, false);
  assert.ok(thrownReport.paid.message.length <= 200);
  assertNoSecrets(thrownReport.paid.message, [FREE_CUSTOM_KEY, 'my-secondary', 'my-custom', 'AIza']);
  assert.match(thrownReport.paid.message, /ECONNREFUSED proxy\.corp:8080/);

  // 2. Direct error.message carrying another configured tier's literal key straddling char 200.
  mode = 'directThrow';
  const directReport = await service.call('audio.test', { tier: 'paid' });
  assert.equal(directReport.paid.ok, false);
  assert.ok(directReport.paid.message.length <= 200);
  assertNoSecrets(directReport.paid.message, [FREE_CUSTOM_KEY, 'my-secondary']);
  assert.match(directReport.paid.message, /ECONNREFUSED proxy\.corp:8080/);

  // 3. Non-2xx provider responses across paid, groq, and siliconflow tiers.
  mode = 'http401';
  const httpReport = await service.call('audio.test', {});
  for (const tier of ['paid', 'groq', 'siliconflow']) {
    assert.equal(httpReport[tier].ok, false, `${tier} should report failure`);
    assertNoSecrets(httpReport[tier].message);
    assert.match(httpReport[tier].message, /401/);
  }
});

// Behavioral RED -> GREEN tests for secret redaction in TUI host action error formatters (#2471).
// Run: node --test packages/studyhub-tui/tests/tui-action-error-redaction.test.mjs
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { tsImport } from 'tsx/esm/api';

const {
  HostActionError,
  callAction,
  errorMessage,
  localizeBackendError,
  tryAction,
} = await tsImport('../src/host/sample-actions.ts', import.meta.url);

const SECRET_SAMPLES = {
  bearer: 'Bearer sk-proj-TestSecretKey1234567890',
  skProj: 'sk-proj-AnotherSecretKey1234567890',
  google: 'AIzaSyD1234567890TestSecretKey',
  groq: 'gsk_TestGroqSecretKey1234567890',
  jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEyMyJ9.sigSecretValue12345',
  userPass: 'user42:pass99Secret',
  queryToken: 'tok_QuerySecretValue123',
  jsonToken: 'json-secret-token-value-123',
};

function assertNoRawSecrets(text) {
  for (const secret of Object.values(SECRET_SAMPLES)) {
    assert.equal(text.includes(secret), false, `Expected secret to be redacted from: ${text}`);
  }
  assert.equal(text.includes('sk-proj-TestSecretKey1234567890'), false);
}

describe('sample-actions error secret redaction', () => {
  test('localizeBackendError redacts secrets across en, zh, Chinese text, and localized templates', () => {
    const enOut = localizeBackendError(
      `Upstream failed (${SECRET_SAMPLES.bearer}, ${SECRET_SAMPLES.google}, ${SECRET_SAMPLES.groq})`,
      'en',
    );
    assertNoRawSecrets(enOut);
    assert.match(enOut, /Bearer \[REDACTED\]/);
    assert.match(enOut, /\[REDACTED\]/);

    const zhUnmatched = localizeBackendError(
      `Proxy error https://${SECRET_SAMPLES.userPass}@proxy.local/v1?api_key=${SECRET_SAMPLES.google}&token=${SECRET_SAMPLES.queryToken}`,
      'zh',
    );
    assertNoRawSecrets(zhUnmatched);
    assert.match(zhUnmatched, /https:\/\/\[REDACTED\]@proxy\.local\/v1\?api_key=\[REDACTED\]&token=\[REDACTED\]/);

    const zhNative = localizeBackendError(`请求失败：凭证 ${SECRET_SAMPLES.jwt} 无效`, 'zh');
    assertNoRawSecrets(zhNative);
    assert.equal(zhNative, '请求失败：凭证 [REDACTED] 无效');

    const zhTemplateWithSecret = localizeBackendError(`Deck not found: ${SECRET_SAMPLES.skProj}`, 'zh');
    assertNoRawSecrets(zhTemplateWithSecret);
    assert.equal(zhTemplateWithSecret, '未找到该题组: [REDACTED]');
  });

  test('localizeBackendError preserves ordinary non-secret English and Chinese behavior', () => {
    assert.equal(localizeBackendError('Review has ended.', 'zh'), '本轮练习已结束');
    assert.equal(localizeBackendError('Review has ended.', 'en'), 'Review has ended.');
    assert.equal(localizeBackendError('Deck not found: sample-deck-patterns', 'zh'), '未找到该题组: sample-deck-patterns');
    assert.equal(localizeBackendError('', 'zh'), '');
  });

  test('errorMessage redacts string, Error, nested .error/.message, JSON.stringify, and String fallbacks', () => {
    assert.equal(errorMessage(null, 'en'), 'Unknown error');
    assert.equal(errorMessage(undefined, 'en'), 'Unknown error');

    const fromStr = errorMessage(`Auth ${SECRET_SAMPLES.bearer}`, 'en');
    assertNoRawSecrets(fromStr);
    assert.equal(fromStr, 'Auth Bearer [REDACTED]');

    const fromErr = errorMessage(new Error(`Invalid key ${SECRET_SAMPLES.skProj} and JWT ${SECRET_SAMPLES.jwt}`), 'en');
    assertNoRawSecrets(fromErr);
    assert.equal(fromErr, 'Invalid key [REDACTED] and JWT [REDACTED]');

    const fromMessageProp = errorMessage({ message: `Groq failed ${SECRET_SAMPLES.groq}`, code: 'ERR_401' }, 'en');
    assertNoRawSecrets(fromMessageProp);
    assert.equal(fromMessageProp, 'Groq failed [REDACTED]');

    const fromNestedError = errorMessage({ error: { error: `Proxy https://${SECRET_SAMPLES.userPass}@proxy.local` } }, 'en');
    assertNoRawSecrets(fromNestedError);
    assert.equal(fromNestedError, 'Proxy https://[REDACTED]@proxy.local');

    const fromJsonFallback = errorMessage({
      token: SECRET_SAMPLES.jsonToken,
      apiKey: SECRET_SAMPLES.google,
      accessToken: 'opaque-tok-123',
      refreshToken: 'opaque-ref-456',
      clientSecret: 'opaque-sec-789',
      privateKey: 'opaque-pk-000',
      maxTokens: 4096,
      courseKey: 'bio-101',
      code: 'STUDY_ERROR',
    }, 'en');
    assertNoRawSecrets(fromJsonFallback);
    for (const raw of ['opaque-tok-123', 'opaque-ref-456', 'opaque-sec-789', 'opaque-pk-000']) {
      assert.equal(fromJsonFallback.includes(raw), false);
    }
    assert.equal(
      fromJsonFallback,
      '{"token":"[REDACTED]","apiKey":"[REDACTED]","accessToken":"[REDACTED]","refreshToken":"[REDACTED]","clientSecret":"[REDACTED]","privateKey":"[REDACTED]","maxTokens":4096,"courseKey":"bio-101","code":"STUDY_ERROR"}',
    );

    const circular = { toString() { return `Circular error: ${SECRET_SAMPLES.bearer} ${SECRET_SAMPLES.skProj}`; } };
    circular.self = circular;
    const fromStringFallback = errorMessage(circular, 'en');
    assertNoRawSecrets(fromStringFallback);
    assert.equal(fromStringFallback, 'Circular error: Bearer [REDACTED] [REDACTED]');

    const undefinedJson = { toJSON() { return undefined; }, toString() { return `Fallback token=${SECRET_SAMPLES.queryToken}`; } };
    const fromUndefinedJson = errorMessage(undefinedJson, 'en');
    assertNoRawSecrets(fromUndefinedJson);
    assert.equal(fromUndefinedJson, 'Fallback token=[REDACTED]');
  });

  test('errorMessage preserves ordinary non-secret messages and error codes', () => {
    assert.equal(errorMessage(new Error('STUDY_ERROR: Request failed with status 401 (ERR_AUTH_REQUIRED)'), 'en'),
      'STUDY_ERROR: Request failed with status 401 (ERR_AUTH_REQUIRED)');
    assert.equal(errorMessage({ message: 'Deck not found: deck-42' }, 'zh'), '未找到该题组: deck-42');
    assert.equal(
      errorMessage({ code: 'EMPTY_RESPONSE', status: 404, maxTokens: 1024, deckKey: 'd1', primaryKey: 'id' }, 'en'),
      '{"code":"EMPTY_RESPONSE","status":404,"maxTokens":1024,"deckKey":"d1","primaryKey":"id"}',
    );
  });

  test('tryAction redacts string errors, object errors, JSON fallback payloads, details, and rejected Errors', async () => {
    const stringErrHost = {
      async call() {
        return {
          ok: false,
          code: 'UPSTREAM_ERR',
          error: `https://${SECRET_SAMPLES.userPass}@proxy.local/v1?api_key=${SECRET_SAMPLES.google}&token=${SECRET_SAMPLES.queryToken}`,
        };
      },
    };
    const strRes = await tryAction(stringErrHost, 'study.voicePack');
    assert.equal(strRes.ok, false);
    assert.equal(strRes.error.code, 'UPSTREAM_ERR');
    assertNoRawSecrets(strRes.error.message);
    assert.match(strRes.error.message, /https:\/\/\[REDACTED\]@proxy\.local\/v1\?api_key=\[REDACTED\]&token=\[REDACTED\]/);

    const objErrHost = {
      async call() {
        return {
          ok: false,
          error: {
            message: `Auth failed: ${SECRET_SAMPLES.bearer}`,
            code: 'AUTH_ERR',
            details: {
              url: `https://${SECRET_SAMPLES.userPass}@proxy.local`,
              token: SECRET_SAMPLES.jsonToken,
              status: 401,
            },
          },
        };
      },
    };
    const objRes = await tryAction(objErrHost, 'snapshot');
    assert.equal(objRes.ok, false);
    assert.equal(objRes.error.code, 'AUTH_ERR');
    assertNoRawSecrets(objRes.error.message);
    assertNoRawSecrets(JSON.stringify(objRes.error.details));
    assert.equal(objRes.error.details.status, 401);

    const jsonErrHost = {
      async call() {
        return {
          ok: false,
          error: {
            token: SECRET_SAMPLES.jsonToken,
            apiKey: SECRET_SAMPLES.google,
          },
        };
      },
    };
    const jsonRes = await tryAction(jsonErrHost, 'source.add');
    assert.equal(jsonRes.ok, false);
    assertNoRawSecrets(jsonRes.error.message);
    assert.match(jsonRes.error.message, /"token":"\[REDACTED\]"/);

    const throwHost = {
      async call() {
        const err = new Error(`Rejected ${SECRET_SAMPLES.jwt} ${SECRET_SAMPLES.groq}`);
        err.code = 'NET_FAIL';
        throw err;
      },
    };
    const throwRes = await tryAction(throwHost, 'review.start');
    assert.equal(throwRes.ok, false);
    assert.equal(throwRes.error.code, 'NET_FAIL');
    assertNoRawSecrets(throwRes.error.message);
  });

  test('callAction throws HostActionError with redacted message and details while preserving code, action, and non-secret details', async () => {
    const failingHost = {
      async call() {
        return {
          ok: false,
          error: {
            message: `Call failed with ${SECRET_SAMPLES.skProj} and ${SECRET_SAMPLES.bearer}`,
            code: 'PROVIDER_AUTH',
            details: { url: `https://${SECRET_SAMPLES.userPass}@proxy.local`, retryable: false },
          },
        };
      },
    };
    await assert.rejects(
      callAction(failingHost, 'study.voicePack'),
      (err) => {
        assert.ok(err instanceof HostActionError);
        assert.equal(err.action, 'study.voicePack');
        assert.equal(err.code, 'PROVIDER_AUTH');
        assertNoRawSecrets(err.message);
        assertNoRawSecrets(errorMessage(err.details, 'en'));
        assert.equal(err.details.retryable, false);
        return true;
      },
    );

    const plainDetails = { field: 'deckId', maxTokens: 2048, courseKey: 'chem-1', retryable: true };
    const directPlain = new HostActionError('deck.get', 'Deck not found', 'NOT_FOUND', plainDetails);
    assert.equal(directPlain.message, 'Deck not found');
    assert.equal(directPlain.code, 'NOT_FOUND');
    assert.equal(directPlain.action, 'deck.get');
    assert.equal(directPlain.details, plainDetails);

    const shared = { accessToken: 'opaque-tok-123', refreshToken: 'opaque-ref-456' };
    const dagErr = new HostActionError('act', 'msg', 'CODE', { first: shared, second: shared });
    assert.deepEqual(dagErr.details, {
      first: { accessToken: '[REDACTED]', refreshToken: '[REDACTED]' },
      second: { accessToken: '[REDACTED]', refreshToken: '[REDACTED]' },
    });

    const cyc = { clientSecret: 'opaque-sec-789', privateKey: 'opaque-pk-000' };
    cyc.self = cyc;
    const cycErr = new HostActionError('act', 'msg', 'CODE', cyc);
    assert.deepEqual(cycErr.details, { clientSecret: '[REDACTED]', privateKey: '[REDACTED]', self: '[Circular]' });

    const directSecret = new HostActionError('deck.get', `Failed ${SECRET_SAMPLES.groq}`, 'AUTH');
    assertNoRawSecrets(directSecret.message);
    assert.equal(directSecret.message, 'Failed [REDACTED]');
  });
});

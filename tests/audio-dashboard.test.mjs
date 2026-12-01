import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, mkdir, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { audioDashboard, audioRequestMetadata, audioUsageFetch, keyId, rateHeaders, recordAudioUsage, summarizeAudioUsage, usageTokens } from '../lib/audio-dashboard.js';
import { AUDIO_DEFAULTS, publicAudioSettings, saveAudioSettings } from '../lib/audio-settings.js';
import { GeminiTiers } from '../lib/gemini.js';
import { groqChat } from '../lib/groq.js';
import { textKey } from '../lib/audio-import.js';
import { correctionEffort } from '../lib/live-correction-agent.js';
import { applyCorrections } from '../lib/transcript.js';

const settings = { ...AUDIO_DEFAULTS, freeKey: 'AIza_test_free_00000000000000', paidKey: 'AIza_test_paid_00000000000000', groqKey: 'gsk_test_00000000000000000000' };
const request = (tier, at, extra = {}) => ({ type: 'request', tier, keyId: keyId(settings[`${tier}Key`]), at, model: settings.transcribeModel, status: 200, ...extra });
const now = Date.parse('2026-09-30T12:00:00Z');

test('concurrent Gemini replies report their own reasoning after independent fallback', async () => {
  const reasoning = {}, held = [];
  const tiers = new GeminiTiers({ keys: { paid: settings.paidKey }, fetch: async (url, init) => {
    const body = JSON.parse(init.body), prompt = body.contents[0].parts[0].text;
    if (prompt === 'fallback' && body.generationConfig?.thinkingConfig)
      return new Response(JSON.stringify({ error: { message: 'unsupported thinking' } }), { status: 400 });
    await new Promise(resolve => held.push({ prompt, resolve }));
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: prompt }] } }] }));
  } });
  const one = tiers.complete('gemini-3-flash', 'system', 'fallback', { thinkingLevel: 'high', onReasoning: value => { reasoning.fallback = value; } });
  const two = tiers.complete('gemini-3-flash', 'system', 'accepted', { thinkingLevel: 'high', onReasoning: value => { reasoning.accepted = value; } });
  for (const pollUntil = Date.now() + 10_000; Date.now() < pollUntil && held.length < 2;) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(held.length, 2);
  held.find(item => item.prompt === 'accepted').resolve();
  held.find(item => item.prompt === 'fallback').resolve();
  assert.deepEqual(await Promise.all([one, two]), ['fallback', 'accepted']);
  assert.deepEqual(reasoning, { accepted: 'high', fallback: 'default' });
});
async function home(t) {
  const root = await mkdtemp(join(tmpdir(), 'audio-dashboard-')), previous = process.env.DSH_HOME;
  process.env.DSH_HOME = root;
  t.after(async () => { await audioDashboard(settings); if (previous === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = previous; await rm(root, { force: true, recursive: true }); });
  return root;
}
test('daily use follows Pacific midnight, separates models, ignores old keys and counts failed attempts', () => {
  const usage = summarizeAudioUsage([
    request('free', Date.parse('2026-09-30T06:59:00Z')), request('free', Date.parse('2026-09-30T07:01:00Z')),
    request('free', now, { model: settings.textModel, status: 429 }), request('paid', now, { audioSeconds: 120 }),
    request('free', now, { keyId: keyId('replaced-key') }), request('free', now + 1),
  ], { ...settings, dailyLimits: { [settings.transcribeModel]: 5 } }, now, { timeZone: 'America/Los_Angeles' });
  const free = usage.providers[0];
  assert.equal(free.today.requests, 2); assert.equal(free.today.limited, 1); assert.equal(free.total.requests, 3);
  assert.equal(free.models.find(model => model.model === settings.transcribeModel).remaining, 4);
  assert.equal(free.models.find(model => model.model === settings.textModel).remaining, null);
  assert.equal(usage.providers[2].today.audioSeconds, 120);
  assert.equal(usage.trend.at(-1).free, 2);
});
test('a rate-limited or unreachable attempt does not use up the daily quota, though it is still listed as a failure', () => {
  const at = now - 60000;
  const usage = summarizeAudioUsage([
    request('free', at), request('free', at + 1), request('free', at + 2),
    request('free', at + 3, { status: 429 }), request('free', at + 4, { status: 429 }), request('free', at + 5, { status: 429 }),
    request('free', at + 6, { status: 0 }),
  ], { ...settings, dailyLimits: { [settings.transcribeModel]: 25 } }, now);
  const free = usage.providers[0], model = free.models.find(item => item.model === settings.transcribeModel);
  assert.equal(model.used, 3, 'only the three that reached the model count against the 25');
  assert.equal(model.remaining, 22);
  assert.equal(free.today.requests, 7, 'every attempt is still shown');
  assert.equal(free.today.limited, 3); assert.equal(free.today.failures, 4);
});
test('Groq response quota is distinguished from estimates and expires instead of claiming reset data', () => {
  const headers = new Headers({ 'x-ratelimit-limit-requests': '2000', 'x-ratelimit-remaining-requests': '1977', 'x-ratelimit-reset-requests': '2m59.56s' });
  const quota = rateHeaders(headers, now);
  assert.equal(quota.expiresAt, now + 179560);
  const events = [request('groq', now, { model: settings.groqTranscribeModel, quota })];
  const fresh = summarizeAudioUsage(events, settings, now).providers[1].models[0];
  assert.equal(fresh.remaining, 1977); assert.equal(fresh.source, 'provider');
  const expired = summarizeAudioUsage(events, settings, now + 180000).providers[1].models[0];
  assert.equal(expired.remaining, null); assert.equal(expired.source, 'unknown'); assert.ok(expired.lastQuota);
  assert.equal(rateHeaders(new Headers(), now), null);
});
test('ledger records concurrent real HTTP attempts, survives reload, and contains no keys or prompts', async t => {
  const root = await home(t);
  let calls = 0;
  const fetch = audioUsageFetch(settings, async () => {
    if (++calls === 1) return new Response(JSON.stringify({ error: { message: 'quota reached' } }), { status: 429 });
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{}' }] } }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 10 } }));
  });
  const tiers = new GeminiTiers({ keys: { free: settings.freeKey }, fetch, sleep: async () => {} });
  await tiers.complete(settings.textModel, 'Secret system prompt', 'Secret lecture content', { thinkingLevel: 'high', stage: 'proofread' });
  await Promise.all(Array.from({ length: 12 }, () => recordAudioUsage(request('free', Date.now()))));
  const usage = await audioDashboard(settings);
  assert.equal(usage.providers[0].today.requests, 14); assert.equal(usage.providers[0].today.failures, 1);
  assert.equal(usage.providers[0].today.inputTokens, 100);
  const text = await readFile(join(root, 'study', 'audio-usage', `${new Date().toISOString().slice(0, 10)}.jsonl`), 'utf8');
  for (const secret of [settings.freeKey, settings.paidKey, settings.groqKey, 'Secret system', 'Secret lecture', 'quota reached']) assert.ok(!text.includes(secret));
  assert.ok(!JSON.stringify(usage).includes(keyId(settings.freeKey)));
  assert.equal((await audioDashboard(settings)).providers[0].today.requests, 14);
});
test('network failure is recorded once and key validation / uploads are not model quota requests', async t => {
  await home(t);
  const fetch = audioUsageFetch(settings, async () => { throw new Error('network'); });
  const init = { headers: { 'x-goog-api-key': settings.freeKey } };
  await assert.rejects(fetch('https://generativelanguage.googleapis.com/v1beta/models/x:generateContent', init), /network/);
  await assert.rejects(fetch('https://generativelanguage.googleapis.com/v1beta/models', init), /network/);
  assert.equal((await audioDashboard(settings)).providers[0].today.requests, 1);
});
test('large daily logs stream into counters, retain every call, discard oversized partial lines, and prune old days', async t => {
  const root = await home(t), directory = join(root, 'study', 'audio-usage');
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, '2000-01-01.jsonl'), '{}\n');
  const event = request('free', Date.now(), { inputTokens: 10 });
  const file = join(directory, `${new Date().toISOString().slice(0, 10)}.jsonl`);
  await writeFile(file, (JSON.stringify(event) + '\n').repeat(10000) + 'x'.repeat(50000) + '\n' + JSON.stringify(event) + '\n' + '{"incomplete":');
  const summary = await audioDashboard(settings);
  assert.equal(summary.providers[0].today.requests, 10001);
  assert.equal(summary.providers[0].today.inputTokens, 100010);
  await recordAudioUsage(request('paid', Date.now()));
  assert.ok(!(await readdir(directory)).includes('2000-01-01.jsonl'));
});
test('model reasoning and quota settings validate, persist, and invalidate only processed text checkpoints', async t => {
  await home(t);
  const saved = await saveAudioSettings({ proofreadReasoning: 'high', translateReasoning: 'low', dailyLimits: { [settings.transcribeModel]: 12 } });
  assert.equal(saved.proofreadReasoning, 'high'); assert.equal(saved.translateReasoning, 'low');
  assert.equal(publicAudioSettings(saved).dailyLimits[settings.transcribeModel], 12);
  await assert.rejects(saveAudioSettings({ proofreadReasoning: 'ultra' }), /推理强度/);
  await assert.rejects(saveAudioSettings({ dailyLimits: { [settings.transcribeModel]: -1 } }), /每日额度/);
  const context = { subject: '', vocabulary: [], settings };
  assert.notEqual(textKey(context), textKey({ ...context, settings: { ...settings, proofreadReasoning: 'high' } }));
  assert.notEqual(textKey(context), textKey({ ...context, settings: { ...settings, translateReasoning: 'medium' } }));
});
test('native reasoning respects supported medium/high and falls back when unavailable', async () => {
  const ctx = { llm: { resolveModelInfo: async () => ({ reasoning: { efforts: [{ id: 'low' }, { id: 'medium' }, { id: 'high' }] } }) } };
  const route = { provider: 'test-provider', model: 'test-model' };
  for (const level of ['low', 'medium', 'high']) assert.equal(await correctionEffort(ctx, route, level), level);
  assert.equal(await correctionEffort(ctx, route, 'default'), undefined);
  assert.equal(await correctionEffort({ llm: {} }, route, 'high'), undefined);
});
test('Groq receives high reasoning when supported and reports fallback when rejected', async () => {
  const forms = [];
  const result = await groqChat({ model: 'openai/gpt-oss-120b', key: 'test', reasoningEffort: 'high', fetch: async (_, init) => {
    forms.push(JSON.parse(init.body));
    return new Response('{}', { status: forms.length === 1 ? 400 : 200 });
  } });
  assert.equal(forms[0].reasoning_effort, 'high'); assert.equal(forms[1].reasoning_effort, undefined);
  assert.equal(result.reasoning, 'default');
});
test('unchanged Big Four output is skipped as no change, never counted as low confidence review', () => {
  const result = applyCorrections("That makes more sense if I'm Accenture, if I'm the Big Four, if I'm NCS", [{ wrong: 'the Big Four', right: 'the Big Four', confidence: 'low', reason: '无错误，保留原文' }]);
  assert.equal(result.applied.length, 0); assert.equal(result.skipped[0].skipped, 'empty');
  assert.equal(result.skipped.filter(item => item.skipped === 'low-confidence').length, 0);
});

test('transcription replies without candidatesTokenCount still count output tokens, and unreported output is not shown as zero', () => {
  assert.deepEqual(usageTokens({ usageMetadata: { promptTokenCount: 62783, totalTokenCount: 70000 } }), { inputTokens: 62783, outputTokens: 7217, cachedInputTokens: 0 });
  assert.equal(usageTokens({ usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 3, totalTokenCount: 18 } }).outputTokens, 8);
  assert.equal(usageTokens({ usage: { prompt_tokens: 4, completion_tokens: 2 } }).outputTokens, 2);
  const events = [request('free', now, { inputTokens: 62783, outputTokens: 0 }), request('free', now, { inputTokens: 10, outputTokens: 5 }),
    request('groq', now, { model: settings.groqTranscribeModel, audioSeconds: 600 }), request('free', now, { status: 429 })];
  const [free, groq] = summarizeAudioUsage(events, settings, now).providers;
  assert.equal(free.today.outputUnknown, 1); assert.equal(groq.today.outputUnknown, 0);
  assert.equal(free.today.limited, 1); assert.equal(free.today.failures, 1);
});

test('mixed-case plain headers, Headers instances, and header arrays classify tiers, keyId, and quota in metadata and fetch', async t => {
  await home(t);
  const fullSettings = { ...settings, siliconflowKey: 'sk-sf-test-0000000000000000' };
  const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${fullSettings.textModel}:generateContent`;
  const groqUrl = 'https://api.groq.com/openai/v1/chat/completions';
  const sfUrl = 'https://api.siliconflow.cn/v1/audio/transcriptions';

  assert.deepEqual(audioRequestMetadata(geminiUrl, { headers: { 'X-Goog-Api-Key': fullSettings.freeKey } }, fullSettings),
    { tier: 'free', keyId: keyId(fullSettings.freeKey), model: fullSettings.textModel, stage: 'text', reasoning: 'default' });
  assert.deepEqual(audioRequestMetadata(geminiUrl, { headers: new Headers({ 'X-Goog-Api-Key': fullSettings.paidKey }) }, fullSettings),
    { tier: 'paid', keyId: keyId(fullSettings.paidKey), model: fullSettings.textModel, stage: 'text', reasoning: 'default' });
  assert.deepEqual(audioRequestMetadata(geminiUrl, { headers: [['X-Goog-Api-Key', fullSettings.freeKey]] }, fullSettings),
    { tier: 'free', keyId: keyId(fullSettings.freeKey), model: fullSettings.textModel, stage: 'text', reasoning: 'default' });

  assert.deepEqual(audioRequestMetadata(groqUrl, { headers: { Authorization: `bearer  ${fullSettings.groqKey}` }, audioUsage: { model: fullSettings.groqTextModel } }, fullSettings),
    { tier: 'groq', keyId: keyId(fullSettings.groqKey), model: fullSettings.groqTextModel, stage: 'text', reasoning: 'default' });
  assert.deepEqual(audioRequestMetadata(groqUrl, { headers: new Headers({ Authorization: `Bearer ${fullSettings.groqKey}` }), audioUsage: { model: fullSettings.groqTextModel } }, fullSettings),
    { tier: 'groq', keyId: keyId(fullSettings.groqKey), model: fullSettings.groqTextModel, stage: 'text', reasoning: 'default' });
  assert.deepEqual(audioRequestMetadata(sfUrl, { headers: [['Authorization', `BEARER  ${fullSettings.siliconflowKey}`]], audioUsage: { model: fullSettings.siliconflowTranscribeModel } }, fullSettings),
    { tier: 'siliconflow', keyId: keyId(fullSettings.siliconflowKey), model: fullSettings.siliconflowTranscribeModel, stage: 'transcribe', reasoning: 'default' });
  assert.deepEqual(audioRequestMetadata(groqUrl, { headers: { Authorization: 'Bearer   ' } }, fullSettings),
    { tier: 'other', keyId: '', model: 'unknown', host: 'api.groq.com', stage: 'text', reasoning: 'default' });
  assert.deepEqual(audioRequestMetadata(groqUrl, { headers: { Authorization: 'Basic dXNlcjpwYXNz' } }, fullSettings),
    { tier: 'other', keyId: '', model: 'unknown', host: 'api.groq.com', stage: 'text', reasoning: 'default' });
  assert.deepEqual(audioRequestMetadata(geminiUrl, { headers: new Map([['X-Goog-Api-Key', fullSettings.freeKey]]) }, fullSettings),
    { tier: 'free', keyId: keyId(fullSettings.freeKey), model: fullSettings.textModel, stage: 'text', reasoning: 'default' });
  assert.deepEqual(audioRequestMetadata(geminiUrl, { headers: { 'x-goog-api-key': '', 'X-Goog-Api-Key': fullSettings.paidKey } }, fullSettings),
    { tier: 'paid', keyId: keyId(fullSettings.paidKey), model: fullSettings.textModel, stage: 'text', reasoning: 'default' });

  const metered = audioUsageFetch(fullSettings, async url => {
    const target = String(url);
    const headers = target.includes('groq')
      ? { 'x-ratelimit-limit-requests': '2000', 'x-ratelimit-remaining-requests': '1999', 'x-ratelimit-reset-requests': '1m' }
      : target.includes('siliconflow')
        ? { 'x-ratelimit-limit-requests': '500', 'x-ratelimit-remaining-requests': '499', 'x-ratelimit-reset-requests': '30s' }
        : {};
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
  });
  await metered(geminiUrl, { headers: { 'X-Goog-Api-Key': fullSettings.freeKey } });
  await metered(geminiUrl, { headers: new Headers({ 'X-Goog-Api-Key': fullSettings.paidKey }) });
  await metered(geminiUrl, { headers: [['X-Goog-Api-Key', fullSettings.freeKey]] });
  await metered(groqUrl, { headers: { Authorization: `bearer  ${fullSettings.groqKey}` }, audioUsage: { model: fullSettings.groqTextModel } });
  await metered(sfUrl, { headers: [['Authorization', `Bearer ${fullSettings.siliconflowKey}`]], audioUsage: { model: fullSettings.siliconflowTranscribeModel } });
  await metered(sfUrl, { headers: new Headers({ Authorization: `bearer ${fullSettings.siliconflowKey}` }), audioUsage: { model: fullSettings.siliconflowTranscribeModel } });

  assert.equal(metered.recorded, 6);
  assert.equal(metered.unrecorded, 0);
  const usage = await audioDashboard(fullSettings);
  assert.equal(usage.providers.find(p => p.tier === 'free').today.requests, 2);
  assert.equal(usage.providers.find(p => p.tier === 'paid').today.requests, 1);
  const groqSummary = usage.providers.find(p => p.tier === 'groq');
  assert.equal(groqSummary.today.requests, 1);
  assert.equal(groqSummary.models.find(m => m.model === fullSettings.groqTextModel).remaining, 1999);
  const sfSummary = usage.providers.find(p => p.tier === 'siliconflow');
  assert.equal(sfSummary.today.requests, 2);
  assert.equal(sfSummary.models.find(m => m.model === fullSettings.siliconflowTranscribeModel).remaining, 499);
});

test('Request and URL inputs, null/undefined init, Fetch-spec precedence, and case-insensitive method work in metadata and fetch', async t => {
  await home(t);
  const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${settings.textModel}:generateContent`;
  const geminiReq = new Request(geminiUrl, { method: 'POST', headers: { 'X-Goog-Api-Key': settings.freeKey } });
  assert.deepEqual(audioRequestMetadata(geminiReq, undefined, settings),
    { tier: 'free', keyId: keyId(settings.freeKey), model: settings.textModel, stage: 'text', reasoning: 'default' });
  assert.deepEqual(audioRequestMetadata(geminiReq, null, settings),
    { tier: 'free', keyId: keyId(settings.freeKey), model: settings.textModel, stage: 'text', reasoning: 'default' });
  assert.deepEqual(audioRequestMetadata(new URL(geminiUrl), { headers: { 'X-Goog-Api-Key': settings.paidKey } }, settings),
    { tier: 'paid', keyId: keyId(settings.paidKey), model: settings.textModel, stage: 'text', reasoning: 'default' });

  // Fetch-spec precedence: init.headers overrides Request.headers; init.method overrides Request.method; method is case-insensitive.
  assert.deepEqual(audioRequestMetadata(geminiReq, { headers: { 'x-goog-api-key': settings.paidKey } }, settings),
    { tier: 'paid', keyId: keyId(settings.paidKey), model: settings.textModel, stage: 'text', reasoning: 'default' });
  assert.deepEqual(audioRequestMetadata(geminiReq, { headers: {} }, settings),
    { tier: 'other', keyId: '', model: settings.textModel, host: 'generativelanguage.googleapis.com', stage: 'text', reasoning: 'default' });

  const customGet = new Request('https://api.example.com/v1/custom', { method: 'GET', headers: { Authorization: 'Bearer custom-secret' } });
  assert.equal(audioRequestMetadata(customGet, undefined, settings), null);
  assert.deepEqual(audioRequestMetadata(customGet, { method: 'post' }, settings),
    { tier: 'other', keyId: keyId('custom-secret'), model: 'unknown', host: 'api.example.com', stage: 'text', reasoning: 'default' });

  const customPost = new Request('https://api.example.com/v1/custom', { method: 'POST', headers: { Authorization: 'Bearer custom-secret' } });
  assert.equal(audioRequestMetadata(customPost, { method: 'get' }, settings), null);
  assert.deepEqual(audioRequestMetadata('https://api.example.com/v1/custom', { method: 'post', headers: { Authorization: 'bearer  custom-secret' } }, settings),
    { tier: 'other', keyId: keyId('custom-secret'), model: 'unknown', host: 'api.example.com', stage: 'text', reasoning: 'default' });

  const metered = audioUsageFetch(settings, async () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'x-test': '1' } }));
  const res = await metered(geminiReq);
  assert.equal(res.status, 200);
  assert.equal(res.ok, true);
  assert.equal(res.headers.get('x-test'), '1');
  assert.deepEqual(await res.json(), { ok: true });
  await metered(new Request(geminiUrl, { method: 'POST', headers: { 'X-Goog-Api-Key': settings.freeKey } }), { headers: { 'x-goog-api-key': settings.paidKey } });
  await metered(new Request('https://api.example.com/v1/custom', { method: 'GET' }), { method: 'post', headers: { Authorization: 'Bearer custom-secret' } });
  await metered(new URL(geminiUrl), null);
  assert.equal(metered.recorded, 4);
  const usage = await audioDashboard(settings);
  assert.equal(usage.providers.find(p => p.tier === 'free').today.requests, 1);
  assert.equal(usage.providers.find(p => p.tier === 'paid').today.requests, 1);
  assert.equal(usage.other.today.requests, 2);
});

test('malformed percent-encoded Gemini model path falls back to raw segment without throwing URIError', async t => {
  await home(t);
  const rawBad = 'https://generativelanguage.googleapis.com/v1beta/models/%ZZ:generateContent';
  const mixedBad = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5%ZZ:generateContent';
  const validEncoded = 'https://generativelanguage.googleapis.com/v1beta/models/gemini%2D2.5:generateContent';
  const init = { headers: { 'x-goog-api-key': settings.freeKey } };

  assert.equal(audioRequestMetadata(rawBad, init, settings).model, '%ZZ');
  assert.equal(audioRequestMetadata(mixedBad, init, settings).model, 'gemini-2.5%ZZ');
  assert.equal(audioRequestMetadata(validEncoded, init, settings).model, 'gemini-2.5');

  const metered = audioUsageFetch(settings, async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
  await metered(rawBad, init);
  await metered(mixedBad, init);
  assert.equal(metered.recorded, 2);
  const freeModels = (await audioDashboard(settings)).providers.find(p => p.tier === 'free').models.map(m => m.model);
  assert.ok(freeModels.includes('%ZZ'));
  assert.ok(freeModels.includes('gemini-2.5%ZZ'));
});

test('relative/unparseable URLs, null init destructuring, duck-typed Request, rateHeaders variants, and Gemini model fallback behave safely', async t => {
  await home(t);
  // (a) Relative / unparseable / nullish inputs return null instead of throwing synchronously.
  for (const bad of ['/api/health', 'not-a-url', '', null, undefined]) {
    assert.equal(audioRequestMetadata(bad, undefined, settings), null);
  }
  const relativeFetch = audioUsageFetch(settings, async (u, { method = 'GET' } = {}) =>
    new Response(JSON.stringify({ ok: true, u, method }), { status: 200 }));
  const relRes = await relativeFetch('/api/health');
  assert.deepEqual(await relRes.json(), { ok: true, u: '/api/health', method: 'GET' });
  const nullInitRes = await relativeFetch(`https://generativelanguage.googleapis.com/v1beta/models/${settings.textModel}:generateContent`, null);
  assert.equal(nullInitRes.status, 200);
  assert.equal(relativeFetch.recorded, 1);

  const defaultRejectionFetch = audioUsageFetch(settings);
  await assert.rejects(() => defaultRejectionFetch('/api/health'), { name: 'TypeError', message: 'Invalid URL' });

  // (b) Duck-typed Request-like object with audioUsage.seconds and plain headers.
  const duck = {
    url: 'https://api.groq.com/openai/v1/audio/transcriptions',
    method: 'post',
    headers: { Authorization: `bearer  ${settings.groqKey}` },
    audioUsage: { model: settings.groqTranscribeModel, seconds: 42 },
  };
  assert.deepEqual(audioRequestMetadata(duck, undefined, settings),
    { tier: 'groq', keyId: keyId(settings.groqKey), model: settings.groqTranscribeModel, stage: 'transcribe', reasoning: 'default' });
  const duckFetch = audioUsageFetch(settings, async () => new Response(JSON.stringify({ text: 'hi' }), {
    status: 200,
    headers: { 'X-RateLimit-Limit-Requests': '2000', 'X-RateLimit-Remaining-Requests': '1950', 'X-RateLimit-Reset-Requests': '1m' },
  }));
  await duckFetch(duck);
  assert.equal(duckFetch.recorded, 1);
  const groqModel = (await audioDashboard(settings)).providers.find(p => p.tier === 'groq').models.find(m => m.model === settings.groqTranscribeModel);
  assert.equal(groqModel.remaining, 1950);

  // (c) rateHeaders supports mixed-case plain objects, [name, value][] arrays, Map, and numeric .get() mocks.
  assert.deepEqual(rateHeaders({ 'X-RateLimit-Limit-Requests': '100', 'X-RateLimit-Remaining-Requests': '90', 'X-RateLimit-Reset-Requests': '30s' }, now),
    { limit: 100, remaining: 90, at: now, expiresAt: now + 30000 });
  assert.deepEqual(rateHeaders([['X-RateLimit-Limit-Requests', '200'], ['x-ratelimit-remaining-requests', '150']], now),
    { limit: 200, remaining: 150, at: now, expiresAt: now + 60000 });
  assert.deepEqual(rateHeaders(new Map([['X-RateLimit-Limit-Requests', '300'], ['X-RateLimit-Remaining-Requests', '250']]), now),
    { limit: 300, remaining: 250, at: now, expiresAt: now + 60000 });
  assert.deepEqual(rateHeaders({ get: k => (k.endsWith('limit-requests') ? 400 : k.endsWith('remaining-requests') ? 399 : null) }, now),
    { limit: 400, remaining: 399, at: now, expiresAt: now + 60000 });

  // (d) Empty Gemini model segment or non-official proxy host falls back to audioUsage.model || 'unknown'.
  assert.deepEqual(audioRequestMetadata('https://generativelanguage.googleapis.com/v1beta/tunedModels/foo', { audioUsage: { stage: 'text' } }, settings),
    { tier: 'other', keyId: '', model: 'unknown', host: 'generativelanguage.googleapis.com', stage: 'text', reasoning: 'default' });
  assert.deepEqual(audioRequestMetadata('https://generativelanguage-proxy.example.com/v1beta/models/custom:generateContent', { method: 'POST', audioUsage: { model: 'proxy-model' } }, settings),
    { tier: 'other', keyId: '', model: 'proxy-model', host: 'generativelanguage-proxy.example.com', stage: 'text', reasoning: 'default' });
  assert.deepEqual(audioRequestMetadata('https://generativelanguage-proxy.example.com/v1beta/models/custom:generateContent', { method: 'POST' }, settings),
    { tier: 'other', keyId: '', model: 'unknown', host: 'generativelanguage-proxy.example.com', stage: 'text', reasoning: 'default' });
});

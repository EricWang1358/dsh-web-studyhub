import test from 'node:test';
import assert from 'node:assert/strict';
import { localizeAppMessage } from '../lib/application-messages.js';
import { assertTextModel } from '../lib/audio-job.js';
import { NO_GEMINI_KEY, NO_HOST_MODEL, NO_TEXT_KEY, textModelProblem } from '../lib/audio-settings.js';
import { writeSaved } from '../lib/live.js';
import { library } from './helpers/audio-family.mjs';

/* "Is there a model for the text steps?" is asked in one place (assertTextModel) and said in one word: 生成模型, the name Settings, the docs and the
   audio panel already give the model that proofreads, translates and makes questions. 对话模型 is the main chat's old name (tests/hand-off-places). */

const HAN = /[\u3400-\u9fff]/;
const ID = 'wording-class-0001';
const LONG = ['Transactions preserve consistency across related database changes.', 'Partitioning splits one big table into smaller physical pieces by a chosen key.',
  'Indexes speed up lookups at the price of slower writes and more storage space.'];
const said = async run => { try { await run(); } catch (error) { return error.message; } throw new Error('expected a refusal'); };
const refusals = {
  'a job with no text model': () => assertTextModel({ textProvider: 'host' }, undefined),
  'the pre-flight problem': () => { throw new Error(textModelProblem({ textProvider: 'host' }, { hostModel: false })); },
  'SiliconFlow only transcribes': () => { throw new Error(textModelProblem({ textProvider: 'gemini', siliconflowKey: 'sk-x' }, {})); },
};

test('the refusals of the text-model check say 生成模型, never 对话模型, and have an English text', async () => {
  for (const [name, run] of Object.entries(refusals)) {
    const message = await said(run);
    assert.match(message, /生成模型/, name);
    assert.doesNotMatch(message, /对话模型/, name);
    assert.doesNotMatch(localizeAppMessage(message), HAN, `${name}: said in English too`);
  }
  assert.equal(await said(() => assertTextModel({ textProvider: 'host' }, undefined)), NO_HOST_MODEL, 'one wording for the host model');
  assert.equal(await said(() => assertTextModel({ textProvider: 'gemini' }, undefined)), NO_GEMINI_KEY);
  assert.match(NO_TEXT_KEY, /生成模型/);
});

test('every entry that needs a text model refuses with the same words: save, start, retry and question-making', async t => {
  class Socket { constructor() { throw new Error('no connection may open'); } }
  const lib = await library(t, { WebSocket: Socket, settings: { textProvider: 'host', paidKey: 'AIzaWordingPaidKey_000000000000001' } });
  await writeSaved(lib.root, { id: ID, title: 'Databases week 5', segments: LONG.map((en, index) => ({ id: index + 1, t: index * 5000, en, zh: '', zhState: 'pending' })) });
  const asked = {
    'live.save (proofread)': () => lib.service.call('live.save', { id: ID, proofread: true }),
    'live.retry': () => lib.service.call('live.retry', { id: ID }),
    'live.start': () => lib.service.call('live.start', { title: 'New class' }),
  };
  for (const [name, run] of Object.entries(asked)) {
    const message = await said(run);
    assert.equal(message, NO_HOST_MODEL, name);
    assert.doesNotMatch(localizeAppMessage(message), HAN, `${name}: said in English too`);
  }
  const generate = await said(() => lib.service.call('live.generate', { id: ID, segmentIds: [1, 2, 3] }));
  assert.match(generate, /生成模型/);
  assert.doesNotMatch(generate, /对话模型/);
  assert.doesNotMatch(localizeAppMessage(generate), HAN);
});

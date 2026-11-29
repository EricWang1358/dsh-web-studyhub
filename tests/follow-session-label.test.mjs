import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createHostHandler, sessionFollow } from '../lib/host.js';
import { loadUi } from './helpers/ui-module.mjs';
import { inApp } from './helpers/fake-app.mjs';
import { fingerprintDiff } from './helpers/fingerprint-diff.mjs';
import { steadyMinute } from './helpers/steady-minute.mjs';

/* 「跟随当前会话」 says which model and reasoning level it follows: the conversation's own default (the DSH session route),
   not the learner's saved generation preference. The host puts it on snapshot.model.session; the 即时控制 row and 出题偏好 draw it:
   the popup's option carries the whole label, the closed select the short words, and a tooltip on it the sentence (tests/follow-session-select.test.mjs
   draws the real Select; the native stand-in used here keeps the three on the option as data-trigger / data-tip / data-wrap). */

const m = await loadUi(`
  export { AppContext } from './ui/app/app-context.js';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { default as TaskConsole } from './ui/tasks/TaskConsole.jsx';
  export { default as GenerationSettings } from './ui/GenerationSettings.jsx';
  export { followLabel, followTip, followOption } from './ui/follow-session.js';
  export { controlItems } from './ui/tasks/task-control.js';
  export { setUiLanguage } from './ui/i18n.js';
`);

const SESSION = { provider: 'deepseek-official', model: 'deepseek-v4.1-flash', reasoningEffort: 'high' };
const EFFORTS = ['effortPlanning', 'effortReview', 'effortWriting', 'effortRepair'];

test('the label names the model and the level, or the word default when the session sets no level', () => {
  assert.equal(m.followLabel(SESSION), '跟随当前会话 · deepseek-v4.1-flash · high');
  assert.equal(m.followLabel({ ...SESSION, reasoningEffort: null }), '跟随当前会话 · deepseek-v4.1-flash · default');
  assert.equal(m.followLabel({ provider: 'p', model: 'm' }), '跟随当前会话 · m · default');
  assert.equal(m.followLabel({ provider: 'p', model: 'm', reasoningEffort: '' }), '跟随当前会话 · m · default');
});

test('an unknown session model keeps the plain label', () => {
  for (const session of [undefined, null, {}, { provider: 'p' }, { model: '' }]) assert.equal(m.followLabel(session), '跟随当前会话');
  m.setUiLanguage('en');
  assert.equal(m.followLabel(SESSION), 'Follow session · deepseek-v4.1-flash · high');
  assert.equal(m.followLabel(null), 'Follow session');
  m.setUiLanguage('zh');
});

test('the option splits the words: the closed select is short, the popup says it all, the tooltip is one sentence', () => {
  const prefixed = { provider: 'cn', model: 'cn:deepseek-v4.1-flash', reasoningEffort: 'high' };
  const option = m.followOption(prefixed);
  assert.deepEqual(option, { value: 'follow', label: '跟随当前会话 · cn:deepseek-v4.1-flash · high', triggerLabel: '跟随当前会话',
    tip: '跟随当前会话：现在是 cn:deepseek-v4.1-flash，推理档位 high。会话换了模型，这里也跟着换。', wrap: true });
  assert.equal(m.followOption({ ...prefixed, reasoningEffort: null }).tip, '跟随当前会话：现在是 cn:deepseek-v4.1-flash，推理档位 default。会话换了模型，这里也跟着换。', 'the level the session does not set is the word default');
  assert.equal(m.followOption({ ...prefixed, reasoningEffort: null }).label, '跟随当前会话 · cn:deepseek-v4.1-flash · default');
  for (const session of [undefined, null, {}, { model: ' ' }]) {
    assert.deepEqual(m.followOption(session), { value: 'follow', label: '跟随当前会话', triggerLabel: '跟随当前会话', tip: '', wrap: true }, 'no known model: nothing to add, and the tip is the empty string (the anchor stays)');
    assert.equal(m.followTip(session), '');
  }
  m.setUiLanguage('en');
  try {
    const english = m.followOption(prefixed);
    assert.equal(english.triggerLabel, 'Follow session');
    assert.equal(english.label, 'Follow session · cn:deepseek-v4.1-flash · high');
    assert.equal(english.tip, 'Follows the current session: right now cn:deepseek-v4.1-flash, reasoning level high. If the session switches model, this follows it too.');
    assert.doesNotMatch(JSON.stringify(english), /[㐀-鿿]/);
  } finally { m.setUiLanguage('zh'); }
});

const generation = () => ({ id: 'g1', status: 'running', deckTitle: 'Deck', requestedTotal: 10, savedCount: 2, startedAt: '2026-10-05T10:00:00.000Z', paused: false,
  control: { values: { concurrency: 4, paused: false, effortPlanning: 'follow', effortReview: 'follow', effortWriting: 'low', effortRepair: 'low' },
    limits: { concurrency: { type: 'int', min: 1, max: 8 }, paused: { type: 'bool' }, ...Object.fromEntries(EFFORTS.map((key) => [key, { type: 'enum', values: ['follow', 'lowest', 'low', 'default', 'high', 'highest'] }])) } } });

test('controlItems puts the label on the follow option of the four reasoning selects only, and stays pure', () => {
  const job = generation();
  const labelOf = (items, key) => items.find((item) => item.key === key).options.find((option) => option.value === 'follow').label;
  const plain = m.controlItems(job);
  for (const key of EFFORTS) assert.equal(labelOf(plain, key), '跟随当前会话', key);
  const enriched = m.controlItems(job, SESSION);
  for (const key of EFFORTS) assert.equal(labelOf(enriched, key), '跟随当前会话 · deepseek-v4.1-flash · high', key);
  for (const key of EFFORTS) {
    const options = enriched.find((item) => item.key === key).options, follow = options.find((option) => option.value === 'follow');
    assert.equal(follow.triggerLabel, '跟随当前会话', `${key}: the closed select says the short words`);
    assert.match(follow.tip, /^跟随当前会话：现在是 deepseek-v4\.1-flash，推理档位 high。/, key);
    assert.equal(follow.wrap, true, key);
    for (const option of options.filter((entry) => entry.value !== 'follow')) assert.deepEqual(Object.keys(option), ['value', 'label'], `${key}: ${option.value} is a plain option`);
  }
  assert.deepEqual(enriched.find((item) => item.key === 'concurrency').options, []);
  assert.deepEqual(enriched.map((item) => item.value), plain.map((item) => item.value), 'the values in force are untouched');
});

const render = (data) => {
  const job = generation();
  return renderToStaticMarkup(inApp(m, React.createElement(m.TaskConsole, { data: { jobs: [job], drafts: [], decks: [] }, openers: { resultOf: () => null } }),
    { data: { jobs: [job], ...data }, app: { lib: { taskFocus: null } } }));
};

test('the 即时控制 row shows the followed model in the follow option, and the plain label when there is no session model', () => {
  const html = render({ model: { ready: true, reason: 'ok', label: 'DeepSeek · deepseek-v4.1-flash', provider: SESSION.provider, model: SESSION.model, session: SESSION } });
  assert.equal((html.match(/<option value="follow"[^>]*>跟随当前会话 · deepseek-v4\.1-flash · high<\/option>/g) || []).length, 4, 'every reasoning select offers it');
  const noLevel = render({ model: { ready: true, session: { ...SESSION, reasoningEffort: null } } });
  assert.match(noLevel, /<option value="follow"[^>]*selected=""[^>]*>跟随当前会话 · deepseek-v4\.1-flash · default<\/option>/);
  assert.match(render({ model: { ready: true } }), /<option value="follow"[^>]*selected=""[^>]*>跟随当前会话<\/option>/);
  assert.match(render({}), /<option value="follow"[^>]*selected=""[^>]*>跟随当前会话<\/option>/);
});

test('the 即时控制 row carries the short words, the sentence and the wrap on the follow option, and in English too', () => {
  const html = render({ model: { ready: true, session: { provider: 'cn', model: 'cn:deepseek-v4.1-flash', reasoningEffort: 'high' } } });
  const follow = html.match(/<option value="follow"[^>]*>[^<]*<\/option>/g);
  assert.equal(follow.length, 4);
  for (const option of follow) {
    assert.match(option, /data-trigger="跟随当前会话"/);
    assert.match(option, /data-tip="跟随当前会话：现在是 cn:deepseek-v4\.1-flash，推理档位 high。会话换了模型，这里也跟着换。"/);
    assert.match(option, /data-wrap="true"/);
    assert.match(option, />跟随当前会话 · cn:deepseek-v4\.1-flash · high<\/option>/);
  }
  m.setUiLanguage('en');
  try {
    const english = render({ model: { ready: true, session: { provider: 'cn', model: 'cn:deepseek-v4.1-flash', reasoningEffort: 'high' } } });
    const row = english.slice(english.indexOf('aria-label="Live controls"'), english.indexOf('class="tc-body"'));
    assert.equal((row.match(/data-trigger="Follow session"/g) || []).length, 4);
    assert.match(row, />Follow session · cn:deepseek-v4\.1-flash · high<\/option>/);
    assert.match(row, /data-tip="Follows the current session: right now cn:deepseek-v4\.1-flash, reasoning level high\./);
    assert.doesNotMatch(row, /[㐀-鿿]/);
  } finally { m.setUiLanguage('zh'); }
});

test('出题偏好 shows the same label on its follow options', () => {
  const html = renderToStaticMarkup(React.createElement(m.GenerationSettings, { root: '/library', act: () => {}, session: SESSION }));
  assert.equal((html.match(/<option value="follow"[^>]*>跟随当前会话 · deepseek-v4\.1-flash · high<\/option>/g) || []).length, 4);
  assert.equal((html.match(/<option value="follow"[^>]*data-trigger="跟随当前会话"[^>]*data-tip="跟随当前会话：现在是 deepseek-v4\.1-flash，推理档位 high。/g) || []).length, 4, 'the same option as the row\'s');
  assert.match(renderToStaticMarkup(React.createElement(m.GenerationSettings, { root: '/library', act: () => {} })), /<option value="follow"[^>]*>跟随当前会话<\/option>/);
  m.setUiLanguage('en');
  try {
    const english = renderToStaticMarkup(React.createElement(m.GenerationSettings, { root: '/library', act: () => {}, session: SESSION }));
    assert.equal((english.match(/<option value="follow"[^>]*data-trigger="Follow session"[^>]*>Follow session · deepseek-v4\.1-flash · high<\/option>/g) || []).length, 4);
  } finally { m.setUiLanguage('zh'); }
});

/* The host: the session route rides on the model status of the snapshot. */

test('sessionFollow keeps provider, model and the level, with null for a session that sets none', () => {
  assert.deepEqual(sessionFollow(SESSION), SESSION);
  assert.deepEqual(sessionFollow({ provider: 'p', model: 'm' }), { provider: 'p', model: 'm', reasoningEffort: null });
  assert.equal(sessionFollow(undefined), undefined);
  assert.equal(sessionFollow({ provider: 'p' }), undefined);
});

async function panel(t, { route } = {}) {
  const cwd = await mkdtemp(join(tmpdir(), 'study-follow-label-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const state = { route };
  const session = { header: { cwd }, requestHeader: () => ({ config: state.route }) };
  const handler = createHostHandler({ sessions: { get: () => session }, get: () => undefined }, {}, () => async () => '{}');
  const run = async (args) => {
    const response = await handler('call', { sessionId: 's', action: 'snapshot', args });
    assert.equal(response.ok, true, response.error?.message);
    return response.value;
  };
  return { state, run, handler, cwd };
}

test('the snapshot carries the session model and level, and a changed session model refreshes an otherwise unchanged snapshot', async (t) => {
  const { state, run } = await panel(t, { route: SESSION });
  steadyMinute(t);
  const first = await run();
  assert.deepEqual(first.model.session, SESSION);
  const again = await run({ since: first.fingerprint });
  assert.equal(again.unchanged, true, fingerprintDiff(first.fingerprint, again.fingerprint));
  state.route = { ...SESSION, reasoningEffort: 'low' };
  const second = await run({ since: first.fingerprint });
  assert.equal(second.unchanged, undefined);
  assert.equal(second.model.session.reasoningEffort, 'low');
});

test('a session without an explicit level says null, so the label says default', async (t) => {
  const { run } = await panel(t, { route: { provider: SESSION.provider, model: SESSION.model } });
  assert.deepEqual((await run()).model.session, { provider: SESSION.provider, model: SESSION.model, reasoningEffort: null });
});

test('the saved custom route does not hide what the conversation defaults to', async (t) => {
  const { run, handler } = await panel(t, { route: SESSION });
  const saved = await handler('call', { sessionId: 's', action: 'binding.set', args: { provider: 'siliconflow', model: 'Qwen/Qwen2.5-7B-Instruct', reasoningEffort: 'low' } });
  assert.equal(saved.ok, true, saved.error?.message);
  const value = await run();
  assert.equal(value.model.model, 'Qwen/Qwen2.5-7B-Instruct', 'the status still describes the model generation uses');
  assert.deepEqual(value.model.session, SESSION, 'the follow label describes the conversation, not the saved choice');
});

test('a host without a session model says nothing about one', async (t) => {
  const { run } = await panel(t, { route: undefined });
  assert.equal((await run()).model.session, undefined);
});

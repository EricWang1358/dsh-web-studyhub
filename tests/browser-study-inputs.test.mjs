import assert from 'node:assert/strict';
import test from 'node:test';
import * as study from '../lib/contracts/study-contract.js';
import { APP_MESSAGES, localizeAppMessage } from '../lib/contracts/application-messages.js';
import { cleanLearnerPreferences, cleanLearnerBullet, cleanLearnerBullets } from '../lib/learner.js';
import * as focus from '../lib/focus-points.js';
import * as stage from '../lib/focus-image-stage.js';

test('coach input limits agree with the host when trimming or rejecting learner edits', () => {
  const { LEARNER_BULLET_MAX_CHARS, LEARNER_BULLETS_MAX, LEARNER_PREFERENCES_MAX, LEARNER_PREFERENCE_MAX_CHARS } = study;
  const preferences = Array.from({ length: LEARNER_PREFERENCES_MAX + 1 }, (_, i) => i + ' '.repeat(2) + '文'.repeat(LEARNER_PREFERENCE_MAX_CHARS));
  const kept = cleanLearnerPreferences(preferences);
  assert.equal(kept.length, LEARNER_PREFERENCES_MAX);
  assert.equal(kept[0].length, LEARNER_PREFERENCE_MAX_CHARS);
  const opts = { now: '2026-01-01T00:00:00.000Z', strict: true };
  const text = '学'.repeat(LEARNER_BULLET_MAX_CHARS);
  assert.equal(cleanLearnerBullet({ id: 'one', text }, opts).text, text);
  assert.throws(() => cleanLearnerBullet({ id: 'one', text: text + '习' }, opts), /每条学习要点/);
  const bullets = Array.from({ length: LEARNER_BULLETS_MAX + 1 }, (_, i) => ({ id: String(i), text: 'bullet ' + i }));
  assert.equal(cleanLearnerBullets(bullets.slice(1), opts).length, LEARNER_BULLETS_MAX);
  assert.throws(() => cleanLearnerBullets(bullets, opts), /学习要点最多/);
});

test('focus intake uses host topic parsing and the upload limits enforced at staging', () => {
  const text = '1. 条件概率\n2. 贝叶斯公式\n3. 条件概率';
  assert.deepEqual(study.parseFocusText(text).topics, ['条件概率', '贝叶斯公式']);
  assert.deepEqual(study.mergeFocusTopics(['抽样'], study.parseFocusText(text).topics, { limit: 2 }), ['抽样', '条件概率']);
  for (const name of ['parseFocusText', 'cleanFocusTopics', 'mergeFocusTopics']) assert.equal(study[name], focus[name]);
  for (const name of ['MAX_FOCUS_IMAGES', 'MAX_FOCUS_IMAGE_BYTES']) {
    assert.ok(study[name] > 0);
    assert.equal(study[name], stage[name]);
  }
});

test('the English catalogue and host message localizer expose the same translation and preserve unknown text', () => {
  const source = '这条待办来自另一个学习库';
  assert.equal(APP_MESSAGES[source], 'This task belongs to another library.');
  assert.equal(localizeAppMessage(source, 'en'), APP_MESSAGES[source]);
  assert.equal(localizeAppMessage(source, 'zh'), source);
  assert.equal(localizeAppMessage('Text chosen by the learner', 'en'), 'Text chosen by the learner');
});

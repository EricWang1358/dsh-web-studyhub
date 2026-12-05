import assert from 'node:assert/strict';
import test from 'node:test';
import { courseKey, isPlainObject, sumBy, unique } from '../lib/shared/primitives.js';
import { sleep } from '../lib/shared/async.js';
import { courseIdFor, courseKey as coursesCourseKey } from '../lib/courses.js';
import { courseActivityRules } from '../lib/course-active.js';
import { crunchPlan } from '../lib/crunch-plan.js';
import { withModelRetry } from '../lib/model-retry.js';
import { checkSchema, validate } from '../lib/runtime/schema.js';

test('isPlainObject returns strict boolean for plain objects, non-array objects, arrays, and primitives', () => {
  for (const value of [{}, { a: 1 }, Object.create(null), new Date(), /abc/, new Map()]) {
    assert.strictEqual(isPlainObject(value), true);
  }
  for (const value of [null, undefined, false, true, 0, -0, NaN, 42, '', 'obj', [], [1], () => {}, Symbol('x'), 0n]) {
    assert.strictEqual(isPlainObject(value), false);
  }
});

test('sleep resolves undefined with no signal and with a non-aborted signal', async () => {
  assert.strictEqual(await sleep(5), undefined);
  const controller = new AbortController();
  assert.strictEqual(await sleep(5, controller.signal), undefined);
});

test('sleep rejects immediately with exact signal.reason when already aborted', async () => {
  const errorReason = new Error('pre-aborted');
  const first = new AbortController();
  first.abort(errorReason);
  const started = Date.now();
  await assert.rejects(sleep(60_000, first.signal), (err) => err === errorReason);
  assert.ok(Date.now() - started < 500, 'pre-aborted sleep should not wait for timer');

  const stringReason = 'custom-abort-reason';
  const second = new AbortController();
  second.abort(stringReason);
  await assert.rejects(sleep(60_000, second.signal), (err) => err === stringReason);
});

test('sleep aborts mid-wait, rejects with exact signal.reason, and clears its timer', async () => {
  const controller = new AbortController();
  const reason = new Error('cancelled-mid-sleep');
  const started = Date.now();
  const pending = sleep(60_000, controller.signal);
  setTimeout(() => controller.abort(reason), 10);
  await assert.rejects(pending, (err) => err === reason);
  assert.ok(Date.now() - started < 500, 'mid-sleep abort should reject promptly');
});

test('sleep removes its abort listener upon normal completion', async () => {
  const added = [];
  const removed = [];
  const fakeSignal = {
    aborted: false,
    addEventListener(type, listener, options) {
      added.push({ type, listener, options });
    },
    removeEventListener(type, listener) {
      removed.push({ type, listener });
    },
  };
  assert.strictEqual(await sleep(5, fakeSignal), undefined);
  assert.equal(added.length, 1);
  assert.equal(added[0].type, 'abort');
  assert.deepEqual(added[0].options, { once: true });
  assert.equal(removed.length, 1);
  assert.equal(removed[0].type, 'abort');
  assert.strictEqual(removed[0].listener, added[0].listener);
});

test('unique preserves first-seen order, uses SameValueZero, accepts iterables, and rejects non-iterables', () => {
  assert.deepEqual(unique([3, 1, 3, 2, 1]), [3, 1, 2]);

  const special = unique([NaN, NaN, -0, 0, 1]);
  assert.equal(special.length, 3);
  assert.ok(Number.isNaN(special[0]));
  assert.ok(Object.is(special[1], 0));
  assert.equal(special[2], 1);

  assert.deepEqual(unique([]), []);
  assert.deepEqual(unique(null), []);
  assert.deepEqual(unique(undefined), []);
  assert.deepEqual(unique(new Set(['a', 'b', 'a'])), ['a', 'b']);

  function* gen() {
    yield 'x';
    yield 'y';
    yield 'x';
  }
  assert.deepEqual(unique(gen()), ['x', 'y']);

  assert.throws(() => unique({}), TypeError);
  assert.throws(() => unique(42), TypeError);
});

test('courseKey normalizes NFKC and whitespace, handles non-strings and >4096 cache eviction, and matches lib/courses re-export', () => {
  for (const nonString of [null, undefined, 123, {}, []]) {
    assert.strictEqual(courseKey(nonString), '');
  }
  assert.strictEqual(courseKey(' \t\n\u3000 '), '');
  assert.strictEqual(courseKey('  ＣＳ　１０１\t\nＡ  '), 'CS 101 A');

  for (let i = 0; i < 4200; i += 1) {
    const raw = `  Ｃｏｕｒｓｅ\u3000${i} \t `;
    assert.strictEqual(courseKey(raw), `Course ${i}`);
  }
  assert.strictEqual(courseKey('  Ｃｏｕｒｓｅ\u30000 \t '), 'Course 0');
  assert.strictEqual(courseKey('  Ｃｏｕｒｓｅ\u30004199 \t '), 'Course 4199');

  assert.strictEqual(coursesCourseKey, courseKey);
  assert.strictEqual(coursesCourseKey('  ＣＳ　１０１  '), 'CS 101');
});

test('sumBy sums via selector, handles empty/negative/float/NaN, and throws TypeError on invalid inputs', () => {
  assert.strictEqual(sumBy([], (x) => x), 0);
  assert.strictEqual(sumBy([{ n: 2 }, { n: -5 }, { n: 4.5 }], (item) => item.n), 1.5);
  assert.ok(Number.isNaN(sumBy([{ n: 1 }, { n: NaN }], (item) => item.n)));
  assert.strictEqual(sumBy([{ n: 1 }, { n: Infinity }], (item) => item.n), Infinity);

  assert.throws(() => sumBy(null, (x) => x), TypeError);
  assert.throws(() => sumBy(undefined, (x) => x), TypeError);
  assert.throws(() => sumBy([1], null), TypeError);
});

test('integration regressions through courses, course-active, crunch-plan, model-retry, and runtime/schema', async () => {
  // courses + course-active share NFKC/whitespace courseKey semantics
  assert.strictEqual(courseIdFor('ＣＳ　１０１'), courseIdFor('CS 101'));
  const rules = courseActivityRules({
    courses: [{ id: 'c1', name: 'CS 101', active: false }],
    decks: [],
    sources: [],
  });
  assert.strictEqual(rules.status('  ＣＳ　１０１ ').active, false);

  // crunch-plan computes daily minute loads using sumBy
  const plan = crunchPlan({
    points: [
      { id: 'p1', size: 600, questions: 2, pitfalls: 1 },
      { id: 'p2', size: 1200, questions: 4, pitfalls: 2 },
    ],
    examDate: '2026-06-10',
    today: '2026-06-06',
    minutesPerDay: 180,
    reviewDays: 2,
  });
  assert.equal(plan.status, 'ok');
  const learnDay = plan.days.find((day) => day.mode === 'learn');
  assert.ok(learnDay && learnDay.points.length > 0);
  const expectedMinutes = sumBy(learnDay.points, (id) => plan.scores[id].minutes);
  assert.equal(learnDay.minutes, expectedMinutes);

  // model-retry aborts promptly during retry backoff via shared sleep
  const controller = new AbortController();
  const abortReason = new Error('stop-retry');
  let attempts = 0;
  const started = Date.now();
  const retryPromise = withModelRetry(
    async () => {
      attempts += 1;
      setTimeout(() => controller.abort(abortReason), 10);
      throw Object.assign(new Error('rate limited'), { status: 429 });
    },
    { delays: [60_000], signal: controller.signal },
  );
  await assert.rejects(retryPromise, (err) => err === abortReason);
  assert.equal(attempts, 1);
  assert.ok(Date.now() - started < 500, 'withModelRetry should abort during backoff');

  // runtime/schema validates nested object schemas and rejects non-object schema positions
  const schema = {
    type: 'object',
    required: ['name'],
    properties: { name: { type: 'string', minLength: 1 } },
    additionalProperties: false,
  };
  assert.doesNotThrow(() => checkSchema(schema, 'test.op'));
  assert.doesNotThrow(() => validate({ name: 'ok' }, schema));
  assert.throws(() => validate({ name: 'ok', extra: 1 }, schema), /is not supported/);
  assert.throws(() => checkSchema({ type: 'array', items: [] }, 'bad.op'), /items that must be one schema/);
});

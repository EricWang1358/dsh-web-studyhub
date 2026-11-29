/* 备考计划 review cycle and progress (#1891, #1496 item 8): the cycle is counted from the plan's own start date, not from today; a review
   day keeps what was looked at today and takes it off the day's budget; progress counts from the plan's start. All dates are fixed local
   calendar days; no test reads the clock. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { periodPlan } from '../lib/plan-schedule.js';
import { addDays } from '../lib/crunch-plan.js';

const point = (id, order, extra = {}) => ({ id, order, tested: 0, weakness: 0.3, questions: 10, size: 1500, pitfalls: 0, ...extra });
const BOOK = [
  point('h2', 0, { tested: 2, weakness: 0.9, pitfalls: 1 }), point('h3', 1, { weakness: 0.2 }), point('h4', 2, { tested: 1, weakness: 0.6, pitfalls: 3 }),
  point('h6', 3, { weakness: 0.8 }), point('h7', 4, { tested: 2, weakness: 0.1 }), point('h8', 5, { questions: 0, size: 600 }),
  point('h9', 6, { tested: 1, weakness: 0.4, pitfalls: 2 }), point('h10', 7, { weakness: 0 }),
];
const ALL = BOOK.map(item => item.id);
const EXAM = '2026-11-30';
const START = '2026-11-10';
const plan = (today, planFields = {}, extra = {}) => periodPlan({ points: BOOK, papers: 2, plan: { startDate: START, reviewCycleDays: 3, ...planFields }, examDate: EXAM, today, days: 60, ...extra });
const reviewDates = (schedule, from) => schedule.days.filter(day => day.mode === 'review' && day.date >= from && day.date < EXAM).map(day => day.date);
const learntOn = date => Object.fromEntries(ALL.map(id => [id, date]));

test('the review cycle is counted from the plan start: the third study day is a review day when you open the plan on it', () => {
  const schedule = plan('2026-11-12');
  assert.equal(schedule.today.date, '2026-11-12');
  assert.equal(schedule.today.mode, 'review', 'start 11-10, cycle 3: 11-10, 11-11 learn, 11-12 reviews');
  assert.deepEqual(reviewDates(schedule, '2026-11-12').slice(0, 3), ['2026-11-12', '2026-11-15', '2026-11-18']);
});

test('the review days are the same whichever day you open the plan, so one always arrives', () => {
  const fixed = reviewDates(plan('2026-11-10'), '2026-11-10');
  assert.ok(fixed.length >= 5);
  for (let at = 0; at <= 14; at += 1) {
    const today = addDays(START, at);
    assert.deepEqual(reviewDates(plan(today), today), fixed.filter(date => date >= today), `opened on ${today}`);
  }
});

test('rest days, off weekdays and mock days before today do not count as study days of the cycle', () => {
  const rest = plan('2026-11-13', { restDates: ['2026-11-11'] });
  assert.equal(rest.today.mode, 'review', '11-10 and 11-12 are the first two study days, 11-13 the third');
  const mock = plan('2026-11-13', { mockDates: ['2026-11-12'] });
  assert.equal(mock.today.mode, 'review', 'a mock day is its own thing, not a study day');
  const counted = plan('2026-11-12', { restDates: ['2026-11-11'] });
  assert.equal(counted.today.mode, 'learn', 'with 11-11 off, 11-12 is only the second study day');
});

test('a long-running cycle counts weekdays and overlapping exclusions all the way from its start', () => {
  const start = '2023-01-02'; // Monday
  const today = '2026-11-12'; // Thursday
  const rules = { startDate: start, reviewCycleDays: 4, studyWeekdays: [1, 2, 3, 4, 5], restDates: [start, '2023-01-07'], mockDates: [start] };
  // 201 full weeks and four weekdays through today, minus one excluded Monday: 1008 study days.
  assert.equal(plan(today, rules).today.mode, 'review');
});

test('no start date still counts today as the first study day', () => {
  const schedule = periodPlan({ points: BOOK, papers: 2, plan: { reviewCycleDays: 3 }, examDate: EXAM, today: '2026-11-12', days: 10 });
  assert.deepEqual(schedule.days.filter(day => day.mode === 'review').map(day => day.date).slice(0, 2), ['2026-11-14', '2026-11-17']);
});

test('an older saved plan without a start date keeps the local day on which it was agreed', () => {
  const updatedAt = new Date(2026, 10, 10, 0, 15).toISOString();
  const saved = { version: 1, reviewCycleDays: 3, updatedAt };
  const open = (today, plan = saved) => periodPlan({ points: BOOK, plan, examDate: EXAM, today });
  assert.equal(open('2026-11-10').days.find(day => day.mode === 'review').date, '2026-11-12');
  const thirdDay = open('2026-11-12');
  assert.equal(thirdDay.today.mode, 'review');
  assert.deepEqual(thirdDay.progress, { learnt: 0, total: BOOK.length, elapsedDays: 3, totalDays: 21 });
  assert.equal(open('2026-11-12', { ...saved, startDate: '2026-11-11' }).today.mode, 'learn', 'an explicit start takes priority');
});

const DAY = '2026-11-12'; // the third study day of the plan above: a review day
const tight = { minutesPerDay: 15 };
const todayOf = (seen, done = learntOn('2026-11-10')) => plan(DAY, tight, { done, seen }).today;

test('an unlearned section placed on the last cycle review day counts toward coverage', () => {
  const points = [point('priority', 0, { weakness: 1 }), point('later', 1, { weakness: 0 })];
  const options = { plan: { startDate: START, reviewCycleDays: 3 }, today: DAY, points, examDate: '2026-11-13' };
  const schedule = periodPlan(options);
  assert.equal(schedule.today.reason.code, 'review-learn');
  assert.deepEqual(schedule.today.points, ['priority']);
  assert.deepEqual(schedule.coverage, { total: 2, scheduled: 1, unplaced: ['later'] });
});

test('a review day: an item marked as looked at stays on today, counted done, and the list does not change', () => {
  const before = todayOf({});
  assert.equal(before.mode, 'review');
  assert.ok(before.points.length >= 3 && before.points.length < ALL.length, 'the day carries part of the book within its minutes');
  assert.deepEqual(before.done, []);
  const first = before.points[0];
  const after = todayOf({ [first]: DAY });
  assert.deepEqual(after.points, before.points, 'marking one item does not add or take away any item');
  assert.deepEqual(after.done, [first]);
  for (const id of before.points) {
    const marked = todayOf({ [id]: DAY });
    assert.deepEqual(marked.points, before.points, `marking ${id} in any order keeps the same list`);
    assert.deepEqual(marked.done, [id]);
  }
  const all = todayOf(Object.fromEntries(before.points.map(id => [id, DAY])));
  assert.deepEqual(all.points, before.points, 'every item of the day looked at: still listed, none drawn in');
  assert.deepEqual(all.done, before.points);
});

test('a review day: looked-at items use up the day\'s minutes, so no new item is drawn in once they fill it', () => {
  const before = todayOf({});
  const extra = ALL.filter(id => !before.points.includes(id));
  assert.ok(extra.length > 0);
  const after = todayOf(Object.fromEntries(ALL.map(id => [id, DAY])));
  assert.equal(after.points.length, ALL.length, 'what was looked at today is listed in full, however many');
  assert.deepEqual([...after.done].sort(), [...ALL].sort());
  const one = todayOf({ [extra[0]]: DAY });
  assert.ok(one.points.includes(extra[0]) && one.done.includes(extra[0]));
  assert.ok(one.points.length <= before.points.length + 1, 'the one item from outside the list only takes the place of one at the end');
});

test('a review day with everything looked at is not "0 items"', () => {
  const schedule = plan(DAY, {}, { done: learntOn('2026-11-10'), seen: learntOn(DAY) });
  assert.equal(schedule.today.points.length, ALL.length);
  assert.equal(schedule.today.reason.count, ALL.length);
  assert.deepEqual([...schedule.today.done].sort(), [...ALL].sort());
});

test('marking the last planned point first preserves a list whose last point fits by its midpoint', () => {
  const points = [point('priority', 0, { pitfalls: 7 }), point('large', 1, { pitfalls: 2, size: 13500 }), point('short', 2)];
  const done = Object.fromEntries(points.map(({ id }) => [id, START]));
  const before = plan(DAY, tight, { points, done }).today;
  assert.deepEqual(before.points, ['priority', 'large']);
  const after = plan(DAY, tight, { points, done, seen: { large: DAY } }).today;
  assert.deepEqual(after.points, before.points);
  assert.deepEqual(after.done, ['large']);
});

test('a point learnt today on a review day with nothing learnt before stays on that day, done', () => {
  const none = plan(DAY, { startDate: '2026-11-11', reviewCycleDays: 2 });
  assert.equal(none.today.reason.code, 'review-learn');
  const [pulled] = none.today.points;
  const looked = plan(DAY, { startDate: '2026-11-11', reviewCycleDays: 2 }, { seen: { [pulled]: DAY } });
  assert.deepEqual(looked.today.points, [pulled]);
  assert.deepEqual(looked.today.done, [], 'a look does not complete the fallback learn task');
  assert.equal(looked.progress.learnt, 0, 'looking at a point does not count as learning it');
  const learnt = plan(DAY, { startDate: '2026-11-11', reviewCycleDays: 2 }, { done: { [pulled]: DAY }, seen: { [pulled]: DAY } });
  assert.deepEqual(learnt.today.points, [pulled]);
  assert.deepEqual(learnt.today.done, [pulled]);
});

test('today off and past review days show seen points as done and use their review minutes', () => {
  const prior = '2026-11-11';
  const done = { h2: START, h4: prior, h10: DAY };
  const seen = { h2: DAY, h3: prior, h4: prior, h7: DAY };
  const schedule = plan(DAY, { restDates: [DAY] }, { done, seen });
  assert.deepEqual(schedule.today.points, ['h2', 'h7', 'h10']);
  assert.deepEqual(schedule.today.done, schedule.today.points);
  assert.equal(schedule.today.minutes, schedule.scores.h2.flipMinutes + schedule.scores.h7.flipMinutes + schedule.scores.h10.minutes);
  const history = schedule.days.find(day => day.date === prior);
  assert.deepEqual(history.points, ['h3', 'h4']);
  assert.deepEqual(history.done, history.points);
  assert.equal(history.reason.code, 'done');
  assert.equal(history.minutes, schedule.scores.h3.flipMinutes + schedule.scores.h4.minutes);
});

/* Review days rotate: the day a point was last looked at (已看, `seen`) puts it behind the points not looked at for longer, so every learnt point comes up
   on some cycle review day. A day's own marks do not move that day's list (see the tests above). */
const TEN = Array.from({ length: 10 }, (_, at) => point('p' + at, at, { weakness: 0.1 * at, questions: 8, size: 15000 }));
const rotation = (today, extra = {}) => periodPlan({ points: TEN, plan: { startDate: START, reviewCycleDays: 3, minutesPerDay: 15 }, examDate: EXAM, today, days: 30,
  done: Object.fromEntries(TEN.map(item => [item.id, START])), ...extra });
const reviewLists = schedule => schedule.days.filter(day => day.mode === 'review' && day.date < schedule.examDate && day.date >= schedule.today.date);

test('review days after a day whose list was looked at start with the points that were not', () => {
  const first = rotation('2026-11-12').today;
  assert.equal(first.mode, 'review');
  assert.ok(first.points.length >= 1 && first.points.length < TEN.length, 'the day carries part of the book');
  const seen = Object.fromEntries(first.points.map(id => [id, '2026-11-12']));
  const next = rotation('2026-11-15', { seen }).today;
  assert.equal(next.mode, 'review');
  assert.deepEqual(next.points.filter(id => first.points.includes(id)), [], 'what was looked at three days ago is not drawn again while others were not looked at');
  assert.ok(next.points.length >= 1);
});

test('no learnt point comes up twice on cycle review days before every other has had its turn, so all of them do given the days', () => {
  const short = reviewLists(rotation('2026-11-12'));
  const flat = short.flatMap(day => day.points);
  assert.ok(short.length >= 4 && flat.length < TEN.length, 'set-up: too few review days to show every point');
  assert.equal(new Set(flat).size, flat.length, 'no point repeats while others have not been shown');
  assert.notDeepEqual(short[1].points, short[0].points, 'consecutive review days differ');
  const long = rotation('2026-11-12', { examDate: '2026-12-31' });
  const shown = new Set(reviewLists(long).flatMap(day => day.points));
  assert.deepEqual(TEN.map(item => item.id).filter(id => !shown.has(id)), [], 'with the days to do it, each learnt point is on some review day');
  assert.deepEqual(rotation('2026-11-12', { examDate: '2026-12-31' }).days, long.days, 'the same data and clock give the same plan');
});

test('a planned point pushed off the list of today by work done outside the plan keeps its turn: it leads the next review day', () => {
  const planned = rotation('2026-11-12');
  const [first] = planned.today.points, [nextFirst] = reviewLists(planned)[1].points;
  const outside = TEN.map(item => item.id).find(id => !reviewLists(planned).slice(0, 2).some(day => day.points.includes(id)));
  // The learner looked at a point from outside today's list; within the day's minutes it takes the place of a planned one.
  const worked = rotation('2026-11-12', { seen: { [outside]: '2026-11-12' } });
  assert.ok(worked.today.points.includes(outside) && !worked.today.points.includes(first), 'set-up: the outside point is on today and pushed a planned one off');
  const next = reviewLists(worked)[1].points;
  assert.equal(next[0], first, 'the point that was not shown today is not counted as looked at: it comes first on the next review day');
  assert.notEqual(next[0], nextFirst);
});

test('with nothing looked at, the first review day is the weakest-first list it always was', () => {
  const schedule = rotation('2026-11-12');
  assert.deepEqual(schedule.today.points, schedule.order.review.slice(0, schedule.today.points.length));
});

test('progress counts the days since the plan started, out of the whole plan', () => {
  const run = periodPlan({ points: BOOK, papers: 2, plan: { startDate: '2026-11-01' }, examDate: EXAM, today: '2026-11-20' });
  assert.deepEqual({ elapsed: run.progress.elapsedDays, total: run.progress.totalDays }, { elapsed: 20, total: 30 });
  const same = periodPlan({ points: BOOK, papers: 2, plan: { startDate: '2026-11-01' }, examDate: EXAM, today: '2026-11-21' });
  assert.deepEqual({ elapsed: same.progress.elapsedDays, total: same.progress.totalDays }, { elapsed: 21, total: 30 }, 'the total does not shrink day by day');
  const later = periodPlan({ points: BOOK, papers: 2, plan: { startDate: '2026-11-25' }, examDate: EXAM, today: '2026-11-20' });
  assert.deepEqual({ elapsed: later.progress.elapsedDays, total: later.progress.totalDays }, { elapsed: 0, total: 6 }, 'not started: no negative days');
  const open = periodPlan({ points: BOOK, papers: 2, plan: {}, examDate: EXAM, today: '2026-11-20' });
  assert.deepEqual({ elapsed: open.progress.elapsedDays, total: open.progress.totalDays }, { elapsed: 1, total: 11 }, 'no start date: the plan starts today');
});

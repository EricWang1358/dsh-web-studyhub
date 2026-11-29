/* Ported from BAXUIE's StudyHub for ZCode 0.4.8 (MIT).
   备考计划 (docs/review-book.md): one course's whole-period study plan. The strategy is stored on the course record
   (`plan`, lib/courses.js checkedPlan); this planner expands it deterministically over the review book's points — the same
   inputs 期末一周 weighs (lib/crunch-plan.js). No I/O, no model call, no clock (`today` is given). The plan is a proposal,
   never evidence: `done`/`seen` come from real review results (the maps 期末一周 uses), and the schedule made again tomorrow
   re-places what is still open, so falling behind re-prioritizes by itself.

   periodPlan({ points, plan, papers?, examDate, today, done?, seen?, days? }) -> schedule
     points: [{ id, order?, tested?, weakness?, questions?, size?, pitfalls? }] in reading order (lib/course-book-crunch.js).
     plan: the checkedPlan shape { startDate?, minutesPerDay?, studyWeekdays?, restDates?, mockDates?, reviewCycleDays?, phases? }.
     papers: how many sample papers the outline rests on (a tested point weighs more), as in crunchPlan.
     done / seen: { [id]: 'YYYY-MM-DD' } the day a point was learnt / looked at (a mark after `today` is not counted).
     days: how many of today's and later days the answer lists (default 14); the whole horizon is computed regardless.
   -> { status: 'ok' | 'no-exam' | 'past', examDate, today, daysLeft, start, capacity, reviewCycleDays, weighting,
        phases: [{ name, from, until, goal? }],
        days: [{ date, offset, phase, mode: 'learn' | 'review' | 'mock' | 'off', mock, points: [id], done: [id], minutes, reason }],
        today: day | null, order: { learn: [id], review: [id] }, scores: { [id]: { weight, priority, minutes, flipMinutes } },
        coverage: { total, scheduled, unplaced }, progress: { learnt, total, elapsedDays, totalDays }, unlearned: [id], merged, truncated? }

   Days run from `start` (the plan's startDate, today at the earliest) to the exam day. The exam day reviews all supplied points,
   易错点 first; a mockDates day is a mock (the paper itself is book.mock's job); a restDates day or a weekday outside
   `studyWeekdays` is off; every `reviewCycleDays`-th study day reviews what has been learnt (the points not looked at for longest first, the day of
   their last 已看 (`seen`) deciding, then the weakest, most 易错点 first; each review day takes the next ones, so every learnt point comes up in turn;
   nothing learnt yet, it takes the single most important pending point so the day is not wasted). The other days learn: the
   pending points, most important first (weight × (0.5 + weakness)), cut so the learn days carry about the same minutes (a
   point is taken while its middle fits). Nothing is dropped: a learn day over capacity is flagged (`learn-over`) and listed
   in `merged`; with no learn day left the pending points are `unplaced` (they still appear on the review days). Past days
   list what was really done on them (bounded to the last `pastDays`). Every day carries a reason the page turns into one
   line (`reason.code` and its numbers). */

import { isDate, addDays, daysBetween, learnMinutes, flipMinutes } from './crunch-plan.js';
import { localDate } from './board-model.js';
import { split } from './plan-split.js';
import { WEEK_DAYS, isWeekly, weeksOf, weeklyChunks, weeklyView } from './plan-weekly.js';

export const PLAN_SCHEDULE = Object.freeze({ minutesPerDay: 180, futureDays: 14, pastDays: 60, maxDays: 731 });

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const num = (value, fallback = 0) => (value !== null && value !== '' && Number.isFinite(Number(value)) ? Number(value) : fallback);
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const total = (list, cost) => list.reduce((sum, item) => sum + cost(item), 0);
const ids = items => items.map(point => point.id);
/** 0 = Sunday … 6 = Saturday, from a 'YYYY-MM-DD' day. */
const weekdayOf = date => new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)))).getUTCDay();
const byReading = (a, b) => a.order - b.order || compare(a.id, b.id);
const byPriority = (a, b) => b.priority - a.priority || byReading(a, b);
const byFlip = (a, b) => b.pitfalls - a.pitfalls || Number(b.focus) - Number(a.focus) || b.weakness - a.weakness || b.priority - a.priority || byReading(a, b);

function pointsOf(points, papers) {
  const seen = new Set(), out = [];
  (Array.isArray(points) ? points : []).forEach((point, at) => {
    if (!point || typeof point.id !== 'string' || !point.id || seen.has(point.id)) return;
    seen.add(point.id);
    const item = { id: point.id, order: Number.isFinite(point.order) ? point.order : at, tested: Math.max(0, Math.floor(num(point.tested))),
      weakness: clamp(num(point.weakness, 0.6), 0, 1), questions: Math.max(0, Math.floor(num(point.questions))), size: Math.max(0, num(point.size)),
      pitfalls: Math.max(0, Math.floor(num(point.pitfalls))), focus: !!point.focus };
    item.weight = (papers > 0 ? 1 + item.tested : 1) + (item.focus ? 1.5 : 0);
    item.priority = Math.round(item.weight * (0.5 + item.weakness) * 10000) / 10000;
    item.minutes = learnMinutes(item);
    item.flipMinutes = flipMinutes(item);
    out.push(item);
  });
  return out;
}

/** The plan's phases resolved over [start, examDate]: each runs from the day after the previous one to its `until`
    (clamped into the horizon; the last one runs to the exam). A day belongs to the last phase that has started. */
function phasesOf(plan, start, examDate) {
  const list = (Array.isArray(plan.phases) ? plan.phases : []).filter(phase => phase && typeof phase.name === 'string' && phase.name.trim());
  if (!list.length) return [{ name: '备考', from: start, until: examDate }];
  const out = [];
  let from = start;
  for (const phase of list) {
    if (from > examDate) break;
    const raw = isDate(phase.until) ? phase.until : examDate;
    const until = raw > examDate ? examDate : (raw < from ? from : raw);
    out.push({ name: phase.name.trim(), from, until, ...(typeof phase.goal === 'string' && phase.goal.trim() ? { goal: phase.goal.trim() } : {}) });
    from = addDays(until, 1);
  }
  return out;
}

const phaseOf = (phases, date) => { let name = null; for (const phase of phases) { if (phase.from <= date) name = phase.name; else break; } return name; };

function startOfPlan(plan, today) {
  if (isDate(plan?.startDate)) return plan.startDate;
  // A saved plan starts on the local day it was agreed. Older records may have only the save timestamp.
  const saved = plan?.updatedAt;
  if (typeof saved === 'string' && saved[10] === 'T' && isDate(saved.slice(0, 10))) {
    const at = new Date(saved);
    if (Number.isFinite(+at)) return localDate(at);
  }
  return today;
}

/** The plan (see the top of this file). Throws when `today` is not a date. */
export function periodPlan({ points, plan, papers = 0, examDate, today, done = {}, seen = {}, days = PLAN_SCHEDULE.futureDays, chapters } = {}) {
  if (!isDate(today)) throw new Error('periodPlan: today must be a YYYY-MM-DD day');
  const list = pointsOf(points, num(papers));
  const doneMap = done && typeof done === 'object' ? done : {}, seenMap = seen && typeof seen === 'object' ? seen : {};
  const doneOf = id => { const date = doneMap[id]; return isDate(date) && date <= today ? date : null; };
  const seenOf = id => { const date = seenMap[id]; return isDate(date) && date <= today ? date : null; };
  const learntList = list.filter(point => doneOf(point.id)), pendingList = list.filter(point => !doneOf(point.id));
  const capacity = Math.round(clamp(num(plan?.minutesPerDay, PLAN_SCHEDULE.minutesPerDay), 15, 960));
  // A weekly plan (lib/plan-weekly.js) has no exam date to count back from: chapter weeks from its own start date, no review days between them.
  const weekly = isWeekly(plan, chapters);
  const reviewCycle = weekly ? 0 : Math.round(clamp(num(plan?.reviewCycleDays, 0), 0, 30));
  const reviewOrder = [...learntList].sort(byFlip);
  const base = {
    examDate: isDate(examDate) ? examDate : null, today, capacity, reviewCycleDays: reviewCycle,
    weighting: num(papers) > 0 ? 'papers' : 'size',
    order: { learn: [...pendingList].sort(byPriority).map(point => point.id), review: ids(reviewOrder) },
    scores: Object.fromEntries(list.map(point => [point.id, { weight: point.weight, priority: point.priority, minutes: point.minutes, flipMinutes: point.flipMinutes }])),
  };
  const empty = { start: null, phases: [], days: [], today: null, merged: [], unlearned: [],
    coverage: { total: list.length, scheduled: learntList.length, unplaced: [] },
    progress: { learnt: learntList.length, total: list.length, elapsedDays: 0, totalDays: 0 } };
  const planStart = startOfPlan(plan, today), weeks = weekly ? weeksOf(chapters, plan.chaptersPerWeek, planStart) : null;
  const endDate = weekly ? weeks.at(-1).until : base.examDate, examDay = weekly ? null : base.examDate;
  if (!endDate) return { status: 'no-exam', daysLeft: null, ...base, ...empty };
  const daysLeft = weekly ? null : daysBetween(today, base.examDate);
  if (!weekly && daysLeft < 0) return { status: 'past', daysLeft, ...base, ...empty };

  const start = planStart > today ? planStart : today;
  if (!weekly && start > endDate) return { status: 'past', daysLeft, ...base, ...empty };
  const resolved = start > endDate ? [] : phasesOf(plan || {}, start, endDate);
  const rest = new Set((Array.isArray(plan?.restDates) ? plan.restDates : []).filter(isDate));
  const mocks = new Set((Array.isArray(plan?.mockDates) ? plan.mockDates : []).filter(isDate));
  const studyWeekdays = Array.isArray(plan?.studyWeekdays) && plan.studyWeekdays.length ? new Set(plan.studyWeekdays) : null;

  const horizon = [];
  for (let date = start, step = 0; date <= endDate && step <= PLAN_SCHEDULE.maxDays; date = addDays(date, 1), step += 1) horizon.push(date);
  const isStudyWeekday = date => !studyWeekdays || studyWeekdays.has(weekdayOf(date));
  const isRest = date => rest.has(date) || !isStudyWeekday(date);
  const studyDates = horizon.filter(date => date !== examDay && !mocks.has(date) && !isRest(date));
  // A review day every `reviewCycleDays` study days (the exam day reviews anyway, a mock day is its own thing).
  const reviewDates = new Set();
  if (reviewCycle >= 2) {
    // Count the whole plan without walking its history. An excluded date only subtracts once, and only on a study weekday.
    const fullWeeks = Math.floor(daysBetween(planStart, start) / WEEK_DAYS);
    let count = fullWeeks * (studyWeekdays?.size ?? WEEK_DAYS);
    for (let date = addDays(planStart, fullWeeks * WEEK_DAYS); date < start; date = addDays(date, 1)) {
      if (isStudyWeekday(date)) count += 1;
    }
    for (const date of new Set([...rest, ...mocks])) {
      if (date >= planStart && date < start && isStudyWeekday(date)) count -= 1;
    }
    for (const date of studyDates) {
      count += 1;
      if (count % reviewCycle === 0) reviewDates.add(date);
    }
  }
  const learnDates = studyDates.filter(date => !reviewDates.has(date));

  // Review days before anything was learnt each take the next most important pending point, out of the learn split.
  const pulledByDate = new Map();
  if (reviewDates.size && !learntList.length) {
    const pending = [...pendingList].sort(byPriority), dates = [...reviewDates].sort();
    for (let at = 0; at < dates.length && at < pending.length; at += 1) pulledByDate.set(dates[at], pending[at]);
  }
  const pulledIds = new Set([...pulledByDate.values()].map(point => point.id));
  const doneToday = learntList.filter(point => doneOf(point.id) === today);
  const workedToday = list.filter(point => doneOf(point.id) === today || seenOf(point.id) === today);
  const workedTodaySet = new Set(workedToday);
  // Each review day takes the learnt points not looked at for longest (the day of the last 已看, never looked at first), the weakest-first order breaking ties,
  // up to the day's minutes. The days are filled in order and the points a day takes count as looked at on it, so the days that follow take the others in turn
  // and every learnt point comes up before the exam. Today's own marks are left out of today's order: a mark must not change the list it was made on.
  const looked = new Map(learntList.filter(point => seenOf(point.id) && seenOf(point.id) < today).map(point => [point.id, seenOf(point.id)]));
  const lookedAt = point => looked.get(point.id) ?? '';
  // Today's list when work was done outside the plan: that work stays visible and spends the budget first (a mark on a planned row leaves the selection alone).
  const withTodaysWork = planned => {
    const chosen = new Set(planned);
    if (!workedToday.some(point => !chosen.has(point))) return planned;
    const items = [...workedToday];
    let load = total(items, point => point.flipMinutes);
    for (const point of planned) {
      if (workedTodaySet.has(point)) continue;
      if (load + point.flipMinutes > capacity) break;
      items.push(point);
      load += point.flipMinutes;
    }
    return items.sort(byFlip);
  };
  const reviewItemsOf = new Map();
  for (const date of [...reviewDates].sort()) {
    const planned = [];
    let minutes = 0;
    for (const point of [...reviewOrder].sort((a, b) => compare(lookedAt(a), lookedAt(b)) || byFlip(a, b))) {
      if (planned.length && minutes + point.flipMinutes / 2 > capacity) break;
      planned.push(point);
      minutes += point.flipMinutes;
    }
    // What counts as looked at on a day is what that day's list shows: a planned point pushed off today's list by other work keeps its turn.
    const items = date === today && workedToday.length ? withTodaysWork(planned) : planned;
    reviewItemsOf.set(date, items);
    for (const point of items) looked.set(point.id, date);
  }
  const placed = weekly ? weeklyChunks({ weeks, pending: pendingList, studyDates: learnDates, today, doneToday: total(doneToday, point => point.minutes), cost: point => point.minutes }) : null;
  const weekOf = date => weeks?.find(week => week.from <= date && date <= week.until) ?? null;
  const chunks = !weekly && learnDates.length ? split([...pendingList].filter(point => !pulledIds.has(point.id)).sort(byPriority), learnDates.length, point => point.minutes,
    learnDates[0] === today ? total(doneToday, point => point.minutes) : 0) : [];
  const learnChunkOf = placed ? placed.chunkOf : date => { const at = learnDates.indexOf(date); return at < 0 ? [] : chunks[at]; };

  // Past days: what was really done or looked at on them, the most recent `pastDays` kept.
  const past = new Map();
  const note = (date, point) => { if (!past.has(date)) past.set(date, []); past.get(date).push(point); };
  for (const point of list) {
    if (doneOf(point.id) && doneOf(point.id) < today) note(doneOf(point.id), point);
    if (seenOf(point.id) && seenOf(point.id) < today && seenOf(point.id) !== doneOf(point.id)) note(seenOf(point.id), point);
  }
  const pastDates = [...past.keys()].sort();
  const pastFloor = pastDates.length > PLAN_SCHEDULE.pastDays ? pastDates[pastDates.length - PLAN_SCHEDULE.pastDays] : null;

  const day = (date, fields) => ({ date, offset: daysBetween(today, date), phase: phaseOf(resolved, date), mock: false, points: [], done: [], minutes: 0,
    ...(weekly ? { week: weekOf(date)?.n ?? null } : {}), ...fields });
  const daysOut = [];
  for (const date of pastDates) {
    if (pastFloor && date < pastFloor) continue;
    const items = past.get(date).sort(byReading), learned = items.some(point => doneOf(point.id) === date);
    daysOut.push(day(date, { mode: learned ? 'learn' : 'review', points: ids(items), done: ids(items),
      minutes: total(items, point => (doneOf(point.id) === date ? point.minutes : point.flipMinutes)), reason: { code: learned ? 'done' : 'looked', count: items.length } }));
  }

  const merged = [];
  const over = (date, items, minutes) => { if (minutes > capacity) merged.push({ date, ids: ids(items), minutes, capacity }); };
  const futureDays = [];
  for (const date of horizon) {
    if (date === examDay) {
      // The exam day: review every point in the plan, the 易错点 first.
      const items = [...list].sort(byFlip), doneItems = items.filter(point => seenOf(point.id) === date);
      futureDays.push(day(date, { mode: 'review', points: ids(items), done: ids(doneItems), minutes: total(items, point => point.flipMinutes),
        reason: { code: daysLeft === 0 ? 'exam-today' : 'exam-day', count: items.length } }));
      continue;
    }
    if (mocks.has(date)) { futureDays.push(day(date, { mode: 'mock', reason: { code: 'mock' } })); continue; }
    if (isRest(date)) {
      // A rest day that is today still lists what was done on it.
      const items = date === today ? [...workedToday].sort(byReading) : [];
      futureDays.push(day(date, { mode: 'off', points: ids(items), done: ids(items),
        minutes: total(items, point => (doneOf(point.id) === date ? point.minutes : point.flipMinutes)), reason: { code: rest.has(date) ? 'rest' : 'weekday' } }));
      continue;
    }
    if (reviewDates.has(date)) {
      const isToday = date === today, fill = learntList.length === (isToday ? doneToday.length : 0);
      const pulled = pulledByDate.get(date);
      let items = reviewItemsOf.get(date);
      if (fill) items = isToday && doneToday.length ? doneToday : pulled ? [pulled] : [];
      const doneItems = isToday ? (fill ? doneToday : items.filter(point => workedTodaySet.has(point))) : [];
      futureDays.push(day(date, { mode: 'review', points: ids(items), done: ids(doneItems),
        minutes: total(items, point => (fill ? point.minutes : point.flipMinutes)),
        reason: fill ? { code: 'review-learn', count: items.length } : { code: 'review', count: items.length, weak: items.filter(point => point.weakness >= 0.5).length } }));
      continue;
    }
    const already = date === today ? doneToday : [], items = [...already, ...learnChunkOf(date)].sort(byReading), minutes = total(items, point => point.minutes);
    over(date, items, minutes);
    const tested = items.filter(point => point.tested > 0).length, weak = items.filter(point => point.weakness >= 0.5).length;
    const week = weekOf(date), carried = placed?.carriedOf(date) ?? 0;
    const reason = !items.length ? { code: 'learn-free' } : minutes > capacity ? { code: 'learn-over', count: items.length, minutes, capacity }
      : week ? { code: 'week', week: week.n, chapters: week.chapters.map(chapter => chapter.n), count: items.length, minutes, ...(carried ? { carried } : {}) }
        : base.weighting === 'papers' ? { code: 'learn', count: items.length, tested, weak, minutes } : { code: 'learn-size', count: items.length, weak, minutes };
    futureDays.push(day(date, { mode: 'learn', points: ids(items), done: ids(already), minutes, reason }));
  }

  // Today and the next `days - 1` days are listed; the horizon itself was always computed whole.
  const limit = Math.max(1, Math.min(400, Math.floor(num(days, PLAN_SCHEDULE.futureDays))));
  const shown = futureDays.slice(0, limit);
  for (const entry of shown) daysOut.push(entry);
  const unlearned = placed ? placed.unplaced.map(point => point.id) : learnDates.length ? []
    : pendingList.filter(point => !pulledIds.has(point.id)).sort(byPriority).map(point => point.id);
  const totalDays = weekly ? weeks.length * WEEK_DAYS : daysBetween(planStart, endDate) + 1;
  const elapsedDays = clamp(daysBetween(planStart, today) + 1, 0, totalDays);
  return {
    status: 'ok', daysLeft, ...base, start, phases: resolved, days: daysOut,
    today: futureDays.find(entry => entry.offset === 0) ?? null,
    coverage: { total: list.length, scheduled: list.length - unlearned.length, unplaced: unlearned },
    progress: { learnt: learntList.length, total: list.length, elapsedDays, totalDays },
    unlearned, merged,
    ...(weekly ? { weekly: weeklyView({ weeks, perWeek: plan.chaptersPerWeek, today, pendingList, doneOf }) } : {}),
    ...(futureDays.length > limit ? { truncated: true } : {}),
  };
}

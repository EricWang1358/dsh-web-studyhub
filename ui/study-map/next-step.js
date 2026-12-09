import { firstRunLine } from '../first-run/line.js';
import { hasQuestions } from '../generate-opening.js';
import { modelReadiness } from '../generation-status.js';
import { courseMatcher } from '../PageScope.jsx';
import { hasOwnDeck, isFreshDraft, resolveHomePrimary, sampleIdsOf } from './home-plan.js';
import { groupSourcesByDocument, sourceItemKey } from '../../lib/contracts/materials/document-groups.js';
import { nearestUpcomingExam } from '../exam-soon.js';
import { isActiveJob, isDeckJob } from '../../lib/contracts/job-contract.js';

/* The home's one 「下一步」 card (3.7 guidance, step 3): what the learner should do NOW, worked out from the library snapshot alone (no model call, no
   daily.plan.get: everything here is already in `data`). Pure; ui/study-map/TodayCard.jsx draws it and ui/study-map/next-card-view.js says it in words.

   The priority is fixed, the first condition that holds wins:
     model        no usable AI model
     sources      no material of the learner's own          } the first-run line (ui/first-run), not a second surface: while the learner has no deck of their
     questions    a material, but no questions made yet      } own the line IS these three states, so they are named here and drawn there
     resume       a round left open (接着做 / 继续学习)
     due          questions due today
     draft        unpublished draft(s) waiting to be checked and published
     new-source   a material imported in the last two weeks that has no questions yet
     wrong        wrong answers not yet reviewed (待巩固)
     exam         an exam within a week, for a course that has a review book (the snapshot's bookCourses: the book page is the card's button and its promise)
     learn        the day's round still has questions to learn (weak or not yet learned) and nothing above applies
     done         nothing left
   Three readings the owner may want to change (see the PR): the first three states are the first-run line and only exist before the first own deck (after
   it, "no material" is no reason to interrupt a learner who studies from imported decks); "reviews due" is the due questions, not the whole round (weak
   questions are also the 待巩固 state; a round of only weak or unlearned questions is the `learn` state, so "nothing left" is never said while the day's plan still has questions to learn); and "newly imported" is NEW_SOURCE_DAYS. */

/** The states, in priority order. */
export const NEXT_STEP_IDS = Object.freeze(['model', 'sources', 'questions', 'resume', 'due', 'draft', 'new-source', 'wrong', 'exam', 'learn', 'done']);

/** The first-run line's three steps (ui/first-run/line.js FIRST_RUN_STEPS: model, material, deck) as states, by the index of the open step. */
export const FIRST_RUN_SURFACE = Object.freeze(['model', 'sources', 'questions']);

/** A material counts as newly imported for this many days. */
export const NEW_SOURCE_DAYS = 14;
export { EXAM_SOON_DAYS } from '../exam-soon.js';

const DAY = 86400000;
const PRIMARY = new Set(['model', 'due', 'resume', 'draft', 'new-source', 'wrong', 'exam', 'learn']);

/** Does the state's card carry a primary button (the others are drawn by the first-run line, or say there is nothing to do)? */
export const hasPrimaryAction = (id) => PRIMARY.has(id);

const count = (value) => (Number.isFinite(value) && value > 0 ? value : 0);

/** Unpublished drafts of the learner's own in the current course scope that are not still being written by an active generation job. Newest first. */
function draftsOf(data, course) {
  const sample = sampleIdsOf(data);
  const working = new Set((data.jobs || []).filter((job) => isActiveJob(job) && isDeckJob(job)).map((job) => job.draftId).filter(Boolean));
  const focusCourses = (data.focus?.courses || []).map((item) => (typeof item === 'string' ? item : item?.name)).filter(Boolean);
  const scope = course !== undefined ? course : (data.focus?.course === '' && !focusCourses.length ? undefined : data.focus?.course);
  const names = new Set(focusCourses);
  for (const item of [...(data.decks || []), ...(data.drafts || [])]) if (item?.course || item?.folder) names.add(item.course ?? item.folder);
  for (const item of data.courses || []) if (item?.name) names.add(item.name);
  const within = courseMatcher({ focus: { courses: [...names].map((name) => ({ name })) } }, scope);
  const items = (data.drafts || [])
    .filter((draft) => isFreshDraft(draft) && !draft.sample && !sample.has(draft.id) && !draft.archived && !working.has(draft.id) && within(draft.course ?? draft.folder ?? ''))
    .reverse();
  const cards = items.reduce((sum, draft) => sum + count(Array.isArray(draft.cards) ? draft.cards.length : (draft.cardCount ?? draft.count)), 0);
  return { count: items.length, cards, draft: items[0] || null, title: items[0]?.title || '', draftIds: items.map((draft) => draft.id).filter(Boolean) };
}

/** Materials of the learner's own that were imported lately, have no questions (published, drafted or covered) and are not being made into some. Newest first. */
function newSourcesOf(data, now) {
  const sample = sampleIdsOf(data);
  const making = new Set((data.jobs || []).filter((job) => isActiveJob(job) && isDeckJob(job)).flatMap((job) => job.sourceIds || []));
  const since = now.getTime() - NEW_SOURCE_DAYS * DAY;
  const own = (data.sources || []).filter((source) => !source.sample && !sample.has(source.id));
  if (!own.length) return { count: 0, title: '', sourceIds: [] };
  // Pre-filter to document keys that have at least one non-archived source and at least one source created within NEW_SOURCE_DAYS,
  // so old/archived documents never enter groupSourcesByDocument/describe().
  const activeKeys = new Set(), recentKeys = new Set();
  const keyed = own.map((source) => {
    const key = sourceItemKey(source);
    if (source.archived !== true) activeKeys.add(key);
    if (typeof source.createdAt === 'string' && Date.parse(source.createdAt) >= since) recentKeys.add(key);
    return [source, key];
  });
  const candidates = [];
  for (const [source, key] of keyed) {
    if (activeKeys.has(key) && recentKeys.has(key)) candidates.push(source);
  }
  if (!candidates.length) return { count: 0, title: '', sourceIds: [] };
  const items = groupSourcesByDocument(candidates)
    .filter((item) => !item.archived && !item.sample && item.format !== 'json' && !hasQuestions(item, data.materialCoverage) && !item.sourceIds.some((id) => making.has(id))
      && Date.parse(item.createdAt) >= since)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return { count: items.length, title: items[0]?.title || '', sourceIds: items.flatMap((item) => item.sourceIds) };
}

/**
 * The facts the priority reads, off the library snapshot. Options: `line` (the first-run line's answer, else read here), `resumeOpen` (the home plan
 * offers to resume a round), `canWrong` / `canExam` (the wrong-answers page and the review book are there to open; a state whose page is missing is
 * not offered), `now` (tests).
 */
export function nextStepFacts(data, { line, resumeOpen = false, canWrong = true, canExam = true, course, now = new Date() } = {}) {
  const snapshot = data || {};
  const first = line || firstRunLine(snapshot);
  const today = snapshot.today || {};
  const wrong = canWrong ? (snapshot.decks || []).filter((deck) => !deck.archived && !deck.inactive && !deck.sample).reduce((sum, deck) => sum + count(deck.wrong), 0) : 0;
  let cachedNewSources;
  return {
    line: { show: !!first.show, step: first.show ? first.step : -1 },
    hasOwnDeck: hasOwnDeck(snapshot),
    modelReady: modelReadiness(snapshot).ready,
    today: { due: count(today.due), weak: count(today.weak), new: count(today.new), size: count(today.size), ahead: !!today.ahead },
    resumeOpen: !!resumeOpen,
    drafts: draftsOf(snapshot, course),
    get newSources() {
      if (cachedNewSources === undefined) cachedNewSources = newSourcesOf(snapshot, now);
      return cachedNewSources;
    },
    wrong,
    exam: canExam ? nearestUpcomingExam(snapshot.courses || [], now, new Set(snapshot.bookCourses || [])) : null,
  };
}

/**
 * The one next step: { id, surface }. `surface` is 'line' while the first-run line draws it (the learner has no deck of their own yet), else 'card'.
 */
export function nextStep(facts) {
  const { line, hasOwnDeck: ownDeck = true, modelReady, today, resumeOpen, drafts, wrong, exam } = facts;
  if (line?.show && !drafts?.count) return { id: FIRST_RUN_SURFACE[line.step] || 'questions', surface: 'line' };
  const card = (id) => ({ id, surface: 'card' });
  if (!modelReady && (ownDeck || !drafts?.count)) return card('model');
  const top = resolveHomePrimary({ resumeOpen, due: today.due, drafts: drafts?.count || 0, ahead: today.ahead, size: today.size });
  if (top === 'resume' || top === 'due' || top === 'draft') return card(top);
  if (facts.newSources.count > 0) return card('new-source');
  if (wrong > 0) return card('wrong');
  if (exam) return card('exam');
  if (top === 'learn') return card('learn');
  return card('done');
}

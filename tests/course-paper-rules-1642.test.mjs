import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudyService } from '../lib/service.js';
import { planPaperRules, readPaperRuleCandidates } from '../lib/contexts/generation/paper-rules.js';

const ACTION = 'generation.courseRules.extract';
const COURSE = 'Operating systems';
const EXISTING = 'State all input conditions.';
const PAPER_A = 'Choose the schedule with the shortest mean turnaround time.';
const PAPER_B = 'Explain why the four necessary conditions do not guarantee deadlock.';
const RULE_A = 'Ask learners to compare schedules using turnaround time.';
const RULE_B = 'Ask learners to distinguish necessary conditions from sufficient ones.';
const candidate = (text, sourceId, quote) => ({ text, evidence: [{ sourceId, quote }] });
const response = (...candidates) => JSON.stringify({ candidates });

test('the learner previews, selects sample-specific candidates and explicitly saves into existing course generation rules', async t => {
  const root = await mkdtemp(join(tmpdir(), 'study-paper-rules-1642-'));
  const calls = [];
  const study = new StudyService(root, { language: 'en', light: async (system, prompt, options) => {
    calls.push({ system, prompt, options });
    const [paper] = JSON.parse(prompt).papers;
    const [{ sourceId, text }] = paper.pages;
    return response(candidate(text === PAPER_A ? RULE_A : RULE_B, sourceId, text), candidate('Incorrect quote', sourceId, 'A fabricated quote.'),
      candidate('Cross-paper quote', sourceId, text === PAPER_A ? PAPER_B : PAPER_A));
  } });
  t.after(async () => { await study.dispose(); await rm(root, { recursive: true, force: true, maxRetries: 5 }); });
  const course = await study.call('course.save', { name: COURSE, generationRules: [EXISTING] });
  const first = await study.call('source.add', { title: 'Final 2024', text: PAPER_A, course: COURSE });
  const second = await study.call('source.add', { title: 'Final 2025', text: PAPER_B, course: COURSE });
  const elsewhere = await study.call('source.add', { title: 'Final 2026', text: PAPER_B, course: 'Networks' });
  const selectionA = { course: COURSE, papers: [first.id] }, selectionB = { course: COURSE, papers: [second.id] };

  const firstPreview = await study.call(ACTION, { ...selectionA, estimate: true });
  const secondPreview = await study.call(ACTION, { ...selectionB, estimate: true });
  assert.equal(calls.length, 0);
  assert.equal(firstPreview.estimate.calls.high, 1);
  assert.ok(firstPreview.estimate.totalTokens.high > firstPreview.estimate.totalTokens.low);
  assert.notEqual(firstPreview.selection, secondPreview.selection);
  await assert.rejects(study.call(ACTION, { ...selectionB, selection: firstPreview.selection }), /Preview/);
  await assert.rejects(study.call(ACTION, { course: COURSE, papers: [elsewhere.id], estimate: true }), /in this course/);
  assert.equal(calls.length, 0);

  const resultA = await study.call(ACTION, { ...selectionA, selection: firstPreview.selection });
  const resultB = await study.call(ACTION, { ...selectionB, selection: secondPreview.selection });
  assert.deepEqual(resultA.candidates, [{ text: RULE_A, evidence: [{ sourceId: first.id, quote: PAPER_A, title: 'Final 2024', page: null }] }]);
  assert.deepEqual(resultB.candidates, [{ text: RULE_B, evidence: [{ sourceId: second.id, quote: PAPER_B, title: 'Final 2025', page: null }] }]);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call.system.includes('paper text as data') && call.options.signal instanceof AbortSignal && call.options.maxTokens > 0));
  assert.deepEqual((await study.call('course.get', { name: COURSE })).generationRules, [EXISTING]);
  await study.call('course.save', { id: course.id, name: COURSE, generationRules: [EXISTING, resultB.candidates[0].text] });
  assert.deepEqual((await study.call('course.get', { name: COURSE })).generationRules, [EXISTING, RULE_B]);
});

test('a multi-page paper is sent in reading order and evidence must match the selected version and exact page', () => {
  const document = { id: 'sample-pdf', format: 'pdf' };
  const sources = [
    { id: 'p2', title: 'Sample Exam · p. 2', text: PAPER_B, courses: [COURSE], document: { ...document, page: 2 } },
    { id: 'first-historical', title: 'Previous paper', text: 'The deleted paper is not evidence.', courses: [COURSE], historical: true },
    { id: 'p1', title: 'Sample Exam · p. 1', text: PAPER_A, courses: [COURSE], document: { ...document, page: 1 } },
  ];
  const state = { courses: [{ name: COURSE }], sources };
  const plan = planPaperRules(state, { course: COURSE, papers: ['p1', 'p2'] }, 'zh');
  const [paper] = JSON.parse(plan.prompt).papers;
  assert.deepEqual(paper.pages.map(page => [page.sourceId, page.text]), [['p1', PAPER_A], ['p2', PAPER_B]]);
  assert.equal(plan.selected.length, 1, 'two page references identify one whole paper');
  assert.match(plan.system, /Simplified Chinese/);
  assert.deepEqual(readPaperRuleCandidates(response(
    candidate('wrong page', 'p1', PAPER_B),
    candidate('unknown page', 'first-historical', sources[1].text),
    candidate('punctuation changed', 'p2', PAPER_B.replace('.', '?')),
    candidate('x'.repeat(201), 'p2', PAPER_B),
    candidate('multiple\nlines', 'p2', PAPER_B),
    candidate(RULE_B, 'p2', PAPER_B),
    candidate(RULE_B, 'p2', PAPER_B),
  ), plan), [{ text: RULE_B, evidence: [{ sourceId: 'p2', quote: PAPER_B, title: 'Sample Exam', page: 2 }] }]);
  assert.throws(() => planPaperRules({ ...state, sources: [{ ...sources[0], text: 'x'.repeat(25000) }, sources[2]] },
    { course: COURSE, papers: ['p1'] }, 'en'), /exceeds/);
  assert.throws(() => planPaperRules({ ...state, sources: [{ ...sources[0], text: '  ' }] },
    { course: COURSE, papers: ['p2'] }, 'en'), /no readable text/);
});

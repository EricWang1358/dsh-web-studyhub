import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/* #1449: the main chat opens a branch question (study.branch.open) and leaves it (study.branch.return); the right panel is told which question
   the session is on, as it is when a session starts, so the workbench shows the new question and goes back to the original one. */

const text = 'Bridge separates an abstraction from its implementation so the two can vary independently.';
const card = (id) => ({ id, kind: 'flashcard', topic: `T-${id}`, objective: `Explain ${id}`, prompt: `What is ${id}?`, answer: `Answer of ${id}.`, hint: 'H',
  explanation: 'E', misconception: 'M', citations: [{ sourceId: 's1', quote: 'separates an abstraction' }] });

async function plugin(t) {
  let index;
  try { index = await import('../lib/index.js'); }
  catch (error) {
    if (error.code === 'ERR_MODULE_NOT_FOUND' && error.message.includes('@deepseek-ai')) { t.skip('Host SDK absent'); return null; }
    throw error;
  }
  const tools = [], disposers = [];
  const ctx = { tools: { register: (x) => tools.push(x) }, commands: { register: () => {} }, llm: {}, systemPrompt: { section: () => {} },
    sessions: { get: () => undefined }, get: (name) => name === 'connection' ? { fetch: { register: () => () => {} } } : undefined,
    inject: (_deps, fn) => fn(ctx), effect: (fn) => disposers.push(fn()) };
  index.apply(ctx, {});
  const cwd = await mkdtemp(join(tmpdir(), 'study-branch-panel-')), home = await mkdtemp(join(tmpdir(), 'study-branch-home-'));
  const previousHome = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  const agent = { id: 'agent-1449', session: { header: { cwd } } };
  t.after(async () => {
    for (const dispose of disposers) await dispose?.();
    if (previousHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = previousHome;
    await rm(cwd, { recursive: true, force: true }); await rm(home, { recursive: true, force: true });
  });
  const tool = (action, payload) => tools[0].execute({ action, ...(payload ? { payload_json: JSON.stringify(payload) } : {}) }, { agent });
  const { createHostHandler } = await import('../lib/host.js');
  const panel = createHostHandler({ sessions: { get: () => agent.session } }, {}, undefined, { owner: ctx });
  const nextIntent = async () => (await panel('call', { sessionId: agent.id, action: 'panel.intent.next' })).value.intent;
  await tool('source.add', { id: 's1', title: 'notes', text });
  await tool('draft.save', { deck: { id: 'd1', course: 'C', title: 'Patterns', cards: [card('q1'), card('q2')] } });
  await tool('draft.publish', { id: 'd1' });
  return { tool, nextIntent };
}

test('opening and leaving a branch question tells the panel which question the session is on', async (t) => {
  const world = await plugin(t); if (!world) return;
  const { tool, nextIntent } = world;
  const started = await tool('study.session.start', { courseId: 'C', scope: [{ kind: 'deck', id: 'd1' }],
    goal: { title: 'Goal', checkItems: [{ id: 'k1', title: 'One', targetCardIds: ['q1'] }] } });
  const sessionId = (started.session || started).id;
  await nextIntent();
  const run = await tool('review.start', { mode: 'path', fresh: true, scope: [{ deckId: 'd1', cardId: 'q1' }] });
  await tool('study.session.update', { sessionId, focus: { kind: 'card', id: 'q1', deckId: 'd1', runId: run.id } });

  const opened = await tool('study.branch.open', { sessionId, targetDeckId: 'd1', targetCardId: 'q2', reason: 'prerequisite' });
  assert.equal(opened.status, 'queued_for_sidebar');
  const toBranch = await nextIntent();
  assert.equal(toBranch.type, 'guidedStudy');
  assert.equal(toBranch.session.focus.runId, opened.branchRun.id, 'the panel is told to show the branch question');

  const returned = await tool('study.branch.return', { sessionId });
  assert.equal(returned.status, 'queued_for_sidebar');
  const back = await nextIntent();
  assert.equal(back.type, 'guidedStudy');
  assert.equal(back.session.focus.runId, run.id, 'and, once it is done, the original question');
  assert.equal(back.session.returnPath.length, 0);
});

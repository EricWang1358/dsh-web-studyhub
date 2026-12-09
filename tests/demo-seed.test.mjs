import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build as esbuild } from 'esbuild';
import { browserService } from '../scripts/build-demo.mjs';
import { Store as DemoStore, STORAGE_KEY, emptyState, resetDemo } from '../web-demo/store.js';
import { DEMO_SEED_VERSION, initialState, seedDemo } from '../web-demo/seed.js';
import { sampleBoard } from '../web-demo/board-seed.js';
import { generateDeck } from '../lib/generation.js';
import { StudyService } from '../lib/service.js';
import { createFakeModel } from '../scripts/fake-model.mjs';

function withFakeLocalStorage(initial = {}, fn) {
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const map = new Map(Object.entries(initial));
  let setCalls = 0;
  const storage = new Proxy({
    getItem: key => (map.has(String(key)) ? map.get(String(key)) : null),
    setItem: (key, value) => {
      setCalls++;
      map.set(String(key), String(value));
    },
    removeItem: key => { map.delete(String(key)); },
  }, {
    ownKeys: () => [...map.keys()],
    getOwnPropertyDescriptor: (_, prop) => (map.has(String(prop))
      ? { enumerable: true, configurable: true, value: map.get(String(prop)) }
      : undefined),
  });
  resetDemo();
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
  const restore = () => {
    if (prev) Object.defineProperty(globalThis, 'localStorage', prev);
    else delete globalThis.localStorage;
    resetDemo();
  };
  try {
    const out = fn({ storage, map, getSetCalls: () => setCalls });
    if (out && typeof out.then === 'function') return out.finally(restore);
    restore();
    return out;
  } catch (error) {
    restore();
    throw error;
  }
}

test('demo records populate the real service views and remain actionable', async () => {
  const state = initialState();
  const service = new StudyService('/demo');
  service.store = { root: '/demo', read: async () => structuredClone(state), stamp: async () => String(state.revision),
    update: async fn => { const result = await fn(state); state.revision++; return structuredClone(result); } };
  const stats = await service.call('stats');
  assert.equal(stats.totals.attempts, 44);
  assert.ok(stats.trend.length >= 21);
  assert.equal((await service.call('wrongbook')).total, 2);
  const snapshot = await service.call('snapshot');
  assert.equal(snapshot.inbox.unread, 2);
  assert.equal(snapshot.skeletons.length, 1);
  assert.ok(state.decks[0].cards.some(c => c.requires?.length));
  assert.equal(state.notes.length, 2);
  const { session } = await service.call('workflow.session.get', { id: 'demo-guided-session' });
  assert.match(session.records[session.currentStepId].content, /Three roles/);
  const draft = snapshot.drafts.find(d => d.id === 'demo-draft');
  assert.equal(draft.cards.length, 3);
  const run = await service.call('review.start', { mode: 'path', scope: [{ deckId: 'patterns-demo', cardId: 'bridge-render' }], fresh: true });
  const revealed = await service.call('review.reveal', { runId: run.id, cardId: run.card.id });
  assert.match(revealed.solution.answer, /rendering backends/);
  await service.call('inbox.read', { all: true });
  assert.equal((await service.call('inbox')).unread, 0);
  await service.call('draft.publish.quick', { id: draft.id });
  assert.ok(state.decks.some(d => d.id === draft.id));
});

test('demo upgrade is idempotent and preserves real answers and edited content', () => {
  const state = initialState();
  delete state.demoSeedVersion;
  for (const field of ['attempts', 'skeletons', 'notes', 'inbox', 'workflowSessions', 'drafts']) state[field] = [];
  const card = state.decks[0].cards[0];
  card.prompt = 'My edited question';
  const review = structuredClone(card.review);
  const answer = { id: 'visitor-answer', quiz_id: card.id, grade: 5, timestamp: new Date().toISOString() };
  state.attempts.push(answer);
  seedDemo(state);
  assert.equal(card.prompt, 'My edited question');
  assert.deepEqual(card.review, review);
  assert.deepEqual(state.attempts.filter(a => a.quiz_id === card.id), [answer]);
  const once = structuredClone(state);
  seedDemo(state);
  assert.deepEqual(state, once);
  const board = sampleBoard();
  assert.equal(Object.keys(board.cards).length, 3);
  assert.equal(board.columns.filter(c => c.cardIds.length).length, 3);
});

test('demo Store lazy-seeds cold storage, coalesces concurrent reads, and skips re-seeding current storage', async () => {
  const blank = emptyState();
  assert.equal(blank.version, 3);
  assert.equal(blank.revision, 0);
  assert.deepEqual(blank.decks, []);
  assert.deepEqual(blank.courses, []);

  // 1. Fresh empty storage + concurrent cold-start reads coalesce into a single seed/persist.
  await withFakeLocalStorage({}, async ({ map, getSetCalls }) => {
    const store = new DemoStore('/demo');
    const [a, b, c] = await Promise.all([store.read(), store.read(), store.read()]);
    assert.equal(getSetCalls(), 1, 'concurrent cold-start reads must persist once without double-seeding');
    assert.ok(map.has(STORAGE_KEY), 'seeded state is persisted to localStorage');
    for (const state of [a, b, c]) {
      assert.equal(state.demoSeedVersion, DEMO_SEED_VERSION);
      assert.equal(state.revision, 0);
      assert.equal(state.courses[0]?.companions?.length, 3);
      assert.equal(state.sources.filter(s => s.id?.startsWith('src-companion-')).length, 3);
    }
    assert.equal(await store.stamp(), '0');
  });

  // 2. Pre-seeded storage at current DEMO_SEED_VERSION returns saved state without re-seeding or writing.
  const preseeded = initialState();
  preseeded.revision = 12;
  preseeded.decks[0].title = 'Visitor custom deck title';
  await withFakeLocalStorage({ [STORAGE_KEY]: JSON.stringify(preseeded) }, async ({ getSetCalls }) => {
    const store = new DemoStore('/demo');
    const loaded = await store.read();
    assert.equal(getSetCalls(), 0, 'pre-seeded current storage must not rewrite localStorage');
    assert.equal(loaded.revision, 12);
    assert.equal(loaded.decks[0].title, 'Visitor custom deck title');
    assert.equal(await store.stamp(), '12');
  });

  // 3. Outdated saved storage upgrades lazily via seedDemo and persists the bumped version.
  const outdated = initialState();
  outdated.demoSeedVersion = DEMO_SEED_VERSION - 1;
  outdated.courses = [];
  await withFakeLocalStorage({ [STORAGE_KEY]: JSON.stringify(outdated) }, async ({ map, getSetCalls }) => {
    const store = new DemoStore('/demo');
    const upgraded = await store.read();
    assert.equal(upgraded.demoSeedVersion, DEMO_SEED_VERSION);
    assert.equal(upgraded.courses[0]?.companions?.length, 3);
    assert.equal(getSetCalls(), 1, 'outdated storage upgrades and persists once');
    assert.equal(JSON.parse(map.get(STORAGE_KEY)).demoSeedVersion, DEMO_SEED_VERSION);
  });
});

test('web-demo/transport.js executes every action-scoped lazy boundary end-to-end', async t => {
  const outdir = await mkdtemp(join(tmpdir(), 'studyhub-demo-transport-'));
  t.after(() => rm(outdir, { recursive: true, force: true }));

  const built = await esbuild({
    absWorkingDir: process.cwd(),
    entryPoints: ['web-demo/transport.js'],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    charset: 'utf8',
    outdir,
    entryNames: 'transport',
    chunkNames: 'chunks/[name]-[hash]',
    splitting: true,
    metafile: true,
    plugins: [browserService],
    define: {
      'process.env.NODE_ENV': '"production"',
      'process.env.DSH_HOME': '"/demo"',
      'process.uptime': 'Number',
    },
  });
  assert.deepEqual(built.errors, []);
  assert.deepEqual(Object.keys(built.metafile.inputs).map(path => path.replaceAll('\\', '/'))
    .filter(path => /(?:^|\/)(?:pipeline-trace|pipeline-tracer(?:-store)?)\.js$/.test(path)), [],
  'the browser action graph must exclude the host trace adapter and archive');

  await withFakeLocalStorage({}, async () => {
    const { call } = await import(pathToFileURL(join(outdir, 'transport.js')).href);

    // snapshot + companion.list localize titles via precomputed sample-companion-titles.js
    const snapEn = await call('snapshot', { uiLanguage: 'en' });
    assert.equal(snapEn.courses[0].companions.length, 3);
    assert.match(snapEn.courses[0].companions[0].title, /^Sample ·/);
    const listZh = await call('companion.list', { uiLanguage: 'zh' });
    assert.equal(listZh.companions.length, 3);
    assert.match(listZh.companions[0].title, /^示例 ·/);

    // companion.get lazily loads sample-companions.js and returns compiled HTML + lesson + related cards
    const got = await call('companion.get', { id: 'comp-demo-patterns', uiLanguage: 'en' });
    assert.match(got.html, /<!doctype html>/i);
    assert.ok(got.lesson.slideCount >= 10);
    assert.ok(got.relatedCards.length > 0);
    assert.equal(got.companion.id, 'comp-demo-patterns');

    // companion.progress: slide advance (no completion credit), then completion (lazily loads companion-lesson.js)
    const partial = await call('companion.progress', { id: 'comp-demo-patterns', slide: 3, completed: false });
    assert.equal(partial.progress.slide, 3);
    assert.equal(partial.progress.completed, false);
    assert.equal(partial.firstPassCredited, 0);

    const completed = await call('companion.progress', {
      id: 'comp-demo-patterns',
      slide: got.lesson.slideCount,
      slideTotal: got.lesson.slideCount,
      completed: true,
      checkResults: { c1: { correct: true } },
    });
    assert.equal(completed.progress.completed, true);
    assert.equal(typeof completed.firstPassCredited, 'number');
    const repeat = await call('companion.progress', {
      id: 'comp-demo-patterns',
      slide: got.lesson.slideCount,
      completed: true,
    });
    assert.equal(repeat.firstPassCredited, 0, 'completed companion must not double-credit on repeat progress');

    // companion.ask lazily loads sample-companions.js tutor presets in both languages
    const askedEn = await call('companion.ask', { id: 'comp-demo-damping', question: 'Why is zeta = 1 fastest?', uiLanguage: 'en' });
    assert.match(askedEn.answerMarkdown, /Critical Damping/);
    assert.ok(askedEn.suggestedCard?.prompt);
    const askedZh = await call('companion.ask', { id: 'comp-demo-damping', question: '为什么临界阻尼最快？', uiLanguage: 'zh' });
    assert.match(askedZh.answerMarkdown, /临界阻尼/);

    // board.* lazily loads lib/board.js
    const boardBefore = await call('board.get', {});
    assert.ok(Array.isArray(boardBefore.columns));
    const boardAfter = await call('board.card.add', {
      revision: boardBefore.revision,
      column: 'todo',
      title: 'Review Bridge pattern notes',
    });
    assert.equal(boardAfter.revision, boardBefore.revision + 1);
    assert.ok(
      Object.values(boardAfter.cards).some(card => card.title === 'Review Bridge pattern notes'),
      'board.card.add persists the new card',
    );

    // audio.* lazily loads lib/audio-dashboard.js and lib/audio-settings.js
    const usage = await call('audio.usage', {});
    assert.ok(usage && typeof usage === 'object');
    const updatedAudio = await call('audio.settings.set', { proofreadReasoning: 'low' });
    assert.equal(updatedAudio.proofreadReasoning, 'low');

    // assist.start lazily loads lib/assist.js + web-demo/content.js
    const targetRef = got.relatedCards[0];
    const assistTask = await call('assist.start', {
      mode: 'ask',
      deckId: targetRef.deckId,
      cardId: targetRef.cardId,
      text: 'Explain why Caretaker cannot inspect the snapshot',
      uiLanguage: 'en',
    });
    assert.equal(assistTask.status, 'done');
    assert.equal(assistTask.cardId, targetRef.cardId);

    // generate lazily loads web-demo/content.js
    const generated = await call('generate', {
      sourceIds: ['patterns-notes'],
      kind: 'mixed',
      count: 3,
      language: 'English',
      uiLanguage: 'en',
    });
    assert.equal(generated.status, 'completed');
    assert.ok(generated.draftId.startsWith('demo-generated-'));

    // model-backed service call lazily loads web-demo/model.js
    const suggested = await call('card.followup.suggest', {
      deckId: targetRef.deckId,
      cardId: targetRef.cardId,
      uiLanguage: 'en',
    });
    assert.equal(suggested.questions.length, 3);
  });
});

test('a browser-bundled role generation sends the same recruitment instructions as Node', async () => {
  const { outputFiles } = await esbuild({
    entryPoints: ['lib/generation.js'],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    write: false,
    plugins: [browserService],
  });
  const { generateDeck: browserGenerateDeck } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
  const request = {
    kind: 'quiz', count: 1, language: 'en', role: 'engineer',
    sources: [{ id: 'search', title: 'Search methods', text: 'Binary search tests the middle element of a sorted array and discards one half after each comparison. The sorted order determines which half to discard.' }],
  };
  const send = async generate => {
    const log = [];
    const deck = await generate(createFakeModel({ log }), request);
    assert.equal(deck.cards.length, 1);
    return log.find(entry => entry.handler === 'generation.author')?.system;
  };
  const expected = await send(generateDeck);
  assert.match(expected, /## Recruitment Quiz\n\nCreate a quiz for an uncovered depth target/);
  assert.equal(await send(browserGenerateDeck), expected);
});

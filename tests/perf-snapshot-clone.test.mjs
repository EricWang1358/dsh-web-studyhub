import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudyService } from '../lib/service.js';
import { groupSourcesByDocument } from '../lib/source-groups.js';
import { inputFingerprint } from '../lib/exam-point-list.js';
import { seedLibrary } from '../scripts/qa/perf-seed.mjs';
import { Probe } from '../scripts/qa/perf-probe.mjs';

function readsOf(marker, work) {
  const { charCodeAt } = String.prototype;
  const iterate = String.prototype[Symbol.iterator];
  let count = 0;
  const note = (text) => {
    if (text.length > 100 && text.includes(marker)) count += 1;
  };
  String.prototype.charCodeAt = function (index) {
    note(this);
    return charCodeAt.call(this, index);
  };
  String.prototype[Symbol.iterator] = function () {
    note(this);
    return iterate.call(this);
  };
  try {
    return { result: work(), count };
  } finally {
    String.prototype.charCodeAt = charCodeAt;
    String.prototype[Symbol.iterator] = iterate;
  }
}

test('warm, compact, and localized snapshot calls do not deep-clone the snapshot payload', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-perf-snap-clone-'));
  await seedLibrary(root, {
    sources: 60,
    decks: 6,
    cardsPerDeck: 20,
    runs: 4,
    attempts: 120,
    courses: 3,
    largeSources: 2,
    largeSourceChars: 8000,
  });
  const service = new StudyService(root);
  const probe = new Probe({ sizeClones: true }).install();
  t.after(async () => {
    probe.uninstall();
    await service.dispose();
    await rm(root, { recursive: true, force: true });
  });

  const cold = await service.call('snapshot');
  const coldPayloadChars = JSON.stringify(cold).length;
  assert.equal(cold.sources.length, 60);
  assert.ok(coldPayloadChars > 40000, `expected non-trivial snapshot payload, got ${coldPayloadChars}`);

  for (const [label, args] of [
    ['warm', { since: 'stale' }],
    ['compact', { compact: true }],
    ['warm-en', { since: 'stale', uiLanguage: 'en' }],
  ]) {
    const { value, counts } = await probe.measure(() => service.call('snapshot', args));
    const payloadChars = JSON.stringify(value).length;
    assert.ok(payloadChars > 10000, `${label}: expected non-trivial payload`);
    assert.ok(
      counts.structuredCloneChars < 4096,
      `${label}: cloned ${counts.structuredCloneChars} chars for ${payloadChars}-char snapshot; expected < 4096`,
    );
  }
});

test('cached snapshot subtrees are deep-frozen, top-level envelope stays extensible, and zh/en localization is isolated', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 9, 6, 12, 0, 10).getTime() });
  const root = await mkdtemp(join(tmpdir(), 'study-snap-freeze-'));
  const service = new StudyService(root);
  t.after(async () => {
    await service.dispose();
    await rm(root, { recursive: true, force: true });
  });

  await service.store.update((s) => {
    s.sources.push(
      {
        id: 'src-json',
        title: 'JSON 导入：期中复习',
        text: 'OS process scheduling and paging evidence paragraph.',
        provenance: 'json-card-self-reference',
        courses: ['OS'],
      },
      {
        id: 'src-note',
        title: '补充笔记 · 第一章',
        text: 'Virtual memory translation lookaside buffer details.',
        origin: 'capture',
        courses: ['OS'],
      },
    );
    s.decks.push({
      id: 'coach-deck',
      title: '为你定制',
      systemKind: 'coach',
      course: 'OS',
      cards: [
        {
          id: 'c1',
          kind: 'flashcard',
          topic: 'Paging',
          prompt: 'What is TLB?',
          answer: 'Translation lookaside buffer',
          citations: [{ sourceId: 'src-note', quote: 'translation lookaside buffer' }],
        },
      ],
    });
  });

  const zh1 = await service.call('snapshot', { uiLanguage: 'zh' });
  assert.equal(Object.isFrozen(zh1), false, 'top-level snapshot envelope must stay extensible for host enrichment');
  zh1.model = { ready: false };
  zh1.modelReady = false;
  assert.equal(zh1.model.ready, false);

  assert.equal(Object.isFrozen(zh1.sources), true, 'cached sources array must be frozen');
  assert.equal(Object.isFrozen(zh1.sources[0]), true, 'cached source items must be frozen');
  assert.equal(Object.isFrozen(zh1.materialCoverage), true, 'cached materialCoverage must be frozen');
  assert.equal(Object.isFrozen(zh1.materialMastery), true, 'cached materialMastery must be frozen');
  assert.equal(Object.isFrozen(zh1.courses), true, 'cached courses must be frozen');
  assert.throws(() => zh1.sources.push({ id: 'bad' }), TypeError);
  assert.throws(() => { zh1.sources[0].title = 'mutated'; }, TypeError);
  assert.throws(() => { zh1.materialMastery.hacked = true; }, TypeError);

  const en = await service.call('snapshot', { since: 'stale', uiLanguage: 'en' });
  assert.equal(en.sources.find((item) => item.id === 'src-json')?.title, 'JSON import: 期中复习');
  assert.equal(en.sources.find((item) => item.id === 'src-note')?.title, 'Supplementary notes · 第一章');
  assert.equal(en.decks.find((item) => item.id === 'coach-deck')?.title, 'Personalised');

  const zh2 = await service.call('snapshot', { since: 'stale', uiLanguage: 'zh' });
  assert.equal(zh2.sources.find((item) => item.id === 'src-json')?.title, 'JSON 导入：期中复习');
  assert.equal(zh2.sources.find((item) => item.id === 'src-note')?.title, '补充笔记 · 第一章');
  assert.equal(zh2.decks.find((item) => item.id === 'coach-deck')?.title, '为你定制');
  assert.deepEqual(zh2.materialMastery, zh1.materialMastery);
  assert.deepEqual(zh2.materialCoverage, zh1.materialCoverage);

  t.mock.timers.tick(60_000);
  const partial = await service.call('snapshot', { since: zh1.fingerprint, partial: true, uiLanguage: 'zh' });
  assert.equal(partial.partial, true);
  assert.notEqual(partial.fingerprint, zh1.fingerprint);
});

test('groupSourcesByDocument reuses cached textPrint for shallow-cloned single-text sources without re-hashing', () => {
  const singleTextSources = [
    {
      id: 'txt-1',
      title: 'Pasted Notes',
      text: 'SINGLE-ALPHA-MARK '.repeat(40),
      createdAt: '2026-10-01T00:00:00.000Z',
    },
    {
      id: 'txt-2',
      title: 'Audio Transcript',
      text: 'SINGLE-BETA-MARK '.repeat(40),
      createdAt: '2026-10-01T00:00:00.000Z',
      audio: { importedAt: '2026-10-01T00:00:00.000Z', durationSec: 120 },
    },
    {
      id: 'txt-3',
      title: 'Converted Doc With Cloned Metadata',
      text: 'SINGLE-GAMMA-MARK '.repeat(40),
      document: { materialId: 'doc-gamma', format: 'md', filename: 'gamma.md' },
    },
  ];

  const first = groupSourcesByDocument(singleTextSources);
  assert.equal(first.length, 3);
  for (let i = 0; i < singleTextSources.length; i += 1) {
    assert.equal(first[i].textPrint, inputFingerprint([singleTextSources[i].text]));
  }

  // Simulate sourcesWithCourses / stampSegmentations shallow clones (new source and document objects, same text strings).
  const cloned = singleTextSources.map((src) => ({
    ...src,
    courses: ['Systems'],
    usedBy: [{ id: 'd1', title: 'Deck 1', kind: 'deck' }],
    ...(src.document ? { document: { ...src.document } } : {}),
  }));

  const reused = readsOf('SINGLE-', () => groupSourcesByDocument(cloned));
  assert.equal(reused.count, 0, `expected 0 text reads for shallow-cloned single-text sources, got ${reused.count}`);
  assert.deepEqual(
    reused.result.map((item) => item.textPrint),
    first.map((item) => item.textPrint),
  );

  // Editing one source's text recomputes only that source's fingerprint.
  const modified = cloned.map((src) => (src.id === 'txt-2' ? { ...src, text: `${src.text} revised` } : src));
  const afterEdit = readsOf('SINGLE-ALPHA-MARK', () => groupSourcesByDocument(modified));
  assert.equal(afterEdit.count, 0, 'untouched single-text source must still hit cache');
  assert.equal(afterEdit.result[0].textPrint, first[0].textPrint);
  assert.notEqual(afterEdit.result[1].textPrint, first[1].textPrint);
  assert.equal(afterEdit.result[1].textPrint, inputFingerprint([modified[1].text]));

  // Bounded cache keeps working accurately beyond cache capacity.
  for (let i = 0; i < 5000; i += 1) {
    groupSourcesByDocument([{ id: `evict-${i}`, title: `E${i}`, text: `bounded-cache-item-${i}` }]);
  }
  const postEviction = groupSourcesByDocument([{ id: 'check-evict', title: 'Check', text: 'bounded-cache-item-0' }]);
  assert.equal(postEviction[0].textPrint, inputFingerprint(['bounded-cache-item-0']));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHostHandler, servicesForHost } from '../lib/host.js';
import { PAGES } from '../ui/pages.js';
import { loadUi } from './helpers/ui-module.mjs';

const { PAGE_VIEWS } = await loadUi("export { PAGE_VIEWS } from './ui/app/page-views.jsx';");

/* 备考补习 is on unless the learner turned it off in Settings, and the host's switch (runtime.pilot.examBlueprint) forces it on. The host puts the answer on the snapshot as `features`,
   and the page registry, the sidebar and the page renderer read it from there: one source for "is the page there". */

async function createHost(t, { pilot, complete = async () => '{}', route } = {}) {
  const cwd = await mkdtemp(join(tmpdir(), 'study-exam-prep-'));
  const cleanups = [];
  t.after(async () => {
    for (const stop of cleanups) await stop();
    await rm(cwd, { recursive: true, force: true });
  });
  const jobs = new Map();
  let seq = 0;
  const nativeJobs = {
    start({ owner, run }) {
      const id = `job-${++seq}`;
      const record = { id, owner, status: 'running', cancel: null };
      jobs.set(id, record);
      const { done, cancel } = run({ append() {} });
      record.cancel = cancel;
      Promise.resolve(done).then(
        () => { if (record.status === 'running') record.status = 'completed'; },
        () => { if (record.status === 'running') record.status = 'failed'; },
      );
      return id;
    },
    get: (id, owner) => {
      const record = jobs.get(id);
      return record && record.owner === owner ? { id: record.id, owner: record.owner, status: record.status } : undefined;
    },
    kill: (id, owner, reason) => {
      const record = jobs.get(id);
      if (!record || record.owner !== owner) return;
      record.status = 'killed';
      record.cancel?.(reason);
    },
    readAt: () => ({ chunks: [], text: '', cursor: 0 }),
  };
  const agents = new Map([['s', { id: 's' }]]);
  const services = new Map([['agents', agents], ['jobs', nativeJobs]]);
  const session = { header: { cwd }, requestHeader: () => ({ config: route }) };
  const ctx = {
    sessions: { get: () => session },
    get: key => services.get(key),
    effect: fn => cleanups.push(fn()),
  };
  if (pilot) servicesForHost(ctx, undefined, pilot);
  const handler = createHostHandler(ctx, {}, () => complete);
  const call = async (action, args = {}) => {
    const response = await handler('call', { sessionId: 's', action, args });
    assert.equal(response.ok, true, `${action}: ${response.error?.message}`);
    return response.value;
  };
  return { call };
}

async function snapshot(t, pilot, learner) {
  const host = await createHost(t, { pilot });
  if (learner) await host.call('settings.examPrep.set', { patch: learner });
  return host.call('snapshot');
}

test('the snapshot says the page is on by default, off when the learner turned it off, and on again when the host forces it', async t => {
  const off = { enabled: false };
  assert.deepEqual((await snapshot(t)).features, { examBlueprint: true, examBlueprintByHost: false });
  assert.deepEqual((await snapshot(t, undefined, off)).features, { examBlueprint: false, examBlueprintByHost: false });
  assert.deepEqual((await snapshot(t, { examBlueprint: false }, off)).features, { examBlueprint: false, examBlueprintByHost: false });
  assert.deepEqual((await snapshot(t, { examBlueprint: true }, off)).features, { examBlueprint: true, examBlueprintByHost: true }, 'the host switch forces it on');
  assert.deepEqual((await snapshot(t, { examBlueprint: 'true' }, off)).features, { examBlueprint: false, examBlueprintByHost: false }, 'only a literal true');
  assert.deepEqual((await snapshot(t, { audioSingle: true }, off)).features, { examBlueprint: false, examBlueprintByHost: false }, 'another switch does not turn it on');
});

test('the snapshot carries the lists as summaries, never as sources, and the page has its renderer', async t => {
  let lectureId = '';
  const host = await createHost(t, {
    route: { provider: 'fixture', model: 'fixture' },
    complete: async () => JSON.stringify({
      evidence: [],
      extra: [{ title: 'TCP 三次握手', evidence: [{ slideId: lectureId, quote: 'TCP 三次握手建立可靠连接' }] }],
    }),
  });
  const lecture = await host.call('source.add', {
    title: '传输层讲义',
    course: '网络',
    text: '要点：TCP 三次握手建立可靠连接，滑动窗口用于流量控制。',
  });
  lectureId = lecture.id;
  const started = await host.call('generation.blueprint.build', {
    title: '网络 · 传输层 考点清单',
    course: '网络',
    scope: { label: '传输层' },
    language: 'zh',
    inputs: [{ role: 'lecture', sourceIds: [lectureId], title: '传输层讲义' }],
  });
  const finished = await host.call('job.wait', { jobId: started.jobId, timeoutSeconds: 10 });
  assert.equal(finished.status, 'complete', finished.stage);

  const value = await host.call('snapshot');
  assert.equal(value.examPointLists.length, 1);
  const [summary] = value.examPointLists;
  assert.equal(typeof summary.id, 'string');
  assert.ok(summary.id.length > 0 && summary.id !== lectureId);
  assert.equal(summary.title, '网络 · 传输层 考点清单');
  assert.deepEqual(summary.courses, ['网络']);
  assert.equal(summary.scope, '传输层');
  assert.equal(summary.points, 1);
  assert.equal(summary.archived, false);
  assert.equal(summary.stale, false);
  assert.ok(summary.chars > 0);
  assert.equal('text' in summary, false);
  assert.equal('blueprint' in summary, false);

  assert.ok(value.sources.some(source => source.id === lectureId), 'ordinary material stays in snapshot.sources');
  assert.equal(value.sources.some(source => source.id === summary.id), false, 'exam point list is never exposed as a material source');
  assert.deepEqual(value.sources.map(source => source.id), [lectureId]);

  assert.equal(PAGES.examprep.flag, 'examBlueprint');
  assert.equal(typeof PAGE_VIEWS.examprep, 'function');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { StudyService } from '../lib/service.js';
import { createJobNotifier } from '../lib/runtime/job-notice.js';
import { localizeAppMessage, localizeAppResponse } from '../lib/application-messages.js';
import { describeFailure } from '../lib/gemini.js';
import { modelServices } from '../lib/runtime/models.js';
import { storeDocuments, taskTracker } from '../lib/audio-job.js';
import { buildDocuments } from '../lib/transcript.js';
import { defaultTitle } from '../lib/live-save.js';
import { applyReview, itemKey } from '../lib/audio-review.js';

async function library(t, options = {}) {
  const root = await mkdtemp(join(tmpdir(), 'study-backend-english-'));
  const service = new StudyService(root, options);
  t.after(async () => { service.dispose(); await rm(root, { recursive: true, force: true }); });
  return service;
}

test('request language localizes audio validation without leaking into concurrent Chinese requests', async t => {
  const service = await library(t);
  const failures = await Promise.allSettled([
    service.call('audio.import', { path: 'relative.mp3', uiLanguage: 'en' }),
    service.call('audio.import', { path: 'relative.mp3', uiLanguage: 'zh' }),
    service.call('audio.import', { path: 'relative.mp3' }),
  ]);
  assert.equal(failures[0].reason.message, 'Audio file paths must be absolute');
  assert.equal(failures[1].reason.message, '音频文件路径必须是绝对路径');
  assert.equal(failures[2].reason.message, failures[1].reason.message);
  await assert.rejects(service.runtime.invoke('audio.v1', 'audio.import', { path: 'relative.mp3' }, { language: 'en' }), /Audio file paths must be absolute/);
});

test('snapshots and job.wait translate owned progress while preserving saved source, names and provider evidence', async t => {
  const service = await library(t);
  await service.store.update(state => {
    state.sources.push({ id: 'source', title: '读取音频', text: '排队中：这是用户保存的原文。' });
  });
  const job = { id: 'audio-job', root: service.store.root, type: 'audio-import', status: 'failed', filename: '排队中.mp3',
    stage: '上次导入已中断；已完成的部分已保存，点「接着做」继续',
    warnings: ['信箱通知未能保存，请在音频转录页查看任务结果。', 'Provider says: 服务暂不可用'],
    members: [{ filename: '读取音频.mp3', stage: '校对 1/3', error: 'Provider says: 服务暂不可用' }], startedAt: new Date().toISOString() };
  service.runtime.work.jobs.set(job.id, job);
  const en = await service.call('snapshot', { uiLanguage: 'en' });
  assert.equal(en.jobs[0].stage, 'The previous import was interrupted. Completed work is saved; select Continue (nothing is paid for twice)');
  assert.equal(en.jobs[0].members[0].stage, 'Proofreading 1/3');
  assert.equal(en.jobs[0].members[0].filename, '读取音频.mp3');
  assert.equal(en.sources[0].title, '读取音频');
  assert.equal(en.jobs[0].warnings[1], 'Provider says: 服务暂不可用');
  assert.equal(en.jobs[0].warnings[0], 'The inbox notification could not be saved. View the task result in Audio transcription.');
  assert.equal((await service.store.read()).sources[0].text, '排队中：这是用户保存的原文。');
  assert.equal(job.stage, '上次导入已中断；已完成的部分已保存，点「接着做」继续');
  const waited = await service.call('job.wait', { jobId: job.id, uiLanguage: 'en' });
  assert.equal(waited.stage, en.jobs[0].stage);
  const zh = await service.call('snapshot', { uiLanguage: 'zh' });
  assert.equal(zh.jobs[0].stage, job.stage);
  assert.notEqual(en.fingerprint, zh.fingerprint);
});

test('English views localize generated title labels while preserving user titles and saved source text', async t => {
  const service = await library(t);
  const saved = {
    sources: [
      { id: 'json', title: 'JSON 导入：用户题目', provenance: 'json-card-self-reference', text: 'JSON 原文' },
      { id: 'live', title: '用户课堂 · 片段 00:05–00:12', text: '课堂原文', live: { sessionId: 'recording', segmentIds: [1, 2] } },
      { id: 'user', title: 'JSON 导入：我的标题 · 片段 00:05–00:12', text: '用户原文' },
    ],
    decks: [
      { id: 'coach', title: '为你定制', systemKind: 'coach', cards: [] },
      { id: 'user-deck', title: '为你定制', cards: [] },
    ],
  };
  await service.store.update(state => { state.sources = structuredClone(saved.sources); state.decks = structuredClone(saved.decks); });
  const en = await service.call('snapshot', { uiLanguage: 'en' });
  assert.deepEqual(en.sources.map(source => source.title), ['JSON import: 用户题目', '用户课堂 · Excerpt 00:05–00:12', saved.sources[2].title]);
  assert.deepEqual(en.decks.map(deck => deck.title), ['Personalised', '为你定制']);
  assert.equal((await service.call('source.get', { id: 'json', uiLanguage: 'en' })).title, en.sources[0].title);
  assert.equal((await service.call('source.get', { id: 'live', uiLanguage: 'en' })).title, en.sources[1].title);
  assert.equal((await service.call('deck.get', { id: 'coach', uiLanguage: 'en' })).title, 'Personalised');
  assert.deepEqual((await service.call('source.list', { uiLanguage: 'en' })).sources.map(source => source.title), en.sources.map(source => source.title));
  const zh = await service.call('snapshot', { uiLanguage: 'zh' });
  assert.deepEqual(zh.sources.map(source => source.title), saved.sources.map(source => source.title));
  const retained = await service.store.read();
  assert.deepEqual(retained.sources.map(source => [source.title, source.text]), saved.sources.map(source => [source.title, source.text]));
  assert.deepEqual(retained.decks.map(deck => deck.title), saved.decks.map(deck => deck.title));
});

test('English background job notifications retain user titles and describe retained work in English', () => {
  const notices = [];
  createJobNotifier(value => notices.push(value))({ language: 'en', id: 'j', type: 'audio-import', filename: '我的录音.mp3',
    status: 'complete', stage: '已存为 2 份资料，校对修正 3 处', sourceIds: ['s1', 's2'] });
  assert.match(notices[0].summary, /Audio.*我的录音.mp3.*transcript/);
  assert.match(notices[0].text, /Sources/);
  assert.doesNotMatch(notices[0].text.replaceAll('我的录音.mp3', ''), /[\u3400-\u9fff]/);
});

test('background notifications preserve bilingual results across job types and terminal statuses', () => {
  const base = { id: 'job-id', deckTitle: '读取音频', targetTitle: '读取音频', filename: '读取音频.mp3',
    mergeTargetId: 'deck-id', draftId: 'draft-id', stage: '排队中', sourceIds: ['source-id'],
    savedCount: 2, count: 3, requestedTotal: 3, publication: { added: 2, total: 10, remainingDraftId: 'remaining-id' } };
  const cases = [
    { type: 'audio-import', en: ['Audio "读取音频.mp3" saved as a bilingual transcript', 'Audio "读取音频.mp3" import incomplete', 'Audio "读取音频.mp3" import cancelled'],
      zh: ['音频「读取音频.mp3」已转写成中英对照逐字稿', '音频「读取音频.mp3」导入未完成', '音频「读取音频.mp3」导入已取消'],
      enDetail: 'Sources (source-id)', zhDetail: '资料 source-id' },
    { type: 'supplement', en: ['"读取音频" 2 questions added · 10 total', '"读取音频" supplement incomplete', '"读取音频" supplement incomplete'],
      zh: ['「读取音频」补入 2 题 · 共 10 题', '「读取音频」补题未完成', '「读取音频」补题未完成'],
      enDetail: 'remaining-id', zhDetail: 'remaining-id' },
    { type: 'draft-publish', en: ['"读取音频" publication checks complete', '"读取音频" publication incomplete', '"读取音频" publication incomplete'],
      zh: ['「读取音频」发布检查完成', '「读取音频」发布未完成', '「读取音频」发布未完成'],
      enDetail: 'publication task job-id', zhDetail: '发布任务 job-id' },
    { type: 'draft-repair', en: ['"读取音频" background repair approved · 2/3 questions', '"读取音频" background repair partially approved · 2/3 questions', '"读取音频" background repair cancelled · 2/3 questions'],
      zh: ['「读取音频」后台修题全部通过 · 2/3 题', '「读取音频」后台修题部分通过 · 2/3 题', '「读取音频」后台修题已取消 · 2/3 题'],
      enDetail: 'draft draft-id', zhDetail: '草稿 draft-id' },
    { type: 'generate', en: ['"读取音频" generation complete · 2 draft questions awaiting publication', '"读取音频" generation incomplete', '"读取音频" generation cancelled'],
      zh: ['「读取音频」生成完成 · 2 题草稿待发布', '「读取音频」生成未完成：排队中', '「读取音频」生成已取消：排队中'],
      enDetail: 'Draft draft-id', zhDetail: '草稿 draft-id' },
  ];
  for (const sample of cases) {
    for (const language of ['en', 'zh']) {
      for (const [index, status] of ['complete', 'failed', 'cancelled'].entries()) {
        const job = { ...base, type: sample.type, language, status };
        const original = structuredClone(job);
        const notices = [];
        createJobNotifier(notice => notices.push(notice))(job);
        assert.equal(notices.length, 1);
        assert.equal(notices[0].summary, sample[language][index]);
        assert.ok(notices[0].text.includes('job-id'));
        assert.ok(notices[0].text.includes(language === 'en' ? 'Queued' : '排队中'));
        if (sample.type !== 'audio-import' || status === 'complete') {
          assert.ok(notices[0].text.includes(language === 'en' ? sample.enDetail : sample.zhDetail));
        }
        if (language === 'en') assert.doesNotMatch(notices[0].text.replaceAll('读取音频', ''), /[\u3400-\u9fff]/);
        assert.deepEqual(job, original);
        assert.doesNotThrow(() => createJobNotifier(() => { throw new Error('Session ended'); })(job));
      }
    }
  }
});

test('completed supplements without publication receipts report no confirmed addition in both languages', () => {
  for (const language of ['en', 'zh']) {
    const notices = [];
    assert.doesNotThrow(() => createJobNotifier(notice => notices.push(notice))({
      language, id: 'job-id', type: 'supplement', status: 'complete', stage: '排队中',
      mergeTargetId: 'deck-id', targetTitle: '读取音频', savedCount: 0, requestedTotal: 3,
    }));
    assert.equal(notices.length, 1);
    assert.equal(notices[0].summary, language === 'en' ? '"读取音频" supplement incomplete' : '「读取音频」补题未完成');
    assert.ok(notices[0].text.includes(language === 'en' ? 'No addition is confirmed; do not report success.' : '未确认有题目并入，请勿报告成功。'));
    assert.ok(notices[0].text.includes('0/3'));
  }
});

test('snapshots and job.wait localize repair execution steps without changing learner requirements or sources', async t => {
  const service = await library(t);
  const source = { id: 'source', title: '读取音频', text: '排队中：这是用户保存的原文。' };
  await service.store.update(state => { state.sources.push(source); });
  const job = { id: 'repair-job', root: service.store.root, type: 'draft-repair', status: 'failed',
    stage: '修复第 1/2 题 · 第 2 次',
    steps: [{ stage: '修复第 1/2 题 · 第 2 次', note: '此阶段使用一次性子代理，缺少：活跃父代理。补充要求用于后续阶段。' },
      { stage: '独立复审 读取音频：card-id' }],
    messages: [{ text: '排队中' }, { text: '独立复审 读取音频：card-id' }], startedAt: new Date().toISOString() };
  const original = structuredClone(job);
  service.runtime.work.jobs.set(job.id, job);
  const en = await service.call('snapshot', { uiLanguage: 'en' });
  const waited = await service.call('job.wait', { jobId: job.id, uiLanguage: 'en' });
  for (const projected of [en.jobs[0], waited]) {
    assert.equal(projected.stage, 'Repairing question 1/2 · Attempt 2');
    assert.equal(projected.steps[0].stage, 'Repairing question 1/2 · Attempt 2');
    assert.equal(projected.steps[0].note, 'This stage uses a one-off child agent; missing: Active parent agent. Additional requirements apply to later stages.');
    assert.equal(projected.steps[1].stage, 'Independent review 读取音频：card-id');
    assert.deepEqual(projected.messages, original.messages);
  }
  assert.equal(en.sources[0].title, source.title);
  // The snapshot reports the length and the first characters; the text is read with source.get.
  assert.equal(en.sources[0].chars, source.text.length);
  assert.equal(en.sources[0].excerpt, source.text.slice(0, 160));
  assert.equal(Object.hasOwn(en.sources[0], 'text'), false);
  assert.equal((await service.call('source.get', { id: source.id })).text, source.text);
  assert.deepEqual((await service.store.read()).sources[0], source);
  // Reading a job notes its status in the job's log (that is what the log is for); nothing else about it moves.
  const { events, ...unchanged } = job;
  assert.deepEqual(unchanged, original);
  assert.equal(events.length, 1);
  assert.deepEqual((await service.call('snapshot', { uiLanguage: 'zh' })).jobs[0].steps, original.steps);
  assert.equal(en.jobs[0].contract.events[0].text, 'Repairing question 1/2 · Attempt 2', 'the log is localized like the stage it was taken from');
  assert.equal(en.jobs[0].contract.stage.text, 'Repairing question 1/2 · Attempt 2');
  assert.equal(en.jobs[0].contract.error.message, 'Repairing question 1/2 · Attempt 2', 'a failed job reads its reason in English too');
});

test('provider failure wrappers, limits and nested workflow metadata are English while provider evidence and saved prose survive', () => {
  const evidence = '供应商原始错误: INVALID_KEY';
  const message = describeFailure(403, { error: { message: evidence } }, 'free');
  assert.equal(localizeAppMessage(message), `Free API key rejected (403): ${evidence}`);
  assert.equal(localizeAppMessage('免费额度今日用完，其余请求改用付费密钥'), 'Free daily quota exhausted; remaining requests use the paid API key');
  const session = { topic: '排队中', records: { lesson: { content: '读取音频', teaching: { status: 'failed', message: '讲解生成超时，请稍后重试' } } },
    skeletonJob: { message: '骨架生成超时，可以稍后重试' } };
  const response = localizeAppResponse({ session }, 'workflow.session.get', 'en');
  assert.equal(response.session.records.lesson.teaching.message, 'Explanation generation timed out; retry later');
  assert.equal(response.session.records.lesson.content, '读取音频');
  assert.equal(response.session.topic, '排队中');
  assert.equal(session.records.lesson.teaching.message, '讲解生成超时，请稍后重试');
});

test('batch warning lookup preserves filename prefixes, duplicates and unknown evidence', () => {
  const job = { members: [{ filename: 'a' }, { filename: 'a：b.mp3' }, { filename: 'a：b.mp3' }],
    warnings: ['a：b.mp3：排队中', 'a：排队中', 'a：b.mp3：Provider says: 服务暂不可用', 'unmatched：供应商原文'] };
  assert.deepEqual(localizeAppResponse(job, 'job.wait', 'en').warnings,
    ['a：b.mp3: Queued', 'a: Queued', 'a：b.mp3: Provider says: 服务暂不可用', 'unmatched：供应商原文']);
  const simple = { members: [{ filename: 'a.mp3' }, { filename: 'a.mp3' }], warnings: ['a.mp3：排队中', 'a.mp3'] };
  assert.deepEqual(localizeAppResponse(simple, 'job.wait', 'en').warnings, ['a.mp3: Queued', 'a.mp3']);
});

test('language metadata does not violate strict selection response contracts', async t => {
  const service = await library(t);
  await assert.rejects(service.call('generation.selection.get', { operationId: 'missing', uiLanguage: 'en' }), error => {
    assert.doesNotMatch(error.message, /uiLanguage.*not supported/);
    return true;
  });
});

test('English model requests and child-agent progress labels use request language before display', async () => {
  let request;
  const model = modelServices({ language: 'en', complete: async (_system, _prompt, options) => { request = options; return 'ok'; } });
  const job = { language: 'en' };
  await taskTracker(job)({ stage: '校对 1/3' }, task => model.complete('Tutor', '{}', { stage: task.stage, jobId: 'opaque-id' }));
  assert.equal(job.tasks[0].stage, 'Proofreading 1/3');
  assert.equal(request.stage, 'Proofreading 1/3');
  assert.equal(request.jobId, 'opaque-id');
  let lightSystem;
  await modelServices({ language: 'en', light: async system => { lightSystem = system; return 'ok'; } }).light('Chinese tutor', '{}');
  assert.match(lightSystem, /Application language preference: English/);
});

test('new English transcript scaffolding and default class titles are English while bilingual content remains reviewable', async () => {
  const part = { titleZh: '分区', titleEn: 'Partitions', english: ['split the table into a patient'], chinese: ['拆分为病人'] };
  const documents = buildDocuments({ filename: '我的录音.mp3', titleEn: 'Partitions', parts: [part], language: 'en' });
  assert.match(documents[0], /\[English original\]/);
  assert.doesNotMatch(documents[0], /全量中英对照逐字稿|英文原句|中文对照/);
  const suggestion = { wrong: 'patient', right: 'partition', context: 'split the table into a patient', skipped: 'low-confidence' };
  const reviewed = applyReview({ texts: documents, corrections: { applied: [], skipped: [suggestion] },
    decisions: new Map([[itemKey(suggestion), { verdict: 'apply', right: 'partition', translation: { wrong: '病人', right: '分区' }, reason: 'Database term' }]]) });
  assert.equal(reviewed.applied, 1);
  assert.match(reviewed.texts[0], /into a partition/);
  assert.match(reviewed.texts[0], /拆分为分区/);
  let saved;
  await storeDocuments({ store: { publishSources: async records => { saved = records; } }, ids: ['s'], documents,
    title: '我的录音', meta: {}, corrections: { applied: [], skipped: [] }, language: 'en' });
  assert.equal(saved[0].title, '我的录音 · Bilingual transcript');
  assert.equal(saved[0].text, documents[0]);
  assert.match(defaultTitle(new Date('2026-01-01T12:00:00'), 'en'), /^Live class recording /);
  assert.match(defaultTitle(new Date('2026-01-01T12:00:00')), /^课堂实录 /);
});

test('English application dictionary has zero CJK leaks and localizes coachStatus, inbox, capture titles, /study-spar, notes, and AI prompts', async t => {
  const { default: APP_MESSAGES_EN } = await import('../lib/application-messages-en.js');
  const { localizeAppMessage, localizeAppResponse } = await import('../lib/application-messages.js');
  const { parseSparInput, formatCapture } = await import('../lib/capture.js');
  const { suggestFollowups } = await import('../lib/followup.js');
  const { writeNudge } = await import('../lib/coach.js');

  const cjk = /[\u3400-\u9fff]/;
  for (const [key, value] of Object.entries(APP_MESSAGES_EN)) {
    assert.doesNotMatch(value, cjk, `APP_MESSAGES_EN[${JSON.stringify(key)}] leaked CJK: ${value}`);
  }

  assert.equal(localizeAppMessage('请填写要请教的具体问题，或勾选至少一个帮助方向', 'en'), 'Enter a specific question or select at least one help topic');
  assert.doesNotMatch(localizeAppMessage('陪学点格式不完整', 'en'), cjk);
  assert.equal(localizeAppMessage('未归位 / Not placed', 'en'), 'Not placed');

  const snap = localizeAppResponse({
    sources: [{ id: 's1', origin: 'capture', title: '补充笔记 · RabbitMQ' }],
    inbox: {
      unread: 2,
      items: [
        { kind: 'variant', label: '定制题', detail: '备好定制题：What is RabbitMQ?' },
        { kind: 'rewrite', label: '按反馈改题', detail: '核对后未改动：答案无误', detailFull: '核对后未改动：答案无误' },
      ],
    },
    coach: {
      tasks: [{ id: 't1', label: '准备 2 道定制题', status: 'done', message: '备好 2 道定制题' }],
      failedCards: [{ cardId: 'c1', message: '这道题没有写出通过校验的变式，已跳过' }],
    },
  }, 'snapshot', 'en');
  assert.equal(snap.sources[0].title, 'Supplementary notes · RabbitMQ');
  assert.equal(snap.inbox.items[0].label, 'Custom question');
  assert.equal(snap.inbox.items[0].detail, 'Personalised question ready: What is RabbitMQ?');
  assert.equal(snap.inbox.items[1].label, 'Revised from feedback');
  assert.match(snap.inbox.items[1].detail, /^Checked — no change needed:/);
  assert.equal(snap.coach.tasks[0].label, 'Prepare 2 custom questions');
  assert.equal(snap.coach.tasks[0].message, 'Prepared 2 custom questions');
  assert.equal(snap.coach.failedCards[0].message, 'No variant passed validation for this question; skipped');
  const snapCheck = structuredClone(snap);
  snapCheck.inbox.items[1].detail = snapCheck.inbox.items[1].detail.replace('答案无误', 'Verified');
  snapCheck.inbox.items[1].detailFull = snapCheck.inbox.items[1].detailFull.replace('答案无误', 'Verified');
  assert.doesNotMatch(JSON.stringify(snapCheck), cjk);

  const parsed = parseSparInput('prerequisite: What is RabbitMQ routing as MCQ');
  assert.deepEqual(parsed, { kind: 'quiz', prerequisite: true, question: 'What is RabbitMQ routing' });
  const receipt = formatCapture({
    deckTitle: 'Distributed Systems',
    topic: 'RabbitMQ',
    kind: 'quiz',
    prompt: 'What is RabbitMQ routing?',
    answer: 'Key match',
    grounded: false,
    prerequisiteFor: { prompt: 'Explain AMQP exchanges' },
  }, 'en');
  assert.doesNotMatch(receipt, cjk);
  assert.match(receipt, /Added to Distributed Systems › RabbitMQ \(multiple-choice\)/);
  assert.match(receipt, /Linked as a prerequisite of “Explain AMQP exchanges”/);

  const service = await library(t);
  await service.store.update(state => {
    state.decks.push({ id: 'd1', title: 'Patterns', cards: [{ id: 'c1', kind: 'flashcard', topic: 'Memento', prompt: 'What is Memento?', answer: 'Snapshot.' }] });
  });
  const created = await service.call('note.create', { title: 'My English note', cards: [{ deckId: 'd1', cardId: 'c1' }], uiLanguage: 'en' });
  assert.match(created.markdown, /## Core concepts/);
  assert.doesNotMatch(created.markdown, cjk);

  let followupPrompt = '';
  await suggestFollowups(async (sys, usr) => {
    followupPrompt = sys + '\n' + usr;
    return JSON.stringify({ questions: ['Why opaque?', 'Who restores?', 'When use Bridge?'] });
  }, { kind: 'quiz', topic: 'Memento', prompt: 'Who owns state?', answer: 'Originator', explanation: 'Encapsulation.' }, { language: 'en' });
  assert.doesNotMatch(followupPrompt, cjk);

  let coachPrompt = '';
  await writeNudge(async (sys, usr) => {
    coachPrompt = sys + '\n' + usr;
    return JSON.stringify({ point: 'Role boundary', explain: 'Caretaker stores; Originator restores.', check: { q: 'Who reads state?', options: ['Originator', 'Caretaker'], answer: 0, why: 'Encapsulation.' } });
  }, {
    card: { kind: 'quiz', topic: 'Memento', prompt: 'Who restores state?', answer: 'Originator', explanation: 'Only Originator reads Memento.' },
    answer: { text: 'Caretaker', expected: 'Originator' },
    learner: { goal: 'exam' },
    language: 'en',
  });
  assert.doesNotMatch(coachPrompt, cjk);
});

/* A notice saved in a job file before the settings were regrouped still names the old place; it reads in English with the place the list shows now. */
test('a notice saved with an old settings name is still translated, with the name the settings list shows now', () => {
  const MATERIALS = 'Settings › Material parsing and retrieval', cjk = /[㐀-鿿]/;
  const cases = [
    ['本地转写引擎还没有装好：请先在课堂实录或「设置 › 音频转写」里点「安装本地转写引擎」。', `${MATERIALS} › Audio transcription`],
    ['MinerU 令牌无效：请到「设置 › PDF 转换（MinerU）」检查接口地址并重新粘贴有效的密钥。', `${MATERIALS} › PDF conversion (MinerU)`],
    ['本机 MinerU 服务没能启动。点「接着做」再试一次；还是不行就到「设置 › PDF 转换」点「重新启动服务」。（port 5000 is busy）', `${MATERIALS} › PDF conversion`],
    ['Google 超过 5 分钟没有回应（等待时间已按这一段的长度和大小放宽，并自动重试过一次）。可以在「设置 › 音频转写 › 高级 › 专家选项」里把「每次请求最长」调小后重试；已经转写好的段落有缓存，不会重复转写', `${MATERIALS} › Audio transcription › Advanced`],
    ['Jev 密钥无效或已被撤销：请到「设置 › 实验性 · Jev 判断服务」重新填写一个有效的密钥。', 'Settings › Usage and experiments › Experimental · Jev decision service'],
    ['当前没有可用的生成模型；请在设置里把校对与翻译改为 Gemini', `${MATERIALS} › Audio transcription › Advanced`],
  ];
  for (const [saved, place] of cases) {
    const english = localizeAppMessage(saved, 'en');
    assert.doesNotMatch(english, cjk, saved);
    assert.ok(english.includes(place), `${place} in: ${english}`);
  }
});

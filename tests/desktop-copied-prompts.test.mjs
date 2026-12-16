/* What the desktop edition puts on the clipboard for an outside AI. It has no DSH, no main chat and no workspace, so the copied text must not name any of
   them. The guard walks the registry of hand-offs (a new id is covered the day it is added) and sends each branch the way the app does: useHandOff().send
   marks the input for a host with no chat, askInChat adds the learner fence, deliverToChat adds the CLI note and writes the clipboard. The prompts that do
   not go through send are listed one by one below. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StudyService } from '../lib/service.js';
import { buildVoicePack } from '../lib/contexts/study/voice-handoff.js';
import { loadUi } from './helpers/ui-module.mjs';
import { loadInteractiveUi } from './helpers/react-harness.mjs';
import { handOffBranches } from './helpers/hand-off-branches.mjs';

const execFileAsync = promisify(execFile);
const STUDY_CLI = fileURLToPath(new URL('../scripts/study-cli.mjs', import.meta.url));

const m = await loadUi(`
  export { HAND_OFFS, handOffText } from './ui/agent-prompts/index.js';
  export { useHandOff, deliverToChat } from './ui/hand-off/use-hand-off.js';
  export { withLearnerFence, cliOpeningMessage, messageParts } from './ui/agent-prompts/message.js';
  export { TOOL_REPAIRS } from './ui/agent-prompts/setup-repairs.js';
  export { IMPORT_PURPOSES } from './ui/agent-prompts/import.js';
  export { INGEST_KINDS, INGEST_MISTAKES } from './ui/agent-prompts/ingest.js';
  export { GUIDED_EXAMPLES } from './ui/guided-study/examples.js';
  export { buildAskTutorPrompt } from './ui/agent-prompts/guided-study.js';
  export { importPrompt } from './ui/json-prompts.js';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { setUiLanguage } from './ui/i18n.js';
`);

const BRANCHES = handOffBranches({ toolRepairs: m.TOOL_REPAIRS, importPurposes: m.IMPORT_PURPOSES, guidedExamples: m.GUIDED_EXAMPLES.map(item => item.id),
  ingestKinds: m.INGEST_KINDS.map(item => item.id), ingestMistakes: m.INGEST_MISTAKES.map(item => item.id) });

// DSH on its own: the letters also sit inside "spreadsheet"
const FORBIDDEN = /主会话|工作区|(?<![a-z])DSH(?![a-z])|main[ -]chat|workspace/gi;
/* DSH's own tools that the CLI note says nothing about (it speaks for study_workspace only): an outside AI has no tool of these names. */
const DSH_TOOLS = /study_materials|study_audio|ask_user_question|(?<!archify )\bskills?\b|study-coach-team|\bpanel\.open\b|\bstudy\.branch\.open\b|\bingest(?:\.stop)?\b|\bgeneration\.companion\.build\b/g;
/* The only places the forbidden letters may stand in a desktop prompt, each a real name an outside AI needs: */
const ALLOWED = Object.freeze([
  // the tool's name: the CLI note says what to do where there is no `study_workspace` tool, and the other lines name the actions through it
  ['study_workspace', /study_workspace/g],
  // a real folder name inside the library: the CLI note tells the outside AI not to edit the files in it by hand
  ['.dsh-study/', /\.dsh-study\//g],
]);

/** The words of `forbidden` found in `text` outside the allowed names, each with a little of the line around it. */
function found(text, forbidden = FORBIDDEN) {
  const rest = ALLOWED.reduce((all, [, pattern]) => all.replace(pattern, '~'), text);
  return [...rest.matchAll(forbidden)].map(hit => ({ word: hit[0], near: rest.slice(Math.max(0, hit.index - 24), hit.index + 36).replaceAll('\n', ' ⏎ ') }));
}

const LIBRARY = { libraryRoot: 'D:/my-library', studyCliPath: 'C:/StudyHub/resources/study-cli.mjs', studyNodePath: 'C:/StudyHub/resources/node.exe' };

/** The app's own way of sending on the desktop; -> send(id, input) resolving to the text on the clipboard. */
function desktopSender() {
  const host = { capabilities: { edition: 'desktop', chat: false, agentTasks: false, landing: false } };
  let copied = '', failure = null, api = null;
  const askInChat = (prompt, { said = '', picture } = {}) => m.deliverToChat({ host, prompt: m.withLearnerFence(prompt, { goal: 'exam' }), said, picture, ...LIBRARY,
    clipboard: { writeText: async text => { copied = text; } } });
  const Probe = () => { api = m.useHandOff(); return null; };
  renderToStaticMarkup(React.createElement(m.StudyServicesContext.Provider, { value: { host, askInChat, notify: notice => { if (notice?.tone === 'error') failure = notice.text; } } },
    React.createElement(Probe)));
  return async (id, input) => {
    copied = ''; failure = null;
    const outcome = await api.send(id, input);
    assert.notEqual(outcome, 'failed', `${id}: ${failure}`);
    assert.ok(copied, `${id}: nothing reached the clipboard`);
    return copied;
  };
}

/** Every branch of every registered id as the desktop copies it, in `language`; -> [{ id, input, text }]. */
async function everyCopy(language) {
  m.setUiLanguage(language);
  const send = desktopSender(), copies = [];
  for (const id of Object.keys(m.HAND_OFFS)) {
    const inputs = BRANCHES[id] || [{}];
    for (const input of inputs) copies.push({ id, input, text: await send(id, input) });
  }
  m.setUiLanguage('zh');
  return copies;
}

/** One line per id and word, so a failure lists them all at once. */
function report(copies, forbidden) {
  const lines = new Map();
  for (const { id, text } of copies) for (const { word, near } of found(text, forbidden)) {
    const key = `${id} | ${word.toLowerCase()}`;
    if (!lines.has(key)) lines.set(key, `${key} | …${near}…`);
  }
  return [...lines.values()];
}

test('the table of branches names only registered hand-offs', () => {
  assert.deepEqual(Object.keys(BRANCHES).filter(id => !Object.hasOwn(m.HAND_OFFS, id)), []);
});

for (const language of ['zh', 'en']) {
  test(`no hand-off copied on the desktop names the main chat, a workspace, DSH or a tool only DSH has (${language})`, async () => {
    const copies = await everyCopy(language);
    assert.deepEqual([...new Set(copies.map(copy => copy.id))].sort(), Object.keys(m.HAND_OFFS).sort(), 'every registered id was sent');
    const lines = [...report(copies, FORBIDDEN), ...report(copies, DSH_TOOLS)];
    assert.equal(lines.length, 0, `${lines.length} (id, word) pairs:\n${lines.join('\n')}`);
  });

  test(`the copied prompts that do not go through send are clean too (${language})`, () => {
    m.setUiLanguage(language);
    const texts = [
      // 「在学习库里打开 CLI」: the opening note (ui/desktop/DesktopModelSetup.jsx)
      { id: 'cli-opening', text: m.cliOpeningMessage({ ...LIBRARY, language }) },
      // the AI 带学 page's own copy button (ui/guided-study/GuidedStudyWorkbench.jsx)
      ...[{ answered: false }, { answered: true, correct: true }, { answered: true, correct: false }].map(state => ({ id: 'ask-tutor',
        text: m.buildAskTutorPrompt({ sessionId: 's', runId: 'r', deckId: 'd', cardId: 'c', stem: 'Why?', language, ...state }) })),
      // 导入 JSON 题组's 复制提示词 (ui/JsonImport.jsx)
      ...['mixed', 'quiz', 'task'].map(kind => ({ id: 'json-import', text: m.importPrompt(kind, 'Quiz', language) })),
    ];
    m.setUiLanguage('zh');
    assert.ok(texts.every(item => item.text));
    assert.deepEqual([...report(texts, FORBIDDEN), ...report(texts, DSH_TOOLS)], []);
  });
}

test('the desktop gives the outside AI an executable write-back plan, leaving DSH intact (#1942)', async () => {
  for (const language of ['zh', 'en']) {
    const copies = await everyCopy(language);
    const writing = copies.filter(({ id, input }) => id === 'ingest.start' || id === 'path.brief' ||
      (id === 'import.file' && input.goal === 'generate') || (id === 'course.focus' && input.generateAfter));
    assert.deepEqual([...new Set(writing.map(({ id }) => id))].sort(), ['course.focus', 'import.file', 'ingest.start', 'path.brief']);
    for (const { id, text } of writing) {
      assert.match(text, /deck\.import/, id);
      assert.match(text, /"area":"decks"/, id);
      assert.match(text, /"draft":true/, id);
      assert.match(text, /sourceId.*quote/, id);
      assert.match(text, /failed.*skipped|skipped.*failed/, id);
      assert.doesNotMatch(text, /\b(?:job\.wait|job\.status|ingest)\b|(?:用|调用|call|with) generate\b|\bgenerate (?:call|只|至多)/, id);
    }
    for (const { id, text, input } of copies) {
      if (id === 'ingest.start') assert.match(text, /card\.review\.batch/, id);
      if (id === 'custom.start') assert.match(text, /course\.custom\.preview/, id);
      if (id === 'companion.ask' && input.mode !== 'build') {
        assert.match(text, /companion\.catchup\.save/, id);
        assert.doesNotMatch(text, /deck\.import|\bcapture\b/, id);
      }
      if (id === 'course.focus' && !input.generateAfter) assert.doesNotMatch(text, /deck\.import/, id);
    }
    const label = 'panel.open, skill study-example, generate';
    const pasted = m.handOffText('ingest.start', { host: 'desktop', deckTitle: label }, language);
    assert.ok(pasted.includes(label), 'learner text survives unchanged');
    const original = m.handOffText('import.file', { purpose: 'material', goal: 'generate' }, language);
    assert.match(original, /study-import/);
    assert.match(original, /\bgenerate\b/);
    assert.match(m.handOffText('method.explain', {}, language), /panel\.open/);
  }
});

test('every allowed name is still in some desktop copy (no stale entry)', async () => {
  const all = (await everyCopy('zh')).map(copy => copy.text).join('\n');
  for (const [name, pattern] of ALLOWED) assert.match(all, new RegExp(pattern.source), name);
});

/* ── the 语音带学 pack: written by the library, copied or downloaded for an outside voice AI ───────────────────────────── */

const voiceState = { settings: {}, attempts: [], sources: [], decks: [{ id: 'd1', title: 'D', cards: [{ id: 'c1', kind: 'flashcard', topic: 't', prompt: 'p', answer: 'a' }] }] };

for (const language of ['zh', 'en']) {
  test(`the voice study pack made for the desktop names no main chat, workspace or DSH, and says how the recap gets back (${language})`, () => {
    const text = buildVoicePack(voiceState, { language, only: 'all', host: 'desktop' }).markdown;
    assert.deepEqual([...report([{ id: 'voice-pack', text }], FORBIDDEN), ...report([{ id: 'voice-pack', text }], DSH_TOOLS)], []);
    assert.match(text, language === 'zh' ? /「回传语音记录给主教练结算」\*\*复制结算提示词/ : /"Send voice recap to Head Coach"\*\* in StudyHub to copy the debrief prompt/);
    assert.match(text, /study-cli\.mjs/);
    assert.doesNotMatch(text, /node scripts\/study-cli\.mjs/, 'the desktop ships its own node and its own path, both in the copied debrief prompt');
  });
}

const dialog = await loadInteractiveUi(`
  export { default as VoicePackDialog } from './ui/VoicePackDialog.jsx';
  export { StudyServicesContext } from './ui/study-context.jsx';
`);

test('语音带学包 asks the library for the desktop wording only where there is no main chat', async t => {
  const { VoicePackDialog, StudyServicesContext } = dialog.exports, R = dialog.React;
  // only what the dialog's effects touch: its stylesheet and the focus it hands back
  const element = () => ({ setAttribute() {}, appendChild() {}, append() {}, addEventListener() {}, removeEventListener() {}, remove() {}, style: {}, dataset: {} });
  const before = globalThis.document;
  globalThis.document = { ...element(), head: element(), body: element(), activeElement: null, createElement: element, getElementById: () => null, querySelector: () => null };
  t.after(() => { if (before === undefined) delete globalThis.document; else globalThis.document = before; });
  for (const [chat, expected] of [[false, 'desktop'], [true, undefined]]) {
    const calls = [];
    const value = { host: { capabilities: { chat } }, call: async (action, args) => { calls.push([action, args]); return null; }, askInChat: async () => 'copied', notify: () => {} };
    const mounted = dialog.mount(() => R.createElement(StudyServicesContext.Provider, { value }, R.createElement(VoicePackDialog, { modal: { course: 'SA' }, onClose: () => {} })));
    try {
      await mounted.flush(5);
      await new Promise(done => setTimeout(done, 400)); // the dialog waits a moment before it asks
      const asked = calls.find(([action]) => action === 'study.voicePack');
      assert.ok(asked, 'the pack was asked for');
      assert.equal(asked[1].host, expected);
      assert.equal(Object.hasOwn(asked[1], 'host'), !chat, 'DSH sends what it always sent');
    } finally { mounted.unmount(); }
  }
});

/* ── the last line of a message: the desktop's own tails are still tails ─────────────────────────────────────────────── */

test('a desktop tail stays the last line and is read as a tail (the CLI note goes before it)', async () => {
  for (const language of ['zh', 'en']) {
    m.setUiLanguage(language);
    const send = desktopSender();
    for (const [id, input] of [['import.file', { purpose: 'file' }], ['reader.page', { title: 'OS', page: 3 }], ['reader.page', { title: 'OS', page: '3–5', range: true }]]) {
      const made = m.handOffText(id, { ...input, host: 'desktop' }, language), tail = made.split('\n').at(-1);
      const copied = await send(id, input);
      assert.equal(copied.split('\n').at(-1), tail, `${id}/${language}: the tail closes the copy`);
      assert.equal(m.messageParts(copied, language).tail, tail, `${id}/${language}: the full-text card reads it as the tail`);
      assert.ok(copied.indexOf('study-cli.mjs') > 0 && copied.indexOf('study-cli.mjs') < copied.lastIndexOf(`\n${tail}`), `${id}/${language}: the CLI note is before the tail`);
    }
  }
  m.setUiLanguage('zh');
});

test('the desktop wording does not stay on for the next message built for DSH, also after a message that failed', () => {
  m.setUiLanguage('zh');
  const before = m.handOffText('import.file', { purpose: 'questions' }, 'zh');
  m.handOffText('import.file', { purpose: 'questions', host: 'desktop' }, 'zh');
  assert.throws(() => m.handOffText('import.file', { purpose: 'nope', host: 'desktop' }, 'zh'), /Unknown import purpose/);
  assert.equal(m.handOffText('import.file', { purpose: 'questions' }, 'zh'), before);
  assert.match(before, /「在主会话里录题」[\s\S]*工作区的 studyhub-work\/[\s\S]*文件（不在工作区就粘贴完整路径）：@$/);
});

/* ── what the desktop wording says about paths is what study-cli does ────────────────────────────────────────────────── */

test('study-cli: a diagram under the --root folder attaches by a relative path, and materials.document.import takes a full path only', async t => {
  const base = await mkdtemp(join(tmpdir(), 'desktop-prompt-paths-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = join(base, 'library'), elsewhere = join(base, 'elsewhere');
  const service = new StudyService(root);
  await service.call('deck.import', { course: 'C', text: JSON.stringify({ title: 'D', cards: [{ id: 'c1', kind: 'flashcard', topic: 't', objective: 'o', prompt: 'p?', answer: 'a', hint: 'h', explanation: 'e', misconception: 'm' }] }) });
  const deckId = (await service.call('snapshot')).decks[0].id, cardId = (await service.call('deck.get', { id: deckId })).cards[0].id;
  const saved = await service.call('skeleton.save', { skeleton: { title: 'Map', scope: [{ deckId, topic: 't' }], overview: 'o', classNote: 'n', nodes: [{ id: 'n1', term: 'T', meaning: 'm', cards: [{ deckId, cardId }] }], relations: [] } });
  await service.dispose();
  await mkdir(join(root, 'diagrams'), { recursive: true });
  await mkdir(join(root, 'studyhub-work'), { recursive: true });
  await mkdir(elsewhere, { recursive: true });
  await writeFile(join(root, 'diagrams', 'a.html'), '<!doctype html><html><head><title>A</title></head><body>a</body></html>');
  await writeFile(join(root, 'studyhub-work', 'n.md'), '# Note\n\nbody text');
  const cli = async (action, payload) => {
    const file = join(base, 'payload.json');
    await writeFile(file, JSON.stringify(payload));
    // run from another folder, as an outside AI may be
    return execFileAsync(process.execPath, [STUDY_CLI, 'call', action, '--file', file, '--root', root], { cwd: elsewhere });
  };
  assert.match((await cli('skeleton.diagram.attach', { id: saved.id, path: 'diagrams/a.html' })).stdout, /"title": "A"/);
  await assert.rejects(cli('materials.document.import', { path: 'studyhub-work/n.md' }), /must be absolute/);
  assert.match((await cli('materials.document.import', { path: join(root, 'studyhub-work', 'n.md'), courses: ['C'] })).stdout, /documentId/);
});

test('study-cli accepts the desktop deck payload without a model and reports duplicate or failed writes (#1942)', async t => {
  const base = await mkdtemp(join(tmpdir(), 'desktop CLI 题组-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = join(base, 'library'), file = join(base, 'Deck A.json'), args = join(base, 'payload.json');
  const call = async (action, payload) => {
    await writeFile(args, JSON.stringify(payload));
    const { stdout } = await execFileAsync(process.execPath, [STUDY_CLI, 'call', action, '--file', args, '--root', root], { cwd: base });
    return JSON.parse(stdout);
  };
  const quote = 'An abstraction and its implementation can change independently.';
  const source = await call('source.add', { title: 'Bridge', text: quote, course: 'SA' });
  const save = (prompt) => writeFile(file, JSON.stringify({ title: 'Patterns', folder: 'Exam', course: 'SA', cards: [{
    kind: 'flashcard', topic: 'Bridge', objective: prompt, prompt, answer: 'Independent changes', hint: 'Two reasons to change',
    explanation: quote, misconception: 'Confusing Bridge with Adapter', citations: [{ sourceId: source.id, quote }],
  }] }));
  const copied = m.handOffText('import.file', { purpose: 'material', goal: 'generate', host: 'desktop' }, 'en');
  const payload = JSON.parse(copied.match(/\{"path":"[^"]+","draft":true\}/)?.[0] || 'null');
  assert.ok(payload, 'the copied example is a separate JSON payload');
  payload.path = file;
  await save('Why use Bridge?');
  const draft = await call('deck.import', payload);
  assert.deepEqual([draft.added, draft.drafted, draft.failed], [0, 1, 0]);
  assert.ok(draft.results[0].draftId);
  assert.equal((await call('deck.import', payload)).skipped, 1);
  await save('What does Bridge allow?');
  const existing = await call('deck.import', { path: file });
  assert.deepEqual([existing.added, existing.failed], [1, 0]);
  const deck = await call('deck.get', { id: existing.results[0].deckId });
  assert.equal(deck.cards.length, 1, 'drafts are not published with the pasted original');
  assert.deepEqual(deck.cards[0].citations, [{ sourceId: source.id, quote }]);
  assert.equal((await call('deck.import', { path: file })).skipped, 1);
  await writeFile(file, '{"cards":[]}');
  const failed = await call('deck.import', payload);
  assert.equal(failed.failed, 1);
  assert.ok(failed.results[0].error);
});

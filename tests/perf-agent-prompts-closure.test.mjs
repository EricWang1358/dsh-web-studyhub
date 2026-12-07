import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { buildHostClient, englishOnDemand, stylesheetsAsText } from '../scripts/build.mjs';
import { shimJsxRuntime } from '../scripts/host-react.mjs';
import { productionLogStripOptions } from '../scripts/production-log-strip.mjs';
import { uiBuildDefine } from '../scripts/ui-build-marker.mjs';
import { loadUi } from './helpers/ui-module.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const DESKTOP_SENTENCES_INPUT = 'ui/agent-prompts/desktop-sentences.js';

function chunkClosureInputs(metafile, entryPoint) {
  const outputs = new Map(Object.entries(metafile.outputs).map(([path, output]) => [path, output]));
  const entry = [...outputs].find(([, output]) => output.entryPoint === entryPoint);
  assert.ok(entry, `entry chunk must exist for ${entryPoint}`);
  const seen = new Set();
  const pending = [entry[0]];
  while (pending.length) {
    const name = pending.pop();
    if (seen.has(name)) continue;
    seen.add(name);
    const out = outputs.get(name);
    for (const edge of out.imports) {
      if (!edge.external && edge.kind === 'import-statement') pending.push(edge.path);
    }
  }
  return new Set([...seen].flatMap((name) => Object.keys(outputs.get(name).inputs)));
}

test('desktop-sentences.js is excluded from workspace and desktop first-load static closures and stays in lazy agent-prompts/index.js', async () => {
  const host = await buildHostClient({ write: false });
  const workspaceInputs = chunkClosureInputs(host.metafile, 'ui/host/workspace.jsx');
  assert.equal(workspaceInputs.has(DESKTOP_SENTENCES_INPUT), false, 'workspace static closure must exclude ui/agent-prompts/desktop-sentences.js');

  const workspaceLazyPromptsInputs = chunkClosureInputs(host.metafile, 'ui/agent-prompts/index.js');
  assert.equal(workspaceLazyPromptsInputs.has(DESKTOP_SENTENCES_INPUT), true, 'lazy ui/agent-prompts/index.js chunk must include ui/agent-prompts/desktop-sentences.js');

  const version = JSON.parse(await readFile(resolve(ROOT, 'package.json'), 'utf8')).version;
  const desktop = await build({
    absWorkingDir: ROOT,
    entryPoints: { desktop: 'ui/desktop.jsx' },
    outdir: resolve(ROOT, 'packages/studyhub-desktop/dist/ui'),
    chunkNames: 'chunks/[name]-[hash]',
    assetNames: 'assets/[name]-[hash]',
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'browser',
    charset: 'utf8',
    minify: true,
    write: false,
    metafile: true,
    ...productionLogStripOptions(true),
    nodePaths: [resolve(ROOT, 'packages/studyhub-desktop/node_modules'), resolve(ROOT, 'node_modules')],
    plugins: [shimJsxRuntime, englishOnDemand, stylesheetsAsText],
    loader: { '.woff': 'file', '.woff2': 'file', '.ttf': 'file' },
    define: { ...uiBuildDefine(version), 'process.env.NODE_ENV': '"production"' },
    logLevel: 'silent',
  });

  const desktopInputs = chunkClosureInputs(desktop.metafile, 'ui/desktop.jsx');
  assert.equal(desktopInputs.has(DESKTOP_SENTENCES_INPUT), false, 'desktop static closure must exclude ui/agent-prompts/desktop-sentences.js');

  const desktopLazyPromptsInputs = chunkClosureInputs(desktop.metafile, 'ui/agent-prompts/index.js');
  assert.equal(desktopLazyPromptsInputs.has(DESKTOP_SENTENCES_INPUT), true, 'desktop lazy ui/agent-prompts/index.js chunk must include ui/agent-prompts/desktop-sentences.js');
});

test('DESKTOP_TAIL_SENTENCES is the single owner for desktop tail overrides and preserves desktop/DSH hand-off parity', async () => {
  const m = await loadUi(`
    export { DESKTOP_TAIL_SENTENCES, MESSAGE_TAILS, composeMessage, messageParts, withLearnerFence, withExternalCliNote } from './ui/agent-prompts/message.js';
    export { DESKTOP_SENTENCES } from './ui/agent-prompts/desktop-sentences.js';
    export { handOffText } from './ui/agent-prompts/index.js';
    export { say, sayingFor } from './ui/agent-prompts/say.js';
    export { setUiLanguage } from './ui/i18n.js';
  `);

  assert.deepEqual(
    Object.keys(m.DESKTOP_TAIL_SENTENCES),
    [m.MESSAGE_TAILS.file, m.MESSAGE_TAILS.image, m.MESSAGE_TAILS.images],
    'DESKTOP_TAIL_SENTENCES covers file, image, and images tails'
  );
  for (const [key, value] of Object.entries(m.DESKTOP_TAIL_SENTENCES)) {
    assert.equal(Object.hasOwn(m.DESKTOP_SENTENCES, key), true, `DESKTOP_SENTENCES must include tail key: ${key}`);
    assert.equal(m.DESKTOP_SENTENCES[key], value, `DESKTOP_SENTENCES must match DESKTOP_TAIL_SENTENCES for: ${key}`);
  }

  for (const language of ['zh', 'en']) {
    m.setUiLanguage(language);

    const dshImport = m.handOffText('import.file', { purpose: 'questions' }, language);
    const desktopImport = m.handOffText('import.file', { purpose: 'questions', host: 'desktop' }, language);
    assert.notEqual(desktopImport, dshImport, `${language}: desktop host must apply DESKTOP_SENTENCES overrides`);
    assert.equal(
      m.messageParts(dshImport, language).tail,
      m.say(language, m.MESSAGE_TAILS.file),
      `${language}: default host keeps DSH file tail`
    );
    assert.equal(
      m.messageParts(desktopImport, language).tail,
      m.say(language, m.DESKTOP_TAIL_SENTENCES[m.MESSAGE_TAILS.file]),
      `${language}: desktop host keeps desktop file tail`
    );

    const desktopPage = m.handOffText('reader.page', { title: 'Ch1', page: 1, host: 'desktop' }, language);
    const desktopPages = m.handOffText('reader.page', { title: 'Ch1', page: '1-2', range: true, host: 'desktop' }, language);
    const expectedTails = [
      ['file', desktopImport, m.say(language, m.DESKTOP_TAIL_SENTENCES[m.MESSAGE_TAILS.file])],
      ['image', desktopPage, m.say(language, m.DESKTOP_TAIL_SENTENCES[m.MESSAGE_TAILS.image])],
      ['images', desktopPages, m.say(language, m.DESKTOP_TAIL_SENTENCES[m.MESSAGE_TAILS.images])],
    ];

    for (const [kind, text, expectedTail] of expectedTails) {
      assert.equal(m.messageParts(text, language).tail, expectedTail, `${language} ${kind}: messageParts recognizes desktop tail`);
      const withLearner = m.withLearnerFence(text, { goal: 'exam' }, language);
      assert.equal(m.messageParts(withLearner, language).tail, expectedTail, `${language} ${kind}: withLearnerFence preserves desktop tail at the end`);
      const withCli = m.withExternalCliNote(withLearner, {
        libraryRoot: 'D:/library',
        studyCliPath: 'C:/StudyHub/study-cli.mjs',
        language,
      });
      assert.equal(m.messageParts(withCli, language).tail, expectedTail, `${language} ${kind}: withExternalCliNote preserves desktop tail at the end`);
    }
  }
  m.setUiLanguage('zh');

  const sampleKey = m.MESSAGE_TAILS.file;
  assert.equal(m.sayingFor('desktop', () => m.say('zh', sampleKey)), sampleKey, 'sayingFor without overrides leaves key unchanged');
  assert.throws(() => m.sayingFor('desktop', () => { throw new Error('boom'); }, m.DESKTOP_SENTENCES), /boom/);
  assert.equal(m.say('zh', sampleKey), sampleKey, 'sayingFor restores overrides in finally block on error');
});

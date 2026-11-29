import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { nativeSelects } from './helpers/native-selects.mjs';

/* #1943: with a local CLI as the model the desktop host runs at most 2 text calls together (lib/generation-settings.js, the host's concurrency cap),
   so 音频转写 must not offer 6 proofreading and translation windows and then run 2 without saying so. A host that has no cap (DSH) is unchanged. */

const compiled = await build({
  stdin: { contents: `export { default as AudioSettings } from './ui/AudioSettings.jsx'; export { StudyServicesContext } from './ui/study-context.jsx';
    export { setUiLanguage } from './ui/i18n.js';`, resolveDir: process.cwd(), loader: 'jsx' },
  bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react', 'react-dom', 'react-dom/*'], plugins: [nativeSelects], loader: { '.json': 'json', '.css': 'text' },
});
const module = { exports: {} };
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
const { AudioSettings, StudyServicesContext, setUiLanguage } = module.exports;

const VIEW = { textProvider: 'auto', textConcurrency: 3, transcribeConcurrency: 1, partMinutes: 45, mode: 'SMART' };
/** The 「校对与翻译的并行数」 field as the page draws it: its options, the one in force, and the words under it. */
function textParallel(host, view = {}, language = 'zh') {
  setUiLanguage(language);
  try {
    const page = renderToStaticMarkup(React.createElement(StudyServicesContext.Provider, { value: { host, busy: false } },
      React.createElement(AudioSettings, { initialView: { ...VIEW, ...view } })));
    const label = language === 'en' ? 'Proofreading and translation in parallel' : '校对与翻译的并行数';
    const next = language === 'en' ? 'Transcriptions in parallel' : '转写的并行数';
    const field = page.slice(page.indexOf(label), page.indexOf(next, page.indexOf(label)));
    assert.ok(field, `the field is on the page: ${label}`);
    const select = field.slice(field.indexOf('<select'), field.indexOf('</select>'));
    const options = [...select.matchAll(/<option value="([^"]*)"[^>]*>([^<]*)<\/option>/g)].map((match) => [Number(match[1]), match[2]]);
    const chosen = Number(select.match(/<option value="([^"]*)" selected/)?.[1]);
    return { options, chosen, words: field.replace(select, '').replace(/<[^>]*>/g, ' ') };
  } finally { setUiLanguage('zh'); }
}
const counts = (field) => field.options.map(([count]) => count);

test('a host with no cap (DSH) offers 1 to 6 with 3 as the default, and says nothing about a cap', () => {
  for (const textConcurrency of [3, 6]) {
    const field = textParallel({}, { textConcurrency });
    assert.deepEqual(counts(field), [1, 2, 3, 4, 5, 6]);
    assert.equal(field.chosen, textConcurrency);
    assert.equal(field.options[2][1], '3 个（默认）');
    assert.doesNotMatch(field.words, /CLI|最多同时/);
  }
});

test('with a local CLI capped at 2, only 1 and 2 can be chosen and the field says why and what a higher saved number does', () => {
  const field = textParallel({ maxConcurrency: 2, defaultConcurrency: 1 }, { textConcurrency: 6 });
  assert.deepEqual(counts(field), [1, 2]);
  assert.equal(field.chosen, 2, 'the number that really runs');
  assert.equal(field.options[1][1], '2 个（默认）', 'the default of 3 runs as 2');
  assert.match(field.words, /当前用本机 CLI 接入，最多同时 2 个。/);
  assert.match(field.words, /之前选的 6 个现在按 2 个运行/);
});

test('a saved number within the cap, and the untouched default, are not called lowered', () => {
  for (const textConcurrency of [1, 2, 3]) {
    const field = textParallel({ maxConcurrency: 2 }, { textConcurrency });
    assert.equal(field.chosen, Math.min(textConcurrency, 2));
    assert.match(field.words, /最多同时 2 个/);
    assert.doesNotMatch(field.words, /之前选的/);
  }
});

test('proofreading and translation sent to Gemini start no local process, so the cap does not narrow them', () => {
  const field = textParallel({ maxConcurrency: 2 }, { textProvider: 'gemini', textConcurrency: 6 });
  assert.deepEqual(counts(field), [1, 2, 3, 4, 5, 6]);
  assert.equal(field.chosen, 6);
  assert.doesNotMatch(field.words, /最多同时/);
});

test('in English the capped field has no Chinese left', () => {
  const field = textParallel({ maxConcurrency: 2 }, { textConcurrency: 5 }, 'en');
  assert.deepEqual(counts(field), [1, 2]);
  assert.doesNotMatch(`${field.words} ${field.options.map(([, text]) => text).join(' ')}`, /[㐀-鿿]/);
  assert.match(field.words, /local CLI/);
  assert.match(field.words, /5 you chose now runs as 2/);
});

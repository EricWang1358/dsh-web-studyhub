import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadInteractiveUi, click, withBrowserGlobals } from './helpers/react-harness.mjs';

// Per-file regressions are checked by scanUi in ui-guardrails.test.mjs. Keep the last gains locked in (#1754).
test('feature JSX uses shared buttons and the only native text title is the large source picker exception', () => {
  const { rawButton, hostTitle } = JSON.parse(readFileSync('tests/fixtures/ui-guardrail-baseline.json', 'utf8')).metrics;
  assert.deepEqual(rawButton, {});
  assert.deepEqual(hostTitle, { 'ui/SourcePicker.jsx': 1 }, '#565/#1084: one full file name per row without another tooltip subtree');
});

test('the converted surfaces have no raw <button> left: coach debrief, generate assist, review toolbar, catalog toolbar (#135)', async () => {
  for (const file of ['ui/CoachDebrief.jsx', 'ui/GenerateAssist.jsx', 'ui/ReviewToolbar.jsx', 'ui/study-map/CatalogToolbar.jsx']) assert.doesNotMatch(readFileSync(file, 'utf8'), /<button\b/, file);
  assert.match(readFileSync('ui/Skeleton.jsx', 'utf8'), /<Chip /);

  const ui = await loadInteractiveUi(`
    export { default as ThumbFeedback } from './ui/ThumbFeedback.jsx';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  await withBrowserGlobals(async () => {
    ui.exports.setUiLanguage('zh');
    const services = { call: async () => ({ tags: [], scheduled: [] }), act: async () => undefined, busy: false, notify: () => {}, openModal: () => {} };
    const run = { id: 'r1', deckId: 'd1', card: { id: 'c1', prompt: 'Explain entropy.' } };
    const mounted = ui.mount(() => ui.React.createElement(
      ui.exports.StudyServicesContext.Provider,
      { value: services },
      ui.React.createElement(ui.exports.ThumbFeedback, { run, canShortcut: () => true }),
    ));
    try {
      const downBtn = mounted.find((n) => n.type === 'button' && n.props?.['aria-label'] === '这题有问题');
      assert.ok(downBtn, 'thumbs-down button renders');
      await mounted.act(() => click(downBtn));
      await mounted.flush();

      const tray = mounted.find((n) => n.props?.className === 'thumb-tray');
      assert.ok(tray, 'clicking thumbs-down opens .thumb-tray');

      const chipWrappers = mounted.findAll((n) => typeof n.props?.className === 'string' && n.props.className.split(/\s+/).includes('sh-chip'), tray);
      assert.equal(chipWrappers.length, 7, 'all 7 feedback tags render as <Chip>');

      const chipButtons = chipWrappers.map((chip) => mounted.find((n) => n.type === 'button' && n.props?.className === 'sh-chip__main', chip));
      assert.equal(chipButtons.filter(Boolean).length, 7, 'each <Chip> renders its .sh-chip__main toggle button');
      for (const btn of chipButtons) assert.equal(btn.props['aria-pressed'], false, 'tags start unpressed');

      await mounted.act(() => click(chipButtons[0]));
      const updatedTray = mounted.find((n) => n.props?.className === 'thumb-tray');
      const updatedFirstBtn = mounted.find((n) => n.type === 'button' && n.props?.className === 'sh-chip__main', updatedTray);
      assert.equal(updatedFirstBtn.props['aria-pressed'], true, 'clicking a tag chip toggles aria-pressed="true"');

      const coachChips = mounted.findAll((n) => typeof n.props?.className === 'string' && n.props.className.includes('coach-chip'));
      assert.equal(coachChips.length, 0, 'zero elements carry legacy coach-chip class');
    } finally {
      mounted.unmount();
      ui.exports.setUiLanguage('zh');
    }
  });
});

test('the chip classes that nothing uses any more are gone from the stylesheets (#135)', () => {
  for (const file of ['ui/coach.css', 'ui/generate-form.css', 'ui/study-map/catalog.css', 'ui/skeleton.css']) {
    const css = readFileSync(file, 'utf8');
    assert.doesNotMatch(css, /\.coach-chip|\.generate-chip\b|\n\s*\.chip\b|sk-filter\b(?!s)/, file);
  }
});

const require = createRequire(import.meta.url);
const compiled = await build({ stdin: { contents: `export { Chip } from './ui/components/index.js';`, resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react', 'react-dom'], loader: { '.css': 'text' }, logLevel: 'silent' });
const module = { exports: {} };
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(require, module, module.exports);

test('Chip can be disabled: its button is, and it stays a pressed toggle (#135)', () => {
  const html = renderToStaticMarkup(React.createElement(module.exports.Chip, { selected: true, disabled: true, onClick() {} }, 'tag'));
  assert.match(html, /<button[^>]*aria-pressed="true"[^>]*disabled=""|<button[^>]*disabled=""[^>]*aria-pressed="true"/);
});

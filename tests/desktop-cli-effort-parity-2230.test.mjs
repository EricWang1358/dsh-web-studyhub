import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGY_EFFORT_LEVELS, buildAgyStreamArgs } from '../packages/studyhub-desktop/domain/agy-protocol.js';
import { CODEX_EFFORT_LEVELS, buildCodexExecArgs } from '../packages/studyhub-desktop/domain/codex-protocol.js';
import * as configPolicy from '../packages/studyhub-desktop/domain/config-policy.js';
import { OPENAI_EFFORT_OPTIONS } from '../packages/studyhub-desktop/domain/openai-model-policy.js';
import { CLI_EFFORT_LABELS, cliDraftOf, cliDraftState, cliEffortOptions } from '../ui/desktop/cli-draft.js';
import { findOption, flattenOptions } from '../ui/components/option-list.js';
import { sourceFiles } from './helpers/locale-usage.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const HAN_RE = /[\u3400-\u9fff]/;

async function loadEnglishDictionary() {
  const dir = join(REPO_ROOT, 'ui', 'locales');
  const names = (await readdir(dir)).filter((name) => /^en(?:\..+)?\.json$/.test(name)).sort();
  const dict = {};
  for (const name of names) {
    const entries = JSON.parse(await readFile(join(dir, name), 'utf8'));
    for (const [key, value] of Object.entries(entries)) {
      if (!Object.hasOwn(dict, key)) dict[key] = value;
    }
  }
  return dict;
}

test('CLI_EFFORT_OPTIONS derives from protocol levels and matches TUI agy/codex effort lists', async () => {
  const { CLI_EFFORT_OPTIONS, cliEffortOptionsFor } = configPolicy;
  assert.ok(CLI_EFFORT_OPTIONS, 'config-policy.js must export CLI_EFFORT_OPTIONS');
  assert.equal(typeof cliEffortOptionsFor, 'function', 'config-policy.js must export cliEffortOptionsFor');

  assert.deepEqual(
    CLI_EFFORT_OPTIONS.agy.map(({ value }) => value),
    ['', ...AGY_EFFORT_LEVELS],
    'agy options derive directly from AGY_EFFORT_LEVELS',
  );
  assert.deepEqual(
    CLI_EFFORT_OPTIONS.codex.map(({ value }) => value),
    ['', ...CODEX_EFFORT_LEVELS],
    'codex options derive directly from CODEX_EFFORT_LEVELS',
  );

  // Exact parity: agy exposes xhigh + max; codex exposes xhigh and excludes max.
  assert.deepEqual(CLI_EFFORT_OPTIONS.agy.map(({ value }) => value), ['', 'low', 'medium', 'high', 'xhigh', 'max']);
  assert.deepEqual(CLI_EFFORT_OPTIONS.codex.map(({ value }) => value), ['', 'low', 'medium', 'high', 'xhigh']);
  assert.ok(!CLI_EFFORT_OPTIONS.codex.some(({ value }) => value === 'max'), 'codex must not expose max');

  // Shared tier vocabulary with OPENAI_EFFORT_OPTIONS.
  const openAiTiers = new Map(OPENAI_EFFORT_OPTIONS.filter(({ value }) => value).map(({ value, tier }) => [value, tier]));
  for (const list of [CLI_EFFORT_OPTIONS.agy, CLI_EFFORT_OPTIONS.codex]) {
    assert.equal(list[0].tier, 'cliDefault');
    for (const item of list.slice(1)) {
      assert.equal(item.tier, openAiTiers.get(item.value), `tier for ${item.value} matches OPENAI_EFFORT_OPTIONS`);
    }
  }

  // Verify TUI settings/types.ts stays in lockstep with domain CLI_EFFORT_OPTIONS.
  const tuiTypes = await readFile(join(REPO_ROOT, 'packages/studyhub-tui/src/views/settings/types.ts'), 'utf8');
  const parseList = (name) => {
    const match = tuiTypes.match(new RegExp(`export const ${name}[^=]*=\\s*Object\\.freeze\\(\\[([^\\]]+)\\]\\)`));
    assert.ok(match, `${name} exists in TUI types.ts`);
    return [...match[1].matchAll(/'([^']*)'/g)].map((m) => m[1]);
  };
  assert.deepEqual(CLI_EFFORT_OPTIONS.agy.map(({ value }) => value), parseList('AGY_EFFORTS'));
  assert.deepEqual(CLI_EFFORT_OPTIONS.codex.map(({ value }) => value), parseList('CODEX_EFFORTS'));
});

test('cliEffortOptionsFor preserves unrecognized persisted effort and rejects prototype keys safely', () => {
  const { cliEffortOptionsFor } = configPolicy;
  assert.equal(typeof cliEffortOptionsFor, 'function');

  assert.deepEqual(cliEffortOptionsFor('agy', 'xhigh').map(({ value }) => value), ['', 'low', 'medium', 'high', 'xhigh', 'max']);
  assert.deepEqual(cliEffortOptionsFor('agy', 'max').map(({ value }) => value), ['', 'low', 'medium', 'high', 'xhigh', 'max']);
  assert.deepEqual(cliEffortOptionsFor('codex', 'xhigh').map(({ value }) => value), ['', 'low', 'medium', 'high', 'xhigh']);

  // Unrecognized persisted value is appended so <Select> trigger never renders blank.
  const codexWithMax = cliEffortOptionsFor('codex', 'max');
  assert.deepEqual(codexWithMax.at(-1), { value: 'max', tier: '' });
  const agyWithFuture = cliEffortOptionsFor('agy', 'ultra');
  assert.deepEqual(agyWithFuture.at(-1), { value: 'ultra', tier: '' });

  // Empty/undefined current does not append duplicate or undefined entries.
  assert.equal(cliEffortOptionsFor('agy', '').length, 6);
  assert.equal(cliEffortOptionsFor('agy', undefined).length, 6);

  // Unknown or prototype providerId falls back cleanly without throwing.
  for (const weird of ['unknown', 'constructor', '__proto__', 'toString']) {
    assert.deepEqual(cliEffortOptionsFor(weird, ''), [{ value: '', tier: 'cliDefault' }]);
    assert.deepEqual(cliEffortOptionsFor(weird, 'xhigh'), [{ value: '', tier: 'cliDefault' }, { value: 'xhigh', tier: '' }]);
  }
});

test('config-policy, protocol args, and cliDraftState round-trip TUI-saved xhigh/max efforts cleanly', () => {
  const { applyConfigPatch, defaultDesktopConfig, normalizeDesktopConfig, redactDesktopConfig } = configPolicy;

  const tuiSaved = normalizeDesktopConfig({
    mode: 'agy',
    agy: { executablePath: '/usr/bin/agy', model: 'gemini-2.5-pro', effort: 'xhigh' },
    codex: { executablePath: '/usr/bin/codex', model: 'o3', effort: 'xhigh' },
  });
  assert.equal(tuiSaved.agy.effort, 'xhigh');
  assert.equal(tuiSaved.codex.effort, 'xhigh');

  const redacted = redactDesktopConfig(tuiSaved);
  assert.equal(redacted.agy.effort, 'xhigh');
  assert.equal(redacted.codex.effort, 'xhigh');

  // Desktop draft preserves TUI-saved effort and marks dirty only when changed.
  const agyProvider = { id: 'agy', executablePath: '/usr/bin/agy' };
  const agyDraft = cliDraftOf('agy', redacted.agy);
  assert.equal(agyDraft.effort, 'xhigh');
  assert.equal(cliDraftState(agyProvider, redacted.agy, agyDraft).dirty, false);

  const changedToMax = cliDraftState(agyProvider, redacted.agy, { ...agyDraft, effort: 'max' });
  assert.equal(changedToMax.dirty, true);
  assert.equal(changedToMax.payload.effort, 'max');

  const patched = applyConfigPatch(defaultDesktopConfig(), { mode: 'agy', agy: changedToMax.payload });
  assert.equal(patched.config.agy.effort, 'max');
  assert.ok(buildAgyStreamArgs({ effort: 'xhigh' }).includes('xhigh'));
  assert.ok(buildAgyStreamArgs({ effort: 'max' }).includes('max'));

  // Codex accepts xhigh and rejects max.
  const patchedCodex = applyConfigPatch(defaultDesktopConfig(), { mode: 'codex', codex: { effort: 'xhigh' } });
  assert.equal(patchedCodex.config.codex.effort, 'xhigh');
  assert.ok(buildCodexExecArgs({ effort: 'xhigh' }).includes('model_reasoning_effort="xhigh"'));
  assert.throws(
    () => applyConfigPatch(defaultDesktopConfig(), { mode: 'codex', codex: { effort: 'max' } }),
    (err) => err?.code === 'invalid-effort',
  );
});

test('cliEffortOptions builds provider-scoped zh/en options without blank triggers and obeys effort-single-mapping guard', async () => {
  const enDict = await loadEnglishDictionary();
  const translateEn = (text) => (Object.hasOwn(enDict, text) ? enDict[text] : text);

  // Provider option lists: agy exposes xhigh + max; codex exposes xhigh and excludes max.
  assert.deepEqual(
    cliEffortOptions('agy', ''),
    [
      { value: '', label: 'CLI 默认' },
      { value: 'low', label: '低（更快）' },
      { value: 'medium', label: '中（均衡）' },
      { value: 'high', label: '高（更深入）' },
      { value: 'xhigh', label: '极高' },
      { value: 'max', label: '最高' },
    ],
  );
  assert.deepEqual(
    cliEffortOptions('codex', ''),
    [
      { value: '', label: 'CLI 默认' },
      { value: 'low', label: '低（更快）' },
      { value: 'medium', label: '中（均衡）' },
      { value: 'high', label: '高（更深入）' },
      { value: 'xhigh', label: '极高' },
    ],
  );
  assert.deepEqual(
    cliEffortOptions('agy', '', translateEn),
    [
      { value: '', label: 'CLI default' },
      { value: 'low', label: 'Low (faster)' },
      { value: 'medium', label: 'Medium (balanced)' },
      { value: 'high', label: 'High (deeper)' },
      { value: 'xhigh', label: 'Extra high' },
      { value: 'max', label: 'Highest' },
    ],
  );
  assert.deepEqual(
    cliEffortOptions('codex', '', translateEn),
    [
      { value: '', label: 'CLI default' },
      { value: 'low', label: 'Low (faster)' },
      { value: 'medium', label: 'Medium (balanced)' },
      { value: 'high', label: 'High (deeper)' },
      { value: 'xhigh', label: 'Extra high' },
    ],
  );

  // Every zh label has an English translation with zero untranslated Han characters.
  for (const [tier, zhLabel] of Object.entries(CLI_EFFORT_LABELS)) {
    assert.ok(Object.hasOwn(enDict, zhLabel), `en locale defines translation for ${tier} (${zhLabel})`);
    assert.doesNotMatch(enDict[zhLabel], HAN_RE, `en translation for ${tier} has no Han characters`);
  }

  // Select option lookup resolves TUI-saved xhigh/max and unknown persisted values to non-blank labels.
  for (const [providerId, persisted, expectedZh, expectedEn] of [
    ['agy', 'xhigh', '极高', 'Extra high'],
    ['agy', 'max', '最高', 'Highest'],
    ['codex', 'xhigh', '极高', 'Extra high'],
    ['codex', 'max', 'max', 'max'],
    ['codex', 'custom-future', 'custom-future', 'custom-future'],
  ]) {
    const chosenZh = findOption(flattenOptions(cliEffortOptions(providerId, persisted)), persisted);
    const chosenEn = findOption(flattenOptions(cliEffortOptions(providerId, persisted, translateEn)), persisted);
    assert.equal(chosenZh?.label, expectedZh, `${providerId}/${persisted} resolves to expected zh label`);
    assert.equal(chosenEn?.label, expectedEn, `${providerId}/${persisted} resolves to expected en label`);
    assert.doesNotMatch(chosenEn.label, HAN_RE, `${providerId}/${persisted} en label has zero untranslated Han characters`);
  }

  // Guardrail mirror of tests/effort-single-mapping.test.mjs:100-111 (runs even without esbuild).
  const files = await sourceFiles(REPO_ROOT);
  const signs = [/xhigh|x\[\\s_-\]\?high/i, /\bRANK\b/, /Math\.abs\([^)]*(rank|target|position)/i, /positionOf|NEAREST_LEVEL/];
  const offenders = [];
  for (const file of files) {
    if (file.replaceAll('\\', '/').endsWith('/lib/model-effort.js')) continue;
    const raw = await readFile(file, 'utf8');
    const text = raw.replace(/data:[^'"`\s]+;base64,[A-Za-z0-9+/=]+/g, '');
    if (signs.some((sign) => sign.test(text))) offenders.push(file);
  }
  assert.deepEqual(offenders, [], 'ui/ and lib/ must never introduce a second effort mapping or literal xhigh token');
});

test('DesktopCliCard renders xhigh/max triggers cleanly in zh & en and saves xhigh via saveCli (when React/esbuild are installed)', async (t) => {
  let React;
  let renderToStaticMarkup;
  let loadUi;
  let loadInteractiveUi;
  let click;
  let withBrowserGlobals;
  try {
    ({ default: React } = await import('react'));
    ({ renderToStaticMarkup } = await import('react-dom/server'));
    ({ loadUi } = await import('./helpers/ui-module.mjs'));
    ({ click, loadInteractiveUi, withBrowserGlobals } = await import('./helpers/react-harness.mjs'));
  } catch (error) {
    if (error?.code === 'ERR_MODULE_NOT_FOUND') {
      return t.skip(`React/esbuild absent in local worktree (${error.message})`);
    }
    throw error;
  }

  const m = await loadUi(`
    export { default as DesktopCliCard } from './ui/desktop/DesktopCliCard.jsx';
    export { cliEffortOptions } from './ui/desktop/cli-draft.js';
    export { chosenOption } from './ui/components/option-parts.jsx';
    export { setUiLanguage, ui } from './ui/i18n.js';
  `);
  const render = (node, language = 'zh') => {
    m.setUiLanguage(language);
    try { return renderToStaticMarkup(node); } finally { m.setUiLanguage('zh'); }
  };
  const h = React.createElement;
  const READY_AGY = { id: 'agy', name: 'Antigravity CLI (agy)', supported: true, status: 'ready', executablePath: '/usr/bin/agy', version: '1.5.12', reason: '' };
  const READY_CODEX = { id: 'codex', name: 'Codex CLI', supported: true, status: 'ready', executablePath: '/usr/bin/codex', version: '0.170.0', reason: '' };
  const noopActions = { saveCli: () => {}, testCli: () => {}, scan: () => {} };

  // Option lists per provider & real Select chosenOption trigger resolution (never undefined / blank).
  assert.deepEqual(m.cliEffortOptions('agy', '', m.ui).map(({ value }) => value), ['', 'low', 'medium', 'high', 'xhigh', 'max']);
  assert.deepEqual(m.cliEffortOptions('codex', '', m.ui).map(({ value }) => value), ['', 'low', 'medium', 'high', 'xhigh']);
  assert.equal(m.chosenOption(flattenOptions(m.cliEffortOptions('agy', 'xhigh', m.ui)), 'xhigh')?.label, '极高');
  assert.equal(m.chosenOption(flattenOptions(m.cliEffortOptions('agy', 'max', m.ui)), 'max')?.label, '最高');
  assert.equal(m.chosenOption(flattenOptions(m.cliEffortOptions('codex', 'xhigh', m.ui)), 'xhigh')?.label, '极高');
  assert.equal(m.chosenOption(flattenOptions(m.cliEffortOptions('codex', 'custom-tier', m.ui)), 'custom-tier')?.label, 'custom-tier');

  // Rendered select carries the selected option for TUI-saved xhigh / max / unknown values, and codex omits max.
  const agyXhighZh = render(h(m.DesktopCliCard, { providers: [READY_AGY], mode: 'agy', agy: { model: '', effort: 'xhigh' }, codex: {}, actions: noopActions, working: '' }), 'zh');
  assert.match(agyXhighZh, /<option value="xhigh" selected="">极高<\/option>/);
  assert.match(agyXhighZh, /<option value="max">最高<\/option>/);

  const agyMaxZh = render(h(m.DesktopCliCard, { providers: [READY_AGY], mode: 'agy', agy: { model: '', effort: 'max' }, codex: {}, actions: noopActions, working: '' }), 'zh');
  assert.match(agyMaxZh, /<option value="max" selected="">最高<\/option>/);

  const codexXhighEn = render(h(m.DesktopCliCard, { providers: [READY_CODEX], mode: 'codex', agy: {}, codex: { model: '', effort: 'xhigh' }, actions: noopActions, working: '' }), 'en');
  assert.match(codexXhighEn, /<option value="xhigh" selected="">Extra high<\/option>/);
  assert.doesNotMatch(codexXhighEn, /<option value="max"/);
  assert.doesNotMatch(codexXhighEn.replace(/<[^>]+>/g, ' '), HAN_RE);

  const codexUnknownZh = render(h(m.DesktopCliCard, { providers: [READY_CODEX], mode: 'codex', agy: {}, codex: { model: '', effort: 'custom-tier' }, actions: noopActions, working: '' }), 'zh');
  assert.match(codexUnknownZh, /<option value="custom-tier" selected="">custom-tier<\/option>/);

  // Interactive save flow: selecting xhigh sends payload.effort === 'xhigh' to saveCli.
  const interactive = await loadInteractiveUi(`
    export { default as DesktopCliCard } from './ui/desktop/DesktopCliCard.jsx';
  `);
  await withBrowserGlobals(async () => {
    const saved = [];
    const mounted = interactive.mount(() => interactive.React.createElement(interactive.exports.DesktopCliCard, {
      providers: [READY_AGY],
      mode: 'agy',
      agy: { model: '', effort: '' },
      codex: {},
      actions: {
        saveCli: async (id, payload) => { saved.push({ id, payload }); return { ok: true }; },
        testCli: async () => ({ ok: true }),
        scan: async () => {},
      },
      working: '',
    }));
    try {
      const selects = mounted.findAll((node) => typeof node.props?.onChange === 'function' && Array.isArray(node.props?.options) && node.props.options.some((o) => o.value === 'xhigh'));
      assert.equal(selects.length, 1, 'effort Select exposes xhigh option for agy');
      await mounted.act(() => selects[0].props.onChange('xhigh'));
      const saveBtn = mounted.find((node) => node.type === 'button' && mounted.text(node).includes('保存 agy 设置'));
      assert.ok(saveBtn, 'changing effort enables Save button');
      await mounted.act(() => click(saveBtn));
      assert.equal(saved.length, 1);
      assert.equal(saved[0].id, 'agy');
      assert.equal(saved[0].payload.effort, 'xhigh');
    } finally {
      mounted.unmount();
    }
  });
});

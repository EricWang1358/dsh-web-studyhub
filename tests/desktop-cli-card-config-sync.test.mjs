/* Behavioral DOM regression tests for ReadyCliCard external config & mode synchronization (#2408).
   Covers untouched external updates, post-save recovery, unrelated re-renders preserving dirty edits,
   per-provider dirty reset vs preservation, provider switching + failed saves, external mode sync,
   and end-to-end DesktopSetupBody recoverConfig wiring. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { click, loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

const READY_AGY = {
  id: 'agy',
  name: 'Antigravity CLI (agy)',
  supported: true,
  status: 'ready',
  version: 'v1.4.0',
  executablePath: '/usr/local/bin/agy',
  models: [
    { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' },
    { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash' },
  ],
};

const READY_CODEX = {
  id: 'codex',
  name: 'Codex CLI',
  supported: true,
  status: 'ready',
  version: 'v0.42.0',
  executablePath: '/usr/local/bin/codex',
  models: [
    { id: 'gpt-5', name: 'GPT-5' },
    { id: 'gpt-5.2', name: 'GPT-5.2' },
    { id: 'o3', name: 'o3' },
  ],
};

const isSelectWith = (node, value) => typeof node.props?.onChange === 'function'
  && Array.isArray(node.props?.options)
  && node.props.options.some((opt) => opt.value === value);

function controlsOf(mounted) {
  const card = mounted.find((n) => n.props && 'data-desktop-cli-selected' in n.props);
  const modelSelect = mounted.find((n) => isSelectWith(n, '') && n.props.options.some((o) => o.value === 'gemini-2.5-pro' || o.value === 'gpt-5'));
  const effortSelect = mounted.find((n) => isSelectWith(n, 'high') && isSelectWith(n, 'low'));
  const prewarmWrap = mounted.find((n) => n.props && 'data-desktop-agy-prewarm' in n.props);
  const prewarmControl = mounted.find((n) => isSelectWith(n, 'after-use') && isSelectWith(n, 'always'));
  const switcher = mounted.find((n) => isSelectWith(n, 'agy') && isSelectWith(n, 'codex'));
  const primaryBtn = mounted.find((n) => n.type === 'button' && /启用本机|保存 .+ 设置/.test(mounted.text(n)));
  const testBtn = mounted.find((n) => n.type === 'button' && mounted.text(n).trim() === '测试连通');
  return { card, modelSelect, effortSelect, prewarmWrap, prewarmControl, switcher, primaryBtn, testBtn };
}

test('#2408 ReadyCliCard syncs untouched card immediately on external configs change without false dirty state', async () => {
  const ui = await loadInteractiveUi(`
    export { default as DesktopCliCard } from './ui/desktop/DesktopCliCard.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const h = ui.React.createElement;

  await withBrowserGlobals(async () => {
    ui.exports.setUiLanguage('zh');
    const tested = [];
    const baseProps = {
      providers: [READY_AGY, READY_CODEX],
      mode: 'agy',
      agy: { model: 'gemini-2.5-pro', effort: 'high', prewarm: 'always' },
      codex: { model: 'gpt-5', effort: 'medium' },
      actions: {
        saveCli: async () => ({ ok: true }),
        testCli: async (id, payload) => { tested.push({ id, payload }); return { ok: true, latencyMs: 5, message: 'OK' }; },
        scan: async () => {},
        openCli: async () => ({ ok: true }),
      },
      working: '',
    };

    const mounted = ui.mount((props = baseProps) => h(ui.exports.DesktopCliCard, props));
    try {
      let c = controlsOf(mounted);
      assert.equal(c.modelSelect.props.value, 'gemini-2.5-pro');
      assert.equal(c.effortSelect.props.value, 'high');
      assert.equal(c.prewarmWrap.props['data-desktop-agy-prewarm'], 'always');
      assert.equal(mounted.text(c.primaryBtn).trim(), '已启用本机 agy');
      assert.equal(c.primaryBtn.props.disabled, true);

      // External config recovery resets agy to defaults and updates codex
      mounted.rerender(() => h(ui.exports.DesktopCliCard, {
        ...baseProps,
        agy: { model: '', effort: '', prewarm: 'after-use' },
        codex: { model: 'o3', effort: 'xhigh' },
      }));

      c = controlsOf(mounted);
      assert.equal(c.modelSelect.props.value, '', 'agy model must reflect recovered default');
      assert.equal(c.effortSelect.props.value, '', 'agy effort must reflect recovered default');
      assert.equal(c.prewarmWrap.props['data-desktop-agy-prewarm'], 'after-use', 'agy prewarm must reflect recovered default');
      assert.equal(mounted.text(c.primaryBtn).trim(), '已启用本机 agy', 'recovered card must not falsely show dirty Save label');
      assert.equal(c.primaryBtn.props.disabled, true, 'recovered untouched card must have dirty === false');

      // Switch to codex and confirm codex also synced to external reload
      await mounted.act(() => c.switcher.props.onChange('codex'));
      c = controlsOf(mounted);
      assert.equal(c.modelSelect.props.value, 'o3', 'codex model must reflect external update');
      assert.equal(c.effortSelect.props.value, 'xhigh', 'codex effort must reflect external update');
      await mounted.act(() => click(c.testBtn));
      assert.equal(tested.at(-1).id, 'codex');
      assert.equal(tested.at(-1).payload.model, 'o3');
      assert.equal(tested.at(-1).payload.effort, 'xhigh');
    } finally {
      mounted.unmount();
    }
  });
});

test('#2408 ReadyCliCard reflects external recovery after user saved edits (and does not resurrect on A -> B -> A)', async () => {
  const ui = await loadInteractiveUi(`
    export { default as DesktopCliCard } from './ui/desktop/DesktopCliCard.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const h = ui.React.createElement;

  await withBrowserGlobals(async () => {
    ui.exports.setUiLanguage('zh');
    let currentProps;
    let mounted;
    const savedCalls = [];

    const makeProps = (agy) => ({
      providers: [READY_AGY],
      mode: 'agy',
      agy,
      codex: {},
      actions: {
        saveCli: async (id, payload) => {
          savedCalls.push({ id, payload });
          const nextAgy = { model: payload.model, effort: payload.effort, prewarm: payload.prewarm };
          currentProps = makeProps(nextAgy);
          mounted.rerender(() => h(ui.exports.DesktopCliCard, currentProps));
          return { mode: 'agy', agy: nextAgy };
        },
        testCli: async () => ({ ok: true, latencyMs: 5, message: 'OK' }),
        scan: async () => {},
        openCli: async () => ({ ok: true }),
      },
      working: '',
    });

    currentProps = makeProps({ model: '', effort: '', prewarm: 'after-use' });
    mounted = ui.mount(() => h(ui.exports.DesktopCliCard, currentProps));
    try {
      let c = controlsOf(mounted);
      await mounted.act(() => c.modelSelect.props.onChange('gemini-2.5-pro'));
      await mounted.act(() => controlsOf(mounted).effortSelect.props.onChange('high'));
      await mounted.act(() => controlsOf(mounted).prewarmControl.props.onChange('always'));

      c = controlsOf(mounted);
      assert.equal(mounted.text(c.primaryBtn).trim(), '保存 agy 设置');
      assert.equal(c.primaryBtn.props.disabled, false);

      await mounted.act(() => click(c.primaryBtn));
      assert.equal(savedCalls.length, 1);

      c = controlsOf(mounted);
      assert.equal(c.modelSelect.props.value, 'gemini-2.5-pro');
      assert.equal(c.effortSelect.props.value, 'high');
      assert.equal(c.prewarmWrap.props['data-desktop-agy-prewarm'], 'always');
      assert.equal(c.primaryBtn.props.disabled, true);

      // Later external recovery resets agy back to original default values (A -> B -> A)
      currentProps = makeProps({ model: '', effort: '', prewarm: 'after-use' });
      mounted.rerender(() => h(ui.exports.DesktopCliCard, currentProps));

      c = controlsOf(mounted);
      assert.equal(c.modelSelect.props.value, '', 'previous saved model must not stick after recovery');
      assert.equal(c.effortSelect.props.value, '', 'previous saved effort must not stick after recovery');
      assert.equal(c.prewarmWrap.props['data-desktop-agy-prewarm'], 'after-use', 'previous saved prewarm must not stick after recovery');
      assert.equal(mounted.text(c.primaryBtn).trim(), '已启用本机 agy');
      assert.equal(c.primaryBtn.props.disabled, true);
    } finally {
      mounted.unmount();
    }
  });
});

test('#2408 ReadyCliCard preserves dirty agy edit across unrelated re-renders and sibling codex config changes', async () => {
  const ui = await loadInteractiveUi(`
    export { default as DesktopCliCard } from './ui/desktop/DesktopCliCard.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const h = ui.React.createElement;

  await withBrowserGlobals(async () => {
    ui.exports.setUiLanguage('zh');
    const baseProps = {
      providers: [READY_AGY, READY_CODEX],
      mode: 'agy',
      agy: { model: 'gemini-2.5-pro', effort: 'low', prewarm: 'after-use' },
      codex: { model: 'gpt-5', effort: 'medium' },
      actions: { saveCli: async () => ({ ok: true }), testCli: async () => ({ ok: true }), scan: async () => {}, openCli: async () => ({ ok: true }) },
      working: '',
      scanState: null,
      refreshState: null,
    };

    const mounted = ui.mount((props = baseProps) => h(ui.exports.DesktopCliCard, props));
    try {
      await mounted.act(() => controlsOf(mounted).modelSelect.props.onChange('gemini-2.5-flash'));
      await mounted.act(() => controlsOf(mounted).effortSelect.props.onChange('max'));
      await mounted.act(() => controlsOf(mounted).prewarmControl.props.onChange('off'));

      // Unrelated re-render: new object refs, working/scanState/refreshState/readyProviders/codex all change, agy values unchanged
      mounted.rerender(() => h(ui.exports.DesktopCliCard, {
        ...baseProps,
        providers: [{ ...READY_AGY, version: 'v1.4.1' }, { ...READY_CODEX, version: 'v0.43.0' }],
        agy: { model: 'gemini-2.5-pro', effort: 'low', prewarm: 'after-use' },
        codex: { model: 'gpt-5.2', effort: 'xhigh' },
        working: 'scan',
        scanState: { status: 'scanning', kind: 'manual', readyCount: 0, providers: [], message: '' },
        refreshState: { status: 'refreshing', label: 'agy', message: '' },
      }));

      let c = controlsOf(mounted);
      assert.equal(c.modelSelect.props.value, 'gemini-2.5-flash', 'dirty agy model must survive unrelated re-render');
      assert.equal(c.effortSelect.props.value, 'max', 'dirty agy effort must survive unrelated re-render');
      assert.equal(c.prewarmWrap.props['data-desktop-agy-prewarm'], 'off', 'dirty agy prewarm must survive unrelated re-render');
      assert.equal(mounted.text(c.primaryBtn).trim(), '保存 agy 设置');

      // Unlock and switch to codex: codex picked up its external update cleanly
      mounted.rerender(() => h(ui.exports.DesktopCliCard, {
        ...baseProps,
        agy: { model: 'gemini-2.5-pro', effort: 'low', prewarm: 'after-use' },
        codex: { model: 'gpt-5.2', effort: 'xhigh' },
        working: '',
      }));
      await mounted.act(() => controlsOf(mounted).switcher.props.onChange('codex'));
      c = controlsOf(mounted);
      assert.equal(c.modelSelect.props.value, 'gpt-5.2');
      assert.equal(c.effortSelect.props.value, 'xhigh');
    } finally {
      mounted.unmount();
    }
  });
});

test('#2408 ReadyCliCard resets dirty provider whose own saved config changed externally while keeping other provider dirty draft', async () => {
  const ui = await loadInteractiveUi(`
    export { default as DesktopCliCard } from './ui/desktop/DesktopCliCard.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const h = ui.React.createElement;

  await withBrowserGlobals(async () => {
    ui.exports.setUiLanguage('zh');
    const baseProps = {
      providers: [READY_AGY, READY_CODEX],
      mode: 'agy',
      agy: { model: 'gemini-2.5-pro', effort: 'high', prewarm: 'always' },
      codex: { model: 'gpt-5', effort: 'medium' },
      actions: { saveCli: async () => ({ ok: true }), testCli: async () => ({ ok: true }), scan: async () => {}, openCli: async () => ({ ok: true }) },
      working: '',
    };

    const mounted = ui.mount((props = baseProps) => h(ui.exports.DesktopCliCard, props));
    try {
      // Dirty edit on agy
      await mounted.act(() => controlsOf(mounted).modelSelect.props.onChange('gemini-2.5-flash'));
      await mounted.act(() => controlsOf(mounted).effortSelect.props.onChange('low'));
      // Switch to codex and make dirty edit on codex
      await mounted.act(() => controlsOf(mounted).switcher.props.onChange('codex'));
      await mounted.act(() => controlsOf(mounted).modelSelect.props.onChange('o3'));
      await mounted.act(() => controlsOf(mounted).effortSelect.props.onChange('xhigh'));
      // Switch back to agy
      await mounted.act(() => controlsOf(mounted).switcher.props.onChange('agy'));

      // External update changes configs.agy ONLY (e.g. recovery), leaving configs.codex unchanged
      mounted.rerender(() => h(ui.exports.DesktopCliCard, {
        ...baseProps,
        agy: { model: '', effort: '', prewarm: 'after-use' },
        codex: { model: 'gpt-5', effort: 'medium' },
      }));

      let c = controlsOf(mounted);
      assert.equal(c.modelSelect.props.value, '', 'dirty agy draft must reset when configs.agy changes externally');
      assert.equal(c.effortSelect.props.value, '', 'dirty agy effort must reset when configs.agy changes externally');
      assert.equal(c.prewarmWrap.props['data-desktop-agy-prewarm'], 'after-use');
      assert.equal(c.primaryBtn.props.disabled, true, 'reset agy must have dirty === false');

      // Codex dirty draft must remain preserved because configs.codex did NOT change
      await mounted.act(() => c.switcher.props.onChange('codex'));
      c = controlsOf(mounted);
      assert.equal(c.modelSelect.props.value, 'o3', 'codex dirty model must remain preserved');
      assert.equal(c.effortSelect.props.value, 'xhigh', 'codex dirty effort must remain preserved');

      // Returning configs.agy back to original value (A -> B -> A) must NOT resurrect abandoned dirty edit
      await mounted.act(() => c.switcher.props.onChange('agy'));
      mounted.rerender(() => h(ui.exports.DesktopCliCard, {
        ...baseProps,
        agy: { model: 'gemini-2.5-pro', effort: 'high', prewarm: 'always' },
        codex: { model: 'gpt-5', effort: 'medium' },
      }));
      c = controlsOf(mounted);
      assert.equal(c.modelSelect.props.value, 'gemini-2.5-pro', 'abandoned dirty draft must never resurrect on A -> B -> A');
      assert.equal(c.effortSelect.props.value, 'high');
      assert.equal(c.primaryBtn.props.disabled, true);
    } finally {
      mounted.unmount();
    }
  });
});

test('#2408 ReadyCliCard preserves unsaved edits across provider switches and failed saveCli calls', async () => {
  const ui = await loadInteractiveUi(`
    export { default as DesktopCliCard } from './ui/desktop/DesktopCliCard.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const h = ui.React.createElement;

  await withBrowserGlobals(async () => {
    ui.exports.setUiLanguage('zh');
    let saveAttempts = 0;
    const props = {
      providers: [READY_AGY, READY_CODEX],
      mode: 'agy',
      agy: { model: '', effort: '', prewarm: 'after-use' },
      codex: { model: '', effort: '' },
      actions: {
        saveCli: async () => { saveAttempts += 1; return null; }, // simulated failure
        testCli: async () => ({ ok: true }),
        scan: async () => {},
        openCli: async () => ({ ok: true }),
      },
      working: '',
    };

    const mounted = ui.mount(() => h(ui.exports.DesktopCliCard, props));
    try {
      await mounted.act(() => controlsOf(mounted).modelSelect.props.onChange('gemini-2.5-pro'));
      await mounted.act(() => controlsOf(mounted).effortSelect.props.onChange('high'));
      await mounted.act(() => controlsOf(mounted).switcher.props.onChange('codex'));
      await mounted.act(() => controlsOf(mounted).modelSelect.props.onChange('gpt-5'));
      await mounted.act(() => controlsOf(mounted).effortSelect.props.onChange('xhigh'));

      // Switch back to agy and fail Save
      await mounted.act(() => controlsOf(mounted).switcher.props.onChange('agy'));
      let c = controlsOf(mounted);
      assert.equal(c.modelSelect.props.value, 'gemini-2.5-pro');
      assert.equal(c.effortSelect.props.value, 'high');

      await mounted.act(() => click(c.primaryBtn));
      assert.equal(saveAttempts, 1);

      c = controlsOf(mounted);
      assert.equal(c.modelSelect.props.value, 'gemini-2.5-pro', 'failed save must keep agy dirty model');
      assert.equal(c.effortSelect.props.value, 'high', 'failed save must keep agy dirty effort');
      assert.equal(mounted.text(c.primaryBtn).trim(), '保存 agy 设置');
      assert.equal(c.primaryBtn.props.disabled, false);

      // Switch back to codex: codex unsaved edits also intact
      await mounted.act(() => c.switcher.props.onChange('codex'));
      c = controlsOf(mounted);
      assert.equal(c.modelSelect.props.value, 'gpt-5');
      assert.equal(c.effortSelect.props.value, 'xhigh');
    } finally {
      mounted.unmount();
    }
  });
});

test('#2408 ReadyCliCard syncs selectedId on external CLI mode change while preserving manual switches and non-CLI mode transitions', async () => {
  const ui = await loadInteractiveUi(`
    export { default as DesktopCliCard } from './ui/desktop/DesktopCliCard.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const h = ui.React.createElement;

  await withBrowserGlobals(async () => {
    ui.exports.setUiLanguage('zh');
    const baseProps = {
      providers: [READY_AGY, READY_CODEX],
      mode: 'codex',
      agy: { model: '', effort: '', prewarm: 'after-use' },
      codex: { model: 'gpt-5', effort: 'high' },
      actions: { saveCli: async () => ({ ok: true }), testCli: async () => ({ ok: true }), scan: async () => {}, openCli: async () => ({ ok: true }) },
      working: '',
    };

    const mounted = ui.mount((props = baseProps) => h(ui.exports.DesktopCliCard, props));
    try {
      assert.equal(controlsOf(mounted).card.props['data-desktop-cli-selected'], 'codex');

      // External mode change: codex -> agy switches selection to agy
      mounted.rerender(() => h(ui.exports.DesktopCliCard, { ...baseProps, mode: 'agy' }));
      assert.equal(controlsOf(mounted).card.props['data-desktop-cli-selected'], 'agy', 'external mode change to ready CLI provider must sync selection');

      // Manual click to codex while mode stays agy
      await mounted.act(() => controlsOf(mounted).switcher.props.onChange('codex'));
      assert.equal(controlsOf(mounted).card.props['data-desktop-cli-selected'], 'codex');

      // Unrelated re-render with mode still agy must keep manual selection on codex
      mounted.rerender(() => h(ui.exports.DesktopCliCard, { ...baseProps, mode: 'agy', working: 'scan' }));
      assert.equal(controlsOf(mounted).card.props['data-desktop-cli-selected'], 'codex', 'manual switcher choice must survive unrelated re-render');

      // Switching mode to non-CLI 'openai' keeps current CLI tab without jarring jump
      mounted.rerender(() => h(ui.exports.DesktopCliCard, { ...baseProps, mode: 'openai', working: '' }));
      assert.equal(controlsOf(mounted).card.props['data-desktop-cli-selected'], 'codex');
      assert.equal(mounted.text(controlsOf(mounted).primaryBtn).trim(), '一键启用本机 codex');

      // External mode change from 'openai' -> 'agy' syncs selection to newly active 'agy'
      mounted.rerender(() => h(ui.exports.DesktopCliCard, { ...baseProps, mode: 'agy', working: '' }));
      assert.equal(controlsOf(mounted).card.props['data-desktop-cli-selected'], 'agy');
    } finally {
      mounted.unmount();
    }
  });
});

test('#2408 DesktopSetupBody recoverConfig resets mounted ReadyCliCard fields to recovered defaults', async () => {
  const ui = await loadInteractiveUi(`
    export { DesktopSetupBody, createDesktopConfigActions } from './ui/desktop/DesktopModelSetup.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const h = ui.React.createElement;

  await withBrowserGlobals(async () => {
    ui.exports.setUiLanguage('zh');
    let config = {
      mode: 'agy',
      providers: [READY_AGY, READY_CODEX],
      agy: { model: 'gemini-2.5-pro', effort: 'high', prewarm: 'always' },
      codex: { model: 'gpt-5', effort: 'medium' },
      openai: { providerId: 'custom', baseUrl: '', model: '', hasKey: false, keyLast4: '' },
      configPath: '/tmp/desktop.json',
      configProblem: { code: 'config-corrupt', path: '/tmp/desktop.json' },
      effective: { ready: true },
    };
    const recoveredConfig = {
      ...config,
      mode: 'openai',
      agy: { model: '', effort: '', prewarm: 'after-use' },
      codex: { model: '', effort: '' },
      configProblem: null,
      effective: { ready: false },
    };

    let mounted;
    const actions = ui.exports.createDesktopConfigActions({
      call: async (action) => {
        assert.equal(action, 'desktop.config.recover');
        return { recovered: true, backupPath: '/tmp/desktop.json.corrupt-1.bak', config: recoveredConfig };
      },
      refresh: async () => {},
      setConfig: (next) => {
        config = next;
        mounted.rerender(() => h(ui.exports.DesktopSetupBody, {
          config, actions, working: '', error: '', onDismissError: () => {}, compact: false,
        }));
      },
      setError: () => {},
      setWorking: () => {},
    });

    mounted = ui.mount(() => h(ui.exports.DesktopSetupBody, {
      config, actions, working: '', error: '', onDismissError: () => {}, compact: false,
    }));
    try {
      let c = controlsOf(mounted);
      assert.equal(c.modelSelect.props.value, 'gemini-2.5-pro');
      assert.equal(c.effortSelect.props.value, 'high');
      assert.equal(c.prewarmWrap.props['data-desktop-agy-prewarm'], 'always');

      const recoverBtn = mounted.find((n) => n.type === 'button' && mounted.text(n).includes('备份并重置配置'));
      assert.ok(recoverBtn);
      await mounted.act(() => click(recoverBtn));

      c = controlsOf(mounted);
      assert.equal(c.modelSelect.props.value, '', 'DesktopSetupBody recoverConfig must reset mounted CLI card model');
      assert.equal(c.effortSelect.props.value, '', 'DesktopSetupBody recoverConfig must reset mounted CLI card effort');
      assert.equal(c.prewarmWrap.props['data-desktop-agy-prewarm'], 'after-use', 'DesktopSetupBody recoverConfig must reset agy prewarm');
    } finally {
      mounted.unmount();
    }
  });
});

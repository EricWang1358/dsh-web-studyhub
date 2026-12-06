import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { createDesktopHost } from '../packages/studyhub-desktop/application/desktop-host.js';
import { createProviderDiscovery } from '../packages/studyhub-desktop/application/provider-discovery.js';
import { createOpenAiCompleteAdapter } from '../packages/studyhub-desktop/adapters/http/openai-adapter.mjs';
import { createInProcessJobExecutor } from '../packages/studyhub-desktop/adapters/runtime/job-executor.mjs';
import { createConfigStore } from '../packages/studyhub-desktop/adapters/storage/config-store.mjs';
import {
  normalizeDesktopConfig,
  resolveEffectiveModel,
} from '../packages/studyhub-desktop/domain/config-policy.js';
import { registerHostConcurrencyCap } from '../lib/generation-settings.js';
import { click, loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

const noop = () => {};

const uiBundle = await loadInteractiveUi(`
  export { default as DesktopModelSetup, createDesktopConfigActions } from './ui/desktop/DesktopModelSetup.jsx';
  export { default as DesktopOpenAiForm } from './ui/desktop/DesktopOpenAiForm.jsx';
  export { AppContext } from './ui/app/app-context.js';
  export { syncDesktopConcurrency } from './ui/desktop/ipc.js';
  export { setUiLanguage } from './ui/i18n.js';
`);

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createCallTracker(host, { onCall = null } = {}) {
  const inflight = new Set();
  const call = (action, args = {}) => {
    const run = async () => {
      if (onCall) {
        const intercepted = await onCall(action, args);
        if (intercepted !== undefined) return intercepted;
      }
      const answer = await host.call(action, args);
      if (!answer.ok) {
        throw Object.assign(new Error(answer.error || `${action} failed`), { code: answer.code });
      }
      return answer.value;
    };
    const promise = run();
    inflight.add(promise);
    promise.finally(() => inflight.delete(promise)).catch(() => {});
    return promise;
  };
  const waitSettled = async (flush) => {
    for (let round = 0; round < 32; round += 1) {
      if (flush) await flush(4);
      if (inflight.size > 0) {
        await Promise.allSettled([...inflight]);
        continue;
      }
      await new Promise((resolveTurn) => setImmediate(resolveTurn));
      if (flush) await flush(4);
      if (inflight.size === 0) return;
    }
  };
  return { call, waitSettled };
}

async function createIsolatedDesktopEnv({ initialConfig, onCall = null }) {
  const dir = await mkdtemp(join(tmpdir(), 'studyhub-clear-key-'));
  const store = createConfigStore({
    env: { ...process.env, DSH_HOME: join(dir, 'dsh-home') },
    home: join(dir, 'home'),
    documentsDir: join(dir, 'docs'),
  });
  await mkdir(dirname(store.configPath), { recursive: true });
  await writeFile(store.configPath, JSON.stringify(initialConfig), 'utf8');

  const discovery = createProviderDiscovery({
    listCandidates: async (id) => {
      if (id === 'agy') return ['/fake/bin/agy'];
      if (id === 'codex') return ['/fake/bin/codex'];
      return [];
    },
    probeVersion: async (id) => ({ ok: true, version: id === 'agy' ? '1.5.20' : '0.172.0' }),
    listAgyModels: async () => ({
      ok: true,
      unauthenticated: false,
      models: [{ id: 'gemini-4-neon-high', name: 'Gemini 4 Neon' }],
      reason: '',
    }),
    checkCodexAuth: async () => ({ ok: true, authenticated: true, authMethod: 'account', detail: 'Logged in' }),
    listCodexModels: async () => ({
      ok: true,
      models: [{ id: 'gpt-5.4', name: 'GPT-5.4' }],
      reason: '',
    }),
    ttlMs: 60_000,
  });
  await discovery.scan({ force: true });

  const host = await createDesktopHost({
    configStore: store,
    providerDiscovery: discovery,
    openaiComplete: createOpenAiCompleteAdapter(),
    agyComplete: () => undefined,
    codexComplete: () => undefined,
    jobExecutor: createInProcessJobExecutor(),
    openExternal: async () => ({ ok: true }),
    ensureDir: (p) => mkdir(p, { recursive: true }),
    injectedComplete: async () => 'OK',
  });

  const tracker = createCallTracker(host, {
    onCall: async (action, args) => {
      if (action === 'desktop.openai.models') {
        return { models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }] };
      }
      if (onCall) return onCall(action, args);
      return undefined;
    },
  });
  const dispose = async () => {
    registerHostConcurrencyCap(null);
    uiBundle.exports.syncDesktopConcurrency(null);
    await host?.dispose();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  };

  return { dir, store, discovery, host, ...tracker, dispose };
}

for (const cliMode of ['agy', 'codex']) {
  test(`clearing saved OpenAI key in ${cliMode} mode sends { openai: { apiKey: "" } } without mode and preserves CLI state for Desktop & TUI`, async () => {
    const savePayloads = [];
    let refreshBindingCalls = 0;
    const initialConfig = {
      mode: cliMode,
      agy: { executablePath: '/fake/bin/agy', model: 'gemini-4-neon-high', effort: 'medium' },
      codex: { executablePath: '/fake/bin/codex', model: 'gpt-5.4', effort: 'high' },
      openai: {
        providerId: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        apiKey: 'sk-old-secret-1234',
      },
      reasoningEffort: 'high',
    };

    const env = await createIsolatedDesktopEnv({
      initialConfig,
      onCall: async (action, args) => {
        if (action === 'desktop.config.save') savePayloads.push(structuredClone(args));
        return undefined;
      },
    });

    try {
      const { DesktopModelSetup, AppContext, setUiLanguage } = uiBundle.exports;
      const h = uiBundle.React.createElement;
      const core = {
        call: env.call,
        refresh: async () => {},
        refs: { bindingRoot: { current: '' } },
      };

      await withBrowserGlobals(async () => {
        setUiLanguage('zh');
        const mounted = uiBundle.mount(() => h(
          AppContext.Provider,
          {
            value: {
              core,
              connection: {
                refreshBinding: async () => { refreshBindingCalls += 1; },
              },
            },
          },
          h(DesktopModelSetup),
        ));
        try {
          await env.waitSettled(mounted.flush);

          const clearBtn = mounted.find(
            (n) => n.type === 'button' && mounted.text(n) === '清除已保存的密钥',
          );
          assert.ok(clearBtn, 'expected 清除已保存的密钥 button on inactive OpenAI card');

          await mounted.act(() => click(clearBtn));
          await env.waitSettled(mounted.flush);

          assert.equal(
            mounted.find((n) => n.type === 'button' && mounted.text(n) === '清除已保存的密钥'),
            null,
            'clear button disappears once saved key is cleared',
          );
        } finally {
          mounted.unmount();
        }
      });

      // 1. Save payload must omit mode and only clear openai.apiKey
      assert.deepEqual(savePayloads, [{ openai: { apiKey: '' } }]);
      assert.ok(refreshBindingCalls >= 1, 'clearOpenAiKey must trigger binding refresh via onSaveApplied');

      // 2. Persisted desktop.json keeps CLI mode, CLI fields, reasoningEffort, and OpenAI endpoint/model
      const persisted = JSON.parse(await readFile(env.store.configPath, 'utf8'));
      assert.equal(persisted.mode, cliMode);
      assert.deepEqual(persisted.agy, { ...initialConfig.agy, prewarm: 'after-use' });
      assert.deepEqual(persisted.codex, initialConfig.codex);
      assert.equal(persisted.reasoningEffort, 'high');
      assert.equal(persisted.openai.providerId, 'deepseek');
      assert.equal(persisted.openai.baseUrl, 'https://api.deepseek.com');
      assert.equal(persisted.openai.model, 'deepseek-chat');
      assert.equal(persisted.openai.apiKey, '');

      // 3. Desktop host config & binding stay ready on the active CLI
      const afterCfg = (await env.host.call('desktop.config.get', { scan: false })).value;
      const afterBinding = (await env.host.call('binding.get', {})).value;
      assert.equal(afterCfg.mode, cliMode);
      assert.equal(afterCfg.openai.hasKey, false);
      assert.equal(afterCfg.effective.ready, true);
      assert.match(afterCfg.effective.label, cliMode === 'agy' ? /Antigravity CLI · gemini-4-neon-high/ : /Codex CLI · gpt-5\.4/);
      assert.equal(afterCfg.effective.reason, 'ok');
      assert.equal(afterCfg.effective.maxConcurrency, 2);
      assert.equal(afterCfg.effective.defaultConcurrency, 1);
      assert.equal(afterBinding.modelVia.kind, 'cli');
      assert.equal(afterBinding.modelVia.name, cliMode === 'agy' ? 'Antigravity CLI' : 'Codex CLI');
      assert.equal(afterBinding.modelVia.billing, 'account');
      assert.equal(afterBinding.reasoningEffort, 'high');

      // 4. TUI parity: reading the same desktop.json via normalizeDesktopConfig + resolveEffectiveModel stays ready on CLI
      const tuiConfig = normalizeDesktopConfig(persisted);
      const tuiEffective = resolveEffectiveModel(tuiConfig, env.discovery.getCached());
      assert.equal(tuiConfig.mode, cliMode);
      assert.equal(tuiEffective.ready, true);
      assert.equal(tuiEffective.provider, cliMode);
      assert.equal(tuiEffective.reason, 'ok');
    } finally {
      await env.dispose();
    }
  });
}

test('clearing saved OpenAI key in openai mode clears apiKey, keeps mode="openai" (no-credential), and clears catalog', async () => {
  const savePayloads = [];
  const env = await createIsolatedDesktopEnv({
    initialConfig: {
      mode: 'openai',
      openai: {
        providerId: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        apiKey: 'sk-active-secret-5678',
      },
      reasoningEffort: 'medium',
    },
    onCall: async (action, args) => {
      if (action === 'desktop.config.save') savePayloads.push(structuredClone(args));
      return undefined;
    },
  });

  try {
    const { DesktopModelSetup, AppContext, setUiLanguage } = uiBundle.exports;
    const h = uiBundle.React.createElement;
    const core = { call: env.call, refresh: async () => {}, refs: { bindingRoot: { current: '' } } };

    await withBrowserGlobals(async () => {
      setUiLanguage('zh');
      const mounted = uiBundle.mount(() => h(AppContext.Provider, { value: { core } }, h(DesktopModelSetup)));
      try {
        await env.waitSettled(mounted.flush);

        // Fetch OpenAI model catalog first so we can verify clearCatalog() resets it after clearing key.
        const fetchBtn = mounted.find((n) => n.type === 'button' && mounted.text(n) === '拉取模型列表');
        assert.ok(fetchBtn, 'expected 拉取模型列表 button');
        await mounted.act(() => click(fetchBtn));
        await env.waitSettled(mounted.flush);
        assert.ok(
          mounted.find((n) => n.props?.placeholder === '从列表选择模型'),
          'catalog combobox should be visible after fetching models',
        );

        const clearBtn = mounted.find(
          (n) => n.type === 'button' && mounted.text(n) === '清除已保存的密钥',
        );
        assert.ok(clearBtn, 'expected 清除已保存的密钥 button');
        await mounted.act(() => click(clearBtn));
        await env.waitSettled(mounted.flush);

        assert.equal(
          mounted.find((n) => n.props?.placeholder === '从列表选择模型'),
          null,
          'catalog must be cleared after successful key clear',
        );
      } finally {
        mounted.unmount();
      }
    });

    assert.deepEqual(savePayloads, [{ openai: { apiKey: '' } }]);
    const afterCfg = (await env.host.call('desktop.config.get', { scan: false })).value;
    assert.equal(afterCfg.mode, 'openai');
    assert.equal(afterCfg.openai.hasKey, false);
    assert.equal(afterCfg.effective.ready, false);
    assert.equal(afterCfg.effective.reason, 'no-credential');
  } finally {
    await env.dispose();
  }
});

test('clearOpenAiKey failure keeps error inside SecretKeyForm (W1-09), leaves catalog intact, and preserves mode & key', async () => {
  // 1. Unit check on createDesktopConfigActions (W1-09 parity + distinct busy tag)
  let parentError = 'stale parent error';
  const workingTags = [];
  const saveGate = deferred();
  const unitActions = uiBundle.exports.createDesktopConfigActions({
    call: async (op) => {
      if (op === 'desktop.config.save') return saveGate.promise;
      return {};
    },
    refresh: async () => {},
    setConfig: noop,
    setError: (msg) => { parentError = msg; },
    setWorking: (tag) => { workingTags.push(tag); },
  });

  const pendingClear = unitActions.clearOpenAiKey();
  assert.equal(workingTags[0], 'clear-openai-key', 'clearOpenAiKey uses distinct busy tag');
  assert.equal(parentError, '', 'clearOpenAiKey clears stale parent error');
  saveGate.reject(new Error('Disk write failed'));
  await assert.rejects(() => pendingClear, /Disk write failed/);
  assert.equal(parentError, '', 'SecretKeyForm owns clearOpenAiKey error; parent error stays cleared');

  // 2. End-to-end UI failure check inside DesktopModelSetup
  const initialConfig = {
    mode: 'agy',
    agy: { executablePath: '/fake/bin/agy', model: 'gemini-4-neon-high', effort: 'medium' },
    openai: {
      providerId: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      apiKey: 'sk-keep-on-error-9999',
    },
    reasoningEffort: 'high',
  };

  const env = await createIsolatedDesktopEnv({
    initialConfig,
    onCall: async (action) => {
      if (action === 'desktop.config.save') {
        throw Object.assign(new Error('配置文件已损坏，无法保存'), { code: 'config-corrupt' });
      }
      return undefined;
    },
  });

  try {
    const { DesktopModelSetup, AppContext, setUiLanguage } = uiBundle.exports;
    const h = uiBundle.React.createElement;
    const core = { call: env.call, refresh: async () => {}, refs: { bindingRoot: { current: '' } } };

    await withBrowserGlobals(async () => {
      setUiLanguage('zh');
      const mounted = uiBundle.mount(() => h(AppContext.Provider, { value: { core } }, h(DesktopModelSetup)));
      try {
        await env.waitSettled(mounted.flush);

        const fetchBtn = mounted.find((n) => n.type === 'button' && mounted.text(n) === '拉取模型列表');
        await mounted.act(() => click(fetchBtn));
        await env.waitSettled(mounted.flush);
        assert.ok(mounted.find((n) => n.props?.placeholder === '从列表选择模型'));

        const clearBtn = mounted.find(
          (n) => n.type === 'button' && mounted.text(n) === '清除已保存的密钥',
        );
        await mounted.act(() => click(clearBtn));
        await env.waitSettled(mounted.flush);

        const secretFoot = mounted.find((n) => n.props?.className === 'sh-secret__foot');
        assert.ok(secretFoot, 'expected SecretKeyForm footer');
        assert.match(mounted.text(secretFoot), /配置文件已损坏，无法保存/);

        const setupRoot = mounted.find((n) => typeof n.props?.className === 'string' && n.props.className.includes('desktop-setup'));
        const topLevelErrors = (Array.isArray(setupRoot?.props?.children) ? setupRoot.props.children : [setupRoot?.props?.children])
          .filter((child) => child && typeof child === 'object' && child.props?.tone === 'error');
        assert.equal(topLevelErrors.length, 0, 'must not render duplicate parent error alert');

        assert.ok(
          mounted.find((n) => n.props?.placeholder === '从列表选择模型'),
          'catalog must remain intact when clear fails',
        );
      } finally {
        mounted.unmount();
      }
    });

    const persisted = JSON.parse(await readFile(env.store.configPath, 'utf8'));
    assert.equal(persisted.mode, 'agy');
    assert.equal(persisted.openai.apiKey, 'sk-keep-on-error-9999');
  } finally {
    await env.dispose();
  }
});

test('DesktopOpenAiForm keeps backward compatibility when minimal stub actions omit clearOpenAiKey', async () => {
  const { DesktopOpenAiForm, setUiLanguage } = uiBundle.exports;
  const h = uiBundle.React.createElement;
  const savedPayloads = [];

  await withBrowserGlobals(async () => {
    setUiLanguage('zh');
    const mounted = uiBundle.mount(() => h(DesktopOpenAiForm, {
      openai: {
        providerId: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        hasKey: true,
        keyLast4: '1234',
      },
      active: false,
      actions: {
        saveOpenAi: async (draft) => { savedPayloads.push(draft); return {}; },
        testOpenAi: async () => ({ ok: true }),
      },
      working: '',
    }));
    try {
      await mounted.flush(4);
      const clearBtn = mounted.find(
        (n) => n.type === 'button' && mounted.text(n) === '清除已保存的密钥',
      );
      assert.ok(clearBtn, 'expected 清除已保存的密钥 button');
      await mounted.act(() => click(clearBtn));
      await mounted.flush(4);
    } finally {
      mounted.unmount();
    }
  });

  assert.deepEqual(savedPayloads, [{ apiKey: '' }]);
});

test('clearing saved OpenAI key keeps endpoint submit button non-busy while clear button shows busy state', async () => {
  const { DesktopModelSetup, AppContext, setUiLanguage } = uiBundle.exports;
  const h = uiBundle.React.createElement;
  const saveGate = deferred();
  const initial = {
    mode: 'agy',
    providers: [{ id: 'agy', name: 'Antigravity CLI', supported: true, status: 'ready', models: [] }],
    providersState: 'fresh',
    agy: { executablePath: '/fake/bin/agy', model: 'gemini-4-neon-high', effort: 'medium' },
    codex: { executablePath: '', model: '', effort: '' },
    openai: {
      providerId: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      hasKey: true,
      keyLast4: '1234',
    },
    reasoningEffort: 'high',
    effective: { ready: true, label: 'Antigravity CLI · gemini-4-neon-high', reason: 'ok', maxConcurrency: 2, defaultConcurrency: 1 },
  };
  const core = {
    call: async (action, args) => {
      if (action === 'desktop.config.get') return initial;
      if (action === 'desktop.config.save') {
        assert.deepEqual(args, { openai: { apiKey: '' } });
        return saveGate.promise;
      }
      return {};
    },
    refresh: async () => {},
    refs: { bindingRoot: { current: '' } },
  };

  await withBrowserGlobals(async () => {
    setUiLanguage('zh');
    const mounted = uiBundle.mount(() => h(AppContext.Provider, { value: { core } }, h(DesktopModelSetup)));
    try {
      await mounted.flush(4);
      const clearBtn = mounted.find((n) => n.type === 'button' && mounted.text(n) === '清除已保存的密钥');
      const endpointBtn = mounted.find((n) => n.type === 'button' && mounted.text(n) === '切换并使用 API Key');
      assert.ok(clearBtn && endpointBtn);

      await mounted.act(() => click(clearBtn));
      await mounted.flush(2);

      const busyClearBtn = mounted.find((n) => n.type === 'button' && mounted.text(n) === '清除已保存的密钥');
      const liveEndpointBtn = mounted.find((n) => n.type === 'button' && mounted.text(n) === '切换并使用 API Key');
      assert.equal(busyClearBtn?.props?.['aria-busy'], true, 'clear button must show aria-busy while clearOpenAiKey is in flight');
      assert.equal(liveEndpointBtn?.props?.['aria-busy'], undefined, 'endpoint submit button must NOT spin while clearing key');

      saveGate.resolve({
        ...initial,
        openai: { ...initial.openai, hasKey: false, keyLast4: '' },
      });
      await mounted.flush(4);
    } finally {
      mounted.unmount();
    }
  });
});

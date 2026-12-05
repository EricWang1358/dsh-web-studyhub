import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { render } from 'ink';
import React from 'react';
import { register } from 'tsx/esm/api';
import { createVirtualTty, disposeTerminalPool } from './helpers/virtual-tty.mjs';

const unregister = register();
const { SettingsView } = await import('../src/views/settings/SettingsView.tsx');
const { useTuiStore } = await import('../src/state/store.ts');
after(() => { unregister(); disposeTerminalPool(); });

function openModelsTab(t, language, call, overrideConfig) {
  const tty = createVirtualTty(67, 20);
  useTuiStore.getState().setPreferences({ language, asciiMode: true });
  const config = overrideConfig ?? {
    mode: 'openai',
    openai: { providerId: 'custom', baseUrl: 'https://model.example/v1', model: 'saved-model', hasKey: true, keyLast4: '1234' },
    providers: [],
  };
  useTuiStore.setState({ desktopConfig: config });
  const instance = render(React.createElement(SettingsView, {
    host: {
      getConfig: () => config,
      call: async (action, args) => {
        if (action === 'desktop.config.get') return { ok: true, value: config };
        if (action === 'binding.get') return { ok: false };
        return call(action, args);
      },
    },
    width: 57, height: 18, isActive: true,
  }), { stdin: tty.stdin, stdout: tty.stdout, stderr: tty.stderr, interactive: true, exitOnCtrlC: false, patchConsole: false });
  t.after(() => { instance.unmount(); tty.dispose(); });
  return tty;
}

test('67×20 OpenAI form fetches, filters and fills Model ID without saving', async (t) => {
  const calls = [];
  const tty = openModelsTab(t, 'zh', async (action, args) => {
    calls.push({ action, args });
    return { ok: true, value: { models: [
      { id: 'saved-model', name: 'Current model' },
      ...Array.from({ length: 25 }, (_item, i) => ({ id: 'catalog-' + i, name: 'Catalog model ' + i })),
      { id: 'hy4-flash-free', name: 'Hy Flash' },
    ] } };
  });
  await tty.waitFor(/提供方与预设/);
  tty.send('\x1b[C');
  const settings = await tty.waitFor(/\[m\] 拉取模型/);
  tty.assertHealthyScreen(settings, 67, 20);
  tty.send('m');
  const catalog = await tty.waitFor(/27 个模型/);
  tty.assertHealthyScreen(catalog, 67, 20);
  assert.match(catalog, />\s+saved-model/);
  assert.match(catalog, /\/ 筛选/);
  assert.match(catalog, /esc x/);
  tty.send('/');
  await tty.waitFor(/模型 ID 或名称/);
  for (const key of 'hy4') tty.send(key);
  await tty.waitFor(/1 个模型|hy4-flash-free/);
  tty.send('\r');
  await tty.waitFor(/1 个模型/);
  tty.send('\r');
  await tty.waitFor((screen) => /Model ID\s+hy4-flash-free/.test(screen));
  assert.deepEqual(calls.map(({ action, args }) => ({ action, openai: args.openai })), [
    { action: 'desktop.openai.models', openai: { baseUrl: 'https://model.example/v1' } },
  ]);
});

test('67×20 model picker shows request failure and aborts retry on Escape', async (t) => {
  let signal;
  let calls = 0;
  const tty = openModelsTab(t, 'en', async (_action, args) => {
    calls++;
    if (calls === 1) return { ok: false, error: { code: 'model-list-permission', message: 'Check the API key and model-list permission.' } };
    signal = args.signal;
    return new Promise((resolve) => {
      signal.addEventListener('abort', () => resolve({ ok: true, value: { models: [] } }), { once: true });
    });
  });
  await tty.waitFor(/Routes & Presets/);
  tty.send('\x1b[C');
  await tty.waitFor(/\[m\] Fetch Models/);
  tty.send('m');
  const failure = await tty.waitFor(/model-list permission/);
  tty.assertHealthyScreen(failure, 67, 20);
  assert.match(failure, /r Retry/);
  tty.send('r');
  await tty.waitFor(/Fetching model list/);
  tty.send('\x1b');
  await tty.waitFor(() => signal?.aborted);
  await tty.waitFor((screen) => /Model ID\s+saved-model/.test(screen));
  assert.equal(calls, 2);
});

test('editing the Go preset keeps its provider and typed key when DeepSeek was active', async (t) => {
  const requests = [];
  const deepseekBase = 'https://api.deepseek.com';
  const tty = openModelsTab(t, 'en', async (action, args) => {
    requests.push({ action, args });
    return { ok: true, value: { ok: true, message: 'Go connection OK' } };
  }, {
    mode: 'openai',
    openai: { providerId: 'deepseek', baseUrl: deepseekBase, model: 'deepseek-chat', hasKey: true, keyLast4: '4998' },
    keyFromEnv: true,
    envDetection: { presetId: 'deepseek', baseUrl: deepseekBase, envKey: 'DEEPSEEK_API_KEY', keyLast4: '4998' },
    providers: [],
  });
  await tty.waitFor(/Routes & Presets/);
  tty.send('\x1b[F');
  await tty.waitFor((screen) => /@\s+Custom/.test(screen));
  tty.send('\x1b[A');
  await tty.waitFor((screen) => />\s+@\s+OpenCode Go/.test(screen));
  tty.send('\r');
  const settings = await tty.waitFor(/\[m\] Fetch Models/);
  assert.match(settings, /API Key\s+\(empty/);
  tty.send('j');
  await tty.waitFor(/> API Key/);
  tty.send('\r');
  await tty.waitFor(/\[Editing/);
  tty.send('oc_typed_test_key');
  await tty.waitFor(/\*{17}/);
  tty.send('\r');
  await tty.waitFor(/new key staged/);
  tty.send('j');
  await tty.waitFor(/> Model ID/);
  tty.send('j');
  await tty.waitFor(/> Reasoning Effort/);
  tty.send('\x1b[D');
  await tty.waitFor(/Reasoning Effort\s+max/);
  tty.send('\t');
  await tty.waitFor(/Routes & Presets/);
  tty.send('\r');
  await tty.waitFor(/new key staged/);
  tty.send('t');
  await tty.waitFor(() => requests.some(({ action }) => action === 'desktop.config.test'));
  assert.deepEqual(requests.at(-1).args.openai, {
    providerId: 'opencode-go',
    baseUrl: 'https://opencode.ai/inference/go/openai/v1',
    model: 'hy4-flash',
    apiKey: 'oc_typed_test_key',
  });
  assert.equal(requests.at(-1).args.reasoningEffort, 'max');
});

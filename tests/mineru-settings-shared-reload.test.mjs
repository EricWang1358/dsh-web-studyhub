import test from 'node:test';
import assert from 'node:assert/strict';
import { publicMineruSettings } from '../lib/contexts/audio/mineru-settings.js';
import { click, loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

test('reloading MinerU settings updates both mounted readers through the shared host query', async () => {
  const { exports, React, mount } = await loadInteractiveUi(
    "export { useMineruState } from './ui/use-mineru.js';",
  );
  const { useMineruState } = exports;
  const h = React.createElement;
  const initialUrl = 'https://parser.example.com/api/v4';
  const newUrl = 'https://other.example.com/api/v4';
  const settingsAt = baseUrl => publicMineruSettings({ mode: 'cloud', baseUrl, effectiveBaseUrl: baseUrl });
  const initialSettings = settingsAt(initialUrl);
  const calls = [];
  const call = async (action, args) => {
    calls.push([action, args]);
    return settingsAt(newUrl);
  };

  function Reader({ name, canReload = false }) {
    const { settings, reloadSettings } = useMineruState({
      call,
      initialLocal: { state: 'not-installed' },
      initialSettings,
    });
    return h('section', null,
      h('output', { id: name }, settings.effectiveBaseUrl),
      canReload && h('button', { onClick: reloadSettings }, 'Reload settings'));
  }

  await withBrowserGlobals(async () => {
    const mounted = mount(h(React.Fragment, null,
      h(Reader, { name: 'conversion', canReload: true }),
      h(Reader, { name: 'settings' })));
    const endpoint = (id) => mounted.text(mounted.find(node => node.type === 'output' && node.props.id === id));
    try {
      assert.equal(endpoint('conversion'), initialUrl);
      assert.equal(endpoint('settings'), initialUrl);

      await mounted.act(() => click(mounted.find(node => node.type === 'button')));

      assert.deepEqual(calls, [['mineru.settings.get', {}]]);
      assert.equal(endpoint('settings'), newUrl, 'the other reader shows the new endpoint after one host request');
      assert.equal(endpoint('conversion'), newUrl);
    } finally {
      mounted.unmount();
    }
  });
});

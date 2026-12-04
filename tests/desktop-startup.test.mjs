import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as flushPromises } from 'node:timers/promises';
import { loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

const desktopClient = {
  name: 'desktop-startup-test-client',
  setup(build) {
    build.onResolve({ filter: /^react-dom\/client$/ }, () => ({ path: 'client', namespace: 'desktop-startup-test-client' }));
    build.onLoad({ filter: /.*/, namespace: 'desktop-startup-test-client' }, () => ({
      contents: 'export const createRoot = () => ({ render() {} });',
      loader: 'js',
    }));
  },
};
const firstEndpoint = { baseUrl: 'http://127.0.0.1:56701', token: 'old-token', installFlavor: 'nsis' };
const secondEndpoint = { baseUrl: 'http://127.0.0.1:56702', token: 'new-token', installFlavor: 'nsis' };
const oldConfig = { studyCliPath: 'C:/old/study-cli.mjs', studyNodePath: 'C:/old/node.exe', effective: { maxConcurrency: 4 } };
const newConfig = { studyCliPath: 'C:/new/study-cli.mjs', studyNodePath: 'C:/new/node.exe', effective: { maxConcurrency: 2 } };
const restartEvent = 'desktop-sidecar-restarted';
const crashEvent = 'desktop-sidecar-crashed';

test('desktop startup keeps event subscriptions separate from working RPC and ignores stale bootstrap results', async t => {
  const previousFetch = globalThis.fetch;
  const previousTauri = globalThis.__TAURI_INTERNALS__;
  try {
    await withBrowserGlobals(async () => {
      const ui = await loadInteractiveUi("export { DesktopRoot } from './ui/desktop.jsx';", { plugins: [desktopClient] });

      function mount({ bootstrap, config, subscribe } = {}) {
        const callbacks = new Map(), handlers = new Map(), unsubscriptions = [], requests = [];
        let nextCallback = 0;
        let app = null;
        globalThis.__TAURI_INTERNALS__ = {
          transformCallback(handler) {
            const id = ++nextCallback;
            callbacks.set(id, handler);
            return id;
          },
          unregisterCallback(id) { callbacks.delete(id); },
          async invoke(action, args) {
            if (action === 'get_bootstrap_info') return bootstrap?.() ?? firstEndpoint;
            if (action === 'plugin:event|listen') {
              handlers.set(args.event, callbacks.get(args.handler));
              await subscribe?.(args.event);
              return args.event;
            }
            if (action === 'plugin:event|unlisten') unsubscriptions.push(args.event);
            return undefined;
          },
        };
        globalThis.fetch = async (url, options) => {
          const { action, args } = JSON.parse(options.body);
          const target = { url, action, args, token: options.headers['X-Study-Token'] };
          requests.push(target);
          const value = await (action === 'desktop.config.get' ? config?.(target) ?? oldConfig : target);
          return new Response(JSON.stringify({ ok: true, value }));
        };
        const view = ui.mount(() => ui.React.createElement(ui.exports.DesktopRoot, {
          AppComponent: (props) => { app = props; return ui.React.createElement('p', null, 'Workspace ready'); },
        }));
        return {
          view, requests, unsubscriptions,
          readApp: () => app,
          dispatch: (event, payload) => handlers.get(event)({ payload }),
        };
      }

      await t.test('the workspace mounts while one listener is pending and removes it if it arrives after unmount', async () => {
        const late = Promise.withResolvers();
        const { view, requests, unsubscriptions, readApp } = mount({
          subscribe: event => event === restartEvent ? late.promise : undefined,
        });
        try {
          await view.flush(20);
          assert.match(view.text(), /Workspace ready/);
          assert.deepEqual(requests.map(({ action, args }) => ({ action, args })), [
            { action: 'desktop.config.get', args: { startup: true } },
          ]);
          assert.equal(readApp().host.studyCliPath, oldConfig.studyCliPath);
        } finally {
          view.unmount();
          late.resolve();
          await flushPromises();
        }
        assert.deepEqual(unsubscriptions.sort(), [crashEvent, restartEvent]);
      });

      await t.test('a restart signal before bootstrap uses the newer endpoint and retains the install flavor', async () => {
        const delayedBootstrap = Promise.withResolvers();
        let restarted = false;
        const { view, requests, readApp, dispatch } = mount({
          bootstrap: () => restarted ? secondEndpoint : delayedBootstrap.promise,
        });
        try {
          await view.flush(12);
          restarted = true;
          dispatch(restartEvent, { baseUrl: secondEndpoint.baseUrl, token: secondEndpoint.token });
          await view.flush(20);
          assert.match(view.text(), /Workspace ready/);
          delayedBootstrap.resolve(firstEndpoint);
          await view.flush(20);
          assert.deepEqual(requests.map(({ url, token }) => ({ url, token })), [
            { url: secondEndpoint.baseUrl + '/api/call', token: secondEndpoint.token },
          ]);
          assert.equal(readApp().host.updater.installFlavor, secondEndpoint.installFlavor);
          dispatch(restartEvent, firstEndpoint);
          const reply = await readApp().call('fixture');
          assert.equal(reply.token, firstEndpoint.token, 'the mounted app reuses the new transport after a restart');
        } finally {
          delayedBootstrap.resolve(firstEndpoint);
          view.unmount();
          await flushPromises();
        }
      });

      await t.test('a config response from before a restart cannot update the active workspace', async () => {
        let bootstrap = firstEndpoint;
        const delayedConfig = Promise.withResolvers();
        const { view, readApp, dispatch, requests } = mount({
          bootstrap: () => bootstrap,
          config: ({ token }) => token === firstEndpoint.token ? delayedConfig.promise : newConfig,
        });
        try {
          await view.flush(20);
          assert.equal(requests.length, 1);
          bootstrap = secondEndpoint;
          dispatch(restartEvent, secondEndpoint);
          await view.flush(20);
          assert.match(view.text(), /Workspace ready/);
          assert.equal(readApp().host.studyCliPath, newConfig.studyCliPath);
          delayedConfig.resolve(oldConfig);
          await view.flush(20);
          assert.equal(readApp().host.studyCliPath, newConfig.studyCliPath);
          assert.equal(readApp().host.maxConcurrency, 2);
          assert.equal((await readApp().call('fixture')).token, secondEndpoint.token);
        } finally {
          delayedConfig.resolve(oldConfig);
          view.unmount();
          await flushPromises();
        }
      });

      await t.test('watchdog recovery retries a failed bootstrap, and a config error leaves the workspace usable', async () => {
        let recovered = false;
        const { view, readApp, dispatch } = mount({
          bootstrap: () => recovered ? secondEndpoint : Promise.reject(new Error('Fixture sidecar exited')),
          config: () => Promise.reject(new Error('Fixture config probe failed')),
        });
        try {
          await view.flush(20);
          assert.match(view.text(), /Fixture sidecar exited/);
          assert.doesNotMatch(view.text(), /Workspace ready/);
          recovered = true;
          dispatch(restartEvent, secondEndpoint);
          await view.flush(20);
          assert.match(view.text(), /Workspace ready/);
          assert.equal(readApp().host.studyCliPath, undefined);
          assert.equal((await readApp().call('fixture')).token, secondEndpoint.token);
        } finally {
          view.unmount();
          await flushPromises();
        }
      });
    }, { document: { getElementById: () => null } });
  } finally {
    globalThis.fetch = previousFetch;
    if (previousTauri === undefined) delete globalThis.__TAURI_INTERNALS__;
    else globalThis.__TAURI_INTERNALS__ = previousTauri;
  }
});

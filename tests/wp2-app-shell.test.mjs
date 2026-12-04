import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { click, loadInteractiveUi, textOf, withBrowserGlobals } from './helpers/react-harness.mjs';

const compiled = await build({ stdin: { contents: "export { libraryFolderName } from './ui/app/AppTopbar.jsx';",
  resolveDir: process.cwd(), loader: 'js' }, bundle: true, write: false, platform: 'node', format: 'cjs',
  external: ['react', 'react-dom'], loader: { '.css': 'text' }, logLevel: 'silent' });
const module = { exports: {} };
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
const { libraryFolderName } = module.exports;

test('the library location reads as the folder a learner recognises', () => {
  assert.equal(libraryFolderName('C:\\Users\\me\\Documents\\deepseek-harness\\default-workspace\\.dsh-study'), 'default-workspace');
  assert.equal(libraryFolderName('/home/me/CS1010 Course/.dsh-study'), 'CS1010 Course');
  assert.equal(libraryFolderName('D:\\notes\\library'), 'library');
  assert.equal(libraryFolderName('/srv/study/'), 'study');
  assert.equal(libraryFolderName('C:\\'), 'C:');
});

test('the app shell names the product StudyHub', async () => {
  const appUi = await loadInteractiveUi(`
    export { default as App } from './ui/App.jsx';
    export { appearanceStore } from './ui/use-appearance.js';
    export { liteViewStore, setInterfaceMode } from './ui/use-lite-view.js';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const { App, appearanceStore, liteViewStore, setInterfaceMode, setUiLanguage } = appUi.exports;
  setUiLanguage('zh');
  const store = new Map([['study-settings-category', 'appearance']]);
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancelRaf = globalThis.cancelAnimationFrame;
  const root = '/tmp/wp2-app-shell-test';
  const snapshot = {
    root,
    fingerprint: 'fp-wp2-shell',
    revision: 1,
    contexts: ['system', 'bank', 'study', 'materials', 'authoring', 'generation'],
    courses: [{ id: 'c1', name: '算法导论' }],
    focus: { mode: 'class', course: '算法导论', courseId: 'c1', courses: [{ name: '算法导论' }] },
    sources: [{ id: 's1', title: '分治笔记', text: '归并排序', courses: ['算法导论'] }],
    decks: [{ id: 'd1', title: '算法基础', course: '算法导论', count: 3, available: 3, archived: false }],
    drafts: [],
    runs: [],
    jobs: [],
    settings: {},
    model: { ready: true, label: 'DeepSeek' },
  };
  const call = async (action) => {
    if (action === 'binding.get') return { root, provider: '', model: '' };
    if (action === 'snapshot') return snapshot;
    if (action === 'usage.frequency.status') return { enabled: false, paused: false };
    if (action === 'board.get') return { revision: 1, columns: [], cards: {} };
    if (action === 'dailyPlan.get') return { date: '2026-10-03', tasks: [], budgetMinutes: 30 };
    if (action === 'notebooks.list') return { notebooks: [] };
    if (action === 'coach.profile') return { consent: false, goal: '', summary: '', signals: {} };
    return {};
  };

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => store.set(key, String(value)),
      removeItem: (key) => store.delete(key),
    },
  });
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};

  try {
    setInterfaceMode('full');
    appearanceStore.update({ motion: 'reduced' });
    await withBrowserGlobals(async () => {
      const mounted = appUi.mount(() => appUi.React.createElement(App, { call, host: {} }));
      try {
        await mounted.flush(10);

        assert.doesNotMatch(mounted.text(), /Daily Flashcard/, 'product shell never uses legacy Daily Flashcard branding');

        const brand = () => mounted.find((node) => node.type === 'div' && String(node.props?.className || '').split(/\s+/).includes('brand'));
        assert.ok(brand(), 'sidebar renders .brand');
        assert.match(textOf(brand()), /StudyHub/, 'brand names the product StudyHub');
        const taglineInFull = mounted.find((node) => node.type === 'small', brand());
        assert.ok(taglineInFull && textOf(taglineInFull).trim().length > 0, 'standard mode renders brand tagline <small>');

        const crumbs = mounted.findAll((node) => node.type === 'span' && String(node.props?.className || '').split(/\s+/).includes('crumb'));
        assert.ok(crumbs.length >= 1, 'topbar renders breadcrumb .crumb');
        assert.equal(textOf(crumbs[0]).trim(), 'StudyHub', 'root breadcrumb displays StudyHub');

        await mounted.act(() => setInterfaceMode('minimal'));
        await mounted.flush(6);
        assert.ok(brand(), 'sidebar keeps .brand in minimal mode');
        assert.match(textOf(brand()), /StudyHub/);
        assert.equal(mounted.find((node) => node.type === 'small', brand()), null, 'minimal mode hides brand tagline <small>');

        await mounted.act(() => setInterfaceMode('full'));
        await mounted.flush(6);
        assert.ok(mounted.find((node) => node.type === 'small', brand()), 'switching back to standard mode restores brand tagline');

        const envButton = mounted.find((node) => node.type === 'button' && node.props?.['data-tour'] === 'topbar-environment');
        assert.ok(envButton, 'topbar renders [data-tour="topbar-environment"]');
        await mounted.act(() => click(envButton));
        await mounted.flush(10);

        assert.ok(mounted.find((node) => node.props?.['data-usage-area'] === 'settings'), 'clicking topbar-environment navigates to settings');
        const activeCategory = mounted.find((node) => node.type === 'button' && node.props?.['data-category'] === 'model' && node.props?.['aria-current'] === 'page');
        assert.ok(activeCategory, 'clicking topbar-environment focuses the model settings category instead of the last-used category');
        assert.ok(mounted.find((node) => node.props?.['data-tour'] === 'settings-model'), 'Settings renders the focused settings-model section');
      } finally {
        mounted.unmount();
      }
    });
  } finally {
    appearanceStore.reset();
    liteViewStore.set(false);
    if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage);
    else delete globalThis.localStorage;
    if (prevRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = prevRaf;
    if (prevCancelRaf === undefined) delete globalThis.cancelAnimationFrame;
    else globalThis.cancelAnimationFrame = prevCancelRaf;
  }
});

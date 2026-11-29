import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { importExample } from '../lib/deck-format.js';
import { StudyService } from '../lib/service.js';
import { inApp } from './helpers/fake-app.mjs';
import { click, loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

const execFileAsync = promisify(execFile);
const cli = fileURLToPath(new URL('../scripts/study-cli.mjs', import.meta.url));
const noop = () => {};
const ui = await loadInteractiveUi(`
  export { AppContext } from './ui/app/app-context.js';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { default as Draft } from './ui/Draft.jsx';
  export { setUiLanguage } from './ui/i18n.js';
`);

test('an agent imports a draft and the learner checks it, returns to edit, and explicitly queues a reviewed publication without starting practice', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'study-bank-maintenance-'));
  const root = join(dir, '学习库');
  const service = new StudyService(root);
  t.after(async () => { await service.dispose(); await rm(dir, { recursive: true, force: true }); });
  const bank = JSON.parse(importExample('flashcard'));
  bank.cards.push({ ...bank.cards[0], prompt: '哪种输入适合顺序查找？', objective: '解释顺序查找的前提', explanation: '' });
  const file = join(dir, '课后习题.json');
  const payload = join(dir, 'import.json');
  await writeFile(file, JSON.stringify(bank));
  await writeFile(payload, JSON.stringify({ path: file, draft: true }));
  const { stdout } = await execFileAsync(process.execPath, [cli, 'call', 'deck.import', '--file', payload, '--root', root], {
    cwd: dir, env: { ...process.env, DSH_HOME: join(dir, 'home') }, windowsHide: true,
  });
  const [receipt] = JSON.parse(stdout).results;
  assert.equal(receipt.drafted, 2);
  let draft = await service.call('draft.get', { id: receipt.draftId });
  assert.equal(draft.draftVersion, receipt.draftVersion);
  const before = await service.call('export');
  assert.equal(before.decks.length, 0);

  await withBrowserGlobals(async () => {
    ui.exports.setUiLanguage('zh');
    let data = { ...await service.call('snapshot'), model: { ready: false }, root };
    let edited = draft;
    const reads = [], writes = [], pages = [], tasks = [];
    let pendingCheck;
    const call = (action, args) => {
      if (action === 'draft.check') {
        reads.push(args);
        pendingCheck = service.call(action, args);
        return pendingCheck;
      }
      // The page loads coverage and similar questions alongside the editor.
      assert.ok(['draft.similar', 'coverage.get'].includes(action), action);
      return Promise.resolve(null);
    };
    const act = async (action, args, after) => {
      writes.push([action, args]);
      const queued = { jobId: 'intercepted-at-desktop-boundary' };
      await after?.(queued);
      return queued;
    };
    const mounted = ui.mount(() => inApp(ui.exports, ui.React.createElement(ui.exports.Draft, {
      data, draft: edited, draftLoaded: JSON.stringify(draft), openDraft: noop, setPage: page => pages.push(page),
      onOpenTask: id => tasks.push(id),
      onStartPublished: () => assert.fail('a maintenance publication started practice'),
    }), { data, call, act }));
    const dialog = () => mounted.find(node => node.type === 'dialog');
    const button = label => mounted.find(node => node.type === 'button' && mounted.text(node) === label);
    const toggleMore = () => mounted.act(() => click(mounted.find(node => node.type === 'button' && node.props['aria-haspopup'] === 'menu')));
    const checkItem = async () => {
      await toggleMore();
      const item = button('发布前检查');
      assert.ok(item, 'saved drafts offer a local check under More');
      return item;
    };
    const openCheck = async () => {
      const item = await checkItem();
      assert.ok(!item.props.disabled);
      await mounted.act(() => click(item));
      await mounted.act(() => pendingCheck);
      assert.deepEqual(reads.at(-1), { id: draft.id, draftVersion: draft.draftVersion });
      assert.ok(dialog());
    };
    try {
      await openCheck();
      assert.match(mounted.text(dialog()), /本地检查通过 1 题，待修改 1 题/);
      assert.match(mounted.text(dialog()), /1 题还需独立审阅/);
      assert.match(mounted.text(dialog()), /第 2 题.*讲解不能为空/);
      assert.ok(button('仅发布题组').props.disabled, 'with no model the unchecked card stays in draft');
      await mounted.act(() => click(button('返回草稿')));
      assert.equal(dialog(), null);
      assert.deepEqual(writes, []);
      assert.deepEqual(tasks, []);
      assert.deepEqual(await service.call('export'), before, 'opening and closing the check has no storage side effects');

      data = { ...data, model: { ready: true } };
      mounted.rerender();
      await openCheck();
      assert.ok(!button('仅发布题组').props.disabled);
      edited = { ...draft, title: '尚未保存' };
      mounted.rerender();
      assert.ok(button('仅发布题组').props.disabled, 'a result for the saved draft cannot publish local edits');
      await mounted.act(() => click(button('返回草稿')));
      const dirtyItem = await checkItem();
      assert.ok(dirtyItem.props.disabled);
      assert.deepEqual(writes, []);

      await toggleMore();
      edited = draft;
      mounted.rerender();
      await openCheck();
      const updated = await service.call('draft.save', { deck: { ...draft, title: '另一窗口已保存' } });
      data = { ...await service.call('snapshot'), model: { ready: true }, root };
      mounted.rerender();
      assert.match(mounted.text(dialog()), /重新检查/);
      assert.ok(button('仅发布题组').props.disabled, 'another writer changed the checked version');
      await mounted.act(() => click(button('返回草稿')));
      assert.deepEqual(writes, []);
      draft = edited = updated;
      mounted.rerender();
      await openCheck();
      assert.ok(!button('仅发布题组').props.disabled);
      await mounted.act(() => click(button('仅发布题组')));
      assert.deepEqual(writes, [['draft.publish.start', { id: draft.id, draftVersion: updated.draftVersion, requireReviewed: true }]]);
      assert.deepEqual(tasks, ['intercepted-at-desktop-boundary']);
      assert.deepEqual(pages, []);
      assert.equal(dialog(), null);
    } finally {
      mounted.unmount();
    }
  });
});

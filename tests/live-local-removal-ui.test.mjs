import test from 'node:test';
import assert from 'node:assert/strict';
import { loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

/* Removing a local transcription model in Settings: the backend may move the choice to the other installed model, so the card asks for the settings again
   (the voice button and the live class read them) instead of keeping what it knew. */

const FOLDER = 'D:/StudyHub/LiveLocal';
const ready = { status: 'complete', stage: 'done', stages: ['engine', 'model', 'check'], done: ['engine', 'model', 'check'], step: 3, of: 3, folder: FOLDER, installedFolder: FOLDER,
  installed: true, ready: true, supported: true, tested: true, engineVersion: '1.13.8', downloadMb: 239, diskMb: 253, modelMb: 228, log: [], error: null,
  modelId: 'whisper-turbo', selectedModelId: 'whisper-turbo' };

test('after a model is removed the audio settings are asked for again', async () => {
  const ui = await loadInteractiveUi(`export { default as LiveLocalCard } from './ui/LiveLocalCard.jsx';
    export { resetHostQueries } from './ui/host-query.js';
    export { setUiLanguage } from './ui/i18n.js';`);
  const h = ui.React.createElement;
  await withBrowserGlobals(async () => {
    ui.exports.setUiLanguage('zh');
    ui.exports.resetHostQueries();
    const calls = [];
    const call = async action => {
      calls.push(action);
      if (action === 'live.local.uninstall') return { ...ready, ready: false, installed: false, installedFolder: '', status: 'idle', removed: 1, removedFolders: [FOLDER], selectedModelId: 'sense-voice' };
      if (action === 'audio.settings.get') return { liveLocalModel: 'sense-voice' };
      return ready;
    };
    const mounted = ui.mount(() => h(ui.exports.LiveLocalCard, { call, settings: true, initialStatus: ready }));
    try {
      await mounted.flush(3);
      const remove = mounted.find(node => node.props?.onClick && /删除本地转写引擎/.test(mounted.text(node)));
      assert.ok(remove, 'the remove button is in Settings');
      await mounted.act(async () => { remove.props.onClick({ preventDefault() {}, stopPropagation() {} }); });
      await mounted.flush(3);
      const confirm = mounted.find(node => typeof node.props?.onConfirm === 'function');
      assert.ok(confirm, 'the learner confirms first');
      await mounted.act(async () => { await confirm.props.onConfirm(); });
      await mounted.flush(5);
      assert.deepEqual(calls.filter(action => action === 'live.local.uninstall' || action === 'audio.settings.get'), ['live.local.uninstall', 'audio.settings.get']);
    } finally { mounted.unmount(); }
  });
});

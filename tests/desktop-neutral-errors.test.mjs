/* Errors made in lib/ reach both editions as they are, so their "what to do now" has to hold in both: a desktop learner has no DSH to restart or start,
   and a DSH learner has to learn that DSH is the program to restart. Each sentence is made by the code that raises it, and translated by the app's own table. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INDEX_TEXT } from '../lib/retrieval-messages.js';
import { describeFailure } from '../lib/gemini.js';
import { jevMessage } from '../lib/jev-messages.js';
import { assertHostModelRoute } from '../lib/host-capabilities.js';
import { StudyService } from '../lib/service.js';
import { localizeAppMessage } from '../lib/application-messages.js';

const han = /[㐀-鿿]/;
/** DSH is named only as one of the two programs that may be meant, never as the one the reader must have. */
const bothHosts = (zh, where) => {
  assert.doesNotMatch(zh.replaceAll('（StudyHub 或 DSH）', ''), /DSH|主会话/, `${where}: ${zh}`);
};
const english = (zh, keep = []) => {
  const text = localizeAppMessage(zh, 'en');
  assert.doesNotMatch(keep.reduce((all, part) => all.replaceAll(part, ''), text), han, `no Chinese left in: ${text}`);
  return text;
};

test('修复检索索引: the program to quit is whichever uses the index', () => {
  bothHosts(INDEX_TEXT.repairFailed, 'repairFailed');
  assert.match(INDEX_TEXT.repairFailed, /请完全退出正在使用索引的程序（StudyHub 或 DSH）再打开，然后再点修复。$/);
  assert.match(english(INDEX_TEXT.repairFailed), /Quit the program that is using the index \(StudyHub or DSH\)/);
});

test('连不上 Google：the proxy step names the variables and restarts the program that runs StudyHub', () => {
  const zh = describeFailure(0, { error: { message: 'fetch failed' } }, 'paid');
  bothHosts(zh, 'gemini');
  assert.match(zh, /需要代理时，设置环境变量 NODE_USE_ENV_PROXY=1 和 HTTPS_PROXY，再完全退出并重新打开运行 StudyHub 的程序（StudyHub 或 DSH）$/);
  assert.match(english(zh), /NODE_USE_ENV_PROXY=1 and HTTPS_PROXY/);
});

test('Jev 没有密钥: both presets say to paste a key or to restart with the variable set, for either program', () => {
  for (const provider of ['opencode-zen', 'custom']) {
    const zh = jevMessage('no-key', 'zh', provider), en = jevMessage('no-key', 'en', provider);
    bothHosts(zh, `jev ${provider}`);
    assert.match(zh, /或设置好环境变量后完全退出并重新打开运行 StudyHub 的程序（StudyHub 或 DSH）/);
    assert.match(en, /quit and reopen the program that runs StudyHub \(StudyHub or DSH\)/);
    assert.doesNotMatch(en, han);
  }
});

test('a saved model whose provider is not registered: the desktop raises this too, so it names no host', () => {
  let error;
  try { assertHostModelRoute({ llm: { listProviders: () => [{ id: 'agy' }] } }, { provider: 'deepseek' }); } catch (caught) { error = caught; }
  assert.equal(error?.code, 'NO_ADAPTER');
  assert.equal(error.message, '当前未注册模型提供方「deepseek」（NO_ADAPTER）。请在模型设置中启用该提供方后点「接着做」；已保存的转写会继续复用。');
  assert.match(english(error.message), /^The model provider “deepseek” is not registered \(NO_ADAPTER\)\./);
});

test('a chosen retrieval tool that cannot be found: enable it in whichever program provides it', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-neutral-errors-'));
  const service = new StudyService(root, { coach: false });
  t.after(async () => { await service.dispose(); await rm(root, { recursive: true, force: true }); });
  let error;
  try { await service.call('retrieval.set', { provider: 'mcp:mcp__gone__search' }); } catch (caught) { error = caught; }
  assert.equal(error?.code, 'retrieval-missing', error?.message);
  bothHosts(error.message, 'retrieval.set');
  assert.match(error.message, /现在找不到。请确认提供它的程序（StudyHub 或 DSH）里已启用它，再选。$/);
  assert.match(english(error.message), /enabled in the program that provides it \(StudyHub or DSH\)/);
});

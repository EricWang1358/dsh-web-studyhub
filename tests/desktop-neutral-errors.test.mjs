/* Errors made in lib/ reach both editions as they are, so their "what to do now" has to hold in both: a desktop learner has no DSH to restart or start,
   and a DSH learner has to learn that DSH is the program to restart. Each sentence is made by the code that raises it, and translated by the app's own table. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INDEX_TEXT } from '../lib/retrieval-messages.js';
import { describeFailure } from '../lib/gemini.js';
import { jevMessage } from '../lib/jev-messages.js';
import { assertHostModelRoute } from '../lib/host-capabilities.js';
import { StudyService } from '../lib/service.js';
import { localizeAppMessage } from '../lib/application-messages.js';
import { createDesktopHost } from '../packages/studyhub-desktop/application/desktop-host.js';
import { createDesktopLibrarySync } from '../packages/studyhub-desktop/application/library-sync.js';
import { createRetrievalActionHandlers } from '../packages/studyhub-desktop/application/retrieval-actions.js';
import { resolveEffectiveModel } from '../packages/studyhub-desktop/domain/config-policy.js';
import { formatCallError } from '../packages/studyhub-desktop/application/desktop-errors.js';
import { openExternalUrl } from '../packages/studyhub-desktop/adapters/os/open-external.mjs';
import { createConfigStore } from '../packages/studyhub-desktop/adapters/storage/config-store.mjs';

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

test('desktop formatCallError translates link-refused and both invalid-library-root variants in English mode', async (t) => {
  let linkError;
  try { openExternalUrl('file:///etc/passwd', { platform: 'linux', launch: () => {} }); } catch (caught) { linkError = caught; }
  assert.equal(linkError?.code, 'link-refused');
  const linkEn = formatCallError(linkError, 'en');
  assert.equal(linkEn.ok, false);
  assert.equal(linkEn.code, 'link-refused');
  assert.doesNotMatch(linkEn.error, han, `link-refused leaked Han chars: ${linkEn.error}`);
  assert.match(linkEn.error, /http:\/\/ or https:\/\//);
  assert.equal(formatCallError(linkError, 'zh').error, linkError.message);

  const work = await mkdtemp(join(tmpdir(), 'study-desktop-errors-'));
  const prevDshHome = process.env.DSH_HOME;
  t.after(async () => {
    if (prevDshHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prevDshHome;
    await rm(work, { recursive: true, force: true });
  });
  const home = join(work, 'home');
  const store = createConfigStore({ env: {}, home, documentsDir: join(work, 'docs') });

  let relativeError;
  try { await store.saveLibraryRoot('relative-folder'); } catch (caught) { relativeError = caught; }
  assert.equal(relativeError?.code, 'invalid-library-root');
  const relativeEn = formatCallError(relativeError, 'en');
  assert.equal(relativeEn.code, 'invalid-library-root');
  assert.doesNotMatch(relativeEn.error, han, `relative invalid-library-root leaked Han chars: ${relativeEn.error}`);
  assert.match(relativeEn.error, /absolute path/i);
  assert.equal(formatCallError(relativeError, 'zh').error, relativeError.message);

  let containsConfigError;
  try { await store.saveLibraryRoot(home); } catch (caught) { containsConfigError = caught; }
  assert.equal(containsConfigError?.code, 'invalid-library-root');
  const containsConfigEn = formatCallError(containsConfigError, 'en');
  assert.equal(containsConfigEn.code, 'invalid-library-root');
  assert.doesNotMatch(containsConfigEn.error, han, `contains-config-dir invalid-library-root leaked Han chars: ${containsConfigEn.error}`);
  assert.match(containsConfigEn.error, /configuration folder/i);
  assert.equal(formatCallError(containsConfigError, 'zh').error, containsConfigError.message);
});

test('desktop fallback messages follow the UI language and retain the forwarded code and details (#2503)', async () => {
  const details = { operation: 'refresh' };
  const forward = async () => ({ ok: false, error: { code: 'backend-failed', details } });
  const noop = async () => {};
  const actions = createRetrievalActionHandlers({
    retrievalRuntime: { ensureReady: noop, restart: noop, beforeRepair: noop, afterRepair: noop }, forward,
  });
  const sync = createDesktopLibrarySync({ forward });
  for (const [run, zh, en] of [
    [actions['retrieval.status'], '读取检索状态失败', 'Could not read retrieval status'],
    [actions['retrieval.set'], '切换检索工具失败', 'Could not switch retrieval tools'],
    [actions['retrieval.extension.restart'], '重启检索服务失败', 'Could not restart the retrieval service'],
    [actions['retrieval.endpoint.set'], '保存模型下载地址失败', 'Could not save the model download URL'],
    [actions['retrieval.index.repair'], '修复检索索引失败', 'Could not repair the retrieval index'],
    [sync.notifyChanged, '刷新通知失败', 'Could not send the refresh notification'],
  ]) {
    await assert.rejects(run(), (error) => {
      for (const [language, message] of [['en', en], ['zh', zh]]) {
        assert.deepEqual(formatCallError(error, language), { ok: false, code: 'backend-failed', error: message, details });
      }
      return true;
    });
  }
  const update = new Error('检查更新失败');
  assert.deepEqual(formatCallError(update, 'en'), { ok: false, code: 'STUDY_ERROR', error: 'Could not check for updates' });
  assert.equal(formatCallError(update, 'zh').error, update.message);
  const detail = new Error('检查更新失败 (503)');
  assert.equal(formatCallError(detail, 'en').error, detail.message);
});

test('an unavailable default library reports the storage failure in both languages (#2503)', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'study-no-default-library-'));
  const previous = process.env.DSH_HOME;
  t.after(async () => {
    if (previous === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previous;
    await rm(work, { recursive: true, force: true });
  });
  const dsh = join(work, 'dsh');
  const store = createConfigStore({ env: { DSH_HOME: dsh }, home: work, documentsDir: work });
  await mkdir(join(dsh, 'study'), { recursive: true });
  await writeFile(store.defaultRoot, 'blocked');
  await writeFile(join(dsh, 'study', 'library'), 'blocked');
  await assert.rejects(createDesktopHost({ configStore: store, language: 'en' }), {
    message: 'Could not create or write to the default library folder',
  });
  await assert.rejects(createDesktopHost({ configStore: store, language: 'zh' }), { message: '无法创建或写入默认学习库目录' });
  await assert.rejects(store.load(), (error) => {
    assert.equal(formatCallError(error, 'zh').error, '无法创建或写入默认学习库目录');
    assert.equal(formatCallError(error, 'en').error, 'Could not create or write to the default library folder');
    return true;
  });
});

test('the OpenAI fallback translates only the display name, leaving the route and model unchanged (#2503)', () => {
  const config = { mode: 'openai', openai: { providerId: 'custom', baseUrl: 'invalid legacy URL', model: '默认模型' } };
  const zh = resolveEffectiveModel(config, [], 'zh');
  const en = resolveEffectiveModel(config, [], 'en');
  assert.equal(zh.label, 'OpenAI 兼容接口 · 默认模型');
  assert.deepEqual(en, { ...zh, label: 'OpenAI-compatible · 默认模型' });
});

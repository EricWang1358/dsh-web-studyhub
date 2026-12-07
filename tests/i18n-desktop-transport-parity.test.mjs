import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createConfigStore } from '../packages/studyhub-desktop/adapters/storage/config-store.mjs';
import { loadUi } from './helpers/ui-module.mjs';

const han = /[\u3400-\u9fff]/;
const ui = await loadUi(`
  export { default as DesktopLibraryNotice } from './ui/desktop/DesktopLibraryNotice.jsx';
  export { createDesktopCall } from './ui/desktop/ipc.js';
  export { ENGLISH_SOURCES, setUiLanguage } from './ui/i18n.js';
  export { PAYLOAD_TOO_LARGE_KEY } from './ui/transport-error.js';
`);

function renderNotice(binding, lang = 'zh') {
  ui.setUiLanguage(lang);
  try {
    return renderToStaticMarkup(React.createElement(ui.DesktopLibraryNotice, { binding })).replace(/<[^>]+>/g, ' ');
  } finally {
    ui.setUiLanguage('zh');
  }
}

test('DesktopLibraryNotice localizes real config-store libraryProblem in English and keeps Chinese intact', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'study-i18n-notice-'));
  const prevDshHome = process.env.DSH_HOME;
  t.after(async () => {
    if (prevDshHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prevDshHome;
    await rm(work, { recursive: true, force: true });
  });

  const home = join(work, 'home');
  const blockedFile = join(work, 'not-a-dir');
  await mkdir(home, { recursive: true });
  await writeFile(blockedFile, 'occupied', 'utf8');

  const containsConfigStore = createConfigStore({
    env: { STUDYHUB_LIBRARY: home },
    home,
    documentsDir: join(work, 'docs-a'),
  });
  const containsLoaded = await containsConfigStore.load();
  assert.equal(containsLoaded.library.problem?.reasonCode, 'contains-config-dir');
  assert.equal(containsLoaded.library.problem?.fallbackRoot, containsLoaded.library.root);
  assert.match(containsLoaded.library.problem?.message || '', /无法打开学习库目录/);

  const containsEn = renderNotice({ libraryProblem: containsLoaded.library.problem }, 'en');
  assert.doesNotMatch(containsEn, han, `contains-config-dir notice leaked Han chars: ${containsEn}`);
  assert.match(containsEn, /Could not open library folder/);
  assert.match(containsEn, /cannot contain the configuration folder/i);

  const containsZh = renderNotice({ libraryProblem: containsLoaded.library.problem }, 'zh');
  assert.match(containsZh, /无法打开学习库目录/);
  assert.match(containsZh, /学习库目录不能包含配置文件所在目录/);

  const notWritableStore = createConfigStore({
    env: { STUDYHUB_LIBRARY: blockedFile },
    home: join(work, 'home-b'),
    documentsDir: join(work, 'docs-b'),
  });
  const notWritableLoaded = await notWritableStore.load();
  assert.equal(notWritableLoaded.library.problem?.reasonCode, 'not-writable');
  assert.equal(notWritableLoaded.library.problem?.fallbackRoot, notWritableLoaded.library.root);

  const notWritableEn = renderNotice({ libraryProblem: notWritableLoaded.library.problem }, 'en');
  assert.doesNotMatch(notWritableEn, han, `not-writable notice leaked Han chars: ${notWritableEn}`);
  assert.match(notWritableEn, /Could not open library folder/);

  const defaultReasonEn = renderNotice({
    libraryProblem: {
      root: 'E:\\Study',
      fallbackRoot: 'D:\\Fallback',
      reasonCode: 'not-writable',
      reason: '目录不可写',
      message: '无法打开学习库目录「E:\\Study」（目录不可写），已暂时改用「D:\\Fallback」',
    },
  }, 'en');
  assert.doesNotMatch(defaultReasonEn, han, `default not-writable reason leaked Han chars: ${defaultReasonEn}`);
  assert.match(defaultReasonEn, /not writable/i);

  const legacyChineseReasonEn = renderNotice({
    libraryProblem: {
      root: 'E:\\Study',
      reason: '学习库目录不能包含配置文件所在目录',
      message: '无法打开学习库目录「E:\\Study」（学习库目录不能包含配置文件所在目录），已暂时改用「D:\\Fallback」',
    },
  }, 'en');
  assert.doesNotMatch(legacyChineseReasonEn, han, `legacy libraryProblem leaked Han chars: ${legacyChineseReasonEn}`);
  assert.match(legacyChineseReasonEn, /Could not open library folder “E:\\Study”/);
  assert.match(legacyChineseReasonEn, /D:\\Fallback/);

  const legacyCustomReasonEn = renderNotice({
    libraryProblem: {
      root: 'E:\\Study',
      reason: 'gone',
      message: '无法打开学习库目录「E:\\Study」（gone），已暂时改用「D:\\Fallback」',
    },
  }, 'en');
  assert.doesNotMatch(legacyCustomReasonEn, han, `legacy custom reason leaked Han chars: ${legacyCustomReasonEn}`);
  assert.match(legacyCustomReasonEn, /\(gone\)/);
});

test('createDesktopCall translates HTTP 413 payload-too-large in English mode and preserves Chinese in zh mode', async (t) => {
  const prevFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = prevFetch; });

  const makeCall = () => ui.createDesktopCall({ baseUrl: 'http://127.0.0.1:1234', token: 'tok' });
  const responses = [
    () => new Response('too big', { status: 413 }),
    () => new Response(JSON.stringify({ ok: false, code: 'payload-too-large', error: 'Request body too large' }), {
      status: 413,
      headers: { 'Content-Type': 'application/json' },
    }),
  ];

  for (const makeResponse of responses) {
    globalThis.fetch = async () => makeResponse();

    ui.setUiLanguage('en');
    try {
      const enErr = await makeCall()('backup.import', {}).then(() => null, (e) => e);
      assert.equal(enErr?.code, 'payload-too-large');
      assert.doesNotMatch(enErr?.message || '', han, `desktop IPC 413 leaked Han chars: ${enErr?.message}`);
      assert.match(enErr?.message || '', /limit|chunk/i);
    } finally {
      ui.setUiLanguage('zh');
    }

    const zhErr = await makeCall()('backup.import', {}).then(() => null, (e) => e);
    assert.equal(zhErr?.code, 'payload-too-large');
    assert.match(zhErr?.message || '', /请求体超过单次传输上限/);
  }
});

test('added modular locale keys preserve placeholders and have zero Han leakage in English translations', () => {
  const desktop = ui.ENGLISH_SOURCES['en.desktop.json'];
  const shared = ui.ENGLISH_SOURCES['en.shared.json'];
  const pairs = [
    [desktop, '学习库目录不能包含配置文件所在目录'],
    [desktop, '目录不可写'],
    [desktop, '无法打开学习库目录「{0}」（{1}），已暂时改用「{2}」'],
    [shared, ui.PAYLOAD_TOO_LARGE_KEY],
  ];
  for (const [shard, key] of pairs) {
    assert.equal(Object.hasOwn(shard, key), true, `missing locale key: ${key}`);
    const en = shard[key];
    assert.equal(typeof en, 'string');
    assert.ok(en.length > 0);
    assert.doesNotMatch(en, han, `English locale value contains Han chars for ${key}`);
    const expectedPlaceholders = [...key.matchAll(/\{\d+\}/g)].map((m) => m[0]);
    const actualPlaceholders = [...en.matchAll(/\{\d+\}/g)].map((m) => m[0]);
    assert.deepEqual(actualPlaceholders.sort(), expectedPlaceholders.sort(), `placeholder mismatch for ${key}`);
  }
});

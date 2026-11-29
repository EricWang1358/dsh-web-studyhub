import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { click, loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';
import { loadUi } from './helpers/ui-module.mjs';
import { MINERU, cloudLimits } from '../lib/contexts/audio/mineru-api.js';

/* Issue #1765 UI contract:
   1. Settings shows "解析方式：本机（默认）/ 云端（会把文件上传）" with default local, and custom baseUrl + Key when cloud is chosen.
   2. First-use cloud upload is gated by a confirmation dialog showing the destination endpoint; cancel aborts without upload, confirm persists consent and starts cloud import.
   3. Cloud failure cards render a working "改用本机" button that triggers mineru.retry({ jobId, route: 'local' }).
   4. English locale has 0 leaked Han characters across all new cloud states. */

const entry = `
  export { default as MineruSettings } from './ui/MineruSettings.jsx';
  export { default as PdfConversion } from './ui/PdfConversion.jsx';
  export { PdfConvertJobs, PdfDetail, PdfConvertHistory } from './ui/PdfConvertJob.jsx';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { ToastContext } from './ui/components/Feedback.jsx';
  export { setUiLanguage } from './ui/i18n.js';
`;
const ssr = await loadUi(entry);
const ui = await loadInteractiveUi(entry);
const { MineruSettings, PdfConversion, PdfConvertJobs, StudyServicesContext, ToastContext } = ui.exports;
const sh = React.createElement;
const h = ui.React.createElement;
const han = /[㐀-鿿]/;

const render = (element, language = 'zh') => {
  ssr.setUiLanguage(language);
  try { return renderToStaticMarkup(element); }
  finally { ssr.setUiLanguage('zh'); }
};

const localMissing = { state: 'not-installed', next: 'install', origin: null };
const localReady = { state: 'ready', next: null, origin: 'search', tier: 'basic', version: '4.0.12', estimates: { basic: 1.6, standard: 2.5 }, windowPages: 50 };
const cloudSettings = (extra = {}) => ({
  mode: 'cloud',
  baseUrl: 'https://parser.example.com/api/v4',
  effectiveBaseUrl: 'https://parser.example.com/api/v4',
  defaultBaseUrl: 'https://mineru.net/api/v4',
  token: { set: true, hint: '••••9876', source: 'file' },
  acknowledged: false,
  acknowledgedAt: '',
  docsUrl: 'https://mineru.net/apiManage/docs',
  limits: cloudLimits(),
  settingsFile: '/home/u/.dsh/study/mineru.json',
  ...extra,
});
const localSettings = (extra = {}) => ({
  ...cloudSettings({ mode: 'local', baseUrl: '', effectiveBaseUrl: 'https://mineru.net/api/v4', token: { set: false, hint: '', source: '' } }),
  ...extra,
});
const samplePlan = {
  name: 'Book.pdf',
  pages: 120,
  bytes: 5 * 1024 * 1024,
  windows: [{ index: 1, startPage: 1, endPage: 50, pages: 50 }],
  pieces: [{ index: 1, startPage: 1, endPage: 120, pages: 120, estimatedBytes: 5 * 1024 * 1024, cut: 'whole' }],
};
const sampleFile = { name: 'Book.pdf', size: 5 * 1024 * 1024, path: '/tmp/Book.pdf' };

const noopToast = { show() {}, success() {}, error() {}, info() {}, dismiss() {} };
const wrap = (services, node) => h(StudyServicesContext.Provider, { value: services }, h(ToastContext.Provider, { value: noopToast }, node));

test('MineruSettings labels 解析方式：本机（默认）/ 云端（会把文件上传）, defaults to local, and exposes baseUrl + Key in cloud mode', async () => {
  const localHtml = render(sh(ssr.MineruSettings, { initialLocal: localMissing, initialSettings: localSettings() }));
  assert.match(localHtml, /解析方式/);
  assert.match(localHtml, /本机（默认）/);
  assert.match(localHtml, /云端（会把文件上传）/);
  assert.match(localHtml, /class="mineru-install"/, 'local install card shown by default');

  const cloudHtml = render(sh(ssr.MineruSettings, { initialLocal: localMissing, initialSettings: cloudSettings() }));
  assert.match(cloudHtml, /https:\/\/parser\.example\.com\/api\/v4/);
  assert.match(cloudHtml, /••••9876/);
  assert.match(cloudHtml, /baseUrl|接口地址/);
  assert.match(cloudHtml, /Key|密钥/);
});

test('Settings records the upload consent itself: with a key and no consent it offers 确认上传至 <full endpoint> and saves acknowledge: true', async () => {
  await withBrowserGlobals(async () => {
    const calls = [];
    const services = {
      call: async (action, args) => {
        calls.push([action, args]);
        if (action === 'mineru.settings.set') return cloudSettings({ acknowledged: true, acknowledgedAt: '2026-11-29T10:00:00Z' });
        return {};
      },
      act: async () => undefined,
      busy: false,
    };
    const mounted = ui.mount(wrap(services, h(MineruSettings, { initialLocal: localMissing, initialSettings: cloudSettings({ acknowledged: false }) })));
    try {
      const confirm = mounted.find(n => n.type === 'button' && mounted.text(n).includes('确认上传至'));
      assert.ok(confirm, 'a consent button is shown where NO_MINERU_ACK and 前往设置 send the learner');
      assert.match(mounted.text(confirm), /https:\/\/parser\.example\.com\/api\/v4/, 'the button names the full endpoint, not only its host');
      await mounted.act(async () => { click(confirm); });
      await mounted.flush(5);
      // The consent names the address the button showed: Settings changed in between, the backend refuses it (endpoint-changed).
      assert.deepEqual(calls.filter(([a]) => a === 'mineru.settings.set'), [['mineru.settings.set', { acknowledge: true, endpoint: 'https://parser.example.com/api/v4' }]]);
      assert.match(mounted.text(), /已确认上传至 parser\.example\.com/);
      assert.ok(!mounted.find(n => n.type === 'button' && mounted.text(n).includes('确认上传至')), 'the consent button goes once consent is saved');
    } finally {
      mounted.unmount();
    }
  });
  // No key yet: nothing to consent to; the key comes first.
  const noKey = render(sh(ssr.MineruSettings, { initialLocal: localMissing, initialSettings: cloudSettings({ token: { set: false, hint: '', source: '' } }) }));
  assert.doesNotMatch(noKey, /确认上传至/);
});

test('the official endpoint shown in Settings and on the import panel is the backend defaultBaseUrl, never a copy in the UI', () => {
  const mirror = 'https://mirror.example.org/api/v4';
  const settings = render(sh(ssr.MineruSettings, { initialLocal: localMissing, initialSettings: cloudSettings({ baseUrl: '', effectiveBaseUrl: mirror, defaultBaseUrl: mirror }) }));
  assert.ok(settings.includes(`placeholder="${mirror}"`), 'the empty address box shows the backend default');
  assert.match(settings, /留空使用 MinerU 官方地址（https:\/\/mirror\.example\.org\/api\/v4）/);
  assert.doesNotMatch(settings, /mineru\.net\/api\/v4/);
  // Settings read without an effective address (an older backend): the panel falls back to the backend default, not to mineru.net.
  const panel = render(sh(ssr.PdfConversion, { file: sampleFile, initialLocal: localMissing, initialSettings: cloudSettings({ acknowledged: true, effectiveBaseUrl: '', defaultBaseUrl: mirror }), initialPlan: samplePlan }));
  assert.match(panel, /云端解析：文档将上传至 mirror\.example\.org/);
  assert.doesNotMatch(panel, /上传至 mineru\.net|目标接口：mineru\.net/);
});

test('first-use upload confirmation dialog gates cloud upload: cancel aborts, confirm saves consent and imports', async () => {
  await withBrowserGlobals(async () => {
    const calls = [];
    const started = [];
    const services = {
      call: async (action, args) => {
        calls.push([action, args]);
        if (action === 'mineru.settings.set') return cloudSettings({ acknowledged: true, acknowledgedAt: '2026-11-28T10:00:00Z' });
        if (action === 'mineru.import') return { jobId: 'job-cloud-1', status: 'running', route: 'cloud' };
        return {};
      },
      act: async () => undefined,
      busy: false,
    };

    const mounted = ui.mount(wrap(services, h(PdfConversion, {
      file: sampleFile,
      initialLocal: localMissing,
      initialSettings: cloudSettings({ acknowledged: false }),
      initialPlan: samplePlan,
      onStarted: info => started.push(info),
    })));
    try {
      const startBtn = mounted.find(n => n.type === 'button' && mounted.text(n).includes('开始云端解析'));
      assert.ok(startBtn, 'start cloud conversion button is rendered');
      assert.equal(startBtn.props.disabled, false);

      // 1. Click start -> opens confirmation dialog instead of uploading immediately
      await mounted.act(() => { click(startBtn); });
      assert.equal(calls.filter(([a]) => a === 'mineru.import').length, 0, 'must NOT call mineru.import before confirming');
      assert.match(mounted.text(), /首次使用前确认上传/);
      assert.match(mounted.text(), /parser\.example\.com/, 'dialog clearly displays the destination endpoint');

      // 2. Click cancel -> closes dialog with zero host calls
      const cancelBtn = mounted.find(n => n.type === 'button' && mounted.text(n) === '取消');
      assert.ok(cancelBtn, 'cancel button present in dialog');
      await mounted.act(() => { click(cancelBtn); });
      assert.doesNotMatch(mounted.text(), /首次使用前确认上传/);
      assert.equal(calls.filter(([a]) => a === 'mineru.import' || a === 'mineru.settings.set').length, 0, 'cancel must not upload or persist consent');

      // 3. Click start again, then confirm -> persists acknowledge: true and starts cloud import
      await mounted.act(() => { click(startBtn); });
      const confirmBtn = mounted.find(n => n.type === 'button' && mounted.text(n).includes('确认上传'));
      assert.ok(confirmBtn, 'confirm upload button present');
      await mounted.act(async () => { click(confirmBtn); });
      await mounted.flush(5);

      assert.deepEqual(
        calls.filter(([a]) => a === 'mineru.settings.set' || a === 'mineru.import').map(([a, args]) => [a, args.acknowledge ?? args.route]),
        [['mineru.settings.set', true], ['mineru.import', 'cloud']],
      );
      assert.equal(calls.find(([a]) => a === 'mineru.settings.set')[1].endpoint, 'https://parser.example.com/api/v4', 'the consent names the address the dialog showed');
      assert.equal(started.length, 1);
      assert.equal(started[0].route, 'cloud');
    } finally {
      mounted.unmount();
    }
  });
});

test('cloud failure card renders a working "改用本机" button that triggers mineru.retry({ jobId, route: "local" })', async () => {
  await withBrowserGlobals(async () => {
    const calls = [];
    const services = {
      call: async (action, args) => { calls.push([action, args]); return { jobId: args.jobId, route: 'local', status: 'running' }; },
      act: async (action, args) => { calls.push([action, args]); return { jobId: args.jobId, route: 'local', status: 'running' }; },
      busy: false,
    };

    const failedJobs = [
      { id: 'j-auth', type: 'pdf-convert', route: 'cloud', filename: 'AuthFail.pdf', status: 'failed', retryable: true, errorCode: 'invalid-token', stage: 'MinerU 令牌无效', done: 0, total: 50, startedAt: new Date().toISOString() },
      { id: 'j-net', type: 'pdf-convert', route: 'cloud', filename: 'NetFail.pdf', status: 'failed', retryable: true, errorCode: 'network', stage: '连不上 MinerU', done: 10, total: 50, startedAt: new Date().toISOString() },
    ];

    const mounted = ui.mount(wrap(services, h(PdfConvertJobs, {
      jobs: failedJobs,
      act: services.act,
      onOpenSettings() {},
    })));
    try {
      const switchButtons = mounted.findAll(n => n.type === 'button' && mounted.text(n).includes('改用本机'));
      assert.equal(switchButtons.length, 2, 'both auth-failed and network-failed cloud cards offer 改用本机');

      await mounted.act(async () => { click(switchButtons[0]); });
      await mounted.act(async () => { click(switchButtons[1]); });
      await mounted.flush(5);

      assert.deepEqual(calls, [
        ['mineru.retry', { jobId: 'j-auth', route: 'local' }],
        ['mineru.retry', { jobId: 'j-net', route: 'local' }],
      ]);
    } finally {
      mounted.unmount();
    }
  });
});

test('the upload dialog sends the address it shows: when Settings moved meanwhile the consent is refused, nothing is imported, and the dialog shows the new address', async () => {
  await withBrowserGlobals(async () => {
    const calls = [];
    const moved = 'https://other.example.com/v4';
    const services = {
      call: async (action, args) => {
        calls.push([action, args]);
        if (action === 'mineru.settings.set') throw Object.assign(new Error('要确认的接口和设置里现在的接口不一样（设置刚被改过）：这次没有记下确认，也没有上传。请看一眼现在要上传到的接口，再确认一次'), { code: 'endpoint-changed' });
        if (action === 'mineru.settings.get') return cloudSettings({ baseUrl: moved, effectiveBaseUrl: moved });
        if (action === 'mineru.import') return { jobId: 'job-cloud-1', status: 'running', route: 'cloud' };
        return {};
      },
      act: async () => undefined,
      busy: false,
    };
    const mounted = ui.mount(wrap(services, h(PdfConversion, { file: sampleFile, initialLocal: localMissing, initialSettings: cloudSettings({ acknowledged: false }), initialPlan: samplePlan })));
    try {
      await mounted.act(() => { click(mounted.find(n => n.type === 'button' && mounted.text(n).includes('开始云端解析'))); });
      await mounted.act(async () => { click(mounted.find(n => n.type === 'button' && mounted.text(n).includes('确认上传'))); });
      await mounted.flush(5);
      assert.equal(calls.find(([a]) => a === 'mineru.settings.set')[1].endpoint, 'https://parser.example.com/api/v4');
      assert.equal(calls.filter(([a]) => a === 'mineru.import').length, 0, 'nothing is imported on a refused consent');
      assert.match(mounted.text(), /没有记下确认/);
      assert.match(mounted.text(), /other\.example\.com\/v4/, 'the dialog now shows where the PDF would go');
    } finally {
      mounted.unmount();
    }
  });
});

test('permanent cloud failures hide "改用本机"; page-too-large offers "改用本机" without cloud "接着做" in both card and history', () => {
  const permanentJob = { id: 'j-perm', type: 'pdf-convert', route: 'cloud', filename: 'Broken.pdf', status: 'failed', retryable: false, errorCode: 'damaged', stage: '这个 PDF 读不出来', done: 0, total: 10, startedAt: new Date().toISOString() };
  const tooLargeJob = { id: 'j-big', type: 'pdf-convert', route: 'cloud', filename: 'HugePage.pdf', status: 'failed', retryable: true, errorCode: 'page-too-large', stage: '第 1 页超过云端上限', done: 0, total: 10, startedAt: new Date().toISOString() };
  const tooLargeRow = { id: 'j-big', filename: 'HugePage.pdf', bytes: 1024, pages: 10, pieces: 1, route: 'cloud', status: 'failed', phase: 'split', pagesDone: 0, attempts: 1, elapsedMs: 1000, startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), canRetry: true, live: false, failure: { stage: 'split', reason: '第 1 页超过云端上限', code: 'page-too-large' } };

  const permHtml = render(sh(ssr.PdfConvertJobs, { jobs: [permanentJob], onOpenSettings() {} }));
  assert.doesNotMatch(permHtml, /改用本机/, 'permanent cloud failure must not show a broken 改用本机 button');

  const bigCardHtml = render(sh(ssr.PdfConvertJobs, { jobs: [tooLargeJob], onOpenSettings() {} }));
  assert.match(bigCardHtml, /改用本机/, 'page-too-large cloud card offers 改用本机');
  assert.doesNotMatch(bigCardHtml, />接着做</, 'page-too-large cloud card does not offer cloud 接着做');

  const bigHistoryHtml = render(sh(ssr.PdfConvertHistory, { initialRecords: [tooLargeRow], now: Date.now() }));
  assert.match(bigHistoryHtml, /改用本机/, 'page-too-large history row keeps 改用本机');
  assert.doesNotMatch(bigHistoryHtml, />接着做</, 'page-too-large history row hides cloud 接着做');
});

test('a cloud job stopped for consent (no-ack) or for a changed endpoint offers 改用本机 first and 前往设置 beside it', () => {
  for (const errorCode of ['no-ack', 'endpoint-changed']) {
    const job = { id: `j-${errorCode}`, type: 'pdf-convert', route: 'cloud', filename: 'Book.pdf', status: 'failed', retryable: true, errorCode, failure: { code: errorCode, fix: 'settings' }, stage: '还没有确认上传说明', done: 0, total: 10, startedAt: new Date().toISOString() };
    const html = render(sh(ssr.PdfConvertJobs, { jobs: [job], onOpenSettings() {} }));
    assert.match(html, /改用本机/, `${errorCode}: 改用本机`);
    assert.match(html, /前往设置/, `${errorCode}: 前往设置`);
    assert.doesNotMatch(html, />接着做</, `${errorCode}: a run that would stop again at once is not the main action`);
  }
});

/** A book past both official limits: more pages than one file may have, and more than one day's top-priority quota. */
const longPlan = () => {
  const pages = MINERU.dailyPriorityPages + 200, size = MINERU.maxPages;
  const pieces = Array.from({ length: Math.ceil(pages / size) }, (_, index) => ({ index: index + 1, startPage: index * size + 1, endPage: Math.min(pages, (index + 1) * size), pages: Math.min(size, pages - index * size), estimatedBytes: 1024, cut: 'pages' }));
  return { name: 'Long.pdf', pages, bytes: 90 * 1024 * 1024, windows: [{ index: 1, startPage: 1, endPage: 50, pages: 50 }], pieces, limits: cloudLimits() };
};

test('the official limits and token facts are shown from the one MINERU table (Settings and the cloud plan), never as numbers written into wording', () => {
  const settings = render(sh(ssr.MineruSettings, { initialLocal: localMissing, initialSettings: cloudSettings() }));
  assert.match(settings, new RegExp(`单个文件最多 ${MINERU.maxPages} 页、${MINERU.maxBytes / 1024 / 1024} MB`));
  assert.match(settings, new RegExp(`每天前 ${MINERU.dailyPriorityPages} 页优先解析`));
  assert.match(settings, new RegExp(`API 管理页创建，有效期 ${MINERU.tokenValidityDays} 天`));
  assert.ok(settings.includes(MINERU.docsUrl));
  const long = render(sh(ssr.PdfConversion, { file: sampleFile, initialLocal: localMissing, initialSettings: cloudSettings({ acknowledged: true }), initialPlan: longPlan() }));
  assert.match(long, new RegExp(`每个账号每天前 ${MINERU.dailyPriorityPages} 页优先解析；这本书更长`));
  assert.match(long, new RegExp(`单个文件最多 ${MINERU.maxPages} 页、${MINERU.maxBytes / 1024 / 1024} MB，所以这本书会分段上传`));
  // A book within the daily quota says nothing about it; the local route says nothing about cloud limits.
  const short = render(sh(ssr.PdfConversion, { file: sampleFile, initialLocal: localMissing, initialSettings: cloudSettings({ acknowledged: true }), initialPlan: samplePlan }));
  assert.doesNotMatch(short, /优先解析/);
  const local = render(sh(ssr.PdfConversion, { file: sampleFile, initialLocal: localReady, initialSettings: localSettings(), initialPlan: longPlan() }));
  assert.doesNotMatch(local, /优先解析|MinerU 官方接口单个文件/);
});

test('MineruSettings reverts optimistic mode selection back to saved mode when mineru.settings.set fails', async () => {
  await withBrowserGlobals(async () => {
    const services = {
      call: async action => {
        if (action === 'mineru.settings.set') throw new Error('disk write failed');
        return {};
      },
      act: async () => undefined,
      busy: false,
    };
    const mounted = ui.mount(wrap(services, h(MineruSettings, {
      call: services.call,
      initialLocal: localMissing,
      initialSettings: localSettings(),
    })));
    try {
      const cloudRadio = mounted.find(n => n.type === 'input' && n.props.type === 'radio' && n.props.value === 'cloud');
      assert.ok(cloudRadio, 'cloud radio input is rendered');
      assert.equal(cloudRadio.props.checked, false, 'starts on local mode');

      await mounted.act(async () => { cloudRadio.props.onChange?.({ target: { checked: true, value: 'cloud' } }); });
      await mounted.flush(5);

      const afterCloud = mounted.find(n => n.type === 'input' && n.props.type === 'radio' && n.props.value === 'cloud');
      const afterLocal = mounted.find(n => n.type === 'input' && n.props.type === 'radio' && n.props.value === 'local');
      assert.equal(afterCloud.props.checked, false, 'mode reverted from cloud on save failure');
      assert.equal(afterLocal.props.checked, true, 'local mode restored on save failure');
      assert.match(mounted.text(), /disk write failed/);
    } finally {
      mounted.unmount();
    }
  });
});

test('English locale has 0 leaked Han characters across cloud settings, cloud conversion, upload confirmation dialog, and cloud failure cards', () => {
  const failedAuth = { id: 'j-en-1', type: 'pdf-convert', route: 'cloud', filename: 'Book.pdf', status: 'failed', retryable: true, errorCode: 'invalid-token', stage: 'MinerU 令牌无效：请到「设置 › PDF 转换（MinerU）」检查接口地址并重新粘贴有效的密钥。', done: 0, total: 50, env: { kind: 'cloud', endpoint: 'parser.example.com', modelVersion: 'vlm', language: 'ch' }, startedAt: new Date().toISOString() };
  const failedNet = { id: 'j-en-2', type: 'pdf-convert', route: 'cloud', filename: 'Book2.pdf', status: 'failed', retryable: true, errorCode: 'network', stage: '连不上 MinerU：请检查网络或接口地址后重试（已完成的部分会保留）。', done: 20, total: 50, startedAt: new Date().toISOString() };
  const historyRow = { id: 'j-en-2', filename: 'Book2.pdf', bytes: 1024, pages: 50, pieces: 1, route: 'cloud', status: 'failed', phase: 'parse', pagesDone: 20, attempts: 1, elapsedMs: 5000, startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), canRetry: true, live: false, env: { kind: 'cloud', endpoint: 'parser.example.com', modelVersion: 'vlm' }, failure: { stage: 'parse', piece: 1, reason: '连不上 MinerU：请检查网络或接口地址后重试（已完成的部分会保留）。', code: 'network' } };
  const elements = [
    sh(ssr.MineruSettings, { initialLocal: localMissing, initialSettings: localSettings() }),
    sh(ssr.MineruSettings, { initialLocal: localReady, initialSettings: cloudSettings() }),
    sh(ssr.MineruSettings, { initialLocal: localReady, initialSettings: cloudSettings({ acknowledged: true, acknowledgedAt: '2026-11-28T10:00:00Z' }) }),
    sh(ssr.PdfConversion, { file: sampleFile, initialLocal: localMissing, initialSettings: cloudSettings({ token: { set: false, hint: '', source: '' } }), initialPlan: samplePlan, onOpenSettings() {} }),
    sh(ssr.PdfConversion, { file: sampleFile, initialLocal: localMissing, initialSettings: cloudSettings({ acknowledged: false }), initialPlan: samplePlan, initialConfirmUpload: true }),
    sh(ssr.PdfConversion, { file: sampleFile, initialLocal: localMissing, initialSettings: cloudSettings({ acknowledged: true }), initialPlan: samplePlan }),
    sh(ssr.PdfConversion, { file: sampleFile, initialLocal: localMissing, initialSettings: cloudSettings({ acknowledged: true }), initialPlan: longPlan() }),
    sh(ssr.PdfConvertJobs, { jobs: [failedAuth, failedNet], onOpenSettings() {} }),
    sh(ssr.PdfDetail, { job: failedAuth }),
    sh(ssr.PdfConvertHistory, { initialRecords: [historyRow], now: Date.now() }),
  ];
  for (const el of elements) {
    const html = render(el, 'en');
    assert.doesNotMatch(html, han, html.slice(0, 300));
  }
});

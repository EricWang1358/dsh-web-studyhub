// #1765 (PR #1771): the MinerU modal follows the learner's PDF route. With the cloud on (mineru.plan says mode: 'cloud') the confirm screen
// says where the file goes, shows no local estimate or local-not-ready warning, and refuses to queue until a key and the upload consent are
// there (the consent can be given here for the full address it names). A failed cloud record offers 改用本机 (mineru.retry {jobId, route: 'local'}).
// A fake host only: 0 network, 0 real DSH host.
// Run: node --test tests/mineru-modal-cloud.test.mjs
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { after, describe, test } from 'node:test';
import React from 'react';
import { Box, render } from 'ink';
import stripAnsi from 'strip-ansi';
import { register } from 'tsx/esm/api';

const unregisterTsx = register();
after(() => {
  unregisterTsx?.();
});

const { MinerUModal } = await import('../src/views/sources/MinerUModal.tsx');
const { useTuiStore, DEFAULT_PREFERENCES } = await import('../src/state/store.ts');

const ENDPOINT = 'https://parser.example.com/api/v4';
const wait = (ms = 150) => new Promise((r) => setTimeout(r, ms));

function streams(columns = 120, rows = 36) {
  const stdin = new PassThrough();
  stdin.isTTY = true;
  stdin.setRawMode = () => stdin;
  stdin.ref = () => stdin;
  stdin.unref = () => stdin;
  const stdout = new PassThrough();
  stdout.isTTY = true;
  stdout.columns = columns;
  stdout.rows = rows;
  const chunks = [];
  stdout.on('data', (d) => chunks.push(d.toString('utf8')));
  return { stdin, stdout, frame: () => [...chunks].reverse().map((c) => stripAnsi(c)).find((c) => c.trim().length > 0) ?? '', clear: () => { chunks.length = 0; } };
}

function fakeHost({ plan = {}, records = [], ack, settings } = {}) {
  const calls = [];
  const host = {
    async call(action, args) {
      calls.push([action, args]);
      switch (action) {
        case 'mineru.history.list':
          return { ok: true, value: { records, total: records.length } };
        case 'mineru.local.status':
          return { ok: true, value: { state: 'not-installed', next: 'install' } };
        case 'mineru.plan':
          return {
            ok: true,
            value: {
              name: 'Book.pdf', pages: 120, bytes: 5 * 1024 * 1024,
              windows: [{ index: 1, startPage: 1, endPage: 50, pages: 50 }],
              localEstimateSeconds: { basic: 192, standard: 300 },
              mode: 'cloud', tokenSet: true, acknowledged: true, effectiveBaseUrl: ENDPOINT,
              ...plan,
            },
          };
        case 'mineru.settings.set':
          return ack ? ack(args) : { ok: true, value: { mode: 'cloud', acknowledged: true, effectiveBaseUrl: ENDPOINT, token: { set: true, hint: '••••9876' } } };
        case 'mineru.settings.get':
          return { ok: true, value: settings || { mode: 'cloud', acknowledged: false, effectiveBaseUrl: ENDPOINT, token: { set: true, hint: '••••9876' } } };
        case 'mineru.import':
          return { ok: true, value: { jobId: 'job-cloud-1', status: 'running', route: 'cloud' } };
        case 'mineru.retry':
          return { ok: true, value: { jobId: args.jobId, status: 'running', route: args.route || 'cloud' } };
        default:
          return { ok: true, value: {} };
      }
    },
  };
  return { host, calls };
}

function mount(host, io) {
  return render(
    React.createElement(Box, { width: 120, height: 36 },
      React.createElement(MinerUModal, { host, isActive: true, onClose: () => {} })),
    { stdin: io.stdin, stdout: io.stdout, interactive: true, exitOnCtrlC: false, debug: true },
  );
}

async function planBook(io) {
  await wait(200);
  io.stdin.write('/tmp/Book.pdf');
  await wait(150);
  io.stdin.write('\r');
  await wait(300);
}

const named = (calls, action) => calls.filter(([a]) => a === action);

describe('#1765 MinerU modal follows the cloud route', () => {
  test('cloud on, key and consent saved: the confirm screen names the upload host and hides the local estimate and local warning', async () => {
    useTuiStore.setState({ preferences: { ...DEFAULT_PREFERENCES, language: 'zh', asciiMode: false } });
    const { host, calls } = fakeHost();
    const io = streams();
    const inst = mount(host, io);
    try {
      await planBook(io);
      const screen = io.frame();
      assert.match(screen, /云端解析：文件会上传到 parser\.example\.com/, screen);
      assert.doesNotMatch(screen, /本机预计耗时/, 'no local estimate on the cloud route');
      assert.doesNotMatch(screen, /本机 MinerU 未就绪/, 'no local-not-ready warning on the cloud route');
      io.stdin.write('c');
      await wait(300);
      assert.equal(named(calls, 'mineru.import').length, 1, 'a ready cloud route queues the conversion');
    } finally {
      inst.unmount();
    }
  });

  test('cloud on without consent: confirm is blocked, [a] records consent for the full address, then [c] queues', async () => {
    useTuiStore.setState({ preferences: { ...DEFAULT_PREFERENCES, language: 'zh', asciiMode: false } });
    const { host, calls } = fakeHost({ plan: { acknowledged: false } });
    const io = streams();
    const inst = mount(host, io);
    try {
      await planBook(io);
      const screen = io.frame();
      assert.ok(screen.includes(ENDPOINT), `the full endpoint is shown before consent:\n${screen}`);
      assert.doesNotMatch(screen, /\[c \/ Enter\] 确认加入后台转换队列/);
      io.stdin.write('c');
      await wait(250);
      assert.equal(named(calls, 'mineru.import').length, 0, 'nothing is queued (nor uploaded) before consent');
      io.stdin.write('a');
      await wait(300);
      // The consent names the address the screen showed (the backend refuses it once Settings point elsewhere).
      assert.deepEqual(named(calls, 'mineru.settings.set'), [['mineru.settings.set', { acknowledge: true, endpoint: ENDPOINT }]]);
      io.stdin.write('c');
      await wait(300);
      assert.equal(named(calls, 'mineru.import').length, 1);
    } finally {
      inst.unmount();
    }
  });

  test('[a] after Settings moved to another endpoint: the consent is refused, the screen shows the new address, nothing is queued', async () => {
    useTuiStore.setState({ preferences: { ...DEFAULT_PREFERENCES, language: 'zh', asciiMode: false } });
    const moved = 'https://other.example.com/v4';
    const { host, calls } = fakeHost({
      plan: { acknowledged: false },
      ack: () => ({ ok: false, error: { code: 'endpoint-changed', message: '要确认的接口和设置里现在的接口不一样（设置刚被改过）：这次没有记下确认，也没有上传。请看一眼现在要上传到的接口，再确认一次' } }),
      settings: { mode: 'cloud', acknowledged: false, effectiveBaseUrl: moved, token: { set: true, hint: '••••9876' } },
    });
    const io = streams();
    const inst = mount(host, io);
    try {
      await planBook(io);
      io.stdin.write('a');
      await wait(350);
      assert.deepEqual(named(calls, 'mineru.settings.set'), [['mineru.settings.set', { acknowledge: true, endpoint: ENDPOINT }]]);
      assert.equal(named(calls, 'mineru.settings.get').length, 1, 'the settings are read again');
      const screen = io.frame();
      assert.ok(screen.includes(moved), `the screen now shows the new address:\n${screen}`);
      assert.ok(!screen.includes(ENDPOINT), `the old address is gone:\n${screen}`);
      io.stdin.write('c');
      await wait(250);
      assert.equal(named(calls, 'mineru.import').length, 0, 'still no consent, so nothing is queued');
    } finally {
      inst.unmount();
    }
  });

  test('cloud on without a key: confirm is blocked and the screen says where to add it (web Settings)', async () => {
    useTuiStore.setState({ preferences: { ...DEFAULT_PREFERENCES, language: 'zh', asciiMode: false } });
    const { host, calls } = fakeHost({ plan: { tokenSet: false, acknowledged: false } });
    const io = streams();
    const inst = mount(host, io);
    try {
      await planBook(io);
      const screen = io.frame();
      assert.match(screen, /还没有云端密钥/, screen);
      assert.match(screen, /StudyHub Desktop「设置 ›/, 'names the panel Settings, where the key is added');
      io.stdin.write('a');
      io.stdin.write('c');
      await wait(300);
      assert.equal(named(calls, 'mineru.import').length, 0);
      assert.equal(named(calls, 'mineru.settings.set').length, 0, 'no consent without a key');
    } finally {
      inst.unmount();
    }
  });

  test('English: the cloud line is translated', async () => {
    useTuiStore.setState({ preferences: { ...DEFAULT_PREFERENCES, language: 'en', asciiMode: false } });
    const { host } = fakeHost();
    const io = streams();
    const inst = mount(host, io);
    try {
      await planBook(io);
      assert.match(io.frame(), /Cloud conversion: the file will be uploaded to parser\.example\.com/, io.frame());
    } finally {
      inst.unmount();
      useTuiStore.setState({ preferences: { ...DEFAULT_PREFERENCES, language: 'zh' } });
    }
  });

  for (const retryFields of [{ canRetry: true }, {}]) {
    test(`a failed cloud record with canRetry ${retryFields.canRetry ?? 'omitted'} offers 改用本机 and retries locally`, async () => {
      useTuiStore.setState({ preferences: { ...DEFAULT_PREFERENCES, language: 'zh', asciiMode: false } });
      const record = { id: 'j-cloud-1', filename: 'Book.pdf', pages: 10, route: 'cloud', status: 'failed', ...retryFields, live: false, failure: { reason: '云端密钥无效', code: 'invalid-token' } };
      const { host, calls } = fakeHost({ records: [record] });
      const io = streams();
      const inst = mount(host, io);
      try {
        await wait(250);
        io.stdin.write('\u0014'); // Ctrl+T: history tab
        await wait(250);
        assert.match(io.frame(), /\[l\] 改用本机/, io.frame());
        io.stdin.write('l');
        await wait(300);
        assert.deepEqual(named(calls, 'mineru.retry'), [['mineru.retry', { jobId: 'j-cloud-1', route: 'local' }]]);
      } finally {
        inst.unmount();
      }
    });
  }

  for (const canRetry of [false, true]) {
    test(`a cloud page-too-large record (canRetry: ${canRetry}) offers only 改用本机: [l] sends route local, [r] sends nothing`, async () => {
      useTuiStore.setState({ preferences: { ...DEFAULT_PREFERENCES, language: 'zh', asciiMode: false } });
      const record = { id: 'j-big-1', filename: 'Big.pdf', pages: 10, route: 'cloud', status: 'failed', canRetry, live: false, failure: { reason: '有一页太大，云端收不了', code: 'page-too-large' } };
      const { host, calls } = fakeHost({ records: [record] });
      const io = streams();
      const inst = mount(host, io);
      try {
        await wait(250);
        io.stdin.write(''); // Ctrl+T: history tab
        await wait(250);
        const frame = io.frame();
        assert.match(frame, /\[l\] 改用本机/, frame);
        assert.doesNotMatch(frame, /\[r\] 可重试/, frame);
        io.stdin.write('r');
        await wait(250);
        assert.deepEqual(named(calls, 'mineru.retry'), []);
        io.stdin.write('l');
        await wait(300);
        assert.deepEqual(named(calls, 'mineru.retry'), [['mineru.retry', { jobId: 'j-big-1', route: 'local' }]]);
      } finally {
        inst.unmount();
      }
    });
  }

  test('a live or finished cloud record offers no 改用本机, and [l] does nothing', async () => {
    useTuiStore.setState({ preferences: { ...DEFAULT_PREFERENCES, language: 'zh', asciiMode: false } });
    const record = { id: 'j-run-1', filename: 'Run.pdf', pages: 10, route: 'cloud', status: 'failed', canRetry: false, live: true, failure: { reason: '有一页太大，云端收不了', code: 'page-too-large' } };
    const { host, calls } = fakeHost({ records: [record] });
    const io = streams();
    const inst = mount(host, io);
    try {
      await wait(250);
      io.stdin.write('');
      await wait(250);
      assert.doesNotMatch(io.frame(), /\[l\] 改用本机/, io.frame());
      io.stdin.write('l');
      await wait(250);
      assert.deepEqual(named(calls, 'mineru.retry'), []);
    } finally {
      inst.unmount();
    }
  });
});

// Behavior tests for TUI parallel cold-boot orchestration (#2484):
// Run: node --test packages/studyhub-tui/tests/cli-parallel-boot.test.mjs
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { tsImport } from 'tsx/esm/api';

const execFileAsync = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(here, '..');
const distCliPath = resolve(pkgRoot, 'dist', 'cli.mjs');

const { startParallelBoot } = await tsImport('../src/cli-boot.ts', import.meta.url);

const sleep = (ms) => new Promise((resolveTimer) => setTimeout(resolveTimer, ms));

async function withUnhandledRejectionCapture(fn) {
  const rejections = [];
  const handler = (reason) => {
    rejections.push(reason);
  };
  process.on('unhandledRejection', handler);
  try {
    await fn(rejections);
    // Allow a macrotask turn so any deferred unhandledRejection would surface.
    await sleep(10);
    assert.equal(rejections.length, 0, `Unexpected unhandledRejection(s): ${rejections.map(String).join('; ')}`);
  } finally {
    process.off('unhandledRejection', handler);
  }
}

describe('cli parallel cold-boot orchestration (#2484)', () => {
  test('1. starts both loaders before either is allowed to finish', async () => {
    const finish = Promise.withResolvers();
    const started = new Set();
    const boot = startParallelBoot({
      loadUi: async () => {
        started.add('ui');
        await finish.promise;
        return { uiReady: true };
      },
      loadHost: async () => {
        started.add('host');
        await finish.promise;
        return {
          host: { dispose: async () => {} },
          StudyHubTuiApp: function DummyApp() {
            return null;
          },
        };
      },
    });

    try {
      // The coordinator starts both loaders in the same turn, even while neither can finish.
      assert.deepEqual(started, new Set(['ui', 'host']), 'both loaders must start before either finishes');
      finish.resolve();
      const [ui, bundle] = await Promise.all([boot.uiPromise, boot.bootPromise]);
      assert.deepEqual(ui, { uiReady: true });
      assert.ok(bundle && typeof bundle.host.dispose === 'function', 'expected resolved host bundle');
    } finally {
      finish.resolve();
      await Promise.allSettled([boot.uiPromise, boot.bootPromise]);
      await boot.cancel();
    }
  });

  test('2. uiLoader rejection while hostLoader resolves late calls host.dispose() with 0 unhandled rejections', async () => {
    await withUnhandledRejectionCapture(async () => {
      let disposeCalls = 0;
      const boot = startParallelBoot({
        loadUi: async () => {
          await sleep(15);
          throw new Error('ui-import-failed');
        },
        loadHost: async () => {
          await sleep(70);
          return {
            host: {
              dispose: async () => {
                disposeCalls += 1;
              },
            },
            StudyHubTuiApp: () => null,
          };
        },
      });

      await assert.rejects(boot.uiPromise, { message: 'ui-import-failed' });
      const lateBundle = await boot.bootPromise;
      assert.equal(lateBundle, null);
      assert.equal(disposeCalls, 1, 'late-resolving host must be disposed cleanly on UI failure');
    });
  });

  test('3. explicit cancel() during in-flight hostLoader disposes host once and returns null', async () => {
    await withUnhandledRejectionCapture(async () => {
      let disposeCalls = 0;
      let cancelledFlag = false;
      const boot = startParallelBoot({
        loadUi: async () => {
          await sleep(60);
          return { ok: true };
        },
        loadHost: async () => {
          await sleep(70);
          return {
            host: {
              dispose: async () => {
                disposeCalls += 1;
              },
            },
            StudyHubTuiApp: () => null,
          };
        },
        isCancelled: () => cancelledFlag,
      });

      await sleep(15);
      cancelledFlag = true;
      await Promise.all([boot.cancel(), boot.cancel()]);
      const bundle = await boot.bootPromise;
      assert.equal(bundle, null);
      assert.equal(disposeCalls, 1, 'host.dispose() must run exactly once even when cancel() is called twice');
      const ui = await boot.uiPromise;
      assert.deepEqual(ui, { ok: true });
    });
  });

  test('4. hostLoader failure while uiLoader succeeds propagates cleanly with 0 unhandled rejections', async () => {
    await withUnhandledRejectionCapture(async () => {
      const boot = startParallelBoot({
        loadUi: async () => {
          await sleep(60);
          return { shellMounted: true };
        },
        loadHost: async () => {
          await sleep(15);
          throw new Error('host-init-failed');
        },
      });

      const ui = await boot.uiPromise;
      assert.deepEqual(ui, { shellMounted: true });
      await assert.rejects(boot.bootPromise, { message: 'host-init-failed' });
    });
  });

  test('5. built dist/cli.mjs --version and --help fast-paths exit 0 without booting host/UI', async () => {
    const [ver, help] = await Promise.all([
      execFileAsync(process.execPath, [distCliPath, '--version'], { encoding: 'utf8', timeout: 5000 }),
      execFileAsync(process.execPath, [distCliPath, '--help'], { encoding: 'utf8', timeout: 5000 }),
    ]);
    assert.match(ver.stdout, /^studyhub-tui \d+\.\d+\.\d+/);
    assert.equal(ver.stderr, '');
    assert.match(help.stdout, /Usage:|studyhub-tui/);
    assert.equal(help.stderr, '');
  });
});

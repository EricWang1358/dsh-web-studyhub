import test from 'node:test';
import assert from 'node:assert/strict';
import { paragraphKey } from '../lib/passage-translation.js';
import * as hostQueryStore from '../ui/host-query-store.js';
import { loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

const {
  entryFor, fetchQuery, invalidate, peekQuery, refreshQuery, resetHostQueries, setQueryData, watchQuery,
} = hostQueryStore;

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

const flushMicrotasks = async (turns = 4) => {
  for (let i = 0; i < turns; i += 1) await Promise.resolve();
};

function createReaderBody(paragraphText) {
  const listeners = new Map();
  const makeNode = (tag) => ({
    tagName: String(tag).toUpperCase(),
    nodeType: 1,
    parentElement: null,
    dataset: {},
    style: {},
    children: [],
    firstChild: null,
    isConnected: true,
    attributes: new Map(),
    setAttribute(name, value) { this.attributes.set(name, String(value)); },
    getAttribute(name) { return this.attributes.get(name) ?? null; },
    hasAttribute(name) { return this.attributes.has(name) || (name === 'data-study-marker' && 'studyMarker' in this.dataset); },
    remove() {
      this.isConnected = false;
      if (this.parentElement) {
        this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
        this.parentElement.firstChild = this.parentElement.children[0] || null;
        this.parentElement = null;
      }
    },
    append(child) {
      child.parentElement = this;
      child.isConnected = true;
      this.children.push(child);
      this.firstChild ??= child;
    },
    after(sibling) {
      sibling.parentElement = this.parentElement;
      sibling.isConnected = true;
    },
    closest(selector) {
      if (selector === '[data-tr-mark]' && this.dataset.trMark) return this;
      return this.parentElement ? this.parentElement.closest(selector) : null;
    },
  });
  const ownerDocument = {
    createElement: makeNode,
    createTreeWalker: () => {
      let read = false;
      return { nextNode: () => (read ? null : ((read = true), { nodeType: 3, data: paragraphText })) };
    },
  };
  const paragraphEl = { ...makeNode('p'), ownerDocument };
  const bodyEl = {
    ownerDocument,
    querySelectorAll: (selector) => (selector.includes('.reader-p') ? [paragraphEl] : []),
    closest: () => null,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
    clickMark() {
      const btn = paragraphEl.children.find((child) => child.className === 'tr-mark')?.firstChild;
      assert.ok(btn, 'expected paragraph 译 mark button to exist');
      const event = { target: btn, preventDefault() {}, stopPropagation() {} };
      for (const fn of [...(listeners.get('click') || [])]) fn(event);
    },
  };
  return { bodyEl, paragraphEl };
}

function blocksFromLayer(layer) {
  if (!layer?.props?.children) return [];
  const raw = Array.isArray(layer.props.children) ? layer.props.children.flat(Infinity) : [layer.props.children];
  return raw.filter((n) => n && typeof n === 'object' && n.props && ('onDelete' in n.props || 'onUndo' in n.props || 'onCancel' in n.props || 'onDismiss' in n.props));
}

const blockByState = (layer, state) => blocksFromLayer(layer).find((n) => n.props.state === state) || null;
const makeListResponse = (target, items = []) => ({ target, targetSource: 'default', glossary: [], modelAvailable: true, items, stale: [] });
const makeItem = (key, text, extra = {}) => ({
  key, kind: 'paragraph', sourceId: 's1', quote: 'Hello world paragraph.', target: 'zh', text, version: 1, history: [], warnings: [], outdated: false, ...extra,
});

/* ==================== host-query-store tests (Scenarios 1-4) ==================== */

test('host-query-store: in-flight fetchQuery resolving or rejecting after setQueryData is dropped', async () => {
  resetHostQueries();
  const resolveGate = deferred();
  const seen = [];
  const stop = watchQuery('retrieval.status', {}, () => seen.push({ ...entryFor('retrieval.status', {}).getSnapshot() }));

  const staleFetch = fetchQuery(() => resolveGate.promise, 'retrieval.status', {});
  setQueryData('retrieval.status', {}, { installed: true, source: 'write' });
  const countAfterWrite = seen.length;
  assert.deepEqual(peekQuery('retrieval.status', {}), { installed: true, source: 'write' });

  resolveGate.resolve({ installed: false, source: 'stale-resolve' });
  assert.deepEqual(await staleFetch, { installed: true, source: 'write' });
  assert.deepEqual(peekQuery('retrieval.status', {}), { installed: true, source: 'write' });
  assert.equal(seen.length, countAfterWrite, 'stale resolution must not notify watchers');
  assert.equal(entryFor('retrieval.status', {}).getSnapshot().error, null);

  const rejectGate = deferred();
  const staleReject = fetchQuery(() => rejectGate.promise, 'retrieval.status', {});
  setQueryData('retrieval.status', {}, { installed: true, source: 'write-2' });
  const countAfterWrite2 = seen.length;

  rejectGate.reject(new Error('late weak-network timeout'));
  assert.deepEqual(await staleReject, { installed: true, source: 'write-2' });
  assert.deepEqual(peekQuery('retrieval.status', {}), { installed: true, source: 'write-2' });
  assert.equal(entryFor('retrieval.status', {}).getSnapshot().error, null, 'stale rejection must not attach error');
  assert.equal(entryFor('retrieval.status', {}).getSnapshot().loading, false);
  assert.equal(seen.length, countAfterWrite2, 'stale rejection must not notify watchers');
  stop();
});

test('host-query-store: resetHostQueries invalidates in-flight resolutions and rejections from previous library', async () => {
  resetHostQueries();
  const libAResolve = deferred();
  const libAReject = deferred();
  const oldNotifications = [];
  const stopA = watchQuery('retrieval.status', { scope: 'a' }, () => oldNotifications.push('a'));
  const stopB = watchQuery('retrieval.status', { scope: 'b' }, () => oldNotifications.push('b'));

  const reqA = fetchQuery(() => libAResolve.promise, 'retrieval.status', { scope: 'a' });
  const reqB = fetchQuery(() => libAReject.promise, 'retrieval.status', { scope: 'b' });
  const beforeReset = oldNotifications.length;

  resetHostQueries();

  libAResolve.resolve({ library: 'A' });
  libAReject.reject(new Error('library A offline'));
  assert.equal(await reqA, undefined);
  assert.equal(await reqB, undefined);

  assert.equal(peekQuery('retrieval.status', { scope: 'a' }), undefined, 'stale resolve must not re-populate after reset');
  assert.equal(peekQuery('retrieval.status', { scope: 'b' }), undefined, 'stale reject must not re-populate after reset');
  assert.equal(oldNotifications.length, beforeReset, 'watchers from previous library must not fire after reset');
  assert.equal(hostQueryStore.cachedQueryCount(), 0, 'store stays empty after stale settlements');

  const fresh = await fetchQuery(async () => ({ library: 'B' }), 'retrieval.status', { scope: 'a' });
  assert.deepEqual(fresh, { library: 'B' });
  assert.deepEqual(peekQuery('retrieval.status', { scope: 'a' }), { library: 'B' });
  stopA();
  stopB();
});

test('host-query-store: refreshQuery and invalidate immediately supersede slow in-flight pre-write requests', async () => {
  resetHostQueries();
  const slowPreWrite = deferred();
  const fastPostWrite = deferred();
  const snapshots = [];
  const stop = watchQuery('mineru.settings.get', {}, () => snapshots.push({ ...entryFor('mineru.settings.get', {}).getSnapshot() }));

  const first = fetchQuery(() => slowPreWrite.promise, 'mineru.settings.get', {});
  let refreshedCalls = 0;
  const refreshed = refreshQuery(() => { refreshedCalls += 1; return fastPostWrite.promise; }, 'mineru.settings.get', {});
  assert.equal(refreshedCalls, 1, 'refreshQuery must start immediately without waiting for slow in-flight request');

  fastPostWrite.resolve({ version: 2 });
  assert.deepEqual(await refreshed, { version: 2 });
  assert.deepEqual(peekQuery('mineru.settings.get', {}), { version: 2 });
  const countAfterRefresh = snapshots.length;

  slowPreWrite.resolve({ version: 1 });
  assert.deepEqual(await first, { version: 2 });
  assert.deepEqual(peekQuery('mineru.settings.get', {}), { version: 2 }, 'stale pre-write response must not overwrite refreshQuery');
  assert.equal(snapshots.length, countAfterRefresh, 'stale pre-write response must not notify watchers');
  stop();

  resetHostQueries();
  const invGate1 = deferred();
  const invGate2 = deferred();
  let calls = 0;
  const call = () => { calls += 1; return calls === 1 ? invGate1.promise : invGate2.promise; };
  const invSeen = [];
  const stopInv = watchQuery('retrieval.status', {}, () => invSeen.push(peekQuery('retrieval.status', {})));
  const staleInvFetch = fetchQuery(call, 'retrieval.status', {});
  assert.equal(calls, 1);

  invalidate('retrieval.status');
  assert.equal(calls, 2, 'invalidate with active watcher must supersede in-flight request immediately');

  invGate1.resolve({ rev: 1 });
  await flushMicrotasks();
  assert.equal(peekQuery('retrieval.status', {}), undefined, 'stale pre-write settling early must be dropped');

  invGate2.resolve({ rev: 2 });
  await flushMicrotasks();
  await staleInvFetch;
  assert.deepEqual(peekQuery('retrieval.status', {}), { rev: 2 });
  assert.ok(!invSeen.some((v) => v?.rev === 1), 'watcher must never observe stale pre-write value');
  stopInv();
});

test('host-query-store: evicts oldest idle entries above MAX_CACHED_ENTRIES while preserving LRU, watched, and in-flight entries', async () => {
  resetHostQueries();
  assert.equal(hostQueryStore.MAX_CACHED_ENTRIES, 128);

  const activeGate = deferred();
  const stopWatched = watchQuery('watched.query', { id: 'keep' }, () => {});
  setQueryData('watched.query', { id: 'keep' }, { kept: 'watched' });
  const inFlightPromise = fetchQuery(() => activeGate.promise, 'inflight.query', { id: 'keep' });

  for (let i = 0; i < 40; i += 1) setQueryData('review.lookBack', { runId: i }, { runId: i });
  assert.deepEqual(peekQuery('review.lookBack', { runId: 1 }), { runId: 1 }, 'touching runId:1 refreshes LRU order');
  for (let i = 40; i < 160; i += 1) setQueryData('review.lookBack', { runId: i }, { runId: i });

  assert.ok(hostQueryStore.cachedQueryCount() <= hostQueryStore.MAX_CACHED_ENTRIES, `cached count exceeded ${hostQueryStore.MAX_CACHED_ENTRIES}`);
  assert.equal(peekQuery('review.lookBack', { runId: 0 }), undefined, 'oldest untouched idle entry must be evicted');
  assert.deepEqual(peekQuery('review.lookBack', { runId: 1 }), { runId: 1 }, 'LRU-touched entry must survive over older untouched entries');
  assert.deepEqual(peekQuery('watched.query', { id: 'keep' }), { kept: 'watched' }, 'watched entry must never be evicted');
  assert.equal(entryFor('inflight.query', { id: 'keep' }).promise !== null, true, 'in-flight entry must never be evicted');

  stopWatched();
  activeGate.resolve({ kept: 'resolved' });
  await inFlightPromise;
  for (let i = 160; i < 300; i += 1) setQueryData('review.lookBack', { runId: i }, { runId: i });
  assert.ok(hostQueryStore.cachedQueryCount() <= hostQueryStore.MAX_CACHED_ENTRIES);
  assert.equal(peekQuery('watched.query', { id: 'keep' }), undefined, 'unsubscribed idle entry becomes evictable');
  assert.equal(peekQuery('inflight.query', { id: 'keep' }), undefined, 'settled idle entry becomes evictable');
});

/* ==================== useBilingual tests (Scenarios 5-6) ==================== */

async function mountBilingualHarness({ initialItems = [], onCall, onUnmountedStateWrite } = {}) {
  const paragraphText = 'Hello world paragraph for weak network race testing.';
  const key = paragraphKey('s1', { text: paragraphText, ordinal: 0 });
  const { bodyEl } = createReaderBody(paragraphText);
  const toasts = [];
  const toastApi = { show: (entry) => toasts.push(entry), success() {}, info() {}, warning() {}, error() {}, dismiss() {} };

  const ui = await loadInteractiveUi(
    `
      export { default as useBilingual } from './ui/document-preview/translation/useBilingual.jsx';
      export { ToastContext } from './ui/components/Feedback.jsx';
      export { setUiLanguage } from './ui/i18n.js';
    `,
    { onUnmountedStateWrite },
  );
  ui.exports.setUiLanguage('zh');

  const call = async (op, args = {}) => {
    if (onCall) {
      const handled = await onCall(op, args);
      if (handled !== undefined) return handled;
    }
    if (op === 'materials.translation.list') return makeListResponse('zh', args.documentId === 'doc-A' ? initialItems : []);
    if (op === 'generation.translation.jobs') return { jobs: [] };
    return {};
  };

  const makeProps = (overrides = {}) => ({
    call,
    document: { documentId: 'doc-A', revision: 'r1' },
    source: { id: 's1' },
    view: 'read',
    paged: false,
    narrow: false,
    body: { current: bodyEl },
    scroller: { current: { clientWidth: 960 } },
    rendered: 0,
    outline: [],
    activeId: null,
    chapterLevel: 1,
    enabled: true,
    batchEnabled: true,
    ...overrides,
  });

  const hook = ui.mountHook(
    (props) => ui.exports.useBilingual(props),
    makeProps(),
    (el) => ui.React.createElement(ui.exports.ToastContext.Provider, { value: toastApi }, el),
  );
  await hook.flush(6);
  return { hook, bodyEl, key, makeProps, toasts };
}

test('useBilingual: switching documents drops late send/remove/undo/loadJobs results & errors and clears undo timers', async () => {
  await withBrowserGlobals(async () => {
    const scheduledUndoTimers = new Set();
    const clearedTimers = new Set();
    const origSetTimeout = globalThis.setTimeout;
    const origClearTimeout = globalThis.clearTimeout;
    globalThis.setTimeout = (fn, ms, ...rest) => {
      const handle = origSetTimeout(fn, ms, ...rest);
      if (ms === 8000) scheduledUndoTimers.add(handle);
      return handle;
    };
    globalThis.clearTimeout = (handle) => {
      if (scheduledUndoTimers.has(handle)) clearedTimers.add(handle);
      return origClearTimeout(handle);
    };

    try {
      const translateGate = deferred();
      const jobsDocAGate = deferred();
      let jobsCalls = 0;

      const { hook, bodyEl, key, makeProps } = await mountBilingualHarness({
        onCall: (op, args) => {
          if (op === 'materials.translation.translate') return translateGate.promise;
          if (op === 'generation.translation.jobs') {
            jobsCalls += 1;
            if (args.documentId === 'doc-A' && jobsCalls === 1) return jobsDocAGate.promise;
            return { jobs: [] };
          }
          return undefined;
        },
      });

      try {
        await hook.act(() => { bodyEl.clickMark(); });
        assert.ok(blockByState(hook.current.layer, 'pending'), 'doc-A translation is pending');

        await hook.act(() => { hook.rerender(makeProps({ document: { documentId: 'doc-B', revision: 'r1' } })); });
        await hook.flush(6);

        translateGate.resolve({ results: [{ index: 0, key, status: 'translated', item: makeItem(key, '来自文档A的过期译文') }] });
        jobsDocAGate.resolve({ jobs: [{ id: 'job-doc-A', status: 'running', total: 4, done: 1, scopeLabel: '本页', startedAt: '2026-12-06T00:00:00Z' }] });
        await hook.flush(6);

        assert.equal(hook.current.toolbar.props.hasTranslations, false, 'late doc-A translation must not leak into doc-B');
        assert.equal(blocksFromLayer(hook.current.layer).length, 0, 'doc-B must have zero leaked blocks');
        assert.equal(hook.current.notice, null, 'late doc-A jobs must not leak into doc-B notice');
      } finally {
        hook.unmount();
      }

      // Late remove() resolving after doc switch + undo() rejecting after doc switch + undo timer cleanup.
      const removeLateGate = deferred();
      const removeFastGate = deferred();
      const undoSaveGate = deferred();
      let deleteCount = 0;
      const harness2 = await mountBilingualHarness({
        initialItems: [makeItem(key, '文档A已有译文')],
        onCall: (op) => {
          if (op === 'materials.translation.delete') {
            deleteCount += 1;
            return deleteCount === 1 ? removeFastGate.promise : removeLateGate.promise;
          }
          if (op === 'materials.translation.save') return undoSaveGate.promise;
          return undefined;
        },
      });

      try {
        const okBlock = blockByState(harness2.hook.current.layer, 'ok');
        assert.ok(okBlock);
        const delPromise = harness2.hook.act(() => okBlock.props.onDelete());
        removeFastGate.resolve({ deleted: 1, removed: [makeItem(key, '文档A已有译文')] });
        await delPromise;
        await harness2.hook.flush(4);
        assert.ok(blockByState(harness2.hook.current.layer, 'undo'), 'undo block active on doc-A');
        assert.ok(scheduledUndoTimers.size >= 1, 'undo timer was scheduled');

        const undoBlock = blockByState(harness2.hook.current.layer, 'undo');
        const undoCall = harness2.hook.act(() => undoBlock.props.onUndo());
        await harness2.hook.act(() => {
          harness2.hook.rerender(harness2.makeProps({ document: { documentId: 'doc-C', revision: 'r1' } }));
        });
        await harness2.hook.flush(6);

        for (const handle of scheduledUndoTimers) {
          assert.ok(clearedTimers.has(handle), 'switching documents must clear pending undo timers');
        }

        undoSaveGate.reject(new Error('doc-A undo save failed late'));
        await undoCall;
        await harness2.hook.flush(6);
        assert.equal(blocksFromLayer(harness2.hook.current.layer).length, 0, 'late doc-A undo error must not leak into doc-C');

        // Also test late remove() resolving after switching away from doc-A.
        await harness2.hook.act(() => {
          harness2.hook.rerender(harness2.makeProps({ document: { documentId: 'doc-A', revision: 'r1' } }));
        });
        await harness2.hook.flush(6);
        const okAgain = blockByState(harness2.hook.current.layer, 'ok');
        const lateDel = harness2.hook.act(() => okAgain.props.onDelete());
        const timersBeforeSwitch = scheduledUndoTimers.size;
        await harness2.hook.act(() => {
          harness2.hook.rerender(harness2.makeProps({ document: { documentId: 'doc-D', revision: 'r1' } }));
        });
        await harness2.hook.flush(6);
        removeLateGate.resolve({ deleted: 1, removed: [makeItem(key, '文档A已有译文')] });
        await lateDel;
        await harness2.hook.flush(6);
        assert.equal(blocksFromLayer(harness2.hook.current.layer).length, 0, 'late doc-A remove must not inject undo block into doc-D');
        assert.equal(scheduledUndoTimers.size, timersBeforeSwitch, 'late doc-A remove must not schedule undo timer after switch');
      } finally {
        harness2.hook.unmount();
      }
    } finally {
      for (const handle of scheduledUndoTimers) origClearTimeout(handle);
      globalThis.setTimeout = origSetTimeout;
      globalThis.clearTimeout = origClearTimeout;
    }
  });
});

test('useBilingual: target language switch and unmount drop late send/remove results without stale state writes', async () => {
  await withBrowserGlobals(async () => {
    const translateGate = deferred();
    let currentTarget = 'zh';
    const unmountedWrites = [];

    const { hook, bodyEl, key } = await mountBilingualHarness({
      onUnmountedStateWrite: (name) => unmountedWrites.push(name),
      onCall: (op, args) => {
        if (op === 'materials.translation.list') return makeListResponse(currentTarget, []);
        if (op === 'materials.translation.glossary.set') {
          currentTarget = args.target;
          return { target: currentTarget, glossary: [] };
        }
        if (op === 'materials.translation.translate') return translateGate.promise;
        return undefined;
      },
    });

    await hook.act(() => { bodyEl.clickMark(); });
    assert.ok(blockByState(hook.current.layer, 'pending'));

    await hook.act(() => hook.current.toolbar.props.onTarget('en'));
    await hook.flush(6);
    assert.equal(hook.current.toolbar.props.target, 'en');

    translateGate.resolve({ results: [{ index: 0, key, status: 'translated', item: makeItem(key, '旧目标语译文') }] });
    await hook.flush(6);
    assert.equal(hook.current.toolbar.props.hasTranslations, false, 'stale target translation must not overwrite new target');
    assert.equal(blocksFromLayer(hook.current.layer).length, 0);
    hook.unmount();

    const unmountGate = deferred();
    const unmountHarness = await mountBilingualHarness({
      onUnmountedStateWrite: (name) => unmountedWrites.push(name),
      onCall: (op) => (op === 'materials.translation.translate' ? unmountGate.promise : undefined),
    });
    await unmountHarness.hook.act(() => { unmountHarness.bodyEl.clickMark(); });
    unmountHarness.hook.unmount();

    unmountGate.reject(new Error('network drop after unmount'));
    await flushMicrotasks(6);
    assert.equal(unmountedWrites.length, 0, 'late rejection after unmount must not write state');
  });
});

test('useBilingual: overlapping send() for same paragraph preserves newer requestId for cancel() and ignores stale req1 settlement', async () => {
  await withBrowserGlobals(async () => {
    const req1Gate = deferred();
    const req2Gate = deferred();
    const seenRequestIds = [];
    const cancelledRequestIds = [];
    const initialKey = paragraphKey('s1', { text: 'Hello world paragraph for weak network race testing.', ordinal: 0 });
    const v1 = makeItem(initialKey, '初版译文', { version: 1 });

    const { hook, key } = await mountBilingualHarness({
      initialItems: [v1],
      onCall: (op, args) => {
        if (op === 'materials.translation.translate') {
          seenRequestIds.push(args.requestId);
          return seenRequestIds.length === 1 ? req1Gate.promise : req2Gate.promise;
        }
        if (op === 'materials.translation.cancel') {
          cancelledRequestIds.push(args.requestId);
          return { cancelled: true };
        }
        return undefined;
      },
    });

    try {
      const okBlock = blockByState(hook.current.layer, 'ok');
      assert.ok(okBlock, 'initial translation block should be mounted');

      await hook.act(() => { okBlock.props.onRetranslate('first try'); });
      const pendingBlock = blockByState(hook.current.layer, 'pending');
      assert.ok(pendingBlock);
      await hook.act(() => { pendingBlock.props.onRetranslate('second try'); });
      assert.equal(seenRequestIds.length, 2, 'two overlapping translate requests started');
      const [req1Id, req2Id] = seenRequestIds;
      assert.notEqual(req1Id, req2Id);

      req1Gate.resolve({
        results: [{ index: 0, key, status: 'translated', item: makeItem(key, '过期的req1译文', { version: 2 }) }],
      });
      await hook.flush(6);

      const stillPending = blockByState(hook.current.layer, 'pending');
      assert.ok(stillPending, 'paragraph must remain pending while req2 is still in flight');
      assert.equal(stillPending.props.item.text, '初版译文', 'stale req1 must not overwrite visible translation');

      await hook.act(() => stillPending.props.onCancel());
      assert.deepEqual(cancelledRequestIds, [req2Id], 'req1 finally must not delete req2 from own.requests');

      req2Gate.resolve({
        results: [{ index: 0, key, status: 'translated', item: makeItem(key, '最新的req2译文', { version: 3 }) }],
      });
      await hook.flush(6);
      const settledBlock = blockByState(hook.current.layer, 'ok');
      assert.ok(settledBlock);
      assert.equal(settledBlock.props.item.text, '最新的req2译文');
    } finally {
      hook.unmount();
    }
  });
});

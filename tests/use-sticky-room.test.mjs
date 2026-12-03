import test from 'node:test';
import assert from 'node:assert/strict';
import { loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

function makeStyle() {
  const map = new Map();
  const calls = [];
  return {
    calls,
    getPropertyValue: (name) => map.get(name) ?? '',
    setProperty: (name, value) => { calls.push(['set', name, value]); map.set(name, value); },
    removeProperty: (name) => { calls.push(['remove', name]); map.delete(name); },
  };
}

function makeBar(offsetHeight) {
  const style = makeStyle();
  const ownerBox = { style };
  const element = {
    offsetHeight,
    closest: (selector) => (selector.includes('.question-area') ? ownerBox : null),
  };
  return { element, ownerBox, style };
}

test('useStickyRoom observes border-box, updates CSS property on border-box changes, and cleans up on unmount (#2069)', async () => {
  await withBrowserGlobals(async () => {
    const calls = [];
    let callback = null;
    let disconnected = 0;
    globalThis.ResizeObserver = class StubResizeObserver {
      constructor(cb) { callback = cb; }
      observe(target, options) { calls.push({ target, options }); }
      disconnect() { disconnected += 1; }
    };

    const ui = await loadInteractiveUi(`
      export { useStickyRoom } from './ui/use-sticky-room.js';
    `);
    const hook = ui.mountHook(({ variable }) => ui.exports.useStickyRoom(variable, '.question-area'), { variable: '--review-bar-room' });
    const { element, style } = makeBar(56);

    try {
      hook.current(element);
      assert.equal(style.getPropertyValue('--review-bar-room'), '56px', 'initial mount writes ceil(offsetHeight)');
      assert.equal(calls.length, 1);
      assert.equal(calls[0].target, element);
      assert.deepEqual(calls[0].options, { box: 'border-box' }, 'observes border-box so border/padding changes fire');

      // Border-box grows by 1px (e.g. [data-stuck] border-top) without content-box change
      element.offsetHeight = 57;
      callback();
      assert.equal(style.getPropertyValue('--review-bar-room'), '57px');

      // Same height again does not trigger a redundant style write
      const writesBefore = style.calls.length;
      callback();
      assert.equal(style.calls.length, writesBefore, 'unchanged height avoids redundant setProperty');

      // Border-box grows with fractional pixel (ceil rounds up)
      element.offsetHeight = 80.2;
      callback();
      assert.equal(style.getPropertyValue('--review-bar-room'), '81px');

      // Unmount (ref called with null) disconnects observer and clears CSS variable
      hook.current(null);
      assert.equal(disconnected, 1, 'observer disconnected on ref detach');
      assert.equal(style.getPropertyValue('--review-bar-room'), '', 'CSS variable removed on ref detach');
    } finally {
      hook.unmount();
    }
  });
});

test('useStickyRoom falls back to plain observe(element) if border-box option throws and still cleans up', async () => {
  await withBrowserGlobals(async () => {
    const calls = [];
    let disconnected = 0;
    globalThis.ResizeObserver = class LegacyResizeObserver {
      observe(target, options) {
        calls.push({ target, options });
        if (options !== undefined) throw new TypeError('unsupported options');
      }
      disconnect() { disconnected += 1; }
    };

    const ui = await loadInteractiveUi(`
      export { useStickyRoom } from './ui/use-sticky-room.js';
    `);
    const hook = ui.mountHook(() => ui.exports.useStickyRoom('--review-bar-room', '.question-area'), {});
    const { element, style } = makeBar(56);

    try {
      hook.current(element);
      assert.equal(calls.length, 2, 'retries observe(element) without options after TypeError');
      assert.deepEqual(calls[0].options, { box: 'border-box' });
      assert.equal(calls[1].options, undefined);
      assert.equal(style.getPropertyValue('--review-bar-room'), '56px');

      hook.current(null);
      assert.equal(disconnected, 1, 'cleanup still disconnects observer after fallback');
      assert.equal(style.getPropertyValue('--review-bar-room'), '', 'cleanup still removes CSS variable after fallback');
    } finally {
      hook.unmount();
    }
  });
});

test('useStickyRoom measures synchronously and cleans up when ResizeObserver is unavailable', async () => {
  await withBrowserGlobals(async () => {
    delete globalThis.ResizeObserver;
    const ui = await loadInteractiveUi(`
      export { useStickyRoom } from './ui/use-sticky-room.js';
    `);
    const hook = ui.mountHook(() => ui.exports.useStickyRoom('--review-bar-room', '.question-area'), {});
    const { element, style } = makeBar(64);

    try {
      hook.current(element);
      assert.equal(style.getPropertyValue('--review-bar-room'), '64px');

      hook.current(null);
      assert.equal(style.getPropertyValue('--review-bar-room'), '');
    } finally {
      hook.unmount();
    }
  });
});

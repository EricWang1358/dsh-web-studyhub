import assert from 'node:assert/strict';
import test from 'node:test';
import { rootContext } from '../lib/shared/cordis-root.js';

const ROOT = Symbol.for('cordis.root');

/** A Cordis 4.0.0-rc.12-style context (DSH 0.2.3): the root lives at the Context.root symbol, and reading `.root` throws. */
function newHostCtx(root) {
  return new Proxy({}, {
    get(_target, prop) {
      if (prop === ROOT) return root;
      if (prop === 'root') throw new Error('cannot get property "root" without inject');
      return undefined;
    },
  });
}

test('rootContext returns the symbol root on a new-host context without touching ctx.root', () => {
  const root = { name: 'root' };
  assert.strictEqual(rootContext(newHostCtx(root)), root);
});

test('rootContext keeps the ctx.root meaning on an old-host (DSH 0.2.2) context', () => {
  const root = { name: 'root' };
  assert.strictEqual(rootContext({ root }), root);
});

test('rootContext falls back to ctx itself when neither the symbol nor ctx.root provides a root', () => {
  const ctx = { name: 'child' };
  assert.strictEqual(rootContext(ctx), ctx);
  const newHostWithoutSymbol = newHostCtx(undefined);
  assert.strictEqual(rootContext(newHostWithoutSymbol), newHostWithoutSymbol);
});

test('rootContext passes nullish ctx through untouched', () => {
  assert.strictEqual(rootContext(null), null);
  assert.strictEqual(rootContext(undefined), undefined);
});

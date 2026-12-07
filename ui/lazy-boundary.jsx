import React, { useState } from 'react';
import { ui } from './i18n.js';
import { CrashFallback, Dialog, LoadingState } from './components/index.js';
import { useLiveEffect } from './use-async.js';

/**
 * A dynamically imported component for a dialog, overlay or collapsed section, kept out of the workspace's first load (#1997). It differs from
 * ui/deferred-view.jsx, which is for whole pages (React.lazy, Suspense and a render-error class boundary under the page's own boundary), in three ways a
 * modal needs: `loading` may be `null` (an overlay shows nothing while it loads) or a shell built from the props, a failed load shows its retry inside a Dialog that
 * the learner can close, and `onErrorClose(props)` tells the caller the dialog ended (HandOffSheet's onClosed(false)). A component that throws while rendering
 * is left to the page boundary above (ui/app/page-boundary.jsx). It uses no React.lazy, so these boundaries are not among the ones tests/client-boundaries.test.mjs
 * counts by React.lazy; that test loads their chunk (ui/app/modals/LazyDialogs.jsx) as an optional UI boundary instead, and tests/perf-first-load.test.mjs
 * holds them out of the first-load closure.
 */
export function lazyBoundary(load, { pick = (mod) => mod.default, loading, onErrorClose } = {}) {
  let cached = null;
  let pending = null;
  const resolve = () => {
    if (cached) return Promise.resolve(cached);
    if (!pending) {
      let loaded;
      try { loaded = load(); } catch (err) { return Promise.reject(err); }
      pending = Promise.resolve(loaded).then(
        (mod) => {
          pending = null;
          const Comp = pick(mod);
          if (!Comp) throw new Error('Missing lazy component export');
          cached = Comp;
          return Comp;
        },
        (err) => {
          pending = null;
          throw err;
        },
      );
    }
    return pending;
  };
  function LazyBoundary(props) {
    const [Loaded, setLoaded] = useState(() => cached);
    const [error, setError] = useState(null);
    const [attempt, setAttempt] = useState(0);

    useLiveEffect((isLive) => {
      if (Loaded || error) return;
      resolve().then(
        (Comp) => { if (isLive()) setLoaded(() => Comp); },
        (err) => { if (isLive()) setError(err); },
      );
    }, [Loaded, error, attempt]);

    if (error) {
      const fallback = (
        <CrashFallback
          error={error}
          title={ui('这个页面没能打开')}
          retryLabel={ui('重新加载')}
          onRetry={() => { cached = null; setError(null); setAttempt((n) => n + 1); }}
        />
      );
      const closeError = onErrorClose
        ? () => onErrorClose(props)
        : typeof props.onClose === 'function'
          ? props.onClose
          : null;
      if (closeError) {
        return <Dialog title={ui('这个页面没能打开')} size="md" onClose={closeError}>{fallback}</Dialog>;
      }
      return fallback;
    }
    if (!Loaded) {
      if (loading === null) return null;
      return loading ? loading(props) : <LoadingState label={ui('正在打开…')} />;
    }
    return <Loaded {...props} />;
  }
  LazyBoundary.preload = resolve;
  return LazyBoundary;
}

import React, { lazy, Suspense } from 'react';
import { ui } from './i18n.js';
import { CrashFallback, LoadingState } from './components/index.js';
import { normalizeThrownError } from './runtime-errors.js';

/** `loading`: what shows while the chunk arrives (a function of the view's props, so its words follow the interface language and it can wire a close); the workspace's own LoadingState by default. */
export function deferredView(load, { loading } = {}) {
  const View = lazy(load);
  return class DeferredView extends React.Component {
    constructor(props) {
      super(props);
      this.state = { View, hasError: false, error: null };
    }
    static getDerivedStateFromError(error) {
      return { hasError: true, error: normalizeThrownError(error).error };
    }
    componentDidCatch(error, info) {
      console.error('[study-workspace] deferred view render failed:', error, info);
    }
    render() {
      const { hasError, error } = this.state;
      if (hasError || error) return <CrashFallback error={error ?? normalizeThrownError(error).error} title={ui('这个页面没能打开')} retryLabel={ui('重新加载')}
        onRetry={() => this.setState({ View: lazy(load), hasError: false, error: null })} />;
      const CurrentView = this.state.View;
      // A view kept mounted out of sight (LiveClass keeps recording on every page) takes no room while its chunk loads:
      // a bar above the page that vanishes on arrival moves everything below it (46 px at 420 px).
      const fallback = this.props.visible === false ? null : loading ? loading(this.props) : <LoadingState label={ui('正在打开学习工作区…')} />;
      return <Suspense fallback={fallback}><CurrentView {...this.props} /></Suspense>;
    }
  };
}

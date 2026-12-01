import React from 'react';
import { ui } from '../i18n.js';
import { CrashFallback } from '../components/index.js';
import { DiagnosticContext } from '../components/diagnostic-context.js';
import { logError } from '../diagnostic-log.js';
import { normalizeThrownError } from '../runtime-errors.js';

/**
 * The error boundary of a page (#893): a render error in the page shows the crash notice in its place and nothing else changes, so the sidebar and
 * the top bar stay and the learner can open another page. PageView keys it by the page, so leaving a crashed page and coming back starts clean;
 * 重试 draws the same page again. `describe(error)` gives the text 复制诊断信息 copies (ui/diagnostics.js); it also goes down by context, so a boundary
 * inside the page (deferredView, a settings pane) offers the button in its own notice.
 */
export class PageBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, error: normalizeThrownError(error).error };
  }
  componentDidCatch(error) {
    const normalized = normalizeThrownError(error);
    let errorRequestId;
    try { errorRequestId = error?.requestId; } catch { errorRequestId = undefined; }
    logError({
      module: 'ui/page-boundary',
      requestId: this.props?.requestId || errorRequestId,
      message: '[study-workspace] page render failed:',
      error: normalized.error,
      meta: {
        boundary: this.props?.boundary || 'PageBoundary',
        ...(this.props?.page ? { page: this.props.page } : {}),
      },
    });
  }
  render() {
    const { hasError, error } = this.state;
    if (!hasError && !error) return <DiagnosticContext.Provider value={this.props.describe}>{this.props.children}</DiagnosticContext.Provider>;
    return <CrashFallback error={error ?? normalizeThrownError(error).error} title={ui('这个页面没能显示')} retryLabel={ui('重试')} diagnostic={this.props.describe}
      onRetry={() => this.setState({ hasError: false, error: null })} />;
  }
}

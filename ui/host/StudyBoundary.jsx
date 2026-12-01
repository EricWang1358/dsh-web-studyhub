import React from "react";
import { getUiLanguage, ui } from "../i18n.js";
import { diagnosticText } from "../diagnostics.js";
import { CrashFallback, Disclosure, InlineMessage } from "../components/index.js";
import { logError } from "../diagnostic-log.js";
import { installRuntimeErrorGuard, normalizeThrownError, safeErrorDetail } from "../runtime-errors.js";

// One render error anywhere in App would otherwise blank the whole study tab;
// the boundary keeps the slot alive, guards runtime errors/rejections, and offers a fresh remount.
export default class StudyBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null, runtimeError: null, nonce: 0 };
    this._unmounted = false;
    this._disposeGuard = null;
  }
  static getDerivedStateFromError(rawError) {
    const normalized = normalizeThrownError(rawError);
    return { hasError: true, error: normalized.error };
  }
  componentDidCatch(error) {
    const normalized = normalizeThrownError(error);
    let errorRequestId;
    try { errorRequestId = error?.requestId; } catch { errorRequestId = undefined; }
    logError({
      module: "ui/study-boundary",
      requestId: this.props?.requestId || errorRequestId,
      message: "[study-workspace] render failed:",
      error: normalized.error,
      meta: {
        boundary: this.props?.boundary || "StudyBoundary",
        ...(this.props?.page ? { page: this.props.page } : {}),
      },
    });
  }
  componentDidMount() {
    this._unmounted = false;
    this.installGuard();
  }
  componentDidUpdate(prevProps) {
    if ((prevProps.scope || "host") !== (this.props.scope || "host")) {
      this.installGuard();
    }
  }
  componentWillUnmount() {
    this._unmounted = true;
    this._disposeGuard?.();
    this._disposeGuard = null;
  }
  installGuard() {
    this._disposeGuard?.();
    this._disposeGuard = installRuntimeErrorGuard({
      scope: this.props.scope || "host",
      onError: (record) => {
        if (this._unmounted) return;
        this.setState({ runtimeError: record });
      },
    });
  }
  handleReload = () => {
    this.setState((s) => ({ hasError: false, error: null, runtimeError: null, nonce: s.nonce + 1 }));
  };
  handleDismissRuntimeError = () => {
    this.setState({ runtimeError: null });
  };
  describeError = (err) => {
    if (typeof this.props.diagnostic === "function") return this.props.diagnostic(err);
    if (typeof this.props.diagnostic === "string" && this.props.diagnostic) return this.props.diagnostic;
    const normalized = normalizeThrownError(err);
    return diagnosticText({
      language: getUiLanguage(),
      page: this.props.page || "workspace",
      error: normalized.error,
      edition: this.props.edition || (this.props.scope === "standalone" ? "desktop" : undefined),
    });
  };
  render() {
    const { hasError, error, runtimeError, nonce } = this.state;
    if (hasError || Boolean(error)) {
      const normalized = normalizeThrownError(error);
      return (
        <div className="study-app">
          <CrashFallback
            error={normalized.error}
            title={ui("学习工作台没能显示")}
            retryLabel={ui("重新加载")}
            diagnostic={this.describeError}
            onRetry={this.handleReload}
          />
        </div>
      );
    }
    const runtimeDetail = runtimeError ? (runtimeError.detail || safeErrorDetail(runtimeError.error)) : "";
    const standalone = this.props.scope === "standalone";
    return (
      <>
        {runtimeError ? (
          <div
            className={standalone ? "study-seat sh-runtime-notice" : "sh-runtime-notice"}
            data-runtime-error-source={runtimeError.source || "runtime"}
            style={{
              position: standalone ? "fixed" : "absolute",
              top: "var(--space-3, 12px)",
              left: "var(--space-3, 12px)",
              right: "var(--space-3, 12px)",
              maxWidth: "560px",
              marginInline: "auto",
              height: "auto",
              minHeight: 0,
              overflow: "visible",
              contain: "none",
              zIndex: "var(--z-toast, 40)",
            }}
          >
            <InlineMessage
              tone="error"
              boxed
              title={runtimeError.isChunkError ? ui("部分功能没能加载") : ui("后台操作遇到异常")}
              action={{ label: ui("重新加载"), onClick: this.handleReload }}
              onDismiss={this.handleDismissRuntimeError}
            >
              <span>
                {runtimeError.isChunkError
                  ? ui("可以继续当前操作，或点「重新加载」刷新界面（已保存的内容不会丢失）。")
                  : ui("当前页面仍可继续使用；如受影响，可点「重新加载」（已保存的内容不会丢失）。")}
              </span>
              {runtimeDetail && (
                <Disclosure className="sh-crash__detail" summary={ui("技术详情")}>
                  <code className="sh-crash__raw">{runtimeDetail}</code>
                </Disclosure>
              )}
            </InlineMessage>
          </div>
        ) : null}
        <React.Fragment key={nonce}>{this.props.children}</React.Fragment>
      </>
    );
  }
}

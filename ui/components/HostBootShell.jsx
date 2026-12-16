import React from "react";

/* Self-contained boot shell for ui/host.jsx (#630).
   Keep this file imported ONLY by ui/host.jsx and importing ONLY "react":
   scripts/build.mjs requires client.js to expose apply(ctx) with zero static
   chunk imports, so client.js must never share a chunk with workspace.jsx. */

/** The manager can show this before StudyHub's own UI and styles have loaded. */
export function HostUpdateButton({ label, loading, onClick }) {
  const ref = React.useRef(null);
  React.useLayoutEffect(() => {
    // DSH can retain the plugin list's scroll offset when opening the details.
    // Reveal this row once if it opened above the viewport, without moving focus.
    const button = ref.current;
    if (button && button.getBoundingClientRect().top < 0) button.scrollIntoView({ block: "center", inline: "nearest" });
  }, []);
  return (
    <button ref={ref} type="button" onClick={onClick} disabled={loading} aria-busy={loading} aria-haspopup="dialog"
      style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", whiteSpace: "nowrap",
        border: "1px solid color-mix(in srgb, currentColor 22%, transparent)", borderRadius: "7px",
        background: "transparent", color: "inherit", font: "inherit", fontSize: "13px", padding: "0 10px",
        minHeight: "28px", cursor: loading ? "progress" : "pointer" }}>
      {label}
    </button>
  );
}

const COMPOSER_FRAME_STYLE = {
  boxSizing: "border-box",
  height: "100%",
  minHeight: 0,
  paddingBottom: "calc(var(--dsh-composer-height, 152px) + 12px)",
};

const SHELL_STYLE = {
  boxSizing: "border-box",
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  justifyContent: "center",
  gap: "10px",
  maxWidth: "460px",
  margin: "24px auto",
  padding: "20px 22px",
  borderRadius: "10px",
  border: "1px solid color-mix(in srgb, currentColor 14%, transparent)",
  background: "color-mix(in srgb, currentColor 3%, transparent)",
  color: "inherit",
  fontSize: "14px",
  lineHeight: 1.55,
};

const LOADING_STYLE = {
  boxSizing: "border-box",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  minHeight: "140px",
  padding: "24px",
  color: "inherit",
  opacity: 0.72,
  fontSize: "13px",
};

const RETRY_BUTTON_STYLE = {
  appearance: "none",
  cursor: "pointer",
  padding: "6px 14px",
  borderRadius: "7px",
  border: "1px solid color-mix(in srgb, currentColor 24%, transparent)",
  background: "color-mix(in srgb, currentColor 8%, transparent)",
  color: "inherit",
  font: "inherit",
  fontSize: "13px",
  fontWeight: 500,
};

const DETAILS_PRE_STYLE = {
  margin: "6px 0 0",
  padding: "8px 10px",
  maxWidth: "100%",
  overflowX: "auto",
  whiteSpace: "pre-wrap",
  wordBreak: "break-word",
  borderRadius: "6px",
  background: "color-mix(in srgb, currentColor 6%, transparent)",
  fontSize: "12px",
};

/** The StudyHub mark for DSH's left sidebar, rendered without loading workspace chunks. */
export function StudyHubBrandGlyph({ size = 16 }) {
  return (
    <svg
      className="sh-icon"
      viewBox="0 0 32 32"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="7" y="4" width="20" height="24" rx="2.5" strokeWidth="2" />
      <path d="M4.5 9h4.5M4.5 16h4.5M4.5 23h4.5" strokeWidth="2" />
      <path d="M15.5 10h7.5M15.5 14h5" strokeWidth="1.6" opacity="0.7" />
      <path d="m15.5 20.5 2.4 2.4 4.9-5.4" strokeWidth="2.2" style={{ stroke: "var(--accent-soft, #c93d22)" }} />
    </svg>
  );
}

const MAX_DETAIL_CHARS = 2000;

const DEFAULT_SLOT_COPY = {
  loading: "Loading StudyHub…",
  failedTitle: "StudyHub couldn't finish loading",
  failedHint: "A plugin resource failed to load while your main chat stays available. Try loading StudyHub again.",
  retry: "Retry",
  details: "Technical details",
};

function truncateDetail(text) {
  return text.length > MAX_DETAIL_CHARS ? `${text.slice(0, MAX_DETAIL_CHARS)}…` : text;
}

function safeHostErrorDetail(error) {
  if (error == null) return "";
  if (typeof error === "string") return truncateDetail(error);
  if (typeof error === "number" || typeof error === "boolean" || typeof error === "bigint") return String(error);
  if (typeof error === "symbol") {
    try {
      return error.toString();
    } catch {
      return "Symbol";
    }
  }
  try {
    const msg = error?.message;
    if (typeof msg === "string" && msg) return truncateDetail(msg);
  } catch {
    // Throwing message getter: fall through to JSON / String fallbacks.
  }
  try {
    const seen = new WeakSet();
    const serialized = JSON.stringify(error, (_key, item) => {
      if (item && typeof item === "object") {
        if (seen.has(item)) return "[Circular]";
        seen.add(item);
      }
      return item;
    });
    if (typeof serialized === "string" && serialized) return truncateDetail(serialized);
  } catch {
    // Non-JSON-serializable object: try String / Object.prototype.toString.
  }
  try {
    return truncateDetail(String(error));
  } catch {
    try {
      return Object.prototype.toString.call(error);
    } catch {
      return "[unserializable error]";
    }
  }
}

function normalizeHostSlotError(error) {
  if (error) return error;
  const label = error === "" ? "empty string" : String(error);
  return new Error(`Unknown error (${label})`);
}

export function HostBootFallback({ status = "loading", error = null, copy = DEFAULT_SLOT_COPY, onRetry, composerOverlay = false }) {
  const resolvedCopy = copy || DEFAULT_SLOT_COPY;
  const detail = safeHostErrorDetail(error);
  const content = status === "error" ? (
    <div role="alert" style={SHELL_STYLE}>
      <strong style={{ fontSize: "15px", fontWeight: 600 }}>{resolvedCopy.failedTitle}</strong>
      <p style={{ margin: 0, opacity: 0.82 }}>{resolvedCopy.failedHint}</p>
      {typeof onRetry === "function" && (
        <button type="button" onClick={onRetry} style={RETRY_BUTTON_STYLE}>
          {resolvedCopy.retry}
        </button>
      )}
      {detail && (
        <details style={{ width: "100%", opacity: 0.78, fontSize: "12px" }}>
          <summary style={{ cursor: "pointer" }}>{resolvedCopy.details}</summary>
          <pre style={DETAILS_PRE_STYLE}>{detail}</pre>
        </details>
      )}
    </div>
  ) : (
    <div role="status" aria-live="polite" style={LOADING_STYLE}>
      <span>{resolvedCopy.loading}</span>
    </div>
  );
  return composerOverlay ? (
    <div className="study-seat-frame" data-conversation-composer-overlay="" style={COMPOSER_FRAME_STYLE}>
      {content}
    </div>
  ) : content;
}

/** React-only ErrorBoundary for DSH host slots so post-load slot crashes never white-screen DSH. */
export class HostSlotBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null, nonce: 0 };
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, error: normalizeHostSlotError(error) };
  }
  componentDidCatch(error, info) {
    try {
      console.error("[study-workspace] host slot render failed:", error, info);
    } catch {
      // Never throw from boundary logging.
    }
  }
  retry = () => {
    this.setState((prev) => ({ hasError: false, error: null, nonce: prev.nonce + 1 }));
    if (typeof this.props.onRetry === "function") this.props.onRetry();
  };
  render() {
    const { hasError, error, nonce } = this.state;
    if (!hasError && !error) return <React.Fragment key={nonce}>{this.props.children}</React.Fragment>;
    if (this.props.fallback !== undefined) return this.props.fallback;
    const resolvedCopy = (typeof this.props.copy === "function" ? this.props.copy() : this.props.copy) || DEFAULT_SLOT_COPY;
    return (
      <HostBootFallback
        status="error"
        error={error ?? normalizeHostSlotError(error)}
        copy={resolvedCopy}
        onRetry={this.retry}
        composerOverlay={Boolean(this.props.composerOverlay)}
      />
    );
  }
}

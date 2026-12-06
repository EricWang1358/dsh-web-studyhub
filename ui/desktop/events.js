/** Parse incremental SSE text frames from a streaming chunk buffer, returning any trailing incomplete frame. */
export function parseSseFrames(buffer, onFrame) {
  const normalized = String(buffer || '').replace(/\r\n/g, '\n');
  const blocks = normalized.split('\n\n');
  const remainder = blocks.pop() ?? '';
  for (const block of blocks) {
    let eventName = 'message';
    const dataLines = [];
    for (const line of block.split('\n')) {
      if (!line || line.startsWith(':')) continue;
      if (line.startsWith('event:')) eventName = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    }
    if (dataLines.length) onFrame({ event: eventName, data: dataLines.join('\n') });
  }
  return remainder;
}

const PERMANENT_STOP_STATUSES = new Set([403, 404, 405]);
const DEFAULT_CONNECT_TIMEOUT_MS = 15000;
const DEFAULT_MIN_HEALTHY_MS = 2000;
const DEFAULT_MAX_BUFFER_CHARS = 256 * 1024;

function cancelResponseBody(response) {
  try {
    const canceled = response?.body?.cancel?.();
    if (typeof canceled?.catch === 'function') canceled.catch(() => {});
  } catch {
    // Ignore response body cancellation errors during teardown or error handling.
  }
}

function capSseBuffer(buffer, maxBufferChars) {
  if (!(maxBufferChars > 0) || buffer.length <= maxBufferChars) return buffer;
  return buffer.slice(buffer.length - maxBufferChars);
}

async function releaseSseReader(reader, streamDone) {
  if (!streamDone) {
    try {
      await reader.cancel?.();
    } catch {
      // Ignore reader cancellation errors during teardown.
    }
  }
  try {
    reader.releaseLock?.();
  } catch {
    // Ignore reader lock release errors.
  }
}

async function readSseStream(reader, isStopped, dispatchFrame, maxBufferChars) {
  const decoder = new TextDecoder();
  let buffer = '';
  let streamDone = false;
  try {
    while (!isStopped()) {
      const chunk = await reader.read();
      if (!chunk || chunk.done) {
        streamDone = true;
        break;
      }
      if (isStopped()) break;
      const decoded = chunk.value ? decoder.decode(chunk.value, { stream: true }) : '';
      buffer = capSseBuffer(parseSseFrames(buffer + decoded, dispatchFrame), maxBufferChars);
    }
    if (!isStopped() && buffer) parseSseFrames(`${buffer}\n\n`, dispatchFrame);
  } finally {
    await releaseSseReader(reader, streamDone);
  }
}

function resolveStreamTarget(connection, fallbackBaseUrl, fallbackToken) {
  const current = typeof connection?.get === 'function' ? connection.get() : null;
  const baseUrl = String(current?.baseUrl ?? fallbackBaseUrl ?? '').replace(/\/+$/, '');
  const token = String(current?.token ?? fallbackToken ?? '');
  return { endpoint: `${baseUrl}/api/events`, token };
}

function makeFrameDispatcher(onEvent, onHealthy) {
  return ({ event, data }) => {
    if (event !== 'study:library-changed') {
      onHealthy?.();
      return;
    }
    try {
      const parsed = JSON.parse(data);
      if (parsed && typeof parsed === 'object') {
        onHealthy?.();
        onEvent(parsed);
      }
    } catch {
      // Ignore malformed event payloads.
    }
  };
}

function computeReconnectDelay(opts, attempt) {
  return Math.min(opts.reconnectMaxMs, Math.round(opts.reconnectBaseMs * (2 ** Math.min(attempt, 4))));
}

function createTimerSlot(clearTimer) {
  let handle = null;
  return {
    get active() { return handle !== null; },
    set(next) { handle = next; },
    reset() { handle = null; },
    clear() {
      if (handle === null) return;
      clearTimer(handle);
      handle = null;
    },
  };
}

async function fetchSseResponse(opts, target, activeController, connectTimer) {
  let timedOut = false;
  connectTimer.clear();
  if (opts.connectTimeoutMs > 0 && activeController) {
    const handle = opts.setTimer(() => {
      connectTimer.reset();
      timedOut = true;
      try { activeController.abort(); } catch { /* ignore */ }
    }, opts.connectTimeoutMs);
    handle?.unref?.();
    connectTimer.set(handle);
  }
  try {
    const response = await opts.fetchImpl(target.endpoint, {
      method: 'GET',
      headers: { Accept: 'text/event-stream', 'X-Study-Token': target.token },
      ...(activeController ? { signal: activeController.signal } : {}),
    });
    return { response, timedOut };
  } finally {
    connectTimer.clear();
  }
}

async function consumeSseResponse(opts, response, state, onEvent) {
  if (!response?.ok) {
    cancelResponseBody(response);
    return response && PERMANENT_STOP_STATUSES.has(response.status) ? 'stop' : 'retry';
  }
  const reader = response.body?.getReader?.();
  if (!reader) return 'stop';
  const openedAt = opts.now();
  let gotFrame = false;
  const dispatchFrame = makeFrameDispatcher(onEvent, () => { gotFrame = true; state.attempt = 0; });
  try {
    await readSseStream(reader, () => state.stopped, dispatchFrame, opts.maxBufferChars);
  } finally {
    if (gotFrame || (opts.now() - openedAt) >= opts.minHealthyMs) state.attempt = 0;
  }
  return 'retry';
}

function startSseSubscription(opts, onEvent) {
  const state = { stopped: false, inFlight: false, immediateReconnect: false, controller: null, attempt: 0 };
  const retryTimer = createTimerSlot(opts.clearTimer);
  const connectTimer = createTimerSlot(opts.clearTimer);

  const scheduleReconnect = () => {
    if (state.stopped) return;
    retryTimer.clear();
    const delay = computeReconnectDelay(opts, state.attempt);
    state.attempt += 1;
    const handle = opts.setTimer(() => { retryTimer.reset(); void connect(); }, delay);
    handle?.unref?.();
    retryTimer.set(handle);
  };

  const openStream = async () => {
    const target = resolveStreamTarget(opts.connection, opts.baseUrl, opts.token);
    const activeController = typeof AbortController === 'function' ? new AbortController() : null;
    state.controller = activeController;
    const { response, timedOut } = await fetchSseResponse(opts, target, activeController, connectTimer);
    if (timedOut || state.stopped) {
      cancelResponseBody(response);
      return 'retry';
    }
    return consumeSseResponse(opts, response, state, onEvent);
  };

  const connect = async () => {
    if (state.stopped) return;
    state.inFlight = true;
    let next = 'retry';
    try { next = await openStream(); } catch { next = 'retry'; }
    state.inFlight = false;
    if (state.stopped) return;
    if (state.immediateReconnect) { state.immediateReconnect = false; void connect(); return; }
    if (next === 'retry') scheduleReconnect();
  };

  const onConnectionChange = () => {
    if (state.stopped) return;
    state.attempt = 0;
    if (retryTimer.active) { retryTimer.clear(); void connect(); return; }
    if (state.inFlight) {
      state.immediateReconnect = true;
      connectTimer.clear();
      try { state.controller?.abort?.(); } catch { /* ignore */ }
      return;
    }
    void connect();
  };

  const unsubConnection = typeof opts.connection?.subscribe === 'function'
    ? opts.connection.subscribe(onConnectionChange)
    : () => {};
  void connect();

  return () => {
    state.stopped = true;
    unsubConnection();
    retryTimer.clear();
    connectTimer.clear();
    try { state.controller?.abort?.(); } catch { /* ignore */ }
  };
}

function resolveSubscriptionOptions(raw = {}) {
  const defaults = {
    baseUrl: '',
    token: '',
    connection: null,
    fetchImpl: globalThis.fetch,
    reconnectBaseMs: 500,
    reconnectMaxMs: 5000,
    connectTimeoutMs: DEFAULT_CONNECT_TIMEOUT_MS,
    minHealthyMs: DEFAULT_MIN_HEALTHY_MS,
    maxBufferChars: DEFAULT_MAX_BUFFER_CHARS,
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (id) => clearTimeout(id),
    now: () => Date.now(),
  };
  const opts = { ...defaults };
  for (const key of Object.keys(defaults)) {
    if (raw[key] !== undefined) opts[key] = raw[key];
  }
  return opts;
}

/**
 * Subscribe to the StudyHub Desktop sidecar's authenticated SSE push stream (`GET ${baseUrl}/api/events`
 * with `X-Study-Token`). Automatically reconnects with bounded backoff, guards handshake hangs with
 * `connectTimeoutMs`, releases stream readers/bodies cleanly, follows live sidecar restarts, and
 * degrades silently on older sidecars.
 */
export function createDesktopEventSubscription(options = {}) {
  const opts = resolveSubscriptionOptions(options);
  return (onEvent) => {
    if (typeof onEvent !== 'function' || typeof opts.fetchImpl !== 'function') return () => {};
    return startSseSubscription(opts, onEvent);
  };
}

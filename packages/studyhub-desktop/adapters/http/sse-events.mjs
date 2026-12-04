const HEARTBEAT_MS = 25_000;

function safeInvoke(fn) {
  if (typeof fn !== 'function') return;
  try {
    fn();
  } catch {
    /* ignore cleanup error */
  }
}

function formatSseFrame(event) {
  const rawName = typeof event?.type === 'string' ? event.type.replace(/[\r\n]+/g, ' ').trim() : '';
  const eventName = rawName || 'study:library-changed';
  return `event: ${eventName}\ndata: ${JSON.stringify(event ?? null)}\n\n`;
}

/**
 * Serve an authenticated loopback SSE stream (`GET /api/events`) for `study:library-changed` events.
 * Tracks open stream closers in `activeStreams` so server shutdown completes immediately.
 */
export function serveSseEvents({ req, res, origin, applyCorsHeaders, onSubscribeEvents, activeStreams }) {
  applyCorsHeaders(res, origin);
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  let closed = false;
  let unsubscribe = null;
  const writeChunk = (chunk) => {
    if (closed || res.destroyed || res.writableEnded) return;
    try {
      res.write(chunk);
    } catch {
      close();
    }
  };
  const heartbeat = setInterval(() => writeChunk(': keepalive\n\n'), HEARTBEAT_MS);
  heartbeat.unref?.();

  const close = () => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    activeStreams.delete(close);
    req.off?.('close', close);
    res.off?.('close', close);
    res.off?.('error', close);
    const unsub = unsubscribe;
    unsubscribe = null;
    safeInvoke(unsub);
    if (!res.destroyed && !res.writableEnded) {
      safeInvoke(() => res.end());
    }
  };

  activeStreams.add(close);
  req.once('close', close);
  res.once('close', close);
  res.once('error', close);

  writeChunk(`event: ready\ndata: ${JSON.stringify({ ok: true })}\n\n`);
  const onEvent = (event) => {
    if (closed || res.destroyed || res.writableEnded) return;
    let frame;
    try {
      frame = formatSseFrame(event);
    } catch {
      /* ignore unserializable payload so event bus never crashes */
      return;
    }
    writeChunk(frame);
  };

  try {
    const unsub = onSubscribeEvents(onEvent);
    if (typeof unsub === 'function') {
      if (closed) safeInvoke(unsub);
      else unsubscribe = unsub;
    }
  } catch {
    writeChunk(`event: error\ndata: ${JSON.stringify({ ok: false, error: 'Event subscription failed' })}\n\n`);
    close();
  }
}

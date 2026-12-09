/** Forward only the call fields used by the local recorder. */
export function recordCallTrace(entry, call) {
  try {
    entry.trace?.({
      id: call.callId, stage: call.kind,
      status: call.status === 'cancelled' ? 'canceled' : call.status !== 'ok' ? 'failed' : call.retry > 0 ? 'retried' : 'executed',
      startMs: Date.parse(call.startedAt), endMs: Date.parse(call.endedAt), model: call.model ?? null,
      usage: call.tokenUsage, retry: call.retry ?? 0, blockerCount: call.counts?.flagged,
    });
  } catch { /* Tracing never changes a model call. */ }
}

import http from "node:http";
import https from "node:https";

/* A small fetch-shaped client on node:https for the Gemini calls.

   Node's own fetch gives up on a response after five minutes and offers no way
   to change that without an extra package. Transcribing an hour of audio can
   take longer than that, and a request that is dropped is paid for again, so
   the caller sets the deadline instead (`timeoutMs`), sized to the work. Bodies
   are sent whole, which is what these calls need; only https is allowed (an API
   key never travels in the clear), except to the local machine for tests. */

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
const NULL_BODY_STATUSES = new Set([204, 205, 304]);
const STANDARD_METHODS = new Set(["DELETE", "GET", "HEAD", "OPTIONS", "POST", "PUT"]);

/** Snapshot of the runtime's original `fetch` before tests or previews replace `globalThis.fetch`. */
const NATIVE_FETCH = globalThis.fetch;

/** Default platform HTTP client, preserving dynamic `globalThis.fetch` test seams. */
export function hostFetch(input, init) {
  return globalThis.fetch(input, init);
}

/** Long-deadline HTTPS client for audio/model requests; a replaced `globalThis.fetch` (tests or preview) wins. */
export function defaultLongFetch(input, init) {
  return globalThis.fetch !== NATIVE_FETCH ? globalThis.fetch(input, init) : longFetch(input, init);
}

/** Same shape as a failed fetch: a TypeError whose `cause` says what really went wrong. */
const failure = (cause) => new TypeError("fetch failed", { cause });

/** Return a signal's abort reason, or a standard AbortError when the signal has none. */
export const abortReason = (signal) => (signal?.reason !== undefined ? signal.reason : new DOMException("The operation was aborted", "AbortError"));

function normalizeMethod(method = "GET") {
  const value = String(method);
  const upper = value.toUpperCase();
  return STANDARD_METHODS.has(upper) ? upper : value;
}

function normalizeHeaders(rawHeaders) {
  if (rawHeaders == null) return new Headers();
  if (typeof rawHeaders !== "object" || rawHeaders instanceof Headers || typeof rawHeaders[Symbol.iterator] === "function") {
    return new Headers(rawHeaders);
  }
  const filtered = {};
  for (const [name, value] of Object.entries(rawHeaders)) {
    if (value !== undefined) filtered[name] = value;
  }
  return new Headers(filtered);
}

function encodeSyncBody(body, headers) {
  if (body == null) return null;
  if (Buffer.isBuffer(body)) return body;
  if (ArrayBuffer.isView(body)) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  if (body instanceof ArrayBuffer || (typeof SharedArrayBuffer !== "undefined" && body instanceof SharedArrayBuffer)) {
    return Buffer.from(body);
  }
  if (body instanceof URLSearchParams) {
    if (!headers.has("content-type")) headers.set("content-type", "application/x-www-form-urlencoded;charset=UTF-8");
    return Buffer.from(body.toString(), "utf8");
  }
  return Buffer.from(String(body), "utf8");
}

function buildResponse(res, body) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(res.headers || {})) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) headers.append(name, item);
    } else {
      headers.append(name, value);
    }
  }
  const status = res.statusCode;
  return new Response(NULL_BODY_STATUSES.has(status) ? null : body, {
    status,
    statusText: res.statusMessage || "",
    headers,
  });
}

export function longFetch(input, init = {}) {
  return new Promise((resolve, reject) => {
    let url, method, headers, signal, timeoutMs, awaitPhysicalClose, hasRequestBody, rawBody;
    try {
      const options = init ?? {};
      const isRequest = input instanceof Request;
      const rawUrl = isRequest ? input.url : input;
      try {
        url = new URL(rawUrl instanceof URL ? rawUrl.href : String(rawUrl));
      } catch (error) {
        return reject(new TypeError("Invalid URL", { cause: error }));
      }
      method = normalizeMethod(options.method ?? (isRequest ? input.method : "GET"));
      const rawHeaders = isRequest && options.headers === undefined ? input.headers : options.headers;
      headers = normalizeHeaders(rawHeaders);
      signal = isRequest && options.signal === undefined ? input.signal : options.signal;
      timeoutMs = options.timeoutMs;
      awaitPhysicalClose = Boolean(options.awaitPhysicalClose);
      hasRequestBody = isRequest && options.body === undefined && input.body !== null;
      rawBody = options.body;
    } catch (error) {
      return reject(error);
    }

    const secure = url.protocol === "https:";
    if (!secure && !(url.protocol === "http:" && LOOPBACK.has(url.hostname))) return reject(new TypeError("Only https requests are sent"));
    const hasBody = rawBody !== undefined ? rawBody !== null : hasRequestBody;
    if ((method === "GET" || method === "HEAD") && hasBody) {
      return reject(new TypeError("Request with GET/HEAD method cannot have body"));
    }
    if (signal?.aborted) return reject(abortReason(signal));

    let timer, finished = false, request, pending, closed = false;
    const onAbort = () => {
      finish(reject, abortReason(signal));
      request?.destroy();
    };
    function finish(settle, value) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      if (awaitPhysicalClose && request && !closed) pending = () => settle(value);
      else settle(value);
    }

    const sendRequest = (payload) => {
      if (finished) return;
      if (signal?.aborted) return finish(reject, abortReason(signal));
      if (payload !== null) headers.set("content-length", String(payload.length));
      else headers.delete("content-length");
      try {
        request = (secure ? https : http).request(url, {
          method,
          headers: Object.fromEntries(headers.entries()),
        }, (res) => {
          const parts = [];
          res.on("data", (part) => { if (!finished) parts.push(part); });
          res.on("error", (error) => finish(reject, failure(error)));
          res.on("close", () => {
            if (!res.complete) finish(reject, failure(Object.assign(new Error("connection closed before the response finished"), { code: "ECONNRESET" })));
          });
          res.on("end", () => {
            if (finished) return;
            try {
              finish(resolve, buildResponse(res, Buffer.concat(parts)));
            } catch (error) {
              finish(reject, failure(error));
            }
          });
        });
        request.on("close", () => {
          closed = true;
          if (pending) {
            const settlePending = pending;
            pending = null;
            settlePending();
          } else if (!finished) {
            finish(reject, failure(Object.assign(new Error("request closed without a complete response"), { code: "ECONNRESET" })));
          }
        });
        request.on("error", (error) => finish(reject, failure(error)));
        request.end(payload);
      } catch (error) {
        finish(reject, failure(error));
        request?.destroy();
      }
    };

    signal?.addEventListener("abort", onAbort, { once: true });
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        finish(reject, failure(Object.assign(new Error(`no response within ${Math.round(timeoutMs / 1000)} seconds`), { code: "LONGFETCH_TIMEOUT", timeoutMs })));
        request?.destroy();
      }, timeoutMs);
    }
    const isBlobBody = !hasRequestBody && typeof Blob !== "undefined" && rawBody instanceof Blob;
    const isWrappedBody = !hasRequestBody && ((typeof FormData !== "undefined" && rawBody instanceof FormData) || (typeof ReadableStream !== "undefined" && rawBody instanceof ReadableStream));
    if (hasRequestBody) {
      input.arrayBuffer().then(
        (ab) => sendRequest(Buffer.from(ab)),
        (error) => finish(reject, error),
      );
    } else if (isBlobBody) {
      if (rawBody.type && !headers.has("content-type")) headers.set("content-type", rawBody.type);
      rawBody.arrayBuffer().then(
        (ab) => sendRequest(Buffer.from(ab)),
        (error) => finish(reject, error),
      );
    } else if (isWrappedBody) {
      try {
        const wrapped = new Response(rawBody);
        const wrappedContentType = wrapped.headers.get("content-type");
        if (wrappedContentType && !headers.has("content-type")) headers.set("content-type", wrappedContentType);
        wrapped.arrayBuffer().then(
          (ab) => sendRequest(Buffer.from(ab)),
          (error) => finish(reject, error),
        );
      } catch (error) {
        finish(reject, error);
      }
    } else {
      let payload;
      try {
        payload = encodeSyncBody(rawBody, headers);
      } catch (error) {
        return finish(reject, error);
      }
      sendRequest(payload);
    }
  });
}

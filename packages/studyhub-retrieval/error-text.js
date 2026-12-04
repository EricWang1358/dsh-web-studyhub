const DEFAULT_MAX_LENGTH = 400;

function safeProp(obj, key) {
  try {
    return obj?.[key];
  } catch {
    return undefined;
  }
}

function safeToString(value) {
  if (value === null || value === undefined) return '';
  const kind = typeof value;
  if (kind === 'string') return value;
  if (kind === 'number' || kind === 'boolean' || kind === 'bigint' || kind === 'symbol') {
    try { return String(value); } catch { return ''; }
  }
  if (kind === 'function') return '[function]';
  try {
    const fn = value.toString;
    if (typeof fn === 'function' && fn !== Object.prototype.toString) {
      const text = fn.call(value);
      if (typeof text === 'string' && text) return text;
    }
  } catch { /* ignore throwing toString */ }
  try {
    const json = JSON.stringify(value);
    if (json && json !== '{}') return json;
  } catch { /* ignore circular or throwing JSON */ }
  try {
    return Object.prototype.toString.call(value);
  } catch {
    return 'Unknown error';
  }
}

export function sanitizeErrorText(raw, maxScanLength = DEFAULT_MAX_LENGTH * 8) {
  let text = String(raw || '');
  if (text.length > maxScanLength) text = text.slice(0, maxScanLength);
  text = text.replace(/\r?\nRequire stack:\r?\n(?:\s*-\s+[^\r\n]*(?:\r?\n|$))*/gi, ' ');
  text = text.replace(/Require stack:\s*(?:\r?\n\s*-\s+[^\r\n]*)*/gi, '');
  text = text.replace(/\r?\n\s+at\s+[^\r\n]+/g, '');
  text = text
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)([^\s/@]+)@/gi, '$1[REDACTED]@')
    .replace(/\b(Bearer|Basic)\s+[^\s'",;}\]\r\n]+/gi, '$1 [REDACTED]')
    .replace(/(?<![A-Za-z0-9])sk-[A-Za-z0-9._-]{3,}/g, '[REDACTED]')
    .replace(/(?<![A-Za-z0-9])([\w-]*(?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|client[_-]?secret|secret|password|passwd|token))(\s*[:=]\s*)(?!\[REDACTED\])(?:"[^"]*"|'[^']*'|[^\s&,;}\]\r\n]+)/gi, '$1$2[REDACTED]');
  return text.replace(/\s+/g, ' ').trim();
}

export function formatRetrievalError(error, maxLength = DEFAULT_MAX_LENGTH) {
  if (error === null || error === undefined) return 'Unknown error';
  const scanCap = Math.max(maxLength * 8, DEFAULT_MAX_LENGTH * 8);
  const parts = [];
  const seen = new Set();
  let current = error;
  while (current !== null && current !== undefined && parts.length < 4) {
    if (typeof current === 'object') {
      if (seen.has(current)) break;
      seen.add(current);
    }
    let raw = '';
    if (typeof current === 'object') {
      const msg = safeProp(current, 'message');
      const code = safeProp(current, 'code');
      const name = safeProp(current, 'name');
      if (typeof msg === 'string' && msg.trim()) raw = msg;
      else if (msg !== undefined && msg !== null && typeof msg !== 'string') raw = safeToString(msg);
      else {
        const fallback = safeToString(current);
        if (fallback && fallback !== '[object Object]') raw = fallback;
        else if (typeof name === 'string' && name.trim()) raw = name;
        else raw = 'Unknown error';
      }
      if (typeof code === 'string' && code.trim() && !raw.includes(code)) raw = `${code}: ${raw}`;
    } else {
      raw = safeToString(current);
    }
    const clean = sanitizeErrorText(raw, scanCap);
    if (clean) parts.push(clean);
    current = typeof current === 'object' ? safeProp(current, 'cause') : undefined;
  }
  const combined = parts.join(' <- ') || 'Unknown error';
  return combined.length > maxLength ? `${combined.slice(0, maxLength - 3)}...` : combined;
}

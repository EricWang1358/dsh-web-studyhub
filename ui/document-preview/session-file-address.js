/** Mirrors DSH's public resource address format, without loading another host React bundle. */
export function sessionFileAddress(sessionId, path) {
  const segment = value => encodeURIComponent(value).replace(/%3A/gi, ':');
  return `dsh-resource://file/session/${segment(sessionId)}/${String(path).replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').split('/').map(segment).join('/')}`;
}

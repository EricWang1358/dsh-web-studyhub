import assert from 'node:assert/strict';

export function normalizeKeyCell(cell) {
  const cleaned = cell.trim().replace(/^`([^`]+)`$/, '$1');
  // Split slash-separated alternatives while preserving standalone `/` (feature finder shortcut).
  const parts = cleaned
    .replace(/\s+\/\s+\/$/g, ' / SLASH_TOKEN')
    .split(/\s+\/\s+/)
    .map((part) => (part === 'SLASH_TOKEN' ? '/' : part.trim()))
    .filter(Boolean);
  const out = [];
  for (const part of parts) {
    if (part === '← →') out.push('←', '→');
    else out.push(part);
  }
  return out;
}

export function extractKbdTokens(html) {
  const tokens = [];
  for (const match of html.matchAll(/<kbd>([^<]+)<\/kbd>/g)) {
    const raw = match[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
    tokens.push(...normalizeKeyCell(raw));
  }
  return tokens;
}

export function extractDtKeyStrings(html) {
  return [...html.matchAll(/<dt>([\s\S]*?)<\/dt>/g)].map(([, inner]) => (
    [...inner.matchAll(/<kbd>([^<]+)<\/kbd>/g)]
      .map(([, k]) => k.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim())
      .join(' / ')
  ));
}

export function parseShortcutSectionRows(markdown, heading, { stopAtSubheading = false } = {}) {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((line) => line.trim() === heading);
  assert.ok(start >= 0, `found section heading ${heading}`);
  const stopRe = stopAtSubheading ? /^###?\s+/ : /^##\s+/;
  const rows = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (stopRe.test(line)) break;
    if (!line.startsWith('|')) continue;
    const cells = line.split('|').slice(1, -1).map((cell) => cell.trim());
    if (cells.length < 2) continue;
    if (/^:?-{3,}:?$/.test(cells[0])) continue;
    if (/^(?:Key|按键)$/.test(cells[0])) continue;
    rows.push({ keyCell: cells[0], action: cells[1], tokens: normalizeKeyCell(cells[0]) });
  }
  return rows;
}

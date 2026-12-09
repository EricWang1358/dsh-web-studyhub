/* JSON and JSONL recognition shared by the document importer and converter parser. */
export const BOM = /^﻿/;
export const isObject = value => value && typeof value === 'object' && !Array.isArray(value);

export function parseJson(text) {
  const trimmed = String(text).replace(BOM, '').trimStart();
  if (trimmed[0] !== '[' && trimmed[0] !== '{') return undefined;
  try { return JSON.parse(trimmed); } catch { return undefined; }
}

function isPaddleBlock(item) {
  return isObject(item) && typeof item.block_label === 'string' && (typeof item.block_content === 'string' || typeof item.text === 'string');
}

function isPaddleLayoutEntry(item) {
  return isObject(item) && (typeof item.markdown === 'string' || typeof item.markdown?.text === 'string'
    || Array.isArray(item.prunedResult?.parsing_res_list) || Array.isArray(item.parsing_res_list));
}

export function paddleLayoutResults(value) {
  if (!isObject(value)) return null;
  const list = Array.isArray(value.layoutParsingResults) ? value.layoutParsingResults
    : Array.isArray(value.result?.layoutParsingResults) ? value.result.layoutParsingResults : null;
  if (!list) return null;
  return list.length === 0 || list.some(isPaddleLayoutEntry) ? list : null;
}

export function paddlePageTarget(value) {
  if (!isObject(value)) return null;
  const target = isObject(value.res) && Array.isArray(value.res.parsing_res_list) ? value.res : value;
  if (!Array.isArray(target.parsing_res_list)) return null;
  return target.parsing_res_list.some(isPaddleBlock) || 'page_index' in target || 'input_path' in target ? target : null;
}

function isPaddleJsonValue(value) {
  if (paddleLayoutResults(value) !== null || paddlePageTarget(value) !== null) return true;
  return Array.isArray(value) && value.length > 0 && value.every(item => paddleLayoutResults(item) !== null || paddlePageTarget(item) !== null);
}

export function parsePaddleJsonLines(text) {
  const trimmed = String(text ?? '').replace(BOM, '').trim();
  if (!trimmed.startsWith('{') || !trimmed.includes('\n')) return null;
  const rows = trimmed.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (rows.length < 2 || rows.some(line => !line.startsWith('{') || !line.endsWith('}'))) return null;
  const parsed = [];
  for (const line of rows) {
    let item;
    try { item = JSON.parse(line); } catch { return null; }
    if (!isPaddleJsonValue(item)) return null;
    parsed.push(item);
  }
  return parsed;
}

export function jsonKind(value) {
  if (Array.isArray(value)) {
    if (value.some(item => isObject(item) && 'page_idx' in item && 'type' in item)) return 'mineru-content-list';
    if (value.length && value.every(Array.isArray) && value.some(page => page.some(block => isObject(block) && 'type' in block))) return 'mineru-content-list-v2';
    if (isPaddleJsonValue(value)) return 'paddleocr-json';
    return null;
  }
  if (isObject(value) && (value.schema_name === 'DoclingDocument' || (Array.isArray(value.texts) && isObject(value.body)))) return 'docling-json';
  if (isPaddleJsonValue(value)) return 'paddleocr-json';
  return null;
}

/** Whether a text file is a converter's JSON/JSONL output (MinerU, Docling or PaddleOCR) rather than a question deck. */
export function looksLikeConvertedJson(input) {
  const json = parseJson(input);
  if (json !== undefined) return jsonKind(json) !== null;
  return parsePaddleJsonLines(input) !== null;
}

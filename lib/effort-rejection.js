/* A provider that refuses the reasoning level DSH sent (2.6.1).

   DSH lists the levels a model declares (`minimal`, `low`, … `max`) and sends the chosen id as the wire value. A gateway may still accept
   fewer values than the declaration says: it answers 400 `Invalid option: expected one of "off"|"low"|"medium"|…`
   for `reasoning_effort`. The light path picks the cheapest declared level (`minimal` counts as "off"), so a model that declares
   `minimal` but whose gateway only knows `off`/`low`/… failed every 帮我想想 call. The answer names the accepted values, so this module reads
   them and picks the nearest level the model still offers; the caller remembers it per model so only the first call pays the round trip. */

import { chooseEffort, classifyEffort } from './model-effort.js';

const IS_EFFORT_PARAM = /^reasoning[_ ]?effort$/i;
const HAS_EFFORT_NAME = /\breasoning[_ ]?effort\b/i;
const QUOTED_EFFORT = String.raw`(?:\\?"[\w-]+\\?"|\\?'[\w-]+\\?'|` + String.raw`\`[\w-]+\`)`;
const LIST_SEP = String.raw`(?:\s*\|\s*|\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+)`;
const EFFORT_LIST = new RegExp(
  String.raw`(?:expected one of|(?:must|should) be one of|(?:supported|allowed|valid)\s+(?:values|options)(?:\s+for\s+['"\`]?reasoning[_ ]?effort['"\`]?)?(?:\s+are)?)\s*:?\s*[[(]?\s*(${QUOTED_EFFORT}(?:${LIST_SEP}${QUOTED_EFFORT})*)`,
  'i',
);
const EFFORT_TOKEN = /\\?"([\w-]+)\\?"|\\?'([\w-]+)\\?'|`([\w-]+)`/g;
const NAMED_PARAM_PATTERNS = [
  /(?:^|[\s,({])["']?param(?:eter)?["']?\s*[:=]\s*["'`]?([a-z][\w-]*)["'`]?/gi,
  /\bparam(?:eter)?\s+["'`]([a-z][\w-]*)["'`]/gi,
  /\b(?:value|option|argument)\s+for\s+(?:(?:the\s+)?(?:param(?:eter)?|field)\s+)?["'`]([a-z][\w-]*)["'`]/gi,
  /\b(?:supported|allowed|valid)\s+(?:values|options)\s+for\s+["'`]?([a-z][\w-]*)["'`]?/gi,
];

function namesOtherParam(text) {
  return NAMED_PARAM_PATTERNS.some((pattern) => {
    for (const match of text.matchAll(pattern)) {
      if (!IS_EFFORT_PARAM.test(match[1])) return true;
    }
    return false;
  });
}

function extractEfforts(text) {
  const listed = EFFORT_LIST.exec(text);
  if (!listed) return null;
  const values = [...listed[1].matchAll(EFFORT_TOKEN)]
    .map((match) => match[1] ?? match[2] ?? match[3])
    .filter((value) => classifyEffort({ id: value }) !== null);
  return values.length ? values : null;
}

function parseJsonObject(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function effortsFromClauses(text) {
  for (const clause of String(text ?? '').split(';')) {
    if (!HAS_EFFORT_NAME.test(clause) || namesOtherParam(clause)) continue;
    const found = extractEfforts(clause);
    if (found) return found;
  }
  return null;
}

function effortsFromEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const rawParam = entry.param ?? entry.parameter ?? entry.field;
  const param = typeof rawParam === 'string' ? rawParam.trim() : '';
  const body = typeof entry.message === 'string' ? entry.message : '';
  if (param) return IS_EFFORT_PARAM.test(param) ? extractEfforts(body) : null;
  return effortsFromClauses(body);
}

/** The values a provider says it accepts for `reasoning_effort`, or null when the message is not that complaint. */
export function acceptedEfforts(message) {
  const text = String(message ?? '');
  if (!HAS_EFFORT_NAME.test(text)) return null;
  const parsed = parseJsonObject(text);
  if (parsed) {
    const list = Array.isArray(parsed.errors) ? parsed.errors : Array.isArray(parsed.error?.errors) ? parsed.error.errors : null;
    if (list) {
      for (const entry of list) {
        const found = effortsFromEntry(entry);
        if (found) return found;
      }
      return null;
    }
    const target = parsed.error && typeof parsed.error === 'object' ? parsed.error : parsed;
    if (typeof target.message === 'string' || typeof (target.param ?? target.parameter ?? target.field) === 'string') {
      return effortsFromEntry(target);
    }
  }
  return effortsFromClauses(text);
}

/**
 * The level to send instead of `sent`: of the levels the model offers (`offered`, ids) that the provider accepts, the nearest to it by
 * the shared mapping of lib/model-effort.js. `undefined` when nothing fits, which means "send no level" (the model's own default).
 */
export function replacementEffort(sent, accepted, offered) {
  const usable = (offered || []).map(String).filter((id) => accepted.includes(id)).map((id) => ({ id, name: id }));
  const strength = classifyEffort({ id: String(sent) });
  if (!usable.length || !strength || strength === 'default') return undefined;
  return chooseEffort(usable, strength).id;
}

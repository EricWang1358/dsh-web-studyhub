import { browserSession, readJSON, removeKey, writeJSON } from './storage.js';

const ORGANIZE_OPEN_KEY = 'study-sources-organize-open:v1';
let pendingOrganizeOpenFlag = false;

/** Signal `Sources` to open `the bulk organizer` on arrival (e.g. from `任务` -> `查看归属建议`). */
export function requestOpenSourcesOrganize() {
  pendingOrganizeOpenFlag = true;
  writeJSON(ORGANIZE_OPEN_KEY, Date.now(), browserSession());
}

/** Consume any pending request to open `the bulk organizer`. */
export function consumeOpenSourcesOrganize() {
  const fromMemory = pendingOrganizeOpenFlag;
  pendingOrganizeOpenFlag = false;
  const fromSession = Boolean(readJSON(ORGANIZE_OPEN_KEY, null, browserSession()));
  if (fromSession) removeKey(ORGANIZE_OPEN_KEY, browserSession());
  return fromMemory || fromSession;
}

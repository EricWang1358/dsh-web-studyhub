import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { renameWithRetry, retryDenied } from '../../../atomic-json.js';
import { RetrievalError } from '../../../retrieval.js';
import { assertParentDir, canIngest, inspectManifestFile, readResetMarker, retrievalHome, withIndexLock, writeManifest, writeResetMarker } from '../../../retrieval-index.js';
import { INDEX_TEXT } from '../../../retrieval-messages.js';

/* The Repair action of Settings › Material parsing… › Search extension, offered only while the search extension is installed but its server is not running (retrieval.status
   companion.notStarted). It does what the extension does with an index its server cannot open (packages/studyhub-retrieval/heal.js): the
   table folder is moved aside to chunks.lance.broken-<time> (never deleted) and reset.json says when, why and where. StudyHub cannot open
   the table itself (LanceDB is the extension's), and the extension already moves aside every table it finds broken when DSH starts, so
   here the learner's choice is the reason: what is left is an index the server still does not start with. This library's manifest is
   emptied as well (its pages listed as `reset`), so the next build sends every page again. DSH has to be restarted to start the server. */

/** <time> of chunks.lance.broken-<time>, the same as the extension's: the moment in UTC, safe in a Windows file name. */
export const resetStamp = date => date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');

async function pathExists(file) {
  try { await retryDenied(() => stat(file)); return true; }
  catch (error) {
    if (error?.code === 'ENOENT') {
      try { await assertParentDir(file); } catch { throw new RetrievalError('retrieval-repair-failed', INDEX_TEXT.repairFailed); }
      return false;
    }
    throw new RetrievalError('retrieval-repair-failed', INDEX_TEXT.repairFailed);
  }
}

/** Resolves { at, movedTo (null when there was no index folder) }; rejects with retrieval-running, retrieval-repair-failed, or fail-closed storage errors. */
export async function repairIndex({ port, root, now = () => new Date(), lockOptions }) {
  if (canIngest(port)) throw new RetrievalError('retrieval-running', INDEX_TEXT.repairRunning);
  return withIndexLock(async () => {
    if (canIngest(port)) throw new RetrievalError('retrieval-running', INDEX_TEXT.repairRunning);
    // Abort before moving chunks.lance aside if reset.json or manifest is unreadable or written by a newer release.
    try { await readResetMarker(); } catch (error) {
      if (error?.code !== 'json-corrupt') throw error;
    }
    const existing = await inspectManifestFile(root);
    if (existing.status === 'unsupported-version') throw existing.error;
    const resetIds = existing.status === 'ok'
      ? [...new Set([
          ...(Array.isArray(existing.value.reset) ? existing.value.reset.filter(id => typeof id === 'string') : []),
          ...Object.keys(existing.value.sources).filter(id => id !== '__proto__'),
        ])]
      : [];
    const home = retrievalHome(), table = join(home, 'lancedb', 'chunks.lance'), date = now();
    let movedTo = null;
    if (await pathExists(table)) {
      const base = `${table}.broken-${resetStamp(date)}`;
      let target = base;
      for (let n = 2; await pathExists(target); n++) target = `${base}-${n}`;
      try { await renameWithRetry(table, target); } catch { throw new RetrievalError('retrieval-repair-failed', INDEX_TEXT.repairFailed); }
      movedTo = target;
    }
    const marker = { at: date.toISOString(), reason: 'repair', movedTo };
    await writeResetMarker(marker, { lockOptions, recoverCorrupt: true });
    await writeManifest(root, { sources: {}, reset: resetIds }, { lockOptions, recoverCorrupt: true });
    return { at: marker.at, movedTo };
  }, lockOptions);
}

import { join } from 'node:path';
import { syncCourseReferences } from '../../lib/courses.js';
import { Store, normalizeState } from '../../lib/store.js';
import { withStoreLock } from '../../lib/store-lock.js';
import { readLibraryMetadata } from '../../lib/runtime/store-manifest.js';

const sqliteFile = root => join(root, 'library.sqlite');
const jsonCommitStages = {
  'before-manifest-replace': 'before-commit',
  'after-manifest-replace': 'after-commit',
};

/** Explicitly copy a readable JSON snapshot into a new SQLite experiment file. */
export async function seedSqliteFromJson(jsonRoot, sqliteRoot) {
  const json = new Store(jsonRoot);
  const source = await json.load();
  if (source.stamp === 'missing') {
    throw Object.assign(new Error('JSON storage experiment source has no study-workspace.json'), { code: 'ENOENT' });
  }
  json.assertWritable(source);
  const { createDatabase } = await import('./sqlite.mjs');
  await createDatabase(sqliteFile(sqliteRoot), source.state);
}

/** The snapshot and mutation subset used by the scratch runtime. */
export async function openStorage(root, { backend = 'json', onCommitStage } = {}) {
  if (backend === 'json') {
    return new Store(root, { onCommitStage: onCommitStage && (stage => {
      if (jsonCommitStages[stage]) return onCommitStage(jsonCommitStages[stage]);
    }) });
  }
  if (backend !== 'sqlite') throw new Error('Unknown storage experiment backend');

  const { openDatabase } = await import('./sqlite.mjs');
  const file = sqliteFile(root);
  const reader = openDatabase(file, { readOnly: true, snapshotCache: true });
  const read = () => {
    const state = reader.read();
    readLibraryMetadata(state);
    return state;
  };
  try {
    read();
  } catch (error) {
    reader.close();
    throw error;
  }
  return {
    root,
    read: async () => read(),
    async update(fn, changed = null, fields = null) {
      if (changed !== null || fields !== null) throw new Error('Storage experiment only supports full-snapshot writes');
      return withStoreLock(root, async () => {
        const previous = read();
        const working = normalizeState(structuredClone(previous));
        const result = await fn(working);
        syncCourseReferences(working);
        working.revision++;
        const next = normalizeState(working);
        // A dedicated writer lets reads continue to observe the last committed state.
        const writer = openDatabase(file);
        try {
          await writer.replaceSnapshot(next, previous.revision, onCommitStage);
        } finally {
          writer.close();
        }
        return result;
      });
    },
    close: () => reader.close(),
  };
}

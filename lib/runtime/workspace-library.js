import { access } from 'node:fs/promises';
import { join } from 'node:path';

/** The session workspace itself when it already holds a library, else a folder inside it. */
export async function workspaceLibrary(cwd) {
  try {
    await access(join(cwd, 'study-workspace.json'));
    return cwd;
  } catch {
    return join(cwd, '.dsh-study');
  }
}

/**
 * The library a folder holds. The DSH plugin keeps a workspace's library in the `.dsh-study` folder inside it (`workspaceLibrary` is
 * its rule), so a learner who picks that workspace means the library in it, not a new empty one beside it. A folder with a library of its
 * own, or with none anywhere, is the library itself.
 */
export async function libraryHeldBy(folder) {
  const inner = await workspaceLibrary(folder);
  if (inner === folder) return folder;
  return (await workspaceLibrary(inner)) === inner ? inner : folder;
}

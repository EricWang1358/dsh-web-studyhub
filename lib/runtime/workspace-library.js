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

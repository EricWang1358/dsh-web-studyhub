/* Run a workflow step's own shell script the way a GitHub runner's bash step does, so a gate is tested by what it does. */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

/** GitHub's Windows runners and Git for Windows ship bash next to git; elsewhere it is on PATH. */
function findBash() {
  if (process.platform !== 'win32') return 'bash';
  const exec = spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout?.trim();
  const candidate = exec ? resolve(exec, '..', '..', '..', 'bin', 'bash.exe') : '';
  return candidate && existsSync(candidate) ? candidate : null;
}
const bash = findBash();

/** The `skip` option of a test that needs bash. */
export const noBash = bash ? false : 'needs Git for Windows bash';

export function runStep(script, env, cwd = root) {
  const result = spawnSync(bash, ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], {
    cwd, encoding: 'utf8', env: { ...process.env, ...env }, windowsHide: true,
  });
  return { code: result.status, out: `${result.stdout}${result.stderr}` };
}

import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { dshHome } from './runtime/dsh-home.js';
import { convertHome } from './contexts/audio/recovery-probe.js';

/* Where PDF conversion keeps its temporary files: the DSH home (DSH_HOME when set), never the study library
   (which is exported, backed up and shown to the panel). One folder per library, named by a hash of its path. */

const sha16 = value => createHash('sha256').update(String(value)).digest('hex').slice(0, 16);

export { convertHome };
export const uploadsHome = root => join(convertHome(root), 'uploads');
/** Where a portable backup waits while it is uploaded (#1367-10): the DSH home too, never the library the learner syncs. */
export const backupUploadsHome = root => join(dshHome(), 'study', 'tmp', 'backup-upload', sha16(root));
export const resultsDir = (root, sourceHash) => join(convertHome(root), 'results', String(sourceHash).slice(0, 16));
const JOB_ID = /^[\w-]{8,64}$/;
export function jobDir(root, jobId) {
  if (!JOB_ID.test(String(jobId))) throw new Error('无效的转换任务');
  return join(convertHome(root), 'jobs', jobId);
}

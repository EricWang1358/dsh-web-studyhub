import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const compiled = await build({ stdin: { contents: `
  export { restoredNotice } from './ui/settings/backup-name.js';
  export { setUiLanguage } from './ui/i18n.js';`, resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'esm', loader: { '.css': 'text' }, logLevel: 'silent' });
const { restoredNotice, setUiLanguage } = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`);

test('the restore notice says where the previous data went, and names the files a restore took away only when it did', () => {
  setUiLanguage('zh-CN');
  assert.equal(restoredNotice({ backupPath: 'D:/lib/backups/before.json' }), '学习库已恢复。原数据已保存到 D:/lib/backups/before.json');
  assert.equal(restoredNotice({ revision: 3 }), '学习库已恢复。原数据已自动保存到当前学习库的 backups 文件夹。');
  const moved = restoredNotice({ backupPath: 'D:/lib/backups/before.json', removedFiles: { count: 3, path: 'D:/lib/backups/removed-by-restore-1' } });
  assert.equal(moved, '学习库已恢复。原数据已保存到 D:/lib/backups/before.json 这份备份里没有的 3 个伴学作答或全书历史文件没有删除，已移到 D:/lib/backups/removed-by-restore-1');
  setUiLanguage('en');
  assert.match(restoredNotice({ backupPath: 'p', removedFiles: { count: 3, path: 'q' } }), /3 companion progress or review book history files[^]*not deleted[^]*moved to q/);
});

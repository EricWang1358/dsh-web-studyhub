import { ui, uiFormat } from '../i18n.js';

/** What a finished restore says: where the previous data went and, only when a restore took progress or history files the backup does not supply
    out of the library (lib/contexts/library/operations.js `restore`), how many and where they are. */
export function restoredNotice(restored) {
  const saved = restored?.backupPath ? uiFormat('学习库已恢复。原数据已保存到 {0}', [restored.backupPath])
    : ui('学习库已恢复。原数据已自动保存到当前学习库的 backups 文件夹。');
  const moved = restored?.removedFiles;
  return moved ? `${saved} ${uiFormat('这份备份里没有的 {0} 个伴学作答或全书历史文件没有删除，已移到 {1}', [moved.count, moved.path])}` : saved;
}

/** The export file name: study-library-YYYY-MM-DD.json (local date). */
export function backupFileName(date = new Date()) {
  return `study-library-${date.toLocaleDateString('en-CA')}.json`;
}

/* The names a notice saved by an older version still carries (job files keep their message text). This file is the one place in lib/ that may write
   an old 「设置 › X」 name: tests/settings-categories.test.mjs reads every other string for a place the settings list does not show. */

/** The places of the settings an older notice names, and the path the settings list shows now (ui/settings-groups.js SETTINGS_CATEGORIES). */
const SETTINGS_RENAMES = [
  ['设置 › 音频转写', '设置 › 资料解析与检索扩展 › 音频转写'], ['设置 › PDF 转换', '设置 › 资料解析与检索扩展 › PDF 转换'], ['设置 › 检索扩展', '设置 › 资料解析与检索扩展 › 检索扩展'],
  ['设置 › 出题偏好', '设置 › 出题与笔记偏好'], ['设置 › 实验性功能', '设置 › 使用记录与实验功能 › 实验性功能'], ['设置 › 实验性 · Jev', '设置 › 使用记录与实验功能 › 实验性 · Jev'],
];

/** A saved message in the words of today: the earlier page names first, then the settings names. */
export function currentNames(text) {
  const earlier = text.replaceAll('音频转录', '音频转写').replaceAll('设置 › 扩展：文档转换与检索', '设置 › 检索扩展')
    .replaceAll('设置 › 扩展', '设置 › 检索扩展').replaceAll('设置 › MinerU 云端解析', '设置 › PDF 转换（MinerU）')
    .replaceAll('请在设置里把校对与翻译改为 Gemini', '请在「设置 › 音频转写 › 高级」里把校对与翻译改为 Gemini');
  return SETTINGS_RENAMES.reduce((out, [old, now]) => out.replaceAll(old, now), earlier);
}

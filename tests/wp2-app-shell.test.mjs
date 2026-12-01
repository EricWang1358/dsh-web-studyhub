import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { readAppSource } from './helpers/app-source.mjs';

const compiled = await build({ stdin: { contents: "export { libraryFolderName } from './ui/app/AppTopbar.jsx';",
  resolveDir: process.cwd(), loader: 'js' }, bundle: true, write: false, platform: 'node', format: 'cjs',
  external: ['react', 'react-dom'], loader: { '.css': 'text' }, logLevel: 'silent' });
const module = { exports: {} };
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
const { libraryFolderName } = module.exports;

test('the library location reads as the folder a learner recognises', () => {
  assert.equal(libraryFolderName('C:\\Users\\me\\Documents\\deepseek-harness\\default-workspace\\.dsh-study'), 'default-workspace');
  assert.equal(libraryFolderName('/home/me/CS1010 Course/.dsh-study'), 'CS1010 Course');
  assert.equal(libraryFolderName('D:\\notes\\library'), 'library');
  assert.equal(libraryFolderName('/srv/study/'), 'study');
  assert.equal(libraryFolderName('C:\\'), 'C:');
});

test('the app shell names the product StudyHub', async () => {
  const source = await readAppSource();
  assert.doesNotMatch(source, /Daily Flashcard/);
  // The tagline under the name is left out in the 极简 interface mode, so it may sit behind a condition.
  assert.match(source, /className="brand"[\s\S]{0,400}\{ui\(['"]StudyHub['"]\)\}(?:<small>|\{\w+ && <small>)/);
  assert.match(source, /<span className="crumb">\{ui\(['"]StudyHub['"]\)\}<\/span>/);
  assert.match(source, /data-tour="topbar-environment"/);
  assert.match(source, /settingsEntry\.setSettingsFocus\('settings-model'\)[\s\S]{0,120}nav\.navigate\('settings', \{ animate: true, keepTrail: false \}\)/);
});

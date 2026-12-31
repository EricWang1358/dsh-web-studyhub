import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { normalizeMarkdown, projectDocument } from '../lib/contexts/materials/files.js';
import { MAX_LOCAL_IMAGE_BYTES, safeStudyImage } from '../lib/study-image-policy.js';
import { omitLocalImagePayloads } from '../lib/study-image-markdown.js';
import { modelServices } from '../lib/runtime/models.js';
import { safeStudyImage as uiSafeStudyImage } from '../ui/study-media.js';

const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZkAAAAASUVORK5CYII=', 'base64');
const pngDataUri = `data:image/png;base64,${pngBytes.toString('base64')}`;

test('ui/study-media re-exports the single-sourced safeStudyImage policy from lib/study-image-policy', () => {
  assert.equal(uiSafeStudyImage, safeStudyImage);
});

test('normalizeMarkdown preserves safe http(s) and bounded raster data URI standalone image lines', () => {
  const input = [
    '# Lecture 1',
    '',
    '![Remote diagram](https://example.org/diagram.png)',
    '',
    '![Local host](http://127.0.0.1:4321/img/fig-1.png)',
    '',
    '![Titled](https://example.org/titled.png "Figure 2")',
    '',
    '![Balanced](https://example.org/fig(1).png)',
    '',
    '![Angle](<https://example.org/angle.png>)',
    '',
    `![Inline raster](${pngDataUri})`,
    '',
    'Closing paragraph.',
  ].join('\r\n');

  const normalized = normalizeMarkdown(input);
  assert.equal(normalized, [
    '# Lecture 1',
    '',
    '![Remote diagram](https://example.org/diagram.png)',
    '',
    '![Local host](http://127.0.0.1:4321/img/fig-1.png)',
    '',
    '![Titled](https://example.org/titled.png "Figure 2")',
    '',
    '![Balanced](https://example.org/fig(1).png)',
    '',
    '![Angle](<https://example.org/angle.png>)',
    '',
    `![Inline raster](${pngDataUri})`,
    '',
    'Closing paragraph.',
  ].join('\n'));
});

test('normalizeMarkdown drops relative, active, SVG, credentialed, malformed and oversized standalone images', () => {
  const oversized = Buffer.alloc(MAX_LOCAL_IMAGE_BYTES + 1);
  pngBytes.copy(oversized, 0, 0, 8);
  const oversizedDataUri = `data:image/png;base64,${oversized.toString('base64')}`;

  const droppedTargets = [
    './a.png',
    './fig(1).png',
    'images/fig1.png',
    '../parent/fig.png',
    '/abs/path.png',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9ImFsZXJ0KDEpIi8+',
    'data:image/png;base64,AAAA',
    oversizedDataUri,
    'https://user:secret@example.org/private.png',
    'https://example.org/has space.png',
    'https://example.org/ctrl\x07.png',
    'doc:5008352/tier:basic/page:1/block:1',
    '',
  ];

  const lines = ['Intro paragraph.', ''];
  for (const target of droppedTargets) {
    lines.push(`![dropped](${target})`, '');
  }
  lines.push('After images.');

  const normalized = normalizeMarkdown(lines.join('\n'));
  assert.equal(normalized, 'Intro paragraph.\n\nAfter images.');
});

test('normalizeMarkdown leaves fenced code blocks untouched', () => {
  const input = [
    'Before fence.',
    '',
    '```markdown',
    '![relative](./inside-backticks.png)',
    '![js](javascript:alert(1))',
    '![remote](https://example.org/inside.png)',
    '```',
    '',
    '~~~md',
    '![tilde](images/fig1.png)',
    '~~~',
    '',
    '![outside relative](./dropped.png)',
    '',
    'After fence.',
  ].join('\n');

  const normalized = normalizeMarkdown(input);
  assert.equal(normalized, [
    'Before fence.',
    '',
    '```markdown',
    '![relative](./inside-backticks.png)',
    '![js](javascript:alert(1))',
    '![remote](https://example.org/inside.png)',
    '```',
    '',
    '~~~md',
    '![tilde](images/fig1.png)',
    '~~~',
    '',
    'After fence.',
  ].join('\n'));
});

test('projectDocument preserves safe Markdown images while modelServices still omits raster data URIs', async () => {
  const md = [
    '# Notes',
    '',
    '![Figure A](https://example.org/a.png)',
    '',
    `![Embedded](${pngDataUri})`,
    '',
    '![Broken](./missing.png)',
    '',
    'Key takeaway.',
  ].join('\n');

  const projected = await projectDocument(Buffer.from(md, 'utf8'), { format: 'md', filename: 'notes.md' });
  assert.equal(projected.sources.length, 1);
  const stored = projected.sources[0].text;
  assert.ok(stored.includes('![Figure A](https://example.org/a.png)'));
  assert.ok(stored.includes(`![Embedded](${pngDataUri})`));
  assert.ok(!stored.includes('./missing.png'));

  const seen = [];
  const services = modelServices({
    complete: (system, prompt) => { seen.push({ system, prompt }); return 'ok'; },
    language: 'en',
  });
  await services.complete('Summarize', stored);
  assert.equal(seen.length, 1);
  assert.doesNotMatch(seen[0].prompt, /iVBOR|data:image\/png;base64/);
  assert.match(seen[0].prompt, /\[local image payload omitted\]/);
  assert.match(omitLocalImagePayloads(stored), /\[local image payload omitted\]/);
});

test('Material Reader renders safe Markdown images for imported .md materials while keeping raw HTML and .html images inert', async () => {
  const calls = [];
  const dompurifyStub = {
    name: 'dompurify-capture',
    setup(builder) {
      builder.onResolve({ filter: /^dompurify$/ }, () => ({ path: 'dompurify', namespace: 'stub' }));
      builder.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
        loader: 'js',
        contents: `
          export default {
            sanitize(html, config) {
              globalThis.__readerImgSanitizeCalls.push({ html, config });
              const forbidTags = new Set((config.FORBID_TAGS || []).map(t => t.toLowerCase()));
              let out = String(html);
              for (const tag of forbidTags) {
                out = out.replace(new RegExp('<' + tag + '\\\\b[^>]*>[\\\\s\\\\S]*?</' + tag + '>', 'gi'), '');
                out = out.replace(new RegExp('<' + tag + '\\\\b[^>]*\\\\/?>', 'gi'), '');
              }
              return out;
            }
          };
        `,
      }));
    },
  };

  const compiled = await build({
    stdin: {
      contents: `
        export { readerDocumentHtml } from './ui/document-preview/DocumentViewer.jsx';
        export { renderReaderMarkdown } from './ui/document-preview/reader/markdown.js';
      `,
      resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    external: ['react', 'react-dom', 'react/*', 'react-dom/*', '@base-ui/*', 'markdown-it', 'markdown-it-texmath', 'katex', 'katex/*'],
    plugins: [dompurifyStub],
    loader: { '.css': 'text' },
    logLevel: 'silent',
  });

  globalThis.__readerImgSanitizeCalls = calls;
  try {
    const mod = { exports: {} };
    new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(createRequire(import.meta.url), mod, mod.exports);
    const { readerDocumentHtml, renderReaderMarkdown } = mod.exports;

    const mdText = normalizeMarkdown([
      '# Illustrated Notes',
      '',
      '![Diagram](https://example.org/diagram.png)',
      '',
      '![Local](http://127.0.0.1:4321/pic.png)',
      '',
      `![Raster](${pngDataUri})`,
      '',
      '<img src="https://evil.example/raw.png" onerror="alert(1)">',
    ].join('\n'));

    const rawRendered = renderReaderMarkdown(mdText);
    assert.match(rawRendered, /<img src="https:\/\/example\.org\/diagram\.png" alt="Diagram" loading="lazy" referrerpolicy="no-referrer">/);
    assert.match(rawRendered, /<img src="http:\/\/127\.0\.0\.1:4321\/pic\.png" alt="Local" loading="lazy" referrerpolicy="no-referrer">/);
    assert.ok(rawRendered.includes(`src="${pngDataUri}"`), 'renderReaderMarkdown keeps valid raster data URI');
    assert.match(rawRendered, /&lt;img src=&quot;.*https:\/\/evil\.example\/raw\.png/, 'raw HTML <img> in Markdown stays escaped');
    assert.doesNotMatch(rawRendered, /<img[^>]*evil\.example/);

    const mdHtml = readerDocumentHtml({ reading: true, format: 'md', content: mdText });
    assert.match(mdHtml, /<img src="https:\/\/example\.org\/diagram\.png"/, 'imported .md material renders safe Markdown images in DocumentViewer');
    assert.match(mdHtml, /<img src="http:\/\/127\.0\.0\.1:4321\/pic\.png"/);
    assert.ok(mdHtml.includes(`src="${pngDataUri}"`));
    assert.doesNotMatch(mdHtml, /<img[^>]*evil\.example/);
    assert.ok(calls.length >= 1 && !calls[0].config.FORBID_TAGS.includes('img'), 'DocumentViewer enables markdownImages for format === md');

    const htmlOut = readerDocumentHtml({ reading: true, format: 'html', content: '<p>Hi</p><img src="https://example.org/x.png">' });
    assert.doesNotMatch(htmlOut, /<img\b/i, 'imported .html material still strips <img>');
    assert.ok(calls.at(-1).config.FORBID_TAGS.includes('img'), 'DocumentViewer keeps markdownImages disabled for format === html');
  } finally {
    delete globalThis.__readerImgSanitizeCalls;
  }
});

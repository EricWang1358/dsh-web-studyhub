import test from 'node:test';
import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { access, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  EXCLUDED_RUNTIME_PACKAGES,
  shouldStagePackageFile,
} from '../packages/studyhub-desktop/scripts/runtime-prune.mjs';
import { stageRuntime } from '../packages/studyhub-desktop/scripts/stage-runtime.mjs';

const exists = (target) => access(target).then(() => true, () => false);
const DEAD_ARTIFACT_RE = /\.(?:map|d\.ts|d\.mts|d\.cts|tsbuildinfo)$/i;
const MAX_STAGED_NODE_MODULES_BYTES = 22 * 1024 * 1024;
const MAX_STAGED_NODE_MODULES_FILES = 1300;

async function collectTreeStats(rootDir) {
  let bytes = 0;
  let files = 0;
  const deadArtifacts = [];

  async function walk(dir) {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile()) {
        const info = await stat(fullPath);
        bytes += info.size;
        files += 1;
        if (DEAD_ARTIFACT_RE.test(entry.name)) {
          deadArtifacts.push(fullPath);
        }
      }
    }
  }

  await walk(rootDir);
  return { bytes, files, deadArtifacts };
}

test('shouldStagePackageFile prunes dead artifacts and browser builds across POSIX and Windows paths', () => {
  assert.equal(EXCLUDED_RUNTIME_PACKAGES.has('@napi-rs/canvas'), true);

  for (const pkgName of ['pdfjs-dist', 'pdf-lib', 'temml', 'markdown-it', '@pdf-lib/standard-fonts']) {
    assert.equal(shouldStagePackageFile(pkgName, ''), true, `${pkgName} root must be kept`);
  }

  // Universal dead build artifacts across any package (POSIX and Windows separators)
  for (const rel of [
    'dist/index.js.map',
    'dist\\index.js.map',
    'index.d.ts',
    'types\\index.d.ts',
    'legacy/build/pdf.d.mts',
    'legacy\\build\\pdf.d.mts',
    'cjs/index.d.cts',
    'tsconfig.tsbuildinfo',
    'cjs\\build.tsbuildinfo',
  ]) {
    assert.equal(shouldStagePackageFile('markdown-it', rel), false, `expected dead artifact excluded: ${rel}`);
    assert.equal(shouldStagePackageFile('temml', rel), false, `expected dead artifact excluded in temml: ${rel}`);
  }

  // pdfjs-dist exclusions (POSIX and Windows separators)
  for (const rel of [
    'build',
    'build/pdf.mjs',
    'build\\pdf.mjs',
    'web',
    'web/viewer.mjs',
    'web\\viewer.mjs',
    'types',
    'types/src/pdf.d.ts',
    'image_decoders',
    'image_decoders/pdf.image_decoders.mjs',
    'webpack.mjs',
    'legacy/web',
    'legacy/web/pdf_viewer.mjs',
    'legacy\\web\\pdf_viewer.mjs',
    'legacy/image_decoders',
    'legacy\\image_decoders\\pdf.image_decoders.mjs',
    'legacy/webpack.mjs',
    'legacy/build/pdf.min.mjs',
    'legacy\\build\\pdf.min.mjs',
    'legacy/build/pdf.worker.min.mjs',
    'legacy/build/pdf.sandbox.mjs',
    'legacy/build/pdf.sandbox.min.mjs',
    'legacy/build/pdf.mjs.map',
    'legacy\\build\\pdf.worker.mjs.map',
  ]) {
    assert.equal(shouldStagePackageFile('pdfjs-dist', rel), false, `expected pdfjs-dist path excluded: ${rel}`);
  }

  // pdfjs-dist required runtime files
  for (const rel of [
    'package.json',
    'LICENSE',
    'legacy',
    'legacy/build',
    'legacy\\build',
    'legacy/build/pdf.mjs',
    'legacy\\build\\pdf.mjs',
    'legacy/build/pdf.worker.mjs',
    'legacy\\build\\pdf.worker.mjs',
    'cmaps',
    'cmaps/78-EUC-H.bcmap',
    'standard_fonts',
    'standard_fonts/LiberationSans-Regular.ttf',
    'wasm',
    'wasm/openjpeg.wasm',
    'iccs',
    'iccs/CGATS001Compat-v2-micro.icc',
  ]) {
    assert.equal(shouldStagePackageFile('pdfjs-dist', rel), true, `expected pdfjs-dist runtime path kept: ${rel}`);
  }

  // pdf-lib exclusions and kept CJS runtime
  for (const rel of [
    'dist',
    'dist/pdf-lib.js',
    'dist\\pdf-lib.min.js',
    'es',
    'es/index.js',
    'es\\index.js',
    'ts3.4',
    'ts3.4/cjs/index.js',
    'src',
    'src/index.ts',
    'yarn.lock',
    'cjs/index.js.map',
    'cjs\\index.d.ts',
  ]) {
    assert.equal(shouldStagePackageFile('pdf-lib', rel), false, `expected pdf-lib path excluded: ${rel}`);
  }
  for (const rel of ['package.json', 'LICENSE.md', 'cjs', 'cjs/index.js', 'cjs\\api\\PDFDocument.js']) {
    assert.equal(shouldStagePackageFile('pdf-lib', rel), true, `expected pdf-lib runtime path kept: ${rel}`);
  }

  // Prefix-neighbor names must not match directory prefix exclusions
  assert.equal(shouldStagePackageFile('pdfjs-dist', 'build-info.js'), true);
  assert.equal(shouldStagePackageFile('pdf-lib', 'dist-extra.js'), true);
  assert.equal(shouldStagePackageFile('pdf-lib', 'src-helper.js'), true);

  // Other packages keep runtime dist/lib files
  assert.equal(shouldStagePackageFile('temml', 'dist/temml.mjs'), true);
  assert.equal(shouldStagePackageFile('temml', 'dist\\temml.cjs'), true);
  assert.equal(shouldStagePackageFile('ts-fsrs', 'dist/index.mjs'), true);
  assert.equal(shouldStagePackageFile('@pdf-lib/standard-fonts', 'lib/index.js'), true);
});

test('stageRuntime prunes @napi-rs/canvas, dead artifacts, and unused PDF builds and runs all staged deps in isolation', async (t) => {
  const workDir = await mkdtemp(join(tmpdir(), 'studyhub-stage-prune-'));
  const runtimeDir = join(workDir, 'runtime');
  const stubNode = join(workDir, 'stub-node');

  try {
    await writeFile(stubNode, '#!/usr/bin/env node\n', 'utf8');
    await stageRuntime({ outdir: runtimeDir, nodePath: stubNode });

    await t.test('staged node_modules meets quantitative and hygiene budgets', async () => {
      const stagedModules = join(runtimeDir, 'node_modules');
      assert.equal(await exists(join(stagedModules, '@napi-rs')), false, '@napi-rs scope must not be staged');

      const topScopes = await readdir(stagedModules);
      assert.equal(topScopes.some((name) => name.includes('canvas')), false);

      // Excluded pdfjs-dist and pdf-lib directories/files must be absent
      for (const rel of [
        'pdfjs-dist/build',
        'pdfjs-dist/web',
        'pdfjs-dist/types',
        'pdfjs-dist/image_decoders',
        'pdfjs-dist/webpack.mjs',
        'pdfjs-dist/legacy/web',
        'pdfjs-dist/legacy/image_decoders',
        'pdfjs-dist/legacy/webpack.mjs',
        'pdfjs-dist/legacy/build/pdf.min.mjs',
        'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
        'pdfjs-dist/legacy/build/pdf.sandbox.mjs',
        'pdfjs-dist/legacy/build/pdf.sandbox.min.mjs',
        'pdf-lib/dist',
        'pdf-lib/es',
        'pdf-lib/ts3.4',
        'pdf-lib/src',
        'pdf-lib/yarn.lock',
      ]) {
        assert.equal(await exists(join(stagedModules, rel)), false, `excluded path still present: ${rel}`);
      }

      // Required pdfjs-dist and pdf-lib runtime files must be present
      for (const rel of [
        'pdfjs-dist/legacy/build/pdf.mjs',
        'pdfjs-dist/legacy/build/pdf.worker.mjs',
        'pdfjs-dist/cmaps',
        'pdfjs-dist/standard_fonts',
        'pdfjs-dist/wasm',
        'pdfjs-dist/iccs',
        'pdfjs-dist/package.json',
        'pdfjs-dist/LICENSE',
        'pdf-lib/cjs/index.js',
        'pdf-lib/package.json',
        'pdf-lib/LICENSE.md',
      ]) {
        assert.equal(await exists(join(stagedModules, rel)), true, `required runtime path missing: ${rel}`);
      }

      const stats = await collectTreeStats(stagedModules);
      assert.deepEqual(stats.deadArtifacts, [], `dead build artifacts remained: ${stats.deadArtifacts.slice(0, 5).join(', ')}`);
      assert.ok(
        stats.bytes <= MAX_STAGED_NODE_MODULES_BYTES,
        `staged node_modules size ${stats.bytes} B exceeds ${MAX_STAGED_NODE_MODULES_BYTES} B`
      );
      assert.ok(
        stats.files <= MAX_STAGED_NODE_MODULES_FILES,
        `staged node_modules file count ${stats.files} exceeds ${MAX_STAGED_NODE_MODULES_FILES}`
      );
    });

    await t.test('isolated runtime resolves all staged deps inside tmpDir and runs PDF and MathML workflows', async () => {
      const probePath = join(runtimeDir, 'isolated-probe.mjs');
      const pdfPath = join(workDir, 'probe-sample.pdf');
      const canonicalModulesPrefix = `${realpathSync(join(runtimeDir, 'node_modules'))}${process.platform === 'win32' ? '\\' : '/'}`;

      const probeScript = `
import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export async function runProbe({ runtimeRoot, modulesPrefix, pdfPath }) {
  const assertResolvesInsideStaged = (specifier) => {
    const resolved = realpathSync(fileURLToPath(import.meta.resolve(specifier)));
    assert.ok(
      resolved.startsWith(modulesPrefix),
      \`Expected \${specifier} to resolve inside \${modulesPrefix}, got \${resolved}\`
    );
    return resolved;
  };

  const specifiers = [
    'pdf-lib',
    'pdfjs-dist/legacy/build/pdf.mjs',
    'pdfjs-dist/legacy/build/pdf.worker.mjs',
    'temml',
    'markdown-it',
    'minisearch',
    'parse5',
    'yaml',
    'jsonrepair',
    'ts-fsrs',
    'proper-lockfile',
    'schemastery',
    'approx-string-match',
    '@deepseek-ai/cordis',
  ];
  for (const spec of specifiers) {
    assertResolvesInsideStaged(spec);
  }

  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page1 = doc.addPage([600, 400]);
  page1.drawText('StudyHub Runtime Pruning Page One Verification Text', { x: 40, y: 340, size: 14, font });
  const page2 = doc.addPage([600, 400]);
  page2.drawText('StudyHub Runtime Pruning Page Two Verification Text', { x: 40, y: 340, size: 14, font });
  const pdfBytes = await doc.save();
  await writeFile(pdfPath, pdfBytes);

  const { extractPdf } = await import(pathToFileURL(resolve(runtimeRoot, 'lib', 'documents.js')).href);
  const extracted = await extractPdf({ path: pdfPath });
  assert.equal(extracted.totalPages, 2);
  assert.equal(extracted.sources.length, 2);
  assert.match(extracted.sources[0].text, /Page One Verification Text/);
  assert.match(extracted.sources[1].text, /Page Two Verification Text/);

  const { inspectPdf, readOutline, splitPdf } = await import(pathToFileURL(resolve(runtimeRoot, 'lib', 'pdf-chunker.js')).href);
  const inspected = await inspectPdf(pdfBytes);
  assert.equal(inspected.pages, 2);
  assert.equal(inspected.bytes, pdfBytes.length);
  const outline = await readOutline(pdfBytes);
  assert.equal(Array.isArray(outline), true);
  const writtenChunks = [];
  const chunks = await splitPdf({
    bytes: pdfBytes,
    maxPages: 1,
    writeChunk: async (chunk) => { writtenChunks.push({ startPage: chunk.startPage, endPage: chunk.endPage, bytes: chunk.bytes }); },
  });
  assert.equal(chunks.length, 2);
  assert.equal(writtenChunks.length, 2);

  const { renderTexToMathMl } = await import(pathToFileURL(resolve(runtimeRoot, 'lib', 'companion-template', 'mathml.js')).href);
  const mathml = renderTexToMathMl('\\\\frac{a+b}{c}', true);
  assert.match(mathml, /<math[\\s>]/);
  assert.match(mathml, /<mfrac>/);

  const MarkdownIt = (await import('markdown-it')).default;
  assert.match(new MarkdownIt().render('**ok**'), /<strong>ok<\\/strong>/);

  const MiniSearch = (await import('minisearch')).default;
  const ms = new MiniSearch({ fields: ['title'] });
  ms.addAll([{ id: 1, title: 'Linear Algebra' }]);
  assert.equal(ms.search('Linear').length, 1);

  const parse5 = await import('parse5');
  assert.equal(parse5.parse('<p>hi</p>').nodeName, '#document');

  const YAML = (await import('yaml')).default;
  assert.equal(YAML.parse('key: 42').key, 42);

  const { jsonrepair } = await import('jsonrepair');
  assert.equal(JSON.parse(jsonrepair('{a: 1}')).a, 1);

  const fsrs = await import('ts-fsrs');
  assert.equal(typeof fsrs.fsrs, 'function');

  const lockfile = (await import('proper-lockfile')).default;
  assert.equal(typeof lockfile.lock, 'function');

  const Schema = (await import('schemastery')).default;
  assert.equal(Schema.string()('hello'), 'hello');

  const approxMod = await import('approx-string-match');
  const approxFn = approxMod.default || approxMod;
  assert.equal(typeof approxFn, 'function');

  const { Context } = await import('@deepseek-ai/cordis');
  assert.equal(typeof Context, 'function');
}
`;

      await writeFile(probePath, probeScript, 'utf8');
      const { runProbe } = await import(pathToFileURL(probePath).href);
      const prevPdfjsWorker = Object.getOwnPropertyDescriptor(globalThis, 'pdfjsWorker');
      try {
        await runProbe({
          runtimeRoot: realpathSync(runtimeDir),
          modulesPrefix: canonicalModulesPrefix,
          pdfPath,
        });
      } finally {
        if (prevPdfjsWorker) Object.defineProperty(globalThis, 'pdfjsWorker', prevPdfjsWorker);
        else delete globalThis.pdfjsWorker;
      }
    });
  } finally {
    await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

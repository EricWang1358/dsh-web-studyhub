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
// Measured on #2445: 15.08 MiB (935 files) -> 10.99 MiB (667 files).
// Budgets leave margin for minor dependency patch drift while failing immediately if the new rules regress.
const MAX_STAGED_NODE_MODULES_BYTES = 12.5 * 1024 * 1024;
const MAX_STAGED_NODE_MODULES_FILES = 750;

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
  assert.equal(shouldStagePackageFile('yaml', 'browser-shim.js'), true);
  assert.equal(shouldStagePackageFile('temml', 'contrib-runtime.js'), true);
  assert.equal(shouldStagePackageFile('temml', 'dist/temml-helper.js'), true);
  assert.equal(shouldStagePackageFile('@pdf-lib/standard-fonts', 'es-compat.js'), true);

  // Per-package browser/UMD/src/contrib/lockfile exclusions (POSIX and Windows separators)
  const extraPackageCases = [
    [
      'temml',
      ['src', 'src/Parser.js', 'src\\symbols.js', 'contrib', 'contrib\\mhchem\\mhchem.js', 'dist/temml.js', 'dist\\temml.min.js', 'dist/temmlPostProcess.js', 'dist/Temml-Local.css', 'dist\\Temml-Latin-Modern.css', 'dist/Temml.woff2', 'dist\\Temml.woff'],
      ['package.json', 'LICENSE', 'dist/temml.mjs', 'dist\\temml.cjs'],
    ],
    [
      '@pdf-lib/standard-fonts',
      ['dist', 'dist/standard-fonts.js', 'dist\\standard-fonts.min.js', 'es', 'es/index.js', 'es\\Helvetica.compressed.json', 'yarn.lock'],
      ['package.json', 'lib', 'lib/index.js', 'lib\\Helvetica.compressed.json'],
    ],
    [
      '@pdf-lib/upng',
      ['dist', 'dist/UPNG.js', 'dist\\UPNG.min.js', 'yarn.lock', 'UPNG.js'],
      ['package.json', 'LICENSE', 'cjs', 'cjs/UPNG.js', 'cjs\\UPNG.js'],
    ],
    [
      'pako',
      ['dist', 'dist/pako.js', 'dist\\pako.min.js', 'dist/pako_deflate.js'],
      ['package.json', 'index.js', 'lib/deflate.js', 'lib\\zlib\\inflate.js'],
    ],
    [
      'minisearch',
      ['dist/umd', 'dist/umd/index.js', 'dist\\umd\\index.min.js', 'src', 'src/MiniSearch.ts', 'src\\MiniSearch.test.js'],
      ['package.json', 'dist/es/index.js', 'dist\\cjs\\index.cjs'],
    ],
    [
      'yaml',
      ['browser', 'browser/index.js', 'browser\\dist\\index.js'],
      ['package.json', 'dist/index.js', 'dist\\parse\\parser.js'],
    ],
    [
      'markdown-it',
      ['dist/browser', 'dist/browser/index.mjs', 'dist\\browser\\index.js'],
      ['package.json', 'dist/markdown-it.mjs', 'dist\\markdown-it.cjs.js'],
    ],
    [
      'entities',
      ['src', 'src/decode.ts', 'src\\generated\\decode-data-html.ts'],
      ['package.json', 'dist/index.js', 'dist\\decode.js'],
    ],
    [
      '@deepseek-ai/cordis',
      ['src', 'src/context.ts', 'src\\fiber.ts'],
      ['package.json', 'lib/index.js'],
    ],
    [
      'ts-fsrs',
      ['dist/index.umd.js', 'dist\\index.umd.js'],
      ['package.json', 'dist/index.mjs', 'dist\\index.cjs'],
    ],
    [
      'jsonrepair',
      ['lib/umd', 'lib/umd/jsonrepair.js', 'lib\\umd\\jsonrepair.js'],
      ['package.json', 'lib/esm/index.js', 'lib\\cjs\\index.js'],
    ],
    [
      'schemastery',
      ['src', 'src/index.ts', 'src\\index.ts'],
      ['package.json', 'lib/index.cjs', 'lib\\index.mjs'],
    ],
    [
      '@deepseek-ai/cosmokit',
      ['src', 'src/index.ts', 'src\\misc.ts'],
      ['package.json', 'lib/index.js'],
    ],
    [
      'cosmokit',
      ['src', 'src/index.ts', 'src\\misc.ts'],
      ['package.json', 'lib/index.cjs', 'lib\\index.mjs'],
    ],
  ];
  for (const [pkgName, excluded, kept] of extraPackageCases) {
    assert.equal(shouldStagePackageFile(pkgName, ''), true, `${pkgName} root must be kept`);
    for (const rel of excluded) {
      assert.equal(shouldStagePackageFile(pkgName, rel), false, `expected ${pkgName} path excluded: ${rel}`);
    }
    for (const rel of kept) {
      assert.equal(shouldStagePackageFile(pkgName, rel), true, `expected ${pkgName} runtime path kept: ${rel}`);
    }
  }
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
        'temml/src',
        'temml/contrib',
        'temml/dist/temml.js',
        'temml/dist/temml.min.js',
        'temml/dist/temmlPostProcess.js',
        'temml/dist/Temml-Local.css',
        'temml/dist/Temml.woff2',
        '@pdf-lib/standard-fonts/dist',
        '@pdf-lib/standard-fonts/es',
        '@pdf-lib/upng/dist',
        '@pdf-lib/upng/yarn.lock',
        '@pdf-lib/upng/UPNG.js',
        'pako/dist',
        'minisearch/dist/umd',
        'minisearch/src',
        'yaml/browser',
        'markdown-it/dist/browser',
        'entities/src',
        '@deepseek-ai/cordis/src',
        'ts-fsrs/dist/index.umd.js',
        'jsonrepair/lib/umd',
        'schemastery/src',
        '@deepseek-ai/cosmokit/src',
        'cosmokit/src',
      ]) {
        assert.equal(await exists(join(stagedModules, rel)), false, `excluded path still present: ${rel}`);
      }

      // Required runtime files across pruned packages must be present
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
        'temml/dist/temml.cjs',
        'temml/dist/temml.mjs',
        '@pdf-lib/standard-fonts/lib/index.js',
        '@pdf-lib/upng/cjs/UPNG.js',
        'pako/index.js',
        'pako/lib/deflate.js',
        'minisearch/dist/es/index.js',
        'minisearch/dist/cjs/index.cjs',
        'yaml/dist/index.js',
        'markdown-it/dist/markdown-it.mjs',
        'markdown-it/dist/markdown-it.cjs.js',
        'entities/dist/index.js',
        '@deepseek-ai/cordis/lib/index.js',
        'ts-fsrs/dist/index.mjs',
        'ts-fsrs/dist/index.cjs',
        'jsonrepair/lib/esm/index.js',
        'jsonrepair/lib/cjs/index.js',
        'schemastery/lib/index.cjs',
        '@deepseek-ai/cosmokit/lib/index.js',
        'cosmokit/lib/index.cjs',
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
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const TINY_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
  'base64'
);

export async function runProbe({ runtimeRoot, modulesPrefix, pdfPath }) {
  const req = createRequire(import.meta.url);
  const assertResolvesInsideStaged = (specifier) => {
    const resolved = realpathSync(fileURLToPath(import.meta.resolve(specifier)));
    assert.ok(
      resolved.startsWith(modulesPrefix),
      \`Expected \${specifier} to resolve inside \${modulesPrefix}, got \${resolved}\`
    );
    return resolved;
  };
  const assertRequireInsideStaged = (specifier) => {
    const resolved = realpathSync(req.resolve(specifier));
    assert.ok(
      resolved.startsWith(modulesPrefix),
      \`Expected require(\${specifier}) to resolve inside \${modulesPrefix}, got \${resolved}\`
    );
    return resolved;
  };

  const specifiers = [
    'pdf-lib',
    '@pdf-lib/standard-fonts',
    '@pdf-lib/upng',
    'pako',
    'pdfjs-dist/legacy/build/pdf.mjs',
    'pdfjs-dist/legacy/build/pdf.worker.mjs',
    'temml',
    'markdown-it',
    'minisearch',
    'parse5',
    'entities',
    'yaml',
    'jsonrepair',
    'ts-fsrs',
    'proper-lockfile',
    'schemastery',
    'approx-string-match',
    '@deepseek-ai/cordis',
    '@deepseek-ai/cosmokit',
    'cosmokit',
  ];
  for (const spec of specifiers) {
    assertResolvesInsideStaged(spec);
  }
  const cjsSpecifiers = ['temml', 'markdown-it', 'minisearch', 'ts-fsrs', 'jsonrepair', '@pdf-lib/standard-fonts', '@pdf-lib/upng', 'pako', 'schemastery', 'cosmokit'];
  for (const cjsSpec of cjsSpecifiers) {
    assertRequireInsideStaged(cjsSpec);
  }

  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  // Exercises @pdf-lib/upng + pako + @pdf-lib/standard-fonts through pdf-lib's CJS runtime
  const pngImage = await doc.embedPng(TINY_PNG_BYTES);
  const page1 = doc.addPage([600, 400]);
  page1.drawText('StudyHub Runtime Pruning Page One Verification Text', { x: 40, y: 340, size: 14, font });
  page1.drawImage(pngImage, { x: 40, y: 280, width: 16, height: 16 });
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

  // Exercises temml via both lib/companion-template/mathml.js (createRequire CJS) and ESM import
  const { renderTexToMathMl } = await import(pathToFileURL(resolve(runtimeRoot, 'lib', 'companion-template', 'mathml.js')).href);
  const mathml = renderTexToMathMl('\\\\frac{a+b}{c}', true);
  assert.match(mathml, /<math[\\s>]/);
  assert.match(mathml, /<mfrac>/);
  const temmlEsm = (await import('temml')).default;
  assert.match(temmlEsm.renderToString('x^2'), /<msup>/);

  const MarkdownIt = (await import('markdown-it')).default;
  assert.match(new MarkdownIt().render('**ok**'), /<strong>ok<\\/strong>/);

  const MiniSearch = (await import('minisearch')).default;
  const ms = new MiniSearch({ fields: ['title'] });
  ms.addAll([{ id: 1, title: 'Linear Algebra' }]);
  assert.equal(ms.search('Linear').length, 1);

  const parse5 = await import('parse5');
  assert.equal(parse5.parse('<p>hi</p>').nodeName, '#document');

  const entities = await import('entities');
  assert.equal(entities.decodeHTML('&amp;&lt;ok&gt;'), '&<ok>');
  assert.equal(entities.encodeHTML('<ok>'), '&lt;ok&gt;');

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

  const deepseekCosmokit = await import('@deepseek-ai/cosmokit');
  assert.equal(typeof deepseekCosmokit.isNullable, 'function');

  const cosmokit = await import('cosmokit');
  assert.equal(typeof cosmokit.isNullable, 'function');

  return { esmCount: specifiers.length, cjsCount: cjsSpecifiers.length, pages: extracted.totalPages };
}
`;

      await writeFile(probePath, probeScript, 'utf8');
      const { runProbe } = await import(pathToFileURL(probePath).href);
      const prevPdfjsWorker = Object.getOwnPropertyDescriptor(globalThis, 'pdfjsWorker');
      try {
        const result = await runProbe({
          runtimeRoot: realpathSync(runtimeDir),
          modulesPrefix: canonicalModulesPrefix,
          pdfPath,
        });
        assert.equal(result.esmCount, 20);
        assert.equal(result.cjsCount, 10);
        assert.equal(result.pages, 2);
      } finally {
        if (prevPdfjsWorker) Object.defineProperty(globalThis, 'pdfjsWorker', prevPdfjsWorker);
        else delete globalThis.pdfjsWorker;
      }
    });
  } finally {
    await rm(workDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import '../lib/vision/register-figures.js';
import { parseConvertedDocument } from '../lib/converted-document.js';
import { extractLatex } from '../lib/contexts/materials/latex.js';
import { parseMarkerWindow } from '../lib/marker-local.js';
import { mergeChunkResults, readResultZip } from '../lib/mineru-merge.js';
import { extractDocx } from '../lib/office/docx.js';
import { readZip } from '../lib/office/zip.js';
import { createPageRasterPort, VISION_ERROR_CODES } from '../lib/vision/ports.js';
import { extractDocxFigures } from '../lib/vision/extractors/docx.js';
import { extractLatexFigures } from '../lib/vision/extractors/latex.js';
import { extractMarkdownFigures } from '../lib/vision/extractors/markdown.js';
import { extractMarkerFigures } from '../lib/vision/extractors/marker.js';
import { extractMineruFigures } from '../lib/vision/extractors/mineru.js';
import { extractPdfFigures, rasterizePdfPage } from '../lib/vision/extractors/pdf.js';
import { extractPptxFigures } from '../lib/vision/extractors/pptx.js';
import { openZipStream } from '../lib/vision/extractors/zip-stream.js';
import { docxFile, para, zipFiles } from './helpers/office.mjs';

const VALID_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+fX8AAAAASUVORK5CYII=',
  'base64',
);
const REPO_ROOT = path.resolve(import.meta.dirname, '..');

async function makeTempSandbox(t, prefix = 'vision-p11-') {
  const base = await mkdtemp(path.join(tmpdir(), prefix));
  t.after(() => rm(base, { recursive: true, force: true }));
  const rootDir = path.join(base, 'root');
  const outsideDir = path.join(base, 'outside');
  await mkdir(path.join(rootDir, 'images'), { recursive: true });
  await mkdir(outsideDir, { recursive: true });
  await writeFile(path.join(rootDir, 'images', 'good.png'), VALID_PNG);
  await writeFile(path.join(rootDir, 'images', 'bad.txt'), 'not-an-image');
  await writeFile(path.join(rootDir, 'images', 'fake.png'), '<html>evil</html>');
  await writeFile(path.join(outsideDir, 'secret.png'), VALID_PNG);
  return { base, rootDir, outsideDir };
}

function buildMinimalChartXml(title = 'Loss Curve') {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <c:chart>
    <c:title><c:tx><c:rich><a:p><a:r><a:t>${title}</a:t></a:r></a:p></c:rich></c:tx></c:title>
    <c:plotArea><c:lineChart>
      <c:ser>
        <c:tx><c:v>Train</c:v></c:tx>
        <c:cat><c:strRef><c:strCache><c:pt idx="0"><c:v>E1</c:v></c:pt><c:pt idx="1"><c:v>E2</c:v></c:pt></c:strCache></c:strRef></c:cat>
        <c:val><c:numRef><c:numCache><c:pt idx="0"><c:v>0.9</c:v></c:pt><c:pt idx="1"><c:v>0.2</c:v></c:pt></c:numCache></c:numRef></c:val>
      </c:ser>
    </c:lineChart></c:plotArea>
  </c:chart>
</c:chartSpace>`;
}

function buildPptxBuffer(slidesSpec, extraEntries = []) {
  const presRels = slidesSpec.map((s, idx) =>
    `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${idx + 1}.xml"/>`);
  const slideIds = slidesSpec.map((_, idx) => `<p:sldId id="${256 + idx}" r:id="rId${idx + 1}"/>`);
  const entries = [
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>' },
    {
      name: 'ppt/presentation.xml',
      data: `<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldSz cx="9144000" cy="6858000"/><p:sldIdLst>${slideIds.join('')}</p:sldIdLst></p:presentation>`,
    },
    {
      name: 'ppt/_rels/presentation.xml.rels',
      data: `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${presRels.join('')}</Relationships>`,
    },
  ];
  slidesSpec.forEach((s, idx) => {
    entries.push({ name: `ppt/slides/slide${idx + 1}.xml`, data: s.xml });
    if (s.rels) {
      entries.push({
        name: `ppt/slides/_rels/slide${idx + 1}.xml.rels`,
        data: `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${s.rels}</Relationships>`,
      });
    }
  });
  entries.push(...extraEntries);
  return zipFiles(entries);
}

// ---------------------------------------------------------------------------
// Pillar A: Full-format default-mode 0-byte diff regression
// ---------------------------------------------------------------------------
test('Pillar A: default-mode 0-byte diff across converted, mineru-merge, marker-local, docx, and latex', async (t) => {
  const { base, rootDir } = await makeTempSandbox(t, 'vision-p11-a-');

  // 1. parseConvertedDocument (MinerU v1, MinerU v2, Marker)
  const mineruV1 = JSON.stringify([
    { type: 'text', page_idx: 0, text: 'Page one intro.' },
    { type: 'image', page_idx: 0, img_path: 'images/good.png', image_caption: ['Figure 1: Sample'] },
  ]);
  const convDefault = parseConvertedDocument(mineruV1, { filename: 'lec.json' });
  const convExplicit = parseConvertedDocument(mineruV1, { filename: 'lec.json', includeFigures: false, visionMode: 'default' });
  assert.equal('figures' in convDefault, false);
  assert.deepEqual(convDefault, convExplicit);
  const convLuxury = parseConvertedDocument(mineruV1, { filename: 'lec.json', visionMode: 'luxury', rootDir });
  assert.equal(convLuxury.figures.length, 1);
  assert.equal(convLuxury.figures[0].caption, 'Figure 1: Sample');
  assert.deepEqual(convLuxury.pages, convDefault.pages);

  const mineruV2 = JSON.stringify([[{ type: 'image', img_path: 'images/good.png', image_caption: ['V2 Fig'] }, { type: 'text', content: 'V2 body' }]]);
  const v2Def = parseConvertedDocument(mineruV2, { filename: 'v2.json' });
  const v2Lux = parseConvertedDocument(mineruV2, { filename: 'v2.json', includeFigures: true, rootDir });
  assert.equal('figures' in v2Def, false);
  assert.deepEqual(v2Lux.pages, v2Def.pages);
  assert.equal(v2Lux.figures.length, 1);

  const markerMd = `{0}${'-'.repeat(48)}\n# Topic\n\n![Fig 1](images/good.png)\n`;
  const markerConvDefault = parseConvertedDocument(markerMd, { filename: 'm.md' });
  const markerConvLux = parseConvertedDocument(markerMd, { filename: 'm.md', includeFigures: true, rootDir });
  assert.equal('figures' in markerConvDefault, false);
  assert.deepEqual(markerConvLux.pages, markerConvDefault.pages);
  assert.equal(markerConvLux.figures.length, 1);

  // 2. readResultZip & mergeChunkResults
  const zipBytes = zipFiles([
    { name: 'abc_content_list.json', data: mineruV1 },
    { name: 'images/good.png', data: VALID_PNG },
  ]);
  const zDef = readResultZip(zipBytes);
  assert.equal('figures' in zDef, false);
  assert.deepEqual(Object.keys(zDef).sort(), ['content', 'entry', 'format', 'images']);
  const stageDir = path.join(base, 'mineru-stage');
  const zLux = readResultZip(zipBytes, { visionMode: 'luxury', stageDir });
  assert.deepEqual(zLux.content, zDef.content);
  assert.deepEqual(zLux.images, zDef.images);
  assert.equal(zLux.figures.length, 1);
  assert.equal(zLux.stagedImages.length, 1);

  const chunkInput = {
    totalPages: 1,
    chunks: [{ index: 0, startPage: 1, endPage: 1, format: 'v1', content: JSON.parse(mineruV1) }],
  };
  const mergedDef = mergeChunkResults(chunkInput);
  assert.equal('figures' in mergedDef, false);
  const mergedLux = mergeChunkResults({ ...chunkInput, visionMode: 'luxury', rootDir });
  assert.deepEqual(mergedLux.content, mergedDef.content);
  assert.equal(mergedLux.figures.length, 1);

  // 3. parseMarkerWindow via runCommand injection (no child process spawned)
  const capturedCalls = [];
  const fakeRunCommand = async (_cli, args) => {
    capturedCalls.push(args);
    const outDir = args[args.indexOf('--output_dir') + 1];
    const stemDir = path.join(outDir, 'deck');
    await mkdir(path.join(stemDir, 'images'), { recursive: true });
    await writeFile(path.join(stemDir, 'deck.md'), `{0}${'-'.repeat(48)}\n# Slide\n\n![Img](images/good.png)\n`);
    if (!args.includes('--disable_image_extraction')) {
      await writeFile(path.join(stemDir, 'images', 'good.png'), VALID_PNG);
    }
    return { code: 0, stdout: '', stderr: '' };
  };
  const markerCli = { file: 'marker_single', prefix: [], env: {} };
  const pdfPath = path.join(base, 'deck.pdf');
  const resDef = await parseMarkerWindow({
    cli: markerCli, pdf: pdfPath, startPage: 1, endPage: 1, totalPages: 1,
    outFile: path.join(base, 'out-def.md'), runCommand: fakeRunCommand,
  });
  assert.deepEqual(Object.keys(resDef), ['content']);
  assert.ok(capturedCalls[0].includes('--disable_image_extraction'));

  const markerImgOut = path.join(base, 'marker-imgs');
  const resLux = await parseMarkerWindow({
    cli: markerCli, pdf: pdfPath, startPage: 1, endPage: 1, totalPages: 1,
    outFile: path.join(base, 'out-lux.md'), runCommand: fakeRunCommand,
    visionMode: 'luxury', imageOutDir: markerImgOut,
  });
  assert.equal(capturedCalls[1].includes('--disable_image_extraction'), false);
  assert.deepEqual(resLux.content, resDef.content);
  assert.equal(resLux.images.length, 1);

  const resExt = await parseMarkerWindow({
    cli: markerCli, pdf: pdfPath, startPage: 1, endPage: 1, totalPages: 1,
    outFile: path.join(base, 'out-ext.md'), runCommand: fakeRunCommand,
    extractImages: true,
  });
  assert.equal(capturedCalls[2].includes('--disable_image_extraction'), false);
  assert.deepEqual(resExt.content, resDef.content);

  // 4. extractDocx
  const docxBuf = docxFile(
    `${para('Intro paragraph')}<w:p><w:r><w:drawing><wp:inline><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rId1"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`,
    {
      extra: {
        'word/_rels/document.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/pic.png"/></Relationships>',
        'word/media/pic.png': VALID_PNG,
      },
    },
  );
  const docxDef = extractDocx(readZip(docxBuf));
  assert.deepEqual(Object.keys(docxDef).sort(), ['text', 'warnings']);
  const docxLux = extractDocx(readZip(docxBuf), { visionMode: 'luxury' });
  assert.equal(docxLux.text, docxDef.text);
  assert.deepEqual(docxLux.warnings, docxDef.warnings);
  assert.equal(docxLux.hasImages, true);
  assert.equal(docxLux.mediaIndex.media[0].target, 'word/media/pic.png');

  // 5. extractLatex
  const tex = [
    '\\documentclass{article}',
    '\\title{Lecture Notes}',
    '\\begin{document}',
    '\\section{Flow}',
    'Text before.',
    '\\begin{figure}[h]\\includegraphics{images/good.png}\\caption{Demo}\\end{figure}',
    '\\end{document}',
  ].join('\n');
  const texDef = extractLatex(tex, { filename: 'notes.tex' });
  assert.deepEqual(Object.keys(texDef).sort(), ['text', 'title']);
  const texLux = extractLatex(tex, { filename: 'notes.tex', visionMode: 'luxury', rootDir });
  assert.equal(texLux.text, texDef.text);
  assert.equal(texLux.title, texDef.title);
  assert.equal(texLux.figures.length, 1);
  assert.equal(texLux.figures[0].caption, 'Demo');
});

// ---------------------------------------------------------------------------
// Pillar B: Real security defense tests (traversal, symlink escape, SSRF, payload)
// ---------------------------------------------------------------------------
test('Pillar B: MinerU, Marker, Markdown, and LaTeX fail-closed security guards', async (t) => {
  const { base, rootDir, outsideDir } = await makeTempSandbox(t, 'vision-p11-b-');
  const outsideFile = path.join(outsideDir, 'secret.png');
  let linkedImage = 'images/escape-link.png';
  try {
    await symlink(outsideFile, path.join(rootDir, linkedImage), 'file');
  } catch (error) {
    // A regular Windows account may lack file symlink privileges. Keep testing a real link across the root.
    if (process.platform !== 'win32' || !['EPERM', 'EACCES'].includes(error.code)) throw error;
    await symlink(outsideDir, path.join(rootDir, 'images', 'linked-dir'), 'junction');
    linkedImage = 'images/linked-dir/secret.png';
  }
  assert.equal(await realpath(path.join(rootDir, linkedImage)), await realpath(outsideFile));
  const unsafePaths = [
    '../outside/secret.png',
    '%2e%2e/outside/secret.png',
    linkedImage,
    'https://evil.test/x.png',
    'file:///etc/passwd.png',
    'images/bad.txt',
  ];

  // MinerU: non-strict marks ASSET_ACCESS_DENIED and strict throws
  const mineruPayload = [
    ...unsafePaths.map((p, i) => ({ type: 'image', page_idx: 0, img_path: p, image_caption: [`Bad ${i}`] })),
    { type: 'image', page_idx: 0, img_path: 'images/fake.png', image_caption: ['Disguised'] },
    { type: 'image', page_idx: 0, img_path: 'images/good.png', image_caption: ['Good'] },
  ];
  const mineruRes = await extractMineruFigures(mineruPayload, { rootDir, totalPages: 1 });
  for (let i = 0; i < unsafePaths.length; i++) {
    assert.equal(mineruRes.figures[i].status, 'failed');
    assert.equal(mineruRes.figures[i].errorCode, 'ASSET_ACCESS_DENIED');
    await assert.rejects(() => mineruRes.figures[i].loadBytes(), { code: 'ASSET_ACCESS_DENIED' });
  }
  await assert.rejects(() => mineruRes.figures[unsafePaths.length].loadBytes(), { code: 'IMAGE_PAYLOAD_REJECTED' });
  assert.deepEqual(await mineruRes.figures[unsafePaths.length + 1].loadBytes(), new Uint8Array(VALID_PNG));
  await assert.rejects(() => extractMineruFigures(mineruPayload, { rootDir, strict: true }), { code: 'ASSET_ACCESS_DENIED' });

  // Marker: non-strict marks ASSET_ACCESS_DENIED and strict throws
  const markerMd = `{0}${'-'.repeat(48)}\n${unsafePaths.map((p, i) => `![b${i}](${p})`).join('\n')}\n![fake](images/fake.png)\n![ok](images/good.png)\n`;
  const markerRes = await extractMarkerFigures(markerMd, { rootDir, totalPages: 1 });
  for (let i = 0; i < unsafePaths.length; i++) {
    assert.equal(markerRes.figures[i].status, 'failed');
    assert.equal(markerRes.figures[i].errorCode, 'ASSET_ACCESS_DENIED');
    await assert.rejects(() => markerRes.figures[i].loadBytes(), { code: 'ASSET_ACCESS_DENIED' });
  }
  await assert.rejects(() => markerRes.figures[unsafePaths.length].loadBytes(), { code: 'IMAGE_PAYLOAD_REJECTED' });
  assert.deepEqual(await markerRes.figures[unsafePaths.length + 1].loadBytes(), new Uint8Array(VALID_PNG));
  await assert.rejects(() => extractMarkerFigures(markerMd, { rootDir, strict: true }), { code: 'ASSET_ACCESS_DENIED' });

  // Markdown: paths + disguised/oversized/disallowed data URIs
  const fakeData = `data:image/png;base64,${Buffer.from('<html>evil</html>').toString('base64')}`;
  const validData = `data:image/png;base64,${VALID_PNG.toString('base64')}`;
  const bigData = `data:image/png;base64,${Buffer.concat([VALID_PNG, Buffer.alloc(128)]).toString('base64')}`;
  const svgData = `data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}`;
  const md = [
    ...unsafePaths.map((p, i) => `![u${i}](${p})`),
    '![fake](images/fake.png)',
    `![fakeData](${fakeData})`,
    `![bigData](${bigData})`,
    `![svgData](${svgData})`,
    `![okData](${validData})`,
    '![okFile](images/good.png)',
  ].join('\n\n');
  const mdFigs = extractMarkdownFigures(md, { rootDir, maxDataUriBytes: 120 });
  for (let i = 0; i < unsafePaths.length; i++) {
    assert.equal(mdFigs[i].status, 'failed');
    assert.equal(mdFigs[i].errorCode, 'ASSET_ACCESS_DENIED');
    await assert.rejects(() => mdFigs[i].loadBytes(), { code: 'ASSET_ACCESS_DENIED' });
  }
  await assert.rejects(() => mdFigs[unsafePaths.length].loadBytes(), { code: 'IMAGE_PAYLOAD_REJECTED' });
  assert.equal(mdFigs[unsafePaths.length + 1].errorCode, 'IMAGE_PAYLOAD_REJECTED'); // disguised data URI
  assert.equal(mdFigs[unsafePaths.length + 2].errorCode, 'IMAGE_PAYLOAD_REJECTED'); // oversized data URI
  assert.equal(mdFigs[unsafePaths.length + 3].errorCode, 'ASSET_ACCESS_DENIED'); // svg data URI
  assert.deepEqual(await mdFigs[unsafePaths.length + 4].loadBytes(), new Uint8Array(VALID_PNG));
  assert.deepEqual(await mdFigs[unsafePaths.length + 5].loadBytes(), new Uint8Array(VALID_PNG));

  // LaTeX: paths + disguised payload + TikZ composite vs pure TikZ (note: unescaped % starts a LaTeX comment)
  const texUnsafe = unsafePaths.filter((p) => !p.includes('%'));
  const tex = [
    ...texUnsafe.map((p) => `\\includegraphics{${p}}`),
    '\\includegraphics{images/fake.png}',
    '\\includegraphics{images/good.png}',
    '\\begin{tikzpicture}\\node (a) {A}; \\node (b) {B}; \\draw (a) -- (b);\\end{tikzpicture}',
    '\\begin{tikzpicture}\\node (c) at (0,0) {\\includegraphics{images/good.png}};\\end{tikzpicture}',
  ].join('\n');
  const texFigs = extractLatexFigures(tex, { rootDir });
  for (let i = 0; i < texUnsafe.length; i++) {
    assert.equal(texFigs[i].status, 'failed');
    assert.equal(texFigs[i].errorCode, 'ASSET_ACCESS_DENIED');
    await assert.rejects(() => texFigs[i].loadBytes(), { code: 'ASSET_ACCESS_DENIED' });
  }
  await assert.rejects(() => texFigs[texUnsafe.length].loadBytes(), { code: 'IMAGE_PAYLOAD_REJECTED' });
  assert.deepEqual(await texFigs[texUnsafe.length + 1].loadBytes(), new Uint8Array(VALID_PNG));
  assert.equal(texFigs[texUnsafe.length + 2].extractionPath, 'fast-path-0');
  assert.equal(texFigs[texUnsafe.length + 2].nativeVector, true);
  assert.ok(texFigs[texUnsafe.length + 3].structuralScaffoldHint);

  // Nested subdirectory manifest discovery (Marker <out>/deck/deck.md, MinerU <out>/book/auto/book_content_list.json, readResultZip)
  const nestedMarkerDir = path.join(base, 'marker-nested');
  await mkdir(path.join(nestedMarkerDir, 'deck', 'images'), { recursive: true });
  await writeFile(path.join(nestedMarkerDir, 'deck', 'deck.md'), `{0}${'-'.repeat(48)}\n![Nested](images/good.png)\n`);
  await writeFile(path.join(nestedMarkerDir, 'deck', 'images', 'good.png'), VALID_PNG);
  const nestedMarker = await extractMarkerFigures(nestedMarkerDir);
  assert.equal(nestedMarker.figures.length, 1);
  assert.deepEqual(await nestedMarker.figures[0].loadBytes(), new Uint8Array(VALID_PNG));

  const nestedMineruDir = path.join(base, 'mineru-nested');
  await mkdir(path.join(nestedMineruDir, 'book', 'auto', 'images'), { recursive: true });
  await writeFile(
    path.join(nestedMineruDir, 'book', 'auto', 'book_content_list.json'),
    JSON.stringify([{ type: 'image', page_idx: 0, img_path: 'images/good.png', image_caption: ['Auto'] }]),
  );
  await writeFile(path.join(nestedMineruDir, 'book', 'auto', 'images', 'good.png'), VALID_PNG);
  const nestedMineru = await extractMineruFigures(nestedMineruDir);
  assert.equal(nestedMineru.figures.length, 1);
  assert.deepEqual(await nestedMineru.figures[0].loadBytes(), new Uint8Array(VALID_PNG));

  const subZip = zipFiles([
    { name: 'sub/abc_content_list.json', data: JSON.stringify([{ type: 'image', page_idx: 0, img_path: 'images/good.png' }]) },
    { name: 'sub/images/good.png', data: VALID_PNG },
  ]);
  const subZipStage = path.join(base, 'sub-zip-stage');
  const subZipRes = readResultZip(subZip, { visionMode: 'luxury', stageDir: subZipStage });
  assert.equal(subZipRes.figures.length, 1);
  assert.deepEqual(await subZipRes.figures[0].loadBytes(), new Uint8Array(VALID_PNG));

  // Markdown preserves inline backtick identifiers in caption/context while ignoring inline-code image syntax
  const inlineMd = 'See `raft_tick()` in Fig. 1.\n\n![Figure 1: `raft_tick()` flow](images/good.png)\n\nIgnore `![code](images/good.png)`.';
  const inlineFigs = extractMarkdownFigures(inlineMd, { rootDir });
  assert.equal(inlineFigs.length, 1);
  assert.equal(inlineFigs[0].caption, 'Figure 1: `raft_tick()` flow');
  assert.ok(inlineFigs[0].contextBefore.includes('`raft_tick()`'));
});

// ---------------------------------------------------------------------------
// Pillar C: PPTX & DOCX streaming extraction & Fast-Path 0
// ---------------------------------------------------------------------------
test('Pillar C: PPTX & DOCX streaming ZIP extraction, Fast-Path 0, and structuralScaffoldHint', async (t) => {
  const { base } = await makeTempSandbox(t, 'vision-p11-c-');

  // Slide 1: closed p:cxnSp flowchart (Fast-Path 0)
  const slide1Xml = `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
    <p:cSld><p:spTree>
      <p:sp><p:nvSpPr><p:cNvPr id="2" name="A"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:prstGeom prst="rect"/></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:t>Start</a:t></a:r></a:p></p:txBody></p:sp>
      <p:sp><p:nvSpPr><p:cNvPr id="3" name="B"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:prstGeom prst="rect"/></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:t>Finish</a:t></a:r></a:p></p:txBody></p:sp>
      <p:cxnSp><p:nvCxnSpPr><p:cNvPr id="4" name="C"/><p:cNvCxnSpPr><a:stCxn id="2"/><a:endCxn id="3"/></p:cNvCxnSpPr><p:nvPr/></p:nvCxnSpPr><p:spPr><a:ln><a:tailEnd type="triangle"/></a:ln></p:spPr></p:cxnSp>
    </p:spTree></p:cSld>
  </p:sld>`;

  // Slide 2: numeric <c:chart> (Fast-Path 0)
  const slide2Xml = `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart">
    <p:cSld><p:spTree><p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="5" name="Chart1"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="4572000" cy="3429000"/></p:xfrm><a:graphic><a:graphicData><c:chart r:id="rId1"/></a:graphicData></a:graphic></p:graphicFrame></p:spTree></p:cSld>
  </p:sld>`;
  const slide2Rels = '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/>';

  // Slide 3: non-closed compound diagram (cxnSp + unconnected arrow + embedded raster -> structuralScaffoldHint + lazy media)
  const slide3Xml = `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
    <p:cSld><p:spTree>
      <p:sp><p:nvSpPr><p:cNvPr id="2" name="A"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:t>Step</a:t></a:r></a:p></p:txBody></p:sp>
      <p:sp><p:nvSpPr><p:cNvPr id="3" name="B"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:t>Next</a:t></a:r></a:p></p:txBody></p:sp>
      <p:sp><p:nvSpPr><p:cNvPr id="6" name="Arr"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:prstGeom prst="rightArrow"/></p:spPr></p:sp>
      <p:cxnSp><p:nvCxnSpPr><p:cNvPr id="4" name="C"/><p:cNvCxnSpPr><a:stCxn id="2"/><a:endCxn id="3"/></p:cNvCxnSpPr><p:nvPr/></p:nvCxnSpPr><p:spPr/></p:cxnSp>
      <p:pic><p:nvPicPr><p:cNvPr id="9" name="Pic1" descr="Diagram"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1000000" cy="1000000"/></a:xfrm></p:spPr></p:pic>
    </p:spTree></p:cSld>
  </p:sld>`;
  const slide3Rels = '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/>';

  const pptxPath = path.join(base, 'slides.pptx');
  await writeFile(pptxPath, buildPptxBuffer(
    [{ xml: slide1Xml }, { xml: slide2Xml, rels: slide2Rels }, { xml: slide3Xml, rels: slide3Rels }],
    [
      { name: 'ppt/charts/chart1.xml', data: buildMinimalChartXml('Slide Chart') },
      { name: 'ppt/media/image1.png', data: VALID_PNG },
    ],
  ));

  const pptxRes = await extractPptxFigures(pptxPath);
  const stream = await openZipStream(pptxPath);
  try {
    assert.ok(stream.has('ppt/media/image1.png'));
    assert.deepEqual(new Uint8Array(await stream.read('ppt/media/image1.png')), new Uint8Array(VALID_PNG));
  } finally {
    await stream.close();
  }
  assert.equal(pptxRes.totalPages, 3);
  const p1 = pptxRes.candidates.find((c) => c.page === 1);
  const p2 = pptxRes.candidates.find((c) => c.page === 2);
  const p3 = pptxRes.candidates.find((c) => c.page === 3);
  assert.equal(p1.extractionPath, 'fast-path-0');
  assert.equal(p1.fastPath0.eligible, true);
  assert.equal(p2.extractionPath, 'fast-path-0');
  assert.equal(p2.fastPath0.sourceKind, 'ooxml-chart');
  assert.equal(p3.extractionPath, 'zip-media');
  assert.ok(p3.structuralScaffoldHint);
  assert.deepEqual(await p3.loadBytes(), new Uint8Array(VALID_PNG));

  // DOCX streaming extraction via file path (openZipStream) + <c:chart> Fast-Path 0 + lazy media
  const docxPath = path.join(base, 'doc.docx');
  const docxXml = `${para('Figure 1')}<w:p><w:r><w:drawing><wp:inline><a:graphic><a:graphicData><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId2"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`
    + `<w:p><w:r><w:drawing><wp:inline><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rId1"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
  const docxRels = '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/fig1.png"/>'
    + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="charts/chart1.xml"/></Relationships>';
  await writeFile(docxPath, docxFile(docxXml, {
    extra: {
      'word/_rels/document.xml.rels': docxRels,
      'word/charts/chart1.xml': buildMinimalChartXml('Doc Chart'),
      'word/media/fig1.png': VALID_PNG,
    },
  }));
  const docxRes = await extractDocxFigures(docxPath);
  assert.equal(docxRes.hasImages, true);
  const docxChart = docxRes.candidates.find((c) => c.rawType === 'chart');
  const docxImg = docxRes.candidates.find((c) => c.rawType === 'image');
  assert.equal(docxChart.extractionPath, 'fast-path-0');
  assert.equal(docxChart.fastPath0.eligible, true);
  assert.equal(docxImg.extractionPath, 'zip-media');
  assert.deepEqual(await docxImg.loadBytes(), new Uint8Array(VALID_PNG));
});

// ---------------------------------------------------------------------------
// Pillar D: PDF PageRasterPort contract
// ---------------------------------------------------------------------------
test('Pillar D: PDF PageRasterPort rasterizes cleanly and returns UNRENDERABLE_HEADLESS when absent', async (t) => {
  const { base } = await makeTempSandbox(t, 'vision-p11-d-');
  const minimalPdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 2/Kids[3 0 R 4 0 R]>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R>>endobj\n4 0 obj<</Type/Page/Parent 2 0 R>>endobj\n%%EOF\n');

  const headless = await extractPdfFigures(minimalPdf);
  assert.equal(headless.status, 'unrenderable');
  assert.equal(headless.errorCode, 'UNRENDERABLE_HEADLESS');
  assert.equal(headless.backend, 'none');
  assert.deepEqual(headless.unrenderablePages, [1, 2]);
  assert.ok(VISION_ERROR_CODES.includes(headless.errorCode));

  const mockPort = createPageRasterPort({
    capabilities: () => ({ canRenderPdf: true, canRenderRegion: true, backend: 'browser-canvas' }),
    renderPage: async () => ({ bytes: new Uint8Array(VALID_PNG), mimeType: 'image/png', width: 1, height: 1 }),
  });
  const rastered = await extractPdfFigures(minimalPdf, { pageRasterPort: mockPort, pageTexts: ['Page 1', 'Page 2'] });
  assert.equal(rastered.status, 'ok');
  assert.equal(rastered.errorCode, null);
  assert.equal(rastered.backend, 'browser-canvas');
  assert.equal(rastered.candidates.length, 2);
  assert.equal(rastered.candidates[0].extractionPath, 'webview-raster');
  assert.deepEqual(await rastered.candidates[0].loadBytes(), new Uint8Array(VALID_PNG));

  const undecodedPort = createPageRasterPort({
    capabilities: () => ({ canRenderPdf: true, backend: 'cli' }),
    renderPage: async () => ({ bytes: new Uint8Array(VALID_PNG), mimeType: 'image/png', width: 1, height: 1, undecoded: 2 }),
  });
  const rejected = await rasterizePdfPage(undecodedPort, { page: 1 });
  assert.equal(rejected.status, 'failed');
  assert.equal(rejected.errorCode, 'IMAGE_PAYLOAD_REJECTED');

  // Direct JPEG XObject extraction (/Subtype /Image /Filter /DCTDecode) for buffer & file path
  const tinyJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xd9]);
  const xobjPdf = Buffer.concat([
    Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/Resources<</XObject<</Im1 4 0 R>>>>>>endobj\n', 'latin1'),
    Buffer.from(`4 0 obj<</Type/XObject/Subtype/Image/Width 1/Height 1/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${tinyJpeg.length}>>stream\n`, 'latin1'),
    tinyJpeg,
    Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1'),
  ]);
  const xobjBufRes = await extractPdfFigures(xobjPdf);
  assert.equal(xobjBufRes.status, 'ok');
  assert.equal(xobjBufRes.backend, 'headless-xobject');
  assert.equal(xobjBufRes.candidates[0].extractionPath, 'pdf-xobject');
  assert.deepEqual(await xobjBufRes.candidates[0].loadBytes(), new Uint8Array(tinyJpeg));

  const xobjPath = path.join(base, 'xobj.pdf');
  await writeFile(xobjPath, xobjPdf);
  const xobjFileRes = await extractPdfFigures(xobjPath);
  assert.equal(xobjFileRes.status, 'ok');
  assert.deepEqual(await xobjFileRes.candidates[0].loadBytes(), new Uint8Array(tinyJpeg));
});

// ---------------------------------------------------------------------------
// Pillar E: Static boundary & file-size guards
// ---------------------------------------------------------------------------
test('Pillar E: static boundary guards (zero ui/ imports, line limits)', async () => {
  const extractorDir = path.join(REPO_ROOT, 'lib', 'vision', 'extractors');
  const extractorFiles = (await readdir(extractorDir)).filter((f) => f.endsWith('.js'));
  assert.ok(extractorFiles.length >= 8);
  for (const name of extractorFiles) {
    const src = await readFile(path.join(extractorDir, name), 'utf8');
    assert.doesNotMatch(src, /from\s+['"][^'"]*\/ui\//, `${name} must not import ui/`);
    assert.doesNotMatch(src, /import\s*\(\s*['"][^'"]*\/ui\//, `${name} must not dynamically import ui/`);
  }

  const lineCount = async (rel) => (await readFile(path.join(REPO_ROOT, rel), 'utf8')).split('\n').length - 1;
  assert.ok((await lineCount('lib/contexts/materials/latex.js')) <= 920);
  assert.ok((await lineCount('lib/vision/converted-figures.js')) <= 500);
  assert.ok((await lineCount('lib/converted-document.js')) <= 700);
  const newFiles = [
    'lib/vision/converted-figures.js',
    'lib/vision/extractors/pptx.js',
    'lib/vision/extractors/pdf.js',
    'lib/vision/extractors/mineru.js',
    'lib/vision/extractors/marker.js',
    'lib/vision/extractors/docx.js',
    'lib/vision/extractors/markdown.js',
    'lib/vision/extractors/latex.js',
    'tests/vision-extractors-phase11.test.mjs',
  ];
  for (const rel of newFiles) {
    const lines = await lineCount(rel);
    assert.ok(lines <= 600, `${rel} must be <= 600 lines (got ${lines})`);
  }
});

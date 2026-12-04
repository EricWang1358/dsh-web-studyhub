import test from 'node:test';
import assert from 'node:assert/strict';
import { extractOffice } from '../lib/office/index.js';
import { readZip } from '../lib/office/zip.js';
import { pptxFile, shape, apara, slideTable, picture, group, zipFiles } from './helpers/office.mjs';

const extract = (slides, options) => extractOffice(pptxFile(slides, options), { format: 'pptx', filename: 'deck.pptx' });

test('slides come out in presentation order (sldIdLst + rels), not file order', async () => {
  const result = await extract([
    { file: 'slide1.xml', shapes: [shape([apara('Alpha')], { ph: 'title' })] },
    { file: 'slide2.xml', shapes: [shape([apara('Beta')], { ph: 'title' })] },
    { file: 'slide10.xml', shapes: [shape([apara('Gamma')], { ph: 'title' })] },
  ], { order: [2, 0, 1] });
  assert.deepEqual(result.sources.map(source => source.document.page), [1, 2, 3]);
  assert.deepEqual(result.sources.map(source => source.text.split('\n')[0]), ['## 第 1 页 · Gamma', '## 第 2 页 · Alpha', '## 第 3 页 · Beta']);
  assert.equal(result.totalPages, 3);
});

test('each slide is one page-located source: title heading, bullets with indent levels', async () => {
  const result = await extract([{ shapes: [
    shape([apara('Paging')], { ph: 'title' }),
    shape([apara('Frames and pages'), apara('Page size', { lvl: 1 }), apara('4 KB typical', { lvl: 2 }), apara('Page table')], { ph: 'body', id: 3 }),
  ] }], { title: 'Operating Systems' });
  const [source] = result.sources;
  assert.equal(source.text, '## 第 1 页 · Paging\n\n- Frames and pages\n  - Page size\n    - 4 KB typical\n- Page table');
  assert.deepEqual(source.document, { page: 1, totalPages: 1 });
  assert.equal(source.title, 'Operating Systems · p.1');
  assert.equal(result.title, 'Operating Systems');
});

test('source titles fall back to the filename and use the PDF page-title shape', async () => {
  const result = await extract([{ shapes: [shape([apara('T')], { ph: 'title' })] }, { shapes: [shape([apara('U')], { ph: 'title' })] }]);
  assert.deepEqual(result.sources.map(source => source.title), ['deck.pptx · p.1', 'deck.pptx · p.2']);
  assert.equal(result.title, undefined);
});

test('title placeholders (ctrTitle too) come first even when they are last in the XML', async () => {
  const result = await extract([{ shapes: [
    shape([apara('Body line')], { ph: 'body', id: 3 }),
    shape([apara('Welcome')], { ph: 'ctrTitle', id: 2 }),
    shape([apara('Speaker, 2026')], { ph: 'subTitle', id: 4 }),
  ] }]);
  assert.equal(result.sources[0].text, '## 第 1 页 · Welcome\n\n- Body line\n\nSpeaker, 2026');
});

test('text boxes are plain lines; explicit bullets and numbers are honoured; buNone suppresses', async () => {
  const result = await extract([{ shapes: [
    shape([apara('Heading')], { ph: 'title' }),
    shape([apara('Free text box')]),
    shape([apara('numbered one', { bullet: 'num' }), apara('numbered two', { bullet: 'num' }), apara('dash', { bullet: 'char' })]),
    shape([apara('no bullet here', { bullet: 'none' })], { ph: 'body', id: 5 }),
  ] }]);
  assert.equal(result.sources[0].text, ['## 第 1 页 · Heading', '', 'Free text box', '', '1. numbered one', '2. numbered two', '- dash', '', 'no bullet here'].join('\n'));
});

test('line breaks inside a paragraph, entities and Chinese text', async () => {
  const result = await extract([{ shapes: [shape([apara('进程 & 线程')], { ph: 'title' }), shape([apara('第一行\n第二行 <b>')], { ph: 'body', id: 3 })] }]);
  assert.equal(result.sources[0].text, '## 第 1 页 · 进程 & 线程\n\n- 第一行\n  第二行 <b>');
});

test('tables become Markdown tables, groups are descended, pictures are ignored', async () => {
  const result = await extract([{ shapes: [
    shape([apara('Data')], { ph: 'title' }),
    slideTable([['Name', 'Value'], ['a | b', { text: 'merged', span: 1 }]]),
    group(shape([apara('Inside a group')], { id: 30 })),
    picture(),
  ] }]);
  assert.equal(result.sources[0].text, ['## 第 1 页 · Data', '', '| Name | Value |', '| --- | --- |', '| a \\| b | merged |', '', 'Inside a group'].join('\n'));
});

test('merged table cells are padded', async () => {
  const result = await extract([{ shapes: [slideTable([[{ text: 'Wide', span: 2 }, { hMerge: true }, 'C'], ['a', 'b', 'c']])] }]);
  assert.equal(result.sources[0].text, ['## 第 1 页', '', '| Wide |  | C |', '| --- | --- | --- |', '| a | b | c |'].join('\n'));
});

test('speaker notes are appended under 备注：, without the slide image or number placeholders', async () => {
  const result = await extract([
    { shapes: [shape([apara('One')], { ph: 'title' })], notes: 'Remember the demo.\n\nAsk for questions.' },
    { shapes: [shape([apara('Two')], { ph: 'title' })] },
  ]);
  assert.equal(result.sources[0].text, '## 第 1 页 · One\n\n备注：\nRemember the demo.\nAsk for questions.');
  assert.equal(result.sources[1].text, '## 第 2 页 · Two');
});

test('slides without any text are skipped but keep their numbering; hidden slides stay', async () => {
  const result = await extract([
    { shapes: [shape([apara('First')], { ph: 'title' })] },
    { shapes: [picture()] },
    { shapes: [shape([apara('Third')], { ph: 'title' })], hidden: true },
  ]);
  assert.deepEqual(result.sources.map(source => source.document.page), [1, 3]);
  assert.deepEqual(result.skippedPages, [2]);
  assert.equal(result.totalPages, 3);
  assert.ok(result.warnings.some(warning => /2/.test(warning)));
});

test('a deck with no text at all is reported as unavailable, not an error', async () => {
  const result = await extract([{ shapes: [picture()] }]);
  assert.equal(result.sources.length, 0);
  assert.equal(result.projectionUnavailable, true);
  assert.deepEqual(result.skippedPages, [1]);
});

test('slide number and date fields are not text', async () => {
  const field = type => `<a:p><a:fld id="{1}" type="${type}"><a:t>${type === 'slidenum' ? '7' : '2026-01-01'}</a:t></a:fld></a:p>`;
  const result = await extract([{ shapes: [shape([apara('Real')], { ph: 'title' }), shape([field('slidenum'), field('datetime1')], { ph: 'sldNum', id: 6 })] }]);
  assert.equal(result.sources[0].text, '## 第 1 页 · Real');
});

test('a missing presentation part is not a valid PPTX', async () => {
  await assert.rejects(extractOffice(zipFiles([{ name: 'word/document.xml', data: '<w/>' }]), { format: 'pptx' }), /not a valid PPTX/i);
});

test('a slide referenced in the order list but missing from the package is reported', async () => {
  const bytes = pptxFile([{ shapes: [shape([apara('Here')], { ph: 'title' })] }, { shapes: [shape([apara('Gone')], { ph: 'title' })] }]);
  const zip = readZip(bytes);
  const broken = zipFiles(zip.names().filter(name => name !== 'ppt/slides/slide2.xml').map(name => ({ name, data: zip.read(name) })));
  await assert.rejects(extractOffice(broken, { format: 'pptx' }), /not a valid PPTX/i);
});

test('the text cap applies to the whole deck', async () => {
  const slides = Array.from({ length: 700 }, (_, index) => ({ shapes: [shape([apara(`${index} ${'x'.repeat(1000)}`)], { ph: 'title' })] }));
  await assert.rejects(extract(slides), /Extracted text exceeds 600,000 characters/);
});

const chartFrame = (uri = 'http://schemas.openxmlformats.org/drawingml/2006/chart') =>
  `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="11" name="Chart 1"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm/><a:graphic><a:graphicData uri="${uri}"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId2"/></a:graphicData></a:graphic></p:graphicFrame>`;
const diagramFrame = (uri = 'http://schemas.openxmlformats.org/drawingml/2006/diagram') =>
  `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="12" name="Diagram 1"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm/><a:graphic><a:graphicData uri="${uri}"><dgm:relIds xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" r:dm="rId3"/></a:graphicData></a:graphic></p:graphicFrame>`;
const visualPlaceholder = (type, id = 15, { filled = false } = {}) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="ph-${type}"/><p:cNvSpPr/><p:nvPr><p:ph type="${type}"/></p:nvPr></p:nvSpPr><p:spPr>${filled ? '<a:blipFill><a:blip r:embed="rId9"/><a:stretch><a:fillRect/></a:stretch></a:blipFill>' : ''}</p:spPr></p:sp>`;

test('omitted visuals (pictures, charts, SmartArt) are flagged per slide and aggregated; empty visual placeholders are not', async () => {
  const result = await extract([
    { shapes: [shape([apara('Intro')], { ph: 'title' })] },
    { shapes: [shape([apara('Photos')], { ph: 'title' }), picture(), group(picture()), visualPlaceholder('clipArt', 16)] },
    { shapes: [shape([apara('Metrics')], { ph: 'title' }), chartFrame(), diagramFrame()] },
    { shapes: [picture(), chartFrame()] },
    { shapes: [shape([apara('Placeholders')], { ph: 'title' }), visualPlaceholder('chart', 17), visualPlaceholder('dgm', 18), visualPlaceholder('pic', 19)] },
  ]);
  assert.deepEqual(result.sources.map(source => source.document.page), [1, 2, 3, 5]);
  assert.deepEqual(result.skippedPages, [4]);
  // Slide 5 holds only the layout's empty "click to add" picture, chart and SmartArt placeholders: nothing is there to read.
  assert.deepEqual(result.imagePages, [2, 3]);
  assert.deepEqual(result.omittedVisuals, ['image', 'chart', 'smartart']);

  assert.equal(result.sources[0].document.hasImages, undefined);
  assert.equal(result.sources[0].document.omittedVisuals, undefined);

  assert.equal(result.sources[1].document.hasImages, true);
  assert.deepEqual(result.sources[1].document.omittedVisuals, ['image']);

  assert.equal(result.sources[2].document.hasImages, true);
  assert.deepEqual(result.sources[2].document.omittedVisuals, ['chart', 'smartart']);

  assert.equal(result.sources[3].document.hasImages, undefined);
  assert.equal(result.sources[3].document.omittedVisuals, undefined);
});

test('a picture placeholder filled with a picture (a:blipFill in p:spPr) is an unread image; an empty one beside it is not', async () => {
  const result = await extract([
    { shapes: [shape([apara('Filled')], { ph: 'title' }), visualPlaceholder('pic', 21, { filled: true })] },
    { shapes: [shape([apara('Empty')], { ph: 'title' }), visualPlaceholder('pic', 22), visualPlaceholder('clipArt', 23)] },
  ]);
  assert.deepEqual(result.imagePages, [1]);
  assert.deepEqual(result.omittedVisuals, ['image']);
  assert.equal(result.sources[0].document.hasImages, true);
  assert.deepEqual(result.sources[0].document.omittedVisuals, ['image']);
  assert.equal(result.sources[1].document.hasImages, undefined);
});

test('tables and slides without visuals do not report omittedVisuals or imagePages', async () => {
  const result = await extract([
    { shapes: [shape([apara('Data')], { ph: 'title' }), slideTable([['A', 'B'], ['1', '2']])] },
  ]);
  assert.deepEqual(result.imagePages, []);
  assert.deepEqual(result.omittedVisuals, []);
  assert.equal(result.sources[0].document.hasImages, undefined);
  assert.equal(result.sources[0].document.omittedVisuals, undefined);
});

// As Microsoft PowerPoint 16 stores them (2026-11-29): an embedded object, a picture-filled shape and a background picture are unread too.
const oleFrame = () => '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="13" name="Object"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm/><a:graphic>'
  + '<a:graphicData uri="http://schemas.openxmlformats.org/presentationml/2006/ole"><mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">'
  + '<mc:Choice xmlns:v="urn:schemas-microsoft-com:vml" Requires="v"><p:oleObj name="Equation" r:id="rId2" progId="Equation.DSMT4"><p:embed/></p:oleObj></mc:Choice>'
  + '<mc:Fallback><p:oleObj name="Equation" r:id="rId2" progId="Equation.DSMT4"><p:embed/><p:pic><p:blipFill><a:blip r:embed="rId3"/></p:blipFill></p:pic></p:oleObj></mc:Fallback>'
  + '</mc:AlternateContent></a:graphicData></a:graphic></p:graphicFrame>';
const BLIP = '<a:blipFill><a:blip r:embed="rId9"/><a:stretch><a:fillRect/></a:stretch></a:blipFill>';
const filledShape = (fill, text) => `<p:sp><p:nvSpPr><p:cNvPr id="14" name="Rectangle"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${fill}</p:spPr>${text ? `<p:txBody><a:bodyPr/>${apara(text)}</p:txBody>` : ''}</p:sp>`;
const courseName = () => shape([apara('数字信号处理')]);
const unreadOf = result => result.sources.map(source => source.document.omittedVisuals ?? []);

test('an embedded object (MathType, Visio, a Word part) and any other frame that is not a table are flagged as unread objects', async () => {
  const unknownFrame = chartFrame('http://example.com/some/new/frame').replace(/<c:chart [^>]*\/>/, '');
  const result = await extract([{ shapes: [courseName(), oleFrame()] }, { shapes: [courseName(), unknownFrame] }, { shapes: [courseName(), slideTable([['']])] }]);
  assert.deepEqual(unreadOf(result), [['object'], ['object'], []]);
  assert.deepEqual(result.imagePages, [1, 2]);
  assert.deepEqual(result.omittedVisuals, ['object']);
  assert.equal(result.sources[0].text, '## 第 1 页\n\n数字信号处理');
});

test('a picture used as the fill of a shape, a group or a table cell is an unread picture; a plain fill is not', async () => {
  const cellFill = slideTable([['A']]).replace('</a:tc>', `<a:tcPr>${BLIP}</a:tcPr></a:tc>`);
  const result = await extract([
    { shapes: [courseName(), filledShape(BLIP)] },
    { shapes: [courseName(), filledShape(BLIP, '写在图上的字')] },
    { shapes: [courseName(), group(shape([apara('组内文字')], { id: 31 })).replace('<p:grpSpPr/>', `<p:grpSpPr>${BLIP}</p:grpSpPr>`)] },
    { shapes: [courseName(), cellFill] },
    { shapes: [courseName(), filledShape('<a:solidFill><a:srgbClr val="FF0000"/></a:solidFill>', '纯色')] },
  ]);
  assert.deepEqual(unreadOf(result), [['image'], ['image'], ['image'], ['image'], []]);
  assert.match(result.sources[1].text, /写在图上的字/);
});

test("a slide's own background picture is unread content; one picture behind several slides is the deck's decoration", async () => {
  const result = await extract([
    { shapes: [courseName()], background: 'page-a.png' },
    { shapes: [courseName()], background: 'theme.png' },
    { shapes: [courseName()], background: 'theme.png' },
    { shapes: [courseName()], background: 'page-b.png' },
    { shapes: [courseName()] },
  ]);
  assert.deepEqual(unreadOf(result), [['image'], [], [], ['image'], []]);
  assert.deepEqual(result.imagePages, [1, 4]);
});

test('a slide that holds only a background picture is still skipped as having no text', async () => {
  const result = await extract([{ shapes: [courseName()] }, { shapes: [], background: 'scan.png' }]);
  assert.deepEqual(result.skippedPages, [2]);
  assert.deepEqual(result.imagePages, []);
});

test('whitespace and newline normalization across titles, bodies, and table cells preserves semantics', async () => {
  const result = await extract([
    {
      shapes: [
        shape([
          apara('a  \n  b'),
          apara(' \t\n\n  '),
          apara('c\n\nd'),
          apara(' \t e   f \t '),
          apara('g\u00A0\n\u00A0h'),
        ], { ph: 'title' }),
        shape([
          apara('a  \n  b'),
          apara(' \t\n\n  '),
          apara('c\n\nd'),
          apara(' \t e   f \t '),
          apara('g\u00A0\n\u00A0h'),
        ], { ph: 'body', id: 3 }),
        slideTable([[
          'x  \n  y',
          ' \t\n\n  ',
          'p\n\nq',
          ' \t r   s \t ',
        ]]),
      ],
    },
  ]);
  assert.equal(
    result.sources[0].text,
    [
      '## 第 1 页 · a b c d e   f g h',
      '',
      '- a\n  b',
      '- c\n  \n  d',
      '- e   f',
      '- g\u00A0\n  \u00A0h',
      '',
      '| x y |  | p q | r   s |',
      '| --- | --- | --- | --- |',
    ].join('\n'),
  );
});

test('long runs of spaces in titles and bodies complete in linear time', async () => {
  const spaces = ' '.repeat(60_000);
  const titleText = `T${spaces}E`;
  const bodyText = `B${spaces}D`;
  const start = performance.now();
  const result = await extract([{
    shapes: [
      shape([apara(titleText)], { ph: 'title' }),
      shape([apara(bodyText)], { ph: 'body', id: 3 }),
    ],
  }]);
  const elapsedMs = performance.now() - start;
  assert.ok(elapsedMs < 1000, `Expected < 1000ms for 60k-space paragraphs, took ${elapsedMs.toFixed(1)}ms`);
  assert.equal(
    result.sources[0].text,
    `## 第 1 页 · ${titleText}\n\n- ${bodyText}`,
  );
});

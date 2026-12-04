import test from 'node:test';
import assert from 'node:assert/strict';
import { extractOffice } from '../lib/office/index.js';
import { letters, roman } from '../lib/office/markdown.js';
import { OfficeFileError } from '../lib/office/zip.js';
import { docxFile, para, run, table, row, cell, zipFiles } from './helpers/office.mjs';

const extract = (body, options) => extractOffice(docxFile(body, options), { format: 'docx', filename: 'lecture.docx' });
const textOf = async (body, options) => (await extract(body, options)).sources[0].text;

test('headings follow style names, the base style chain and outline levels', async () => {
  const text = await textOf([
    para('Course Notes', { style: 'Title' }),
    para('Memory', { style: 'Heading1' }),
    para('Paging', { style: 'Heading2' }),
    para('Page tables', { style: 'Heading3' }),
    para('A chapter', { style: 'Chapter' }),
    para('Outline only', { outline: 1 }),
    para('Plain paragraph.'),
  ].join(''));
  assert.equal(text, ['# Course Notes', '# Memory', '## Paging', '### Page tables', '# A chapter', '## Outline only', 'Plain paragraph.'].join('\n\n'));
});

test('localized heading style names and table-of-contents lines', async () => {
  const styles = `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
    <w:style w:type="paragraph" w:styleId="a1"><w:name w:val="标题 2"/></w:style>
    <w:style w:type="paragraph" w:styleId="TOC1"><w:name w:val="toc 1"/></w:style></w:styles>`;
  const text = await textOf(para('目录项 1', { style: 'TOC1' }) + para('虚拟内存', { style: 'a1' }) + para('正文'), { styles });
  assert.equal(text, '## 虚拟内存\n\n正文');
});

test('headings keep the full text of every run, tabs and line breaks', async () => {
  const text = await textOf(
    '<w:p><w:r><w:t>Line one</w:t></w:r><w:r><w:br/></w:r><w:r><w:t>Line two</w:t><w:tab/><w:t>after tab</w:t></w:r><w:r><w:cr/></w:r><w:r><w:t>Three</w:t></w:r></w:p>');
  assert.equal(text, 'Line one\nLine two\tafter tab\nThree');
});

test('w:t whitespace honours xml:space and entities are decoded', async () => {
  const text = await textOf(`<w:p><w:r><w:t xml:space="preserve">Hello </w:t></w:r><w:r><w:t>world</w:t></w:r><w:r><w:t> &amp; &lt;b&gt;</w:t></w:r></w:p>`);
  assert.equal(text, 'Hello world& <b>');
});

test('hyperlink text, insertions, content controls and fields are kept; deleted text is not', async () => {
  const text = await textOf(`<w:p>
    <w:hyperlink r:id="rId5"><w:r><w:t>linked text</w:t></w:r></w:hyperlink>
    <w:ins w:id="1"><w:r><w:t xml:space="preserve"> inserted</w:t></w:r></w:ins>
    <w:del w:id="2"><w:r><w:delText>deleted</w:delText></w:r></w:del>
    <w:sdt><w:sdtContent><w:r><w:t xml:space="preserve"> control</w:t></w:r></w:sdtContent></w:sdt>
    <w:fldSimple w:instr="PAGE"><w:r><w:t xml:space="preserve"> 7</w:t></w:r></w:fldSimple>
    <w:r><w:instrText>HYPERLINK "http://x"</w:instrText></w:r></w:p>`);
  assert.equal(text, 'linked text inserted control 7');
});

test('lists use numbering definitions: bullets, decimals, nesting and restarts', async () => {
  const text = await textOf([
    para('Intro'),
    para('first bullet', { list: { numId: 1 } }),
    para('nested bullet', { list: { numId: 1, ilvl: 1 } }),
    para('second bullet', { list: { numId: 1 } }),
    para('step one', { list: { numId: 2 } }),
    para('step two', { list: { numId: 2 } }),
    para('sub a', { list: { numId: 2, ilvl: 1 } }),
    para('sub b', { list: { numId: 2, ilvl: 1 } }),
    para('step three', { list: { numId: 2 } }),
    para('sub a again', { list: { numId: 2, ilvl: 1 } }),
    para('styled bullet', { style: 'ListBullet' }),
    para('Outro'),
  ].join(''));
  assert.equal(text, ['Intro', '', '- first bullet', '  - nested bullet', '- second bullet', '', '1. step one', '2. step two', '  a. sub a', '  b. sub b', '3. step three', '  a. sub a again', '', '- styled bullet', '', 'Outro'].join('\n'));
});

test('lists without numbering.xml fall back to bullets', async () => {
  const text = await textOf(para('item', { list: { numId: 9 } }), { numbering: null });
  assert.equal(text, '- item');
});

test('tables become Markdown tables with escaped pipes and multi-paragraph cells', async () => {
  const text = await textOf([
    para('Before'),
    table([
      row([cell('Name'), cell('Cost')]),
      row([cell('a | b'), cell([para('line1'), para('line2')])]),
      row([cell('plain'), cell('9')]),
    ]),
    para('After'),
  ].join(''));
  assert.equal(text, ['Before', '', '| Name | Cost |', '| --- | --- |', '| a \\| b | line1 line2 |', '| plain | 9 |', '', 'After'].join('\n'));
});

test('merged cells are padded best-effort: gridSpan and vMerge', async () => {
  const text = await textOf(table([
    row([cell('Header', { span: 2 }), cell('X')]),
    row([cell('r1', { vMerge: 'restart' }), cell('a'), cell('b')]),
    row([cell('', { vMerge: 'continue' }), cell('c'), cell('d')]),
  ]));
  assert.equal(text, ['| Header |  | X |', '| --- | --- | --- |', '| r1 | a | b |', '|  | c | d |'].join('\n'));
});

test('footnotes and endnotes are numbered at the reference and appended', async () => {
  const body = para(`${run('Claim')}<w:r><w:footnoteReference w:id="2"/></w:r>${run(' and more')}<w:r><w:footnoteReference w:id="1"/></w:r><w:r><w:endnoteReference w:id="1"/></w:r>`);
  const text = await textOf(body, { footnotes: [[1, 'Second in file'], [2, 'First reference']], endnotes: [[1, 'Ending']] });
  assert.equal(text, ['Claim[^1] and more[^2][^e1]', '', '## 脚注', '', '[^1]: First reference', '[^2]: Second in file', '', '## 尾注', '', '[^e1]: Ending'].join('\n'));
});

test('images, text boxes and empty paragraphs are skipped', async () => {
  const text = await textOf(`<w:p><w:r><w:drawing><wp:inline/></w:drawing></w:r></w:p><w:p/>${para('Kept')}<w:p><w:r><w:pict/></w:r></w:p>`);
  assert.equal(text, 'Kept');
});

test('the core title is used when it is meaningful; filenames otherwise', async () => {
  const good = await extract(para('Body text here for the document'), { title: 'Operating Systems — Lecture 3' });
  assert.equal(good.title, 'Operating Systems — Lecture 3');
  for (const junk of ['Microsoft Word - 文档1', 'Document1', '', '  ']) {
    const result = await extract(para('Body text'), { title: junk });
    assert.equal(result.title, undefined, junk);
  }
  const none = await extract(para('Body text'));
  assert.equal(none.title, undefined);
});

test('Chinese and mixed-script text survive unchanged', async () => {
  const text = await textOf(para('操作系统 · Operating System：进程与线程', { style: 'Heading1' }) + para('进程是资源分配的基本单位。'));
  assert.equal(text, '# 操作系统 · Operating System：进程与线程\n\n进程是资源分配的基本单位。');
});

test('result shape: one source, no pages, warnings for empty documents', async () => {
  const result = await extract(para('Hello'));
  assert.equal(result.sources.length, 1);
  assert.equal(result.sources[0].document, undefined);
  assert.deepEqual(result.warnings, []);
  const empty = await extract(para('') + '<w:p><w:r><w:drawing/></w:r></w:p>');
  assert.equal(empty.sources.length, 0);
  assert.equal(empty.projectionUnavailable, true);
  assert.ok(empty.warnings.length);
});

test('invalid containers fail with a clear error', async () => {
  await assert.rejects(extractOffice(Buffer.from('nope'), { format: 'docx' }), OfficeFileError);
  const pptxAsDocx = zipFiles([{ name: 'ppt/presentation.xml', data: '<p/>' }]);
  await assert.rejects(extractOffice(pptxAsDocx, { format: 'docx' }), /not a valid DOCX/i);
  const broken = zipFiles([{ name: 'word/document.xml', data: '<w:document><w:body></w:document>' }]);
  await assert.rejects(extractOffice(broken, { format: 'docx' }), OfficeFileError);
});

test('very large documents are refused with the shared 600,000 character message', async () => {
  const body = Array.from({ length: 700 }, () => para('x'.repeat(1000))).join('');
  await assert.rejects(extract(body), /Extracted text exceeds 600,000 characters/);
});

test('stored (uncompressed) packages read the same as deflated ones', async () => {
  const body = para('Stored', { style: 'Heading1' }) + para('a < b');
  assert.equal(await textOf(body, { method: 'stored' }), await textOf(body));
});

test('table cells and rows unwrap w:sdt, w:ins, w:customXml, w:smartTag, w:moveTo while ignoring w:del and w:moveFrom', async () => {
  const body = table([
    row([cell('Header'), cell('Wrapped'), cell('Deleted')]),
    row([
      '<w:tc><w:sdt><w:sdtPr><w:tag w:val="ignored"/></w:sdtPr><w:sdtContent><w:p><w:r><w:t>SdtCell</w:t></w:r></w:p></w:sdtContent></w:sdt></w:tc>',
      '<w:tc><w:sdt><w:sdtContent><w:ins w:id="1"><w:p><w:r><w:t>NestedIns</w:t></w:r></w:p></w:ins></w:sdtContent></w:sdt></w:tc>',
      '<w:tc><w:del w:id="2"><w:p><w:r><w:delText>GoneDel</w:delText></w:r><w:r><w:t>GoneText</w:t></w:r></w:p></w:del><w:moveFrom w:id="3"><w:p><w:r><w:t>GoneMove</w:t></w:r></w:p></w:moveFrom><w:p><w:del w:id="4"><w:r><w:delText>InlineDel</w:delText></w:r></w:del><w:r><w:t>Kept</w:t></w:r></w:p></w:tc>',
    ]),
    '<w:sdt><w:sdtContent><w:tr>'
      + '<w:tc><w:customXml><w:p><w:r><w:t>Custom</w:t></w:r></w:p></w:customXml></w:tc>'
      + '<w:ins w:id="5"><w:tc><w:smartTag><w:p><w:r><w:t>Smart</w:t></w:r></w:p></w:smartTag></w:tc></w:ins>'
      + '<w:tc><w:moveTo w:id="6"><w:p><w:r><w:t>MovedTo</w:t></w:r></w:p></w:moveTo></w:tc>'
      + '</w:tr></w:sdtContent></w:sdt>',
    '<w:del w:id="7"><w:tr><w:tc><w:p><w:r><w:t>DeletedRow</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>X</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Y</w:t></w:r></w:p></w:tc></w:tr></w:del>',
  ]);
  const text = await textOf(body);
  assert.equal(text, [
    '| Header | Wrapped | Deleted |',
    '| --- | --- | --- |',
    '| SdtCell | NestedIns | Kept |',
    '| Custom | Smart | MovedTo |',
  ].join('\n'));
});

test('markdown list helpers bound non-finite, negative, fractional, and oversized values', () => {
  assert.equal(letters(1), 'a');
  assert.equal(letters(27), 'aa');
  assert.equal(letters('3'), 'c');
  assert.equal(letters(Infinity), 'uvxwj');
  assert.equal(letters(-Infinity), 'a');
  assert.equal(letters(NaN), 'a');
  assert.equal(letters(-5), 'a');
  assert.equal(letters(2.9), 'b');
  assert.equal(letters(1e20), 'uvxwj');

  assert.equal(roman(4), 'iv');
  assert.equal(roman('3'), 'iii');
  assert.equal(roman(Infinity), 'mmmcmxcix');
  assert.equal(roman(-Infinity), 'i');
  assert.equal(roman(NaN), 'i');
  assert.equal(roman(-5), 'i');
  assert.equal(roman(4.9), 'iv');
  assert.equal(roman(99999), 'mmmcmxcix');
});

test('malformed numbering w:start and w:ilvl bounds do not hang or throw RangeError', async () => {
  const numbering = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:abstractNum w:abstractNumId="0">
        <w:lvl w:ilvl="0"><w:numFmt w:val="lowerLetter"/><w:start w:val="1e309"/></w:lvl>
        <w:lvl w:ilvl="1"><w:numFmt w:val="upperLetter"/><w:start w:val="-5"/></w:lvl>
        <w:lvl w:ilvl="2"><w:numFmt w:val="decimal"/><w:start w:val="1000001"/></w:lvl>
        <w:lvl w:ilvl="8"><w:numFmt w:val="decimal"/><w:start w:val="2.9"/></w:lvl>
      </w:abstractNum>
      <w:abstractNum w:abstractNumId="1">
        <w:lvl w:ilvl="99"><w:numFmt w:val="lowerLetter"/></w:lvl>
        <w:lvl w:ilvl="8"><w:numFmt w:val="decimal"/></w:lvl>
        <w:lvl w:ilvl="0"><w:numFmt w:val="lowerLetter"/></w:lvl>
        <w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl>
      </w:abstractNum>
      <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
      <w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
    </w:numbering>`;
  const text = await textOf([
    para('neg level', { list: { numId: 1, ilvl: -5 } }),
    para('frac level', { list: { numId: 1, ilvl: 1.9 } }),
    para('capped start', { list: { numId: 1, ilvl: 2 } }),
    para('huge level', { list: { numId: 1, ilvl: 10000000000 } }),
    para('y', { list: { numId: 2, ilvl: 0 } }),
    para('x', { list: { numId: 2, ilvl: 8 } }),
  ].join(''), { numbering });
  assert.equal(text, [
    'a. neg level',
    '  a. frac level',
    '    1000000. capped start',
    `${'  '.repeat(8)}2. huge level`,
    '',
    '1. y',
    `${'  '.repeat(8)}1. x`,
  ].join('\n'));
});

test('oversized, negative, fractional, and row-amplified w:gridSpan values are bounded', async () => {
  const text = await textOf(table([
    row([cell('Huge', { span: 100000000 })]),
    row([cell('Neg', { span: -5 }), cell('Frac', { span: '2.9' }), cell('Inf', { span: '1e309' })]),
  ]));
  const lines = text.split('\n');
  assert.equal(lines.length, 3);
  const headerCells = lines[0].slice(2, -2).split(' | ');
  assert.equal(headerCells.length, 256);
  assert.equal(headerCells[0], 'Huge');
  assert.match(lines[2], /^\| Neg \| Frac \| {2}\| Inf \|/);

  const wideRow = row(Array.from({ length: 300 }, (_, i) => cell(`C${i}`, { span: 256 })));
  const narrowRows = Array.from({ length: 500 }, (_, i) => row([cell(`r${i}`)]));
  const amplified = await textOf(table([wideRow, ...narrowRows]));
  const ampLines = amplified.split('\n');
  assert.equal(ampLines.length, 502);
  assert.equal(ampLines[0].slice(2, -2).split(' | ').length, 256);
});

test('negative or non-finite w:outlineLvl does not throw RangeError on heading repeat', async () => {
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:style w:type="paragraph" w:styleId="BadOutline"><w:name w:val="Bad"/><w:pPr><w:outlineLvl w:val="-3"/></w:pPr></w:style>
    </w:styles>`;
  const text = await textOf(
    para('Direct neg', { outline: -5 }) + para('Direct -Inf', { outline: '-Infinity' }) + para('Style neg', { style: 'BadOutline' }) + para('Valid', { outline: 1 }),
    { styles },
  );
  assert.equal(text, ['Direct neg', 'Direct -Inf', 'Style neg', '## Valid'].join('\n\n'));
});

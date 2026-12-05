import test from 'node:test';
import assert from 'node:assert/strict';
import { chapterIndexForPage, chaptersFromOutline, ConvertedDocumentError, detectConvertedFormat, htmlTableToMarkdown, mineruBlock, parseConvertedDocument, looksLikeConvertedJson } from '../lib/converted-document.js';

/* WP28: output of a PDF converter becomes one paged document. The fixtures
   below are written in the shapes the converters' documentation describes. */

const generic = [
  '# 设计模式教程', '', '<!-- page: 1 -->', '# 第 1 章 绪论', '设计模式是对常见问题的可复用解法。', '',
  '<!-- page: 2 -->', '## 1.1 为什么需要模式', '没有模式时，团队会重复发明轮子。', '',
  '<!-- page: 3 -->', '# 第 2 章 创建型模式', '工厂方法把创建延迟到子类。', '',
  '<!-- page: 4 -->', '', '<!-- page: 5 -->', '## 2.1 单例', '单例保证只有一个实例。',
].join('\n');

test('generic Markdown with page markers: one page per marker, empty pages listed, headings become the outline', () => {
  assert.equal(detectConvertedFormat(generic), 'page-markers');
  const book = parseConvertedDocument(generic, { filename: '设计模式.md' });
  assert.equal(book.converter, 'generic');
  assert.equal(book.totalPages, 5);
  assert.deepEqual(book.pages.map(page => page.page), [1, 2, 3, 5]);
  assert.deepEqual(book.skippedPages, [4]);
  assert.match(book.pages[0].text, /设计模式是对常见问题/);
  assert.doesNotMatch(book.pages[0].text, /<!--/);
  assert.deepEqual(book.outline.map(entry => [entry.level, entry.title, entry.page]),
    [[1, '设计模式教程', 1], [1, '第 1 章 绪论', 1], [2, '1.1 为什么需要模式', 2], [1, '第 2 章 创建型模式', 3], [2, '2.1 单例', 5]]);
  assert.match(book.title, /设计模式/);
});

test('marker variants: spacing and the short form are accepted; text before the first marker is kept on page 1', () => {
  const text = ['封面文字', '<!--page:1-->', 'A', '<!--  page : 2  -->', 'B'].join('\n');
  const book = parseConvertedDocument(text, { filename: 'x.md' });
  assert.deepEqual(book.pages.map(page => page.page), [1, 2]);
  assert.match(book.pages[0].text, /封面文字/);
});

test('plain Markdown without markers, deck JSON and subtitles are not converter output', () => {
  assert.equal(detectConvertedFormat('# 标题\n\n正文'), null);
  assert.equal(detectConvertedFormat(JSON.stringify({ title: 'deck', cards: [{ prompt: 'q' }] })), null);
  assert.equal(detectConvertedFormat(JSON.stringify({ body: [{ from: 0, to: 1, content: 'hi' }] })), null);
  assert.equal(looksLikeConvertedJson('not json'), false);
  assert.throws(() => parseConvertedDocument('# 标题\n\n正文', { filename: 'x.md' }), /page markers|分页/i);
});

test('Marker --paginate_output: the {N}---- line starts page N (0-based) of the output', () => {
  const dashes = '-'.repeat(48);
  const text = [`{0}${dashes}`, '', '# Calculus', 'Limits come first.', '', `{1}${dashes}`, '', '## Derivatives', 'The slope of a curve.'].join('\n');
  assert.equal(detectConvertedFormat(text), 'marker-paginated');
  const book = parseConvertedDocument(text, { filename: 'calc.md' });
  assert.equal(book.converter, 'marker');
  assert.deepEqual(book.pages.map(page => page.page), [1, 2]);
  assert.match(book.pages[1].text, /slope of a curve/);
  assert.doesNotMatch(book.pages[0].text, /-{20,}/);
});

const mineru = [
  { type: 'text', text: '第一章 线性代数', text_level: 1, page_idx: 0, bbox: [1, 2, 3, 4] },
  { type: 'text', text: '向量空间是满足八条公理的集合。', page_idx: 0 },
  { type: 'equation', text: 'a+b=b+a', text_format: 'latex', page_idx: 0 },
  { type: 'header', text: '线性代数讲义', page_idx: 1 },
  { type: 'text', text: '1.1 矩阵', text_level: 2, page_idx: 1 },
  { type: 'table', table_caption: ['表 1 矩阵类型'], table_body: '<table><tr><th>名称</th><th>性质</th></tr><tr><td>对称</td><td>A=A^T</td></tr></table>', page_idx: 1 },
  { type: 'image', img_path: 'images/a.jpg', image_caption: ['图 1 线性变换'], page_idx: 1 },
  { type: 'page_number', text: '2', page_idx: 1 },
  { type: 'text', text: '第二章 特征值', text_level: 1, page_idx: 3 },
  { type: 'list', sub_type: 'text', list_items: ['特征向量', '特征多项式'], page_idx: 3 },
];

test('MinerU content_list (v1, flat, 0-based page_idx): pages, headings by text_level, tables, equations; headers and page numbers dropped', () => {
  assert.equal(detectConvertedFormat(JSON.stringify(mineru)), 'mineru-content-list');
  const book = parseConvertedDocument(JSON.stringify(mineru), { filename: 'la.json' });
  assert.equal(book.converter, 'mineru');
  assert.equal(book.totalPages, 4);
  assert.deepEqual(book.pages.map(page => page.page), [1, 2, 4]);
  assert.deepEqual(book.skippedPages, [3]);
  assert.match(book.pages[0].text, /^# 第一章 线性代数/);
  assert.match(book.pages[0].text, /\$\$\s*a\+b=b\+a\s*\$\$/);
  assert.match(book.pages[1].text, /^## 1\.1 矩阵/m);
  assert.match(book.pages[1].text, /\| 名称 \| 性质 \|/);
  assert.match(book.pages[1].text, /表 1 矩阵类型/);
  assert.match(book.pages[1].text, /图 1 线性变换/);
  assert.doesNotMatch(book.pages[1].text, /线性代数讲义/);
  assert.doesNotMatch(book.pages[1].text, /^2$/m);
  assert.match(book.pages[2].text, /- 特征向量/);
  assert.deepEqual(book.outline.map(entry => [entry.level, entry.page]), [[1, 1], [2, 2], [1, 4]]);
});

test('MinerU content_list v2 (grouped by page) is read page by page, tolerantly', () => {
  const v2 = [
    [{ type: 'title', content: { title_content: [{ type: 'text', content: '概率论' }], level: 1 } },
      { type: 'paragraph', content: { paragraph_content: [{ type: 'text', content: '概率是对不确定性的度量。' }] } }],
    [{ type: 'paragraph', content: { paragraph_content: [{ type: 'text', content: '条件概率的定义。' }] } }],
  ];
  assert.equal(detectConvertedFormat(JSON.stringify(v2)), 'mineru-content-list-v2');
  const book = parseConvertedDocument(JSON.stringify(v2), { filename: 'p.json' });
  assert.equal(book.converter, 'mineru');
  assert.equal(book.totalPages, 2);
  assert.match(book.pages[0].text, /^# 概率论/);
  assert.match(book.pages[0].text, /不确定性的度量/);
  assert.match(book.pages[1].text, /条件概率的定义/);
});

const docling = {
  schema_name: 'DoclingDocument', version: '1.0.0', name: 'ml-book',
  body: { self_ref: '#/body', children: [{ $ref: '#/texts/0' }, { $ref: '#/texts/1' }, { $ref: '#/groups/0' }, { $ref: '#/tables/0' }, { $ref: '#/texts/4' }] },
  groups: [{ self_ref: '#/groups/0', label: 'list', children: [{ $ref: '#/texts/2' }, { $ref: '#/texts/3' }] }],
  texts: [
    { self_ref: '#/texts/0', label: 'section_header', level: 1, text: 'Chapter 1 Learning', prov: [{ page_no: 1 }] },
    { self_ref: '#/texts/1', label: 'text', text: 'Machine learning fits models to data.', prov: [{ page_no: 1 }] },
    { self_ref: '#/texts/2', label: 'list_item', text: 'Supervised', prov: [{ page_no: 2 }] },
    { self_ref: '#/texts/3', label: 'list_item', text: 'Unsupervised', prov: [{ page_no: 2 }] },
    { self_ref: '#/texts/4', label: 'section_header', level: 1, text: 'Chapter 2 Models', prov: [{ page_no: 3 }] },
    { self_ref: '#/texts/5', label: 'page_footer', text: 'footer 7', prov: [{ page_no: 2 }] },
  ],
  tables: [{ self_ref: '#/tables/0', label: 'table', prov: [{ page_no: 2 }],
    data: { num_rows: 2, num_cols: 2, table_cells: [
      { text: 'Name', start_row_offset_idx: 0, start_col_offset_idx: 0 }, { text: 'Kind', start_row_offset_idx: 0, start_col_offset_idx: 1 },
      { text: 'SVM', start_row_offset_idx: 1, start_col_offset_idx: 0 }, { text: 'supervised', start_row_offset_idx: 1, start_col_offset_idx: 1 }] } }],
  pages: { 1: { page_no: 1 }, 2: { page_no: 2 }, 3: { page_no: 3 } },
};

test('DoclingDocument JSON: body tree in reading order, prov.page_no (1-based), section levels, tables and lists; furniture left out', () => {
  assert.equal(detectConvertedFormat(JSON.stringify(docling)), 'docling-json');
  const book = parseConvertedDocument(JSON.stringify(docling), { filename: 'ml.json' });
  assert.equal(book.converter, 'docling');
  assert.equal(book.totalPages, 3);
  assert.deepEqual(book.pages.map(page => page.page), [1, 2, 3]);
  assert.match(book.pages[0].text, /^## Chapter 1 Learning/);
  assert.match(book.pages[1].text, /- Supervised\n- Unsupervised/);
  assert.match(book.pages[1].text, /\| Name \| Kind \|/);
  assert.match(book.pages[1].text, /\| SVM \| supervised \|/);
  assert.doesNotMatch(book.pages[1].text, /footer 7/);
  assert.deepEqual(book.outline.map(entry => [entry.level, entry.page]), [[2, 1], [2, 3]]);
  assert.equal(book.title, 'ml-book');
});

const paddleApi = {
  logId: 'req-001', errorCode: 0, errorMsg: 'Success',
  result: {
    dataInfo: { type: 'pdf', numPages: 4 },
    layoutParsingResults: [
      {
        markdown: {
          text: '# 操作系统导论\n\n## 第一章 进程与线程\n\n进程是资源分配的基本单位。\n\n<div style="text-align: center;"><img src="imgs/img_0.jpg" alt="Image" width="42%" /></div>',
          images: { 'imgs/img_0.jpg': 'base64...' },
        },
        prunedResult: { parsing_res_list: [] },
      },
      {
        markdown: { text: '<div style="text-align: center;"><img src="imgs/only_pic.jpg" /></div>' },
        prunedResult: { parsing_res_list: [{ block_label: 'image', block_content: '' }, { block_label: 'number', block_content: '2' }] },
      },
      {
        markdown: {
          text: '## 第二章 内存管理\n\n<html><body><table><tr><th>方式</th><th>特点</th></tr><tr><td>分页</td><td>无外部碎片</td></tr></table></body></html>\n\n<div style="text-align: center;">表 1 内存分配</div>',
        },
      },
      {
        prunedResult: {
          parsing_res_list: [
            { block_label: 'header', block_content: '操作系统导论' },
            { block_label: 'paragraph_title', block_content: '第三章 文件系统' },
            { block_label: 'text', block_content: '索引节点保存文件元数据。' },
            { block_label: 'display_formula', block_content: 'T = T_{seek} + T_{rot}' },
            { block_label: 'algorithm', block_content: 'def read_inode(id):\n    return table[id]' },
            { block_label: 'footer', block_content: '第 4 页' },
            { block_label: 'seal', block_content: '内部资料' },
          ],
        },
      },
    ],
  },
};

test('PaddleOCR cloud API JSON (layoutParsingResults): markdown + HTML tables + parsing_res_list fallback; images and furniture stripped', () => {
  const raw = JSON.stringify(paddleApi);
  assert.equal(detectConvertedFormat(raw), 'paddleocr-json');
  assert.equal(looksLikeConvertedJson(raw), true);
  const book = parseConvertedDocument(raw, { filename: 'os.json' });
  assert.equal(book.converter, 'paddleocr');
  assert.equal(book.inputFormat, 'paddleocr-json');
  assert.equal(book.totalPages, 4);
  assert.deepEqual(book.pages.map(page => page.page), [1, 3, 4]);
  assert.deepEqual(book.skippedPages, [2]);
  assert.equal(book.title, '操作系统导论');
  assert.doesNotMatch(book.pages[0].text, /<img|<div/);
  assert.match(book.pages[1].text, /\| 方式 \| 特点 \|/);
  assert.match(book.pages[1].text, /\| 分页 \| 无外部碎片 \|/);
  assert.match(book.pages[1].text, /表 1 内存分配/);
  assert.doesNotMatch(book.pages[1].text, /<html>|<body>|<div/);
  assert.match(book.pages[2].text, /^## 第三章 文件系统/m);
  assert.match(book.pages[2].text, /\$\$\s*T = T_\{seek\} \+ T_\{rot\}\s*\$\$/);
  assert.match(book.pages[2].text, /```\ndef read_inode/);
  assert.doesNotMatch(book.pages[2].text, /第 4 页|内部资料/);
  assert.deepEqual(book.chapters.map(chapter => [chapter.title, chapter.startPage, chapter.endPage]),
    [['第一章 进程与线程', 1, 2], ['第二章 内存管理', 3, 3], ['第三章 文件系统', 4, 4]]);
});

test('PaddleOCR async JSONL and per-page parsing_res_list JSON arrays preserve 0-based page_index and sequence', () => {
  const jsonl = [
    JSON.stringify({ result: { layoutParsingResults: [{ markdown: { text: '# 第一章 极限\n\n数列极限定义。' } }] } }),
    JSON.stringify({ result: { layoutParsingResults: [{ markdown: { text: '# 第二章 导数\n\n导数是瞬时变化率。' } }] } }),
  ].join('\n');
  assert.equal(detectConvertedFormat(jsonl), 'paddleocr-json');
  assert.equal(looksLikeConvertedJson(jsonl), true);
  const fromJsonl = parseConvertedDocument(jsonl, { filename: 'calculus.json' });
  assert.equal(fromJsonl.converter, 'paddleocr');
  assert.equal(fromJsonl.totalPages, 2);
  assert.deepEqual(fromJsonl.pages.map(page => page.page), [1, 2]);
  assert.deepEqual(fromJsonl.chapters.map(chapter => chapter.title), ['第一章 极限', '第二章 导数']);

  const perPage = [
    { page_index: 0, parsing_res_list: [{ block_label: 'doc_title', block_content: '概率论' }, { block_label: 'text', block_content: '样本空间与事件。' }] },
    { page_index: 2, parsing_res_list: [{ block_label: 'paragraph_title', block_content: '条件概率' }, { block_label: 'text', block_content: '贝叶斯公式。' }, { block_label: 'number', block_content: '3' }] },
  ];
  assert.equal(detectConvertedFormat(JSON.stringify(perPage)), 'paddleocr-json');
  const fromPages = parseConvertedDocument(JSON.stringify(perPage), { filename: 'prob.json' });
  assert.equal(fromPages.converter, 'paddleocr');
  assert.equal(fromPages.totalPages, 3);
  assert.deepEqual(fromPages.pages.map(page => page.page), [1, 3]);
  assert.deepEqual(fromPages.skippedPages, [2]);
  assert.doesNotMatch(fromPages.pages[1].text, /^3$/m);
});

test('unreadable JSON, non-PaddleOCR JSONL, or a converter file without text is refused in plain words', () => {
  assert.throws(() => parseConvertedDocument('{"a":1}', { filename: 'x.json' }), /MinerU|Docling|PaddleOCR|not.*converter|转换/i);
  assert.equal(detectConvertedFormat('{"a":1}\n{"b":2}'), null);
  assert.equal(looksLikeConvertedJson('{"a":1}\n{"b":2}'), false);
  assert.throws(() => parseConvertedDocument(JSON.stringify([{ type: 'image', page_idx: 0 }]), { filename: 'x.json' }), /text|文字/i);
  assert.throws(() => parseConvertedDocument(JSON.stringify({ result: { layoutParsingResults: [] } }), { filename: 'empty.json' }), /text|文字/i);
});

test('chapters come from the shallowest heading level that splits the book; a lone title does not count', () => {
  const outline = [{ level: 1, title: '全书', page: 1 }, { level: 2, title: '第一章', page: 1 }, { level: 3, title: '1.1', page: 2 },
    { level: 2, title: '第二章', page: 5 }, { level: 2, title: '第三章', page: 9 }];
  const chapters = chaptersFromOutline(outline, 12);
  assert.deepEqual(chapters.map(chapter => [chapter.title, chapter.startPage, chapter.endPage, chapter.level]),
    [['第一章', 1, 4, 2], ['第二章', 5, 8, 2], ['第三章', 9, 12, 2]]);
  assert.equal(chapterIndexForPage(chapters, 6), 1);
  assert.equal(chapterIndexForPage(chapters, 12), 2);
  assert.deepEqual(chaptersFromOutline([{ level: 1, title: '只有一个', page: 1 }], 10), []);
  assert.deepEqual(chaptersFromOutline([], 10), []);
  // Pages before the first chapter are front matter.
  assert.equal(chapterIndexForPage(chaptersFromOutline([{ level: 1, title: 'A', page: 3 }, { level: 1, title: 'B', page: 6 }], 8), 1), -1);
});

test('parsed pages carry the chapter they fall in', () => {
  const book = parseConvertedDocument(generic.replace('# 设计模式教程\n\n', ''), { filename: 'x.md' });
  assert.deepEqual(book.chapters.map(chapter => chapter.title), ['第 1 章 绪论', '第 2 章 创建型模式']);
  assert.deepEqual(book.pages.map(page => page.chapter), [0, 0, 1, 1]);
});

test('a 1,200-page book is not capped at import (the 600,000-character selection limit applies to generation)', () => {
  // Each page says something of its own (the same line on every page would be left out as running furniture, lib/repeated-lines.js).
  const pages = Array.from({ length: 1200 }, (_, i) => `<!-- page: ${i + 1} -->\n# 章节 ${Math.floor(i / 40) + 1}${i % 40 ? '' : ' 开始'}\n${`知识点${i}内容。`.repeat(200)}`);
  const book = parseConvertedDocument(pages.join('\n'), { filename: 'big.md' });
  assert.equal(book.pages.length, 1200);
  assert.ok(book.pages.reduce((sum, page) => sum + page.text.length, 0) > 600000);
});

test('MinerU HTML tables decode &apos; and valid numeric entities while escaping pipes and leaving invalid entities untouched', () => {
  const md = htmlTableToMarkdown(
    '<table><tr><th>A &apos; B</th><th>C &#x27; D &#60; E</th></tr>'
    + '<tr><td>left &#124; right&#160;end&#xA0;&#x4E2D;</td><td>&#0; &#x0; &#xD800; &#55296; &#xDFFF; &#x110000; &unknown; &amp;lt;</td></tr></table>',
  );
  assert.equal(md, [
    "| A ' B | C ' D < E |",
    '| --- | --- |',
    '| left \\| right end 中 | &#0; &#x0; &#xD800; &#55296; &#xDFFF; &#x110000; &unknown; &lt; |',
  ].join('\n'));

  const book = parseConvertedDocument(JSON.stringify([
    { type: 'table', table_body: '<table><tr><th>Expr</th><th>Val</th></tr><tr><td>x &apos; y</td><td>a &#124; b &#60; c</td></tr></table>', page_idx: 0 },
  ]), { filename: 'entities.json' });
  assert.match(book.pages[0].text, /\| x ' y \| a \\\| b < c \|/);
});

test('Docling tables reject oversized dimensions and ignore invalid dimensions, null cells, or non-array grid rows', () => {
  const withBadTable = {
    schema_name: 'DoclingDocument',
    body: { self_ref: '#/body', children: [{ $ref: '#/texts/0' }, { $ref: '#/tables/0' }, { $ref: '#/tables/1' }, { $ref: '#/tables/2' }] },
    texts: [{ self_ref: '#/texts/0', label: 'text', text: 'Intro paragraph.', prov: [{ page_no: 1 }] }],
    tables: [
      { self_ref: '#/tables/0', label: 'table', prov: [{ page_no: 1 }], data: { num_rows: -2, num_cols: 1.5, table_cells: [] } },
      {
        self_ref: '#/tables/1',
        label: 'table',
        prov: [{ page_no: 1 }],
        data: {
          num_rows: 1,
          num_cols: 2,
          table_cells: [
            null,
            'bad',
            { text: 'ColA', start_row_offset_idx: 0, start_col_offset_idx: 0 },
            { text: 'ColB', start_row_offset_idx: 0, start_col_offset_idx: 1 },
            { text: 'frac', start_row_offset_idx: 0.5, start_col_offset_idx: 0 },
            { text: 'oob', start_row_offset_idx: 5, start_col_offset_idx: 0 },
          ],
        },
      },
      { self_ref: '#/tables/2', label: 'table', prov: [{ page_no: 1 }], data: { grid: [null, ['K', 'V'], [{ text: 'a' }, { text: 'b' }]] } },
    ],
  };
  const parsed = parseConvertedDocument(JSON.stringify(withBadTable), { filename: 'tables.json' });
  assert.match(parsed.pages[0].text, /Intro paragraph\./);
  assert.match(parsed.pages[0].text, /\| ColA \| ColB \|/);
  assert.match(parsed.pages[0].text, /\| K \| V \|/);
  assert.match(parsed.pages[0].text, /\| a \| b \|/);

  for (const [num_rows, num_cols] of [[10000, 10000], [1e9, 1]]) {
    const hugeTable = {
      schema_name: 'DoclingDocument',
      body: { self_ref: '#/body', children: [{ $ref: '#/tables/0' }] },
      tables: [{ self_ref: '#/tables/0', label: 'table', prov: [{ page_no: 1 }], data: { num_rows, num_cols, table_cells: [] } }],
    };
    assert.throws(() => parseConvertedDocument(JSON.stringify(hugeTable), { filename: 'huge-table.json' }), err => err instanceof ConvertedDocumentError);
  }

  for (const grid of [
    Array.from({ length: 2001 }, () => ['x']),
    [Array.from({ length: 2001 }, () => 'x')],
    Array.from({ length: 200 }, () => Array(501).fill('x')),
    [...Array.from({ length: 50 }, () => ['x']), Array(2000).fill('wide')],
  ]) {
    const hugeGrid = {
      schema_name: 'DoclingDocument',
      body: { self_ref: '#/body', children: [{ $ref: '#/tables/0' }] },
      tables: [{ self_ref: '#/tables/0', label: 'table', prov: [{ page_no: 1 }], data: { grid } }],
    };
    assert.throws(() => parseConvertedDocument(JSON.stringify(hugeGrid), { filename: 'huge-grid.json' }), { code: 'too-large' });
  }

  withBadTable.tables[2].data.table_cells = [];
  const parsedGrid = parseConvertedDocument(JSON.stringify(withBadTable), { filename: 'tables.json' });
  assert.match(parsedGrid.pages[0].text, /\| K \| V \|/);
});

test('Docling ignores non-positive/fractional prov.page_no, rejects prototype refs, survives non-object items, and caps deep children nesting', () => {
  const zeroPageDoc = {
    schema_name: 'DoclingDocument',
    body: { self_ref: '#/body', children: [{ $ref: '#/__proto__' }, { $ref: '#/constructor' }, { $ref: '#/texts/length' }, { $ref: '#/texts/0' }, { $ref: '#/texts/1' }, { $ref: '#/texts/2' }] },
    texts: [
      { self_ref: '#/texts/0', label: 'text', text: 'Zero page text.', prov: [{ page_no: 0 }] },
      { self_ref: '#/texts/1', label: 'text', text: 'Negative page text.', prov: [{ page_no: -3 }] },
      { self_ref: '#/texts/2', label: 'text', text: 'Fractional page text.', prov: [{ page_no: 1.5 }] },
    ],
  };
  const parsed = parseConvertedDocument(JSON.stringify(zeroPageDoc), { filename: 'zero.json' });
  assert.ok(parsed.totalPages >= 1);
  assert.deepEqual(parsed.pages.map(p => p.page), [1]);

  const flatWithNulls = {
    schema_name: 'DoclingDocument',
    body: { self_ref: '#/body', children: [] },
    texts: [null, { label: 'section_header', level: -5, text: 'Neg Level Heading', prov: [{ page_no: 1 }] }],
    tables: [null],
    pictures: [null],
  };
  const flatParsed = parseConvertedDocument(JSON.stringify(flatWithNulls), { filename: 'flat-nulls.json' });
  assert.match(flatParsed.pages[0].text, /^## Neg Level Heading/);

  const depth = 500;
  const groups = Array.from({ length: depth }, (_, i) => ({
    self_ref: `#/groups/${i}`,
    label: 'section',
    children: i + 1 < depth ? [{ $ref: `#/groups/${i + 1}` }] : [{ $ref: '#/texts/0' }],
  }));
  const deepDoc = {
    schema_name: 'DoclingDocument',
    body: { self_ref: '#/body', children: [{ $ref: '#/groups/0' }] },
    groups,
    texts: [{ self_ref: '#/texts/0', label: 'text', text: 'Deep leaf', prov: [{ page_no: 1 }] }],
  };
  assert.throws(() => parseConvertedDocument(JSON.stringify(deepDoc), { filename: 'deep.json' }), err => err instanceof ConvertedDocumentError);
});

test('huge page counts fail fast with ConvertedDocumentError across all formats and sparse high pages stay fast', () => {
  const hugeInputs = [
    ['page-markers', '<!-- page: 1000000000 -->\nHello'],
    ['marker-paginated', `{1000000000}${'-'.repeat(48)}\n\nHello`],
    ['mineru-v1', JSON.stringify([{ type: 'text', text: 'Hello', page_idx: 1000000000 }])],
    ['docling-prov', JSON.stringify({ schema_name: 'DoclingDocument', texts: [{ label: 'text', text: 'Hello', prov: [{ page_no: 1000000000 }] }], body: { children: [] } })],
    ['docling-pages-map', JSON.stringify({ schema_name: 'DoclingDocument', texts: [{ label: 'text', text: 'Hello', prov: [{ page_no: 1 }] }], pages: { 1000000000: {} }, body: { children: [] } })],
    ['paddle-page-index', JSON.stringify([{ page_index: 1000000000, parsing_res_list: [{ block_label: 'text', block_content: 'Hello' }] }])],
    ['paddle-numPages', JSON.stringify({ result: { dataInfo: { numPages: 1000000000 }, layoutParsingResults: [{ markdown: { text: 'Hello' } }] } })],
  ];
  for (const [label, payload] of hugeInputs) {
    assert.throws(
      () => parseConvertedDocument(payload, { filename: `${label}.dat` }),
      err => err instanceof ConvertedDocumentError,
      `Expected ConvertedDocumentError for ${label}`,
    );
  }
  assert.throws(
    () => parseConvertedDocument('<!-- page: 1 -->\nHello', { filename: 'opt.md', totalPages: 1000000000 }),
    err => err instanceof ConvertedDocumentError,
  );

  // Sparse high-page document at exact MAX_PAGES boundary (100,000 accepted, 100,001 rejected)
  const atCap = '<!-- page: 1 -->\nPage one\n\n<!-- page: 100000 -->\nPage hundred thousand';
  const atCapBook = parseConvertedDocument(atCap, { filename: 'cap.md' });
  assert.equal(atCapBook.totalPages, 100000);
  assert.equal(atCapBook.skippedPages.length, 99998);
  assert.throws(
    () => parseConvertedDocument('<!-- page: 100001 -->\nOver cap', { filename: 'over-cap.md' }),
    err => err instanceof ConvertedDocumentError,
  );
});

test('0-based generic page markers shift cleanly to 1-based without losing page 0 or preamble', () => {
  const twoPages = parseConvertedDocument('<!-- page: 0 -->\nhello\n<!-- page: 1 -->\nworld', { filename: 'zero-based.md' });
  assert.deepEqual(twoPages.pages.map(p => p.page), [1, 2]);
  assert.equal(twoPages.pages[0].text, 'hello');
  assert.equal(twoPages.pages[1].text, 'world');

  const loneZero = parseConvertedDocument('<!-- page: 0 -->\nhello', { filename: 'lone-zero.md' });
  assert.deepEqual(loneZero.pages.map(p => p.page), [1]);
  assert.equal(loneZero.pages[0].text, 'hello');

  const withPreamble = parseConvertedDocument('intro\n<!-- page: 0 -->\nhello\n<!-- page: 2 -->\nworld', { filename: 'preamble-zero.md' });
  assert.deepEqual(withPreamble.pages.map(p => p.page), [1, 3]);
  assert.match(withPreamble.pages[0].text, /intro\n\nhello/);
  assert.equal(withPreamble.pages[1].text, 'world');
});

test('mineruBlock, MinerU v2, and PaddleOCR handle null entries, negative levels, and deep nesting safely', () => {
  assert.equal(mineruBlock(null), null);
  const v2 = [[{ type: 'title', level: -5, content: { title_content: [{ type: 'text', content: 'Bad Level' }] } }]];
  const book = parseConvertedDocument(JSON.stringify(v2), { filename: 'v2-neg.json' });
  assert.match(book.pages[0].text, /^# Bad Level/);

  let deepContent = { text: 'leaf' };
  for (let i = 0; i < 205; i++) deepContent = { child: deepContent };
  const deepV2 = [[{ type: 'paragraph', content: deepContent }]];
  assert.throws(() => parseConvertedDocument(JSON.stringify(deepV2), { filename: 'deep-v2.json' }), err => err instanceof ConvertedDocumentError);

  let deepPaddle = { page_index: 0, parsing_res_list: [{ block_label: 'text', block_content: 'ok' }] };
  for (let i = 0; i < 205; i++) deepPaddle = [deepPaddle];
  assert.throws(() => parseConvertedDocument(JSON.stringify(deepPaddle), { filename: 'deep-paddle.json' }), err => err instanceof ConvertedDocumentError);
});

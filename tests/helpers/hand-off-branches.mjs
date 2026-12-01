/* The inputs that reach the branches of every registered hand-off (ui/agent-prompts/index.js), used by tests/desktop-copied-prompts.test.mjs. An id with
   no row here is still built, from {} (the test walks the registry, not this table). Learner data is ASCII and names none of the words the guard looks
   for, so whatever the guard finds is StudyHub's own sentence. */

const LONG = 'x'.repeat(40000);
const range = { title: 'OS', page: '3–5', range: true, question: 'Why?' };
const STAGED = ['studyhub-work/focus-intake/b1/01-page-3.png', 'studyhub-work/focus-intake/b1/02-page-4.png'];
const skeleton = { id: 'sk1', title: 'Map' };
const lint = { counts: { thin: 2 }, labels: { thin: 'thin explanation' } };
const topics = ['A', 'B', 'C', 'D', 'E'];

/** reader.page: a page, a range, a slide and a slide range; with and without text, picture, staged pictures, the original file and unread visuals. */
function readerPages() {
  const shapes = [{ title: 'OS', page: 3 }, range, { title: 'Deck', page: 4, format: 'pptx' }, { ...range, format: 'pptx' }];
  const extras = [
    {}, { text: 'Round robin.', question: 'Why?' }, { text: LONG }, { stagedImages: STAGED }, { text: 'T', original: { path: 'D:/books/os.pdf' } },
    { picture: { refused: 'model' } }, { text: 'T', unreadImages: true }, { text: 'T', omittedVisuals: ['image', 'chart', 'smartart', 'object'] },
  ];
  return shapes.flatMap(shape => extras.map(extra => ({ ...shape, ...extra })));
}

/** setup.failed: every tool with every failure code of its table, an unknown one and none, for each kind of status and installer. */
function setupFailures(toolRepairs) {
  const rows = [];
  for (const tool of [...Object.keys(toolRepairs), 'unknown-tool']) {
    for (const code of ['', 'a-new-code', 'unsupported', ...Object.keys(toolRepairs[tool] || {})]) {
      for (const status of ['failed (install)', 'error (service)', 'error (check)', 'blocked']) {
        rows.push({ tool, code, status, summary: 'boom', folder: 'D:/tools/x', log: 'line' });
      }
      rows.push({ tool, code, status: 'error (service)', installedBy: 'other', external: 'D:/other/tool.exe' });
    }
  }
  return rows;
}

/** id -> inputs. `facts`: { toolRepairs, importPurposes, guidedExamples, ingestKinds, ingestMistakes } read from the code, so a new value is covered. */
export function handOffBranches({ toolRepairs, importPurposes, guidedExamples, ingestKinds, ingestMistakes }) {
  return {
    'book.edit': ['point', 'selection', 'book'].flatMap(scope => ['', 'zh', 'en'].flatMap(bookLanguage => ['', 'slower'].map(instruction => ({
      course: 'SA', hid: 'h12', title: 'Quality', files: ['p.gen.md'], version: 3, coverage: { opened: 1, pages: 5, concepts: { covered: 1, total: 4 } }, selection: 'words', instruction, scope, bookLanguage })))),
    'ingest.start': [...ingestKinds.map(kind => ({ deckTitle: 'D', folder: 'Exam', kind })), ...ingestMistakes.map(mistakes => ({ deckTitle: 'D', mistakes }))],
    'topic.explain': [{ topic: 'Entropy', deckTitle: 'Physics', mastery: 40, weak: 2 }],
    'deck.ask': [{ deckTitle: 'Physics' }],
    'topics.group': ['merge', 'replace'].flatMap(mode => [undefined, '', 'SA'].flatMap(course => [false, true].map(alternative => ({ mode, course, alternative, ungrouped: 12, topicCount: 40 })))),
    // the areas the pages pass (ui/import-hand-off.js, ImportHub, JsonImport, LargeDocumentCard, the home plan) and each purpose's own default
    'import.file': [...importPurposes.flatMap(purpose => ['', '添加资料', '导入 JSON 题组', '学习库'].map(area => ({ purpose, area }))),
      { purpose: 'material', goal: 'generate', area: '学习库' },
      { purpose: 'material', error: 'too big', files: ['book.pdf'], facts: { courses: ['SA'] }, excerpt: { text: 'abc', total: 9 } }],
    'job.failed': ['generation', 'supplement', 'draft-repair', 'draft-publish', 'audio-import', 'pdf-convert', 'other'].flatMap(kind => ['failed', 'interrupted', 'cancelled'].map(status => ({
      jobId: 'j1', kind, title: 'Week 3', status, line: 'stopped', error: 'boom', sourceIds: ['s1'], draftId: 'dr1', converter: 'marker' }))),
    'setup.failed': setupFailures(toolRepairs),
    'skeleton.design': [null, lint, { counts: {}, labels: {} }].flatMap(check => [null, skeleton].map(update => ({ scope: [{ deckId: 'd1', topic: 'A' }], lint: check, topics, update }))),
    'skeleton.archify': [{ skeleton }],
    'skeleton.extend': ['enrich', 'cards', 'contrast', 'free'].flatMap(intent => ['', 'more'].flatMap(text => ['', 'n1'].map(nodeId => ({ skeleton, nodeId, term: 'CAP', intent, text })))),
    'review.weakTopics': [{ title: 'Round 1', topics: ['A'] }, { title: 'Round 1', topics }],
    'path.brief': [true, false].map(indexed => ({ course: 'SA', goal: 'pass', indexed, steps: [
      { order: 1, title: 'One', pages: 10, chars: 5000, count: 5, focus: 'basics', sourceIds: ['a'], ranges: [{ document: 'Book', from: 1, to: 10 }] },
      { order: 2, title: 'Index', pages: 3, chars: 900, count: 0, sourceIds: ['b'.repeat(7000)], included: false, optional: true, matter: 'index' },
      { order: 3, title: 'Later', pages: 3, chars: 900, count: 1, sourceIds: ['c'.repeat(7000)] },
      { order: 4, title: 'Unticked', pages: 3, chars: 900, count: 1, sourceIds: [], included: false }] })),
    'guide.start': [{}],
    'course.plan': [null, '2026-12-01'].flatMap(examDate => [false, true].map(hasPlan => ({ course: 'SA', examDate, hasPlan }))),
    'guided.start': guidedExamples.map(example => ({ example })),
    'guided.ask': [{ answered: false }, { answered: true, correct: true }, { answered: true, correct: false }, { answered: true }]
      .map(state => ({ sessionId: 's1', runId: 'r1', deckId: 'd1', cardId: 'c1', stem: 'What is tree height?', ...state })),
    'reader.page': readerPages(),
    'reader.map': [{ title: 'Macro', chapter: 'Ch 11', from: 1, to: 9, outline: '11 A' }, { title: 'Macro', chapter: 'Ch 11', outline: '11 A' }],
    'custom.start': [false, true].flatMap(hasCustom => [{ course: 'SA', document: 'doc-1', pages: 512 }, { course: 'SA' }, { document: 'doc-1', pages: 512 }, { document: 'doc-1' }, {}].map(input => ({ ...input, hasCustom }))),
    'self.start': [{ goal: 'backend jobs' }, {}],
    'method.edit': [{ course: 'SA', note: 'oral', method: { name: 'Lab', stages: [] } }, { course: 'SA' }, {}],
    'method.explain': [{ course: 'SA', stage: 'One' }, { course: 'SA' }, {}],
    'method.draftMaterial': [{ course: 'SA', stage: 'One', stageIndex: 2, methodName: 'Lab', note: 'n' }, { course: 'SA' }, {}],
    'method.missed': [{ course: 'SA', stage: 'One', missed: [{ cardId: 'c1', topic: 't', prompt: 'p' }], note: 'n' }, { course: 'SA' }, {}],
    'question.stubborn': [{ course: 'SA', deckId: 'd1', cardId: 'c1', topic: 't', prompt: 'p', note: 'n' }, {}],
    'course.focus': [false, true].flatMap(attached => [false, true].map(generateAfter => ({ course: 'SA', files: ['studyhub-work/focus-intake/b1/01-scope.png'], notes: 'n', existingTopics: ['x'], generateAfter, attached })))
      .concat({ notes: 'only words' }),
    'task.check': [{ deckId: 'd1', cardId: 'c1', runId: 'r1', deckTitle: 'DS', topic: 'Stock', prompt: 'p', rubric: 'atomic', filePath: 'D:/work/stock.lua', note: 'n' },
      { deckId: 'd1', cardId: 'c1', topic: 'Stock', prompt: 'p', rubric: 'atomic' }, { filePath: 'D:/work/stock.lua' }],
    'companion.ask': [{ course: 'SA', companionId: 'comp-1', title: 'CAS', slide: 2, slideTitle: 'Trace', quote: 'q', contextText: 'c', question: 'why' }, { title: 'CAS' },
      { mode: 'build', course: 'SA', topic: 'CAS', archetype: 'sandbox', mountMode: 'full-pack', sourceIds: ['s1'] }, { mode: 'build' }],
    'companion.rescue': [{ course: 'SA', deckId: 'd1', cardId: 'c1', cardIds: ['c1', 'c2'], hid: 'H1', topic: 't', prompt: 'p', yourAnswer: 'a', correctAnswer: 'b' }, {}],
    'question.basics': [{ deckTitle: 'D', documentTitle: 'Doc', chapterTitle: 'Ch 2', card: { id: 'c1', deckId: 'd1', topic: 't', prompt: 'p', options: [{ id: 'a', text: 'x' }] }, terms: ['a'], deeper: ['b'] }, {}],
    'coach.debrief': [{ course: 'SA', deckTitle: 'Memory' }, { course: 'SA' }, {}],
  };
}

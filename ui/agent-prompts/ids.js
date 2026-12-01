/* Static list of registered 「发给主会话」 hand-off ids so useHandOff() can validate ids
   synchronously without pulling the 26 prompt-builder modules into the initial workspace closure.
   tests/perf-first-load.test.mjs verifies HAND_OFF_IDS stays in exact 1:1 sync with HAND_OFFS. */

export const HAND_OFF_IDS = Object.freeze([
  'book.edit',
  'ingest.start',
  'topic.explain',
  'deck.ask',
  'topics.group',
  'import.file',
  'job.failed',
  'setup.failed',
  'skeleton.design',
  'skeleton.archify',
  'skeleton.extend',
  'review.weakTopics',
  'path.brief',
  'reader.page',
  'reader.map',
  'guide.start',
  'course.plan',
  'guided.start',
  'guided.ask',
  'course.focus',
  'custom.start',
  'self.start',
  'method.edit',
  'method.explain',
  'method.draftMaterial',
  'method.missed',
  'question.stubborn',
  'task.check',
  'companion.ask',
  'companion.rescue',
  'question.basics',
  'coach.debrief',
]);

const HAND_OFF_ID_SET = new Set(HAND_OFF_IDS);

/** Whether `id` names a registered hand-off. Synchronous, without loading prompt builders. */
export const isHandOff = (id) => HAND_OFF_ID_SET.has(id);

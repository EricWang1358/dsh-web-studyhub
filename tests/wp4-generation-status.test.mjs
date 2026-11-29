import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { build } from "esbuild";

// P15/P27/P28/P29: what a generation job card says, in plain words of the UI
// language, and what the generate form does after a job starts.
const compiled = await build({ stdin: { contents: `export * from './ui/generation-status.js'; export { setUiLanguage } from './ui/i18n.js';`,
  resolveDir: process.cwd() }, bundle: true, write: false, platform: "node", format: "cjs", external: ["react"], logLevel: "silent" });
const module = { exports: {} };
new Function("require", "module", "exports", compiled.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
const m = module.exports;
const han = /[㐀-鿿]/;
const latinWord = /[A-Za-z]{3,}/;
const CODES = ["queued", "planning", "blueprinting", "authoring", "reviewing", "repairing", "publishing", "cancelling", "cancelled", "done", "partial", "failed"];

function inLanguage(language, fn) {
  m.setUiLanguage(language);
  try { return fn(); } finally { m.setUiLanguage("zh"); }
}

test("every stage code has plain words in both languages", () => {
  for (const code of CODES) {
    const zh = inLanguage("zh", () => m.stageCodeLabel(code));
    const en = inLanguage("en", () => m.stageCodeLabel(code));
    assert.ok(zh && !latinWord.test(zh), `zh ${code}: ${zh}`);
    assert.ok(en && !han.test(en), `en ${code}: ${en}`);
  }
});

test("old job records without a stage code still read in the UI language", () => {
  const jobs = [
    { status: "running", stage: "Parallel generation · up to 3 batches", parts: 2, steps: [] },
    { status: "running", stage: "Writing source-grounded questions", steps: [] },
    { status: "cancelling", stage: "Stopping generation workers; keeping approved draft" },
    { status: "queued", stage: "Waiting for the previous generation" },
  ];
  for (const job of jobs) {
    const zh = inLanguage("zh", () => m.jobStageLabel(job, []));
    assert.doesNotMatch(zh, latinWord, zh);
    assert.match(zh, han);
  }
});

test("a running card names the step in progress, its batch and what is saved", () => {
  const job = { status: "running", stageCode: "authoring", parts: 2, savedCount: 3, requestedTotal: 10,
    steps: [
      { id: "1", stage: "Part 1/2 · Writing and self-checking questions", stageCode: "authoring", part: 1, status: "complete" },
      { id: "2", stage: "Part 1/2 · Reviewing ambiguity and source support", stageCode: "reviewing", part: 1, status: "running" },
    ] };
  const label = m.jobStageLabel(job, []);
  assert.match(label, /正在审阅/);
  assert.match(label, /第 1\/2 批/);
  assert.match(label, /已保存 3\/10 题/);
});

test("saved progress distinguishes a draft's total from the questions requested by its top-up", () => {
  const job = { status: "running", continued: true, draftId: "d", count: 21, savedCount: 4, requestedTotal: 25, stageCode: "planning" };
  const progress = m.jobSavedProgress(job, [{ id: "d", cards: [{}, {}, {}, {}] }]);
  assert.equal(progress.saved, 4);
  assert.equal(progress.total, 25, "the denominator is the whole draft target, never this run's 21 questions");
  assert.equal(progress.label, "草稿已保存");
  assert.equal(progress.note, "本次计划补 21 题");
  assert.equal(m.jobStageLabel(job, [], [], { includeSaved: false }), "正在提取知识点与原文");
  const passage = m.jobSavedProgress({ status: "complete", type: "supplement", origin: "selection", savedCount: 2, requestedTotal: 3,
    publication: { added: 2, total: 19 } });
  assert.equal(passage.saved, 2);
  assert.equal(passage.total, 3, "a passage's denominator is this addition, never the deck's 19 questions");
  assert.equal(passage.label, "本次已补入");
  assert.equal(passage.note, "题组现有 19 题");
  assert.equal(m.jobSavedProgress({ type: "draft-repair", savedCount: 1, requestedTotal: 3 }), null, "repairs do not count as newly saved questions");
});

test("a source quotation mismatch directs the learner to verify the selected pages", () => {
  const error = "Part 1: Assessment plan is not usable: Target 3: quote is not in source";
  const failure = m.describeFailure(error);
  assert.equal(failure.kind, "grounding");
  assert.match(failure.hint, /所选页.*原文/);
  assert.match(failure.hint, /重新选页/);
  assert.doesNotMatch(failure.hint, /通常就行|已自动重试/);
  assert.match(m.describeFailure(error, { hasDraft: true }).hint, /为没覆盖的部分补题/);
  assert.doesNotMatch(inLanguage("en", () => m.describeFailure(error).hint), han);
});

test("identical batch errors share one cause while their full original log is retained", () => {
  const cause = "Assessment plan is not usable: Target 3: quote is not in source";
  const raw = [1, 2, 3, 4].map(part => `Part ${part}: ${cause}`).join("; ");
  assert.deepEqual(m.repeatedJobFailure(raw), { count: 4, cause, raw });
  assert.equal(m.repeatedJobFailure(`Part 1: ${cause}; Part 2: timed out`), null, "different failures must stay separate");
  assert.equal(m.repeatedJobFailure(cause), null);
});

test("the copy after stopping depends on whether a draft was kept", () => {
  const drafts = [{ id: "d", title: "索引小测", cards: [{}, {}, {}] }];
  const withDraft = m.jobStageLabel({ status: "cancelled", stageCode: "cancelled", draftId: "d", savedCount: 3 }, drafts);
  assert.match(withDraft, /已停止/);
  assert.match(withDraft, /3 题保存在草稿/);
  const none = m.jobStageLabel({ status: "cancelled", stageCode: "cancelled" }, drafts);
  assert.match(none, /已停止/);
  assert.match(none, /还没有生成题目/);
  for (const label of [withDraft, none]) assert.doesNotMatch(label, /approved|retained|已验收/);
});

test("job cards name their deck", () => {
  const drafts = [{ id: "d", title: "草稿里的名字", cards: [] }];
  assert.equal(m.jobDeckName({ deckTitle: "索引小测" }, drafts), "索引小测");
  assert.equal(m.jobDeckName({ draftId: "d" }, drafts), "草稿里的名字");
  assert.equal(m.jobDeckName({ type: "supplement", targetTitle: "已有题组" }, drafts), "已有题组");
  assert.equal(m.jobDeckName({}, drafts), "新题组");
  assert.match(m.jobHeadline({ status: "running", deckTitle: "索引小测" }, drafts), /正在生成「索引小测」/);
  assert.match(m.jobHeadline({ status: "complete", deckTitle: "索引小测", savedCount: 4, requestedTotal: 4 }, drafts), /「索引小测」草稿已生成/);
  assert.match(m.jobHeadline({ status: "complete", deckTitle: "X", savedCount: 9, requestedTotal: 12 }, drafts), /「X」草稿待补齐$/);
  assert.match(inLanguage("en", () => m.jobHeadline({ status: "failed", deckTitle: "Indexes" }, drafts)), /Indexes/);
});

test("answer design failures name their stage and preserve the route to a saved draft", () => {
  const text = "Answer blueprint is not usable: Target target-1: needs a concrete answer";
  const result = m.describeFailure(text, { hasDraft: true });
  assert.equal(result.kind, "blueprint");
  assert.equal(result.action, "open-draft");
  assert.match(result.title, /答案与情景/);
  assert.doesNotMatch(inLanguage("en", () => m.describeFailure(text).title), han);
});

test("generation failures become plain language with a fix", () => {
  const credential = m.describeFailure('Study subagent error: llm-deepseek: no API key for provider route "deepseek/deepseek-chat"');
  assert.equal(credential.kind, "credential");
  assert.equal(credential.title, "还没有可用的模型密钥");
  assert.equal(credential.action, "settings");
  assert.equal(m.describeFailure("当前 DSH 宿主未注册模型提供方「x」（NO_ADAPTER）").kind, "credential");
  assert.equal(m.describeFailure("401 Unauthorized: invalid api key").kind, "rejected", "a key the service refuses is told apart from a missing one (#180)");
  assert.equal(m.describeFailure("Insufficient Balance (402)").kind, "quota");
  const busy = m.describeFailure("HTTP 429 Too Many Requests");
  assert.equal(busy.kind, "rate-limit");
  assert.equal(busy.action, "retry");
  const budget = m.describeFailure("Generation reached its 20-minute total budget; approved questions were retained", { hasDraft: true });
  assert.equal(budget.kind, "timeout");
  assert.equal(budget.action, "open-draft");
  assert.equal(m.describeFailure("The operation was aborted due to timeout").kind, "timeout");
  assert.equal(m.describeFailure("fetch failed: ECONNREFUSED").kind, "network");
  assert.equal(m.describeFailure("Quality gate failed: q1: unsupported").kind, "quality");
  assert.equal(m.describeFailure("出题资料在任务开始前已被删除，请重新选择资料").kind, "sources");
  const unknown = m.describeFailure("something odd");
  assert.equal(unknown.kind, "unknown");
  assert.equal(unknown.action, "retry");
  for (const failure of [credential, busy, budget, unknown]) assert.doesNotMatch(failure.title + failure.hint, /API key for|llm-|subagent/i);
  const english = inLanguage("en", () => m.describeFailure("no API key"));
  assert.doesNotMatch(english.title + english.hint, han);
});

test("a started generation says nothing the page already says, and resets the form", () => {
  const gen = { kind: "quiz", count: "4", title: "  索引小测 ", focus: "写多读少", language: "English", difficulty: "advanced", role: "后端", course: "数据库" };
  // The progress card the learner lands on already names the deck and says 正在生成 or 排队中: a toast that says it again is noise (#677).
  assert.equal(m.generationStartedNotice({ status: "running", parts: 1 }, gen, 2), null);
  assert.equal(m.generationStartedNotice({ status: "queued", queuedBehind: 1, parts: 1 }, gen, 2), null);
  assert.equal(m.generationStartedNotice({ status: "running" }, { ...gen, title: "" }, 2), null);
  // What the card does not say (how a plan of several rounds goes on) is the one thing left to say.
  const rounds = m.generationStartedNotice({ status: "running", plan: { rounds: 3, questions: 12 } }, gen, 2);
  assert.equal(rounds.tone, "success");
  assert.match(rounds.text, /^分 3 轮；这次先出第 1 轮（约 12 题）/);
  assert.doesNotMatch(rounds.text, /已开始生成|索引小测/);
  assert.deepEqual(m.freshGeneration(gen), { kind: "quiz", kinds: ["quiz"], count: 10, title: "", focus: "", language: "English",
    difficulty: "advanced", role: "后端", notation: "auto", learnerLevel: "", coverageLevel: "standard", customCount: "", tokenBudget: "", depth: "scenario", course: undefined });
  assert.deepEqual({ kind: m.GENERATION_DEFAULTS.kind, count: m.GENERATION_DEFAULTS.count }, { kind: "quiz", count: 10 });
});

test("saved generation defaults populate and reset forms without carrying worker overrides", () => {
  const saved = { kind: 'open', count: 7, language: 'auto', difficulty: 'application', focus: 'Explain the tradeoff', concurrency: 1, batchSize: 2 };
  const defaults = m.generationFormDefaults(saved, 'en');
  assert.deepEqual(defaults, { kind: 'open', kinds: ['open'], count: 7, language: 'English', difficulty: 'application', focus: 'Explain the tradeoff', role: '', notation: 'auto', learnerLevel: '', coverageLevel: 'standard', customCount: '', tokenBudget: '', depth: 'scenario' });
  const reset = m.freshGeneration({ ...defaults, title: 'One deck', course: 'Old course', role: 'Engineer', count: 2 }, saved, 'en');
  assert.deepEqual(reset, { ...defaults, role: 'Engineer', title: '', course: undefined });
  assert.equal(m.generationFormDefaults(saved, 'zh').language, '中文');
});

test("the saved 覆盖强度 fills the form, comes back after each deck, follows a settings update and never overrides a level the learner picked", () => {
  assert.equal(m.generationFormDefaults({}, 'zh').coverageLevel, 'standard');
  assert.equal(m.generationFormDefaults({ coverageLevel: 'lean' }, 'zh').coverageLevel, 'lean');
  assert.equal(m.generationFormDefaults({ coverageLevel: 'bogus' }, 'zh').coverageLevel, 'standard', 'a corrupt value is the table default');
  // after a deck the form starts again from the saved level (and a form that has no saved settings yet from the table default)
  assert.equal(m.freshGeneration({ coverageLevel: 'full' }, { coverageLevel: 'lean' }, 'zh').coverageLevel, 'lean');
  assert.equal(m.freshGeneration({ coverageLevel: 'full' }).coverageLevel, 'standard');
  // an inherited level follows the setting; a level picked on the form stays
  const before = m.generationFormDefaults({}, 'zh'), after = m.generationFormDefaults({ coverageLevel: 'lean' }, 'zh');
  assert.equal(m.syncGenerationDefaults({ ...before }, before, after).coverageLevel, 'lean');
  assert.equal(m.syncGenerationDefaults({ ...before, coverageLevel: 'full' }, before, after).coverageLevel, 'full');
});

test("the saved 出题深度 fills the form, comes back after each deck, follows a settings update and never overrides a depth the learner picked", () => {
  assert.equal(m.generationFormDefaults({}, 'zh').depth, 'scenario', 'the default before presets');
  assert.equal(m.generationFormDefaults({ strategy: 'one-pass', writeStyle: 'quick' }, 'zh').depth, 'quick');
  assert.equal(m.generationFormDefaults({ strategy: 'staged' }, 'zh').depth, 'blueprint');
  assert.equal(m.generationFormDefaults({ applySuggestions: true }, 'zh').depth, 'blueprint', 'a library of the S8 migration reads as 逐题精出');
  assert.equal(m.generationFormDefaults({ writeStyle: 'bogus' }, 'zh').depth, 'scenario', 'a corrupt style is the default');
  // a depth picked on the form is for that run only: the next deck starts again from the saved one
  assert.equal(m.freshGeneration({ depth: 'blueprint' }, { strategy: 'one-pass', writeStyle: 'quick' }, 'zh').depth, 'quick');
  assert.equal(m.freshGeneration({ depth: 'blueprint' }).depth, 'scenario');
  const before = m.generationFormDefaults({}, 'zh'), after = m.generationFormDefaults({ strategy: 'staged' }, 'zh');
  assert.equal(m.syncGenerationDefaults({ ...before }, before, after).depth, 'blueprint');
  assert.equal(m.syncGenerationDefaults({ ...before, depth: 'quick' }, before, after).depth, 'quick');
});

test('#1496: a one-run learner level resets and inherited levels sync in both directions', () => {
  const ordinary = m.generationFormDefaults({}, 'zh');
  const beginner = m.generationFormDefaults({ learnerLevel: 'zero' }, 'zh');
  assert.equal(ordinary.learnerLevel, '');
  assert.equal(beginner.learnerLevel, 'zero');
  assert.equal(m.generationFormDefaults({ learnerLevel: 'invalid' }, 'zh').learnerLevel, '');
  assert.equal(m.freshGeneration(beginner).learnerLevel, '');
  assert.equal(m.freshGeneration(beginner, {}).learnerLevel, '');
  assert.equal(m.freshGeneration({ ...beginner, learnerLevel: 'sprint' }, { learnerLevel: 'zero' }).learnerLevel, 'zero');
  assert.equal(m.syncGenerationDefaults({ ...ordinary }, ordinary, beginner).learnerLevel, 'zero');
  assert.equal(m.syncGenerationDefaults({ ...beginner }, beginner, ordinary).learnerLevel, '');
  assert.equal(m.syncGenerationDefaults({ ...ordinary, learnerLevel: 'sprint' }, ordinary, beginner).learnerLevel, 'sprint');
});

test("settings snapshots update inherited choices while preserving the typed generation form", () => {
  const before = m.generationFormDefaults({}, 'zh');
  const current = { ...before, count: '4', focus: 'My input', title: 'My title', course: 'CS' };
  const after = m.generationFormDefaults({ kind: 'cloze', count: 8, language: 'English', focus: 'New saved focus' });
  assert.deepEqual(after.kinds, ['cloze'], 'an old library (kind only) gives the form its list');
  const combo = m.generationFormDefaults({ kinds: ['quiz', 'open'], count: 8 });
  assert.deepEqual(m.syncGenerationDefaults({ ...before, count: '4' }, before, combo).kinds, ['quiz', 'open'], 'an inherited list follows a settings update (lists are compared by content)');
  assert.deepEqual(m.syncGenerationDefaults({ ...before, kinds: ['multi'], kind: 'multi' }, before, combo).kinds, ['multi'], 'a list the learner ticked stays put');
  assert.equal(m.syncGenerationDefaults(current, before, before), current, 'unchanged defaults retain the form reference');
  assert.deepEqual(m.syncGenerationDefaults(current, before, after), {
    ...after, count: '4', focus: 'My input', title: 'My title', course: 'CS',
  });
  assert.equal(m.legacyStageText('Parallel generation · up to 6 batches'), '并行生成 · 最多 6 批同时进行');
});

test("materials are counted per document, not per PDF page", () => {
  assert.equal(m.documentCount([{ id: "a", document: { id: "pdf", page: 1 } }, { id: "b", document: { id: "pdf", page: 2 } }, { id: "c" }]), 2);
  assert.equal(m.documentCount([]), 0);
});

test("generation material counts match the picker for refreshed PDFs and split text materials", () => {
  const hash = "a".repeat(64);
  const sources = [
    { id: "a1", document: { id: hash, materialId: `document-${hash}-pdf`, page: 1 } },
    { id: "a2", document: { id: hash, materialId: `document-${hash}-pdf`, page: 2 } },
    { id: "b1", document: { id: hash, materialId: "document-independent-pdf", page: 1 } },
    { id: "word1", document: { materialId: "document-word", format: "docx" } },
    { id: "word2", document: { materialId: "document-word", format: "docx" } },
  ];
  assert.equal(m.documentCount(sources.slice(0, 3)), 2, "two logical PDFs can share the same bytes");
  assert.equal(m.documentCount(sources.slice(3)), 1, "one Word material can have multiple source parts");
  assert.equal(m.documentCount(sources), 3);
});

test("model readiness follows the host contract and the legacy flag", () => {
  assert.deepEqual(m.modelReadiness({ model: { ready: false, reason: "no-credential", label: "DeepSeek" }, modelReady: true }),
    { ready: false, reason: "no-credential", label: "DeepSeek" });
  assert.equal(m.modelReadiness({ modelReady: true }).ready, true);
  assert.equal(m.modelReadiness({ modelReady: false }).ready, false);
  assert.equal(m.modelReadiness({}).ready, false);
});

test("a finished run whose draft has been published says so; a draft still waiting, or a run that cannot know, keeps the old words", () => {
  const job = { id: "j", status: "complete", stageCode: "done", draftId: "dr", deckTitle: "索引小测", savedCount: 4, requestedTotal: 4, steps: [] };
  const waiting = [{ id: "dr", title: "索引小测", cards: [{ id: "a" }] }], published = { decks: [{ id: "dr" }] };
  assert.equal(inLanguage("zh", () => m.jobHeadline(job, waiting, published)), "「索引小测」草稿已生成", "the draft is still waiting");
  assert.equal(inLanguage("zh", () => m.jobStageLabel(job, waiting, [], published)), "草稿已生成，检查后即可发布");
  assert.equal(inLanguage("zh", () => m.jobHeadline(job, [], published)), "「索引小测」已发布", "the deck has the draft's id");
  assert.equal(inLanguage("zh", () => m.jobStageLabel(job, [], [], published)), "题组已发布，可以在学习库里练习");
  assert.equal(inLanguage("zh", () => m.jobStageLabel(job, [], [])), "草稿已生成，检查后即可发布", "a caller that does not know the decks claims nothing");
  // A draft published as the next part of a deck has no deck of its own id: the deck it went into says it is published; with neither deck present the card stops claiming 检查后即可发布.
  const merged = { ...job, mergeTargetId: "target" }, intoTarget = { decks: [{ id: "target" }] };
  assert.equal(inLanguage("zh", () => m.jobHeadline(merged, [], intoTarget)), "「索引小测」已发布", "merged into the deck it was meant for");
  assert.equal(inLanguage("zh", () => m.jobStageLabel(merged, [], [], intoTarget)), "题组已发布，可以在学习库里练习");
  assert.equal(inLanguage("zh", () => m.jobStageLabel(merged, waiting, [], intoTarget)), "草稿已生成，检查后即可发布", "still waiting: the target deck existing proves nothing");
  assert.equal(inLanguage("zh", () => m.jobStageLabel(job, [], [], { decks: [{ id: "other" }] })), "草稿已不在待发布里", "gone and not published: no promise to publish it");
  assert.equal(inLanguage("en", () => m.jobStageLabel(job, [], [], { decks: [] })), "The draft is no longer waiting to be published");
  assert.equal(inLanguage("zh", () => m.jobHeadline({ ...job, status: "failed", stageCode: "failed" }, [], published)), "「索引小测」没有生成完成", "only a finished run");
  for (const label of [inLanguage("en", () => m.jobHeadline({ ...job, deckTitle: "Indexes" }, [], published)), inLanguage("en", () => m.jobStageLabel(job, [], [], published))]) assert.doesNotMatch(label, han);
  assert.equal(inLanguage("en", () => m.jobHeadline({ ...job, deckTitle: "Indexes" }, [], published)), '"Indexes" is published');
});

// #761: a run the learner's own token ceiling ended is told apart from one the clock ended (it is not "用时到了上限", and its fix is the 花费 field, not 调整时限).
test("a run stopped by its token budget is described as that, in both languages, and is not a time limit", () => {
  const TEXT = "Generation reached its 3000-token budget; approved questions were retained";
  const kept = m.describeFailure(TEXT, { hasDraft: true }), fresh = m.describeFailure(TEXT);
  assert.equal(kept.kind, "token-budget");
  assert.equal(kept.action, "open-draft");
  assert.equal(fresh.action, "retry");
  assert.match(kept.title, /token 上限/);
  assert.match(kept.hint, /花费/);
  assert.equal(m.hitTimeLimit(TEXT), false, "the time-limit strip and the 调整时限 button are not for a token ceiling");
  assert.equal(m.hitTimeLimit("Generation reached its 20-minute total budget; approved questions were retained"), true, "the clock's own words are unchanged");
  assert.equal(m.legacyStageText(TEXT), "已达到 3000 token 的预算上限；已验收题目已保留");
  const english = inLanguage("en", () => ({ ...m.describeFailure(TEXT, { hasDraft: true }), stage: m.legacyStageText(TEXT) }));
  assert.doesNotMatch(english.title + english.hint, han);
  assert.match(english.title, /token budget/i);
});

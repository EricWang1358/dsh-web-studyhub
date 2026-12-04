/* Deterministic stand-in for the study model: preview (STUDY_FAKE_MODEL=1),
   QA journeys and tests. It answers each prompt family of the plugin with
   output that passes the same validation as a real model's, built from the
   request so the real pipelines (generation, review, assist, oral mock,
   translation, workflow teaching, coach) run end to end. No network.

   Add a prompt family by adding one entry to HANDLERS: { name, match, reply }. */
import { norm } from "../lib/domain.js";
import { parseJson } from "../lib/generation.js";
import { stageSystem } from "../lib/prompt-order.js";
import { reportUsage } from "../lib/usage-scope.js";
import { dshSystemTokens, dshUserTokens } from "../lib/token-estimate.js";
import { recapLeaks } from "../lib/daily-recap.js";
import { WRITE_SYSTEM, REWRITE_SYSTEM, REVIEW_SYSTEM } from "../lib/one-pass/prompts.js";
import { SAME_FACT_SYSTEM } from "../lib/one-pass/merge.js";

/** The route a preview reports for this model. */
export const FAKE_MODEL_ROUTE = Object.freeze({ provider: "preview", model: "fake-model" });

const wait = (ms, signal) => new Promise((resolve, reject) => {
  if (!ms) return resolve();
  signal?.throwIfAborted();
  const timer = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve(); }, ms);
  const stop = () => { clearTimeout(timer); reject(signal.reason); };
  signal?.addEventListener("abort", stop, { once: true });
});
/** JSON of the whole prompt, or the first JSON value inside it (prompts with appended notes). */
function data(text) {
  try { return JSON.parse(text); } catch { /* fall through */ }
  try { const value = parseJson(text); return value && typeof value === "object" ? value : {}; } catch { return {}; }
}
const after = (text, marker) => {
  const at = text.indexOf(marker);
  return at < 0 ? {} : data(text.slice(at + marker.length));
};
const clip = (value, n) => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > n ? text.slice(0, n) + "…" : text;
};
const CJK = /[㐀-鿿]/;
const englishSession = (system) => /Application language preference: English/.test(system);
const englishContent = (language, sample) => /english|^en\b/i.test(String(language || "")) ||
  (!language && !CJK.test(String(sample || "")));

/* ---------- source evidence ---------- */

function sentences(text) {
  return String(text ?? "").split(/(?<=[。！？.!?\n])/).map((s) => s.trim()).filter((s) => s.length >= 16 && s.length <= 160);
}
/** A verbatim passage of at least 12 characters; `index` rotates through the sentences. */
function quoteFor(source, index, focusTopics) {
  const list = sentences(source?.text);
  if (list.length) {
    if (Array.isArray(focusTopics) && focusTopics.length) {
      const lowered = focusTopics.map((item) => String(item || "").trim().toLowerCase()).filter(Boolean);
      const focused = [...new Set(lowered.flatMap((term) => list.filter((sentence) => sentence.toLowerCase().includes(term))))];
      const rest = list.filter((sentence) => !focused.includes(sentence));
      const ordered = [...focused, ...rest];
      return ordered[index % ordered.length].slice(0, 90);
    }
    return list[index % list.length].slice(0, 90);
  }
  const text = String(source?.text ?? "").trim();
  const start = Math.max(0, Math.min((index * 97) % Math.max(1, text.length - 60), text.length - 60));
  return text.slice(start, start + 60);
}
// Questions asked in English from a Chinese material keep to English, as the content-language rule asks (#1002): a Chinese title is not an English topic.
const topicOf = (source, english) => {
  const title = clip(String(source?.title || "").replace(/\.(md|pdf|txt)$/i, ""), 40);
  return title && !(english && CJK.test(title)) ? title : english ? "Key idea" : "要点";
};

/* ---------- generation: evidence, concrete answers, author, review ---------- */

/** An assigned plan (lib/assigned-plan.js): each assignment's quota of passages taken from its own piece, skipping the passages already planned for it. */
function planAssigned(request, nextNumber) {
  const covered = new Set((request.existing || []).map(norm)), targets = [];
  for (const item of request.assignments) {
    const piece = (request.sources || []).find((source) => source.section === item.id);
    if (!piece) continue;
    const used = (item.alreadyPlanned || []).map((text) => text.replace(/…$/, ""));
    for (let at = 0, made = 0; made < Number(item.quota) && at < 12; at++) {
      const n = nextNumber(), quote = quoteFor(piece, n - 1, request.focusTopics);
      if (used.some((text) => quote.startsWith(text))) continue;
      const objective = englishContent(request.language, quote)
        ? `Target #${n}: explain what “${clip(quote, 40)}” establishes and tell it apart from a near miss`
        : `目标 #${n}：说清「${clip(quote, 24)}」成立的机制，并与相近说法区分`;
      if (covered.has(norm(objective))) continue;
      covered.add(norm(objective));
      used.push(quote);
      made += 1;
      targets.push({ section: item.id, objective, knowledge: quote, answerBoundary: "Only the selected evidence", comparisonAxis: "Role and conditions of the idea",
        misconception: "Confusing the idea with a neighbouring one", contextNeeded: "The named idea and its conditions",
        answerability: { mode: "recall", requiredContextAvailable: true, answerOnlyInSourceList: false, criteriaWouldRevealAnswer: false }, citations: [{ sourceId: piece.id, quote }] });
    }
  }
  return { targets };
}

function planTargets(request, nextNumber) {
  if (Array.isArray(request.assignments) && request.assignments.length) return planAssigned(request, nextNumber);
  const rawSources = Array.isArray(request.sources) && request.sources.length ? request.sources : [];
  const sources = Array.isArray(request.focusTopics) && request.focusTopics.length
    ? [...rawSources].sort((a, b) => {
        const terms = request.focusTopics.map((item) => String(item || "").trim().toLowerCase()).filter(Boolean);
        const hit = (item) => terms.some((term) => `${item?.title || ""}\n${item?.text || ""}`.toLowerCase().includes(term)) ? 0 : 1;
        return hit(a) - hit(b);
      })
    : rawSources;
  const covered = new Set((request.existing || []).map(norm));
  return {
    targets: Array.from({ length: Number(request.count) || 0 }, (_, index) => {
      const source = sources[index % sources.length];
      let n, quote, objective;
      // Skip any target an earlier generation (or an earlier preview run) already used.
      do {
        n = nextNumber();
        quote = quoteFor(source, n - 1, request.focusTopics);
        objective = englishContent(request.language, quote)
          ? `Target #${n}: explain what “${clip(quote, 40)}” establishes and tell it apart from a near miss`
          : `目标 #${n}：说清「${clip(quote, 24)}」成立的机制，并与相近说法区分`;
      } while (covered.has(norm(objective)));
      covered.add(norm(objective));
      return {
        objective, knowledge: quote, answerBoundary: "Only the selected evidence", comparisonAxis: "Role and conditions of the idea",
        misconception: "Confusing the idea with a neighbouring one", contextNeeded: "The named idea and its conditions",
        answerability: { mode: "recall", requiredContextAvailable: true, answerOnlyInSourceList: false, criteriaWouldRevealAnswer: false },
        citations: [{ sourceId: source.id, quote }],
      };
    }),
  };
}

const COPY = {
  zh: {
    hint: "先想清楚这句话要解决什么问题，再排除只描述表面现象的说法。",
    misconception: "把相邻概念的职责混为一谈，只记名称不记成立条件。",
    explanation: (topic, quote) => `结论先行：这句话说明了「${topic}」中的一个机制——「${clip(quote, 48)}」。判断时先问“它解决什么问题”，再问“在什么条件下成立”；只记住名称而不理解条件是常见误区。可复用的规则：先找条件，再推结论。（预览用的模拟模型输出）`,
    quiz: (n, topic, quote) => `（第 ${n} 题）关于「${topic}」，哪一项最准确地概括了这句话：「${clip(quote, 36)}」？`,
    multi: (n, topic, quote) => `（第 ${n} 题，多选）关于「${topic}」，哪些说法符合这句话：「${clip(quote, 36)}」？`,
    options: ["它概括了这条要点的作用和成立条件", "它点出了这条要点要解决的问题", "它描述的是另一个相邻概念的职责", "它与这门课讨论的内容没有关系"],
    wrongSecond: "它只是给这条要点换了一个名字",
    right: "正确：这句话直接说明了这一点。", wrong: "错误：这是常见的混淆，与原句的意思不符。",
    flashcard: (n, topic, quote) => `（第 ${n} 题）用自己的话解释：「${clip(quote, 30)}」说明了「${topic}」的什么机制？`,
    open: (n, topic, quote) => `（第 ${n} 题）结合一个例子，说明「${clip(quote, 30)}」在「${topic}」中为什么重要。`,
    openAnswer: (quote) => `参考答案：${quote}`,
    rubric: "说出作用 1 分；说出成立条件 1 分；举出恰当例子 1 分。",
    task: (n, topic, quote) => `（第 ${n} 题 · 动手任务）围绕「${topic}」，针对「${clip(quote, 30)}」完成一份独立可检验的方案、推导或实现，并逐条满足验收标准。`,
    taskAnswer: (quote) => `参考实现：先明确前提与边界条件，再按「${quote}」完成关键步骤，最后核对边界与异常情形。`,
    taskRubric: "1. 前提与边界（1 分）：明确写出成立条件与输入/适用范围。\n2. 核心步骤完整（1 分）：关键推导、结构或实现步骤自洽且不跳步。\n3. 边界与反例保护（1 分）：覆盖不满足条件或极端情形的处理。",
    taskCriteria: [
      { id: "c1", label: "前提与边界", marks: 1, descriptor: "明确写出成立条件与输入/适用范围。", keyPoints: ["写出关键前提条件"] },
      { id: "c2", label: "核心步骤完整", marks: 1, descriptor: "关键推导、结构或实现步骤自洽且不跳步。", keyPoints: ["步骤衔接清楚"] },
      { id: "c3", label: "边界与反例保护", marks: 1, descriptor: "覆盖不满足条件或极端情形的处理。", keyPoints: ["处理极端或异常边界"] },
    ],
    trueStatement: (n, topic, quote) => `（第 ${n} 题）在「${topic}」中，「${clip(quote, 36)}」说明的是这条要点本身的作用和成立条件。`,
    falseStatement: (n, topic, quote) => `（第 ${n} 题）在「${topic}」中，「${clip(quote, 36)}」说明的其实是另一个相邻概念的职责。`,
    trueWhy: "原句直接说明了这一点，所以说法成立。", falseWhy: "原句讲的是这条要点本身，不是相邻概念；正确说法是：它说明了这条要点的作用和成立条件。",
    verdicts: ["对", "错"], verdictAnswer: (truth) => (truth ? "对。" : "错。正确说法：这句话说明了这条要点本身的作用和成立条件。"),
    title: (topic) => `${topic} · 预览题组`,
  },
  en: {
    hint: "First ask what problem the statement solves, then rule out answers that only describe the surface.",
    misconception: "Mixing the idea up with a neighbouring one, remembering the name but not its conditions.",
    explanation: (topic, quote) => `Conclusion first: the statement explains a mechanism of ${topic} — “${clip(quote, 60)}”. Ask what problem it solves, then under which conditions it holds; remembering only the name is the usual mistake. Reusable rule: find the conditions, then derive the result. (Preview fake model output.)`,
    quiz: (n, topic, quote) => `(Q${n}) About ${topic}, which option best summarizes this statement: “${clip(quote, 60)}”?`,
    multi: (n, topic, quote) => `(Q${n}, select all) About ${topic}, which options agree with this statement: “${clip(quote, 60)}”?`,
    options: ["It states the role of the idea and when it holds", "It names the problem the idea is meant to solve", "It describes the job of a neighbouring concept", "It is unrelated to what this course discusses"],
    wrongSecond: "It merely gives the idea another name",
    right: "Correct: the statement says exactly this.", wrong: "Incorrect: a common confusion that does not match the statement.",
    flashcard: (n, topic, quote) => `(Q${n}) In your own words, which mechanism of ${topic} does “${clip(quote, 50)}” describe?`,
    open: (n, topic, quote) => `(Q${n}) Using an example, explain why “${clip(quote, 50)}” matters for ${topic}.`,
    openAnswer: (quote) => `Reference answer: “${quote}”`,
    rubric: "1 point for the role; 1 point for the condition; 1 point for a fitting example.",
    task: (n, topic, quote) => `(Q${n} · Hands-on task) For ${topic}, produce a complete deliverable (implementation, derivation, design or outline) grounded in “${clip(quote, 50)}” that satisfies each acceptance criterion.`,
    taskAnswer: (quote) => `Reference solution: state the preconditions and boundaries first, execute the core steps grounded in “${quote}”, and guard edge cases.`,
    taskRubric: "1. Preconditions and scope (1 mark): Explicitly states when the rule applies and its input/scope bounds.\n2. Core steps (1 mark): Carries out the key derivation, structure or implementation coherently without skipping steps.\n3. Edge-case handling (1 mark): Handles boundary or invalid conditions safely.",
    taskCriteria: [
      { id: "c1", label: "Preconditions and scope", marks: 1, descriptor: "Explicitly states when the rule applies and its input/scope bounds.", keyPoints: ["States preconditions"] },
      { id: "c2", label: "Core steps", marks: 1, descriptor: "Carries out the key derivation, structure or implementation coherently without skipping steps.", keyPoints: ["Complete core steps"] },
      { id: "c3", label: "Edge-case handling", marks: 1, descriptor: "Handles boundary or invalid conditions safely.", keyPoints: ["Guards edge cases"] },
    ],
    trueStatement: (n, topic, quote) => `(Q${n}) In ${topic}, “${clip(quote, 60)}” states the role of the idea itself and when it holds.`,
    falseStatement: (n, topic, quote) => `(Q${n}) In ${topic}, “${clip(quote, 60)}” actually describes the job of a neighbouring concept.`,
    trueWhy: "The statement says exactly this, so it is true.",
    falseWhy: "The statement is about the idea itself, not a neighbouring concept; the true statement: it gives the idea's role and when it holds.",
    verdicts: ["True", "False"], verdictAnswer: (truth) => (truth ? "True." : "False. The true statement: it gives the idea's role and when it holds."),
    title: (topic) => `${topic} · preview deck`,
  },
};

/** A blank inside the quote: three CJK characters, or a whole English word. */
function clozeBlank(quote, n, english, avoid) {
  const candidates = [];
  if (english) {
    const words = [...quote.matchAll(/\b[A-Za-z]{5,}\b/g)].slice(0, -1);
    for (const match of words)
      if (!avoid.some((text) => text.toLowerCase().includes(match[0].toLowerCase()))) candidates.push({ at: match.index, value: match[0] });
  } else {
    for (let at = 2; at + 3 <= quote.length - 2; at++) {
      const value = quote.slice(at, at + 3);
      if (/^[㐀-鿿]{3}$/.test(value)) candidates.push({ at, value });
    }
  }
  if (!candidates.length) return null;
  return candidates[n % candidates.length];
}

function authorDeck(request) {
  const targets = request.assessmentPlan?.targets || [];
  const kind = request.kind || "quiz";
  const sources = request.sources || [];
  const cards = Array.from({ length: Number(request.count) || 0 }, (_, index) => {
    const target = targets[index] || targets[index % Math.max(1, targets.length)];
    const citation = target?.citations?.[0] || { sourceId: sources[0]?.id, quote: quoteFor(sources[0], index) };
    const quote = citation.quote;
    const n = Number((String(target?.objective || "").match(/#(\d+)/) || [])[1]) || index + 1;
    const english = englishContent(request.language, quote);
    const copy = COPY[english ? "en" : "zh"];
    const topic = topicOf(sources.find((source) => source.id === citation.sourceId), english);
    const common = { id: `q${index + 1}`, targetId: target?.targetId, kind, topic, objective: target?.objective || `#${n}`, hint: copy.hint,
      explanation: copy.explanation(topic, quote), misconception: copy.misconception, citations: [{ sourceId: citation.sourceId, quote }] };
    if (kind === "flashcard") return { ...common, prompt: copy.flashcard(n, topic, quote), answer: english && CJK.test(quote) ? `It states: “${quote}”` : quote };
    if (kind === "open") return { ...common, prompt: copy.open(n, topic, quote), answer: copy.openAnswer(quote), rubric: copy.rubric };
    if (kind === "task") return { ...common, prompt: copy.task(n, topic, quote), answer: copy.taskAnswer(quote), marks: 3, rubric: copy.taskRubric, rubricCriteria: copy.taskCriteria };
    if (kind === "cloze") {
      const blank = clozeBlank(quote, n, english, [copy.hint, topic]);
      if (blank) {
        const text = quote.slice(0, blank.at) + "{{b1}}" + quote.slice(blank.at + blank.value.length);
        return { ...common, prompt: text, answer: blank.value, cloze: { text, answers: [{ id: "b1", value: blank.value, accept: [] }] } };
      }
    }
    // 判断题: true and false statements take turns, so a batch is balanced.
    if (kind === "truefalse") {
      const truth = n % 2 === 1;
      return { ...common, prompt: (truth ? copy.trueStatement : copy.falseStatement)(n, topic, quote), answer: copy.verdictAnswer(truth),
        explanation: `${copy.explanation(topic, quote)} ${truth ? copy.trueWhy : copy.falseWhy}`,
        options: [{ id: "true", text: copy.verdicts[0], correct: truth, explanation: truth ? copy.trueWhy : copy.falseWhy },
          { id: "false", text: copy.verdicts[1], correct: !truth, explanation: truth ? copy.wrong : copy.falseWhy }] };
    }
    // quiz and multi: four options, the correct ones rotated so the answer is not always A.
    const multi = kind === "multi";
    const texts = [copy.options[0], multi ? copy.options[1] : copy.wrongSecond, copy.options[2], copy.options[3]];
    const shift = n % texts.length;
    const options = texts.map((text, at) => ({ text, correct: at === 0 || (multi && at === 1) }))
      .map((_, at, list) => list[(at + shift) % list.length])
      .map((option, at) => ({ id: "abcd"[at], ...option, explanation: option.correct ? copy.right : copy.wrong }));
    const correct = options.filter((option) => option.correct);
    return { ...common, kind: kind === "cloze" ? "quiz" : kind, prompt: (multi ? copy.multi : copy.quiz)(n, topic, quote),
      answer: correct.map((option) => option.text).join(english ? "; " : "；"), options };
  });
  const first = sources[0];
  const english = englishContent(request.language, first?.text);
  return { deck: { title: COPY[english ? "en" : "zh"].title(topicOf(first, english)), cards }, changes: [], checks: [] };
}

function editorReview(candidate) {
  return { issues: [], summary: "Preview fixture review", checks: (candidate?.cards || []).map((card) => ({
    cardId: card.id, selfContained: "pass", answerLeak: "pass",
    optionQuality: ["quiz", "multi", "truefalse"].includes(card.kind) ? "pass" : "na",
    learningValue: "pass", sourceSupport: "pass", explanationQuality: "pass",
    explanation: "Preview fixture accepted this card; no real model judgment was made.",
  })) };
}

/* ---------- generation in one pass (lib/one-pass/): write, rewrite, review ---------- */

/** The cards of a one-pass write call: for every section its quota of cards, each on a different passage of that section's own text, the first option correct (the program shuffles). */
function writeOnePass(request, nextNumber) {
  const covered = new Set((request.existing || []).map(norm)), cards = [];
  for (const { section, quota } of request.sections || []) {
    const piece = (request.sources || []).find((source) => source.section === section);
    if (!piece) continue;
    const used = new Set();
    for (let at = 0, made = 0; made < Number(quota) && at < 12; at++) {
      const n = nextNumber(), quote = quoteFor(piece, n - 1, request.focusTopics), english = englishContent(request.language, quote);
      const objective = english ? `Target #${n}: explain what “${clip(quote, 40)}” establishes and tell it apart from a near miss` : `目标 #${n}：说清「${clip(quote, 24)}」成立的机制，并与相近说法区分`;
      if (used.has(quote) || covered.has(norm(objective))) continue;
      used.add(quote); covered.add(norm(objective)); made += 1;
      const copy = COPY[english ? "en" : "zh"], topic = topicOf(piece, english);
      const texts = [copy.options[0], copy.wrongSecond, copy.options[2], copy.options[3]];
      cards.push({ section, topic, objective, quote, prompt: copy.quiz(n, topic, quote), hint: copy.hint,
        options: texts.map((text, index) => ({ text, correct: index === 0, explanation: index === 0 ? copy.right : copy.wrong })),
        explanation: copy.explanation(topic, quote), misconception: copy.misconception });
    }
  }
  return { cards };
}

function answerBlueprint(request) {
  const cards = authorDeck(request).deck.cards;
  return { items: cards.map(card => ({ targetId: card.targetId, answer: card.answer, reasoning: card.explanation,
    scenario: { kind: 'none', facts: [], decisiveConditions: [] }, comparisonAxis: 'The specific role and condition of the quoted statement',
    ...(card.options ? { options: card.options } : {}), ...(card.rubric ? { rubric: card.rubric } : {}),
    ...(card.rubricCriteria ? { rubricCriteria: card.rubricCriteria, marks: card.marks } : {}),
    ...(card.kind === "truefalse" ? { statement: card.prompt } : {}),
    ...(card.cloze ? { cloze: card.cloze } : {}) })) };
}

/* ---------- case-study papers (WP12): author, review, criteria, grading ---------- */

/** The JSON data of a prompt that carries it after a "DATA:" marker, or the whole prompt. */
const payload = (prompt) => prompt.includes("DATA:\n") ? after(prompt, "DATA:\n") : data(prompt);
const CASE_COPY = {
  en: {
    paragraphs: (concepts) => [
      "Harbourline Freight is a mid-sized shipping and warehousing company based in a busy river port. It moves containers for about four hundred importers and runs three bonded warehouses next to the quay. The board has engaged your consultancy to plan a new digital platform, because the current systems can no longer keep pace with the business and the company wants to offer its services to partners online. Your recommendations will be presented to the board and to the head of operations next month, so they must be concrete, justified and realistic for the team described below.",
      "The board listed three motivations. First, it wants an open platform so that freight forwarders, customs brokers and trucking partners can book and track shipments through published interfaces instead of email and phone calls. Second, it wants to stop buying hardware for its small server room and pay only for what it uses. Third, it wants importers to follow their containers on their phones, from the vessel to the warehouse door, without calling the office.",
      "The core system is a fifteen-year-old Java application deployed on two physical servers in the company's own server room. All modules, from bookings and customs paperwork to warehouse slots, invoicing and customer notifications, share a single relational database, and releases happen twice a year after a weekend of manual testing. Nightly batch jobs export bookings to the accounting package, and when a job fails the finance team discovers the gap only at month end. The original developers have left, and the remaining two engineers are reluctant to change code they did not write.",
      "Last winter the customer portal recorded thousands of failed logins from unfamiliar networks within a single weekend, and two container release notes were altered shortly before the containers left the terminal. The incident was found by chance when a customs officer queried a mismatch, and nobody can say today who changed the documents or when. The insurer has asked for a clear account of how such changes will be traced in future.",
      "In the envisioned platform, external partners reach the business through an interface layer. Behind it sit the core processes: booking a slot, tracking a container, preparing customs documents, allocating warehouse space and billing the customer. Shared services handle identity, documents and notifications, and connectors link the platform to the port authority, the customs system and the accounting package.",
      "Data is scattered. Booking records, customs scans, temperature readings from refrigerated containers and photographs of damaged goods end up either in the same database or in shared folders, and the weekly report for the port authority is assembled by hand from spreadsheets. Several customers have asked for a monthly history of their shipments, which today takes an analyst most of a day to prepare, and the finance director would like to know which routes actually make money. Nobody is sure how long old records must be kept, and some of them contain the personal details of drivers.",
      "Traffic is uneven. During the harvest export season the number of bookings triples for six weeks, and the customer portal slowed to a crawl last October. Drivers and yard staff use rugged handheld scanners that frequently lose their mobile signal between the container stacks, so scans are often uploaded in bursts when the devices reconnect.",
      "The in-house team of eight knows the shipping domain very well, but only one person has worked with cloud services before, and nobody is on call at night. The head of operations insists that the new platform must not stop the quay during the busy season, and the finance director wants the first visible results within six months rather than a single launch at the end.",
      `The architecture board expects the team to apply what it learned about ${concepts.join(" and ")}, and it will compare at least two options for each decision before committing money to it.`,
    ],
    cues: [
      { paragraph: 4, quote: "Last winter the customer portal recorded thousands of failed logins from unfamiliar networks within a single weekend, and two container release notes were altered shortly before the containers left the terminal.",
        implies: "The failed logins and altered release notes call for audit trails, monitoring and event analytics on document changes" },
      { paragraph: 7, quote: "During the harvest export season the number of bookings triples for six weeks, and the customer portal slowed to a crawl last October.",
        implies: "Seasonal peaks and bursty uploads call for elastic scaling and asynchronous, event-driven intake" },
    ],
    title: "Harbourline Freight case",
    scenarioTitle: "Harbourline Freight · new digital platform",
    prompt: (n, concept) => `Question ${n}: Applying ${concept}, what would you recommend for Harbourline's new platform? Justify your choices with evidence from the case, state your assumptions, and explain why you rejected the main alternative.`,
    criteria: (concept, cues, guidance) => [
      { label: `Recommendation using ${concept}`, descriptor: `Applies ${concept} precisely and makes a clear recommendation for this organisation.`,
        keyPoints: [`Names ${concept} precisely and applies it to Harbourline`, "Explains why not the main alternative"] },
      { label: "Case linkage", descriptor: `Ties every choice to a fact of the case.${guidance.length ? ` Examiner guidance: ${guidance.join(" ")}` : ""}`,
        keyPoints: cues.map((cue) => cue.implies) },
      { label: "Assumptions and trade-offs", descriptor: "States assumptions where the case is silent and weighs the trade-offs of the choice.",
        keyPoints: ["States an assumption where the case is silent"] },
    ],
    answer: (concept) => `**Recommendation.** Apply ${concept} in stages instead of a big-bang rewrite.\n\n- The failed logins and altered release notes justify an audit trail and monitoring of every document change.\n- The six-week harvest peak justifies elastic capacity for booking and tracking.\n- Assumption: the case gives no budget, so I assume a small first phase that the team of eight can run.\n\nI would not rewrite everything at once, because the quay must keep running during the busy season.`,
    explanation: (concept) => `An excellent answer names how ${concept} applies, anchors each choice in the security incident and the seasonal peak, states its assumptions and weighs one alternative.`,
    hint: "Re-read the paragraphs about last winter and about the harvest season before you decide.",
    misconception: "Listing cloud technologies without tying them to Harbourline's incidents and peaks.",
    objective: (n, concept) => `Q${n}: apply ${concept} to Harbourline's platform`,
  },
  zh: {
    paragraphs: (concepts) => [
      "海联货运是一家位于繁忙内河港口的中型航运与仓储公司，为约四百家进口商运输集装箱，并在码头旁经营三座保税仓库。董事会聘请你所在的咨询团队规划一个新的数字平台，因为现有系统已经跟不上业务的发展，公司也希望把服务通过网络开放给合作伙伴。你的建议下个月要提交给董事会和运营总监，因此必须具体、有依据，并且符合下面所描述团队的实际能力。",
      "董事会列出了三个动机。第一，希望建设一个开放平台，让货代、报关行和车队伙伴通过公开接口订舱和跟踪货物，而不再依赖邮件和电话。第二，希望不再为小机房采购硬件，只为实际用量付费。第三，希望进口商能在手机上跟踪自己的集装箱，从船舶一直到仓库门口，不必再打电话问办公室。",
      "核心系统是一套运行了十五年的 Java 应用，部署在公司自有机房的两台物理服务器上。订舱、报关单证、仓位、开票和客户通知等所有模块共用一个关系数据库，每年只发布两次，每次都要用一个周末做人工测试。夜间批处理把订舱数据导出到财务软件，一旦作业失败，财务部门要到月底才会发现缺口。原来的开发人员已经离职，剩下的两名工程师不愿意修改不是自己写的代码。",
      "去年冬天，客户门户在一个周末里记录了数千次来自陌生网络的失败登录，还有两份集装箱放行单在集装箱离开码头前不久被人改动。这件事是海关人员偶然发现单证不一致时才暴露的，至今没有人说得清是谁、在什么时候改了这些单证。保险公司要求公司说明今后将如何追踪此类改动。",
      "在设想的新平台中，外部伙伴通过一层对外接口访问业务。接口之后是核心流程：预订舱位、跟踪集装箱、准备报关单证、分配仓位和向客户开票。身份认证、单证和通知由共享服务提供，连接器把平台与港务局、海关系统和财务软件连在一起。",
      "数据非常分散。订舱记录、报关扫描件、冷藏集装箱的温度读数和货损照片，有的存在同一个数据库里，有的散落在共享文件夹中；每周给港务局的报表都要人工从电子表格拼出来。好几家客户希望每月拿到自己的货运历史，现在一位分析员要花大半天才能整理出来，财务总监也想知道到底哪些航线在赚钱。没有人确定旧记录需要保存多久，其中一些还包含司机的个人信息。",
      "业务量很不均衡。每年出口收获季的六周里，订舱量会增加到平时的三倍，去年十月客户门户几乎无法使用。司机和堆场人员使用加固型手持扫描器，在集装箱堆之间经常失去移动信号，所以扫描数据往往在设备重新联网时成批上传。",
      "公司内部的八人团队非常熟悉航运业务，但只有一个人用过云服务，夜间也没有人值班。运营总监坚持新平台在旺季绝不能让码头停工，财务总监则希望六个月内就看到第一批成果，而不是等到最后一次性上线。",
      `架构委员会希望团队运用学到的${concepts.join("和")}知识，并且在为每个决定投入资金之前至少比较两种方案。`,
    ],
    cues: [
      { paragraph: 4, quote: "去年冬天，客户门户在一个周末里记录了数千次来自陌生网络的失败登录，还有两份集装箱放行单在集装箱离开码头前不久被人改动。",
        implies: "失败登录和被改动的放行单说明需要审计追踪、监控和对单证改动的事件分析" },
      { paragraph: 7, quote: "每年出口收获季的六周里，订舱量会增加到平时的三倍，去年十月客户门户几乎无法使用。",
        implies: "季节性高峰和成批上传说明需要弹性伸缩和异步的事件驱动接入" },
    ],
    title: "海联货运案例",
    scenarioTitle: "海联货运 · 新数字平台",
    prompt: (n, concept) => `第 ${n} 题：运用「${concept}」，你会为海联货运的新平台提出什么建议？请用案例中的事实说明理由，写出你的假设，并说明为什么不选主要的替代方案。`,
    criteria: (concept, cues, guidance) => [
      { label: `运用「${concept}」给出建议`, descriptor: `准确运用「${concept}」，为这家公司给出明确的建议。`,
        keyPoints: [`准确说出「${concept}」并用到海联货运身上`, "说明为什么不选主要的替代方案"] },
      { label: "案例关联", descriptor: `每个选择都和案例中的事实挂钩。${guidance.length ? `评分说明：${guidance.join("")}` : ""}`,
        keyPoints: cues.map((cue) => cue.implies) },
      { label: "假设与取舍", descriptor: "案例没写的地方先写出假设，并权衡方案的取舍。", keyPoints: ["在案例没有说明的地方写出假设"] },
    ],
    answer: (concept) => `**建议**：分阶段运用「${concept}」，不要一次性重写。\n\n- 失败登录和被改动的放行单，说明需要对每次单证改动做审计追踪和监控。\n- 六周的收获季高峰，说明订舱和跟踪需要弹性容量。\n- 假设：案例没有给出预算，我假设第一阶段规模较小，八人团队能够运维。\n\n不选择一次性全部重写，因为旺季码头必须持续运转。`,
    explanation: (concept) => `优秀的回答要说清「${concept}」如何落地，把每个选择锚定在安全事件和季节高峰上，写出假设，并比较至少一个替代方案。`,
    hint: "先重读讲去年冬天和收获季的两段，再下结论。",
    misconception: "只罗列云技术，没有和海联货运的事件与高峰联系起来。",
    objective: (n, concept) => `第 ${n} 题：把「${concept}」用到海联货运的平台上`,
  },
};

function marksOf(total, count) {
  const base = Math.floor(total / count);
  return Array.from({ length: count }, (_, index) => base + (index === 0 ? total - base * count : 0));
}
function caseCriteria(marks, rows) {
  if (marks < 3) return [{ id: "c1", marks, ...rows[0] }];
  const first = Math.max(1, Math.round(marks * 0.4)), second = Math.max(1, Math.round(marks * 0.3));
  return [{ id: "c1", marks: first, ...rows[0] }, { id: "c2", marks: second, ...rows[1] }, { id: "c3", marks: marks - first - second, ...rows[2] }];
}
const guidancePoints = (text) => sentences(String(text || "").replace(/^#.*$/gm, "")).slice(0, 2);

function authorCasePaper(request) {
  const english = englishContent(request.language, "");
  const copy = CASE_COPY[english ? "en" : "zh"];
  const concepts = [...new Set([...(request.focusTopics || []), ...(request.materials || []).map((item) => topicOf(item, english))])].filter(Boolean);
  if (!concepts.length) concepts.push(english ? "Architectural styles" : "架构风格");
  const count = Number(request.questions) || 2, guidance = guidancePoints(request.examinerGuidance);
  const questions = marksOf(Number(request.totalMarks) || 20, count).map((marks, index) => {
    const concept = concepts[index % concepts.length], n = index + 1;
    return { id: `q${n}`, prompt: copy.prompt(n, concept), marks, topic: concept, objective: copy.objective(n, concept), concepts: [concept],
      paragraphs: [3, 4, 7], criteria: caseCriteria(marks, copy.criteria(concept, copy.cues, guidance)),
      answer: copy.answer(concept), explanation: copy.explanation(concept), hint: copy.hint, misconception: copy.misconception };
  });
  return { title: copy.title, scenario: { title: copy.scenarioTitle, paragraphs: copy.paragraphs(concepts.slice(0, 2)) },
    cues: copy.cues.map((cue, index) => ({ id: `cue${index + 1}`, ...cue })), questions };
}

function reviewCasePaper(paper) {
  const scenario = (paper?.scenario?.paragraphs || []).join("\n\n");
  const issues = [];
  for (const question of paper?.questions || []) {
    const rubric = JSON.stringify(question.criteria || []).toLowerCase();
    const concepts = (question.concepts || []).map((concept) => String(concept).toLowerCase());
    if (concepts.length && !concepts.some((concept) => rubric.includes(concept)))
      issues.push(`${question.id}: the criteria do not assess this question's concept (${question.concepts.join(", ")})`);
  }
  const cuesPresent = (paper?.cues || []).every((cue) => scenario.includes(cue.quote));
  if (!cuesPresent) issues.push("scenario: a cue sentence is not in the scenario");
  return { checks: { selfContained: "pass", answerable: "pass", criteriaAligned: issues.some((issue) => /criteria/.test(issue)) ? "fail" : "pass",
    noAnswerLeak: "pass", cuesPresent: cuesPresent ? "pass" : "fail", original: "pass" }, issues,
  summary: issues.length ? "Preview fixture review found problems." : "Preview fixture review accepted the paper; no real model judgment was made." };
}

function importedCriteria(input) {
  const english = englishContent(input.language, (input.scenario || []).map((item) => item.text).join(" "));
  const copy = CASE_COPY[english ? "en" : "zh"];
  const paragraphs = input.scenario || [];
  const cueParagraph = paragraphs[Math.min(2, paragraphs.length - 1)];
  const cueSentence = sentences(cueParagraph?.text).find((item) => item.length >= 16) || cueParagraph?.text || "";
  const cues = cueSentence ? [{ id: "cue1", paragraph: cueParagraph.n, quote: cueSentence,
    implies: english ? "This incident shows what the new design must detect or prevent" : "这件事说明新设计必须能发现或防止什么问题" }] : [];
  const concepts = (input.materials || []).map((item) => topicOf(item, english));
  const guidance = guidancePoints(input.examinerGuidance);
  return { title: english ? "Imported case" : "导入的案例", cues,
    questions: (input.questions || []).map((question, index) => {
      const concept = concepts[index % Math.max(1, concepts.length)] || (english ? "Architecture" : "架构");
      return { index: index + 1, topic: concept, objective: copy.objective(index + 1, concept), concepts: [concept],
        paragraphs: paragraphs.slice(0, 3).map((item) => item.n),
        criteria: question.criteria || caseCriteria(Number(question.marks) || 3, copy.criteria(concept, cues, guidance)),
        answer: copy.answer(concept), explanation: copy.explanation(concept), hint: copy.hint, misconception: copy.misconception };
    }) };
}

/* A question with deriveCriteria (#1031: a plain open question or an opted-in flashcard) has no criteria yet: the preview derives two from its reference
   answer, scores the learner's answer by the words it shares with that answer, and adds a correction. A short answer of bare terms is fragments only. */
const termsOf = (text) => {
  const value = String(text || "").toLowerCase(), found = new Set();
  for (const [run] of value.matchAll(/[㐀-鿿]+/g)) for (let i = 0; i + 1 < run.length; i++) found.add(run.slice(i, i + 2));
  for (const word of value.match(/[a-z0-9]{3,}/g) || []) found.add(word);
  return found;
};
function derivedGrade(question, english) {
  const want = termsOf(question.referenceAnswer), got = termsOf(question.learnerAnswer);
  const share = want.size ? [...want].filter((term) => got.has(term)).length / want.size : 0;
  const rubric = [{ id: "c1", label: english ? "Core idea" : "核心概念", marks: 2, keyPoints: [clip(question.referenceAnswer, 60)] },
    { id: "c2", label: english ? "Mechanism and reason" : "机制与理由", marks: 2, keyPoints: [english ? "why it works" : "为什么成立"] }];
  const fragments = String(question.learnerAnswer || "").trim().length < 12 && !/[，。,.]/.test(question.learnerAnswer || "");
  return { cardId: question.cardId, rubric, fragmentsOnly: fragments,
    summary: english ? "Preview grading (fake model) against criteria derived from the reference answer." : "预览批改（模拟模型）：按参考答案定的评分维度批改。",
    criteria: rubric.map((criterion, index) => ({ id: criterion.id, score: Math.round(criterion.marks * Math.min(1, share * (index ? 1 : 1.5)) * 2) / 2,
      evidence: [], covered: [], missing: [], suggestion: english ? "Connect the terms into one mechanism." : "把这些词连成一条机制。" })),
    correction: { keywordExpansion: english ? `Say it as one chain: ${clip(question.referenceAnswer, 80)}` : `连成一句：${clip(question.referenceAnswer, 60)}`,
      phrasingUpgrade: { informal: clip(question.learnerAnswer, 30), professional: clip(question.referenceAnswer, 80) },
      missingLinks: share < 0.5 ? [english ? "the reason it works" : "为什么这样做"] : [] } };
}

function gradeCaseAnswers(input, english) {
  const scenario = (input.scenario || []).map((item) => item.text).join("\n\n");
  const lowerScenario = scenario.toLowerCase();
  const cue = (input.cues || [])[0]?.quote || sentences((input.scenario || [])[0]?.text)[0] || "";
  const anchored = (sentence) => {
    const words = /[㐀-鿿]/.test(sentence) ? [...sentence.matchAll(/[㐀-鿿]{2}/g)].map((match) => match[0])
      : sentence.toLowerCase().match(/[a-z]{5,}/g) || [];
    return words.some((word) => lowerScenario.includes(word));
  };
  const pattern = [0.75, 0.5, 0.25, 1, 0.5];
  return { summary: english ? "Preview grading (fake model): clear direction; tie more choices to the case." : "预览批改（模拟模型）：方向清楚，还需要把更多选择和案例联系起来。",
    questions: (input.questions || []).map((question) => {
      if (question.deriveCriteria) return derivedGrade(question, english);
      const parts = sentences(question.learnerAnswer).concat(String(question.learnerAnswer || "").split(/\n+/).map((item) => item.trim()).filter((item) => item.length >= 8));
      const said = [...new Set(parts)];
      const assumption = said.find((sentence) => /assum|假设|假定/i.test(sentence));
      const loose = said.find((sentence) => sentence !== assumption && !anchored(sentence));
      return { cardId: question.cardId,
        summary: english ? "A clear recommendation; the case evidence is thin in places." : "建议明确，但有些地方缺少案例依据。",
        criteria: (question.criteria || []).map((criterion, index) => {
          const ratio = pattern[index % pattern.length], score = Math.round(criterion.marks * ratio * 2) / 2;
          const points = (criterion.keyPoints || []).map((point) => point.id);
          return { id: criterion.id, score, evidence: ratio >= 0.5 && said[index % Math.max(1, said.length)] ? [said[index % said.length]] : [],
            covered: ratio === 1 ? points : ratio >= 0.5 ? points.slice(0, 1) : [], missing: [],
            suggestion: english ? `Tie this to the case: "${clip(cue, 90)}" — then name the concept it calls for and why not the alternative.`
              : `把它和案例联系起来：「${clip(cue, 40)}」——再说出它需要的概念，以及为什么不选另一种方案。` };
        }),
        unanchored: loose && cue ? [{ quote: loose, cue }] : [],
        assumptions: assumption ? [{ gap: english ? "a figure the case does not give" : "案例没有给出的数字", stated: true, quote: assumption }]
          : [{ gap: english ? "the migration budget" : "迁移预算", stated: false,
            suggestion: english ? "Write: the case does not give a budget, so I assume a small first phase; therefore…" : "写成：案例没有给出预算，所以我假设第一阶段规模较小，因此……" }] };
    }) };
}

/* ---------- daily recap preview: one opening, stuck points, what is solid, three steps for tomorrow ---------- */

const RECAP_TEXT = {
  zh: {
    title: (input) => `# ${input.course} · ${input.day} 学习回顾`,
    solidHeading: '已经稳住的', planHeading: '明天这样练',
    thought: (kind, friendly, said) => ({
      missed: friendly
        ? (said ? `你当时的答案是「${said}」。我看不到你完整的想法，不过这类题最容易的做法，就是直接套结论，没先核对条件。` : '这题今天没答对。我看不到你当时具体怎么想的，不过这类题最容易的做法，就是直接套结论，没先核对条件。')
        : `常见误判：直接套用结论而未先核对条件${said ? `（作答：「${said}」）` : ''}。`,
      retried: friendly ? '这题改过一次才答对，说明方向已经对了，但还不算稳，隔天再试一遍更稳。' : '反馈后重试才答对，尚不能视为掌握，建议隔天再测一次。',
      unsure: friendly ? '这题你自己也拿不太准，这不代表你答错了，只是还没底气。我们把判断的依据理清楚。' : '这类题的把握程度较低，并非已确认的错误；以下给出判断依据。',
    })[kind],
    rule: (friendly, text) => friendly ? `**判断的尺子**：${text}` : `**判断依据**：${text}`,
    example: (friendly, question, answer) => friendly ? `**一个例子**：${question}。正确思路是：${answer}。` : `**示例**：${question}；正确答案：${answer}。`,
    opening: (input, friendly, topics, stuck, _solid) => friendly
      ? `今天你一共练了 ${input.answeredCount} 道不同的题，主线是把「${topics}」一步步串起来。${stuck ? `大部分题你都有不错的把握，有 ${stuck} 处值得停一停，下面一处一处看。` : '这些题你都答得不错，下面不用停在错处，把要点再串一遍就好。'}`
      : `今日完成 ${input.answeredCount} 道不同题目，涉及：${topics}。${stuck ? `需要巩固的要点共 ${stuck} 处，依次说明判断依据如下。` : '未发现需要巩固的要点，以下回顾已掌握的内容。'}`,
    pending: (count, friendly) => friendly ? `另外有 ${count} 道作答还在等批改，先回顾内容，不急着判断对错。` : `另有 ${count} 道作答待批改，仅回顾内容，不据此判断对错。`,
    uncovered: (topic) => `「${topic}」这部分讲义没讲到，先不展开。`,
    steps: (friendly, [a, b, c]) => friendly
      ? [`明天先合上笔记，凭记忆讲一遍「${a}」的判断条件，再对照核对。`, `把今天没答稳的题隔天重做一遍，先写理由，再选答案（重点看「${b}」）。`, `最后为「${c}」自己出一个小例子讲给自己听，讲得通才算稳。`]
      : [`不看笔记复述「${a}」的判断条件，再对照核对。`, `隔天重做今天未答稳的题，先写理由再作答（重点：「${b}」）。`, `为「${c}」自拟一个示例并说明判断依据。`],
  },
  en: {
    title: (input) => `# ${input.course} · ${input.day} Daily recap`,
    solidHeading: 'Already solid', planHeading: "Tomorrow's three steps",
    thought: (kind, friendly, said) => ({
      missed: friendly
        ? (said ? `You answered "${said}". I cannot see your whole line of thought, but the easiest move with this kind of question is to apply the conclusion before checking the conditions.` : 'This one did not go right today. I cannot see how you were thinking, but the easiest move with this kind of question is to apply the conclusion before checking the conditions.')
        : `Common misjudgement: applying the conclusion without checking the conditions first${said ? ` (answer given: "${said}")` : ''}.`,
      retried: friendly ? 'It took a second try to get this one, so the direction is right but not yet steady. Try it again tomorrow to make it stick.' : 'Correct only after a retry with feedback, so not yet mastered; test it again tomorrow.',
      unsure: friendly ? 'You were not sure about this one. That does not mean you got it wrong, only that it does not feel firm yet. Let us make the reasoning clear.' : 'Confidence was low here, which signals uncertainty rather than a confirmed error; the reasoning follows.',
    })[kind],
    rule: (friendly, text) => friendly ? `**The rule that decides it**: ${text}` : `**Judging criteria**: ${text}`,
    example: (friendly, question, answer) => friendly ? `**An example**: ${question} The sound reasoning: ${answer}` : `**Example**: ${question} Correct answer: ${answer}`,
    opening: (input, friendly, topics, stuck) => friendly
      ? `You worked through ${input.answeredCount} different questions today, and the thread was ${topics}. ${stuck ? `You had a good hold on most of them; ${stuck} spot${stuck === 1 ? '' : 's'} deserve a second look, so let us take them one at a time.` : 'You handled these well, so there is nothing to dwell on; let us just tie the ideas together.'}`
      : `${input.answeredCount} different questions completed today, covering ${topics}. ${stuck ? `${stuck} point${stuck === 1 ? '' : 's'} need consolidating; the judging criteria follow.` : 'No point needs consolidating; the sound concepts are reviewed below.'}`,
    pending: (count, friendly) => friendly ? `${count} of your answers are still waiting to be graded, so just revisit what you wrote and hold off on judging them.` : `${count} answers await grading; their content is reviewed without inferring correctness.`,
    uncovered: (topic) => `The material does not cover "${topic}", so I will not go into it.`,
    steps: (friendly, [a, b, c]) => friendly
      ? [`Tomorrow, close your notes and explain the conditions behind "${a}" from memory, then check.`, `Redo the questions that did not feel steady a day later, writing your reason before you choose (start with "${b}").`, `Make up one small example for "${c}" and explain it to yourself; if it holds together, it is solid.`]
      : [`Recall the conditions behind "${a}" without notes, then verify.`, `Redo the unsteady questions a day later, stating the reason before answering (focus: "${b}").`, `Write one original example for "${c}" and state the criterion that decides it.`],
  },
};

function recapKind(question) {
  const attempts = question.attempts || [], graded = attempts.filter((attempt) => Number.isInteger(attempt.grade));
  if (attempts.length && !graded.length) return 'pending';
  if (!question.explanation && !question.answer) return 'uncovered';
  if (graded.some((attempt) => attempt.retry && attempt.grade >= 3) && graded.some((attempt) => !attempt.retry && attempt.grade < 3)) return 'retried';
  const low = graded.filter((attempt) => attempt.grade < 3);
  if (low.length && low.every((attempt) => attempt.assessment === 'self')) return 'unsure';
  if (question.wrong || low.length) return 'missed';
  return 'solid';
}

function dailyRecapReply(input, system) {
  const english = system.includes('in English,'), friendly = system.includes('Tone: friendly'), words = RECAP_TEXT[english ? 'en' : 'zh'];
  const stage = input.stage || 'recap';
  if (stage === 'rewrite') // keep every passage that reads naturally, drop the ones that recite internal bookkeeping
    return String(input.markdown || '').split(/\n{2,}/).filter((paragraph) => !recapLeaks(paragraph).length).join('\n\n');
  const sectionOf = (title, ...paragraphs) => `## ${title}\n\n${paragraphs.join('\n\n')}`;
  const stuck = [], solid = [], uncovered = []; let pending = input.unassessedCount || 0, topics = [];
  if (stage === 'consolidate') {
    for (const text of input.sections || []) for (const block of String(text).split(/^## /m).slice(1)) {
      const title = block.split('\n')[0].trim();
      if (title === words.solidHeading) solid.push(...block.split('\n').filter((line) => line.startsWith('- ')));
      else stuck.push({ title, block: `## ${block.trim()}` });
    }
    topics = stuck.map((item) => item.title);
    if (!topics.length) topics = solid.map((line) => line.replace(/^- \*\*|\*\*.*$/g, ''));
  } else {
    for (const question of input.questions || []) {
      const kind = recapKind(question), topic = question.topic || (english ? 'Key idea' : '知识点');
      if (kind === 'uncovered') { uncovered.push(topic); continue; }
      if (kind === 'pending') { pending = Math.max(pending, 1); continue; }
      if (kind === 'solid') { solid.push(`- **${topic}**${english ? ': ' : '：'}${question.answer || question.explanation}`); continue; }
      const said = String((question.attempts || []).find((attempt) => attempt.learnerAnswer)?.learnerAnswer || '').slice(0, 40);
      stuck.push({ title: topic, block: sectionOf(topic, words.thought(kind, friendly, said), words.rule(friendly, question.explanation),
        words.example(friendly, question.question, question.answer)) });
    }
    topics = (stuck.length ? stuck.map((item) => item.title) : solid.map((line) => line.replace(/^- \*\*|\*\*.*$/g, ''))).slice(0, 3);
  }
  const solidBlock = solid.length ? sectionOf(words.solidHeading, solid.join('\n')) : '';
  if (stage === 'prepare')
    return [english ? `Notes for this batch of ${(input.questions || []).length} questions: the points where it got stuck first, then what is already solid.` : `这一批共 ${(input.questions || []).length} 道题的整理：先写卡住的点，再列已经稳住的。`,
      ...stuck.map((item) => item.block), solidBlock].filter(Boolean).join('\n\n');
  const joiner = english ? ', ' : '、';
  const opening = [words.opening(input, friendly, topics.slice(0, 3).join(joiner) || (english ? 'today\'s practice' : '今天的练习'), stuck.length),
    pending ? words.pending(pending, friendly) : '', ...uncovered.slice(0, 1).map(words.uncovered)].filter(Boolean).join(english ? ' ' : '');
  const pool = topics.length ? topics : [english ? 'today\'s ideas' : '今天的内容'];
  const steps = words.steps(friendly, [0, 1, 2].map((index) => pool[index % pool.length])).map((step, index) => `${index + 1}. ${step}`).join('\n');
  return [words.title(input), opening, ...stuck.map((item) => item.block), solidBlock, sectionOf(words.planHeading, steps)].filter(Boolean).join('\n\n');
}

/** A preview 分析题答案卡: stem facts and a definition copied from the request, the likely type's signal when the case names it, no number. */
function answerCardReply(input) {
  const question = input.question || {}, paragraphs = (question.case || []).map((part) => String(part.text || ''));
  const first = (text) => (String(text || '').split(/(?<=[.!?。！？])\s+/)[0] || '').trim();
  const facts = paragraphs.slice(0, 2).map(first).filter(Boolean);
  const material = (input.materials || [])[0], definition = first(material?.text);
  const type = (input.questionTypes || []).find((item) => item.id === input.likelyType) || {};
  const signal = (type.signals || []).map((word) => ({ word, quote: paragraphs.map(first).find((text) => text.toLowerCase().includes(String(word).toLowerCase())) })).find((item) => item.quote);
  const steps = ['预览：先从题干事实出发，按题型的第一步写。', '预览：再在明示的假设下推一步。', '预览：最后对照目标得出结论。'];
  const conclusion = '预览：这样做能满足题目的要求。';
  const points = (question.rubric || []).flatMap((criterion) => (criterion.keyPoints?.length ? criterion.keyPoints.map((point) => point.id) : [criterion.id]));
  const sentences = [...steps, conclusion];
  return { questionType: type.id || 'general', signals: signal ? [signal] : [], facts: facts.map((quote) => ({ text: clip(quote, 80), quote })),
    concepts: definition ? [{ name: material.title || 'Concept', ref: material.ref, definition }] : [], assumptions: ['预览：题干没说的地方，假设规模保持不变。'],
    steps, conclusion, justification: { goal: '预览：它直接回应了题目要的结果。', cost: '预览：代价是多一份运维工作。', failure: '预览：出故障时由备用的一份接管。',
      verify: '预览：上线后按月统计并对照目标。' }, pitfalls: ['预览：只罗列技术名词，不联系题干。'],
    marks: points.map((point, at) => ({ point, sentence: sentences[at % sentences.length] })) };
}

/* ---------- handlers, first match wins ---------- */

const HANDLERS = [
  // 分析题答案卡 (lib/contexts/generation/answer-card): a card whose quotes are real sentences of the case and of the first material, every key point earned
  // by one of its sentences, no number at all; the independent review finds nothing. The repair call (same system) is answered the same way.
  { name: 'answer.card', match: (s, _input, prompt) => s.startsWith('You write the model answer of a case / analysis exam question')
      || (s.startsWith('You work on a structured model answer card') && /\nSTAGE: write\b/.test(prompt || '')),
    reply: ({ prompt }) => answerCardReply(after(prompt.split('\n\nREPAIR:')[0], 'REQUEST DATA:\n')) },
  { name: 'answer.card.review', match: (s, _input, prompt) => s.startsWith('You independently review an answer card')
      || (s.startsWith('You work on a structured model answer card') && /\nSTAGE: review\b/.test(prompt || '')),
    reply: () => ({ issues: [], summary: 'Preview: nothing found.' }) },
  // 复习全书 补术语卡 (lib/contexts/generation/book/card-prompt.js, #710 S6): a card for every listed item of every point, related to the next item of the request.
  { name: 'book.cards', match: (s) => s.startsWith('You make the term cards of a review book'),
    reply: ({ prompt }) => {
      const items = (after(prompt, 'REQUEST DATA:\n').points || []).flatMap((point) => point.checklist || []);
      return { cards: items.map((item, at) => ({ item: item.id, name: item.name, plain: `预览：${item.name}，${item.gist || '一句白话'}。`,
        pitch: `${item.name} is ${item.gist || 'a key idea of the course'}.`, relations: items[at + 1] ? [{ kind: 'related', item: items[at + 1].id }] : [] })) };
    } },
  // 复习全书 弄懂 / 加一段 (lib/contexts/generation/book-ai): the reader's grounded ask with a JSON shape; one real quote from the point's materials, one extra.
  // An instruction (write / here / follow) has its own system prompt, which starts with the task (lib/contexts/generation/book-ai/system-prompt.js).
  { name: 'book.ai', match: (s) => (s.startsWith('Answer the learner question using only the selected source evidence') || s.startsWith('The learner '))
    && s.includes('Reply with JSON only: {"text"'),
    reply: ({ input }) => ({ text: input.instruction ? `预览：按「${input.instruction}」写的一段，关于「${input.words || input.point}」。` : `预览：「${input.words}」的意思是这样的：资料里这一段讲的就是它。`,
      quotes: (input.materials || []).slice(0, 1).map((part) => part.text.slice(0, 40)), extra: ['预览：一个资料以外的补充。'] }) },
  // The importance of each section of a material (lib/section-weights.js): a spread of ratings so a preview shows the plan telling long and important sections from filler.
  { name: 'focus.extract', match: (s) => s.startsWith('You extract exam focus topics'),
    reply: ({ prompt, english }) => {
      const input = payload(prompt);
      const raw = [input.notes || '', ...(input.materials || []).map((m) => `${m.title || ''}\n${m.excerpt || ''}`)].join('\n');
      const lines = raw.split(/\n+/).map((line) => line.replace(/^[\s\d.、\-*•#]+/, '').trim()).filter((line) => line.length >= 2 && line.length <= 40);
      const topics = [...new Set(lines)].slice(0, 8);
      return { topics: topics.length ? topics : [english ? 'Key focus concept' : '重点概念'],
        summary: english ? 'Preview extracted focus points.' : '预览：已从提供的说明与资料中提炼重点。' };
    } },
  { name: 'section.weights', match: (s) => s.startsWith('You rate how much each section of a study material matters'),
    reply: ({ input }) => ({ sections: (input.sections || []).map((section, at) => {
      const importance = [3, 4, 5, 2, 3, 1, 4][at % 7], kind = ['method', 'definition', 'definition', 'example', 'method', 'chatter', 'summary'][at % 7];
      return { id: section.id, importance, kind, reason: CJK.test(section.head || section.title) ? ['讲清了这一段的做法', '给出核心概念的定义', '这一段是考点的核心', '只是举例补充', '说明具体做法', '寒暄和过渡', '小结前面的内容'][at % 7]
        : ['Explains how it is done', 'Defines the core concept', 'The heart of what is examined', 'An example only', 'Describes the method', 'Small talk and transitions', 'Summarises what came before'][at % 7] };
    }) }) },
  { name: 'notes.daily-recap', text: true, match: system => system.startsWith('DAILY_COURSE_RECAP:'),
    reply: ({ input, system }) => dailyRecapReply(input, system) },
  { name: 'daily.plan', match: (s) => s.startsWith('You propose a realistic daily learning plan.'),
    reply: ({ input, english }) => {
      let remaining = input.availableMinutes || 0;
      const items = [];
      for (const candidate of input.candidates || []) {
        if (candidate.minutes > remaining || items.length >= 6) continue;
        remaining -= candidate.minutes;
        items.push({ candidateId: candidate.candidateId, reason: candidate.reason });
      }
      return { items, summary: english ? 'Preview plan based on your current learning progress.' : '预览安排：根据当前学习进度和今天的时间预算。' };
    } },
  { name: "generation.plan", slow: true, match: (s) => s.startsWith("Plan a source-grounded assessment"),
    reply: ({ prompt, nextNumber }) => planTargets(after(prompt, "REQUEST DATA:\n"), nextNumber) },
  { name: 'generation.blueprint', slow: true, match: (s) => s.startsWith('Prepare supported answers'),
    reply: ({ prompt }) => answerBlueprint(after(prompt, 'REQUEST DATA:\n')) },
  { name: "generation.author", slow: true, match: (s) => s.startsWith("You author rigorous study material"),
    reply: ({ prompt }) => authorDeck(after(prompt, "REQUEST DATA:\n")) },
  { name: "generation.review", slow: true, match: (s) => s.startsWith("Act as a strict assessment editor"),
    reply: ({ input }) => editorReview(input.candidate) },
  { name: "generation.one-pass.write", slow: true, match: (s) => s.startsWith(WRITE_SYSTEM),
    reply: ({ prompt, nextNumber }) => writeOnePass(after(prompt, "REQUEST DATA:\n"), nextNumber) },
  { name: "generation.one-pass.rewrite", match: (s) => s.startsWith(REWRITE_SYSTEM),
    reply: ({ input }) => ({ cards: (input.cards || []).map((card) => ({ index: card.index, options: card.options })) }) },
  { name: "generation.one-pass.review", slow: true, match: (s) => s.startsWith(REVIEW_SYSTEM),
    reply: ({ input }) => ({ reviews: (input.cards || []).map((card) => ({ index: card.index, verdict: "pass", blocker: 0, issue: "" })) }) },
  // The final same-fact merge of a one-pass run: every fake card is on its own passage, so nothing is grouped.
  { name: "generation.one-pass.merge", match: (s) => s.startsWith(SAME_FACT_SYSTEM), reply: () => ({ groups: [] }) },
  { name: "generation.repair", match: (s) => s.startsWith("Repair one draft card"),
    reply: ({ input }) => {
      const source = (input.sources || [])[0];
      const quote = source ? quoteFor(source, 0) : null;
      return { card: { ...input.card, explanation: `${input.card?.explanation || ""}（预览修复：补充了判断依据。）`,
        ...(quote ? { citations: [{ sourceId: source.id, quote }] } : {}) } };
    } },
  { name: "case.author", slow: true, match: (s, _input, prompt) => s.startsWith("You write original case-study exam papers")
      || (s.startsWith("You work on case-study exam papers") && /\nSTAGE: case-author\b/.test(prompt || "")),
    reply: ({ prompt }) => authorCasePaper(payload(prompt)) },
  { name: "case.review", slow: true, match: (s, _input, prompt) => s.startsWith("You independently review a case-study exam paper")
      || (s.startsWith("You work on case-study exam papers") && /\nSTAGE: case-review\b/.test(prompt || "")),
    reply: ({ prompt }) => reviewCasePaper(payload(prompt).candidate) },
  { name: "case.criteria", match: (s) => s.startsWith("You write marking criteria and model answers"),
    reply: ({ prompt }) => importedCriteria(payload(prompt)) },
  { name: "case.grade", match: (s) => s.startsWith("You grade a learner's answers"),
    reply: ({ prompt, english }) => gradeCaseAnswers(payload(prompt), english) },
  { name: "task.grade", match: (s) => s.startsWith("You statically evaluate a learner's hands-on task submission"),
    reply: ({ input, english }) => ({
      summary: english
        ? "Preview static check (fake model): core structure is present; check boundary handling."
        : "预览静态评估（模拟模型）：核心结构已具备，请核对边界条件处理。",
      checks: (input.criteria || []).map((criterion, index) => ({
        id: criterion.id,
        status: ["satisfied", "issue", "missing"][index % 3],
        ...(index % 3 === 1 ? { line: 12 + index * 4, detail: english ? "Boundary condition is not guarded here." : "此处尚未覆盖边界条件保护。" } : {}),
        ...(index % 3 === 2 ? { detail: english ? "This requirement is not yet present in the file." : "文件中尚未体现该条验收要求。" } : {}),
      })),
    }) },
  { name: "capture.card", match: (s) => s.startsWith("You write one rigorous study card"),
    reply: ({ prompt, nextNumber }) => {
      const kind = (prompt.match(/as an? (\w+) card/) || [])[1] || "flashcard";
      const input = after(prompt, "\nDATA:\n");
      const source = (input.sources || []).find((item) => sentences(item.text).length);
      const n = nextNumber(), question = clip(input.question, 80);
      const note = `预览补充笔记（模拟模型）：关于「${question}」，先说明它要解决的问题，再说明成立条件，最后用一个例子检验。`;
      const quote = source ? quoteFor(source, n) : note.slice(0, 40);
      const card = { kind, topic: "预览", objective: `录题 #${n}：${question}`, prompt: `（录题 ${n}）${question}`,
        answer: `参考答案：${clip(quote, 60)}`, hint: COPY.zh.hint, explanation: COPY.zh.explanation("预览", quote),
        misconception: COPY.zh.misconception, citations: [{ sourceId: source ? source.id : "NOTE", quote }],
        ...(kind === "quiz" || kind === "multi" ? { options: COPY.zh.options.map((text, at) => ({ id: "abcd"[at], text,
          correct: at === 0 || (kind === "multi" && at === 1), explanation: at === 0 || (kind === "multi" && at === 1) ? COPY.zh.right : COPY.zh.wrong })) } : {}),
        ...(kind === "open" ? { rubric: COPY.zh.rubric } : {}),
        ...(kind === "task" ? { marks: 3, rubric: COPY.zh.taskRubric, rubricCriteria: COPY.zh.taskCriteria } : {}) };
      return source ? { grounded: true, card } : { grounded: false, note, card };
    } },
  { name: "ingest.parse", match: (s) => s.startsWith("You convert a learner's pasted study questions"),
    reply: ({ prompt }) => {
      const pasted = String(after(prompt, "\nDATA:\n").pasted || "");
      const lines = pasted.split(/\n+/).map((line) => line.trim()).filter((line) => line.length >= 12).slice(0, 10);
      return { items: lines.map((line, index) => ({ kind: "flashcard", topic: "预览录题", objective: `录入的第 ${index + 1} 题：${clip(line, 40)}`,
        prompt: line, answer: "（预览）参考答案需要你核对原题的答案。", answerFrom: "inferred", hint: COPY.zh.hint,
        explanation: "预览用的模拟模型没有真正解题，请核对原题给出的答案。", misconception: COPY.zh.misconception,
        quotes: [line], learner: { selected: [], wrong: null } })), ignored: [] };
    } },
  { name: "assist", match: (s) => s.startsWith("You are a background study assistant."),
    reply: ({ input, english }) => {
      const card = input.card || {}, question = input.request?.question || "";
      // 出题 (derive, e.g. 生成一道变式 #1015): one new flashcard citing the first supplied source window verbatim, or no change without one.
      if (input.mode === "terms") {
        const requested = Array.isArray(input.request?.terms) && input.request.terms.length ? input.request.terms : input.terms?.unknown;
        const unknown = Array.isArray(requested) ? requested.filter((item) => typeof item === "string" && item.trim()) : [];
        const source = (input.sources || []).find((item) => String(item.text || "").trim().length >= 12);
        const sourceQuote = source ? String(source.text).trim().slice(0, 48) : "";
        const buildStep = ({ term, alt, layer, needs }) => {
          const topic = card.topic || term;
          const note = source ? undefined : (english
            ? `Supplementary preview note (outside sources) for ${term}: defines its formal boundary and role in ${topic}.`
            : `补充预览说明（非原始资料，属常识性补充）：「${term}」用于界定概念边界，是理解「${topic}」的前置基础。`);
          const quote = source ? sourceQuote : String(note).slice(0, 28);
          const sourceId = source ? source.sourceId : "NOTE";
          return {
            term,
            ...(alt ? { alt } : {}),
            layer,
            needs,
            problem: english ? `Preview problem: without ${term}, reasoning about ${topic} lacks a clear boundary.` : `预览问题：如果不理解「${term}」，判断「${topic}」时就找不到清晰边界。`,
            plain: english ? `Preview plain words: treat ${term} as an everyday rule before applying ${topic}.` : `预览大白话：把「${term}」看成一条先分清前提再判断的日常规则。`,
            formal: english ? `Preview formal definition: ${term} (${alt || "abbr."}) is the formal criterion used for ${topic}${needs.length ? ` building on ${needs.join(", ")}` : ""}.` : `预览正式说法：「${term}」（${alt || term}）是分析「${topic}」时用于界定适用条件的正式准则${needs.length ? `，建立在「${needs.join("、")}」之上` : ""}。`,
            example: english ? `Preview example: check ${term} first on a concrete sample case before deciding.` : `预览例子：先拿一个具体样例核对「${term}」是否成立，再下结论。`,
            card: {
              kind: "flashcard",
              topic,
              objective: english ? `State the formal definition of ${term}` : `用正式说法界定「${term}」`,
              prompt: english ? `In formal terms, what role does ${term} play in ${topic}?` : `用正式的说法讲一遍，「${term}」解决什么界定问题？`,
              answer: english ? `${term} defines the formal criterion for evaluating ${topic}.` : `「${term}」用于在「${topic}」中界定成立条件与判断边界。`,
              hint: english ? `Recall the formal definition of ${term}.` : `先想「${term}」的正式说法和适用前提。`,
              misconception: english ? `Confusing ${term} with its everyday metaphor.` : `把「${term}」和日常比喻混为一谈，漏掉适用条件。`,
              citations: [{ sourceId, quote }],
            },
            ...(note ? { note } : {}),
          };
        };
        const hasCard = Array.isArray(input.terms?.hasCard)
          ? input.terms.hasCard.filter((item) => typeof item === "string" && item.trim())
          : [];
        const hasCardSet = new Set(hasCard.map((item) => item.toLowerCase()));
        const baseName = english ? "Foundational premise" : "前置前提";
        const includeLayer2 = unknown.length > 0
          && !unknown.some((item) => item.toLowerCase() === baseName.toLowerCase())
          && !hasCardSet.has(baseName.toLowerCase());
        const ladder = [];
        if (includeLayer2) {
          ladder.push(buildStep({ term: baseName, alt: english ? "baseline" : "baseline", layer: 2, needs: [] }));
        }
        unknown.forEach((term, index) => {
          const needs = index === 0
            ? [...(includeLayer2 ? [baseName] : []), ...(hasCard.length ? [hasCard[0]] : [])]
            : [unknown[index - 1]];
          ladder.push(buildStep({ term, layer: 1, needs }));
        });
        const needsDeeper = unknown.some((item) => /底层|深层|deeper|primitive/i.test(item));
        return needsDeeper ? { ladder, deeper: [english ? "Underlying representation" : "二进制与底层前置"] } : { ladder };
      }
      if (input.mode === "derive") {
        const source = (input.sources || []).find((item) => String(item.text || "").trim().length >= 12);
        if (!source) return { noChange: english ? "Preview: no source to cite." : "预览：没有可引用的资料。" };
        const quote = String(source.text).trim().slice(0, 60), topic = card.topic || (english ? "this point" : "这个知识点");
        return { card: { kind: "flashcard", topic, objective: english ? `Preview variant of ${topic}` : `预览变式：${topic}`,
          prompt: english ? `Preview variant: in a new situation, what does ${topic} do?` : `预览变式：换一个情境，${topic}会怎样？`,
          answer: english ? `Preview answer: ${quote}` : `预览答案：${quote}`, hint: english ? "Think of the conditions." : "先想成立条件。",
          explanation: english ? `Preview explanation from the source: ${quote}` : `预览解析，来自资料：${quote}`,
          misconception: english ? "Remembering only the name." : "只记住名字。", citations: [{ sourceId: source.sourceId, quote }] } };
      }
      if (input.mode === "improve") return english
        ? { patch: { explanation: `${card.explanation}\n\n(Preview rewrite: added a reusable rule — ask what problem it solves, then when it holds.)` },
          reason: "Preview rewrite: added a decision rule at the end of the explanation." }
        : { patch: { explanation: `${card.explanation}\n\n（预览改写：补充了一条可复用的判断规则——先问它解决什么问题，再问成立条件。）` },
          reason: "预览改写：在解析末尾补充了一条判断规则。" };
      return { answer: english
        ? `**Preview answer (fake model, no real model was called)**\n\n${question ? `Your question: ${question}\n\n` : ""}This card is about ${card.topic || "the idea"}. The reference answer is: ${clip(card.answer, 200)}\n\n- Find the conditions the question gives.\n- Explain how those conditions lead to the result.\n- Check yourself on a new example.`
        : `**预览回答（模拟模型，未调用真实模型）**\n\n${question ? `你的问题：${question}\n\n` : ""}这道题考查的是「${card.topic || "这个概念"}」。参考答案：${clip(card.answer, 200)}\n\n- 先找出题目给出的条件；\n- 再说明这些条件如何推出结论；\n- 最后换一个新场景检验自己是否真的理解。` };
    } },
  { name: "oral.followup", text: true, match: (s) => s.startsWith("You are a technical interviewer"),
    reply: ({ input, english }) => english
      ? `If you applied ${input.topic || "this idea"} to a new situation, which condition would you check first, and why?`
      : `如果把「${input.topic || "这个概念"}」放到一个新场景里，你会先检查哪个条件？为什么？` },
  { name: "oral.assess", match: (s) => s.startsWith("Assess a completed technical oral mock interview"),
    reply: ({ input, english }) => ({ results: (input.questions || []).map((question, index) => ({ cardId: question.cardId,
      band: ["strong", "developing", "weak"][index % 3],
      reason: english ? "Preview fake model: the direction is right, but the conditions are missing." : "预览模拟模型：方向正确，但缺少成立条件。" })) }) },
  { name: "card.translate", match: (s) => s.startsWith("You translate flashcard content from Chinese"),
    reply: ({ input }) => ({ prompt: `[EN preview] ${input.prompt}`, answer: `[EN preview] ${input.answer}`, explanation: `[EN preview] ${input.explanation}`,
      ...(input.clozeText ? { clozeText: `[EN preview] ${input.clozeText}`, blanks: (input.blanks || []).map(({ id, value }) => ({ id, value })) } : {}),
      ...(input.options ? { options: input.options.map(({ id, text, explanation }) => ({ id, text: `[EN preview] ${text}`, explanation: `[EN preview] ${explanation}` })) } : {}) }) },
  { name: "card.terms", match: (s) => s.startsWith("You extract up to 6 unfamiliar technical terms or concepts from a flashcard"),
    reply: ({ input }) => {
      const texts = [
        input?.prompt, input?.answer, input?.explanation, input?.clozeText,
        ...(Array.isArray(input?.blanks) ? input.blanks.map((b) => b?.value) : []),
        ...(Array.isArray(input?.options) ? input.options.flatMap((o) => [o?.text, o?.explanation]) : []),
      ].filter((t) => typeof t === "string" && t.trim());
      const corpus = texts.join("\n");
      const known = new Set((Array.isArray(input?.known) ? input.known : []).map((t) => String(t).replace(/\s+/g, " ").trim().toLowerCase()).filter(Boolean));
      const enStop = new Set(["which", "where", "there", "these", "those", "about", "would", "could", "should", "using", "after", "before", "while", "under", "above", "below", "between", "because", "answer", "option", "question", "correct", "explain", "explanation", "therefore", "however", "example", "applies", "correct", "wrong", "false", "following"]);
      const zhStop = new Set(["为什么", "什么是", "请问", "如何", "怎样", "怎么", "下列", "以下", "关于", "错误", "正确", "答案", "解析", "说明", "原因"]);
      const picked = [];
      const seen = new Set();
      const add = (candidate) => {
        const clean = String(candidate || "").replace(/\s+/g, " ").trim();
        if (clean.length < 2 || clean.length > 24) return;
        const key = clean.toLowerCase();
        if (seen.has(key) || known.has(key) || !corpus.includes(clean)) return;
        seen.add(key);
        picked.push(clean);
      };
      for (const text of texts) {
        const clauses = text.split(/[，。？！：；、“”‘’（）()[\]{},.!?;:"'`/\n\r\t\s]+/);
        for (const clause of clauses) {
          for (const piece of clause.split(/(?:什么|为什?么|请问|如何|怎样|怎么|下列|哪项|哪种|哪个|对应|以下|关于|有关|中的|之间|是否|还是|以及|因此|所以|因为|如果|就是|可以|的|和|与|及|或|是|在)/)) {
            for (const m of piece.matchAll(/[\u4e00-\u9fff]{2,12}/g)) {
              const term = m[0].replace(/[中里内]$/, "");
              if (term.length >= 2 && !zhStop.has(term)) add(term);
              if (picked.length >= 4) break;
            }
            if (picked.length >= 4) break;
          }
          for (const en of clause.matchAll(/\b[A-Za-z][A-Za-z0-9_-]{4,}\b/g)) {
            if (!enStop.has(en[0].toLowerCase())) add(en[0]);
            if (picked.length >= 4) break;
          }
          if (picked.length >= 4) break;
        }
        if (picked.length >= 4) break;
      }
      return { terms: picked.slice(0, 6) };
    } },
  { name: "transcript.title", match: (s) => s.startsWith("You write one English title for a lecture recording"),
    reply: ({ nextNumber }) => ({ titleEn: `Preview Lecture Recording ${nextNumber()}` }) },
  { name: "transcript.proofread", match: (s) => s.startsWith("You proofread speech-to-text transcripts"),
    reply: () => ({ corrections: [] }) },
  { name: "transcript.translate", match: (s) => /^You translate paragraphs of an? (English|Chinese) lecture transcript/.test(s),
    reply: ({ system, input, nextNumber }) => {
      const key = system.startsWith("You translate paragraphs of an English") ? "zh" : "en", n = nextNumber();
      return { titleZh: `预览段落 ${n}`, titleEn: `Preview Passage ${n}`,
        paragraphs: (input.paragraphs || []).map((p) => ({ n: p.n, [key]: `${key === "zh" ? "【预览译文】" : "[Preview translation] "}${p.text}` })) };
    } },
  { name: "selection.answer", text: true, match: (s) => s.startsWith("Answer the learner question using only the selected source evidence"),
    // When the prompt asks for [[term]] markers the preview marks the first long word of the passage (and the term it was asked about), so the clickable terms can be tried without a real model.
    reply: ({ system, input, english }) => {
      const quote = input.selection?.quote || "", marked = system.includes("[[term]]");
      const word = marked ? (quote.match(/[A-Za-z][A-Za-z-]{3,}/) || quote.match(/[\u4e00-\u9fff]{2,4}/) || [""])[0] : "";
      const mark = (value) => (value ? `[[${value}]]` : "");
      // A question about a whole page (原始 PDF, scope 'page'): the page's saved text is the evidence, there is no selected quote.
      if (input.scope === 'page' && !input.term) return english
        ? `Preview answer (no real model was called): the saved text of page ${input.page} is the evidence${input.truncated ? ' (only its beginning was sent)' : ''}. It begins: “${String(input.context || '').slice(0, 60)}”.`
        : `预览示例回答（未调用真实模型）：依据第 ${input.page} 页保存的文字${input.truncated ? '（只送了这一页的开头）' : ''}。这一页开头是：「${String(input.context || '').slice(0, 60)}」。`;
      if (input.term) return english
        ? `Preview answer about ${input.term}: the passage does not define it. General knowledge, not from the source: a short generic explanation. See also ${mark(word)}.`
        : `预览示例回答，关于「${input.term}」：原文没有解释它。以下是通用知识，不是原文内容：一句简短的通用说明。另见 ${mark(word)}。`;
      return english
        ? `Preview answer (no real model was called): the selected passage “${quote}” is the evidence, see ${mark(word)}. Read the neighbouring text to see how it constrains later changes.`
        : `预览示例回答（未调用真实模型）：选段「${quote}」提供了依据，见 ${mark(word)}。可结合相邻文字检查设计原则如何约束后续变化。`;
    } },
  { name: "outline.suggest", match: (s) => s.startsWith("You write the table of contents of one document") || s.startsWith("You find the chapter boundaries of one document"),
    reply: ({ system, input }) => {
      // The numbered blocks of the prompt: a part/chapter line is level 1 (level 2 under a document title), a numbered "2.1 …" line level 2.
      const blocks = Array.isArray(input.blocks) ? input.blocks : [];
      const part = /^(第[一二三四五六七八九十百\d]+[部分章节讲]|Chapter \d+|Part \d+)/, sub = /^\d+\.\d+[ .]/;
      const outline = [], chapters = system.startsWith("You find the chapter boundaries");
      blocks.forEach((block, at) => {
        const text = String(block.text || "");
        if (part.test(text)) outline.push({ title: text, level: 1, startBlock: block.index });
        else if (!chapters && sub.test(text)) outline.push({ title: text, level: 2, startBlock: block.index });
        else if (!chapters && at === 0 && text.length <= 30) outline.push({ title: text, level: 1, startBlock: block.index });
      });
      if (!outline.length && blocks.length) outline.push({ title: String(blocks[0].text || "").slice(0, 30), level: 1, startBlock: blocks[0].index });
      // Under a document title the parts are its sections.
      if (!chapters && outline.length > 1 && !part.test(String(blocks[0]?.text || "")) && outline[0].startBlock === blocks[0]?.index)
        outline.forEach((entry, index) => { if (index) entry.level = Math.min(3, entry.level + 1); });
      return { outline };
    } },
  { name: "sources.organize", match: (s) => s.startsWith("Organize study sources into courses"),
    reply: ({ input }) => ({ proposals: (input.sources || []).map((source) => ({ id: source.id, courses: (input.courses || []).slice(0, 1).map((course) => course.name || course),
      reason: input.language === "en" ? "Preview: kept the existing course." : "预览：沿用现有课程。" })) }) },
  { name: "teaching.plan", match: (s) => s.startsWith("You are a source-grounded tutor."),
    reply: () => ({ diagnosis: "预览：需要先分清作用和成立条件。", transfer: "先找条件，再推结论。",
      rungs: [{ lesson: "先说明这个概念要解决的问题。", check: "它要解决什么问题？", answer: "说出它解决的问题即可。" },
        { lesson: "再说明它在什么条件下成立。", check: "它在什么条件下成立？", answer: "说出至少一个条件。" }] }) },
  { name: "teaching.judge", match: (s) => s.startsWith("You are a tutor in an ongoing conversation"),
    reply: ({ input }) => ({ passed: String(input.learnerAnswer || "").trim().length >= 4, feedback: "预览判定：回答长度足够即视为通过。" }) },
  // 用自己的话讲一遍 (lib/teaching.js checkRetell): an explanation of 20 characters or more is clear; a shorter one misses a part. Never echoes the words.
  { name: "teaching.retell", match: (s) => s.startsWith("The learner explains a study point in their own words."),
    reply: ({ input }) => {
      const english = input.language === "en", clear = String(input.learnerExplanation || "").trim().length >= 20;
      return { passed: clear, right: [english ? "Preview: you named what the point is about." : "预览：说出了这个知识点讲的是什么。"],
        missed: clear ? [] : [english ? "Preview: say when it applies, too." : "预览：还要说出它在什么条件下成立。"], wrong: [], cite: input.citations > 0 ? 0 : null };
    } },
  // Guided workflow (AI 带学): choose material, write a lesson, review it, read a retelling.
  { name: "workflow.pick", match: (s) => s.startsWith("You choose study material"),
    reply: ({ input }) => ({ keys: (input.topics || []).slice(0, 6).map((t) => t.key), title: String(input.goal || "").slice(0, 20) }) },
  { name: "workflow.teach", match: (s) => /^You are a careful (Chinese )?tutor writing/.test(s),
    reply: ({ input, english }) => {
      const source = (input.evidence || [])[0];
      const quote = source ? String(source.text).slice(0, 36).trim() : "";
      const points = (input.cards || []).slice(0, 4).map((c) => `- **${c.topic || (english ? "Key point" : "要点")}**: ${String(c.answer || c.explanation || "").slice(0, 80)}`).join("\n");
      let markdown = english
        ? `## Start from a concrete situation\n\nA preview lesson (no real model was called). For “${input.topic}”, imagine a team that has to make a decision, then look at which problem each idea solves. ${"First name the tension it resolves, then see how it works, and finally check when it applies and what is easily confused. ".repeat(4)}\n\n## Key points\n\n${points}\n\n## Step by step\n\n${"A constructed example: confirm the premise holds, follow each intermediate step to the result, then compare the conclusion with the conditions to see that none is missing. ".repeat(4)}\n\n## Boundaries and pitfalls\n\n${"When the conditions do not hold the conclusion fails; a common mistake is to remember the conclusion without its premise. ".repeat(3)}`
        : `## 从一个具体场景开始\n\n预览用的演示讲解（未调用真实模型）。围绕「${input.topic}」，先想象一个团队要做决定的场景，再看每个概念解决什么问题。${"我们先说清它要解决的矛盾，再看它如何运作，最后检查适用条件和容易混淆的地方。".repeat(4)}\n\n## 关键要点\n\n${points}\n\n## 一步一步推演\n\n${"这是为说明机制构造的例子：先确认前提是否成立，再看中间每一步如何得到结果，最后对照结论检查是否遗漏条件。".repeat(4)}\n\n## 边界与易错点\n\n${"条件不满足时结论不成立；常见误区是只记结论不记前提。".repeat(3)}`;
      // Lessons must be substantial (at least 600 characters) even without cards.
      const filler = english ? " Check the premise before applying the rule." : "应用规则之前，先检查前提是否成立。";
      while (markdown.length < 720) markdown += filler;
      return { markdown, citations: quote.length >= 8 ? [{ sourceId: source.sourceId, quote }] : [] };
    } },
  { name: "workflow.teach.review", match: (s) => /^Independently review this (Chinese )?learning article/.test(s),
    reply: () => ({ grounded: true, coherent: true, explained: true, example: true, boundaries: true, issues: [] }) },
  { name: "workflow.retelling", match: (s) => s.includes("reading a learner's retelling"),
    reply: ({ input, english }) => {
      const short = String(input.retelling || "").length < 40;
      return english
        ? { covered: ["Stated the role of the core idea"], missing: short ? ["Did not say when it holds", "No concrete example"] : [],
          question: "If the premise did not hold, would the conclusion still be the same?", suggestion: short ? "revisit" : "continue",
          note: short ? "Right direction — add the conditions and an example to complete it." : "A complete retelling; you can continue." }
        : { covered: ["说出了核心概念的作用"], missing: short ? ["没有说明它在什么条件下成立", "缺少一个具体例子"] : [],
          question: "如果前提不成立，结论还会一样吗？", suggestion: short ? "revisit" : "continue",
          note: short ? "方向是对的，再把条件和例子补上会更完整。" : "讲得很完整，可以继续。" };
    } },
  { name: "skeleton", match: (s) => s.startsWith("You design a knowledge skeleton"),
    reply: ({ input, english }) => {
      // One station per topic, its cards hanging below: enough to draw a spine.
      const none = english ? "Uncategorized" : "未分类";
      const topics = [...new Set((input.cards || []).map((c) => c.topic || none))].slice(0, 6);
      const nodes = topics.flatMap((topic, i) => {
        const cards = input.cards.filter((c) => (c.topic || none) === topic).slice(0, 4);
        return [{ id: `t${i}`, term: topic, meaning: english ? `Preview skeleton (no real model): the “${topic}” station.` : `预览用的演示骨架（未调用真实模型）：「${topic}」这一站。`, cards: cards.map((c) => c.cardId) },
          ...cards.map((c, j) => ({ id: `t${i}c${j}`, parent: `t${i}`, term: String(c.answer || c.prompt).slice(0, 30) || `${english ? "Point" : "要点"} ${j + 1}`,
            meaning: String(c.explanation || c.answer || "").slice(0, 120) || (english ? "Demo point." : "演示要点。"), cards: [c.cardId] }))];
      });
      const relations = topics.slice(1).map((_, i) => ({ from: `t${i}`, to: `t${i + 1}`, type: "prerequisite" }));
      return english
        ? { title: `How ${topics[0] || "this scope"} fits together`, overview: "Preview skeleton: topics ordered from foundations to application.", nodes, relations }
        : { title: `${topics[0] || "本次范围"}的脉络`, overview: "预览用的演示骨架：按主题从基础到应用排成一条主线。", nodes, relations };
    } },
  // Card follow-up teacher (追问).
  { name: "card.followup", match: (s) => s.includes("学习卡片的追问老师") || s.includes("follow-up tutor for a study card"),
    reply: ({ input, english }) => english
      ? (input.question
        ? { question: `On ${input.card.topic || "this concept"}: ${input.question}`, answer: `For this card: ${input.card.explanation}\n\nSupplemental note: try applying it to one concrete scenario to verify your understanding.` }
        : { questions: [`Can ${input.card.topic || "this concept"} be illustrated with a concrete example?`, "What is this concept most easily confused with?", "How should this rule be applied in a new scenario?"] })
      : (input.question
        ? { question: `关于${input.card.topic}：${input.question}`, answer: `结合本题：${input.card.explanation}\n\n补充说明：可以用一个具体场景检查自己是否理解。` }
        : { questions: [`${input.card.topic}可以用一个例子说明吗？`, "这个概念最容易和什么混淆？", "换一个场景时，应该怎样运用这个规则？"] }) },
  // Coach tasks are told apart by their task text.
  { name: "coach.nudge", match: (_s, input) => /刚答错|掌握程度自评|answered this question incorrectly|self-assessment rating/.test(String(input.task || "")),
    reply: ({ input, english }) => {
      const topic = input.card?.topic || (english ? "this concept" : "这个概念");
      return english
        ? { point: `Who owns which responsibility in "${topic}"${input.earlier?.length ? " (another angle)" : ""}`,
          explain: `Separate responsibilities before checking the options: ${String(input.card?.answer || "").slice(0, 80)}. For example, whoever stores history need not inspect snapshot internals.`,
          check: { q: "Does the history manager need to read inside the snapshot?", options: ["Yes", "No"], answer: 1, why: "It only keeps opaque snapshots." } }
        : { point: `「${topic}」里谁负责什么${input.earlier?.length ? "（换个角度）" : ""}`,
          explain: `先分清职责再看选项：${String(input.card?.answer || "").slice(0, 40)}。比如保存历史的人不需要知道快照里装了什么。`,
          check: { q: "管理历史的对象需要读取快照内部吗？", options: ["需要", "不需要"], answer: 1, why: "它只保管不透明的快照。" } };
    } },
  { name: "coach.confused", match: (_s, input) => /仍然不懂|still confused/.test(String(input.task || "")),
    reply: ({ english }) => ({ explain: english
      ? "Think of a snapshot as a sealed envelope: the archivist only files envelopes in order, and only the sender opens them."
      : "把快照想成封好的信封：保管员只负责按顺序存放信封，只有写信的人能拆开。" }) },
  { name: "coach.rewrite", match: (_s, input) => /反馈标签|learner feedback tags/.test(String(input.task || "")),
    reply: ({ input, english }) => {
      const card = input.card || {}, patch = {};
      if (Array.isArray(card.options) && input.tags?.some((t) => /选项|解析|distractors|explanation/i.test(t)))
        patch.options = card.options.map((o) => ({ id: o.id, explanation: english
          ? `${o.correct ? "Correct" : "Incorrect"}: ${o.why || o.text} (updated based on feedback)`
          : `${o.correct ? "正确" : "错误"}：${o.why || o.text}（已按反馈写得更具体）` }));
      if (input.tags?.some((t) => /题干太空|Stem too vague/i.test(t)))
        patch.prompt = english ? `${card.prompt} (Answer based on the responsibility split in the stem.)` : `${card.prompt}（请结合题目给出的职责划分作答）`;
      return { patch, summary: Object.keys(patch).length
        ? (english ? "Clarified stem conditions and refined option explanations" : "补足了题干条件并逐项重写解析")
        : (english ? "Checked against source: original answer is accurate" : "核对原文后答案无误") };
    } },
  { name: "coach.prepare", match: (_s, input) => /为每个 target|Write 1 new card for each target/.test(String(input.task || "")),
    reply: ({ input, english, nextNumber }) => {
      const text = input.evidence?.[0]?.text || "", sourceId = input.evidence?.[0]?.sourceId;
      const quote = text.slice(0, Math.min(text.length, 60));
      return { cards: (input.targets || []).map((t, i) => {
        const n = nextNumber();
        const en = english || /english|^en\b/i.test(String(t.language || ""));
        return en
          ? { target: t.target, kind: t.kind, topic: t.card.topic, objective: `Apply ${t.card.topic} in a concrete scenario (variant ${i + 1} · #${n})`,
            prompt: `When building undo support for an editor (variant ${i + 1} · #${n}), which role should store history without inspecting snapshot contents?`,
            answer: "The role managing history", hint: "Consider who actually needs to inspect snapshot state.",
            explanation: "Keeping history and reading snapshot state are separate responsibilities so encapsulation stays intact.",
            misconception: "Assuming the history keeper must read snapshot internals.", citations: sourceId ? [{ sourceId, quote }] : [],
            ...(t.kind === "flashcard" ? {} : { options: [
              { id: "a", text: "History caretaker", correct: true, explanation: "It stores snapshots without inspecting their contents." },
              { id: "b", text: "Snapshot object itself", correct: false, explanation: "The snapshot holds state data rather than managing history." },
              { id: "c", text: "UI rendering layer", correct: false, explanation: "Rendering is unrelated to state history management." }] }) }
          : { target: t.target, kind: t.kind, topic: t.card.topic, objective: `在具体场景中应用 ${t.card.topic}（变式 ${i + 1} · #${n}）`,
            prompt: `某团队在做编辑器撤销功能时（变式 ${i + 1} · #${n}），应当让哪个角色保存历史而不读取快照内容？`,
            answer: "负责保管历史的角色", hint: "想想谁需要知道快照里有什么。", explanation: "保管历史与读取内容是两种职责，分开可以保持封装。",
            misconception: "以为保存历史就必须理解快照结构。", citations: sourceId ? [{ sourceId, quote }] : [],
            ...(t.kind === "flashcard" ? {} : { options: [
              { id: "a", text: "历史保管者", correct: true, explanation: "它只存放快照，不读取内容。" },
              { id: "b", text: "快照对象本身", correct: false, explanation: "快照是被保存的数据，不管理历史。" },
              { id: "c", text: "界面渲染层", correct: false, explanation: "渲染层与状态保存无关。" }] }) };
      }) };
    } },
  { name: "coach.debrief", match: (_s, input) => /本轮指标|round's metrics/.test(String(input.task || "")),
    reply: ({ input, english }) => {
      const m = input.metrics || {};
      // Nothing graded (flashcards, self-rated answers): there is no rate, so the clause is left out rather than printed as "null%".
      if (english) {
        const rate = Number.isFinite(m.accuracy) ? `, ${m.accuracy}% accuracy` : "";
        return { headline: m.lowShare >= 70 ? "Concepts look solid — put them into practice next" : "Almost there on the weak spots",
          why: `Of ${m.answered} questions this round, ${m.lowShare}% were concept questions${rate}.`, next: input.defaultNext,
          summary: `Goal: ${input.learner?.goal || "Unset"}; prefers focused practice; high share of concept contrast, lighter on application.` };
      }
      const rate = Number.isFinite(m.accuracy) ? `，正确率 ${m.accuracy}%` : "";
      return { headline: m.lowShare >= 70 ? "概念会了，别停在纸上谈兵" : "薄弱点就差临门一脚",
        why: `本轮 ${m.answered} 题里 ${m.lowShare}% 是概念题${rate}。`, next: input.defaultNext,
        summary: `目标：${input.learner?.goal || "未设定"}；偏好快速刷题；概念辨析占比高，应用分析练得少。` };
    } },
];

/** Names of the prompt families the fake understands (for docs and tests). */
export const FAKE_MODEL_HANDLERS = Object.freeze(HANDLERS.map((handler) => handler.name));

/**
 * @param {{ latencyMs?: number, generationLatencyMs?: number, log?: object[], usage?: boolean }} options
 *   latencyMs delays every call; generationLatencyMs (default latencyMs) delays the
 *   plan/author/review stages so job progress is visible. Delays honour the abort signal.
 *   usage: report token usage after every reply, as a provider does through modelCompletion: DSH's
 *   estimate of the prompt and the reply, the system prompt served from cache once it has been seen.
 */
export function createFakeModel({ latencyMs = 0, generationLatencyMs = latencyMs, log = [], usage = false } = {}) {
  let counter = 0;
  const seenSystems = new Set();
  const report = (system, prompt, reply) => {
    const cached = seenSystems.has(system) ? dshSystemTokens(system) : 0;
    seenSystems.add(system);
    const prompted = dshSystemTokens(system) + dshUserTokens(prompt);
    reportUsage({ uncachedInputTokens: Math.max(0, prompted - cached), cacheReadTokens: cached, cacheWriteTokens: 0,
      outputTokens: Math.max(1, dshUserTokens(reply) - 8) }, { calls: 1 });
  };
  const nextNumber = () => ++counter;
  return async function fakeComplete(system, prompt, options = {}) {
    const input = data(prompt);
    const handler = HANDLERS.find((entry) => entry.match(stageSystem(system, prompt), input, prompt));
    log.push({ system, prompt, handler: handler?.name || null, stage: options?.stage });
    await wait(handler?.slow ? (handler.name === "generation.review" ? Math.round(generationLatencyMs / 2) : generationLatencyMs) : latencyMs,
      options?.signal);
    if (!handler) { if (usage) report(system, prompt, "{}"); return "{}"; }
    const value = handler.reply({ system, prompt, input, english: englishSession(system), nextNumber });
    const reply = handler.text ? value : JSON.stringify(value);
    if (usage) report(system, prompt, reply);
    return reply;
  };
}

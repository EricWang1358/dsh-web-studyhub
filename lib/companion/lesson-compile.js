import { norm, quoteFound, validateDeck } from '../domain.js';
import { inferLessonLanguage } from '../companion-template/validate.js';
import { clip, detokenizeLesson, isHandsOnDrillBlock, primaryInteractiveSlide } from './lesson-data.js';

function normalizeDrillCriteria(rawList, isEn) {
  const cleaned = [];
  for (const raw of Array.isArray(rawList) ? rawList : []) {
    if (typeof raw === 'string') {
      const txt = raw.trim();
      if (txt) cleaned.push({ descriptor: txt, keyPoints: [txt] });
    } else if (raw && typeof raw === 'object') {
      const desc = String(raw.descriptor || raw.text || raw.label || '').trim();
      if (!desc) continue;
      const kp = Array.isArray(raw.keyPoints) && raw.keyPoints.length
        ? raw.keyPoints.map(x => String(x || '').trim()).filter(Boolean)
        : [desc];
      cleaned.push({
        label: raw.label ? String(raw.label).trim() : '',
        marks: Number.isFinite(raw.marks) && raw.marks > 0 ? raw.marks : 2,
        descriptor: desc,
        keyPoints: kp.length ? kp : [desc],
      });
    }
  }
  const capped = cleaned.slice(0, 4);
  if (capped.length === 1) {
    const fallbackDesc = isEn
      ? 'Verify boundary conditions and invariants hold without regressions'
      : '核验边界条件与核心状态不变量，确保无回归漏洞';
    capped.push({ descriptor: fallbackDesc, keyPoints: [fallbackDesc] });
  }
  return capped.map((item, idx) => ({
    id: `c${idx + 1}`,
    label: item.label || (isEn ? `Criterion ${idx + 1}` : `验收项 ${idx + 1}`),
    marks: item.marks || 2,
    descriptor: item.descriptor,
    keyPoints: item.keyPoints,
  }));
}

/** Project a `studyhub-lesson/1` JSON into a complete structured Markdown Source with `# [Slide N]` anchors and verbatim quotes. */
export function projectLessonSource(rawLesson, { companionId, course, provenance = 'independent-source' }) {
  const lesson = detokenizeLesson(rawLesson);
  const isEn = inferLessonLanguage(lesson) === 'en';
  const sep = isEn ? ': ' : '：';
  const lines = [`# ${lesson.title}`];
  if (lesson.lead) lines.push('', lesson.lead);
  if (Array.isArray(lesson.needs) && lesson.needs.length) {
    lines.push('', isEn ? '## Prerequisites' : '## Prerequisites / 前置基础', ...lesson.needs.map(item => `- ${item}`));
  }
  if (Array.isArray(lesson.after) && lesson.after.length) {
    lines.push('', isEn ? '## Learning Outcomes' : '## Learning Outcomes / 学习目标', ...lesson.after.map(item => `- ${item}`));
  }
  if (lesson.terms && typeof lesson.terms === 'object' && Object.keys(lesson.terms).length) {
    lines.push('', isEn ? '## Glossary' : '## Glossary / 核心术语');
    for (const [term, def] of Object.entries(lesson.terms)) {
      lines.push(`- **${term}**${sep}${def}`);
    }
  }

  const predictById = new Map();

  for (const [index, slide] of (lesson.slides || []).entries()) {
    lines.push('', `## [Slide ${index + 1}] ${slide.title}`);
    if (slide.bridge) lines.push(slide.bridge);
    for (const block of slide.blocks || []) {
      if (block.say) lines.push(block.say);
      if (block.key) lines.push(`> ${block.key}`);
      if (block.t === 'text' && block.md) lines.push(block.md);
      if (block.t === 'points' && Array.isArray(block.items)) lines.push(...block.items.map(it => `- ${it}`));
      if (block.t === 'callout') lines.push(`**${block.title}**${sep}${block.md}`);
      if (block.t === 'recall' && Array.isArray(block.items)) {
        for (const it of block.items) {
          const ansText = Array.isArray(it.options) && Number.isInteger(it.answer) ? (it.options[it.answer] || '') : '';
          lines.push(`- **${it.have || (isEn ? 'Warm-up' : '前置热身')}**${sep}${it.q}${ansText ? ` → ${ansText}` : ''}${it.why ? ` (${it.why})` : ''}`);
        }
      }
      if (block.t === 'scene') {
        lines.push(block.story);
        for (const pair of block.map || []) lines.push(`- ${pair.scene} → ${pair.code || pair.model || ''}${sep}${pair.say || ''}`);
      }
      if (block.t === 'predict') {
        if (block.id) predictById.set(block.id, block);
        lines.push(`**${isEn ? 'Prediction' : '先猜一猜'}**${sep}${block.q}`);
        for (const [oIdx, optText] of (block.options || []).entries()) {
          lines.push(`- (${String.fromCharCode(65 + oIdx)}) ${optText}`);
        }
      }
      if (block.t === 'reveal') {
        const pred = predictById.get(block.of);
        const actual = pred && Array.isArray(pred.options) && Number.isInteger(pred.answer) ? pred.options[pred.answer] : '';
        if (actual) lines.push(`**${isEn ? 'Actual Outcome' : '揭晓结果'}**${sep}${actual}`);
      }
      if ((block.t === 'code' || block.t === 'spot' || block.t === 'inside') && block.source) {
        if (block.t === 'spot' && block.q) {
          lines.push(`**${isEn ? 'Flaw Check' : '找茬焦点'}**${sep}${block.q}`);
        }
        lines.push('```' + (block.lang || 'text'), String(block.source).trimEnd(), '```');
        for (const step of block.walk || []) if (step.say) lines.push(`- ${step.label ? `[${step.label}] ` : ''}${step.say}`);
        if (block.t === 'spot') {
          const srcLines = String(block.source).split('\n');
          const targets = (block.answerLines || [])
            .filter(ln => Number.isInteger(ln) && ln >= 1 && ln <= srcLines.length)
            .map(ln => `L${ln}: ${srcLines[ln - 1].trim()}`);
          if (targets.length) {
            lines.push(`- **${isEn ? 'Flawed Step' : '问题行定位'}** (${targets.join(' | ')})${block.found ? `${sep}${block.found}` : ''}`);
          } else if (block.found) {
            lines.push(block.found);
          }
          if (block.hint) lines.push(`- **${isEn ? 'Hint' : '排查提示'}**${sep}${block.hint}`);
        } else if (block.found) {
          lines.push(block.found);
        }
      }
      if (block.t === 'lanes') {
        for (const step of block.steps || []) lines.push(`- [${block.lanes?.[step.lane] || step.lane}] ${step.text}${sep}${step.say || ''}`);
        if (block.verdict) lines.push(`**${isEn ? 'Verdict' : '结论'}**${sep}${block.verdict}`);
      }
      if (block.t === 'sandbox') {
        if (block.caption) lines.push(block.caption);
        for (const k of block.knobs || []) {
          lines.push(`- **${k.label || k.id}**${sep}[${k.min}, ${k.max}] (default ${k.default ?? k.min}${k.unit ? ` ${k.unit}` : ''})`);
        }
        for (const pr of block.presets || []) {
          if (pr?.label && pr?.values && typeof pr.values === 'object') {
            const summary = Object.entries(pr.values).map(([k, v]) => `${k}=${v}`).join(', ');
            if (summary) lines.push(`- **${pr.label}**${sep}${summary}`);
          }
        }
        for (const s of block.series || []) {
          const formula = s.expr || (s.xExpr && s.yExpr ? `(${s.xExpr}, ${s.yExpr})` : '');
          if (formula) lines.push(`- **${s.label || s.id}**${sep}\`${formula}\``);
        }
        if (block.threshold && block.threshold.value !== undefined) {
          lines.push(`- **${block.threshold.label || (isEn ? 'Threshold' : '参考阈值')}**${sep}${block.threshold.value}`);
        }
        for (const step of block.walk || []) if (step.say) lines.push(`- ${step.say}`);
      }
      if (block.t === 'matrix') {
        for (const sc of block.scenarios || []) {
          lines.push(`### ${sc.title}`, sc.prompt);
          for (const [i, fw] of (block.frameworks || []).entries()) {
            const cell = sc.cells?.[i];
            if (cell) {
              lines.push(isEn
                ? `- **${fw.name}** (${cell.verdict || cell.badge || ''}): ${cell.why || ''}`
                : `- **${fw.name}**（${cell.verdict || cell.badge || ''}）：${cell.why || ''}`);
            }
          }
        }
      }
      if (block.t === 'schematic') {
        const nodeLabels = new Map();
        for (const node of block.nodes || []) {
          nodeLabels.set(node.id, node.label || node.id);
          const sub = node.sub ? ` (${node.sub})` : '';
          const detail = node.detail ? `${sep}${node.detail}` : '';
          lines.push(`- **${node.label || node.id}**${sub}${detail}`);
        }
        for (const edge of block.edges || []) {
          const fromLabel = nodeLabels.get(edge.from) || edge.from;
          const toLabel = nodeLabels.get(edge.to) || edge.to;
          lines.push(`- ${fromLabel} → ${toLabel}${edge.label ? ` [${edge.label}]` : ''}`);
        }
        for (const step of block.walk || []) {
          const stateNotes = step.states && typeof step.states === 'object'
            ? Object.entries(step.states).map(([nid, val]) => `${nodeLabels.get(nid) || nid}=${val}`).join(', ')
            : '';
          if (step.say || stateNotes) {
            lines.push(`- ${step.say || ''}${stateNotes ? ` (${stateNotes})` : ''}`.trim());
          }
        }
      }
      if (block.t === 'choose') {
        for (const opt of block.options || []) lines.push(`- **${opt.name}**${sep}${opt.solves} | ${opt.cost} | ${opt.when}`);
        if (block.rule) lines.push(`**${isEn ? 'Decision Rule' : '选择判准'}**${sep}${block.rule}`);
      }
      if (block.t === 'decide') {
        lines.push(`**${isEn ? 'Decision Question' : '决策问题'}**${sep}${block.q}`);
        for (const br of block.branches || []) {
          lines.push(`- ${br.when} → **${br.pick}**${br.eg ? ` (${br.eg})` : ''}`);
        }
      }
      if (block.t === 'cases') {
        for (const it of block.items || []) {
          const pickedTool = Array.isArray(block.tools) && Number.isInteger(it.answer) ? (block.tools[it.answer] || '') : '';
          lines.push(`- **${isEn ? 'Case' : '实战场景'}**${sep}${it.text} → **${pickedTool}** — ${it.why || ''}`);
        }
      }
      if (isHandsOnDrillBlock(block)) {
        const drillPrompt = String(block.prompt || block.goal || block.mission || '').trim();
        lines.push(`**${isEn ? 'Hands-On Task' : '动手任务'}**${block.title ? ` (${block.title})` : ''}${sep}${drillPrompt}`);
        for (const rawCrit of (block.criteria || block.steps || block.points || [])) {
          const critText = typeof rawCrit === 'string' ? rawCrit.trim() : String(rawCrit?.descriptor || rawCrit?.text || rawCrit?.label || '').trim();
          if (critText) lines.push(`- ${isEn ? 'Criterion' : '验收标准'}${sep}${critText}`);
        }
        const sol = String(block.solution || block.model || block.goodCode || '').trim();
        if (sol) lines.push(`**${isEn ? 'Reference Verification' : '参考核验要点'}**${sep}${sol}`);
      }
      if (block.t === 'name') {
        lines.push(`**${block.term}**${block.alias ? ` (${block.alias})` : ''}${sep}${block.oneLine}`);
        for (const q of block.asked || []) lines.push(`- ${isEn ? 'Follow-up' : '常见追问'}${sep}${q}`);
      }
      if (block.t === 'quiz') {
        const qText = block.q || block.question || block.prompt || '';
        const quizList = Array.isArray(block.options) ? block.options : Array.isArray(block.choices) ? block.choices : [];
        lines.push(`**${isEn ? 'Self-Check' : '自测问题'}**${sep}${qText}`);
        for (const [oIdx, opt] of quizList.entries()) {
          const isRight = typeof opt === 'object' && opt
            ? (opt.ok === true || opt.correct === true || (Number.isInteger(block.answer) && block.answer === oIdx))
            : (Number.isInteger(block.answer) && block.answer === oIdx);
          const optText = typeof opt === 'string' ? opt : (opt?.text || opt?.label || '');
          const optWhy = (typeof opt === 'object' && opt ? (opt.why || opt.feedback || opt.explanation) : '') || block.why || block.explanation || '';
          const tag = isRight ? (isEn ? '[Correct]' : '[正确]') : (isEn ? '[Distractor]' : '[干扰项]');
          lines.push(`- ${tag} ${optText}${optWhy ? ` — ${optWhy}` : ''}`);
        }
      }
      if (block.t === 'say') {
        lines.push(`**${isEn ? 'Oral Synthesis' : '口述演练'}**${sep}${block.prompt}`);
        for (const pt of block.points || []) lines.push(`- ${isEn ? 'Key point' : '要点'}${sep}${pt}`);
        if (block.model || block.sample) lines.push(`**${isEn ? 'Model Answer' : '参考表达'}**${sep}${block.model || block.sample}`);
      }
      if (block.t === 'cards') {
        for (const c of block.items || []) {
          lines.push(isEn ? `- **Q: ${c.q}** A: ${c.a}` : `- **Q：${c.q}** A：${c.a}`);
        }
      }
    }
  }

  const text = lines.join('\n').trim();
  const targetCourse = course || lesson.course || '';
  return {
    id: `src-companion-${companionId}`,
    title: lesson.title,
    text,
    format: 'md',
    provenance,
    companionId,
    ...(targetCourse ? { courses: [targetCourse] } : {}),
  };
}

export function safeQuoteFrom(sourceText, candidates) {
  for (const candidate of candidates) {
    const clean = String(candidate || '').trim();
    if (clean.length >= 12 && quoteFound(sourceText, clean)) return clean.slice(0, 260);
  }
  const fallback = sourceText.split('\n').find(line => line.trim().length >= 16 && !line.startsWith('#')) || sourceText.slice(0, 120);
  return fallback.trim().slice(0, 240);
}

/**
 * Deterministically compile `take` (`cards`), `check` (`quiz`), `say` (`open`),
 * ADR-8 `workshop`/`try` hands-on drills (`task`), and opt-in `cases` scenario items into validated StudyHub cards.
 */
export function compileLessonCards(rawLesson, { source, companionId, grounded = true, includeCaseCards } = {}) {
  const lesson = detokenizeLesson(rawLesson);
  const isEn = inferLessonLanguage(lesson) === 'en';
  const emitCaseCards = Boolean(includeCaseCards ?? lesson.includeCaseCards);
  const cards = [];
  const usedObjectives = new Set();
  const usedPrompts = new Set();
  const visualRef = primaryInteractiveSlide(lesson, isEn ? 'en' : 'zh');
  const topic = clip(lesson.slides?.flatMap(s => s.blocks || []).find(b => b?.t === 'name')?.term || lesson.title, 60);
  const commonMisconception = lesson.slides?.flatMap(s => s.blocks || []).find(b => b?.t === 'predict')
    ? (isEn
      ? 'Relying on surface intuition without checking boundary interleavings or hidden assumptions.'
      : '仅凭表面直觉下结论，忽略了边界条件、交错时序或隐含前提。')
    : (isEn ? 'Confusing sufficient conditions with necessary conditions.' : '容易混淆适用边界与底层约束条件。');

  const uniqueObj = base => {
    let candidate = clip(base, 140);
    let n = 2;
    while (usedObjectives.has(norm(candidate))) candidate = `${clip(base, 125)} (${n++})`;
    usedObjectives.add(norm(candidate));
    return candidate;
  };

  let takeIndex = 0;
  let checkIndex = 0;
  let sayIndex = 0;
  let taskIndex = 0;
  let caseIndex = 0;

  for (const [sIdx, slide] of (lesson.slides || []).entries()) {
    const slideNum = sIdx + 1;
    const decideOnSlide = (slide.blocks || []).find(b => b?.t === 'decide' && Array.isArray(b.branches));

    for (const block of slide.blocks || []) {
      if (block.t === 'cards' && Array.isArray(block.items)) {
        for (const item of block.items) {
          const prompt = String(item.q || '').trim();
          const answer = String(item.a || '').trim();
          if (!prompt || !answer || usedPrompts.has(norm(prompt))) continue;
          usedPrompts.add(norm(prompt));
          const quote = safeQuoteFrom(source.text, [`Q: ${prompt}** A: ${answer}`, `Q：${prompt}** A：${answer}`, answer, prompt]);
          cards.push({
            id: `shc-${companionId}-take-${takeIndex}`,
            kind: 'flashcard',
            topic,
            objective: uniqueObj(isEn ? `[${lesson.title} · Key ${takeIndex + 1}] ${prompt}` : `[${lesson.title} · 带走卡 ${takeIndex + 1}] ${prompt}`),
            prompt,
            answer,
            hint: isEn ? `Recall the mechanism demonstrated on ${visualRef.label}.` : `回想「${visualRef.label}」里演示的关键机制与边界。`,
            explanation: isEn ? `Core takeaway from "${lesson.title}" (Slide ${slideNum}).` : `来自交互伴学课《${lesson.title}》第 ${slideNum} 页的核心带走结论。`,
            misconception: commonMisconception,
            citations: [{ sourceId: source.id, quote }],
            companionRef: { companionId, anchor: visualRef.anchor, slide: visualRef.slide, label: visualRef.label, slot: `take:${takeIndex}` },
            grounded,
          });
          takeIndex++;
        }
      } else if (block.t === 'quiz' && (Array.isArray(block.options) || Array.isArray(block.choices))) {
        const rawList = Array.isArray(block.options) ? block.options : block.choices;
        if (rawList.length < 3 || rawList.length > 6) continue;
        const prompt = String(block.q || block.question || block.prompt || '').trim();
        if (!prompt || usedPrompts.has(norm(prompt))) continue;
        const rawOpts = rawList.slice(0, 6);
        const isOptRight = (o, idx) => (typeof o === 'object' && o ? (o.ok === true || o.correct === true) : false)
          || (Number.isInteger(block.answer) && block.answer === idx);
        const correctCount = rawOpts.filter((o, idx) => isOptRight(o, idx)).length;
        if (correctCount !== 1) continue;
        const optTexts = new Set();
        const options = rawOpts.map((opt, idx) => {
          const right = isOptRight(opt, idx);
          let txt = String(typeof opt === 'string' ? opt : (opt?.text || opt?.label || '')).trim();
          while (optTexts.has(norm(txt))) txt = `${txt} (${idx + 1})`;
          optTexts.add(norm(txt));
          const whyText = (typeof opt === 'object' && opt ? (opt.why || opt.feedback || opt.explanation) : '') || block.why || block.explanation || '';
          return {
            id: String.fromCharCode(97 + idx),
            text: txt,
            correct: right,
            explanation: String(whyText || (right ? 'Correct' : 'Incorrect')).trim(),
          };
        });
        const winner = options.find(o => o.correct);
        usedPrompts.add(norm(prompt));
        const quote = safeQuoteFrom(source.text, [`Self-Check**: ${prompt}`, `自测问题**：${prompt}`, winner.explanation, prompt]);
        cards.push({
          id: `shc-${companionId}-check-${checkIndex}`,
          kind: 'quiz',
          topic,
          objective: uniqueObj(isEn ? `[${lesson.title} · Check ${checkIndex + 1}] ${prompt}` : `[${lesson.title} · 边界自测 ${checkIndex + 1}] ${prompt}`),
          prompt,
          answer: winner.text,
          options,
          hint: isEn ? `Think back to the boundary case on ${visualRef.label}.` : `结合「${visualRef.label}」里的反例边界来排除干扰项。`,
          explanation: winner.explanation,
          misconception: options.find(o => !o.correct)?.explanation || commonMisconception,
          citations: [{ sourceId: source.id, quote }],
          companionRef: { companionId, anchor: `#${slideNum}`, slide: slideNum, label: isEn ? `Slide ${slideNum} · Check` : `第 ${slideNum} 页 · 边界小测`, slot: `check:${checkIndex}` },
          grounded,
        });
        checkIndex++;
      } else if (block.t === 'say' && Array.isArray(block.points) && block.points.length >= 2) {
        const prompt = String(block.prompt || '').trim();
        const answer = String(block.model || block.sample || '').trim();
        if (!prompt || !answer || usedPrompts.has(norm(prompt))) continue;
        usedPrompts.add(norm(prompt));
        const pts = block.points.slice(0, 6).map(p => String(p).trim()).filter(Boolean);
        const marks = pts.length * 2;
        const rubricCriteria = pts.map((pt, idx) => ({
          id: `c${idx + 1}`,
          label: isEn ? `Point ${idx + 1}` : `要点 ${idx + 1}`,
          marks: 2,
          descriptor: pt,
          keyPoints: [pt],
        }));
        const rubric = pts.map((pt, idx) => `${idx + 1}. ${pt}`).join('\n');
        const quote = safeQuoteFrom(source.text, [`Oral Synthesis**: ${prompt}`, `口述演练**：${prompt}`, answer, pts[0]]);
        cards.push({
          id: `shc-${companionId}-say-${sayIndex}`,
          kind: 'open',
          topic,
          objective: uniqueObj(isEn ? `[${lesson.title} · Oral Synthesis] ${prompt}` : `[${lesson.title} · 开口讲透] ${prompt}`),
          prompt,
          answer,
          marks,
          rubric,
          rubricCriteria,
          hint: isEn ? `Cover all ${pts.length} structural links from cause to trade-off.` : `按「现象 → 底层原因 → 解决方案与取舍」覆盖 ${pts.length} 个得分点。`,
          explanation: answer,
          misconception: commonMisconception,
          citations: [{ sourceId: source.id, quote }],
          companionRef: { companionId, anchor: visualRef.anchor, slide: visualRef.slide, label: visualRef.label, slot: `say:${sayIndex}` },
          grounded,
        });
        sayIndex++;
      } else if (isHandsOnDrillBlock(block)) {
        const rawPrompt = String(block.prompt || block.goal || block.mission || '').trim();
        const blockTitle = String(block.title || '').trim();
        const prompt = blockTitle && !rawPrompt.includes(blockTitle)
          ? `[${blockTitle}] ${rawPrompt}`
          : rawPrompt;
        if (!prompt || usedPrompts.has(norm(prompt))) continue;

        const rubricCriteria = normalizeDrillCriteria(block.criteria || block.steps || block.points, isEn);
        if (!rubricCriteria.length) continue;

        const marks = rubricCriteria.reduce((sum, c) => sum + c.marks, 0);
        const rubric = rubricCriteria.map((c, idx) => `${idx + 1}. ${c.label}${isEn ? ': ' : '：'}${c.descriptor}`).join('\n');
        const answer = String(block.solution || block.model || block.goodCode || rubricCriteria.map(c => c.keyPoints[0]).join(isEn ? '; ' : '；')).trim();
        if (!answer) continue;

        let hint = isEn
          ? `Inspect Slide ${slideNum} (${clip(slide.title, 32)}) and verify each acceptance criterion statically.`
          : `打开第 ${slideNum} 页「${clip(slide.title, 24)}」，逐条对照验收标准检查实现细节。`;
        if (norm(hint) === norm(answer)) hint = `${hint} (${rubricCriteria.length})`;

        usedPrompts.add(norm(prompt));
        const quote = safeQuoteFrom(source.text, [rawPrompt, rubricCriteria[0].descriptor, answer]);
        cards.push({
          id: `shc-${companionId}-task-${taskIndex}`,
          kind: 'task',
          topic: clip(blockTitle || topic, 60),
          objective: uniqueObj(isEn ? `[${lesson.title} · Hands-On ${taskIndex + 1}] ${prompt}` : `[${lesson.title} · 动手任务 ${taskIndex + 1}] ${prompt}`),
          prompt,
          answer,
          marks,
          rubric,
          rubricCriteria,
          hint,
          explanation: answer,
          misconception: String(block.misconception || block.pitfall || commonMisconception).trim(),
          citations: [{ sourceId: source.id, quote }],
          companionRef: {
            companionId,
            anchor: `#${slideNum}`,
            slide: slideNum,
            label: isEn ? `Slide ${slideNum} · Hands-On Task` : `第 ${slideNum} 页 · 动手实操`,
            slot: `task:${taskIndex}`,
          },
          grounded,
        });
        taskIndex++;
      } else if (
        emitCaseCards
        && block.t === 'cases'
        && Array.isArray(block.tools)
        && block.tools.length >= 2
        && Array.isArray(block.items)
        && block.items.length >= 3
      ) {
        const rawTools = block.tools.slice(0, 6).map(t => String(t || '').trim()).filter(Boolean);
        if (rawTools.length < 2) continue;
        for (const item of block.items.slice(0, 3)) {
          const scenarioText = String(item?.text || '').trim();
          const whyText = String(item?.why || '').trim();
          if (!scenarioText || !whyText || !Number.isInteger(item.answer) || item.answer < 0 || item.answer >= rawTools.length) continue;

          const prompt = decideOnSlide?.q
            ? `${scenarioText} — ${String(decideOnSlide.q).trim()}`
            : (isEn ? `Which approach best fits this scenario: ${scenarioText}` : `针对该场景应优先选择哪种方案：${scenarioText}`);
          if (usedPrompts.has(norm(prompt))) continue;

          const optTexts = new Set();
          const options = rawTools.map((tool, tIdx) => {
            let txt = tool;
            while (optTexts.has(norm(txt))) txt = `${txt} (${tIdx + 1})`;
            optTexts.add(norm(txt));
            const branch = decideOnSlide?.branches?.find(br => String(br?.pick || '').trim().toLowerCase() === tool.toLowerCase());
            const distractorWhy = branch?.when
              ? (isEn ? `Fits when "${branch.when}"; here: ${whyText}` : `适用于「${branch.when}」；而本题场景：${whyText}`)
              : whyText;
            return {
              id: String.fromCharCode(97 + tIdx),
              text: txt,
              correct: tIdx === item.answer,
              explanation: tIdx === item.answer ? whyText : distractorWhy,
            };
          });

          // `quiz` kind requires 3..6 options; synthesize a clean 3rd distractor when `cases.tools` is binary
          if (options.length === 2) {
            let thirdText = isEn ? 'Neither — both violate the governing constraint' : '以上两种皆不适用（违背核心判据）';
            while (optTexts.has(norm(thirdText))) thirdText = `${thirdText} (3)`;
            optTexts.add(norm(thirdText));
            options.push({
              id: 'c',
              text: thirdText,
              correct: false,
              explanation: whyText,
            });
          }

          const winner = options.find(o => o.correct);
          if (!winner) continue;
          usedPrompts.add(norm(prompt));
          const quote = safeQuoteFrom(source.text, [scenarioText, whyText]);
          cards.push({
            id: `shc-${companionId}-case-${caseIndex}`,
            kind: 'quiz',
            topic,
            objective: uniqueObj(isEn ? `[${lesson.title} · Case ${caseIndex + 1}] ${scenarioText}` : `[${lesson.title} · 实战选型 ${caseIndex + 1}] ${scenarioText}`),
            prompt,
            answer: winner.text,
            options,
            hint: decideOnSlide?.q
              ? (isEn ? `Apply the decision rule: ${decideOnSlide.q}` : `套用本课决策判准：${decideOnSlide.q}`)
              : (isEn ? `Check the decision branches on Slide ${slideNum}.` : `对照第 ${slideNum} 页决策树的分支判据。`),
            explanation: whyText,
            misconception: commonMisconception,
            citations: [{ sourceId: source.id, quote }],
            companionRef: {
              companionId,
              anchor: `#${slideNum}`,
              slide: slideNum,
              label: isEn ? `Slide ${slideNum} · Decision Cases` : `第 ${slideNum} 页 · 实战选型`,
              slot: `case:${caseIndex}`,
            },
            grounded,
          });
          caseIndex++;
        }
      }
    }
  }

  const validCards = cards.filter(card => {
    const check = validateDeck({ title: lesson.title, cards: [card] }, [source]);
    return check.errors.length === 0;
  });

  return validCards;
}

import { ownWork } from '../../runtime/work-ownership.js';
import { detachCommits } from '../../runtime/commit-log.js';
import { cardScope, letterScope, runScope } from '../../runtime/write-scope.js';
import { isSlayDeck } from "../../slay.js";
import { id, get } from "../../util.js";
import { findCard } from "../../prereq.js";
import { cardRef } from "../../mastery.js";
import { currentFollowups } from "../../followup.js";
import { notify } from "../../inbox.js";
import { isModelFailure, modelFailureMessage } from "../../model-retry.js";
import { FEEDBACK_TAGS, MAX_READY, coachNotesFor, cognitiveLevel, debriefRules, ensureLearner, evidenceWindows, learnerAnswer, mergeDebriefBullets, runMetrics, threadView, trimLogs, staleSelfAssessment, variantKind, writeDebrief, writeNudge, writeRewrite, writeVariants } from "../../coach.js";
import { applyCardContent, assertCardEditable, rewriteKey, EDIT_BLOCKED, patchContent } from '../../card-content.js';
import { coachDailyLedger } from '../../coach-daily.js';
import { prepPolicy } from '../../custom-variants.js';
import { withUsageSink } from '../../usage-scope.js';
import { resolvePracticeSettings } from '../../practice-settings.js';
import { courseOf } from '../../courses.js';
import { soleDeckOfCard } from '../../domain.js';
import { learnerFacts } from '../../learner-facts.js';
import { COACH_PREP } from './settings.js';
import { PREP_MESSAGES } from './jobs/messages.js';
import { prepRunner } from './jobs/submit-coach-prep.js';

/** A queued rewrite owns this deck's version of the question. A pending response must never follow a moved card. */
function rewriteTarget(state, { deckId, cardId }, expectedContent) {
  const deck = state.decks.find(item => item.id === deckId);
  const card = deck?.cards.find(item => item.id === cardId);
  if (!card) {
    const slainDeck = state.decks.find(isSlayDeck);
    const slain = slainDeck?.cards.find(item => item.id === cardId && item.slain?.deckId === deckId);
    if (slain) assertCardEditable(state, slainDeck, slain);
  }
  if (!card || (expectedContent !== undefined && rewriteKey(card) !== expectedContent))
    throw Object.assign(new Error("题目已移动、删除或修改，这次改写已丢弃"), { code: EDIT_BLOCKED });
  return { deck, card };
}

export function createCoachWorker(worker, work) {
  const { coachInflight, coachTasks, coachQueues, rewriteSlots, prepPending } = work;
async function nudgeFor(runId, index) {
    const root = worker.store.root,
      s = await worker.store.read(),
      run = get(s.runs, runId, "Review"),
      at = Number.isInteger(index) ? index : run.index,
      entry = run.entries[at];
    if (!entry?.feedback || entry.feedback.grade >= 3 || run.mode === "exam")
      throw new Error("客观题答错或自评未掌握后才会给出陪学点");
    const cardId = entry.card.id,
      deckId = entry.deckId ?? run.deckId;
    ensureLearner(s);
    const same = (n) => n.type === "nudge" && n.runId === runId && n.entryIndex === at;
    if (s.coach.some((n) => same(n) && !staleSelfAssessment(s, n))) return { thread: threadView(s, deckId, cardId) };
    const key = `${root}\0${runId}\0${at}`;
    if (!coachInflight.has(key))
      coachInflight.set(key, (async () => {
        const answer = learnerAnswer(entry.card, entry.feedback, {
          selfGraded: ["flashcard", "open"].includes(entry.card.kind) || run.mode === "flashcard",
          language: worker.language,
        });
        const nudge = await writeNudge(worker.light, {
          card: entry.card,
          answer,
          earlier: coachNotesFor(s, deckId, cardId).filter((n) => n.point).map((n) => n.point).slice(-3),
          learner: s.learner,
          facts: learnerFacts(s, run.course || courseOf(s.decks.find((d) => d.id === deckId), s)),
          language: worker.language,
        });
        return worker.store.update((st) => {
          ensureLearner(st);
          st.coach = st.coach.filter((n) => !same(n) || !staleSelfAssessment(st, n));
          if (!st.coach.some(same)) {
            st.coach.push({ id: id(), type: "nudge", runId, entryIndex: at, deckId, cardId, ...nudge,
              ...(answer?.kind === "self-assessment"
                ? { answerKind: answer.kind, selfGrade: answer.grade, yourAnswer: answer.text }
                : answer ? { yourAnswer: answer.text, expected: answer.expected } : {}), createdAt: new Date().toISOString() });
            notify(st, { kind: "coach", deckId, cardId, detail: nudge.point });
          }
          trimLogs(st);
          return { thread: threadView(st, deckId, cardId) };
        }, letterScope());
      })().finally(() => coachInflight.delete(key)));
    return coachInflight.get(key);
  }

function coachTask(kind, label, meta, work) {
    const root = worker.store.root,
      list = coachTasks.get(root) || [];
    const task = { id: id(), kind, label, status: "running", startedAt: new Date().toISOString(), ...meta };
    ownWork(task, worker.workOwner);
    list.push(task);
    coachTasks.set(root, list.slice(-20));
    // Rewrites the learner asked for never wait behind a background prep batch,
    // and rewrites of different cards run in parallel (up to a small cap); two
    // rewrites of one card still queue so the second sees the first's result.
    const lane = kind === "rewrite" ? cardRef(meta.deckId, meta.cardId) : "prep";
    let lanes = coachQueues.get(root);
    if (!lanes) coachQueues.set(root, (lanes = new Map()));
    const run = kind === "rewrite" ? () => worker.rewriteSlot(work) : work;
    const previous = lanes.get(lane) || Promise.resolve();
    // Background work: its commits are not those of the answer that queued it (lib/runtime/commit-log.js).
    const next = detachCommits(() => previous.catch(() => {}).then(() => { if (task.cancelled) throw new Error('Work owner unloaded'); return run(); })).then(
      (message) => Object.assign(task, { status: "done", message: message || "", finishedAt: new Date().toISOString() }),
      (e) => Object.assign(task, { status: "failed", message: modelFailureMessage(e), finishedAt: new Date().toISOString() }),
    );
    lanes.set(lane, next);
    next.finally(() => {
      if (lanes.get(lane) === next) lanes.delete(lane);
      if (!lanes.size && coachQueues.get(root) === lanes) coachQueues.delete(root);
    });
    return next;
  }

async function rewriteSlot(work) {
    const root = worker.store.root,
      slots = rewriteSlots.get(root) || { active: 0, waiting: [] };
    rewriteSlots.set(root, slots);
    if (slots.active >= COACH_PREP.maxParallelRewrites) await new Promise((resolve) => slots.waiting.push(resolve));
    slots.active++;
    try {
      return await work();
    } finally {
      slots.active--;
      slots.waiting.shift()?.();
    }
  }

async function coachIdle() {
    const root = worker.store.root;
    for (;;) {
      const pending = coachQueues.get(root);
      if (!pending?.size) return;
      await Promise.all([...pending.values()].map(p => p.catch(() => {})));
    }
  }

function queuePrep(target) {
    if (!worker.coach || !worker.light) return;
    const pending = prepPending.get(worker.workOwner) || { targets: [], timer: null, service: worker };
    ownWork(pending, worker.workOwner);
    pending.service = worker;
    if (!pending.targets.some((t) => t.deckId === target.deckId && t.cardId === target.cardId && t.reason === target.reason && t.followupId === target.followupId)) pending.targets.push(target);
    prepPending.set(worker.workOwner, pending);
    if (pending.targets.length >= COACH_PREP.flushAt) worker.flushPrep();
    else if (!pending.timer) {
      pending.timer = setTimeout(() => pending.service.flushPrep(), COACH_PREP.delayMs);
      pending.timer.unref?.();
    }
  }

function flushPrep() {
    const pending = prepPending.get(worker.workOwner);
    if (!pending?.targets.length) return worker.coachIdle();
    clearTimeout(pending.timer);
    prepPending.delete(worker.workOwner);
    // The body of a batch is the old one, or (runtime.pilot.coach) a Job of the unified runtime that runs the same batch.
    const run = prepRunner(worker);
    for (let i = 0; i < pending.targets.length; i += COACH_PREP.batchSize) {
      const batch = pending.targets.slice(i, i + COACH_PREP.batchSize);
      worker.coachTask("prep", PREP_MESSAGES.label(batch.length), { cardIds: [...new Set(batch.map((t) => t.cardId))] }, () => run(batch));
    }
    return worker.coachIdle();
  }

async function writePreparedBatch(batch, { settings, report, complete }) {
    const s = await worker.store.read(),
      learner = ensureLearner(s);
    // The learner's general consent, or the yes of a 定制方案 for the course of the card (lib/custom-variants.js, `viaPlan`): a target a plan said yes to needs no other.
    const allowed = learner.consent.prep === true ? batch : batch.filter((t) => t.viaPlan === true);
    if (!allowed.length) { report.record = false; return "未开启备题"; }
    const ready = s.prepared.filter((p) => p.status === "ready"), cap = Math.min(MAX_READY, settings.maxReady);
    if (ready.length >= cap) { report.status = "skipped"; report.reason = "full"; return "定制题已经备满"; }
    const targets = [];
    for (const t of allowed) {
      let found;
      try {
        found = findCard(s, t);
      } catch {
        continue;
      }
      if (isSlayDeck(found.deck)) continue;
      const alreadyReady = ready.some(p => p.originCardId === found.card.id && p.reason === t.reason && p.followupId === t.followupId
        && (p.originDeckId ? p.originDeckId === found.deck.id : soleDeckOfCard(s.decks, found.card.id) === found.deck.id));
      if (alreadyReady) continue;
      const followup = t.reason === "followup" ? currentFollowups(found.card).find((item) => item.id === t.followupId) : null;
      if (t.reason === "followup" && !followup) continue;
      targets.push({
        ...t,
        ...(followup ? { followup } : {}),
        deckId: found.deck.id,
        card: found.card,
        kind: variantKind(t.reason, found.card),
        // The original's deck: a variant is written in the language of its original (#1002, lib/coach.js writeVariants).
        deck: found.deck,
      });
    }
    report.skipped = allowed.length - targets.length;
    if (!targets.length) { report.status = "skipped"; report.reason = "none"; return "没有需要准备的题"; }
    report.targets = Math.min(targets.length, cap - ready.length);
    const cited = new Set(targets.flatMap((t) => t.card.citations?.map((c) => c.sourceId) || []));
    const results = await writeVariants(complete, {
      targets: targets.slice(0, cap - ready.length),
      sources: s.sources.filter((x) => cited.has(x.id)),
      learner,
      facts: learnerFacts(s, courseOf(s.decks.find((d) => d.id === targets[0]?.deckId), s)),
      existingPrompts: [...s.decks.flatMap((d) => d.cards.map((c) => c.prompt)), ...s.prepared.map((p) => p.card.prompt)],
      ...(settings.reasoning !== "lowest" ? { reasoningEffort: settings.reasoning } : {}),
      language: worker.language,
    });
    report.generated = results.length;
    if (!results.length) { report.status = "failed"; report.reason = "invalid"; return "这批变式没有通过校验，已跳过"; }
    const saved = await worker.store.update((st) => {
      const current = ensureLearner(st);
      // A late model response cannot restore forgotten memory or cross a revoked consent.
      if ((current.consent.prep !== true && !allowed.every((t) => t.viaPlan === true)) || (current.memoryRevision || 0) !== (learner.memoryRevision || 0) ||
          (current.prepRevision || 0) !== (learner.prepRevision || 0)) return false;
      for (const { target, card } of results)
        st.prepared.push({
          id: id(),
          card,
          originDeckId: target.deckId,
          originCardId: target.card.id,
          reason: target.reason,
          ...(target.followupId ? { followupId: target.followupId } : {}),
          level: target.reason === "too-hard" ? "concept" : "apply",
          status: "ready",
          createdAt: new Date().toISOString(),
        });
      for (const { target, card } of results)
        notify(st, { kind: "variant", deckId: target.deckId, cardId: target.card.id, detail: `备好定制题：${card.prompt}` });
      trimLogs(st);
      return true;
    }, letterScope());
    if (!saved) { report.status = "skipped"; report.reason = "changed"; return "学习档案或备题授权已变更，已丢弃旧结果"; }
    report.passed = results.length;
    return `备好 ${results.length} 道定制题`;
  }


/* A batch of variants, and the day it belongs to (lib/coach-daily.js): the day's pause and limits decide whether it starts, its model calls are tallied
   (tokens in, out and from cache), and how it ended joins the day's row of the 任务 console. Nothing here changes what a batch does when no setting was touched.
   `complete` is the model the batch writes with (the light one, or the Job's observed call); a caller that has its own `report` sees it fill in, `id` names the
   batch in the day, and a stop (`signal`) ends it as a cancelled batch, not a failed one. */
async function writePrepared(batch, { complete = worker.light, id, signal, report: given = {} } = {}) {
    const daily = coachDailyLedger(worker.store.root), gate = await daily.gate();
    const entry = daily.begin({ id, targets: batch.length, ...(gate.settings.reasoning !== "lowest" ? { reasoning: gate.settings.reasoning } : {}) });
    const report = Object.assign(given, { status: "ok", record: true, targets: batch.length, generated: 0, passed: 0, skipped: 0 }), tokens = { input: 0, output: 0, cache: 0, cacheWrite: 0 };
    const sink = { key: `coach-batch:${entry.id}`, sink: (usage) => {
      tokens.input += usage.uncachedInputTokens || 0;
      tokens.output += usage.outputTokens || 0;
      tokens.cache += usage.cacheReadTokens || 0;
      tokens.cacheWrite += usage.cacheWriteTokens || 0;
    } };
    if (!gate.ok) { report.status = "skipped"; report.targets = batch.length; await daily.finish(entry, { ...report, reason: gate.reason, message: gate.message }).catch(() => {}); return gate.message; }
    let message = "";
    try {
      message = await withUsageSink(sink, () => writePreparedBatch(batch, { settings: gate.settings, report, complete }));
    } catch (error) {
      const stopped = signal?.aborted === true;
      await daily.finish(entry, { ...report, status: stopped ? "skipped" : "failed", reason: stopped ? "cancelled" : "error", tokens, message: stopped ? "" : modelFailureMessage(error) }).catch(() => {});
      throw error;
    }
    if (report.record) await daily.finish(entry, { ...report, tokens, message }).catch(() => {});
    else daily.discard(entry);
    return message;
  }

function scheduleRewrite(ref, tags) {
    return worker.coachTask("rewrite", `按「${tags.map((t) => FEEDBACK_TAGS[t]).join("、")}」改题`, { cardId: ref.cardId, deckId: ref.deckId, tags }, async () => {
      const s = await worker.store.read(),
        learner = ensureLearner(s),
        { deck, card } = rewriteTarget(s, ref);
      assertCardEditable(s, deck, card, { keepAnswered: true });
      const expectedContent = rewriteKey(card);
      const evidence = evidenceWindows(s.sources, [card]);
      const apply = (p, summary) => worker.store.update((st) => {
        const { card: current } = rewriteTarget(st, ref, expectedContent);
        ensureLearner(st);
        const note = { id: id(), type: "update", deckId: deck.id, cardId: card.id, tags, createdAt: new Date().toISOString() };
        if (!Object.keys(p).length) note.text = /^(?:核对|Checked\b)/i.test(summary) ? summary : (worker.language === "en" ? `Checked — no change needed: ${summary}` : `核对后未改动：${summary}`);
        else {
          applyCardContent(st, ref, patchContent(current, p), `陪学按反馈修改：${tags.map((t) => FEEDBACK_TAGS[t]).join("、")}`, { keepAnswered: true });
          Object.assign(note, { text: summary, revertable: true });
        }
        st.coach.push(note);
        notify(st, { kind: "rewrite", deckId: deck.id, cardId: card.id, detail: note.text });
        trimLogs(st);
      }, cardScope({ deckId: deck.id, cardId: card.id }));
      // Empty replies and provider errors are retried inside worker.light. A
      // second round only follows a reply we can correct: unparsable JSON or a
      // patch that fails validation (the error is fed back to the model).
      let errors;
      for (let round = 0; ; round++) {
        try {
          const { patch, summary } = await writeRewrite(worker.light, { card, deck, tags, evidence, learner, facts: learnerFacts(s, courseOf(deck, s)), errors, language: worker.language });
          await apply(patch, summary);
          return summary;
        } catch (e) {
          // The model call itself failed (already retried or hedged inside
          // worker.light, or timed out): another round would only wait again.
          if (round >= 1 || e?.code === EDIT_BLOCKED || isModelFailure(e)) throw e;
          rewriteTarget(await worker.store.view(["decks"]), ref, expectedContent);
          errors = e.message;
        }
      }
    });
  }

function queueApplicationGaps(run, learner, viaPlan = false) {
    const seen = new Set();
    for (const e of run.entries)
      if (e.feedback?.grade >= 3 && !e.retry && cognitiveLevel(e.card, learner.levels[e.card.id]) !== "apply" && !seen.has(e.card.topic) && seen.size < 4) {
        seen.add(e.card.topic);
        worker.queuePrep({ deckId: e.deckId ?? run.deckId, cardId: e.card.id, reason: "application-gap", ...(viaPlan ? { viaPlan: true } : {}) });
      }
  }

async function debrief(a) {
    const s = await worker.store.read(),
      run = get(s.runs, a.runId, "Review"),
      learner = ensureLearner(s);
    if (run.mode === "exam") throw new Error("模拟考试请看成绩单");
    const metrics = runMetrics(s, run),
      withStatus = (d) => ({ ...d, status: worker.coachStatus(s) });
    if (run.debrief?.version === 2 && run.debrief.answered === metrics.answered) return withStatus(run.debrief);
    const ready = s.prepared.filter((p) => p.status === "ready").length;
    // 练习点评 (settings.practice.debrief, default on): off means this debrief makes no model call at all, not the sentence and not a queued preparation.
    const asksModel = worker.coach && !!worker.light && resolvePracticeSettings(s.settings?.practice).debrief;
    // Whether the misses of this round are prepared by themselves: the plan of the course (lib/custom-variants.js) or, without one, the learner's general consent.
    const deck = s.decks.find((d) => d.id === run.deckId), policy = deck ? prepPolicy(s, deck, learner.consent.prep) : { on: learner.consent.prep === true, viaPlan: false };
    const rules = debriefRules(metrics, { ready, consent: policy.on, modelReady: asksModel, language: worker.language });
    if (rules.wantsPrep) {
      worker.queueApplicationGaps(run, learner, policy.viaPlan);
      worker.flushPrep();
    }
    const runCourse = run.course || courseOf(deck, s) || "";
    const candidates = [];
    const seenCand = new Set();
    const sortedEntries = [...(run.entries || [])]
      .filter((entry) => entry?.card?.id)
      .sort((a, b) => ((a.feedback?.grade ?? 5) < 3 ? 0 : 1) - ((b.feedback?.grade ?? 5) < 3 ? 0 : 1));
    for (const entry of sortedEntries) {
      const deckId = entry.deckId ?? run.deckId;
      if (deckId && entry.card?.id) {
        const cardKey = `card:${deckId}:${entry.card.id}`;
        if (!seenCand.has(cardKey)) {
          seenCand.add(cardKey);
          candidates.push({ ref: { kind: "card", deckId, cardId: entry.card.id }, label: entry.card.topic || entry.card.prompt || entry.card.id });
        }
      }
      const hid = typeof entry.card?.hid === "string" && entry.card.hid.trim()
        ? entry.card.hid.trim()
        : (typeof entry.card?.outlineKey === "string" && entry.card.outlineKey.trim() ? entry.card.outlineKey.trim() : "");
      if (runCourse && hid) {
        const hidKey = `hid:${runCourse}:${hid}`;
        if (!seenCand.has(hidKey)) {
          seenCand.add(hidKey);
          candidates.push({ ref: { kind: "hid", course: runCourse, hid }, label: entry.card.topic || hid });
        }
      }
      const compId = entry.card?.companionRef?.companionId;
      if (typeof compId === "string" && compId.trim()) {
        const slide = Number.isInteger(entry.card.companionRef.slide) && entry.card.companionRef.slide >= 1 ? entry.card.companionRef.slide : undefined;
        const compKey = `companion:${compId.trim()}:${slide ?? ""}`;
        if (!seenCand.has(compKey)) {
          seenCand.add(compKey);
          candidates.push({ ref: { kind: "companion", companionId: compId.trim(), ...(slide ? { slide } : {}) }, label: entry.card.topic || compId.trim() });
        }
      }
      if (candidates.length >= 8) break;
    }
    let model = null;
    if (asksModel && metrics.answered >= 3)
      try {
        model = await writeDebrief(worker.light, { metrics, rules, learner, facts: learnerFacts(s, runCourse), candidates, language: worker.language });
      } catch {
        model = null;
      }
    // The model can phrase the advice, but a conflicting action may also make
    // its headline and profile summary contradict the measured weak areas.
    const alignedModel = model?.next === rules.next ? model : null;
    const debrief = {
      version: 2,
      answered: metrics.answered,
      metrics,
      insights: rules.insights,
      headline: alignedModel?.headline || rules.headline,
      why: alignedModel?.why || rules.why,
      next: rules.next,
      preparing: rules.wantsPrep,
      at: new Date().toISOString(),
    };
    await worker.store.update((st) => {
      const l = ensureLearner(st),
        r = st.runs.find((x) => x.id === run.id);
      if (r) r.debrief = debrief;
      const hasProfileWrite = Boolean(alignedModel?.summary || alignedModel?.bullets?.length);
      if (hasProfileWrite && (l.memoryRevision || 0) === (learner.memoryRevision || 0) && l.goal === learner.goal) {
        if (alignedModel.summary) l.summary = alignedModel.summary;
        if (alignedModel.bullets?.length) l.bullets = mergeDebriefBullets(l.bullets, alignedModel.bullets, { course: runCourse, now: debrief.at });
        l.updatedAt = debrief.at;
      }
    }, runScope([run.id]));
    return withStatus(debrief);
  }

function coachActivity() {
    const root = worker.store.root;
    return [(coachTasks.get(root) || []).slice(-5).map((t) => [t.id, t.status]), prepPending.get(worker.workOwner)?.targets.length || 0];
  }

/* Per-card view of variant preparation for the wrong-book page: which cards
   are being written, which already have a variant, and which batch ended
   without one (with the plain-language reason). */
function variantStates(s, tasks) {
    const prep = tasks.filter((t) => t.kind === "prep"),
      readyRows = s.prepared.filter((p) => p.status === "ready"),
      readyIds = new Set(readyRows.map((p) => p.originCardId)),
      pending = prepPending.get(worker.workOwner)?.targets || [],
      preparing = new Set([...pending.map((t) => t.cardId), ...prep.filter((t) => t.status === "running").flatMap((t) => t.cardIds || [])]);
    const latest = new Map();
    for (const task of prep) for (const cardId of task.cardIds || []) latest.set(cardId, task);
    const failedCards = [];
    for (const [cardId, task] of latest) {
      if (task.status === "running" || preparing.has(cardId) || readyIds.has(cardId)) continue;
      if (s.prepared.some((p) => p.originCardId === cardId && p.createdAt >= task.startedAt)) continue;
      failedCards.push({ cardId, message: task.status === "failed" || !/^备好/.test(task.message || "") ? task.message || "没有写出通过校验的变式" : "这道题没有写出通过校验的变式，已跳过" });
    }
    return {
      preparingCards: [...preparing],
      readyCards: readyRows.map((p) => ({ id: p.id, originDeckId: p.originDeckId, originCardId: p.originCardId, reason: p.reason, prompt: p.card.prompt })),
      failedCards,
    };
  }

function coachStatus(s) {
    const learner = ensureLearner(s),
      root = worker.store.root,
      tasks = coachTasks.get(root) || [];
    return {
      enabled: worker.coach && !!worker.light,
      consent: learner.consent.prep,
      goal: learner.goal,
      ready: s.prepared.filter((p) => p.status === "ready").length,
      preparing: tasks.some((t) => t.kind === "prep" && t.status === "running") || !!prepPending.get(worker.workOwner)?.targets.length,
      ...variantStates(s, tasks),
      tasks: tasks.slice(-5).map(({ id, kind, label, status, message, cardId, cardIds, finishedAt }) => ({ id, kind, label, status, message, cardId, ...(cardIds ? { cardIds } : {}), finishedAt })),
    };
  }
  const methods = { nudgeFor, coachTask, rewriteSlot, coachIdle, queuePrep, flushPrep, writePrepared, scheduleRewrite, queueApplicationGaps, debrief, coachActivity, coachStatus };
  Object.assign(worker, methods);
  return methods;
}

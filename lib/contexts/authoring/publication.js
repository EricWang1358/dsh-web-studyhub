import { get } from '../../util.js';
import { validateDeck, cardObjectiveKey, cardPromptKey } from '../../domain.js';
import { reviewedCardFingerprint, cardMatchesReview, draftRequirementsMatchReview } from '../../review-integrity.js';
import { explanationIssues, learnerContextIssues, answerLeakIssues, languageIssues, checkedLanguage, reviewIssues, reviewReason } from '../../assessment-quality.js';
import { reviewDeck, mentionsCard } from '../../generation.js';
import { supplementPublication, supplementBudgetPublication } from '../../runtime/jobs.js';
import { publicationTarget, publicationDuplicates } from '../../bank-import.js';
import { runTouches, runOpen } from '../../study-state.js';
import { substance } from '../../card-content.js';
import { withJobUsage } from '../../usage-scope.js';
import { computeRequirementsDigest, resolveStoredReferences, withCourseRules } from '../../generation-modules.js';
import { generationRulesOf } from '../../courses.js';
import { rulesCourseOfDraft, takesGenerationRules } from '../../course-rules.js';
import { stageRequest } from '../../prompt-order.js';

/** What a draft is checked against now: its recorded requirements with its course's 出题守则 as they are today (#889), so a rule changed since its review
    makes the review out of date (the digest differs) and the new review is asked with today's rules. */
function currentRequirements(state, draft) {
  const recorded = draft.editorial?.generation;
  if (!recorded || !takesGenerationRules(recorded.kind)) return { gen: recorded, rules: undefined };
  const rules = generationRulesOf(state, rulesCourseOfDraft(draft));
  return { gen: { ...recorded, moduleOverrides: withCourseRules(recorded.moduleOverrides, rules) }, rules };
}

const ACTIVE_SESSION_PUBLISH_ERROR = "该题组还有进行中的学习。请先完成或结束练习，再发布编辑。";

/** A run that still depends on this deck's live cards: any open run, or any unclosed exam (including on its summary screen before submission). */
export function runBlocksDeckEdit(run, deckId) {
  if (!run || !runTouches(run, deckId) || run.closedAt) return false;
  return runOpen(run) || (run.mode === "exam" && !run.submittedAt);
}

/** Refuse publishing edits to a published deck while an open practice round or unclosed exam still touches it. */
export function assertDeckPublishable(state, deckId) {
  if ((state.runs || []).some((run) => runBlocksDeckEdit(run, deckId)))
    throw new Error(ACTIVE_SESSION_PUBLISH_ERROR);
}

/**
 * Mirror applyCardContent for finished-but-unclosed practice rounds: when draft.publish substantively changes or removes
 * a card, pin keepSnapshot on answered entries so stepping back or reopening the round never wipes feedback or reviewBefore.
 */
export function preserveFinishedRunSnapshots(state, deck) {
  const nextById = new Map((deck.cards || []).map((card) => [card.id, card]));
  for (const run of state.runs || []) {
    if (!run || run.closedAt || run.mode === "exam" || runOpen(run) || !runTouches(run, deck.id)) continue;
    for (const entry of run.entries || []) {
      if ((entry.deckId ?? run.deckId) !== deck.id || !entry.feedback || !entry.card) continue;
      const next = nextById.get(entry.card.id);
      if (!next || substance(entry.card) !== substance(next)) entry.keepSnapshot = true;
    }
  }
}

/** Bank owns publication preflight and optimistic content guards. */
export async function preparePublication(action, a, { state: storagePort, complete: providedComplete, work: { jobs, generationControllers }, jobServices: { activeJob, checkSupplementPublication } }) {
    if (["draft.save", "draft.delete", "draft.publish", "draft.publish.plan", "draft.publish.quick"].includes(action)) {
      const draftId = action === "draft.save" ? a.deck?.id : a.id;
      const publishing = [...jobs.values()].find((job) => job.root === storagePort.root &&
        job.draftId === draftId && job.type === "draft-publish" && activeJob(job));
      if (publishing && a.publishJobId !== publishing.id)
        throw new Error("这份草稿正在后台发布检查，请等待结果");
    }
    if (["draft.publish", "draft.publish.plan", "draft.publish.quick"].includes(action) && [...jobs.values()].some((job) => job.root === storagePort.root && job.draftId === a.id && activeJob(job) && job.type !== "draft-publish" &&
        !(job.type === 'supplement' && job.id === a[supplementPublication])))
      throw new Error("Generation is still updating this draft; wait until it finishes before publishing");
    // `draft.publish.plan` is the whole check of a publication (what is accepted, what the reviews say) without the write; `planned` says it was made and the write follows it.
    if (action === "draft.publish" || action === "draft.publish.plan") {
      if (a[supplementPublication] || a.publishJobId) checkSupplementPublication(a);
      if (action === "draft.publish" && a.planned === true) return a;
      // The quick publication takes the draft as it is (a pasted case with answers): its plan is the write on a copy, with no review.
      if (action === "draft.publish.plan" && a.quick === true) return a;
      const state = await storagePort.read();
      const draft = get(state.drafts, a.id, "Draft");
      const destination = publicationTarget(state, draft, a);
      if (a.draftVersion !== undefined && a.draftVersion !== draft.draftVersion)
        throw new Error("Draft changed in another window; review it before publishing");
      const original = draft.editingDeckId && get(state.decks, draft.editingDeckId, "Deck");
      if (original && (original.contentVersion || 0) !== draft.baseVersion)
        throw new Error("Deck changed; reopen an editing draft");
      if (original) assertDeckPublishable(state, original.id);
      const structural = validateDeck(draft, state.sources);
      const fatal = structural.errors.filter((issue) => !/^Card \d+:/.test(issue));
      if (fatal.length) throw new Error(fatal.join("\n"));
      const marks = draft.editorial?.reviewedCards || {};
      const rejectedIssues = {};
      for (const issue of structural.errors) {
        if (/^Card \d+: duplicate (learning objective|prompt)$/.test(issue)) continue;
        const match = /^Card (\d+):/.exec(issue);
        if (match) {
          const card = draft.cards[Number(match[1]) - 1];
          if (card) (rejectedIssues[card.id] ||= []).push(issue);
        }
      }
      const duplicateKeys = draft.cards.map(card => ({ objective: cardObjectiveKey(card), prompt: cardPromptKey(card) }));
      for (let first = 0; first < draft.cards.length; first++)
        for (let second = first + 1; second < draft.cards.length; second++) {
          const left = draft.cards[first], right = draft.cards[second];
          const leftKey = duplicateKeys[first], rightKey = duplicateKeys[second];
          const duplicate = leftKey.objective && leftKey.objective === rightKey.objective
            ? "学习目标" : leftKey.prompt && leftKey.prompt === rightKey.prompt ? "问题" : null;
          if (!duplicate) continue;
          const oldLeft = original?.cards.find((card) => card.id === left.id);
          const oldRight = original?.cards.find((card) => card.id === right.id);
          const leftUnchanged = oldLeft && reviewedCardFingerprint(oldLeft) === reviewedCardFingerprint(left);
          const rightUnchanged = oldRight && reviewedCardFingerprint(oldRight) === reviewedCardFingerprint(right);
          const loser = rightUnchanged && !leftUnchanged ? left : right;
          (rejectedIssues[loser.id] ||= []).push(`${duplicate}与另一道题重复，请修改`);
        }
      if (destination || draft.editorial?.repairOfDeckId || draft.editorial?.partialEdit) {
        const live = destination || get(state.decks, draft.editingDeckId || draft.editorial.repairOfDeckId, "Deck");
        const duplicateInTarget = publicationDuplicates(live.cards, { excludeOwnId: live.id === draft.editingDeckId });
        for (const card of draft.cards) {
          if (duplicateInTarget(card))
            (rejectedIssues[card.id] ||= []).push("与已发布题目重复，请修改学习目标或问题");
        }
      }
      for (const card of draft.cards) {
        if (rejectedIssues[card.id]) continue;
        const one = { title: draft.title, cards: [card] };
        // A generated question not in the language its run was asked for (#1002) is held back in the draft with that reason, for 修题, instead of being published.
        // The learner's own edit of a published deck (editingDeckId) is theirs to word in any language.
        const issues = [...learnerContextIssues(one), ...explanationIssues(one),
          ...answerLeakIssues(one, draft.editorial?.generation?.constraints), ...(draft.editingDeckId ? [] : languageIssues(one, checkedLanguage(draft.editorial?.generation)))];
        if (issues.length) rejectedIssues[card.id] = issues;
      }
      const { gen, rules: currentCourseRules } = currentRequirements(state, draft);
      const refResolution = resolveStoredReferences(gen, state.sources);
      const currentReq = gen ? computeRequirementsDigest({
        ...gen,
        referenceDigest: undefined,
        questionReferences: refResolution.questionReferences,
        referenceFormat: refResolution.referenceFormat,
        styleText: gen.styleText,
      }) : null;
      const unreviewedByCard = draft.cards.filter((card) => !rejectedIssues[card.id] && !cardMatchesReview(marks[card.id], card));
      const specChangedOnDraft = !!(draft.editorial?.reviewedRequirementsDigest && draft.editorial?.requirementsDigest &&
        draft.editorial.reviewedRequirementsDigest !== draft.editorial.requirementsDigest);
      if (refResolution.missingIds.length && !a.allowMissingReferences && (unreviewedByCard.length > 0 || specChangedOnDraft)) {
        throw Object.assign(
          new Error(`参考样题资料已不存在或已归档（共 ${refResolution.missingIds.length} 份），无法按原样题规格复审待审题目。请恢复样题资料，或显式确认降级复审后发布（allowMissingReferences: true）。`),
          { code: 'reference-material-missing', details: { missingCount: refResolution.missingIds.length } },
        );
      }
      const reqMatch = refResolution.missingIds.length && !a.allowMissingReferences
        ? { valid: true, reason: null }
        : draftRequirementsMatchReview(draft, { currentRequirementsDigest: currentReq?.digest, referenceResolution: refResolution, currentCourseRules });
      const pending = draft.cards.filter((card) => !rejectedIssues[card.id] &&
        (!reqMatch.valid || !cardMatchesReview(marks[card.id], card)));
      const autoReview = { marks: {}, checks: [], summary: "" };
      const uncheckedIds = [];
      if (pending.length && providedComplete && !a[supplementBudgetPublication]) {
        const publishJobId = a[supplementPublication] || a.publishJobId;
        const publishCacheSessionId = publishJobId ? `study-job:${String(publishJobId)}` : `study-publish:${String(draft.id)}`;
        const inspect = async (cards, priorBatchConcerns = []) => {
          const sourceIds = new Set(cards.flatMap((card) => card.citations.map((ref) => ref.sourceId)));
          const sources = state.sources.filter((source) => sourceIds.has(source.id));
          // Pairing and revision history are local learner metadata, never review evidence.
          const selection = { title: draft.title, cards: cards.map(({ syncId: _id, syncHistory: _history, ...card }) => card) };
          try {
            const review = await reviewDeck(
              (system, prompt) => {
                if (typeof a.ask === 'function') return a.ask(system, prompt, { cardIds: cards.map((card) => card.id) });
                const ordered = stageRequest(system, prompt);
                const options = publishJobId
                  ? {
                    jobId: publishJobId, cacheSessionId: publishCacheSessionId, stage: 'Publication review', resultOwner: 'plugin',
                    signal: generationControllers.get(publishJobId)?.signal, onEvent() {},
                  }
                  : { cacheSessionId: publishCacheSessionId };
                return withJobUsage(jobs.get(publishJobId), undefined, () => providedComplete(ordered.system, ordered.prompt, options));
              },
              { sources, deck: selection, kind: cards.length === 1 ? cards[0].kind : "mixed", count: cards.length,
                structuralErrors: [], role: gen?.role,
                difficulty: gen?.difficulty,
                learnerLevel: gen?.learnerLevel,
                focus: gen?.focus,
                focusTopics: gen?.focusTopics,
                questionReferences: refResolution.questionReferences,
                referenceFormat: refResolution.referenceFormat,
                moduleOverrides: gen?.moduleOverrides,
                constraints: gen?.constraints, language: gen?.language, priorBatchConcerns },
            );
            // The model already had its one correction. Do not re-ask every
            // card in a malformed structured batch or grant it review marks.
            if (review.invalidEnvelope) {
              for (const card of cards) {
                uncheckedIds.push(card.id);
                rejectedIssues[card.id] = ['审阅结果不完整，请重新审阅'];
              }
              return;
            }
            const findings = Array.isArray(review.issues) ? review.issues : ["审阅结果缺少问题清单"];
            const unattributed = findings.filter((issue) =>
              !cards.some((card) => mentionsCard(String(issue), card, selection)));
            const checkProblems = (checks, target) => reviewIssues(
              { issues: [], checks, structuredFindings: review.structuredFindings }, target, { sources },
            );
            const checkIssues = checkProblems(review.checks, selection);
            const unclearChecks = checkIssues.some((issue) =>
              !cards.some((card) => mentionsCard(String(issue), card, selection)));
            if (cards.length > 1 && (unattributed.length || unclearChecks)) {
              const checksList = Array.isArray(review.checks) ? review.checks : [];
              const needsReinspect = [];
              for (const card of cards) {
                const matching = checksList.filter((item) => item?.cardId === card.id);
                const check = matching.length === 1 ? matching[0] : null;
                const attributedFindings = findings.filter((issue) => mentionsCard(String(issue), card, selection));
                const cardCheckIssues = check ? checkProblems([check], { cards: [card] }) : null;
                if (check && (cardCheckIssues.length || attributedFindings.length)) {
                  rejectedIssues[card.id] = [...cardCheckIssues, ...attributedFindings].slice(0, 5);
                } else if (!check && attributedFindings.length) {
                  rejectedIssues[card.id] = attributedFindings.slice(0, 5);
                } else if (check && !unattributed.length) {
                  autoReview.marks[card.id] = reviewedCardFingerprint(card);
                  autoReview.checks.push(check);
                } else {
                  needsReinspect.push(card);
                }
              }
              for (const card of needsReinspect) await inspect([card], unattributed);
              return;
            }
            for (const card of cards) {
              const check = review.checks?.find((item) => item?.cardId === card.id);
              const issues = [
                ...checkProblems(check ? [check] : [], { cards: [card] }),
                ...findings.filter((issue) => mentionsCard(String(issue), card, selection)),
                ...unattributed,
                ...(cards.length === 1 ? checkIssues : []),
              ];
              if (issues.length) rejectedIssues[card.id] = issues.slice(0, 5).map(issue =>
                reviewReason(issue, card.id, review.structuredFindings));
              else {
                autoReview.marks[card.id] = reviewedCardFingerprint(card);
                autoReview.checks.push(check);
              }
            }
          } catch {
            if (publishJobId) checkSupplementPublication(a);
            if (cards.length > 1) {
              for (const card of cards) await inspect([card]);
            } else uncheckedIds.push(cards[0].id);
          }
        };
        for (let index = 0; index < pending.length; index += 5) {
          await inspect(pending.slice(index, index + 5));
          a.onProgress?.({ reviewed: Math.min(index + 5, pending.length), total: pending.length });
        }
        autoReview.summary = `发布前自动复审 ${autoReview.checks.length} 题，通过逐题质量检查`;
      } else if (!providedComplete || a[supplementBudgetPublication]) {
        uncheckedIds.push(...pending.map((card) => card.id));
      }
      if (a.requireReviewed) for (const cardId of uncheckedIds)
        (rejectedIssues[cardId] ||= []).push('没有通过独立审核，未自动并入题组');
      const acceptedIds = draft.cards.filter((card) => !rejectedIssues[card.id]).map((card) => card.id);
      const referenceGap = (refResolution.missingIds.length || refResolution.modifiedIds.length)
        ? {
          status: refResolution.status,
          missingIds: refResolution.missingIds,
          modifiedIds: refResolution.modifiedIds,
          originalReferenceDigest: gen?.referenceDigest?.digest || null,
          currentReferenceDigest: currentReq?.referenceDigest?.digest || null,
          recordedAt: new Date().toISOString(),
        }
        : null;
      a = { ...a, draftVersion: draft.draftVersion,
        checkedDestination: destination ? { id: destination.id, title: destination.title } : null,
        publishDecision: { acceptedIds, rejectedIssues, uncheckedIds,
          autoReview: autoReview.checks.length ? autoReview : null,
          ...(autoReview.checks.length && currentReq ? { reviewedRequirementsDigest: currentReq.digest } : {}),
          ...(referenceGap ? { referenceGap } : {}) } };
    }
  return a;
}

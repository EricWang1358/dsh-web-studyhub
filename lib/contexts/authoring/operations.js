import { currentCourse } from "../../focus.js";
import { get, id } from "../../util.js";
import { readImportFiles } from "../../bulk-import.js";
import { mergeDecks, splitDeck } from "../../deck-organization.js";
import { validateDeck, initialReview } from "../../domain.js";
import { fillMissingClozePrompt } from "../../draft-fields.js";
import { cardMatchesReview } from "../../review-integrity.js";
import { publicationTarget, publicationDuplicates, importJsonDeck } from '../../bank-import.js';
import { markPublicationIssues, contentKey, migrateFollowups } from '../../card-content.js';
import { translateSource } from '../../translation-source.js';
import { autoRubricOf } from '../../rubric-grading.js';
import { draftPart, isPartDraft, nextPartOf, stampPart } from '../../deck-parts.js';
import { publishedFingerprint } from '../../publication-fingerprint.js';
import { draftCourseRulesChanged } from '../../courses.js';
import { sortCardsByReadingOrder } from '../../reading-order/card-reading-order.js';
import { similarQuestionsOf } from './similar-questions.js';
import { preparePublication, assertDeckPublishable, preserveFinishedRunSnapshots } from './publication.js';
import { pruneSkeletonRefs } from '../../skeleton.js';
import { followExposedQuestions } from '../../solution-exposure.js';


/** authoring operations close over only the ports declared by this context. */
export function createOperations(ports) {
  const { state: storagePort, ports: providedPorts } = ports;
const handlers = {
"draft.check": async function ({ id, draftVersion, mergeTargetId, deckId, deck }) {
      if (!Number.isSafeInteger(draftVersion) || draftVersion < 0)
        throw new Error("draft.check requires the draftVersion from draft.get");
      // Use the live publication rules and destination, without a model, write or caller-supplied review decision.
      const { publishDecision, checkedDestination } = await preparePublication("draft.publish.plan", { id, draftVersion, mergeTargetId, deckId, deck },
        { ...ports, complete: undefined });
      return { id, draftVersion, destination: checkedDestination, passedIds: publishDecision.acceptedIds, uncheckedIds: publishDecision.uncheckedIds,
        rejectedIssues: publishDecision.rejectedIssues };
    },
"draft.publish.plan": async function (a) {
      // The whole check of a publication (its decision is made by preparePublication, which has run) and what its write will leave in the library, found by doing the write on a private copy.
      // The cards come out exactly as they are written (part stamp and every normalisation of the write included), so a later look can tell a publication that happened from one that did not.
      const state = await storagePort.read(), draft = get(state.drafts, a.id, 'Draft'), target = publicationTarget(state, draft, a);
      const before = target ? { id: target.id, contentVersion: target.contentVersion || 0 } : null;
      const result = (a.quick === true ? mutations['draft.publish.quick'] : mutations['draft.publish'])(state, a, providedPorts);
      const deck = result.deckId ? state.decks.find((item) => item.id === result.deckId) : null, accepted = new Set(a.publishDecision?.acceptedIds ?? draft.cards.map((card) => card.id));
      const written = Object.fromEntries((deck?.cards || []).filter((card) => accepted.has(card.id)).map((card) => [card.id, publishedFingerprint(card)]));
      const remaining = result.rejectedDraft ? { id: result.rejectedDraft.id, draftVersion: result.rejectedDraft.draftVersion } : null;
      return { decision: a.publishDecision ?? null, expect: { draftId: draft.id, draftVersion: draft.draftVersion, deckId: result.deckId || null, before, written, remaining,
        receipt: { id: result.id, deckId: result.deckId || null, accepted: result.accepted, rejected: result.rejected, added: result.added ?? 0, total: result.total ?? null,
          autoReviewed: result.autoReviewed ?? 0, unchecked: result.unchecked ?? 0 } } };
    },
"draft.similar": async function (a) {
      // Which questions of the saved draft are near-duplicates of another of the same kind, in the draft or the course's decks (#890): read only, a hint for the draft page.
      return similarQuestionsOf(await storagePort.view(["decks", "drafts", "sources", "courses"]), a.id);
    },
"deck.import": async function (a) {
      if (a.folder !== undefined && (typeof a.folder !== "string" || a.folder.length > 200)) throw new Error("folder 必须是不超过 200 字的字符串");
      if (a.draft !== undefined && typeof a.draft !== "boolean") throw new Error("draft 必须是 true 或 false");
      const preferred = currentCourse(await storagePort.read()) || '';
      const files = await readImportFiles(a);
      if (a.into !== undefined && files.length !== 1) throw new Error("into 只能用于单个文件");
      const results = [];
      for (const file of files) {
        if (file.error) { results.push({ file: file.name, error: file.error }); continue; }
        try {
          results.push(await storagePort.update((s) => importJsonDeck(s, file, a, preferred, providedPorts)));
        } catch (error) {
          results.push({ file: file.name, error: error.message });
        }
      }
      const ok = results.filter((r) => !r.error);
      return { files: results.length, imported: ok.length, failed: results.length - ok.length,
        added: ok.reduce((n, r) => n + r.added, 0), skipped: ok.reduce((n, r) => n + r.skipped, 0),
        ...(a.draft === true ? { drafted: ok.reduce((n, r) => n + (r.drafted || 0), 0) } : {}), results };
    }
};
const mutations = {
"deck.merge": (s, a) => mergeDecks(s, a),
"deck.split": (s, a) => splitDeck(s, a),
"draft.publish.quick": (s, a, ports) => {
      const draft = get(s.drafts, a.id, "Draft");
      if (a.draftVersion !== undefined && draft.draftVersion !== a.draftVersion)
        throw new Error("Draft changed in another window; review it before publishing");
      if (!String(draft.title || "").trim() || !draft.cards.length)
        throw new Error("题组需要标题和至少一道题");
      markPublicationIssues(draft, s.sources);
      // A review made against 出题守则 the course no longer has (#889) vouches for none of its questions and this publication asks no model to review them again:
      // their marks go, so they are counted and shown as not reviewed (ui/Manage.jsx) like any question no review vouches for.
      if (draftCourseRulesChanged(s, draft)) draft.editorial.reviewedCards = {};
      const marks = draft.editorial?.reviewedCards || {};
      return ports.mutate("draft.publish", s, { ...a, allowIssues: true,
        publishDecision: { acceptedIds: draft.cards.map((card) => card.id), rejectedIssues: {},
          uncheckedIds: draft.cards.filter((card) => !cardMatchesReview(marks[card.id], card)).map((card) => card.id) } });
    },
"draft.publish": (s, a) => {
      const draft = get(s.drafts, a.id, "Draft");
      if (
        a.draftVersion !== undefined &&
        draft.draftVersion !== a.draftVersion
      )
        throw new Error(
          "Draft changed in another window; review it before publishing",
        );
      const target = publicationTarget(s, draft, a);
      const beforeIds = new Set(target?.cards.map(card => card.id) || []);
      // A draft made as the next part of a deck (lib/deck-parts.js) that the learner publishes INTO a deck: its questions are that deck's next part (read now: another part may have come first).
      // Published as a deck of its own it is not a part of anything. The questions a repair adds later to the same deck belong to the part they were written for.
      const fresh = !draft.editingDeckId && !draft.editorial?.repairOfDeckId;
      const partNumber = target && fresh && isPartDraft(draft) ? nextPartOf(target) : draft.editorial?.repairOfDeckId && isPartDraft(draft) ? draftPart(draft).n : null;
      const marked = cards => (partNumber ? stampPart(cards, partNumber) : cards);
      if (fresh) {
        if (target) {
          draft.mergeTargetId = target.id;
          draft.course = target.course || '';
        } else delete draft.mergeTargetId;
      }
      const decision = a.publishDecision || { acceptedIds: draft.cards.map((card) => card.id), rejectedIssues: {}, uncheckedIds: [] };
      if (a.requireReviewed && target) {
        const duplicateInTarget = publicationDuplicates(target.cards, { excludeOwnId: target.id === draft.editingDeckId });
        decision.acceptedIds = decision.acceptedIds.filter(cardId => {
          const card = draft.cards.find(card => card.id === cardId);
          const duplicate = duplicateInTarget(card);
          if (duplicate) (decision.rejectedIssues[cardId] ||= []).push('与目标题组已有题目重复，未并入');
          return !duplicate;
        });
      }
      const accepted = new Set(decision.acceptedIds);
      const rejected = draft.cards.filter((card) => !accepted.has(card.id));
      const acceptedCards = draft.cards.filter((card) => accepted.has(card.id));
      // The questions a repair or an edit brings into its deck keep the answer-exposure receipts made on the draft (#1849);
      // a draft published into another deck is merged into it (finishDestination), which carries them the same way.
      const followIntoDeck = (deckId) => followExposedQuestions(s, { cardIds: acceptedCards.map((card) => card.id), from: draft, toDeckId: deckId });
      if (acceptedCards.length) {
        const acceptedReport = validateDeck({ title: draft.title, cards: acceptedCards }, s.sources);
        if (acceptedReport.errors.length && !a.allowIssues) throw new Error(acceptedReport.errors.join("\n"));
      }
      const autoReview = decision.autoReview;
      const unchecked = decision.uncheckedIds?.filter((cardId) => accepted.has(cardId)).length || 0;
      draft.editorial ||= {};
      draft.editorial.reviewedCards = { ...draft.editorial.reviewedCards, ...autoReview?.marks };
      if (decision.reviewedRequirementsDigest) draft.editorial.reviewedRequirementsDigest = decision.reviewedRequirementsDigest;
      if (decision.referenceGap) draft.editorial.referenceGap = decision.referenceGap;
      if (autoReview?.checks?.length) draft.editorial.publishReview = {
        reviewedAt: new Date().toISOString(), checks: autoReview.checks, summary: autoReview.summary,
      };
      const reviewResult = { autoReviewed: autoReview?.checks?.length || 0, unchecked,
        accepted: acceptedCards.length, rejected: rejected.length,
        ...(decision.referenceGap ? { referenceGap: decision.referenceGap } : {}) };
      const fromGeneratedSources = Boolean(draft.editorial?.generation?.sourceIds?.length && !draft.mergeTargetId);
      const finishDestination = publishedId => {
        if (!draft.mergeTargetId || publishedId === draft.mergeTargetId) return publishedId;
        mergeDecks(s, { sourceIds: [publishedId], targetId: draft.mergeTargetId });
        reviewResult.merged = true;
        return draft.mergeTargetId;
      };
      const receipt = publishedId => {
        const live = get(s.decks, publishedId, 'Published deck');
        return { id: publishedId, deckId: publishedId, ...reviewResult,
          added: live.cards.filter(card => !beforeIds.has(card.id)).length,
          total: live.cards.length };
      };
      if (!acceptedCards.length) {
        draft.editorial.summary = "发布前检查发现问题，题目留在草稿等待处理";
        draft.editorial.rejectedIssues = decision.rejectedIssues;
        draft.draftVersion++;
        return { id: null, ...reviewResult, rejectedDraft: draft };
      }
      const prepareCard = (card, previous) => {
        const next = fillMissingClozePrompt(structuredClone(card));
        next.addedAt = previous?.addedAt || next.addedAt || new Date().toISOString();
        const same = !!previous && contentKey(previous) === contentKey(next);
        next.review = same ? previous.review : initialReview(s.settings);
        // 讲清楚过 (#1016) & Socratic tutoring (#1325) follow the review: the live card's aggregate (the draft's copy may be older), gone when the question changed.
        if (previous) {
          if (previous.syncId) next.syncId = previous.syncId; else delete next.syncId;
          if (previous.syncHistory) next.syncHistory = previous.syncHistory; else delete next.syncHistory;
        }
        if (same && previous.retell) next.retell = structuredClone(previous.retell); else delete next.retell;
        // The Socratic drawer's record (#1316, #1325) is the learner's too: the live card's, gone with the question it was about.
        if (same && previous.socratic) next.socratic = structuredClone(previous.socratic); else delete next.socratic;
        if (previous?.answerCard) {
          const draftAt = next.answerCard?.generatedAt || next.answerCard?.updatedAt || "";
          const prevAt = previous.answerCard?.generatedAt || previous.answerCard?.updatedAt || "";
          if (!next.answerCard || prevAt >= draftAt) next.answerCard = structuredClone(previous.answerCard);
        }
        next.flag = previous?.flag || "";
        next.requires = previous ? structuredClone(previous.requires || []) : next.requires || [];
        if (previous?.revisions) next.revisions = structuredClone(previous.revisions);
        next.suspended = previous?.suspended || false;
        if (previous) {
          if (previous.part !== undefined) next.part = previous.part;
          if (previous.focus) next.focus = true; else delete next.focus;
          if (previous.slain) next.slain = structuredClone(previous.slain); else delete next.slain;
          if (previous.followups?.length) {
            next.followups = same
              ? structuredClone(previous.followups)
              : migrateFollowups(previous, next, { markStale: true });
          } else {
            delete next.followups;
          }
          if (same && previous.followupSuggestions) next.followupSuggestions = structuredClone(previous.followupSuggestions);
          else delete next.followupSuggestions;
          const translationDigest = translateSource(next).digest;
          if (previous.translation?.digest === translationDigest) next.translation = structuredClone(previous.translation);
          else delete next.translation;
          if (previous.terms?.digest === translationDigest) next.terms = structuredClone(previous.terms);
          else delete next.terms;
          if (previous.autoRubric && autoRubricOf(previous, next)) next.autoRubric = structuredClone(previous.autoRubric);
          else delete next.autoRubric;
        }
        return next;
      };
      const publishedEditorial = { ...draft.editorial,
        reviewedCards: Object.fromEntries(acceptedCards.flatMap((card) =>
          draft.editorial.reviewedCards[card.id] ? [[card.id, draft.editorial.reviewedCards[card.id]]] : [])),
        uncheckedAtPublish: unchecked };
      delete publishedEditorial.rejectedIssues;
      delete publishedEditorial.repairOfDeckId;
      delete publishedEditorial.partialEdit;
      delete publishedEditorial.part;
      if (rejected.length) {
        let publishedId;
        if (draft.editingDeckId) {
          const live = get(s.decks, draft.editingDeckId, "Deck");
          if ((live.contentVersion || 0) !== draft.baseVersion)
            throw new Error("Deck changed; reopen an editing draft");
          assertDeckPublishable(s, live.id);
          const old = new Map(live.cards.map((card) => [card.id, card]));
          publishedEditorial.reviewedCards = {
            ...live.editorial?.reviewedCards, ...publishedEditorial.reviewedCards };
          publishedEditorial.uncheckedAtPublish += live.editorial?.uncheckedAtPublish || 0;
          const replacements = new Map(acceptedCards.map((card) => [card.id, prepareCard(card, old.get(card.id))]));
          const cards = draft.editorial.partialEdit
            ? [...live.cards.map((card) => replacements.get(card.id) || card),
              ...acceptedCards.filter((card) => !old.has(card.id)).map((card) => replacements.get(card.id))]
            : draft.cards.flatMap((card) => accepted.has(card.id)
              ? [replacements.get(card.id)] : old.has(card.id) ? [old.get(card.id)] : []);
          const updated = structuredClone(draft);
          delete updated.editingDeckId; delete updated.baseVersion; delete updated.draftVersion;
          const oldCardIds = live.cards.map((card) => card.id);
          Object.assign(live, updated, { id: live.id, cards, editorial: publishedEditorial,
            archived: live.archived, contentVersion: (live.contentVersion || 0) + 1 });
          const keptIds = new Set(live.cards.map((card) => card.id));
          const removedCardIds = new Set(oldCardIds.filter((cid) => !keptIds.has(cid)));
          if (removedCardIds.size) pruneSkeletonRefs(s, { deckId: live.id, removedCardIds });
          preserveFinishedRunSnapshots(s, live);
          live.quality = validateDeck(live, s.sources);
          followIntoDeck(live.id);
          publishedId = live.id;
        } else if (draft.editorial.repairOfDeckId) {
          const live = get(s.decks, draft.editorial.repairOfDeckId, "Deck");
          if (acceptedCards.some((card) => live.cards.some((old) => old.id === card.id)))
            throw new Error("Repair card already exists in the published deck");
          live.cards.push(...marked(acceptedCards.map((card) => prepareCard(card))));
          live.contentVersion = (live.contentVersion || 0) + 1;
          live.editorial ||= {};
          live.editorial.reviewedCards = { ...live.editorial.reviewedCards, ...publishedEditorial.reviewedCards };
          live.editorial.uncheckedAtPublish = (live.editorial.uncheckedAtPublish || 0) + unchecked;
          live.quality = validateDeck(live, s.sources);
          followIntoDeck(live.id);
          publishedId = live.id;
        } else {
          if (s.decks.some((deck) => deck.id === draft.id)) throw new Error("Deck already exists; publish a new deck id");
          const published = structuredClone(draft);
          const nextCards = marked(acceptedCards.map((card) => prepareCard(card)));
          published.cards = fromGeneratedSources ? sortCardsByReadingOrder(nextCards, s.sources) : nextCards;
          published.publishedAt = new Date().toISOString();
          published.editorial = publishedEditorial;
          published.quality = validateDeck(published, s.sources);
          s.decks.push(published);
          publishedId = finishDestination(published.id);
        }
        const repairDraft = { ...draft,
          id: draft.editorial.repairOfDeckId || draft.editorial.partialEdit ? draft.id : id(),
          title: draft.editorial.repairOfDeckId || draft.editorial.partialEdit ? draft.title : `${draft.title} · 待处理`,
          cards: rejected,
          draftVersion: draft.editorial.repairOfDeckId || draft.editorial.partialEdit ? draft.draftVersion + 1 : 1,
          editorial: { ...draft.editorial, summary: "发布前检查发现问题，待处理题目已留在草稿",
            reviewedCards: {}, rejectedIssues: decision.rejectedIssues,
            ...(draft.editingDeckId ? { partialEdit: true } : { repairOfDeckId: publishedId }),
            // What is left of a part goes to the same deck as the same part; left from a deck of its own it is a repair of that deck, not a part.
            ...(isPartDraft(draft) ? (partNumber && publishedId === target?.id ? { part: { deckId: publishedId, n: partNumber } } : { part: undefined }) : {}) },
        };
        delete repairDraft.editorial.publishReview;
        repairDraft.quality = validateDeck(repairDraft, s.sources);
        if (draft.editingDeckId) repairDraft.baseVersion = get(s.decks, draft.editingDeckId, "Deck").contentVersion;
        s.drafts = s.drafts.filter((item) => item.id !== draft.id);
        s.drafts.push(repairDraft);
        return { ...receipt(publishedId), rejectedDraft: repairDraft };
      }
      if (draft.editorial.repairOfDeckId) {
        const live = get(s.decks, draft.editorial.repairOfDeckId, "Deck");
        if (acceptedCards.some((card) => live.cards.some((old) => old.id === card.id)))
          throw new Error("Repair card already exists in the published deck");
        live.cards.push(...marked(acceptedCards.map((card) => prepareCard(card))));
        live.contentVersion = (live.contentVersion || 0) + 1;
        live.editorial ||= {};
        live.editorial.reviewedCards = { ...live.editorial.reviewedCards, ...publishedEditorial.reviewedCards };
        live.editorial.uncheckedAtPublish = (live.editorial.uncheckedAtPublish || 0) + unchecked;
        live.quality = validateDeck(live, s.sources);
        followIntoDeck(live.id);
        s.drafts = s.drafts.filter((item) => item.id !== draft.id);
        return receipt(live.id);
      }
      const partialEdit = draft.editorial.partialEdit;
      draft.editorial = publishedEditorial;
      if (draft.editingDeckId) {
        const live = get(s.decks, draft.editingDeckId, "Deck");
        if ((live.contentVersion || 0) !== draft.baseVersion)
          throw new Error("Deck changed; reopen an editing draft");
        assertDeckPublishable(s, live.id);
        const updated = structuredClone(draft);
        // The learner's own fields come from the live card (prepareCard above), never from the draft's older copy.
        updated.cards = updated.cards.map((q) => prepareCard(q, live.cards.find((c) => c.id === q.id)));
        if (partialEdit) {
          publishedEditorial.reviewedCards = {
            ...live.editorial?.reviewedCards, ...publishedEditorial.reviewedCards };
          publishedEditorial.uncheckedAtPublish += live.editorial?.uncheckedAtPublish || 0;
          updated.editorial = publishedEditorial;
          const replacements = new Map(updated.cards.map((card) => [card.id, card]));
          updated.cards = [...live.cards.map((card) => replacements.get(card.id) || card),
            ...updated.cards.filter((card) => !live.cards.some((old) => old.id === card.id))];
        }
        delete updated.editingDeckId;
        delete updated.baseVersion;
        delete updated.draftVersion;
        const oldCardIds = live.cards.map((card) => card.id);
        Object.assign(live, updated, {
          id: live.id,
          archived: live.archived,
          contentVersion: (live.contentVersion || 0) + 1,
        });
        const keptIds = new Set(live.cards.map((card) => card.id));
        const removedCardIds = new Set(oldCardIds.filter((cid) => !keptIds.has(cid)));
        if (removedCardIds.size) pruneSkeletonRefs(s, { deckId: live.id, removedCardIds });
        preserveFinishedRunSnapshots(s, live);
        live.quality = validateDeck(live, s.sources);
        followIntoDeck(live.id);
        s.drafts = s.drafts.filter((d) => d.id !== draft.id);
        return receipt(live.id);
      }
      if (s.decks.some((d) => d.id === draft.id))
        throw new Error("Deck already exists; publish a new deck id");
      const published = structuredClone(draft);
      published.publishedAt = new Date().toISOString();
      const nextCards = marked(published.cards);
      published.cards = fromGeneratedSources ? sortCardsByReadingOrder(nextCards, s.sources) : nextCards;
      published.cards.forEach((q) => {
        q.addedAt ||= new Date().toISOString();
        q.review = initialReview(s.settings);
      });
      s.decks.push(published);
      s.drafts = s.drafts.filter((d) => d.id !== a.id);
      return receipt(finishDestination(draft.id));

    }
};
  return { handlers, mutations };
}

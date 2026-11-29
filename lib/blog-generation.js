import { findCard } from "./prereq.js";
import { isCountedWrongBookAttempt } from "./mastery.js";

const sensitive = /\b(?:PPT|slide|NUS|ISS)\b|课件|讲义|本课程|课堂录音|(?:[A-Za-z]:\\|\/Users\/|\/home\/)[^\s)]+|\.pdf\b/i;

function cardQuestion(card) {
  if (card?.kind === "cloze" && typeof card.cloze?.text === "string" && card.cloze.text.trim()) {
    return card.cloze.text;
  }
  return card.prompt;
}

function cardAnswer(card, en) {
  if (card?.kind === "cloze" && Array.isArray(card.cloze?.answers) && card.cloze.answers.length) {
    const sep = en ? "; " : "；";
    const formatted = card.cloze.answers
      .map((item) => {
        const value = String(item?.value ?? "").trim();
        if (!value) return "";
        const accept = Array.isArray(item?.accept)
          ? item.accept.map((alt) => String(alt ?? "").trim()).filter((alt) => alt && alt !== value)
          : [];
        return accept.length ? `${value} (${accept.join(" / ")})` : value;
      })
      .filter(Boolean)
      .join(sep);
    if (formatted) return formatted;
  }
  return card.answer;
}

export function blogGenerationInput(state, note, language) {
  const en = language === "en";
  const attempts = Array.isArray(state?.attempts) ? state.attempts : [];
  const items = [];
  for (const ref of note.cards || []) {
    let found;
    try { found = findCard(state, ref); } catch { continue; }
    const { deck, card } = found;
    let latest, unique;
    for (let i = attempts.length - 1; i >= 0; i -= 1) {
      const item = attempts[i];
      if (item?.quiz_id !== card.id || !isCountedWrongBookAttempt(item)) continue;
      if (item.deckId && item.deckId !== deck.id) continue;
      if (!item.deckId) {
        unique ??= !state.decks.some(other => other.id !== deck.id && other.cards.some(otherCard => otherCard.id === card.id));
        if (!unique) continue;
      }
      latest = item;
      break;
    }
    const needsReinforcement = latest
      ? (Number.isFinite(latest.grade) ? latest.grade < 3 : latest.correct === false)
      : false;
    items.push({
      topic: card.topic,
      objective: card.objective,
      question: cardQuestion(card),
      answer: cardAnswer(card, en),
      explanation: card.explanation,
      misconception: card.misconception,
      latestResult: needsReinforcement
        ? (en ? "Needs reinforcement" : "需要巩固")
        : latest ? (en ? "Practised" : "已练习") : (en ? "Unpractised" : "未练习"),
    });
  }
  if (!items.length) throw new Error("这篇笔记关联的原题都已移除，无法用 AI 起草；请重新关联题目或直接手动编辑");
  return items;
}

export const blogGenerationSystem = `Write a Chinese public learning note in Markdown from the supplied study cards. Turn every question into a generic, original scenario and explain the shared knowledge point, the common misconception and a worked example. Group related cards into one coherent article; if there is one card, write one focused article. Preserve mathematical notation in LaTeX. Do not copy question wording. Do not mention slides, PPT, lectures, source filenames, page numbers, schools, courses, teachers, people, private paths, or any personal information. Do not include invented citations or private source links. Do not claim a learner mastered a topic just because a note was written. Return Markdown only. The user will review before public posting.`;

export function checkedBlogMarkdown(value) {
  const markdown = String(value || "").trim().replace(/^```(?:markdown|md)?\s*\n/i, "")
    .replace(/\n```\s*$/, "");
  if (markdown.length < 100 || markdown.length > 100000) throw new Error("笔记内容长度不合适，请重试或手动编辑");
  if (sensitive.test(markdown)) throw new Error("草稿含资料或身份线索，请手动编写公开版后再发布");
  return markdown;
}

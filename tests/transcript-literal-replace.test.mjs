import test from "node:test";
import assert from "node:assert/strict";
import { applyCorrections, buildDocuments } from "../lib/transcript.js";
import { applyReview, itemKey } from "../lib/audio-review.js";

test("applyCorrections inserts replacement strings with $ patterns verbatim", () => {
  const cases = [
    { name: "double-dollar LaTeX", right: "$$x + y$$" },
    { name: "matched-substring $&", right: "$&" },
    { name: "left-context $`", right: "$`" },
    { name: "right-context $'", right: "$'" },
    { name: "literal $0", right: "$0" },
    { name: "capture-group $1", right: "$1" },
    { name: "named-capture $<name>", right: "$<name>" },
    { name: "currency and $& combo", right: "$$a$$ and $&" },
  ];

  for (const { name, right } of cases) {
    const text = "prefix placeholder suffix";
    const result = applyCorrections(text, [
      { wrong: "placeholder", right, context: "prefix placeholder suffix", confidence: "high", reason: name },
    ]);
    assert.equal(result.applied.length, 1, name);
    assert.equal(result.text, `prefix ${right} suffix`, name);
    assert.equal(result.applied[0].right, right, name);
  }
});

test("applyCorrections preserves LaTeX display math when replacing a Chinese term", () => {
  const right = "$$\\sum x_i$$";
  const text = "这里我们写出求和公式来推导结论";
  const result = applyCorrections(text, [
    { wrong: "求和公式", right, context: "写出求和公式来推导", confidence: "high", reason: "数学公式" },
  ]);
  assert.equal(result.applied.length, 1);
  assert.equal(result.text, `这里我们写出${right}来推导结论`);
  assert.equal(result.applied[0].right, right);
});

test("applyReview updates original and aligned translation with $ patterns verbatim and leaves untouched volumes identical", () => {
  const parts = [
    {
      titleZh: "记号",
      titleEn: "Notation",
      english: [
        "before token1 after",
        "before token2 after",
        "before token3 after",
        "before token4 after",
        "untouched original paragraph",
      ],
      chinese: [
        "前 占位一 后",
        "前 占位二 后",
        "前 占位三 后",
        "前 占位四 后",
        "未改动的译文段落",
      ],
    },
    {
      titleZh: "第二部分",
      titleEn: "Part Two",
      english: ["completely untouched volume"],
      chinese: ["完全未改动的分卷"],
    },
  ];

  const texts = buildDocuments({ filename: "math.mp3", titleEn: "Math", parts, limit: 250 });
  assert.equal(texts.length, 2);

  const unsure = (wrong, right, context) => ({
    wrong,
    right,
    context,
    reason: "复核",
    confidence: "low",
    skipped: "low-confidence",
  });

  const patterns = [
    { wrong: "token1", trWrong: "占位一", right: "$$x + y$$", trRight: "$$x + y$$" },
    { wrong: "token2", trWrong: "占位二", right: "$&", trRight: "$&" },
    { wrong: "token3", trWrong: "占位三", right: "$`", trRight: "$`" },
    { wrong: "token4", trWrong: "占位四", right: "$'", trRight: "$'" },
  ];

  const skipped = patterns.map((p) => unsure(p.wrong, p.right, `before ${p.wrong} after`));
  const corrections = { applied: [], appliedCount: 0, skippedCount: skipped.length, skipped };
  const decisions = new Map(
    patterns.map((p, idx) => [
      itemKey(skipped[idx]),
      { verdict: "apply", right: p.right, translation: { wrong: p.trWrong, right: p.trRight }, reason: "保留符号" },
    ]),
  );

  const result = applyReview({ texts, corrections, decisions, at: "2026-12-01T00:00:00Z" });
  assert.equal(result.applied, 4);
  for (const p of patterns) {
    assert.ok(result.texts[0].includes(`before ${p.right} after`), `original includes ${p.right}`);
    assert.ok(result.texts[0].includes(`前 ${p.trRight} 后`), `translation includes ${p.trRight}`);
  }
  assert.ok(result.texts[0].includes("untouched original paragraph"));
  assert.ok(result.texts[0].includes("未改动的译文段落"));
  assert.equal(result.texts[1], texts[1], "untouched volume comes back byte-identical");
});

test("applyReview does not corrupt a 2-char translation line when translation.wrong is empty or translation.right is non-string", () => {
  const parts = [
    {
      titleZh: "短句",
      titleEn: "Short",
      english: ["we split the patient first", "we check the collar next"],
      chinese: ["好的", "行吧"],
    },
  ];
  const texts = buildDocuments({ filename: "short.mp3", titleEn: "Short", parts });
  const item1 = {
    wrong: "patient",
    right: "partition",
    context: "we split the patient first",
    reason: "语境",
    confidence: "low",
    skipped: "low-confidence",
  };
  const item2 = {
    wrong: "collar",
    right: "column",
    context: "we check the collar next",
    reason: "语境",
    confidence: "low",
    skipped: "low-confidence",
  };
  const corrections = { applied: [], appliedCount: 0, skippedCount: 2, skipped: [item1, item2] };
  const decisions = new Map([
    [itemKey(item1), { verdict: "apply", right: "partition", translation: { wrong: "", right: "CORRUPT" }, reason: "空 wrong" }],
    [itemKey(item2), { verdict: "apply", right: "column", translation: { wrong: "行", right: null }, reason: "非字符串 right" }],
  ]);

  const result = applyReview({ texts, corrections, decisions, at: "2026-12-01T00:00:00Z" });
  assert.equal(result.applied, 2);
  assert.ok(result.texts[0].includes("we split the partition first"));
  assert.ok(result.texts[0].includes("we check the column next"));
  assert.ok(result.texts[0].includes("【中文对照】\n好的\n\n行吧"), "2-char translation line is untouched when wrong is empty");
  assert.ok(!result.texts[0].includes("CORRUPT"));
  assert.ok(result.texts[0].endsWith("\n\n行吧"), "translation line is untouched when right is not a string");
});

test("applyReview rejects empty/whitespace, multiline, and non-string translation edits and preserves alignment", () => {
  const parts = [
    {
      titleZh: "对齐",
      titleEn: "Alignment",
      english: [
        "first patient line",
        "second collar line",
        "third cache line",
        "fourth route line",
      ],
      chinese: [
        "我们拆病人一",
        "我们拆病人二",
        "共12个条目",
        "第四句原文译文",
      ],
    },
  ];
  const texts = buildDocuments({ filename: "align.mp3", titleEn: "Alignment", parts });
  const mk = (wrong, right, context) => ({
    wrong,
    right,
    context,
    reason: "语境",
    confidence: "low",
    skipped: "low-confidence",
  });
  const items = [
    mk("patient", "partition", "first patient line"),
    mk("collar", "column", "second collar line"),
    mk("cache", "cash", "third cache line"),
    mk("route", "root", "fourth route line"),
  ];
  const corrections = { applied: [], appliedCount: 0, skippedCount: items.length, skipped: items };

  const round1 = applyReview({
    texts,
    corrections,
    decisions: new Map([
      [itemKey(items[0]), { verdict: "apply", right: "partition", translation: { wrong: "病人", right: "分区\n\n破坏对齐" }, reason: "换行" }],
      [itemKey(items[2]), { verdict: "apply", right: "cash", translation: { wrong: 12, right: "24" }, reason: "数字 wrong" }],
      [itemKey(items[3]), { verdict: "apply", right: "root", translation: { wrong: "原文", right: "   " }, reason: "空白 right" }],
    ]),
    at: "2026-12-01T00:00:00Z",
  });
  assert.equal(round1.applied, 3);
  assert.ok(round1.texts[0].includes("我们拆病人一"), "multiline translation.right is ignored");
  assert.ok(round1.texts[0].includes("共12个条目"), "non-string translation.wrong is ignored");
  assert.ok(round1.texts[0].includes("第四句原文译文"), "whitespace-only translation.right is ignored");

  // Round 2 confirms alignment survived and empty translation.right is also rejected.
  const round2 = applyReview({
    texts: round1.texts,
    corrections: round1.corrections,
    decisions: new Map([
      [itemKey(items[1]), { verdict: "apply", right: "column", translation: { wrong: "病人", right: "字段" }, reason: "对齐保留" }],
    ]),
    at: "2026-12-01T00:01:00Z",
  });
  assert.equal(round2.applied, 1);
  assert.ok(round2.texts[0].includes("我们拆字段二"), "alignment preserved for follow-up review");

  const emptyRight = applyReview({
    texts,
    corrections: { applied: [], appliedCount: 0, skippedCount: 1, skipped: [items[0]] },
    decisions: new Map([
      [itemKey(items[0]), { verdict: "apply", right: "partition", translation: { wrong: "病人", right: "" }, reason: "空 right" }],
    ]),
    at: "2026-12-01T00:02:00Z",
  });
  assert.equal(emptyRight.applied, 1);
  assert.ok(emptyRight.texts[0].includes("我们拆病人一"), "empty translation.right does not delete text");
});

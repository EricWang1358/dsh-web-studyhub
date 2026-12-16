// A target is a forecast. A current result of 100% must still fail, including beside a forecast.
export function claimsFullCoverage(text) {
  const actual = text.replace(/目标 100%|到 100% 还要|target 100%|questions? to reach 100%|本轮后约 100%|about 100% after this round/gi, "");
  return /\b100%/.test(actual);
}

// A citation can quote the fixture's own "[Part 10: Preview Passage 10]". An error must never carry a part prefix.
export function exposesRefusal(text) {
  return /Unauthorized|Invalid API key|\b401\b|Part \d+:/.test(text.replace(/\[Part (\d+): Preview Passage \1\]/g, ""));
}

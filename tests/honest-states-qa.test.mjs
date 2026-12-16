import test from 'node:test';
import assert from 'node:assert/strict';
import { claimsFullCoverage, exposesRefusal } from '../scripts/qa/coverage-checks.mjs';

test('coverage QA distinguishes a forecast from a claim about the current run', () => {
  for (const forecast of [
    '本轮后约 100% → 目标 100%', '98% → about 100% after this round → target 100%',
    '覆盖 65% · 目标 100%', '本轮后约 96%，到 100% 还要 2 轮',
    'Coverage 90% · target 100%', 'About 96% after this round, 8 questions to reach 100%',
  ]) {
    assert.equal(claimsFullCoverage(forecast), false, forecast);
    assert.equal(claimsFullCoverage(forecast + ' · Coverage 100%'), true, forecast);
    assert.equal(claimsFullCoverage('覆盖 100% · ' + forecast), true, forecast);
  }
  assert.equal(claimsFullCoverage('已完成 99%'), false);
  assert.equal(claimsFullCoverage('100%'), true);
});

test('coverage QA checks provider errors even beside a quoted transcript heading', () => {
  const heading = '[Part 10: Preview Passage 10]';
  assert.equal(exposesRefusal(heading), false);
  for (const leak of ['Invalid API key', '401 Unauthorized', 'Part 2: the service refused the request']) {
    assert.equal(exposesRefusal(heading + ' ' + leak), true, leak);
  }
});

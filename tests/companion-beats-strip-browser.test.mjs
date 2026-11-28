/* global document */
import test from 'node:test';
import assert from 'node:assert/strict';
import { getSampleCompanionBundle } from '../web-demo/sample-companions.js';
import { launchChromium, skipMissingChromium } from '../scripts/qa/browser.mjs';

/* The beats strip at the top of a companion scrolls sideways when its steps do not fit. The step being shown must stay
   inside the strip's visible box, and a cut edge must be faded, so the strip never shows only earlier steps plus a
   half label (README companion shot, PR #1798). Sample companion, no network. */

async function beatsState(page) {
  return page.evaluate(() => {
    const strip = document.getElementById('beats');
    const now = strip.querySelector('.beat.is-now');
    const box = strip.getBoundingClientRect();
    const beat = now?.getBoundingClientRect();
    return {
      overflowing: strip.scrollWidth > strip.clientWidth,
      label: now?.textContent || '',
      inside: Boolean(beat) && beat.left >= box.left - 1 && beat.right <= box.right + 1,
      start: strip.classList.contains('is-clipped-start'),
      end: strip.classList.contains('is-clipped-end'),
      pageX: globalThis.scrollX,
    };
  });
}

test('companion beats strip keeps the current step visible and fades cut edges', { timeout: 120000 }, async t => {
  let browser;
  try { browser = await launchChromium(); } catch (error) { skipMissingChromium(t, error); return; }
  try {
    const { html, lesson } = getSampleCompanionBundle('comp-demo-damping', 'en');
    const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
    await page.setContent(html, { waitUntil: 'load' });
    await page.locator('#beats .beat.is-now').waitFor({ state: 'attached', timeout: 15000 });

    const first = await beatsState(page);
    assert.equal(first.overflowing, true, 'at 1100 px the sample has more steps than fit, so the strip scrolls');
    assert.equal(first.inside, true, 'the first step is visible on open');
    assert.equal(first.start, false, 'nothing is cut at the start of the strip on open');
    assert.equal(first.end, true, 'the cut right edge is faded');

    const lastBeat = lesson.beats.at(-1);
    const lastSlide = lesson.slides.findIndex(slide => slide.beat === lastBeat.id);
    assert.ok(lastSlide > 0, 'the sample has a slide in its last step');
    await page.locator('#count.toc__btn').click();
    await page.locator('.toc__item').nth(lastSlide).click();
    await page.waitForFunction(label => document.querySelector('#beats .beat.is-now')?.textContent === label, lastBeat.label, { timeout: 15000 });

    const last = await beatsState(page);
    assert.equal(last.label, lastBeat.label);
    assert.equal(last.inside, true, `the current step "${last.label}" is inside the strip's visible box`);
    assert.equal(last.start, true, 'the strip scrolled, and its cut left edge is faded');
    assert.equal(last.pageX, 0, 'only the strip scrolled, not the page');
  } finally {
    await browser.close();
  }
});

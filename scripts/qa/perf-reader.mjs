/* Build the panel first: npm run build
   node scripts/qa/perf-reader.mjs [--out output/perf/reader] [--rounds 2] [--width 1440] [--trace]
   The original PDF view shows one page at a time. Jump to the final page with its real page control, scroll inside
   the canvas view at 200%, and return to the cached first page. The converted reading surface has a separate regression. */
/* global document, window, PerformanceObserver, requestAnimationFrame */
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { availableParallelism, cpus } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createStudyRuntime } from '../../lib/runtime/builtins.js';
import { chooseMore } from '../../tests/helpers/reader-more.mjs';
import { launchChromium } from './browser.mjs';
import { buildFixtures, FORMULAS } from './formula-pdf-fixture.mjs';
import { openPage, startLateServer } from './layout-late.mjs';
import { openQaPage } from './nav-reveal.mjs';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const PDF_VIEW = '.reader-pdf-view';
const round = value => Math.round(value * 10) / 10;
const mib = bytes => round(bytes / 1024 ** 2);

async function scrollOriginal(view) {
  return view.evaluate(async node => {
    node.scrollTop = 0;
    const target = Math.min(node.scrollHeight - node.clientHeight, 600);
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const started = await frame();
    let now = started;
    const gaps = [];
    while (now - started < 600) {
      const next = await frame();
      gaps.push(next - now);
      now = next;
      node.scrollTop = target * Math.min(1, (now - started) / 600);
    }
    return { pixels: node.scrollTop, ms: now - started, frames: gaps.length, gaps };
  });
}

async function waitForPaint(page, number, total) {
  const match = 'Formula fixture page ' + number + ' of ' + total;
  await page.waitForFunction(([selector, number, text]) => {
    const view = document.querySelector(selector);
    const canvas = view?.querySelector('canvas');
    return view?.dataset.pdfPage === String(number) && canvas?.getBoundingClientRect().height > 0
      && view.querySelector('.reader-pdf-text')?.textContent.includes(text);
  }, [PDF_VIEW, number, match]);
}

async function startTrace(cdp) {
  const traceEvents = [];
  cdp.on('Tracing.dataCollected', ({ value }) => {
    for (const entry of value) traceEvents.push(entry);
  });
  const done = new Promise(resolve => cdp.once('Tracing.tracingComplete', resolve));
  await cdp.send('Tracing.start', {
    traceConfig: { includedCategories: ['devtools.timeline', 'blink.user_timing'] },
  });
  return async path => {
    await cdp.send('Tracing.end');
    await done;
    await writeFile(path, JSON.stringify({ traceEvents }));
  };
}

async function measureReader(browser, running, fixture, { width, roundIndex, out, trace }) {
  const { context, page, errors } = await openPage(browser, running, { width, height: 900, lang: 'zh', theme: 'light' });
  try {
    await page.goto(running.server.url);
    await openQaPage(page, 'sources');
    await page.locator('.source-doc', { hasText: 'formulas-' + fixture.pages }).first().locator('.source-main').click();
    const reader = page.locator('.study-document-viewer');
    await reader.waitFor();

    const cdp = await context.newCDPSession(page);
    const tracePath = trace ? 'trace-' + fixture.pages + 'p-run-' + roundIndex + '.json' : null;
    const endTrace = tracePath ? await startTrace(cdp) : null;
    await page.evaluate(() => {
      const tasks = [];
      const observer = new PerformanceObserver(list => {
        for (const entry of list.getEntries()) tasks.push({ at: entry.startTime, ms: entry.duration });
      });
      observer.observe({ type: 'longtask' });
      window.readerPerf = { tasks, observer };
      window.performance.mark('studyhub:original-open');
    });

    let active = true;
    const heap = [];
    const collect = (async () => {
      const started = performance.now();
      while (active) {
        const { usedSize, totalSize } = await cdp.send('Runtime.getHeapUsage');
        heap.push({ ms: round(performance.now() - started), usedBytes: usedSize, totalBytes: totalSize });
        await delay(50);
      }
    })();
    collect.catch(() => {}); // Always awaited after the journey, including on failure.
    const total = fixture.pages;
    const mark = name => page.evaluate(name => window.performance.mark(name).startTime, 'studyhub:' + name);
    let openAt, first, jumpAt, landing, backAt, returned, scrolling;
    try {
      openAt = await page.evaluate(() => window.performance.getEntriesByName('studyhub:original-open')[0].startTime);
      await chooseMore(page, '原始 PDF', { viewer: reader });
      await waitForPaint(page, 1, total);
      first = await mark('first-paint');
      const view = page.locator(PDF_VIEW);
      await view.evaluate(element => { element.dataset.perfReaderSameView = '1'; });
      const bar = reader.locator('.reader-pdf-bar');
      const initialWidth = await view.locator('canvas').evaluate(canvas => canvas.getBoundingClientRect().width);
      const zoom = bar.getByRole('button', { name: '放大', exact: true });
      await zoom.click();
      await zoom.click();
      await page.waitForFunction(([selector, initialWidth]) => {
        return document.querySelector(selector + ' canvas').getBoundingClientRect().width > initialWidth * 1.8
          && document.querySelector(selector + ' .reader-pdf-text').textContent.includes('Formula fixture page 1 of');
      }, [PDF_VIEW, initialWidth]);
      assert.equal(await bar.locator('.reader-pdf-bar__zoom').innerText(), '200%');

      const box = bar.getByRole('spinbutton', { name: '页码', exact: true });
      const show = async (number, action) => {
        await box.fill(String(number));
        const start = await mark(action);
        await box.press('Enter');
        await waitForPaint(page, number, total);
        return [start, await mark(action + '-painted')];
      };
      [jumpAt, landing] = await show(total, 'jump-final');
      const visibleText = await view.locator('.reader-pdf-text').innerText();
      for (const formula of FORMULAS) assert.ok(visibleText.includes(formula), 'missing printed formula: ' + formula);
      await mark('scroll-final');
      const sample = await scrollOriginal(view);
      scrolling = { ...sample, fps: round(sample.frames * 1000 / sample.ms), worstGapMs: round(Math.max(...sample.gaps)) };
      await mark('scroll-final-done');
      assert.ok(scrolling.pixels > 0, 'the reader actually scrolls down the original page');
      await page.screenshot({ path: join(out, String(total) + 'p-run-' + roundIndex + '-scrolled.png') });

      [backAt, returned] = await show(1, 'return-first');
      assert.equal(await view.getAttribute('data-perf-reader-same-view'), '1');
      assert.equal(await bar.locator('.reader-pdf-bar__zoom').innerText(), '200%');
      assert.equal(await view.evaluate(element => element.scrollTop), 0);
      assert.equal(await reader.locator('.reader-original iframe').count(), 0);
      assert.deepEqual(errors, []);
    } finally {
      active = false;
      await collect;
    }
    const tasks = await page.evaluate(() => {
      const { observer, tasks } = window.readerPerf;
      const pending = observer.takeRecords().map(entry => ({ at: entry.startTime, ms: entry.duration }));
      observer.disconnect();
      return tasks.concat(pending);
    });
    if (endTrace) await endTrace(join(out, tracePath));
    const journeyTasks = tasks.filter(task => task.at >= openAt && task.at <= returned);
    return {
      pages: total, sha256: fixture.sha256, round: roundIndex, traced: Boolean(tracePath), tracePath,
      firstRenderMs: round(first - openAt), finalPageMs: round(landing - jumpAt), returnToCachedPageMs: round(returned - backAt),
      peakPageHeapMiB: mib(Math.max(...heap.map(sample => sample.usedBytes))),
      longTasksOver200Ms: journeyTasks.filter(task => task.ms > 200).length,
      scrolling, heap, longTasks: journeyTasks,
    };
  } finally {
    await context.close();
  }
}

async function run({ out, rounds, width, trace }) {
  const { results: fixtures } = await buildFixtures(join(out, 'fixtures'));
  const running = await startLateServer({
    distDir: join(repoRoot, 'dist'),
    async seed(root) {
      const runtime = createStudyRuntime(root);
      try {
        for (const fixture of fixtures) {
          const result = await runtime.call('materials.document.import', {
            filename: 'formulas-' + fixture.pages + '.pdf',
            dataBase64: (await readFile(fixture.path)).toString('base64'),
            courses: ['Reader QA'],
          });
          assert.equal(result.sourceIds.length, fixture.pages, 'the import must retain the complete PDF');
          assert.equal(result.originalAvailable, true);
        }
      } finally {
        await runtime.dispose();
      }
    },
  });
  const results = [];
  let browser;
  try {
    browser = await launchChromium();
    const environment = {
      node: process.version, platform: process.platform, chromium: browser.version(),
      cpu: cpus()[0]?.model, availableParallelism: availableParallelism(), width, height: 900,
    };
    for (const fixture of fixtures) {
      for (let roundIndex = 1; roundIndex <= rounds; roundIndex++) {
        const result = await measureReader(browser, running, fixture, { width, roundIndex, out, trace: false });
        results.push(result);
        const { heap, scrolling, longTasks, ...summary } = result;
        console.log(JSON.stringify({ ...summary, scrollFps: scrolling.fps, worstGapMs: scrolling.worstGapMs }));
      }
    }
    // A separate trace pass avoids mixing instrumentation cost into the matched samples.
    const traceRun = trace ? await measureReader(browser, running, fixtures.at(-1), { width, roundIndex: rounds + 1, out, trace }) : null;
    await writeFile(join(out, 'result.json'), JSON.stringify({ environment, results, traceRun }, null, 2) + '\n');
  } finally {
    await browser?.close();
    await running.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: {
      out: { type: 'string', default: join(repoRoot, 'output/perf/reader') },
      rounds: { type: 'string', default: '2' },
      width: { type: 'string', default: '1440' },
      trace: { type: 'boolean', default: false },
    },
  });
  const rounds = Number(values.rounds), width = Number(values.width);
  assert.ok(Number.isSafeInteger(rounds) && rounds >= 1 && rounds <= 10, 'rounds must be between 1 and 10');
  assert.ok(Number.isSafeInteger(width) && width >= 320 && width <= 3840, 'width must be between 320 and 3840');
  await run({ ...values, out: resolve(values.out), rounds, width });
}

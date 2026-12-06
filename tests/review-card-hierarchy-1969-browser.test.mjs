/* global document, window, localStorage, getComputedStyle, NodeFilter */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudyService } from '../lib/service.js';
import { buildPreview } from '../scripts/build.mjs';
import { createPreviewServer, previewCall } from '../scripts/preview-server.mjs';
import { createFakeModel } from '../scripts/fake-model.mjs';
import { launchChromium, skipMissingChromium } from '../scripts/qa/browser.mjs';
import { scrubProcessEnv } from '../scripts/qa/env.mjs';
import { waitForGradeIntervals } from './helpers/grade-row.mjs';

/* Issue #1969 behavioral regression suite:
   Verifies real Chromium geometry & computed styles (1440×900 & 420×900, light & dark) across:
   1. Post-answer hierarchy: flush-start alignment of 还有疑问？就地追问, non-stuck sticky bar transparency,
      reduced stacked horizontal borders, and spacing separating closed <PostAnswerDetails> from <LearningActions>.
   2. Wrong-choice restraint: no full-sentence line-through on wrong option text, softened [data-practice-tip-ring]
      without dashed steel-blue outline, and .practice-tip[popover] clear of .question-card bottom border.
   3. Card header demotion: borderless .question-live-mastery and <= 2 compact rows at 420px.
   4. Flashcard 0–5 grading: restrained resting colors without 3 saturated hues, single-line .grade-gap notes
      at 1440px, and .grade-gaps-tip without dotted underline. */

async function seedLibrary(root) {
  await mkdir(root, { recursive: true });
  const service = new StudyService(root);
  await service.call('snapshot');
  await service.store.update((s) => {
    s.sources.push({
      id: 'src-1',
      title: '分布式系统原理第 4 章',
      course: '分布式系统',
      format: 'md',
      text: '# 第 4 章 共识与幂等\n\n幂等性保证同一请求重试多次与执行一次产生的外部状态完全一致。',
      createdAt: '2026-10-01T00:00:00.000Z',
    });
    s.decks.push({
      id: 'deck-choice',
      title: '分布式系统 · 幂等与共识',
      course: '分布式系统',
      folder: '',
      publishedAt: '2026-10-01T00:00:00.000Z',
      cards: [
        {
          id: 'q1',
          kind: 'quiz',
          topic: '幂等与重试机制',
          objective: '理解幂等在网络超时重试中的作用',
          prompt: '在分布式支付系统中，为什么客户端在收到网络超时后重试请求之前，服务端必须保证接口幂等？',
          answer: '防止超时前已成功执行的请求被重复扣款',
          hint: '思考请求已经到达服务端但响应丢失的情况。',
          explanation: '网络超时并不等价于请求失败，服务端可能已经完成扣款只是响应在返回途中丢失。若接口不具备幂等性，客户端重试会触发第二次扣款；通过幂等键去重后，重复请求只会返回同一结果。',
          misconception: '很多同学误以为超时就代表服务端未收到请求。',
          citations: [{ sourceId: 'src-1', quote: '幂等性保证同一请求重试多次与执行一次产生的外部状态完全一致。', page: 42 }],
          sourceRef: { sourceId: 'src-1', page: 42 },
          options: [
            { id: 'a', text: '防止超时前已成功执行的请求在重试时被重复扣款', correct: true, explanation: '正确：超时可能发生在响应回传阶段，幂等键能防止重复副作用。' },
            { id: 'b', text: '因为网络超时说明请求一定没有到达服务端，需要跳过日志落盘', correct: false, explanation: '错误：超时无法区分请求丢失还是响应丢失。' },
            { id: 'c', text: '因为 TCP 协议无法保证单次连接内的数据包顺序', correct: false, explanation: '错误：TCP 保证单连接内字节流有序。' },
          ],
        },
        {
          id: 'q2',
          kind: 'quiz',
          topic: '共识算法基础',
          objective: '理解多数派交集性质',
          prompt: 'Raft 共识算法要求日志提交必须获得多数派节点确认，其核心原因是什么？',
          answer: '任意两个多数派集合必有至少一个公共节点',
          hint: '从抽屉原理出发。',
          explanation: '任意两个超过半数的节点集合必然存在交集，从而确保新选出的 Leader 包含所有已提交日志。',
          misconception: '多数派并不是为了提高吞吐量。',
          citations: [{ sourceId: 'src-1', quote: '幂等性保证同一请求重试多次与执行一次产生的外部状态完全一致。', page: 45 }],
          options: [
            { id: 'a', text: '任意两个多数派集合必有至少一个公共节点', correct: true, explanation: '正确：多数派交集性质是安全性的基石。' },
            { id: 'b', text: '可以线性提升集群写入吞吐量', correct: false, explanation: '错误：多数派同步会增加写延迟。' },
          ],
        },
      ],
    });
    s.decks.push({
      id: 'deck-flash',
      title: '分布式系统 · 闪卡',
      course: '分布式系统',
      folder: '',
      publishedAt: '2026-10-01T00:00:00.000Z',
      cards: [
        {
          id: 'f1',
          kind: 'flashcard',
          topic: '线性一致性与因果一致性',
          objective: '区分强一致模型边界',
          prompt: '请对比线性一致性与顺序一致性最核心的差异。',
          answer: '线性一致性额外要求操作顺序尊重真实物理时间上的先后关系；顺序一致性只要求全局顺序一致。',
          hint: '关注是否受真实时间约束。',
          explanation: '线性一致性是最强的单对象一致性模型。',
          misconception: '两者都提供单一全局顺序。',
          citations: [],
        },
      ],
    });
  });
  service.dispose?.();
}

async function openContext(browser, { width, height, theme = 'light', language = 'zh' }) {
  const context = await browser.newContext({ viewport: { width, height }, locale: language === 'zh' ? 'zh-CN' : 'en-US', colorScheme: theme });
  await context.addInitScript((lang) => {
    localStorage.setItem('study-ui-language', lang);
    localStorage.setItem('study-theme', 'auto');
    localStorage.setItem('study-autopilot', 'off');
    localStorage.removeItem('study-practice-tips');
  }, language);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(String(err)));
  return { context, page, errors };
}

test('#1969: review card header, post-answer hierarchy, wrong-choice restraint, and flashcard 0–5 grading polish', { timeout: 300000 }, async (t) => {
  let browser;
  try { browser = await launchChromium(); } catch (error) { skipMissingChromium(t, error); return; }
  scrubProcessEnv();
  const base = await mkdtemp(join(tmpdir(), 'study-1969-'));
  const distDir = join(base, 'dist');
  const libraryRoot = join(base, 'library');
  await buildPreview({ outdir: distDir });
  await seedLibrary(libraryRoot);
  const server = await createPreviewServer({
    libraryRoot,
    home: join(base, 'home'),
    port: 0,
    model: createFakeModel({ latencyMs: 20 }),
    distDir,
  });
  t.after(async () => {
    await browser.close().catch(() => {});
    await server.close().catch(() => {});
    await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  // ── 1, 2 & 3. Choice question answered wrong (1 context reused for 1440 light, 1440 dark, and 420 stuck-bar/header) ──
  const desktopSnapshots = {};
  let narrowSnapshot = null;
  let choiceErrors = [];
  {
    const snap = await previewCall(server, 'snapshot', {});
    for (const r of snap.runs || []) await previewCall(server, 'review.end', { runId: r.id });
    await previewCall(server, 'review.start', { deckId: 'deck-choice', mode: 'path', fresh: true, ordered: true });
    const { context, page, errors } = await openContext(browser, { width: 1440, height: 900, theme: 'light' });
    choiceErrors = errors;
    try {
      await page.goto(server.url);
      await page.locator('[data-usage="home.start"]').first().click({ timeout: 30000 });
      await page.locator('.options .option', { hasText: '一定没有到达服务端' }).click({ timeout: 20000 });
      await page.locator('.next-due').waitFor({ timeout: 15000 });
      await page.evaluate(() => document.querySelector('.question-toolbar')?.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await page.locator('.practice-tip').waitFor({ state: 'visible', timeout: 10000 });
      await page.locator('[data-practice-tip-ring]').waitFor({ state: 'visible', timeout: 10000 });

      for (const theme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme: theme });
        await page.locator(`.study-app[data-theme="${theme}"]`).waitFor({ timeout: 5000 });
        desktopSnapshots[theme] = await page.evaluate(() => {
          const host = document.querySelector('.study-app');
          const resolveToken = (prop, token) => {
            const probe = document.createElement('div');
            probe.style.position = 'fixed';
            probe.style.visibility = 'hidden';
            probe.style[prop] = token;
            host.append(probe);
            const val = getComputedStyle(probe)[prop];
            probe.remove();
            return val;
          };
          const textStart = (el) => {
            const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            const range = document.createRange();
            let minLeft = Infinity;
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
              if (!node.nodeValue.trim()) continue;
              range.selectNodeContents(node);
              for (const r of range.getClientRects()) if (r.width > 0) minLeft = Math.min(minLeft, r.left);
            }
            return minLeft;
          };

          const card = document.querySelector('.question-card');
          const cardRect = card.getBoundingClientRect();
          const tip = document.querySelector('.practice-tip');
          const tipRect = tip.getBoundingClientRect();
          const ring = document.querySelector('[data-practice-tip-ring]');
          const ringCs = getComputedStyle(ring);

          const wrongMd = document.querySelector('.option.incorrect > div > .md:first-child');
          const wrongMdCs = getComputedStyle(wrongMd);
          const wrongLetter = document.querySelector('.option.incorrect .option-letter');
          const wrongState = document.querySelector('.option.incorrect .answer-state');

          const mastery = document.querySelector('.question-live-mastery');
          const masteryCs = mastery ? getComputedStyle(mastery) : null;

          const explH3 = document.querySelector('.explanation > h3');
          const inlineAskBtn = document.querySelector('.explanation-inline-ask button');

          const postMore = document.querySelector('details.post-answer-more');
          const learningRow = document.querySelector('.assist-actions[aria-label="引导学习方式"]');
          const postMoreRect = postMore.getBoundingClientRect();
          const learningRect = learningRow.getBoundingClientRect();

          const stickyBar = document.querySelector('.review-sticky-bar');
          const stickyCs = getComputedStyle(stickyBar);
          const stickyStuck = stickyBar.hasAttribute('data-stuck');

          const borderTopCount = [
            stickyBar,
            document.querySelector('.explanation'),
            document.querySelector('.citation-disclosure'),
            ...document.querySelectorAll('details.post-answer-more'),
            document.querySelector('.learning-actions'),
          ].filter(Boolean).filter((el) => parseFloat(getComputedStyle(el).borderTopWidth) > 0).length;

          const badOnPaper = (() => {
            const probe = document.createElement('div');
            probe.style.color = 'var(--bad)';
            card.append(probe);
            const val = getComputedStyle(probe).color;
            probe.remove();
            return val;
          })();

          return {
            overflow: document.documentElement.scrollWidth - window.innerWidth,
            tipClearOfCardBottom: tipRect.top >= cardRect.bottom + 1 || tipRect.bottom <= cardRect.bottom - 16,
            tipTop: Math.round(tipRect.top),
            tipBottom: Math.round(tipRect.bottom),
            cardBottom: Math.round(cardRect.bottom),
            ringOutlineStyle: ringCs.outlineStyle,
            ringOutlineColor: ringCs.outlineColor,
            infoInk: resolveToken('color', 'var(--info-ink)'),
            wrongTextDeco: wrongMdCs.textDecorationLine,
            wrongTextColor: wrongMdCs.color,
            badOnPaper,
            hasWrongLetter: !!wrongLetter && wrongLetter.getClientRects().length > 0,
            hasWrongState: !!wrongState && wrongState.innerText.includes('你的选择'),
            masteryBorderWidth: masteryCs?.borderTopWidth,
            masteryBg: masteryCs?.backgroundColor,
            inlineAskDelta: Math.abs(textStart(inlineAskBtn) - textStart(explH3)),
            stickyStuck,
            stickyBg: stickyCs.backgroundColor,
            stickyBorderTop: stickyCs.borderTopWidth,
            postMoreOpen: postMore.open,
            gapPostMoreToLearning: Math.round(learningRect.top - postMoreRect.bottom),
            borderTopCount,
          };
        });
      }

      // Resize same answered choice page to 420×900 light to verify compact <= 2-row header AND stuck-bar opaque styling
      await page.emulateMedia({ colorScheme: 'light' });
      await page.locator('.study-app[data-theme="light"]').waitFor({ timeout: 5000 });
      await page.setViewportSize({ width: 420, height: 900 });
      await page.evaluate(() => {
        const scroller = document.querySelector('.study-app main') || document.querySelector('.study-app');
        if (scroller) scroller.scrollTop = 0;
        document.querySelector('.question-card')?.scrollIntoView({ block: 'start', behavior: 'instant' });
      });
      await page.locator('.review-sticky-bar[data-stuck]').waitFor({ timeout: 5000 });
      narrowSnapshot = await page.evaluate(() => {
        const meta = document.querySelector('.question-meta');
        const metaRect = meta.getBoundingClientRect();
        const items = [
          meta.querySelector(':scope > span:first-child > span'),
          meta.querySelector('.question-live-mastery'),
          meta.querySelector('.question-meta__topic'),
          meta.querySelector('.question-meta__action'),
        ].filter((el) => el && el.getClientRects().length > 0);
        const rows = [];
        for (const el of items) {
          const r = el.getBoundingClientRect();
          const mid = (r.top + r.bottom) / 2;
          if (!rows.some((y) => Math.abs(y - mid) < 12)) rows.push(mid);
        }
        const stickyBar = document.querySelector('.review-sticky-bar');
        const stickyCs = getComputedStyle(stickyBar);
        return {
          rowCount: rows.length,
          height: Math.round(metaRect.height),
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          stickyStuck: stickyBar.hasAttribute('data-stuck'),
          stickyBg: stickyCs.backgroundColor,
          stickyBorderTop: stickyCs.borderTopWidth,
        };
      });
    } finally {
      await context.close();
    }
  }

  await t.test('1. post-answer explanation removes stacked borders, aligns inline ask, and separates PostAnswerDetails from LearningActions', () => {
    for (const theme of ['light', 'dark']) {
      const desktop = desktopSnapshots[theme];
      const tag = `1440 ${theme}`;
      assert.ok(desktop.overflow <= 0, `${tag}: no horizontal overflow (${desktop.overflow})`);
      assert.ok(desktop.inlineAskDelta <= 2, `${tag}: 还有疑问？就地追问 aligns with 理解这道题 left edge (delta=${desktop.inlineAskDelta}px)`);
      assert.equal(desktop.stickyStuck, false, `${tag}: sticky bar is not stuck when card fits`);
      assert.equal(desktop.stickyBg, 'rgba(0, 0, 0, 0)', `${tag}: non-stuck sticky bar has transparent background (${desktop.stickyBg})`);
      assert.equal(desktop.stickyBorderTop, '0px', `${tag}: non-stuck sticky bar draws no top border`);
      assert.ok(desktop.borderTopCount <= 2, `${tag}: post-answer area keeps <= 2 horizontal hairlines (got ${desktop.borderTopCount})`);
      assert.equal(desktop.postMoreOpen, false, `${tag}: PostAnswerDetails starts collapsed`);
      assert.ok(desktop.gapPostMoreToLearning >= 12, `${tag}: clear gap between closed PostAnswerDetails and LearningActions (${desktop.gapPostMoreToLearning}px)`);
    }
    assert.deepEqual(choiceErrors, [], 'choice page: no page errors');
  });

  await t.test('2. wrong-choice state drops full-sentence strikethrough, softens tip ring, and keeps practice tip off card bottom border', () => {
    for (const theme of ['light', 'dark']) {
      const desktop = desktopSnapshots[theme];
      const tag = `1440 ${theme}`;
      assert.equal(desktop.wrongTextDeco, 'none', `${tag}: wrong choice sentence drops line-through`);
      assert.notEqual(desktop.wrongTextColor, desktop.badOnPaper, `${tag}: wrong choice sentence avoids high-saturation --bad full-sentence red`);
      assert.ok(desktop.hasWrongLetter && desktop.hasWrongState, `${tag}: wrong choice keeps option mark and 你的选择 verdict`);
      assert.notEqual(desktop.ringOutlineStyle, 'dashed', `${tag}: tip ring drops dashed outline`);
      assert.notEqual(desktop.ringOutlineColor, desktop.infoInk, `${tag}: tip ring drops steel-blue --info-ink`);
      assert.ok(desktop.tipClearOfCardBottom, `${tag}: practice tip (${desktop.tipTop}..${desktop.tipBottom}) does not overlap card bottom border (${desktop.cardBottom})`);
    }
  });

  await t.test('3. card header demotes .question-live-mastery, compacts 420px into <= 2 rows, and stuck sticky bar paints opaque surface + hairline', () => {
    for (const theme of ['light', 'dark']) {
      const desktop = desktopSnapshots[theme];
      assert.equal(desktop.masteryBorderWidth, '0px', `1440 ${theme}: .question-live-mastery drops pill border`);
      assert.equal(desktop.masteryBg, 'rgba(0, 0, 0, 0)', `1440 ${theme}: .question-live-mastery drops pill background`);
    }
    assert.ok(narrowSnapshot.overflow <= 0, `420px: no horizontal overflow (${narrowSnapshot.overflow})`);
    assert.ok(narrowSnapshot.rowCount <= 2, `420px: .question-meta compacts into <= 2 rows (got ${narrowSnapshot.rowCount} rows, height ${narrowSnapshot.height}px)`);
    assert.ok(narrowSnapshot.height <= 74, `420px: .question-meta height stays compact (${narrowSnapshot.height}px)`);
    assert.equal(narrowSnapshot.stickyStuck, true, '420px: sticky bar carries data-stuck when stuck over scrolled card');
    assert.notEqual(narrowSnapshot.stickyBg, 'rgba(0, 0, 0, 0)', `420px: stuck sticky bar paints opaque surface (${narrowSnapshot.stickyBg})`);
    assert.equal(narrowSnapshot.stickyBorderTop, '1px', `420px: stuck sticky bar draws 1px top hairline (${narrowSnapshot.stickyBorderTop})`);
  });

  await t.test('4. flashcard 0–5 grading keeps its notes readable before and after reveal', async () => {
    const gradingOf = (page) => page.evaluate(async () => {
      await document.fonts.ready;
      const host = document.querySelector('.study-app');
      const resolveColor = (token) => {
        const probe = document.createElement('div');
        probe.style.color = token;
        host.append(probe);
        const val = getComputedStyle(probe).color;
        probe.remove();
        return val;
      };
      const grades = [...document.querySelectorAll('.grade-scale .grade')];
      const numeralColors = grades.map((btn) => getComputedStyle(btn.querySelector('strong')).color);
      const buttonBgs = grades.map((btn) => getComputedStyle(btn).backgroundColor);
      const gapLines = [...document.querySelectorAll('.grade .grade-gap')].map((el) => {
        const lh = parseFloat(getComputedStyle(el).lineHeight) || 18;
        return { text: el.innerText.trim(), lines: Math.round(el.getBoundingClientRect().height / lh), overflow: el.scrollWidth - el.clientWidth };
      });
      const gapsTip = document.querySelector('.grade-gaps-tip');
      return {
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        numeralColors,
        uniqueNumeralColors: [...new Set(numeralColors)].length,
        badInk: resolveColor('var(--bad-ink)'),
        warnInk: resolveColor('var(--warn-ink)'),
        okInk: resolveColor('var(--ok-ink)'),
        buttonBgs,
        gapLines,
        gapsTipDecoLine: gapsTip ? getComputedStyle(gapsTip).textDecorationLine : undefined,
      };
    });

    const assertDesktop = (grading, tag, language) => {
      assert.ok(grading.overflow <= 0, `${tag}: no horizontal overflow (${grading.overflow})`);
      assert.ok(grading.uniqueNumeralColors <= 2, `${tag}: resting 0–5 numerals avoid 3 competing saturated hues (got ${grading.uniqueNumeralColors}: ${JSON.stringify(grading.numeralColors)})`);
      assert.notEqual(grading.numeralColors[0], grading.badInk, `${tag}: resting grade 0 avoids saturated --bad-ink`);
      assert.notEqual(grading.numeralColors[3], grading.warnInk, `${tag}: resting grade 3 avoids saturated --warn-ink`);
      assert.notEqual(grading.numeralColors[5], grading.okInk, `${tag}: resting grade 5 avoids saturated --ok-ink`);
      assert.ok(grading.buttonBgs.every((bg) => bg !== 'rgba(0, 0, 0, 0)'), `${tag}: grade buttons carry subtle surface support`);
      for (const item of grading.gapLines) {
        if (language === 'zh') assert.equal(item.lines, 1, `${tag}: grade-gap "${item.text}" fits cleanly on 1 line at 1440px (got ${item.lines} lines)`);
        else assert.ok(item.lines <= 2, `${tag}: grade-gap "${item.text}" fits on no more than 2 lines (got ${item.lines} lines)`);
        assert.ok(item.overflow <= 1, `${tag}: "${item.text}" stays inside its grade button`);
      }
    };

    for (const [language, pendingText] of [['zh', '明日再练（不重排本轮）'], ['en', 'Tomorrow (no round retry)']]) {
      const snap = await previewCall(server, 'snapshot', {});
      for (const r of snap.runs || []) await previewCall(server, 'review.end', { runId: r.id });
      await previewCall(server, 'review.start', { deckId: 'deck-flash', mode: 'flashcard', fresh: true, ordered: true });
      const { context, page, errors } = await openContext(browser, { width: 1440, height: 900, language });
      const gate = Promise.withResolvers();
      const isReveal = (request) => request.url().endsWith('/api/call') && request.postDataJSON()?.action === 'review.reveal';
      let reveal;
      try {
        await page.route('**/api/call', async (route) => {
          if (isReveal(route.request())) await gate.promise;
          await route.continue();
        });
        await page.goto(server.url);
        await page.locator('[data-usage="home.start"]').first().click({ timeout: 30000 });
        await page.locator('.flashcard').waitFor({ timeout: 20000 });
        reveal = page.waitForResponse((response) => isReveal(response.request()), { timeout: 15000 });
        void reveal.catch(() => {});
        await page.locator('.flip-control').click();
        await page.getByText(pendingText, { exact: true }).waitFor({ timeout: 15000 });
        const pending = await gradingOf(page);
        assert.ok(pending.gapLines.some((item) => item.text === pendingText), `${language}: grade 2 explains tomorrow while reveal is pending`);
        assertDesktop(pending, `flashcard 1440 ${language} pending`, language);

        gate.resolve();
        const response = await reveal;
        assert.ok(response.ok(), `${language}: reveal request succeeded`);
        await waitForGradeIntervals(page, { timeoutMs: 10000 });
        for (const theme of ['light', 'dark']) {
          await page.emulateMedia({ colorScheme: theme });
          await page.locator(`.study-app[data-theme="${theme}"]`).waitFor({ timeout: 5000 });
          const ready = await gradingOf(page);
          assert.equal(ready.gapLines.length, 6, `${language}: all six interval notes are present`);
          assertDesktop(ready, `flashcard 1440 ${language} ${theme}`, language);
          assert.equal(ready.gapsTipDecoLine, 'none', `flashcard 1440 ${language} ${theme}: .grade-gaps-tip drops dotted underline`);
        }

        await page.setViewportSize({ width: 420, height: 900 });
        const mobile = await gradingOf(page);
        assert.ok(mobile.overflow <= 0, `${language} 420px: no horizontal overflow`);
        assert.equal(mobile.gapLines.length, 6, `${language} 420px: six interval notes remain visible`);
        for (const item of mobile.gapLines) assert.ok(item.overflow <= 1, `${language} 420px: "${item.text}" stays inside its grade button`);
        assert.deepEqual(errors, [], `flashcard ${language}: no page errors`);
      } finally {
        gate.resolve();
        if (reveal) await reveal.then((response) => response.finished()).catch(() => {});
        await context.close();
      }
    }
  });
});

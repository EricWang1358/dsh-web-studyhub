import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  VISUAL_SLIDE_THRESHOLDS,
  classifyVisualSlide,
  detectVisualSlides,
  inspectPptxVisualSlides,
  parseVisionSlideReply,
  normalizeLatexFormula,
  enrichVisualSlides,
  visionDegradationMessage,
} from '../lib/office/vision-slides.js';
import { hostModelTakesImages } from '../lib/host-capabilities.js';
import { modelCompletion } from '../lib/runtime/host-model.js';
import { withUsageSink } from '../lib/usage-scope.js';
import { StudyService } from '../lib/service.js';
import { coverageForDraft } from '../lib/coverage-state.js';
import { citationCheck } from '../lib/quote-match.js';
import { parseJson } from '../lib/generation.js';
import { stageSystem } from '../lib/prompt-order.js';
import { qualityReview } from './helpers/assessment.mjs';
import { zipFiles, shape, apara, coreXml } from './helpers/office.mjs';

// Minimal valid 1x1 PNG raster image bytes.
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const P_NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** Build a .pptx with explicit slide dimensions (<p:sldSz>), picture bounding boxes, and embedded ppt/media/* files. */
function buildRichPptx(slides, { title = 'Test Deck', slideCx = 12192000, slideCy = 6858000, media = {} } = {}) {
  const entries = [{ name: '[Content_Types].xml', data: `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>` }];
  const presRels = [];
  const sldIds = [];

  slides.forEach((slide, index) => {
    const file = `slide${index + 1}.xml`;
    const slideRels = [];
    const shapes = [...(slide.shapes || [])];
    if (Array.isArray(slide.pics)) {
      slide.pics.forEach((pic, picIndex) => {
        const relId = `rIdPic${picIndex + 1}`;
        const cx = pic.cx ?? Math.round(slideCx * 0.7);
        const cy = pic.cy ?? Math.round(slideCy * 0.65);
        shapes.push(
          `<p:pic><p:nvPicPr><p:cNvPr id="${20 + picIndex}" name="Img${picIndex + 1}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>` +
          `<p:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
          `<p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm></p:spPr></p:pic>`,
        );
        slideRels.push(`<Relationship Id="${relId}" Type="${REL_NS}/image" Target="../media/${pic.media}"/>`);
      });
    }
    const bg = slide.background
      ? '<p:bg><p:bgPr><a:blipFill><a:blip r:embed="rIdBg"/><a:stretch><a:fillRect/></a:stretch></a:blipFill></p:bgPr></p:bg>'
      : '';
    if (slide.background) slideRels.push(`<Relationship Id="rIdBg" Type="${REL_NS}/image" Target="../media/${slide.background}"/>`);
    slideRels.push(`<Relationship Id="rIdLayout" Type="${REL_NS}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>`);

    entries.push({
      name: `ppt/slides/${file}`,
      data: `${XML}<p:sld ${P_NS}><p:cSld>${bg}<p:spTree><p:nvGrpSpPr/><p:grpSpPr/>${shapes.join('')}</p:spTree></p:cSld></p:sld>`,
    });
    entries.push({
      name: `ppt/slides/_rels/${file}.rels`,
      data: `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${slideRels.join('')}</Relationships>`,
    });
    presRels.push(`<Relationship Id="rId${index + 10}" Type="${REL_NS}/slide" Target="slides/${file}"/>`);
    sldIds.push(`<p:sldId id="${256 + index}" r:id="rId${index + 10}"/>`);
  });

  presRels.push(`<Relationship Id="rId1" Type="${REL_NS}/slideMaster" Target="slideMasters/slideMaster1.xml"/>`);
  entries.push({
    name: 'ppt/presentation.xml',
    data: `${XML}<p:presentation ${P_NS}><p:sldMasterIdLst/><p:sldIdLst>${sldIds.join('')}</p:sldIdLst><p:sldSz cx="${slideCx}" cy="${slideCy}"/></p:presentation>`,
  });
  entries.push({
    name: 'ppt/_rels/presentation.xml.rels',
    data: `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${presRels.join('')}</Relationships>`,
  });
  if (title) entries.push({ name: 'docProps/core.xml', data: coreXml(title) });
  for (const [name, data] of Object.entries(media)) entries.push({ name: `ppt/media/${name}`, data });
  return zipFiles(entries);
}

const oleObject = () =>
  `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="50" name="MathType"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>` +
  `<p:xfrm><a:off x="0" y="0"/><a:ext cx="8000000" cy="4000000"/></p:xfrm>` +
  `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/presentationml/2006/ole"><p:oleObj name="Equation"/></a:graphicData></a:graphic></p:graphicFrame>`;

async function waitForJob(service, jobId, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const snap = await service.call('snapshot', {});
    const job = (snap.jobs || []).find(item => item.id === jobId);
    if (job && ['complete', 'failed', 'cancelled', 'interrupted'].includes(job.status)) return job;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out waiting for job ${jobId}`);
}

/* ---------- 1. Detection threshold boundary cases ---------- */

test('classifyVisualSlide enforces exact own-text and visual-area-ratio boundaries', () => {
  const { minOwnChars, sparseOwnChars, minVisualAreaRatio } = VISUAL_SLIDE_THRESHOLDS;
  assert.equal(minOwnChars, 80);
  assert.equal(sparseOwnChars, 200);
  assert.equal(minVisualAreaRatio, 0.35);

  // Pure image slide (0 own chars) -> candidate
  assert.deepEqual(
    classifyVisualSlide({ page: 1, ownChars: 0, omittedVisuals: ['image'], visualAreaRatio: 0.6 }),
    { page: 1, isCandidate: true, reason: 'image-only', ownChars: 0, visualAreaRatio: 0.6, omittedVisuals: ['image'] },
  );

  // Just below minOwnChars (79) with small image -> candidate ('low-text')
  assert.equal(classifyVisualSlide({ page: 2, ownChars: 79, omittedVisuals: ['image'], visualAreaRatio: 0.1 }).isCandidate, true);
  assert.equal(classifyVisualSlide({ page: 2, ownChars: 79, omittedVisuals: ['image'], visualAreaRatio: 0.1 }).reason, 'low-text');

  // At minOwnChars (80) with visual area ratio just below 0.35 (0.34) -> NOT candidate
  assert.equal(classifyVisualSlide({ page: 3, ownChars: 80, omittedVisuals: ['image'], visualAreaRatio: 0.34 }).isCandidate, false);
  assert.equal(classifyVisualSlide({ page: 3, ownChars: 80, omittedVisuals: ['image'], visualAreaRatio: 0.34 }).reason, 'sufficient-text');

  // At minOwnChars (80) with visual area ratio exactly 0.35 -> candidate ('visual-dominant')
  assert.equal(classifyVisualSlide({ page: 4, ownChars: 80, omittedVisuals: ['image'], visualAreaRatio: 0.35 }).isCandidate, true);
  assert.equal(classifyVisualSlide({ page: 4, ownChars: 80, omittedVisuals: ['image'], visualAreaRatio: 0.35 }).reason, 'visual-dominant');

  // Just below sparseOwnChars (199) with visual area ratio 0.35 -> candidate
  assert.equal(classifyVisualSlide({ page: 5, ownChars: 199, omittedVisuals: ['chart'], visualAreaRatio: 0.35 }).isCandidate, true);

  // At sparseOwnChars (200) even with large visual area (0.85) -> NOT candidate
  assert.equal(classifyVisualSlide({ page: 6, ownChars: 200, omittedVisuals: ['image'], visualAreaRatio: 0.85 }).isCandidate, false);

  // Blank/cover slide with 0 chars and NO visuals -> NEVER candidate
  assert.equal(classifyVisualSlide({ page: 7, ownChars: 0, omittedVisuals: [], hasImages: false, visualAreaRatio: 0 }).isCandidate, false);
  assert.equal(classifyVisualSlide({ page: 7, ownChars: 0, omittedVisuals: [], hasImages: false, visualAreaRatio: 0 }).reason, 'no-visuals');

  // Already visually extracted -> skipped cleanly so tokens are never spent twice
  assert.equal(classifyVisualSlide({ page: 8, ownChars: 10, omittedVisuals: ['image'], visualExtracted: true }).isCandidate, false);
  assert.equal(classifyVisualSlide({ page: 8, ownChars: 10, omittedVisuals: ['image'], visualExtracted: true }).reason, 'already-extracted');
});

/* ---------- 2. PPTX ZIP visual inspection & embedded raster extraction ---------- */

test('inspectPptxVisualSlides computes visualAreaRatio, extracts embedded PNGs, ignores shared backgrounds', () => {
  const slideCx = 10000000, slideCy = 5000000;
  const pptx = buildRichPptx([
    // Slide 1: pure image covering 50% of slide + shared deck background
    { pics: [{ media: 'formula1.png', cx: 5000000, cy: 5000000 }], background: 'deck-bg.png' },
    // Slide 2: lone background image (unique to slide 2) with short title
    { shapes: [shape([apara('唯一背景图页')], { ph: 'title' })], background: 'unique-bg.png' },
    // Slide 3: text-only cover sharing deck-bg.png (must NOT be flagged as visual)
    { shapes: [shape([apara('课程封面')], { ph: 'title' })], background: 'deck-bg.png' },
    // Slide 4: OLE MathType object with no embedded raster preview
    { shapes: [oleObject()] },
  ], {
    slideCx,
    slideCy,
    media: { 'formula1.png': TINY_PNG, 'deck-bg.png': TINY_PNG, 'unique-bg.png': TINY_PNG },
  });

  const inspected = inspectPptxVisualSlides(pptx);
  assert.equal(inspected.length, 4);
  assert.equal(inspected[0].visualAreaRatio, 0.5);
  assert.equal(inspected[0].images.length, 1);
  assert.equal(inspected[0].images[0].mimeType, 'image/png');
  assert.equal(inspected[0].images[0].name, 'formula1.png');

  // Slide 2 has unique background -> visualAreaRatio === 1 and extracts unique-bg.png
  assert.equal(inspected[1].visualAreaRatio, 1);
  assert.equal(inspected[1].images.length, 1);
  assert.equal(inspected[1].images[0].name, 'unique-bg.png');

  // Slide 3 shares deck-bg.png -> NOT counted as visual content
  assert.equal(inspected[2].visualAreaRatio, 0);
  assert.equal(inspected[2].images.length, 0);

  // Slide 4 has OLE object -> detected as candidate with 0 raster images
  assert.ok(inspected[3].omittedVisuals.includes('object'));
  assert.equal(inspected[3].images.length, 0);

  const detected = detectVisualSlides(inspected);
  assert.deepEqual(detected.candidatePages, [1, 2, 4]);
});

/* ---------- 3. LaTeX normalization & strict reply parsing ---------- */

test('parseVisionSlideReply normalizes LaTeX formulas and refuses fabrication when unreadable', () => {
  assert.equal(normalizeLatexFormula('\\int_0^\\infty e^{-st}f(t)\\,dt'), '$\\int_0^\\infty e^{-st}f(t)\\,dt$');
  assert.equal(normalizeLatexFormula('$E = mc^2$'), '$E = mc^2$');
  assert.equal(normalizeLatexFormula('$$F(\\omega) = \\mathcal{F}\\{f(t)\\}$$'), '$$F(\\omega) = \\mathcal{F}\\{f(t)\\}$$');

  const ok = parseVisionSlideReply(JSON.stringify({
    unreadable: false,
    summary: '拉普拉斯变换收敛域定义',
    formulas: ['\\mathcal{L}\\{x(t)\\} = \\int_{-\\infty}^{\\infty} x(t)e^{-st}\\,dt'],
    keyFindings: ['因果系统的收敛域位于最右侧极点的右半平面'],
    candidatePoints: [
      { objective: '拉普拉斯变换收敛域判定', evidence: '因果系统的收敛域位于最右侧极点的右半平面，且稳定系统收敛域必须包含虚轴 $\\operatorname{Re}(s)=0$。' },
    ],
  }), { page: 5 });

  assert.equal(ok.unreadable, false);
  assert.deepEqual(ok.formulas, ['$\\mathcal{L}\\{x(t)\\} = \\int_{-\\infty}^{\\infty} x(t)e^{-st}\\,dt$']);
  assert.equal(ok.candidatePoints.length, 1);

  const blank = parseVisionSlideReply(JSON.stringify({
    unreadable: true,
    summary: 'should be ignored',
    candidatePoints: [{ objective: 'fake', evidence: 'fake' }],
  }), { page: 6 });
  assert.equal(blank.unreadable, true);
  assert.deepEqual(blank.candidatePoints, []);
});

/* ---------- 4. Vision capability gate, degradation warning & multimodal host-model ---------- */

test('enrichVisualSlides emits explicit degradation warning (never silently skips) when model lacks vision', async () => {
  const pptx = buildRichPptx([
    { pics: [{ media: 'f1.png' }] },
    { shapes: [shape([apara('频谱图')], { ph: 'title' })], pics: [{ media: 'f2.png' }] },
    { shapes: [shape([apara('文字页')], { ph: 'title' }), shape([apara('这是一段超过两百字的详细教材解释，用来确认纯文字页不会被误判为低文本视觉页。'.repeat(6))], { ph: 'body' })] },
  ], { media: { 'f1.png': TINY_PNG, 'f2.png': TINY_PNG } });

  let modelCalled = 0;
  const zh = await enrichVisualSlides({
    pptxBytes: pptx,
    sources: [],
    skippedPages: [1],
    supportsImages: false,
    askVision: async () => { modelCalled += 1; return '{}'; },
    language: 'zh',
  });
  assert.equal(modelCalled, 0, 'must never send images to a text-only model');
  assert.equal(zh.report.degraded, true);
  assert.equal(zh.report.reason, 'model-no-vision');
  assert.deepEqual(zh.report.detectedPages, [1, 2]);
  assert.equal(zh.report.warnings.length, 1);
  assert.match(zh.report.warnings[0], /2 页.*1–2.*不支持看图/);

  const en = visionDegradationMessage({ reason: 'model-no-vision', pages: [1, 2, 3, 5], language: 'en' });
  assert.match(en, /4 slide\(s\).*1–3, 5.*does not support image input/i);
});

test('enrichVisualSlides supports external renderSlide hook for unrenderable OLE slides and reports missing ones honestly', async () => {
  const pptx = buildRichPptx([
    { shapes: [oleObject()] },
    { shapes: [oleObject()] },
  ]);

  const res = await enrichVisualSlides({
    pptxBytes: pptx,
    sources: [],
    skippedPages: [1, 2],
    supportsImages: true,
    renderSlide: async page => (page === 1 ? { bytes: TINY_PNG, mimeType: 'image/png', name: 'rendered-1.png' } : null),
    askVision: async (_sys, _prompt, ctx) => {
      assert.equal(ctx.images.length, 1);
      assert.equal(ctx.images[0].name, 'rendered-1.png');
      return JSON.stringify({
        unreadable: false,
        summary: '欧拉公式展开',
        formulas: ['$e^{j\\omega t} = \\cos(\\omega t) + j\\sin(\\omega t)$'],
        keyFindings: ['复指数信号可分解为正弦与余弦分量'],
        candidatePoints: [{ objective: '欧拉公式复指数分解', evidence: '根据欧拉公式 $e^{j\\omega t} = \\cos(\\omega t) + j\\sin(\\omega t)$，复指数可分解为实部余弦与虚部正弦。' }],
      });
    },
  });

  assert.equal(res.report.status, 'partial');
  assert.deepEqual(res.report.extractedPages, [1]);
  assert.deepEqual(res.report.unrenderablePages, [2]);
  assert.deepEqual(res.skippedPages, [2]);
  assert.equal(res.report.warnings.length, 1);
  assert.match(res.report.warnings[0], /第 2 页/);
});

test('hostModelTakesImages & modelCompletion forward multimodal image blocks and record token usage', async () => {
  const visionCtx = { llm: { resolveModelInfo: async () => ({ inputModalities: ['text', 'image'] }) } };
  const textOnlyCtx = { llm: { resolveModelInfo: async () => ({ inputModalities: ['text'] }) } };
  const unknownCtx = { llm: { resolveModelInfo: async () => ({}) } };

  assert.equal(await hostModelTakesImages(visionCtx, { provider: 'openai', model: 'gpt-4o' }), true);
  assert.equal(await hostModelTakesImages(textOnlyCtx, { provider: 'deepseek', model: 'deepseek-chat' }), false);
  assert.equal(await hostModelTakesImages(unknownCtx, { provider: 'custom', model: 'm1' }), undefined);

  const captured = [];
  const streamCtx = {
    llm: {
      resolveModelInfo: async () => ({ inputModalities: ['text', 'image'] }),
      resolveCallConfig: async config => config,
      async *stream(options) {
        captured.push(options);
        yield { type: 'block-start', index: 0, blockType: 'text' };
        yield { type: 'text-delta', index: 0, text: '{"unreadable":false,"summary":"ok"}' };
        yield { type: 'block-end', index: 0, block: { type: 'text', text: '{"unreadable":false,"summary":"ok"}' } };
        yield { type: 'usage', usage: { inputTokens: 1250, outputTokens: 210, cacheReadTokens: 0, cacheWriteTokens: 0 } };
        yield { type: 'finish', reason: { kind: 'stop' } };
      },
    },
  };

  const recorded = [];
  const complete = modelCompletion(streamCtx, () => ({ provider: 'openai', model: 'gpt-4o' }), 'sess-1');
  await withUsageSink({
    key: 'vision-test',
    sink: usage => recorded.push(usage),
  }, () => complete('sys', 'read slide', {
    images: [{ bytes: TINY_PNG, mimeType: 'image/png', name: 'slide-1.png' }],
  }));

  assert.equal(captured.length, 1);
  const content = captured[0].messages[0].content;
  assert.equal(content.length, 2);
  assert.equal(content[0].type, 'text');
  assert.equal(content[1].type, 'image');
  assert.equal(content[1].mimeType, 'image/png');
  assert.equal(content[1].data, TINY_PNG.toString('base64'));
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0].uncachedInputTokens, 1250);
  assert.equal(recorded[0].outputTokens, 210);
});

/* ---------- 5. End-to-end ≥30-slide (36-slide, 61.1% visual/formula) Before/After comparison ---------- */

function build36SlideVisualDeck() {
  const media = {};
  const slides = [];

  const formulaTopics = [
    ['连续时间傅里叶变换定义', '$X(j\\omega) = \\int_{-\\infty}^{\\infty} x(t)e^{-j\\omega t}\\,dt$', '连续时间非周期信号若满足绝对可积条件，其频谱由傅里叶变换积分唯一确定，逆变换前需乘以系数 $1/(2\\pi)$。'],
    ['离散时间傅里叶变换频谱周期性', '$X(e^{j\\omega}) = \\sum_{n=-\\infty}^{\\infty} x[n]e^{-j\\omega n}$', '离散时间傅里叶变换的频谱以 $2\\pi$ 为周期严格重复，高频分量对应 $\\omega = \\pi$ 附近而非无穷大频率。'],
    ['双边拉普拉斯变换收敛域', '$X(s) = \\int_{-\\infty}^{\\infty} x(t)e^{-st}\\,dt$', '因果且稳定的有理系统其全部极点严格位于 $s$ 平面左半开平面，收敛域包含虚轴 $\\operatorname{Re}(s)=0$。'],
    ['Z 变换收敛域与单位圆', '$X(z) = \\sum_{n=-\\infty}^{\\infty} x[n]z^{-n}$', '因果离散 LTI 系统 BIBO 稳定的充要条件是全部极点满足 $|p_k| < 1$，收敛域位于最外层极点之外且包含单位圆。'],
    ['帕塞瓦尔能量守恒定理', '$\\int_{-\\infty}^{\\infty} |x(t)|^2\\,dt = \\frac{1}{2\\pi}\\int_{-\\infty}^{\\infty} |X(j\\omega)|^2\\,d\\omega$', '信号在时域的总能量与频域能量谱密度的积分完全相等，表明傅里叶变换保持信号能量不变。'],
    ['巴特沃斯低通滤波器幅频响应', '$|H(j\\omega)|^2 = \\frac{1}{1 + (\\omega/\\omega_c)^{2N}}$', '巴特沃斯滤波器在通带内具有最大平坦幅频特性，截止频率 $\\omega_c$ 处幅度精确衰减 3 dB，阶数 $N$ 越高阻带滚降越陡峭。'],
    ['卷积积分交换律与结合律', '$y(t) = (x * h)(t) = \\int_{-\\infty}^{\\infty} x(\\tau)h(t-\\tau)\\,d\\tau$', 'LTI 系统级联的等效冲激响应等于各子系统冲激响应的卷积，满足交换律与结合律而不受级联先后顺序影响。'],
    ['奈奎斯特采样频谱延拓公式', '$X_s(j\\omega) = \\frac{1}{T_s}\\sum_{k=-\\infty}^{\\infty} X(j(\\omega - k\\omega_s))$', '当采样角频率满足 $\\omega_s > 2\\omega_m$ 时，延拓频谱互不重叠，理想低通滤波器可无失真重建带限连续信号。'],
    ['一阶 RC 低通网络传递函数', '$H(j\\omega) = \\frac{1}{1 + j\\omega RC}$', '一阶 RC 低通滤波器的 3 dB 截止角频率为 $\\omega_c = 1/(RC)$，高于截止频率后幅频响应以每十倍频程 $-20\\,\\text{dB}$ 斜率衰减。'],
    ['香农信道容量公式', '$C = B\\log_2\\left(1 + \\frac{S}{N}\\right)$', '在带宽为 $B$、信噪比为 $S/N$ 的加性高斯白噪声信道上，无差错传输速率存在严格上限 $C$，增大带宽受噪声功率上升制约。'],
    ['海森堡时频不确定性原理', '$\\Delta t \\cdot \\Delta \\omega \\ge \\frac{1}{2}$', '任意非零信号不可能在时域与频域同时任意集中，压缩脉冲持续时间必然导致信号有效带宽成反比展宽。'],
    ['线性相位 FIR 对称条件', '$h[n] = \\pm h[N - 1 - n]$', '冲激响应满足偶对称或奇对称的 FIR 滤波器具有精确恒定的群延迟 $(N-1)/2$，不会引入相位失真。'],
    ['汉明窗频谱旁瓣抑制特性', '$w[n] = 0.54 - 0.46\\cos\\left(\\frac{2\\pi n}{N-1}\\right)$', '汉明窗通过优化余弦系数将第一旁瓣峰值压低至 $-43\\,\\text{dB}$，代价是主瓣宽度约为矩形窗的两倍。'],
    ['双线性变换频率畸变关系', '$\\omega = 2\\arctan\\left(\\frac{\\Omega T}{2}\\right)$', '双线性变换将模拟 $s$ 平面左半平面一一映射到数字 $z$ 平面单位圆内部避免混叠，但需在设计前进行模拟截止频率预畸变。'],
    ['基-2 FFT 蝶形运算递推式', '$X[k] = G[k] + W_N^k H[k]$', '利用旋转因子 $W_N^{k+N/2} = -W_N^k$ 的对称性，每次蝶形计算仅需一次复数乘法即可同时更新上下两支输出。'],
    ['离散相关与功率谱维纳辛钦定理', '$S_{xx}(e^{j\\omega}) = \\sum_{m=-\\infty}^{\\infty} r_{xx}[m]e^{-j\\omega m}$', '宽平稳随机信号的自相关函数与功率谱密度互为傅里叶变换对，且功率谱在所有频率处非负实值。'],
    ['二阶系统阻尼比与超调量', '$M_p = \\exp\\left(-\\frac{\\pi\\zeta}{\\sqrt{1-\\zeta^2}}\\right)$', '欠阻尼二阶系统的百分比超调量仅取决于阻尼比 $\\zeta$，减小阻尼比会加快上升时间但加剧振荡超调。'],
    ['状态空间输出传递矩阵', '$H(s) = C(sI - A)^{-1}B + D$', '多输入多输出 LTI 系统的极点包含在状态矩阵 $A$ 的特征值集合内，仅当能控且能观时不存在零极点对消。'],
    ['匹配滤波器最大信噪比准则', '$h_{\\text{opt}}(t) = K\\,s^*(T - t)$', '在白噪声背景下，冲激响应为已知信号时间反转共轭的匹配滤波器可在判决时刻 $T$ 实现输出信噪比最大化。'],
    ['卡尔曼滤波增益递推公式', '$K_k = P_{k|k-1}H^T(HP_{k|k-1}H^T + R)^{-1}$', '卡尔曼增益在线权衡预测误差协方差与观测噪声协方差 $R$，观测噪声越小时滤波器越信任当前量测更新。'],
    ['希尔伯特变换与解析信号', '$z(t) = x(t) + j\\hat{x}(t)$', '解析信号在负频率处的频谱恒为零而在正频率处加倍，用于单边带调制与瞬时包络及瞬时频率提取。'],
    ['倒谱同态滤波卷积解耦', '$c[n] = \\mathcal{F}^{-1}\\{\\log |X(e^{j\\omega})|\\}$', '对数频谱将乘性信道响应与激励频谱转化为加性分量，使时域卷积混合信号可在倒谱域通过线性窗分离。'],
  ];

  // 12 pure-image slides (0 text -> skippedPages) + 10 sparse title+image slides (<80 chars)
  const visualGroundTruth = new Map();
  for (let i = 0; i < 22; i++) {
    const mediaName = `formula-${i + 1}.png`;
    media[mediaName] = TINY_PNG;
    const [topic, formula, fact] = formulaTopics[i];
    if (i < 12) {
      slides.push({ pics: [{ media: mediaName, cx: 9500000, cy: 5200000 }], _truth: { topic, formula, fact } });
    } else {
      slides.push({
        shapes: [shape([apara(topic)], { ph: 'title', id: 2 }), shape([apara('见图示推导')], { ph: 'body', id: 3 })],
        pics: [{ media: mediaName, cx: 9000000, cy: 4800000 }],
        _truth: { topic, formula, fact },
      });
    }
  }

  // 14 substantive text slides (~180 chars each -> total ~2,900 chars without vision)
  const richTopics = [
    ['线性时不变系统基本性质', '线性时不变系统同时满足叠加性与时不变性。叠加性指输入信号的线性组合对应输出信号的相同线性组合；时不变性指输入延迟任意时间时，输出仅发生相同延迟而不改变波形。'],
    ['因果性与稳定性关系', '若系统的输出在任意时刻仅取决于当前及过去的输入，则称系统是因果的，冲激响应在负时间恒为零。有界输入有界输出稳定性要求冲激响应绝对可积。'],
    ['周期信号傅里叶级数条件', '狄利克雷条件给出周期信号展开为傅里叶级数的充分条件：一周期内绝对可积、仅有有限个极值点和有限个第一类间断点，截断跳变处会出现吉布斯过冲。'],
    ['时移与频移对偶性质', '时域延迟在频域表现为乘以线性相位因子，幅频特性不变而产生线性附加相移；时域乘以复指数使频谱整体搬移，是调制与解调的理论基础。'],
    ['卷积定理工程意义', '时域卷积对应频域相乘，将复杂的时域微积分运算转化为代数乘法，大幅简化级联系统分析、滤波器设计与信道均衡计算。'],
    ['理想采样与抗混叠滤波', '对带限信号均匀采样会使频谱周期延拓，采样频率必须严格大于最高频率的两倍以避免混叠失真，工程上采样前需加模拟抗混叠低通滤波器。'],
    ['零阶保持与孔径效应', '数模转换采用零阶保持器会在采样周期内维持幅值不变，其频响呈现 sinc 衰减特性导致高频滚降，需要后级模拟抗镜像滤波器抑制镜像频谱。'],
    ['拉普拉斯变换带状收敛域', '拉普拉斯变换将信号映射到复频域，使指数增长信号也能进行频域分析。收敛域由平行于虚轴的带状区域组成且不包含任何极点。'],
    ['系统零极点与瞬态模态', '极点位置决定系统自由响应的衰减或振荡模态，右半平面极点导致系统发散不稳定；零点不改变自然模态类型但显著影响超调量与上升时间。'],
    ['Z 变换与谐振峰形成', '离散系统函数极点越靠近单位圆，冲激响应衰减越慢，频响在对应极点角度附近形成越尖锐的谐振峰；单位圆上的零点会形成完全陷波。'],
    ['FIR 与 IIR 滤波器对比', '有限长冲激响应滤波器无反馈回路因此天然稳定并可实现严格线性相位；无限长冲激响应滤波器可用较低阶数获得陡峭过渡带但相位非线性。'],
    ['窗函数法设计权衡', '窗函数法截断理想冲激响应时，矩形窗主瓣最窄但旁瓣衰减差；汉宁窗与布莱克曼窗压低旁瓣电平但以展宽过渡带为代价。'],
    ['DFT 频谱泄漏与栅栏效应', '非整周期截断引起边界跳变造成频谱泄漏，可通过加平滑窗抑制；有限离散频点采样引发栅栏效应，补零可插值但不能提升物理频率分辨率。'],
    ['基-2 FFT 复杂度加速', '直接计算 N 点离散傅里叶变换需要平方级复数乘法，基-2 时域抽取快速算法利用旋转因子对称性将乘法复杂度降至对数线性级。'],
  ];
  for (const [topic, body] of richTopics) {
    slides.push({ shapes: [shape([apara(topic)], { ph: 'title', id: 2 }), shape([apara(body)], { ph: 'body', id: 3 })] });
  }

  // Record ground truth keyed by 1-based slide page number
  slides.forEach((slide, idx) => {
    if (slide._truth) visualGroundTruth.set(idx + 1, slide._truth);
  });

  const bytes = buildRichPptx(slides, { title: '数字信号处理核心课件', media });
  return { bytes, visualGroundTruth, totalPages: slides.length };
}

function createVisionAndGenerationModel(visualGroundTruth, { trackUsage = false } = {}) {
  let serial = 0;
  const visionPages = [];
  const complete = async (rawSystem, prompt, context = {}) => {
    // Multimodal vision-slide call
    if (Array.isArray(context?.images) && context.images.length > 0) {
      const pageMatch = /第\s*(\d+)\s*页|Slide\s+(\d+)/i.exec(prompt);
      const page = Number(pageMatch?.[1] || pageMatch?.[2]);
      const truth = visualGroundTruth.get(page);
      assert.ok(truth, `vision call requested unexpected slide ${page}`);
      visionPages.push(page);
      if (trackUsage) {
        // Simulate real vision provider token billing through the active usage sink
        const { reportUsage } = await import('../lib/usage-scope.js');
        reportUsage({ uncachedInputTokens: 1100, outputTokens: 280, cacheReadTokens: 0, cacheWriteTokens: 0 }, { calls: 1, task: 'vision' });
      }
      return JSON.stringify({
        unreadable: false,
        summary: truth.topic,
        formulas: [truth.formula],
        keyFindings: [
          truth.fact,
          `${truth.topic}在频域分析与数字滤波器设计中决定了系统的稳定性、相位特性与可实现边界条件。`,
        ],
        candidatePoints: [
          {
            objective: `${truth.topic}核心公式与定义`,
            evidence: `${truth.fact}核心表达式为 ${truth.formula}，可直接用于系统响应与频谱特性定量推导。`,
          },
          {
            objective: `${truth.topic}工程边界与应用条件`,
            evidence: `应用${truth.topic}时必须严格检验收敛域、采样率或对称性等前提条件，否则将导致混叠、失真或系统发散。`,
          },
        ],
      });
    }

    const system = stageSystem(rawSystem, prompt);
    const data = () => parseJson(prompt.split('REQUEST DATA:\n')[1]);

    if (system.startsWith('Plan a source-grounded assessment')) {
      const req = data();
      const candidates = [];
      for (const src of req.sources) {
        const lines = src.text.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('## 第') && !l.startsWith('[视觉识图依据'));
        const body = lines.join('\n');
        if (body.length < 30) continue;
        // Prefer grounded sentences (including LaTeX formulas from visual slides!)
        const chunks = lines.filter(line => line.length >= 25);
        for (const line of chunks) {
          const clean = line.replace(/^- /, '');
          if (src.text.includes(clean)) {
            candidates.push({ sourceId: src.id, quote: clean });
          }
        }
      }
      if (!candidates.length) return JSON.stringify({ error: 'insufficient evidence: page has no substantive text' });
      const chosen = candidates.slice(0, req.count);
      return JSON.stringify({
        targets: chosen.map((item, idx) => {
          const cleanTopic = item.quote.replace(/\$[^$]+\$/g, '对应公式').replace(/\$/g, '').slice(0, 28);
          return {
            targetId: `target-${idx + 1}`,
            objective: `掌握并应用：${cleanTopic} (#${++serial})`,
            knowledge: item.quote,
            answerBoundary: '依据课件原句或公式推导结论作答',
            comparisonAxis: '核心公式与边界条件',
            misconception: '混淆收敛条件或公式符号',
            contextNeeded: '题干给出完整系统与参数条件',
            answerability: { mode: 'recall', requiredContextAvailable: true, answerOnlyInSourceList: false, criteriaWouldRevealAnswer: false },
            citations: [{ sourceId: item.sourceId, quote: item.quote }],
          };
        }),
      });
    }

    const cardOf = target => {
      const stripMath = value => String(value || '').replace(/\$[^$]+\$/g, '该公式');
      const plainSummary = stripMath(target.knowledge.split('核心公式为')[0]).trim();
      const correctText = plainSummary.length >= 20 ? plainSummary.slice(0, 38) : '满足对应变换定义及全部边界收敛条件。';
      const stemTopic = stripMath(target.objective.replace(/^掌握并应用：/, '')).slice(0, 22);
      return {
        id: `q${++serial}`,
        targetId: target.targetId,
        kind: 'quiz',
        topic: '数字信号处理',
        objective: target.objective,
        prompt: `在数字信号处理中，关于「${stemTopic}」的正确表述是哪一项？`,
        answer: correctText,
        hint: '回想对应的数学定义与稳定性/收敛条件。',
        explanation: `由核心依据「${target.knowledge}」可知选项 A 完整满足定义与边界条件，其余选项均违背约束。`,
        misconception: '忽略收敛域条件或混淆时域/频域关系。',
        citations: target.citations,
        options: [
          { id: 'a', text: correctText, correct: true, explanation: '与核心公式和判定条件完全一致。' },
          { id: 'b', text: '该性质在发散且不满足收敛域与边界条件时依然对任意输入信号恒成立。', correct: false, explanation: '违背了收敛域与稳定性前提。' },
          { id: 'c', text: '该变换只会对信号做常数倍幅值缩放，不会引入任何相位或频谱结构变化。', correct: false, explanation: '忽略了相位与频谱结构变化。' },
        ],
      };
    };

    if (system.startsWith('Prepare supported answers')) {
      const planned = data().assessmentPlan;
      return JSON.stringify({
        items: planned.targets.map(target => {
          const card = cardOf(target);
          return {
            targetId: target.targetId,
            answer: card.answer,
            reasoning: card.explanation,
            scenario: { kind: 'none', facts: [], decisiveConditions: [] },
            comparisonAxis: '核心公式与条件',
            options: card.options,
          };
        }),
      });
    }
    if (system.startsWith('You author')) {
      const planned = data().assessmentPlan;
      const cards = planned.targets.map(cardOf);
      return JSON.stringify({ deck: { title: '数字信号处理核心课件', cards }, changes: [], checks: qualityReview({ cards }).checks });
    }
    if (system.startsWith('Act as a strict assessment editor')) {
      const candidate = parseJson(prompt).candidate;
      return JSON.stringify(qualityReview(candidate));
    }
    throw new Error(`unexpected model call: ${system.slice(0, 60)}`);
  };

  return { complete, getVisionCalls: () => visionPages.length, getVisionPages: () => [...visionPages] };
}

test('visual PPTX generation keeps a text-only page and an image-bearing page inside their respective selections', async () => {
  const { bytes, visualGroundTruth } = build36SlideVisualDeck();
  const root = await mkdtemp(join(tmpdir(), 'vision-ppt-scope-'));
  try {
    const mock = createVisionAndGenerationModel(visualGroundTruth);
    const service = new StudyService(root, { complete: mock.complete, supportsImages: true });
    const imported = await service.call('materials.document.import', {
      dataBase64: bytes.toString('base64'), filename: 'dsp-36p.pptx', format: 'pptx',
    });

    const generate = async page => {
      const selected = imported.document.sources.find(source => source.document.page === page);
      assert.ok(selected);
      const started = await service.call('generate', {
        sourceIds: [selected.id], count: 1, kind: 'quiz',
        performance: { concurrency: 2, batchSize: 5, fillRounds: 0, strategy: 'staged' },
      });
      const job = await waitForJob(service, started.jobId);
      assert.equal(job.status, 'complete', job.error);
      const state = await service.store.read();
      const draft = state.drafts.find(item => item.id === job.draftId);
      const pages = new Map(state.sources.map(source => [source.id, source.document?.page]));
      assert.deepEqual(job.sourceIds.map(id => pages.get(id)), [page]);
      const citationPages = draft.cards.flatMap(card => card.citations.map(ref => pages.get(ref.sourceId)));
      assert.ok(citationPages.length, 'the generated draft must contain citations');
      assert.ok(citationPages.every(cited => cited === page), `selected page ${page}, cited pages ${citationPages}`);
      return state;
    };

    const textOnly = await generate(36);
    assert.deepEqual(mock.getVisionPages(), [], 'a text-only selection never reads other pages through vision');
    assert.equal(textOnly.documents[0].currentRevision, imported.revision);

    const imageSelected = await generate(13);
    assert.deepEqual(mock.getVisionPages(), [13], 'only the selected sparse page goes to the model');
    const document = imageSelected.documents[0];
    const original = document.versions.find(version => version.revision === imported.revision);
    const active = document.versions.find(version => version.revision === document.currentRevision);
    assert.notEqual(active.revision, original.revision);
    assert.deepEqual(active.attachment, original.attachment);
    assert.deepEqual(active.skippedPages, original.skippedPages, 'whole-document omitted pages remain available for a future whole-document run');
    const stateSources = new Map(imageSelected.sources.map(source => [source.id, source]));
    const activeSources = active.sourceIds.map(id => stateSources.get(id));
    assert.deepEqual(activeSources.filter(source => source.document.visualExtracted).map(source => source.document.page), [13]);
    assert.deepEqual(activeSources.filter(source => source.document.page !== 13).map(source => source.text),
      imported.document.sources.filter(source => source.document.page !== 13).map(source => source.text));

    const oldPage = imported.document.sources.find(source => source.document.page === 13);
    const historical = await service.call('generate', { sourceIds: [oldPage.id], count: 1, kind: 'quiz' });
    const historicalJob = await waitForJob(service, historical.jobId);
    assert.deepEqual(historicalJob.sourceIds, [oldPage.id]);
    assert.deepEqual(mock.getVisionPages(), [13], 'a historical selection does not read the active attachment');
    assert.equal((await service.store.read()).documents[0].currentRevision, active.revision);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('visual evidence in flight leaves a newer presentation revision intact', async () => {
  const { bytes, visualGroundTruth } = build36SlideVisualDeck();
  const replacement = buildRichPptx([
    { shapes: [shape([apara('线性时不变系统同时满足叠加性与时不变性。')], { ph: 'body', id: 2 })] },
  ]);
  const root = await mkdtemp(join(tmpdir(), 'vision-ppt-refresh-'));
  try {
    const mock = createVisionAndGenerationModel(visualGroundTruth);
    let refreshed, imported;
    const service = new StudyService(root, { supportsImages: true, complete: async (system, prompt, context) => {
      if (context?.images?.length && !refreshed) {
        refreshed = await service.call('materials.document.import', {
          documentId: imported.documentId, dataBase64: replacement.toString('base64'), filename: 'new.pptx', format: 'pptx',
        });
      }
      return mock.complete(system, prompt, context);
    } });
    imported = await service.call('materials.document.import', {
      dataBase64: bytes.toString('base64'), filename: 'old.pptx', format: 'pptx',
    });
    const source = imported.document.sources.find(item => item.document.page === 13);
    const started = await service.call('generate', { sourceIds: [source.id], count: 1, kind: 'quiz' });
    const job = await waitForJob(service, started.jobId);
    assert.deepEqual(mock.getVisionPages(), [13]);
    assert.ok(refreshed, 'the model callback replaced the original while vision was running');
    const current = (await service.store.read()).documents[0];
    assert.equal(current.currentRevision, refreshed.revision);
    assert.equal(current.versions.length, 2, 'the stale OCR result must not create a revision');
    assert.deepEqual(job.sourceIds, [source.id]);
    assert.equal(job.vision?.reason, 'revision-changed');
    assert.deepEqual(job.vision?.extractedPages, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('visual slides past the cap are reported with their ranges and never sent to the model', async () => {
  const { bytes, visualGroundTruth } = build36SlideVisualDeck();
  const mock = createVisionAndGenerationModel(visualGroundTruth);
  const result = await enrichVisualSlides({
    pptxBytes: bytes, supportsImages: true, askVision: mock.complete, language: 'en', thresholds: { maxSlidesPerRun: 2 },
  });
  assert.deepEqual(mock.getVisionPages(), [1, 2]);
  assert.deepEqual(result.report.detectedPages, Array.from({ length: 22 }, (_, index) => index + 1));
  assert.deepEqual(result.report.limitedPages, result.report.detectedPages.slice(2));
  assert.equal(result.report.status, 'partial');
  assert.equal(result.report.reason, 'slide-limit');
  assert.match(result.report.warnings.join(' '), /limited to 2 slides per document.*Slides 3–22 were skipped/);
});

test('one readable PPTX page is a page selection until explicitly submitted as the whole document', async () => {
  const { visualGroundTruth } = build36SlideVisualDeck();
  const bytes = buildRichPptx([
    { pics: [{ media: 'formula.png', cx: 9500000, cy: 5200000 }] },
    { shapes: [shape([apara('线性时不变系统同时满足叠加性与时不变性。叠加性指输入信号的线性组合对应输出信号的相同线性组合；时不变性指输入延迟任意时间时，输出仅发生相同延迟而不改变波形。')], { ph: 'body', id: 2 })] },
  ], { media: { 'formula.png': TINY_PNG } });
  const root = await mkdtemp(join(tmpdir(), 'vision-ppt-whole-'));
  try {
    const mock = createVisionAndGenerationModel(visualGroundTruth);
    const service = new StudyService(root, { complete: mock.complete, supportsImages: true });
    const imported = await service.call('materials.document.import', {
      dataBase64: bytes.toString('base64'), filename: 'one-readable.pptx', format: 'pptx',
    });
    assert.equal(imported.sourceIds.length, 1);
    assert.deepEqual(imported.skippedPages, [1]);
    const request = { sourceIds: imported.sourceIds, count: 1, kind: 'quiz',
      performance: { concurrency: 2, batchSize: 5, fillRounds: 0, strategy: 'staged' } };
    const started = await service.call('generate', request);
    const pageOnly = await waitForJob(service, started.jobId);
    assert.equal(pageOnly.status, 'complete', pageOnly.error);
    assert.deepEqual(mock.getVisionPages(), []);
    assert.deepEqual(pageOnly.sourceIds, imported.sourceIds);
    const whole = await service.call('generate', { ...request, wholeVisualDocumentIds: [imported.documentId] });
    const wholeJob = await waitForJob(service, whole.jobId);
    assert.equal(wholeJob.status, 'complete', wholeJob.error);
    assert.deepEqual(mock.getVisionPages(), [1]);
    assert.equal(wholeJob.sourceIds.length, 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('36-slide (>60% visual/formula) PPTX end-to-end: before (degraded warning) vs after (vision channel + LaTeX + strict citations + usage)', async () => {
  const { bytes, visualGroundTruth, totalPages } = build36SlideVisualDeck();
  assert.equal(totalPages, 36);

  // --- BEFORE: text-only model (supportsImages: false) ---
  const beforeRoot = await mkdtemp(join(tmpdir(), 'vision-ppt-before-'));
  let beforeCards = 0;
  let beforeCovered = 0;
  try {
    const mockBefore = createVisionAndGenerationModel(visualGroundTruth);
    const service = new StudyService(beforeRoot, { complete: mockBefore.complete, supportsImages: false });
    const imported = await service.call('materials.document.import', {
      dataBase64: bytes.toString('base64'),
      filename: 'dsp-36p.pptx',
      format: 'pptx',
      title: '数字信号处理核心课件',
    });
    assert.equal(imported.document.sources[0].document.totalPages, 36);
    assert.equal(imported.sourceIds.length, 24, '12 pure-image slides skipped before vision');
    assert.equal(imported.skippedPages.length, 12);

    const started = await service.call('generate', {
      sourceIds: imported.sourceIds,
      wholeVisualDocumentIds: [imported.documentId],
      kind: 'quiz',
      coverageLevel: 'standard',
      autoComplete: true,
      performance: { concurrency: 2, batchSize: 5, fillRounds: 0, strategy: 'staged' },
    });
    const job = await waitForJob(service, started.jobId);
    assert.equal(job.status, 'complete', `job failed: ${JSON.stringify({ stage: job.stage, error: job.error, message: job.message, failures: job.failures, steps: job.steps?.slice(-3) })}`);
    assert.equal(mockBefore.getVisionCalls(), 0, 'text-only model must never receive vision calls');
    assert.ok(job.visionWarning && /22 页.*不支持看图/.test(job.visionWarning), `expected explicit degradation warning, got: ${job.visionWarning}`);
    const jobEvents = job.contract?.events || job.events || [];
    assert.ok(jobEvents.some(ev => ev.code === 'vision-unsupported' && ev.level === 'warn'), 'job events must record vision-unsupported warning');

    const state = await service.store.read();
    const draft = state.drafts.find(item => item.id === job.draftId);
    assert.ok(draft, 'draft saved');
    assert.equal(draft.editorial?.vision?.degraded, true);
    assert.equal(draft.editorial?.vision?.reason, 'model-no-vision');
    assert.equal(draft.editorial?.vision?.detectedPages?.length, 22);

    beforeCards = draft.cards.length;
    const cov = coverageForDraft(state, draft);
    beforeCovered = cov.covered;
    assert.ok(beforeCards <= 4, `baseline text-only should produce very few cards (got ${beforeCards})`);
  } finally {
    await rm(beforeRoot, { recursive: true, force: true });
  }

  // --- AFTER: vision-capable model (supportsImages: true) ---
  const afterRoot = await mkdtemp(join(tmpdir(), 'vision-ppt-after-'));
  try {
    const mockAfter = createVisionAndGenerationModel(visualGroundTruth, { trackUsage: true });
    const service = new StudyService(afterRoot, { complete: mockAfter.complete, supportsImages: true });
    const imported = await service.call('materials.document.import', {
      dataBase64: bytes.toString('base64'),
      filename: 'dsp-36p.pptx',
      format: 'pptx',
      title: '数字信号处理核心课件',
    });

    const started = await service.call('generate', {
      sourceIds: imported.sourceIds,
      wholeVisualDocumentIds: [imported.documentId],
      kind: 'quiz',
      coverageLevel: 'standard',
      autoComplete: true,
      performance: { concurrency: 2, batchSize: 5, fillRounds: 0, strategy: 'staged' },
    });
    const job = await waitForJob(service, started.jobId);
    assert.equal(job.status, 'complete', `job failed: ${JSON.stringify({ stage: job.stage, error: job.error, message: job.message, failures: job.failures, steps: job.steps?.slice(-3) })}`);
    assert.equal(mockAfter.getVisionCalls(), 22, 'all 22 visual slides (12 pure-image + 10 sparse title+image) read by vision model');
    assert.equal(job.visionWarning, undefined);
    assert.equal(job.vision?.status, 'enriched');
    assert.equal(job.vision?.extractedPages?.length, 22);
    assert.ok((job.tokenUsage?.uncachedInputTokens || 0) >= 22 * 1100, 'vision token usage must be recorded on job.tokenUsage');

    const state = await service.store.read();
    const doc = state.documents.find(item => item.id === imported.documentId);
    const activeVersion = doc.versions.find(v => v.revision === doc.currentRevision);
    assert.equal(activeVersion.sourceIds.length, 36, 'all 36 slides now exist as page-located sources');
    assert.equal(activeVersion.skippedPages, undefined, 'no pure-image slides remain skipped after vision enrichment');

    const draft = state.drafts.find(item => item.id === job.draftId);
    assert.ok(draft, 'draft saved');
    const afterCards = draft.cards.length;
    const cov = coverageForDraft(state, draft);

    // Significant question & section-coverage uplift!
    assert.ok(afterCards >= beforeCards * 3 && afterCards >= 7, `expected significant uplift: before=${beforeCards}, after=${afterCards}`);
    assert.equal(cov.leaves, 36, 'section coverage now accounts for all 36 slides');
    assert.ok(cov.covered > beforeCovered, `covered sections must increase: before=${beforeCovered}, after=${cov.covered}`);

    // Strict source-evidence grounding check: EVERY card's citations MUST pass citationCheck verbatim against stored state.sources!
    for (const card of draft.cards) {
      assert.ok(Array.isArray(card.citations) && card.citations.length > 0, `card ${card.id} must have citations`);
      for (const ref of card.citations) {
        const check = citationCheck(state.sources, ref);
        assert.equal(check.ok, true, `card ${card.id} citation must match stored source verbatim: ${JSON.stringify(ref)}`);
      }
    }

    // Visual slides' extracted formulas are valid renderable LaTeX ($...$)
    const visualSources = state.sources.filter(s => s.document?.visualExtracted === true);
    assert.equal(visualSources.length, 22);
    assert.ok(visualSources.every(s => /\$[^$\n]+\$/.test(s.text)), 'every extracted visual formula slide must carry renderable LaTeX');
  } finally {
    await rm(afterRoot, { recursive: true, force: true });
  }
});

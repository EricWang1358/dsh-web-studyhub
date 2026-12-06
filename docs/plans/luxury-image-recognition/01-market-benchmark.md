# 01 · 市场/开源多模态标杆调研与 StudyHub 全链路源码测绘

> 返回主索引：[2026-12-06-feat-luxury-image-recognition-plan.md](../2026-12-06-feat-luxury-image-recognition-plan.md)
> 源码实证基线：`origin/main` @ `df853c824`（对应 `#2177` Round 1 收敛结论 + 红队终审补充）

---

## 1. 市场商业产品与开源框架机制横向对比

| 标杆产品 / 框架 | 视觉摄入与解析机制 | 流程图 / 架构图 / 图表处理 | 成本 / 存储 / 硬件画像 | 对 StudyHub 的工程启示与避坑结论 |
|---|---|---|---|---|
| **NotebookLM**（Google） | 原生 Gemini 多模态（PDF / Slides / 图片），视觉 patch 与文本联合编码 | 整体解读图表、白板与排版并带页码内联引用，直接合成 Study Guide 与导图 | 云端 1M–2M 上下文，零本地部署 | **目标体验标杆**：页码可回溯的图文联动与资料综合；但纯云端闭源，StudyHub 必须保留本地优先与多模型自由切换 |
| **Claude Native PDF Vision** | 双层摄入：同步提取 PDF 文本层与逐页渲染图，配合 Prompt Caching | 跨元素理解坐标轴、图例与复合排版；靠前缀缓存大幅削减重复读图费用 | ~1,500–3,000 tok/页，100–600 页上限 | **核心成本教训**：StudyHub 出题经规划→写题→审题→修题多轮调用，绝不能每轮重发原图；必须**解析一次并沉淀结构化 Visual IR 跨阶段复用** |
| **OpenAI Files vs Direct Vision** | File Search（纯文本 RAG）与 Direct Vision（`detail: low` = 85 tok；`high` = `85 + 170 × tiles`，512px 切片）双轨 | Vision 完整保拓扑；File Search 省费但丢失空间布局 | 按分辨率切片计费，低/高档相差 **3×–6×** | **双轨合理性验证 + 分辨率杠杆**：默认纯文本零额外花费；奢侈模式按图复杂度分档分辨率 |
| **Qwen2.5-VL / Kimi-VL / 豆包 / 通义 / Gemini** | 动态分辨率编码（Qwen-VL 28×28 patch；Gemini 768×768 258 tok/tile；Anthropic `(w×h)/750` 封顶 1568px；Kimi-VL MoonViT 高分读图） | 强坐标定位、密集信息图与中英文混排公式推理 | 不同 VLM 家族单图 Token 计费差异达 **3×–6×**；思考型 VLM 隐藏推理 Token 放大 3×–8× | **算法与计量刚需**：DPI/长边档位（`768/1024/1536`）与分家族 Token 估算器（含思考 Token）必须成为 Phase 0.5 一等公民 |
| **国内 OpenAI 兼容聚合网关**（SiliconFlow / 火山方舟 / 阿里云百炼 / OpenRouter / 自建 LiteLLM） | 透传 `image_url` base64 `data:` URI | 部分网关支持 `image_url.url` 但拒绝 `image_url.detail` 返回 HTTP 400 | 常见限制：**单图 base64 `4–10 MiB`、单条消息最多 `5–10` 张图、整请求体 `10–20 MiB`** | **Phase 0 传输硬约束**：单图编码后严控 `<= 2 MiB`、单次请求解码总字节 `<= 12 MiB`、每批图像数 `<= 2`（出题）/ `<= 2`（Dual-View），且 `openai-adapter.mjs` 必须实现 `detail` 400 剥离重试与 `413` 单图隔离 |
| **MinerU / Marker / IBM Docling / Unstructured** | 布局检测 + 图表裁切 + 公式/表格还原（MinerU `content_list.json`、Docling `DoclingDocument`、Marker Surya） | MinerU 与 Docling **原生输出裁图与 `bbox` / `caption` 绑定** | MinerU 中文与公式最强；Marker 最快；Docling MIT/CPU 友好 | **零重造轮子**：StudyHub 已接 MinerU/Marker，但当前主动丢弃了裁图与 `bbox`（`lib/mineru-merge.js`、`lib/converted-document.js`、`lib/marker-local.js:147 --disable_image_extraction`） |
| **ColPali / ColQwen2** | 页面渲染 → VLM 多向量 patch → MaxSim 延迟交互检索 | ViDoRe nDCG@5 达 **83–89%**（纯文本 RAG 37–46%） | **极重**：~512 KB/页多向量索引（纯文本仅 ~3 KB）且强依赖 GPU | **MVP 明确拒绝**：违背 StudyHub 轻量本地 CPU 检索定位（`packages/studyhub-retrieval`），列为 Phase 3+ 远期评估 |
| **Anki / RemNote / Quizlet Image Occlusion** | 前端矩形遮罩（Hide All / Guess One）或图钉标注 | 适合解剖图/原理图空间记忆 | 零 VLM 运行费用，纯前端坐标遮罩 | **范围防线（`[C49]`）**：`lib/card-kinds.js` 贯穿 28 个 `lib/` 与 14 个 `ui/` 模块，MVP 不新增交互式遮罩题型（列为 Phase 3+）；MVP 用现有 `quiz/cloze/flashcard/open` + 附图与局部高亮回指 |
| **DiagramQA / FlowVQA / Image-to-Mermaid IR** | 两步「拓扑优先提取（节点 → 有向边+条件守卫 → 路径追踪）」→ 结构化 IR | 显著压低直接看图问答中的**箭头反向与条件分支混淆**幻觉 | 1 次解析成本，文本化 IR 可 diff、可版本化、可多流程复用 | **核心架构锚点**：仓库已内置 `ui/study-diagram-render.js`（868L，`flowchart`/`sequence`/`state`），且 IR 可无缝接入复习全书、TUI 与引文质检 |

---

## 2. 历史演进复用与教训对齐（`#1457` & `#2080`）

1. **`#1457`（2026-11-28）**：owner 曾否决在默认链路引入重型全图识别，优先落地诚实的未读视觉信号（`hasImages`、`omittedVisuals`、`imagePages`、`skippedPages`）并收敛于 `lib/contexts/materials/unread-visuals.js`（36L：`VISUAL_ORDER = ['image', 'chart', 'smartart', 'object']`、`loneBackgrounds` 跨页重复背景去重、`FIGURE_PLACEHOLDER`、`normalizePages`、`normalizeVisuals`）。
2. **`#2080`（近期合入）**：落地最小可行 PPTX 低文字幻灯片兜底通道，涉及：
   - `lib/office/vision-slides.js`（712L）：`VISUAL_SLIDE_THRESHOLDS`、`classifyVisualSlide`、`detectVisualSlides`、`inspectPptxVisualSlides`、`enrichVisualSlides`、`visionDegradationMessage`；
   - `lib/contexts/generation/generate/vision-slides.js`（192L）：`enrichRunVisualSlides`（挂于 `lib/contexts/generation/generate/first-round.js:31`）；
   - `lib/contexts/materials/operations.js:515-577`（`applyVisualSlides`）与 `ui/vision-copy.js`（266L）。
   - **现状硬限制**：仅限 `format === 'pptx'`（`generate/vision-slides.js:18`）；跳过所有 `ownChars >= 200` 页面（`office/vision-slides.js:100-103`，漏掉全部「文字+流程图/架构图」混排页）；仅在出题首轮运行（全书/大纲/蓝图/伴读/案例/补题/检索窄化全盲，`generate/vision-slides.js:83`）；全包急切解压易 OOM（`office/vision-slides.js:253-296`）且串行执行无熔断（`L652-683`）；`applyVisualSlides` 改写 `${baseRev}-vis${digest}` 并重铸 `sourceIds`，撞上 `course-book-build.js:51`（`refuseMovedOutline`）与 `generation-run-store.js:58-61`（`inputHolds`）。
   - **收编原则（`[C02]`/`[C24]`/`[C31]`）**：绝不另起平行管线制造双轨漂移，而是把 `#2080` 抽象收敛为统一 `VisionStrategyPort` 下的 `FallbackSlideVisionStrategy`（默认档位），共享同一套并发池、视觉 IR 存储与告警文案。

---

## 3. StudyHub `origin/main` 全链路源码实证与落差矩阵（`[C01]`）

| 链路环节 | 真实文件路径与关键符号 | 当前 `origin/main` 实证行为 | 奢侈图片模式落差与改造切口 |
|---|---|---|---|
| **MinerU (PDF)** | `lib/mineru-merge.js:22-34,41-90`；`lib/converted-document.js:316-319,357` | `readResultZip` 仅记录 `images/*` 文件名不保留字节；`mergeChunkResults` 已做 `c${i+1}/images/...` 分块前缀隔离；`mineruBlock` 与 `V2_SKIP_KEYS` 丢弃 `img_path` 与 `bbox` | 保留原生裁图暂存至受限缓存；经零 I/O 纯函数叶模块 `lib/vision/converted-figures.js` 侧带输出 `figures?: FigureAnchor[]`，保持 `pages[i].text` 逐字节不变 |
| **Marker Local (PDF)** | `lib/marker-local.js:82,147,173` | `REQUIRED_FLAGS` / `parseMarkerWindow` 显式传 `--disable_image_extraction`，且 `finally` 中 `rm(output, { recursive: true })` | 仅在 Luxury 模式移除 `--disable_image_extraction` 并在清理临时目录前完成安全暂存 |
| **直接 PDF 导入与渲染** | `lib/documents.js:31,52-118`；`lib/pdf-text.js:1-49`；`lib/pdf-runtime.js:1-28`；`ui/document-preview/peek/page-image.js:8-42` | Node 侧 `pdfjs-dist@6.3.289` 仅做 `getTextContent()`，未检 `getOperatorList()` 图像绘制算子，且 **Node 无 `HTMLCanvasElement`**、`package.json` 零原生 C++ 图像插件；而浏览器侧 `peek/page-image.js` 已实现 `renderPageImages`（`PAGE_IMAGE_EDGE=1600`, `JPEG_QUALITY=0.85`, `report.undecoded` 空白 JBIG2 保护） | 实施**三层零原生依赖取图梯队**（见 §4），并在 `extractPdf` 补齐图像算子检测信号 |
| **PPTX / DOCX / 旧 `.ppt`** | `lib/office/pptx.js:121-167`；`lib/office/docx.js:127,251-271`；`lib/office/ppt.js:219-238` | `pptx.js:165` 丢弃 `p:cxnSp` 连接线箭头与 `flowChart*`；`docx.js:127` 静默跳过 `<w:drawing>`/`<w:pict>`/`word/media/*`（未设 `hasImages`）；`ppt.js` 为 CFB 二进制仅记 `omittedVisuals` | `pptx` 懒索引媒体+提取矢量连接脚手架；`docx` 补 `hasImages` 与媒体懒索引；旧 `.ppt` 明确诚实引导转 `.pptx`/`.pdf`（不硬塞 ZIP 解析器） |
| **Markdown / LaTeX / HTML** | `lib/converted-document.js:182-195`；`lib/contexts/materials/files.js:19,88-132`；`lib/contexts/materials/latex.js:731-748` | `normalizeMarkdown`（`files.js:97`）删独立 `![alt](path)`；`latex.js:732,747` 剥离 `\begin{tikzpicture}` 与 `\includegraphics`；`visibleHtmlText` 丢 `svg`/`canvas`/`img` | 提取纯 `FigureAnchor`（含 `\begin{tikzpicture}` 原生矢量源码 Fast-Path 0 旁路），所有相对路径经 5 重路径消毒 |
| **资料构建与出题下游** | `lib/contexts/generation/book/jobs/course-book-build.js:43-72`；`generate/first-round.js:30-31`；`generate/vision-slides.js:83`；`materials/operations.js:675-705`（`PageAsk.jsx`） | 复习全书/总纲/蓝图/伴读/案例/补题/检索窄化/`PageAsk` 全部绕过视觉链路 | 统一由 `ensureVisualContext` + `state.visualIr` 侧载层跨全链路共享，一次解析、处处复用 |
| **质检与引文门禁** | `lib/one-pass/checks.js:51-78`；`lib/quote-match.js:158-210`；`lib/contexts/authoring/publication.js:52,126-152`；`lib/assessment-quality.js:105-117` | `createPlacer` / `validateDeck` 强依赖逐字引文；`learnerContextIssues:109-110` 无条件拦截含「根据/观察…图/表」题干 | 保持 `citations[0]` 落真实 `source.text` 片段；`card.figureRefs[]` 走可组合 `lib/vision/visual-card-checks.js` |
| **Provider / Desktop / TUI 传输** | `lib/runtime/host-model.js:106-131`；`lib/runtime/models.js:28-33`；`packages/studyhub-desktop/adapters/http/openai-adapter.mjs:84-108`；`desktop-host.js:47`；`complete-port.js:130`；`agy/codex-adapter.mjs` | Desktop 三适配器全部忽略 `execution.images`；`desktop-host.js:47` 缺 `resolveModelInfo` 致 Desktop/TUI 恒判 `model-no-vision`；`models.js:28-33` 对含图请求仍注入「禁止看图」提示词 | Phase 0 PR 0.1 彻底修齐传输、能力探测、`detail` 400 剥离重试与提示词毒化 |

---

## 4. 三层零原生依赖取图梯队与图像视图分流策略

针对纯 Node 无 Canvas 且严禁引入 `sharp`/`@napi-rs/canvas` 的宿主事实（`[C03]`/`[C44]`/`[C15]`），取图严格按三层降级：

1. **Tier 1 — 转换器与文档原生裁图（最优，0 渲染开销）**：MinerU `images/*` + `bbox` + `caption`、Docling 裁图、Marker（Luxury 模式下开启提取）、PPTX/DOCX ZIP `media/*` 按需单条目懒解压、Markdown/LaTeX 经路径消毒的本地图片。
2. **Tier 2 — Web / Desktop WebView `<canvas>` 委托渲染**：对于无原生裁图的直接导入 PDF 或复合矢量叠层页，通过 `PageRasterPort` 委托浏览器/Tauri WebView 复用现有 `ui/document-preview/peek/page-image.js`（`renderPageImages` + 归一化 `bbox` 裁切 + `report.undecoded === 0` 空白页保护）。
3. **Tier 3 — Headless Node / TUI 诚实提取与降级**：提取 PDF 内嵌栅格 XObject 流（`DCTDecode` JPEG / `FlateDecode` PNG）+ 可选探测本机 `pdftoppm`/`mutool` CLI；对无渲染工具的纯矢量 PDF 页诚实标记 `unrenderable` 并保留文字与提示（`[C06]`/`[C11]`）。

**视图粒度分流原则（破除「一刀切只裁图」误区 `[C20]`/`[C50]`）**：
- **独立位图（Self-Contained Bitmap）**：走「局部裁图 + 前后 `±N` 段正文与章节标题」；
- **复合矢量叠层页（Composite / Vector-Overlay，如 `p:cxnSp` 箭头或标注 `①②③` 压在小图外）**：走 **Dual-View（高分裁图 + 低分 512px 整页上下文）** 或整页渲染，防止丢失外部箭头与图例。

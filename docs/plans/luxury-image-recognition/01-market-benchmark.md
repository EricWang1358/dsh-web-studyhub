# 01 · 市场/开源多模态标杆调研与 StudyHub 全链路源码测绘

> 返回主索引：[2026-12-06-feat-luxury-image-recognition-plan.md](../2026-12-06-feat-luxury-image-recognition-plan.md)
> 源码实证基线：`origin/main` @ `2aa970b13`（含 `#2176`、`#2182`、`#2183`、`#2184`、`#2185`、`#2188`、`#2189`、`#2191`，对应 `#2177` Round 1 收敛结论 + Round 11 硬证据精修）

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
| **资料构建与出题下游** | `lib/contexts/generation/book/jobs/course-book-build.js:43-72`（`refuseMovedOutline` at `L51`）；`generate/first-round.js:30-31`；`generate/vision-slides.js:81-83`；`materials/operations.js:675-705`（`PageAsk` / `materials.selection.ask`） | 复习全书/总纲/蓝图/伴读/案例/补题/检索窄化/`PageAsk` 全部绕过视觉链路 | 统一由 `ensureVisualContext` + `state.visualIr` 侧载层跨全链路共享，一次解析、处处复用 |
| **质检与引文门禁** | `lib/one-pass/checks.js:51-78`；`lib/quote-match.js:158-214`；`lib/contexts/authoring/publication.js:52,126-152`；`lib/assessment-quality.js:105-117` | `createPlacer` / `validateDeck` 强依赖逐字引文；`learnerContextIssues`（`L109-110`）无条件拦截含「根据/观察…图/表」题干 | 保持 `citations[0]` 落真实 `source.text` 片段；`card.figureRefs[]` 走可组合 `lib/vision/visual-card-checks.js` |
| **Provider / Desktop / TUI 传输** | `lib/runtime/host-model.js:106-131`；`lib/runtime/models.js:28-35`；`lib/host.js:495-496` → `lib/host-capabilities.js:28-41`；`packages/studyhub-desktop/adapters/http/openai-adapter.mjs:84-108`；`packages/studyhub-desktop/application/desktop-host.js:47`；`packages/studyhub-desktop/application/complete-port.js:128-134`；`packages/studyhub-desktop/adapters/cli/{agy-adapter.mjs,codex-adapter.mjs}` | Desktop 三适配器全部忽略 `execution.images`；`desktop-host.js:47` `llm` 仅暴露 `{ listProviders, listConfigurableProviders }` 缺 `resolveModelInfo`，致 `hostModelTakesImages` 返回 `undefined`；`models.js:28-35` `prepared(system, prompt)` 不感知 `request` 且对含图请求注「禁止看图」提示词 | Phase 0 PR 0.1 彻底修齐传输、能力探测、`detail` 400 剥离重试与提示词毒化 |

### 3.1 宿主页端图像安全策略、文件体积上限、近期主干硬护栏与超大外部文件取图分流

1. **既有图像安全与体积硬边界（直接复用，严禁重写）**：
   - `lib/study-image-policy.js:1-36`：`MAX_LOCAL_IMAGE_BYTES = 2 * 1024 * 1024`（2 MiB）、`MAX_BASE64_LENGTH = Math.ceil(MAX_LOCAL_IMAGE_BYTES / 3) * 4`、`detectRasterImageMime(bytes)`（仅放行 PNG/JPEG/GIF87a/GIF89a/RIFF-WEBP 魔数）、`safeRasterDataUri(value)`（拒非规范 base64 padding、空白符与 MIME 伪装）。
   - `ui/study-media.js:5,89-97`：`STUDY_IMAGE_PATTERN = /!\[([^\]\n]*)\]\((?:<([^>\n]+)>|([^\s)]+))(?:\s+"[^"\n]*")?\)/`；`safeStudyImage(src)` 仅放行 `safeRasterDataUri(src)` 与无凭证 `http:`/`https:` URL，阻断任意本地文件系统路径（故新逻辑协议 `studyhub://figure/<sha256>` 必须由 `use-figure-asset-url.js` 显式转为 `Blob` ObjectURL）。
   - `lib/contexts/materials/files.js:23,204-234,243-276` & `lib/office/limits.js:8-24`：`MAX_TEXT_DOCUMENT_BYTES = 8 MiB`（PDF/MD/TeX/HTML/TXT）、`ORIGINAL_MAX_BYTES = MAX_OFFICE_BYTES = 40 MiB`（DOCX/PPTX/PPT/JSON）、`LOCKED_ATTACHMENT_CODES = new Set(['EBUSY', 'EPERM', 'EACCES'])`（Windows 锁文件跳过计数器语义）、`exportAttachments` / `importAttachments` / `pruneAttachments`。
   - `lib/host.js:495-496` → `lib/host-capabilities.js:22-41`：`chat.model.images` 调用 `hostModelTakesImages(ctx, { provider, model })`（`IMAGE_CAPABILITY_TIMEOUT_MS = 1500`，读取 `ctx.llm.resolveModelInfo(provider, model)?.inputModalities`，返回 `true | false | undefined`）。
2. **近期 `origin/main`（`2aa970b13`）新增稳定性与 CI 护栏实证**：
   - **`#2183` 存储防误删**：`lib/store.js:900-904`（983L）`collect()` 执行 `protectedRestorePointShards(this.root)`，`skipCollect === true` 时中止分片 GC，要求 `state.visualIr` 必须以 `'item'` 分片模式注册并携带短唯一 `item.id`；
   - **`#2188` / `#2191` Fail-Closed 原子 JSON 落盘**：`lib/course-book-history.js:22,32-45` 与 `lib/job-archive.js:4,20` 统一收敛到 `lib/atomic-json.js`（`atomicUpdateJson`、`inspectJsonFile`、`parseJsonObject`、`retryDenied`），对损坏/不可读 sidecar 显式抛出 `json-corrupt` / `json-unreadable` 而非静默覆盖；`lib/vision/asset-cache.js` 索引元数据与评测缓存写入对齐该 fail-closed 标准；
   - **`#2189` 有界瞬态重试与并发队列**：`lib/audio-upload.js:42-45` 的每项串行队列 `serialize()` 与有界退避重试作为 `vision-pool.js` 资产落盘与单图重跑 single-flight 参照；
   - **`#2184` 快路由 CI 护栏**：`.github/workflows/verify.yml:102-180` 已将 12 项 CSS 护栏（`ui-css`）与 11 项 DSH 闭包/边界/双语护栏（`dsh`，含 `tests/lib-graph.test.mjs`、`tests/workspace-closure-pages.test.mjs`、`tests/english-ui.test.mjs`、`tests/locale-keys-used.test.mjs`）纳入快路由强门禁，PR 合并门禁另包含 `scripts/test-audit.mjs --gate-from`（`L108`）与 `scripts/qa/replacement-controls.mjs --base`（`L120`）。
3. **外部无副本超大文件（`version.external && !version.attachment`）取图分流契约**（实证源自 `lib/contexts/materials/original-file.js:260-297` & `lib/contexts/materials/operations.js:628-668`）：

| 场景分支 | 源码实证行为 | Luxury 模式取图策略 |
|---|---|---|
| `version.attachment` 或 `external.bytes <= ORIGINAL_MAX_BYTES`（40 MiB） | `readOriginal(root, version)`（`original-file.js:273-297`）校验 hash 后返回完整 `bytes` | 直接走 Tier 1/2：ZIP 单条目懒读 / `PageRasterPort` 渲染 |
| `external.bytes > ORIGINAL_MAX_BYTES` 且 `format === 'pdf'` | `readOriginal` `L292` 拒绝（`reason: 'too-large'`）；`operations.js:635-637` 返回 `status: 'paged'`；`originalLocation(root, version)`（`original-file.js:260-267`）零内存返回已校验路径 | 严禁整文件读入内存；后端按页调用 `materials.document.pages` / `pageSource.extract(where, p, p)`（`operations.js:658-668`）取单页切片交付 `PageRasterPort` 或提取内嵌 XObject |
| `external.bytes > ORIGINAL_MAX_BYTES` 且 `format ∈ {'pptx','docx'}` | `operations.js:633-634` 对非 PDF `too-large` 返回 `status: 'unavailable'` | 使用 `originalLocation(root, version)` 定位磁盘路径，通过单条目流式读取 `media/*`（仅解压命中的单页关系部件，单图片仍受 `MAX_LOCAL_IMAGE_BYTES = 2 MiB` 约束，禁止全包解压） |
| `originalStatus` 为 `'missing' \| 'changed' \| 'redirected' \| 'unreadable'` | `original-file.js:201-212,262` 返回不可用状态 | 不静默降级为无图文档；保留既有 `state.visualIr` 只读缓存（若有），缺失图标记 `unrenderable:original-unavailable` 并在 UI 显示 `[重新定位/补全原文件]` |

---

## 4. 三层零原生依赖取图梯队与图像视图分流策略

针对纯 Node 无 Canvas 且严禁引入 `sharp`/`@napi-rs/canvas` 的宿主事实（`[C03]`/`[C44]`/`[C15]`），取图严格按三层降级：

1. **Tier 1 — 转换器与文档原生裁图（最优，0 渲染开销）**：MinerU `images/*` + `bbox` + `caption`、Docling 裁图、Marker（Luxury 模式下开启提取）、PPTX/DOCX ZIP `media/*` 按需单条目懒解压、Markdown/LaTeX 经路径消毒的本地图片。
2. **Tier 2 — Web / Desktop WebView `<canvas>` 委托渲染**：对于无原生裁图的直接导入 PDF 或复合矢量叠层页，通过 `PageRasterPort` 委托浏览器/Tauri WebView 复用现有 `ui/document-preview/peek/page-image.js`（`renderPageImages` + 归一化 `bbox` 裁切 + `report.undecoded === 0` 空白页保护）。
3. **Tier 3 — Headless Node / TUI 诚实提取与降级**：提取 PDF 内嵌栅格 XObject 流（`DCTDecode` JPEG / `FlateDecode` PNG）+ 可选探测本机 `pdftoppm`/`mutool` CLI；对无渲染工具的纯矢量 PDF 页诚实标记 `unrenderable` 并保留文字与提示（`[C06]`/`[C11]`）。

**视图粒度分流原则（破除「一刀切只裁图」误区 `[C20]`/`[C50]`）**：
- **独立位图（Self-Contained Bitmap）**：走「局部裁图 + 前后 `±N` 段正文与章节标题」；
- **复合矢量叠层页（Composite / Vector-Overlay，如 `p:cxnSp` 箭头或标注 `①②③` 压在小图外）**：走 **Dual-View（高分裁图 + 低分 512px 整页上下文）** 或整页渲染，防止丢失外部箭头与图例。

---

## 5. 多模态模型家族计费与国内 OpenAI 兼容网关可编程参数矩阵（供 `token-meter.js` 与 `openai-adapter.mjs` 直接编码）

针对 `02` §3.2 `M6` 计量与 `04` Provider 适配，下表将各 VLM 家族与国内聚合网关约束锁定为可直接编码的确定性参数（`timeoutMs` 复用 `lib/generation-limits.js:2,9,20`：`GENERATION_TIMEOUT_MS = 600_000`、`LIGHT_TIMEOUT_MS = 90_000`、`SECTION_WEIGHT_TIMEOUT_MS = 45_000`）：

| 模型家族 / 兼容网关 | Patch / Tile 像素量化与单图 Input Token 公式（`w, h` 为缩放后宽高） | 对齐规则与长边上限 | Base64(`4/3` 膨胀) 单图 / 整包字节帽 & 单消息图数上限 | `image_url.detail` 兼容与能力探测特征 | 超时与思考 Token 预算约束 |
|---|---|---|---|---|---|
| **OpenAI Vision** (`gpt-4o` / `gpt-4.1` / `o3` / `gpt-5`) | `low`: 固定 `85`；`high`: 先缩至 `<=2048px` 方框再缩短边 `<=768px` 得 `(w_s, h_s)`，计 `85 + 170 * ceil(w_s/512) * ceil(h_s/512)` | 512px tile 网格；长边目标 `1024/1536`（封顶 `2048`） | 单图原始 `<= 2 MiB`（base64 `<= 2.67 MiB`，满足 `MAX_LOCAL_IMAGE_BYTES`）；StudyHub 单请求解码总字节 `<= 12 MiB`（JSON `<= 16 MiB`）；单消息 `<= 2` 图（出题/Dual-View） | 原生支持 `detail: 'low' \| 'high' \| 'auto'`；`ctx.llm.resolveModelInfo` 返回 `inputModalities` 含 `'image'` | 初筛 `45_000 ms`；深解复用 `GENERATION_TIMEOUT_MS`；`o3/gpt-5` 须计入 `reasoningTokens` 并在 Stage 1 锁 `reasoningEffort: 'low'` |
| **Anthropic Claude** (`claude-3.5/3.7/4`) | `ceil((w_s * h_s) / 750)`（例：`1024×1024` ≈ `1,399` tok；`1536×1024` ≈ `2,098` tok） | 长边 `<= 1568px`（超过会被服务端强制等比下采样）；像素总面积 `<= 1.15 MP` | 单图 `<= 2 MiB`（原生上限 5 MiB base64）；单请求总图数 StudyHub 限 `<= 2`（原生上限 20–100） | 不消费 OpenAI `detail`（走 Anthropic `image` source block）；DSH 适配器负责转换 | 配合 `stageRequest` 前缀缓存固定 system+IR，`cacheReadTokens` 折算 `0.1×`；Stage 1 禁用扩展思考 |
| **Google Gemini** (`gemini-2.5-flash/pro`) | `max(w_s, h_s) <= 384`: 固定 `258`；否则 `258 * ceil(w_s/768) * ceil(h_s/768)`（`1024×1024` = `1,032` tok） | 768×768 tile 网格；长边目标 `768 / 1536` | 单图 `<= 2 MiB`；整请求解码 `<= 12 MiB` | `resolveModelInfo` 查 `'image'`；`2.5` 思考模型由 `openai-model-policy.js:13` 识别 | 思考型 `2.5` 隐藏思考 Token 可放大 `3×–8×`，`M6` 显式按 `4 × (visibleOut + reasoningTokens)` 计量 |
| **Qwen2.5-VL / Qwen3-VL**（阿里云百炼 / SiliconFlow / 自建 vLLM） | `28×28` patch：`w_q = max(28, round(w_s/28)*28)`，`h_q = max(28, round(h_s/28)*28)`，`tokens = ceil((w_q * h_q) / 784) + 2` | 严格 `28px` 倍数对齐；`min_pixels = 4 * 28 * 28`（`3,136`）、`max_pixels = 1280 * 28 * 28`（`1,003,520`，对应 `~1000×1000`） | 百炼/SiliconFlow 常见单图 base64 上限 `4–10 MiB`、整请求体 `10–20 MiB`、单消息 `<= 5–10` 图；StudyHub 统一压至 `<= 2 MiB`（base64 `<= 2.67 MiB`）、`<= 2` 图/消息留足安全裕度 | 部分 OpenAI 兼容网关拒收 `image_url.detail` 返回 HTTP `400`（`rejectedOptionalFields` 需检测 `detail` 并剥离重试一次） | 单图建议超时 `45_000 ms`（`c=4` 并发下 429 触发 AIMD 退避）；`qwen3-vl-thinking` 锁 `reasoningEffort: 'low'` |
| **Kimi-VL / MoonViT**（Moonshot） | MoonViT 原生动态分片（按 `28×28` 合并等价 `ceil((w_s * h_s) / 784) + 2` 保守估算） | 长边 `<= 1536px`（高清细字公式/图纸保留 `1536` 档） | 单图 `<= 2 MiB`；整请求 `<= 12 MiB`；单消息 `<= 2` 图 | 同兼容网关：`detail` 遇 400 自动剥离；自定义模型名未声明模态时返回 `'unknown'` | `thinking` 变体高推理耗时，单图 P95 上限 `12s` 门禁下 Stage 1 锁非思考/低思考 |
| **豆包视觉 / 火山方舟** (`doubao-1.5-vision` / `ep-*` 接入点) | 保守按 `ceil((w_s * h_s) / 784)` 估算输入，长边 `<= 1536px`（131万像素预算内） | `1024`（默认）/ `1536`（高精公式与架构图） | 火山方舟常见单图 `<= 4–10 MiB`、单消息 `<= 5–10` 张；StudyHub `<= 2 MiB` 原始 / `<= 2.67 MiB` base64 安全通过 | **关键规则**：自定义接入点 `ep-*`（非静态白名单 `[C37]`）无法事前查模态，能力探针**必须返回 `'unknown'`**，首图拒收后再提示回退 | 初筛 `45_000 ms`，429 遵循 `Retry-After`（上限 `30s`），不以硬编码模型名前缀封死 |

# 05 · 下周可直接施工的分阶段实施蓝图（PR 切片、测试护栏与回滚开关）

> 返回主索引：[2026-12-06-feat-luxury-image-recognition-plan.md](../2026-12-06-feat-luxury-image-recognition-plan.md)
> 对应 `#2177` Rounds 10, 13–14 收敛结论（基线 `origin/main` @ `2aa970b13`，含 `#2183/#2184/#2188/#2189/#2191` 全部护栏对齐）

---

## 1. 总体实施节奏与依赖链

```text
Phase 0 (PR 0.1 -> 0.2 -> 0.3 -> 0.4)   [零用户行为变化的前置排雷]
        │
        ▼
Phase 0.5 (PR 0.5 + 黄金集实测调参)      [硬放行门禁：M1–M6 全达标并锁定 tuned-defaults.js]
        │
        ▼
Phase 1 (PR 1.1 -> PR 1.2)              [多格式提取器 + 统一策略层收编 #2080 + 资料构建接入]
        │
        ▼
Phase 2 (PR 2.1)                        [出题链路 CoT + 统一 card.figureRefs + Visual Self-Check]
        │
        ▼
Phase 3 (PR 3.1 -> PR 3.2 -> PR 3.3)    [Web 宽/窄屏 + Desktop + TUI 三端 UX + 用户文档同步 + 实宿验收]
```

---

## 2. 分阶段 PR 切片详表（全部文件路径已对照 `origin/main` @ `2aa970b13` 核验）

### Phase 0：Runtime、Provider 与资产缓存前置重构（4 个零行为变化 PR）

| PR | 精确改动文件清单 | 必补护栏与兼容要求 | 回滚方式 |
|---|---|---|---|
| **PR 0.1** 多模态传输与提示词修复 | `lib/runtime/models.js`（`L28-35` `prepared(system, prompt, request)` 接收 `args[0]`，仅无 `images`/`contentParts` 时加禁看图声明）；`lib/runtime/host-model.js`（`L106-131` `contentParts` + 12 MiB 帽）；`packages/studyhub-desktop/application/{complete-port.js:128-134, desktop-host.js:47}`（零 Node IO，暴露 `llm.resolveModelInfo`）；`packages/studyhub-desktop/domain/openai-model-policy.js`（纯函数 `resolveDesktopVisionSupport`）；`packages/studyhub-desktop/adapters/http/openai-adapter.mjs`（`image_url`、`detail` 400 剥离重试、`Retry-After` 解析、`413` vs `VISION_UNSUPPORTED` 隔离）；`packages/studyhub-desktop/adapters/cli/{agy-adapter.mjs:163, codex-adapter.mjs:194}`（显式 `supportsImages: false`） | 严守 `tests/desktop-architecture-boundaries.test.mjs:108-119`（`domain` 纯净、`application` 零 IO）；纯文本请求 0 字节差异 | 纯 Bug 修复与增量字段，默认纯文本 0 字节差异 |
| **PR 0.2** Runtime 网关与共享配额 | `lib/jobs/gateway-policy.js:18-23`（`'vision'` 车道 + `TEXT_LABELS`/`COUNT_LABELS` 扩展）；`lib/jobs/gateway.js:103,139-155,174-175`（`known += 'visionRoute'`、`hasVisual` 同时判 `images \|\| contentParts`、`agent-required`+多模态显式抛 `execution-mode-unsupported`、参数注入 `budgetGuard`，**零 `lib/vision/*` import**）；`lib/jobs/resources.js:24-25`（`HOST_ATTEMPT_ROUTES`）；`lib/contexts/generation/jobs/gateway-model.js:40,46-47,71-74`（移除 `agent-required` 静默强转 `'direct'`，透传 `contentParts`/`imageDetail`）；4 个构建任务真实路径开启 `CAPABILITIES.set: true` + `context.controls(visionControlAdapter)`：`lib/contexts/generation/book/jobs/course-book-build.js:20`、`lib/contexts/generation/outline/jobs/course-outline-build.js:12`、`lib/contexts/generation/blueprint/jobs/exam-blueprint-build.js:12`、`lib/contexts/generation/companion/jobs/companion-lesson-build.js:21` | `tests/architecture-boundaries.test.mjs`（`KERNEL_REACHES` 12 文件绿）；`tests/unified-runtime-rollback-shape.test.mjs` 绿；`job.detail.vision` 经 `lib/jobs/lifecycle/attempt-context.js:26-30` `context.present` 发布 | 未传 `vision` 参数时零路径变动 |
| **PR 0.3** 双控池、流式源与安全缓存 | `lib/vision/{vision-pool.js, asset-cache.js, ports.js}`（缓存读写严格走 `lib/atomic-json.js` `serializeJsonFile`/`atomicJson`/`backupCorruptJsonFile` fail-closed）；`lib/vision/extractors/zip-stream.js`（基于 `fd.read` 尾部 EOCD + Central Directory 的 `>40 MiB` OOXML 单条目流式解压，遵循 `lib/office/zip.js:13-23` 防炸弹上限）；`lib/contexts/materials/original-file.js:260-297`（基于 `originalLocation` 新增内部 `openDocumentSource`）；`packages/studyhub-desktop/adapters/http/local-server.mjs:240-259`（`isVisionAssetPath` 动态前缀放行 `OPTIONS` 预检 + `GET /api/vision-asset/:kind/:sha256` 常量时间 `X-Study-Token`）；`packages/studyhub-desktop/adapters/os/open-external.mjs`（5 重门禁 `openCachedImageAsset`，经 `adapters/cli/process-runner.mjs#spawnDetached` 启动） | 严守 `tests/desktop-architecture-boundaries.test.mjs:117-119`（仅 `process-runner.mjs` 引 `child_process`）；`tests/lib-top-level.test.mjs` (`=== 422`) | 暗部署叶模块，零主链路调用 |
| **PR 0.4** 分片 `visualIr` 与配置/备份契约 | `lib/vision/{schema.js, vision-flag.js}`（`visualIrPageId` 短前缀 26–28 字符主键避开 `store.js:215` 48 字符截断；`STUDYHUB_DISABLE_LUXURY_VISION=1` 独立急停开关，**绝不触碰 `lib/runtime-config.js` 与 `lib/experimental.js`**）；`lib/runtime/domain-contracts.js:5,34,77`（`fields.materials += 'visualIr'`、`actionGrants`、`'source.remove'` 写集新增 `'visualIr'`）；`lib/runtime/builtins.js:280-281,708-710`（自动注册 `visualIr` `mode: 'item'` 分片 + 拓展 `ports.attachments` 携带 `figureAttachments`）；`lib/contexts/materials/files.js:204-276` + `lib/contexts/library/operations.js:546-600,656-700`（`snapshot` 排除全量 `state.visualIr`；配图嵌套于 **`portableMaterials.figureAttachments`** 杜绝 `v5.6.5` `L686` 泄漏）；`lib/generation-settings.js`（`visionMode`/`visionScope`/`visionModel`） | `tests/lib-top-level.test.mjs`（`=== 422`）；`tests/wp27-token-usage.test.mjs:143,192`（`USAGE_FEATURES` 未变）；`lib/store.js:900-904`（`#2183` 每日恢复点分片保护自动覆盖 `shards/visualIr/*`） | `visionMode` 默认 `'default'`；急停即完全复原 |

---

### Phase 0.5：算法部离线评测与超参锁定（Phase 1 前置硬门禁，零生产行为变更）

| PR | 精确改动文件清单 | 放行门禁与实测闭环 |
|---|---|---|
| **PR 0.5** 黄金评测与参数定稿 | `scripts/eval-vision.mjs`（支持 `--signal-provider playwright\|headless`）；`evals/vision/vision-eval.mjs`（位于 `package.json#files` 排除目录，不进发布包）；`lib/vision/{token-meter.js, filter-stage1.js, mermaid-check.js, tuned-defaults.js}`；`lib/vision/prompts/{triage, extract-ir}.js`；`tests/fixtures/vision-eval/public/*`（6 份合成 CC0 迷你集）；实跑本地黄金集后提交结果表 `docs/plans/luxury-image-recognition/eval-results.md`。**注意：严禁在本 PR 提前修改 `tests/fixtures/ui-lib-allow-list.txt`**（`tests/lib-graph.test.mjs:21-23,49-56` 强制双向精确匹配，须延至 PR 3.1 `ui/vision/*` 实际导入时再登记） | **必须全部达标方可合入 Phase 1**：M1 `Recall_core>=0.96, Prec>=0.85, C5省>=45%`；M2 `Node_F1>=0.92, DirectedEdge_F1>=0.85, Mermaid>=0.98`（CJK 2-gram + ASCII + `<0.80` 预剪枝 Hungarian 对齐）；M3 `VHR<=0.05`（C1+C4 100% 确定性人工黄金核验）；M4 `DanglingRef=0`；M5 `ΔCov>=+60%/+35%`；M6 `Exp-C`（含 `reasoningTokens`）省 `>=35%`。未达标按 `02` §3.2 簇级 Bootstrap CI（`mulberry32(20261206)`, `B=1000`）与三步回退决策树调参并锁定至 `lib/vision/tuned-defaults.js` |

---

### Phase 1：多格式提取器、统一策略层与资料构建接入

| PR | 精确改动文件清单 | 核心验收标准 |
|---|---|---|
| **PR 1.1** 多格式提取器与 `PageRasterPort` 后端契约 | `lib/vision/converted-figures.js`；`lib/converted-document.js`（薄委托，`page.text` 逐字节 0 差）；`lib/mineru-merge.js`（可选裁图安全暂存）；`lib/marker-local.js`（仅 Luxury 移除 `--disable_image_extraction`）；`lib/office/docx.js`（补 `hasImages` 与媒体懒索引）；`lib/contexts/materials/latex.js`（保留 `tikzpicture` 元数据）；`lib/vision/extractors/{pptx, pdf, mineru, marker, docx, markdown, latex}.js`（**仅定义后端 `PageRasterPort` 接口契约 + Node XObject/CLI 探测 + 复用 `zip-stream.js`，绝不耦合 `ui/`**） | 全格式默认模式 `page.text` 逐字节 0 差；MinerU/MD/LaTeX 路径穿越与符号链接逃逸被拒绝；`lib/vision/extractors/*` 零 `ui/` 反向依赖 |
| **PR 1.2** 统一策略、收编 `#2080` 与资料构建链路 | `lib/vision/strategies/{noop, fallback-slide, luxury}.js`（消费 `tuned-defaults.js` 与 `vision-flag.js`）；`lib/contexts/materials/vision/{preflight, visual-ir-store, figure-ops}.js`（实现 4 RPC、`figure.rerun` single-flight 去重 `[C42]`、`figure.patch` 仅改 `userOverride` `[C51]`、`source.remove` 孤立图引用计数 GC `[C26]`）；`lib/contexts/materials/contracts.js` + `operations.js`（1 行转发 + `L675-705` `materials.selection.ask` `scope:'page'` 复用 `state.visualIr`）；`lib/runtime/builtins.js:39-42`（`ACTION_MANIFEST.materials` += `vision.preflight`/`figure.{read,rerun,patch}`）+ `lib/runtime/domain-contracts.js:48-150`（`actions` 写集声明）；`lib/contexts/generation/vision/{ensure-visual-context, rebind-inventory}.js`；`lib/contexts/generation/{operations.js, generate/first-round.js, generate/vision-slides.js, book/jobs/course-book-build.js}` + `outline`/`blueprint`/`companion`/`staged`/`case-study`/`supplement`/`retrieval` 薄接入；`lib/token-estimate.js`（委托 `lib/vision/token-meter.js`） | `#2080` 兼容特征绿（`[C31]`）；`rebindVisualInventory` 缓存命中与偏移钳制 `[0, source.text.length]`；断点续跑 `step.reuse('vision-cache')` 0 重复计费；`source.remove` 孤立图清理与 `figure.rerun` 单飞并发绿；`refuseMovedOutline` 零回归 |

---

### Phase 2：出题链路、引文对齐与 Visual Self-Check

| PR | 精确改动文件清单 | 核心验收标准 |
|---|---|---|
| **PR 2.1** 流程图 CoT、统一 `card.figureRefs` 与反幻觉自检 | `lib/vision/prompts/{visual-question, self-check}.js`；`lib/vision/visual-card-checks.js`；`lib/domain.js:88-114`（`optionalCardShapeErrors` 校验 `card.figureRefs`）；`lib/quote-match.js`；`lib/assessment-quality.js`（`learnerContextIssues` 1 行 `card.figureRefs?.length` 守卫）；`lib/one-pass/{portions.js, portion.js, checks.js, review.js}`（`MAX_CROPS_PER_PORTION = 2`、`createPlacer`、`quoteWindow` 视觉上下文）；`lib/contexts/authoring/publication.js:52,126-152`（透传 `state.visualIr` 给 `validateDeck`/`reviewDeck`） | `v5.6.5` 回滚编辑重发布通过（`citations[0]` 落真实 `source.text`）；HITL `irDigest` 过期徽标精确检出；`dangling-figure-ref` 拦阻；`Visual Self-Check` 拦截箭头反转；默认模式 0 差快照 |

---

### Phase 3：三端 UX 落地（Web 宽/窄屏、Desktop、TUI）、用户文档同步与全宿验收

| PR | 精确改动文件清单 | 核心验收标准 |
|---|---|---|
| **PR 3.1** Web/Desktop 预检、进度流、`vision.css` 与 `PageRasterPort` 浏览器桥接 | `ui/vision/{VisionModeRow.jsx, VisionPreflightSheet.jsx, VisionProgressBoard.jsx, vision-preflight-copy.js, use-figure-asset-url.js, vision.css}`（重组件经 `deferredView` 懒加载、`vision.css` 包裹 `@layer study.features { :is(.study-app, .study-seat) { ... } }` 并经 `ui/shared.js:13` `useInjectCss(visionCss, 'study-vision')` 按需注入，**守住 `DAILY` 首屏静态闭包 0 字节增量**）；`ui/vision-copy.js`、`ui/locales/{en*.json}` / `ui/i18n.js`（静态字面量中/英对齐）；`ui/tasks/{vision-log.js, task-control.js}`；1 行薄接入 `ui/ImportHub.jsx`、`ui/Generate.jsx`、`ui/GenerationSettings.jsx`、`ui/book/`、`ui/tasks/{TaskConsole.jsx, TaskBody.jsx:71-80}`；浏览器/Desktop WebView `PageRasterPort` 实装（复用 `ui/document-preview/peek/page-image.js`）；**本 PR 同步登记 `tests/fixtures/ui-lib-allow-list.txt` 并更新 `docs/lib-classification.md`** | `tests/ui-guardrails.test.mjs`、`tests/css-layers.test.mjs`、`tests/lib-graph.test.mjs`、`tests/workspace-closure-pages.test.mjs`、`tests/perf-client-closure-clean.test.mjs`、`tests/english-ui.test.mjs`、`tests/locale-keys-used.test.mjs`、`npm run qa:honest-states`、`npm run qa:journey`（中/英 × `375px`/`1280px`）全绿 |
| **PR 3.2** 灯箱、错题回指、HITL 纠错与真实 HTML 离线导出 | `ui/vision/{FigureLightbox.jsx, FigureOverlay.jsx, WrongBookVisualEvidence.jsx, FigureIrEditor.jsx}`（`deferredView`，暗色透明图用 `ui/tokens.css:55` **`var(--pdf-page)`** 浅底衬垫 + `forced-colors: active` + `prefers-reduced-motion: reduce`）；`ui/StudyImage.jsx`（slot 扩展，不静态 import `ui/vision/*`）；1 行薄接入 `ui/Markdown.jsx`、`ui/WrongBook.jsx`、`ui/document-preview/DocumentViewer.jsx`；**真实 HTML 离线导出器**：`ui/book/book-html.js`（`bookHtml`）、`ui/book/cheat-sheet-html.js`（`cheatSheetHtml`）、`lib/companion-template/render-html.js`（`compileLessonHtml`）（`<=256 KiB` 魔数复验内联图 `[C57]`；`lib/course-book-export.js` 仅 Pandoc Markdown 保持不动） | `bbox` 越界校验与 `+8%` 柔化框；`useFigureAssetUrl` `refCount === 0` 驱逐防裂图；暗色透明图 `var(--pdf-page)` 与 `forced-colors` 校验；HITL 撤销/恢复 AI 初版/`InlineConfirm`；三类 HTML 离线导出自包含（0 外链） |
| **PR 3.3** TUI 对齐、用户文档同步与全树实宿回归 | `packages/studyhub-tui/src/render/figure-block.ts`、`packages/studyhub-tui/src/views/vision/{FigureInspectorModal.tsx, VisionPreflightModal.tsx}`（抽离独立弹窗守住 `GenerateView.tsx <= 1271L` 棘轮上限）；无冲突键位薄接入 `render/markdown.ts`、`views/settings/StudyGenTab.tsx`、`views/generate/GenerateView.tsx` (`[V]`)、`views/sources/DocumentReader.tsx` (`[V]`/`[I]`，**严禁占 `L586` `'O'` 大纲键**)、`views/tasks/TasksView.tsx` (`[g]`/`[r]`/`[I]`)、`views/review/ReviewView.tsx` (`[V]`/`[I]`)、`views/wrongbook/WrongBookView.tsx` (`[I]`)；同步活跃用户文档 `docs/pdf-workflow.{md,zh-CN.md}`、`docs/images-latex.{md,zh-CN.md}` | `packages/studyhub-tui/tests/p4-file-line-limit-guardrail.test.mjs`、`--ascii`/`NO_COLOR` 黄金快照、SSH 无头 `externalOpener === null` 回退、触碰文档 `doc-drift.mjs --json` 0 告警 |

---

## 2.1 逐 PR 可复制单元测试路径、行为断言清单与回滚验收命令（过 `scripts/test-audit.mjs --gate-from=origin/main`）

> **零假测试与 CI 可发现铁律（`[C59]`）**：所有新增/修改测试**严禁使用 `readFileSync` 对源码做正则/字符串 grep 充数**，严禁虚构脱离真实契约的 mock 形状；每条用例必须驱动真实导出函数/运行时并断言可观察输出、磁盘副作用或错误码。所有根包与桌面端 JS 单测必须落盘在根级 **`tests/*.test.mjs`**（由 `scripts/test.mjs` 与 `.github/workflows/verify.yml` Linux 12 / Windows 16 分片自动扫描执行；`packages/studyhub-desktop/` 无独立 `tests/` 测试目录，严禁写入死目录）。

| PR | 新增 / 修改单测精确路径 | 必测输入 → 行为断言（行为级，零源码 grep） | 阶段验收 & 急停回滚命令 |
|---|---|---|---|
| **PR 0.1** | `tests/vision-multimodal-transport.test.mjs`（新增）、`tests/desktop-openai-vision.test.mjs`（新增，对齐既有 `tests/desktop-*.test.mjs`） | ① 调 `modelServices({ complete })` 传 `{ images:[...]} ` 与 `{ contentParts:[...] }`，断言下游收到 prompt **不含** `Local image bytes are omitted`；传无图含本地图片 Markdown 时断言包含该提示；② `buildChatBody` 遇到 `400` 含 `detail` 错误时断言自动剥离 `detail` 重试 1 次且二次调用命中会话缓存不再发 `detail`；③ `429` 含 `Retry-After: 3` 与 HTTP-Date 断言解析为精确 `error.retryAfterMs`；④ 单图 `413` 归类 `IMAGE_PAYLOAD_REJECTED`（不污染 `visionSupport` 缓存），`ep-2026xxxx` 返回 `'unknown'`；⑤ `agy`/`codex` 适配器返回 `supportsImages === false` | `node scripts/test.mjs tests/vision-multimodal-transport.test.mjs tests/desktop-openai-vision.test.mjs tests/desktop-architecture-boundaries.test.mjs` |
| **PR 0.2** | `tests/vision-gateway-policy.test.mjs`（新增）、`tests/unified-runtime-rollback-shape.test.mjs`（扩展） | ① `gateway.step` 传 `model: 'vision'`、`visionRoute`、`labels: { assetId, visionTier, page, imageCount, imageBytes }` 成功记录 `Call` 且通过 `v2.7.1` 形状校验；② `gatewayModels` + `gateway.step` 传 `executionMode: 'agent-required'` 与 `contentParts: [{ type: 'image', ... }]`，断言拒绝并抛 `code === 'execution-mode-unsupported'`（不静默降级 `direct`、不走 `webGemini`）；③ 注入 `budgetGuard` 超限抛 `VISION_BUDGET_EXCEEDED`；④ 4 个构建任务启动后 `job.control(id, 'set', { degradeToText: true })` 成功置位且 `context.present` 产出 `job.detail.vision` | `node scripts/test.mjs tests/vision-gateway-policy.test.mjs tests/architecture-boundaries.test.mjs tests/unified-runtime-rollback-shape.test.mjs` |
| **PR 0.3** | `tests/vision-pool-and-cache.test.mjs`（新增）、`tests/desktop-vision-asset-and-opener.test.mjs`（新增，对齐既有 `tests/desktop-*.test.mjs`） | ① `createVisionPool({ maxSlots: 4, maxInFlightBytes: 16*1024*1024 })` 并发投递 5×6 MiB 任务，断言最大在途字节 `<= 16 MiB`；投递单张 20 MiB 任务在 `inFlightBytes === 0` 时快通不死锁；② 连续 6 次失败触发 `VISION_CIRCUIT_OPEN`；③ 篡改缓存 JSON 后读盘触发 `CORRUPT_IR_CACHE` 并生成 `.corrupt-*` 备份（不静默丢数据）；④ 构造 `>40 MiB` 稀疏测试 `.pptx` 用 `zip-stream.js` 仅解压 1 张 PNG，断言进程 `rss` 增量 `<16 MiB` 且拒绝 ZIP 炸弹/ZIP64；⑤ `local-server.mjs` 对 `/api/vision-asset/figure/<64hex>` 发 `OPTIONS` 返回 `204` + CORS 头，无/错 `X-Study-Token` 发 `GET` 返回 `401/403`；⑥ `openCachedImageAsset` 拒绝非 64-hex / `.svg` / `..` 穿越 / 无 `$DISPLAY` Linux 返回 `{ ok: false, reason: 'headless' }` | `node scripts/test.mjs tests/vision-pool-and-cache.test.mjs tests/desktop-vision-asset-and-opener.test.mjs tests/lib-top-level.test.mjs tests/desktop-architecture-boundaries.test.mjs` |
| **PR 0.4** | `tests/vision-store-rollback.test.mjs`（新增） | ① 对同一 64-hex `baseRevision` 写入 `page = 1..200` 的 `VisualIrPageV1`，断言 200 个 `safeName(item.id)` 互异且全长 `<= 28`；单页更新传入 `changed: { visualIr: new Set([id]) }` 仅重写 1 个分片文件；② `library.snapshot` 返回对象不包含 `visualIr` 键；③ **真实 `v5.6.5` 恢复模拟**：导出无文档原件仅有 `portableMaterials.figureAttachments` 的备份，经 `v5.6.5` 等价解构 `{ portableMaterials, ...rest }` 恢复，断言 `study-workspace.json` 不含 `figureAttachments` 且恢复 0 报错；④ `schemaVersion: 2` 记录读取拒写并抛 `UNSUPPORTED_IR_VERSION`；⑤ `STUDYHUB_DISABLE_LUXURY_VISION=1` 时 `isLuxuryVisionDisabled()` 返回 `true` | `node scripts/test.mjs tests/vision-store-rollback.test.mjs tests/wp27-token-usage.test.mjs tests/lib-top-level.test.mjs tests/store.test.mjs` |
| **PR 0.5** | `tests/vision-eval-determinism.test.mjs`（新增） | ① 构造含 `32 KiB` `APP1(EXIF)` 段 + `0xFF` 填充字节 + `SOF2` 的真实合成 JPEG，断言 Stage 1A 准确解析 `(width, height)`；截断/损坏头返回 `width === null` 且 fail-open 保留；② 中文无空格节点（`"收到高Term心跳"` vs `"收到高Term心跳包"`）经 CJK 2-gram + `<0.80` 预剪枝 Hungarian 对齐算出确定性 `Node_F1`/`DirectedEdge_F1`，空图 `0/0` 返回 `1.0`；③ `eval-vision.mjs` 同 seed (`20261206`) 跑 2 次公开合成迷你集，Bootstrap CI 逐位一致；④ 确认 `npm pack --dry-run` 输出不含 `evals/vision/` | `node scripts/test.mjs tests/vision-eval-determinism.test.mjs && node scripts/eval-vision.mjs --suite public --seed 20261206` |
| **PR 1.1** | `tests/vision-extractors.test.mjs`（新增） | ① 对真实 PDF/PPTX/DOCX/MD/LaTeX 夹具分别跑默认模式前后对比，断言 `page.text` **逐字节全等**；② 恶意 MinerU/MD/LaTeX 路径（`../secret.png`、`\\srv\share\a.png`、`file:///etc/passwd`、指向暂存目录外的符号链接、伪装 `.png` 的 HTML/SVG）全部被 5 重消毒拦截；③ OOXML 含未连接箭头或内嵌位图时关闭 Fast-Path 0，纯连接形状返回确定性 Mermaid | `node scripts/test.mjs tests/vision-extractors.test.mjs tests/architecture-boundaries.test.mjs` |
| **PR 1.2** | `tests/vision-strategy-and-book.test.mjs`（新增） | ① `visionMode: 'default'` 下纯图 PPTX（`ownChars < 200`）命中 `#2080` 兜底，常规 PDF 0 次视觉模型调用；② `STUDYHUB_DISABLE_LUXURY_VISION=1` 时提交 `'luxury'` 强制走 `'default'`；③ 中断后续跑同一文档第 1..60 页命中 `step.reuse('vision-cache')`，模型调用计数为 `0`；④ 并发触发 3 次同图 `materials.figure.rerun`，断言仅发生 1 次 VLM 调用、后 2 次返回 `status: 'coalesced'`；⑤ 后台更新 `vlmBaseline` 后已保存 `userOverride` 完好保留；⑥ `source.remove` 同步删除对应 `visualIr` 分片与无引用 `attachments/figures/<sha256>`，保留仍被存活题卡引用的图；⑦ `materials.selection.ask` (`scope:'page'`) 自动拼接 `effectiveIr` 且 0 额外视觉调用 | `node scripts/test.mjs tests/vision-strategy-and-book.test.mjs && STUDYHUB_DISABLE_LUXURY_VISION=1 node scripts/test.mjs tests/vision-strategy-and-book.test.mjs` |
| **PR 2.1** | `tests/vision-card-checks.test.mjs`（新增） | ① 含 `card.figureRefs` 的题卡必同时持真实 `source.text` `citations[0]`，移除 `state.visualIr` 模拟回滚 `v5.6.5` 后 `validateDeck` 仍 100% 通过；② 悬空 `figureId` 或越界 `regionBbox` 被 `optionalCardShapeErrors` / `visual-card-checks` 拦截；③ `materials.figure.patch` 改写断言后旧卡 `irDigest !== effectiveDigest` 被标为过期；④ 含反转箭头选项的模拟出题被 Tier-1/Tier-2 `Visual Self-Check` 拦阻；⑤ `one-pass/review.js#quoteWindow` 对含 `figureRefs` 题卡自动附带 `summary1L + assertions + mermaid` | `node scripts/test.mjs tests/vision-card-checks.test.mjs` |
| **PR 3.1** | `tests/vision-ui-preflight-and-progress.test.mjs`（新增） | ① 含图文档在 `Generate` 显示双档开关，纯文字文档隐藏；预检期间源文档升版触发 `sourceRevisionChanged` 使旧勾选失效；② 进度 `done === 0` vs `done > 0` 触发 `degradeToText` 显示对应诚实文案；③ `useFigureAssetUrl` 塞入 65 张图且第 1 张 `refCount === 1` 时断言不调用 `revokeObjectURL(url1)`，卸载后 `refCount === 0` 方才释放；④ `ui/vision/vision.css` 通过 `css-layers` 校验且 `DAILY` 闭包字节增量为 `0` | `node scripts/test.mjs tests/vision-ui-preflight-and-progress.test.mjs tests/ui-guardrails.test.mjs tests/css-layers.test.mjs tests/lib-graph.test.mjs tests/workspace-closure-pages.test.mjs tests/perf-client-closure-clean.test.mjs tests/english-ui.test.mjs tests/locale-keys-used.test.mjs` |
| **PR 3.2** | `tests/vision-ui-lightbox-hitl-export.test.mjs`（新增） | ① 灯箱渲染透明 PNG 启用 `var(--pdf-page)` 衬底且支持底色切换，合法 `bbox` 渲染 `+8%` 柔化框，越界 `bbox` 自动退回整图不画框；② `FigureIrEditor` 编辑/撤销/恢复 AI 初版保留 `vlmBaseline` 不可变；③ `bookHtml`、`cheatSheetHtml`、`compileLessonHtml` 内联 `<=256 KiB` 合法图片为 data URI（拒绝超限或非魔数文件），输出 HTML 零 `http(s)://` 图片外链 | `node scripts/test.mjs tests/vision-ui-lightbox-hitl-export.test.mjs tests/ui-guardrails.test.mjs tests/css-layers.test.mjs` |
| **PR 3.3** | `packages/studyhub-tui/tests/vision-tui-parity.test.mjs`（新增） | ① `DocumentReader` 按 `'O'` 仍切 `'outline'`、按 `'V'` 展边表、按 `'I'` 调图查看器；`TasksView` 按 `'g'`/`'r'`/`'I'` 与 `'p'`/`'o'`/`'v'`/`'R'` 零冲突；② `externalOpener === null`（SSH 无头）按 `'I'` 输出 OSC 8 链接并复制缓存路径不抛错；③ `--ascii` / `NO_COLOR` 输出确定性 12 行边表快照；④ 触碰用户文档在 `doc-drift.mjs --json` 下 0 findings | `node packages/studyhub-tui/scripts/run-tests.mjs tests/vision-tui-parity.test.mjs tests/p4-file-line-limit-guardrail.test.mjs && node scripts/doc-drift.mjs --json \| node -e "const r=JSON.parse(require('fs').readFileSync(0,'utf8'));const bad=(r.findings\|\|[]).filter(f=>/^docs\/(pdf-workflow\|images-latex)/.test(f.file));if(bad.length){console.error(bad);process.exit(1);}"` |

---

## 3. 复杂度剪枝边界（MVP vs Phase 2+/3+，`[C49]`）

以下 7 项经红蓝对抗明确**移出 MVP**，保持下周施工精干可控：
1. **ColPali / ColQwen2 GPU 多向量检索** → Phase 3+；
2. **Anki 风格交互式 Image Occlusion 遮罩新题型**（不扩张 `lib/card-kinds.js`）→ Phase 3+；
3. **Pre-flight 期全量 48 张图缩略网格渲染**（MVP 用 `<5 ms` 零解码元信息清单 + 点击单图懒预览）→ Phase 2+；
4. **TUI 通用 2D ASCII Sugiyama 图布局引擎**（MVP 用确定性 12 行边表 + `[V]`/`[I]`）→ Phase 2+；
5. **Node 原生 `sharp`/`@napi-rs/canvas` 及纯 JS 全帧解码 `jpeg-js`/`upng-js`** → 永久拒绝进入核心依赖；
6. **`agy` / `codex` CLI 临时文件多模态传输**（MVP 聚焦 DSH Host + Desktop OpenAI 兼容多模态）→ Phase 2；
7. **旧二进制 `.ppt` CFB `Pictures` 流解析**（诚实引导另存 `.pptx`/`.pdf`）→ 不规划。

---

## 4. 全 PR 统一仓级门禁（对齐 `.github/workflows/verify.yml:102-180`）与全局急停回滚开关（`[C04]`/`[C41]`/`[C59]`）

- **每个实施 PR 必过门禁（可直接复制执行）**：
  ```bash
  # 1. 双语变更日志（含 Not verified: / 未验证：）
  npm run changelog:check
  # 2. PR 测试质量与变异回归双门禁（verify.yml:102-121）
  node scripts/test-audit.mjs --gate-from=origin/main
  node scripts/qa/replacement-controls.mjs --base=origin/main
  # 3. 代码规范、类型检查与快速单测
  npm run lint && npm run typecheck
  npm --prefix packages/studyhub-tui run lint && npm --prefix packages/studyhub-tui run typecheck
  node scripts/test.mjs --fast
  # 4. 架构、顶层文件、CSS 级联层、Desktop DDD 与 DSH 闭包护栏（#2184 fast-route 同步覆盖）
  node scripts/test.mjs tests/lib-top-level.test.mjs tests/architecture-boundaries.test.mjs \
    tests/desktop-architecture-boundaries.test.mjs tests/css-layers.test.mjs tests/ci-workflow-gates.test.mjs
  npm run qa:dsh
  ```
- **多通道发布前加跑**：
  ```bash
  npm run release:check
  node packages/studyhub-desktop/scripts/stage-runtime.mjs && node packages/studyhub-desktop/scripts/smoke-staged-runtime.mjs
  npm run tui:build
  ```
- **全局急停与零损回滚演练命令**：
  - `settings.generation.visionMode` 默认保持 `'default'`；
  - 线上如遇突发异常，置环境变量 `STUDYHUB_DISABLE_LUXURY_VISION=1`（由 `lib/vision/vision-flag.js#isLuxuryVisionDisabled()` 读取，绝不依赖 `lib/runtime-config.js` 或 `lib/experimental.js`）即刻隐藏前端奢侈模式开关并强制 `resolveVisionStrategy` 退回 `'default'`/`'off'`，**零数据迁移、零表结构回退、既有 `state.visualIr` 与 `card.figureRefs` 完好保留（`[C38]`）**；
  - 急停回归验证命令：`STUDYHUB_DISABLE_LUXURY_VISION=1 node scripts/test.mjs tests/vision-store-rollback.test.mjs tests/vision-strategy-and-book.test.mjs tests/unified-runtime-rollback-shape.test.mjs`。

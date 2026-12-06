# 05 · 下周可直接施工的分阶段实施蓝图（PR 切片、测试护栏与回滚开关）

> 返回主索引：[2026-12-06-feat-luxury-image-recognition-plan.md](../2026-12-06-feat-luxury-image-recognition-plan.md)
> 对应 `#2177` Round 10 收敛结论 + 红队终审补充（`PageRasterPort` 清晰分片、活跃用户文档同步与 `doc-drift.mjs --strict`）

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

## 2. 分阶段 PR 切片详表

### Phase 0：Runtime、Provider 与资产缓存前置重构（4 个零行为变化 PR）

| PR | 精确改动文件清单 | 必补单元/回归测试与护栏 | 回滚方式 |
|---|---|---|---|
| **PR 0.1** 多模态传输与提示词修复 | `lib/runtime/models.js`（L28-33 仅无图时加禁看图声明）；`lib/runtime/host-model.js`（`contentParts` + 12 MiB 帽）；`packages/studyhub-desktop/application/{complete-port.js, desktop-host.js}`；`packages/studyhub-desktop/domain/openai-model-policy.js`；`packages/studyhub-desktop/adapters/http/openai-adapter.mjs`（`image_url`、`detail` 400 剥离重试、`Retry-After` 解析、`413` vs `VISION_UNSUPPORTED` 隔离）；`packages/studyhub-desktop/adapters/cli/{agy-adapter.mjs, codex-adapter.mjs}`（显式 `supportsImages: false`） | 含图无毒化提示词单测；OpenAI 多模态 + `detail` 剥离重试 + `Retry-After` + `413` 隔离 + 代理部署 ID (`ep-*`→`'unknown'`) 单测 | 纯 Bug 修复与增量字段，默认纯文本 0 字节差异 |
| **PR 0.2** Runtime 网关与共享配额 | `lib/jobs/gateway-policy.js`（`'vision'` 车道 + 开放 Call 标签）；`lib/jobs/gateway.js`（参数注入 `budgetGuard`、`agent-required`+图显式报错，**零 `lib/vision/*` import**）；`lib/jobs/resources.js`（`HOST_ATTEMPT_ROUTES`）；`lib/contexts/generation/jobs/gateway-model.js`（透传 `visionRoute`/`contentParts`/`imageDetail`）；4 个构建任务定义（`course-book-build.js`、`course-outline-build.js`、`exam-blueprint-build.js`、`companion-lesson-build.js` 开 `set: true` + `visionControlAdapter`） | `tests/architecture-boundaries.test.mjs`（`KERNEL_REACHES` 12 文件绿）；`tests/unified-runtime-rollback-shape.test.mjs`；`budgetGuard` 熔断与 `degradeToText` 控制单测 | 未传 `vision` 参数时零路径变动 |
| **PR 0.3** 双控池、流式源与安全缓存 | `lib/vision/{vision-pool.js, asset-cache.js, ports.js}`；`lib/contexts/materials/original-file.js`（内部 `openDocumentSource` 磁盘流式端口）；`packages/studyhub-desktop/adapters/http/local-server.mjs`（`GET /api/vision-asset/:kind/:sha256` + `OPTIONS` CORS 预检 + 强制 `X-Study-Token` 请求头）；`packages/studyhub-desktop/adapters/os/open-external.mjs`（5 重门禁 `openCachedImageAsset`） | 16 MiB 在途字节背压与单图超帽快通测试；429 AIMD + `DEAD_RUN=6` 熔断测试；Windows `EBUSY` LRU 回收测试；路径穿越/`rundll32`/多态 SVG/无头 Linux 拒绝测试 | 暗部署叶模块，零主链路调用 |
| **PR 0.4** 分片 `visualIr` 与配置/备份契约 | `lib/vision/schema.js`；`lib/store.js`（注册 `visualIr` `item` 分片集合）；`lib/runtime/domain-contracts.js`（`fields.materials += 'visualIr'`、`actionGrants`、`'source.remove'` 写集新增 `'visualIr'`）；`lib/contexts/materials/files.js` + `lib/contexts/library/operations.js` + `lib/runtime/builtins.js:708-710`（独立顶层键 `backup.figureAttachments`）；`lib/generation-settings.js`（`visionMode`/`visionScope`/`visionModel`）；`lib/runtime-config.js`（`STUDYHUB_DISABLE_LUXURY_VISION` 独立急停开关，**绝不混绑 `lib/experimental.js`**） | `[C38]` 回滚固件测试（`v5.6.5` 读含 `visualIr` 与 `figureAttachments` 的库和备份零报错）；`tests/lib-top-level.test.mjs`（`=== 422`）；`tests/model-usage.test.mjs`（`USAGE_FEATURES` 未变） | `visionMode` 默认 `'default'`；急停即完全复原 |

---

### Phase 0.5：算法部离线评测与超参锁定（Phase 1 前置硬门禁，零生产行为变更）

| PR | 精确改动文件清单 | 放行门禁与实测闭环 |
|---|---|---|
| **PR 0.5** 黄金评测与参数定稿 | `scripts/eval-vision.mjs`（支持 `--signal-provider playwright\|headless`）；`evals/vision/vision-eval.mjs`（位于 `package.json#files` 排除目录，不进发布包）；`lib/vision/{token-meter.js, filter-stage1.js, mermaid-check.js, tuned-defaults.js}`；`lib/vision/prompts/{triage, extract-ir}.js`；`tests/fixtures/vision-eval/public/*`（6 份合成 CC0 迷你集）；登记 `tests/fixtures/ui-lib-allow-list.txt` 并跑 `npm run lib-graph`；实跑本地黄金集后提交结果表 `docs/plans/luxury-image-recognition/eval-results.md` | **必须全部达标方可合入 Phase 1**：M1 `Recall_core>=0.96, Prec>=0.85, C5省>=45%`；M2 `Node_F1>=0.92, DirectedEdge_F1>=0.85, Mermaid>=0.98`（Hungarian 确定性对齐）；M3 `VHR<=0.05`（C1+C4 100% 确定性人工黄金核验）；M4 `DanglingRef=0`；M5 `ΔCov>=+60%/+35%`；M6 `Exp-C`（含 `reasoningTokens`）省 `>=35%`。未达标按 [02-algo-eval-tuning.md](02-algo-eval-tuning.md) §3.2 闭环调参并锁定至 `lib/vision/tuned-defaults.js` |

---

### Phase 1：多格式提取器、统一策略层与资料构建接入

| PR | 精确改动文件清单 | 必补测试与验收标准 |
|---|---|---|
| **PR 1.1** 多格式提取器与 `PageRasterPort` 后端契约 | `lib/vision/converted-figures.js`；`lib/converted-document.js`（薄委托，`page.text` 逐字节 0 差）；`lib/mineru-merge.js`（可选裁图安全暂存）；`lib/marker-local.js`（仅 Luxury 移除 `--disable_image_extraction`）；`lib/office/docx.js`（补 `hasImages` 与媒体懒索引）；`lib/contexts/materials/latex.js`（保留 `tikzpicture` 元数据）；`lib/vision/extractors/{pptx, pdf, mineru, marker, docx, markdown, latex}.js`（**仅定义后端 `PageRasterPort` 接口契约 + Node XObject/CLI 探测，绝不耦合 `ui/`**） | 全格式默认模式 `page.text` 逐字节特征测试；MinerU/MD/LaTeX 路径穿越与符号链接逃逸单测；`lib/vision/extractors/pdf.js` 零 `ui/` 反向依赖测试 |
| **PR 1.2** 统一策略、收编 `#2080` 与资料构建链路 | `lib/vision/strategies/{noop, fallback-slide, luxury}.js`（消费 `tuned-defaults.js`）；`lib/contexts/materials/vision/{preflight, visual-ir-store, figure-ops}.js`（含 `figure.rerun` 按 `(docId, rev, figureId)` 单飞去重 `[C42]` 与 `source.remove` 孤立图 GC `[C26]`）；`lib/contexts/materials/contracts.js` + `operations.js`（1 行转发 + `materials.selection.ask` `scope:'page'` 复用缓存 `state.visualIr`）；`lib/runtime/builtins.js:39-42`（`ACTION_MANIFEST.materials` += `vision.preflight`/`figure.{read,rerun,patch}`）+ `lib/runtime/domain-contracts.js:48-90`（`actions` 写集声明）；`lib/contexts/generation/vision/{ensure-visual-context, rebind-inventory}.js`；`lib/contexts/generation/{operations.js, generate/first-round.js, generate/vision-slides.js, book/jobs/course-book-build.js}` + `outline`/`blueprint`/`companion`/`staged`/`case-study`/`supplement`/`retrieval` 薄接入；`lib/token-estimate.js`（委托 `lib/vision/token-meter.js`） | `#2080` 兼容特征测试（`[C31]`）；`rebindVisualInventory` 缓存命中与 `[0, source.text.length]` 偏移测试；断点续跑 0 重复计费测试；`source.remove` 孤立图清理与 `figure.rerun` 单飞并发测试；`refuseMovedOutline` 零回归测试 |

---

### Phase 2：出题链路、引文对齐与 Visual Self-Check

| PR | 精确改动文件清单 | 必补测试与验收标准 |
|---|---|---|
| **PR 2.1** 流程图 CoT、统一 `card.figureRefs` 与反幻觉自检 | `lib/vision/prompts/{visual-question, self-check}.js`；`lib/vision/visual-card-checks.js`；`lib/domain.js`（`optionalCardShapeErrors` 校验 `card.figureRefs`）；`lib/quote-match.js`；`lib/assessment-quality.js`（`learnerContextIssues` 1 行 `card.figureRefs?.length` 守卫）；`lib/one-pass/{portions.js, portion.js, checks.js, review.js}`（`MAX_CROPS_PER_PORTION = 2`、`createPlacer`、`quoteWindow` 视觉上下文）；`lib/contexts/authoring/publication.js`（透传 `state.visualIr` 给 `validateDeck`/`reviewDeck`） | `v5.6.5` 回滚编辑重发布测试（`citations[0]` 落真实 `source.text`）；HITL `irDigest` 过期徽标测试；`dangling-figure-ref` 拦阻测试；`Visual Self-Check` 拦截箭头反转测试；默认模式 0 差快照 |

---

### Phase 3：三端 UX 落地（Web 宽/窄屏、Desktop、TUI）、用户文档同步与全宿验收

| PR | 精确改动文件清单 | 必补测试与验收标准 |
|---|---|---|
| **PR 3.1** Web/Desktop 预检、进度流与 `PageRasterPort` 浏览器桥接 | `ui/vision/{VisionModeRow.jsx, VisionPreflightSheet.jsx, VisionProgressBoard.jsx, vision-preflight-copy.js, use-figure-asset-url.js}`（全部重组件经 `deferredView` 懒加载保首屏 0 字节）；`ui/vision-copy.js`、`ui/i18n.js`（中/英双语全对齐）；`ui/tasks/{vision-log.js, task-control.js}`；1 行薄接入 `ui/ImportHub.jsx`、`ui/Generate.jsx`、`ui/GenerationSettings.jsx`、`ui/book/`、`ui/tasks/{TaskConsole.jsx, TaskBody.jsx}`；**浏览器/Desktop WebView `PageRasterPort` 实装**（复用 `ui/document-preview/peek/page-image.js` `renderPageImages` + `report.undecoded === 0`） | `tests/ui-guardrails.test.mjs`、`tests/workspace-closure-pages.test.mjs`、`npm run lib-graph`、`npm run qa:honest-states`、`npm run qa:journey`（中/英 × `375px`/`1280px`）；`done===0` vs `done>0` 降级文案与 Desktop `chat:false` 单测 |
| **PR 3.2** 灯箱、错题回指、HITL 纠错与离线导出 | `ui/vision/{FigureLightbox.jsx, FigureOverlay.jsx, WrongBookVisualEvidence.jsx, FigureIrEditor.jsx}`（`deferredView`，含暗色主题 `var(--paper-surface)` 浅底衬垫与 `forced-colors` 适配）；`ui/StudyImage.jsx`（slot 扩展）；1 行薄接入 `ui/Markdown.jsx`、`ui/WrongBook.jsx`、`ui/document-preview/DocumentViewer.jsx`；`lib/course-book-export.js` / `companion` 离线 HTML 导出（`<=256 KiB` 内联图 `[C57]`） | `bbox` 校验与 `+8%` 柔化框测试；暗色模式透明图浅底与 `forced-colors` 校验；HITL 撤销/恢复 AI 初版/`InlineConfirm` 测试；离线 HTML 导出自包含测试 |
| **PR 3.3** TUI 对齐、用户文档同步与全树实宿回归 | `packages/studyhub-tui/src/render/figure-block.ts`、`packages/studyhub-tui/src/views/vision/FigureInspectorModal.tsx`；薄接入 `render/markdown.ts`、`views/settings/StudyGenTab.tsx`、`views/generate/GenerateView.tsx`、`views/sources/DocumentReader.tsx`、`views/tasks/TasksView.tsx`、`views/review/ReviewView.tsx`；**同步活跃用户文档** `docs/pdf-workflow.{md,zh-CN.md}`、`docs/images-latex.{md,zh-CN.md}` | `packages/studyhub-tui/tests/p4-file-line-limit-guardrail.test.mjs`、`--ascii`/`NO_COLOR` 黄金快照、SSH 无头 `externalOpener === null` 回退测试、`node scripts/doc-drift.mjs --strict` |

---

## 3. 复杂度剪枝边界（MVP vs Phase 2+/3+，`[C49]`）

以下 7 项经红蓝对抗明确**移出 MVP**，保持下周施工精干可控：
1. **ColPali / ColQwen2 GPU 多向量检索** → Phase 3+；
2. **Anki 风格交互式 Image Occlusion 遮罩新题型**（不扩张 `lib/card-kinds.js`）→ Phase 3+；
3. **Pre-flight 期全量 48 张图缩略网格渲染**（MVP 用 `<5 ms` 零解码元信息清单 + 点击单图懒预览）→ Phase 2+；
4. **TUI 通用 2D ASCII Sugiyama 图布局引擎**（MVP 用确定性 12 行边表 + `[V]`/`[O]`）→ Phase 2+；
5. **Node 原生 `sharp`/`@napi-rs/canvas` 及纯 JS 全帧解码 `jpeg-js`/`upng-js`** → 永久拒绝进入核心依赖；
6. **`agy` / `codex` CLI 临时文件多模态传输**（MVP 聚焦 DSH Host + Desktop OpenAI 兼容多模态）→ Phase 2；
7. **旧二进制 `.ppt` CFB `Pictures` 流解析**（诚实引导另存 `.pptx`/`.pdf`）→ 不规划。

---

## 4. 全 PR 统一仓级门禁与全局急停回滚开关（`[C04]`/`[C41]`/`[C59]`）

- **每个实施 PR 必过门禁**：
  1. 附带双语 `changes/unreleased/<slug>.{en,zh-CN}.md`（含 `Not verified:` / `未验证：`）并通过 `npm run changelog:check`；
  2. `node scripts/test-audit.mjs --gate-from=origin/main`（变异验证护栏，严禁 `readFileSync` 源码字符串 grep 假测试 `[C59]`）；
  3. `npm run lint`、`node scripts/test.mjs --fast`、`npm run qa:dsh`；
  4. 多通道发布前加跑 `npm run release:check`、`node packages/studyhub-desktop/scripts/stage-runtime.mjs` + `smoke-staged-runtime.mjs`、`npm run tui:build`（`[C41]`）。
- **全局急停与零损回滚**：
  - `settings.generation.visionMode` 默认保持 `'default'`；
  - 线上如遇突发异常，置环境变量 `STUDYHUB_DISABLE_LUXURY_VISION=1`（或 `runtime-config.js#luxuryVisionEnabled = false`）即刻隐藏前端奢侈模式开关并强制 `resolveVisionStrategy` 退回 `'default'`/`'off'`，**零数据迁移、零表结构回退、既有 `state.visualIr` 与 `card.figureRefs` 完好保留（`[C38]`）**。

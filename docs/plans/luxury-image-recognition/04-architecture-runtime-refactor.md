# 04 · 架构与 Runtime 部：双轨抽象、前置重构契约、反石山防线与极端失效演练

> 返回主索引：[2026-12-06-feat-luxury-image-recognition-plan.md](../2026-12-06-feat-luxury-image-recognition-plan.md)
> 对应 `#2177` Rounds 2, 5, 6, 9 收敛结论 + 红队终审补充（`source.remove` 孤立图 GC、`figure.rerun` 单飞去重、国内网关上限、`PageAsk` IR 复用）

---

## 1. 双轨解耦、版本化存储与回滚契约（`[C02]`/`[C31]`/`[C38]`）

### 1.1 配置快照与策略路由（`lib/generation-settings.js`）
任务提交即快照冻结以下字段（绝不运行中读活配置 `[C39]`），依托 `preserveUnknownKeys` 保障旧版回滚：
- `visionMode: 'default' | 'luxury' | 'off'`（默认 `'default'`）；
- `visionScope: 'core' | 'all'`（默认 `'core'`，仅 `'luxury'` 生效）；
- `visionModel: ''`（空串复用主模型，与 `lightModel: ''` 同构）。

**统一策略分发 `resolveVisionStrategy(mode)`（收编 `#2080`，消除双轨漂移）**：
- `'default'` → `FallbackSlideVisionStrategy`：对全部 PDF / DOCX / MD / 常规 PPTX 实现 **0 调用 / 0 延迟 / 0 字节差异**；仅对纯图/极少文字 PPTX（`ownChars < 200`）保持 `#2080` 兜底（100% 兼容既有测试 `[C31]`），底层改走共享 `vision-pool` 与 `state.visualIr`，原 `applyVisualSlides` 降格为历史 `-vis<hash>` 只读兼容层；
- `'luxury'` → `LuxuryMultimodalStrategy`：全格式抽取 + 两级门控 + Archetype-Typed Visual IR + 缓存与预算护栏；
- `'off'` → `NoopVisionStrategy`：用户点「退回纯文字」或中途 `degradeToText` 时激活，保证 **绝对 0 视觉调用**。

### 1.2 零 `sourceId` 抖动存储模型与 `VisualIrPageV1` Schema
彻底废除 `#2080` 改写 `document.currentRevision = ${baseRev}-vis${digest}` 并重铸 `sourceIds` 的反模式（原做法撞击 `course-book-build.js:51` `refuseMovedOutline` 与 `generation-run-store.js:58-61` `inputHolds`）：
1. **分片集合 `state.visualIr`（`lib/store.js:73-88` `study-collections/v1`, `mode: 'item'`）**：注册在 `lib/runtime/domain-contracts.js:5` 的 `fields.materials` 下；key = `${documentId}:${baseRevision}:p${page}`。`store.js:80-83` 原生保证 `v5.6.5` 回滚时完好保留未知分片集合，**无需抬升 `LATEST_VERSION = 5`**！
2. **前向版本守卫（`[C38]`）**：记录带 `schemaVersion: 1`；若旧读端遇 `schemaVersion > 1`，**拒绝覆写字节**并安全降级纯文本。
3. **已有页只读 + 0 文本 `skippedPages` 补建真实最小 `Source`**：绝不使用虚拟 `vis:` `sourceId`（防止 15+ 下游读者与 `publication.js:126-127` 脑裂）；仅对原被跳过的 0 文本页在首次视觉补全时落盘真实最小 `Source`（`id: ${docId}-p${page}`, `text: "## 第 P 页 · [视觉图页] <title/caption>"`，不改 `version.revision`）。
4. **单页结构（`VisualIrPageV1`）**：每图包含 `{ figureId, assetSha256, mimeType, bbox, bboxConfidence, extractionPath, status, errorCode?, vlmBaseline, userOverride? }`，其中 `vlmBaseline` 永久不可变（`[C51]`），`userOverride` 仅存 HITL 补丁。
5. **统一单字段题卡契约（`lib/domain.js:88-114` `optionalCardShapeErrors`）**：
   - `card.citations[0]` **永远锚定 `state.sources` 真实逐字片段（`>=12` 字）**，确保回滚到 `v5.6.5` 后编辑重发布仍 100% 过 `validateDeck`；
   - 唯一视觉扩展字段 **`card.figureRefs[]`**（`{ figureId, documentId, revision, page, assetSha256, archetype, irDigest, assertionIds?, assertionQuote?, regionBbox?, bboxConfidence?, highlightPath?, caption? }`），由 `createPlacer`、`quote-match.js`、`visual-card-checks.js` 与 `publication.js:52,126-152` 同步校验；HITL 修改不破坏旧卡，仅靠 `irDigest` 差异点亮 `依据图已更新`。
6. **全消费链统一接缝**：
   - 资料构建（`course-book-build` / `outline` / `blueprint` / `companion`）：在 `inventoryStage` 前调用 `ensureVisualContext` → `rebindVisualInventory(plan.inventory, visualIrMap)`（无图范围 `range.print` 保持原 16-hex 100% 命中 `inv.reused`；有图范围混入 `visualIr.digest`；`settleRange` 将 `place.{start,end}` 严格钳制在 `[0, source.text.length]` 并附 `figureId`）；
   - 出题家族（`firstRoundOf`、`staged`、`supplement`、`case-study`、`retrieval`）与页内问答（`materials.selection.ask` / `PageAsk.jsx` `scope: 'page'`）：统一消费同一份已缓存 `state.visualIr`（`PageAsk` 0 额外读图费）；`one-pass/review.js:8-17` `quoteWindow` 遇 `figureRefs` 自动附带该图 `summary1L + assertions + mermaid`。

---

## 2. Provider / Model 多模态矩阵与 Phase 0 传输修复

| 宿主 / 适配器 | `origin/main` 实证缺陷 | 目标 Phase 0 契约 | 能力判定源 | 非视觉 / 失败降级 |
|---|---|---|---|---|
| **DSH Host** (`lib/runtime/host-model.js:106-131`) | 仅尾插 `images[]`，无字节帽、无 `detail` | 支持交错 `contentParts?: MultimodalPart[]` + `detail` + 单次请求解码总字节上限 **`MAX_CALL_IMAGE_BYTES = 12 MiB`**（兼顾国内聚合网关 10–20 MiB 整请求上限与 4–10 MiB 单图 base64 上限） | `ctx.llm.resolveModelInfo`（`inputModalities.includes('image')`） | `false` 启动前拦截引导；运行时视觉拒收 400 → `VISION_UNSUPPORTED`（永久、零重试） |
| **Desktop OpenAI** (`packages/studyhub-desktop/adapters/http/openai-adapter.mjs:84-108,128-143,268-305`) | `buildChatBody` 硬编码文本完全忽略 `images`；丢 `Retry-After`；`desktop-host.js:47` 缺 `resolveModelInfo` | 构造 `content: [{type:'text'},{type:'image_url',{url,detail?}}]`；解析 `Retry-After`（秒/HTTP-Date）至 `error.retryAfterMs`；沿用 `rejectedOptionalFields` 遇 400 **先剥 `detail` 重试一次**并按 `(baseUrl,model)` 会话缓存；单图 `413`/尺寸错误归类 **`IMAGE_PAYLOAD_REJECTED`**（仅单图降级，绝不株连全局 `[C43]`） | 三层 `resolveDesktopVisionSupport`：① 显式配置 `openai.visionSupport: 'auto'\|'yes'\|'no'` → ② 已知家族表 → ③ 代理/未知 ID（如火山 `ep-*`/Azure/LiteLLM）一律 **`'unknown'`**（`[C37]`） | `'no'` 事前引导；`'unknown'` 首图失败且剥 `detail` 仍拒收后缓存 `false` 并整任务安全退回文字 |
| **Desktop `agy` / `codex` CLI** (`agy-adapter.mjs:163`, `codex-adapter.mjs:194`) | 纯文本 stdin | **MVP 显式声明 `supportsImages: false`**（Phase 2 可选接临时文件附件） | 适配器显式声明 | 事前引导配置 OpenAI 兼容视觉模型或切极速文字，绝不静默丢图 |

**两个立即修复的跨宿主 Bug（PR 0.1）**：
1. `lib/runtime/models.js:28-33`（`prepared()`）：仅当 `!(request?.images?.length || request?.contentParts?.length)` 时追加「Local image bytes are omitted… do not infer or claim to see image contents」，根除多模态提示词毒化；
2. `packages/studyhub-desktop/application/complete-port.js:130`：`stageRequest` 增加 `!hasVisualPayload(execution)` 守卫，对齐 `gateway-model.js:47`。

---

## 3. `unified-job-runtime` 前置重构契约对照表（严守 `RUNTIME_CONTRACT_VERSION = 2` 与 `KERNEL_REACHES`）

| ID | 现有模块与签名（`origin/main`） | 冲突点 / 阻塞 | 目标重构契约 | 兼容（`[C38]`）与顺序 |
|---|---|---|---|---|
| **R-01** | `lib/jobs/gateway-policy.js:15-33` & `gateway.js:135-186` & `gateway-model.js:1-81` | 无 `'vision'` 车道；`agent-required`+图静默降 `direct`；标签白名单拒视觉字段；无预算门禁；`lib/jobs/**` 锁定 12 文件 `KERNEL_REACHES` | `MODEL_LANES += ['vision']` + `options.visionRoute`；`agent-required`+图显式抛 `execution-mode-unsupported`；开放 `CallSchema` 标签加 `assetId`/`visionTier`/`page`/`imageCount`/`imageBytes`；`createModelGateway` 以参数注入 `budgetGuard`（超限抛 `VISION_BUDGET_EXCEEDED`），**`lib/jobs/**` 零 import `lib/vision/*`** | `StepSchema`/`AttemptSchema` 零改。**PR 0.2** |
| **R-02** | `lib/jobs/resources.js:15-39` | `L24-25` 拒绝 `host-attempt` 共享限流与 429 冷却 | 允许 `HOST_ATTEMPT_ROUTES = new Set(['instant-text','vision-triage','vision-deep'])` 复用 `createPool({ mode: 'permit' })` + `cooldown(ms)` | 默认关闭，随 `sharedProviderQuota` 生效。**PR 0.2** |
| **R-03** | `lib/office/vision-slides.js:253-296,652-683` + `lib/audio-pool.js` | 百页急切加载 Buffer 致 500 MiB–1 GiB OOM；串行无熔断；既有池不控在途字节 | 新建 **`lib/vision/vision-pool.js`**（`createVisionPool({ maxSlots, maxInFlightBytes: 16*1024*1024, deadRun: 6, silentMs: 180_000 })`）：AIMD 429 退避 + `createBreaker` + `watchSilence` + **在途字节信号量**（单任务流式读 1 图、序列化后立释 Buffer，单图超帽时 `inFlightBytes===0` 快通） | 纯新增叶模块，零入侵 `lib/batch.js`。**PR 0.3** |
| **R-04** | `lib/jobs/store.js:15` + `limits.js:7-8` + `lib/store.js:73-88` | 300 步压缩淘汰单图步骤；单游标中断丢已完成页 | `Checkpoint` v1 形状零改（`ref: 'vision:<docRev>:<done>/<total>'`）；每图完成即原子写入 `DSH_HOME/study/cache/vision/<sha16(root)>/ir/<hh>/<cacheKey>.json`（键含 `imageSha256, irSchemaVersion, promptVersion, modelFamily, language`），并批量提交 `state.visualIr`；续跑命中走 `step.reuse('vision-cache')` | 兼容 `jobs/store.js` v1 与 `v5.6.5`。**PR 0.3–0.4** |
| **R-05** | `attempt-context.js:38-42` + 4 个构建定义（`course-book`/`outline`/`blueprint`/`companion` `set: false`）+ `model-usage.js:20,48` | 高频 `progress()` CPU 抖动；构建任务拒 `set` 控制；改 `USAGE_FEATURES` 致回滚 `ledger-invalid` | ① `job.detail.vision` 节流 `<= 1 Hz` 快照（含 `recentItems[12]` + 独立 `failedItems[<=500]`）；② 4 个构建任务开 `set: true` 注册 `visionControlAdapter` 承接 `job.control(id, 'set', { degradeToText: true })`；③ RPC：`materials.vision.preflight`、`materials.figure.read`、`materials.figure.patch`、`materials.figure.rerun({ userHint?, modelOverride? })`（**按 `(docId, rev, figureId)` 单飞去重防连点双扣费 `[C42]`**）；④ `model-usage.json` 保持原 `USAGE_FEATURES`，视觉明细记于 `Call` 与 `job.detail.visionUsage` | 通过 `unified-runtime-rollback-shape` 与 `validateLedger`。**PR 0.2 / 0.4 / 1.2** |
| **R-06** | `generate/vision-slides.js:105-106` + `files.js:20,204-243` + `local-server.mjs:191,240` + `domain-contracts.js:77` | 40 MiB 原文件 base64 RPC 内存 3 倍膨胀；图塞 `backup.attachments` 致旧版恢复崩溃；删资料后残留孤立图与 IR | ① 内部流式端口 `openDocumentSource`（复用磁盘路径）；② 两级存储：Tier 1 `DSH_HOME` 512 MiB LRU 缓存（2 字符哈希分片防 `MAX_PATH`、Windows `EBUSY` 跳过），Tier 2 题卡引用图存 `attachments/figures/<sha256>.<ext>`（`<=256 KiB`）并走独立可选备份键 **`backup.figureAttachments`**；③ `local-server.mjs` 暴露 `GET /api/vision-asset/:kind/:sha256`（`OPTIONS` CORS 预检 + 强制 `X-Study-Token` 请求头，前端 `fetch -> Blob`）；④ **`'source.remove'`（`domain-contracts.js:77`）写集新增 `'visualIr'` 并执行孤立 `attachments/figures/<sha256>` 引用计数 GC（`[C26]`）** | `backup.attachments` 零改动，回滚零报错。**PR 0.3 / 0.4 / 1.2** |

---

## 4. 反石山架构红线、单向依赖 DAG 与跨平台安全边界

### 4.1 强制 CI 护栏（必须全部绿灯）
1. **`tests/lib-top-level.test.mjs:11`**：`MAX_TOP_LEVEL_LIB_FILES === 422`（精确相等）→ **0 新增 `lib/*.js` 顶层文件**，所有核心新模块一律落入 `lib/vision/`（如 `lib/vision/converted-figures.js`、`lib/vision/mermaid-check.js`）；
2. **`tests/architecture-boundaries.test.mjs:23-86`**：Context 跨界仅过 `contracts.js`、`lib/jobs/**` 零导入 `lib/vision/**`（守住 `KERNEL_REACHES`）、Context 零直连 `lib/store.js`；
3. **`scripts/qa/lib-graph.mjs`**：被 `ui/` 导入的纯浏览器叶模块（`lib/vision/{schema, mermaid-check, token-meter, converted-figures}.js`）统一登记 `tests/fixtures/ui-lib-allow-list.txt` 与 `docs/lib-classification.md`；
4. **`scripts/qa/guardrail-baseline.mjs` & `p4-file-line-limit-guardrail.test.mjs`**：Web/TUI 严守零裸 `<button>`/`<input>`/`px`/`#hex`/`title=`/`eslint-disable` 与单文件行数上限。

### 4.2 单向依赖 DAG 与禁止耦合超大文件黑名单
```text
ui/vision/* & packages/studyhub-tui/src/{render/figure-block.ts, views/vision/*}
    │  (RPC / contracts + ui-lib-allow-list 纯浏览器叶模块)
    ▼
lib/contexts/{materials,generation}/vision/*
    │  (跨 Context 仅经 contracts.js；零直连 store.js)
    ▼
lib/vision/{ports, schema, token-meter, mermaid-check, converted-figures,
            tuned-defaults, filter-stage1, vision-pool, asset-cache,
            visual-card-checks, strategies/*, extractors/*, prompts/*}
    │  (仅向下依赖既有叶工具)
    ▼
lib/shared/hash.js, lib/study-image-policy.js, lib/audio-pool.js, unread-visuals.js
```
**禁止耦合黑名单（严禁塞入 `if (mode === 'luxury')`）**：`lib/companion/companion-lesson.js` (1919L)、`lib/exam-coach.js` (1656L)、`lib/contexts/study/operations.js` (1394L)、`lib/runtime/builtins.js` (1300L，仅声明式接线)、`lib/contexts/library/operations.js` (1266L)、`lib/courses.js` (1201L)、`lib/generation.js` (1186L)、`lib/token-estimate.js` (1057L，仅薄委托)、`lib/store.js` (982L)、`lib/mineru-local.js` (948L)、`lib/assessment-quality.js` (912L，仅 1 行 `card.figureRefs?.length` 守卫)、`lib/batch.js` (880L)、`lib/host.js` (837L)、`lib/contexts/materials/operations.js` (789L)、`lib/mineru-job.js` (766L)、`lib/skeleton.js` (716L)、`lib/office/vision-slides.js` (712L)、`lib/converted-document.js` (653L，仅调纯函数 `lib/vision/converted-figures.js`)，以及 Web/TUI 所有 >500L 视图。

### 4.3 跨平台安全 5+5 防线与锁隔离（Win / macOS / Linux，`[C22]`/`[C15]`）
- **不可信转换器路径 5 重消毒**：拒绝 URL 协议、`\\server\share` UNC、盘符、空字节与 `..`；仅允许相对解压暂存根目录解析，`realpath(candidate)` 必须落于 `realpath(stagingRoot)` 内（Windows 经 `canonicalPathKey` 归一），并经 `detectRasterImageMime` 魔数复验（拒绝 `.svg`/`.emf`/`.wmf`/多态 HTML）。
- **OS 看图器 5 重门禁（`openCachedImageAsset(assetHash)`，加固 `open-external.mjs:11` `rundll32` 风险）**：① 仅收 `^[a-f0-9]{64}$` 哈希；② 扩展名严格白名单 `{.png,.jpg,.webp,.gif}`；③ `realpath` 锁定缓存/附图根目录；④ 魔数复验；⑤ Windows 走无逗号/控制字符 `pathToFileURL(realTarget).href`，Linux 检 `$DISPLAY || $WAYLAND_DISPLAY` 无头返回 `{ ok: false, reason: 'headless' }`。
- **短路径与锁隔离**：2 字符哈希分片路径恒 `<140` 字符（无文档标题，防 Windows `MAX_PATH` 与 macOS NFC/NFD 漂移）；`withStoreLock`（30s `stale`）**严禁跨越 VLM 网络调用**，仅用于 `<50 ms` `state.visualIr` 原子提交；图片零上传第三方云 OCR，仅发往用户显式配置的模型路由。

---

## 5. 7 大红队极端失效演练总结

| 演练场景 | 实证防线与系统行为 |
|---|---|
| **D1：200 页/400 图预算爆炸** | Pre-flight 预检 + `chapter-stratified-top-K` + `gateway` `budgetGuard` 触发 `VISION_BUDGET_EXCEEDED`：保留 `1..k` IR，余项安全降级文字 |
| **D2：弱网超时与 429 风暴** | `vision-pool.js` AIMD 并发减半 + 遵守 `Retry-After` + `watchSilence` (180s) + `createBreaker` (`DEAD_RUN=6`) 熔断后优雅退回文字 |
| **D3：40 MiB PPTX / 12MP 大图 OOM** | `openDocumentSource` 磁盘流式读 + 逐项懒解压 + `maxInFlightBytes = 16 MiB` 信号量 + `createImageBitmap <=1536px`；堆峰值增量 `<80 MiB` |
| **D4：损坏图 / 伪装 PNG / 空白 JBIG2** | `detectRasterImageMime` + `page-image.js:37` `report.undecoded` + `IMAGE_PAYLOAD_REJECTED` 单图标 `failed_permanent`，零任务级中断（`[C43]`） |
| **D5：60/120 半途切模式/崩进程** | 提交即冻结配置（`[C39]`）；`degradeToText` 落盘 `1..60`；崩后重跑命中 `DSH_HOME` 哈希缓存走 `step.reuse('vision-cache')`，**0 重复计费**（`[C35]`） |
| **D6：VLM 箭头反转 / 条件幻觉** | `Exp-C` 拓扑优先 IR + Tier-1 确定性图/数检 + Tier-2 多模态 `Visual Self-Check` + 错题回指 + HITL 可逆纠错（`[C51]`） |
| **D7：精读后回滚旧版 `v5.6.5`** | `store.js:80-83` 保留 `shards/visualIr/*`；`backup.attachments` 零变更；`card.citations[0]` 指向真实 `state.sources` 片段，0 坏卡（`[C38]`） |

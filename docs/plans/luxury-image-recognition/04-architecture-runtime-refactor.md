# 04 · 架构与 Runtime 部：双轨抽象、前置重构契约、反石山防线与极端失效演练

> 返回主索引：[2026-12-06-feat-luxury-image-recognition-plan.md](../2026-12-06-feat-luxury-image-recognition-plan.md)
> 对应 `#2177` Rounds 2, 5, 6, 9, 13–14 收敛结论（基线 `origin/main` @ `2aa970b13`）

---

## 1. 双轨解耦、版本化存储与回滚契约（`[C02]`/`[C31]`/`[C38]`）

### 1.1 配置快照与策略路由（`lib/generation-settings.js`）
任务提交即快照冻结以下字段（绝不运行中读活配置 `[C39]`），依托 `lib/store.js:172` `preserveUnknownKeys` 保障旧版回滚：
- `visionMode: 'default' | 'luxury' | 'off'`（默认 `'default'`）；
- `visionScope: 'core' | 'all'`（默认 `'core'`，仅 `'luxury'` 生效）；
- `visionModel: ''`（空串复用主模型，与 `lightModel: ''` 同构）。

**独立急停开关（`lib/vision/vision-flag.js`，严禁放顶层 `lib/*.js` 或混绑 `lib/experimental.js` / `lib/runtime-config.js`）**：
- `lib/runtime-config.js` 仅为 Cordis `RuntimeConfig` Schema（`MIGRATION_SWITCHES`/`DEFAULT_ON_SWITCHES`），非环境变量读取器；
- 在 `lib/vision/vision-flag.js` 导出 `isLuxuryVisionDisabled(env = process.env)`（检查 `env.STUDYHUB_DISABLE_LUXURY_VISION === '1'`），守住 `tests/lib-top-level.test.mjs:11`（`MAX_TOP_LEVEL_LIB_FILES === 422`）并保持零依赖 Jev `experimental.json`。

**统一策略分发 `resolveVisionStrategy(mode, env)`（收编 `#2080`，消除双轨漂移）**：
- 若 `isLuxuryVisionDisabled(env)` 为 `true` 且请求 `'luxury'`，强制降级为 `'default'`；
- `'default'` → `FallbackSlideVisionStrategy`：对全部 PDF / DOCX / MD / 常规 PPTX 实现 **0 调用 / 0 延迟 / 0 字节差异**；仅对纯图/极少文字 PPTX（`ownChars < 200`）保持 `#2080` 兜底（100% 兼容既有测试 `[C31]`），底层改走共享 `vision-pool` 与 `state.visualIr`，原 `applyVisualSlides` 降格为历史 `-vis<hash>` 只读兼容层；
- `'luxury'` → `LuxuryMultimodalStrategy`：全格式抽取 + 两级门控 + Archetype-Typed Visual IR + 缓存与预算护栏；
- `'off'` → `NoopVisionStrategy`：用户点「退回纯文字」或中途 `degradeToText` 时激活，保证 **绝对 0 视觉调用**。

### 1.2 零 `sourceId` 抖动存储模型、防 48 字符碰撞分片键与回滚安全契约
彻底废除 `#2080` 改写 `document.currentRevision = ${baseRev}-vis${digest}` 并重铸 `sourceIds` 的反模式（撞击 `course-book-build.js:51` `refuseMovedOutline` 与 `generation-run-store.js:58-61` `inputHolds`）：

1. **分片集合 `state.visualIr` 注册链与 48 字符 `safeName` 防碰撞键**：
   - **完整注册链**：在 `lib/runtime/domain-contracts.js:5` 将 `fields.materials` 扩为 `['sources', 'documents', 'visualIr']` → `lib/runtime/builtins.js:277-281,747` 自动为非 `whole`、非标量字段生成 `{ name: 'visualIr', mode: 'item' }` 描述符 → `lib/runtime.js:138-141` 调用 `this.#store.registerCollection('visualIr', { mode: 'item' })`（避免落入 `lib/store.js:84-86` 默认 `{ mode: 'whole' }` 退化）。`lib/store.js:80-83` 保证 `v5.6.5` 回滚时完好保留未知 `item` 分片集合，**无需抬升 `LATEST_VERSION = 5`**；
   - **消除 `lib/store.js:215,249,308,311,324` 48 字符截断碰撞**：`store.js:215` `safeName(id) = String(id ?? 'item').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 48)` 硬截断前 48 字符并作为 `copyRule` (`L311,324`) `changed` 提示的 `stemOf(name)` 匹配键！若沿用 `${documentId}:${baseRevision}:p${page}`（`baseRevision` 64-hex），页码落于第 48 字符之后导致 200 页全部 stem 碰撞。因此强制锁死页级主键公式：
     ```ts
     // 固定 26~28 字符，纯 [a-z0-9_]，页码前置，safeName(id) === id 恒等，0 截断碰撞
     export function visualIrPageId(documentId: string, baseRevision: string, page: number): string {
       const docRevHash = sha256Hex(`${documentId}\0${baseRevision}`).slice(0, 16);
       return `vir_p${String(page).padStart(4, '0')}_${docRevHash}`;
     }
     ```
2. **首屏 `snapshot` 投影排除守卫（`lib/contexts/library/operations.js:336-360,455-600`）**：
   - `snapshot` 与 `buildRevisionBase()`（`L455-540,546-574`）**严禁展开 `...s` 或透传 `s.visualIr`**，防止数 MB IR 撑爆 1 分钟轮询；仅由 `materials.vision.preflight` / `materials.figure.read` 按 `(documentId, baseRevision, page?)` 懒加载。
3. **`v5.6.5` 便携备份回滚无泄漏协议（修复 `lib/contexts/library/operations.js:657,683-696`）**：
   - 实查 `operations.js:686`：`v5.6.5` 恢复时仅解构 `{ portableMaterials, portableDiagrams, portableCompanions, portableBookHistory, ...rest } = backup` 并将 `rest` 原样交给 `storagePort.restore(state)`。若使用顶层 `backup.figureAttachments`，`v5.6.5` 不会剥离该键，将把全部 base64 配图泄漏进 `study-workspace.json`（`lib/store.js:273`）！
   - **修正契约**：配图备份必须嵌套为 **`portableMaterials.figureAttachments`**（`format: 'study-materials-backup/v1'`）；当库中无文档原件仅有题卡配图时，导出 `{ format: 'study-materials-backup/v1', attachments: [], referencedOriginals: [], figureAttachments }`。回滚到 `v5.6.5` 时：`L683` `withMaterials === true`、`L686` 完整剥离 `portableMaterials`（0 字节漏入 `study-workspace.json`）、`L691-696` `referenced` 为空集合校验通过、`lib/contexts/materials/files.js:224-234` 仅处理 `portableMaterials.attachments` 自动忽略 `figureAttachments`。
4. **前向版本守卫与 `#2183/#2188/#2191` `atomic-json` Fail-Closed 恢复标准（`[C38]`）**：
   - 所有 `state.visualIr` 记录携带 `schemaVersion: 1`；旧读端遇 `schemaVersion > 1` 必须调用 `lib/atomic-json.js:177` `unsupportedVersionError` 语义**拒绝覆写字节**并安全降级纯文本；
   - `DSH_HOME/study/cache/vision/...` 全部索引与单图 IR JSON 严格经由 `lib/atomic-json.js:34,95,150,186,202`（`serializeJsonFile`、`atomicJson`、`backupCorruptJsonFile`、`inspectJsonFile`、`atomicUpdateJson`）串行原子读写（对齐 `#2188` `lib/course-book-history.js` 与 `#2191` `lib/job-archive.js`）：遇到 `SyntaxError` 或不可读权限错误（`EACCES`/`EPERM`）必须 **fail-closed** 拒绝静默覆盖，对损坏单图缓存调用 `backupCorruptJsonFile` 隔离后按缓存未命中安全重算；`lib/store.js:900-904`（`#2183` `protectedRestorePointShards` / `skipCollect`）自动保护每日恢复点所引用的 `shards/visualIr/*` 分片不被 GC 误删。
5. **已有页只读 + 0 文本 `skippedPages` 补建真实最小 `Source`**：
   - 绝不使用虚拟 `vis:` `sourceId`（防止 15+ 下游读者与 `publication.js:126-127` 脑裂）；仅对原被跳过的 0 文本页在首次视觉补全时落盘真实最小 `Source`（`id: ${docId}-p${page}`, `text: "## 第 P 页 · [视觉图页] <title/caption>"`，不改 `version.revision`）。
6. **核心存储与备份可执行 TypeScript 契约（与 `02` §2.2 100% 同构）**：
   ```ts
   // 与 02-algo-eval-tuning.md §2.2 VisualIrPageV1 / VisualIrFigureV1 / VisualIrBaselineV1 完全一致
   export interface VisualIrPageV1 {
     id: string;                 // visualIrPageId(documentId, baseRevision, page) -> "vir_p0011_<sha256_16>" (<=28 chars)
     schemaVersion: 1;
     documentId: string;
     baseRevision: string;
     page: number;               // 1-based
     status: 'ok' | 'partial' | 'unrenderable' | 'failed';
     errorCode?: VisionErrorCode;
     figures: VisualIrFigureV1[]; // 含 mimeType / extractionPath / status / errorCode? / vlmBaseline(不可变) / userOverride?
     updatedAt: string;          // ISO-8601
   }

   export interface CardFigureRefV1 {
     figureId: string;
     documentId: string;
     revision: string;
     page: number;
     assetSha256: string;        // /^[a-f0-9]{64}$/
     archetype: VisionArchetype; // 复用 02 §2.2 单源 lib/vision/schema.js: 'flowchart'|'sequence'|'state'|'chart_plot'|'table_bit_layout'|'formula'|'spatial_schematic'
     irDigest: string;           // 匹配有效 IR 摘要；与当前 effectiveIr 摘要不等时点亮「依据图已更新」
     assertionIds?: string[];
     assertionQuote?: string;
     regionBbox?: NormalizedBbox; // 复用 02 §2.2 { x, y, w, h }（0<=x,y,w,h<=1 && x+w<=1.001 && y+h<=1.001 && 0.01<=w*h<=0.80）
     bboxConfidence?: number;    // [0, 1]；<0.75 时 UI 默认不叠加高亮框
     highlightPath?: string;     // 复用 02 §2.2 AssertionItem.highlightPath 可读路径字符串（如 "Candidate --[收到高 Term 心跳]--> Follower"）
     highlightNodeIds?: string[]; // 可选结构化有向图节点 ID 列表（供程序化拓扑校验）
     caption?: string;
   }

   export interface PortableFigureAttachmentV1 {
     path: string;               // /^attachments\/figures\/[a-f0-9]{64}\.(png|jpg|webp|gif)$/
     hash: string;               // 64-hex sha256
     bytes: number;              // 1..262144 (<= 256 KiB)
     format: 'png' | 'jpg' | 'webp' | 'gif';
     dataBase64: string;
   }

   export interface PortableMaterialsBackupV1 {
     format: 'study-materials-backup/v1';
     attachments: Array<Record<string, unknown>>;         // 无文档原件时为 []
     referencedOriginals: Array<Record<string, unknown>>; // 无外链原件时为 []
     missingAttachments?: number;
     figureAttachments?: PortableFigureAttachmentV1[];    // 嵌套于 portableMaterials 内，v5.6.5 自动剥离零泄漏
   }
   ```
7. **统一单字段题卡契约（`lib/domain.js:88-114` `optionalCardShapeErrors`）与全消费链**：
   - `card.citations[0]` **永远锚定 `state.sources` 真实逐字片段（`>=12` 字）**，确保回滚到 `v5.6.5` 后编辑重发布仍 100% 过 `validateDeck`；
   - 唯一视觉扩展字段 **`card.figureRefs?: CardFigureRefV1[]`**，由 `lib/domain.js:88-114`、`createPlacer`、`quote-match.js`、`lib/vision/visual-card-checks.js` 与 `lib/contexts/authoring/publication.js:52,126-152` 同步校验；
   - 资料构建（`course-book-build` / `outline` / `blueprint` / `companion`）：在 `inventoryStage` 前调用 `ensureVisualContext` → `rebindVisualInventory(plan.inventory, visualIrMap)`（无图范围 `range.print` 保持原 16-hex 100% 命中 `inv.reused`；有图范围混入 `visualIr.digest`；`settleRange` 将 `place.{start,end}` 严格钳制在 `[0, source.text.length]` 并附 `figureId`）；
   - 出题家族（`firstRoundOf`、`staged`、`supplement`、`case-study`、`retrieval`）与页内问答（`lib/contexts/materials/operations.js:675-705` `materials.selection.ask` `scope: 'page'`）：统一消费同一份已缓存 `state.visualIr`（`PageAsk` 0 额外读图费）；`lib/one-pass/review.js:8-17` `quoteWindow` 遇 `figureRefs` 自动附带该图 `summary1L + assertions + mermaid`。

---

## 2. Provider / Model 多模态矩阵、Phase 0 传输修复与 Desktop DDD 边界

| 宿主 / 适配器 | `origin/main` 实证缺陷 | 目标 Phase 0 契约 | 能力判定源 | 非视觉 / 失败降级 |
|---|---|---|---|---|
| **DSH Host** (`lib/runtime/host-model.js:106-131`) | 仅尾插 `images[]`，无字节帽、无 `detail` | 支持交错 `contentParts?: MultimodalPart[]` + `detail` + 单次请求解码总字节上限 **`MAX_CALL_IMAGE_BYTES = 12 MiB`**（兼顾国内聚合网关 10–20 MiB 整请求上限与 4–10 MiB 单图 base64 上限） | `ctx.llm.resolveModelInfo`（`lib/host.js:495-496` → `lib/host-capabilities.js:22-41` `hostModelTakesImages`） | `false` 启动前拦截引导；运行时视觉拒收 400 → `VISION_UNSUPPORTED`（永久、零重试） |
| **Desktop OpenAI** (`packages/studyhub-desktop/adapters/http/openai-adapter.mjs:84-108,128-143,268-305`) | `buildChatBody` 硬编码文本完全忽略 `images`/`contentParts`；丢 `Retry-After`；`desktop-host.js:47` 缺 `resolveModelInfo` | 构造 `content: [{type:'text'},{type:'image_url',{url,detail?}}]`；解析 `Retry-After`（秒/HTTP-Date）至 `error.retryAfterMs`；沿用 `rejectedOptionalFields` 遇 400 **先剥 `detail` 重试一次**并按 `(baseUrl,model)` 会话缓存；单图 `413`/尺寸错误归类 **`IMAGE_PAYLOAD_REJECTED`**（仅单图降级，绝不株连全局 `[C43]`） | `packages/studyhub-desktop/domain/openai-model-policy.js` 纯函数 `resolveDesktopVisionSupport`：① 显式配置 `openai.visionSupport: 'auto'\|'yes'\|'no'` → ② 已知家族表 → ③ 代理/未知 ID（如火山 `ep-*`/Azure/LiteLLM）一律 **`'unknown'`**（`[C37]`）；经 `desktop-host.js:47` `llm.resolveModelInfo` 暴露 | `'no'` 事前引导；`'unknown'` 首图失败且剥 `detail` 仍拒收后缓存 `false` 并整任务安全退回文字 |
| **Desktop `agy` / `codex` CLI** (`packages/studyhub-desktop/adapters/cli/{agy-adapter.mjs:163,codex-adapter.mjs:194}`) | 纯文本 stdin | **MVP 显式声明 `supportsImages: false`**（Phase 2 可选接临时文件附件） | 适配器显式声明 | 事前引导配置 OpenAI 兼容视觉模型或切极速文字，绝不静默丢图 |

**两个立即修复的跨宿主 Bug 与 Desktop DDD 硬边界（PR 0.1）**：
1. **`lib/runtime/models.js:28-35`（`prepared` 缺少 `request` 实参）**：现状 `prepared = (system, prompt) => ...` 且 `L34-35` 调用 `prepared(system, prompt)` 未传入 `args[0]` (`request`)，导致无法区分纯文本与多模态请求。修正为 `prepared = (system, prompt, request) => ...`，在 `L34`（`model(...prepared(system, prompt, args[0]), ...args.map(execution))`）和 `L35`（`spawnCorrection(...prepared(system, prompt, request), execution(request))`）传入 `request`；仅当 `!(Array.isArray(request?.images) && request.images.length) && !(Array.isArray(request?.contentParts) && request.contentParts.length)` 时追加「Local image bytes are omitted… do not infer or claim to see image contents」，根除多模态提示词毒化；
2. **`packages/studyhub-desktop/application/complete-port.js:128-134`**：`stageRequest` 增加 `!hasVisualPayload(execution)` 守卫（同时检查 `images` 与 `contentParts`），对齐 `gateway-model.js:46-47`；
3. **Desktop DDD 分层红线（`tests/desktop-architecture-boundaries.test.mjs:108-119`）**：
   - `domain/`（`openai-model-policy.js`）：**零 Node 内置模块、零外部包**，保持纯函数；
   - `application/`（`desktop-host.js:47`、`complete-port.js:130`）：**禁止导入 `node:fs`/`node:http`/`node:child_process` 等 `APPLICATION_FORBIDDEN_NODE`**；
   - `adapters/os/open-external.mjs`：**严禁直接导入 `node:child_process`**，新增 `openCachedImageAsset` 必须复用 `adapters/cli/process-runner.mjs` 导出的 `spawnDetached`（`L117-119` 唯一白名单）。

---

## 3. `unified-job-runtime` 前置重构契约对照表（严守 `RUNTIME_CONTRACT_VERSION = 2` 与 `KERNEL_REACHES`）

| ID | 现有模块与精确行号（`origin/main` @ `2aa970b13`） | 冲突点 / 隐性耦合 | 目标重构契约（可执行签名级） | 兼容（`[C38]`）与顺序 |
|---|---|---|---|---|
| **R-01** | `lib/jobs/gateway-policy.js:18-23`、`lib/jobs/gateway.js:103,139-155,174-175`、`lib/contexts/generation/jobs/gateway-model.js:40,46-47,71-74` | ① 无 `'vision'` 车道；`gateway.js:103` `known` 缺 `'visionRoute'`；② `gateway.js:139` 与 `gateway-model.js:46` 仅检 `images` 漏检 `contentParts`，纯 `contentParts` 调用可穿透至 `webGemini`/`subagent`；③ `gateway-model.js:40` 强转 `executionMode:'direct'` 吞掉 `agent-required`+多模态报错；④ `lib/jobs/**` 锁定 12 文件 `KERNEL_REACHES`（`tests/architecture-boundaries.test.mjs:70-86`） | ① `MODEL_LANES = ['default','light','vision']`，`TEXT_LABELS += ['assetId','visionTier']`，`COUNT_LABELS += ['page','imageCount','imageBytes']`；② `gateway.js:103` `known += ['visionRoute']`；`L139` 改 `const hasVisual = !!(callOptions?.images?.length \|\| callOptions?.contentParts?.length)` 并统一守卫 `L140`/`L153`；在 `L152` 显式追加 `if (policy.executionMode === 'agent-required' && hasVisual) throw failure('execution-mode-unsupported')`；`L174-175` 透传 `contentParts`/`imageDetail`；`createModelGateway` 以参数注入 `budgetGuard`（超限抛 `VISION_BUDGET_EXCEEDED`），**`lib/jobs/**` 零 import `lib/vision/*`**；③ `gateway-model.js:40` 改为 `call.executionMode === 'agent-required' ? 'agent-required' : (hasVisual ? 'direct' : (call.executionMode ?? executionMode ?? 'direct'))`，`L46-47`/`L74` 同步支持 `contentParts` 与 `imageDetail` | `StepSchema`/`AttemptSchema`（`closed: true`）零改；`CallSchema`（`contract-schema.js:74-79`）与 `CALL_FIELDS`（`validate-shape.js:55-80`）非封闭，兼容 `v2.7.1`。**PR 0.2** |
| **R-02** | `lib/jobs/resources.js:15-39` | `L24-25` 仅放行 `route === 'instant-text'`，拒绝视觉 `host-attempt` 共享限流与 429 冷却 | 将 `L24` 替换为 `HOST_ATTEMPT_ROUTES = new Set(['instant-text','vision-triage','vision-deep'])`（`binding.routes.every(r => HOST_ATTEMPT_ROUTES.has(r))`），复用 `createPool({ mode: 'permit' })` + `cooldown(ms)` | 默认关闭，随 `sharedProviderQuota` 生效。**PR 0.2** |
| **R-03** | `lib/office/vision-slides.js:253-296,652-683` + `lib/audio-pool.js` | 百页急切加载 Buffer 致 500 MiB–1 GiB OOM；串行无熔断；既有池不控在途字节 | 新建 **`lib/vision/vision-pool.js`**（`createVisionPool({ maxSlots, maxInFlightBytes: 16*1024*1024, deadRun: 6, silentMs: 180_000 })`）：AIMD 429 退避 + `createBreaker` + `watchSilence` + **在途字节信号量**（单任务流式读 1 图、序列化后立释 Buffer，单图超帽时 `inFlightBytes===0` 快通） | 纯新增叶模块，零入侵 `lib/batch.js`。**PR 0.3** |
| **R-04** | `lib/jobs/store.js:15-24` + `lib/jobs/limits.js:3-14` + `lib/store.js:73-88,900-904` | `retainedSteps/retainedCalls = 300` 压缩淘汰单图步骤；单游标中断丢已完成页 | `Checkpoint` v1（`closed`：`{ version: 1, ref, digest, stepKey }`）零字段改动（`ref: 'vision:<docRev>:<done>/<total>'`）；每图完成即经 `lib/atomic-json.js` `serializeJsonFile + atomicJson` 写入 `DSH_HOME/study/cache/vision/<sha16(root)>/ir/<hh>/<cacheKey>.json`（键含 `imageSha256, irSchemaVersion, promptVersion, modelFamily, language`），并批量提交 `state.visualIr`；续跑命中走 `step.reuse('vision-cache')` | 兼容 `jobs/store.js` v1、`v2.7.1` 与 `v5.6.5`。**PR 0.3–0.4** |
| **R-05** | `lib/jobs/lifecycle/attempt-context.js:26-42` + 4 个构建定义（`book/jobs/course-book-build.js:20`、`outline/jobs/course-outline-build.js:12`、`blueprint/jobs/exam-blueprint-build.js:12`、`companion/jobs/companion-lesson-build.js:21`）+ `lib/model-usage.js:20,48` | `attempt-context.js:38-42` `progress(value)` 仅校验 `PROGRESS_FIELDS`（不收 `detail`）；4 构建任务 `CAPABILITIES.set: false` 拒控；改 `USAGE_FEATURES` 致回滚 `ledger-invalid` | ① `job.detail.vision` 经 **`context.present(reader)`（`attempt-context.js:26-30`）** 节流 `<= 1 Hz` 发布（含 `recentItems[12]` + 独立 `failedItems[<=500]`）；② 4 个构建任务定义改 `set: true` 并通过 `context.controls(visionControlAdapter)`（`L31-35`）承接 `job.control(id, 'set', { degradeToText: true })`；③ 注册 4 个 `materials.*` RPC（完整 TS 契约见 §3.1）；④ `model-usage.json` 保持原 `USAGE_FEATURES` 零改动，视觉明细记于 `Call` 与 `job.detail.visionUsage` | 通过 `tests/unified-runtime-rollback-shape.test.mjs` 与 `tests/wp27-token-usage.test.mjs:143,192`。**PR 0.2 / 0.4 / 1.2** |
| **R-06** | `lib/contexts/materials/original-file.js:260-297`、`lib/office/zip.js:13-60`、`lib/contexts/materials/files.js:204-276`、`packages/studyhub-desktop/adapters/http/local-server.mjs:63-64,240-259`、`lib/runtime/domain-contracts.js:77` | ① `readOriginal` 遇 `>40 MiB` 返 `too-large` 且 `lib/office/zip.js:36` `readZip(input)` 仅收内存 `Buffer`；② `local-server.mjs:240,249` `PREFLIGHT_PATHS` 精确 `.has(pathname)` 拦死动态资产路由 `OPTIONS`；③ 删资料残留孤立图与 IR | ① `openDocumentSource(root, version)` 复用 `originalLocation`（`original-file.js:260-268`）+ `fs/promises.open(path, 'r')`：PDF 走按页字节范围读，`>40 MiB` OOXML 经 `lib/vision/extractors/zip-stream.js` 读尾部 `min(size, 65557)` 字节定位 `SIG_END (0x06054b50)` + `SIG_CENTRAL (0x02014b50)` 索引、按偏移仅解压单张媒体条目（复用 `zip.js:13-23` 防炸弹上限，拒绝 ZIP64/OLE/分卷，整包零入内存）；② Tier 1 `DSH_HOME` 512 MiB LRU（2 字符哈希分片、Windows `EBUSY` 跳过），Tier 2 题卡配图存 `attachments/figures/<sha256>.<ext>`（`<=256 KiB`）并走 `portableMaterials.figureAttachments`；③ `local-server.mjs:249` 增加 `isVisionAssetPath(pathname)`（`/^\/api\/vision-asset\/(cache\|figure)\/[a-f0-9]{64}$/`）放行 `OPTIONS` CORS 预检，并在 `L258` 前注册 `GET` 路由（常量时间 `X-Study-Token` + `applyCorsHeaders`）；④ `'source.remove'`（`domain-contracts.js:77`）写集加 `'visualIr'` 并执行 `pruneFigureAttachments` 引用计数 GC（沿用 `files.js:243` `LOCKED_ATTACHMENT_CODES` 跳过锁定文件） | `portableMaterials.attachments` 语义零变，`v5.6.5` 恢复零泄漏零报错。**PR 0.3 / 0.4 / 1.2** |

### 3.1 `VisionErrorCode` 全枚举与 4 个 `materials.*` RPC 可执行契约

```ts
export const VISION_ERROR_CODES = Object.freeze([
  'VISION_UNSUPPORTED',       // 模型永久不支持图像（400 非视觉拒收）-> 零重试，任务级安全退回文字
  'VISION_DISABLED_BY_FLAG',  // STUDYHUB_DISABLE_LUXURY_VISION=1 -> 拦截并引导默认模式
  'VISION_BUDGET_EXCEEDED',   // gateway budgetGuard 触发 -> 保留 1..k IR，余项优雅退回文字
  'IMAGE_PAYLOAD_REJECTED',   // 单图 413 / 尺寸超限 / 魔数损坏 -> 仅单图标 failed_permanent，零任务中断 [C43]
  'VISION_RATE_LIMITED',      // 429 -> vision-pool AIMD 减半 + 遵守 Retry-After 退避重试
  'VISION_TIMEOUT',           // 单图超时或 watchSilence (180s) -> 重试上限后单图标 failed_retryable
  'VISION_CIRCUIT_OPEN',      // 连续 6 次失败 (DEAD_RUN=6) -> 熔断余项，保留已完成 IR 并转文字
  'ORIGINAL_UNAVAILABLE',     // 原件 missing/changed/redirected/unreadable -> 保既有 visualIr 只读降级
  'UNRENDERABLE_HEADLESS',    // 无转换器裁图、无 WebView 且无外部 CLI -> 诚实标 unrenderable
  'CORRUPT_IR_CACHE',         // atomic-json fail-closed：损坏缓存已 backupCorruptJsonFile 隔离并重算
  'UNSUPPORTED_IR_VERSION',   // schemaVersion > 1 -> 拒绝覆写，纯文本降级 [C38]
  'RERUN_CONFLICT',           // 并发写版本不匹配（乐观锁 expectedUpdatedAt 失效）-> 刷新后重试
  'ASSET_ACCESS_DENIED',      // 哈希/路径消毒/X-Study-Token 校验拒绝 [C22]
] as const);
export type VisionErrorCode = (typeof VISION_ERROR_CODES)[number];

/** 1. materials.vision.preflight (只读，<5 ms 零全帧解码) */
export interface VisionPreflightInput {
  sourceIds: string[];
  visionScope?: 'core' | 'all';
  visionModel?: string;
}
export interface VisionPreflightOutput {
  documentRevisions: Record<string, string>; // documentId -> currentRevision（UI 缓存失效校验键）
  modelSupport: 'yes' | 'no' | 'unknown' | 'cli-unsupported';
  disabledByFlag: boolean;
  totalFigures: number;
  coreFigures: number;
  cachedFigures: number;
  estimatedNormTokens: { min: number; max: number };
  estimatedSeconds: { min: number; max: number };
  items: Array<{
    documentId: string; revision: string; page: number; figureId: string;
    extractionPath: string; tier: 'core' | 'secondary' | 'noise'; cached: boolean;
    originalStatus: 'ok' | 'missing' | 'changed' | 'redirected' | 'unreadable' | 'too-large-streamable';
  }>;
}

/** 2. materials.figure.read (只读，DSH Web / Desktop 统一取图与 IR 读取) */
export interface FigureReadInput {
  documentId: string;
  revision?: string;          // 缺省取 document.currentRevision
  page?: number;
  figureId?: string;
  assetSha256?: string;       // /^[a-f0-9]{64}$/，仅当 includeBytes: true 时返回图字节
  includeBytes?: boolean;     // true 时返回 <= 2 MiB base64，强制校验归属当前库防越权
}
export interface FigureReadOutput {
  pages: VisualIrPageV1[];
  asset?: { sha256: string; mimeType: string; bytes: number; dataBase64: string } | null;
  unavailableReason?: 'missing' | 'changed' | 'unrenderable' | null;
}

/** 3. materials.figure.patch (写集 ['visualIr']，仅写 userOverride，严禁改 vlmBaseline [C51]) */
export interface FigurePatchInput {
  documentId: string;
  revision: string;
  page: number;
  figureId: string;
  expectedUpdatedAt?: string; // 乐观锁；不匹配返回 { status: 'conflict', latestPage }
  patch: { summary1L?: string; assertions?: AssertionItem[]; payload?: ArchetypePayload } | null; // null = 恢复 AI 初版
}
export interface FigurePatchOutput {
  status: 'saved' | 'conflict';
  pageId: string;             // visualIrPageId(documentId, revision, page)
  effectiveDigest: string;
  affectedCardIds: string[];  // card.figureRefs 中 irDigest !== effectiveDigest 的题卡列表
  latestPage: VisualIrPageV1;
}

/** 4. materials.figure.rerun (写集 ['visualIr']，按单飞键去重防连点双扣费 [C42]) */
export interface FigureRerunInput {
  documentId: string;
  revision: string;
  page: number;
  figureId: string;
  idempotencyKey?: string;    // 服务端强制归一为 `${root}:${documentId}:${revision}:${figureId}`
  userHint?: string;          // <= 200 字符用户纠偏提示（与 03 §4.3 弹窗输入上限严格对齐，视作不可信输入隔离）
  modelOverride?: string;
  preserveUserOverride?: boolean; // 默认 false；后台批量重跑时为 true 绝不抹除已保存 userOverride
}
export interface FigureRerunOutput {
  status: 'completed' | 'coalesced' | 'failed'; // coalesced = 命中进行中 single-flight Promise，0 额外模型调用
  pageId: string;
  figure: VisualIrFigureV1;
  errorCode?: VisionErrorCode;
}
```

**并发写与 `atomic-json` 确定性恢复协议（`[C42]`/`[C51]`）**：
- `materials.figure.rerun` 维护进程级 `inFlightReruns = new Map<string, Promise<FigureRerunOutput>>()`，键为 `${canonicalRoot}:${documentId}:${revision}:${figureId}`；并发双击或后台任务与前台重跑撞同一图时直接复用同一 Promise（返回 `status: 'coalesced'`，0 重复扣费）；
- 写入 `state.visualIr` 始终在 `<50 ms` `withStoreLock` 事务内执行页级三路合并：后台任务仅更新 `vlmBaseline` 并保留已存在的 `userOverride`；前台 `materials.figure.patch` 仅写入/清空 `userOverride` 绝不触碰 `vlmBaseline`；并向 `store.update` 传入精确 `changed: { visualIr: new Set([visualIrPageId(docId, rev, page)]) }` 仅重序列化单页分片。

---

## 4. 反石山架构红线、单向依赖 DAG 与跨平台安全边界

### 4.1 强制 CI 护栏（必须全部绿灯）
1. **`tests/lib-top-level.test.mjs:11`**：`MAX_TOP_LEVEL_LIB_FILES === 422`（精确相等）→ **0 新增 `lib/*.js` 顶层文件**，所有核心新模块一律落入 `lib/vision/`（含 `lib/vision/vision-flag.js`、`lib/vision/converted-figures.js`、`lib/vision/mermaid-check.js`）；
2. **`tests/architecture-boundaries.test.mjs:23-86`**：Context 跨界仅过 `contracts.js`、`lib/jobs/**` 零导入 `lib/vision/**`（守住 12 文件 `KERNEL_REACHES`）、Context 零直连 `lib/store.js`；
3. **`tests/desktop-architecture-boundaries.test.mjs:91-123`**：Desktop `domain/` 纯净零依赖、`application/` 零 Node IO、仅 `adapters/cli/process-runner.mjs` 可导入 `node:child_process`；
4. **`tests/lib-graph.test.mjs:21-23,49-56`**：`tests/fixtures/ui-lib-allow-list.txt` 执行**双向精确校验**，纯浏览器叶模块（`lib/vision/{schema, mermaid-check, token-meter, converted-figures}.js`）**仅在 Phase 3 PR 3.1 `ui/vision/*` 实际导入时同步登记**，严禁在 Phase 0.5 提前登记；
5. **`tests/css-layers.test.mjs:11-30` & `scripts/qa/guardrail-baseline.mjs` & `p4-file-line-limit-guardrail.test.mjs`**：Web 新增 CSS 必须包含 `LAYER_STATEMENT` 并包裹 `@layer study.features { :is(.study-app, .study-seat) { ... } }`；严守零裸 `<button>`/`<input>`/`px`/`#hex`/`title=`/`eslint-disable` 与 TUI 单文件行数棘轮上限。

### 4.2 单向依赖 DAG 与禁止耦合超大文件黑名单
```text
ui/vision/* & packages/studyhub-tui/src/{render/figure-block.ts, views/vision/*}
    │  (RPC / contracts + Phase 3 登记 ui-lib-allow-list 的纯浏览器叶模块)
    ▼
lib/contexts/{materials,generation}/vision/*
    │  (跨 Context 仅经 contracts.js；零直连 store.js)
    ▼
lib/vision/{ports, vision-flag, schema, token-meter, mermaid-check, converted-figures,
            tuned-defaults, filter-stage1, vision-pool, asset-cache,
            visual-card-checks, strategies/*, extractors/*, prompts/*}
    │  (仅向下依赖既有叶工具，含 lib/atomic-json.js)
    ▼
lib/shared/hash.js, lib/atomic-json.js, lib/study-image-policy.js, lib/audio-pool.js, unread-visuals.js
```
**禁止耦合黑名单（严禁塞入 `if (mode === 'luxury')`）**：`lib/companion/companion-lesson.js` (1919L)、`lib/exam-coach.js` (1656L)、`lib/contexts/study/operations.js` (1394L)、`lib/runtime/builtins.js` (1300L，仅声明式接线)、`lib/contexts/library/operations.js` (1266L)、`lib/courses.js` (1201L)、`lib/generation.js` (1186L)、`lib/token-estimate.js` (1057L，仅薄委托)、`lib/store.js` (983L)、`lib/mineru-local.js` (948L)、`lib/assessment-quality.js` (912L，仅 1 行 `card.figureRefs?.length` 守卫)、`lib/batch.js` (880L)、`lib/host.js` (837L)、`lib/contexts/materials/operations.js` (789L)、`lib/mineru-job.js` (766L)、`lib/skeleton.js` (716L)、`lib/office/vision-slides.js` (712L)、`lib/converted-document.js` (653L，仅调纯函数 `lib/vision/converted-figures.js`)，以及 Web/TUI 所有 >500L 视图。

### 4.3 跨平台安全 5+5 防线与锁隔离（Win / macOS / Linux，`[C22]`/`[C15]`）
- **不可信转换器路径 5 重消毒**：拒绝 URL 协议、`\\server\share` UNC、盘符、空字节与 `..`；仅允许相对解压暂存根目录解析，`realpath(candidate)` 必须落于 `realpath(stagingRoot)` 内（Windows 经 `canonicalPathKey` 归一），并经 `detectRasterImageMime` 魔数复验（拒绝 `.svg`/`.emf`/`.wmf`/多态 HTML）。
- **OS 看图器 5 重门禁（`openCachedImageAsset(assetHash)`，加固 `open-external.mjs:11` `rundll32` 风险且仅经 `process-runner.mjs#spawnDetached` 启动）**：① 仅收 `^[a-f0-9]{64}$` 哈希；② 扩展名严格白名单 `{.png,.jpg,.webp,.gif}`；③ `realpath` 锁定缓存/附图根目录；④ 魔数复验；⑤ Windows 走无逗号/控制字符 `pathToFileURL(realTarget).href`，Linux 检 `$DISPLAY || $WAYLAND_DISPLAY` 无头返回 `{ ok: false, reason: 'headless' }`。
- **短路径与锁隔离**：2 字符哈希分片路径恒 `<140` 字符（无文档标题，防 Windows `MAX_PATH` 与 macOS NFC/NFD 漂移）；`withStoreLock`（30s `stale`）**严禁跨越 VLM 网络调用**，仅用于 `<50 ms` `state.visualIr` 原子提交；图片零上传第三方云 OCR，仅发往用户显式配置的模型路由。

---

## 5. 7 大红队极端失效演练总结

| 演练场景 | 实证防线与确定性恢复协议 |
|---|---|
| **D1：200 页/400 图预算爆炸** | Pre-flight 预检 + `chapter-stratified-top-K` + `gateway` `budgetGuard` 触发 `VISION_BUDGET_EXCEEDED`：保留 `1..k` IR，余项安全降级文字 |
| **D2：弱网超时与 429 风暴** | `vision-pool.js` AIMD 并发减半 + 遵守 `Retry-After` + `watchSilence` (180s) + `createBreaker` (`DEAD_RUN=6`) 熔断后优雅退回文字 |
| **D3：>40 MiB PPTX / 12MP 大图 OOM** | `openDocumentSource` + `zip-stream.js` 尾部 EOCD 单条目流式解压（不把整包读入 `Buffer`）+ `maxInFlightBytes = 16 MiB` 信号量 + `createImageBitmap <=1536px`；堆峰值增量 `<80 MiB` |
| **D4：损坏图 / 伪装 PNG / 空白 JBIG2 / 损坏 IR 缓存** | `detectRasterImageMime` + `page-image.js:37` `report.undecoded` + `IMAGE_PAYLOAD_REJECTED` 单图标 `failed_permanent`（`[C43]`）；损坏缓存 JSON 经 `lib/atomic-json.js` fail-closed `backupCorruptJsonFile` 隔离后安全重算 |
| **D5：60/120 半途切模式/崩进程/并发重跑** | 提交即冻结配置（`[C39]`）；`degradeToText` 落盘 `1..60`；崩后重跑命中 `DSH_HOME` 哈希缓存走 `step.reuse('vision-cache')`（**0 重复计费 `[C35]`**）；并发 `figure.rerun` 经 single-flight 合并且后台绝不覆盖 `userOverride` |
| **D6：VLM 箭头反转 / 条件幻觉** | `Exp-C` 拓扑优先 IR + Tier-1 确定性图/数检 + Tier-2 多模态 `Visual Self-Check` + 错题回指 + HITL 可逆纠错（`[C51]`） |
| **D7：精读后回滚旧版 `v5.6.5`** | `store.js:80-83` 保留 `shards/visualIr/*`（`vir_p0001_<16hex>` 零 48 字符碰撞）；配图嵌套 `portableMaterials.figureAttachments` 由 `v5.6.5` `operations.js:686` 完整剥离（0 字节漏入 `study-workspace.json`）；`card.citations[0]` 指向真实 `state.sources` 片段，0 坏卡（`[C38]`） |

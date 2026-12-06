# 奢侈图片识别模式（Luxury Multimodal Recognition Mode）科研调研、算法实验、UX 交互与架构前置重构计划

> **状态**：纯设计方案已收敛定稿，待 owner 批准进入下周施工（2026-12-06）。**零产品代码与业务测试改动**。
> **关联设计方案 Issue**：`#2177`（`PR #2185` 初始入库基线为 Rounds 1–10 红队独立盲审 **94.5 / 100**；本修订版经 Rounds 11–14 定向硬证据精修升级，最新红队独立核定分数与逐轮明细见 `#2177` 评论区）。
> **代码基线**：`origin/main` @ `2aa970b13`（在 `df853c824` 基础上已合入 `#2178`、`#2182`、`#2183`、`#2184`、`#2185`、`#2188`、`#2189`、`#2191`：含 `lib/store.js` fail-closed 恢复点保护、`verify.yml` fast-route 护栏及 `atomic-json` 损坏文件 fail-closed 标准）。

---

## 1. 背景、定位与不可妥协的红线

高校与专业学习课件（PDF / PPTX / DOCX / Markdown / LaTeX / 本地图片笔记）包含大量高信息密度流程图、架构图、状态机、函数/数据曲线、位域表与公式截图。StudyHub 现有的「先转文字再读」管线在**资料构建（复习全书 / 总纲 / 蓝图 / 伴读）**与**题目生成（one-pass / staged / coverage / 案例题 / 补题）**阶段会丢失视觉空间结构与有向拓扑关系；而近期落地的 `#2080` 通道仅限 `.pptx` 且跳过 `ownChars >= 200` 混排页、仅在出题首轮串行运行，无法承接复杂图表精读。

本计划遵循 **「市场与开源调研 → 全链路源码测绘 → 双轨解耦架构 → 算法实验与调参体系 → Runtime 前置重构 → UX 全链路与三端交互 → 反石山/安全隐私与极端失效演练 → 下周分阶段 PR 蓝图」** 的科研立项闭环，严守三条工程红线：

1. **默认模式零回退红线**：现有「极速文字（默认）」保持 **0 额外模型调用、0 额外费用、0 延迟回退、0 首屏 JS 增量、0 `page.text` 字节变化**，并通过统一策略层无损兼容既有 `#2080` 纯图 PPTX 兜底通道（`[C31]`）。
2. **反石山与 CI 护栏红线**：严禁向 `lib/generation.js` (1186L)、`lib/batch.js` (880L)、`lib/store.js` (983L)、`lib/converted-document.js` (653L)、`lib/contexts/materials/operations.js` (789L) 及 Web/TUI 巨型视图塞入 `if (mode === 'luxury')` 分支；严格遵守 `tests/lib-top-level.test.mjs`（`MAX_TOP_LEVEL_LIB_FILES === 422`，零新增 `lib/*.js` 顶层文件）、`tests/architecture-boundaries.test.mjs`（`lib/jobs/**` 12 文件 `KERNEL_REACHES` 白名单）及零原生 C++ 图像依赖（拒绝 `sharp` / `@napi-rs/canvas`）。
3. **版本回滚与安全红线（`[C38]`/`[C22]`）**：不抬升 `lib/store.js` `LATEST_VERSION = 5`、不破坏 `RUNTIME_CONTRACT_VERSION = 2` 与 `USAGE_FEATURES` 封闭白名单、不向 `backup` 顶层或 `portableMaterials.attachments` 泄漏新字段（配图嵌套于 `portableMaterials.figureAttachments`），确保开启奢侈模式后回滚到 `v5.6.5` 零崩溃、零坏卡、零 `study-workspace.json` 污染。

---

## 2. 文档导航（按四大虚拟部门拆分）

| 子文档 | 主导部门 | 核心交付内容 |
|---|---|---|
| [01-market-benchmark.md](luxury-image-recognition/01-market-benchmark.md) | 调研部 + 源码测绘 | 8 类商业/开源标杆机制横向对比（含国内 OpenAI 兼容网关单图/多图载荷上限）、StudyHub 全格式视觉丢失点实证矩阵、`#1457`/`#2080` 对齐与三层零原生取图策略 |
| [02-algo-eval-tuning.md](luxury-image-recognition/02-algo-eval-tuning.md) | 算法部 | 零原生两级噪音/流程图门控与 `ImageSignalPort` dHash、Fast-Path 0 矢量旁路、`Exp-A/B/C` 表征消融、Archetype-Typed Visual IR、6 类黄金集与 M1–M6 量化 Rubric（含确定性匈牙利图对齐）、T1–T3 超参网格、Phase 0.5 离线 `evals/vision/vision-eval.mjs` 规格、流程图 CoT / 4 类视觉误区干扰项 / 两级 Visual Self-Check |
| [03-ux-interaction-spec.md](luxury-image-recognition/03-ux-interaction-spec.md) | UX 部 | 心理模型与 Quiet Product 渐进披露、Pre-flight Inspector 线框、非视觉模型 4 态事前引导、长耗时进度/实时解读流/暂停/中途降级/局部失败状态机、做题/阅读/错题本图文联动与暗色模式透明图浅底衬垫、HITL 单图纠错与可逆重跑、Web（宽/窄屏）× Desktop × TUI 三端差异化体验矩阵 |
| [04-architecture-runtime-refactor.md](luxury-image-recognition/04-architecture-runtime-refactor.md) | 架构部 + Runtime 部 + 红队 | `visionMode` 双轨策略抽象、`state.visualIr` 分片集合与单一 `card.figureRefs[]` 契约、Provider/Model 多模态能力矩阵与 Desktop/TUI 传输修复、`unified-job-runtime` R-01~R-06 前置重构接口对照表、单向依赖 DAG、禁止耦合大文件黑名单、跨平台安全 5+5 防线与 7 大极端失效演练 |
| [05-implementation-roadmap.md](luxury-image-recognition/05-implementation-roadmap.md) | 总装蓝图 | 下周可直接施工的 4 阶段 / 10 个独立 PR 切片（Phase 0 前置重构 → Phase 0.5 算法离线调参门禁 → Phase 1~3 功能与三端落地）、精确文件清单、必跑测试与仓级门禁、MVP vs Phase 2+/3+ 剪枝边界与全局急停回滚开关 |

---

## 3. 核心架构与科研定稿决策一览

| 维度 | 最终收敛决策 | 关键依据 |
|---|---|---|
| **模式边界** | `settings.generation.visionMode: 'default' \| 'luxury' \| 'off'`（默认 `'default'`，配合 `visionScope: 'core' \| 'all'`、`visionModel: ''`） | `'default'` 零增量并兼容 `#2080` 纯图 PPTX 兜底；`'off'` 供用户显式退回纯文字保证绝对 0 视觉调用；独立急停开关 `STUDYHUB_DISABLE_LUXURY_VISION=1` 位于 `lib/vision/vision-flag.js`（不绑 `lib/experimental.js` 与 `lib/runtime-config.js`，守住 `lib/*.js === 422`） |
| **取图梯队** | ① 转换器原生裁图（MinerU/Docling/Marker/OOXML，`>40 MiB` 外部 OOXML 走 `fd.read` 尾部 EOCD 单条目流式解压）→ ② Web/Desktop WebView 复用 `ui/document-preview/peek/page-image.js` → ③ Headless Node/TUI 提取 PDF XObject 或探测外部 CLI + 诚实 `unrenderable` 降级 | 保持 `package.json` 零原生 C++ 图像依赖，规避纯 Node 无 Canvas、`lib/office/zip.js:36` 整包内存限制与跨平台打包失败（`[C03]`/`[C44]`） |
| **核心表征** | **`Exp-C` 混合双阶段（Archetype-Typed Visual IR v1 + 复杂/空间图按需二次附原图）**，经 Phase 0.5 离线消融验证 | 5 类原型分型（图论→Mermaid 子集、曲线→`chart_plot`、表格→Markdown、公式→LaTeX、空间原理图→部件关系+强制附原图），较 `Exp-A` 预期省 ≥35% 归一化 Token 且显著压低视觉幻觉 |
| **存储与回滚** | `lib/store.js` `study-collections/v1` 分片集合 `state.visualIr`（主键 `vir_p<0001>_<sha256_16>` 避开 `store.js:215` 48 字符截断碰撞、`snapshot` 排除全量 `visualIr`）+ 已有 `Source` 只读 + `skippedPages` 补建最小 `Source` + 嵌套备份 **`portableMaterials.figureAttachments`** + `lib/atomic-json.js` fail-closed | 彻底废除 `#2080` `-vis<hash>` revision 抖动，消除与 `refuseMovedOutline`/`inputHolds` 冲突，保障 `v5.6.5` `operations.js:686` 完整剥离无泄漏、零崩溃（`[C38]`） |
| **引文与质检** | `card.citations[0]` 恒指真实 `source.text` 逐字片段；唯一视觉字段 `card.figureRefs[]` 含 `irDigest`/`regionBbox`/`highlightPath`；可组合 `lib/vision/visual-card-checks.js` + 复用审题批次的两级 Visual Self-Check | 兼容 `createPlacer`/`quote-match`/`publication.js`/`learnerContextIssues` 及旧版编辑重发布；HITL 修改不坏旧卡且精准提示过期 |
| **Runtime 前置** | 先修 Desktop 三适配器与 `lib/runtime/models.js:28-35`（`prepared` 接 `request` 根除提示词毒化）；网关统一判 `images \|\| contentParts` 并注入 `budgetGuard`/`vision` 车道（守住 `KERNEL_REACHES`）；`job.detail.vision` 经 `attempt-context.js:26-30` `context.present` 发布；新建 `lib/vision/vision-pool.js`（槽位 + 16 MiB 在途字节双控）与 `DSH_HOME` 512 MiB LRU 缓存 | 消除 Desktop/TUI 100% 视觉失效、百图 OOM 与 429 风暴，严守 Desktop DDD 边界（`tests/desktop-architecture-boundaries.test.mjs`） |
| **UX 与三端** | 导入 0 阻塞；`Generate.jsx` 仅含图时展示极简双档 + `<5 ms` 零解码预检；`TaskBody.jsx`/`TaskConsole` 1 Hz 实时流 + `failedItems` 独立重试 + `degradeToText`；错题本 `+8%` 柔化高亮 + `var(--pdf-page)` 暗色浅底 + `refCount` LRU 防裂图；TUI 12 行确定性边表 + 无冲突键位 `[V]`/`[I]`/`[g]`/`[r]`（保 `DocumentReader.tsx:586` `'O'` 大纲键）+ SSH 路径回退 | 严守 Quiet Product（`[C07]`/`[C08]`/`[C27]`/`[C53]`）、`@layer study.features` 级联层护栏与首屏 `DAILY` 闭包 0 字节增量 |

---

## 4. 红队独立量化盲审基线与 98+ 精修追踪（`#2177` Gate Record）

下表记录 `PR #2185`（`origin/main` @ `df853c824`）初始入库基线分；后续 Rounds 11–14 围绕最新 `origin/main`（`2aa970b13`）源码实证、多模态网关硬参数、确定性算法算子、三端无冲突状态机/无障碍/CSS 级联层、分片与回滚防漏契约及 10-PR 行为测试蓝图进行的全部定向精修与最终 98+ 独立盲审核定分，统一以 `#2177` 红队终审评论为准（文档自身不自评打分）。

| 评审维度 | 满分 | `PR #2185` 基线分 | 基线得分率 | 98+ 精修门禁要求 |
|---|---:|---:|---:|---|
| 1. 市场/开源调研实证深度 | 15.0 | **14.0** | 93.3% | ≥ 95%（≥ 14.5） |
| 2. 算法部实验与调参可执行性 | 20.0 | **19.0** | 95.0% | ≥ 95%（≥ 19.0） |
| 3. UX 部全链路与三端交互完备度 | 25.0 | **23.5** | 94.0% | ≥ 95%（≥ 24.0） |
| 4. 反石山架构与 Runtime 前置重构严谨度 | 25.0 | **24.0** | 96.0% | ≥ 95%（≥ 24.0） |
| 5. 下周可施工蓝图与极端风险护栏 | 15.0 | **14.0** | 93.3% | ≥ 95%（≥ 14.5） |
| **合计** | **100.0** | **94.5** | **94.5%** | **总分 ≥ 98.0 且 5 项全 ≥ 95%、0 Blocker** |

> 全部 6 份文档（主索引 + `01~05`）的跨模块 Schema（`VisualIrPageV1`/`VisualIrFigureV1`/`CardFigureRefV1`/`NormalizedBbox`/`VisionArchetype`）、TUI 键位、CSS Token/级联层、分片键与 `portableMaterials.figureAttachments` 备份回滚协议及根级 `tests/*.test.mjs` 测试落点已完成全局对齐。

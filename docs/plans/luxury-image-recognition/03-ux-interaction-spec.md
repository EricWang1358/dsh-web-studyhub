# 03 · UX 部：全链路复杂交互、Quiet Product 美学与三端差异化体验规范

> 返回主索引：[2026-12-06-feat-luxury-image-recognition-plan.md](../2026-12-06-feat-luxury-image-recognition-plan.md)
> 对应 `#2177` Rounds 7, 8 收敛结论 + Round 12 硬证据精修（`DAILY` 首屏 0 增量闭包、二维状态机与并发失效、Ref-Counted LRU、ARIA/键盘流/高对比度与 TUI 零冲突键位表）

---

## 1. Quiet Product 美学基线与前端防石山落点

- **严格遵守仓库 UX 教训（`docs/agent-lessons/taxonomy.md`）**：
  - `[C07]/[C08]`：默认模式 **0 额外必点步骤**；高级调参藏进闭合折叠区；主界面 **0 红色费用警报框**。
  - `[C09]/[C12]`：沿用 `ui/presets/cost-words.js` 大白话与相对花费倍率（`×1` / `约 ×1.8`），不向学生抛 `token / tile / VLM / IR` 术语；说明一律键盘/触控可达（`HelpTip` / `tabIndex={0}`，禁 `title=` 悬停独占）。
  - `[C27]/[C54]`：首屏同步判定 `selectionHasVisuals` 零 CLS 跳动，所有重型视觉 UI 走 `deferredView` 懒分包（默认模式首屏 JS **0 字节增量**，受 `tests/workspace-closure-pages.test.mjs` 守护 `[C44]`）。
  - `[C40]/[C45]`：0 图资料彻底隐藏读图选项；所有按钮严格受运行时能力契约门控（绝不硬编码无效按钮）。
  - `[C51]/[C52]/[C53]`：HITL 修改永久可一键恢复 AI 初版；原页原图永远 1 步可达；宽屏做题/错题对照采用并排停靠 `SourceColumn`（绝不遮盖当前题目）。
- **模块化落点（黑名单巨型视图仅留 1 行组合钩子）**：
  - Web / Desktop 新增目录：`ui/vision/{VisionModeRow.jsx, VisionPreflightSheet.jsx, VisionProgressBoard.jsx, FigureLightbox.jsx, FigureOverlay.jsx, WrongBookVisualEvidence.jsx, FigureIrEditor.jsx, use-figure-asset-url.js, vision-preflight-copy.js, vision.css}`；统一扩展单一文案源 `ui/vision-copy.js`、`ui/i18n.js`（中/英双语全对齐 `[C03]`）与 `ui/tasks/{vision-log.js, task-control.js}`。
  - TUI 新增：`packages/studyhub-tui/src/render/figure-block.ts`、`packages/studyhub-tui/src/views/vision/{FigureInspectorModal.tsx, VisionPreflightModal.tsx}`（确保 `GenerateView.tsx` 严守 `p4-file-line-limit-guardrail.test.mjs` `<= 1271L` 棘轮）。

### 1.1 首屏静态闭包 0 字节增量与样式隔离契约（G3.1）
`tests/workspace-closure-pages.test.mjs:15-35` 与 `tests/perf-client-closure-clean.test.mjs:37-50` 硬性锁定首屏日用路径闭包（`CEILING_BYTES = 3_050_000`、`MAX_SHIPPED_BYTES = 3_450_000`、`MAX_WAVES = 6`，含 `DAILY = ['ui/StudyMap.jsx', 'ui/Sources.jsx', 'ui/Generate.jsx', 'ui/Draft.jsx', 'ui/Review.jsx', 'ui/WrongBook.jsx', 'ui/Settings.jsx']` 及共用的 `ui/Markdown.jsx` / `ui/StudyImage.jsx`）：
1. **禁止静态引入重组件**：`DAILY` 页面与 `Markdown.jsx` **严禁**静态 `import` `VisionPreflightSheet`、`VisionProgressBoard`、`FigureLightbox`、`FigureOverlay`、`WrongBookVisualEvidence`、`FigureIrEditor` 或 `ui/vision/vision.css`。
2. **动态 `import()` 懒边界**：`Generate.jsx` 仅同步计算轻布尔值 `selectionHasVisuals` 并按需渲染紧凑触发器 `VisionModeRow`；仅当用户切到「精读图片」或打开灯箱/错题视觉证据时，经 `deferredView` / `lazyBoundary`（`ui/workspace-views.jsx:2-35` 模式）动态 `import('./vision/...')`。
3. **样式 chunk 隔离**：`ui/vision/vision.css` 仅允许在动态加载的 `ui/vision/*.jsx` 内部导入（复用 `ui/AudioReasoning.jsx` + `ui/audio-dashboard.css` 隔离模式，实证见 `tests/perf-client-closure-clean.test.mjs:48-65`），保证默认路径首屏 JS 与 CSS 增量为 **0 字节**。

---

## 2. 心理模型、导入零阻塞与 Pre-flight Inspector（交互难题 #1, #2, #8）

### 2.1 两档直觉心理模型
- **极速文字（默认）**：`只读文字内容，最快最省；纯文字讲义、笔记直接用它。`（当所选含纯图无字 PPTX 页时，副文案诚实补充：`仅对无文字图片幻灯片自动兜底，其余纯文字极速处理` `[C06]`/`[C31]`）。
- **精读图片（奢侈模式）**：`深度读懂流程图、架构图、公式与图表，出题与复习资料自动带图；耗时与花费高于默认模式。`
- **导入零阻塞（`ui/ImportHub.jsx`）**：导入保持 100% 本地秒级完成；含图资料仅在 `itemDetail()`（`L290-317`）安静附加 `含 48 张图（可在出题或构建资料时开启「精读图片」）`，绝不弹出阻断确认框。
- **高级参数渐进披露**：DPI 档位、单课件预算上限、专用读图模型（`visionModel`）统一收进 `ui/GenerationSettings.jsx:167` 闭合 `Disclosure`（紧邻 `lightModel` 选择器 `L189-191`），主流程零暴露。

### 2.2 导入前/启动前可视化预检（Pre-flight Inspector，`<5 ms` 零解码）
仅当所选资料 `selectionHasVisuals === true`（首屏从 `snapshot.sources`/`documents` 同步算出，零 CLS）时展示紧凑 `FormRow`（`SegmentedControl` 启 `wrap` 适配双语窄屏）；用户点选「精读图片」后才展开预检卡（MVP 不在预检期全量渲染 48 张缩略网格，规避主线程卡顿与 Canvas OOM `[C13]`/`[C49]`）：

```text
┌─ 02 / 学习方式 ──────────────────────────────────────────────────────────┐
│ 读图方式   [ 极速文字（默认） | ● 精读图片 ]                              │
│                                                                          │
│ ┌─ 精读预检 · 检测到 48 张图（本地预检，未调用模型；其中 6 张已缓存复用）┐ │
│ │  ● 仅精读核心图 · 19 张（推荐）  预计 +1–2 分钟 · 约 ×1.8 花费        │ │
│ │    已筛出疑似流程图、架构图、数据图与公式图；跳过 29 张装饰/Logo      │ │
│ │  ○ 全量精读 · 48 张              预计 +3–5 分钟 · 约 ×3.4 花费        │ │
│ │    包含所有插图与配图（不含重复页眉与纯色底图）                       │ │
│ │  ○ 退回极速文字（不读图）        基准 ×1（显式传 visionMode: 'off'）  │ │
│ │                                                                        │ │
│ │  [▾ 按页查看与调整清单 (核心 19 / 已跳过 29)]    ⓘ 估算说明(Tab 可达) │ │
│ └────────────────────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────────┘
```

- **按页精细微调（`[C55]`）**：展开后显示零解码元数据清单（`第 P 页 · 疑似流程图 · 1280×720`），支持勾选晋升/降级；**仅当用户主动点击某一行时按需懒预览该单图**。
- **零核心图边界态（`[C45]`）**：若 `totalImages > 0` 但 `coreCandidates === 0`（如全是校徽 Logo），默认自动回选「退回极速文字」并安静说明。
- **跨链路复用提示**：`HelpTip` 明确说明「同一份资料精读一次后自动缓存，后续构建复习全书、总纲、出题与页内问答（`PageAsk`）直接复用，不重复计费」。

---

## 3. 非视觉模型事前引导与长耗时透明进度状态机（交互难题 #3, #6）

### 3.1 非视觉模型 4 态事前引导（`supported | unsupported | unknown | none`）
启动前通过统一能力探针校验，绝不让学生白等 30 秒再报错（`[C11]`/`[C40]`）：
- **`unsupported`**：
  - Web（DSH，`hasChatHost === true`）：`当前出题模型「{name}」不支持看图。可直接 [切用可用视觉模型]（仅读图阶段生效），或 [改用极速文字继续]。`
  - Desktop（`DESKTOP_CAPABILITIES.chat === false`）：`当前本机模型「{name}」不支持看图。请 [前往模型设置配置读图模型]，或 [改用极速文字继续]。`（**绝不提及「主会话」**）。
  - TUI：内联警告 + `[v] 选择视觉模型  [t] 退回极速文字  [s] 打开模型设置`。
- **`unknown`（自定义 OpenAI 兼容端点/代理部署 ID）**：中性提示 `无法提前确认当前自定义接口是否支持看图；若不支持，首张图失败后将自动提示并安全回退极速文字，不会白跑整份课件。`

### 3.2 长耗时任务二维状态迁移表、并发锁与版本失效契约（G3.2）
- **`TaskConsole.jsx` 视觉区块与控制行真实归属**：`SECTIONS` 注册表位于 `ui/tasks/TaskBody.jsx:71-80,97`（新增 `'vision'` 分区）；`ui/tasks/TaskConsole.jsx:167-202` 负责顶部契约动作按钮（`actions.pause`、`actions.cancel`）与 `visionBannerCopy`（`L200-201`）；`ui/tasks/ControlRow.jsx:84-105` 承接即时降级控制。
- **二维状态迁移矩阵（`State × Event → NextState + Guard + SideEffect`）**：

| 当前状态 | 触发事件 | 前置守卫（Guard） | 下一状态 | 确定性副作用与恢复动作 |
|---|---|---|---|---|
| `idle` | `selectMode('luxury')` | `selectionHasVisuals === true` | `preflighting` | 同步执行 `<5 ms` 零解码元数据扫描，禁用 `[启动]` 防抢跑 |
| `preflighting` | `probeComplete` | `totalImages === 0` | `hidden_default_text` | 隐藏精读面板，回退默认模式 |
| `preflighting` | `probeComplete` | `visionCapability === 'unsupported'` | `blocked_no_vision` | 展示三端引导（Desktop `chat:false` 禁提主会话）；禁止提交 |
| `preflighting` | `probeComplete` | `totalImages >= 1 && cap !== 'unsupported'` | `preflight_ready` | 冻结 `preflightSnapshot = { docRevs, selectedIds, coreOverrides }`，解锁 `[启动]` |
| `preflight_ready` | `sourceRevisionChanged` / `selectionChanged` | `doc.currentRevision !== snapshot.baseRev \|\| idsChanged` | `preflighting` | **作废旧快照**：按 `assetSha256` 迁移未变更文档的手工勾选，清空已升版文档的过期覆盖并重算估算 |
| `preflight_ready` | `submitJob` | `!isPreflighting` | `running:extracting` | 提交即快照冻结 `{ visionMode, visionScope, visionModel, baseRevs }`（`[C39]`），运行中改设置不污染本任务 |
| `running:extracting` | `originalStatus !== 'ok'` | `version.external` 丢失/移动/篡改 | `original_unavailable` | 保留既有只读 `state.visualIr`；缺失页渲染 `[重新定位/补全原文件]` 与 `[仅用文字摘要继续]`（`[C06]`） |
| `running:vision_parsing` | `pauseClick` | `headerActions(task).pause === true`（`[C40]`） | `paused` | 停派新图，排空在途槽位并保留已完成 `1..k` 缓存 |
| `running:vision_parsing` | `degradeToTextClick` | `done === 0` vs `done > 0` | `degrading_to_text` → `completed_degraded` | `done===0` 传 `visionMode:'off'`；`done>0` 传 `job.control(id,'set',{degradeToText:true})`，按钮保持忙碌态直到排空，落盘 `1..k` IR + `k+1..N` 转文字立即进入学习 |
| `running:vision_parsing` | `bgPageWrite` 遇并发 `materials.figure.patch` | `incoming.pageVersion` vs `stored.updatedAt` | `running:vision_parsing` | 乐观并发合并：**后台仅写 `vlmBaseline`，若 `assetSha256` 未变严禁覆写既有 `userOverride`（`[C51]`）** |
| `running:vision_parsing` | 前台 `source.remove` | 命中当前 `documentId` | `cancelled` | 先 `AbortController.abort()` 终止该文档在途视觉请求，再执行 `state.visualIr` 与孤儿资产级联 GC（`[C26]`） |
| `completed_partial` / `document_view` | `figureRerunClick` | 单飞键 `(documentId, rev, figureId)` | `rerunning_single` | 同键并发点击复用同一在途 Promise（防连点双扣费 `[C42]`）；若存在 `userOverride` 先弹 `InlineConfirm`（`[C18]`） |

- **动态诚实降级文案（`[C06]`/`[C33]`）**：
  - `done === 0`：`退回极速文字立即开始`（置 `visionMode: 'off'`）；
  - `done > 0`：`保留已读 ${done} 张图，其余按文字继续`（触发 `job.control(id, 'set', { degradeToText: true })`，按钮在途排空期间保持忙碌态）。
- **`TaskBody.jsx`（`SECTIONS['vision']`）+ `TaskConsole.jsx` 实时缩略图与解读流线框**：
```text
┌─ 任务详情：分布式系统第4章.pptx · 精读图片与出题 ────────────────────────────────┐
│ [全屏]  [⏸ 暂停*]  [保留已读 12 张图，其余按文字继续]  [停在这里]               │
│ 阶段：② 正在精读核心图 (12 / 19) · 预计剩余 ~45 秒 · 后台继续可切去复习          │
│ ▓▓▓▓▓▓▓▓▓▓▓▓▓░░░░░░░  63%   [已精读 12 | 处理中 2 | 等待 4 | 暂回退文字 1]       │
│ ⚠ 1 张图暂时超时（第 14 页），已先保留原页文字继续；完成后可随时单图重试。[查看]  │
│ 左侧：进度与失败抽屉 (19)            │ 右侧：实时解读流 · 第 11 页 (aria-live=off)│
│ ● P3  Raft 领导者选举状态机    ✓     │ ┌──────┐  **Raft 领导者选举状态机**      │
│ ◉ P11 日志复制心跳流程图     解读中  │ │[缩略]│  状态图 · 4 节点 6 条边          │
│ ⚠ P14 脑裂网络分区示意图     已回退  │ │  图  │  摘要：Follower 超时转 Candidate  │
│   └─ 超时(429) · [单图重试]          │ └──────┘  见高 Term 立即退回 Follower。    │
│   (永久损坏项显示原因 + [查看原页])  │  [查看已还原 Mermaid 预览]                │
└──────────────────────────────────────┴───────────────────────────────────────────┘
```
- **局部失败与通知克制**：`job.detail.vision.failedItems[]` 独立于 12 条滚动 `recentItems`，确保失败项永不滚出重试视野；区分瞬态失败（`[单图重试]`）与永久失败（损坏图/不可渲染矢量 → `[查看原页]` `[C43]`）；整任务仅发 **1 条**汇总完成通知（`[C56]`），实时流置 `aria-live="off"` 仅在阶段切换/完成时礼貌播报（`[C23]`）。

---

## 4. 阅读 / 做题 / 错题本图文深度联动与 HITL 纠错（交互难题 #4, #5）

### 4.1 统一资产加载（Ref-Counted LRU）与暗色模式真实 CSS Token 契约（`[C03]`/`[C23]`/`[C57]`）
- 统一逻辑引用 `studyhub://figure/<sha256>`，由 `ui/vision/use-figure-asset-url.js` 跨端解析（Desktop 经 `fetch('/api/vision-asset/:kind/:sha256', { headers: { 'X-Study-Token': token } })`；DSH Web 经 `materials.figure.read` RPC；离线导出按需内联 `<= 256 KiB` 压缩图或 `StudyDiagram` SVG）：
  - **Ref-Counted 64 项安全 LRU 契约（防缩放/重绘期间 `revokeObjectURL` 裂图）**：
    ```ts
    export interface FigureAssetResult { url: string | null; status: 'idle' | 'loading' | 'ready' | 'error'; errorCode?: string; }
    /** 挂载组件调用 acquire 使 refCount++；卸载或换 sha256 时调用 release 使 refCount--。 */
    export function acquireFigureAssetUrl(assetSha256: string, opts: { kind: 'cache' | 'figure'; hostType: 'desktop' | 'dsh' }): Promise<string>;
    export function releaseFigureAssetUrl(assetSha256: string): void;
    export function useFigureAssetUrl(assetSha256: string | null, opts: { kind: 'cache' | 'figure'; hostType: 'desktop' | 'dsh' }): FigureAssetResult;
    // 淘汰不变量：MAX_LRU = 64；仅允许淘汰并 URL.revokeObjectURL() refCount === 0 的条目；
    // 若在途挂载图片超过 64 张（全部 refCount > 0），允许暂缓驱逐直到某条目 refCount 降为 0。
    ```
- **暗色主题透明图与高对比度 CSS 规范（严格对齐 `ui/tokens.css:50,55,153,224` 与 `tests/ui-guardrails.test.mjs:31-66`）**：
  - 严禁使用不存在的虚构 token；统一使用 `ui/tokens.css` 已有真实变量 **`var(--pdf-page)`**（`L55` `#fff` 全主题图纸底色）、**`var(--paper)`**（`L50/L153`）、**`var(--paper-ink)`**（`L51`）、**`var(--warn)`**（`L45/L149`）、**`var(--warn-mark)`**（`L224`）及 **`var(--touch-target)`**（`L98` `44px`）；
  - 缩略图容器与 `FigureLightbox` 默认铺设 `[data-paper="light"]`（`var(--pdf-page)` + `[深/浅画布切换]`），防止黑线透明 PNG 在暗色主题隐身（`[C03]`）；
  - **无障碍与护栏兼容 CSS（`ui/vision/vision.css`，经 `ui/shared.js:13` `useInjectCss(visionCss, 'study-vision')` 按需单实例 `useInsertionEffect` 注入；严守 `tests/css-layers.test.mjs:11-30` 级联层与作用域护栏）**：
    ```css
    @layer study.reset, study.tokens, study.components, study.features, study.overrides;

    @layer study.features {
      :is(.study-app, .study-seat) {
        .vision-figure-canvas[data-paper="light"] { background: var(--pdf-page); color: var(--paper-ink); }
        .vision-figure-canvas[data-paper="surface"] { background: var(--bg-surface); color: var(--text); }
        .vision-overlay-box { border: 2px dashed var(--warn); background: color-mix(in srgb, var(--warn-mark) 40%, transparent); }
        .vision-lightbox-touch-btn { min-width: var(--touch-target); min-height: var(--touch-target); }
        @media (forced-colors: active) {
          .vision-overlay-box { border: 2px dashed Highlight !important; background: transparent !important; forced-color-adjust: none; }
          .vision-figure-canvas { border: 1px solid CanvasText !important; }
        }
        @media (prefers-reduced-motion: reduce) {
          .vision-figure-canvas, .vision-overlay-box, .vision-progress-row { transition: none !important; animation: none !important; }
        }
      }
    }
    ```
    （`!important` 仅位于 `tests/ui-guardrails.test.mjs:31` 明确豁免的 `forced-colors` 与 `prefers-reduced-motion` 块内；同步响应 `[data-motion="reduced"|"off"]`，对齐 `ui/seal-press/palette.js:98`。）

### 4.2 做题、错题本视觉证据回指与 `PageAsk` 缓存复用
- **做题页（`ui/Markdown.jsx` + `FigureLightbox.jsx`）**：内联固定宽高比缩略图（桌面 `<=200px`、窄屏 `<=160px` 防 CLS `[C27]`）+ `[放大查看]`（扩展 `ui/StudyImage.jsx` slot：支持缩放拖拽平移、方向键平移、窄屏 44×44px 按钮、`Esc` 归还焦点）+ `[看原页上下文]`（宽屏停靠 `SourceColumn` 并排显示 `[C53]`，窄屏弹 `PagePeek` 关闭后精确回原题目滚动位）。
- **错题本视觉证据回指（`ui/vision/WrongBookVisualEvidence.jsx`，接于 `WrongBook.jsx:629` 上方）**：
  - 以 `figureRef.highlightPath`（如 `Candidate --[收到高 Term 心跳]--> Follower`）作为主证据；
  - 仅当 `regionBbox` 通过 `0<=x,y,w,h<=1 && 0.01<=w*h<=0.80` 校验时叠加**柔化 `+8%` 虚线琥珀高亮框**（`bboxConfidence < 0.75` 时默认关闭高亮开关，绝不误导 `[C06]`/`[C40]`）；
  - 提供 `[放大看标注区]`（1.5× 居中灯箱）与 `[直达原课件第 P 页]`（直复 `WrongBook.jsx:1340` `openCardSource({ source, quote, peekPage })`）。
- **页内问答 `PageAsk.jsx` 零成本复用（红队终审补充）**：当用户在阅读器对某页发起 `materials.selection.ask`（`scope: 'page'`）时，若该页已有缓存的 `state.visualIr`，后端自动附带该页 `effectiveIr` 作为上下文（0 额外读图费用），让学生在「问这一页」时直接围绕流程图/公式追问。

### 4.3 Human-in-the-Loop（HITL）识别纠错与单图重跑（`ui/vision/FigureIrEditor.jsx`）
- 入口位于 `DocumentViewer.jsx` 图卡与 `Sources.jsx` 图抽屉，支持编辑 `summary1L`、`assertions[]` 与 `mermaid` 源码（编辑态实时调用 `lib/vision/mermaid-check.js` 校验语法 `[C29]`）。
- **不可破坏基线（`[C51]`）**：人工编辑只写 `userOverride`，`vlmBaseline` 永久不可变；修改后随时显示 `[↺ 恢复 AI 初版]` + 撤销 toast。
- **单图重跑（`materials.figure.rerun`）**：支持附加 `<= 200` 字纠错提示（`userHint`）或临时切单图模型；若已有人工编辑则先弹 `InlineConfirm`（`[C18]`），重跑单飞去重防连点双扣费（`[C42]`）。
- **旧题诚实过期提示（`[C06]`）**：修正某图后，既有已发布题卡绝不静默改写；凡 `figureRef.irDigest !== effectiveIr.digest` 的旧题安静显示 `依据图已更新` 徽标与可选一键重生成入口。

### 4.4 逐组件键盘流与 ARIA 无障碍契约（G3.3）
| 组件 | ARIA Role 与 Live Region 契约 | 键盘焦点流与操作步长 | 确认与错误反馈护栏 |
|---|---|---|---|
| `VisionPreflightSheet` | 外层 `role="region" aria-labelledby`；估算说明使用 `HelpTip`（`tabIndex={0}`，禁 `title=` 悬停独占 `[C09]`） | `SegmentedControl` 支持 `←/→`；展开按页清单后 `↑/↓` 移动、`Space` 切换勾选、`Enter` 懒预览单图 | 零核心图回落提示用 `InlineMessage tone="info" role="status"` |
| `VisionProgressBoard` | 阶段切换与汇总横幅 `role="status" aria-live="polite"`；右侧 1 Hz 实时解读流显式置 **`aria-live="off"`**（防读屏刷屏 `[C23]`） | 失败抽屉 `[单图重试]`/`[查看原页]` 保持固定 DOM 序，不随 `recentItems[12]` 滚动失去焦点 | 中途降级按钮在途排空使用 `<Button busy={draining}>`（自动输出 `aria-busy="true"` 并防 `busyLabelSwap`/`bareBusyDisabled` 护栏报错） |
| `FigureLightbox`（slot 扩展 `ui/StudyImage.jsx:31,47-91`） | `Dialog size="media"`（`role="dialog" aria-modal="true"`）；工具栏 `role="toolbar" aria-label={ui('缩放')}` | `+`/`=` 放大 `+0.25`（上限 `3.0`）、`-` 缩小 `-0.25`（下限 `1.0`）、`0` 重置 `1.0` 并归零平移；`zoom > 1` 时方向键平移 `48px`（`Shift+方向键` `144px`）；`Esc` 关闭并执行 `openerRef.current?.focus({ preventScroll: true })` 归还焦点；窄屏触控按钮 `>= 44×44px` | 资产加载失败展示带 `role="img" aria-label` 的诚实降级卡与 `<Button lock={loading}>[重试加载]</Button>` |
| `FigureIrEditor` | 抽屉/面板 `aria-label`；Mermaid 语法报错 `role="alert"` | 编辑框内 `Tab` 不劫持原生缩进或提供 `[退出编辑聚焦]`；保存/重跑按钮快捷键不拦截文本输入；经 `useStudy()` 取 `call`（守 `serviceHandoff` 护栏） | 有 `userOverride` 时重跑/恢复触发 `InlineConfirm`（严禁 `window.confirm`，受 `tests/ui-guardrails.test.mjs:58` 强制拦截） |

---

## 5. Web（宽/窄屏）× Desktop × TUI 三端差异化体验矩阵（交互难题 #7）

| 旅程环节 | Web 宽屏（`>=1200px`） | Web 窄屏/移动（`<768px`） | Desktop（Tauri，`chat: false`） | TUI（`packages/studyhub-tui`） |
|---|---|---|---|---|
| **模式与预检** | `Generate.jsx` `SegmentedControl` + 懒加载 `VisionPreflightSheet` + 元信息勾选清单 | 纵向单选卡 + `wrap` 切换；点击单行按需懒预览 | 同 Web；无视觉模型引导直达本机 `ModelPane`（绝不提主会话） | `StudyGenTab.tsx` / `GenerateView.tsx` **`[V]`** 打开 `VisionPreflightModal.tsx`（`←/→` 切档、`Enter` 确认；`GenerateView.tsx` 保持 `<= 1271L`） |
| **长耗时进度** | `TaskConsole` + `TaskBody.jsx:71-80` 双栏（左进度+独立失败抽屉 / 右 1 Hz 实时缩略解读流） | 单栏 Tab（`进度 \| 实时解读`）+ 吸顶紧凑操作条 | 同 Web + 系统窗口完成角标 | `TasksView.tsx:355,375,393` 分栏 ASCII 进度 + 1 行摘要；快捷键 `[p]` 暂停（现有） / **`[g]`** 降级文字 / **`[r]`** 重试失败 / **`[I]`** 失败项详情；OSC 9 单条汇总通知 |
| **做题/错题联动** | 内联缩略图（`var(--pdf-page)` 浅底衬垫）+ `FigureLightbox` + 并排停靠 `SourceColumn`（`Alt+\``） | 内联缩略图（`<=160px`）+ 全屏触控灯箱（`44px` 按钮）+ 底部 `PagePeek` | 同 Web + 可选 `[用系统看图打开]`（白名单哈希端口） | 确定性结构化图卡盒（原型徽标 + 1 行摘要 + `<=12` 行 `[A] --条件--> [B]` 边表，适配 `--ascii`/`NO_COLOR`）+ 零冲突键位（`Review`: **`[V]`** 图解抽屉 / **`[I]`** 系统看图；`WrongBook`: **`[I]`** 图解与原图抽屉，避让 `V` 变式练习与 `o` 跳出处） |
| **HITL 纠错** | 阅读器/资料页内联 `FigureIrEditor`（实时 SVG + 单图重跑 + 恢复 AI 初版） | 堆叠抽屉 Tab（摘要/断言/Mermaid） | 同 Web | `DocumentReader.tsx:501,586` 绑 **`[V]`** 开 `FigureInspectorModal.tsx` / **`[I]`** 开系统看图（避让 `[O]` 大纲）；`SourcesView.tsx:1233,1237` 绑 **`[I]`**（避让 `V` 覆盖与 `O` 原文件）；模态内 `[e]` 编辑 / `[r]` 单图重跑 / `[u]` 恢复初版 / `[o]` 打开原图 |
| **SSH 无头回退** | — | — | — | 当 `packages/studyhub-tui/src/host/tui-host.ts:233` `externalOpener` 返回 `null`（SSH/无 `$DISPLAY`/`$WAYLAND_DISPLAY`）时，`[I]` / `[o]` 绝不静默失败，展示 OSC 8 可点击链接（若 `supportsOsc8()`）+ 自动复制本地缓存路径提示 |
| **离线导出（`[C57]`）** | `ui/book/{BookExport.jsx, book-html.js, cheat-sheet-html.js}` 与 `lib/companion-template/render-html.js` 内嵌 `StudyDiagram` SVG 或 `<=256 KiB` 压缩图 | 响应式 `max-width: 100%` | 同 Web | 纯文本/Markdown 导出 `[图·第P页: 摘要]` + Mermaid 代码块 |

### 5.1 TUI 全视图零冲突键位实证表（G3.1）
| TUI 视图文件（真实行号） | 既有高危占用键（禁止覆写） | 本方案新增绑定的无冲突键 |
|---|---|---|
| `packages/studyhub-tui/src/views/sources/DocumentReader.tsx:501,586` | `O`（`setSubMode('outline')`）、`G`/`B`/`H`/`Q`/`p`/`t`/`a`/`m`/`M` | **`V`**（`FigureInspectorModal`）、**`I`**（`externalOpener` 系统看图） |
| `packages/studyhub-tui/src/views/sources/SourcesView.tsx:1233,1237,1245` | `V`（`coverage`）、`O`（`original`）、`g`（`generate`） | **`I`**（`FigureInspectorModal`） |
| `packages/studyhub-tui/src/views/review/review-key-handler.ts:105,192` | `F`（复述）、`o`（跳出处）、`h`/`t`/`T`/`S`/`R`/`D`/`Q`/`A`/`W`/`E`/`u`/`s` | **`V`**（`FigureInspectorModal`）、**`I`**（`externalOpener` 系统看图） |
| `packages/studyhub-tui/src/views/wrongbook/WrongBookView.tsx:934,982` | `V`（`handleVariantPractice`）、`o`（跳出处）、`P`/`X`/`p`/`e`/`t`/`x`/`Q` | **`I`**（`FigureInspectorModal`） |
| `packages/studyhub-tui/src/views/tasks/TasksView.tsx:355,363,375,393` | `p`（暂停）、`P`、`R`（恢复）、`o`（输出模态）、`v`（输出/追踪切换） | **`g`**（降级转文字）、**`r`**（重试失败图）、**`I`**（失败项详情） |
| `packages/studyhub-tui/src/views/generate/GenerateView.tsx:633-723` | `a`/`i`/`W`/`P`/`S`/`c`/`k`/`n`/`p`/`f`/`/` | **`V`**（`VisionPreflightModal`） |

---

## 6. 双语对齐、CSS 护栏与 UX 验收测试断言清单（G3.3 `HE-5`）
1. **中/英双语词库与零硬编码校验（实证 `tests/english-ui.test.mjs:12-60` & `tests/locale-keys-used.test.mjs:20-24`）**：
   - 所有新增面向用户文案（含 `VisionPreflightSheet`、`VisionProgressBoard`、`FigureLightbox`、`FigureIrEditor` 与 `vision-copy.js`）必须使用静态字面量 `ui('...')` / `uiFormat('...', [...])`，并在 `ui/locales/en*.json` 补齐对应英文译文；
   - **禁止动态拼接 key**（`locale-keys-used.test.mjs` 对源码做静态语料扫描，未命中 `ui/` 或 `lib/` 字面量的英文 key 会直接报错，除非确实必须运行时拼接并登记于 `BUILT_AT_RUN_TIME`）；
   - 英文模式下所有可见控件与 `handOffText` 输出严禁残留汉字（`/[\u3400-\u9fff]/`）。
2. **可执行验收命令与必测行为断言**：
   - `node scripts/test.mjs tests/ui-guardrails.test.mjs`：验证零未定义 CSS `var(--x)`（已根除 `--paper-surface`）、零裸 `#hex`/`px` 字号/圆角、`!important` 仅限于 `forced-colors` 与 `prefers-reduced-motion`、零 `window.confirm`；
   - `node scripts/test.mjs tests/workspace-closure-pages.test.mjs tests/perf-client-closure-clean.test.mjs`：验证 `DAILY` 首屏静态闭包（`CEILING_BYTES <= 3_050_000`、`MAX_SHIPPED_BYTES <= 3_450_000`、`MAX_WAVES <= 6`）不含任何 `ui/vision/*` 或 `ui/vision/vision.css`；
   - `node scripts/test.mjs tests/english-ui.test.mjs tests/locale-keys-used.test.mjs`：验证中/英全键双向匹配且英文态 0 汉字；
   - `node --test packages/studyhub-tui/tests/p4-file-line-limit-guardrail.test.mjs`：验证 `GenerateView.tsx` 等现有大文件行数不突破棘轮基线；
   - `npm run qa:honest-states && npm run qa:journey`：在 375px 与 1280px 双视口、中/英双语、暗色+透明 PNG 与 `forced-colors` 仿真下实测：① Pre-flight 文档升版失效应重置快照；② `useFigureAssetUrl` 在 64 项淘汰时保留 `refCount > 0` 在挂载图片不被 `revokeObjectURL`；③ `FigureLightbox` `Esc` 归还焦点至触发按钮、方向键平移与 `44×44px` 触控按钮可达。

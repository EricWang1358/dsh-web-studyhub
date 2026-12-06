# 03 · UX 部：全链路复杂交互、Quiet Product 美学与三端差异化体验规范

> 返回主索引：[2026-12-06-feat-luxury-image-recognition-plan.md](../2026-12-06-feat-luxury-image-recognition-plan.md)
> 对应 `#2177` Rounds 7, 8 收敛结论 + 红队终审补充（`PageAsk` 视觉 IR 复用、暗色模式透明图浅底衬垫与 `forced-colors` 支持）

---

## 1. Quiet Product 美学基线与前端防石山落点

- **严格遵守仓库 UX 教训（`docs/agent-lessons/taxonomy.md`）**：
  - `[C07]/[C08]`：默认模式 **0 额外必点步骤**；高级调参藏进闭合折叠区；主界面 **0 红色费用警报框**。
  - `[C09]/[C12]`：沿用 `ui/presets/cost-words.js` 大白话与相对花费倍率（`×1` / `约 ×1.8`），不向学生抛 `token / tile / VLM / IR` 术语；说明一律键盘/触控可达（`HelpTip` / `tabIndex={0}`，禁 `title=` 悬停独占）。
  - `[C27]/[C54]`：首屏同步判定 `selectionHasVisuals` 零 CLS 跳动，所有重型视觉 UI 走 `deferredView` 懒分包（默认模式首屏 JS **0 字节增量**，受 `tests/workspace-closure-pages.test.mjs` 守护 `[C44]`）。
  - `[C40]/[C45]`：0 图资料彻底隐藏读图选项；所有按钮严格受运行时能力契约门控（绝不硬编码无效按钮）。
  - `[C51]/[C52]/[C53]`：HITL 修改永久可一键恢复 AI 初版；原页原图永远 1 步可达；宽屏做题/错题对照采用并排停靠 `SourceColumn`（绝不遮盖当前题目）。
- **模块化落点（黑名单巨型视图仅留 1 行组合钩子）**：
  - Web / Desktop 新增目录：`ui/vision/{VisionModeRow.jsx, VisionPreflightSheet.jsx, VisionProgressBoard.jsx, FigureLightbox.jsx, FigureOverlay.jsx, WrongBookVisualEvidence.jsx, FigureIrEditor.jsx, use-figure-asset-url.js, vision-preflight-copy.js}`；统一扩展单一文案源 `ui/vision-copy.js`、`ui/i18n.js`（中/英双语全对齐 `[C03]`）与 `ui/tasks/{vision-log.js, task-control.js}`。
  - TUI 新增：`packages/studyhub-tui/src/render/figure-block.ts`、`packages/studyhub-tui/src/views/vision/FigureInspectorModal.tsx`。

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

### 3.2 长耗时任务状态机与控制契约
```text
[idle] --(选精读图片)--> [preflighting (<5ms)]
  |--(0 图)--------------> [hidden_default_text]
  |--(model=unsupported)-> [blocked_no_vision] --(选视觉模型)--> [preflight_ready]
  |--(图 >= 1)-----------> [preflight_ready] --(启动并快照冻结配置 [C39])--> [running:extracting]
                                                                                   |
[running:extracting] --> [running:filtering] --> [running:vision_parsing (k/N)] ->+-> [running:downstream] -> [completed_full]
                                                   |  ^          |                 |
                                    (pause*)-------+  |          +--(局部失败>0)-->+-> [completed_partial]
                                      v               |          |                     ("3/40 张图已暂回退文字，可随时单图重试")
                                   [paused] -(resume)-+          +--(用户降级)------> [degrading_to_text] -> [completed_degraded]
                                      |                                                 (落盘 1..k IR + k+1..N 转文字立即开始学习)
                                   (cancel)-----------------------------------------> [cancelled] (已读 1..k 留缓存续跑 [C35])
  * pause 按钮严格受 headerActions(task).pause 契约门控，不支持安全暂停的作业类型不渲染该按钮 [C40]
```

- **动态诚实降级文案（`[C06]`/`[C33]`）**：
  - `done === 0`：`退回极速文字立即开始`（置 `visionMode: 'off'`）；
  - `done > 0`：`保留已读 ${done} 张图，其余按文字继续`（触发 `job.control(id, 'set', { degradeToText: true })`，按钮在途排空期间保持忙碌态）。
- **`TaskConsole.jsx`（`SECTIONS['vision']`）实时缩略图与解读流线框**：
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

### 4.1 统一资产加载与暗色模式可读性（`[C03]`/`[C23]`/`[C57]`）
- 统一逻辑引用 `studyhub://figure/<sha256>`，由 `ui/vision/use-figure-asset-url.js` 跨端解析：
  - Desktop：`fetch('/api/vision-asset/:kind/:sha256', { headers: { 'X-Study-Token': token } }) -> Blob -> URL.createObjectURL`（64 项 LRU `revokeObjectURL`，令牌零入 URL）；
  - DSH Web：`materials.figure.read` RPC → `Blob` → 同套 64 项 LRU `URL.createObjectURL`；
  - 离线 `.html` 导出：导出期按需内联 `<= 256 KiB` 压缩图或 `StudyDiagram` SVG。
- **暗色主题透明图与高对比度硬要求（红队终审补充）**：
  - 所有缩略图容器与 `FigureLightbox` 画布在暗色主题下默认铺设浅色纸张衬底（`var(--paper-surface)`，并提供 `[深/浅画布切换]`），防止黑线透明 PNG 架构图/公式截图在深色背景下彻底隐身（`[C03]`）；
  - `FigureOverlay` 标注框必须兼容 `@media (forced-colors: active)`（Windows 高对比度模式使用 `Highlight` 系统色与高对比虚线，不依赖纯透明度色块 `[C23]`）。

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

---

## 5. Web（宽/窄屏）× Desktop × TUI 三端差异化体验矩阵（交互难题 #7）

| 旅程环节 | Web 宽屏（`>=1200px`） | Web 窄屏/移动（`<768px`） | Desktop（Tauri，`chat: false`） | TUI（`packages/studyhub-tui`） |
|---|---|---|---|---|
| **模式与预检** | `Generate.jsx` `SegmentedControl` + 内联 `VisionPreflightSheet` + 元信息勾选清单 | 纵向单选卡 + `wrap` 切换；点击单行按需懒预览 | 同 Web；无视觉模型引导直达本机 `ModelPane`（绝不提主会话） | `StudyGenTab.tsx` / `GenerateView.tsx` `←/→` 切换 + 精简预检弹窗（`Enter` 确认） |
| **长耗时进度** | `TaskConsole` 双栏（左进度+独立失败抽屉 / 右 1 Hz 实时缩略解读流） | 单栏 Tab（`进度 \| 实时解读`）+ 吸顶紧凑操作条 | 同 Web + 系统窗口完成角标 | `TasksView.tsx` 分栏 ASCII 进度 + 1 行摘要；快捷键 `p` 暂停 / `g` 降级文字 / `r` 重试失败；OSC 9 单条汇总通知 |
| **做题/错题联动** | 内联缩略图（浅底衬垫）+ `FigureLightbox` + 并排停靠 `SourceColumn`（`Alt+\``/`O`） | 内联缩略图（`<=160px`）+ 全屏触控灯箱（44px 按钮）+ 底部 `PagePeek` | 同 Web + 可选 `[用系统看图打开]`（白名单哈希端口） | 确定性结构化图卡盒（原型徽标 + 1 行摘要 + `<=12` 行 `[A] --条件--> [B]` 边表，适配 `--ascii`/`NO_COLOR`）+ 零冲突快捷键 **`[V]`** 图解/纠错抽屉、**`[O]`** 系统看图 |
| **HITL 纠错** | 阅读器/资料页内联 `FigureIrEditor`（实时 SVG + 单图重跑 + 恢复 AI 初版） | 堆叠抽屉 Tab（摘要/断言/Mermaid） | 同 Web | `FigureInspectorModal.tsx`（`[e]` 编辑 / `[r]` 单图重跑 / `[u]` 恢复初版 / `[o]` 打开原图）；`DocumentReader.tsx` 同步支持 `V`/`O` |
| **SSH 无头回退** | — | — | — | 当 `tui-host.ts:234` `externalOpener === null`（SSH/无 `$DISPLAY`）时，`[O]` 绝不静默失败，展示 OSC 8 可点击链接（若 `supportsOsc8()`）+ 自动复制本地缓存路径提示 |
| **离线导出（`[C57]`）** | 复习全书/伴读内嵌 `StudyDiagram` SVG 或 `<=256 KiB` 压缩图 | 响应式 `max-width: 100%` | 同 Web | 纯文本/Markdown 导出 `[图·第P页: 摘要]` + Mermaid 代码块 |

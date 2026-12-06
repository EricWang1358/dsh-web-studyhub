# 02 · 算法部：视觉路由门控、表征消融、黄金评测与防幻觉出题体系

> 返回主索引：[2026-12-06-feat-luxury-image-recognition-plan.md](../2026-12-06-feat-luxury-image-recognition-plan.md)
> 对应 `#2177` Rounds 3, 4, 5 收敛结论 + Round 11 硬证据精修（确定性数学算子、JPEG EXIF 跳读、5 原型 TS Schema、CJK 图对齐与回退决策树）

---

## 1. 零原生依赖两级视觉门控与去重算法（`lib/vision/filter-stage1.js`）

严格遵循 `.agents/skills/decide-from-data/SKILL.md`（`[C50]`/`[C46]`/`[C21]`）与零原生 C++ / 零 Node 重型解码依赖红线（拒绝 `sharp`、`@napi-rs/canvas`、`jpeg-js`、`upng-js`，避免 48 MB RGBA 分配与主线程 150–400 ms 卡顿 `[C13]`/`[C44]`）。

### 1.1 Fast-Path 0：零视觉 Token 原生矢量旁路（严防残缺图谱 `[C46]`/`[C50]`）
- **仅在满足严格完备闭环条件时 0-Token 直出 Visual IR**：
  1. LaTeX `\begin{tikzpicture}...\end{tikzpicture}` 且不含 `\includegraphics`；
  2. OOXML `<c:chart>` 完整数值序列 XML；
  3. PPTX 矢量流程图同时满足：`p:cxnSp >= 1 && unconnectedArrowOrLineShapes === 0 && embeddedRasters === 0 && allTextBoxesBound === true`。
- **非闭环复合图**：当存在未胶合独立箭头（`p:sp prst="rightArrow"`）或叠层位图时，绝不跳过 VLM，而是把提取到的 XML 节点文本与连接关系作为**结构脚手架提示（Structural Scaffold Hint）**随 Dual-View 图像送入深度 VLM。

### 1.2 Stage 1A：全端通用纯 JS 有界跳读头部解析（`<0.05 ms/图`，0 RAM 峰值）
1. **有界分段跳读二进制头（规避 JPEG `APP1/EXIF` 截断与零长度标记陷阱 `[C46]`）**：
   - 首片读取 `4 KiB`：解析 PNG `IHDR`（偏移 `16`）、GIF `LSD`（偏移 `6`）、WebP `VP8`/`VP8L`/`VP8X`（偏移 `12`）与快速路径 JPEG `SOF0`/`SOF1`/`SOF2`（`0xFFC0`/`0xFFC1`/`0xFFC2`）；
   - **JPEG 大 EXIF/ICC 严格段步进状态机**：
     - 校验前 2 字节为 `SOI`（`0xFFD8`）后从 `pos = 2` 起扫描；
     - 跳过连续 `0xFF` 填充字节；
     - **零长度无 `segLen` 标记**（`0xFFD8` SOI、`0xFFD0–0xFFD7` RSTn、`0xFF01` TEM）：直接 `pos += 2`，**严禁**对其后读取 `readUInt16BE(pos + 2)`；
     - **终止标记**（`0xFFDA` SOS 熵编码流起始、`0xFFD9` EOI、或带长段 `segLen < 2`）：立即停止扫描；
     - **命中 `0xFFC0 | 0xFFC1 | 0xFFC2`**（`SOF0/1/2`）：读取 `height = readUInt16BE(pos + 5)`, `width = readUInt16BE(pos + 7)`；
     - **其他带长段**（如 `0xFFE1` `APP1/EXIF`、`0xFFE2` `APP2/ICC`、`0xFFED` `APP13`）：按 `segLen = readUInt16BE(pos + 2)` 步进 `pos += 2 + segLen`，经有界增量切片读取推进至上限 **`MAX_HEADER_SCAN_BYTES = 64 * 1024`（`64 KiB`）**；
   - **Fail-Open 不变量**：若超过 `64 KiB`、遇到 `SOS`/`EOI` 仍未见 `SOF` 或头部损坏导致 `width === null || height === null`，**严禁**判为 `decorative:too-small` 或 `decorative:thin-strip`；仅执行 SHA-256 重复资产去重并按 `keep: true` 放行至 `core-candidate` / Stage 2。
2. **精确内容去重 + 重复模板过滤**：SHA-256 去重 + 复用 `loneBackgrounds()`（`lib/contexts/materials/unread-visuals.js:11-15`）；凡相同哈希出现在 `>= max(3, ceil(0.15 * totalPages))` 页标记 `decorative:repeat-asset`。
3. **页边 Logo 规则**：归一化 `bbox [x, y, w, h]` 在页眉/页脚带（`y < 0.12` 或 `y > 0.88` 且 `area < 0.06`）跨 `>= 3` 页位置偏差 `<= ±0.02` 重复出现 → `decorative:margin-logo`。
4. **几何守卫与 `[C21]` 公式条带豁免**：
   - 极小图标（`width !== null && height !== null` 且 `min(w, h) < 96px` 或 `w * h < 16_384 px²`）判装饰，**除非**携带图注（`^(?:Fig|图|Eq|式|Table|表)`）或 MinerU `type === 'equation'`；
   - 极端细长分割线（`width !== null && height !== null` 且 `aspectRatio > 8.0` 或 `< 0.125`）判装饰，**但显式豁免单行数学公式条带**（高度 `28..160px`、或 `type === 'equation'`、或带图注）。

### 1.3 Stage 1B：宿主注入 `ImageSignalPort` 感知去重（64-bit dHash）与确定性评分 `S_info`
- **宿主实现**：
  - **Web / Desktop WebView**：原生硬件 `createImageBitmap(blob, { resizeWidth: 32, resizeHeight: 32 })`（0 依赖、`<1 ms`）计算 `9×8` 灰度 64-bit dHash 与 `32×32` 确定性信号；
  - **Headless Node / TUI（无 `ImageSignalPort`）**：`H_norm = null, E_norm = null`，**不强算 `S_info`**；若 `B_caption === 1 || V_composite >= 0.5` 直接晋级 `core-candidate`，否则入 Stage 2 `vision-triage`（`single-512px-low`）。
- **渐进式动画页（Progressive-Build Slides）保真去重（`[C50]`）**：相邻页满足汉明距离 `d_H(asset_k, asset_{k+1}) <= tau_dhash`（默认 `6`，T1 网格 `{4, 6, 8, 10}`）时，**保留 `E_norm`（边缘密度）最高/最完整的最终帧**，前序过渡帧标 `supersededBy`，杜绝丢失后半段分支。
- **信息密度复合打分 `S_info ∈ [0, 1]` 确定性数学定义**：
  `S_info = 0.25·H_norm + 0.30·E_norm + 0.20·B_caption + 0.15·A_norm + 0.10·V_composite`
  1. **`H_norm`（32×32 亮度香农熵）**：BT.601 亮度 `Y_i = 0.299R + 0.587G + 0.114B` 均匀量化为 `K = 64` 桶 `b = min(63, floor(Y_i / 4))`（`N = 1024` 像素），`H = -Σ_{b=0}^{63} p_b log2(p_b)`（定义 `0·log2(0) := 0`），`H_norm = clamp(H / log2(64), 0, 1)`（`H_max = 6.0`）。
  2. **`E_norm`（3×3 Sobel 边缘密度）**：对归一化灰度 `[0, 1]` 的内部 `30×30 = 900` 像素计算 `G(x,y) = sqrt(Gx² + Gy²)`，定义强边缘密度 `E_raw = (1 / 900) · Σ_{x=1..30, y=1..30} 1[G(x,y) > 0.25]`，饱和归一化 `E_norm = clamp(E_raw / 0.35, 0, 1)`。
  3. **`B_caption ∈ {0, 1}`**：图注匹配 `/^(?:Fig(?:ure)?|Chart|Diagram|Table|Eq(?:uation)?|图|表|式)\b/i` 或前后 `±1` 段落命中 `(?:如图|见图|下图|上图|Fig\.?\s*\d+|Diagram\s*\d+)` 取 `1`，否则 `0`。
  4. **`A_norm`（页面面积比 `r = bbox.w · bbox.h` 分段函数与缺失 `bbox` 缺省值）**：
     - **`bbox == null`**（直接导入 PDF XObject / Markdown 独立图缺页面坐标）：**`A_norm = 0.50`**（中性先验）；
     - `r < 0.02` → `0`；`0.02 <= r < 0.05` → `((r - 0.02) / 0.03) * 0.5`；`0.05 <= r <= 0.85` → `1.0`；`r > 0.85`（全页底图惩罚）→ `max(0.20, 1.0 - ((r - 0.85) / 0.15) * 0.80)`。
  5. **`V_composite ∈ {0, 0.5, 1.0}`**：含 `p:cxnSp` 连接线/`smartart`/`chart`/`omittedVisuals.length >= 2` 取 `1.0`；仅 `hasImages && sparseText` 取 `0.5`；否则 `0.0`。
  - **门控判定**：`S_info < sInfoLow`（初值 `0.22`）且 `B_caption === 0` → `decorative`（0 VLM 成本）；`S_info >= sInfoHigh`（初值 `0.55`）或 `(B_caption === 1 && E_norm >= 0.15)` → `core-candidate`；灰区 `[sInfoLow, sInfoHigh)` → Stage 2 `vision-triage`（`confidence < 0.65` 或 JSON 失败一律 `keep: true` `[C46]`）。

---

## 2. 核心表征消融矩阵（`Exp-A` vs `Exp-B` vs `Exp-C`）与原型分型 IR

### 2.1 三臂消融对比
| 维度 | `Exp-A`：原图直喂生题 | `Exp-B`：仅结构化视觉 IR | `Exp-C`（**推荐主路线，Phase 0.5 实测验证**）：混合双阶段 |
|---|---|---|---|
| **机制** | `inventory`/`book`/`one-pass`/`review` 每次调用均附原图 | 深度 VLM 一次沉淀 **Archetype-Typed Visual IR v1**；下游全纯文本 | 一次沉淀 **Archetype-Typed Visual IR v1**；仅对高风险复杂图在写题与 Visual Self-Check 时二次附带原图裁切 + IR |
| **归一化 Token 成本** | **3×–5×** 视觉 Token，且破坏前缀缓存（`gateway-model.js:47` 跳过 `stageRequest`） | **1×** 视觉成本，下游前缀缓存 100% 复用 | **~1.25×–1.4×** 视觉成本（仅 ~20–30% 复杂图二次附原图：`spatial_schematic`、`chart_plot`、或 `flowchart/state` 满足 `nodes > 8 \|\| branches >= 3 \|\| conf < 0.85`） |
| **幻觉与拓扑保真** | 箭头反转与条件分支混淆高 | 空间原理图/密集数据图易把 Stage 1 错读固话为“原文真理” | **最低幻觉**：拓扑优先 IR 约束逻辑路径，原图裁切支撑像素级独立自检 |
| **引文/跨端/HITL** | 撞 `quote-not-found`，TUI/离线导出不可读 | 原生过审，支持 TUI/HITL | 原生过审 + Web 灯箱高亮 / TUI 边表 / HITL 可逆纠错 |

### 2.2 Archetype-Typed Visual IR（5 类原型可执行 TypeScript 契约，拒绝强转 Mermaid `[C21]`）
- **图素与原型联合契约（`lib/vision/schema.js`）**：
  1. **`flowchart | sequence | state`**：受 `lib/vision/mermaid-check.js`（与 `ui/study-diagram-render.js:8-11` 同源：`MAX_NODES=40, MAX_EDGES=80, MAX_PARTICIPANTS=12, MAX_STEPS=36`）校验；
  2. **`chart_plot`** / **`table_bit_layout`** / **`formula`** / **`spatial_schematic`**（`spatial_schematic` 强制 `Exp-C` 二次附原图裁切 `[C52]`）。

```ts
export type VisionArchetype = 'flowchart' | 'sequence' | 'state' | 'chart_plot' | 'table_bit_layout' | 'formula' | 'spatial_schematic';

/** 归一化页面坐标 [0..1]；须满足 0 <= x,y,w,h <= 1 && x + w <= 1.001 && y + h <= 1.001 */
export interface NormalizedBbox { x: number; y: number; w: number; h: number; }

export interface AssertionItem {
  id: string; // e.g. "A1"
  statement: string;
  regionBbox?: NormalizedBbox;
  bboxConfidence?: number; // [0, 1]；< 0.75 时 UI 默认不叠加琥珀高亮框
  highlightPath?: string;  // e.g. "Candidate --[收到高 Term 心跳]--> Follower"
}

export type ArchetypePayload =
  | {
      archetype: 'flowchart' | 'sequence' | 'state';
      mermaid: string; // 受 mermaid-check.js 校验
      graph: {
        nodes: Array<{ id: string; label: string; kind?: 'start' | 'end' | 'decision' | 'state' | 'actor' }>;
        edges: Array<{ from: string; to: string; guard?: string; directed: boolean }>;
      };
    }
  | {
      archetype: 'chart_plot';
      axes: { xLabel: string; xUnit?: string; yLabel: string; yUnit?: string; scale?: 'linear' | 'log' };
      series: Array<{ name: string; points: Array<{ x: string | number; y: number }> }>;
      extrema: Array<{ series: string; kind: 'min' | 'max' | 'inflection'; x: string | number; y: number }>;
      trends: string[];
      readouts: Array<{ label: string; value: string }>;
    }
  | {
      archetype: 'table_bit_layout';
      markdownTable: string;
      bitWidth?: number; // 报文/寄存器总位宽，非位域表省略
      invariants: string[];
    }
  | {
      archetype: 'formula';
      latex: string; // 与 lib/assessment-quality.js formulaIssues 对齐
      variables: Array<{ symbol: string; meaning: string; unit?: string }>;
      derivationSteps?: string[];
    }
  | {
      archetype: 'spatial_schematic';
      components: Array<{ id: string; label: string; bbox?: NormalizedBbox }>;
      spatialRelations: Array<{ subject: string; relation: string; object: string }>;
      callouts: Array<{ marker: string; targetId: string; description: string }>;
    };

export interface VisualIrBaselineV1 {
  confidence: number;      // [0, 1]
  summary1L: string;       // <= 160 字符学生可读摘要（保留图上原印刷标识符 [C03]）
  assertions: AssertionItem[];
  payload: ArchetypePayload;
  digest: string;          // sha256(canonicalJson(vlmBaseline))
}

export interface VisualIrFigureV1 {
  figureId: string;        // e.g. "fig-p11-1"
  assetSha256: string;     // 64-hex，指向 studyhub://figure/<sha256>
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
  page: number;
  caption?: string;
  bbox?: NormalizedBbox | null;
  bboxConfidence?: number | null;
  extractionPath: 'converter-crop' | 'zip-media' | 'webview-raster' | 'pdf-xobject' | 'fast-path-0';
  sInfo?: number | null;   // Headless 无 ImageSignalPort 时为 null
  viewMode: 'crop' | 'dual-view' | 'full-page' | 'fast-path-0';
  status: 'ok' | 'degraded' | 'failed';
  errorCode?: string;      // 见 04 VisionErrorCode 枚举（支撑单页内部分图失败）
  vlmBaseline: VisualIrBaselineV1; // 永久不可变 [C51]
  userOverride?: Partial<Pick<VisualIrBaselineV1, 'summary1L' | 'assertions' | 'payload'>> & {
    editedAt: string;
    overrideDigest: string;
  };
}

export interface VisualIrPageV1 {
  id: string;              // 短前缀页级唯一分片键（与 store.js 48 字符 safeName 兼容，格式见 04 §1.2）
  schemaVersion: 1;
  documentId: string;
  baseRevision: string;
  page: number;
  status: 'ok' | 'partial' | 'unrenderable' | 'failed';
  errorCode?: string;      // 见 04 VisionErrorCode 枚举
  figures: VisualIrFigureV1[];
  updatedAt: string;
}
```

---

## 3. Golden Eval Set、量化 Rubric 与超参数调参矩阵

### 3.1 6 类黄金评测集规范（共 18 份课件 / ~360 页 / ~240 张标注图）
- **公开 CI 安全子集**（`tests/fixtures/vision-eval/public/`，6 份合成/CC0 迷你课件，30 页 ~30 图，无需 `--yes`）；
- **私密真实黄金集**（仓库外本地路径，12 份真实高校/技术课件，~330 页 ~210 图，强制 `--yes` 隐私门禁，对齐 `scripts/eval-jev.mjs:66-67`）。

| 类别 | 领域与视觉特征 | 核心压力测试 | 配额（图） |
|---|---|---|---|
| **C1：流程图与状态机** | OS 调度、TCP FSM、CPU 流水线冒险、编译器阶段（位图 + PPTX `p:cxnSp` 原生矢量 + 渐进动画） | 箭头方向保真、条件守卫、渐进动画 dHash 留最终帧 | 45（**100% 人工黄金核验**） |
| **C2：系统架构与时序图** | Raft/Paxos 共识、微服务调用链、带外部标号 `①②③` 复合图 | Crop vs Dual-View、`±N` 段落上下文锚定 | 40 |
| **C3：STEM 公式与推导** | 信号处理、微积分、线代、化学 `\ce{...}`；宽窄公式条带 + `ownChars >= 200` 混排页 | `[C21]` 公式条带豁免、LaTeX 合法性、`ΔCoverage` vs `#2080` | 40 |
| **C4：数据图、曲线与位域表** | ROC/PR 曲线、Loss 曲线、分组柱状图、TCP/IP 报文位域图 | 数值读数/极值保真、`chart_plot`/`table_bit_layout` | 40（**100% 人工黄金核验**） |
| **C5：高噪音模板课件** | 50–120 页含重复校徽/页脚 Logo/装饰底图模板（夹杂 15–20 张核心图） | 两级门控 `Recall_core >= 0.96`、`Precision >= 0.85`、省 `>= 45%` Token | 45（15 核心 + 30 噪音） |
| **C6：空间原理图、扫描件与异常边界** | 电路/解剖/力学图、MinerU/Marker 扫描件、中英双语 + 5 张损坏/0 字节/`>2 MiB` 异常图 | `spatial_schematic` 强制附原图、损坏图容错、双语锚定 | 30 |

### 3.2 M1–M6 量化评分 Rubric 与 Phase 0.5 放行门禁
| 指标 | 精确定义与确定性计算协议 | Phase 0.5 放行门禁 | 未达标定向调优动作 |
|---|---|---|---|
| **M1：门控质量** | `Recall_core`、`Precision_core`、`F2`、初筛置信度 `ECE`（复用 `lib/jev-eval.js:30` 公式）、C5 `TokenSavings%` | `Recall_core >= 0.96`，`Precision >= 0.85`，`ECE <= 0.10`，C5 省 `>= 45%` | 下调 `sInfoLow`（`0.22 → 0.15`）或关闭 `2×2` 拼图改守 `single-512px-low` |
| **M2：拓扑与公式保真** | **确定性 CJK+ASCII 混合节点对齐**：<br>1. 归一化：`norm(s) = s.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}\s]+/gu, ' ').trim()`；<br>2. 混合分词：`tokens(s)` = 所有 ASCII/数字串 `[a-z0-9_]+` **并集** 每个连续 CJK 子串 `[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+` 的重叠 **2-gram**（单字保留 1-gram，如 `"收到高Term心跳"` → `{"收到","到高","term","心跳"}`，消除无空格中文 1 字之差 Jaccard 归零）；<br>3. 阈值剪枝与补零匈牙利匹配：构造 `W[i][j] = (|P_i|=0 && |G_j|=0) ? 1 : Jaccard(tokens(P_i), tokens(G_j))`；先做**硬阈值清零** `W'[i][j] = W[i][j] >= 0.80 ? W[i][j] : 0`（防低质 `0.79` 配对挤占真配对），补 `0` 至方阵 `N = max(|V_pred|, |V_gold|)` 后求最大权二分匹配，仅保留 `W'[i][j] >= 0.80` 映射 `φ`；<br>4. 指标与空图边界：有向边 `(u,v)` 仅当 `(φ(u), φ(v))` 同向存在计 TP（反向 `B→A` 计 1 FP + 1 FN）；`BranchCond_Acc` 对已匹配有向边且 `gold.guard` 非空者判 `Jaccard(tokens(pred.guard), tokens(gold.guard)) >= 0.70`；边界：若 `|V_gold|=0 && |V_pred|=0` 则 `Node_F1 = 1.0`（同理 `|E_gold|=0 && |E_pred|=0` 时 `DirectedEdge_F1 = 1.0`），单侧为空非零则 `F1 = 0.0` | `Node_F1 >= 0.92`，`DirectedEdge_F1 >= 0.85`，`BranchCond_Acc >= 0.85`，`Mermaid_Renderable >= 0.98` | 将 IR Prompt 拆为先输出 JSON `nodes[] -> edges[]` 再程序/模型合成 Mermaid；或默认 `flowchart` 启用 Dual-View |
| **M3：视觉幻觉率（`VHR`）** | C1（45 图）+ C4（40 图）实行 **100% 确定性对照人工黄金边表/数值评分**；C2/C3/C5/C6 采用跨家族盲审 VLM + 20% 分层人工复核（`Cohen's κ >= 0.75`） | **`VHR <= 0.05`**（经 Visual Self-Check 后） | 放宽 `Exp-C` Tier-2 自检触发条件（如 `nodes > 6 \|\| conf < 0.90`） |
| **M4：图文一致性** | `DanglingRefRate`、`UnanswerableWithoutImageRate`（纯文本盲测不可答率）、`ImageMismatchRate` | `DanglingRef = 0.00`，`Unanswerable <= 0.02`，`Mismatch <= 0.03` | 收紧 `visual-card-checks.js` 阻断规则与出题 Prompt |
| **M5：视觉覆盖增量与价值分** | `ΔCoverage`（`visualOnly: true` 黄金事实覆盖增量）+ `one-pass` 6 维盲评（1–5 分） | 较纯文本 `>= +60%`、较 `#2080`（`ownChars>=200`）`>= +35%`；无硬伤 `>= 0.85`；纯文题 `\|ΔValue\| <= 0.1` | 调高视觉知识点在 `sectionWeights` 中的权重系数 |
| **M6：归一化成本与 P95 延迟** | **`NormTok/100p = (uncachedIn + 0.1×cacheRead + 4×(visibleOut + reasoningTokens)) / pages × 100`**（纯 Token 计量，显式纳入隐藏思考 Token，不硬编码美元）；P50/P95 墙钟耗时（`c=4` + 注入 429 曲线） | `Exp-C` 较 `Exp-A` 省 **`>= 35%`** 归一化 Token 且 M2 不降、M3 更低；单图 P95 `<= 12s`；100 页 C5 P95 `<= 180s` | 锁定 Stage 1 IR `reasoningEffort: 'low'` 并收紧 `Exp-C` 二次附原图阈值 |

### 3.3 分阶段超参数调参协议（~32 次实验，规避 6,912 次笛卡尔爆炸）
- **Stage T1（过滤与去重标定，~10 次，0 次深度 VLM）**：`tau_dhash ∈ {4, 6, 8, 10}`；`(sInfoLow, sInfoHigh) ∈ {(0.15,0.50), (0.22,0.55), (0.30,0.65)}`；初筛打包 ∈ `{single-512px-low, 2×2-contact-sheet}`（直接淘汰 `2×3`，`2×2` 仅在 `Recall_core >= 0.96` 且初筛省 `>= 30%` Token 时采纳）。
- **Stage T2（表征 × 分辨率 × 视角 × 上下文，~14 次）**：`arm ∈ {Exp-A, Exp-B, Exp-C}`；长边 `res ∈ {768, 1024, 1536, native}`；`view ∈ {full-page, crop-only, dual-view(crop@res+page@512)}`；上下文 `±N ∈ {0, 1, 2, 4}` 段 + 章节面包屑。
- **Stage T3（百图预算 × 分层模型路由 × 思考档位，~8 次，终选 `repeats = 3` + 簇级 95% Bootstrap CI）**：`global-top-K (20/40/60)` vs **`chapter-stratified-top-K`**；路由 `R1(全旗舰)` vs `R2(低价初筛+旗舰深解)` vs `R3(初筛+中档公式表+旗舰流程图/空间)`；Stage 1 `reasoningEffort ∈ {low, medium}`。
  - **Cluster Bootstrap 统计协议**：严禁按单图 iid 抽样（同文档同页图强相关）。以 **`documentId`（18 份课件簇）** 或 **`(documentId, page)` 页簇**为重抽样单元，使用固定种子 PRNG **`mulberry32(seed = 20261206)`** 执行 `B = 1000` 次有放回簇抽样，取 `[q_0.025, q_0.975]` 作为 `M1–M6` 95% 置信区间；仅当 `Exp-C` 下界优于基线门禁或与 `Exp-A` 置信区间无劣效差（`ΔM2_lower >= -0.02 && ΔM3_upper <= 0`）时判胜出。
- **`Exp-C` 未达标确定性回退决策树（Phase 0.5 闸门失效处理）**：
  1. 若 `M6 NormTok_C / NormTok_A > 0.65`（未省够 `35%`）：先收紧 Stage 1 `reasoningEffort = 'low'` 并把 `Exp-C` 二次附原图阈值收严为 `spatial_schematic || nodes > 10 || conf < 0.80`；
  2. 若 `M2 DirectedEdge_F1 < 0.85` 或 `M3 VHR > 0.05`：开启 `flowchart/state` 默认 `dual-view` 并拆为 `JSON nodes/edges -> 确定性合成 Mermaid`；
  3. 若复测后 `Exp-C` 仍在 `M3` 或 `M6` 劣于 `Exp-B` 且 `M2/M5` 增益 `< +0.03`：确定性回退为主路线 **`Exp-B`（非空间原型全纯文本 IR 下游）**，仅对 `spatial_schematic` 保留强制二次附原图裁切（`[C52]`）。
- **单源锁定产物（`lib/vision/tuned-defaults.js`）**：Phase 0.5 胜出超参写入唯一配置模块，Phase 1–2 直接消费，严禁魔法数字散落（`[C24]`）：

```ts
/** @typedef {{
 *   arm: 'exp-b' | 'exp-c',
 *   resolutionEdge: 768 | 1024 | 1536,
 *   viewMode: 'dual-view' | 'crop-only' | 'full-page',
 *   contextParagraphs: 0 | 1 | 2 | 4,
 *   tauDhash: number,
 *   sInfoLow: number,
 *   sInfoHigh: number,
 *   triageBatchMode: 'single-512px-low' | '2x2-contact-sheet',
 *   triageMinConfidence: number,
 *   routingPolicy: 'r1' | 'r2' | 'r3',
 *   stage1ReasoningEffort: 'low' | 'medium',
 *   topKPolicy: 'chapter-stratified' | 'global',
 *   defaultTopK: number,
 *   expCSecondaryThresholds: { maxNodesWithoutCrop: number, minBranchesForCrop: number, minConfidenceWithoutCrop: number },
 *   maxCropsPerPortion: 2,
 *   maxHeaderScanBytes: 65536,
 * }} TunedVisionDefaults */
export const TUNED_VISION_DEFAULTS = Object.freeze({
  arm: 'exp-c', resolutionEdge: 1024, viewMode: 'dual-view', contextParagraphs: 2,
  tauDhash: 6, sInfoLow: 0.22, sInfoHigh: 0.55, triageBatchMode: 'single-512px-low',
  triageMinConfidence: 0.65, routingPolicy: 'r2', stage1ReasoningEffort: 'low',
  topKPolicy: 'chapter-stratified', defaultTopK: 40,
  expCSecondaryThresholds: Object.freeze({ maxNodesWithoutCrop: 8, minBranchesForCrop: 3, minConfidenceWithoutCrop: 0.85 }),
  maxCropsPerPortion: 2, maxHeaderScanBytes: 65536,
});
```

### 3.4 Phase 0.5 离线 `eval` Runner 规格（纯设计，不进发布包 `[C44]`）
- **文件落点**：
  - `scripts/eval-vision.mjs`（CLI 入口，对齐 `scripts/eval-jev.mjs`）；
  - **`evals/vision/vision-eval.mjs`**（位于 `package.json#files` 排除的 `evals/` 目录，零生产包膨胀；含 M1–M6 纯评分器、CJK+ASCII Hungarian 节点对齐、Cluster Bootstrap CI、ECE）；
  - 直接评测真实生产模块：`lib/vision/{filter-stage1.js, token-meter.js, mermaid-check.js, tuned-defaults.js}` 与 `lib/vision/prompts/{triage, extract-ir}.js`（零评测副本漂移 `[C02]`）。
  - **CI 白名单禁早产约束（实证 `tests/lib-graph.test.mjs:21-23,49-56`）**：`lib-graph.test.mjs` 对 `tests/fixtures/ui-lib-allow-list.txt` 执行**双向精确匹配**（若白名单中有任何尚无 `ui/` 文件导入的条目即报错失败）。因此 **Phase 0.5 严禁提前向 `ui-lib-allow-list.txt` 写入 `lib/vision/*`**，该登记仅在 Phase 3 PR 3.1 `ui/vision/*` 实际导入时同步执行 `npm run lib-graph`。
- **Web/Desktop 信号一致性夹具（红队终审补充）**：`scripts/eval-vision.mjs` 在执行 Stage 1B 时，支持 `--signal-provider playwright`（通过仓库已有 `devDependencies` `@playwright/test` 无头 Chromium 调用真实 `createImageBitmap(blob, { resizeWidth: 32, resizeHeight: 32 })` 并缓存结果至 `.eval-cache/image-signals.json`）或 `--signal-provider headless`（验证 TUI 退化路径），确保离线评测与浏览器运行态像素一致。
- **CLI 契约与护栏**：
  `VISION_EVAL_API_KEY=... node scripts/eval-vision.mjs <manifest.json> --arm exp-a|exp-b|exp-c|all --res 1024 --view dual --ctx 2 --dhash 6 --route r2 --effort low --topk-policy stratified:40 --signal-provider playwright --repeats 3 --judge-model <cross-family> --cache-dir .eval-cache --out reports/run.json [--dry-run] [--yes]`
  （未设 Key 或 `--dry-run` 零网络运行；非公开集强制 `--yes`；`.eval-cache/<sha256>` 防重复计费 Stage 1 IR）。

---

## 4. 出题 Prompt、视觉误区干扰项与两级 Visual Self-Check

1. **流程图路径追踪 CoT（`lib/vision/prompts/visual-question.js`）**：
   - 要求作者模型在内部字段 `visualTrace`（`entryNode → steps[{from, guardCondition, to}] → decisiveBranch → terminalOutcome`）显式走通有向路径后再成题；优先考多跳条件分支、异常/超时回退与边界取舍，明令禁止“框 3 写了什么”式死记题；解析强制包含 `highlightPath`（供错题本回指）。
   - `one-pass` 合并控制：**`MAX_CROPS_PER_PORTION = 2`**（`lib/one-pass/portions.js` `packPortions` 遇复杂图超 2 张自动拆分，单页超 2 张按 `(archetypePriority, S_info)` 取 Top-2 附原图、其余走 IR）；多图间插入 `[Figure fig-p11-1 · Page 11]` `contentParts` 标头防跨图串台。
2. **4 类视觉误区干扰项（沿用 `ONE_PASS_LIMITS.optionLengthRatio = 1.25` 等长校验）**：
   - `D1` 箭头反向（把 `A → B` 错读为 `B → A`）；
   - `D2` 忽略条件守卫走默认正常分支；
   - `D3` 跳过中间状态或坐标轴量级/单位误读；
   - `D4` 混淆视觉相邻平行分支/兄弟部件。
3. **两级可组合反幻觉门禁（`lib/vision/visual-card-checks.js` + `prompts/self-check.js`，`[C29]` 分级）**：
   - **Tier 1（0 Token 确定性程序检，覆盖 100% 附图题）**：校验 `figureRef` 存在性（blocker）、`dangling-figure-ref`（`learnerContextIssues` 仅在 `card.figureRefs?.length > 0` 时豁免，悬空引用仍强拦）、`regionBbox` 合法性（`0<=x,y,w,h<=1 && 0.01<=w*h<=0.80`，非法仅剥离为 `suggestion` 不误杀好题）、`mermaid-check.js` 语法合法性、`sameDigitSequence` 数值一致性。
   - **Tier 2（选择性多模态自检，复用现有 `reviewDeck` / `one-pass/review.js`，不增第 3 管线）**：仅对 `Exp-C` 高风险复杂图题卡按图分组（`<= 3` 题/图合并 1 次调用），附原图裁切核验：① 箭头方向保真；② 条件守卫/阈值保真；③ 数值/公式保真（①–③ 任一不通过即送现有修题/丢弃通道，**绝不带幻觉发布**）；④ 图题必要性与匹配度（误配图拦阻，仅冗余记非阻塞 `suggestion`）。

# Luxury Vision IR · Phase 0.5 黄金评测结果报告

> 对应计划：`docs/plans/luxury-image-recognition/02-algo-eval-tuning.md`（§3.1–3.4）与 `05-implementation-roadmap.md`（PR 0.5）  
> 锁定超参模块：`lib/vision/tuned-defaults.js`（`TUNED_VISION_DEFAULTS`）

---

## 1. 执行范围与数据边界声明

| 评测子集 | 数据集规模 | 执行状态 | 说明 |
|---|---|---|---|
| **公开合成 CC0 迷你集**（`tests/fixtures/vision-eval/public/manifest.json`） | 6 份课件（C1–C6）、31 页、23 个视觉资产（13 核心 + 10 噪音/边界，含 >4 KiB EXIF JPEG、>64 KiB 无 SOF JPEG、0 字节文件、`[C21]` 公式条带） | **确定性门控与评分管线实测通过**（Headless 与 Playwright 双信号路径均 `gatesPassed: true`） | 零网络 `--dry-run` 实跑真实生产模块 `filterAssetsStage1`、`checkMermaid`、`computeNormalizedTokensPer100Pages`、`triage`/`extract-ir` 与 `evals/vision/vision-eval.mjs` 完整 M1–M6 评分器 |
| **私密真实黄金集（12 份真实课件 / ~330 页 / ~210 图）** | 仓库外本地路径 | **`PENDING_LIVE_VLM_RUN`** | 已就绪单命令一键执行，等待 owner 提供 `VISION_EVAL_API_KEY`、`VISION_EVAL_ENDPOINT` 与本地私密黄金集路径后补齐 M1–M6 真实 VLM 终检（本报告绝不虚构任何在线 VLM 实测数据） |

---

## 2. 实跑命令与公开集实测输出

### 2.1 实跑命令（Headless 退化路径 & Playwright Chromium `createImageBitmap` 路径）

```bash
# 1) Headless 零浏览器依赖路径
node scripts/eval-vision.mjs tests/fixtures/vision-eval/public/manifest.json \
  --dry-run --signal-provider headless --out /tmp/vision-eval-dry.json

# 2) Playwright 无头 Chromium 真实 32x32 + 9x8 像素信号路径（默认写入 gitignored .local/vision-eval-cache）
node scripts/eval-vision.mjs tests/fixtures/vision-eval/public/manifest.json \
  --dry-run --signal-provider playwright --out /tmp/vision-eval-pw.json
```

### 2.2 公开合成集 M1–M6 实测指标与门禁对比（`arm = exp-c`, `seed = 20261206`, `B = 1000`）

| 指标维度 | 指标项 | Phase 0.5 门禁 | Headless 实测 | Playwright 实测 | 结论 |
|---|---|---|---:|---:|---|
| **M1 门控质量** | `Recall_core` | `>= 0.96` | `1.0000` | `1.0000` | PASS |
| **M1 门控质量** | `Precision_core` | `>= 0.85` | `0.9286` | `0.9286` | PASS |
| **M1 校准误差** | 10-bin `ECE` | `<= 0.10` | `0.0800` | `0.0800` | PASS |
| **M1 噪音省流** | C5 `TokenSavings%` | `>= 45%` | `91.31%` | `91.31%` | PASS |
| **M2 拓扑保真** | `Node_F1`（CJK+ASCII `>= 0.80` Hungarian） | `>= 0.92` | `1.0000` | `1.0000` | PASS |
| **M2 拓扑保真** | `DirectedEdge_F1` | `>= 0.85` | `1.0000` | `1.0000` | PASS |
| **M2 拓扑保真** | `BranchCond_Acc`（`>= 0.70` Jaccard） | `>= 0.85` | `1.0000` | `1.0000` | PASS |
| **M2 语法安全** | `Mermaid_Renderable`（`lib/vision/mermaid-check.js`） | `>= 0.98` | `1.0000` | `1.0000` | PASS |
| **M3 视觉幻觉** | `VHR`（C1 边表 + C4 数值确定性核验） | `<= 0.05` | `0.0000` | `0.0000` | PASS |
| **M4 图文一致** | `DanglingRefRate` | `= 0.00` | `0.0000` | `0.0000` | PASS |
| **M4 图文一致** | `UnanswerableWithoutImageRate` | `<= 0.02` | `0.0000` | `0.0000` | PASS |
| **M4 图文一致** | `ImageMismatchRate` | `<= 0.03` | `0.0000` | `0.0000` | PASS |
| **M5 覆盖增量** | `ΔCoverage` vs 纯文本 | `>= +0.60` | `+0.9286` | `+0.9286` | PASS |
| **M5 覆盖增量** | `ΔCoverage` vs `#2080`（`ownChars >= 200`） | `>= +0.35` | `+0.6429` | `+0.6429` | PASS |
| **M6 成本延迟** | `Exp-C` 较 `Exp-A` 归一化 Token 节省 | `>= 35%` | `44.37%` | `44.37%` | PASS |
| **M6 成本延迟** | `Exp-C NormTok/100p`（含 `4×reasoningTokens`） | — | `157724.25` | `157724.25` | — |
| **M6 成本延迟** | 单图 P95 延迟（夹具回放） | `<= 12000 ms` | `4560 ms` | `4560 ms` | PASS |
| **M6 成本延迟** | 100 页 C5 P95 延迟（按 C5 12 页实测折算） | `<= 180000 ms` | `32500 ms` | `32500 ms` | PASS |

### 2.3 簇级 95% Bootstrap 置信区间（`documentId` 簇重抽样，`mulberry32(20261206)`, `B = 1000`）

- `Recall_core`（6 簇）：point = `1.0000`，mean = `1.0000`，95% CI = `[1.0000, 1.0000]`
- `Precision_core`（6 簇）：point = `0.9286`，mean = `0.9351`，95% CI = `[0.8333, 1.0000]`
- `Node_F1`（3 图簇）：point = `1.0000`，mean = `1.0000`，95% CI = `[1.0000, 1.0000]`
- `DirectedEdge_F1`（3 图簇）：point = `1.0000`，mean = `1.0000`，95% CI = `[1.0000, 1.0000]`
- `VHR`（2 C1/C4 簇）：point = `0.0000`，mean = `0.0000`，95% CI = `[0.0000, 0.0000]`

> 说明：`Precision_core` 的 1 个 FP 来自 C6 0 字节损坏图的 fail-open 保底策略（`keep: true`，`Recall_core = 1.00`）。C5 渐进动画帧在 Headless 下经 Stage 2 `triage-gray` 过滤，在 Playwright 真实 Chromium `createImageBitmap` 下由 Stage 1B dHash 自动标为 `superseded: 1`（`coreCandidates: 2, decorative: 7, superseded: 1`）。

---

## 3. 锁定默认超参（`lib/vision/tuned-defaults.js`）

当前仍以 `02-algo-eval-tuning.md §3.3` 推荐基线锁定，未触发 3 步回退决策树（`fallbackRecommendations: []`）：

- `arm: 'exp-c'`, `resolutionEdge: 1024`, `viewMode: 'dual-view'`, `contextParagraphs: 2`
- `tauDhash: 6`, `sInfoLow: 0.22`, `sInfoHigh: 0.55`, `triageBatchMode: 'single-512px-low'`, `triageMinConfidence: 0.65`
- `routingPolicy: 'r2'`, `stage1ReasoningEffort: 'low'`, `topKPolicy: 'chapter-stratified'`, `defaultTopK: 40`
- `expCSecondaryThresholds: { maxNodesWithoutCrop: 8, minBranchesForCrop: 3, minConfidenceWithoutCrop: 0.85 }`
- `maxCropsPerPortion: 2`, `maxHeaderScanBytes: 65536`

---

## 4. 私密真实黄金集一键补测命令（`PENDING_LIVE_VLM_RUN`）

提供 `VISION_EVAL_API_KEY`、`VISION_EVAL_ENDPOINT` 与本地私密 `manifest.json` 后执行（非公开集强制要求 `--yes`）：

```bash
VISION_EVAL_API_KEY=... VISION_EVAL_ENDPOINT=... \
node scripts/eval-vision.mjs /path/to/private-vision-eval/manifest.json \
  --arm all --res 1024 --view dual --ctx 2 --dhash 6 --route r2 --effort low \
  --topk-policy chapter-stratified:40 --signal-provider playwright \
  --repeats 3 --seed 20261206 --judge-model <cross-family-judge> \
  --cache-dir .local/vision-eval-cache --out /tmp/vision-eval-live.json --yes
```

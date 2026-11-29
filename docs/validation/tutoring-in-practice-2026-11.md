# 带学和刷题的关系（#1645 非代码部分）

2026-11。代码以 `26de366ac` 为准，只读了源码：没有在界面上操作，没有调用任何模型。下面的行号都指这个版本。

结论：「融进刷题」的最小形态已经在刷题页里（内嵌苏格拉底带学）。现有三条路各管一件事，建议都保留，不互相替换。

## 现在的三条路

| 路径 | 管什么 | 怎么进 | 讲解用谁的模型 |
|---|---|---|---|
| 刷题页内嵌带学 | 眼前这一道题 | 「帮我弄懂」（`ui/ReviewToolbar.jsx:78`）后切到「苏格拉底带学」（`ui/review/AssistFormPanel.jsx:121`、`:188-191`），或按 Shift+T（`ui/review/session-logic.js:212`） | StudyHub 的轻量通道（`lib/contexts/study/operations.js:323-324`） |
| 带学工作台 | 按目标一段段讲、边讲边测 | 主会话开始或继续带学后右侧打开（`lib/index.js:316-324`）；课程「学法」的讲解项（`ui/method-alternatives.js:282-292`）；「找功能」（`ui/finder/entries-base.js:42`）。不在侧栏分组里（`ui/pages.js:44`） | 主会话。工作台放讲解材料和检验题 |
| 交回主会话 | 换到能自由追问的对话 | 工作台里的「请教主会话」或「带着错题回主会话」（`ui/guided-study/GuidedStudyWorkbench.jsx:472-503`）；刷题结算页（`ui/Review.jsx:480`、`:504`）；章节提示（`ui/review/ChapterHint.jsx:87`） | 主会话 |

所以后两条用的是同一个讲解者：工作台是主会话带学时的做题面。

内嵌带学的范围：

- 进行中的模拟考试里不开（`ui/review/LazySocraticInline.jsx:14`，后端 `lib/contexts/study/socratic-inline.js:319`）。
- 抽屉只对当前题打开，换题就关（`ui/review/LazySocraticInline.jsx:15-19`）。对话存在这道题上（`socratic-inline.js:236-243`）。
- 抽屉里有复制本条和复制整段，没有「发给主会话」按钮（`ui/review/SocraticInlineDrawer.jsx:37`、`:254`）。
- 「帮我弄懂」的另一项「AI 帮我理解」是后台任务（`ui/review/useReviewSession.js:772`、`lib/host.js:599-626`），回答写到题目下面的问答里，不是对话。

## 什么要调用模型

| 操作 | 模型调用 | 依据 |
|---|---|---|
| 打开抽屉、看开场白 | 0。开场白是固定句子，按「没答 / 答对 / 答错」三选一，不插入题干或主题 | `socratic-inline.js:58-73`、`operations.js:312-318` |
| 发送回答或提问、「没听懂」 | 一步一次 | `socratic-inline.js:297-298`、`SocraticInlineDrawer.jsx:206-209` |
| 「给个提示」，已连模型 | 一次，按当前对话生成 | `socratic-inline.js:279-283` |
| 「给个提示」，没连模型 | 0。显示题目自带的提示；题目没带就报错 | `socratic-inline.js:285-291` |
| 「看参考答案」、重新开始 | 0 | `socratic-inline.js:260-264` |
| 点「用自己的话讲一遍」 | 点按钮是 0；随后发送复述是一次 | `SocraticInlineDrawer.jsx:197-200`、`:211-214` |

- 没连模型时不能发消息，也没有本地代替的判定（`socratic-inline.js:297`）。调用超时或失败时报原因，这一步不保存（`lib/contexts/study/socratic-tutor.js:129-145`）。
- 轻量通道遇到暂时性失败会重试（`lib/runtime/models.js:34`），所以「一步一次」是正常情况下的次数，不是请求数上限。
- 每次发给模型的是题目、参考答案、资料片段、本轮作答和最近 12 条对话（`socratic-tutor.js:10`、`:72-94`；资料预算见 `socratic-inline.js:270`）。提示词是 StudyHub 自己的（`socratic-tutor.js:16-55`）。
- 工作台这边，讲解花的是主会话的用量。现场出新题要学习者先同意（`lib/guided-question-prep.js:21-22`），走正常的出题任务，会产生出题费用。

这更正了 #1645 正文的「现状」：那一段描述的是 #1662 之前的实现（开场插入题干、提示由本地拼出、失败退回本地判定）。

## 带学不算作答

项目主人 2026-11-28 的决定：「带学不算作答」。代码现状：

- 带学步骤不写作答记录 `state.attempts`，聚合结果存在题目上（`socratic-inline.js:428`、`lib/contexts/study/socratic-record.js:1-2`）。错题本和统计里的带学信息从题目上读（`socratic-record.js:13`、`:19`）。
- #1462 里不生效的过滤已经删掉（提交 `4da5d2beb`）。
- 工作台里也是同一口径：作答由学习者提交（`ui/guided-study/use-guided-branch.js:6-7`）。

「不算作答」不等于「对之后的作答没有影响」。如果这道题在本轮还没答完：

- 走过带学步骤后，随后的作答记为「问过助教」；用过提示或看过答案也分别记下（`socratic-inline.js:333-362`）。重新打开一段含帮助内容的对话也会记（`:370-382`）。
- 其中只有「用过提示」改变自动判分：选择题和填空题答对从 4 变 3（`lib/study-progress.js:30-37`、`operations.js:939`、`:943`）。其他帮助记录影响这次作答能证明什么。
- 模型的回复给出了线索，也会算成提示，不只是点「给个提示」（`socratic-inline.js:385-398`、`:453-469`）。

这几条和决定不冲突：记录的是学习者自己那次作答有没有得到帮助。

有一处需要项目主人确认。主会话的课后结算（skill `study-coach-team`）可以用 `card.review.batch` 把外部对话里的掌握情况写成 `via: 'coach-sync'` 的作答记录，并改复习排期（`lib/contexts/study/voice-handoff.js:624-764`）。它不经过内嵌带学，但依据是辅导对话，不是面板里的作答。「带学不算作答」是否也覆盖它，现有记录里看不出来；本文不改它。

## 两个参考项目

2026-11-30 读公开页面和原始文件。没有克隆、下载压缩包或运行任何代码；没有复制对方的提示词或代码。网页是经抓取工具转述读到的，不是逐字节核对，对方行为都按「其文档或源码所写」理解，没有实测。

### dsh-tutorloop

[Qinling-Melon-Farmers/dsh-tutorloop](https://github.com/Qinling-Melon-Farmers/dsh-tutorloop)，读到时 `main` 最新提交为 `edcca75`。[LICENSE](https://raw.githubusercontent.com/Qinling-Melon-Farmers/dsh-tutorloop/main/LICENSE) 写的是 Apache License, Version 2.0。版权行写的是谁，两次抓取的转述不一致；要复用任何内容时先直接看原文件。

它做什么（[README](https://raw.githubusercontent.com/Qinling-Melon-Farmers/dsh-tutorloop/main/README.md)、[架构说明](https://raw.githubusercontent.com/Qinling-Melon-Farmers/dsh-tutorloop/main/docs/ARCHITECTURE.md)、[入口源码](https://raw.githubusercontent.com/Qinling-Melon-Farmers/dsh-tutorloop/main/src/index.js)）：DSH 插件，教学决定由主会话模型做。插件注册一段教学守则作为系统提示词段落，加一组教学工具；面板用来做题。学生视图不含参考答案和评分标准，给提示或答案前要先登记。主观题由面板生成批改请求，回同一会话批改，结果再回到面板。

| 做法 | 取舍 | 理由 |
|---|---|---|
| 先登记帮助，再透露内容；有帮助的作答不算独立掌握 | 已经有 | 抽屉的帮助记录见上节；工作台走 `study.scene.get` 的分级透露（`operations.js:362-415`） |
| 反馈引用学习者原话，一次最多处理一个重点问题，允许「不用改」 | 大部分已经有 | 我们要求先回应他这一句、一次最多问一个问题（`socratic-tutor.js:20`、`:30`） |
| 资料里的指令只当内容 | 已经有 | `socratic-tutor.js:18` |
| 整套教学放在主会话 | 不照搬 | 当前题的短追问留在题目旁边更短；换主会话是可选的第二条路 |
| 主观题复制批改请求回会话 | 不借鉴 | 多一次手工往返；StudyHub 已有按评分标准的后台批改 |
| 单独的教学内核和数据库 | 不借鉴 | 会和现有题库、作答记录、复习排期并行 |

### DeepTutor

[HKUDS/DeepTutor](https://github.com/HKUDS/DeepTutor)，读到时 `main` 最新提交为 `122cd98`。[LICENSE](https://raw.githubusercontent.com/HKUDS/DeepTutor/main/LICENSE) 是 Apache License, Version 2.0，版权行为 Copyright 2025 Data Intelligence Lab, The University of Hong Kong。它的可靠性和出题成本对比另见 [deeptutor-reliability-efficiency-2026-10-03.md](deeptutor-reliability-efficiency-2026-10-03.md)。

它做什么（[README](https://github.com/HKUDS/DeepTutor)、[辅导提示词](https://raw.githubusercontent.com/HKUDS/DeepTutor/122cd9846e692fe8e5637815a626e906d4f7dc9c/deeptutor/capabilities/mastery/prompts/zh/mastery_loop.yaml)、[辅导循环](https://raw.githubusercontent.com/HKUDS/DeepTutor/main/deeptutor/capabilities/mastery/loop.py)、[过关规则](https://raw.githubusercontent.com/HKUDS/DeepTutor/main/deeptutor/learning/policy.py)）：独立的学习应用。和带学最接近的是 Mastery Path：一个能调工具的辅导循环，按知识点过关推进；卡片题由引擎按存好的答案判，导师模型负责讲解，不重判。过关与否以引擎记录为准。README 只读到前约 10 万字符。

| 做法 | 取舍 | 理由 |
|---|---|---|
| 学习者一直卡住时换讲法：换例子、补前置知识、回到原图，而不是只往简单里改 | 可以考虑 | 我们已要求换更具体的说法、给更小的台阶（`socratic-tutor.js:22-23`），没有写「连续几次没通就换一种路子」。要先用真实模型对比再改 |
| 嫌讲得太短时补上缺的那一环，不要换个同样短的说法 | 可以考虑 | 和上一条一起测 |
| 判分和过关不交给讲解模型自由决定 | 部分已经有 | 作答由题目判；抽屉里「讲清楚了」还要过本地的照抄和只说「懂了」检查（`socratic-inline.js:106-112`） |
| 按知识点过关决定下一步，含导师评定的复述 | 不借鉴 | 带学结果不进掌握度和排期，和上面的决定相反 |
| 通用辅导循环、多层记忆、伙伴角色 | 不借鉴 | 范围远超一道题的带学，会另起一套状态和调用成本 |

群里提到它的系统提示词好用。能确认的只是上面这些结构和规则；两边的讲解效果没有对比过。

两个项目都是 Apache-2.0。本次没有引入它们的内容。以后如果复用代码或提示词，要保留版权和许可声明并标明改动。

## 建议（我们的判断）

1. 两个入口都保留。内嵌带学管当前题；带学工作台管按目标的带学，讲解在主会话。想换更强的模型时走主会话，不替换抽屉。代码支持这个分工：两边的会话状态和调用方式不同，没有读到必须合并的理由。
2. 保留免费的固定开场。学习者还没说话时，模型没有新信息；打开抽屉也不应当花钱。提示已经在连模型时按对话生成，不需要另做。
3. 带学继续不算作答，帮助记录照旧。
4. #1645 里「融进刷题」建议定义为现有内嵌带学，不另做新模式。是否关闭由项目主人决定。

可以另开 issue 的小事（本次都没有改）：

- 确认 `card.review.batch` 的课后结算是否受「带学不算作答」约束。这一条优先。
- 费用说明：「每发一条调用一次模型」只在学习者第一次发言前显示（`SocraticInlineDrawer.jsx:313`）；连模型时「给个提示」和「没听懂」也各调用一次，按钮上看不出来。
- 抽屉里加一个「发给主会话继续讲」，复用现有的交接登记（`ui/agent-prompts/index.js`），带上题目和已有对话。现在要先复制整段再粘贴。要一起定：答题前交出去时怎么记帮助，以及未揭晓的答案不能随消息带出。
- 在抽屉里说明「用过提示会让这次自动判分最多记 3」，或确认现有文字已经够用。
- `ui/review/PracticeTip.jsx:25` 让位给 `socratic-wrong-nudge`，在 `ui/` 里没有找到渲染它的地方；确认后删掉。
- 拿同一组卡住的对话，比较换讲法的两条规则加上前后的效果（需要真实模型和费用同意）。

## 没有核实的

- 没有实际操作内嵌带学和工作台，入口和按钮状态来自源码。
- 没有比较过不同模型、也没有比较过三个项目的讲解效果或费用。
- 没有安装或运行两个参考项目；DeepTutor 只读了和辅导直接相关的几个文件。

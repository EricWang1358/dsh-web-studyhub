# StudyHub

把课件变成练习题。每道题都能回到对应的原页，做完一轮后，再按间隔复习计划巩固容易忘的内容。

[快速上手](#快速上手) · [数据与隐私](#数据与隐私)

[中文案例](https://ericwang-portfolio.netlify.app/zh/projects/studyhub/) · [English case study](https://ericwang-portfolio.netlify.app/projects/studyhub/) · [模拟发布恢复](https://ericwang-portfolio.netlify.app/zh/projects/studyhub/#example) · [English README](README.md)

**已装旧版，找不到更新入口？** [查看中文升级步骤](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/docs/install.zh-CN.md#更新-studyhub) · [下载最新版插件](https://github.com/EricWang1358/dsh-web-studyhub/releases/latest)

开源免费，资料存在你电脑上；模型自己选，按用量付费。

StudyHub 是 [DeepSeek Harness（DSH）](https://www.deepseek.com/en/harness/)的插件。DSH 是 AI 助手应用，可以装成桌面版，也可以在自己电脑上以网页版运行；StudyHub 就在 DSH 里打开使用。5.0.0 起另有 **StudyHub 桌面版**（Windows），提供免 UAC 的 `Setup.exe` 安装包（支持签名校验的应用内一键自动更新）、语音输入与独立大文档检索，不装 DSH 也能用，见[桌面版说明](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/docs/desktop.zh-CN.md)。

终端客户端和 Spring 是[实验客户端](#实验客户端)。

[在线体验](https://daily-flashcard-demo.ziangw1358.chatgpt.site) · [安装指南](docs/install.zh-CN.md) · [发布页](https://github.com/EricWang1358/dsh-web-studyhub/releases/tag/v5.9.8) · [更新日志](CHANGELOG.zh-CN.md)

在线体验直接在浏览器里打开，内置示例题、可直接互动体验的跨学科**交互伴学**课和预置的 AI 回复，不用安装，也不用 Key；体验进度只保存在当前浏览器。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/hero-zh-dark.webp">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme/hero-zh-light.webp">
    <img src="docs/assets/readme/hero-zh-light.webp" alt="StudyHub 首页总览：把课件变成每道题都点得回原页的练习" width="100%">
  </picture>
</p>

**想先看懂例题再刷题？** 用独立的 AI 技能 [Anything2HandoutBook](https://github.com/EricWang1358/Anything2HandoutBook) 把课件和笔记整理成自学讲义。在 StudyHub 点「添加资料」，导入生成的 Markdown 或 PDF，再选「用资料出题」开始练习。[看 12 页中文样章](https://github.com/EricWang1358/Anything2HandoutBook/releases/latest/download/bookshop-zh.pdf)

## 界面与使用样例

| | |
| --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/desk-zh-dark.webp"><source media="(prefers-color-scheme: light)" srcset="docs/assets/readme/desk-zh-light.webp"><img src="docs/assets/readme/desk-zh-light.webp" alt="StudyHub 学习库首页与纸感今日学习卡"></picture><br>**学习库与今日学习卡** — 直观查看课程掌握度、待巩固队列，点击纸感今日卡片一键开启一轮练习。 | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/reader-zh-dark.webp"><source media="(prefers-color-scheme: light)" srcset="docs/assets/readme/reader-zh-light.webp"><img src="docs/assets/readme/reader-zh-light.webp" alt="StudyHub 原文阅读与题目引用高亮对照"></picture><br>**原文阅读与双向引用溯源** — 从题目的「查看引用」直接并排打开原文，高亮锚定出处片段。 |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/practice-zh-dark.webp"><source media="(prefers-color-scheme: light)" srcset="docs/assets/readme/practice-zh-light.webp"><img src="docs/assets/readme/practice-zh-light.webp" alt="StudyHub 做题逐项解析与前置提示"></picture><br>**作答反馈、逐项解析与「帮我弄懂」** — 每个选项都有清晰对错依据与错因说明，卡壳随时一键追问助教。 | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/companion-zh-dark.webp"><source media="(prefers-color-scheme: light)" srcset="docs/assets/readme/companion-zh-light.webp"><img src="docs/assets/readme/companion-zh-light.webp" alt="StudyHub 跨学科交互伴学相平面矢量场沙盒"></picture><br>**跨学科交互伴学沙盒** — 零依赖独立互动舞台，实时拖动参数观察二维相平面轨迹、向量场与离线 MathML 公式。 |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/exam-zh-dark.webp"><source media="(prefers-color-scheme: light)" srcset="docs/assets/readme/exam-zh-light.webp"><img src="docs/assets/readme/exam-zh-light.webp" alt="StudyHub 限时模拟考试界面"></picture><br>**限时模拟考试** — 专注试卷模式支持题号跳转与倒计时，交卷后自动定位薄弱项并排入复习路径。 | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/explorer-zh-dark.webp"><source media="(prefers-color-scheme: light)" srcset="docs/assets/readme/explorer-zh-light.webp"><img src="docs/assets/readme/explorer-zh-light.webp" alt="StudyHub 开放式学习架构探索页"></picture><br>**开放式学习架构探索页** — 交互查看 19 个 StudyRuntime 上下文、五阶段核验出题、FSRS-6 与离线分片测试。 |

## 工程亮点

- **万张题卡，不必等整副牌画完。** 在同一套万卡数据的 Windows Chromium 对照中，从进入牌库到「管理」显示第一题，耗时中位数从 **5.80 秒降到 0.73 秒（−87%）**。另一轮测试专门看一路往下翻会不会越翻越卡。[两轮实测](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/docs/engineering-highlights.md#opening-and-scrolling-a-10000-card-deck)
- **翻个答案，不必重搬整座资料库。** 早期同库对照里，翻答案请求从 **约 180 毫秒降到 25 毫秒**；完整状态响应也从 8.81 MB 缩到 1.96 MB。[历史实测](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/docs/engineering-highlights.md#moving-less-data-during-review)
- **切页更顺，有浏览器记录作证。** 历史对照中，21 次切页的长任务总耗时从 **1,948 毫秒降到 996 毫秒**。[浏览器基准](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/docs/engineering-highlights.md#page-switch-benchmark)
- **写入更稳，整轮复习仍然更快。** 历史合成库对照中，加强落盘保障让部分单次写入多花 19–36 毫秒；算上后续刷新，复习吞吐却仍 **提高约 32%**。[性能取舍与恢复验证](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/docs/engineering-highlights.md#more-durable-writes-faster-review-loop)

## 开始前先知道

- **适合谁**：用课件、PDF、讲义和课堂录音学习的学生，中文、英文资料都可以。
- **要花钱吗**：StudyHub 本身免费开源（MIT）。浏览资料、做题和安排复习都免费，不调用模型。出题和 AI 讲解按你的模型服务商计费。每次出题前，StudyHub 会显示预计 Token 用量，出题后显示实际用量；「统计」里还能看近 7 天或近 30 天的合计。
- **网络与费用**：可用地区、免费额度和收费规则以各服务商的当前说明为准。从 GitHub 地址装不上插件时，见[快速上手](#快速上手)后面的备用办法。
- **什么电脑能用**：下方提供 Windows 64 位和 Apple 芯片 Mac 的 DSH 安装入口。其他系统请查看 DSH 官方支持情况，或使用需要 Node.js 22.19 或以上的网页版。
- **主线客户端**：StudyHub 5.9.8 支持 DSH 0.4.1-alpha.1、0.4.0-rc.2、0.4.0-rc.1、0.4.0-alpha.2 和 0.4.0-alpha.1，也支持从 DSH 0.2.0-rc.2 开始的 0.2 发布版，以及从 DSH 0.3.0-alpha.1 开始、低于 0.3.0 正式版的 0.3 预发布版；DSH 0.3.0 正式版当前不在兼容范围内。StudyHub 桌面版是独立的 Windows x64 应用。当前版本为 [5.9.8](https://github.com/EricWang1358/dsh-web-studyhub/releases/tag/v5.9.8)。
- **资料会上传吗**：学习库是你电脑上的一个文件夹。只有用到相应功能时，所选内容才会发给对应的服务，详见[数据与隐私](#数据与隐私)。

### 实验客户端

- **StudyHub TUI** 是面向 Windows 和 Linux 的终端预览版。终端中不提供麦克风现场录音。预览版 4 的说明记录了所测 WSL 原始终端未能稳定显示学习库首屏。[TUI 说明](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/packages/studyhub-tui/README.md) · [预览版 4](https://github.com/EricWang1358/dsh-web-studyhub/releases/tag/studyhub-tui-v1.0.0-preview.4)
- **StudyHub Spring** 是用于开发和验证的 Java 桌面与同步 beta 版，数据格式和功能可能变化。[Spring 说明](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/packages/studyhub-spring/README.md) · [Beta 1](https://github.com/EricWang1358/dsh-web-studyhub/releases/tag/spring-v0.1.1-beta.1)

可选检索扩展跟随安装它的主线客户端发版。[运行时与发行版本对照](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/docs/package-inventory.md)

## 能做什么

- **用自己的资料出题**：按页或按章节选资料，生成闪卡、单选、多选、开放问答或填空题。每道题都标明引用的原文，你检查草稿后再发布。
- **题目和原文互相跳转**：点引用就回到原文段落；资料里的段落、表格角标能打开关联的题目和讲解。
- **生成跨学科交互伴学课**：在「课程总纲」或「资料」页打开**交互伴学**，为数学、哲学、机械工程、物理、经济学、计算机科学等任意学科生成 16–20 页零依赖独立 `.html` 互动伴学课（`generation.companion.build`），内置参数数学沙盒、思想实验反例矩阵、分步矢量框图、代码实证泳道、零依赖离线 LaTeX→MathML 公式编译与 0 Token 间隔重复导题；也可以原位挂载本地伴学目录（`companion.attach`）。详见[交互伴学与搭配工具](docs/companions.zh-CN.md)。
- **练习与复习**：在「学习库」开始今日学习，按每门课的「学法」推进或在主对话里开始「AI 带学」；任何一道题都能点「帮我弄懂」；FSRS-6 会把到期的题按时推给你。
- **语音带学包 + 全能主教练与 4 助教结算**：在课程下拉菜单、题组 `⋯` 菜单或多选栏点「语音带学包…」，即可预览当前学习进度快照（掌握度、薄弱/新题/到期分布、考试日与重点）、选择抽题策略、题数、时间预算与防跑偏节奏，一键复制或下载含每轮 `[进度 k/N]` 心跳协议与单题 3 轮熔断的提示词包发给 Gemini / ChatGPT / 豆包闭眼语音学；聊完点「回传语音记录给主教练结算」（内置 `study-coach-team` 技能），自动调度 4 位助教并行完成通俗 QA 预填、查漏补题（优先混合/客观题而非纯闪卡）、理顺前置顺序、同步 FSRS 掌握度并推送精选课后验收题。使用 Codex CLI、`agy` CLI、Claude Code 等外部终端工具时，也可以通过内置 `node scripts/study-cli.mjs` 安全读写同一个学习库。
- **录入考试重点（只有图片也能用）**：在「录入重点…」拖入或粘贴划重点截图、板书照片或范围消息（同时支持看图模型与 DeepSeek 等纯文本主会话模型）；重点题间隔更短、优先进入每日学习与备考计划，出题时自动提高配额并加深到应用 / 进阶难度。存好重点后，首页会写出「重点 N 条：已掌握、还不会、还没有题」各几条，并给一个「练还不会的重点」的入口；课程设置里逐条列出每条重点有几道题、掌握了几道。
- **找出薄弱点与 0-token 错题分诊**：用「错题与待巩固」「统计」和「模拟考试」（支持选择题笔试、案例分析卷与口头面试）。错题本与本轮回看内置 0-token 确定性错题分诊，按错因与关联易混点直接推荐下一步（对比辨析、回全书讲解、先练前置题、后台修题或交互实验）；填空题支持等价改判，配合棚录立体声学习音效，并与外部 CLI / 另一端修改 `.dsh-study` 自动实时同步刷新。
- **学完读一篇今日总结**：同一天同一课程累计完成 10 道不同题目后，可以生成错题讲解合集；不同章节合成一篇，重练不重复计数。设置里可选亲切或专业口吻、主动开启自动生成。合集沿用资料阅读器，「转成资料」和 CSDN 发布是单独的操作。
- **录音转文字**：导入课堂录音，或用「课堂实录」边上课边转写，得到中英对照的讲稿，可以直接拿来出题。
- **阅读与整理**：阅读器的工具栏只留「目录」「AI 出题」「错题」「思维导图」；查找、「翻译…」、显示设置和学习工具在「更多」里，「做这几页的题」是「AI 出题」右边的小箭头；课程、「学习笔记」「任务」和「知识骨架」帮你把一学期的内容管起来。
- **搭配开源的 [Archify](https://github.com/tt-a1i/archify)**（MIT 协议，作者 tt-a1i，与 StudyHub 没有合作关系）：助手可以用它把知识骨架画成可交互的图，StudyHub 负责保存和显示这个文件。详见[交互伴学与搭配工具](docs/companions.zh-CN.md)。

## 快速上手

| 你想做的 | 需要什么 | 费用 |
| --- | --- | --- |
| 看示例课程和功能导览、浏览资料、练习已有题目 | 装好插件即可 | 免费，不调用模型 |
| 用资料出题、看讲解、用「帮我弄懂」 | 一个模型服务商的 API Key，填在 DSH 的「设置 › 模型」 | 按服务商计费，例如 [DeepSeek API](https://platform.deepseek.com/) |
| 录音转文字 | 一个转写服务密钥（或本地实时引擎），在 StudyHub 的「设置 › 资料解析与检索扩展 › 音频转写」配置 | 硅基流动 SenseVoice、Gemini、Groq 支持录音转写（可用地区和额度由服务商决定）；「课堂实录」还支持免密钥的本地离线引擎 |

1. **安装 DSH**（已装可跳过）：下载官方的 [Windows 64 位安装器（.exe）](https://download.deepseek.com/desktop/dsh-latest-windows-x64.exe)或 [macOS Apple 芯片安装器（.dmg）](https://download.deepseek.com/desktop/dsh-latest-macos-arm64.dmg)。其他电脑先安装 Node.js 22.19 或以上，再运行 `npx @deepseek-ai/dsh web` 启动网页版。
2. **安装 StudyHub**：在 DSH 打开「插件」，点「添加插件」，粘贴下面的地址，装好后点「启用」：

   ```text
   https://github.com/EricWang1358/dsh-web-studyhub/releases/download/v5.9.8/ericwang1358-dsh-daily-flashcard-5.9.8.tgz
   ```

   确认包名是 `@ericwang1358/dsh-daily-flashcard`、版本是 5.9.8。[发布页](https://github.com/EricWang1358/dsh-web-studyhub/releases)是最新的渠道：npm 上的 `latest` 可能落后于它，所以请从发布页安装 `.tgz`。启用后 StudyHub 会自动打开；以后从 DSH 左栏的「StudyHub」进入（会话里的「StudyHub」标签和右侧栏也可以），不需要先发消息。
3. **看一遍示例（可选，一两分钟）**：在欢迎页点「载入示例并开始导览」。7 步导览按首页那条线的顺序走：模型在哪里设置、添加资料、出题、检查草稿、练习，直接指向真实的按钮，最后落在那条线的第 2 步；想看全部页面（包括任务），最后可以接着看完整导览。示例不调用模型，可以一键移除。
4. **配置模型**：在 DSH 的「设置 › 模型」粘贴 API Key，再在会话里选一个模型。配置好之前，凡是需要模型的步骤，StudyHub 都会先提示并带一个「前往设置」链接，不会让你点了之后再失败；「设置 › 学习库与模型」顶部显示「模型已连接」或「模型未连接」和步骤。
5. **用自己的资料开始**：点「添加资料」，一次拖入多个 PDF、PPT 或笔记，然后「用资料出题」→ 检查草稿 → 发布 → 开始练习。

安装补充说明：

- **已经在用 DSH**：只装插件即可。桌面版或网页版、原来的 profile、模型设置和工作区都不用动。
- **GitHub 地址装不上，或报 `unable to get local issuer certificate`**：用浏览器[下载 5.9.8 完整主包](https://github.com/EricWang1358/dsh-web-studyhub/releases/download/v5.9.8/ericwang1358-dsh-daily-flashcard-5.9.8.tgz)，**保留原始 `.tgz`，不用解压**。在「添加插件」里填这个文件本身的绝对路径，例如 `C:\Users\你的用户名\Downloads\ericwang1358-dsh-daily-flashcard-5.9.8.tgz`，请替换为实际保存路径。文件必须放在运行 DSH 的那台电脑或服务器上。详见[本地文件安装步骤](docs/install.zh-CN.md#dsh-无法从-github-下载时)。
- **发布页文件很多，下哪个**：常规安装只需要上述完整主包；它已包含主入口和 6 个组件，共 7 项，不用下载、解压或合并其他组件包。检索扩展按需由 StudyHub 的「安装检索扩展」按钮安装；校验值清单和两份安装引导供核对与查阅。
- 命令行安装等更多方式见[安装与模型配置](docs/install.zh-CN.md)。也可以下载能在浏览器里打开的[安装引导](https://github.com/EricWang1358/dsh-web-studyhub/releases/download/v5.9.8/StudyHub-5.9.8-Setup.zh-CN.html)（[English](https://github.com/EricWang1358/dsh-web-studyhub/releases/download/v5.9.8/StudyHub-5.9.8-Setup.html)）。DSH 本身只从第 1 步的官方渠道获取。

## 使用 StudyHub

### 添加资料

点「添加资料」，先选课程，再一次拖入多个文件，或粘贴文本；录音在同一窗口的「音频 / 录音」标签导入。

| 格式 | 上限 | 说明 |
| --- | --- | --- |
| PDF | 8 MB、200 页 | 每个 PDF 保存为一份文档，可展开到页；更大的书见下文 |
| Word（.docx）、PowerPoint（.pptx，以及旧版 .ppt） | 40 MB | 只读取文字：图片、图表、SmartArt 和嵌入对象（公式编辑器对象、Visio 图）不读，Word 的文本框、页眉页脚也不读；PPT 会指出哪几张有这些内容。PPT 按幻灯片分页，并带上演讲者备注；旧版 .ppt 不保留项目符号的缩进层级 |
| Markdown、HTML、TXT | 8 MB | |
| JSON 题组 | 2 MB | 你已有的题目，或在别处（例如其他 AI）生成的题（[格式说明](docs/json-import.zh-CN.md)） |
| 字幕（.srt、.vtt） | 8 MB | 需要启用音频组件 |
| 音频（MP3、WAV、M4A、AAC、OGG、FLAC、OPUS、WEBM、AIFF） | 512 MB、8 小时 | 见[录音转文字](#录音转文字) |

旧版 .doc（以及 .wps、.key、.pages）不能直接读取，请先另存为 .docx 或 PDF。有密码保护的文件也读不了。

**大教材**（超过 8 MB 或 200 页）：

- 在导入窗口展开「PDF 解析」，点「选择 PDF 解析…」。PDF 最大 800 MB，转换后作为一份分页文档导入，可以按章节选择。
- MinerU 在这台电脑上运行。在「设置 › 资料解析与检索扩展 › PDF 转换（MinerU）」（或直接在导入窗口里）点「一键安装」：StudyHub 把程序、Python 和模型装进一个文件夹，默认不在系统盘，不需要管理员权限，也不需要事先装任何东西。PDF 不上传，也不需要令牌。不想安装的话，可以选用自己令牌的 MinerU 官方或兼容第三方接口（自定义接口地址 + 密钥）：它会上传 PDF，而且只有在设置里打开、并确认第一次上传之后才会上传（[说明](docs/mineru-conversion.zh-CN.md#可选mineru-官方接口会上传-pdf)）。
- 想整本书出题，可以用检索扩展，或在「创建题组」用「分步出题」。

详见[大教材](docs/large-documents.zh-CN.md)和[用 MinerU 转换 PDF](docs/mineru-conversion.zh-CN.md)。

也可以在「PDF 解析」切用本机 Marker，或在「设置 › 资料解析与检索扩展 › Marker：本机解析」下载转换脚本自行运行（见 [Marker 外部转换指南](docs/marker-external.zh-CN.md)），再选择生成的分页 Markdown 导入。Marker 和模型需自行安装；代码与模型许可分别适用。

### 出题

1. 打开「创建题组」，在「用资料出题」标签按文档（大教材可按章节）选资料，再选题型和出题方式（覆盖强度 / 自定义题数、难度、侧重点、语言与「定制」在「更多选项」里）。不确定练什么，可以点「帮我想想」：它只根据资料标题和目录推荐主题，不发送全文。
2. 点「生成并检查题组」。任务在后台运行，你可以继续学习。
3. 检查草稿和引用，然后发布。发布时会再逐题检查，有问题的题留在草稿里。草稿和已发布的题目分开保存。

想补进已有题组，就选那个题组：审核通过的题会加进去，原有题目和复习进度都保留。已经有现成的题目，就用「导入 JSON 题组」标签导入。

<details>
<summary>出题怎样检查题目</summary>

- 每批题只做一轮独立审核：通过的题保留，没补足的数量会明确告诉你。2.5.8 曾加入一次引文修复；当前流程先核验知识点和答案，必要时纠正这两个准备步骤，再写题和独立审核。只因措辞被标记的题会改写一次并单独复审，不会无限循环修复。
- 补入已有题组时，预算到点也会保存已审核的部分，不需要再次确认发布。
- 引用和题目结构由代码检查，但内容仍可能有模型错误，请认真看草稿。详见[出题与质量检查](docs/assessment-quality.zh-CN.md)。
- 资料里的文字只作为证据交给模型，不会被当成要执行的指令。
- 课程是资料和题组的归属标签，文件夹只用来分组展示题组。出题和练习只使用你明确选中的课程、资料和题组。

</details>

默认题型、覆盖强度（以及主对话出题默认题数）、内容语言、难度和侧重点可在「设置 › 出题与笔记偏好 › 出题偏好」保存；新建出题仍可单次调整。每批题数、并行批次和运行时限也在这里，初始为 5 题、4 批、20 分钟。已经开始的任务保留原设置；补题的原草稿保留自己的设置，只有运行时限和是否采纳审阅建议按设置里现在的值。详见[生成安排](docs/generation-agents-sidebar.zh-CN.md#出题任务怎么做)。

### 交互伴学

在「课程总纲」或「资料」页打开**交互伴学**，用「单舞台 + 底部逐句领读」拆解难点概念（`studyhub-lesson/1`）：

- **跨学科自由生成（`generation.companion.build`）**：四阶段流水线在 `<工作区>/companions/<课程>/` 下输出 16–20 页零依赖独立 `.html` 课程，支持**数理参数与相平面沙盒**（`sandbox`，纯 AST 1D 多曲线、2D 参数轨迹、相平面向量场箭图、动态平衡点与十字准星读数）、**思辨反例矩阵**（`dialectic`，先猜后看压力测试与苏格拉底双轨交锋）、**闭环矢量框图**（`mechanism`，反馈曲线绕行与部件详情）和**代码实证与实操演练**（`empirical`、`spot`、`try`）四大母版，内置零依赖离线 W3C MathML 公式、`?` 快捷键面板与 `@media print` 多页讲义导出。勾选资料时严格锚定原文，无资料自由命题时诚实标注 `AI 推演`。
- **挂载本地伴学包、未构建 JSON 实时编译与 0 Token 导题（`companion.attach`、`companion.sync`）**：支持挂载单个 `.html` 或伴学目录（含 `pages/*.html` 或实时编译的原始 `lessons/*.json`）；已有题组自动走**增强挂载**（关联现有卡片精确 `#页码` 锚点并补口述题），空白课程自动走**全量导题**（零 Token 编译带走闪卡、边界自测、口述与实操题，学完授予**首学采信**）。沙箱内支持底部快速跳页、深浅色实时联动、一键同步磁盘修改（`companion.sync`）、划词秒问（`companion.ask`）、存入「伴学拾遗」与双向同步 `feedback/questions.json`。详见[交互伴学与搭配工具](docs/companions.zh-CN.md)。

### 练习与复习

「今日学习安排」把待办接进学习库首页。先请 AI 根据真实的待复习题、薄弱点、已有资料和已接受任务提出安排，再写下意见让它调整，或直接接受。每项显示建议理由和预计分钟数；接受前不会创建待办，接受后可直接开始或继续。

今天的时间预算和长期工作日／周末习惯分开保存，0 分钟可以安排休息日。未完成行动重新纳入预算，已完成行动也计入当天学习量，避免重复加量。完成后可记录实际用时；累积至少 5 个同类日的有效记录后，系统用中位数估计通常学习量，明确保存的习惯始终优先。

练习进度来自实际作答，学习流来自已完成步骤，阅读由你明确标记本次阅读完成。打开内容或跳过题目不算完成，也不把完成待办等同于掌握知识。建议只发送标题、进度和考试日期等摘要；AI 无法给出有效安排时，本地建议会明确标注。安排按学习库和日期保存；看板仍可管理普通待办。

- 作答后看讲解；还不懂就点「帮我弄懂」，让助教围绕这道题讲。
- 闪卡和开放问答按 0–5 分自评，FSRS-6 按评分和距上次复习实际隔了几天安排下次复习；每个评分按钮下写着选它后隔多久再复习。作答和复习调度都不调用模型。
- 「错题与待巩固」默认按题组收好错题（也可切换成按主题），能按题组、状态和关键词筛选，还能「生成变式」；「模拟考试」和「统计」帮你看清哪里还要加强。

<details>
<summary>「帮我弄懂」怎样延续上下文</summary>

在支持本地子代理的 DSH 中，同一道题连续使用「帮我弄懂」，会尽量延续同一个助教和它的问答上下文；同时提交的追问按顺序回答。切到别的题、修改题目或切换模型后重新开始。助教空闲 2 分钟或完成 8 轮后释放，新助教会带上最近 3 条有效问答。已有解答一直保存在题目里。

</details>

### 阅读资料

- 资料保留原文件和历史版本，可以全屏预览。
- 「看原页」显示引用对应的 PDF 原页，「更多 › 翻译…」给当前页加上译文，「做这几页的题」（「AI 出题」右边的小箭头，快捷键 P）让你马上练刚读完的内容。
- 选中一段文字，可以提问，或生成候选题、检查后加入已有题组。
- 只保存了文字的旧资料，可以用「补全原文件」补上原件，不必重新导入。
- 资料更新后，如果某个关联位置不再确定，StudyHub 会请你重新定位，而不是猜测。
- 讲解、笔记、「任务」和「信箱」里的内容都能跳回对应的题目或资料；可以借助阅读器和题目关联返回当前题目。
- 按 `?` 查看全部快捷键。

## 选择模型

生成、讲解和学习帮助默认使用 DSH 会话当前的模型。想让 StudyHub 固定用另一个模型，打开「设置 › 学习库与模型」，把「生成模型」从「跟随当前会话」改成指定模型。模型凭据由 DSH 保存。

- **日常使用**：推荐 [DeepSeek 官方 API](https://platform.deepseek.com/)。
- **用量较大**：可以考虑 Coding Plan，但前提是它提供 API Key，并允许在 DSH 和学习用途下使用。购买前确认适用工具、用途、专用 API 地址、模型、并发和额度规则；能创建 Key 不代表套餐允许任意应用调用。
- **订阅不能当 Key 用**：Claude Pro／Max、ChatGPT／Codex 订阅不能直接作为 DSH 的 API Key 或套餐额度。Anthropic 与 OpenAI 单独付费的 API 可以作为第三方服务商添加；这条限制只针对订阅，不是不能用它们的 API 模型。

配置步骤见[配置模型服务商](docs/install.zh-CN.md#配置模型服务商)。每个功能大概用多少 Token，见 [Token 用量与估算](docs/token-usage.zh-CN.md)。

## 录音转文字

1. 打开「设置 › 资料解析与检索扩展 › 音频转写」填一个密钥。推荐硅基流动 SenseVoice（支持录音转写）；也支持 Gemini（Google AI Studio）和 Groq，它们可用地区和额度由服务商决定。
2. 打开「音频转写」，点「添加音频」，再点「开始导入」。没配好转写服务之前，不会开始上传。
3. 转写好的讲稿保存为一份资料，可以像其他资料一样出题。

这些密钥只用于转写。校对和翻译默认用你在 DSH 里选的模型，这部分 Token 按模型服务商计费，并计入「统计」里的「模型用量」。「课堂实录」支持使用 Gemini 或本机安装的离线实时引擎（SenseVoice / Whisper，无需转写密钥）实时生成中英对照讲稿。

<details>
<summary>音频的更多细节</summary>

- 有多个密钥时，按 Gemini 免费 → 硅基流动 → Groq → Gemini 付费的顺序尝试；单次导入可以选择只用付费密钥。
- 超过 45 分钟的 MP3、WAV、M4A 和 OGG 录音会在导入时自动无损分段转写。
- 多份录音逐个处理；同一份录音内，默认 3 个校对、翻译窗口并行（可设 1–6，遇限流自动降并发）。已完成的窗口会保存检查点，重试时直接复用。
- 「校对与翻译的推理强度」面板可以分别为校正和翻译选择当前模型提供的档位或「模型默认」。档位越高通常越慢，但不保证更准；换模型后若缺少所选档位，会自动对应到最接近的可用档位（模型无任何可调档位时按模型默认运行）。只有高置信度、并通过原文定位检查的校对才会改写正文，其余建议留给你查看。
- 「音频转写」页下方的「用量控制台」记录本插件发给转写服务的请求（包括失败和重试）、Token 和转写时长，分开显示免费和付费密钥，有近 7 日趋势，记录保留 31 天。Groq 的每日剩余额度取自它的有效响应；Gemini 可以填入 AI Studio 里当前模型的每日上限，查看按本插件记录估算的余量。其他应用的调用、课堂实时音频流和 DSH 模型 Token 都不计入这里。
- 密钥保存在 DSH 主目录下的 `study/audio.json`（默认 `~/.dsh/study/audio.json`），不在学习库里。界面只显示是否已配置和末 4 位，密钥不会进入学习库导出或对话。没有保存密钥时，会读取环境变量 `GEMINI_FREE_API_KEY`、`GEMINI_PAID_API_KEY`、`GROQ_API_KEY` 或 `SILICONFLOW_API_KEY`。

</details>

详见[音频导入](docs/audio-import.zh-CN.md)和[课堂实录](docs/live-class.zh-CN.md)。

## 在 DSH 对话里使用

- **学习模式预设**：在 DSH 0.4.1-alpha.1 中新建会话，点输入框上方的「智能体模式」，选择「StudyHub · Study Mode (学习模式)」。助手会把“资料”“我的笔记”“这节课”理解为 StudyHub 学习库里的内容，拿不准时先问你。学习模式可以运行命令、编辑文件，先把题册按章拆开再导入。结果写在工作区的 `studyhub-work/` 文件夹里，保留原文件，安装前会先征求你的同意。
- **在主对话里查询学习库**：见[在主对话里查询资料与题组](docs/main-session-queries.zh-CN.md)。
- **把不会的问题存成题**：在 DSH 对话里输入 `/study-spar <你不会的问题>`，StudyHub 会把它归入题库，默认存为闪卡。加“写成 MQ”存为单选题，加“写成多选题”存为多选题；以“前置”开头，就作为正在做的题的前置题。
- **查看后台任务**：出题等后台任务显示在 DSH 侧栏，见[后台任务与侧栏](docs/generation-agents-sidebar.zh-CN.md)。

## 更新 StudyHub

DSH 插件不会自动更新，只重启 DSH 也不会换成新版本。

在 DSH 中打开 **插件 › StudyHub**，在页面顶部点 **检查更新**。看到新版后，点「一键升级到 x.y.z」并确认。

**没有这个按钮？** 已安装的旧包仍显示原来的说明。先打开 StudyHub 自己的 **设置 › 备份导入与更新 › 关于与更新 › 检查更新**。如果也没有这个入口，或 StudyHub 打不开，请按下方步骤手动更新。

**从 npm 或 dsh-market 安装后，侧栏里找不到 StudyHub？** 在 DSH「插件」里打开 `@ericwang1358/dsh-daily-flashcard`。即使显示「未运行」或版本不兼容，也先等 DSH 查完版本。如果右上角出现**「更新到 5.9.8」**或更高版本，等后台任务结束，点它再点「更新」。成功后无需卸载。没有可用更新或更新失败时，再按下方步骤手动重装。

刚发布时，只填包名可能装到旧版。用 npm 安装请在「包名或地址」填完整包名和版本号，例如 `@ericwang1358/dsh-daily-flashcard@VERSION`。把 VERSION 换成 npm 上已发布的版本号。使用 DSH 0.4.1-alpha.1 时，请直接安装上面的 GitHub 完整主包。

- **2.1.2 及以后**：StudyHub 最多每 6 小时向 GitHub 查询一次新版本。有新版本时，侧栏会出现「有新版本 x.y.z」（x.y.z 为新版本号）。点它，再点「一键升级到 x.y.z」和「确认升级」：StudyHub 会下载安装包，按发布页的 `SHA256SUMS-x.y.z.txt` 核对后交给 DSH 插件管理安装。有后台任务在运行时，可以点「停止任务并升级」，已完成的部分会保留。DSH 可能在安装时关掉 StudyHub 页面，过一会儿重新打开即可；新版本第一次打开时提示一次「已升级到 x.y.z」。检查更新不发送任何学习数据，可在「设置 › 备份导入与更新 › 关于与更新」关闭。
- **手动更新**（包括 2.1.2 之前的版本）：先从[最新发布页](https://github.com/EricWang1358/dsh-web-studyhub/releases/latest)下载完整主包 `ericwang1358-dsh-daily-flashcard-版本号.tgz`，无需解压。等后台任务结束，在 DSH 的「插件」里卸载旧版 StudyHub。点「添加插件」，如有菜单就选「安装第三方插件」。在「包名或地址」填入主包的完整路径或下载地址，点「安装」，再点「立即启用」或「启用」。

有的 DSH 版本（在 0.2.2-rc.5 上实测如此）一键升级后当场换上新版本。升级窗口的标题是「StudyHub x.y.z 等待重启」时（侧栏提示「重启 DSH 完成升级」）需要重启；标题是「StudyHub x.y.z 已升级」就不用。需要重启时，以及手动升级后，请重启 DSH：桌面版完全退出（包括托盘图标）后重新打开；网页版用原来的 profile 重启服务，再刷新页面。只刷新浏览器不会加载新的插件代码。学习库和设置都会保留。

## 数据与隐私

**留在你电脑上的**

- 学习库：资料及原文件、题组、作答和复习计划，分片保存。默认在 DSH 会话的工作区文件夹里，可在「设置 › 学习库与模型」换到别的文件夹。
- 转写密钥：保存在 DSH 主目录下的 `study/`（默认 `~/.dsh/study/`），不会进入学习库、导出或备份。模型 Key 由 DSH 保存。如果选用了可选的 MinerU 官方接口，它的令牌也这样保存在 `study/mineru.json`。
- 使用频率记录：默认关闭，在「设置 › 使用记录与实验功能 › 使用频率记录」打开后才记录；StudyHub 不会把它发送到任何地方（[说明](docs/usage-frequency.zh-CN.md)）。

**只有用到相应功能时才会发出去的**

- 出题或请求讲解时，所选资料的文字会经 DSH 发给你配置的模型服务商；「帮我想想」只发送标题和目录。
- 录音发给你配置的转写服务。用 MinerU 转换 PDF 默认在这台电脑上进行；安装时会下载程序和模型（来自国内镜像或官方源），不上传任何内容。只有你打开可选的 MinerU 官方接口（用你自己的令牌，并确认第一次上传）时，PDF 才会上传到确认对话框写明的接口（没改过地址就是 mineru.net）。
- 检查更新只向 GitHub 查询最新版本，不发送学习数据。

**备份与旧版学习库**

- 在「设置 › 备份导入与更新」的「数据备份与恢复」导出一个 JSON 备份，包含资料、题组、复习进度和作答记录。复制进学习库的原文件会一起备份；按引用关联的原文件只记录位置，不打包。
- 恢复备份前，会先把当前学习库另存到 `backups/`；出题任务运行时不能恢复。
- 旧版学习库在首次写入时迁移，并保留原文件备份；缺少新字段的旧库仍可读取和学习。插件暂时卸载后，它的扩展数据仍随学习库保存。
- 从旧工具 `study-lib-spar` 导入：在同一个设置分类里，选择包含 `study-lib.json`、`nodes/` 和 `quizzes/` 的学习库目录（不是工具的源码目录）。导入只读取原文件，保留能解析的到期时间、间隔和来源；重复导入不会覆盖已有进度。
- 清理已结束的任务卡，不影响已生成的资料和题目。音频用量记录和密钥不在学习库备份里。

## 界面语言

浏览器首选语言是中文时，界面默认中文，否则默认英文。在「设置 › 界面」切换中文 / EN（同时提供「完整 / 简洁 / 极简」三档界面模式），StudyHub 会记住你的选择。按钮、报错、后台进度、通知、交给对话的内容和新生成的 AI 讲解都跟随界面语言。

切换界面语言不会翻译已保存的内容：资料、文件名、题目、笔记和服务商的回复都保持原文。新出的题默认用界面语言，也可以在「创建题组」的「语言」里另选。练习时想在中文题目下方看英文，点练习工具条的「更多 › 显示英文」（见[题目英文对照](docs/translate-en.zh-CN.md)）。音频的中英对照讲稿保留各自的原文和译文语言。

## 选择组件

完整包会安装 7 个组件，在 DSH 自带的插件管理器里显示为「StudyHub」（主包）、「StudyHub · 核心」「StudyHub · 资料」「StudyHub · 题库」「StudyHub · 出题」「StudyHub · 练习与复习」和「StudyHub · 音频转写」。可以在那里分别启用或停用；停用期间，已保存的数据保留。

- 「创建题组」需要资料、题库和出题；练习、「错题与待巩固」「模拟考试」和「统计」需要题库和练习与复习。
- 组件停用后，对应页面会隐藏，或提示功能已停用。
- 同一个组件有多个安装来源时，要全部停用才会完全关闭。
- 发布页也提供每个组件的单独安装包。

详细说明和安全删除资料见[自定义组件](docs/install.zh-CN.md#自定义组件)；命令行安装见[用命令行安装](docs/install.zh-CN.md#用命令行安装)。

## 开发与验证

StudyHub 是基于 Cordis 的 ES 模块 DSH 插件，界面用 React 编写、由 esbuild 打包；7 个组件通过公开的插件 API 协作，见[架构与扩展](docs/architecture.md)。包名是 `@ericwang1358/dsh-daily-flashcard`，产品名是 StudyHub。

```sh
npm install --legacy-peer-deps
npm run verify         # lint、测试和构建
npm run test:fast      # 不含浏览器、ffmpeg 和会启动外部程序的测试，适合快速迭代
npm run dev            # 本地预览 http://127.0.0.1:4178（需先构建）
npm run build:demo     # 静态体验版，输出到 output/static-demo-site/dist
npm run release:pack   # 全部发布包和 SHA256SUMS-<版本号>.txt，输出到 output/release-<版本号>
```

- `npm run dev` 读取 `dist/`，所以要先运行 `npm run build`（或 `npm run verify`）。它默认使用临时学习库 `output/preview-library`，全局学习文件放在 `output/preview-home`，不会读写 `~/.dsh`。加 `-- --library=<目录>` 可以打开其他学习库；设置环境变量 `STUDY_FAKE_MODEL=1` 可以使用输出固定的假模型。
- `npm run release:pack` 不会构建，请先运行 `npm run verify`。
- `npm test`（以及 `npm run verify` 和 CI）始终运行全部测试文件，并按上一次运行的耗时（缓存在 `node_modules/.cache/studyhub-tests/`；像 CI 这样没有自己耗时记录的机器，则按 `tests/test-weights.json` 排序）让最慢的文件先开始。同一台机器上的完整运行通过 `~/.cache/studyhub-tests/` 里的锁文件轮流进行：后来的运行会打印一行提示并等待（最多 20 分钟，之后以更少的并行数继续）；设置 `STUDY_TEST_NO_LOCK=1` 可以跳过排队。`npm test -- tests/<文件>.test.mjs` 只运行指定文件，不排队。
- `npm run test:fast` 跳过 `tests/slow-tests.json` 里列出的文件，即会启动浏览器、运行 ffmpeg 或启动其他程序的测试。新增的测试文件如果做了这些事却没有列入，`tests/slow-tests-list.test.mjs` 会失败，快速档因此不会悄悄变慢；提交 PR 前请运行 `npm run verify`。
- `npm test -- --plugin=audio`（加 `--list --explain` 只看选了哪些、为什么）按与 `origin/main` 分叉点以来的改动选测：改动都归 audio 插件时跑它的全部测试（含慢测）；改了它的公开接口时再加上消费方的测试；碰到共用或认不出归属的路径就跑全量。归属写在 `tests/plugin-tests.json`。它不运行 `packages/` 下各包自己的测试，CI 仍然运行全部。
- DSH SDK `@deepseek-ai/dsh-tools` 与 `@deepseek-ai/dsh-llm`（可选 peer 依赖；支持 DSH 0.4.1-alpha.1、0.4.0-rc.2、0.4.0-rc.1、0.4.0-alpha.2、0.4.0-alpha.1、0.2 发布版及从 0.3.0-alpha.1 开始的 0.3 预发布版）由 DSH 提供；DSH 0.3.0 正式版当前不在兼容范围内。缺少 SDK 时，依赖它们的测试会明确跳过。
- 每个 PR 在 Linux 上运行带 Chromium 的根目录全量测试，在 Windows 上运行冒烟和受影响的 fast 用例，同时验证终端、浏览器冒烟、lint、构建及相应的 Spring 改动。推送到 main 后另跑 Windows 全量。汇总检查同时记录从触发起含排队的整轮耗时并对照十分钟目标提示（仅报告警告，不阻断合并）。分片数量见 [verify 工作流](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/.github/workflows/verify.yml)。可把任务名里的分片编号传给 `node scripts/test.mjs --shard=2/12` 在本机复现；每次运行的 durations 附件记录各文件耗时。
- [静态体验版](docs/static-demo.zh-CN.md)加载真实界面，使用公开示例和预置回复，不调用真实模型。

## 文档

- **安装**：[安装与模型配置](docs/install.zh-CN.md)
- **资料**：[PDF 出测验与闪卡](docs/pdf-workflow.zh-CN.md) · [大教材](docs/large-documents.zh-CN.md) · [用 MinerU 转换 PDF](docs/mineru-conversion.zh-CN.md) · [JSON 题组导入](docs/json-import.zh-CN.md)
- **科学工具与媒体**：[公式、图片与计算工具设置](docs/science-settings.zh-CN.md) · [图片与公式显示](docs/images-latex.zh-CN.md) · [计算题逐步引导](docs/calculation-guidance.md)
- **题目**：[出题与质量检查](docs/assessment-quality.zh-CN.md) · [自己的参考样题](docs/reference-questions.zh-CN.md) · [向已有题组补题](docs/supplementation.zh-CN.md) · [斩题](docs/slay.zh-CN.md) · [题目英文对照](docs/translate-en.zh-CN.md) · [Token 用量与估算](docs/token-usage.zh-CN.md)
- **学习**：[课程跟学、历史学习流与学习笔记](docs/study-workflows.zh-CN.md) · [陪学、自动驾驶与定制题](docs/coach.zh-CN.md) · [讲解追问](docs/followup.zh-CN.md)
- **音频**：[音频导入](docs/audio-import.zh-CN.md) · [课堂实录](docs/live-class.zh-CN.md)
- **对话与任务**：[在主对话里查询资料与题组](docs/main-session-queries.zh-CN.md) · [后台任务与侧栏](docs/generation-agents-sidebar.zh-CN.md)
- **交互伴学与搭配工具**：[跨学科 HTML 伴学课、本地伴学包与 Archify](docs/companions.zh-CN.md)
- **可选功能**：[使用频率记录](docs/usage-frequency.zh-CN.md) · [Jev 决策层（实验性，英文）](docs/jev-experimental.md)
- **开发者**：[架构与扩展](docs/architecture.md) · [架构案例分析（英文）](https://github.com/EricWang1358/dsh-web-studyhub/tree/main/docs/case-study) · [开发验证记录（英文）](docs/verification.md) · [界面文字的说话方式](docs/voice-and-tone.zh-CN.md) · [FSRS-6 复习调度](references/sm2-scheduling.md) · [旧版 study-lib-spar 数据格式](references/library-schema.md)

## 参与项目

对 StudyHub 的开发、测试、文档或使用反馈感兴趣，欢迎加入 QQ 群交流。用 QQ 扫描下方二维码；也可以[打开原图](docs/assets/studyhub-qq-group.jpg)后扫码。

<img src="docs/assets/studyhub-qq-group.jpg" alt="StudyHub 项目交流群 QQ 入群二维码" width="360">

## 反馈与许可证

遇到问题或有建议，请在 [GitHub Issues](https://github.com/EricWang1358/dsh-web-studyhub/issues) 提出。

MIT License，见 [LICENSE](LICENSE)。沿用的学习质量、复习调度和数据结构参考资料在 [`references/`](references/)。

# 更新日志

[English](CHANGELOG.md)

## 5.9.8 — 2026-12-30

- **StudyHub 和可选检索扩展现已支持 DSH 0.4.1-alpha.1。** 请从 GitHub 发布页下载 5.9.8 完整主包。使用检索扩展时，请一并更新扩展。新建会话后，点「智能体模式」即可切换到学习模式。宿主提供电脑操作时，学习模式保留此入口，后台学习任务仍不使用工具。未验证：DSH 原生桌面窗口、付费模型和个人资料库全天使用。

## 5.9.7 — 2026-12-30

- **审题意见现在会标明具体题号和检查项。** 即使评语说得委婉，事实错误和泄题仍会被拦下。单纯的润色建议可自行决定是否采用。未验证：多个真实模型在实际课程上的准确率。
- **两个题库可以同时开始建索引。** 其中一个刚建好共享目录时，另一个能继续运行，不会误报文件读不了。任务归档和伴学进度也修复了同样的问题。未验证：网络磁盘上的题库。

**从 5.9.6 升级**　打开 DSH「插件 → StudyHub → 检查更新」。已有题库可直接使用，检索扩展无需重装。本次也移除了五组静态循环依赖。AI 审题仍可能漏掉错答，重要题目请对照原文核实。未验证个人题库全天使用和 DSH 原生桌面窗口。

## 5.9.6 — 2026-12-30

- **StudyHub 和可选检索扩展现已支持 DSH 0.4.0-rc.2。** 请从 GitHub 发布页下载 5.9.6 完整主包。使用检索扩展时请一并更新。原先支持的版本仍可使用。未验证：DSH 原生桌面窗口及个人题库全天使用。
- **审题时，委婉指出的错答也会被拦下。** 评语说提示没有泄题时，仍会核对提示里是否照抄了答案。引文标点的意见不会掩盖其他依据问题，单纯润色仍可选。未验证：付费模型及真实课程的误判率。

## 5.9.5 — 2026-12-27

- **StudyHub 和可选的检索扩展现已支持 DSH 0.4.0-rc.1。** 保留此前支持的宿主版本。已安装检索扩展的用户，请从 GitHub 发布页将它和主插件一起更新到 5.9.5。未验证：原生 DSH 桌面客户端、付费模型和个人学习库全天使用。

## 5.9.4 — 2026-12-26

- **StudyHub 和可选的检索扩展现已支持 DSH 0.4.0-alpha.2。** 如果已安装检索扩展，请将它和主插件一起更新到 5.9.4。保留原有的 DSH 兼容范围。未验证：原生 DSH 桌面客户端、付费模型和个人学习库全天使用。

## 5.9.3 — 2026-12-24

- **StudyHub 和可选的检索扩展现已支持 DSH 0.4.0-alpha.1。** 即使新版 DSH 不再提供工作流工具，「学习模式」也能正常加载。已安装检索扩展的用户请将它和主插件一起更新到 5.9.3。修复了新版 DSH 中检索扩展已运行、StudyHub 却找不到它的问题。保留原有支持范围。未验证原生 DSH 桌面客户端、付费模型和个人学习库全天使用。

## 5.9.2 — 2026-12-17

- **StudyHub 兼容 DSH 0.3.0-rc.4。** 安装指南已更新，提供了启动该版本的命令。未验证：原生 DSH 桌面客户端和付费模型。

## 5.9.1 — 2026-12-16

- **任务修订号达到上限时，最后一份可读记录会保留下来。** 此时再次保存会在写入前停止。过去保存可能显示成功，重新打开时却读不到这条记录。未验证：日常使用的真实学习库达到该上限。
- **启动 AI 任务时，如果 DSH 任务服务刚好离线，StudyHub 会提示服务不可用。** 此时任务会在调用模型前停止。支持本地执行的任务仍能在这台电脑上运行一次。未验证：真实 DSH 服务恰好在启动瞬间离线。
- **打开复习全书时，「问 AI」面板和选词工具栏会贴着原文。** 之前进场动画结束时，按钮可能从鼠标下方跳开。已在 420 和 1280 像素宽的 Chromium 中验证。未验证：触屏真机。
- **关闭插件后，正在读取的任务不会再被加回任务列表。** 即使立刻重开插件，旧请求也不会在读盘结束后启动新任务或改写已完成任务的记录。未验证：原生 DSH 窗口在读取真实网络硬盘时关闭。

**从 5.9.0 升级。** 打开 DSH 设置里的 **插件 › StudyHub**，点「卸载」旁的「检查更新」。如果看不到按钮，打开 StudyHub 自己的 **设置 › 备份导入与更新 › 关于与更新**。如果 StudyHub 打不开，请[下载完整主包](https://github.com/EricWang1358/dsh-web-studyhub/releases/download/v5.9.1/ericwang1358-dsh-daily-flashcard-5.9.1.tgz)，照[手动更新说明](https://github.com/EricWang1358/dsh-web-studyhub/blob/v5.9.1/docs/install.zh-CN.md)安装，`.tgz` 无需解压。npm 和 dsh-market 可能稍后才显示新版。

未验证：连续使用一整天、个人资料库、付费模型、原生 DSH 桌面窗口和触屏真机。

## 5.9.0 — 2026-12-16

**只看到「卸载」？** 打开 StudyHub，在「设置 › 备份导入与更新 › 关于与更新」点「检查更新」。如果打不开，先[下载 5.9.0 完整主包](https://github.com/EricWang1358/dsh-web-studyhub/releases/download/v5.9.0/ericwang1358-dsh-daily-flashcard-5.9.0.tgz)，等后台任务结束。在同一个 DSH 配置的「插件」里卸载旧版，返回列表点「添加插件」，如有选项就选「安装第三方插件」。填入 `.tgz` 的完整文件路径安装，不用解压。启用 StudyHub，重启 DSH。单独升级 DSH 不会更新插件。

- **在 DSH 的插件页就能检查 StudyHub 更新了。** 打开「插件 › StudyHub」，点「卸载」旁的「检查更新」，确认后才安装。DSH 0.3.0-rc.3 的详情页会按语言显示中文或英文指引。DSH 0.2.0-rc.2 能显示按钮，页面不显示说明正文。尚未更新 StudyHub 时仍会看到旧页面，请先从 StudyHub 自己的「设置 › 备份导入与更新 › 关于与更新」升级，或按[中文指南手动更新](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/docs/install.zh-CN.md#更新-studyhub)。未验证：DSH 原生桌面窗口。
- **适配 DSH 0.3.0-rc.3，后台出题和答疑不再收到电脑操作工具。** 需要调用 StudyHub 工具时，请新建会话并选择「学习模式」或「标准模式」。DSH 内置的「聊天模式」只提供可用的网页工具。未验证：付费模型的实际回答。
- **学习模式按 DSH 版本匹配标准模式的工具。** 旧版即使安装了 Cordis 工具包，只要标准模式未启用，学习模式也不再额外开启。未验证：第三方 DSH 发行版。
- **终端版和桌面版的模型名称与错误提示会跟随界面语言。** 切到英文后，默认模型、学习库目录、检索工具和检查更新的提示都会显示英文。自己填写的模型名称保持原样。未验证：真实模型请求和桌面安装包。
- **首页「也可以」只推荐当前能用的活动。** 没有主会话时，首页会跳过「AI 带学」，按课程学法的顺序推荐下一项可用活动。没有合适的活动就不显示这一行。未验证：桌面安装包。
- **桌面版「交给 AI」会说明怎么把结果写回学习库。** 外部 AI 根据资料撰写新题后先存草稿，现成题按你的要求录入，并核对哪些题已保存、重复或失败。未验证：第三方 AI 客户端和桌面安装包。
- **手机上添加资料**时，文件列表变长不会把选择框往上推。再次导入时，上一份资料的「刚导入」标记消失，长标题也能保持原来的行数。未验证：iOS Safari 和 Android WebView。
- **Windows 上的 Jev 连接检查能正常结束了。** 以前检查成功并打印最后一行后，脚本仍可能异常退出。现在会等输出完成，再返回检查结果。未验证：真实服务连接。
- **保存变式结果时，任务页会继续显示该批次。** 保存期间这批题仍计入每日限额，最后一批写入时不会短暂多出一个名额。未验证：真实模型跨午夜生成。
- **任务记录文件结构异常时，保存操作会停止。** 以前遇到 JSON 数组时，程序可能改写文件并报告保存成功，重新打开却找不到任务。现在会保留原文件。未验证：已经受损的资料库能否恢复。
- **窄屏草稿页能多显示一些首题内容了。** 空间足够时，待核对按钮和标题会排在同一行，把发布栏上方的空间留给题干。未验证：系统大号字体和真机手机。

**实测范围。** 在 Windows 上用独立测试库和本地模拟模型，跑过 DSH 网页版 0.3.0-rc.3、0.3.0-rc.1 和 0.2.2-rc.5。未验证：整天日常使用、DSH 原生桌面窗口、付费模型以及 macOS 和 Linux 实机。请以 GitHub 发布页为准，npm 可能仍是旧版。

## 5.8.0 — 2026-12-16

- **用小文件在设备之间同步复习进度。** 在设置的「数据备份与恢复」里导出复习排期，也可以附带作答摘要。另一台设备可以给旧题库配对，预览后再导入。默认跳过冲突的排期，留在当前页面且进度未变时可以撤销。未验证：平板真机、真实网盘传输和体验通道全天使用。

已知问题：在 DSH 0.3.0-rc.2 上，针对卡片后台子代理的真实宿主检查还没有看到工作角色提示（#2676）。本版本的其他检查已在该宿主上通过。

## 5.7.4 — 2026-12-14

- **安装指南已补充 DSH 0.3.0-rc.2。** 中英文安装页都写明了 RC.2 需要的 Node.js 版本和启动命令。未验证：真实桌面会话中的 RC.2 完整浏览器流程。

未验证：体验通道连续一天的实际使用。

## 5.7.3 — 2026-12-13

- **学习模式已适配 DSH 0.3.0-rc.1 的工具变化。** 更新 StudyHub 插件后，学习模式可以使用宿主提供的 Cordis 检查工具和文档工具。旧版 DSH 仍可使用原有的 Office 工具。未验证：真实模型能否收到后台子代理的角色提示。RC.1 测试中解答已保存，但角色提示检查未通过，详见 [#2676](https://github.com/EricWang1358/dsh-web-studyhub/issues/2676)。
- **欢迎页上，下一步更好找了。** 一条细线串起配置模型、添加资料和出第一组题。当前步骤用实心序号标出，完成的步骤打上绿色对勾。出题用量旁边就能点开估算说明。未验证：自定义字体下的换行。

未验证：体验通道连续一天的实际使用、已打包桌面版的升级流程，以及窄屏下模型拒绝请求后的完整恢复流程。

## 5.7.2 — 2026-12-12

- **收件箱的类型标签保持单行显示。** 窄窗口下，中文标签不会再被挤成竖排。未验证：打包后的桌面版布局。
- **伴学课中的公式在加粗、高亮和行内代码里也能正常显示。** 未验证：用学习者自己的资料生成并导出的课程中的公式显示。
- **StudyHub 支持 DSH 0.3.0-alpha.1。** 请在「设置 › 备份导入与更新 › 关于与更新」中更新 StudyHub。如果你在 DSH 里使用检索扩展，还要在「资料解析与检索扩展」里单独更新，然后重启 DSH；重启前旧版仍可检索和建索引。独立的 StudyHub 桌面版会自动更新检索扩展。未验证：重启后检索扩展能否在实时会话中正常启动，以及体验通道是否经过一整天的实际使用。

先前导出的独立伴学 HTML 仍使用文件中内嵌的旧运行时。要修复公式显示，请用 5.7.2 重新导出保存的 `.lesson.json`；无需调用模型。

## 5.7.1 — 2026-12-10

一万张题卡，先交给你第一题；一本复习书，先交给你读得完的一节。

### 万卡题库：第一题，从近 6 秒到不到 1 秒

打开一副大题库，不用等整副牌画完。用同一套 10,000 张卡的数据，在同一台 Windows 机器上用 Chromium 前后各跑三次：从进入牌库到「管理」显示第一题，中位数从 **5.80 秒降到 0.73 秒，少等约 87%**。先画 120 张，让你先看、先操作。

首屏快了还不够，我们也测了往下翻。第二轮只保留视口附近的内容，翻到约第 6,000 张时，页面节点从 **60,338 降到 2,742**。像把正在看的几页摊在桌上，不把翻过的都留在桌面。[两轮对照与复跑方法](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/docs/engineering-highlights.md#opening-and-scrolling-a-10000-card-deck)

这是题库管理的实测，不是整个应用的冷启动时间。

### 复习全书：先读一节，再决定要不要继续

第一次打开「复习全书」，可以先读样章：跟着一道完整例题看懂解法，再自己试一道。想用自己的资料，也可以先生成一小段讲解。遇到读不懂的地方，就在原地弄懂；值得留的内容，再保存下来。

不用先决定要生成一本书，先看看这段讲解对你有没有用。

### 几个原本会打断学习的小地方

- **桌面「交互伴学」**修复了打开空白，并补上文件入口。
- **小窗口阅读**时，工具栏能换行，不用把按钮挤成一排。
- **键盘复习**时，按 Esc 关闭浮层，焦点有明确的返回位置。
- **收件箱**的已读操作留在对应消息旁，**新手导览**的高亮也更稳定。

### 发布验证

体验通道连续一整天的真实使用仍未验证。

### 完整改动清单

- **使用最新 `main` 分支 12 分片 Linux CI 耗时产物刷新 `tests/test-weights.json`，恢复 CI 测试权重时效与分片均衡门禁（#2496）。** 基于 `main` 分支验证任务 `47765668466`（`83e5ca231`）的全部 12 个 `durations-ubuntu-latest-*of12` 分片产物运行 `node scripts/qa/test-weights.mjs --write --sum`，将有效测试文件权重覆盖从 `2022/2038`（`16` 个未记录权重，超过 `<= 15` 并发 PR 容差上限）提升至 `2038/2038`（`0` 个未记录权重、`0` 个过期条目），同时保持 12 分片（`1308.49s`–`1308.50s`）与 16 分片（`981.37s`–`981.38s`）有效工作负载极差均为 `0.01s`（最高超出均值 `0.00%`）。已通过 `tests/test-runner-ci-sharding.test.mjs`、`tests/test-runner-shards.test.mjs`、`scripts/qa/lib-graph.mjs --check`、`scripts/changelog.mjs --check`、`scripts/qa/file-size-guardrail.mjs --base origin/main` 与 `scripts/qa/replacement-controls.mjs --base=origin/main` 验证。未验证：本地完整多分片 CI 工作流。
- **修复复习页 `ReviewFocusPill` 的键盘焦点管理、IME 保护分层 `Escape` 与条件 `aria-controls`（#2495）。** 在 `ui/review/ReviewFocusPill.jsx` 中为 `改时长` 按钮补齐仅展开时挂载的 `aria-controls` 并关联内联时长表单，展开时自动聚焦 `专注时长` 输入框，在 `取消`、`保存设置` 或经 IME 保护的 `Escape`（在 `window` 捕获阶段先于 `<Popover>` 的 `document` 捕获 `useDismiss` 拦截，使首次 `Escape` 仅收起内联表单、二次 `Escape` 再关闭弹层，并在弹层关闭时重置 `prefsOpen`）后将焦点退回 `改时长` 按钮；在 `清除目标` 自卸载后将焦点移至 `自定义今日目标题数` 输入框；并合并空闲/计时中的 `<Popover>` 实例，避免 `放弃这一个` 与计时状态切换卸载弹层导致焦点落回 `document.body`。已通过真实 DOM 与 Chromium 浏览器键盘焦点回归测试、ESLint、类型检查及仓库守门测试验证。未验证：全仓完整测试套件与宿主端手工点验。
- **阅读器工具栏按钮组在 320px–375px 窄屏下不再水平溢出或把“Mind map / 思维导图”挤出可视区域（#2485）。** 将 `.reader-toolbar__actions`、`.reader-toolbar__group` 及窄容器 `@container reader` 下的 `.reader-toolbar__group--end` 从 `flex: none` 调整为 `flex: 0 1 auto; max-width: 100%;`，使英文长标签或额外控件超出工具栏宽度时 `flex-wrap: wrap` 正常生效，所有可见按钮均保持在视口范围内，同时维持桌面端与中文 420px 单行布局不变。未验证：Windows/macOS 打包桌面壳层与全仓库测试套件。
- **信箱每封信的“标为已读 / 标为未读”按钮不会再被挤到信件信息下面的空行。** 正常宽度下它留在信件信息同一行；很窄时整组操作落到信件正文下方，不会压住题组名或总结。未验证：在运行中的 DSH 宿主里手工点验。
- **先读复习全书的样例，再决定是否生成其余。** 「读样例」打开第一个可读讲解。样例末尾的生成按钮旁显示剩余范围和预计用量。任务页会标出已写好的样例。未验证：真实模型服务和桌面嵌入环境。
- **复习全书可以在原处弄懂一句话。** 选中文字后点「弄懂」，讲解会在原文旁边打开。可以接着点「加个例子」，也可以关掉继续读。想留下刚才的讲解时点「存进本节」。要写书里的内容，打开「写一段…」。未验证：真实模型、DSH 宿主、实际触屏和读屏软件。
- **复习全书会先带你做通材料里的例子，再把相似的案例留给你试一试。** 练习的答案放在题目之后，方便先独立判断。未验证：真实初学者使用后的学习效果。
- **功能导览的红框会贴着当前讲解的控件。** 页面滚动或内容改变位置时，红框会跟随，控件被挡住时会收起。未验证：原生 DSH 侧栏和已打包的桌面应用。
- **StudyHub 桌面版可以正常显示交互伴学页。** 已保存的伴学页可直接打开。在伴学页的「更多」菜单里可以用默认浏览器打开 HTML，也可以打开文件位置。未验证：在 macOS 或 Linux 上打开文件。
- **一万张题卡，实测不到一秒看到第一题。** 同一套万卡数据的 Windows Chromium 对照中，从进入牌库到「管理」显示第一题，耗时中位数从 5.80 秒降到 0.73 秒（−87%）。先画 120 张，让你先开始；另一次测试翻到约第 6,000 张时，页面节点从 60,338 降到 2,742，不再把翻过的卡一路堆着。[两轮对照与复跑方法](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/docs/engineering-highlights.md#opening-and-scrolling-a-10000-card-deck)。未验证：其他设备上的相同耗时、外部屏幕阅读器操作。

## 5.7.0 — 2026-12-08

- **合并 `lib/` 中 5 组重复的基础与异步工具函数（#2044）。** 将分散在 23 个模块里的 `isPlainObject`、`sleep`、`unique`、`courseKey`、`sumBy` 统一收口到无依赖且兼容浏览器的 `lib/shared/primitives.js` 与 `lib/shared/async.js`，`lib/courses.js` 保持原有 `courseKey` 导出不变，不改变用户可见行为。
  - 未验证：完整桌面端与浏览器的打包及人工端到端交互测试（已通过单元测试、模块边界守门、ESLint 与类型检查验证行为等价）。
- **修复超多条字幕导入时的调用栈溢出崩溃。** `cueParagraphs` 现通过单次循环累计有限且非负的 `cue.end` 最大值，不再将全部字幕展开传入 `Math.max(...)`，同时在 `clockLabel` 与 `seconds` 中防护非有限时间戳。未验证：11 分钟全量测试套件（`node scripts/test.mjs --fast`）及桌面/浏览器端真实字幕导入；已通过相关字幕回归测试、ESLint、类型检查与变更日志校验。
- **窄窗口与 200% 缩放下不再裁切或撑破首页今日学习进度条、题组预计掌握时间行和阅读器做题浮层。** 在 320px 窄屏和 200% 缩放视图下，首页的“今日学习进度”会在空间不足时自然换行，让“去今日”按钮完整显示且不与进度文字重叠；题组行内的预计掌握时间会在行内自动换行而不再溢出；阅读器“做这几页的题”浮层宽度限制在可见区域内，同时保持宽屏桌面端的单行布局不变。未验证：真实模型在线会话及本次窄屏与样式守卫检查之外的其他浏览器套件。
- **旧版填空题在需要保留填空标记时不再被遮盖成下划线。** 错题详情、语音交接包、学习场景和笔记草稿读取旧版填空题干时，会保留 `{{b1}}` 等填空标记而非替换为 `＿＿`。未验证：全仓测试套件与浏览器界面渲染。
- **单字中文重点词现在可以在导入重点、匹配题目和安排练习优先级时正常生效。** 像「树」「图」「栈」「堆」这样的单字重点不再在生成匹配规则时被丢弃，粘贴重点笔记时按顿号（`、`）分隔的列表也不会因包含单字而整行跳过；同时单个英文字母、标点等非中文单字符噪声以及行首序号仍会被过滤。未验证：没有在运行中的 DSH 或桌面窗口里实际点过界面；已通过重点解析与匹配模块的单元测试验证。
- **弱网与超时提示统一为可操作文案，并补充「重试」入口。** 当操作或页面因断网、连接失败或请求超时而未能完成时，界面会直接提示检查网络或请求超时后再试，不再露出原始技术报错；任务详情的「发送内容」、备考补习的考点清单详情与录音校对的存疑复核也补上了「重试」按钮，点按即可原地重新读取或再试。未验证：在真实 DSH 宿主环境模拟弱网断网以及全量测试套件。
- **统一设置页开关、折叠条、分组小标题、区段留白与短数字框的尺幅与对齐。** 设置页中的勾选与开关行以及折叠面板标题栏右缘统一对齐 `36rem` 标准表单宽度，同时保留展开内容的完整宽度以容纳多列服务商卡片；非首个分组小标题增加上方呼吸间距，并在音频转写与使用报告设置中统一使用 `650` 字重；设置大区段间距调至 `16px` 且引导语对齐 `36rem`；开关轨道与首行标签视觉居中对齐；出题偏好的短数字输入框收窄为 `14rem`，同时保持下方说明文字的 `36rem` 阅读宽度。
  未验证：全仓库测试套件（`npm test`）、真实 DSH 桌面宿主容器（含主会话默认题数输入框）以及真实模型调用。
- **窄屏与平板顶栏状态胶囊防溢出、阅读器工具条高度对齐及高频工具条收口（#1975）。** 在保持桌面长目录名优先省略的前提下限制窄屏面包屑宽度并为 `.environment-status` 加上溢出裁切，在窄内容区（`@container main (max-width: 600px)`，覆盖 768px 平板竖屏且保留 860px 桌面模型名）优先收起次要模型文字，调整信箱未读角标定位使其不顶视口上缘；统一阅读器目录按钮为 `size="sm"` 对齐同行控件高度；在窄屏将刷题卡 `.question-meta` 收敛为有界两列（`minmax(0, 1fr) minmax(0, 46%)`）防止 320px 压扁与 420px 三行折行、去除错题本 `.wb-retrain` 多余外框嵌套、将资料页展开筛选条对齐为两列紧凑栅格（保留 `[hidden]` 隐藏语义），并收紧设置页窄屏横向胶囊间距与尾端渐隐留白。未验证：真实 DSH 桌面宿主壳层嵌入及真机移动端浏览器。
- **伴学进度与已授权目录列表在遇到损坏、不可读或并发写入时不再静默清空原有数据。** 损坏、无法读取、符号链接、超限大小或更高版本的伴学状态文件与 `trusted-roots.json` 现在会以显式错误中止，保留原文件及 `study-workspace.json` 中的检查记录；并发写入会串行排队避免丢更新，完整导出备份也会暴露损坏的状态文件。未验证：Windows 运行环境与全仓测试套件。
- **快速连续点击启动计时不再把卡片专注静默覆写为自由专注。** 当卡片「开始专注」请求仍在处理时，重叠触发的「自由专注」「全屏专注」或休息计时会被拦截，避免后发请求覆盖原任务计时并丢失时长归属与收官练习入口。未验证：未在桌面宿主窗口中手工点验；已通过单元测试与无头 Chromium 浏览器测试验证。
- **修复 TUI 工作区设置中留空重置默认学习库静默失效、不支持 `~` 主目录展开以及按 `[c]` 确认位置后界面滞留「待确认 [c]」的问题（#2205）。** 在设置页工作区标签中提交留空或纯空白路径时，现在会调用 `binding.set({ root: '' })` 恢复默认学习库目录（当 `STUDYHUB_LIBRARY` 固定路径时给出明确提示），并复用 `expandHomePath` 展开 `~`、`~/...`、`~\...`（含引号包裹路径）；位置确认状态改为优先读取权威的 `binding.libraryPlace.confirmed` 并在变更后同步更新状态缓存，按 `[c]` 确认后界面立即切换为「已确认」。
  未验证：Windows 实体终端 / PowerShell 交互会话、桌面版 Electron 界面及全仓库测试套件（`node scripts/test.mjs --fast`）。
- **收拢 TUI 全局饱和色块与壳层边框噪声，统一主题对比度与提示行层级（#1964）。** 校准默认 `DSH_DARK` 主题强调色饱和度并保持全 6 套主题 WCAG 对比度合规，将残留的硬编码明暗前景色判断统一改为共享 `onSolidColor(theme)`；移除顶栏、侧栏计数角标、面板标题徽章与底部 `KeyHintBar` 的实心高饱和块；修复学习库双焦点与六色按键墙、错题本三竖线（`│ │ │`）及内嵌方框、统计页与设置页盒中套盒，并统一 `❯` 选中指示符。
  未验证：根仓库全量套件（`node scripts/test.mjs --fast`）、桌面端 Electron 界面以及真实远端大模型请求（仅运行了 TUI 类型检查、构建、lint、行数守卫、黄金布局快照、单测/回归测试及根仓库 changelog/test-audit 门禁）。
- **统一 `study-cli.mjs` 学习库根目录解析逻辑，与桌面端、TUI 和 Web（DSH）保持一致（#2216）。** 在桌面端或 TUI 直接学习库目录中运行 `study-cli.mjs` 时不再错误追加 `.dsh-study` 导致空库分叉；现已按 `--root` > `STUDYHUB_ROOT` > `STUDYHUB_LIBRARY` > `.dsh-study-binding.json` > `workspaceLibrary(cwd)` 顺序解析，显式传入含既有 `.dsh-study` 的 DSH 工作区时会自动解包且对全新空目录保持原路径，同时在参数、环境变量与绑定文件中统一展开前导 `~`、`~/...` 与 `~\...`。
  - 未验证：全仓库测试套件与真实 Windows/macOS 桌面交互（已通过真实子进程回归测试、现有 `study-cli` 相关测试、ESLint、类型检查、测试审计与变更日志校验）。
- **PDF 解析历史记录在损坏、暂时不可读或由更新版本写入时不再被静默覆盖或删除（#2214）。** 读写、更新、关闭、删除和启动回填解析历史时，现已支持短暂文件锁自动重试、带 `fsync` 与序列化队列的原子写入，启动恢复会识别磁盘上已有的记录文件并跳过覆盖，遇到损坏、不可读或更新版本（`version > 1`）的历史记录时会拒绝修改或删除，完整保留原文件溯源信息与累计耗时。未验证：全仓库测试套件（`node scripts/test.mjs --fast`）、真实 Windows 杀毒软件文件锁竞态及浏览器端到端测试。
- **修复桌面端更换目录静默覆盖共享推理强度与保存模型后顶栏计费提示失真的问题（#2217）。** 在桌面版更换或重置学习库目录时，不再无条件携带前端陈旧缓存的 `reasoningEffort`，避免把桌面 OpenAI 表单或 TUI 写入共享 `desktop.json` 的推理强度静默清空或回滚复活（显式清空仍正常工作）；在模型设置页保存本机 CLI / OpenAI 配置或恢复损坏配置后，会同步调用 `binding.get` 刷新连接绑定与热启动缓存，使顶栏模型胶囊的计费说明（账号额度 vs 按用量计费）立即与实际后端一致。未验证：Windows/macOS 打包后真实桌面壳层窗口交互及全仓库测试套件。
- **全屏知识图谱与知识骨架画布现已补齐焦点入层、Tab 焦点陷阱、全局 Escape 分层隔离、模态对话框语义与原生退出焦点恢复（#2228）。** `useCanvasFullscreen` 展开时会将焦点移入画布容器，在顶层 `popover="manual"` 覆盖态内拦截并循环 `Tab`/`Shift+Tab` 防止焦点泄露至背景，注册文档级 `Escape` 监听（带 `preventDefault()`、IME 组字守卫及内层弹层检测，使「布局」Popover 首次按 `Escape` 仅关闭弹层、第二次才退出全屏），统一输出可复用的 `dialogProps`（`role="dialog"`、`aria-modal="true"`、本地化 `aria-label`、`tabIndex={-1}`）供 `Graph` 与 `SkeletonCanvas`（`ClassCanvas`、`SequenceCanvas`）接入，并在 popover 与浏览器原生 `fullscreenchange` 两条退出路径上都将焦点可靠归还给仍连通 DOM 的触发元素。未验证：真实桌面端/DSH 浏览器手工点验与 11 分钟全量测试套件（`node scripts/test.mjs --fast`）；已通过交互单测/无障碍/本地化测试、ESLint、类型检查、lib-graph、test-audit 与 replacement-controls 验证。
- **修复多模态提示词毒化并补齐跨宿主图片传输、12 MiB 载荷上限与桌面端视觉能力探测（Refs #2177）。** `modelServices` 的 `prepared()` 现已接收 `request` 实参，仅在未携带 `images` 与 `contentParts` 时追加禁看图声明；`host-model.js` 支持交错 `contentParts` 与 `detail` 透传并强制单次请求 `12 MiB` 解码图像字节上限（`IMAGE_PAYLOAD_REJECTED`）；桌面端 OpenAI 适配器支持构造 `image_url` 多模态请求、遇 `400` 拒收 `detail` 时自动剥离重试一次并按 `(baseUrl, model)` 会话缓存、解析 `429` `Retry-After` 为 `error.retryAfterMs`，且将单图 `413` 与模型不支持视觉的 `400` 隔离；`desktop-host.js` 通过纯函数 `resolveDesktopVisionSupport` 暴露 `llm.resolveModelInfo`；`complete-port.js` 对含图请求跳过 `stageRequest`；`agy`/`codex` CLI 适配器显式声明 `supportsImages: false`。
  - 未验证：真实远端多模态模型请求、全仓库测试套件（`npm test`）以及 Tauri 桌面端交互界面（已通过定向行为单测、架构边界测试、ESLint、类型检查、test-audit、replacement-controls 与 changelog 校验）。
- **本地工具安装状态文件与 sentinel 现已在不可读、损坏、非对象及 UTF-8 BOM 场景下严格失败保护（#2234）。** `writeState()`、`prepare()`、`start()` 与 `uninstall()` 现通过 `inspectState()` 与统一 `atomicUpdateJson`（`wx`、`fsync`、`0o600`、祖先目录校验与短暂文件锁重试）读写状态，避免不可读、损坏、非对象或更新版本（`version > 1`）的状态文件被静默覆盖或绕过跨进程 PID 锁；同时 `readSentinel()` 与 `begin()` 现支持去除 UTF-8 BOM、拒绝非对象 sentinel、重试短暂文件锁并以原子写入保存 sentinel。未验证：全仓库测试套件（`node scripts/test.mjs --fast`）、真实 Windows 杀毒软件文件锁竞态及实机工具安装。
- **使用频率记录现已拦截原型链键名、修正键数上限并拒绝静默覆盖未来版本文件（#2239）。** `__proto__`、`constructor`、`prototype`、`toString`、`valueOf`、`hasOwnProperty` 等原型链属性名在写入与读取时会被拒绝，内部统计与 Markdown 导出均改用自有属性检查及空原型 `labels` 隔离，`clean()` 严格将已加载控件数限制在 `keys + 1`，且 `set()`/`clear()` 遇到更高版本文件时以 `json-unsupported-version` 显式报错中止而不破坏原文件。未验证：打包后的真实桌面宿主窗口与全仓库测试套件。
- **非 HTTPS 局域网与受限桌面版 WebView 中的复制按钮现已统一支持降级复制。** 共享复制钩子与界面内其余全部复制入口已统一收敛至单一剪贴板工具，在浏览器未提供或拒绝异步剪贴板 API 时自动回退到离屏文本框与 `document.execCommand('copy')` 并清理临时节点；仅在真正复制成功时提示已复制，两种方式均失败时如实给出失败提示或手动复制引导（含阅读器右键复制不再静默）。未验证：未在真实非 HTTPS 局域网手机浏览器或打包后的桌面版 WebView 中手工点验；已通过单元测试、交互式组件测试与无头 Chromium 浏览器测试验证。
- **延迟加载 6 个非首屏页面与 3 个弹窗/内嵌练习运行器，首屏静态 JS 体积减少约 37%（#2248）。** `WrongBook`、`Sources`、`Generate`、`Draft`、`Review` 与 `Settings` 改为通过 `ui/workspace-views.jsx` 的 `deferredView` 按需加载，`SourceReaderDialog`、`BookInlineRun` 与 `CompanionInlineRun` 复用现有 `ui/app/modals/LazyDialogs.jsx` / `CompanionModal` 动态边界加载（`backupFileName` 改为直接从 `ui/settings/backup-name.js` 导入）。实测 DSH Host 首屏 `client.workspace` 静态闭包由 3,332,712 B 降至 2,058,245 B（-38.2%）、gzip 由 1,034,757 B 降至 655,854 B（-36.6%）、分块由 177 降至 148（-29）；StudyHub Desktop 首屏 `desktop.js` 静态闭包由 3,261,308 B 降至 2,064,693 B（-36.7%）、gzip 由 1,030,584 B 降至 670,137 B（-35.0%）、分块由 176 降至 149（-27）。未验证：打包后真实桌面端/DSH 宿主内冷启动实测耗时与全仓库测试套件。
- **修复 TUI 键位文档（`t` / `T` 混淆）与 `studyhub-tui --help` 环境变量/模型路线漂移（#2255）。** 在 `docs/KEYBINDINGS.md`、`docs/GUIDE.md` 与 `docs/ASSISTANT-UX.md` 中将刷题页小写 `t`（围绕本题接着问 / `QuestionTutorModal`）与大写 `T`（常驻助手「带学」Tab 分步带学）明确分离；`cliHelpText()` 与 `buildDoctorReport()` 统一复用源自 `TUI_OPENAI_PRESETS` 的单一事实源 `KNOWN_PROVIDER_ENV_KEYS`（`src/host/presets.ts`），并在 `--help` 中补齐全部 10 个提供方 API Key 环境变量、`codex` CLI、`OPENAI_BASE_URL`/`OPENAI_API_BASE`/`OPENAI_MODEL`、`DSH_HOME`、`STUDYHUB_LIBRARY` 与 `STUDYHUB_TUI_*` 开关，同时补充行为级防漂移测试。未验证：全仓库 12 分片全量测试套件与真实 Windows PowerShell 人工交互终端会话；已通过针对性 TUI 测试、TypeScript 类型检查、ESLint 与仓库门禁脚本验证。
- **从 OpenAI 兼容接口切换到 `agy` 或 `codex` CLI 后，遗留的 OpenAI 推理强度不再静默覆盖 CLI 自身的思考强度设置。** 桌面端与 TUI 共享宿主在常规调用、轻调用、题卡助学以及 `agy` 预热备用进程中现统一按当前生效模式读取思考强度（CLI 模式读取 `agy.effort` / `codex.effort`，OpenAI 模式读取顶层 `reasoningEffort`），与连接测试及 TUI 流式调用保持一致，同时保留单次调用显式传入的强度覆盖。未验证：未连接真实 `agy`/`codex` 二进制实测；已通过基于假 CLI 进程的行为单测与桌面宿主集成测试验证。
- **三端构建管线统一启用 UTF-8 输出并去除 DSH 动态加载器冗余依赖内联（#2260）。** 为 DSH 插件与本地预览（`scripts/build.mjs`）、桌面端 UI（`packages/studyhub-desktop/scripts/build-ui.mjs`）及静态演示站（`scripts/build-demo.mjs`）的 esbuild 构建统一开启 `charset: 'utf8'`，消除中文文案的 `\uXXXX` 双倍转义体积膨胀；同时在 DSH `buildHostClient` 的动态 `import()` 改写中引入调用方静态闭包减法（对 `client.js` 保持空先验）、带环检测的记忆化 DAG 波次规划及 chunk 级波次表去重。DSH 首屏 `client.workspace` 实际下发体积减少 394.9 KB（-11.8% raw，-13.8 KB gzip），`require.async()` 调用数由 3,305 降至 25（-99.2%，保持 6 波次），三端全量构建各减重 1.32–1.55 MB raw，并补充 `tests/build-host-loader-utf8.test.mjs` 护栏测试。
  - 未验证：真实 DSH 宿主安装环境（`npm run qa:dsh`）与 Tauri 桌面安装包端到端冒烟（已通过真实 Chromium `tests/host-boot-lazy-browser.test.mjs`、VM `window.__ModuleLoader__` 执行、三端构建护栏及全量仓库 CI 门禁验证）。
- **在 DSH 中打开 StudyHub 学习工作台保持在 6 轮串行脚本加载内，并进一步减少首屏静态加载体积。** 开始确认、模型配置标题与草稿轮次摘要等轻量共享辅助逻辑已与重型界面模块解耦，不再引入额外的首屏依赖波次。未验证：全仓完整测试套件与 Windows 宿主运行时。
- **使用频率记录的快捷键采集与中英文文档现已与限时模考及输入法规则对齐（#2271）。** 在限时模考页（`exam`，该页中 `A` 用于选择选项 A 且 `A`/`S` 均不触发全局快捷键）按 `A` 或 `S` 不再误记为 `shortcut.autopilot` / `shortcut.resume`，输入法组合态事件（`isComposing` / `keyCode === 229`）会被忽略，`docs/usage-frequency.md` 与 `docs/usage-frequency.zh-CN.md` 也已同步将 `S`、`A` 范围限定为限时模考页以外的页面，同时保留 `?` 与 `Ctrl K` / `⌘K` / `/` 为任何页面。未验证：真实浏览器/桌面窗口中的交互式模考流程与全仓库测试套件（`node scripts/test.mjs --fast`）。
- **修复 StudyHub TUI 宿主未接入语义检索运行时（`retrievalRuntime`），导致已安装的检索扩展在终端版与桌面版行为不一致的问题（#2262）。** 当桌面版独立目录或共享 `DSH_HOME` 中已安装 `studyhub-retrieval` 扩展时，`createTuiHost` 现在会与桌面端一致地按需懒加载并拉起伴学检索进程，消除永久显示「工具缺失」的问题，恢复提供方切换、索引覆盖与构建、连通性测试、扩展重启、模型镜像地址热重启以及 `dispose()` 清理退出能力，同时保持冷启动零子进程开销。未验证：Windows/macOS 打包端真实人工交互与全仓库测试套件；已通过基于真实 stdio MCP 模拟服务的 TUI 一致性、宿主、设置、守卫及 lint/typecheck/build 测试验证。
- **新增运行时视觉网关车道、步骤标签白名单、共享配额路由与构建任务 `degradeToText` 运行时控制（Refs #2177）。** `gateway-policy.js` 在 `MODEL_LANES` 中新增 `'vision'` 车道并放行视觉步骤标签（`assetId`、`visionTier`、`page`、`imageCount`、`imageBytes`）；`gateway.js` 与 `gateway-model.js` 支持 `visionRoute`、`contentParts` 与 `imageDetail` 透传，在 `agent-required` 叠加多模态请求时显式抛出 `execution-mode-unsupported` 而不再静默降级，并支持注入可选 `budgetGuard`（超限抛出 `VISION_BUDGET_EXCEEDED`）；`resources.js` 将 `'vision-triage'` 与 `'vision-deep'` 纳入 `HOST_ATTEMPT_ROUTES` 以复用共享 permit 池与冷却逻辑；四个资料构建任务（`course-book-build`、`course-outline-build`、`exam-blueprint-build`、`companion-lesson-build`）开启 `capabilities.set: true` 并接入 `createVisionControl`，在保持无视觉默认路径零变化的前提下支持实时切换 `degradeToText` 并发布 `detail.vision`。
  - 未验证：端到端奢侈视觉提取链路与前端界面控制（留待 Phase 0.3–3 后续 PR）、真实宿主多模态 `429` 配额耗尽（已通过 mock 与单元测试夹具验证）以及全仓库测试套件（`npm test`）。
- **对齐桌面版模型/推理强度文档、`study-cli.mjs --help` 与 `study-coach-team` 技能契约。** 更新 `docs/desktop.md` 与 `docs/desktop.zh-CN.md`，补全内置 OpenCode Go 预设与界面可直接选择的 CLI 推理强度档位（`codex` 支持 `low`/`medium`/`high`/`xhigh`，`agy` 另支持 `max`）；更新 `scripts/study-cli.mjs` 的 `--help` 提示，补齐 `pack` 的 `--include-mastered` 与 `--raw <field>` 参数说明；同步更新 `skills/study-coach-team/SKILL.md` 中的 `STUDYHUB_LIBRARY`、直接学习库 `<cwd>` 识别、`~` 路径展开以及 `study.voicePack` 的 `banter?` / `includeMastered?` 参数。
  - 未验证：全仓库测试套件与真实 Windows 桌面端界面渲染（已通过实时防漂移单测、`study-cli` 子进程契约测试、ESLint、测试审计、文件行数守卫与变更日志校验）。
- **加固版本安装包下载的断流恢复、限流退避与取消清理。** `downloadReleaseBytes` 现会拒绝缺少匹配 `Content-Range` 的 `206 Partial Content` 响应（取消响应体并从第 0 字节干净重试），在 `429`/`503` 响应中遵循 `Retry-After`（支持秒数与 RFC 9110 HTTP 日期并受上限约束）且取消所有非成功响应体，在下载被取消时立即清理退避定时器，并为响应流增加逐块空闲超时（`idleTimeoutMs`）以便半开连接卡死时及时中断并通过 HTTP Range 续传。未验证：未在真实 GitHub CDN 断流环境下实测；已通过单元测试与 C59 反向变异验证。
- **修复 TUI `AssistantPanel` 英文模式下多处硬编码中文文案、拼接缺空格与全角标点问题（#2289）。** 将 `AssistantPanel` 的双语文案与格式化逻辑抽取至 `packages/studyhub-tui/src/shell/assistant-panel-copy.ts`（使 `AssistantPanel.tsx` 从 2077 行净减至 2024 行），补全了 `enter_guided`、`write_confirm`、`pick_error_reason`、取消操作、模型不可用、流式忙碌提示、AI 报错 `[P]` 兜底、复制失败提示与刷题上下文栏的英文文案，修复了模型未配置提示与备选方案之间缺少空格及英文模式下混用全角标点（`：`、`（）`）的问题，将 `[A]` 备选指令在英文模式下本地化为 `open settings` / `show stats`，并按栏宽分层渲染 `[c/C/y]Copy` 提示以避免 `120x36` 标准分栏截断。
  未验证：全仓库测试套件（`node scripts/test.mjs --fast`）、真实 DSH 桌面端终端会话与真实上游 AI 流式调用。
- **终端版设置快捷键、帮助面板与命令行文档已和实际操作对齐。** 在终端版按 `?` 打开帮助时，设置分组现在会列出模型页快捷键（`1: m`、`1: e`、`1: a/t/s`、`1: Ctrl+S`）、配置损坏时按 `R` 备份重置以及标明页签的工作区快捷键，内置教程也补上了 `codex` 命令行入口；按键速查表、完整使用教程与说明文档同步补齐了在线拉取模型、思考强度调节、全部 9 套模型预设（含 OpenCode Go）、设置第 3 页「复习与出题」名称，以及短命令行参数（`-r`、`-p`、`-v`、`-h`）、默认条数与常用环境变量说明。未验证：在真实物理终端中连接外部在线接口或本机模型命令行的端到端交互。
- **学习库事件订阅链路在弱网、离线与瞬断场景下不再高频重试或泄漏连接。** Web/DSH 长轮询（`library.events.wait`）现已补齐有界指数退避（2s–30s）、离线暂停与恢复联网即时唤醒、`STUDY_OWNER_ONLY` / HTTP 403 永久止损，以及异常空响应/非推进瞬时响应退避防护；桌面端 SSE 订阅统一取消非 OK 响应体、在 `finally` 中安全释放 reader 并为未闭合缓冲设上限、避免 HTTP 200 瞬断清零退避，并为握手挂起补充 `connectTimeoutMs` 超时恢复。未验证：未在桌面端或 DSH 宿主窗口中手工点验；已通过确定性单元测试、既有同步与桌面测试、类型检查及 lint 验证。
- **大文件分页原 PDF 在弱网失败后可正常恢复，且 I/O 阻塞具备明确超时上限（#2283）。** 分块脚本加载、字节范围/单页读取或 I/O 超时失败时，界面会立即卸载已失效的渲染器并停止无限加载转圈，区分永久性文件拒读（加密、单页过大、超过 2 GB，不提供无效重试）与可重试的网络/超时错误并提供「重试」以重建渲染器；同时消除 I/O 等待期间的 25 ms 高频定时器空转，改为 250 ms 粗粒度检测与 15 秒连续 I/O 超时上限。未验证：未在桌面宿主窗口中手工点验；已通过确定性单元/组件测试与 ESLint 验证。
- **修复 TUI 设置页 `ModelsTab` 无法将已保存的 `agy`/`codex` CLI 思考强度与模型重置回「自动 (auto)」和 CLI 默认模型（`''`）的问题（#2291）。** 草稿同步现仅在配置首次加载或已保存字段实际变化时更新，不再把清空后的本地草稿弹回旧值；CLI 模型列表补齐与桌面端 `DesktopCliCard` 一致的「使用 CLI 默认模型」选项，保存与连接测试请求均原样保留 `''` 而不再回退到已保存模型或首个探测模型。未验证：未连接真实 `agy`/`codex` 二进制及全仓库 `scripts/test.mjs`；已通过基于真实 `createTuiHost` 与 `desktop.json` 的 Ink 虚拟终端交互测试、桌面端 `cli-draft.js` 一致性测试、TUI 类型检查/lint/构建与仓库守卫检查。
- **修复 `host-query-store` 与双语阅读 `useBilingual` 在弱网乱序下的过期响应覆盖、长会话缓存无界增长及文档切换定时器泄漏（#2298）。** 为 `ui/host-query-store.js` 引入 `storeEpoch` 与条目级 `version` 守卫，使 `setQueryData()`、`refreshQuery()`、`invalidate()` 与 `resetHostQueries()` 立即废止更早的在途请求并丢弃其迟到结果与错误，同时为无订阅空闲条目增加 LRU 上限淘汰（`MAX_CACHED_ENTRIES = 128`，永不淘汰有订阅者或在途条目）。为 `ui/document-preview/translation/useBilingual.jsx` 的 `send()`、`remove()`、`undo()`、`loadJobs()` 及批量/术语表异步回调补充 `contextEpoch` / `targetSeq` 代际守卫，`send()` 的 `finally` 仅清理匹配当前 `requestId` 的句柄以保障并发翻译时 `cancel()` 有效，并在切换文档/目标语及卸载时同步清理撤销定时器、请求映射、`seen` 与任务列表。
  - 未验证：全仓库测试套件（`node scripts/test.mjs --fast`）及真实 DSH 桌面宿主与远端大模型调用（已通过确定性竞态回归测试、Chromium `wave4-host-query`、既有双语阅读/设置套件、`client.workspace <= 6` 波次校验、C59 反向变更验证、ESLint、类型检查、依赖图、测试审计与变更日志校验）。
- **英文模式下终端核心学习界面、错题导出与全局操作报错兜底不再混出中文。** 复习页批改与费曼复述报错徽章、模考错题选项对比标记、备考重点与冲刺清单题量标签、知识树节点题数以及课程切换/新建/刷新/示例载入失败兜底提示现已统一跟随界面语言与 ASCII 模式显示。未验证：全仓测试套件、真实终端 PTY 交互与浏览器界面。
- **新增奢侈视觉双控池、fail-closed 资产缓存、流式 OOXML 提取器、文档源句柄及桌面端视觉资产端点与看图器（Refs #2177）。** `lib/vision/ports.js` 声明纯单向接口契约（`ImageSignalPort`、`PageRasterPort`、`VisionAssetStorePort`）与 `VISION_ERROR_CODES`；`lib/vision/vision-pool.js` 实现 `createVisionPool`（并发槽位 + 16 MiB 在途字节双控信号量、空闲快通防死锁、遵循 `Retry-After` 的 AIMD 退避、`createBreaker` 熔断抛 `VISION_CIRCUIT_OPEN` 与 `watchSilence` 看门狗）；`lib/vision/asset-cache.js` 经 `lib/atomic-json.js` fail-closed 管理 `DSH_HOME/study/cache/vision/<sha16(root)>` 512 MiB LRU 缓存（损坏抛 `CORRUPT_IR_CACHE` 并生成 `.corrupt-*` 备份）；`lib/vision/extractors/zip-stream.js` 基于尾部 EOCD 实现 `>40 MiB` OOXML 单条目流式解压并遵循 `lib/office/zip.js` 防炸弹与 ZIP64/路径穿越拦截；`lib/contexts/materials/original-file.js` 新增 `openDocumentSource`；`local-server.mjs` 新增 `isVisionAssetPath` 与 `GET /api/vision-asset/:kind/:sha256`（常量时间 `X-Study-Token`、`realpath` 锁定、大小上限与 `detectRasterImageMime` 魔数复验）；`open-external.mjs` 新增 5 重门禁 `openCachedImageAsset` 并经 `process-runner.mjs#spawnDetached` 启动。
  - 未验证：端到端奢侈视觉提取与前端界面控制（留待 Phase 0.4–3 后续 PR）、真实远端多模态模型请求、Windows/macOS/Linux 桌面环境真实拉起系统看图器（已通过注入 `spawnDetached` spy 与本地回环 HTTP 单测验证）以及全仓库测试套件（`npm test`）。
- **终端版诊断命令（`--doctor`）与首次启动台现在与 `agy` CLI 同样识别并展示 `codex` CLI。** 运行 `studyhub-tui --doctor`（含 `--json` 与 `--ascii` 输出）会同步探测并报告 `PATH` 中的 `codex`；当本机已安装或启用 `codex` 时，首次启动台的状态行、登录提示与模型配置入口也会准确显示 `codex`，不再误报未检测到 `agy`。未验证：Windows 真实环境下的已登录 `codex` CLI 交互运行（已在 Linux 下通过模拟可执行文件与窄屏渲染测试验证）。
- **统一桌面版、TUI 与 `study-cli` 的学习库路径波浪号 `~` 展开行为（#2299）。** 在 `lib/runtime/dsh-home.js` 中抽取共享的 `expandHomePath`（由 `resolveDshHome`、`scripts/study-cli.mjs` 与 `packages/studyhub-desktop/adapters/storage/config-store.mjs` 复用，并同步镜像至 `packages/studyhub-tui/src/host/dsh-home.ts` 供 `tui-host.ts` 处理 `--root`），使 `STUDYHUB_LIBRARY`、`desktop.json` `libraryRoot`、`saveLibraryRoot` / `binding.set` 与 TUI `libraryRoot` 均基于 `home` 展开 `~`、`~/...` 与 `~\...`（完整保留 `.dsh-study` 工作区解包与 `configPath` 包含校验），不再在当前工作目录下创建字面量 `~` 空库或拒绝桌面设置中的 `~/...` 路径，同时继续拒绝普通相对路径与 `~otheruser/...`。未验证：Windows/macOS 打包后桌面应用真实窗口交互及全仓库测试套件。
- **模型重试、首块对冲与推理强度查表缓存在弱网和取消场景下现已正确传播中止、遵守 `Retry-After` 并限制内存增长（#2307）。** `modelReasoning` 在调用方中止时立即退出而不污染并发共享查表，`host-model` 删除重复的 `lightEfforts` 缓存并复用 `modelEfforts`，同时为 `refusedEfforts` 增加 256 条 LRU 上限。`withModelRetry` 现已补齐预中止快速失败、有上限的 `error.retryAfterMs` 遵守与有界抖动，并在 `models.js`、`audio-import.js`、`audio-review.js`、`rubric-grading.js` 中全链路透传 `signal`；`hedgeFirstChunk` 支持调用方中止清理定时器与在途请求并捕获同步异常，避免取消后仍触发重复对冲请求。未验证：真实 DSH/桌面端在线模型会话与完整 11 分钟全仓测试；已通过弱网回归单测、既有重试与推理强度测试、lint、typecheck、lib-graph 与构建验证。
- **修复桌面版清除已保存的 OpenAI API Key 时强制劫持 CLI 模式的问题（#2313）。** 在 `DesktopOpenAiForm` 点击「清除已保存的密钥」时，改为调用独立的 `clearOpenAiKey` 动作（仅发送 `{ openai: { apiKey: '' } }` 且不注入 `mode` 字段），避免把正在使用的 `agy` / `codex` CLI 模式静默改写为 `mode: "openai"` 并破坏桌面版与 TUI 共享的 `desktop.json` 生效模型；同时保持 `W1-09` 表单内联报错、仅清除按钮显示忙碌状态以及对极简 `actions` 桩对象的向后兼容。未验证：打包后桌面端真实窗口交互及全仓库测试套件。
- **实时课堂采音在弱网下能立即停止并及时释放浏览器音频资源。** 音频上传失败或触发背压上限时会立刻中止队列中积压的分片，不再让 `stop()` 长时间卡在死链请求后面；延迟返回的会话读取与并发的暂停/开始/停止不再覆写当前实录或把麦克风留在静音/`busy` 锁死状态；Worklet 的 Blob URL 会在加载完成后立即回收，停止或超时时同步解绑并关闭消息端口。未验证：未在真实桌面浏览器中进行数小时弱网实测；已通过确定性弱网单元测试与既有实录采音回归测试验证。
- **修复 StudyHub TUI 按键单消费契约、作用域屏蔽与 `/model` `codex` 文案漂移（#2316）。** 在 `src/input/global-router.ts` 中基于 `PAGE_REGISTRY` 抽离单一事实源 `GLOBAL_PAGE_LEAVE_KEYS`，并拆出 `document-reader-keys.ts` 使 `DocumentReader` 所有已处理按键均返回 `true`、过滤 `Ctrl`/`Meta` 组合键（避免 `ask-view` 按 `Ctrl+F` 翻页误触 `f` 存闪卡）、子视图按 `Backspace` 正常返回阅读页并在 `ask-view`/`translate-view` 屏蔽非保留离页键与 `/`（同时保留 `r`/`q`/`?`）；`BookView` 由 `BASE_CLAIMED_KEYS` 派生 `REBUILD_CLAIMED_KEYS` 以在重建态继续声明 `'/'`；`ExamRunner` 在笔试/案例/口试全部模式下屏蔽 `GLOBAL_PAGE_LEAVE_KEYS`；`CommandPalette` 的 `/model` 中英标签与搜索词补齐 `codex`；同步更新 `docs/KEYBINDINGS.md` 与 `docs/GUIDE.md` 并补充行为级防漂移测试。未验证：全仓库 12 分片全量测试套件与真实 Windows PowerShell 人工交互会话；已通过针对性 TUI 单测与 Ink 渲染测试、TypeScript 检查、ESLint、C59 反向变异验证与仓库门禁脚本。
- **快捷键速查和双语说明已对齐阅读器、复习全书与交互伴学的实际快捷键。** 按 `?` 打开快捷键速查时，练习区现在会显示 `⌘Z` 撤销，复习全书会显示 `Ctrl+F / ⌘F` 在书里找，阅读资料也会列出 `Ctrl+F / ⌘F` 文内查找、`Alt+←` 跳回刚才的位置、`Alt+T` 翻译选中文字或当前段以及 `Alt+Enter` 标为「已重读」（且只在用得到的页面显示，不会把阅读器快捷键列进复习全书或模拟考试）；交互伴学页里的 `?` 面板同步补上了 `PageDown` 和 `PageUp` 翻页键；中英文说明也一并补齐了上述快捷键以及原页预览、放大图片的 `PageUp / PageDown` 与 `+ / = / - / 0` 缩放键。未验证：在真实浏览器或桌面端窗口中实际按键操作。
- **终端“添加考纲重点”与本地资料导入现已统一展开 `~` 并基于当前工作目录解析相对路径。** 抽出单一宿主路径模块 `local-path`（提供 `cleanPathInput`、`expandHomePath`、`resolveLocalInputPath`）并由 `importLocalSource`、`AddFocusModal` 与 `path-complete` 共同复用，使 `~/...`、`~\...`、带引号路径与 `./...` 相对路径均按 `process.cwd()` 解析，同时保留 `AddFocusModal` 图片兜底暂存目录位于 `<libraryRoot>/studyhub-work/focus-intake/` 下。未验证：全仓测试套件、真实 Windows 宿主机文件系统与桌面端界面。
- **JSON 题组导入主会话合约与中英双语文档现与运行时行为保持一致。** 修正了 `libraryContracts.imports` 中 `draft.import` 的参数签名（改为 `title?` 而非 `folder?`），补充了 `open` 与 `task` 双题型的 `rubricCriteria` 自动推导（省略 `marks` / `rubric` 时自动补齐）及保留可选字段（`marks`、`focus`、`difficulty`）说明，对齐了判断题别名归一化、代码围栏（```` ``` ```` / `~~~`、`json` / `jsonc`）与单反斜杠 LaTeX 转义修复说明，并消除了中英文文档中关于主对话 `deck.import` `draft: true` 的前后矛盾，同时新增了行为与动态防漂移测试（#2332）。未验证：未在浏览器界面里手动走查「创建题组」导入页签。
- **功能引导（Feature Tour）现已在居中模态步骤锁定键盘焦点、避免在弹窗内按 Escape 误关底层对话框、分层隔离提示/浮层按键并补齐中文输入法组字守卫（#2333）。** 在带全屏遮罩的无锚点居中步骤上，引导卡片现设置 `aria-modal="true"` 并通过可复用的 `focus-trap.js` 辅助函数将 `Tab`/`Shift+Tab` 焦点限制在卡片内（带高亮锚点的步骤仍保持 `aria-modal="false"` 以确保目标控件可访问）；挂载于 `<Dialog>` 内的引导步骤会拦截 `Escape` 并阻止事件冒泡，关闭引导的同时不会误关底层对话框；当界面存在可见的工具提示、弹出框、菜单、下拉选择或内层对话框时，`Escape` 会优先让位给顶层浮层，避免单次按键同时关闭多层界面；此外，引导键盘快捷键（`Escape`、`ArrowLeft`、`ArrowRight`）现会在中文（CJK）输入法组字期间（`isComposing` / `keyCode === 229`）保持静默。未验证：真实 VoiceOver/NVDA 读屏实测、桌面端/DSH 浏览器手工点验与本地全仓库测试套件运行。
- **TUI 题组操作中心（`DeckOpsModal`）现在会在导入提交时按 AI 归档建议传递合并目标（`into: mergeTargetId`），并在修改文件路径或覆盖课程时自动清除过期合并建议（#2334）。** 将 JSON 校验与 LaTeX 转义修复、归档建议横幅格式化、课程变更清理及 `deck.import` 参数组装等纯逻辑抽离至 `packages/studyhub-tui/src/views/library/deck-ops-import.ts`（使 `DeckOpsModal.tsx` 行数显著低于基线）。当用户确认 `draft.import.propose` 且建议合并的目标为当前文件、当前课程下的普通未归档题组时，提交导入会向 `deck.import` 传递 `into: proposal.mergeTargetId`，将题目直接并入目标题组而不再重复创建同名外新题组；修改文件路径（含 Tab 补全）会立即清空过期建议，将课程覆盖为其他课程时会立即从横幅与提交参数中清除旧课程的 `mergeTargetId`（与桌面端/网页端 `ui/JsonImport.jsx` 保持一致）。
  - 未验证：全仓库测试套件（`node scripts/test.mjs --fast`）及真实远端大模型调用（已通过 TUI 构建、类型检查、ESLint、变更日志校验、`deck-ops-import.ts` 单元测试、真实后端 + Ink `DeckOpsModal` 行为测试、文件行数护栏、ASCII 纯净检查、P2 额度审计与 C59 反向变更验证）。
- **精简 StudyHub Desktop 与 Spring 打包运行时依赖体积，减少 110 MiB（-87.9%）（#2336）。** 安装包与运行时分发不再附带服务端未使用的原生画布二进制、仅限浏览器端使用的 PDF 查看器构建产物、源码映射与类型声明文件，将打包后的运行时依赖从 125.1 MiB（2,942 个文件）降至 15.1 MiB（935 个文件），缩小安装包并加快解压启动，同时保持 PDF 文本提取、目录读取、PDF 拆分与离线数学公式渲染等功能完整可用。未验证：未在 Linux 环境下执行 Windows `.msi`/NSIS 安装包构建与全仓库测试套件；已通过隔离运行时打包、离线 PDF 与数学公式功能校验、桌面端及文档相关测试与代码规范检查。
- **修复桌面端 Codex CLI 在退出码为 0 且标准输出被截断时静默返回残缺文本，以及仅标准错误输出超限引发误报截断的问题（#2344）。** `process-runner.mjs` 与 `domain/contracts.js` 现已在 `ProcessRunResult` 中与 `truncated` 一并暴露独立的 `stdoutTruncated` 和 `stderrTruncated` 标志；`codex-adapter.mjs` 在 `parseCodexJsonlOutput` 解析失败和解析成功两种路径上均会检查 `stdoutTruncated`（并向后兼容回退到 `truncated`），使标准输出被截断时不再静默返回部分结果而是抛出带 `modelFailure: true` 的本地化截断错误，同时避免仅标准错误日志超限触发误报；若已解析出用量信息，会在抛出截断错误前至多上报一次。未验证：未连接真实外部 `codex` CLI 二进制实测超过 8 MiB 标准输出上限的场景，也未在本地运行全仓库测试套件。
- **终端里挂载本地伴学页和伴学包目录现在支持资料库外的路径与当前目录相对路径。** 在终端交互伴学弹窗按 `i` 输入 `~/...`、带引号或空格的路径、伴学包目录或 `./lesson.html` 等相对路径时，不再被拦截或提示找不到文件，与桌面端保持一致；再次打开挂载弹窗时光标也会回到路径输入框。未验证：Windows 终端下盘符与网络路径仅通过单元测试验证，未在实机 Windows 终端运行。
- **弱网下打开资料现在会保留正文并提供「重试」按钮。** 反链读取失败时不再清空已打开的资料内容；原文件加载超时或中断时，会回退显示已保存的文字，并给出清晰提示与「重试」按钮（不再显示原始报错），在没有原文件时避免下载出损坏文件，同时加快了大份 PDF 与文档的打开解码速度、减少页面卡顿。未验证：未在真实浏览器与桌面端手动开启弱网限速进行实测，仅通过自动化界面测试验证。
- **减少 StudyHub 桌面端与终端界面冷启动时的冗余模块加载，加快首屏就绪速度（#2358）。** 将纯 JSON Schema 拆分到 `lib/contexts/materials/schemas.js`，避免 `lib/runtime/builtins.js` 在冷导入阶段连带拉取材料、生成与质检等重型运行时模块；在首次 `snapshot` 时通过可失败放行（fail-open）的记忆化预检探针，在无待恢复任务时跳过加载 `audio` 与 `generation` 上下文，同时让 `study.v1:state.read` 与 `backup.inspect` 直接加载 `lib/contexts/study/active-attempts.js`、`coach.activity` 与 `coach.status` 通过 `lib/contexts/coach/status-view.js` 读取（不再提前加载完整 `study`/`coach` 上下文），并将 `lib/audio-upload.js` 的加载限定到实际使用上传的动作（`audio`、`system` 的 `backup.upload.*` 与 `library` 的 `restore`）。未验证：Windows 打包安装包的真实冷启动耗时及本地全仓库测试套件。
- **优化持续集成测试分片均衡与调度顺序，零删减、零弱化任何测试用例（#2362）。** 分片时为独占单核运行的滚动预算测试按实际占用的并发槽位计权，避免快速批量测试插队抢占重型浏览器测试的启动时机，并基于近期完整构建记录刷新测试耗时权重表，缩小 12 个分片的完成耗时差距。
  - 未验证：本分支在 GitHub Actions 12 分片持续集成流水线中的真实端到端耗时（将在拉取请求构建时实测；本地已通过全部分片、批量调度、权重覆盖、代码规范与守门检查）。
- **加固 MinerU 云端与 Jev 客户端的出站 HTTP 安全边界（#2364）。** `lib/contexts/audio/mineru-api.js` 与 `lib/jev.js` 现强制启用 `redirect: 'error'` 并直接拒绝 HTTP 3xx 重定向响应，不再重试也不会把 `Authorization` 密钥或请求正文转发到重定向目标。MinerU 的预签名 `upload()` 与 `download()` 在发起 `fetch` 前会校验服务端返回的传输地址，对非本机端点拒绝非 HTTP(S) 协议、内嵌凭据、明文 `http://` 降级以及回环/链路本地/内网 IP 目标（含 IPv4 映射 IPv6 字面量）。MinerU `download()` 在处理无 `Content-Length` 的分块响应时改为流式逐块累计字节数并执行 `maxBytes` 上限，超限时立即取消读取流而不把整份响应缓存在内存中。未验证：真实线上 MinerU/Jev 端点及全仓库测试套件；已通过本机 HTTP 重定向与分块下载安全测试、MinerU 云端路由与模块边界测试、ESLint、TypeScript 类型检查、测试审计、文件行数守卫与变更日志校验。
- **消除静态 Web 体验版 8.42 MiB 未引用冗余分块 CSS，并将首屏阻塞 `app.css` 从 948.9 KB 降至 1.2 KB（#2366）。** `scripts/build-demo.mjs` 现通过 `uiStylesheetsAsText` 插件（复用 `scripts/build.mjs` 的 `stylesheetText`）将 `ui/**/*.css` 以压缩 UTF-8 文本导入，仅保留 `web-demo/banner.css` 输出为 `app.css`；`web-demo/main.jsx` 按与 `ui/desktop.jsx` 一致的层叠顺序通过 `useComponentCss(GLOBAL_CSS, 'study-demo-globals')` 注入 6 份全局样式表，懒加载视图继续由 `useInjectCss` 按需注入。静态体验版总产出减少 8.42 MiB 原始体积（-36.2%，消除 67 个未引用的 `chunks/*.css`）/ 1.24 MiB gzip（-17.3%），首屏传输（`app.css` + `app.js` 静态闭包）减少 608.3 KB 原始体积（-9.4%）/ 70.9 KB gzip（-3.3%）。
  - 未验证：线上静态托管部署与 11 分钟全量测试套件（`node scripts/test.mjs --fast`）；已通过 `tests/demo-build.test.mjs` 体积与行为守门测试、C59 反向变异验证、无头 Chromium 首屏与懒加载路由真实渲染检查、ESLint、类型检查、lib-graph 与仓库质量守卫验证。
- **修复 `study-cli.mjs` 助手安全边界绕过，并在两个助手入口间统一边界校验与工作区路径收敛（#2374）。** 在 `lib/assistant-boundary.js` 中新增按需懒加载的共享辅助函数 `checkAssistantBoundary` 与 `scopeAssistantArgs`，同时接入 `scripts/study-cli.mjs` 与 `lib/index.js`（`runStudyTool`）。CLI 调用现已将 `workspace`/`startFolder` 锚定到宿主工作目录并强制 `fromPanel: false`，阻止 `companion.attach` 借助伪造参数污染 `<library>/companions/trusted-roots.json`，拦截 `companion.compile` 与 `skeleton.diagram.attach` 的外部路径读写，将 `audio.import` 相对路径按 `--cwd` 解析，并结合已保存的学习者设置校验 `mineru.import`、`mineru.retry`、`job.control` 重试与 `live.start`（遇到损坏或更新版本的 MinerU 设置时默认回退为 `local` 拒绝云端上传）。
  - 未验证：全仓库测试套件（`node scripts/test.mjs --fast`）及真实 Windows/macOS 交互环境（已通过真实子进程 CLI 安全回归测试、`assistant-settings-boundary`、`lib-top-level`、`lib-graph`、`architecture-boundaries`、`runtime-lazy-boot`、ESLint、类型检查、测试审计与变更日志校验）。
- **桌面版与 TUI 冷启动改为按需加载仅在具体操作时使用的宿主、检索与更新模块。** 启动导入 `lib/host.js`、`packages/studyhub-desktop/adapters/retrieval/runtime-ports.mjs` 与 `packages/studyhub-desktop/application/desktop-host.js` 时，不再静态拉入助教、看板、伴学、音频扫描、聚焦图片、骨架图、笔记本、更新安装与检索扩展安装/客户端模块，首次调用对应动作时再按需加载。未验证：未在 Windows 打包版 Tauri 安装包或真实 DSH 窗口内实测冷启动。
- **对齐 TUI `ModelsTab` 的 OpenAI API 密钥清除与 `providerId` 推导行为以保持与桌面端一致（#2381）。** 在 TUI `ModelsTab` 中新增 `[x] 清除密钥` 操作并采用两步清除：当存在未保存的暂存密钥草稿时，首次按 `x` 仅清空草稿而不改写已保存配置；无草稿时按 `x` 会提交不带 `mode` 字段的 `openai: { apiKey: '' }`，从而保留当前生效的 `agy`、`codex` 或 `openai` 模式；若密钥来自环境变量则会阻止清除并提示对应变量名，同时遵守 `configProblem` 保存保护。此外，编辑 `baseUrl` 后在保存配置与连接测试时均会通过 `matchPresetByBaseUrl` 重新推导 `providerId`（非空且未匹配预设时回退为 `custom`），与桌面端保持一致。
  未验证：本地未针对真实外部 OpenAI 兼容接口端点进行实时连接实测，也未运行全仓库测试套件。
- **收紧 StudyHub TUI 冷启动静态依赖闭包并启用保留标识符的压缩（#2382）。** 将不依赖 `charts.ts` 的壳层基础组件拆至 `src/components/shell-chrome.tsx`（`Badge.tsx` 保持完整重导出兼容），新增懒加载包装 `src/shell/CommandPaletteOverlay.tsx` 将 `CommandPaletteFrame` 与 `TextInput` 移出首帧闭包，在 `src/App.tsx` 中改为缓存按需动态加载 `tui-prefs` 与 `tui-usage`，并在 `packages/studyhub-tui/scripts/build.mjs` 中启用 `minifyWhitespace` 与 `minifySyntax`（保持 `minifyIdentifiers: false` 以保留可读堆栈与导出标识符）。
  - 未验证：全仓库完整测试集与人工交互终端巡检（已通过 `cold-start-closure-budget.test.mjs`、`perf-budget.test.mjs`、`packaging-smoke.test.mjs`、`ascii-full-sweep.test.mjs`、`p4-file-line-limit-guardrail.test.mjs`、类型检查、ESLint 与 C59 反向变异验证）。
- **统一终端界面本地路径与自定义主目录中的波浪号（`~`）展开规则（#2398）。** 终端命令、自定义学习库路径和本地文件输入现共用同一套主目录展开逻辑，并在传入空白主目录时安全回退到系统用户主目录，确保各个界面与命令行选项对 `~` 路径的处理行为一致。
  - 未验证：全仓库测试套件与真实 Windows/macOS 交互运行（已通过终端界面类型检查、构建、完整终端界面测试套件、桌面端与主目录路径一致性回归测试、模块边界检查、ESLint、测试审计与变更日志校验）。
- **延迟加载首页条件面板、拆分纯函数导出泄漏、清理非首屏样式与桌面端配置/升级模块，进一步缩减双端首屏静态闭包体积（#2388）。** 将首页条件面板（`HomeActivity`、`HomeDrafts`、`FirstRunLine` + `useFirstDeck`、`CourseCompanionsBar`）收拢至按需动态块 `ui/study-map/LazyHomePanels.jsx`；拆分 7 处纯辅助函数（`activeJobOf`、`draftWork`、`canPublishAtOnce`、`appendFocus`、`refKey`、`isEarnedLevelClimb`/`nextDueGap`、`WorkspaceNote`）并在原模块保留 re-export；在 `useReviewSession.js` 中按需动态导入 `sound-effects.js`；将 `.deck-case-mark` 由 `ui/case-study.css` 迁至 `ui/study-map/catalog.css` 并移除 `ui/StudyMap.jsx` 对整份案例样式的静态导入；移除 `ui/desktop.jsx` 遗留的 `audio-dashboard.css` 静态导入，并将桌面端 `DesktopModelSetup` / `DesktopUpgradeGuide` / `DesktopLibraryNotice` 放入按需动态块 `ui/desktop/lazy-parts.jsx`。实测 DSH Host 首屏 `client.workspace` 实际下发体积由 1,800,236 B 降至 1,560,103 B（-234.5 KB / -13.3%）、gzip 由 646,200 B 降至 561,716 B（-82.5 KB / -13.1%）、分块由 147 降至 134、模块由 540 降至 501 且保持 6 波次；StudyHub Desktop 首屏 `desktop.js` 由 2,066,596 B 降至 1,748,776 B（-310.4 KB / -15.4%）、gzip 由 670,245 B 降至 574,897 B（-93.1 KB / -14.2%）、分块由 148 降至 139、模块由 559 降至 504。
  - 未验证：真实 DSH 宿主安装环境（`npm run qa:dsh`）、打包后 Tauri 桌面端真机冷启动耗时及全仓库测试套件（`npm test`）。
- **生成任务失败或暂停翻译恢复失败不再永久卡死同一学习库的后续任务队列（#2396）。** 当学习库中的生成或翻译任务失败，或暂停的翻译任务在重新规划阶段因章节结构变更、取消或保存暂停检查点而中断时，系统会隔离队列链中的异常拒绝、按当前任务实例安全清理完成状态并及时释放队列准入租约，使同一学习库中后续排队的出题、补充、修复、发布与翻译任务能够继续执行，也不再产生未处理的拒绝报错。未验证：连接真实外部模型服务的桌面端/TUI 多任务实时联调，以及本地全仓测试套件。
- **TUI 看板存储（`tui-board.json`）不再覆写不可读或更高 schema 版本的文件，强制恢复前备份失败会中止写入，并兼容带 UTF-8 BOM 的合法 JSON。** 行为与 `tui.json` 和 `tui-usage.json` 的持久化护栏保持一致。未验证：未在原生 Windows 主机上实测文件锁（`EBUSY`），当前在 Linux 上通过 `EISDIR`、POSIX `EACCES` 与故障注入 `fsOps` 覆盖。
- **修复 TUI 分步出题路径应用步骤时的跨文档串页与题数被就近取整的问题。** 此前从 `GeneratePathModal` 应用步骤时仅传递纯页码范围并将题数就近吸附到 `[5, 10, 15, 20]` 预设，导致多文档场景下混入其他文档的同页码页面并改写本地或 AI 建议的精确题数；现已为每个步骤保留精确 `sourceIds` 与精确题数，并在预估和提交出题时严格生效，按 `[n]`、`[p]`、`[Space]`/`[a]` 或 `[c]` 手动调整时自动清除步骤覆盖。未验证：未在真实交互终端中手工点验；已通过单元测试与虚拟 TTY PTY 回归测试验证。
- **修复 `packages/studyhub-tui/scripts/run-tests.mjs` 过早调用 `process.exit(...)` 导致管道 `stdout` 尾部截断的主干 CI 阻塞（#2402）。** 将显式文件与目录发现两条 `--list` 输出路径改为 `writeStdoutLines` 显式排空标准输出（同时安全处理 `EPIPE`），并将全部退出分支统一改为设置 `process.exitCode` 后正常返回，避免 Linux 管道非阻塞写入在缓冲排空前被强制终止而丢失尾部测试文件。同步在 `packages/studyhub-tui/tests/r2-p2-win-env-shard.test.mjs` 新增回归测试，覆盖真实测试目录连续 5 次 `--list`、600 个显式路径与 1,200 个文件（>64 KiB 管道缓冲）的 `STUDYHUB_TESTS_DIR` 列表场景。
  未验证：全仓库测试套件（`node scripts/test.mjs --fast`）及原生 Windows/macOS CI 运行器（已在 Linux 本地通过 `r2-p2-win-env-shard.test.mjs` 连续 10 次通过、`run-tests-quarantine.test.mjs`、TUI lint/typecheck、根仓库类型与门禁检查及 C59 反向变异验证）。
- **新增分片 `visualIr` 存储契约、独立视觉急停开关与 `v5.6.5` 零泄漏便携配图备份协议（Refs #2177，Phase 0 PR 0.4）。** 新增纯叶模块 `lib/vision/schema.js`（单源 `VisualIrPageV1` / `CardFigureRefV1` / `PortableFigureAttachmentV1` 校验、防 48 字符截断碰撞的 26–28 字符 `visualIrPageId` 与 `schemaVersion > 1` 前向拒写守卫）和 `lib/vision/vision-flag.js`（`STUDYHUB_DISABLE_LUXURY_VISION=1` 急停开关），在不抬升 `LATEST_VERSION = 5` 的前提下自动注册 `visualIr` 为 `mode: 'item'` 分片集合，守卫首屏 `snapshot` / `buildRevisionBase()` 排除 `visualIr`，将配图严格嵌套在 `portableMaterials.figureAttachments` 并实现 fail-closed 恢复校验，同时在 `lib/generation-settings.js` 中补齐 `visionMode` / `visionScope` / `visionModel` 默认归一化字段。
  - 未验证：全仓库完整测试集、Web/Desktop/TUI 端构建及 Phase 1–3 提取与界面主链路接入（已通过 `tests/vision-store-rollback.test.mjs`、顶层文件/依赖图/用量护栏、受影响的 runtime/store/library/materials 单测、lint、typecheck 与变更日志检查）。
- **音频断点缓存读取在遇到不可读文件时不再静默跳过，并统一瞬态拒绝重试与对象 JSON 校验。** `checkpoints(dir).get()` 与 `createPipelineCache().cache.get()` 现在共用 `retryDenied`、`parseJsonObject` 和 `unreadableJsonError`，仅将缺失、损坏或非对象 JSON 视为未命中，不可读文件会直接报错中止而不会重跑付费转写或记录无效摘要，同时保留对 UTF-8 BOM 断点文件的兼容。未验证：Windows 运行环境与全仓测试套件。
- **窄屏功能导览的高亮区域不再滑进顶部栏下方。** 在窄窗口（如 420 px 侧边栏）跟随功能导览切换页面时，「设置 › AI 模型」这类较高的区域不再因为切页入场动画或上方内容高度变化而多滚进顶部栏下面，高亮区会稳稳停在顶部栏下方与底部导览卡片之间，也不会拉回用户自己的手动滚动。未验证：Windows 真机字体度量与渲染时序（已在 Linux Chromium 通过慢速入场与上方区块收缩回归测试验证，Windows 环境待 Windows CI 复核）。
- **修复已暂停或已取消的任务在收尾阶段发生错误时导致状态查询与任务列表报错的问题（#2410）。** 当处于暂停（`checkpoint-pause`）或用户取消（`user-cancel`）状态的统一运行时任务在收尾阶段遇到结果呈现错误（`invalid-presentation`）或持久化写入失败（`store-write-failed`）时，`lib/jobs/lifecycle/finalize.js` 现会清理相互冲突的 `endReason` 字段，并规范化强制失败契约上的 `status`、`stage`、`finishedAt` 及已结算状态，使 `wait()`、`status()` 与域级 `list()` 不再抛出 `invalid-contract-reference`，同时也避免将持久化任务的呈现错误误报为 `store-write-failed`。未验证：在真实桌面端或终端界面会话中连接外部大模型服务运行，以及本地执行全仓库测试套件。
- **加固旧版学习库导入器，拦截损坏清单、BOM/非对象 YAML frontmatter、单节点崩溃与异常测验元数据（[#2418](https://github.com/EricWang1358/dsh-web-studyhub/issues/2418)）。** `importLegacy` 现会校验 `study-lib.json` 为合法 JSON 对象（兼容 UTF-8 BOM）、剥离 Markdown UTF-8 BOM 并拒绝空或非对象 YAML frontmatter、将 `nodes/` 单文件异常降级为警告而非中断整库导入、校验测验 `id` 与对象型 `review` 状态，并规范化字符串 `tags` 与非数组 `linked_nodes`。未验证：桌面宿主界面手工点验；已通过 `tests/legacy-import.test.mjs`（含 M1–M6 反向变异证明）与旧库导入集成测试。
- **显著加快 TUI 冷启动速度，并为已配置用户跳过无意义的 CLI 探测。** 启动阶段不再急切调用 `companion.roots.get`（此前会在首屏前提前拉起课程上下文及约 200 个额外模块），将 8 个仅在动作触发时才用到的 Desktop 适配器模块（`agy`、`codex`、`openai`、`candidate-paths`、`process-runner`、`shim-parser`、`retrieval-runtime`、`runtime-ports`）改为首次调用按需加载；已配置 OpenAI 或指定了路径的 `agy` CLI 时跳过全量三端 CLI 子进程探测（仅在需要时预热当前 CLI）；并在 `App.tsx` 中让首屏快照拉取与偏好/用量读取并发执行。未验证：未在 Windows ConPTY 终端中手工交互验证；已通过单元测试、模块隔离回归测试及冷启动基准验证。
- **强制颜色模式（`@media (forced-colors: active)`）下 `SegmentedControl`、`Tabs` 与 `Button`（含 `[data-button-surface]` 与 `.sh-btn--spin-over` 忙碌态）的激活、选中、按下、忙碌、禁用与焦点状态现已清晰可辨（#2409）。** 将 `.sh-seg*` 样式从 `ui/components/components.css` 独立拆分至 `ui/components/segmented.css`（并在 `SegmentedControl.jsx` 中通过 `useComponentCss` 注入），在 `forced-colors: active` 下隐藏装饰性 `.sh-seg__thumb` 滑块，使当前选中项直接使用系统色 `Highlight`/`HighlightText`、未选项保持 `Canvas`/`ButtonText`；在 `ui/components/disclosure.css` 与 `ui/components/segmented.css` 中补齐激活态、自定义子元素配色重置（避免 `--text`/`--text-muted` 等自定义色与阴影在 `Highlight` 背景上泄漏）、焦点环与禁用态（恢复 `opacity: 1` 与 `GrayText`）规则；在 `ui/components/components.css` 中补齐 `Button[aria-pressed="true"]`/主按钮/`[data-button-surface]` 激活态、`:disabled`/`[aria-disabled="true"]` 禁用态（排除 `[aria-busy="true"]`）及 `.sh-btn--spin-over` 忙碌按钮的透明文字与高对比旋转弧线规则。已通过 `tests/a11y-forced-colors-browser.test.mjs` 与 `tests/busy-button-looks-browser.test.mjs` 中的真实 Playwright 浏览器行为测试验证。未验证：真实 Windows 高对比度系统手工点验与本地全仓库测试套件。
- **延迟加载 Web 体验版的伴学编译、首次访问初始化与按动作触发的处理链路，缩减首屏加载体积与启动开销（#2424）。** 通过在构建期预计算示例伴学的元数据与多语言标题，并将伴学 HTML/MathML 编译器、首次访问示例数据初始化以及仅在触发对应操作时使用的传输处理模块改为按需懒加载，显著减少静态 Web 体验版的首屏 JS 体积与启动阶段工作量，同时补充了构建产物依赖闭包守门与懒加载边界行为测试。未验证：静态托管部署环境下的真实浏览器网络瀑布流实测与本地全仓库测试套件。
- **掌握图谱的键盘导航、Escape 收起、焦点归位与读屏播报现已更加可靠（#2423）。** 在热力矩阵中不再拦截带修饰键的浏览器快捷键（如 Alt+左方向键）或输入法组字按键；打开章节详情后，按 Escape 或点击「收起」会先关闭详情并将焦点归还给触发的章节或知识点按钮（同时向已打开的菜单、弹窗和输入法让路，不再直接退出整个图谱视图）；在热力矩阵或层级图谱中再次点击当前章节或知识点按钮均可收起详情，并正确标示按下与关联状态；点击「清除筛选」或「显示全部」后焦点会回到搜索框或筛选栏，并礼貌播报筛选后的章节数量；章节详情内每条知识点的「去练」「继续」「去出题」「打开书页」按钮现已带上对应知识点名称，方便读屏区分。未验证：未在真实桌面端或浏览器中配合 VoiceOver/NVDA 等读屏软件进行手动点验。
- **加固 `audio.json`、`jev.json` 与 `marker.json` 的持久化护栏，防止未来版本降级覆盖、吞掉读取错误及畸形字段崩溃（#2430）。**
  - `saveAudioSettings`、`saveJevSettings` 与 `saveMarkerSettings` 现向 `atomicUpdateJson` 传入 `supported: 1`（`[C38]`），遇到更高版本写入的配置文件（`version > 1`）时以 `json-unsupported-version` 快速失败且保留原字节不被覆盖；非对象 JSON 在显式保存恢复前先备份，不可读文件失败关闭不覆写。
  - 新增 `readAudioSettingsSafe`、`readJevSettingsSafe` 与 `readMarkerSettingsSafe`，基于 `retryDenied` + `inspectJsonFile` 区分 `ok`、`missing`、`corrupt`、`unreadable` 与 `unsupported-version`，确保 `version: 2` 字段不会按 v1 泄漏给旧版读取器，并移除 `saveAudioSettings` / `saveJevSettings` 保存后无重试的二次磁盘重读。
  - 修复 `jev-settings` 将数组类型的 `features`/`replace` 展开成数字键的问题，为 `publicJevSettings` 中的 `new URL` 增加畸形地址防护，并阻止 `audio-settings` 将非字符串密钥字段强转为伪造密钥或因非法 `partMinutes` 产生 `NaN`。
  - 未验证：全仓库测试套件与 Windows 真实打包桌面端交互（已通过专项持久化行为测试、audio/jev/marker 相关测试集、ESLint、测试审计、模块依赖图及变更日志校验）。
- **优化桌面端与 TUI 共享冷启动链路（`Store`、任务生命周期、示例学习库与宿主快照路径，#2427）。** 为 `Store.load()` 增加带单调失效纪元的单飞（single-flight）去重，将冷启动 `snapshot` 的分片读取次数从 `2N` 降至 `N`；拆分冷恢复、损坏隔离、备份与回收逻辑到 `lib/runtime/store-restore.js`（`lib/store.js` 由 983 行降至 793 行）；将 `proper-lockfile`、任务生命周期子模块（`lib/jobs/lifecycle/*`）、示例语料包（`lib/sample/{en,zh}.js`）、恢复点模块及 `lib/documents.js` / `lib/runtime/lifecycle.js` 延迟至首次使用时按需加载；新增零拷贝 `StudyRuntime.contextIds()` 并去除 `snapshot` 中重复的 `binding` / `workspaceLibrary` 查询。
  - 未验证：完整 Electron 桌面端交互启动及全仓测试矩阵（已通过独立子进程冷启动基准对比、新增冷启动性能回归测试及 C59 三变异体反证、相关存储/宿主/示例库/运行时/统一任务测试套件、边界/依赖图/文件行数/测试审计/变更日志门禁、ESLint 与类型检查验证）。
- **将 `ui/agent-prompts/desktop-sentences.js` 从 DSH 工作区与桌面端首屏静态闭包解耦并收回延迟分块（#2431）。** 在 `ui/agent-prompts/message.js` 中以 `DESKTOP_TAIL_SENTENCES` 单点维护 3 条桌面端尾行文案（在 `desktop-sentences.js` 中零重复展开），移除 `ui/agent-prompts/say.js` 与 `ui/agent-prompts/message.js` 对 `./desktop-sentences.js` 的静态导入，并由延迟加载的 `ui/agent-prompts/index.js` 向 `sayingFor()` 传入 `DESKTOP_SENTENCES`。实测使 `client.workspace`（`1,525,847` -> `1,517,170` 字节）与 `desktop.js`（`1,818,866` -> `1,810,189` 字节）首屏静态闭包各净减 `8,677` 字节，且 `desktop-sentences.js` 完整保留在延迟 `ui/agent-prompts/index.js` 分块内。
  - 未验证：全仓库测试套件（`node scripts/test.mjs --fast`）与真实 Tauri/DSH 宿主交互运行（已通过闭包护栏、手递手行为等价与桌面端复制文案测试、ESLint、类型检查、依赖图校验、test-audit、replacement-controls、file-size-guardrail 与变更日志校验）。
- **信箱对话框在「全部已读」自动禁用后现已保持键盘焦点，补齐触发按钮 `aria-controls` 与面板 `id` 关联，并通过礼貌实时区域播报未读状态变化（#2429）。** 在 `ui/Inbox.jsx` 中使用 `React.useId()` 生成稳定 `panelId`（打开时在 `.mailbox__toggle` 上设置 `aria-controls={panelId}` 并与 `.mailbox__panel[role="dialog"]` 的 `id` 对应，关闭时移除）；为 `.mailbox__sub` 增加 `role="status"`、`aria-live="polite"` 与 `aria-atomic="true"`；复用共享 `focusQuietly` 处理打开聚焦及未读归零时的焦点接管（当「全部已读」在持焦状态下被禁用时，将焦点平稳移至首个可用 `.mailbox__item` 或 `.mailbox__panel`，不再掉落到 `document.body`，也不触发意外预览浮层拦截 `Escape`），同时不影响单行已读切换按钮自身焦点。已通过 `tests/wp-e-inbox-browser.test.mjs` 中的真实 Playwright Chromium 浏览器测试、`tests/shell-overlays-polish-1963.test.mjs`、`tests/wave1-c-inbox.test.mjs`、`tests/wave4-inbox-preview.test.mjs`、`tests/wp-e-glue.test.mjs`、`tests/client-bundle.test.mjs`、ESLint、TypeScript 类型检查与 `changelog:check` 验证。未验证：NVDA/VoiceOver 实际语音朗读与本地全仓库测试套件。
- **桌面端冷启动及共享 `binding.get` 路径的 CLI 提供商探测（`codex` 与 `agy`）改为并发执行并在启动阶段跳过慢速模型目录拉取（#2432）。** 在 `provider-discovery` 与桌面端 sidecar 中，版本、登录态校验及 Agy 模型探测现已并发运行并在失败时取消其余探针，冷启动预热与共享 `binding.get` 不再执行耗时的 `codex debug models` 网络模型目录请求；后续在缓存 TTL 内打开设置刷新模型时仅按需补全模型列表，不再重复执行版本或认证探测（`tui-host.ts` 独立适配器接线未在本次改动范围内）。未验证：Windows/macOS 打包版桌面端冷启动实测耗时及本地全仓库测试套件。
- **终端界面英文模式下不再在剪贴板回退提示、复习全书弹窗、快捷键提示、错题本公式占位、阅读器与后台任务默认标题及宿主报错中混出中文（#2437）。** 通知历史复制失败提示、复习全书费曼复述与 AI 讲解弹窗的错误徽章、鼠标快捷操作按键名、错题本列表项与同类推荐题中的公式占位符、无标题资料阅读与后台任务的默认标题，以及外部链接校验与取消模型请求时的错误提示现均按当前界面语言显示英文，同时保持中文界面文案不变。未验证：真实交互式终端手工走查与全仓库测试套件；已通过中英双语界面与宿主回归测试、类型检查、构建与代码规范检查验证。
- **加固桌面版错误脱敏与后台任务 / HTTP 500 结构化诊断日志（#2438）。** 扩展 `packages/studyhub-desktop/domain/redact.js`（`redactSecret`、`redactErrorForLog`），补齐对 URL/代理内嵌凭据、敏感查询参数、`Authorization`/`Proxy-Authorization` 与 Basic 凭据、更多 JSON/KV 密钥字段、JWT、Google `AIza` 密钥及常见前缀 API Key（`sk-ant-`、`sk-proj-`、`github_pat_`、`ghp_`/`gho_`/`ghu_`/`ghs_`/`ghr_`、`gsk_`、`hf_`、`xox*`）的脱敏，同时保留普通文本不受误伤。在 Antigravity/Codex 协议与适配器错误链路（`agy-protocol.js`、`codex-protocol.js`、`agy-adapter.mjs`）以及检索 MCP 子进程 stderr/启动失败链路（`mcp-stdio-client.mjs`、`retrieval-lifecycle.js`）统一接入 `redactSecret`。将 `job-executor.mjs` 的同步/异步任务失败与 `local-server.mjs` 的意外 HTTP 500 错误接入基于 `lib/runtime/diagnostic-log.js` 的防抛出结构化脱敏日志，同时保持 HTTP 500 响应体不透传内部错误细节。未验证：真实线上第三方模型端点与全仓库测试套件；已通过 `tests/desktop-error-observability-redaction.test.mjs`、桌面架构边界/后端/检索/加固测试、`tests/lib-graph.test.mjs` 及 ESLint。
- **新增 Phase 0.5 离线视觉 IR 评测框架、量化评分引擎与 6 份合成 CC0 公开数据集（`evals/vision/`、`scripts/eval-vision.mjs`、`tests/fixtures/vision-eval/public/`）。** 实现 CJK 2-gram + ASCII 混合分词与 `>= 0.80` 硬阈值预剪枝 `O(n^3)` 匈牙利节点/有向边对齐、M1–M6 量化指标（`Recall_core`、`Precision_core`、`F2`、10 桶 ECE、`Node_F1`、`DirectedEdge_F1`、`BranchCond_Acc`、`Mermaid_Renderable`、`VHR`、M4 完整性、M5 覆盖增量、M6 含 `reasoningTokens` 的 `NormTok/100p` 与 P95 延迟）、`mulberry32(20261206)` 簇级 Bootstrap 置信区间、三步 `Exp-C` 回退门禁、headless/Playwright 信号提供器、`--dry-run`/`--yes` 零泄露护栏与 `docs/plans/luxury-image-recognition/eval-results.md`。未验证：12 份私密真实课件在真实 VLM API 下的实跑结果（待提供 `VISION_EVAL_API_KEY` 与本地私密黄金集路径后执行）以及全仓测试套件。
- **基于主干 CI 运行 `47737722499` 刷新测试分片权重并补充并行 PR 友好的分片均衡护栏（#2447）。** 使用 `scripts/qa/test-weights.mjs --write --sum` 汇总全部 12 个 Linux 分片的真实耗时工件刷新 `tests/test-weights.json`（覆盖全部 `2022/2022` 个测试文件，未计权文件从 `33` 个降至 `0` 个），将 12 分片有效 worker 耗时极差从 `581.9s`（最重高出均值 `23.84%`）降至 `0.0s`（`0.00%`），4-worker 模拟墙钟极差从 `145.5s` 降至 `43.4s`，并在 `tests/test-runner-ci-sharding.test.mjs` 新增允许并行 PR 增删文件的 `<= 15` 未计权与 `<= 5%` 分片均衡护栏。
  - 未验证：开 PR 前未在本地跑完完整 12 分片 GitHub Actions `verify` 全套（已通过 `test-runner-ci-sharding.test.mjs`、`test-runner-shards.test.mjs`、C59 反向变异证明、ESLint、typecheck、`lib-graph`、`changelog:check`、`test-audit`、`replacement-controls` 与 `file-size-guardrail` 验证）。
- **前端错误提示、崩溃兜底与运行时错误守卫在展示和截断前统一对 API 密钥、Bearer 令牌、JWT 及 URL 凭据进行脱敏。** `safeErrorDetail`、`normalizeThrownError`、`installRuntimeErrorGuard`、`describeModelError`、`describeFailure`、`callErrorText`、`plainAssistFailure` 与 `ModelErrorNote` 现在统一复用 `ui/diagnostic-log.js` 的 `redactDiagnosticSecrets`，先完成错误分类再执行脱敏与截断，避免跨截断边界泄露半截密钥，同时保留原有错误归类能力。未验证：真实第三方模型接口报错场景与全仓测试套件。
- **补齐英文模式下桌面端学习库异常提示、`invalid-library-root` / `link-refused` 错误以及 Web/桌面端 HTTP 413 `payload-too-large` 提示的本地化（#2444）。** 为 `config-store.mjs` 补充结构化 `reasonCode` / `fallbackRoot` 元数据并在 `DesktopLibraryNotice.jsx` 中通过 `en.desktop.json` 本地化渲染（兼容旧版 `problem` 结构）；在 `desktop-errors.js` 中补全 `invalid-library-root` 与 `link-refused` 的英文映射；并通过 `ui/transport-error.js` 共享辅助函数与 `en.shared.json` 统一本地化 `ui/transport.js` 与 `ui/desktop/ipc.js` 的 HTTP 413 提示。
  - 未验证：全仓库测试套件与真实 Windows/macOS 桌面交互（已通过针对性行为与双语一致性测试、架构/打包/词条使用/文件行数守卫、ESLint、类型检查、测试审计与变更日志校验）。
- **裁剪桌面端与 Spring 打包运行时 `node_modules` 中的冗余浏览器、UMD、未编译源码与测试产物（#2445）。** 在 `packages/studyhub-desktop/scripts/runtime-prune.mjs` 中为 14 个运行时依赖（`temml`、`@pdf-lib/standard-fonts`、`@pdf-lib/upng`、`pako`、`minisearch`、`yaml`、`markdown-it`、`entities`、`@deepseek-ai/cordis`、`ts-fsrs`、`jsonrepair`、`schemastery`、`@deepseek-ai/cosmokit`、`cosmokit`）补充精确裁剪规则，同时保留全部双格式包的 Node CJS/ESM 入口并收紧 `tests/desktop-stage-runtime-pruning.test.mjs` 量化与隔离运行时回归守门，使 staged `node_modules` 体积减少 4.09 MB raw（-27.1%）/ 1.32 MB gzip（-25.4%），文件数减少 268 个（935 -> 667）。
  - 未验证：Windows/macOS 平台完整 Tauri/jpackage 原生安装包构建（已通过 `stageRuntime`、`smoke-staged-runtime.mjs`、14 个依赖的隔离运行时实测探针、架构边界、ESLint 与类型检查验证）。
- **桌面端与终端首屏启动更快。** 打开应用或首次加载资料库总览时，不再预先加载音频导入、备份恢复、出题与文档解析等重型模块，并改为并行读取互不依赖的本地状态，大幅缩短首次进入学习页面的等待时间。未验证：Windows 与 macOS 正式安装包在实机冷启动下的完整首屏耗时。
- **加固 TUI 备份导出路径解析的符号链接与悬空链接边界校验。** `resolveSafeBackupExportPath` 现对用户输入路径与默认路径均基于真实路径校验 `<libraryRoot>/backups/` 根目录、中间目录及叶节点，拦截目录符号链接、前缀兄弟目录逃逸与悬空链接；`resolveUniqueFilePath` 改用 `lstatSync` 检测条目存在性，避免悬空链接被误判为空槽位覆盖写入。未验证：Windows 运行环境与全仓测试套件。
- **从工作区首屏 JS 闭包中解耦移除 `ts-fsrs`（约 21 KB）（#2457）。** 将不依赖 `ts-fsrs` 的 FSRS 默认值、权重、设置校验、记忆状态读取及可提取度预测辅助函数抽离至 `lib/contexts/study/fsrs-read.js`，通过 `lib/sm2.js` 保持全部既有导出 100% 向后兼容，并将首屏依赖方（`ui/schedule-settings.js`、`lib/mastery.js`、`lib/evidence/point-evidence.js`、`lib/card-schedule.js`）切换至纯读模块，使 `lib/sm2.js` 与 `ts-fsrs` 仅在按需懒加载的复习/设置分块中加载。
  - 未验证：手工桌面端/浏览器端交互点击演练与全仓库完整测试套件（已通过首屏闭包守卫测试、FSRS 一致性/掌握度/证据/调度设置测试、架构边界与文件体积守卫、ESLint 与类型检查）。
- **在 `scripts/study-cli.mjs` 中按需延迟加载重型运行时模块，缩短 CLI 冷启动耗时（#2458）。** 随桌面端打包的 study CLI 桥接入口现改为从零依赖叶子模块（`lib/contexts/study/voice-handoff-constants.js`）导入语音包帮助常量，并仅在对应命令实际需要时动态加载 `lib/service.js`、`lib/assistant-boundary.js`、`lib/runtime/library-watch.js` 与 `lib/util.js`，消除了 `--help`、`root`、`refresh` 及被拒绝操作对 200 余个模块的预加载，并在非 `pack` 命令中移除对 `lib/contexts/study/voice-handoff.js` 的静态导入。未验证：Windows/macOS 打包后桌面端运行时的真实 CLI 启动耗时及本地全仓库测试套件。
- **音频模型接口错误、`audio.test` 返回结果与持久化任务阶段文本现会在截断前统一脱敏密钥、Bearer 令牌与代理凭据。** 在 `lib/runtime/diagnostic-log.js` 中新增统一的字面量与模式脱敏辅助函数（`redactSecretText`、`redactErrorBody`、`redactTransportError`），并接入 `lib/gemini.js`、`lib/groq.js`、`lib/siliconflow.js`、`lib/audio-messages.js`（`stageText`、`liveFinishFailed`）、`lib/live-finish.js` 以及 `lib/contexts/audio/operations.js`（`audio.test` 及同级错误捕获路径），在去除敏感凭据的同时保留 HTTP 状态码与网络诊断上下文。未验证：全仓测试套件。
- **排队中的网页 Gemini 请求在中止或超时时不再被前置长任务阻塞，同时严格保持单标签 FIFO 互斥（#2464）。** `lib/runtime/web-gemini.js` 中的 `enqueueWebGemini(task, signal)` 现为每次入队分配独立的 `turnDone`/`releaseTurn` 轮次锁并在等待前置任务 `prev` 期间监听 `'abort'` 事件：入队前已中止的信号会立即拒绝（保留包括假值在内的自定义中止原因）且不干扰 `serialTail`；排队期间中止的调用方会立即拒绝并移除 `'abort'` 监听器，绝不执行 `task()`，同时将 `turnDone` 保持未释放直至 `prev` 结算，确保后续排队调用方不会并发抢占当前活动浏览器标签；正常轮到执行时会在 `task()` 启动前移除 `'abort'` 监听器避免泄漏，并仅在 `task()` 的 `finally` 中释放轮次锁。未验证：连接真实 DSH `ask-gemini-mcp` 浏览器扩展的实时会话，以及本地全仓测试套件。
- **消除长笔记、长章节与 AI 解析中 Markdown 行内解析与数学字面量扫描的 $O(L^2)$ 二次方瓶颈（#2465）。** `ui/Markdown.jsx` 改为基于游标位置的全局 `/g` 正则配合单次调用内匹配缓存进行扫描（通过粘性 `/y` 辅助匹配严格保持词边界与负向后行断言的边界一致性），并将角标前末尾字素读取改为基于 `Intl.Segmenter.prototype.segment().containing()` 的 $O(1)$ 实现；`ui/study-media.js` 改为使用粘性 `/y` 正则直接定位代码块、反引号、图片、链接地址与裸 URL，消除尾部切片与非锚定图片全量扫描，并在 `prepareStudyMath()` 中改为分段切片拼接，同时补充了渲染一致性与确定性线性复杂度回归测试（`tests/markdown-linear-parse-perf.test.mjs`）。未验证：所有主题下的真实浏览器交互排版与本地全仓库测试套件。
- **在静态 Web 体验版中按需加载英文 UI 与应用消息词表，缩减首屏加载体积（#2469）。** `scripts/build-demo.mjs` 现通过 `demoEnglishOnDemand` 将英文 UI 语言包目录（`ui/english-catalogue.js` / `ui/locales/en*.json`）与 `lib/application-messages-en.js` 延迟拆分为单个按需加载分块，同时保留 `lib/application-messages.js` 在浏览器端共享，从而从 `app.js` 静态首屏依赖闭包中移除约 1.53 MiB 原始体积（约 533 KiB gzip），使中文访客跳过下载英文词典，英文访客则在 `web-demo/main.jsx` 首次渲染前等待词表加载完成以避免中文闪烁。未验证：静态托管部署环境下的真实浏览器网络瀑布流实测与本地全仓库测试套件。
- **消除 TUI 启动及配置变更时非学习库 `tui:config-changed` 事件触发的冗余 `snapshot` RPC 调用。** `StudyHubTuiApp` 在收到非学习库路径变更的 `tui:config-changed` 事件（如 `auto-probe:agy-selected`、`auto-probe:openai-env-fallback`、未修改 `libraryRoot` 的 `desktop.config.save`）时，改用轻量 `syncBindingAndConfig()` 仅刷新 `desktopConfig`、`binding.get` 与 `snapshot.modelReady`；同时保留已保存界面语言与默认启动语言不一致时的本地化 `refreshSnapshot()` 刷新，并在 `binding.set`、`desktop.library.confirm` 或 `libraryRoot` / `binding.root` 实际变更时执行完整 `refreshSnapshot()`（#2468）。
  - 在 `tui-startup-snapshot-dedup.test.mjs`（100 ms 模拟快照延迟、2 ms `binding.get`）实测：同语言启动 + `auto-probe:agy-selected` + `desktop.config.save` 的 `refreshSnapshot()` 调用次数由 3 次（300 ms 模拟 RPC）降至 1 次（104 ms 模拟 RPC）；跨语言启动（已保存 `en` 对比默认 `zh`）+ 两次非学习库配置事件由 4 次（400 ms）降至 2 次（204 ms：首次启动 + 本地化刷新，后续配置事件 0 次额外快照 RPC）。
  - 未验证：未连接真实 Desktop sidecar 或在 Windows ConPTY 终端中进行交互式启动实测；已通过 Ink 组件与宿主回归测试（`tui-host-lazy-boot.test.mjs`、`tui-startup-snapshot-dedup.test.mjs`、`host.test.mjs`）、eslint、test-audit 与 changelog 检查。
- **终端界面（TUI）宿主动作错误格式化器不再在提示条与通知中泄露原始密钥、令牌或 URL 凭据（#2471）。** `packages/studyhub-tui/src/host/sample-actions.ts` 中的 `localizeBackendError`、`errorMessage`、`tryAction` 与 `HostActionError` 现统一复用并补强 `packages/studyhub-tui/src/runtime-errors.ts` 中的 `redactRuntimeSecrets`，对字符串、`Error` 对象、嵌套 `.error`/`.message`、共享引用与自环 `details` 及 `JSON.stringify`/`String` 兜底输出中的 Bearer 令牌、`sk-`/`AIza`/`gsk_` 密钥、JWT、URL 凭据与查询参数密钥、以及驼峰和 JSON 内嵌凭据（`accessToken`、`refreshToken`、`clientSecret`、`privateKey`、`token`、`apiKey`）进行脱敏，同时完整保留常规错误文案、非敏感键（`maxTokens`、`courseKey`）与错误码。未验证：桌面宿主实时手工点验与全仓完整测试套件；已通过新增行为测试、TUI 冒烟测试、类型检查、ESLint、changelog 检查、test-audit 与 replacement-controls 验证。
- **校验 `lib/index.js`（`study_workspace`）中的 `payload_json` 必须为普通 JSON 对象。** `runStudyTool` 现在会拒绝非字符串输入及非对象 JSON（`null`、数组、原始值）并抛出明确的 `Error`，避免触发未捕获 `TypeError` 或继续执行后续动作，同时将未传入、空串或纯空白 `payload_json` 统一回退为 `{}`，与 `scripts/study-cli.mjs` 保持一致。未验证：全仓测试套件与 Windows 运行环境。
- **修复统一运行时生命周期中的两处取消/暂停竞态问题（#2478）。** `lib/jobs/lifecycle/attempt.js` 中的 `cancelBeforeStart` 现将 `finishLogical` 包裹在 `try/finally` 中，确保即便取消终态持久化写入失败也能清理定时器、记录 `settledIso` 并完成物理句柄结算，避免 `cancelOwner()` 与 `dispose()` 死锁；`lib/jobs/lifecycle/settlement.js` 同步清理 `work.settled` 并规范化 `durabilityError`。`lib/jobs/lifecycle/run.js` 中的 `runAttempt` 在 `admit()` 完成前已收到暂停或取消请求时，不再将状态覆写回 `running`，而是保留 `pausing`/`cancelling`。未验证：在真实桌面端或终端界面会话中连接外部大模型服务运行，以及本地执行全仓库测试套件。
- **MinerU API 错误消息与任务状态诊断现会脱敏非精确匹配的上游凭据与令牌。** `lib/contexts/audio/mineru-api.js` 中的 `redact()` 在移除精确 `secret` 后、`clip()` 截断前复用 `lib/plain-reason.js` 的 `redactSecrets`，使 `MineruError.message` 与 `status().errMsg` 即使在未传入 `secret` 时也能脱敏代理凭据（`https://user:pass@...`）、查询参数/请求头 API Key、`Bearer` 令牌、JWT 与 `sk-` 密钥。未验证：真实 MinerU 线上接口请求与全仓测试套件。
- **加快 TUI 交互式冷启动速度（#2484）。** 在 `studyhub-tui` 启动阶段并行加载宿主/App 模块与 React/Ink 界面依赖，同时保持 `--help`、`--version` 与快速子命令零额外开销，并确保早期取消或启动失败时安全释放宿主资源。未验证：未在 Windows Terminal 或 macOS 真实终端窗口中手工交互启动；已通过单元测试、冒烟测试与 Linux 独立子进程冷启动计时验证。
- **新增确定性行为回归测试套件，全面加固评分量规判分、自动量规失效、订正封顶、FSRS 落盘保护与前置学分结算逻辑（[#2488](https://github.com/EricWang1358/dsh-web-studyhub/issues/2488)）。** `tests/rubric-grading-invariants.test.mjs` 针对 `lib/rubric-grading.js` 与 `lib/contexts/study/correction.js` 覆盖了仅片段作答（`fragmentsOnly`）评分封顶、`derivedCriteria`/`keepAutoRubric` 校验与写一次防篡改失效、空卷 `gradeCase` 短路跳过模型调用、`rubricInput`/`entryOf` 守卫、`commitRubricGrade` 摘要校验/幂等/过期快照（`staleSnapshot`）/用时统计/队尾重试边界，以及 `settlePrerequisiteCredit` 的学分发放、抑制与安全撤销语义。未验证：连接真实大模型的端到端判分运行，以及本地全仓库测试套件。
- **终端界面（TUI）未命名资料回退文案在英文模式下现已本地化为 `'Untitled'`（#2494）。** `packages/studyhub-tui/src/views/sources/source-helpers.ts` 中的 `baseNameOnly` 与 `groupSourcesFromSnapshot`、`packages/studyhub-tui/src/views/library/deck-manage-model.ts` 中的 `sortAvailableSupplementDocs` 以及所有 TUI 视图调用方（`SourcesView`、`GenerateView`、`CompanionsModal`、`DeckManageModal`）现统一传入 `lang`，对空标题或纯空白标题通过 `t(lang, '未命名资料', 'Untitled')` 解析，避免英文模式下泄露 `'未命名资料'`。未验证：桌面宿主实时手工点验与全仓完整测试套件；已通过新增行为与 Ink 视图回归测试（含 `[C59]` 变异验证）、source key 对齐测试、DeckManageModal 回归测试、TUI ESLint、TUI 类型检查、changelog 检查与 `test-audit` 验证。
- **减小首屏静态包体积，同时保持任务跳转、资源地址打开与划线补题提醒一致。** 将 `sources-organize-signal` 从 `ui/use-material-classify.js` 拆出，将 `sessionFileAddress` 从 `ui/document-preview/selection.js` 拆出，在 `useSelectionNotices` 中将 `ui/document-preview/selection-job.js` 改为按需动态导入，并将印章样式拆入 `ui/hand-off/seal.css` 以保持工作区加载器不超过 6 个依赖波次，使 DSH 工作区和桌面端首屏静态闭包均不再包含 `use-material-classify`、`material-folders`、`selection` 与 `selection-job`。未验证：真实 DSH/桌面端运行时启动与全仓测试套件。
- **把量化 CPU 性能闸的测量窗口从 4 个 GetProcessTimes tick 提到约 26 个，让它在负载高的机器上不再假红（#2497 后续）。** `tests/perf-gate.test.mjs` 的 Windows 模拟分支把真实 `process.cpuUsage()` 量化到 15.625ms tick，原来只测 64ms 窗口，多出一个 tick 就会读成 9.6 倍、越过 9 倍预算，导致 `main` CI 红、所有未合 PR 跟着红。现在窗口改成 400ms（批量上限提到 1,000,000，微秒级调用也能填满），断言、参照与 4 倍负载都没有放宽。
  - 未验证：没有在真实 Windows 硬件上验证；该分支本身就是在 Linux runner 上模拟 tick 量化。

## 5.6.5 — 2026-12-05

- **修复 320 px 窄屏与 200% 缩放下五处界面的横向溢出与截断（#2036）。** 收紧课程范围选择器宽度与网格列宽，修复模拟考试（案例分析卷）、备考补习、课程总纲伴学栏与旧总纲重建按钮、课堂实录本机引擎安装行（`<= 480 px` 换行）、学习库主会话交接按钮，以及设置 › 资料解析与检索扩展中的大文档卡片与 Marker 折叠说明，并补充真实 Chromium 回归测试（`tests/compat-320px-zoom-extended-browser.test.mjs`）。未验证：实体手机设备与原生桌面宿主内嵌视图上的人工目视检查。
- **畸形 DOCX 列表编号、大纲级别与跨列合并单元格不再导致卡死、内存溢出或误判损坏。** `lib/office/markdown.js` 中的 `letters` 与 `roman` 现会规范化非有限数、负数、小数与超大数值（`markdownTable` 同步改用归约求最大列宽以避免大表格展开栈溢出）；`lib/office/docx.js` 现会跳过越界的 `w:lvl` 定义、将段落 `w:ilvl` 钳制在 `0..8`、限制 `w:start`（`1..1,000,000`）与表格单行列数上界（`w:gridSpan` 与单行总列数上限 `256`），并忽略负数或非有限的 `w:outlineLvl` 以免 `String.prototype.repeat` 抛出 `RangeError`。未验证：11 分钟全量测试套件（`node scripts/test.mjs --fast`）及真实宿主端到端导入冒烟（`npm run qa:dsh`）；已通过 DOCX/Office/LaTeX 定向测试、ESLint（`--max-warnings=0`）、类型检查、`lib-graph`、`test-audit` 与 `changelog:check`。
- **顶栏、信箱面板、下拉菜单和侧栏折叠项看起来更安静、更一致。** 顶栏的环境状态只用细边框，只有出问题时才变成黄色或红色；信箱的未读角标变小、不再抢眼，每封信把类型、学习集和时间放在一行，「标为已读」更低调，「全部已读」也不再像一个链接；下拉菜单里高亮的选项不再带粗边框；侧栏的折叠项统一用同一个箭头图标，展开时会转向；书桌音景的播放按钮在两种状态下都用同样的低调样式。未验证：没有在手机、平板或高对比度主题上看过真实截图，也没有用读屏软件试过。
- **补齐任务卡片操作与课程守则保存的异步失败防护。** 修复 `CompactJobCard` 归档、停止、主按钮及次级链接操作（含撤销失败本地化提示与 `false` 返回值判断）和 `CourseRuleConfirm` 保存及关闭回调在同步异常或 Promise rejection 时未捕获、缺少错误提示及忙碌态锁死的问题，增加进行中防重入与卸载保护并在失败后释放状态以支持重试或取消。未验证：完整 DSH 宿主 Webview 内的真实浏览器点击。
- **整理并合并了内部重复的通用辅助函数，界面与学习功能行为保持不变。** 将多处重复的错误构造、文本截断、JSON 对象解析与数值范围限制逻辑统一归并到现有共享模块并补充行为测试。未验证：完整浏览器端到端测试套件与真实在线模型或语音转写接口调用。
- **一次生成里作为重复题合并掉的题目，现在都会指向最终留在题组里的那道题。** 之前遇到重叠的同考点分组，或跨段去重后被留下的那道题在后续同考点合并里又被合并掉时，记录里的覆盖指向可能落在一道已经删掉的题上。现在会顺着合并链指向最终留下的题目，未受影响的段落保持不变。未验证：用真实模型完整跑一次出题，仅通过自动合并测试验证。
- **桌面版冷启动分段耗时采集与两条最慢链路优化（#2009）。** 新增纯领域冷启动阶段计时器与无隐私泄露的 `Boot timing` 诊断行（并支持 `STUDYHUB_BOOT_PROFILE=1` 侧车日志），将 `sidecar.mjs` 改为先监听本地回环端口并立即完成 `{"port":N}` 握手、再并行加载重型运行时模块（实测同负载下握手耗时由 8,217–9,100 ms 降至 924 ms，进程内监听中位数 104 ms），并将前端启动改为并行执行 `loadBootstrapInfo` 与 Tauri 事件监听、调用零扫描 `desktop.boot`（消除挂载 `<App>` 前 2,316–7,395 ms 的阻塞式 CLI 探测；`codex` 模式下 `binding.get` 改用单提供方 `scanProvider('codex')` 避免等待 `agy`）。
  - 未验证：本机未安装 `cargo` / `rustc`，未本地编译或运行 Rust/Tauri 原生窗口二进制与 `cargo test`。
- **畸形或超大规模的转换后 PDF 文档不再引发内存溢出、长时间卡死或未捕获的运行时异常。** `parseConvertedDocument` 现会校验 Docling 表格尺寸（超出 `MAX_TABLE_DIM`/`MAX_TABLE_CELLS` 时抛出 `ConvertedDocumentError` 中止导入），过滤非对象 `table_cells` 并在缺失或为空时安全回退读取 `data.grid`，强制正整数 1-based 页码（将从 `0` 开始的 `<!-- page: 0 -->` 标记统一平移为 1-based），限制嵌套递归深度（`MAX_DEPTH`），拦截原型链 `$ref` 键与负数标题层级，限制总页数上界（`MAX_PAGES`），并用线性循环、`Set` 查找与原地追加替换易栈溢出的扩展运算符最值及平方级 `skippedPages`/块拼接循环。未验证：完整全量测试套件（`npm test`）及真实宿主端到端导入（`npm run qa:dsh`）。
- **桌面版可为 OpenAI 兼容模型选择推理强度。** 模型和服务商支持时，模型设置表单会显示可用档位。未验证：所有兼容服务商的实际请求。
- **长对话里也能直接接着问。** 在「围绕本题接着问」面板里滚动旧消息时，输入框和「发送」按钮留在可见区域。窄窗口以及界面缩放到 175% 和 200% 时也可使用。未验证：在已安装的桌面应用中连接真实模型对话。

网络较慢时，桌面版下载检索扩展可能超时。发布页提供 Windows 检索扩展压缩包及其 SHA-256 校验值。

发布验证范围。体验通道连续使用满一天，以及使用真实学习库和模型的整套回归，均未验证。

## 5.6.4 — 2026-12-05

- **输入「下一步」就能继续带学。** 界面会立即打开下一步，本步记为跳过。未验证：所有实际模型的带学回复措辞。
- **每日学习笔记不再被反复改写，合并后的笔记也会保留卡片所属的题库。** 同一天、同一门课里自动命名的多份“学习笔记”草稿合并时，现在合并一次就会稳定下来，不会在每次同步时再重新合并；合并进笔记的卡片也会保留原来的题库。只是改标题的笔记也不会再被反复判定为“需要合并”。未验证：只用构造的笔记数据跑过自动化测试，未在真实、碎片很多的笔记库上长时间同步验证。
- **本地预览、命令行工具、本地转写、桌面实时同步与检索扩展在遇到异常时不再静默崩溃或白屏，而是给出清晰且脱敏的错误提示。** 缺少构建资源时本地预览页会显示带「重新加载」按钮的提示而非白屏；本地转写、命令行工具与检索扩展出错时会可靠释放后台资源并隐藏密钥/口令。由于检索扩展文件已更新，升级后设置页会提示更新检索扩展。未验证：真实 DSH / 桌面端运行环境及真实 Windows 下的 `study-cli` 启动路径（Windows 路径兼容使用注入 `realpath` 测过）。
- **导入包含长串连续空格或制表符的 PowerPoint（`.pptx` 与 `.ppt`）演示文稿时，不再因正则表达式二次回溯而卡顿。** `.pptx` 与 `.ppt` 的幻灯片标题及正文段落换行规范化已改为线性时间实现，同时保持完全一致的空白裁剪与换行输出。未验证：在打包桌面版或 DSH 插件界面中交互式导入真实 PowerPoint 文件；`markdown.js` 中的公共表格单元格格式化逻辑本次未改动。
- **PPTX 视觉幻灯片的降级与识图提醒现会在出题、任务与草稿页面清晰可见（#2080）。** 出题任务快照与 `jobContract.detail` 现会完整保留 `vision`、`visionWarning`、`detail.vision` 与 `detail.warnings`，日志区补齐 `vision-unsupported`、`vision-partial` 与 `vision-enriched` 的中英文案；任务详情与草稿顶部提醒区会直接展示视觉识图降级/部分完成提示，出题页在选中含图片/公式的 PPTX 且当前模型不支持看图时也会提前提示切换视觉模型或导出 PDF 再导入。未验证：在真实浏览器中连接远程不支持看图的商业模型接口的端到端点击流程。
- **补齐十处核心交互的无障碍地标、开关状态、实时播报与减弱动态保护（#2023）。** 为固定侧栏地标补充无障碍名称，为时序图播放和加入复习全书按钮补充 `aria-pressed`，为易混概念揭晓、伴学解惑栏、本文疑问遮罩、同类题列表及专注计时懒加载触发按钮补充 `aria-expanded` / `aria-haspopup`，为 PDF 转换分段状态与课堂实录翻译状态补充礼貌实时播报区域（`aria-live="polite"` / `role="status"`），并在图谱与内联苏格拉底样式中响应 `prefers-reduced-motion: reduce`。未验证：在真实浏览器中结合 NVDA、VoiceOver 或 JAWS 的实际读屏播报节奏。
- **收敛 36 个库模块中的 5 组重复工具函数。** 将 `sha256Json` 与 `shortSha1Json` 收敛至 `lib/shared/hash.js`，将 `objectSchema`、`say`、`written` 与 `formatRequestPrompt` 收敛至 `lib/contexts/generation/shared.js`，保留已有公共重导出并补齐行为测试，不改变任何既有行为。
  未验证：全仓完整测试套件（`node scripts/test.mjs`）及 Electron/浏览器端到端界面测试；已运行新增工具函数行为测试、边界/模块图/顶层计数/变更日志/测试审计/类型检查/ESLint 与相关非浏览器领域测试。
- **学习工作区首次打开更快。** 课程设置、添加资料、新手引导、快捷键帮助、交接面板和首页的书籍计划列表，改为打开时才加载；使用中文界面时不再提前准备英文文案；「下一步」建议和日期显示在每个页面上的计算量也更少。未验证：打包后的 DSH 桌面端与慢速网络下的首次打开耗时。
- **生成动手任务的验收标准时，不再因为编号重复、空白条目或异常分值而导致校验失败或串项批改。** 以前模型写出重复编号、漏写编号、夹带空白条目，或给出非有限数值与过小分值时，可能出现两条标准共用同一个编号、空白条目挡住纯文本评分标准的兜底拆解，或者单条分值变成零或无效数值。现在每条有效标准都会保留互不重复的编号和正数分值，条目全部无效时也会回退到纯文本评分标准。未验证：未在网页版或桌面版里用真实模型触发异常格式生成。
- **导入含超长空白字符序列的 `.tex` 文件时，LaTeX 解析不再出现卡顿。** 将 `stripComments`、`convertList` 与 `extractLatex` 中的二次回溯正则替换为线性时间实现的 `trimLineEnd` 与 `\s+` 归并，并保持输出完全一致。未验证：仅使用构造的 60 KB 空白输入与现有 LaTeX 导入测试验证，未在真实超长 `.tex` 论文手稿上验证。
- **桌面端和 TUI 都能从题目直接进入「围绕本题接着问」。** 同题对话可以接着问，错因小检查和分步带学仍可单独打开。TUI 聚焦助手时会给回复正文留出空间。未验证：所有模型的回复风格和所有终端主题。
- **合并或拆分题组、以及合并课程时，课程学习方法阶段范围、互动伴学、课程术语和学习笔记中的引用链接现在会同步更新到迁移后的题目。** 学习方法阶段会自动跟随整组迁移或按知识点拆分后的题组，互动伴学关联题目和课程术语在合并遇到题目编号冲突时也能准确重映射且不丢失，学习笔记中的引用链接（含带特殊字符的编号）迁移后仍可正常跳转，并在追加问答笔记时避免重复写入。未验证：在真实桌面端或 DSH 宿主界面中交互式执行题组/课程合并并点击笔记引用链接。
- **桌面端在短窗口里会定位到追问输入区。** 错因小检查作答后会标出你的选择和正确答案。未验证：所有显示缩放比例和输入法。

发布前用真实学习库的副本复测了 Windows 桌面端 420×740、1280×900 及 TUI 67×20，模型回复使用固定样例。未验证：体验渠道满一天实际使用，以及最终构建上的真实模型回复。

## 5.6.3 — 2026-12-04

- **资料预览、学习笔记与复习全书首次打开更轻量。** 打开资料预览时不再提前加载完整阅读器、公式渲染和长文排版资源；打开「学习笔记」或「复习全书」时，编辑器、笔记阅读器和「导出复习全书」弹窗改为按需加载，同时精简了 Markdown 编辑器中用不到的网页与脚本语法包，完整保留加粗、斜体、行内代码、保存快捷键、撤销重做与明暗主题切换。未验证：真实 DSH 桌面端打包安装与 macOS/Windows 各浏览器下的中文输入法实测。
- **延迟加载重型依赖并消除首屏提前拉取（#2050）。** 服务端与桌面端 sidecar 启动路径不再静态加载 `temml`、`parse5` 与 `markdown-it`，`Select` / `Combobox` 在首次交互前不再提前拉取 `@base-ui/react` 弹窗分块，无公式的复习全书导出不再拉取 KaTeX 字体分块。
  - `lib/daily-recap.js` 的每日总结摘要提取改用零依赖首段纯文本提取；`lib/contexts/materials/files.js` 与 `lib/companion-template/mathml.js` 改为首次调用时通过 `createRequire` 延迟加载 `parse5` 与 `temml`，同步 API 与输出保持不变（`scripts/build-demo.mjs` 在浏览器体验版打包时静态内联 `temml`），并在 `tests/perf-budget.test.mjs` 与 `tests/bundle-heavy-deps-lazy-coldstart.test.mjs` 中加固冷启动与静态闭包预算。
  - `ui/components/Select.jsx`、`ui/components/Combobox.jsx` 与 `ui/components/combobox-impl.jsx` 在首次激活前仅渲染无障碍 `TriggerShell`（保留 `id`、`aria-*`、`disabled` 与隐藏表单输入），支持 `pointerdown` 预取与已加载实例直接复用，加载期间保留触发按钮焦点、切换至真实实现时恢复焦点、支持 `Escape`/失焦取消及加载失败重试（不新增构建分块）。
  - `ui/book/book-html.js` 移除对 `study-math-render.js` 的直接静态导入，改为仅在正文渲染出 `class="katex"` 公式时动态导入并内联字体样式，无公式导出跳过字体分块加载。
  - 实测 `esbuild` 前后体积对比（raw / min / gzip）：`lib/index.js` 静态闭包 `9,991.6 KB` raw / `4,932.6 KB` min (`1,650.5 KB` gz) → `9,006.8 KB` raw / `4,497.3 KB` min (`1,524.7 KB` gz，减少 `984.8 KB` raw / `435.3 KB` min / `125.8 KB` gz)；`lib/service.js` `9,700.0 KB` raw / `4,760.0 KB` min (`1,586.7 KB` gz) → `8,715.2 KB` raw / `4,324.7 KB` min (`1,460.6 KB` gz，减少 `435.3 KB` min / `126.1 KB` gz)；桌面 `sidecar.mjs` `10,219.6 KB` raw / `5,016.4 KB` min (`1,677.2 KB` gz) → `9,234.8 KB` raw / `4,581.1 KB` min (`1,551.3 KB` gz，减少 `435.3 KB` min / `125.9 KB` gz)；`Select`+`Combobox` 首屏挂载拉取的 `@base-ui/react` 分块 `179.6 KB` min (`63.5 KB` gz，3 个分块) → `0.0 KB`（0 个分块）；`ui/book/book-html.js` 静态闭包维持 `490.9 KB` min（`ui/markdown-page.js` 仍静态依赖 KaTeX），无公式导出时跳过的 `math-data` 字体分块由 `341.7 KB` min (`255.1 KB` gz；宿主分块 `342.4 KB` min / `255.7 KB` gz) 降至 `0.0 KB`。
  - 未验证：未在打包后的桌面安装版（Electron/Tauri 真机冷启动）中进行端到端实测。
- **桌面版「设置 → 学习库与模型」不再在扫描本机 CLI 时整块空白，「一键启用」也不再长时间只转圈锁死界面。** 进入模型设置时会立即展示配置区与可读的扫描状态，后台刷新期间继续保留已有结果和编辑中的草稿，并对扫描完成、超时和失败给出明确反馈与重试入口；点击「一键启用」后，配置写入确认即立即显示生效模型并恢复控件可用，页面状态刷新改为独立后台提示，保存自动发现的 CLI 路径不再误触发重复探测，同时防止重复写入与重复扫描。未验证：真实 Windows 桌面端窗口及真实 `agy` / `codex` 可执行文件运行环境。
- **撤销任务进度、再删除或搁置其中的卡片后，今日计划不再出错。** 当天计划里的某个任务在你已标记完成更多卡片之后又变小，计划记录可能前后矛盾，导致当天或第二天的计划操作失败；现在会让记录的进度保持一致。未验证：完整全量测试套件（`npm test`）和在真实应用里的手动操作；已用新增的自动化测试覆盖当天、次日和空任务的情况，并通过了代码检查、类型检查、更新日志检查、测试审计和构建。
- **上传截断或畸形的语音回答 WAV 录音时，不再崩溃或把损坏音频送去转写。** `wavPcm` 现会校验 Buffer 类型、`fmt ` chunk 边界、采样率/声道数/位深正值与整字节对齐及有限时长；`transcribeClip` 会对格式无效的录音返回明确的格式提示并删除已上传文件。未验证：只用构造的截断与畸形 WAV 缓冲区做过测试，未在真实浏览器录音中断场景下验证。
- **再把五组只检查源码文本的测试改成了实际渲染与交互行为验证。** 资料列表与导入入口、各类弹窗与悬停提示、阅读器浮层与顶层菜单、分段切换控件键盘导航以及做题页辅助工具文案，现在都会真实渲染组件并触发交互来验证行为，不再匹配源码文字。未验证：真实浏览器、DSH 和桌面版中的实际交互。
- **StudyHub 终端版修复刷题切换、命令搜索和窄屏显示。** 结束本轮弹窗可暂离并保留进度。已有续练时，回车会打开选中的题组。命令面板加载时也可以输入。阅读器会完整显示页码和状态，复习队列分别显示原题和再练的进度，窄屏学习库也能看到题量分布。未验证：macOS 原生终端渲染。
- **桌面端与学习服务冷启动更快，重型模块按需加载。** 打开桌面应用和启动本地学习服务时，不再在启动阶段一次性加载各类后台任务、文档解析和扩展功能模块，而是等到真正用到对应功能时再按需载入，同时保持所有功能入口立即可用并记录启动耗时统计。未验证：Windows 与 macOS 打包桌面端安装包的实机冷启动耗时。
- **桌面端和 TUI 可直接配置 OpenCode Go。** 填写具备 Go 权限的 API Key 后，可以拉取、筛选并选择模型 ID。已有的 Go 接口会自动识别，密钥按保存的地址隔离。未验证：macOS 原生终端渲染。
- **带学会接着你的话讲。** 可以直接追问、请它讲解或换个例子。同一步可以分几句答，补上要点就能继续。未验证：真实模型回复和原生桌面界面。

验证说明：本次已检查 Windows 和 Linux 归档，并实测 OpenCode Go 连接。尚未做完整一天的体验通道观察。

## 5.6.2 — 2026-12-04

- **交互伴学的图内分数标签能看懂了。** 阈值和标记里的分数会显示成 `1/x` 这样的写法，分子或分母有多项时会保留括号。此前导出的伴学页需要重新编译后才会更新标签。未验证：真实 DSH 和桌面版窗口，以及真实模型生成的伴学课。
- **检查或导入损坏的 M4A、AIFF 录音时，不再崩溃或误报 0 秒与无穷时长。** 当 M4A 文件在头信息处截断、带有未知的版本号，或 AIFF 文件里的采样率无效时，StudyHub 会把时长记为未知并回退到按文件大小判断，不再因未捕获的错误中断。未验证：只用构造的损坏 M4A 和 AIFF 文件做过测试，未在桌面版或 DSH 里用真实损坏录音验证。
- **修复了部分 WebM 和 AIFF 录音时长读错的问题。** 有的 WebM 文件用 7 或 8 个字节写时间刻度，之前会被截短，让 1 分钟的录音被算成不到千分之一秒；遇到损坏或无穷大的时长、采样率数字时，也可能被误判成「超过 8 小时」或「0 秒」，而不是按「读不出时长」处理。现在这些文件能读出正确时长，读不出时也会安静按未知时长处理。未验证：各类录音软件或编码器导出的真实 WebM 和 AIFF 文件，以及在桌面版或 DSH 界面里实际导入这些文件（只用测试里构造的音频字节数据核对过）。
- **加固本地转写引擎安装包的解压校验，异常归档不再半途落盘。** 解压本地转写引擎下载包时，现在会在写入首个文件前完整校验所有条目路径（含首段上级目录穿越、目录项、空字符/控制字符及文件与目录路径冲突）、归档头校验和与八进制字段、截断数据流、悬空扩展头以及扩展头体积上限；遇到损坏或异常归档会直接按校验失败中止，不会在目标目录留下残留文件。未验证：在 Windows 或 macOS 上在线下载并解压真实远程引擎安装包。
- **同步目录挂载型交互伴学的学习疑问与反馈时，不再静默清空已有记录、沿符号链接写到授权目录外、漏存单条反馈，或把已解决条目意外重开。** 当伴学目录里的反馈路径为符号链接、暂时无法读取、超过安全体积上限、来自更新版本格式，或在文件损坏但无法先留备份时，同步现在会直接中止并保留原有记录；向全新伴学目录提交单条反馈时会正常写入本地，对已解决条目只补充备注或处理说明时也会保持“已解决”状态，除非明确重新打开。未验证：在 Windows 与 macOS 的打包桌面版或 DSH 插件界面中交互触发伴学反馈同步。
- **修复备份恢复、幻灯片导入、CSDN 公开主页关联与本地设置的跨平台及离线兼容问题。** 分片上传恢复备份、读取 Marker 程序设置与任务归档时不再被 Windows 编辑器附带的 UTF-8 BOM 破坏；导入使用反斜杠关系路径的幻灯片文稿时可正常解析页面与备注；离线或请求超时时，公开主页检查与文章匹配会给出清楚的手动关联提示，而不再直接抛出底层网络异常。未验证：在 Windows 本机使用真实导出的幻灯片文件以及在真实断网环境下访问 CSDN 线上主页。
- **导入 Word 和 PowerPoint 资料时对特殊或损坏文件的处理更可靠。** 压缩包注释里带有特殊标记字节的文档，以及内部小流长度未按 64 字节对齐的旧版幻灯片现在可以正常打开；截断、越界或包含循环引用的损坏文件会立即识别并报错，不再误读或空转。未验证：在真实第三方办公软件导出的大量现网样本上的导入表现（当前仅使用构造的二进制容器样本验证）。
- **导入 Word 和 PowerPoint 文档中的数学公式时不再因特殊字符、定界符、修订记录或箭头分组而报错或丢项。** 含百分号、货币符号、反斜杠或注释文本的公式，全角与非标准括号、分段函数、极限与三角函数名、修订插入与内容控件内的公式项，以及上下箭头分组符都能正确转换为可渲染的公式。未验证：在 macOS 或 Windows 桌面端 Word/PowerPoint 中现导出的真实大文档（仅在合成文档包与公式渲染器上完成验证）。
- **导入 LaTeX 资料时完整保留标题公式、关系对齐、复杂表格与多层嵌套标题。** 导入 LaTeX 文档后，文档标题中的数学公式、自定义宏和行内代码不再被破坏或泄露占位符；带关系符号宏的多行公式能正确转为对齐公式而不误并单列行；宽表与扩展表格的列宽和列格式声明不再混入表头，普通表格首列的花括号内容也不会被误删；跨列跨行单元格及多层嵌套样式的图表说明与幻灯片标题均可完整提取。未验证：在桌面端上传界面的端到端手工导入，以及测试样本之外的第三方自定义表格或浮动体宏包。
- **修复 10 处键盘 Escape、焦点回归、ARIA 关联与表格语义问题。** 在阅读器文内查找条的任意按钮以及印谱移出确认条上按「Esc」（且避开输入法组字）只关闭当前条或确认区，不再误关整个弹窗；备忘编辑与新建、重点知识点与学习偏好标签删除、专注计时改时长/补记/改单条时长、待办弹窗清空或删除子项、以及印谱移出确认与完成后的焦点都会在操作后移到下一可用控件或回到原触发按钮；MinerU 云端接口地址与重点知识点控件把标签与提示直接绑到输入框；课程选择器收起或无匹配选项时不再输出悬空的关联引用；任务规划表的目标区、空筛选提示、分组行头与「显示更多」按钮也调整为规范语义结构。未验证：未在装好的 DSH 或桌面版界面里实际用键盘逐项点测，相关行为由单元测试与组件交互测试覆盖。
- **终端版运行时异常可安全提示并完整恢复终端状态。** 未捕获的后台异步异常会在界面内提示而不打断终端会话，致命未捕获异常会先完整恢复终端再输出脱敏后的报错并退出；根级与页面级错误边界改用显式错误标记与安全格式化，即使抛出空字符串或无原型对象也能正常显示中英双语恢复画面并按 `[r]` 重试。未验证：仅通过自动化虚拟 TTY 测试验证，未在真实交互终端中手动注入崩溃验证。
- **修改或保存复习全书时，代码块和行内代码里的脚注示例不再被改动或删掉。** 复习全书正文如果在围栏代码块或单、多反引号行内代码里写有 `[^1]`、`[^1]: ...` 这类脚注写法示例，现在更新或保存小节时会原样保留，不再被误改编号、当成无效脚注删掉，也不会触发脚注校验报错而拦住保存；代码之外的真实脚注（包括孤立反引号后面的脚注）照常核对与编号。未验证：在 DSH 或桌面版的实际对话里通过复习全书写入含代码示例的笔记并查看界面显示。
- **大型学习库下的同类题推荐、统计面板、知识图谱与资料页打开更流畅。** 当资料达到数百份、题目超过千道时，错题本的同类题推荐、统计页、知识图谱以及资料掌握度与文档题目列表响应明显加快，展示结果与排序保持一致（200 份资料 / 1,200 题基准下，同类题推荐由 131.7ms 降至 22.0ms，统计页由 101.2ms 降至 14.8ms，资料掌握度由 52.4ms 降至 15.7ms）。未验证：桌面端与终端界面的实机交互；已通过等价性、护栏与复杂度自动化测试验证。
- **修复阅读翻译对日文、韩文及其他语种段落的译文校验误判（#2025）。** 译文长度校验现在会同时参考原文语种与目标语言：日文或韩文译成中文时正常的简练译文不再被误判为过短并反复重试失败，俄文等非拉丁语种译成英文时被大幅截断的结果也能被正确拦截；同时，目标为中文时直接原样返回日文或韩文原文的结果会被识别为未翻译并触发重试，中文译文中保留个别日/韩原文术语则仍可正常通过。未验证：未连接真实线上模型端到端运行日/韩/俄文文档的整页翻译，仅通过本地单元测试覆盖各类语种组合与边界用例。
- **全文内容搜索不再因笔记缺少关联题目列表而报错，命中摘要优先展示靠前的段落，课程筛选下的检索速度更快。** 缺少关联题目字段的学习笔记现在可正常按标题和正文检索；多字段卡片和多段落复习全书在多词或分段命中时优先展示靠前字段或段落的匹配片段；按课程筛选时跳过无关资料分组与磁盘复习全书目录，并加快全文字符折叠速度。未验证：全量无关模块测试、桌面端/浏览器界面实机交互，以及超大规模真实资料库的磁盘读写表现。
- **逐字稿校对与存疑处复核在应用修改时，不再破坏美元符号、价格和 LaTeX 数学公式。** 此前，当改后的词语或短语里带有 `$$...$$`、`$&` 等美元符号组合时，原文逐字稿和对照译文都可能少掉一个 `$` 或误插进前后文词句；现在会按字面原样写入，且空的译文修改项不会再误改两字短句。未验证：仅用合成逐字稿和译文片段做了单元测试，没有调用真实模型，也没有在运行中的 DSH 或桌面窗口里实际导入验证。
- **音频转写与用量统计不再因请求头大小写或标准请求对象格式而误判或报错。** 无论请求头使用混合大小写、`Headers` 实例还是键值数组，或是传入标准 `Request` 对象与异常编码的模型路径，用量统计都能正确归类免费/付费额度、提取密钥标识并记录供应商返回的剩余配额。未验证：向真实外部供应商接口发起请求，以及在真实宿主中跑完端到端音频导入（`npm run qa:dsh`）。
- **agy 拒绝所选模型时，StudyHub 会说明当前模型列表的情况。** 遇到这类拒绝时，StudyHub 会快速查一次模型列表，并告诉你是列表读不到、所选模型已不在列表中，还是列表里仍有该模型但启动时被拒绝。本次失败的请求会就此结束。你可以在模型设置里重新扫描 agy，选择一个可用模型或「使用 CLI 默认模型」，保存后再试。当模型设置提示本机 CLI 配置或连通异常，或做题时的导师报错，可以预览并复制应用版本、失败状态等预设诊断字段，再贴给其他 AI 帮忙排查。未验证：在原报错环境连接真实模型复现拒绝和恢复流程。
- **修复文档表格与无空行字幕导入的解析遗漏。** Word `.docx` 表格单元格与行现在会递归展开 `w:sdt`、`w:sdtContent`、`w:customXml`、`w:ins`、`w:smartTag` 和 `w:moveTo` 内容并继续忽略 `w:del` 与 `w:moveFrom`；MinerU HTML 表格单元支持解码 `&apos;` 及合法数字字符实体（并转义 `|`、保留非法码点原样）；SRT/WebVTT 解析器会在无空行的连续字幕间按时间戳行正确切分，同时保留纯数字字幕正文与 `NOTE`/`STYLE`/`REGION` 块。
  未验证：11 分钟全量测试套件（`node scripts/test.mjs --fast`）及桌面/浏览器端真实导入冒烟；已通过相关解析器回归测试、边界测试、lint、typecheck、changelog、test-audit 与构建检查。
- **把五组只检查源码文本的测试改成了实际操作界面的行为验证。** 待办看板输入与备忘、复习全书原文编辑器、考试教练数字输入与阶段切换、案例分析卷设置与跳到空题、创建题组配额与参考题提示、语音输入就绪重检、任务即时控制与忙碌锁定、带学暂停和继续、阅读器标记提示、焦点恢复及全局提示区域，现在都会真实挂载组件与操作流程来验证行为，不再只匹配源码文字。未验证：真实浏览器、DSH 和桌面版中的实际交互。
- **学法与专注记录编辑、恢复与补齐确认、目录已读切换及多处辅助标签现在能稳住键盘焦点并让读屏器读到有效控件。**
  - 在课程设置里点「改学法」或在专注时长里改单条记录时，焦点会自动进到输入框；按 Esc 只关掉当前内联编辑（不会顺带关掉外层课程设置弹窗），取消或保存完成后焦点会回到原本点开的按钮。
  - 在「自动恢复点」取消「恢复到这一天」、在「章节准备度」取消或开始「补齐」、或在阅读器目录点已读对勾标为未读后，焦点会回到对应的按钮或目录行，不再落回页面空白处。
  - 资料选择器的展开按钮、阅读器「追问」按钮、模型用量估算明细按钮在收起时不再指向未展开的面板，目录筛选框、「也可以」分组、闪卡载入答案提示与复习调度说明图标也补齐了正确的语义角色与名称。
  - 未验证：仅在 Node 的交互渲染与静态标记测试中验证，未在真实桌面客户端、DSH 界面或真实读屏器（NVDA / VoiceOver）中逐一点击验证。
- **损坏或截断的 M4A 音频不再触发内存溢出崩溃或未捕获的越界异常。** `parseM4a` 现会在分配采样数组前校验各 atom 盒长度、版本化头部长度（`mvhd`、`mdhd`）、采样表边界（`hdlr`、`stsd`、`stsz`、`stts`、`stco`/`co64`、`stsc`）及固定帧大小 `stsz` 的帧数上界，统一抛出可读的 `M4aError`（`M4A_UNREADABLE`）。未验证：完整全量测试套件（`npm test`）及真实宿主端到端音频导入（`npm run qa:dsh`）。

这版尚未完成体验通道一整天的实测，原 agy 环境中的真实模型恢复也尚未验证。Windows 桌面端首次扫描 CLI 时，模型设置区仍可能暂时空白。从 agy 切换到 Codex 时，「一键启用」仍可能持续转圈。[#2116](https://github.com/EricWang1358/dsh-web-studyhub/issues/2116)

## 5.6.1 — 2026-12-04

- **统计页与错题本图表「藏色」同色系分层与卡片降噪留白。** 统计页柱状图、每日平均分自评虚线与「墨潮」视图统一改为低饱和暖墨色阶，仅保留今日柱、客观判分主线与极简朱砂峰点环作为视觉焦点（移除杂乱的峰点涂鸦斜线）；达标率进度条收敛为 8px 细条并去掉空轨道竖纹，空图表卡片去掉内部施工虚线框，今日专注记录改为无框细分割线列表，「需要补强」逐项入口改为中性墨色静默样式。错题本薄弱点分布条改为低饱和暖墨明度分层，诊断折叠区内「靶向清零处方」与「为你推荐」去掉冗余卡片套框，「不消耗模型」降权为柔和次级说明文字。未验证：真实 DSH 桌面宿主壳层嵌入以及默认朱砂强调色之外的其他自定义强调色预设。
- **资料页列表图标藏色、顶栏焦点收敛与筛选行高度对齐。** 资料行与文件夹图标收敛为低饱和中性色（悬停微亮），仅置顶标记与主按钮「添加资料」保留强调色；顶栏「交互伴学」降为轻量按钮，分组计数收敛为次级元信息字号与颜色，筛选输入框与 40px 控件高度齐平，窄屏相邻行保持统一圆角，索引快捷链接对齐统一焦点环 token。
  - 未验证：真实 DSH 桌面宿主壳层嵌入及非默认强调色主题预设。
- **出题页分组层次、JSON 导入体积提示与首屏节奏收口（#1972）。** 为「更多选项」顶层二级分组补齐克制的细分隔线，将「定制」内部三级分组轻缩进并弱化小标题以清晰区分与「题组信息」的边界，将课程重点栏对齐至表单控件列；统一 JSON 导入上限为精确 2 MiB 并移除重复矛盾的 `最大 2 MB · 最大 1.9 MB` 文案，为提交按钮与折叠示例补足间距；将空态「已有题目？导入 JSON 题组」收敛为中性轻描边 `secondary` 按钮提升可点击辨识度（不抢主按钮强调色焦点），并微收 `01 / 选择资料` 上方冗余垂直留白，使 1440×900 首屏底部「出题方式」控件完整露出不被底栏截断。未验证：真实 DSH 桌面宿主壳层嵌入及默认朱砂之外的自定义强调色预设。
- **统一终端二级页面与弹窗视觉细节。** 模拟考设置、后台任务、考试教练、备考补习、收件箱、帮助与笔记/结构等弹窗现已使用带指示点与鼠标点击的统一标签条、统一的列表选中光标与对比文字色，业务弹窗内部静态子区块改为轻分隔标题与留白，考试顶部题号导航条视觉密度也已柔和收敛。未验证：自动化无头终端之外的真机桌面终端人工目视核验。
- **做题复习界面更干净清爽，层级更分明。** 卡片顶部的本组掌握度去掉外框药丸并在 420px 窄屏收合为两行；答后解析区减少了重叠横线、将「还有疑问？就地追问」与上方标题左对齐，并拉开了折叠区与下方巩固按钮的间距；非吸顶时底栏不再截断纸卡落影；答错选项去掉整句删除线并柔化引导提示高亮与浮层位置；闪卡 0–5 自评改为克制的分组层次，1440px 下间隔说明不再断行且去掉了虚线下划线。未验证：在真实 DSH 宿主窗口与实机触摸屏上的长时间连续做题体验。
- **修复浅色启动黑屏闪烁，并收口 Toast、导航抽屉、确认框与快捷键浮层（#1965）。** 启动载入页现透传外观主题属性并居中展示，浅色与护眼纸色启动不再闪黑底；归档 Toast 区分常规「撤销」与危险「永久删除…」层级、关闭键与正文居中对齐，并移除浅色下与 `--shadow-popover` 重叠的双圈边框；导航抽屉恢复底部区贴底并左对齐「把侧栏固定在左边」；紧凑型确认弹窗去掉生硬的底栏顶分割线；`Ctrl+K` 检索框载入态与就绪态同高防跳变；快捷键浮层补充轻标题分隔并舒展键列间距。未验证：Windows Tauri WebView2 实机截图对比。
- **任务控制台视觉降噪、短时间线秒级刻度与全书进度网格修复（#1962）。** 移除了概览指标卡之间的竖线并柔化详情区层叠横线，同时为 `[data-surface="dense"]` 恢复柔和微圆角；去掉进行中状态圆点发光环并将进行中百分比与流式光标回归中性色，与失败状态清晰区分；无可选任务时自动收起左侧空勾选槽；短于 3 分钟的任务时间线自动采用 `HH:MM:SS` 坐标刻度消除重复分钟标签，并软化泳道与偏久态标记；修复 `BookBoard` 行列网格错位，避免知识点标题被压入 44px 窄槽。未验证：全部任务类型在真机浏览器中的逐屏截图对比。
- **统一做题结算页表面层级、去嵌套套盒与重复动作（#1970）。** 全页仅保留主分数卡使用 `.sh-paper-card`，移除 `.summary-topics` 的纸卡表面消除暗色模式底部白砖；移除 `.coach-debrief` 重阴影与 `.coach-consent` 嵌套框线，并将空态 `.daily-recap` 与 `.result-details` 降权为轻线留白分区；减薄并柔化 `ResultBreakdown` 堆叠条；顶部已展示主按钮「重练这道错题」时不再在紧邻的 `RoundLookBack` 中重复渲染同名按钮；用 flex 顶行对齐 `Aa` 阅读设置按钮并修复 420px 窄屏「制作藏书明信片」断词。未验证：1440px/420px 亮暗双主题实机浏览器逐屏截图对比。
- **学习目录进度条对齐、图例藏色降权与侧栏视觉收敛（#1978）。** 移除课程行进度条硬编码右边距，改用由 `DeckRow` 导出的与播放/菜单槽等宽的不可见占位实现多语言严格对齐；将目录副标题、进度百分比与掌握度图例降权至 `--fs-sm`，统一搜索框与「已归档」切换钮高度与圆角并改用柔和语义色板 token 收敛五色掌握度饱和度；隐藏侧栏 `待办 0` 零值计数并将 `.nav-count` 降至 `--fs-sm`，精简选中导航态为纤细 2px 左缘指示条与中等字重（去掉叠加灰底胶囊），为底栏补轻分隔线并合并 `.brand small` 重复定义。未验证：1440px/768px 亮暗双主题实机浏览器截图对比。
- **收敛设置页分类导航左缘对齐、分组层级与窄桌面断点。** 宽桌面下设置分类栏通过外挂水平内边距使分组标题和分类条目文字与页头大标题左缘齐平，并以轻柔分割线区分三组导航与右侧正文，同时在浅色和深色模式下使用中性 `--bg-selected` 填充与 `--line-strong` 边框标示当前选中项；窄桌面（`1024×768`）下改按 `<main>` 内容区容器宽度（`max-width: 900px`）切换为横向胶囊条，保证设置正文保留至少 `36rem` 可用宽度。
  未验证：全仓库测试套件（`npm test`）、真实 DSH 宿主窗口以及真实模型调用。
- **桌面版共享本机 CLI 并发上限与检索扩展安装取消（#1943）。** 使用本机 CLI（`agy`、`codex`）时，多项并行任务与页面调用现共用桌面进程级上限 2，排队中的调用在取消时立即释放名额；桌面版一键安装或更新检索扩展现提供「取消」按钮，可中止卡住的下载、校验或解压并清理临时文件，取消后显示温和提示而非报错。未验证：在 Windows 实机桌面端从真实 GitHub Release 下载检索扩展包的全流程。
- **修复改题、撤销评分、错题重练与旧快照作答导致 FSRS-6 复习计划损坏的问题（#2003）。** 在未结束轮次中修改题目内容重置作答状态时一并清除旧的 `reviewBefore`/`revealedBefore` 等作答快照，撤销评分（`review.undo`）后清除 `reviewBefore` 以保留期间在其他轮次推进的复习进度，并保护 `review.answer`、批改写回与订正确认路径：错题尾重练和打开后已改题的旧快照不再写入 `live.review`、不再记录 `reviewBefore`，旧快照答错也不会排队重练新版题目。
  - 未验证：未在浏览器端到端界面或真实桌面安装包上手动点击完整改题与跨轮撤销流程（仅在 Node 单元测试中覆盖）。
- **统一窄屏与平板抽屉视觉层次及 44px 触控尺寸（#1976）。** 守卫侧栏与抽屉当前项左侧激活竖条不再贴边裁切（保留主干外移竖条样式）、移除导航抽屉标题下多余分割线并将抽屉底色对齐 `--bg-canvas`，阅读器抽屉遮罩改用 `var(--scrim)` 并收紧底部 CTA 折行间距；在 `ui/tokens.css` 显式定义 `--touch-target: 44px`，将抽屉导航项、顶栏图标热区、侧栏收起按钮、阅读器目录项及小/中号按钮、分段器与标签芯片在窄屏/平板断点（`max-width: 768px`、阅读器抽屉态）与 `pointer: coarse` 下统一至 44px。
  - 未验证：真机触摸屏上的实际手势与视觉逐帧验收。
- **复习全书检查知识点是否写到时，带中英对照的更长术语不再被当成已经讲了较短的知识点。** 当一门课同时有较短和较长的中英对照概念（例如「Variance (方差)」与「Covariance (协方差)」，或带连字符、加粗等写法的「**Co-Variance**」）时，正文里只提到更长的那个术语（无论中英文）不再把较短的知识点误判为已覆盖；同时讲到两者，或写出带自身对照译名的较短知识点，仍会正常计为已覆盖。未验证：用真实模型生成整门双语课程的复习全书。
- **在包含较多课程、题目和知识骨架的题库中，首次打开 StudyHub 与刷新主页的速度明显提升。** 系统在计算课程考试日期、其他课程待学题数以及知识骨架摘要时不再重复全库扫描，主页加载与每分钟自动刷新更加流畅。未验证：桌面端实际用户题库上的端到端交互加载耗时，本次仅运行了合成基准测试与自动化测试套件。
- **带学课不能再拉入别的课程的资料、题组或题目，也无法再向别的课程出题或写追问笔记。** 之前在开启带学时把其他课程的资料、题组或题目写进范围里会直接通过检查，之后还能顺着它读取外课资料或把追问存到外课题目下；现在开启带学会核对归属，拒绝不属于本课或不存在的内容，已保存的旧带学记录在准备新题或整理追问时也会再次拦住外课对象。未验证：在真实学习库或桌面端界面里实际开启并操作带学。
- **大题库下开启单双均衡模拟考试更快完成抽题。** 在包含数千道题与较多历史考试记录时，模拟考试抽题不再出现明显卡顿，同时保持原有的知识点分散、重点优先和单双题型配比规则。
  - 未验证：完整浏览器端到端测试、桌面端 TUI 与打包发布检查。
- **首页书桌、今天卡片与案头小笺去噪藏色。** 移除今天卡片内横切文字的横格线并调柔数字单位字重，将首页次要链接与课程路线进度条收敛为中性墨色层次以突出唯一主按钮，将案头小笺扁平化为轻量分隔条去除夹层盒套盒，并微调纵向留白节奏使 1280×800 首屏自然露出学习目录标题与首条目录项。未验证：移动端 Safari 与原生桌面窗口外观；已在无头 Chromium 深浅双主题下完成浏览器验证。
- **桌面版 OpenAI API 模式 `lowest`/`highest` 推理强度映射与 400 安全回退（#1943）。** OpenAI 兼容 API 模式现复用 `lib/model-effort.js` 单源映射，将相对推理强度 `lowest` / `highest` 映射为 `low` / `high` 而不再静默丢弃，保留显式档位不变并支持 `default` 清空配置级档位；当接口返回 400 且列举 OpenAI 风格支持值（`Supported values are` / `must be one of`）时自动降级到最近可用档位并按接口/模型缓存，参数不支持报错继续安全丢弃 `reasoning_effort` 且不误判无关参数 400。未验证：连接真实第三方 OpenAI 兼容网关的线上实测。
- **切分 M4A 录音用于转写时，不再生成损坏的分段或在接近文件大小上限时提前失败。** 帧时长分布不均的 M4A 录音此前可能切出帧数异常的损坏分段；必须逐帧切分才能放进大小上限的录音，此前也可能在最后一步前被提前跳过。未验证：用 ffmpeg 解码验证切出的分段，以及向真实转写服务上传这些分段。
- **完善吸底操作栏 border-box 高度监听回退并补充回归测试（#2069）。** 为 `useStickyRoom` 的 `ResizeObserver.observe(element, { box: "border-box" })` 增加优雅回退（引擎不支持选项参数时自动降级调用 `observe(element)`），并补充单元测试与 Chromium 浏览器回归测试，验证 `[data-stuck]` 切换 `border-top` 或 `--sticky-under` 底部内边距且内容盒高度不变时，`--review-bar-room` 始终与 `offsetHeight` 同步。未验证：Safari/WebKit 与 Firefox 实机浏览器以及全仓库测试套件（`npm test`）。
- **工作台运行出错或启动失败时不再白屏，而是给出可恢复的错误提示（#2006）。** 学习工作台内未捕获的运行错误、后台异步异常或页面模块加载失败，现会以可关闭的提示条显示，提供「重新加载」和可展开的「技术详情」，同时不中断当前页面使用；桌面端、独立预览、网页体验版及宿主插件入口在启动或界面出错时都会退回到恢复卡片，并隔离宿主主会话自身的无关报错，不会误弹提示。未验证：Windows/macOS 实机桌面端启动失败流程，以及自动化浏览器测试之外的真实宿主环境异常触发。
- **补齐多个学习面板的无障碍名称、展开状态、状态播报与减弱动画支持。** 音频导入的粘贴文件路径输入框和知识骨架的主题搜索框现已提供无障碍标签；交互伴学、带学进度、讲解卡片、掌握度图谱与翻看要点回忆的展开/收起按钮会正确播报展开状态；考试教练的警告提示条现已带有状态区播报属性，学习流复述解析卡片在开启减弱动画偏好时不再播放入场动画。未验证：在真实浏览器窗口中使用 VoiceOver/NVDA 逐项听读，以及全量仓库测试集。
- **导入 JSON 题组现在支持四个及以上反引号与波浪线围栏，并能安全处理畸形的评分标准和填空同义答案。** 包含代码块的编程题组用四个反引号、波浪线、`jsonc` 标签或带缩进的闭合围栏包裹时，单组导入和批量导入都能直接无损解析；缺字段或类型错误的评分细则不再导致导入报错崩溃或拼出带“undefined”的残缺评分标准；畸形的填空同义词列表也会在进入草稿前自动清洗。未验证：在打包后的桌面版或 DSH 插件界面里粘贴真实外部 AI 输出进行端到端导入。
- **修复 10 处键盘可达性、焦点顺序/焦点陷阱、焦点环与无障碍名称问题。** 引导学习卡片和阅读器内嵌做题区现已保留鼠标点击无外框并补充键盘 `:focus-visible` 焦点环；对照资料栏收起时焦点移至侧边收起条，从收起条重新展开时移回阅读区（首次挂载不抢焦点）；用 `Escape` 或顶部关闭按钮收起内嵌苏格拉底带学时，焦点回到原题卡片；窄屏下《复习全书》滑出式目录会在面板内循环约束 `Tab` / `Shift+Tab` 并让位给弹窗；知识图谱画布改用 `role="group"`，让读屏器可访问内部可点击节点；案例原文可编辑高亮标出 `role="button"` 和 `aria-expanded`，点「完成」或「移除高亮」后焦点回到原高亮、相邻高亮或荧光笔开关；在「找功能」索引分组标题上按上下方向键会聚焦输入框并选中该分组首/尾项；语音带学包与伴学课构建弹窗的选项组和分段控件均已补齐正确的 `group` 关联和中英文 `aria-label`。未验证：未在运行中的 DSH 或桌面窗口里实际看画面。
- **生产构建剥除调试日志并保留可诊断的错误上下文。** 正式发布的界面产物现在会移除调试日志与断点语句，同时完整保留警告与报错输出；后端请求、后台任务与界面错误边界在出错时会输出带模块名与请求编号的结构化报错，并自动脱敏密钥与令牌，方便排查问题。未验证：在 Windows/macOS 实机桌面安装包中端到端运行（已在本地通过生产构建产物、服务端通信、后台任务与界面错误边界自动化测试验证）。
- **修复静态体验版构建失败。** `npm run build:demo` 现已为浏览器构建补齐 `node:url` 与 `pdf-lib` 桩实现，并在 `web-demo/` 中导出缺失的兼容符号（`fileURLToPath`、`pathToFileURL`、`loadPdfjs`、`LocalPdfDataFactory`、`PDFDocument`、`lstat`、`readdir`、`isStoreShared`），同时保持服务端专有 PDF 与存储依赖不进入体验版产物。未验证：在桌面浏览器中手动打开并点击检查重新构建的静态体验站。
- **耗时较长的模型请求会原样上传文件（#2084）。** 支持标准请求头、二进制文件和表单上传，也能正确处理空响应。流式上传超时会提示超时，产生上传数据的程序仍可能继续运行。未验证：用真实服务商上传长录音的全流程。
- **从 PowerPoint 出题时，可以用所选页面上的图片和公式作为依据（#2085）。** 支持图片的模型可以读取所选页面里的图像内容。选中整份课件时，文字导入阶段跳过的纯图页也有机会参与。当前模型不支持图片，或部分页面超出每份课件 80 页的读图上限时，StudyHub 会提示。未验证：使用真实视觉模型及已安装的桌面版出题时的准确性、耗时与费用。
- **当前资料库损坏时，仍可查看恢复点并恢复资料（#2067）。** 如果资料库的部分文件丢失或损坏，或者索引写到一半就中断，仍可以找到完好的恢复点，并从该恢复点或有效的备份恢复。恢复需要替换受损文件时，会另外保留原文件。未验证：用已有学习资料库的副本，在已安装的桌面版和 DSH 插件里完整走一遍恢复流程。
- **在窄窗口里，错题本找到同类题后，列表位置保持稳定。** 收起的同类题推荐从「正在查找同类题」更新为题数时，提示区域的高度保持不变。未验证：真实 DSH 窗口中使用自定义字体和缩放设置时的布局。
- **专注结束后，仍能开始计划练习。** 如果计时完成时每日计划还在加载，等计划加载完成后，关联的练习按钮会出现。未验证：已安装的独立桌面版。

发前使用 Windows、测试学习库和带本地模拟模型的隔离 DSH 0.2.2-rc.5 宿主完成检查。420px 生产预览内连续翻卡并评分 8 次，共前进 8 张卡片。帧间隔 p95 约为 17 ms，这段交互没有长任务。未验证：体验通道连续一整天的真实使用、真实学习库与真实模型的全流程、已安装的独立桌面版全流程，以及用 5.6.0 回读 5.6.1 写出的资料。

## 5.6.0 — 2026-12-01

- **题目旁的带学可以点「用自己的话讲一遍」了。** 参考答案露出来以后，可以把「为什么」讲给老师听；以前这时底下只剩「没听懂」。
  - 点它不调用模型，只把光标放进输入框；接下来发的这一句按复述来看：哪里讲对了，漏了什么、讲错了什么。可点可不点。
  - 带学的输入框也能语音输入了。说的话先进输入框，按「发送」才发出去。
  - 老师觉得你讲清楚了、但这一句和参考答案、题解或老师的原话一样，或只说了「懂了」时，这句话下面会说明没记成「讲清楚了」；如果这句是按复述发的，输入框仍停在复述状态，可以直接再讲一次。记录规则没变：看过答案再讲清楚仍算用过提示，也不会点亮答题后那个检查给的「讲清楚过」标记。
  - 未验证：真实模型是否照新要求回应；在带学里用真麦克风说话；DSH 和桌面版里的样子。终端版和带学工作台没有这个按钮。
- **在语音配置引导里保存转写密钥，不再整页重新加载。** 语音按钮下面展开的引导，有时嵌在按钮所在的输入表单里，比如「用自己的话讲一遍」和答题后的追问框。在那里点「保存并验证」或按回车，密钥并没有保存，页面会重新加载，填的密钥还会出现在页面网址里。现在会正常保存，页面停在原处。以前在这类位置粘贴过密钥的话，保险起见去服务商那里换一个新的。未验证：DSH 和桌面版里的表现；在这里验证一个真实密钥。
- **桌面版建立检索索引不再一直停在 0 页。** 之前桌面版建索引时自己在等自己：进度一页不动，约 15 分钟后失败。现在会照常一页页写进去。如果确实有另一项建索引正在写（比如同时在 DSH 里建），任务和设置里会写明正在等它，日志里能看到原因，随时可以停止；轮到自己时，对方已经建好的页不会重复写。另外，后台任务因超时之类的原因失败时，现在显示实际原因，不再显示一串内部的格式校验文字。未验证：打包后的桌面安装包里建一次完整课程的索引，以及 DSH 和桌面版同时建索引。
- **后台修题、写讲解时，点答案和「下一题」不再长时间卡住。** 从信箱打开题目，以及后台改题、保存讲解和追问，现在只处理用到的那一道题和相关练习轮次，不再每次把整个题库复制、重写一遍。在一份解析后约 100 MB 的题库副本上，打开一封信从约 2 秒降到约 0.2 秒，后台改题从约 2 秒降到约 0.3 秒。题库越大，之前卡得越久。未验证：没有在装好的 DSH 或桌面版里实际点过，耗时来自脚本直接调用同一套代码。补生词检查题、AI 批改的写入没有改；每次后台写入后页面刷新数据仍要约 1 秒。
- **后台改完题、写完讲解后，页面刷新数据时的停顿短了。** 每次写入后页面都会重新取一次数据，多页资料多的题库以前大部分时间花在重复读取没改过的资料原文上。现在没改过的文档不再重读。在一个合成的大题库上（1100 页资料、约 2900 道题），写入后的刷新从约 0.5 秒降到约 0.2 秒，期间点击没反应的最长时间从约 0.28 秒降到约 0.11 秒。未验证：只在合成题库上用脚本测过，没有在真实题库、装好的 DSH 或桌面版里测。
- **完整备份现在带上伴学页的作答记录，恢复后复习全书历史和作答记录跟备份一致。** 恢复一份旧备份时，备份里没有的历史版本和作答记录不再留在原处，也不删除：它们移到学习库的 backups 文件夹，恢复完成的提示会写出个数和位置；恢复前自动另存的那份备份现在也带上被覆盖的伴学页。同一个伴学页文件夹挂到两门课时，导出的备份之前恢复不了，现在可以。未验证：DSH 和桌面版里的实际恢复操作与提示的样子；移走的文件目前只能手动放回。
- **同一个伴学页文件夹挂到两门课时，从一门课移除不再弄坏另一门课。** 之前另一门课的卡片会丢掉伴学关联、丢掉已存的作答记录，存放在学习库里的伴学页本身也被删掉，再打开就报错。现在只有移除的那门课放开它，最后一门课移除时才删掉共用的文件。两门课也各有自己的伴学卡组，第二门课不再改写第一门课的卡组。未验证：DSH、网页版和桌面版里用真实伴学文件夹操作；修复前已经同步过的第二门课，下次同步时才建自己的卡组，之前共用的卡片仍留在第一门课的卡组里。
- **英文界面里，课堂实录的保存按钮从 "Saving as material" 改成 "Save as source"，** 和结束按钮下的提示、「校对后保存」的说明里让你点的是同一个名字。PDF 转换在保存这一步停下时，英文仍写 "Saving as material"；中文这一步改叫「存为资料」，不再和按钮同名。未验证：DSH 和桌面版里的实际样子。
- **用 Marker 转换 PDF 时，电脑一次处理不动的一段现在会拆小了重试。** 某一段超过时限、让 Marker 崩溃（例如显存或内存不够）、没有写出结果或缺页时，会拆成两半重新转换，和 MinerU 原来的做法一样；以前任务停在这里，点「接着做」还是整段重跑。问题出在 Docker 或 Marker 安装本身时不拆分，任务仍然指向设置。拆到最小仍然失败时任务照样停下。未验证：没有用真实的 Marker、真实的内存不足崩溃或长篇 PDF 试过，只在测试里用了替身程序。
- **终端版里的动手任务又能做完了。** 以前它给出 0-5 自评键，但题库不接受给动手任务直接打分，每个键按下去都是报错，这一轮里只能跳过它。
  - 闪卡翻看以外的动手任务现在提供 [P]「写完了（自报，未验收）」，以及对已输入作答做 AI 评分的 [G]；闪卡翻看仍用 0-5。
  - 未验证：在真实终端窗口里的表现（是用渲染出的页面对接真实题库检查的）；用真实模型批改动手任务。
- **「怎么出题」收进一个折叠里改。** 创建题组的「更多选项」里依次是题量、想练什么、难度，接着是默认收起的「定制」：「这门课一直用」（本课出题守则，现在可以直接在这里改和保存，含「从样卷提炼守则」；课程设置里改的仍是同一份）、「只这一次」（额外要求，原来在「高级」里）和「考察方式」（各题型题数，原来在额外要求里；参考样题，原来在「想练什么」里）。考试教练会说明出题时带上几条本课守则，并可点过去；「找功能」写着新位置。什么都不改时，发出的出题请求和以前一样，已存的守则不用转换。各题型题数的输入框改为并排，不再挤成一窄列。未验证：真实模型、DSH 和桌面版里的页面，以及在新位置实际跑一次「从样卷提炼守则」。
- **5.5.1 那一波改版留下的几处回退修好了。** 从学习库首页开一轮新的练习，顶栏又能「返回学习库」，不再只剩跳回上一轮的「回到第 N 题」；答错多次的顽固题提示重新露在答案下面，不再藏在默认关着的「更多解析与巩固方式」里；练习页标题在章节或资料名后面重新写出第几页，点它也会翻到那一页；考点没有可用资料时不再给一个会清空已选资料的「创建题组」；复习全书「更多 › 给这个知识点出题」会带上这个知识点的资料和标题；大纲和资料列表每行的掌握度图标不再多占一次 Tab；所有「设置 › …」的提示改成设置列表里真实的分类名（例如「设置 › 资料解析与检索扩展 › PDF 转换」），旧任务里存下的提示在英文界面里也会换成新名字；终端版各页的题目熟练度统一叫「未学 / 薄弱 / 已掌握」，英文看板窄宽度下不再把薄弱题数截掉；主会话把课程设成「全部课程」后新建的题组、资料和课堂不会再被记到一门名叫「*」的课里。未验证：没有在装好的 DSH 或桌面版里点过，窄屏和英文版面只看了测试截图。
- **桌面版 API 密钥模式：模型报错跟随界面语言。** 密钥不对（401/403）、接口地址或模型名不对（404）、限流（429）、服务端出错、请求被拒绝、连不上、超时、回复不是 JSON 这些提示，以前在英文界面里也是中文；现在英文界面里是英文，「测试」「保存并测试」和出题、帮助类调用都一样。终端版的流式回答也一样（以前固定是中文），用 Codex 时也是；终端版现在从启动起就把界面语言告诉后台，第一次调用模型就按它来。服务商自己返回的原因按原文引用。未验证：没有调用真实服务商，也没有在打包后的桌面窗口里看过英文提示。
- **桌面版的知识骨架页不再让你把插件装到 DSH。** 页面底部推荐 Archify 的那一行带着「安装到 DSH」和一条 DSH 命令，现在桌面版不显示它；「用 Archify 画这份骨架：」一行复制出的提示词改为：AI 没有 archify 技能时给你项目主页，由你决定装不装。DSH 插件里的卡片和提示词不变。未验证：外部 AI 能不能用上 archify 技能、画出的图能不能登记回桌面版。
- **桌面版的学习库备份说明改成让你退出 StudyHub。** 首页「怎么备份和恢复？」原来让人关掉 DSH 再复制文件夹，桌面版用户照做并没有关掉正在写学习库的程序。现在写的是退出 StudyHub；如果还有别的程序在用这个学习库，也一起退出。DSH 插件里的说明不变。未验证：没有在桌面版实机上做过备份和恢复。
- **桌面版用本机 CLI（agy 或 Codex）时，每项任务现在都守住同时最多 2 个调用的上限，音频设置里也不再给出更大的数。** 之前这个上限只对出题有效：整理课程总纲、做复习全书、录音的校对和翻译、翻译资料页面、把资料归到文件夹或课程，可能同时开 3 到 6 个 CLI 程序。现在每项任务最多开 2 个，同样的资料可能要多花些时间；录音和翻译任务在任务控制台里也不再能调到 2 以上。
  - 音频设置里的「校对与翻译的并行数」以前能选到 6。现在只给实际能跑的选项，写明上限；之前选的数更大时说明现在按几个运行。已保存的数字保留，换回别的接入方式后照旧生效。
  - Gemini 文本、用 API Key 连接的模型和 DSH 插件保持原来的数量。上限按每项任务算：两项任务同时跑时，打开的程序加起来可以超过 2 个。未验证：真实的 agy 或 Codex 运行（包括实际慢多少）；没有在打包后的桌面窗口里接真实 CLI 看过音频设置。
- **桌面版用 Codex 整理总纲、生成复习全书时，不再 3 分钟就被截断。** 这些步骤会把连续 3 分钟没有任何输出的模型调用当成卡住的请求截断。桌面版里的 Codex 要等答案整段写完才输出，所以凡是要想 3 分钟以上的调用，都会被截断、再问一次、再被截断，那一段就没读成。现在桌面版会告诉这些步骤：Codex 不显示中途进度。它的调用不再按“没有输出”截断，改为整次调用一个时限：用你在「设置 › 出题偏好」里设的单次模型调用时限；设为无上限时按 10 分钟。未验证：真实 Codex CLI 跑一门完整课程；Antigravity 的输出是否真的边写边出（它仍按没有输出来截断）。
- **桌面版复制出去的提示词正文不再让外部 AI 去找「主会话」「工作区」和 DSH 的工具。** 导入文件、失败任务、按页提问、录入课程重点、请 AI 起草讲义、动手任务验收、录题、深度定制和自学目标这些提示词，现在说的是你在 StudyHub 设置里选的文件夹和完整路径，导入动作写学习库自带命令行认得的名字，要你选择时让 AI 把选项编号列出来；用 Archify 画图时让它存到命令里 `--root` 文件夹的 diagrams/ 下（别处的文件挂不上）。「在学习库里打开 agy / codex」复制的开场白，现在说命令行窗口开在设置里选的那个文件夹里（学习库可能只是它里面的一个隐藏文件夹）。DSH 插件复制出的内容逐字不变。
  - 语音带学包的最后一节改为：在 StudyHub 里复制结算提示词（完整命令在提示词里），再和聊天记录一起贴给本机 AI。用桌面版附带的 study-cli 生成的包（`study-cli pack` 或 `call study.voicePack`）也是这个内容；以前它让你把记录贴给 DSH、用 `node scripts/study-cli.mjs` 结算。插件版和源码目录里的 CLI 生成的内容不变。
  - 未验证：没有把这些提示词交给外部 AI 实际执行过，也没有在打包后的桌面应用里点过；自带 CLI 生成的包只在本机打包出的运行目录上核对过，没有用安装版核对；提示词里仍有「先读 skill …」和个别命令行不认得的动作名（例如 panel.open）。
- **桌面版的说明和按钮不再让你去找并不存在的「主会话」和 DSH。** 桌面版里「交给主会话」本来就是复制提示词，但很多文字没有跟着改。现在这些地方写的是桌面版真有的做法；DSH 插件里的文字不变。
  - 新手导览不再让你去 DSH 填密钥；「找功能」、名词解释和模型配置提示也按桌面版来写。
  - 「录入课程重点」写明按钮是「复制提示词」，复制本身不会把重点存进课程，以及下一步怎么做。
  - 知识骨架、动手任务、伴学课、阅读器按页提问，以及各处按钮的悬停说明和引导句，改为说复制提示词。需要把结果写回学习库的地方，写明要用能运行本机命令的 AI。
  - 导入和 PDF 解析关于图片页的提示只保留 agy CLI 这条路；创建题组里「动手任务」的说明也改对了。
  - 未验证：桌面版实机和界面截图（只做了组件渲染测试）；外部 AI 照复制出的提示词能否把结果写回学习库。
- **桌面版：一键安装检索扩展时，还在下载就不会再报失败。** 扩展要下载的内容较大，之前过约三分钟界面就显示超时错误，其实安装还在继续，常常过一会儿就装好了。现在界面会等到安装真正结束；真的失败时显示实际原因。未验证：打包后的桌面安装包里一次真实的慢速下载，包括应用内置浏览器自身能让这样的请求保持多久。
- **带学页的“请教主会话”（桌面版是“复制请教提示词”）没复制成功时不再说“已复制”；桌面版首页“也可以：AI 带学”的悬停说明也不再提主会话。** 浏览器不让写剪贴板时（桌面版和 DSH 都一样），现在会打开全文让你手动复制。桌面版复制出的内容还带上 study-cli 的用法，外部 AI 才知道怎么读你的作答。DSH 里主会话输入框接得住时，填进去的内容和提示语照旧；接不住时（没有输入框，或框里有你写的字），复制内容的版式和回执跟其他交接一样。首页今日卡片下那一行的悬停文字改用桌面版措辞，这一行什么时候出现、点开去哪儿都没变。未验证：真实桌面窗口和真实 DSH 宿主里的效果，以及外部 AI 是否照着复制出的命令执行。
- **桌面版：带学工作台不再让你去找并不存在的主会话。** 「复制请教提示词」按钮复制后的提示写着“请在主会话中粘贴发送”，答错后的结论、没有题时的说明和本次用量里也提到主会话或 DSH 的用量面板。现在改为说把复制的提示词贴给外部 AI，用量一栏写明外部 AI 自己的用量 StudyHub 记不到。DSH 里的文字不变。未验证：没有在打包后的桌面窗口里点过一遍，也没有真的用复制的句子让外部 AI 开始带学。
- **桌面版的任务页、用量估算、音频用量和 MinerU 密钥说明不再写 DSH 和「当前会话」。** 音频任务写由 StudyHub 设置的生成模型完成校对和翻译；任务运行中调推理程度时写「跟随模型设置」，任务日志同样；用量估算的算法说明、音频用量页脚和云端密钥的存放说明也改了；转换后临时文件没清干净的提示改成两个版本都成立的说法。DSH 插件里除这最后一句外不变。未验证：没有在桌面版实机上看过这些页面。
- **桌面版错题本、录题中提示和历史学习流记录里剩下的几句「主会话」改掉了。** 顽固题「做一个 4 页交互实验」的悬停说明不再说可走主会话，改为要先配好生成模型；别处开启的录题模式在桌面版提示用不到就点「停止录题」；历史学习流记录不再提主会话带学。DSH 插件里不变。未验证：没有在桌面版实机上看过。
- **桌面版的 AI 陪学在“先思考再回答”的模型上不再空着回来。** 用 API 接口、且模型总是先思考再回答时，陪学的提示和追问、题目下的追问、为提问挑选总纲小节，可能报“还没写出答案就用完了输出上限”：桌面版把这些小调用自带的回复长度上限照发给了模型，模型在思考上就用完了。现在和 DSH 一样，只在不会把回答截在开头的地方才发这个上限（实时纠错和自己定了预算的调用）；没有回应的小调用 90 秒后带着原因结束，不再在页面已经不等之后继续跑。未验证：真实服务商和真实的思考模型；DSH 在 35 秒还没收到第一个字时会再发一次请求，桌面版没有照搬。
- **桌面版课堂实录出错时不再给浏览器里的操作步骤。** 原来让你点地址栏左侧的锁形图标、在独立的浏览器窗口里打开 StudyHub，桌面窗口没有地址栏。现在写的是：去系统的麦克风权限设置里允许应用使用麦克风；共享不了声音时改用麦克风，或课后在「音频转写」里导入录音。DSH 插件里不变。未验证：没有验证桌面版窗口实际会不会走到这些报错，也没有在实机上确认系统权限设置能解决问题。
- **桌面版里参考样题被删掉后，题组草稿可以不用它继续出题和修题了。** 原来报错让你去「主会话」让助手加一个开关，桌面版没有这回事，这份草稿就再也接不下去。现在报错提示上有「不用缺失的样题继续」按钮（在任务页对失败任务点「接着做」时也一样），点了才会继续，之前已经通过的题不会重做；归档的样题仍可以先到「资料」页恢复。DSH 插件不加按钮，报错文字改为不指定某个程序。未验证：没有在桌面版实机上、也没有接真实模型点过这个按钮。
- **几条让你重启或启动 DSH 的报错改成两个版本都照做得了的说法。** 索引被占用时说退出正在使用索引的程序（StudyHub 或 DSH）；连不上 Google 需要代理时、实验功能 Jev 没有密钥时，写明设置环境变量后重新打开运行 StudyHub 的那个程序；找不到所选检索工具时，说到提供它的程序里启用；保存下来的模型提供方现在没有注册时，不再说「DSH 宿主」。未验证：这些报错没有在桌面版实机上触发过；没有验证桌面版从系统环境变量读到代理设置。
- **桌面版不再让你去「工作区」里找东西。** 添加音频时的查找改叫「在设置里选的文件夹里找」，没找到时让你把录音放进那个文件夹：它扫的就是这个文件夹，选的是 DSH 工作区时就是工作区本身，里面隐藏的学习库子文件夹会被跳过。阅读器的悬停说明、「录入课程重点」和复制出的提示词里，存图片和文件的位置说的也是这个文件夹；首页「其他开始方式」改为用这台电脑上的文件出题，并说明复制出的提示词要交给能读本机文件的 AI；学习库打不开时的说明和待办看板的标题也按学习库来写。DSH 插件里不变。未验证：没有在桌面版实机上扫过所选文件夹里的录音。
- **桌面版首页「全局笔记本」的行不再装作能点开。** 原来每一行都是按钮，提示「在新对话中打开」，点了什么也不发生。现在这些行只能看，并写明换学习库的办法：到「设置 › 学习库与模型」点「更换目录…」，选那一行写着的文件夹；同一区块的说明不再提工作区、新建对话和 DSH 的目录。DSH 插件里不变。未验证：没有在桌面版实机上照这个办法换过学习库。
- **桌面版：自己保存的内容不再让整个学习库重新读一遍。** 磁盘较慢时，保存阅读进度这类小改动可能被当成外部改动，桌面版随后又把整个学习库读一遍。其他程序做的改动照常能发现。未验证：打包后的桌面安装包在慢速磁盘上的表现。
- **桌面版不再盖掉你选的推理强度；服务商拒绝这个档位时，处理方式和 DSH 一样。** 有些后台步骤（整理资料、录音转写、为你定制的批次）会要求“最低”“最高”或“模型默认”。用本机 CLI（Codex 或 Antigravity）时，桌面版把这些要求丢掉，CLI 就用了它自己的默认档，盖掉了你在设置里选的强度。现在“模型默认”沿用你选的强度，“最低”“最高”这类会换成 CLI 最接近的一档。
  - 用 API 接口时，服务商拒绝发过去的推理强度、并列出它接受的几档时，换成最接近的一档再问一次。换过或去掉的档位会对这个模型记住，到应用关闭为止。被拒绝的 `stream_options` 不会记住：去掉它再发一次，所以这样的服务商每个流式调用都会多发一次请求。这两个参数一次调用里各最多改一次。终端版（TUI）用的是同一份代码。
  - 针对先思考再回答的模型，下面几点 5.5.1 里就已经有了，只是当时的更新说明没写：「测试」和「保存并测试」在测试用的几个字上限全花在思考上时，会去掉上限再问一次；`max_completion_tokens` 只发给 OpenAI 自家的推理模型；放在 `message.reasoning` 里的思考内容算作思考进度。未验证：真实的 Codex 和 Antigravity CLI、真实服务商和真实思考模型，以及除 DSH 已能识别的写法之外服务商的拒绝说法。
- **桌面版复制出的本地工具修复提示词不再让外部 AI 带你做 DSH 里的操作。** 原来的提示词让你在「主会话」的权限菜单里选「完全权限」、重启 DSH、查 DSH 的运行状态，转换结果还要写到「工作区」。现在桌面版写的是：被权限拒绝时让 AI 告诉你怎么在它自己的工具里放开这一步、不要改 StudyHub 自己的设置、需要时重启 StudyHub，检索服务没启动时回来先点「重试启动」。DSH 插件复制的内容不变。未验证：没有把复制出的提示词交给外部 AI 实际修过一次。
- **电脑忙的时候，桌面版的检索扩展不再因为启动慢被判定失败。** 之前启动超过 30 秒就算没起来，并提示去安装扩展，尽管已经装好了。现在最多等 1 分 40 秒；确实没起来时，提示会说明装好了但没启动时该去哪里重新启动或修复。未验证：在打包后的桌面安装包里、真实的低配电脑上启动。
- **桌面版不再把出错或断掉的 API 回复当成完整答案。** API 服务商在流式回复中途报错时，桌面版以前不理会，用已经收到的半截文字，或者报“模型没有返回文字”；回复没写完就断开时，半截答案也被当成了答案，比如列到一半的题目。现在和 DSH 一样：这种调用会带着服务商自己给的原因失败，或者算作连接中断，像别的连接中断一样再试。整段一次返回、但正文里带着服务商自己错误的回复（HTTP 200 加 `error` 字段）也带着这个原因失败，不再报“模型没有返回文字”。有些服务商或中转每次回复都带一个空的 `error`（`{}`、`[]`、空消息、表示成功的错误码）：这不算出错，回答照常使用；写明了消息、错误码、错误类型或 4xx / 5xx 状态才算。流式回复里以第一个说明了问题的错误为准，后面分片里的空 `error` 不会把它盖掉。只用结束原因、或只用结束标记收尾的服务商照常可用。未验证：真实服务商的报错事件和真实的连接中断。
- **桌面版的用量统计会算上失败但已计费的调用。** API 回复里一个字都没有就失败时（模型还没写出答案就用完了输出上限，或流里还没出字就报错），或者本机 Codex、Antigravity 跑完却没给答案时，服务商其实已经按用掉的 token 计费，但桌面版的用量里没有这些。现在和 DSH 一样，这类调用只要服务商报了用量，就记一次。已经出了一部分文字才报错的回复，5.5.1 本来就记了用量（当时把它当成完整答案）；现在这种调用算失败，用量照记。未验证：真实服务商和真实 CLI 在失败调用上报告的用量。
- **桌面版：选的是 DSH 工作区时，页面截图和录音又能找到了。** 之前如果选的工作区里已经有学习库，「复制给 agy CLI」存的页面截图进了学习库的隐藏文件夹，开在工作区里的 agy 按消息里的路径找不到；添加音频时的查找（现在叫「在设置里选的文件夹里找」）列不出工作区里的录音；发布的笔记本也用隐藏文件夹的名字。现在三处都以你选的文件夹为准，和 DSH 一样。学习库本身位置不变。未验证：真实的 agy 会话读到截图，以及打包后的桌面安装包。
- **带生词表点「帮我弄懂」，回答不再先把整张词表解释一遍；补词保留资料里的标准术语。** 以前课程里标过生词后，讲解开头常把词表里的每个词都解释一遍，连这道题用不到的也解释；现在在回答用到某个词的地方解释它。补词时不再为了躲开没讲过的词，把「报文」这类标准术语改成别的说法；缩写第一次出现时给一句解释。这两处改的是发给模型的要求，模型偶尔仍可能多提一两个用不到的词。未验证：只用一个免费模型和一份自编资料各跑了几次，没有用其他模型、真实课程或在应用界面里试过。
- **后台助教的模型报错跟随界面语言。** 遇到限流、超时、服务故障、空回复或回复到了输出上限时，它给出的那句话以前在英文界面里也是中文（DSH 版和桌面版都是）；现在英文界面里是英文，自动重试过几次也一并说明。错题本从英文句子里同样认得出原因；英文界面里变式没通过质量检查、备好的变式题已满、后台服务没有回应时，以前只显示笼统的那句「没有生成成功」，现在也说得出原因。服务商自己返回的原因按原文显示。未验证：没有调用真实服务商，也没有在运行中的 DSH 或桌面窗口里看过这些页面。
- **打开实验性的统一任务运行方式（出题）后，重试任务也能不用缺失的样题继续了。** 出题用的参考样题被删掉后，对任务点重试只会重新开始、再以同样的原因失败，即使说明不用这份样题继续也一样。现在重试出题或后台修题会当场被拒绝、任务保持原样；带上和关闭该开关时相同的选择后，就不用缺失的样题继续（可以让助手来加；没有主会话的地方会出现「不用缺失的样题继续」按钮）。发布任务的重试也接受这个选择；不带时和以前一样，在检查过程中失败。开关关闭时没有任何变化，桌面版不打开它。未验证：没有在运行中的 DSH 里、也没有接真实模型试过。
- **「设置 › 界面」顶部的「简洁版」开关和「极简模式」开关合成一个三档「界面模式」：完整 / 简洁 / 极简。** 以前打开过其中任何一个的浏览器，升级后自动落在对应的一档（两个都开过的落在「极简」），不用重新设置，退回上一个版本时原来的两个设置也照常可读。「极简」就是「简洁」再加上素净平面的外观（静音、停动画、启动直达学习库、待办单列、精简顶栏），它收起的区块和「简洁」一样：回到题目、找功能、帮助、其他开始方式、期末一周、全局笔记本、新资料提醒和备份提醒都还在，只多收起侧栏名字下面那行小字。首页底部那行小字会说明现在是哪一档，「切回完整版」一次同时关掉两者；找功能的「带我去」遇到被收起的首页入口时，也按当前这一档提示。「恢复默认外观」仍然只重置极简、不改简洁。找功能里原来的「简洁版」和「极简模式」两条合并成一条「界面模式」。未验证：桌面版客户端、触屏设备、读屏软件、真实 DSH 宿主窗口，以及「极简」在深浅两套主题下的实际画面（这次只跑了自动化测试，没有看真实截图）。
- **终端版里做题时，卡片独占整个屏幕。** 题目在屏幕上时，页面列表和卡片外面那一层框都不画，一轮结束或离开练习后列表回来；载入、空和小结这几个画面仍保留页面列表。
  - 按键提示只出现一次，在最下面一行（只有把那一行关掉时，卡片才自己画一条）；页面列表看不见了，所以那一行里写明了 `Esc` 返回。
  - 六个评分键排成一行、用平常的话（`0 完全忘记` ... `5 轻松掌握`，终端窄时用短词），提问改成「记得怎么样？」，不再提调度算法的名字。题型和考点淡淡地放在题目上方；题组名、第几题和状态标记在同一行；只有开着原始 TeX 显示时才出现 TeX 标记。
  - 掌握程度只有一种叫法：知识地图里的标签和答题后那一行用同一张表，同一个等级在两个画面里读起来一样（知识地图以前写「掌握 / 学习 / 新题」，现在写「已掌握 / 学习中 / 未学」）。
  - 未验证：在真实终端窗口里的表现（只在 120 列和 80 列下检查了渲染出的页面）；用鼠标点评分；ASCII 模式和浅色主题；宽于 140 列、用真实模型打开讲解时与卡片并排的样子。
- **长页面靠下的下拉选项可以正常选了。** DSH 插件里设置页比面板高，在页面靠下打开下拉时，面板会往回跳到顶部：列表开在屏幕外，本该选中选项的那一下点在了页面上（#1957）。
  - 列表打开时会把已选项滚进视野，而这个滚动会一路带上所有可滚动的祖先，包括 StudyHub 自己的滚动区。现在打开列表的头两帧会把这块滚动区按住不动；列表自己那个框照样滚到已选项，打开期间滚动页面也和以前一样。Select 和可搜索的 Combobox 都改了。
  - 这不止是插件里的画面：只要 StudyHub 比窗口高、由它自己滚，靠下一屏以上之外的下拉以前都会这样。
  - 已在 Chromium 里按界面大小 50%、70%、90%、100%、110%、125%、150%、200% 核对：页面不动、弹层宽度和位置都贴着它的输入框、列表靠后的选项也选得中。
  - 未验证：改完后在 DSH 插件里手点过一遍（改动前跳动的现场就在那里，也是浏览器测试滚的那块滚动区）；终端版自己画的列表。

发布前没有核对：这一节里最后几项改动当天才并进 main，没有在经验通道上跑满一天的真实使用；发布清单里的真实环境项一项都没做（真实 DSH 窗口与真实题库、跑一道题并发布草稿、导入音频、在「原始页面」看扫描页、真实模型）。上面的改动由 CI 和每项改动自己的自动化测试覆盖，涉及模型的地方用的是模拟模型。

## 5.5.1 — 2026-11-30

- **有两份及以上知识骨架的学习库又能打开了。** 从 5.4.0 起，这样的学习库一直停在「学习库还没有打开」，底部提示 `Cannot read properties of undefined (reading 'filter')`。学习库里的数据没有受影响，更新后重启 DSH 即可。未验证：没有拿到反馈者本人的学习库，是用同样的两份骨架在本机复现的。
- **考点清单只选部分页面时，不再把没选的页说成读不出来。** 以前按页码范围生成的清单，会把没选的每一页都记成“没有可读文字”。未验证：已经保存的清单保留原来的记录，重新生成才会改正。
- **生成考点清单前，会提示几乎读不到文字的页。** 一份资料里有不少页除了页码和每页都有的那行字就没什么内容时，新建页面会列出这些页，说明考点清单列不出它们的内容，并指向「添加资料」里的「PDF 解析」。仍然可以直接开始。长课件里个别的这种页（封面、章节分隔页）不提示。未验证：在测试课件以外的课件上，这个提示出现得多不多。
- **幻灯片里没读进来的内容现在会说出来。** 嵌入对象（公式编辑器对象、Visio 图、插入的文档）、用图片填充的形状、只在某一张上用的背景图，以及旧版 .ppt 里的任何图片和对象，以前都是悄悄漏掉，结果一张幻灯片可能只剩页码和课程名。现在导入结果和阅读器都会指出来。几张幻灯片共用的背景图算装饰，不提示。已经导入过的课件，重新导入同一个文件就能补上提示。未验证：WPS 和 LibreOffice 保存的文件（用 Microsoft PowerPoint 保存的文件检查过）。
- **书房声景开始播放时不再突然「炸」一声。** 之前每次打开后第一次点「播放」，开头一瞬间远比你设的音量响。现在第一次播放、以及停止后再播放，声音都从静音用约 2 秒慢慢升到你设的音量。未验证：没有用扬声器实际试听（量的是本机 Edge 里的输出信号），也没有在 DSH、桌面应用、Safari 或 Firefox 里试过。
- **填空题的背景不再丢，「修题」也不会再报告一个你看不到的修改。** 别的 AI 出的填空题，常把题目背景和带空位的那句话分开写，题卡以前只显示那句话。
  - 现在背景显示在那句话上方，做题页、错题本、本轮回看和终端版做题页都一样。学习库里已有的题也适用，所以有些题会多出一行。背景里原样写着答案时仍然不显示。
  - 修题时想改题干、却没有改到那句话的修改，现在不保存，也不发信。模型会再试一次；还不行就在题目下方写明原因，并给出「重新提交」。
  - 以前修题后只在信箱里看到的新题干，只要里面没有答案、也没有空位标记，现在会显示在旧句子上方；想合成一句，可以再修一次题。
  - 未验证：真实模型会不会照新的要求改；DSH 实机、桌面版和真实终端；浅色主题和窄窗口。语音转交、口头模拟和跨笔记本搜索仍然读不到背景。
- **后台助教不再把填空题显示成“undefined”。** 任务面板和它列出的前置题候选现在显示填空题的那句话；别的题组里恰好和当前题同编号的题又能被列为候选；查重和“题干在问资料怎么说”的检查也改为读那句话。未验证：没有用真实模型试过，只在测试里用了模拟模型和保存好的题库检查。
- **录音导入和课堂实录里「没有可用的文字处理模型」的提示，现在统一叫「生成模型」，和设置里的叫法一致。** 以前同一件事在页面上叫「生成模型」，课堂实录、保存课堂、导入字幕时却叫「对话模型」，检查也写了两遍。现在只有一处检查、一种说法。未验证：真实运行时的每个界面，只核对了两种语言的提示文字。
- **填空题按当前的填空句子查重。** 发布草稿、修题、续补和直接追加题目时，共用背景的不同填空题可以一并保留。重复的填空句子和学习目标仍会被识别。题组里原本就有两道句子相同的填空题时，这两道题仍然可以修改，只要这次修改没有新造出重复。草稿查相似题时也会比较其他题组里的同编号题，并跳过正在编辑的已发布原版。未验证：使用真实模型的完整流程，以及已安装的宿主应用。
- **章节牌组安排卡片复习时，会遵循上级课程的休息日和学习星期。** 章节另有设置时，以章节自己的设置为准。分散复习负荷和同源题时，只计算仍在使用的牌组。未验证：桌面端真实学习库里的复习排期。
- **助手查找已有的题时，填空题现在按它现在的内容被找到。** 查找会读填空题现在的句子、答案和其他可接受的写法，以及选择题的选项，所以改过的题用新写法能搜到，不会再被旧写法搜到。结果里的句子用空位代替原来的标记。内部空位编号不参与匹配。「找功能」里的内容搜索也一样：结果用空位显示，内部编号不参与匹配，仍可以用答案和同义说法搜到题。
  - 斩题组里冻结的题，除非明确指定那个题组，不再出现在查找结果里。
  - 未验证：真实模型做 AI 带学时的查找；很大的学习库；已安装宿主应用里的「找功能」。
- **整理学习库时，案例分析题组会保留自己的案例原文和隐藏线索。** 管理题组和 AI 整理会阻止案例题组被合并或拆分。录题、导入 JSON、从阅读器补题和发布下一部分时，可以选普通题组。原定并入案例题组的旧草稿可以另发为新题组。你仍可编辑、修复案例题组本身，或调整它的排序和课程。合并普通的薄弱项练习题组时，案例会关联到接收练习的题组。
  未验证：真实浏览器里的整理操作和真实模型生成的整理建议。
- **陪学助教现在按题目当前的样子讲解和出题。** 改过填空题的句子、或改了选择题哪一项是对的之后，答错时的点拨、「还是不懂」的再解释、变式练习，以及判断这道题难度层次的依据，都用新的句子、现在的空位答案（包括每个空接受的其他写法）和标为正确的选项，不再用旧的；没有存题干的填空题也不会再带着空的题目和答案发给助教。
  - 未验证：真实模型。
- **急救实验会按改过的题干和答案出题。** 填空题会带上接受的其他写法，错答也会按题组和题目查找。没有指定题组时，急救实验在指定课程内找题。未验证：浏览器和真实模型。
- **导出的复习全书里，每道填空题只印一遍，和题卡上看到的一致。** 以前每种导出（Markdown、文件夹、网页）都把那句话印两遍，或者把你上次修改之前的旧句子放在新句子前面。
  - 题目有背景时，背景仍在前面，后面是带空位的句子，两段还是写在同一行。背景里直接写着答案时不再印出来。
  - 填空题没有空位答案、或选择题没有标出正确选项时，答案册改用题目里存的答案，不再显示一条横线。
  - 带代码块的题现在把代码留在自己的列表项里（第一行之后的各行缩进两格），题目列表不会再被代码截成两段。
  - 未验证：用 Pandoc 或文字处理软件打印导出文件里真实的代码题；大型真实学习库的导出。
- **课程生词表会显示填空题当前的来源句子。** 关联题目移到其他题组后，只有唯一匹配的题目才会用于显示来源和掌握状态。未验证：浏览器。
- **「为你定制」不再丢掉同一考点的变式题，也不再被用不了的变式卡死。** 同一个考点的两道定制题现在都会保留，点「去练」可以正常开始。如果备好的变式全部用不了（比如它引用的资料已经删了），它们会在报一次原来的提示后被清掉，不会每次点都再报错；信箱里的变式提醒点开后会标为已读，并打开原来的那道题。这次修复前就卡住的变式，下次点「去练」时会开始练或被清掉。未验证：真实模型和桌面端；没有逐个点界面，只验证了背后的学习库行为。
- **在待办看板撤销删除后，任务会回到学习安排。** 你可以再次从学习安排开练或完成这个任务。未验证：桌面端的撤销提示。
- **正文里落单的双美元符号（包括冒号后面的，如“Print the PID: $$”）不会吞掉章节标题。** 转换后的资料和复习全书用同一套规则识别独立公式；一行里有大量反引号时也不再读得很慢。未验证：用外部工具转换 PDF 的完整流程。
- **更新资料版本、重新导入或合并录音后，仍可以为没覆盖的部分补题。** 旧版资料和相关录音的可用题组也能选作补题目标。如果关联题组都已归档，或其中的关联题目都已暂停，补题不可用，弹窗也会显示实际状态。未验证：真实浏览器交互和真实模型。
- **「修题」或改题型会保留已完成轮次的成绩。** AI 正在批改的题要等出结果才能修改。修改评分标准或分值会重新安排这道题的复习进度，并请你在尚未完成的轮次重新作答。进行中的考试保留开考时的题目，案例分析题保留原题型。更新前生成的「今日计划」建议如果包含有评分标准或分值的题，请重新生成后再接受。
  未验证：真实模型和浏览器里的修题。
- **模拟考试和案例分析卷现在逐题记录用时。** 笔试累计限时内你每次停留在该题上的时间。案例卷采用答题页记录的逐题用时，已有原始逐题用时的旧案例卷也会按该时间统计。更新前考过的笔试里，答了两道及以上的，每题记的都是从开考算起的时间，不可信：这些题现在按「未计时」处理，考试教练不再因它们把你的旧答案永久判为超时，用时估计也不再用这些样本。不用再答题，更新后考试教练的限时练习状态可能从「超时」或「部分验证」变成「未计时」，「超时」的数量变少、「未计时」的数量变多，用时估计和学习场景里的答得慢提示也可能变化；已存的答题记录本身不改。只答了一道题的笔试不受影响。未验证：在已安装桌面版中实测整场考试用时，以及带旧考试的真实资料库。
- **打开「闪卡也可以用 AI 批改」后，普通闪卡有了写答案的框；「AI 批改」在闪卡翻看里不再报错，切题回来也不会丢掉「重新提交」。** 设置打开时，闪卡和开放题一样有答案框，「AI 批改」是按框里的内容给的次要按钮（说话会接在框里已有的字后面）。闪卡翻看里，选择题、判断题、填空题和动手任务不再出现这个必然失败的按钮；带评分标准的开放题也不会在自己的提交按钮旁边再多一个批改按钮。批改失败后，切到别的题再回来、或刷新页面，「重新提交」都还在。
  - 未验证：真实麦克风和真实模型下的语音输入；除语音作答页面测试外的真实浏览器表现；新答案框在手机上的排版。
- **AI 带学里主会话打开的支线题，现在会出现在工作台里、能作答，做完还会带你回到原来那道题。** 以前支线选择题到了界面上没有选项，工作台里没有可点的选项也走不出去，在练习页点「接着做」还可能整页空白。
  - 主会话一打开支线题，工作台就切到那道题；答完（或者你暂时不想做）点「回到原题」，回到你原来在做的题，没写完的草稿还在。支线题不会再顶掉你同一题组里没做完的那一轮，返回时它会被关掉。
  - 旧版本留下的、还没做完的支线题也能看到选项并作答，不会再被当成它所在题组的普通一轮接着做。
  - 未验证：在 DSH 里接真实主会话、桌面版和真实浏览器里的表现；选择题以外的支线题只在题库层和挂载后的工作台里试过。
- **AI 带学里的填空题现在能作答，动手任务也会列出验收标准。** 以前填空题只露出 {{a}} 这样的占位符、没有地方填，点「揭晓答案」还弹出一句英文报错，走不下去；动手任务藏起了验收标准，点「我掌握了」没经任何检查就记成通过。
  - 填空题现在有填空位，提交和判对错与练习页一样。动手任务显示验收标准和练习页相同的入口：在主会话里检查，或者按「自报，未验收」如实报告。
  - 题库现在不再接受用一个分数直接通过动手任务；要走主会话的检查，或者自报。
  - 未验证：在 DSH、桌面版和真实浏览器里的表现；填空位和验收标准在窄的工作台栏里好不好看；工作台里没有语音作答和英文翻译开关。
- **信箱里关于已斩、已暂停或已归档题目的信，不会再一直亮着红点，点开会告诉你为什么打不开。** 以前点这样的信会弹出英文报错，信也一直是未读；现在点开就标为已读，并提示这道题已移入斩题组、已暂停，或要先恢复所在题组。填空题的信在列表里也显示题目现在的句子。未验证：DSH 实机窗口里的样子；提示只在单元测试里验过，没有在真实界面上看。
- **「只用付费密钥」现在跟着这场课堂实录走。** 以前勾选后，再点「接着录」「重试失败的翻译」「保存为资料」或「校对后保存」（尤其是刷新页面后，或从历史里重新打开），仍可能悄悄用免费密钥。现在这四步都沿用你给这场课堂选的设置；没配付费密钥时，会在发出任何请求前说明。若因此做不出课堂笔记，文字稿照常保存，并告诉你原因。未验证：用真实的 Gemini 密钥和真实课堂；在应用里手动点这几个按钮。
- **卸载了你选中的本地转写模型后，只要另一档还装着，课堂实录和语音作答不再一起失灵。** 以前设置仍指着已删除的模型，两处都用不了，要重装才行。现在会改用另一档已安装的模型，并把它显示为当前所选；卸载后设置页也会重新读取设置。一档都不剩时，仍会用中英文告诉你先去安装。未验证：用真实的速度档、质量档模型和真实麦克风。
- **口头模拟使用改过的填空题和选择题答案。** 题干、追问和评分都会按改过的题目处理，报告也会列出每个空位接受的其他写法。未验证：浏览器和真实模型。
- **按周和按考试日期排期的备考计划都会按定制方案中选定的章节安排。** 每日清单、学习进度和没排下的节数都按所选章节计算。未验证：桌面端里的真实课程。
- **在复习全书里做标记后，备考计划会自动刷新。** 点「已看」「卡住了」或「读完了」后，回到备考计划就能看到更新。未验证：真实浏览器和桌面端里的操作。
- **备考计划的复习日从计划开始日期算起，再次保存计划也不会把开始日期挪走。** 改每天分钟数或休息日时沿用原来的开始日期（没写开始日期的计划仍从第一次保存那天算起；想重新开始，先删掉计划或写明一个日期）。复习日轮流安排不同的考点：最久没看的排在前面（标成「已看」的考点会排到后面，等别的考点都轮过），不再每次都是同样最弱的那几个；当天因为你看了计划外的考点而没排上的考点，会排在下一个复习日的最前面。计划进度按整个计划的天数计算。复习日标成「已看」的考点会留在当天的清单里，显示「已完成」，所用时间也计入当天安排。未验证：桌面端里的真实课程。
- **练习时，掌握度更新不会让题目跳动。** 「本组」掌握度更新时，仍能点中你要标记的生词。未验证：桌面端和浏览器文字缩放。
- **关联前置题时会找准题组。** 多个题组有同编号的题时，需要选定题组才能关联。前置题列表也会显示修改后的填空句。未验证：已安装桌面版中的前置题列表。
- **不同题组中同 ID 的题各自保留笔记和陪学更新。** 练习页和原文关联显示各题保存的问答，一道题的陪学点拨（以及告诉助教的此前要点）只来自它自己的题组，陪学改题和撤销跟随所选题目，没有记录题组的旧陪学记录只在没有别的题组有同 ID 的题时才显示，学习会话回看能区分新出的题和复用的题，博客草稿按实际作答判断是否已练习。未验证：已安装桌面版的界面。
- **从填空题写出的学习笔记，现在是题目当前的句子和答案。** 在填空题下点「写笔记」或「存进笔记」，「核心概念」里是现在的句子（空位照常留空）和现在每个空的答案，题目没有单独存题干时也一样，不再抄改题之前的写法；同一道这样的题存进笔记两次，也不会每次在末尾多加一段空白。
  - 未验证：浏览器里的实际显示。
- **混合刷题时，评分和复习日期各自跟随原题。** 撤销会恢复实际作答那道题的评分，同类题的复习日期按题组分别更新，阶段检验也会显示修改后的填空句。未验证：已安装桌面版的界面。
- **「本轮设置」里的章节列表点一次就能打开。** 首页的学习安排加载后，已打开的列表也留在可见范围内。未验证：DSH 和桌面版宿主。
- **在最后一题斩题或跳过时，不会再丢下用「先跳过」放一放的题就结束这一轮。** 现在会先回到它们，一道都不剩才结束。正在批改的题、进行中的模拟考试里的题也不能再斩：「更多」里的斩掉此题会变灰并写明原因，「管理题组」里点斩也会给出同样的提示。
  - 未验证：真实浏览器里的表现；真实模型批改时的情形；语音转交在批改进行中斩题。
- **「试一道同类题」里的填空题显示成空位，不再露出原始标记。** 同类题列表、原题那一行和「原题：……」这一句里，推荐的填空题以前会显示 `{{blank2}}` 这样的字，现在和错题本一样显示空位。「原题」这一句也改成题目现在的句子，不再是改题之前的旧写法。
  - 未验证：真实浏览器和窄窗口；其他显示题干的列表。
- **带学抽屉显示填空题或选择题当前的题干。** 「查看参考答案」和老师收到的材料都采用当前的正确选项或空位答案，并包含接受的其他写法。英文界面用英文分号分隔多个答案。老师说出了任意一个空位的答案，抽屉也会识别为透露答案。未验证：浏览器和真实模型。
- **看过答案只算那一道题，题移到哪里，记录跟到哪里。** 不同题组里编号相同的题各自记录是否看过答案；看过答案的题合并到别的题组、拆分出去、发布进题组，或经修题、编辑重新发布后，仍记为看过答案。在考试教练里对样题点「查看参考答案与评分标准」时被标记的题也是这样。在这个版本之前就已移动过的题，在新题组里不再记为看过答案，之后答对可能算作独立答对。以前只因别的题组里同编号的题看过答案而被记为看过答案的作答，只要那道题还在原题组里，在备考就绪和知识点证据里重新算作独立答对（看过答案的记录存满 500 条之后不再这样更正，因为最早的记录会被挤掉，分不清了）。题目在两个题组之间来回移动，不会让这份记录越积越多。未验证：已安装桌面版中的完整流程；合并两门课程时移动的题只在单元测试里检查过。
- **录音或字幕逐字稿被「让模型复核这 N 处」改写后，你的划线、词解、批注、待出题和译文仍然留在这份逐字稿上。** 以前，复核之后第一次保存划线、词解或批注，会把之前所有的都永久清掉；删除标记或清空「待出题」没有效果（刷新后又回来）；首页不再给这份逐字稿推「重读 N 段」；之前的译文既不能沿用也没有保留。现在，原文还在逐字稿里的内容都会保留，并在新文字里重新找到位置；复核真正改写的那一段上的标记和批注，会像新版本资料那样变成「已过期」，可以清除，也不会妨碍新的标记：把改正后的字再划线或再写批注，会在旧标记旁边新建一条（以前新划线被直接拒绝，新批注会并进旧批注那一组），已过期的批注会列在「原文已更新」里，可以在那里移除（以前你写下第一条新批注之后它们就不再列出了），已过期的「待出题」段落也不占 40 段的名额、不会送去出题。同一处被复核改了两次、留下两条已过期标记时，它们各自列出，清掉一条不会带走另一条。已经因此丢掉的标记和批注（复核之后、本次修复之前保存过东西）找不回来了；复核后还没动过的会保留。被复核改写的段落的译文不会套用到新文字上；译文面板会一直告诉你有多少段（以前你第一次新翻译之后它就忘了），之后再复核把原来的字改回来，那段译文也会回来。未验证：没有用真实录音加真实模型复核后在浏览器里读回，只测了存储层里被改写的逐字稿。
- **填空题可以翻译了，改题之后英文也会跟着更新。** 只有一句带空位的话的题翻译会失败；改了填空的句子或空位，或者改了选择题哪个选项正确之后，卡片上还留着旧的英文和旧的答案。现在英文按卡片现在的内容生成，改题后会重新翻译。已经保存过的填空题和选择题的英文，下次点翻译时会重新生成一次。未验证：没有用真实模型试过，只在测试里用了程序自带的模拟模型。
- **练习页的「撤销」现在会把题目还原成作答之前的样子。** 让助教批改过的开放题，撤销后回到有答案框的状态：你写的字还在，「AI 批改」按钮也在，不会再直接翻出答案、也没法再打字；只点了「写完了（自报）」的动手任务，撤销后参考实现仍然藏着，之后在主会话里检查通过，仍算你独立完成；带评分标准的题，数字键也不会再直接给它打分。自己翻面自评过的闪卡或题目，撤销后仍停在答案面，可以重新选分数。
  - 未验证：真实浏览器里的表现；真实模型批改时的情形；这次更新之前已经作答的一轮，撤销时按作答方式还原，不一定与当时屏幕上一致。
- **语音带学包现在也会列出以纯文本保存的旧填空题答案。** 填空题会显示可接受的其他写法，选择题会显示正确选项。填空数据为空时会使用卡片已有的题干或答案。口头考试、陪学的参考答案和题目笔记也同样读取这些旧答案；句子只写在题干里的旧填空题，空位显示为空格，不再露出原始标记。未验证：用真实语音客户端完成交接流程。
- **课程阅读显示填空题和选择题当前的答案。** 阅读里会列出每个空位接受的写法，也会显示改过的正确选项。未验证：浏览器。
- **前置题的数目现在和实际练到的一致。** 标生词补出的检查题分两层，原来题卡上只数第一层（实际 5 道时可能写 2 道）；现在整条前置链一起计数、列出和练习，基础的排在前面。前置题这一轮的标题按里面实际的题数写，不会再出现标题写 3 题、进度却是 3 / 5。在列表里点某一道，现在只练这一道。暂停的题和归档题组里的题不再计入。补生词时，没有被任何词列为基础的第二层检查题，现在直接挂到原题下，不再漏掉。未验证：真实模型返回的补词结果、真实 DSH 宿主里的界面；以前补词时已经漏挂的检查题不会自动补挂。
- **陪学改题写到一半时，题目上多了一条课件链接或发布检查标记，改写不再被白白丢掉。** 只有这条链接或标记变了时，改写照常生效；这段时间里你自己改了题目，仍会丢弃改写。课件链接也不再算作题目被改过：发布编辑过的题组时这道题的复习进度会保留，重新打开引导练习时也不会被当成题目已修改。未验证：真实模型、真实课件；课件刚挂上就发布编辑过的题组。
- **只被当作前置题顺带算过的题，不再让考点出现考试日预测。** 复习全书里考点的考试日预测（稳 / 可能滑落 / 偏弱）把你从没答过、只是答了依赖它的题才被往后推的题也当成答过，于是这个考点可能被显示成「可能滑落」。现在这样的考点按「还没开始」显示，和计划里的「已完成」计数一致。不用再答题，更新后这样的考点的预测可能消失或改变，它的题也不再出现在有风险的题里。未验证：有考试日期并且有这类前置顺带记录的真实资料库。
- **答题后「脱离薄弱」和等级升级的提示，从地图上原来的等级算起。** 以前动手题答错后又点了「写完了（自报）」，或重做之后，这行提示可能从错误的等级起算，漏掉或编出一次脱离薄弱。现在从这道题答之前地图上显示的等级算起。只影响更新之后的答题，已经显示的内容都不变。未验证：自报之后真实练一轮。
- **一道题的用时不再包含等 AI 批改的时间。** 在后台批改的书面练习题，以前会把批改结果回来之前的等待也算进这道题的用时，使用时估计和本轮显示的时间偏长。现在用时到你提交答案为止。更新前已批改的答案保留原来的用时，所以现有的数字都不变，只有之后批改的答案按这种方式计时。未验证：用较慢的真实模型做一次后台批改。
- **前置题一栏显示的掌握程度和首页地图一致。** 动手题先答过、之后又点了「写完了（自报）」，这一栏会把它列成未学，地图上却是薄弱、学习中或已掌握；自己评过 5 分的题还会丢掉已掌握。不用再答，这样的题现在在这一栏里和地图上一样显示为薄弱、学习中或已掌握；只自报过、没真正答过的题仍显示未学。各处的数量和百分比都不变。未验证：在带有自报动手题的真实资料库里练一轮。
- **更新前保存的练习轮次，不再显示凭空出现的掌握度下降。** 「本组掌握度 a% → b%」把开始时存下的百分比和现在算出的百分比相比，而你只「自报」过的动手题，两边按不同规则计算，所以旧的结果页（或跨过更新还开着的一轮）没有新答题也可能显示 45% → 0%。更新前保存的轮次（含旧的阅读器练习）现在不显示前后对比；更新后开始的轮次用同一规则对比。编号拼起来相同的不同题组和题目，也不会再被当成同一道题。未验证：跨过更新仍开着的真实一轮。
- **恢复斩掉的题时，即使两道斩掉的题编号相同，也会恢复对的那一道。** 斩题组里的「恢复原题组」，以及在一轮练习里斩题后点「撤销」，现在会把来自那个题组的题放回去，终端版也一样；以前放回的是编号相同的第一道，两道题的前置关联也都被挪到它身上。现在每道题恢复时只带回指向它自己的前置关联。只给编号的调用方（主会话）在斩题组里只有一道这个编号的题时照常恢复；有好几道时会提示指明原题组，不再恢复错题。这次更新之前斩掉、又恰好同编号的两道题，别的题组指向它们的前置关联分不清是谁的，会等最后一道恢复时一起跟过去。未验证：终端版和已安装桌面版的界面（终端版只跑了它的自动测试）。
- **答错的题在你自己答对之前，各处都算待巩固。** 以前你答了一道依赖它的题，应用会把这道错题的复习时间当作你已经答对而往后推，统计页和首页题组行就显示它已清掉，错题本和薄弱考点却还列着它。现在统计页的薄弱数、练薄弱和首页题组行的待巩固数（以及它后面的待巩固重练）都和那两处用同一条规则。不用再答题，更新后这些数字可能变大，不会变小：之前答错、后来这样被往后推的题会重新算进来。它的掌握程度、掌握度百分比和复习日期都不变；地图上的薄弱数仍按掌握程度算。未验证：有这类记录的真实资料库。
- **带学会按轮次保留已选选项和卡壳思路。** 刷题和模拟笔试会保留你提交的选项。答前写下的思路会随同这道题的本轮作答保存，在结算页补写的思路会记在本轮首次作答上。
  - 未验证：真实模型回复与浏览器界面。
- **试一道同类题可以打开其他题组里编号相同的题。** 未验证：已安装的宿主应用。
- **标为代码的填空可以输入多行。** 即使题干没有多行代码块，这类空位也会显示多行输入框，可以原样填写反引号、美元符号、转义符和换行。未验证：已安装的宿主应用。
- **从「更多 › 练习与复习 › 总纲」看整门课。** 导入资料后就能看章节，再从页头打开复习全书、知识骨架或知识图谱。以前固定在主导航的入口仍能用。未验证：未在已有学习者的 DSH 安装中升级。
- **可以在桌面版或本机助手中检查题库草稿。** agy 和 Codex 的开场提示会指向随包提供的 CLI。打开已保存的草稿，在「更多 → 发布前检查」中离线查看逐题问题，点击「仅发布题组」发布通过独立审阅的题目，稍后可随时练习。未验证：真实模型复审和发行安装包。
- **考试教练按实际作答的题目记录证据。** 不同题组的同编号题各自计算练习、反馈、答案暴露和隔日迁移。资料覆盖与样卷暴露检查会读取当前填空句子。
  - 未验证：真实模型生成与浏览器界面。
- **在「考试」里选下一步要做的事。** 拿到样卷可以先去教练校准考法，开启备考补习后可以看考点清单，考前可以直接进模拟考试。模拟考试沿用你选过的题组和设置。未验证：正在使用的 DSH 安装升级。
- **全选发给主会话的内容时，附注会立即展开并一并选中。** 剪贴板不可用时，也可以手动复制完整内容。未验证：真实 DSH 会话、桌面版及 Chromium 之外的浏览器。
- **关闭图片预览后，焦点立即回到放大图片按钮。** 关闭后可以用键盘从图片所在的位置继续。未验证：DSH、桌面版及 Chromium 之外的浏览器。
- **课堂实录可以把卡点接到课后练习。** 听课时标记卡住的句子，课后先预览补入的上下文，再出题。也可以用课程已有题目做一轮热身，或从刚保存的文字稿出题。出题草稿有题后，摘录才会出现在资料里。
  - 未验证：真实转写及模型服务。
- **默认主导航现在有三项：学习库、资料、创建题组。** 沿用默认顺序的学习库升级后，错题与待巩固、考试和统计会在「更多」里。可以按住拖回主导航，自己固定的页面保留原位。考试临近时，导航会提示考试日期。未验证：学生长期使用新布局的情况。
- **跨笔记本搜索支持笔记标题、题组标题、主题、学习目标和题干。** 即使匹配的题目很多，前 50 条结果也会优先保留标题。未验证：在已安装的宿主应用中搜索。
- **刷题支线和带学都只给一个清楚的返回入口。** 作答时它在顶栏；结算页上它是成绩下面的按钮，页头不再重复。 未验证：带学的窄屏键盘顺序（那次复测被中断）和已安装的桌面版。
- **考点进度保留已验收的结果。** 后续离线自报会保留之前的验收结果，完成伴学后只给它关联的题目对应的考点记进度。
  - 未验证：浏览器界面。
- **评分项统计不会被普通练习挤掉，结算页也可以改分。** 原题、待看订正和结算页都能处理订正，苏格拉底带学会记住已经用过的帮助。未验证：下一版从发布渠道安装后的流程。
- **没有标题的资料打开时，阅读区不再横移。** 多页资料加载时会预留目录的位置。没有标题时，仍可打开「目录」请 AI 整理。未验证：DSH、桌面版和 Chromium 以外的浏览器。
- **知识骨架和急救实验只挂回自己所属的题组与题目。** 保存、编辑、检测和练习骨架时，每道题都保留所属题组，两个题组用同样编号出题不再互相串。旧记录没有指定题组时，只有编号在本课程内唯一才会挂载；伴学自动匹配、抽屉题目和课程大纲都会读取修改后的题干与当前答案。未验证：全量测试和已安装的桌面版；这次只跑了骨架、伴学与发布相关的定向测试。
- **严格组卷可纳入小问编号相同的不同案例卷。** 每套案例卷各自保留材料和小问，两套都能填入案例大题。
  - 未验证：浏览器界面与真实模型生成。
- **用 HY4 Flash Free 补齐生词时，助教有更多余量写完检查题。** 通过 OpenCode Go 使用这个模型时，以前可能中途停止、一道题也没保存的补词任务，现在可以写完并保存。未验证：其他版本的 HY4。
- **终端混练按题组区分同 ID 的卡片。** 翻译、AI 讲解、已存追问、考纲重点标记和卡顿提示各自跟随所属卡片。切换卡片后，上一题迟到的 AI 结果不会出现在新题上。未验证：连接真实 AI 服务时的翻译和评分。
- **后台任务操作完成时，新打开的确认框会保留。** 在上一个请求还在进行时，即使对同一个任务重新打开删除记录或清空请求轨迹的确认框，新确认框也会保留。未验证：真实后台任务服务返回延迟响应的场景。
- **错题本支持隔日独立复验。** 在待复验视图里查看哪些题已经可以练习，一次开启当前范围的复验练习。隔日独立答对后，该题退出待复验列表。
  - 未验证：浏览器交互及测试环境之外的生产时区。
- **设置整理成了九个分类。** 列表分三组：「常用」下是「界面」「学习库与模型」「练习与复习节奏」「出题与笔记偏好」；「课程与扩展」下是「课程管理」「资料解析与检索扩展」「学习画像与引导」「备份导入与更新」；「高级」下是「使用记录与实验功能」。当前运行环境用不了的分类不会列出。未验证：没有在已安装的 DSH 或桌面版里检查。
- **从「资料」开练，会接上没做完的那一轮。** 点「练这一章」「练整份资料」「练待巩固的题」时，如果同一批题还有没做完的一轮，就接着做，不再另开一轮。未验证：没有在已安装的 DSH 或桌面版里检查。
- **练习页的本轮工具收进了「更多」。** 「查看 N 份资料」「去资料选页做题」「在总纲中查看」「知识骨架」和「在右栏打开」都在题目下方的「更多」里，用得上时才出现。题目移往右栏时，「更多」会显示正在处理。未验证：没有在已安装的 DSH 或桌面版里检查。
- **「批量整理」放到了「资料」页头。** 页头放不下时（例如窄窗口），它收进「更多」。未验证：没有在已安装的 DSH 或桌面版里检查。
- **题目上方的出处会打开这道题的资料。** 题目有自己的资料时，这一行显示章节名（没有章节时显示资料名），悬停提示里有资料名和章节，点它打开资料。要跳到总纲，用「更多」里的「在总纲中查看」。未验证：没有在已安装的 DSH 或桌面版里检查。

更正 5.5.0 终端版更新说明。每份案例卷只使用一个题组，作答草稿按题目保存。笔试模拟考试中，跨题组同号题的修复涉及已选选项和题目标记。

发版前检查过：最后一次合并时在 Windows 上跑过含浏览器测试的全套（15031 项；失败的 8 项已修好，或单独重跑通过）、拉取请求上的 CI（Linux 和 Windows 冒烟）、桌面版测试，以及在真实的 DSH 0.2.2-rc.5 宿主里用模拟模型跑的端到端检查（`npm run qa:dsh`）。没有检查：体验通道真实使用一天、真实模型、真实资料库、装好的桌面版；npm 上的 `latest` 没有更新。

## 5.5.0 — 2026-11-29

- **当前课程的掌握度不再把未激活的子课程算进去。** 学习一门带有未激活子课程的课程时，首页和掌握图谱里的掌握度百分比和题数会去掉这些子课程，和课程的题数、到期数一致；那里整个学习库的掌握度也不再计入未激活的课程。把某门未激活的课程选为当前课程时，仍会照常计算它。未验证：没有在真实浏览器和交互式终端里看过（数字和界面渲染都有自动化测试）。
- **PDF 转换入口与设置页新增「想用外部工具转换？」外链参考与 3 步导入指引。** 在「解析 PDF」、转换失败的任务详情以及「设置 › PDF 转换」里都可以展开查看 4 个常见外部转换工具的纯文本可复制链接（含需登录 OpenXLab 账号的 MinerU 官方网页版，下载的 .zip 解压后导入名字以 `_content_list.json` 结尾的文件）、第三方上传隐私说明和不作保证的声明，以及转换完成后如何导入 StudyHub（支持的格式、导入入口，以及公式丢失、扫描件仍是图片、非 UTF-8 编码时怎么办）；这份指引本身不会替你调用这些工具，也不会代传文件（可选的 MinerU 云端转换是另一项需要你自己打开的设置）。未验证：没有在真实桌面客户端或 DSH 宿主浏览器里看排版和复制到剪贴板。
- **损坏的桌面版配置文件在同一瞬间连续备份时，不再因为重名而重置失败。** 同一毫秒内对损坏的配置文件做两次备份（先覆盖保存，再点「备份并重置配置」）以前会用同一个文件名，第二次被拒绝并提示备份失败；现在每份备份各有自己的名字，两份都会保留。未验证：在桌面版里用真实损坏的配置文件操作（固定时钟的自动化测试已覆盖）。
- **新版本要等桌面安装包能下载了才会提示；来得太早的桌面版一键更新会用平常的话说明。** 发布页现在要等 Windows 安装包和桌面版更新清单都上传完才公开，桌面版不会再提前约 20 分钟提示一个还装不上的版本。如果一键更新仍然找不到新版本（刚刚发布），升级窗口会显示「桌面安装包还在上传，几分钟后再试」，不再显示更新程序的英文报错，下方的手动下载仍然保留；其他原因的更新失败照常显示各自的原因。未验证：一次真实发布经过两个发布流程的实际运行（只测试了它们的定义和发布脚本），以及在运行中的桌面版里看到的提示（组件测试已覆盖）。
- **首页不再叠出一团图例说明。** 掌握度图例的 5 个说明框原来不用悬停就叠在一起（窗口较高时就在右下角）；现在只在悬停或键盘聚焦时出现。未验证：没有在 DSH 实机和桌面版里看。
- **各页面对得更齐。** 宽窗口下任务页和其他页面从同一条左边缘开始（把任务展开到全屏时仍占满）；标题在第一行的页头里，按钮和标题对齐；设置里的分组名、创建题组的两个分区读起来像标题；总纲里的长说明限制了行宽；「参考样题」里的「样题格式贴合度」滑块不再是浏览器默认蓝色，上传说明单独成行。未验证：没有在 DSH 实机和桌面版里看，没有在 Safari、Firefox 或读屏软件上试。
- **做题页更整齐了。** 标准宽度下工具和上一题 / 下一题回到同一行（刚给上一题评过分、多出撤销按钮时仍会换行），「精致紧凑」外观下也一样；回答里的行内代码读起来像正文，不再像一个个按键；追问下面的操作排在一行、上下对齐；「这一章先别做题」的操作在说明下面排成一行；几处无边框按钮和上面的文字对齐，「看这题的原文」改成不带边框的轻按钮。第一次答错时只出现一个提示，不再两个叠在一起；解析标题不再比题干大；评分说明不再单独折出一个字。未验证：没有在 DSH 实机和桌面版里看，没有用真实模型，没有在 Safari、Firefox 或读屏软件上试。
- **桌面版可以提前启动 agy，回复来得更快。** 「设置 › 学习库与模型」的本机 CLI 卡片多了「提前启动 agy（预热）」：不预热、用过之后（默认：用过一次后，下一个 agy 最多等 10 分钟）、一直。卡片上写明了各自的代价（等着时约占 200 MB 内存）和适合谁。在一台电脑上几次实测，一句话回复从约 11–20 秒缩到约 5–10 秒，模型思考的时间不变。每个备用进程只回答一次，前后问题不会串在一起；「测试连通」总是现启动。只有桌面版有这一项，终端版仍是每次现启动。备用进程最多放 10 分钟。未验证：打包后的桌面窗口、其他电脑和其他 agy 版本、agy 空等超过 10 分钟后变慢的原因（忙时放了 30 分钟的一次用了 22 秒）、macOS 与 Linux 上的真实 agy。
- **学法的阶段检验在「适中」和「严格一点」下，不再把靠帮助才答对的题算数。** 一道题如果是看了提示、看了答案、问了助教或答案被展示出来之后才答对的，不再让「够进下一阶段了」亮起来。以前这条提示可能亮着，而阶段检验并不计这道题，点进入下一阶段就会被记成「未完成就前进」。「松一点」仍按答过计数，自报的答题继续单独统计；之后独立答对，检验会变绿，并清掉先前的跳过标记。未验证：没有在真实浏览器里看过（计数、排期和界面渲染都有自动化测试）。
- **以后从更新的版本回退到 5.5.0 或之后的版本时，不再丢失更新版本加的设置。** 回退之后继续学习、添加资料、修改其他设置或导入导出备份时，更新版本写入、而这个版本不认识的设置项（学习库、桌面版和本机工具的设置里）会原样保留，不再被静默清空；已知设置项仍按原有规则检查。回退到 5.5.0 之前的版本仍可能清掉这些设置。每日合集设置现在逐项回退，某一项取值无效不再连带重置其他项；保存书籍设置时会检查，并拒绝不认识的设置项。未验证：在桌面端界面或终端界面中对未来正式发布版本做真实降级。
- **交互伴学页里写在两个美元符号之间的数字，现在按公式显示。** 以前「衰减到 $0$」「ζ 越过 $1.0$」这类写法会直接露出美元符号；现在和其他公式一样渲染。「$100 to $250」这样的价格仍原样保留。未验证：应用里由真实模型生成的伴学页。
- **中英文 README 现在附有主要界面的截图，深色和浅色各一套。** 这些图片不在插件包里。未验证：推送后在 GitHub 网页上的实际显示。
- **课件里没读进来的图片，现在会明说是哪几页，并能一键发给主会话或 agy CLI。** 导入 PDF、转换结果或 PowerPoint 后，资料列表、导入结果和阅读器会说明哪些页或幻灯片因为只有图片而被跳过（直接导入的 PDF 也一样）；对转换后的 PDF 和 PowerPoint，还会标出文字旁含未识别图片、图表或 SmartArt 图形的页或幻灯片。在阅读器里，这样的页或幻灯片都有同样的提示，旁边有提问框和快捷发送按钮。在 DSH 里，当前主会话模型不能看图时，点之前就会提醒；在桌面版或独立模式下，会把本页图片存到工作区，并复制带图片路径的提示词给 agy CLI。未验证：在 Windows 和 macOS 的真实终端里连接外部 agy CLI 的端到端演示。
- **带代码的填空题，代码注释里不再泄露空位的答案。** 出题时，检查「注释泄露答案」的范围现在既包括题目说明，也包括带空位的那段正文；自动修复会把这类注释从两处一起删掉，所有空位原样保留。未验证：用真实模型出题、在应用里实际做一遍这类题（单元测试、端到端出题测试和变异探针已覆盖）。
- **终端版里，不同题组中同号的题不再互相串显或漏计。** 当两个题组里有同号的题（如 A、B 两个题组里都有 `q1`）时，终端版的模拟考（选择题选项、题目标记和案例题作答草稿）、新建笔记时关联题目的勾选、本轮练习总结里的错题，以及连续答错 3 题的提示，现在都会分清两个题组，不再把一个题组的状态覆盖到另一个题组或误删；没有记录题组的旧数据仍然可用。未验证：在真实的 macOS 和 Windows 终端窗口里手工走一遍。
- **两个题组里有同号的题时，学习笔记和 AI 不再把它们串在一起。** 创建、保存、合并学习笔记，把问答存进笔记，以及题目上的笔记标记，现在都会分清两个题组里同号的题，不会再误用另一个题组的草稿、悄悄丢掉一道题，或把问答挂到错的题上。AI 助手看到的当前题情况（你最近的作答和以往的易错处）和 AI 起草笔记（每道题是已练习还是需要巩固）也只读这道题所在题组的作答，并忽略已撤销的、题目打开后又改过的、重试的和没有核验的自报作答。未验证：真实模型对话和界面目视检查（单元测试和边界检查已覆盖）。
- **本地 MinerU 导入现在完整保留代码块和独立公式。** 页面里用 ``` 围起来的代码块、`$$ … $$` 或 `\[ … \]` 公式会原样进入书里：其中以 `+`、`*`、`#` 开头的行不再被当成列表项或章节标题，代码里的图片链接也不再被换成插图标记。正文里单独出现、本页没有收尾的 `$$`（例如 `echo $$`）按普通文字处理，它后面的标题仍留在目录里。导入其他转换工具（Marker、Docling、PaddleOCR、带页码标记的 Markdown）的结果时，这类块里的 `#` 行同样不会进入目录。未验证：真实的本地 MinerU 转换结果；只检查了手写的页面 Markdown。
- **「错题与待巩固」现在把「按评分标准批改未达标」和客观题答错分开显示。** 案例分析题、AI 批改的开放题和动手任务检查未达标后，在「待巩固」「已订正」两个列表和阅读器的「错题」浮层里都会显示琥珀色「批改未达标」标签，顶部有「按评分标准批改未达标 N 题」一行，也有对应的筛选；统计页的 30 天正确率和趋势保持原来的算法。未验证：在桌面端和真实浏览器里手工点一遍。
- **同步到新版文件的 PDF 会保留原来的文件夹、置顶和大纲链接，应用与终端界面都一样。** 以前同步 PDF 会改变 StudyHub 区分这份资料的方式，导致它从文件夹里消失、失去置顶，课程大纲里的链接也可能失效。现在沿用第一次导入时的那一个；此前同步已经写坏的文件夹、置顶和大纲记录无需手动修改即可重新对上。未验证：桌面端与真实终端会话里的真实 PDF 同步（单元测试在同一批样例上对照了应用与终端）。
- **Jev 预审的有效改写不再被丢掉，也不会在被还原的题上留下「已改写」标签。** 当 Jev 预审针对选择题的干扰项、填空题带空位的句子或判断题的陈述给出合理改写时，改写现在会保留（以前可能被当成没变化而丢掉，或在题目对回出题计划时被覆盖），而已核验的答案、引文、正确选项和空位仍严格保持检查过的样子。若改写因为动到这些内容而被还原，这道题不再显示「Jev 预审 · 已改写」。未验证：连接真实 Jev 服务和真实模型的线上出题（本地模拟的 Jev 端到端测试和单元测试已覆盖）。
- **两个题组里有同号的题时，混合多个题组的练习不再把它们串在一起。** 在包含多个题组的一轮练习里，打开错题详情、找同类题、保存案例作答或草稿，以及手动改分（包括填空题的「表述等价 · 算我答对」），现在都落在你当前所在题组的那道题上，不会落到另一个题组里同号的题上。「逐步理解」和「计算题引导练习」属于它自己题组的那道题；在一个题组里给某题点「这题有问题」，十分钟内又给另一个题组里同号的题点「这题有问题」，两个题组现在各自记录并显示自己的标记，不会再把第二次并进第一次。旧版本保存的、没有记录题组的引导练习和标记仍然可用。未验证：真实浏览器和交互式终端里的目视检查，以及真实模型调用（单元测试和后端回归测试已覆盖）。
- **每日合集不再计入已撤销、打开后又改过、以及没有核验的自报答题。** 已撤销的答题、题目打开后被改动的答题、没有核验的自报答题，不再进入当天的合集和计数。写作题与口述题也一样：它们的评分若被排除，答案不会再以「尚未评估」的样子冒出来。未验证：真实模型生成合集的一次完整运行。
- **复习全书里，对加进知识点的问答划词问 AI，现在带着上下文，并且原位显示。** 在你加进知识点的追问或答案卡（在「我的」里）里选中几个字问 AI 时，AI 拿到的是这段问答的原文；写出来的 AI 段落紧跟在那一段问答后面，页面上、整本书里和导出的书里都一样，不再掉到最后并标成「原位置已变」。在 AI 段落里面划词，也不再弹出划词工具条。未验证：没有在真实浏览器里看过（计划、定位、导出、渲染和划词都有自动化测试）。
- **「为你推荐」和「试一道同类题」在资料更新后仍认得同一份资料，不再被自报和加分带偏。** PDF 或幻灯片换了新版本后，相邻页的题目重新算作同一份资料。还在错题里的题，不会再因为后来一次「写完了（自报）」或答对以它为前置的题带来的加分，就被当成已订正推荐出来；自报也不会再让一道题被当作刚答对而不推荐。「答错 → 讲解 → 同类题答对」也只算计入的作答（同一轮里错后再练的那次、自报、题目打开后又改过的都不算）。未验证：在真实资料库里看推荐了哪些题。
- **首屏少下发约 370 KB。** 插件和桌面版原来把样式表连注释和排版空白一起发给界面；现在打包时去掉，页面的样子不变。未验证：数字是下发字节数的实测，没有另外量打开速度；没有在 DSH 实机和桌面版窗口里打开过。
- **设置里的说明不再一行拉到底。** 「学习库与模型」「音频转写」「PDF 转换」（含 MinerU 的下载说明行）「检索扩展」「导入、计划与备份」等页的段落、列表项和提示条文字限在一个输入框的宽度以内，导览把所有分类摊开时也一样；学习库路径很长时在原处省略显示，不再把整页撑宽、把「更换目录…」挤到画面外。未验证：没有在 DSH 实机和桌面版里看，桌面版独有的几处只按样式规则量过。
- **改过的填空题，现在到处显示它最新的题干和答案，不再露出旧的。** 「找功能」（Ctrl K）的「全文内容」按它最新的题干、各空的全部可接受答案和同义词来找，不再命中旧题干。阅读器里资料关联的题目列表显示最新的空位和答案（选择题则显示最新的正确选项）。错题详情、AI 助手看到的当前题情况和 AI 起草笔记都用最新题干。每日合集按它自己的题干和各空答案来显示，「为你推荐」和「试一道同类题」按最新题干找相似题，不再因为空的名字相同就配上。终端版里，题组导出、错题导出和错题详情也改用最新的题干与选项（纯填空题不再显示成没有题干），并保留原来的选项字母。未验证：真实浏览器和交互式终端里的目视检查；AI 助手、笔记起草和每日合集用真实模型的表现；在真实资料库里推荐了哪些题（自动化测试已覆盖）。
- **资料换了新版本后，阅读器能直接沿用旧译文，不用模型。** 「中英对照翻译」面板会写出「可沿用 N 段旧译文」，只剩可沿用的段落时按钮是「沿用旧译文」，没配模型也能点。未验证：没有在真实浏览器里看过（自动化测试已覆盖）。
- **音频导入在上传之前先检查校对和翻译用的模型。** 转写能用、但校对和翻译没有可用模型时（例如只配了硅基流动），选录音或字幕时就会说明要去哪里配，文件不会白传。在「设置 › 音频转写」里打开「导入录音时默认只用付费密钥」后，用 Gemini 校对时逐字稿复核也只用付费密钥，没配付费密钥会先提示。未验证：对真实音频服务跑一次完整导入。
- **超过 1000 字的回答，AI 批改时不再被截断。** 开放题让 AI 批改时会把整段回答发过去（以前只发前 1000 字），作答框最多可写 30000 字。未验证：用真实模型批改长回答。
- **「考试教练」的严格同型模拟卷核对能认出你的案例分析题组。** 资料仍在学习库里的案例分析题组，现在算进案例、共用材料和多小问的部分；缺这类题时，核对结果和出题预览会说明需要案例分析卷，并给出「去创建案例分析卷」按钮，各部分缺题的原因在英文界面下也显示英文。未验证：用真实资料库组一份模拟卷。
- **确认开练前刚好多出一组没做完的练习时，确认框会改问「继续未完成的练习？」并接着那组练，不会新开一轮。** 未验证：没有在 DSH 或桌面版里试（组件测试已覆盖）。
- **终端版小窗口（60×18）下，做题时的「题目工具箱」菜单不再超出窗口，条目可以滚动。** 未验证：真实终端窗口。
- **MinerU 官方接口回来了，作为可选的云端 PDF 转换方式；默认仍在本机转换。** 在「设置 › PDF 转换（MinerU）」或导入窗口的「解析方式」里可以选「云端（会把文件上传）」，用你自己的 MinerU 令牌（在 mineru.net 的 API 管理页创建，有效期 90 天），也可以填兼容 MinerU 的接口地址（只收 https；http 只能用于本机上的服务）。「验证」只有服务本身认可令牌时才算通过。确认 PDF 要上传到的地址之前不会上传任何内容；这个确认只对该地址有效，随时可以撤回，每次「接着做」和重试都会再核对一次：撤回之后或地址变了，就不上传，卡片上给出「改用本机」和「前往设置」。解析方式是本机时，也可以只在某一次导入里选云端。超过服务单个文件 200 页 / 200 MB 的书会自动分段，再按原书页码合并；每天超过 1000 页后服务会排队变慢，任务会说明比平时慢、不是失败，并自动继续。云端解析失败时，做完的段会保留，可以「接着做」或「改用本机」。终端版按同样的规则走（按 [a] 确认上传，按 [l] 把失败的改用本机）。令牌不会出现在学习库、导出、备份、日志或消息里；主会话不能打开云端，解析方式为本机时也不能使用云端。未验证：在应用里对真实的 MinerU 服务跑一次完整转换（驱动同一套代码的脚本已对它跑通）。

发布前没有检查的：`main` 没有在体验通道真实使用一天，也没有在 DSH 宿主里运行（没有跑 `npm run qa:dsh`）。发布分支上跑过的检查：`lint`、`typecheck`、`build`、`node scripts/test.mjs --fast`（12513 项通过，0 项失败），以及对发布产物的 `release:check`。npm 的 `latest` 标签没有更新，发布页上的版本是最新的。

## 5.4.2 — 2026-11-28

- **四处常用界面的小修正。** 未验证：没有在 DSH 宿主或桌面版里看过。
  - 「撤销上一题评分」挨着「上一题」，窄屏也一样。还没作答的题下面，「撤销上一题评分 (Z)」放在「更多」「上一题」「下一题」那一排里；手机宽度下它单独占一行、靠右，三个按钮不会被挤扁。模拟考试里不显示。
  - 侧栏「更多」「帮助」展开时，悬停提示不再盖住分组标题和下面的条目。未验证：读屏软件。
  - 音频转写和课堂实录页没配好音频设置时，只留一个进音频设置的入口。转写能用以后，页头的按钮立刻回来；没有可打开的地方时，这个按钮就不显示。
  - 知识骨架页出现第一份骨架时，Archify 推荐会重新收起。在那之前你展开过的话，有了骨架它会自己合上；之后你怎么开合都听你的。
- **「已升级到 X」只由新版本自己提示，开着几个 StudyHub 窗口也一样。** 一键升级后，如果 DSH 不用重启就换上了新版本，还停在旧版本的 StudyHub 窗口或标签页不会提示，发起升级的那个窗口也不会。提示只出现一次，出现在第一个运行新版本的 StudyHub 里。未验证：没有在真实的 DSH 0.2.2 里开着几个窗口试过。
- **桌面版：从 StudyHub 打开的本机 CLI 现在知道怎么用你的学习库。** 设置 › 学习库与模型里的「在学习库里打开 agy」（或 codex）会在打开窗口前先复制一段开场提示。在新窗口里粘贴并回车，它就知道学习库在哪，并且只通过 StudyHub 自带的 study-cli 读写学习库（用桌面版自带的 node，不用另装 Node.js）。CLI 如果不照提示做，仍然能直接改学习库文件，StudyHub 不检查这些改动。卡片上会说明提示已复制；剪贴板拒绝时，提示会显示在卡片上，自己复制即可。未验证：在真实的 agy / codex 会话里粘贴这段提示（只用一个替身 CLI 试过）。
- **终端版（TUI）几个按键和窗口更好预测。** 未验证：只在模拟终端（xterm）里检查过，没有在 Windows Terminal、DSH 宿主或其他真实终端里看过；60x18 小窗口只看了英文界面。
  - 「管理题组」里 `k` 现在和 `j`、方向键以及其他列表一样，在题目列表里向上移动。「转换题型」改为 `v`，底部提示、帮助浮层和按键说明都换成了新按键。
  - 小窗口（60x18）下的「题组操作」里，拆分预览、新题组标题和它的报错、导入表单的课程栏和报错，现在都留在窗口里，不再被截掉。
  - 「管理题组」里改动还在保存时按 Esc，不再像没反应：会提示「正在保存，完成后可关闭」（打开题目时是「正在打开，完成后可关闭」）。
  - 「任务」里迟到完成的删除或忽略，不再关掉你给另一个任务打开的对话框；上一个操作还没做完时再按确认，会提示「上一个操作还在进行」。暂停后刷新失败时会显示错误，而不是悄悄失败。
  - 阅读器里按 `f`（存为闪卡）后马上按 Esc，卡片不再丢失：照样保存，并照常提示「已保存为原文关联闪卡」，和按 `s` 存笔记一样。
- **按固定题数出题且题数出满后，不再因为资料还有没覆盖的小节被判成「没出完」。** 在主会话或直接按题数出题（没有设置覆盖强度计划）且出满所要求的题数后，首次引导屏现在会正常显示「第一组题出好了」并提供「发布并开始练」或「检查草稿」，不再误报「第一组题没有出完」；首页任务卡和「待发布」列表也不再标成警告态「待补齐」或把「为没覆盖的部分补题」抢作主按钮。「为没覆盖的部分补题」仍在草稿页和「任务」页保留为可选补充。题数没出满、失败、取消、中断的运行，以及按覆盖强度分轮且停在第 1 轮的运行行为不变。
  - 未验证：只跑了单元测试、组件测试和假模型独立预览服务测试；未在真实浏览器里手工走查，也未在真实模型、DSH 或桌面端实测。
- **课程书里改过讲解的知识点，改名或撤销改名后不再冒出假的「有新的生成内容」。** 以前给你改过讲解的知识点改名（或撤销改名），书页会提示有新的生成内容，点「采用」会用旧的生成稿悄悄盖掉你写的讲解。现在只是末尾「练 N 道 / 本节问答」那一行跟着改名时，不再提示；生成稿正文真的变了，照常提示。未验证：只跑了课程书的单元测试，没有在真实浏览器、DSH 或桌面版里走过。

## 5.4.1 — 2026-11-28

- **点题组行或主题行的播放按钮，或在没有没做完的练习时按 S，现在会先问一句再开练。** 以前点一下就新开一轮：一题没答就退出，首页「下一步」也会变成「有一组练习没做完」，题组行一直显示「继续」。现在先弹出确认框，焦点在「取消」，误按回车或按 Esc 都不会开练。接着做没做完的那一轮和以前一样，点一下就进，不弹窗。首页上写明开练的按钮、「⋯」菜单、统计图表、知识图谱和搜索结果没有变。确认框不写题数：开练时可能补进还没学过的前置题，和题组行上的数字对不上。
  - 未验证：只在独立预览页（Chromium）里手动试过中文 1280 和 420 宽、英文 420 宽，没有在 DSH、桌面版或触屏上试过。
- **点「载入示例并开始导览」后，示例载入期间第一步引导不再跳动。** 示例的讲义和案例材料写进学习库后，要隔一下才标成示例；这时刚好刷新一次，就会把它们当成你自己的资料：第 2 步收起、第 3 步展开并显示「将从 1 份资料…」，随后又收回去。现在学习库从一开始就把它们算作示例，导览开始前这几步都不会动。
  - 未验证：只在独立预览页（无头 Chromium，420 宽，故意放慢学习库）里复现和检查过，没有在 DSH、桌面版或 Spring 版里试过。
- **考试教练不再把内置的任务族说成“样卷观察”。** 这些任务族的条件、步骤、错因和样题是固定写法，只填入章节名或标题，现在不管有没有样卷都标「通用模板」。以前没调模型时，其中一个还可能标成“模型建议”。任务族上方的说明也改了，不再说样卷已经分析过、题型频次是样本观察。以前保存的方案打开后直接显示新的标注和说明，做过的确认保留。（#1642）
  - 未验证：只在独立预览页（Chromium、深色、中文 1280 宽）看过新分析和旧方案两种情况，没有看英文界面、窄屏、浅色和空状态，也没有在 DSH、桌面版上看过；没有调用真实模型。考试教练仍然不会从样卷里归纳考法（这次只改标注和说明）。
- **考试教练第 3 步：服务器慢时，你填的配额不再被冲掉。** 打开第 3 步会在后台保存当前步骤；如果这次保存在你已经填了配额（比如 0）或勾了考前压缩之后才返回，页面会换回旧方案、丢掉你刚填的内容，保存下来的方案和生效预览里仍是旧配额。现在保存或重新读取返回时，你在等待期间做的修改会叠加在结果上保留，直到你保存。
  - 未验证：只在独立预览页（无头 Chromium，故意让步骤保存晚些返回）和进程内页面测试里复现和检查过，没有在 DSH、桌面版或 Spring 版里试过。
- **刚打开「待办 → 今日」时记一条，不会再被拒。** 有进行中的备考计划时，打开今日会让今日安排先生成程序自己的建议，这一步会写入看板。这时记下的卡片会被当成看板已在别处改过而被拒：文字留在输入框里，卡片没有出现，页面提示再试一次。现在新卡片和新列会按最新看板再发一次，第一次点就能存上。移动、编辑和专注记录在看板变化后仍然会被拒，和以前一样；记一条之后、页面还没刷新前紧接着做的操作也一样。
  - 未验证：只在独立预览页（无界面 Chromium、1280 宽，故意扣住今日安排的返回）和看板存储的单元测试里复现并检查过；没有在 DSH、桌面版或 Spring 版上看过。新列走同一条路径，但没有单独的浏览器测试。
- **新增「简洁版」开关：侧栏和首页只留练题常用的部分。** 开关在「设置 › 界面」最上面，默认关闭，只记在这个浏览器里。打开后，侧栏上方只显示学习库、资料、创建题组、错题与待巩固（你原本放在上方的那几项），其余页面都收在「更多」里；「为你定制」这一行不显示，也不能拖动调整顺序（你存过的顺序原样保留）。「下一步」卡只在有新资料还没出过题时出现。「期末一周」卡片保留：有复习全书、考试落在考前窗口内的课，首页仍会提醒（和完整版一样，没有复习全书的课不出这张卡，只有当前课程显示考试倒计时）。首页不再显示「今天先做什么」、「本周」卡片、「课程准备」、课程标题旁的附加内容（总纲按钮、课程进度、学法和重点、掌握度、推荐下一步）、今日折纸和抽一签、学习目录上的总纲和查看图谱，以及主题组提醒。考试倒计时保留；全局笔记本也保留，默认折叠成一行标题，因为发布和搜索没有别的入口。今日学习卡、待发布草稿、出题进度和失败卡片、课程切换和题组列表都保留，首页上没有「下一步」卡时，「不知道从哪开始？」放在「其他开始方式」里。首页底部点一下「切回完整版」就全部回来；功能导览期间总是显示完整版；「恢复默认外观」不会改这个开关；不删数据，也不改复习安排。「找功能」能搜到这个开关；它指的路要经过简洁版收起的按钮时，会直接说明，并提供切回完整版。做题页、结果页和顶栏没有变化。未验证：桌面版、触屏设备和读屏软件；真实的 DSH 窗口（0.2.2-rc.5）只看过浅色主题、没有自己题组的学习库。
- **第一组题没出完时，首页的任务卡也能打开已出的题。** 停止出题、选「精简」只出完第一轮、花费上限用完，或在主会话里让助手出几道题之后，新手首页可能写着「第一组题没有出完」，任务卡的按钮只有「为没覆盖的部分补题」。现在按钮旁边多了一个「检查草稿」链接，点开就能看题、发布。「接着做」「去配置模型」旁边也一样。只改了首次引导这一屏；其他时候的首页任务卡不变，草稿仍从下面的「待发布」打开。
  - 未验证：只用假模型在独立预览页（Chromium）点过停止、精简、花费上限和直接调接口出题四条路径（中文，1280 浅色；停止和接口出题另看了 390 深色）；「接着做」只有组件测试，「去配置模型」旁的链接没有单独测；没有看英文界面，没有调用真实模型和真实主会话，也没有在 DSH、桌面版上看过。
- **桌面版「测试连通」本机 agy 少等几秒，也不再轻易误报超时。** 点测试时不再先把本机命令行重新扫描一遍（实测多等约 5 秒，且不算在显示的耗时里）；超时从 45 秒放到 90 秒，因为正常的 agy 实测也要约 40 秒。其余大部分时间是 agy 自己在等它装的一个没登录的插件，StudyHub 去不掉。未验证：没有在桌面版窗口里实际点过。
- **按钮忙碌时转圈回到正中间。** 选了「精致紧凑」外观时，忙碌按钮的转圈会贴到左边缘、和灰掉的文字挤在一起（比如「测试连通」），忙碌的主按钮还会变成灰色的禁用样子。现在文字隐藏、转圈居中、主按钮保持主色；全应用的转圈也从缺了一边的圈换成淡色圆环加一段亮弧。未验证：没有在 DSH 宿主和桌面版窗口里看过。
- **带学现在是一段接得住话的对话。** 老师能看到前面聊过什么：你反问「什么排队？」或说「没懂啥意思」，它会直接回答或换个说法，不算答错，也不再升提示等级。第一次就讲清楚了直接收尾，不用再复述一遍。固定句式的追问、拼出来的提示和「要 L1 提示」阶梯都去掉了；提示和参考答案随时可点。发出去的话立刻上屏，等待时只有一个「正在想」并显示已等几秒；模型没回复时说明原因、保留你打的字、可以重试，不会再用本地规则假装老师回话。没配置模型时只提供题目自带的提示和参考答案。发送前的确认框去掉了。界面上不再有阶段条和 L0/L1 徽章。未验证：没有用你实际使用的模型跑过对话质量。
- **第一组题出好后，首页小卡的主按钮是「发布并开始练」或「检查草稿」。** 之前如果只用示例资料出题（或出题后把自己的资料归档了），小卡标着第 3 步，唯一的红色按钮却还是第 2 步的「添加资料」。出题进行中或没出完时，小卡也不再放「添加资料」，以任务卡为准。未验证：只在浏览器预览（假模型、示例课程）和组件测试里看过，没有在 DSH 宿主或桌面版里复核。
- **载入示例后，首页有了开练按钮「练一轮示例题」。** 在「第一组题」小卡里（还没点「以后再说」时在三步下面），是次要按钮，点了直接开始一轮示例题；「添加资料」仍是唯一的实心按钮。移除示例，或发布了自己的第一组题后就不再显示。未验证：只在浏览器预览（假模型、示例课程）和组件测试里看过，没有在 DSH 宿主或桌面版里复核。
- **点开侧栏的「更多」后，说明气泡不再盖住展开出来的分组和条目。** 「更多」和「帮助」展开时不再弹说明；收起时照旧能看到，「更多」的说明里仍写着怎么把条目拖到主导航。未验证：只在浏览器预览里看过，没有在 DSH 宿主或桌面版里复核。
- **窄窗口里，首页的「还需约 N 个番茄…」回到掌握度下面。** 之前它跑到课程标题上面，成了页面第一行、一句没有主语的话。未验证：只在浏览器预览里以 420 宽看过示例课程，没有在 DSH 宿主、桌面版或真机手机上复核。
- **总纲页的费用提示不再出现开发工具的名字。** 现在只说能做的事：只挑几章生成，或者把资料交给网页版 AI 生成后导入。未验证：只在浏览器预览和组件测试里看过，没有在 DSH 宿主或桌面版里复核。
- **总纲页「生成复习全书」旁边的下拉框现在写着它的名字「讲解详尽程度」。** 之前只显示「标准」，看不出改的是什么。英文界面里样例的几句提示也改用同一个名字。还没有总纲时，「复习全书」的一句说明也收进了和按钮同一个框里。未验证：只在浏览器预览（1440 浅色、420 深色）和组件测试里看过，没有在 DSH 宿主或桌面版里复核。
- **从侧栏进学习笔记时，页头不再有「返回学习库」。** 从题目、结算页等别处过来时，返回按钮照旧带你回到原处；打开单篇笔记时仍有「全部笔记」。未验证：从信箱通知打开笔记后返回的那条路径没有在浏览器里点过。
- **学习笔记列表的每一行只写一次日期。** 选了一门课时，行里不再重复课程名和「每日学习总结」，各行一样高；今天的总结由上面的「今日学习总结」卡打开，不在列表里再出现一次；「挑题成文」现在是列表上方的按钮。自己改过的标题原样显示，已保存的标题不变。未验证：标题很长时只显示开头，完整标题打开后可见，读屏软件没有试过。
- **宽窗口里的学习笔记列表和其他页面一样居中。** 页头和列表在同一栏里，左右边缘和「资料」页对齐，切换页面时不再往左跳；打开单篇笔记阅读或编辑，版式不变。未验证：DSH 宿主和桌面版里的实际窗口。
- **首页只剩一个「总纲」按钮和一个图谱入口。** 「总纲」在课程标题旁，「学习目录」那一行不再重复；图谱从掌握度下面的「掌握图谱」进，要看知识结构，在图谱页点「知识结构」页签。还没有掌握度可看时，「学习目录」那一行照旧有「查看图谱」。未验证：只在浏览器预览（示例课程）和组件测试里看过，没有在 DSH 宿主或桌面版里复核。
- **复习时间预览里「熟练」的曲线和图例同色了。** 曲线、节点和天数都是图例那样的绿色，换强调色也不变。未验证：护眼纸色和纯黑主题没有单独看。
- **设置里的「课程」分页不再多出一条横线和一大段空白。** 切换分页时，标题停在同一高度。未验证：DSH 宿主和桌面版里的设置页。
- **考试教练的课程下拉框能显示完整的课程名。** 它现在和其他页面一样叫「课程范围」，有空位时不再把名字截断。未验证：很长的课程名在很窄的窗口里仍会省略。
- **进练习后第一张闪卡翻面，0–5 评分按钮就在屏内。** 第一张卡片和后面的卡片一样顶到页面上方，不再被页头和一段空白压在下面；窗口较矮时（如 1536×730）卡片会变矮一些，翻面后六个评分按钮都完整露出，不用往下滚。实测 1440×900、1536×730、1280×720 三种窗口都看得到全部按钮。未验证：没有在 DSH 宿主或桌面版里看过，也没有试过比 720 更矮的窗口。
- **窄窗口从导航抽屉进练习后，按 Space 就翻卡。** 以前从抽屉点「回到题目」后，焦点回到顶栏的「打开导航」按钮，按 Space 会又把抽屉打开；现在点抽屉里的项离开时，焦点交给去到的页面（练习页是题目卡片），已经在练习页上再点「回到题目」也一样；一轮的第一张闪卡翻面后，焦点也和后面几张一样留在卡片上。按 Esc、点关闭或点抽屉外面关上时，焦点照旧回到「打开导航」。未验证：没有在 DSH 右侧栏或桌面版里试过，也没有用读屏软件听过。
- **知识骨架页底部的 Archify 推荐缩成了一行。** 默认收起，点开才看到介绍、链接、安装命令和「以后再说」。未验证：读屏软件。
- **DSH 0.2.2-rc.5 上学习模式回来了。** 这个版本不再导出预设里引用的 `@deepseek-ai/dsh-tool-subagent-control/list-agents`，宿主因此把整个预设判为损坏，模式选择里直接不显示，也不说原因。现在这一行只在宿主还导出它时启用（0.2.0、0.2.1）；0.2.2 上由子代理主模块提供列出子代理的功能。未验证：没有在 0.2.0-rc.2 和 0.2.1-rc.2 宿主上实跑（只核对了它们公开的导出表）。
- **还没作答的题下面，撤销按钮写明是「撤销上一题评分 (Z)」。** 以前这里写「已记分 · 撤销 (Z)」，还是整排唯一的红字，读起来像这道题已经记过分；现在和旁边的工具一样是普通颜色，结算页的同一个按钮也用同一句话。未验证：没有在 DSH 宿主或桌面版里看过。
- **没有主会话时，首页不再出现两个都叫「复制提示词」的链接。** 按钮现在写明复制的是什么：「复制「怎么开始」的话」「复制「用文件出题」的话」「复制「归并主题」的话」。「用工作区里的文件出题」收进了「其他开始方式」，首页常驻的只剩「不知道从哪开始？」这一条；有主会话时按钮仍叫「发给主会话」。未验证：只在没有主会话的浏览器预览、有假主会话的浏览器测试和组件测试里看过，没有在 DSH 宿主或桌面版里复核。
- **模拟考试的「考试形式」不再给「选择题笔试」画对勾。** 以前选着「案例分析卷」时，「选择题笔试」前面仍有 ✓，看起来像它才是选中项；现在笔试用试卷图标，口头面试用麦克风（以前是像在放音乐的音符），选中与否只看按钮本身的底色。未验证：没有在 DSH 宿主或桌面版里看过。
- **配置转写服务的卡片出现时，去音频设置的入口只留它那一个。** 音频转写和课堂实录页头的「音频设置」这时收起，配好以后照旧显示。未验证：课堂实录的配置状态只在测试页面里看过，没有在真实麦克风或标签页上试。
- **同一组题的掌握度只用一个名字「本组」。** 做题时页头写「本组 掌握 38% · 9 题」，题卡角上写「本组 41% → 38%」，结算页写「本组掌握度 41% → 54%」，不再一会儿叫「本章」、一会儿叫「这组题」；页头悬停仍说明它就是这道题所在的题组。从阅读器做的一轮仍写「这几页的掌握度」。未验证：没有在 DSH 宿主或桌面版里看过。
- **统计页「需要补强」里不再出现单个「题」字掉到下一行。** 每一项现在按主题名、说明、「练这个主题」从上到下排，说明用整行宽度，「当前薄弱 N 题」始终在一起；同名主题也能靠说明里的题组名分清。「历史学习流记录」的列表用同样的排法。未验证：只在浏览器预览里用示例课程看过 1440、1280 和 420 宽，没有在 DSH 宿主或桌面版里复核。
- **评分按钮上面那行只剩「按 0–5 评分 · 下面是下次复习的间隔」。** 以前这一行还写着「含详细解析 · 按 H 展开」和「按 Space 可翻回正面核对题干」，窄窗口里会挤成两三行；这些按键都在按 ? 打开的快捷键表里。按钮里的「1 天」「3 个月」这类间隔不再把数字和单位拆到两行；420 宽时两组评分按钮也不再被挤成竖排。实测 1440×900、1536×730、1280×720 和 420×860。未验证：没有在 DSH 宿主或桌面版里看过，也没有试英文界面。
- **首页「第一组题」小卡的横格线到按钮上方就停。** 之前格线从主按钮两侧和下面穿出来，看着像没对齐；三步和预计用量仍压在格线上。未验证：只在浏览器预览里看过 1440 浅色和 420 深色，没有看护眼纸色等其他外观，也没有在 DSH 宿主或桌面版里复核。
- **结束的任务先给结果和下一步。** 时间线、实时输出、实际请求和日志收进一个默认收起的「运行记录」，不再有几块只写着任务已经结束的空面板；轮次与批次、目标与知识点等产出照常显示，失败的任务在上面直接写出原因。进行中的任务和今天的「为你定制」不变。未验证：DSH 宿主和桌面版里的任务页。
- **做完一轮有错题时，红色主按钮是「重练这 N 道错题」。** 以前结算页的主按钮是「回到学习路径」「继续学习」这类去下一步的按钮，重练错题只是下方一条文字链；现在有错题时主按钮先练错题，原来的下一步变成旁边的普通按钮。从复习全书、总纲、阅读器、学习流、插练或前置题进来的一轮，主按钮仍然是回去的那条路。模拟笔试交卷后有答错或未答时，主按钮是「练习答错与未答的 N 道」，「回学习库」变成普通按钮；全对时不变。未验证：没有在 DSH 宿主或桌面版里看过。
- **结算页的「本轮题目」紧跟在成绩和下一步按钮下面。** 以前要滚过陪学建议、本轮印记和今日学习总结才看到哪几题错了；现在错题清单排在它们前面，1440×900 窗口里成绩和第一道错题在同一屏。清单标题旁只留「重练这 N 道错题」，「先遮答案自测」「全部展开」「复制复盘摘录」等放到标题下面一行较淡的小字里。未验证：没有在 DSH 宿主或桌面版里看过，也没有试比 900 更矮的窗口。
- **错题页和考试报告里的开关做成了开关的样子。** 「显示靶向清零处方」和考试报告的「拆分答错与未答」以前是没有边框的加粗字，看着像小标题，也看不出开着还是关着；现在是带滑块的开关，一眼能看出开关状态，关闭清零处方也用同一个开关。「为全部错题生成变式」改成普通按钮。未验证：没有在 DSH 宿主或桌面版里看过。
- **界面大小多了 50% 和 70% 两档。** 在「设置 → 界面 → 界面大小」里选，重开后仍然生效；小于 100% 时一屏放得下更多，字也更小：50% 时大部分文字只有 6–7.5 像素、多数按钮小于 24 像素，系统缩放为 100% 的屏幕上会很难看清，70% 时文字约 8.4–12 像素。看不清时在同一处调回去。「跟随窗口」仍然只放大，不会自己缩小。缩到 70% 或 50% 后，420 像素宽的窄面板放得下停靠的侧栏，所以显示侧栏而不是抽屉按钮（侧栏上的收起按钮仍可换成抽屉）。同时修好几处在 100% 以外任何档位都不对的地方：「对照资料」分隔条一拖就乱跳；拖图谱、拖概念画布里的节点、拖侧栏改顺序跟不上指针；原文里「词解」悬停卡不在划线处；选资料列表里每行说哪些名字、「资料」页标题行放不放得下全部按钮，用错了量法，小于 100% 时放得下也会省掉，大于 100% 时放不下也硬塞；统计图只画到半宽或超出框；总纲筛选条停错位置；缩小或放大后一些按窗口高度撑开的区域（如资料里内嵌的网页原件、图谱）只剩一半高或超出窗口；窄面板打开时先闪一下抽屉按钮再变成侧栏。换回旧版本时：旧版本不认识 50% 和 70%，会按默认大小显示（插件版 100%，桌面版跟随窗口）；只要不在旧版本里改外观设置，再升级回来选择还在。未验证：只在本机浏览器预览（Chromium，假模型和示例题库）里看过，没有在 DSH 里、桌面版窗口、Firefox、Safari、触屏或高分屏上试过；浏览器设了「最小字号」时的效果没有试；概念画布拖节点、滚轮缩放的锚点，以及几处让当前条目保持可见的自动滚动只改了算法，没有单独实测；选资料列表的行、「资料」页标题行、改了出题偏好后让输入框露出保存条的滚动，只单独渲染这几个部件量过，没有在这些页面里实测。
- **带学的结果如实记录。** 只说「我懂了」「懂了，谢谢」「ok 明白了」这类话，不管模型怎么回，都不再算用自己的话讲清楚；真说出一句道理，哪怕很短（比如「因为分母不能为 0」），照样算。讲清楚以后又要了提示、或老师说出了答案，抽屉里和复制出来的结果会写用过提示，不再写「没用提示」。打开带学后再去作答，抽屉里的第一句话不会跟着变。「重新开始」不会抹掉这一轮用过提示的记录。每发一条只向模型发一次请求，和界面上说的一致；网络偶尔出错仍会自动重试。未验证：没有在应用里用真实模型聊过。
- **「题组名称」里的示例换成了通用的一句。** 不再是某所学校的课程代码，现在写的是「例如：数据库 · 索引与事务」。未验证：没有在 DSH 宿主和桌面版里看过这一处。
- **创建题组顶部三种出题入口换成了和别处一样的分段开关。** 选中的那一项是浮起的白块，不再看着像没选中；方向键在三项之间移动，回车或空格选中。未验证：没有在 DSH 宿主、桌面版和读屏软件里试过。
- **只勾着一种题型时，它不再画成灰色。** 默认的「单选测验」和别的已勾项看起来一样；它仍然不能取消，点它、用键盘走到它或把鼠标停在上面，会就地说「至少保留一种题型」。「设置 › 出题偏好」里相同。未验证：没有在触屏、读屏软件、DSH 宿主和桌面版里试过。
- **创建题组里「新题组放进的课程」和案例题提示对齐到表单里了。** 它现在和「题型」「出题方式」一样是一行：左边是名称，右边是课程名、「更改」「前往设置」，案例题提示在下面；这一页的文字链接改为普通墨色，强调色只留给主按钮。未验证：没有在 DSH 宿主和桌面版里看过。
- **「更多选项」里原来的「出题深度」改叫「写法」，三个选项是「直接问」「短情境」「先设计再写」。** 它们不再和上面「出题方式」的三个名字重复；花费表和「设置 › 出题偏好」用同样的词，在找功能里搜「出题深度」仍能找到。资料很小、花费表每一行各列都相同时，这张表不再显示。未验证：花费表只用假模型和很小的示例资料看过收起的情形；没有在 DSH 宿主和桌面版里看过。
- **资料页默认只留「课程范围」和搜索框，其余收进「筛选与分组」。** 类型、内容分类、AI 智能分类、分组方式、排序、只看待巩固、新建文件夹和整理课程归属都在搜索框旁的这个按钮里；它记得开着还是收起，收起时有筛选在用会写出「只显示：…」并可一键清除，找功能和任务里的「查看归属建议」会自动打开它。资料很窄的窗口里按钮只显示图标。未验证：没有在触屏、读屏软件、DSH 宿主和桌面版里试过。
- **窄窗口里，总纲页「交互伴学」卡片的按钮不再伸出卡片。** 420 宽时「新建交互伴学课」会超出卡片右边；现在放不下就换到下一行。未验证：只在浏览器预览（420 深色、1440 浅色）里看过，没有在 DSH 右侧栏或桌面版里复核。
- **终端界面的「翻译术语表」正在输入时不会再被重新加载冲掉。** 在阅读器页面还没读出来时就按 `G` 打开术语表、按 `a` 添加术语，页面一到，术语表会把整块内容换成转圈再加载一次，这段时间打的字全部丢失。现在同一份资料的再次加载在后台进行，输入框和已打的字留在原处；刷新失败时保留原内容并说明原因；刷新途中保存的术语不会被先发出的旧结果盖掉。第一次加载完之前，不再接受添加、删除、换语言这些按键，底栏也不提示它们（以前按 `a` 会进入一个看不见的输入状态）。未验证：只用自动化测试里的虚拟终端和假数据验过，没有在真实终端窗口、慢速的真实资料库或 SSH 连接上试过。
- **DSH 0.2.2 上学习模式的工具和标准模式一样了。** 现在可以列出子代理能用哪些模型、读取 DSH 自带的帮助技能、渲染和转换 Word／Excel／PowerPoint 文件，在配置档里还能管理插件；标准模式去掉的中断工具也不再出现。插件管理每次调用都会先请你批准；如果这次会话已经是完全权限，就不再询问直接执行。在 DSH 0.2.0 和 0.2.1 上，学习模式的工具和以前完全一样。未验证：没有在 0.2.0-rc.2 和 0.2.1-rc.2 宿主上实跑（只拿它们公开的标准模式和导出表，在模拟的包目录上核对过）；0.2.2-rc.5 上是在 Windows 用本地假模型跑的，没有真正转换过 Office 文件，也没试过完全权限。
- **覆盖生成在队列里等过之后，「预计还要」的分钟数不再虚高。** 要求并行的任务因模型报错被退回排队时，如果下一轮恰好在等待中开始，整段等待会被算成这一轮干活的时间，「预计还要约几分钟」因此偏大。现在一轮只算它真正在跑的时间。未验证：没有在真实的退回排队运行里看过，只用手动拨时钟的测试核对过。
- **一键升级现在会告诉你正在发生什么、结果怎样。** DSH 0.2.2 安装时会关掉 StudyHub 页面，以前你只会停在 DSH 首页，看不到任何结果。现在升级窗口在安装前和安装中都会说明这一点；新版本第一次打开时提示一次「已升级到 X」。需要重启 DSH 的版本照旧显示重启步骤，提示在重启后出现。DSH 关掉页面之后安装才失败的，不会说明原因，只会再次提示有这个新版本。未验证：真实宿主里的 DSH 0.2.0/0.2.1 和 DSH 桌面版，macOS 和 Linux，真实的 GitHub 发布。
- **「设置 › 界面」新增可配置的「极简模式」开关：视觉去花、同色系素净平面、启动直达学习库并简化待办与顶栏。** 默认关闭，随浏览器外观保存（支持外观导入/导出与「恢复默认外观」）。开启后，高反差纸卡改为贴近当前深/浅主题背景的素净平面（保持 WCAG AA 对比度），去除叠纸阴影、横线与装饰动效；自动静音互动音效并暂停书房声景/氛围光，隐藏案头小笺（折纸抽签）、印章/彩纸/墨迹、滚动数字与手绘笔触（原有印谱记录与混音偏好完整保留）；打开 StudyHub 直接停留在「学习库」不再自动跳转待办；待办「今日」合并上午/下午分栏为按天单列并隐藏右侧栏与番茄闹钟（若已有运行中计时器，保留底部紧凑控制条可随时暂停或放弃，原有分栏数据不丢失）；顶栏收起静态学习库/模型胶囊与空闲态「已连接」文字，保留页面标题、信箱与全部异常/忙碌提示。关闭极简模式后原有外观与视图无损恢复。未验证：桌面版客户端、触屏设备、读屏软件以及真实 DSH 宿主窗口（已在独立预览的 Chromium 深/浅主题下验证）。
- **全站主流程减负、聚焦与白话化优化。** 折叠并精简了 JSON 导入、草稿与发布、维护题组、大 PDF 备选导入、模拟考试设置、考试教练、知识骨架、复习全书、错题本、交互伴学、任务控制台与学习统计中的前置/低频控件；阻止做题页单键 `T` 无确认直调模型，为 0 词「标生词」模式补充显式退出条，修复示例导览结束后被首次引导页遮挡的问题，将 `TTFT`/`TPS`/沙箱/考察任务族等工程术语改为平实中文，并为维护题组新增即时关键词搜索与标记筛选。
  - 未验证：DSH 真实宿主联调（`npm run qa:dsh`）及目标 Chromium 套件（`exam-coach-browser`、`course-outline-browser`、`feedback-lite-browser`、`layout-late-wrongbook`、`wrongbook-distribution-browser`）之外的全部慢速浏览器矩阵。
- **界面大小调到 150% 或窗口很矮时，闪卡翻面后 0–5 评分按钮也一直在屏内。** 卡片放不下时，评分区贴在窗口（或资料阅读器「本节题目」栏）底部，用所在页面或栏自己的底色，卡片从它后面滚过去，往下滚仍能看完卡片最后一行；卡片放得下时评分区和原来一样；开着「标生词」时评分区不贴底，免得点单词时点到评分按钮上。六个评分按钮这一块自己就占掉滚动区一半以上高度时（比如 100% 下阅读器窄栏里两组上下叠着），它不贴底，照原样放在卡片下面，免得盖住大半张卡。窗口较矮时（换算后不到 640 像素高，比如 1440×900 开 150%）评分区只留六个按钮，每个一行「数字 + 文字」：「掌握程度」那一行和「未达标 / 达标」两个小标题不再显示（两组靠颜色区分，读屏仍会念出组名），下次复习的间隔改在按钮的提示里说。界面大小 100%、常见窗口下样子不变。实测 150% 下 1440×900、1536×730、1280×720、1280×600 都能直接点到全部六个按钮，420×860 下评分区只占窗口不到五分之一。未验证：没有在 DSH 宿主、桌面版或 Safari / Firefox 里看过，伴学页解惑栏里的题没有实测，英文界面下的按钮文字较长，可能折成两行。
- **导览卡片不再盖住它正在介绍的页面。** 收起侧栏或窗口很窄时，讲「任务」「备考补习」「学习笔记」会点亮这一页自己的标题，不再贴着左上角的菜单按钮压住标题和第一块内容；其他步骤的卡片也会让开页面标题和被点亮的地方。「界面大小」调大后放不下时，页面会先把要看的部分滚到上面。未验证：只在浏览器预览里量过 2000×1088、1440×900、420×860 三种窗口和 150%、70% 两种界面大小；420 宽时「备考补习」下方的空白提示放不进卡片上方，只露出它的上半部分。
- **完整导览按学习顺序分成 7 章，并按使用说明书补了 12 步。** 完整导览的卡片左上角写着当前章节（开始、前置、备料、练习、复习、考试、更多），点「跳到下一章」可以略过这一章余下的步骤。升级前暂停的完整导览会从第一步重新开始，免得跳过没看过的步骤；还没有发布过题组时，完整导览略过掌握度、总纲和复习全书这三步。新增的步骤是：怎么学、找功能、界面设置、发布前抽查、0–5 怎么选、做完一轮看什么、掌握度、总纲、考前安排、复习全书、待办与专注计时、备份与换电脑；学习库、「帮我弄懂」、音频转写、侧栏和最后一步的说明也写得更全。短导览的步骤和文字不变。导览开着时，「今天先做什么」不再自己生成安排；英文导览里提到的按钮名改成和英文界面一致；窄窗口里「下一步」始终看得见。未验证：只在浏览器预览里用示例课程和假模型走过，没有在 DSH 宿主、桌面版或手机上走过；需要主会话的「AI 带学：边讲边练」这一步没有在浏览器里走到。
- **草稿里「定位待处理题」现在直接打开那道题，并在题目最上面写明它为什么被退回。** 被退回或有问题的题在折叠的一行上标「待处理」；被退回的题下方有「查看修题办法」，点开即到「生成详情」里的「交给后台修题」。以前这个按钮叫「查看详情」，只打开列表末尾的生成详情，要自己找是哪道题。未验证：只在示例数据的 90 题草稿上看过，没有用真实模型退回的题核对过原因措辞。
- **终端版（TUI）代码块里的填空现在用多行输入框。** 填空位在围栏代码块（题面里的 ``` 或 ~~~）里时，会出现多行输入框：`Enter` 换行，`Ctrl+S` 去下一空、最后一空时提交整张卡（和普通填空里 `Enter` 是同一步），`Tab` 切到下一空，`Esc` 退出输入。普通填空仍是单行。揭示答案和“你的作答 / 参考答案”对照会保持代码缩进，折行后的续行也保持缩进，代码块里不再出现字面的 `**`。只在缩进、行尾空格或换行符上和参考答案不同的作答，不再被显示成不一致。（#1460）
  - 未验证：用内存中的终端测试（中文 100×28 与纯 ASCII 80×24）和真实判分验证过，没有在真实终端窗口里手动敲键试过。支持 `Ctrl+Enter` 的终端里它也能提交，但提示里只写 `Ctrl+S`，因为 Windows 控制台把它当成普通换行。
- **一键升级后，窗口现在会说清要不要重启 DSH。** 在装好后当场换上新版本的 DSH 上，窗口原来写着「StudyHub X 等待重启」并让你重启 DSH，其实没有什么在等。现在写「StudyHub X 已升级」，说明不用重启 DSH，重新打开 StudyHub 就是新版本。需要重启的 DSH 仍然是「等待重启」的窗口加侧栏提示，安装说明里也改成用这两处来判断要不要重启。未验证：没有在真实的 DSH 0.2.2 和需要重启的 DSH 上、用真实的 GitHub 发布版本跑过。
- **复制提示词现在能让外部 AI 在没有 StudyHub 工具时也动手改学习库（#1714）。** 桌面版复制出来的提示词在 StudyHub 附注里多了一小段说明：外部 AI 调不了 `study_workspace` 时，可以在终端里运行 StudyHub 自带的 `study-cli.mjs`，用的是桌面版自带的 node，所以不用另外装 Node.js；两样都没有时它必须停下来告诉你，不能直接手改 `.dsh-study/`。这段只在桌面版加（网页演示和直接填进 DSH 主会话时都不加）；学习库放在 `D:\` 这样的盘符根目录时，命令也会写成 Windows 能正确识别的样子。未验证：没有用真实的外部 AI（agy、codex）跑过复制出来的命令；只按 Windows 的解析规则核对了命令，并用自带的 node 跑通了自带的 `study-cli.mjs`。
- **触屏点一下词，只会标一次。** 在触屏或用触控笔标生词时，点一下词有时会先标上、紧接着又被取消，因为这一下点击之后的“补发点击”偶尔来得晚一点（#1759 的后续）。现在无论补发点击来得多晚都会被忽略，再次触碰或稍等片刻就恢复正常。未验证：没有在真实手机或平板上试过，只在模拟触屏的浏览器里测过。

## 5.4.0 — 2026-11-27

- **新增 StudyHub 终端客户端（TUI），可在终端里刷题、带学和复习。** 它在仓库的 `packages/studyhub-tui` 下，暂未放进 DSH 插件和桌面版的下载包：需在源码目录里用 `npm run tui:build` 和 `npm run tui` 运行（使用指南：`packages/studyhub-tui/docs/GUIDE.md`，客户端内输入 `/guide` 也能打开）。读取与 StudyHub 相同的资料库，覆盖刷题、学习库、资料、错题本、笔记、待办看板、任务、音频、书、生成、设置、考试与备考教练等视图，支持 Ctrl+K 全文搜索、题组导入/合并/拆分、学习计划、复习与考试模式、阅读与导出工具，以及与 StudyHub 同步的看板。另有 Alt+点击鼠标支持（普通点击仍可选中文字）、暖琥珀深色与低对比柔绿两款主题、96 列居中版面、紧凑/宽松间距、每日学习简报、卡住 20 秒提示、可点击的资料来源链接（OSC 8）、命令面板置顶最近使用的命令。备考页显示后端保存的备考计划，[T] 表格与 Markdown 导出都来自该计划。未验证：除自动化 PTY/E2E 测试环境外，真实终端（包括 Windows 终端）里的表现。
- **TUI 助手按真实能力回应，没做成的事不再显示「已完成」。** 助手可以跳过卡片、把卡片移到队尾、查看判分状态、讲解卡片；做不到的请求会给出简短说明和真实入口，不可撤销的操作仍先确认。失败的操作显示可读原因和「[A] 重试」入口，只有后端真的产生了改动才显示「已完成」。「标记错因」只在答错后出现，提供六种原因，撤销会清除标记，错题本导出也显示原因。改分只接受明确的 0–5。讲解、带学、复述和追问共用同一个发送/中止层和同一个提示词内核；追问支持多轮，对关联页码范围的题显示来源摘录，换卡或换结果时清空。讲解存成的笔记使用易读标题，再次保存默认不会覆盖已保存的追问。术语表可以给出 AI 译名建议，确认后才写入，也可手动输入。未验证：在真实终端中连接真实模型服务时的表现，测试使用的是模拟模型。
- **重做 TUI 的按键、版面与保存，快捷键不再互相抢键，保存失败也不再丢数据。** 所有全局、Ctrl、Alt 快捷键走同一个按键路由，16 个主要视图全部迁入；Alt+方向键、Alt+PgUp/PgDn、Alt+Home/End 和快速双击 Esc 不再被吞掉；按 Esc 清除筛选时不再同时收起助手面板。快捷键说明和使用指南与代码自动比对。窗口小于 60×18 时以遮罩覆盖页面而不是卸载页面，未保存的输入、光标和滚动位置保留。Ctrl+O 打开最近 50 条通知，可复制或清空。判分档标签改为：0 没有作答 / 完全不对、1 答对一小部分（关键点缺失）、2 接近正确（缺一个关键点）、3 正确（及格）、4 良好、5 完整；通过线（分数 ≥ 3）和已存数据不变。仪表盘、学习库与看板的到期、薄弱、掌握度数字改为单一来源，统计同一批卡（可学习的卡；已暂停的卡在总数旁单独显示）。设置、题组、看板、草稿、笔记、备考的写入统一为临时文件加重命名的原子写并可回滚；损坏文件先备份，备份失败则中止写入，暂时读不了的文件（例如在 Windows 上被占用）不会被覆盖。TUI 偏好文件带上版本号，遇到更新版本写的文件保持原样。自由文本和题干预览不再写入偏好文件，推荐按钮的使用记录改存到单独的文件。检索、笔记本、每日教练、估算校准和桌面配置文件若无法读取、已损坏或来自更新版本，则不会被覆盖。TUI 刷题页与工作区设置两个超大源文件已拆小，并限制源文件行数；拆分同时修复了多空填空草稿（第 2 个及以后的空）离开卡片再回来被丢掉的问题。未验证：持久化改动在真实用户资料库上的表现（测试只用临时目录），以及 PTY 测试环境之外的 TUI 整体表现。
- **答题后显示对错、点「下一题」、在题目旁打开原文，都不再卡那一下。** 题目旁开着资料时，以前每答一题、每换一题，浏览器都要把整页（包括旁边那一章原文）的样式重算一遍。现在只重算题目自己那一块。在一个 3 本书、每本 800 页的学习库上，1440 像素宽、原文停在题目旁时实测：答题后到显示对错，样式重算从约 250 毫秒降到约 70 毫秒；「下一题」从 430–515 毫秒降到 100–150 毫秒；「看这题的原文」从 216–248 毫秒降到 85–100 毫秒。打开一本 800 页的书时，公式扫描从约 350 毫秒降到约 30 毫秒。看上去没有变化：答题后底部那条栏仍然不会挡住键盘焦点所在的内容，原文里的高亮、划线、查找结果和引用位置照旧。
  - 未验证：以上数字是在预览页（开发版 React、Chromium）里测的，没有在 DSH 里、桌面版里、窄窗口（原文以弹窗打开）里测过，也没有在 WebKit 里看过高亮。阅读器里的查找高亮和「这段出过题」的链接高亮只有规则检查，没有一个能跑通的浏览器测试看过它们画出来（原有的 4 个相关浏览器测试在改动前就已经失败）。打开原文和每次答题后发给后台的请求数量没有改，打开一份很大的资料仍然要等数据读完。评论里说的上课录音掉线没有处理。
- **打开工作区时少下载约 160 KB，因为「找功能」改成第一次打开时才载入。** 「找功能」里那份全部功能的清单是首次加载里最大的一块，而多数时候根本不会打开它。现在按 Ctrl K、按 / 或点侧栏那一行，仍然马上弹出同一个窗口；清单一到就显示（第一次要等一小会儿，之后立刻出来），清单本身、搜索和「带我去」都没有变。未验证：没有在真实浏览器或 DSH 里打开过，所以网速慢时第一次打开的等待、以及关闭后焦点回到打开它的那个控件，只用标记渲染和单元测试检查过。
- **在带学的步骤检验里打字说「直接讲完」，现在会把剩余步骤一次讲完，而不是把这句话当答案批改。** 跳过单步、直接讲完剩余要点本来就能用面板按钮和终端按键做到；缺的是这句话本身：「直接讲完」「剩下的直接讲给我听」「全部跳过」「skip all」「show the rest」及常见变体现在会结束带学并列出每一层剩余要点，不调用模型，这些步骤也不计入已掌握——与按按钮完全一致。句中恰好包含这些词的真实解释（较长的句子）仍照常批改；「跳过」「skip this step」这类单步说法仍然只跳过当前这一步。
  - 未验证：句子清单是手写的，清单之外的少见说法仍会作为答案送去批改；只核对过面板自带的中英文两份文案，其它语言尚不存在。
- **整门课的前置关联与术语提取改为后台任务。** 课程级整理现在作为「任务」里的一项运行，每次术语提取是一个步骤；确认对话框先显示卡片数和大致的模型调用次数范围。自动添加的关联带标记，术语提取失败时任务报告「部分完成」，自动前置关联不论多少条都能一次撤销。同主题的同级题不再被自动关联。未验证：超大真实课程配合真实模型的整理。
- **父子课程范围、题组归课程与新卡顺序保持一致。** 方法、伙伴、带学和复习全书统一读取父子课程，备考教练范围相互隔离；搜索会过滤历史版本；每日计划排除示例、归档、历史和已删除项；统计计入评分量表与语音作答。课程改名与合并时保留数据，题组管理中的「课程」字段从题组真实所属课程起步，保存不再误把题组移出课程。推荐题组顺序需确认后才生效。未验证：真实桌面安装下的大型多课程资料库。
- **出题可按学习者的基础水平和代码课程调整。** 新增学习者基础水平；零基础前置缺口扫描现在能产出通过校验、可以发布的前置卡，该水平在草稿续作、重试和审阅中保留。新增代码阅读题策略：去掉泄露答案的代码注释，仍泄露的卡片会被丢弃。填空题中围栏代码块里的空是多行文本框（Enter 换行，Ctrl/⌘+Enter 提交，Esc 离开），空数、语音作答、判分和导出都已适配。生成估算现在计入学习者水平扫描。未验证：代码阅读题与零基础卡片在真实模型下的生成效果（仅有测试）。
- **修复若干界面细节。** Tooltip 不论焦点或指针位置，按 Esc 即可关闭。点赞反馈托盘点击外部即可关闭。示例资料库的每条练习记录保留在各自的本地日期，深夜或刚过零点载入时连续天数不再断掉。未验证：这些细节在打包桌面窗口中的表现，仅做了单元和浏览器测试。
- **刷题页内联苏格拉底带学。** 刷题页新增内联苏格拉底面板和上下文栈，可回到原题；带学步骤不计作答，抽屉里得到的帮助记在该题名下。回到某张卡时苏格拉底抽屉不再自己重新打开；只有当前轮真正展示过的苏格拉底提示才算已看过。追问讲解可以内联显示 SVG 图示（按需加载）。未验证：内联 SVG 图示和内联面板在真实 DSH 宿主或已打包桌面窗口中的表现，仅做了单元和浏览器测试。
- **检索与索引修复，命中和设置页数量更准确。** 过长、无法作文件名的资料 id 会被哈希，修复「找不到文件」报错和编辑后残留旧内容；只需升级索引键格式的页面与已编辑页面分开统计，只有待升级页面的资料库不再显示为空；按前缀范围检索不再丢光命中；重新导入扫描文档不再被同步检查拦下。未验证：在真实大型资料库上重建索引。
- **约 100 项来自用户调研的修复。** 启动时等待界面语言就绪，并显示带「重试」和 sidecar 重启恢复的紧凑横幅，不再是崩溃页；带学与复述的错误显示中文，不可重试的错误隐藏重试按钮；归档的参考示例仍可使用，只有已删除的才阻止生成并说明原因；重命名普通 PDF 后不再隐藏「同步最新文件内容」；桌面配置恢复先重新读取文件，备份失败则中止重置；备份上传上限为 256 MB 并给出更清楚的报错；AI 分类前资料页显示单个上限用量估算。未验证：这些项目在真实桌面窗口中的表现，仅做了单元和浏览器测试。
- **「问 AI」面板里按下「发给主会话」时，书的内容挪动不会再让这一下点击落空。** 以前按住按钮的那一刻，如果页面把面板挪开了（上面的图片刚加载出来、书重新排版），松手时没有落在任何按钮上，什么都不发生。现在按住面板里的按钮时面板不动，松手后再跟着页面挪；阅读器里的「译」小标签和译文卡片也一样。如果打开面板的那个知识点这时已经不在书里，「发给主会话」现在会提示「这一节已不在总纲里。」，不再没有反应。
  - 未验证：只在 Chromium 里用一个“按住按钮时页面变长”的测试查过，没有在 WebKit、触屏上查过，也没有在 DSH 里手动试过。自动化浏览器测试在高负载下偶尔点击落空，是否就是这个原因没有证实。
- **答题、保存读到哪里的那一刻，主会话或命令行改了学习库，现在会马上显示出来。** 以前，如果这类快速保存进行中正好有别的程序（主会话、命令行、桌面版的后台、后台任务）改了学习库，StudyHub 会把那次改动当成自己的，不刷新；要等下一次定时检查，或者切回窗口才看得到。你自己答题、保存阅读位置，仍然不会让页面整页重新加载。
  - 未验证：用测试在保存进行中从外部写学习库检查过；没有在 DSH 或桌面版里用真实的主会话改动手动试过。
- **资料打开得慢时，阅读器不再跳一下。** 以前资料还在读取时，「正在打开资料…」在引文和正文上方单独占一行，工具栏里还没有「目录」按钮，每页的「看原页」也还没出来，宽窗口里目录那一栏也还没有。电脑快时这一跳发生在点击后半秒内，不容易看到；电脑慢时就很明显。现在「正在打开资料…」浮在正文顶部，「目录」和每页的「看原页」先占好位置（能按之前不显示），宽窗口里目录那一栏先留好宽度，资料到来时屏幕上已有的东西都不动。以前资料一到：
  - 那一行消失，引文和正文往上跳约 60 像素；
  - 工具栏变高几像素；
  - 每页多出一行「看原页」；
  - 宽窗口里正文再往右滑 272 像素。
  - 未验证：在预览页（Chromium）里按 1280 和 420 像素宽测过，并把资料的读取故意压慢来模拟慢电脑。没有在 DSH 里、桌面版里或 WebKit 里看过。资料到来时仍有几处会动：
    - 宽窗口里打开一份根本没有目录的资料时，预留的那一栏会收回。
    - 「错题」和「思维导图」按钮仍要等资料到了才出现在工具栏里，旁边显示位置的那一行会跟着挪一下。
    - 图片行里的「看原页」和引文旁的「看原页」也仍在那时才出现。
- **测试、CI 与 agent 工具（无用户可见变化）。** 新增测试质量审计工具和非阻断的 CI 检查，多个批次把偏弱的源码 grep、常量回显断言换成行为测试；测试不再打开真实浏览器，修复了慢速 runner 上的几处时序竞争；CI 现在要求全仓 ESLint 零警告，并加入 TUI 门禁。新增「决策时刻」agent 技能与钩子，并同步给 Codex 和 Antigravity。未验证：这些钩子在编写环境之外的其他 agent 宿主中的表现。

## 5.3.3 — 2026-11-22

- **修复同日多次刷同一道题时的 FSRS 调度失真与难度地狱问题。** 同日重复作答现默认启用 `isolate_same_day: true` 以冻结难度漂移，通过 `spaced_reps` 记录跨天有效间隔过关次数（每个本地自然日最多 +1），保护同日再次答对不降低已有稳定性、间隔、到期时间或 `Easy -> Good` 掌握等级，对同日「先错后对」给予有界短时恢复并安排 1–2 天后复测，同日最多记 1 次遗忘，并在题组/主题练习队列中优先排入今天尚未做对的题。未验证：连续数周的真实学习者长期记忆曲线，仅完成了确定性 FSRS 单元、一致性与队列排序测试。
- **刷题页新增 25+5 番茄专注胶囊与今日目标实时速率估算。** 刷题页顶栏现接入轻量 `LazyReviewFocusPill`，与待办页 `board.timer` 和 `board.timeLog` 实时同步（无需离开刷题即可开启自由专注、暂停/继续、完成记时长、休息与改时长），并支持随手设定今日题量目标（`30 / 60 / 100` 或自定义），在浮层与本轮结算页实时换算今日速度与还需番茄数。未验证：真实 DSH 宿主下多标签页同时运行的计时同步，仅完成了单元、SSR 与待办计时器集成测试。
- **新增切片、题组与课程三级大白话「大概啥时候能学会」完结预测。** 新增 O(N) 轻量预测模块 `lib/pace/forecast.js`（按 revision + 本地自然日缓存且体积低于 5 KB），并在本轮设置、刷题结算页、题组行、管理页、课程首页与掌握度图谱各展示一行克制提示，综合跨天 `spaced_reps`、近 7 天节奏、近 14 天返工系数与 FSRS 间隔底线，不影响 2,000 题大库性能。未验证：真实考前数周的预测偏差校准，仅完成了 2,000 题基准、单元与界面测试。
- **优化复习全书与资料阅读器的吸顶栏避让与长块滚动锚定。** 改进缩放场景下的 `.topbar` / `.book-bar` 吸顶避让计算、多行 Range 矩形过滤以及跳转后的 `anchorScroll` 布局稳定逻辑（支持用户手动滚动即时取消与 `ResizeObserver` 清理）。未验证：移动端 Safari 及非 Chromium 浏览器上的滚动锚定表现，仅完成了自动化单元与 Chromium 浏览器测试。
- **消除 `job-parallel` 全抖动时序偶发失败并保持全部架构护栏全绿。** 在 `tests/job-parallel.test.mjs` 的排队断言阶段确定性挂起前置任务的 `review` 阶段（35/35 并发压测全过），同时保持 `QuestionRun.jsx`、`App.jsx` 与首屏包体预算全部符合护栏上限。未验证：5.3.3 桌面端正式安装包在全新用户电脑上的安装以及应用内从 5.3.2 升级到 5.3.3。

## 5.3.2 — 2026-11-22

- **大资料库下的做题与看资料性能大幅提升。** 做题和阅读过程中的静默本地保存不再触发自写文件监听 / SSE 全量快照风暴；`review.answer` / `review.undo` / `review.grade.adjust` 改为仅持久化受影响题组与追加式作答分片（约快 4.3–5.1 倍）；只读资料、题库与覆盖率接口改用冻结 `state.view()` 与 WeakMap 索引（打开资料约快 24 倍）；`card.place` 缓存课程文档（约快 48 倍）；前端消除滚动重渲染并加入有界 KaTeX / Markdown LRU 缓存。未验证：在打包后的真实桌面端中运行 2,000+ 题真实资料库，仅完成了自动化基准与回归测试。
- **新增知识点掌握度图谱界面，支持章节热力图、主干视图与下钻操作。** 图谱页新增掌握度图谱模式，可在浅色/深色主题下按章节查看掌握度热力分布、前置主干结构，并一键下钻到薄弱或未覆盖的知识点。未验证：数百个知识点的真实课程大纲交互体验，仅完成了自动化界面、无障碍与样式令牌校验测试。
- **复习全书接入知识点查缺与课程级一键补题。** 打开复习全书即可查看按章、按节与按知识点的出题覆盖缺口（包含目录「缺题」筛选与单点缺题提示），并可直接从全书发起带 token 预估的课程级 `coverage.pointIds` 补题任务，无需预先存在草稿。未验证：在真实复习全书中调用在线第三方模型完成补题，仅完成了模拟模型的单轮/分阶段端到端与界面测试。
- **首轮出题改为按知识点分配题量。** 当课程总纲具备已校验清单的知识点时，首轮规划会将章节配额细分到具体知识点，同时在分阶段章节跨轮拆分时保持多轮总配额守恒。未验证：在真实大型教材上调用在线模型的出题质量，仅完成了确定性规划、预估与补题测试。
- **支持在行内 `<code>` 与围栏 `<pre><code>` 代码块中划选和标记生词。** 在行内代码或代码块中点击或拖选完整表达式或子串（如 `s3.intern()` 中的 `intern`）现可正常标生词并渲染可点击高亮，同时继续排除 `.md-code-head` 代码头和 `.katex` 公式区域。未验证：非 Chromium 浏览器上的表现，仅完成了单元测试与 Chromium 端到端测试。
- **支持在前一批生词后台补词尚未结束时继续提交新词补词任务。** 已标生词现区分为「正在补词」与「待提交」，新标记的生词保持可点击、仅提交新增差集并显示准确数量，状态栏合并展示所有并发补词词条，后端按卡片对进行中的重叠词条做同步去重。未验证：慢速第三方在线模型下的并发真实耗时，仅完成了单元测试、后端并发测试与 Chromium 端到端测试。
- **修复了 `main` 分支上剩余的全部 CI 验证失败项并加固发布护栏。** 修复统一运行时布局、控制台类型对齐、音频批处理运行时故障注入恢复、PDF 转换历史拆分、`VoiceButton` 选择器与能力预算检查，使插件与桌面端验证套组全部稳定通过。未验证：5.3.2 正式安装包在全新用户电脑上的安装以及应用内从 5.3.1 升级到 5.3.2。

## 5.3.1 — 2026-11-21

- **StudyHub 桌面版的 5.3 随这个版本发布。** 5.3.0 只发了 DSH 插件：桌面版安装包没有构建出来，原因是一个桌面端测试本身坏了（是测试坏了，不是程序），所以桌面版用户从 5.2.1 直接升到 5.3.1。5.3.0 里列出的内容这个版本都有，除此之外没有别的改动。未验证：5.3.1 安装包在真实电脑上的安装，以及应用内从 5.2.1 升到 5.3.1。

## 5.3.0 — 2026-11-21

- **错题本与本轮回看新增 0-token 确定性错题分诊路由。** 根据答错历史、关联复习全书易混对、前置依赖与错因标签，每道错题会直接给出对应的下一步动作（0-token 对比辨析、去全书讲一遍、先练前置题、交给后台修题或发起 3–4 页交互实验），无需额外消耗模型。未验证：真实第三方模型在线生成交互实验时的完整端到端流程，仅完成了本地逻辑、宿主页与界面测试。
- **升级复习、模拟考与错题本的作答反馈闭环、WCAG AA 无障碍体验及 React 交互响应性能。** 错题本展开详情补齐完整解析、错项辨析、填空上下文与口头评估反馈；填空题支持等价改判；模拟考书面报告排版升级；新增无障碍焦点管理与预挂载 `aria-live` 播报，并优化热路径状态缓存以降低交互延迟。未验证：NVDA / JAWS / VoiceOver 等真实读屏软件的朗读表现，仅完成了自动化 DOM、对比度与单元回归测试。
- **学习交互音效升级为棚录立体声 MP3 采样与 D 大调水晶钢片琴音色。** 按键（`tap`）、慢速翻页（`flip`）与 Yamaha C5 钢琴琶音（`correct`）改为预烘焙立体声 MP3 解码缓存（解码失败时自动回退至立体声 DSP），搭配统一声场的离线合成水晶钢片琴提示音（`levelUp` / `miss` / `complete`），并结合外观设置内存缓存减少播放热路径开销。未验证：Windows 安装包在实机扬声器上的外放听感，仅完成了 Web Audio 单元测试与桌面端 UI 打包验证。
- **修复 StudyHub 桌面端语音输入无法启动的问题，并升级双端语音交互体验。** 桌面端 Tauri CSP 的 `script-src` 现已放行 `blob:`，解决了 WebView2 加载 `AudioWorklet` 采音模块时报错 `Failed to load worklet module script` 的问题；同时双端（Web/DSH 与桌面端）升级了语音输入条：新增开启麦克风过渡态、复用 `LiveAudioHealth` 的紧凑实时音量条、录音与转写中均支持取消（且不闪现 `AbortError` 或回填过期文字）、捕获阶段 `Esc` 优先取消录音不误关外层表单、盒状报错排版与友好中文提示，并修复 `.assist-actions` / `.retell-panel__actions` 展开错位与转写后自动聚焦到文本框末尾。未验证：重新打包安装 Tauri 安装包后的真实麦克风端到端录音（已通过 Edge Chromium 按桌面端 CSP 实测、299 项核心守卫测试与双端构建验证）。
- **后台补词（标生词）现已默认进入「任务」控制台并优先通过 DSH 受限子代理执行。** 做题或看答案时发起「补齐生词」（`assist.start` 的 `mode: 'terms'`），在存在活跃任务执行器（DSH 与 StudyHub 桌面端）时默认接入统一任务运行时 `study.v1/assist.job`，在「任务」页展示「补齐生词」卡片、实时输出、执行步骤、停止控制、「查看后台助手」与完成后「打开题组」入口，同时保持题目页生词条状态完全兼容；模型步骤启用 `agent-preferred`，优先派生无工具受限子代理并在无子代理或无执行器环境自动平滑降级，其余助教模式保持不变。未验证：连接真实远程大模型接口在 DSH 宿主内的实时流式补词体验（已通过 108 项单元/运行时/任务控制台契约测试、lint、typecheck 与构建验证）。
- **桌面版更新与安装报错新增「以管理员身份运行重试」提示。** 在应用内自动更新失败提示、手动升级步骤以及桌面版安装说明（`docs/desktop*.md`）中补充了明确指引：若安装或覆盖时遇到「无法打开要写入的文件」或权限/安全软件拦截，可直接下载 `Setup.exe` 后右键选择「以管理员身份运行」重试。未验证：在打包后的真实 Tauri 窗口中触发失败态目视检查（已通过单元测试与中英文词条检查）。
- **默认的出题方式变了：按覆盖强度出的单选题，现在默认一次写完。** 保存的默认值在「设置」→「高级生成控制」→「出题深度」（见「出题方式」三种预设的说明）：「情境题（默认）」和「快问」都是一次写完；想回到原来的流程，在那里选「逐题精出」。学习库以前打开过「采纳审阅建议」、又从没选过出题深度的，继续用「逐题精出」，直到你自己选。一次写完不用「每批题数」、「规划考点与答案设计」的推理程度和「采纳审阅建议」，这三项仍只对逐题精出起作用。
  - **同样的资料，默认出的题大约多了一倍。** 一次写完在「标准」下每万字约 14 题（小节按约 4,250 字一段，每段 1–6 题），逐题精出是 6 题；「精简」和「完整」约 7 题和 23 题（按逐题精出 3 : 6 : 10 的比例推算，未实测）。一个小节最多出一轮的题（30 题），所以「标准」下超过约 2.1 万字的小节（「完整」约 1.3 万字，「精简」约 2.6 万字）只出 30 题，达不到这个密度，但仍比逐题精出多；表单会在计划下面写明，碰到一次出题或同一份资料的上限时现在也会写明。逐题精出各档不变。一次运行的上限也没变（合计 500 题，同一份资料 400 题），所以用一次写完时，选中的资料超过约 35 万字就会更早碰到上限，计划会写明已封顶。各档覆盖强度的说明、建议题数、题数预估和 token 预估，都按这次出题会用的方式的密度计算。深度定制不变：不管出题深度选的是什么，它的分批、题数、预估和出题都按逐题精出，以前做好的方案切出的批次和原来一样。
  - **一次写完怎么出题。** 每轮计划的小节按顺序装进一份份资料，每份最多约 9,000 字、12 道题，小节不切开（要出 12 道以上的小节分几段写）；每份只调用一次模型，按每个小节各自的题数写出完整的题，从不告诉模型总题数。写题要求用情景题：挑学生必须会用的内容（规则连同它的条件或例外、容易混淆的两件事、原因与后果、讲顺序的步骤），用一个短小具体的情景让关键条件决定答案，解析分四步讲清。之后由程序逐题核对，不用模型：引文必须出现在它所属的小节里，正确选项恰好一个，同一句引文或同一考点不出第二道，每个小节不超过它的题数，选项顺序由程序打乱。一道题都没有的小节单独再问一次。正确选项比最长的错误选项长出 25% 以上的题，整份资料一起送回改写一次选项（正确的仍须是原来那一个），仍然偏长就舍去。审阅每次最多看 7 道题，每道只带它的引文和前后各约 350 字原文，不带整份资料；审阅不通过的题直接舍去。审阅调用失败会再试一次，仍失败只放弃这一批题；一份资料因此一道题都没留下的，由下一轮自动补题重写。同时写出的几份资料里考同一考点或同一句引文的题，每次保存前由程序合并；每轮再用一次调用把「考同一事实」的题分组，每组只留第一道；程序只接受同一小节或相邻小节、最多 3 道题的组，一次要删掉超过整轮十分之一的回复整个不用。被合并掉的题，它的小节算作由留下的那道题覆盖，这道题完整地（选项、解析和引文）留在草稿的「未进入草稿的题」里。一轮被停下或超时时，保存下来的题已经过程序的合并。模型回复读不成 JSON 时先再问一次，仍不行才放弃这一步。草稿里记录的内容与原来一样（每道题所属的小节、计划的考点和每个考点的去向、仍然缺题的小节记为 plan-short 失败、轮次与轮次上限、用文字说明的失败原因、token 用量），并记下这份草稿是用哪种方式写的；每次调用都是「任务」控制台里的一步。一次写完的题数预估是一个范围（计划题数是上限）。token 预估按一次写完实际的调用计算（每份资料一次写题、每 7 道题一次审阅、每轮一次合并）；上限还算上每份资料一次改写选项、每个小节再问一次和每批审阅再试一次。本机的预估校正是从逐题精出学来的：一次写完的运行不会改动它，也不会拿它来修正一次写完的预估（一次写完运行里实际按逐题精出写的一轮仍会用来校正）。其他题型、案例题、按题数出题、补题时重写已失败的考点，仍走逐题精出流程；选了「逐题精出」时所有出题都走原流程；续出和补题沿用草稿开始时的写法，旧版本留下的草稿仍走逐题精出。未验证：产品代码接真实模型的运行（只有原型的实测记录和模拟模型测试）、PDF 资料，以及一次写完下「精简」「完整」的题数。
- **「创建题组」改成三种现成的「出题方式」：快问、情境题（默认）、逐题精出。** 主路径上原来选「覆盖强度」的地方，现在只有这一项。「情境题」是标准题量、一次写完、每题一个短情境，和以前的默认完全一样。「快问」是精简题量、一次写完、一个知识点一道短题。「逐题精出」是标准题量、按原来的逐题流程出。每种预设都是两项设置的一个组合，这两项也可以分开选，都在「更多选项 › 出题方式与题量」里：「覆盖强度」（精简 / 标准 / 完整 / 自定义，各档和每万字题数都没变，「自动补到完整」也在这里）和新的「出题深度」（快问 / 情境题 / 逐题精出）。不是预设的组合，主路径上写「自定义」并说出两项各是什么。填了题数，或手动勾选、取消「自动补到完整」时，「更多选项」会自动展开，你设过的东西不会被藏起来。勾选了其他题型时，出题深度不起作用（其他题型总是逐题精出），预设会变灰并写明原因，只有覆盖强度起作用。
  - **每种选择旁写着大致花费。** 选了资料后，主路径上每种预设旁写着相对「情境题」的倍数，如「约 ×0.6」，括号里是它大约出多少题；选中那种的题数写在出题按钮旁。打开「更多选项」后，有一张表列出九种组合的同样信息，当前组合有标记。每个倍数都是按你选的资料，用这个组合 token 预估的上限，除以默认组合的上限得出的，不是固定倍数。悬停说明会讲清：这只是粗略比较，实际花费因模型而异。它还说明两点：逐题精出每万字出的题更少，所以整次可能更省、每道题更贵；快问省下的那部分没有实测。没选资料时不显示倍数。填了题数时，主路径写「自定义：40 题 × 情境题」，也不显示倍数和那张表：每个倍数都是按某一档覆盖强度估的，不是按你填的题数。
  - **写题风格成了真正的设置。** 「设置 › 高级生成控制」里，原来的「出题方式」换成一个「出题深度」，一次保存出题流程和写题风格。保存为逐题精出的学习库，读出来就是「逐题精出」；打开了「采纳审阅建议」又没保存过出题流程的学习库，也是「逐题精出」。原有的保存值都仍然有效。表单上选的只对这一次出题有效。一次写完的草稿会记下写题风格，续出和补题时沿用；更新前的一次写完草稿按「情境题」处理；逐题精出的草稿不记风格。每一次一次写完的写题调用都用这个风格：第一次写题、回复不是 JSON 时的再问、空小节的再问，以及补题轮重写一份资料时。深度定制总是逐题精出。出题失败后点「按原资料重新设置」，会带回那次用的出题深度；更新前的单选题任务没有记录，提示里会说明。
  - 未验证：token 预估把「快问」写题的输出算作「情境题」的 1/1.15。这个系数来自原型对两种提示词的实测，产品里没有实测过。倍数和快问的题数都没有接真实模型验证过。
- **草稿页可以按知识点查缺了：一行「这份草稿的资料讲到 70 个知识点，17 个还没有题」，加一个按钮「补这些知识点」。** 知识点就是课程总纲里、这份草稿的资料讲到的那些知识点；「有题」算的是整门课所有题组和草稿里的题，不只这份草稿（旁边的说明里写着）。一道题的出处落在清点为某个知识点找到的原文上，就算这个知识点有题；落不到这类原文上的，和以前一样算给出处所在页的知识点。这份草稿自己的题，不论草稿归在哪门课，都算进它自己的结果。这一行下面可以展开还没有题的知识点（最多列 30 个）：别的知识点建立在它之上的排在前面，标「前置」，每个都写着要先学什么；资料里找不到原文、补不了的也会写明。「补这些知识点」先显示这一轮自己的 token 预估，再像页面上其他补题一样运行：一轮最多出一轮的上限（30 题），每个知识点 1 题（清点出 20 条及以上的大知识点 2 题），每题只用这个知识点自己核对过的那段原文来写（前后不再多加文字，这样题目引用其中任何一句都能记到这个知识点上），题目标题就是知识点名；沿用草稿原来的写法（一次写完或逐题精出），检查和审阅也一样。审阅没通过、被删掉的题不算数，这个知识点仍然留在列表里。请求里有总纲已经没有的知识点、已经有题的知识点、在这份草稿的资料里找不到原文的知识点，或者题数超过一轮上限时，整次拒绝，什么都不会开始。案例题、正在修改或修补已发布题组的草稿不提供这个按钮，请求也会被拒绝；草稿的计划还有轮次没跑完时也不提供（会写一行「先接着做完」），因为按知识点补的一轮会占掉计划里的小节，计划随后会跳过那一轮。补到一半宿主停了，「接着做」会把这一轮还没有题的知识点补完，不会悄悄跳过；如果这期间总纲重新整理过、被删了或过期了，这一轮会标成跳过并写明「知识点已变，这一轮没有做完」，「接着做」照计划往下走，不会一直被拒绝；任务页的这一轮写「N 个知识点」。总纲旧了、是按资料名整理的旧版，或清点结果丢失时，只显示一行灰字，说明原因和去哪里整理；这门课还没有总纲时什么都不显示；草稿页不会自己开始整理总纲。
  - **总纲页和复习全书也按同样的方式计数。** 按清点结果整理、而且没有过期的总纲，知识点的题数、「未出题」筛选和复习全书（章节准备度）的「草稿里有题」用的是同一套对应关系：某个知识点讲在一页上、但这一页不归它（按页计数时它永远不会有题），现在能算到它自己的题，这一页的归属知识点也不会再重复算这些题。锚定到页码范围的知识点，草稿里的题现在也会算进去，以前不算。复习全书以前按页数草稿里的题，现在和总纲页数出同一个数。引用别的课程或未归类资料的题只算在「未归位」里，不再同时算到某个知识点下。资料在整理总纲之后有更新时，总纲不做这种对应，各页都按页计数，和以前一样；没有清点结果的总纲也一样。
  - 未验证：没有接真实模型跑过（只有假模型测试）；没有在大部头书的真实总纲上验证（有多少题的出处落在清点原文之间、只能退回按页计数）；草稿页只做了静态渲染和组件测试，没有在浏览器里点过。
- **外部修改 `.dsh-study` 学习库时自动侦测并实时推送界面刷新。** StudyHub 桌面版（通过本地服务 SSE 事件流）与 DSH 插件版现已持续侦测 `.dsh-study` 清单版本变化：当另一端（如 DSH、桌面版或 `scripts/study-cli.mjs` 外部 CLI）提交改动后，界面会自动同步最新题组、掌握度与复习记录，无需手动刷新。未验证：在打包后的真实双端同时高并发写入的实机体感（已通过 `tests/library-external-sync.test.mjs` 自动化同步集成测试验证）。
- **核心引擎、检索、音频、桌面端韧性与前端架构全面升级，引入成熟 MIT 开源库并建立性能与离线契约评测门禁。** 引入 `ts-fsrs`（含 FSRS-6 负载平衡、同源题分散与热路径优化）、`temml` 公式编译、`jsonrepair`、`minisearch`、`approx-string-match`、`zustand` 与 `@atlaskit/pragmatic-drag-and-drop`；新增 `Intl.Segmenter` 中文切分、PageIndex 树检索 + 本地混合检索与多学习库 RAG 隔离、OOXML Strict/OMML LaTeX 解析、PDF 字节范围加载、LocalAgreement-2 流式语音转写与离线 Silero VAD 复用、桌面端 sidecar 崩溃自愈与新版 MCP stdio 协议，并落地 NFR 性能门禁和离线提示词契约评测。未验证：在全部第三方在线模型与实时语音转写服务上的长时间真机压测（已通过全套单元、集成、NFR 性能门禁与离线契约评测验证）。
- **PaddleOCR 的解析结果可以直接导入，大 PDF 的指引也变短了。** 从 PaddleOCR（PP-StructureV3 或 PaddleOCR-VL，paddleocr.ai 网页或接口）导出的 JSON、JSONL 文件，可以像 MinerU、Docling 的结果一样拖进「添加资料」（最大 40 MB）：页码、标题、表格和公式会保留，页眉、页脚和页码行会去掉。PDF 太大或文字读不出来时，卡片现在并排给两个选择：在本机用 MinerU 解析（不上传），或到 paddleocr.ai 在线解析后把下载的 JSON 拖进来，并写明这条路会上传文件。Marker 收进了折叠项，作为备选引擎，转换卡片和「设置 › PDF 转换」里都是这样。未验证：真实长篇扫描书的 PaddleOCR 导出文件（解析只用测试里的样例输出核对过），以及打包后的桌面窗口里的新卡片。

## 5.2.1 — 2026-11-21

- **修复「语音带学包」弹窗被首页卡片遮挡、缺少遮罩层的问题。** `VoicePackDialog` 之前向 `<Dialog>` 多传了 `open` 属性，导致原生 `<dialog open>` 在 `showModal()` 执行前就以非模态方式渲染在普通文档流中，被首页「接着上次」等卡片压在下面；现已移除该 `open` 属性（顺手将「薄弱」徽标色调改为有效的 `error` 并优化题数/时间两列自适应），同时在通用 `Dialog` 组件里屏蔽外部透传的 `open` 属性并强制走顶层 `showModal()`，杜绝同类遮挡问题。未验证：打包发布 `v5.2.1` 后在真实桌面窗口里的目视检查（已通过渲染回归测试与全部守卫套件验证）。

## 5.2.0 — 2026-11-21

- **StudyHub 桌面版新增签名校验的应用内一键自动更新。** 桌面版在保留 `.msi` 与便携版 `.zip` 的同时新增当前用户级（`currentUser`、免 UAC）NSIS `Setup.exe` 安装包，集成 Tauri v2 `tauri-plugin-updater` 与内置 Ed25519 公钥签名校验及 `latest.json` 清单发布；应用内更新弹窗支持一键下载、实时进度条、静默关闭本地 Node 服务后覆盖安装并自动重启，并保留可折叠的手动下载备选。未验证：本机未安装 MSVC Build Tools，因此未在本地完成 Rust 链接编译与真机跨版本自动重启实测（由 GitHub Actions `release-desktop.yml` 流水线验证）。

## 5.1.0 — 2026-11-20

- **新增「语音带学包」与全能主教练 + 4 助教回传结算，方便闭眼语音学完后一键同步回学习库。** 在课程下拉菜单、题组 `⋯` 菜单或多选栏打开「语音带学包…」，即可预览当前范围的掌握度快照与薄弱/新题分布，自定义抽题策略、题数、时间预算与防跑偏节奏（每轮进度心跳 + 单题 3 轮熔断 + 跳过/快进/结算口令），一键复制提示词或下载 `.md` 文件发给 Gemini、ChatGPT 或豆包语音开聊；聊完点「回传语音记录给主教练结算」（或在外部终端工具里通过内置命令行桥接同步），由主教练带 4 位助教自动预填通俗 QA、查漏补题、理顺前置顺序、批量同步掌握度并推送精选课后验收题。未验证：在第三方 Gemini、ChatGPT、豆包客户端内的真实语音长对话表现，仅完成了本地提示词、命令行桥接、界面与自动测试验证。

## 5.0.0 — 2026-11-20

- **桌面版：原生支持大教材检索扩展（自动复用 DSH 已装扩展 + 一键独立安装）。** 以前在 StudyHub 桌面版打开「设置 › 检索扩展」会提示「当前 DSH 不能在应用内安装插件」，如果这台电脑在 DSH 里用过检索扩展还会误报「之前选择的检索工具现在找不到」。现在桌面版用自带的 Node 22 直接托管本地检索服务：本机 DSH 里已经装过检索扩展时会自动只读复用（不会改动或删除 DSH 目录，并支持随时切换为桌面版独立安装）；没装过时可直接一键下载校验并安装 Windows 预打包版本（无需安装 DSH、Node 或 npm）。索引与模型目录与 DSH 共用，写入时通过跨进程文件锁协调；安装、更新、切换模型下载地址、重试启动或修复索引都会热重启检索子进程，无需重启整个 StudyHub 桌面版。未验证：在真实 GitHub Release 流程中跑完 `pack:retrieval --verify` 完整联网打包，以及真实 Tauri 窗口下的界面目视验收。
- **全面梳理设置页与高级配置的说明和引导，修复桌面版文案错位与练习页恢复默认遗漏。** 覆盖全部 17 个设置分区，让每一项设置都尽量在显眼处说清「什么时候用、改了会怎样」，并让桌面版不再出现主会话、插件管理、浏览器或 DSH 主目录等不符场景的说法：
  - 界面、模型与课程：去掉桌面版剪贴板与公式设置里的「浏览器」说法；更换学习库目录旁补上不会搬动已有内容的提醒；桌面版 CLI 与自定义模型表单补充推理强度说明与填写检查；把复习节奏、练习增强功能、生成高级控制和旧版导入收进更清晰的分组与折叠区，并修复练习页底部「恢复默认」未同时重置复习全书与考前冲刺选项的问题。
  - 音视频转写、PDF 转换与检索扩展：明确区分云端转写（导入录音文件）与本地转写（课堂实录）的适用范围，把断句停顿副作用、本地转写文字外发边界、MinerU 与 Marker 的首选/备选关系、模型档位差异、首次解析联网下载模型以及检索扩展 15 万字自动触发条件与中文关键词限制提到显眼处；移除检索扩展页顶部重复的 MinerU 介绍卡。
  - 陪学、引导、备份、更新与高级设置：去掉「数据围栏」「前一日清单快照」「修订」「控件」等内部术语，给后台变式题与 FSRS-6 参数补充可见提示；桌面版引导页隐藏 DSH 专属推荐卡并精简总开关说明；导出说明补充不含 API 密钥与外观设置；桌面版关于与更新页隐藏重复的已安装版本行，精简诊断信息说明，并在升级引导里标出左下角发布页入口；使用频率页区分总开关与临时暂停；实验性功能页提前说明当前包含 Jev 及其偏英文的限制，把 Jev 总开关移到所有分项开关上方，并将服务商说明墙与开发者调试项收进折叠区。未验证：真实 Windows 桌面版打包安装包内的逐页人工走查与真实第三方 Jev 端点调用。
- **切换页面更顺，进入「资料」和「创建题组」时的停顿大约少了一半。** 资料多的时候，「资料」页不再一次排好所有行，离窗口远的行滚到附近才排；「创建题组」里的分段选择、侧栏的高亮条和「资料」旁的数字，不再在页面搭到一半时反复让浏览器重排。在 300 份资料的测试库上（无界面浏览器、1440 宽），进入「资料」最卡的一帧从 208 毫秒降到 125 毫秒，进入「创建题组」从 325 毫秒降到 167 毫秒。未验证：DSH 窗口里的实际感受、真实资料库、窄窗口；前后各只测了一轮；滚动很长的「资料」列表时滚动条长度会随行排好而略有变化，没有专门看过。
- **告诉主会话怎样指定「公式写法」的说明里，化学式的 LaTeX 写法现在是 `\ce{…}`。** 以前少了反斜杠，写成了 `ce{…}`。这次其余的改动学习者看不到：代码检查更严了，并改掉了它在项目自己的测试里查出的错误。未验证：在主会话里用 LaTeX 写法真实出一次题。
- **「整理总纲」与「生成复习全书」移除隐藏的 8 分钟单次调用上限，任务日志写明失败原因，并支持修改时限或设为无上限（#1176）。** 以前后台网关直连调用共用了单题助教 8 分钟的固定超时，慢模型在「清点资料」等阶段即使一直在流式输出，一满 8 分钟也会被截断，而且任务日志里不写原因、界面上也没有地方改。现在「整理总纲」和「生成复习全书」的单次模型调用默认无上限（只要模型持续输出就不截断；连续 3 分钟完全无输出仍会自动截断），失败的调用会在任务日志里写明原因（达到单次调用时限、连续 3 分钟无输出截断、服务商状态码与错误代码等）。两类任务在「任务」控制台都会像出题任务一样显示当前时限与「调整时限」入口；「设置 › 出题偏好 › 生成安排」里，「每轮运行时限（分钟）」与新增的「总纲与全书单次调用时限（分钟）」均支持自定义分钟数或填 `0` / 点「设为无上限」。未验证：真实慢速在线推理模型在桌面端连续流式输出超过 8 分钟的端到端表现（用模拟流式模型与计时器测过）。
- **出题与后台生成支持共享提示词缓存，并在任务详情中展示分阶段缓存命中率。** 出题、复习全书、课程总纲、交互伴学、翻译、音频文本与一次性后台助教等步骤现默认采用直接模型调用，同一任务内的各阶段与同源批次共享提示词缓存上下文，并保持固定前置说明与错峰预热，方便支持缓存的模型服务商跨阶段、跨批次复用前缀。轻量与机械步骤的提示词和默认推理强度同步精简，「任务」里每一步的实时输出回看上限也从约 8 KB 提升到约 64 KB。「查看步骤」与「方式、用量与技术详情」现会显示每阶段、每次调用的缓存命中率（含缓存读取与写入量），未命中缓存时也会给出更贴合实际的原因说明。未验证：接入真实外部模型服务商时的实际缓存命中率与费用节省幅度。
- **StudyHub 5.0.0 学习闭环升级：知识点缺口直达提示、可核对的考试范围切分、复习全书主动遮盖与辩证实验、4 页急救交互实验、可溯源学习画像要点，以及防剧透带学契约。** 从课程总纲、复习全书、错题本、设置到主会话带学，学习证据全面打通，同时保证独立掌握记录真实可信：
  - **知识点缺口提示、考试范围核对与课程符号口径：** 复习全书每个知识点现在会给出一条可直达下一步的「还差：…」提示（直接定位到前置知识点、薄弱题重练、用自己的话讲一遍或交互实验）。在「你的定制」选择「考试范围」时，系统会自动结合重点知识点、范围说明与考官指引匹配候选章节、标出未匹配的考试主题，并在你核对确认章节后再开始生成。「课程设置」新增「符号与术语口径」，手动指定的术语和符号会统一用于复习全书、出题、交互伴学与主会话带学，出题时也会避开易混干扰陷阱。
  - **复习全书主动遮盖与本地辩证对比实验：** 复习全书现支持在「易混对照」中切换遮概念名、遮关键区别或遮常见误区，在速查与答题模板中遮盖槽位，并在阅读知识点时先合书回忆一句话要点与术语定义再点揭晓，卡住时可一键标记「卡住了」。「易混对照」还提供「转为辩证对比实验」，无需额外调用模型即可在本地直接编出交互对比实验。
  - **3–4 页急救交互实验与可溯源学习画像要点：** 在「错题本」（单道顽固错题或集中在同一知识点的多道错题）、复习全书缺口提示和主会话带学中，都可以直接启动围绕错因定制的 3–4 页交互实验（未配生成模型时可走主会话零密钥编译），做完关闭窗口会自动回到原错题或原章节。「设置 › 学习画像与陪学」新增可增删编辑的「学习画像要点」，每条都标明来源（手动记录、复述归纳或陪学归纳）并可直接跳回原题、复习全书或交互伴学页面。
  - **防剧透带学与持久化错因记录：** 在题目揭晓前（以及整场未交卷模拟考期间），主会话带学只能看到不含答案的易错提示（历史出错规律、想了较久信号、错因标签与易混概念），不会提前泄露答案、解析或正确选项；只有当你明确请求提示或查看答案时才会逐级放开，并自动记入答前求助记录（若记录未能写入则自动退回仅提示模式），避免虚报独立掌握。本轮题目的「错因归类」现已持久化保存，刷新列表时不会重新盖住已揭晓的题目；在原有的「帮我弄懂」和自定义追问表单内也新增了选填的「刚才卡在哪一步 / 是怎么想的？」单行输入框，不增加多余工具栏按钮。未验证：接入真实在线模型生成 4 页急救交互实验、真实 AI 宿主下的主会话带学对话，以及真实浏览器与桌面版窗口下的界面目视走查。

## 4.15.1 — 2026-11-20

- **桌面版：更新后，首页会问你一次学习库放在哪；顶栏会写明现在用的模型。** 「先确认学习库放在哪」卡片会显示当前文件夹，提醒用过 DSH 的人选那个工作区文件夹，并在学习库位于系统盘（通常是 C 盘）时提醒你，因为它会越用越大；点「更换目录…」或「就用这里」都算定下来，卡片不再出现。顶栏的学习库文件夹旁边也多了「模型：…」（DSH 插件里同样有），能看出出题、讲解和批改在调用哪个模型；在桌面版里，悬停说明还会写它怎么计费：按你填的 API Key 按用量计费，用本机 CLI 登录账号的额度，或 CLI 用 API Key 登录时按用量计费。未验证：从卡片上打开系统的文件夹选择器没有试（它和设置里的是同一个按钮）；codex 用 API Key 登录时的计费说明只有单元测试，没有在真机上见过；DSH 插件里的顶栏只在浏览器里测过排版，没有在 DSH 里看。
- **桌面版：选到 DSH 的工作区文件夹时，直接使用里面已有的学习库。** 以前会把它当成一个空的新库，要你「从一份资料开始」，原来的题组看不到（数据没有丢，在工作区的 `.dsh-study` 文件夹里）。已经选过工作区的不用重选，重新打开桌面版即可。未验证：DSH 和桌面版同时打开并同时写入同一个学习库的情况没有试。
- **桌面版：Codex CLI 的模型改成下拉框。** 以前只能手打模型名，不知道自己的账号能用哪些。现在直接列出本机 codex 给出的可选模型（用 `codex debug models` 读取，不调用模型、不占额度）；读不到列表时仍可手填。未验证：只在 codex-cli 0.170.0 上试过，更旧的 codex 没有这个命令时会退回手填。

## 4.15.0 — 2026-11-20

- **新增 StudyHub 桌面版（Windows）：不装 DSH 也能用。** 提供 `.msi` 安装包和免安装的 `.zip`，资料和题库仍存在你电脑上的学习库目录里，可与 DSH 插件版共用同一个目录。未验证：这一版的 `.msi` 在发布前没有装过；资料导入、出题和复习的完整流程没有在桌面版里跑过；Windows 10 上没有试过；系统的选目录弹窗只验证了选完之后的保存。
  - 第一步「配一个 AI 模型」里，检测到本机已登录的 agy 或 codex 时可以一键启用，也可以在设置里填 API Key。
  - 界面大小默认「跟随窗口」：窗口变宽（比如最大化）时自动放大一些，仍可在「设置 › 外观」里改成固定比例。
  - 在「设置 › 学习库与模型」点「在学习库里打开 agy」（或 codex），会另开一个命令行窗口和它对话，可以和 StudyHub 左右并排。它能直接改学习库里的文件，这些改动不经过 StudyHub 的检查。
  - 在「设置 › 学习库与模型」点「更换目录…」可以换学习库；目录由环境变量 `STUDYHUB_LIBRARY` 指定时，按钮不可点并写明原因。

## 4.14.0 — 2026-11-19

- **在按课程学习的一轮结算页，刚第一次做完一遍的章节会直接标出来，并附带各章进度分段条。** 这一轮把某章每道题都做过一遍时，结算页的课程进度行会先写出章名、还不稳的题数（或「都答对过」）以及全课已过章数；下方附一条按章分段的细条（30 章以内显示），做完、进行中和未开始一眼能分出来，同一章只在第一次做完的那一轮提示一次。未验证：未在 DSH 宿主窗口中端到端实测这一行的显示。
- **题目页页头「出处」与只读操作 `card.place`（#1197）。** 普通刷题与复习页页头现在直接显示题目出自哪份资料的哪一章（`出处 · 资料名 › 章名`，无章节时只写资料名），不依赖知识骨架也不调用模型；点击后直接跳转到总纲并展开定位到该章节，且可通过页头返回原题，后端由只读操作 `card.place` 提供支持。
  未验证：真实模型调用、DSH 宿主侧栏嵌入环境下的实机表现，以及本次所跑单测和浏览器测试之外的其余全量用例。
- **题目页支持原位标出不认识的词并一次补齐。** 练习时点击题目下方的「标生词」（或按 W），可以直接在题干、选项、闪卡正反面、解析与追问回答上点选或拖选不认识的词；相接的字词会自动合并，一次最多标 6 个，并同步高亮提示，按 Esc 或再点按钮即可退出，按 Space 仍可翻面。退出标词态后生词行仍然保留，点右侧「补齐这 N 个词」即可一次生成概念台阶与前置检查题（补词完成后已补词自动离开生词行）。未验证：真实模型环境下对长难词组补词的回复效果（#1220 未关）与完整宿主机包实测。
- **答题反馈与问答下直达「读全书这一节」，并支持从书页单一按钮返回原题（#1196）。** 在普通刷题与复习页，当题目对应知识点已在复习全书中生成时，答错反馈下方和展开的问答回答下方会显示安静的「读全书这一节」链接（与页头「出处」共用同一轮 `card.place` 缓存）；点击会先保存当前草稿、按需切到对应课程再跳到复习全书那一节，全书顶栏统一显示单一的「回到之前的第 N 题」按钮（与总纲页一致），点按可直接回到同一轮同一题并恢复原有当前课程、作答和反馈。考试模式及未生成该节时不显示该链接。
  未验证：#1196 第二步题旁「看这一节」原位对照栏（未在本期实现）、真实模型调用、DSH 宿主侧栏嵌入表现，以及本次所跑检查之外的其余全量用例。
- **标出多个不认识的词后，点击「补齐这 N 个词」可一次生成从底层排起的概念台阶与前置检查题。** 助教会按从易到难的顺序为每个词写出问题、大白话、正式说法、例子和一道考正式说法的检查卡（最多往下一层补出必要前提，再缺的会记为延伸词，非术语碎片则说明跳过而不硬讲）；台阶说明会保留在原题下方「补词：…」问答中并可直接写入复习全书，检查卡自动排到这道题前面并在后续每日练习中优先复习。同时已在 #1219 第一步移除保存时不会用到的多余 `explanation` 输出字段，而标满 6 个词时的 `maxTokens` 上限校准（#1219 第二步）将在 #1220 真实模型实测后跟进（两项均保持开启）。未验证：真实远程模型下的生词台阶实跑效果（#1220 未关）与完整宿主机窗口实测（全部端到端验证基于内置模拟模型完成）。
- **按课程记住学生标过的生词与掌握状态，在讲解时避开未掌握词并在后续题目上用更淡高亮自动显示。** 在题目或解析中标生词会非阻塞落盘到所属课程记录（最多 500 个词，按小写去重、合并课程取并集；从生词行移除时仅删除本次新标且未生成检查题的词，不误删已补齐或历史生词），补词台阶提交后自动将第 1 层词汇关联到对应的检查题卡，读出时依据该检查题的 FSRS 掌握等级动态算作「不认识 / 学过 / 会了」；同一轮练题缓存课程生词表，之前标过且仍属「不认识」的词会在题目页以更淡的 `study-term-seen` 高亮显示（不占 6 个生词名额、不自动弹出词条，标词状态下点一下即可加入本题待补词）；生词行末尾的「生词表」、题目「更多 › 生词表…」与找功能入口均可按三组状态查看、单条移除或在 `⋯` 菜单确认后清空；帮我弄懂与补词提示词都会带上最近各至多 100 个已知与未知词。未验证：真实远程模型带上词表与不带词表的讲解对比（#1220 未关）与完整宿主机窗口实测（全部端到端与 UI 流程均基于内置模拟模型与静态/浏览器测试完成）。
- **题目页本次刚补词到底时提示先读这一章或发给主会话，并定下题目页主动元素的统一规则。** 在练习中对某道题点击「补齐」刚完成并仍引出更底层前置词（`deeper` 非空），或在同一道题上第二次点击「补齐」时，生词行下方会安静地出现一行提示（#1193，并经 #1216 收紧为仅限本次刚完成补词时出现），不挡题干与作答按钮、不使用主按钮、也不中断当前一轮或禁用评分与下一题，并提供「在旁边读原文」（1280 宽自动进对照栏，420 宽打开带「回到这道题」的阅读对话框）、「发给主会话讲」（`question.basics`）以及关闭与「这类不再提示」开关，可在「设置 › 引导」和「找功能」控制。同时在 `ui/DESIGN.md` 和 `ui/guidance/practice-offers.js` 补全题目页主动元素的 5 条规则与 8 项约束选择器（#1191），确保首次引导提示始终优先、模考与导览中不出现且每次只出一条。未验证：真实远端模型在补词台阶返回 `deeper` 字段的触发稳定性（#1220 未关），以及完整 DSH 宿主窗口下主会话发送联调。
- **答错后自动列出生词开关**：在练习题下方「更多」菜单新增「答错后列出生词」开关（默认关闭）。开启后，非考试模式下答错（或闪卡自评 0–2 分）并揭晓答案时，系统会通过一次轻量模型调用从题干、选项、答案和解析中提取最多 6 个术语候选词，在生词行与原文中以虚线标出（自动避开课程生词表中已有任意状态的词）；点击候选词即可直接标为生词并按原样在卡面上缓存结果，答对或关闭开关时不会额外触发模型调用。
  - 未验证：真实远端大模型对不同学科题目的生词提取质量（#1220 未关），以及打包版 StudyHub 宿主内的端到端运行效果。
- **从题目下方的生词行移除词时，不会再误删已补齐或之前记过的课程生词及其检查题关联。** 在生词行点 ×（或在题面里取消、合并词）现在只把这次练题新标且尚未生成检查题的词从课程生词表中清掉；已经关联了检查题或以前记住的词只会移出当前题目的生词行，课程生词表里的词条、检查题关联和淡色高亮都会保留；在「生词表」对话框里手动移除或清空生词仍按原样删除。
  - 未验证：真实远端大模型的补词联调与打包版 StudyHub 宿主内的端到端运行（全部前后端与浏览器流程均已通过模拟模型验证）。
- **总纲「出处」一次性定位的生命周期与跨题组显示修复（#1224、#1226）。** 从题目页点「出处」跳进总纲时，现在会先清除上次留下的题组筛选以显示全部题组，找不到对应章节时会给出提示；如果总纲加载出错、切换课程、超过 15 秒未使用或在加载完成前离开，一次性定位会自动清理，不再在之后从学习库打开总纲时误展开。
  未验证：DSH 宿主 React 18 侧栏嵌入环境下的实机表现、真实模型调用，以及本次所跑智能测试、单测和浏览器测试之外的其余全量用例。
- **点「补齐」成功后，这次补过的词会自动从题目下方的生词行清掉，避免重复补齐。** 补词完成后，只有这次提交的词会离开当前题目的生词行（仍保留在课程「生词表」和题面的淡色高亮里，不会误删）；补词过程中新标的词会继续留在生词行并更新剩余词数，补词失败时生词行保持不变以便直接重新提交。
  - 未验证：真实远端大模型的补词联调与打包版 StudyHub 宿主内的端到端运行（已通过模拟模型与浏览器测试完成端到端验证）。
- **题目页「先读这一章」提示改为仅在本次刚补齐到底时出现，不再每轮重复提醒（#1216）。** 在练习中对某道题点「补齐」刚完成并仍引出更底层前置词，或在同一道题上第二次点「补齐」时，生词行下方才会出现「这一块的基础还没搭起来…」提示；之前已经补过词并留下记录的题目，之后再进入新的一轮或同轮离开再回来时，不会再重复弹出，同时「设置 › 引导」中的触发与重现说明已同步更新。未验证：真实远端模型下的补词链路，以及 DSH 宿主窗口中的完整端到端运行（已通过单元测试与预览浏览器自动化测试验证）。
- **从跨课程题目的「出处」或「读全书这一节」回到题目时，会自动切回之前的当前课程（#1223）。** 在包含多门课程的一轮练习里，从属于另一门课的题目点「出处」去总纲或点「读全书这一节」去复习全书时，会临时把当前课程切到那门课；点「回到之前的第 N 题」返回原题时，现在会自动切回原来的当前课程。如果原课程已不存在或切回失败，仍会顺利回到题目并给出错误提示；如果你没有点返回题目而是直接从总纲或复习全书去了别的页面，当前课程会留在新打开的那门课。
  未验证：DSH 宿主 React 18 侧栏嵌入环境下的实机表现、真实模型调用，以及本次所跑智能测试、单测和浏览器测试之外的其余全量用例。
- **一次补词现在只在信箱里保留原题上的 1 封汇总提醒，不再附带多封前置关联信（#1218）。** 点一次「补齐这 N 个词」后，系统在后台串联的各级生词检查题不再各自向信箱发「前置题」提醒，也不会和汇总提醒重复合并成 2 次；信箱里只留下原题上那 1 条「补了 N 个词，检查题已排到这道题前面」，而「出成前置题」、普通解答与直接关联前置题仍按原样发信。
  - 未验证：真实远端大模型下的补词效果与打包版 DSH 宿主实机运行（已在模拟模型和双运行时模式下通过自动化测试验证）。
- **从题目跳到复习全书或总纲后，页面现在只保留一个返回控件，且用同一句话（#1225）。** 从练习题目点「读全书这一节」去复习全书，或点「出处」去总纲时，顶部不再多出一条「回到之前的第 N 题」返回条，只保留页头里这一处返回按钮；复习全书页头也统一显示「回到之前的第 N 题」（英文为 “Return to previous question (N)”），不再单独写「回到这道题」。不是从题目来或带其他来路打开这两页时，原来的返回方式和返回条照旧。
  未验证：DSH 宿主 React 18 侧栏嵌入环境下的实机表现、真实模型调用，以及本次所跑智能测试、单测和浏览器测试之外的其余全量用例。
- **题目下方「更多」菜单新增「生词表…」，当前题目没有标词时也能随时打开课程生词表。** 练习非考试模式下，只要题组属于某门课程，打开题目下方的「更多」即可点击「生词表…」查看该课程按「不认识 / 学过 / 会了」分组的生词并移除或清空（生词行内的「生词表」链接继续保留）；「找功能」的「生词表」路径与定位锚点也已同步指向「更多」菜单。
  - 未验证：打包版 DSH 宿主窗口内的实测（界面渲染、找功能定位与浏览器端到端流程均已通过模拟模型与自动化测试验证）。
- **课程生词表满 500 个词时，点词补齐依然正常完成并保存检查题与前置关系（#1217）。** 生词表达到上限后继续补新词，系统不再触发多余重试或丢弃整次结果：台阶检查题、前置关系和本条「补词」问答都会照常保存，只在信箱汇总提醒末尾注明「生词表已满，这几个词没有记进生词表」，原有 500 条生词保持不变。
  - 未验证：真实远端大模型下的补词效果与打包版 DSH 宿主实机运行（已在模拟模型和双运行时模式下通过自动化测试验证）。
- **为题目页页头「出处」和「读全书这一节」补齐使用频率登记与「找功能」入口。** 在「设置 › 使用频率记录」开启后，点击题目页头的「出处 · 资料 › 章」、答错反馈下方的「读全书这一节」和每条问答下面的「读全书这一节」都会记入个人使用报告；在「找功能」（Ctrl K 或 /）里也能搜「出处」「出自哪一章」「在总纲里的位置」「对应的全书」「读讲解」找到这两项并定位过去。
  - 未验证：打包版 DSH 宿主窗口内的实测（界面渲染、使用登记、找功能条目与定位、类型检查、构建及自动化测试均已通过）。
- **精简安装包运行时依赖并加固本地文件读写边界。** 已随界面预打包的组件不再作为主包的运行时依赖重复安装，减少了多余的传递依赖与已弃用依赖告警；本地学习库、生成任务记录和本地 PDF 转换在读写或清理文件前会严格校验路径边界，Windows 下修复本地 PDF 设置目录权限后也会复核恢复结果。
  未验证：发版到 npm 后的 Socket.dev 重新扫描结果、脱离本地发版归档校验的 DSH 真实宿主安装流程，以及本次所跑智能测试与专项单测之外的其余全量用例。
- **课程生词表里已有可用检查题的词再点补齐时，直接复用原有检查题而不重复调用模型（#1215）。** 本次标出的词如果都已经补过且检查题仍在题库里，系统不会再发模型请求（未配置模型也能完成），而是直接把原有检查题关联为当前题的前置题并写入一条补词记录和信箱提醒；如果只有部分词已有检查题，模型只补其余缺失词并可直接引用已有前置，已被删除、归档或斩掉检查题的词会照常重新生成并更新生词表关联。
  - 未验证：真实远端大模型下的补词效果与打包版 DSH 宿主实机运行（已在未配置模型与模拟模型下通过双运行时自动化测试验证）。
- **在题目上留下追问、英文翻译、生词表或重点标记，不再打断「逐步理解」，也不会在编辑题组发布时清零复习进度或丢掉记录。** 讲解进行中（包括模型正在生成讲解时）新增这些记录后仍可继续下一步，且发给讲解模型的题目内容不再夹带这些缓存；发布题组编辑时，未改动的题目会保留复习进度与全部记录，改动了内容的题目会重置进度、丢弃过期的英文和候选生词缓存，并把原有追问标为基于旧版继续保留。未验证：仅在服务端单元测试和自动化校验中验证，未在浏览器界面或真实模型下端到端点击验证。
- **已在课程生词表里的词不再作为虚线候选词重复出现。** 开启「答错后列出生词」时，无论生词表中的词处于「不认识」「学过」还是「会了」状态（包括刚点「补齐」完成、离开生词行的词），都不会再以虚线候选词的形式回到生词行或叠加虚线高亮，只在题面上保留淡色高亮，避免重复补词。
  - 未验证：真实远端大模型在不同学科题目上的候选词联调，以及打包版 StudyHub 宿主内的端到端运行（已通过纯函数单测与模拟模型浏览器测试完成验证）。
- **开启「答错后列出生词」时，闪卡自评低分不再立刻跳走，而是停在当前题展示候选词。** 即使默认的「评分后自动下一题」处于开启状态，闪卡自评 0–2 分也会留在当前卡以便自动提取并勾选候选生词；自评 3–5 分或关闭「答错后列出生词」时仍按原习惯自动进入下一题。
  - 未验证：真实远端大模型下闪卡低分候选词提取质量与打包版 StudyHub 宿主内运行效果（已通过单测与模拟模型浏览器测试完成验证）。

## 4.13.0 — 2026-11-18

- **资料「AI 智能分类」与「整理课程归属」现已作为后台任务运行，支持 DSH 后台助手与跨页保留待确认建议。** 在「资料」或「01 / 选择资料」点「AI 智能分类」，或在「整理课程归属」里点「请 AI 建议」（不再限制 100 份资料上限），都会进入「任务」页后台分批执行，切换页面不会中断任务；可在「任务」查看主题目录归纳与各批进度、实时输出、用量、停止控制以及打开 DSH 后台助手会话，生成的分类建议与课程归属建议会一直保留到你确认应用或放弃为止。未验证：在桌面端连接真实远程大模型接口处理数千份资料时的实际耗时与流式输出表现。
- **创建题组：「全部课程」里字数不再挤短课程名，「选择页面」不再压到「已索引」。** 在「全部课程」里，课程名是每行最需要的信息，所以只有同一类资料的每一行都还能完整显示课程名时，这类资料才显示字数：420 像素宽时，文本笔记现在显示格式和完整课程名，和旁边的 Markdown、PDF 行一致，不再像 4.12.0 那样写成「Text · 267 chars」而把课程名截短（两样都放得下时字数马上回来；最窄的窗口里，课程名排在「Markdown」这类长格式名或 PDF 页数后面时仍会被截短）。宽行里「选择页面」的悬停底色和焦点框不再伸进下面的「已索引」标签；被数字分开的课程名，读屏仍按原样完整读出，标记也不再违规。未验证：DSH 宿主窗口里的效果（已在预览里 320–1440 像素、中英文、浅色和深色下检查）。
- **创建题组的类型 / 内容分类筛选不再挡在主流程上，导览也不再盖住用量估算。** 一门课的资料多于 6 份时，「类型」「内容分类」和「AI 智能分类」收进「筛选资料…」旁边的一个筛选按钮里，默认收起，首屏能看到的资料行和加筛选之前一样多；展开后标签和下拉框在各种宽度下都对齐，收起时正在用的筛选写在下一行，点「清除筛选」恢复全部。窄窗口里，导览的「开始前先看一眼用量」一步会先把带估算的那一栏滚到卡片上方。「AI 智能分类」现在作为后台任务进「任务」（见第一条），但开始前还没有用量估算（#1184 未关）。未验证：DSH 宿主和触屏；「资料」页的筛选行保持原样。

## 4.12.0 — 2026-11-18

- **创建题组：一类资料不再连累另一类丢掉大小，约 532 像素处的闪动没有了。** 同一类资料要么都完整显示大小，要么都不显示，而且一类资料不再连累另一类（4.11.4 里一条 Markdown 笔记放不下字数，十一条文本笔记就都不显示字数）；窄窗口里字数可能写作「267字」。约 532 像素处「选择页面」移到标题旁时，PDF 行的字数不再消失又出现（少数宽度下一行仍会用字数换课程名）；较长的课程名不再从数字中间截断（不再出现「…（202…」），哪怕只被遮住最后一点，悬停也能看到全名。未验证：DSH 宿主窗口里的效果（已在预览里 320–1440 像素、中英文、浅色和深色下检查）。
- **「学习统计」页的「每日平均分」趋势图新增「近 7 天」时间范围选项。** 卡片右上角现可切换「近 7 天」「近 30 天」（默认）与「近 90 天」；选「近 7 天」时连续展示最近 7 个自然日的客观判分与自评趋势（只画有作答的日子，没作答的日子不连线），宽屏逐日显示日期刻度、窄屏按两日等距显示，近期无作答时提示尝试更长时间范围（#1170）。未验证：DSH 桌面宿主窗口内的实机渲染效果。
- **修复「已订正」里展开回看错题时显示成后来答对那次作答的问题。** 在「错题与待巩固 › 已订正」中展开一道已订正的题，现在会显示当时答错那次的题目快照、你的答案与解析，而不会错看成后来答对那轮的记录。未验证：在桌面端界面内点开「已订正」列表项的实际效果。
- **修复前置隐式抵扣与未验证自报静默消除错题的问题。** 统一调整 `wrongBook`、`wrongDetail` 与 `openLeeches` 过滤逻辑：后续仅当学习者独立完成真实作答并答对时，原错题才会转入「已订正」历史；前置题目连带抵扣（`implicit: true`）与 `#778` 未验证自报（「写完了（自报）」）不再把未真正通过的错题移出「待巩固」或消除轮末顽固题统计。未验证：完整 Electron 宿主客户端实跑。
- **学习统计与知识骨架支持零开关一键靶向开练与返回闭环。** 打通 `ForecastPanel` 今日复习直达按钮并修复单日超过 200 题时触发 `checkScope` 越界报错的问题；接通统计页「案例分析能力」`练案例题`、`需要补强` 仅练薄弱题与多主题合并开练，以及「掌握度」低分维度针对练；同步修复知识骨架按问题筛选后「只练这些题」仍练全部、空骨架按钮未禁用，并激活从统计页与骨架页开练后的原路返回轨迹。未验证：完整 Electron 宿主客户端实跑。
- **「资料」页支持零开关待巩固透镜、整份资料直接开练与 200 题安全上限调度。** 新增「待巩固优先」排序与「只看待巩固（N）」范围筛选（计数锚定当前课程范围，检索打字不抖动布局）；行状态栏独立呈现不重叠统计的薄弱/到期数量；各资料（含未分章讲义、笔记与录音转写）的「更多」菜单新增「练待巩固的题」与「练整份资料」，并将章节与整份资料开练统一去重、按紧迫度排序后安全截断在 200 题以内。未验证：完整 Electron 宿主客户端实跑。
- **错题页「为你推荐」展开后的长题干不再溢出面板右边框。** 展开「为你推荐」查看相似题时，长题干会在推荐理由与「练」按钮前正常省略截断，整行内容在桌面端和窄屏下都会稳妥收在卡片边框内。未验证：macOS Safari 及独立打包 Electron 窗口内的真实视觉渲染。
- **「复习全书」支持可选开启薄弱节目录筛选、页内合书自测与易混概念遮名自测。** 在「设置 › 练习」开启对应开关（默认全部关闭）后，书页左侧目录可按待巩固与到期题筛选「薄弱节」，每节下方可直接展开「合书自测」作答并轻掩正文讲解，速查页「易混概念」也支持一键遮住概念名做辨析自测，均不消耗模型。未验证：DSH 实机界面中的人工点击与窄屏截图走查。
- **在「找功能」中新增默认关闭的学习场景向导。** 在「设置 › 练习」开启「找功能里显示学习场景向导」后，不输入搜索词打开「找功能」（`Ctrl K` 或 `/`）时，会在索引上方显示四种常见学习处境（导入新资料开练、边读讲义边提问自测、刷完集中清错、考前突击与限时模考），并按当前资料、题目与待巩固错题自动展开最贴近的一组，按编号步骤点「带我去」前往对应位置，不调用模型；保持关闭则「找功能」与原来完全一致。未验证：开启此项后在真实桌面与窄屏浏览器中的展开收起与跳转交互。
- **在笔试模拟考报告中新增默认关闭的「答错与未答分流 + 逐题原出处」可选项。** 在「设置 › 练习」开启「笔试报告拆分答错与未答并附原出处」后，包含未答题的笔试报告会在成绩卡片里单列已作答部分的正确率，在建议下一步旁分开提供「只练答错」与「补做未答」按钮，并在逐题列表里附上「打开出处」与「去练这道题」，全程不消耗模型；保持关闭则页面与原来完全一致。未验证：真实浏览器在不同宽度下的多屏排版表现。
- **交互伴学支持当页随堂自测与伴学栏直达练配套题（默认关闭）。** 在「设置 › 练习」打开「交互伴学开启当页随堂自测」后，伴学页顶部与解惑抽屉会自动按当前页匹配配套题目，可直接在侧栏完成一轮作答而不打断伴学画面，课程页面顶部伴学栏也会显示配套题直达入口，整个过程不消耗模型。未验证：在桌面客户端与窄窗口中的完整交互及键盘焦点切换表现。
- **资料阅读器支持未选段时显示本文疑问收件匣（默认关闭）。** 在「设置 › 练习」打开「阅读器未选段时显示本文疑问收件匣」后，刚打开资料、还没划选正文时，右侧学习栏会集中列出本次问过的回答与已存批注，支持先遮住答案自己回想、点回原段落继续追问，以及一键存成闪卡，整个过程不消耗模型。未验证：完整客户端窗口中的滚动跳回与连续划选保存交互。
- **「错题与待巩固」支持可选开启零模型消耗的「靶向清零处方」。** 在「设置 › 练习」开启「错题页显示靶向清零处方」（默认关闭）后，列表上方会按同页原文或伴学位置、顽固题和单次失误理出可直接回看原文或开练的处方行。未验证：DSH 实机界面中的人工点击与 320px/360px 窄屏走查。
- **在每日练习结果页的错题回看中新增默认关闭的「先遮答案 + 错因快标」可选项。** 在「设置 › 练习」开启「练习结果页错题先遮答案并可标错因」后，每轮练习结果页展开答错的题目时，会先保留题干（并将填空空白遮蔽、隐藏选项对错标记）提示先回忆再点「揭晓答案与解析」；揭晓后可直接点选错因（概念混淆、漏看条件、推导卡住、粗心手滑），支持按单个错因一键重练并将错因带入复制的复盘摘录，不修改复习间隔、不调用模型；保持关闭时页面与原来完全一致。未验证：真实浏览器交互与不同屏幕宽度下的视觉排布。
- **在「学习笔记」中新增默认关闭的「关联题整套开练」可选项。** 在「设置 › 练习」开启「学习笔记显示关联题整套开练」后，笔记列表上方会出现「只看含关联题」筛选按钮，打开任一带有可练原题的笔记或每日学习总结阅读时，阅读器正上方及底部关联题目区会提供「练这 N 道关联题」按钮，自动剔除已移除或已归档题目并在练完后回到当前笔记，全程不调用模型；保持关闭时页面与原来完全一致。未验证：真实浏览器在不同视口宽度下的操作与跳转。
- **课程「总纲」支持缺口筛选与无题章节快捷出题（可在「设置 › 练习」按需开启）。** 默认关闭，保持原有界面不变；开启「**总纲缺口筛选与无题直出**」后，「总纲」筛选栏会提供「全部 / 薄弱与到期 / 尚无题目」三种零消耗筛选视图与一键「专练薄弱与到期」入口，并在尚未出题的章节或知识点行尾展示「去出题」入口，点击即可带入当前课程与小节标题跳转创建题组。未验证：完整 Electron 宿主客户端实操点击。
- **在出题选资料与「资料」页支持按类型筛选和 AI 内容分类。**「出一组新题 › 01 / 选择资料」（含案例分析题）与「资料」页新增「类型」与「内容分类」选择器，可零耗费按知识文档、课件讲义、导入题库、教材书目、笔记总结、真题考纲、录音逐字稿或文件格式筛选并一键选择当前范围；同时支持「AI 智能分类」，对 300 份以上的大课程分批整理主题分类建议，支持重命名分组与勾选确认后一次应用。未验证：不同第三方模型服务商及多语种扫描件在真实课程库下的分类命名质量。

## 4.11.4 — 2026-11-18

- **英文首页的重点知识点一行读起来像一句话。** 原来写成「Focus topics 1: No questions 1」，现在是「1 focus topic: 1 without a question」「5 focus topics: 1 mastered · 2 not yet · 1 without a question」，单数也对了。窄屏上这一行只在各段之间换行（「5 focus topics:」「1 mastered ·」「1 without a question」），不会把数字和它的词拆开。中文的字没有改。未验证：它下面课程设置里的列表，那里有自己的写法。
- **窄屏英文界面里，「先深度定制这本书？」的推荐按钮换行后，图标仍贴着文字。** 按钮换成两行时，图标现在和第一行平齐（图标中线对着第一行中线），不再和文字隔得很远；已在 320、375、420 px 的浅色和深色下看过。未验证：DSH 窗口里把字号调得很大的情形。
- **「为没覆盖的部分补题」在各处长得一样。** 资料行和阅读器里的这个按钮不再在文字前带星花；和草稿页、任务卡、任务控制台里的同一个按钮一样，没有图标也没有箭头，因为它在当前页直接开始一轮。未验证：DSH 宿主窗口里的效果（已在预览里的资料行、阅读器、草稿页和任务控制台上看过）。
- **创建题组：资料行的提示要么整条显示、要么不显示，窄屏资料行保留格式，大小不再被切。** 窄窗口里，「文字偏少，核对正文」这类提示不再在行尾被切成半个字：放得下就整条显示，放不下就让位。「全部课程」里各行在课程名旁保留格式（如「PDF · 3 页 · 操作系统」），不再只剩课程名，除非窗口窄到放了格式课程名就看不清；PDF 用页数说明大小，于是短笔记也能保留字数。大小不再被切成「Markdown · 560 …」：同一类资料要么都完整显示大小，要么都不显示。未验证：DSH 宿主窗口里的效果（已在预览里 320–1440 像素、中英文、浅色和深色下检查）。

## 4.11.3 — 2026-11-18

- **创建题组：资料列表不再晃动，每一行都说清是什么。** 主按钮第一屏就能点到；「更多选项」收起时，改过的难度、语言、公式写法完整列出；320 像素宽时整张表单不超出窗口，预计用量不会把数字切开；索引说明卡按 Esc 能关，两张卡不会叠在一起。资料列表里，每一行从第一眼起就不再变化，索引结果晚到、失败，或者滚动长列表时也一样：格式和大小不会在「·」后或数字中间被截断；课程名要么整段显示，要么截短成「…」并可悬停看全名；「全部课程」里每一行都写出所属课程（窄屏时只写课程，格式和大小读屏仍会读出）。提示放在课程名后面；读屏总能听到每一门课程。已知问题：375–420 像素宽时，一行的第一条提示可能被切成半个词（#1132）。未验证：DSH 宿主窗口里的效果（已在预览里 320–1440 像素检查），以及 Chrome 无障碍树以外的读屏软件。
- **按钮看一眼就知道去哪，英文计数单复数正确。** 会去别的页面的按钮末尾带 →，就在本页起作用的不带，返回的以 ← 开头；同一个动作在各处长得一样（比如「从这份资料出题」「创建题组」「总纲」「练这一章」）。交给 DSH 主会话的按钮都以外链标记开头（知识点行上的小按钮保留对话气泡），面包屑的分隔改成 ›，「检查理解」不再带箭头。英文界面资料页头和资料选择的单数正确（「1 source … (1 group)」「1 / 1 source selected」），中文资料页头不再多一个空格。未验证：DSH 宿主窗口里的效果，以及示例数据到不了的地方（交互伴学页工具栏、分章节资料、大书的任务卡）。

## 4.11.2 — 2026-11-17

- **在 DSH 里切换页面重新变快，包括资料很多时的「资料」页和「回到题目」。** 4.11.1 新增的可选「控件与字阶」样式，即使没有开启，也会让浏览器在页面每加一个元素时重新检查整个 StudyHub 区域，所以在 DSH 里每次切换页面都多做了一遍样式计算；现在改为直接读取 StudyHub 外框上的设置。「资料」页的每一行也改为在画出之后统一检查课程名是否被截断，不再在出现前把每一行画两三遍。未验证：几千份资料的资料库在低配电脑上的表现。
- **「创建题组」和「资料」页更稳、更好用。** 「创建题组」的主按钮在第一屏就能点到，Tab 按阅读顺序走，资料列表从第一帧起就完整画出，每行的索引标记固定在说明行末尾，「更多选项」收起时也会显示改过的难度或语言。「资料」页宽行不再留出空的操作条，「更多」菜单不丢键盘焦点，停靠的页头保持一行，英文窄行更矮。未验证：读屏软件。

## 4.11.1 — 2026-11-17

- **「设置 › 界面 › 更多外观选项」新增可选的「控件与字阶（标准 / 精致紧凑）」配置，并修复控件挤压与同步项目落地页配色。** 默认「标准」完整保留应用原有视觉设计不变；切换为「精致紧凑」后，可将按钮收紧并按图标侧光学平衡，让次级标签与顶栏文字降至更清晰的小字阶、拉开浅色灰阶与禁用态区分并收紧页面留白。此外默认修复了弹窗关闭按钮被挤压、窄屏文字链接被拉高、顶栏信箱图标不成正方以及伴学面板间距不随界面密度缩放的问题，并把项目介绍页统一为深浅双色暖墨与朱批风格。未验证：macOS Safari 实体屏幕显示及打包后 Electron 独立桌面窗口内的真实渲染效果。
- **文字旁的图标统一大小，「去做下一步」的按钮在末尾带箭头。** 文字旁的小图标现在一样大，练习控制行应用改动后不再变高，判断题的圆圈里写序号、勾和叉只用来表示判对判错，续做行的「5 / 7」在窄屏不再折行，行尾箭头和文字的间距也一致了。未验证：实体触屏平板和 macOS Safari。
- **「资料」页的页头按钮、筛选框和索引标记不再乱动。** 每份资料的索引标记只放在状态行末尾一个位置，英文标记不再被挤成窄条，窄屏和侧栏停靠时资料行明显变矮；页头按钮放得下就全显示，放不下就收进「更多」，「添加资料」总在最右边；在筛选框里打字时，页头、筛选框和分组栏都不再移动，行内和页头的「更多」也是同一个样子。未验证：实体触屏平板和第三方读屏软件。

## 4.11.0 — 2026-11-17

- **带学答题核对、结束会话与中英文切换一致性。** 在带学页面作答选择题后会正确标出正确选项并展示选项说明，翻开记忆卡或简答题后会显示参考答案与解析，点击「结束」会先正式结束当前带学再返回学习库；切换中英文界面或重新打开面板时，默认出题语言与进行中的复习轮次标题也会即时同步为当前语言。未验证：连接真实模型服务商时桌面宿主内的多轮主会话带学对话。
- **交互伴学现已支持准确的调用与用量预估、按整份资料勾选讲义、跨页保留小测与草稿记录，并可接入网页代理通道。** 在新建交互伴学课窗口中，多页讲义会合并为一份资料供一键勾选，尚未导入资料的新课程不再混入其他课程的材料，运行前也会清楚显示预计调用次数与字数开销范围。在伴学舞台内，前后翻页或打印讲义不再丢失边界小测作答与推演草稿，关闭窗口前会自动保存最新阅读进度，术语速查中的公式正常显示，窄屏下顶部目录菜单与右侧解惑栏不再越界遮挡，深色模式下的曲线配色与划词提问按钮对比更清晰，且生成伴学课与当页提问均可走已开启的网页代理。未验证：在真实浏览器扩展环境中连接在线网页端的端到端对话表现。
- **「找功能」（Ctrl+K）支持跨资料、题目、笔记与复习全书的全文检索，并统一首页主行动优先级。** 在「找功能」中输入关键词（包括单个汉字）时，新增「全文内容」结果分组，展示带高亮摘录的资料页、题库题目、学习笔记与复习全书章节，点击即可直达对应原文段落、单题练习、笔记或全书小节；学习库首页顶部的「下一步」卡片与今日卡片现统一优先恢复未做完的练习，当天任务完成后的额外题目也会明确标为「题可提前练」而非「题待学」。未验证：网络挂载慢速磁盘上超过五千页资料库时的实时检索延迟。
- **精简主对话常驻工具说明并改为按需查阅操作目录。** 大幅压缩每轮主对话固定携带的学习库工具说明与用法提示（常驻说明文字由六千三百余字减至约两千八百字，工具规格与用法提示总长由一万两千七百余字减至约九千字），并将一百七十余项完整操作目录移入按需读取的索引分区，在保留全部学习库功能与安全确认边界的前提下减少首轮与缓存失效时的输入开销，为长对话留出更多上下文空间。未验证：上下文窗口较小的第三方免费模型在长对话中的实际调用表现。
- **更新或同步资料时自动保留未改动段落的划线与批注，并支持汇总导出为笔记文件。** 替换更新后的资料文件或对只记路径的外部原文件点击「同步最新文件内容」时，未改动或位置前移后移段落上的划线、已保存的原文问答批注与题目引文会自动重新定位到新版文字（且保持只记路径、不额外复制占空间），真正被删改的段落则会保留原句与问答回答供核对或一键移除；阅读器内新增「批注与划线汇总」，按章节与页码集中展示全部划线、笔记与问答并支持点击跳回原文、复制或导出文稿，同时资料组件说明已明确为离线导入本地保存的网页文件。未验证：桌面端在未打开阅读器时对磁盘外部文件改动的系统级自动监听同步。
- **互动音效在静置唤醒时不再叠加爆发且切回关闭即刻停止试听，出题前的用量估算上限也已计入重试与多轮补题开销。** 浏览器音频尚未解锁时，提示音会先等待唤醒并丢弃过期声响，不会在下一次点击时一并响起；每段声音播完后会自动释放音频资源，在设置里将互动音效切为关闭时也会立刻停下正在播放的试听。开始出题或按覆盖强度多轮自动补齐前，预计用量的上限现已如实计入重写修复、思考输出与补做轮次的调用次数，不再只按一次顺畅通过的最少调用计算。未验证：在真实手机系统浏览器上的音频解锁与试听表现。
- **复习全书搜索直达段落、总纲展开状态记忆与吸顶筛选栏、按课程与日期归并学习笔记、宽屏双栏对照预览及窄屏排版打磨。** 点击复习全书的检索结果时，页面现自动展开被折叠的内容、平滑滚动定位并高亮命中的具体段落，不再停留在章节顶部；课程总纲会按课程持久记住展开与收起的章节，并新增滚动吸顶的章节与题目筛选栏；从练习与阅读中随手记笔记或保存追问问答时，同一天同一门课程现自动追加写入同一篇课程学习笔记，并将历史拆散的同日同课笔记草稿无损归并为单篇合集；学习笔记在宽屏下提供「编辑 / 预览 / 双栏对照」切换，可边写边看实时排版的正文与数学公式，并修复编辑框双层焦点框；同时修复三百九十像素窄屏下的网格挤压，统一标记对话框输入框样式与各处倒计时及计数器的等宽数字对齐。未验证：启用了自定义滚动锚定策略的第三方移动端内嵌浏览器中的平滑滚动动画表现。
- **自动每日与每周恢复点。** 跨天首次修改学习库前会自动留存前一日的分片清单快照（滚动保留最近 7 天和 4 个周恢复点，未改动的分片不重复占用空间，手动导出的备份永远不会自动删除），在清理分片时保护恢复点仍在引用的数据，并可在「设置 › 数据备份与恢复」中查看额外占用、经二次确认后先自动另存当前状态副本再恢复到指定日期。未验证：连续多个学期、数千兆字节规模真实学习库上的长期空间增长。
- **闪卡两步顺畅评分、一键撤销上一题评分，以及更清爽的答题解析界面。** 闪卡点击翻面会立即转向背面而无需等待保存，自评打分后直接进入下一题；按错分数时按撤销快捷键或点「已记分 · 撤销」即可回到上一题背面重新打分，并完整恢复原有的复习排期（在长期积累大量答题记录后同样稳妥保存）；作答后底部操作栏始终固定在视野内并保留唯一的「下一题」主按钮，排期细目、未选干扰项辨析与引导巩固方式统一收纳在「更多解析与巩固方式」中，全对结束时结果页也会自动隐去空白薄弱主题提示并折叠题目列表。未验证：实体平板与手机触屏软键盘下的手势表现。
- **在多个学习库之间反复切换或运行超长后台任务时，内存占用、磁盘写入与取消收尾保持有界且干净。** 关闭或切走不再使用的学习库后，只要没有其他会话或后台任务仍在使用，就会自动释放其内存缓存（两个会话同时打开同一学习库时互不影响，重新打开时也会从本地文件无感恢复）；超长出题或导入任务在超过三百条调用记录后会自动归并早期已完成记录，同时完整保留用量统计与中断恢复安全保护；取消任务或关闭工作区时会干净清理计时器与等待队列，不会出现延迟写入覆盖学习库。未验证：在自定义内存分配参数的桌面端超大工作负载下操作系统回收常驻物理内存的具体时机。
- **「资料」页支持按课程、文件夹、导入日期与平铺分组，记住折叠状态，并修复隐藏勾选误改与点击延迟。** 现在「资料」页默认按课程分组且各组默认展开（多课程资料只在主课程组显示一次，其余课程以角标标注），支持新建、重命名、删除或移出轻量文件夹并拖拽归档而不改动原文与引用，按学习库与分组方式持久化折叠状态；同时修复批量整理误改筛选范围外已勾选项的问题，点击资料标题立即打开阅读，按退出键或点击空白处自动收起行内更多菜单。未验证：实体触屏平板上的长按拖拽手势表现。
- **修复窄窗口案例题批改后工具栏与提示被挤出屏幕及长标签横向溢出。** 在窄窗口中作答案例分析题时，提交批改后题目工具栏与状态提示会保持在屏幕底部视野内，不再被较长的批改结果推离可视区；输入字数变化时提交按钮不再中途换行跳动，英文长字数提示标签也能在卡片内正常换行而不横向溢出。未验证：实体触屏设备及第三方读屏器下的表现。

## 4.10.1 — 2026-11-16

- **修复后的学习库文件无需重启就能重新显示。** 当学习库里损坏或缺失的记录文件在本地恢复后，下一次自动刷新就会立刻把对应资料重新带回「资料」列表并收起损坏提示，不再停留在修复前的部分列表。未验证：网络挂载共享盘上的实时恢复。
- **修复闪卡自动跳题双进度条及切题/翻页时的重复提示与状态残留。** 翻转卡评分通过后只保留卡片底部的一条倒计时进度线，去掉工具栏下方重复的第二条进度条；切入下一张未翻面闪卡时直接正面朝上不再出现反向翻转残影，并清理案例题批改、阅读器内做题、带学工作台及交互伴学课翻页时的重复状态提示与跨页引用残留。未验证：平板纯触控环境下的悬停暂停手势。

## 4.10.0 — 2026-11-16

- **补齐英文界面在信箱通知、分步讲授、总纲与考点清单、对话技能及海外下载源上的全链路体验。** 切换到英文界面后，收件箱各类通知、草稿发布逐卡复审进度、字幕与课堂实录状态提示、后台任务标题、分步引导讲授（中英文缓存互不串用）、阅读器内的课程总纲与考点清单正文、默认题组命名及口头模拟未分类标签均完整显示为自然英文；混排说明文档拆分为纯英文文档与配套中文文档，内置七项对话技能支持双语协作，且在英文环境下安装文档转换或本地语音引擎时优先选用国际官方下载源。未验证：在海外真实桌面网络环境下从头下载数 GB 本地语音与转换模型的实机速率。
- **在「课程总纲」与「资料」页新增跨学科「交互伴学」，支持生成与挂载零外网依赖的互动伴学讲义。** 可直接为数学、哲学、机械与控制工程、物理、经济学、计算机等学科生成 16–20 页单文件离线网页讲义，也可在未配置独立模型密钥时交给主会话直接编排并挂入课程，或原位挂载本地伴学目录。
  - 讲义在本地离线渲染数学与逻辑公式，支持一维多曲线与二维相平面方向场参数沙盒（带一键工况预设、复位与渐近线分段绘制）、带逐步因果追踪的闭环框图、先预测后揭晓的对比矩阵、无行号干扰的挑错题，以及可保存草稿与勾选步骤的实操演练。
  - 生成或挂载伴学课后，会自动投影可读讲义至「资料」页，并在不消耗额外模型额度的情况下同步闪卡、选择题与实操评分题，文件内容更新后一键重同步仍保留原有复习排期；看课窗口右侧提供术语速查与答疑抽屉（可将纠偏卡收入「伴学拾遗」），顶栏支持窄侧栏放大展开、单文件网页导出、`g` 键目录快跳及多页展开打印讲义。
  - 练习揭晓后、「错题与待巩固」、题组管理、「本轮题目」、「资料」阅读器以及「任务」完成卡片均可一键跳回对应伴学页码，在线体验站同步内置三门双语互动伴学课。未验证：在打包后的 DSH 桌面端窗口内连接真实模型密钥实测完整生成耗费，以及在实体打印机上的纸张分页效果。

发布前没有检查的：`main` 没有在体验通道经过一整天的真实使用，打包后也没有在真实的 DSH 桌面窗口里连上真实模型从头走查（本地未运行 `npm run qa:dsh` 及全量慢速音视频 / 子进程测试矩阵）。本版改动已通过 `lib-graph`、`lint`、`typecheck`、`build`、`build:demo`、`site:build`、`site:qa`（360–1680 px 深浅色与中英文共 30 个无头 Chromium 官网与架构探索页场景）、`test:fast`（逾 10,500 项单元、服务端、组件渲染与架构护栏断言）、全部交互伴学母版与静态体验站的无头 Chromium 端到端交互测试，以及全部 11 项发布产物的 `release:check` 校验。本次未同步更新 npm 的 `latest` 标签，请以 GitHub 发布页上的安装包为准。

## 4.9.2 — 2026-11-15

- **在「设置 › 界面」新增可选的互动音效（默认无音效）。** 新用户与已有浏览器默认保持静音；需要轻触反馈时可选「轻柔」（翻面、判分、等级晋升和完成一轮）或「标准」（另加多选点选与标重点轻触声），也可先点旁边的「试听」。音效直接在本地用纸面、木击与毡槌瞬态合成（不额外附带音频文件），并在语音作答或课堂实录期间自动静音；专注计时器的到点提示音也改用同一套轻响。未验证：在真实 DSH 桌面端窗口外放试听，以及搭配真实麦克风硬件时的实机表现。
- **缩短从 DSH 切换后再回到 StudyHub 的打开耗时。** 同一会话再次进入 StudyHub 时，会直接用上一次保存好的学习库快照、看板、今日安排、设置状态与当前页面完成首帧显示，并在后台只向服务端核对指纹变化；「课堂实录」面板延后到首次点开该页时才挂载，宿主侧不再因重挂载反复刷新上下文对象，服务端也对同一修订版本的静态快照投影做了按版本复用。未验证：在真实 DSH 桌面端窗口反复切换面板时的实际体感耗时。

## 4.9.1 — 2026-11-15

- **网页代理测试与运行失败时会明确提示配置未启动。** 扩展或网页端尚未连上而返回错误文本、或未收到预期测试口令时，不再误显示「测试通过」并透出英文报错，「保存等待时长」按钮也改到输入框同一行对齐。未验证：在真实桌面端连接网页扩展的实测（仅通过单元测试与无头浏览器界面布局实测验证）。
- **题库编排、发布、导入与合并/拆分不再依赖生成组件（#991）。** 题库组件默认同时启用编排能力，即使关闭生成插件，手工保存草稿、`draft.publish` / `draft.publish.quick`、`draft.publish.plan`、`draft.similar`、JSON 导入（`deck.import`）、合组与拆组（`deck.merge` / `deck.split`）以及「草稿与发布」页面仍可正常使用；仅保留「题库 + 学习」两项核心组件时也能完成导入与发布。未验证：在运行中的 DSH 宿主界面内手动开关插件并走查全部页面（已通过 Cordis 插件组合与独立运行自动化测试）。
- **大量到期积压时优先巩固仍记得的题目（#881）**
  当首页生成不限范围的每日练习且到期题多于单轮上限时，系统仍把「重点」题排在最前，紧接着安排缺少 `last_review`、回忆度记为 `0` 的题以避免长期饿死，随后按 FSRS-6 预测回忆度从高到低挑选（相同则按更早到期顺序），先把还记得住的题巩固下来，且对每张到期卡仅计算一次回忆度；当 `dueTotal >= roundSize * 3` 时，首页还会提示按当前每轮题量大致需要的追赶天数。
  未验证：真实学习者在跨周大规模积压下的长期记忆留存率（已通过排期单测、3,000 题预算测试与首页计划文案中英文测试）。
- **顽固题展示「用自己的话讲一遍」最近反馈提示（#1027）**
  在错题本展开顽固题时，如果该题已有 `retell`（用自己的话讲一遍）记录，现在会在救助动作上方展示一条诚实提示：区分“仍有遗漏/讲错的地方”或“已能用自己的话讲清、问题更可能出在题干表述本身”，并明确标注为「AI 反馈，不计入评分」。
  未验证：除在 1280px 与 420px 无头 Chromium 中验证展开后的可见性与无溢出外，未在该视图内连续触发后续所有救助按钮交互。
- **章节子课程现自动继承上级课程的考试日期（#923）。** 未单独设置考试日期的章节子课程，在复习全书冲刺（`book.crunch` 单课与 `all: true`）、考试日掌握度风险分档及全周期备考计划（`course.plan`）中会自动继承最近上级课程的考试日期；修改上级课程考试日期时，子课程计划缓存也会同步刷新。未验证：在真实 DSH 桌面窗口内手点首页与复习全书页面（已通过服务端与缓存单元测试）。

发布前没有检查的：没有在真实的 DSH 桌面端窗口或网页宿主里用真实模型完成端到端走查（本地未运行 `npm run qa:dsh`），也没有跑完 `npm test` 的全量慢速浏览器 / FFmpeg / CLI 矩阵；本次只运行了 `lib-graph`、`lint`、`typecheck`、`build`、`site:build`、`npm run test:fast` 以及针对性回归测试（含 `layout-late-wrongbook.test.mjs` 在无头 Chromium 1280 px 与 420 px 视口下的检查、`integration.test.mjs`、`slow-tests-list.test.mjs`、`site-explorer.test.mjs`、`docs-links.test.mjs`、`usage-docs.test.mjs` 与 `retrieval-extension-build.test.mjs`），且均使用本地测试夹具与内置模拟模型，未实测真实模型、真实密钥与语音转写、Safari、触屏设备或读屏软件。

## 4.9.0 — 2026-11-15

- **代码块、公式、表格、放大看图与英文对照更好用了。** 代码块会标出语言并提供复制按钮，独立公式在悬停或聚焦时出现 TeX 复制按钮，较宽的表格在左右仍可滑动的一侧显示边界阴影提示，放大看图支持缩放按钮、`+`/`-`/`0` 与 `Ctrl+滚轮` 缩放并在关闭后把焦点还给原图片按钮，点击「EN」徽标可以单独收起或展开当前译文，不会误触卡片翻面。未验证：真实桌面端窗口里的剪贴板写入与全部页面的实景排布（仅通过单元测试、样式守卫与无头浏览器隔离场景验证）。
- **找功能实时搜索学习库、信箱快捷键与已读切换、草稿待核对跳转、本轮耗时预估与标签页任务进度。** 搜索、信箱整理、草稿审核和开练前确认都能直接就地完成，减少来回切页。
  - 按 `Ctrl K` / `⌘K` 打开「找功能」输入关键词时，可在「学习库内容」分组中直接搜到课程、未归档题组、资料和笔记，并用方向键和回车直达。
  - 顶栏信箱列表支持 `ArrowDown` / `ArrowUp` / `Home` / `End` 移动焦点，每封信新增安静的「标为未读 / 标为已读」切换按钮。
  - 草稿页顶栏提供「下一道待核对」按钮，按需展开对应分组并滚动聚焦到有质量问题或相似提醒的题目行。
  - 本轮设置表单实时预估作答分钟数，浏览器标签页标题会显示进行中的后台任务数，切出标签页期间全部完成时提示 `[已完成 ✓] `。
  - 未验证：真实 DSH 桌面端运行界面、全量浏览器自动化回归以及 `ui/english-catalogue.js` 中的英文新词条文件登记（非本分片修改范围）。
- **练完一轮后的本轮题目与「错题与待巩固」现在支持更顺手的筛选、对比、排序和重练。**
  - 「本轮题目」支持用方向键、`Home`、`End` 切换焦点并按 `O` 打开出处，答对但明显更耗时的题会标出「想了较久」并可单独筛选；结果图例支持点击联动筛选列表，顶部新增「全部展开 / 全部收起」、一键重练本轮错题以及「复制复盘摘录」；陪学本轮建议的自动倒计时在鼠标悬停时暂停并提示「（已暂停）」，按 `Esc` 可取消。
  - 「错题与待巩固」在同时有你的作答与正确答案时并排展示两栏，非零状态统计可直接点击筛选，搜索框按一次 `Esc` 清空内容、再按一次移出焦点，组内支持按「最近 / 错次 / 原序」排序及一键「展开各题解析 / 收起各题解析」，列表支持方向键定位与按 `L` 直接开练，展开详情底部可点「打开出处」查看原资料，搜索词会在题组信息和题干预览中高亮标出。
  - 未验证：在真实浏览器或桌面应用窗口里的完整交互、倒计时悬停与原资料跳转体验（已通过切片逻辑与组件单测、样式护栏、变更片段校验、代码规范及类型检查）。
- **阅读器、资料栏、原页预览与本节练习在长距离跳转、引用记录与键盘操作上更顺手了。** 在原文选中一段文字时可点「带出处复制」（附带词数和字符数），旁有题目时可直接「记入本题笔记」；加入待出题若与已有选段高度重合会直接定位并提示，不再重复添加。长距离跳转后会出现「回到…」返回胶囊（`Alt+ArrowLeft`），文内查找支持区分大小写（`Alt+C`），目录支持「只看未读」、「下一未读章」以及已读章仍含待巩固题时的提示，原始 PDF 页码框支持上下方向键翻页（配合 `Shift` 跨 10 页）与双击缩放切换，原页预览支持左右方向键翻页、按住 Ctrl/Cmd 滚轮缩放与双击放大，本节练习可筛选「只看未掌握」，资料栏新增「固定资料」、「大窗打开阅读器」、双击或按 `0` 重置宽度与双向焦点切换，重读栏新增「上一段」与 `Alt+Enter` 快捷完成。未验证：在桌面窗口或浏览器里手测真实鼠标滚轮缩放、PDF 页面绘制与系统剪贴板写入（已通过状态规则、界面交互单元及样式守卫测试）。
- **复习操作、自动跳转暂停与题内输入体验更顺手。** 多选题现在会提示已选数量并支持 `0` / `Backspace` 或一键清空；多空填空新增已填计数与 `Shift+Enter` 回上一空；简答与题内文本框支持 `Ctrl`/`Cmd+Enter` 提交及空框按 `Esc` 收起；复述区支持语音输入与漏点补写；自动跳下一步新增进度条并在悬停或划词时自动暂停；先跳过的题会在进度导航与待答网格中标出，待答网格新增方向键移动焦点与「只看未答」筛选；闪卡评分时区分正反面提示，评分维度可逐项勾选自检；笔记标记悬停显示已存位置，修题短语改为追加并带清空。未验证：跨切片集成接线（英文词条目录注册与复盘页传参）以及桌面安装包构建。
- **笔记与复习全书编辑器新增格式与保存快捷键，阅读页支持页内查找快捷键与出处预览。** 编辑时按 `Ctrl/Cmd+S` 可保存未写入的改动或提示已是最新；按 `Ctrl/Cmd+B`、`Ctrl/Cmd+I` 和 ``Ctrl/Cmd+` `` 可开关加粗、斜体与行内代码，把网址粘贴到选中文字上会生成链接。在复习全书阅读页按 `Ctrl/Cmd+F` 会打开目录搜索框并填入当前单行选中词，连按 `Escape` 会先清空再退出输入框（窄屏下收起目录），角标悬停与聚焦时会显示两行引用与出处预览。未验证：在桌面窗口与真实浏览器中的逐项手动按键与悬停实测。
- **主动回忆遮罩、快捷键直觉与焦环统进一步到位，让刷题、复习全书复述与口头模拟更专注流畅。** 打开「用自己的话讲一遍」在输入为空时按 `Escape` 可直接收起并准确还焦，撰稿期间上方的题目解析或知识点正文会柔和雾化（鼠标悬停、聚焦或拿到 AI 反馈后立即清晰），无需任何设置开关即可防止“照抄加粗词”；「逐步理解 / 计算题引导练习」与口头面试输入框均支持区分输入法状态的 `Ctrl/Cmd+Enter` 直接提交或进入下一题，引导步骤推进时自动平滑接续聚焦，口头模拟参考答案支持 Markdown 排版，全站其余文本输入框的双重焦环也已统一收拢。未验证：在桌面窗口及真实浏览器中对所有看板与密钥对话框逐一进行手操回归。
- **笔试快捷作答、未答题一键跳转、实操卡自检清单与案例批注体验优化。** 笔试作答页支持 `1`–`9` / `A`–`I` 选择选项与左右方向键切题；笔试和案例卷的漏题交卷确认框新增「跳到第 N 题补答」一键跳转；实操卡未提交点评前支持逐条勾选验收标准自检（按次持久化并显示已自检计数）及路径框按 `Enter` 提交检查；案例卷材料批注支持 `Enter` 保存、`Escape` 撤销草稿并将焦点交回对应高亮，同时统一焦点环与等宽数字排版（`U15`–`U18`）。未验证：桌面端安装包构建以及案例高亮交互在真实 Chromium 中的端到端视觉回归。
- **口头模拟主动回忆与防误触交卷、笔记 IME 与焦点环优化、报告排版打磨及 PDF 测试加速。** 口头模拟点击「提前结束」时若仍有未作答题会弹出确认框防误触，回答框支持 `Ctrl`/`Cmd+Shift+Enter` 触发「追问一次」，报告逐题卡片新增语义分段徽章、`只看需巩固` 筛选与「先对照反馈想一想 · 展开参考答案」主动回忆遮罩；学习笔记搜题框拦截输入法组字期 `Enter`、恢复 CodeMirror 编辑器焦点外环并优化搜索结果行对齐；案例与笔试报告补齐等宽数字、聚焦轮廓与窄屏换行（`U19`–`U22`）；`original-pages.test.mjs` 与 `original-attach.test.mjs` 复用磁盘模板夹具大幅提速，并基于 PR #1061 CI 耗时刷新分片权重。未验证：桌面端安装包打包以及本地全量非精选浏览器回归。
- **题库检索、草稿审阅与错题本键盘流提效、单层焦点环与等宽数字打磨（`U23`–`U26`）及音频测试提速。** 学习地图搜题框支持按 `Escape` 一键清空或失焦；草稿与发布页新增 `Ctrl`/`Cmd+S` 快捷保存，以及 `Alt+N` / `Alt+Shift+N` 在待核对题目间前后跳转；错题本已展开行内按 `Escape` 收起并回焦行首，按 `O` 直达题目出处资料；组件库徽标芯片、复选框、开关、单选卡片、看板卡片、课程快选及更新提示胶囊统一移除双环叠影，并为筛选器、每日总结与错题本分页补齐等宽数字与分段边界内缩（`U23`–`U26`）；`audio-batch-process.mjs` 退出前正确释放服务句柄（本地 `audio-batch.test.mjs` 由 `96.7s` 降至 `69.0s`），并基于 PR #1062 CI 工件校准 `test-weights.json`。未验证：桌面端安装包打包及 CI 外的全量浏览器矩阵。
- **带学工作台全键盘闭环、全站筛选 IME 防护、信箱快捷键与界面测试构建提速。** 为带学工作台补齐 `1`–`9` / `A`–`I` 选答、`Enter`/`Space` 提交/翻面/下一题与 `1`/`2` 自评键盘流（及检验项输入 IME 防误触）；为资料页与 `ScrollWindow` 筛选栏加上拼音组合态防护与区分弹窗内外的两段 `Escape` 清空/失焦；支持在信箱面板按 `R` 切换已读；统一行内填空/组合框/骨架图/带学选项单层焦环与实时计数等宽数字（`U27`–`U30`），并通过测试运行器共享源码摘要、预热预览包及 `loadUi` 进程内缓存消除大量重复文件系统探测与打包开销。
  - 未验证：全量桌面端人工交互走查。
- **学习正反馈与核心界面排版打磨（作答反馈、今日安排、本轮结果页与错题本）。**
  - 作答后当题目真正「脱离薄弱」或从熟悉中起「熟练度进阶」时，在复盘卡片顶层直接显示可验证的进阶徽章，不再埋进折叠面板，也避免了刷假数值。
  - 今日安排在所有排程完成且有已完任务时切换为「今日排程已全部完成」里程碑横幅，并折叠空栏占高，消除空白灰框与多余空提示。
  - 结果页在全对/全达标时于主卡展示诚实达标徽章（不新增按钮），在分项卡补充「达标率 {N}%」并给整组掌握度进度条加回卡片边框与全宽轨道。
  - 错题本待巩固清零且有历史订正记录时，展示绿色清零里程碑卡片与历史直达按钮；同步用 PR #1064 CI 实测数据校准测试分片权重表。
  - 未验证：桌面端 Electron 实机交互与线上 CI Windows 全矩阵尚未本地复跑（已通过组件 SSR 单测、Chromium 明暗双端盒模型检查、`lint`、`typecheck` 与 `build`）。
- **学习进度达成更清晰、窄屏排版更稳重。** 在待办看板、AI 带学、模拟考报告与学习地图中补充学习达成正向反馈并修复窄栏溢出：
  - 待办看板「今天的重点」在专注时长达到或超过今日计划后显示「已达标」提示并将进度条切为达标色，同时让英文计划与已专注分钟文案在窄栏自动换行。
  - AI 带学在测量完成后显示目标检验进度条并在全部独立通过时展示完成标识，作答或自评后紧邻卡片呈现判分反馈条，同时修复 390px 窄屏下的长标题挤压与溢出。
  - 模拟考报告在全对且有答题时展示「本次全部答对」徽章、分数超越上次时展示「较上次 +N%」、无薄弱项且全对时显示「全部主题均已达标」，并固定得分条数字列宽对齐右侧边框。
  - 学习地图为「100%」等百分比数字留足宽度并柔和突出已掌握节点，课程重点全部掌握后在行尾展示「全部已掌握」完成标识。
  - 未验证：未在运行中的 DSH 宿主内进行真人点击交互测试，也未调用真实模型执行带学出题流程；以上界面改动通过服务端渲染对照测试与无头 Chromium 深浅双主题及桌面/手机视口盒模型检查验证。
- **优化阅读题单、案例报告、口头模拟与练习点评的达标正反馈与窄屏排版，并提升测试计时准确性与覆盖执行套件运行速度。**
  - 阅读器本节题目现将状态圆点对齐两行题干的首行，并在混杂掌握度时于筛选标签旁展示已掌握进度；当本节或本章题目全部掌握时给出温和完成提示。
  - 案例批改与报告现按得分率区分强弱进度条并标记全部达标的案例答卷，同时修复窄屏下每题用时错位与能力趋势文字折行问题。
  - 口头模拟报告新增全员扎实达标标识与配色图例圆点，在无薄弱主题且全部过关时给出明确正反馈；练习点评卡也新增客观与自评双全达标标识。
  - 自动化测试通过共享初始题库夹具与受控并发显著缩短覆盖执行测试耗时，并修正代理式测试文件的计时归属统计。
  - 未验证：未在真实桌面或编辑器宿主窗口内手动点击交互，仅通过服务端渲染断言与无头浏览器盒模型测量验证。
- **补充学习总览、每日学习总结、动手任务与阅读回练的达标正反馈及对齐排版，并大幅缩短自定义方案应用测试耗时。**
  - 学习统计总览在有作答记录且无薄弱主题时显示“已清零”标记与清晰确认提示，并在所有已有统计维度达标时展示温和达标提示；对齐窄屏掌握度进度条与等宽统计数字。
  - 每日学习总结在当日已有作答且无错题、无待批改时展示“今日零错题”徽标，并为状态标签补齐语义色彩与单按钮左对齐布局。
  - 动手任务在自检条目全部勾选时提示“自检已完成”，在未自报且未提前查看答案的前提下全部验收项满足时标记“独立完成验收”。
  - 阅读回练面板在当前范围全部掌握时给出清晰确认提示并对齐题量数字，结果页在全掌握状态保持克制正反馈并放开进度条全宽展示。
  - 测试夹具中的挂起模型改为响应中止信号并复用课程语料，避免销毁阶段无谓等待，同时更新测试权重以平衡并行分片。
  - 未验证：未在真实桌面或编辑器宿主窗口内手动点击交互，仅通过服务端渲染断言与无头浏览器盒模型测量验证。

发布前没有检查的：主分支没有在体验通道真实使用一天，打包后也没有在真实的 DSH 桌面窗口里连上真实模型从头走一遍。本版改动通过自动测试集、深浅色与宽窄视口下的无头浏览器排版检查、安装包产物校验以及内置预览模型检查。没有试过：真实手机设备与真实 DSH 桌面宿主。npm 的 `latest` 标签没有更新，发布页上的版本是最新的。

## 4.8.3 — 2026-11-14

- **窄屏上，闪卡的题目不再贴着头部下面那条红线。** 在 360 px 的手机上，或开着侧栏的 600 px 窗口里，头部会占三行（题数、本组掌握度、主题），题目离红线只有 1 px；而在 420 px 时又空出一大块。现在卡片按头部的实际高度排版，题目在任何宽度、中英文下都紧接在头部下方，「待看订正」或笔记标记出现在头部时也一样。未验证：没有在真实手机上看过（在浏览器里 360、420、600 和 1280 px，中文和英文，短主题和长主题下看过）。
- **填空题现在可以全程只用键盘顺畅作答。** 停留在填空题卡片上按 Enter，会直接跳进第一个还没填的空；在空格里按 Enter 会自动跳到下一个还没填的空（前面漏掉的空也会回过去补上），所有空都填完后再按 Enter 就会提交，只填了一部分时也可以按 Ctrl+Enter（Mac 上为 Cmd+Enter）直接提交；按 Esc 会把焦点退回题目卡片，紧接着就能继续按 H、V、K、O 或 ?，输入法组词选字期间的按键不会被拦下。未验证：在真实中文输入法候选窗、手机虚拟键盘以及打包后的 DSH 桌面窗口里手测（已通过按键规则单元测试与无头 Chromium 浏览器实测）。
- **一轮结束后的题目回看可以直接跳回原资料页面和引用段落。** 在结果页的「本轮题目」里展开任意一道题，只要关联资料仍在学习库中，就能直接点「打开出处…」跳到对应资料那一页（未答和批改中的题也会保留出处入口，同时继续隐去引用原文与答案）；已作答的题还配有「引用与来源核对」折叠栏，可直接查看引文或跳看原页。未验证：在打包后的 DSH 桌面窗口及真实多百页 PDF 学习库里跳转（已通过服务端与界面单测及无头 Chromium 示例资料跳转测试）。
- **「找功能」现在会记住最近去过的几处地方。** 按 Ctrl K / Cmd K（或 /）打开面板且还没输入关键词时，分类索引上方会先列出最近跳转过的最多 4 项可用功能，按 Enter 就能再次直达；点右侧「清除记录」可以随时清空，输入任意搜索词时照常只显示搜索结果。未验证：打包后的 DSH 桌面窗口内及跨浏览器配置的保留情况（已通过组件测试以及 1440 和 420 px 宽度下中英文无头 Chromium 实测）。

发布前没有检查的：`main` 没有在体验通道真实使用一天，打包后也没有在真实的 DSH 桌面窗口里用真实模型从头走一遍。这些改动只用自动测试和 360、420、600、1280、1440 宽度（中英文，短主题和长主题，填空题键盘作答、结果页跳回原资料页面、「找功能」最近记录）的无头 Chromium、语音作答浏览器测试和内置的预览模型检查过。没有试过：真实手机、真实中文输入法候选窗手测，以及打包后的 DSH 桌面窗口内真实多百页 PDF 学习库。npm 的 `latest` 标签没有更新，发布页上的版本是最新的。

## 4.8.2 — 2026-11-14

- **语音作答周围的四处小修。**
  - **程序把焦点放到控件上时，不再弹出它的提示卡片。** 说完闪卡答案后，建议的分数按钮会拿到焦点，它的「快捷键 4」卡片以前会弹出来，在手机上盖住旁边的文字。现在提示卡片在鼠标悬停、键盘焦点（Tab）、点按它自己的控件（「?」、名词解释）和长按时出现，点过别处之后程序再放焦点不会弹；建议的分数按钮拿焦点时也不再带卡片。
  - **「待看订正」出现时，练习页头部的高度不再变。** 以前在手机上它会折到下一行，把题目卡片往下推。现在手机宽度下「本组」掌握度固定占第二行，订正数的按钮和旁边的文字一样高；闪卡的头部也给多出来的这一行留了位置。
  - **每个语音按钮在中英文里只有一个名字。** 练习和口头面试都叫「语音作答」（面试以前叫「语音口述」），「帮我弄懂」旁边的叫「语音提问」（以前叫「说出你的疑问」）。快捷键帮助、功能查找和面试的步骤说明用的也是同样的名字。
  - **Esc 一下就能关掉音频转写的设置引导。** 鼠标停在语音按钮上、「快捷键 V」卡片还开着时，第一下 Esc 只关卡片；现在设置引导一打开，卡片就让开。上面还有对话框时，Esc 的行为不变。未验证：没有用真实的麦克风、真实的转写服务、读屏软件和真实触屏设备测试过（只用模拟麦克风和模拟模型，在 420 px 和 1280 px、中文和英文下看过；卡片行为还在一个只放共用提示卡片的小页面里测过，包括模拟的轻点）。
- **「待看订正」又好点了。** 为了让练习页头部不变高，这个按钮只剩文字那么高（约 20 px）；现在文字上下各多一小段也能点中，不多占地方。未验证：没有在真实触屏设备上试过（在浏览器里 420 px 和 1280 px、中文和英文下看过）。

发布前没有检查的：`main` 没有在体验通道真实使用一天，打包后也没有在真实的 DSH 桌面窗口里用真实模型从头走一遍。这些改动只用自动测试、420 和 1280 宽度（中英文）的无头 Chromium、模拟麦克风、模拟转写服务、模拟轻点和内置的预览模型检查过。发布前还跑了全部 155 个浏览器测试文件（CI 不跑它们）：有八个测试没跟上之前的改动（宽页面上资料栏在题目旁边、「帮我弄懂」前的模型门、一个草稿测试里的计时竞争），只改了测试，产品不需要改。没有试过：真实触屏、真实麦克风或转写服务、读屏软件。npm 的 `latest` 标签没有更新，发布页上的版本是最新的。

## 4.8.1 — 2026-11-14

- **在 DSH 0.2.2 上又能正常出题了。** 在 DSH 0.2.2 上，每次出题都在一秒内停下，记录却说是资料的问题（「0 个考点，计划 N 个」）；现在 StudyHub 按 DSH 0.2.2 的要求启动出题用的子代理，在 DSH 0.2.1 和 0.2.0 上照常可用。以后如果 DSH 又拒绝启动子代理，记录会直接说明「DSH 没能启动出题用的子代理」，还没有调用模型，并立刻停下，不再给每一节都记上错误的原因。如果出题进行中发起它的对话被关闭或重新加载，记录会直接这样说并请你重新开始，而不是让你更新 StudyHub。在没有打开对话、从 StudyHub 面板直接做事时，连续的模型调用现在共用同一个辅助会话，不再每次新建一个（DSH 0.2.2 会把每个辅助会话存到磁盘，且没有删除的办法）。未验证：DSH 0.2.2 的会话列表会不会显示这些辅助会话（它会隐藏从没进行过一轮对话的会话，这些辅助会话正是如此）；没有在真实的 DSH 0.2.2 上跑过；修复对照已发布的 DSH 0.2.1、0.2.2 安装包核对，并用行为相同的替身测试过。
- **题干里没写完的 `~~~` 代码块，或标题下面的 `---`、`===` 横线，不再把后面的笔记和书变成代码或多出来的标题。** 从题目写出的笔记仍只有一个标题和四个小标题；复习全书的阅读页、目录、拼接和导出读代码块与带下划线的标题时规则一致，书里带下划线的标题保存后会变成普通的 `#` 标题。有一处你可能会注意到：代码块现在只在同一种围栏的一行处结束，所以用 ```js 这样一行「收尾」的代码块，会一直显示为代码，直到出现单独的 ``` 一行。未验证：真实的、带下划线标题或 `$$` 公式的书，以及阅读页在手机宽度下的样子。
- **助手调用工具时，数字、列表或文字超出工具说明里写明的范围，现在会被拒绝并说明是哪个值，而不是不经检查就通过。** 例如负的偏移量、超过三条的追问记录、过长的文字。内置工具的说明里写了应用无法检查的规则时，添加这个工具就会被拒绝；外部插件添加的工具照旧被接受，控制台会提示一次哪条规则不会被执行。未验证：各家助手客户端面对更严格检查的表现（只跑了内置工具和测试数据），以及真实的外部插件。
- **识别器正在重连时结束实录，不再丢掉断线期间缓存的声音。** 结束时会稍等连接恢复，把断线期间听到的声音送去转写，并保留转出的文字。连接没能及时恢复时，实录照常结束，记录里会写明约几秒的声音没有转写，不再悄悄丢掉。断线造成的其他丢失也一并计入：断线超过 StudyHub 能缓存的 30 秒时放掉的最早那段声音，以及重连最终失败时还在缓存里的声音。未验证：没有用真实的识别器和真实的断网测试过，只用模拟连接测试。
- **闪卡、开放题和填空题可以直接说出答案；AI 批改只批一次，没过关的先看订正再重练。** 点题目下方的「语音作答」或按 V，说完再按一次：录音转成文字放进作答框后立刻删除，再和打字一样提交。填空题按「第一空 …，第二空 …」说，空格会自动填上，判分和打字完全一样。开着「自动跳下一步」时，说完的开放题会交给 AI 批改并直接进入下一题，批改期间这道题不会再出现。离开后才批完、没过关的题会在练习页顶部和结果页的「待看订正」里等你；点「我看懂了 · 加入重练」，它排到这一轮最后。AI 给的分出来后可以改，复习间隔跟着改，AI 原来的分会保留。闪卡默认仍然翻面自评，课程设置里打开「闪卡也可以用 AI 批改」才会让 AI 批。模拟面试也可以这样口述，追问会参考课程里的职位描述，报告里显示同样的订正。按 Shift+V 把疑问说进「帮我弄懂」。语音要先在「设置 › 音频转写」填一个转写服务，或装好课堂实录的本地识别；没有的话按 V 会打开这项设置。未验证：没有用真实的麦克风、真实的云端转写服务和真实的本地识别引擎测试过（只用模拟麦克风、模拟转写和模拟模型），也没有检验真实 AI 批改和订正的质量。
- **实录、书的编辑器和答题里的三处小修。**
  - **实录里“有一段声音没有转写”的提示在英文界面里读起来正常了。** 一秒时用单数“was”，分号后的句子不再无故大写，由停止原因、“连接中断”和这条提示拼成的三段消息也会逐段翻译，不再留下中文。未验证：没有在英文界面里用真实断线的课堂看过，只用消息文字和模拟连接测试。
  - **书的编辑器里，保存还没结束时点「完成 · 回到阅读」，这一下不再丢。** 以前会先弹出“还有没保存的改动”，保存一结束提示就消失，编辑器却还开着。现在「完成」会等保存结束再离开；保存失败时才询问，因为文字确实还没存上。未验证：没有在真实磁盘上遇到慢到能看出来的保存，只在浏览器里把保存按住测试。
  - **答题时的题目卡片，用过键盘后不再出现一圈粗黑框。** 程序把焦点放回卡片时（在对照资料里按 Esc），浏览器会给整张卡片画一圈很粗的近黑色框。现在卡片本身不画框，卡片里的控件仍保留自己的焦点框。未验证：没有手动走一遍“在对照资料里按 Esc”这条路，只在浏览器里 1280 和 420 宽度下把焦点放到卡片上测试。
- **语音作答看起来更清楚，也不用干等了。** 语音按钮现在是麦克风图标（录音时是停止标记），不再是音符。几项评分维度给出的「可以这样改写」完全一样时，只在评分项下面显示一次，不再每项重复一遍。答案交给 AI 批改后，「下一题」马上可点（以前答案已经交了，它还是灰的，下面还写着「请先作答」）；批改期间作答框只读；「已提交批改」的提示也不再和答案下面的「正在批改…」重复。光标在「帮我弄懂」输入框里时，再按一次 Shift+V 会结束录音（以前会打出一个大写 V、录音继续）。按 V 时如果按钮在屏幕下方，录音状态（或设置引导）会滚到眼前；Esc 可以关掉音频转写的设置引导，手机上「AI 批改」和「翻面自评」并排显示。未验证：没有用真实的麦克风、真实的转写服务和真实的 AI 批改测试过（只用模拟麦克风、模拟转写和模拟模型，在 420 px 和 1280 px、中文和英文下看过，少数画面看过深色）。

发布前没有检查的：`main` 没有在体验通道真实使用一天，打包后也没有在真实的 DSH 桌面窗口里用真实模型从头走一遍。这些改动只用自动测试、420 和 1280 宽度（中英文）的无头 Chromium 浏览器检查、模拟麦克风、模拟转写服务和内置的预览模型检查过。没有试过：真实麦克风、真实的云端或本地（SenseVoice）转写、真实 AI 批改和订正的质量、真实 DSH 0.2.2 上的出题（只用真实的 Cordis 运行时和模拟的智能体注册表检查过）、DSH 0.2.2 的会话列表是否真的隐藏 StudyHub 的辅助会话，以及真实断线的课堂实录。npm 的 `latest` 标签没有更新，发布页上的版本是最新的。

## 4.8.0 — 2026-11-13

- **支持直接上传和导入 LaTeX 讲义源码。**「添加资料」与主会话导入现已支持 `.tex`、`.ltx`、`.latex` 文档（#978）：保留原始 `.tex` 文件供随时下载，自动去掉注释与导言区杂项、展开自定义数学宏以便直接显示公式，并将章节、Beamer 幻灯片帧、定理环境、列表和表格整理为可直接阅读、定位目录与出题的资料。未验证：通过 `\input` 或 `\include` 拆成多个文件的工程仍需按文件分别导入，不会自动读取同目录下的其他子文件。
- **读资料时一键在文字和原始 PDF 之间切换，并记住读过哪些章。** 有原文件的 PDF，工具栏上多了「文字 | 原始 PDF」切换（窗口窄时在「更多」里）：切到原始 PDF 时停在正在读的那一页，下次打开这份资料还是上次的显示方式和页码。公式在转换中散掉的章节会提示一次：看原始 PDF，或用 MinerU 重新转换。一章滚到结尾就在目录里打勾，并显示「已读 7/24 章」；勾记在学习库里（换浏览器或重启都在），点勾可以标为未读。关联题目面板先列本章的题，可在「本章 / 全书」之间切换；按 [ 和 ] 去上一章、下一章。未验证：真实的公式乱掉的课件 PDF（提示的门槛是在构造的文字上调的），以及触屏设备。
- **公式现在在任何电脑上、断网时都能完整显示，并且是标准的 LaTeX 字形：\mathbb{E}、\mathcal{F}、粗体向量、分式、矩阵、可伸缩括号和化学式都正常。** 之前公式交给浏览器自带的 MathML 和电脑上碰巧装的数学字体；Chromium 不认字母样式，\mathbb、\mathcal、\mathbf、\mathfrak 都会变成普通字母。现在公式由随应用提供的 KaTeX 用它自带的字体排版（字体打包在应用里，不用下载），题目、选项、解析、阅读器、笔记、复习全书、速查表以及存成 .html 的页面都一样；存下来的页面带着字体，断网也能显示。字体只在第一次出现公式时加载，不会卡住页面；行内公式也不会再把那一行撑高。满是公式的章节打开和滚动都不再卡顿：快要看到的公式每帧画一两个，阅读器的查找、链接和标记高亮也不再让每个画出来的元素变慢（一章 200 个公式时，每滚 450 px 原来会卡 180–780 ms，现在没有超过 50 ms 的卡顿）。未验证：DSH 宿主窗口内的实际效果（已在 Chromium 中用应用样式检查），以及把存下来的页面打印到纸上的效果。
- **出题语言选英文时，即使资料是中文，题干、选项、答案、提示和解析也都用英文写。** 之前只有“写题”这一步知道出题语言，负责定答案和选项的那一步常常照搬中文原文，结果题目一半英文一半中文。现在出题语言只按「出题语言」设置决定一次，同一条规则发给每一步写题或查题的调用（规划、蓝图、写题、审核、措辞修补、补题轮、给题组补一段原文、待出题、课堂实录出题、案例卷、草稿修复、变式题、按反馈改写、修题和出成题），并且优先于界面语言。仍然不是所选语言的题会在同一次出题里修好（不增加模型调用），或换一道新题，或者留在草稿里并写明原因“有内容没有用设定的出题语言写”，不会直接发布；某一步一直写错语言也不会让整部分出题失败。中英双语要求以中文为主，题干再附英文翻译，关键术语带英文名；题干里两种语言都有就算合格（英文放括号里或另起一句都行），闪卡正面可以只写术语。给已有题组或从已有题目出的新题沿用它的语言。这个版本之前生成的草稿不会因为语言被拦下。未验证：真实模型第一次就写错语言的频率；英文检查允许简短的中文专名和引用的原文，所以整段引用的中文不会被标出。
- **练习时可以先跳过一道题，也可以到此为止看结果。** 「更多」里的「先跳过」（或按 K）把这道题留到这一轮最后再做：跳过不记成绩，回来时重新计时。「下一题」现在直接去下一道还没答的题，先跳过的题答完后再按一次就到结果页（← 仍可一题一题往回看）。「到此为止…」（在「更多」里、左侧题号栏最下面，窄屏时在题号旁「N 题待答」的列表里）确认一次后进入结果页：已答的题照常计分、排复习，没答的不记录，「自动跳下一步」也不会接着把这一轮做下去。写笔记（N）、标为重点（F）、打开这道题出自的资料页（O）也有了快捷键，快捷键速查和「找功能」里都写着。模拟考试不变。未验证：在 DSH 宿主里（只在浏览器预览里用示例数据看过），以及读屏软件下的效果。
- **结果页列出本轮题目，每道题都能点开回看。** 「本轮题目」先列出答错和没答的题（「显示全部」看其余）：题号、对错、是否用了提示、所在页。点开就能看到题目、你的答案、正确答案、讲解和问答，只是回看，不会重新计时或改成绩；答错的题还能直接去错题本练。没答的题只显示题目，答案留到下次练到时再看。「继续下一批新题」、首页的「只学当前课程新题」和「发布并开始练」现在都按「设置 › 练习」里「新题最多 N 道」来（默认每轮 20 题、新题 10 道），不再固定 10 题；某个题组行上的「学习全部 N 题」仍是这个题组的全部新题。未验证：在较慢的电脑上做 50 题一轮的效果，以及在 DSH 宿主里。
- **做题页在没有变化时不再一直频繁刷新。** 打开一道题后仍先每 4 秒看一次有没有更新，一直没变化就逐步放慢，最慢 30 秒一次；每换一道题都重新从每 4 秒开始；后台助教（帮我弄懂、修题、出前置题、提交批改）正在处理这道题，或你刚提交了一个请求时，保持每 4 秒一次，助教一做完就马上刷新，讲解或批改结果几秒内就能看到。未验证：大题库长时间练习时实际省下多少。
- **从题目写的笔记，带上你刚弄懂的内容。** 题目下的「写笔记」现在打开一篇已经按这道题填好的笔记，不调用 AI：「核心概念」写题目和答案，「常见误区」写容易混淆的地方和每个错误选项的解析，「学习记录」写讲解、一条「来源：第 N 页」链接（点开阅读器停在引用的那段）和你问过的每条追问问答。每条问答下多了「存进笔记」：把这条问答加进这道题的笔记（没有就新建），不会重复加，加好后显示「已存进笔记 · 打开」。不需要先有复习全书；正在编辑的笔记不会被覆盖（旧版本的保存会被拒绝，你的输入仍保留）。未验证：没有页码的题（文本或录音资料不显示页码），以及复制到 CSDN 的笔记里「来源」链接在那边点了不会跳转。
- **阅读器里划过的重点，会在你薄弱的地方回来。** 用荧光笔或加粗标过的段落，3 天没再看、所在章节或页又有到期或薄弱题时，首页「今日」的按钮下面会出现一行「重读 N 段」（出现时按钮不会挪动），风险高的在前，每天最多 3 段（#1018）。点一下，阅读器直接停在那段；读完点「已重读」记下并跳到下一段，或点「再练这一节」做这一节的题。设置 › 练习里可以关掉这一行。在 10 本 × 500 页的测试学习库上，第一次算约 50 毫秒，之后约 5 毫秒。未验证：真实的大学习库。
- **答错后可以「试一道同类题」，任何题和复习全书的知识点都可以「用自己的话讲一遍」。** 答错的题在讲解下面多了「试一道同类题」：用错题本同一个找题方法（不消耗模型）在题库里找一道考同一知识点、这一轮没出现过的题，单独练这一道；做完在结果页点「回到原题」一键回到原来那道题，原来这一轮的待答数不变。找不到时可以点「生成一道变式」，让后台助教在同一题组里出一道新题（约 1 次模型调用），写好后直接去做。结果页和错题本会说出某个点「答错 → 讲解 → 同类题答对」（#1015）。「用自己的话讲一遍」在「逐步理解」旁边，也在复习全书每个知识点的按钮行里：AI 分三段说讲对了的、漏掉的、讲错的，并给「去原文看这段」，每次 1 次模型调用，记在模型用量里。这是 AI 反馈，不是评分：只记讲过几次、讲清楚几次，不保存你写的内容；讲清楚过的知识点会显示「讲清楚过 ✓」（#1016）。未验证：在 DSH 宿主里（只在浏览器预览里用模拟模型看过）、真实模型的判断质量，以及读屏软件下的效果；复述结果还没有用于顽固题和把握度（#1027）。
- **窄窗口里点「更多」，菜单不会再一打开就自己关上。** 菜单打开时会把焦点移到第一项，这可能让页面轻微滚动，而任何滚动都会关闭菜单，所以手机宽度下题目下方的「更多」有时一闪就没了。现在移动焦点不会滚动页面，并且只有按钮真的移动了，滚动才会关闭菜单；改变窗口大小仍会关闭。未验证：DSH 宿主自己的窗口；已在 Chromium 420 和 1280 像素宽度下检查。
- **现在可以在原文旁边直接做本节的题：阅读器的学习面板最上面是「本节题目」，就在那里作答，题目、快捷键和每一步都和练习页一样。** 面板列出屏幕上这一节（选「本章」则是这一章）的题，最多 30 道；点其中一道就从这道开始，点「在这里做这 N 道题」从第一道开始。在这里作答和在练习页作答记下的完全一样：同样的作答记录、同样的下次复习时间、同样的今日小结、错题本和掌握度。作答时原文不会移动，「回到题目列表」回到列表，原文还在原处。范围更大时去练习页（「还有 N 道，去练习页做全部」），「去练习页继续」把这一轮带到练习页，「做这几页的题」里也多了「在这里做」（范围超过 30 道时写作「在这里做前 30 道」）。同一批题还有没做完的一轮（在这里或在练习页）时，会接着那一轮做，而不是另开一轮。题目的出处链接（引用、看原页、题目所在页）在这个阅读器里直接显示并标出那一段；追问下的「存进笔记」在这里也能用。窄窗口里面板收起时，里面的这一轮不再响应按键；按 ? 显示快捷键，Esc 先关掉它。标题下的「错题 n · 追问 n · 批注 n」是这一节的错题、追问和批注数，各自打开原本就显示它们的地方（错题面板、追问列表（可以在这里做那道题）、原文里的批注）。窄窗口里面板仍然盖在原文上方滑出。未验证：真实的 500 页书在慢电脑上的表现；读屏软件；Safari；从一轮里看原文、而那段在长书的另一章时（会打开那一章并停在那一页）；批注很多的真实学习库里的「批注 n」。
- **开始一轮之前，可以先设一下「这一轮」：题数、范围、章节。** 首页「开始今日学习」和结果页的下一轮按钮旁边多了一个小齿轮「本轮设置」：题数选 10 / 20 / 30 或自己填（5–50，和「设置 › 练习」的每轮题数是同一个范围），范围选混合 / 到期 / 新题 / 错题，还可以只练某一章。改动只对这一轮有效；点「设为默认」才会写进「设置 › 练习」，设置页里就是同一个数。每门课会记住上一次的选择，下次打开齿轮时直接带出来。不点齿轮，开始按钮和点击次数跟以前完全一样。「选了题数或范围的一轮」总是新开一轮，不会收掉也不会接上今天那一轮；只练错题或到期题时，不会再把没学过的前置题拉进来。另外，给 AI 或脚本用的「新题轮」题数上限由 100 收紧到 50，和每轮题数的上限一致。未验证：在 DSH 宿主里（只在浏览器预览里用示例数据看过），读屏软件下的效果，以及一门课有几十个章节时章节下拉的手感。
- **在阅读器里做本节题，和练习的其他部分衔接得更好。** 阅读器的「本节题目」不会再接手同一道题的「试一道同类题」小轮（那一轮和它的返回方式保持不变）；从阅读器另一处接着做同一轮时，返回位置更新为你现在读到的地方。关闭阅读器后，下面的练习页会立刻显示这一轮的最新状态，不会再停在你已经在阅读器里答过的题上。窄窗口按 Esc 收起面板后再打开，可以直接用按键作答，不必先点一下题目。刚滚动过文字时，选中文字的右键菜单不会再一打开就关上。未验证：DSH 宿主自己的窗口；Esc 后重新聚焦没有自动化测试。
- **宽窗口下，资料改为在题目旁边打开，不再盖住题目，并且跟着题目走。** 看原页、题目上的页码、引用、图所在页和答错后的看原文，都会在练习页右侧的对照栏里打开资料；题目留在左边，可以边看资料边作答。切到下一题时，对照栏在同一个阅读器里翻到这道题的那一页（不会重新加载）；换到另一份资料的题，就换成那份资料。换到下一题时，上一题答案的那段原文不会留在对照栏里高亮，同一页也一样。拖动分隔条可以调宽调窄（Home / End 直接到最窄 / 最宽；宽度会记住），点一下收起成右侧细条，再点一下展开，也可以直接关闭。题目一侧始终至少留 480 px。快捷键互不抢：焦点在题目上时，数字键、回车、K 等作用于题目；焦点在对照栏里时，Ctrl+F、P、[ / ] 是阅读器的，按 Esc 回到题目。窗口较窄时（侧栏展开时约 1170 px 以下）资料仍然全屏打开，但顶部多了一条「本题」：题干和选项（不显示哪个是对的），点一下可以折成一行。对照栏开着时把窗口拉窄，资料会在同一位置改用全屏阅读器打开（对照栏已收起，或上面开着别的对话框时，只关掉对照栏，不弹出阅读器）。「去资料选页做题」仍然是全屏阅读器加选页提示。模拟考试里不用对照栏，结果页上对照栏会关闭。未验证：在 DSH 宿主窗口里（只在浏览器预览里检查过；对照栏按 51 px 高的顶栏摆放，这个高度写死在样式里）；真实的 500 页 PDF 在较慢电脑上的表现；屏幕阅读器读分隔条；Safari；触屏拖动分隔条。

发布前没有检查的：`main` 没有在体验通道真实使用一天，打包后也没有在真实的 DSH 桌面窗口里用真实模型完整走一遍；这些改动只用自动化测试、无界面 Chromium 浏览器检查（420 和 1280 px，中英文）以及内置的假模型验证过。没有手测：真实的 500 页书在慢电脑上、读屏软件、Safari、用触屏拖动对照栏的分隔条，以及真实模型多常用错出题语言。npm 的 `latest` 标签不会更新，以发布页上的版本为最新。

## 4.7.7 — 2026-11-12

- **原文件正被外部阅读器打开时，永久删除资料或解除关联不再误报失败。** 在 Windows 上如果某份讲义或课件正被其他软件占用，资料仍能正常完成删除，同批勾选的其他未占用文件会照常清理，被占用的文件也不会再进入备份包。未验证：放在网络共享目录中的学习库在关闭外部阅读器后锁释放存在延迟时的清理时机。
- **在阅读器里跨多行或多段选中文字时，引用会保留换行并正常通过原文核实，提问、画线、加入待出题和右键「AI 词解」都能正常使用。** 之前跨标题、编号段落、表格单元格或软换行拖选，以及在非第一页三击或从页眉边缘起选时，段落之间可能缺少换行或误落回第一页核对，导致误报“这段文字不在这份资料里”；真正跨了多页的选区现在会明确提示在一页内选择。未验证：非 Chromium 内核对含注音（ruby）或特殊行内结构的选区边界回报差异。
- **在主会话里只打招呼或询问普通代码和项目问题不再触发整套学习库盘点与选项卡片，且 `~/.dsh/skills` 下的个人同名技能现在可正常覆盖内置技能。** 学习引导仅在你询问 StudyHub 能做什么、表示不知道从哪开始学习、询问下一步学什么，或从首页点击「不知道从哪开始？」时介入；介入时会静默读取学习库状态、不再播报工具加载旁白，并先写出 3–5 句现状说明再给出选项卡片。放在 `~/.dsh/skills` 里的同名技能现在优先于内置技能生效，且修改后无需受启动时缓存影响。未验证：不同第三方模型面对寒暄夹带模糊学习提问时的边界判断表现。

这一版发布前没做的检查：`main` 没有在体验通道上真实使用满一天，打包后也没有在真实的 DSH 桌面版窗口里连真实模型完整走一遍；这些改动只用自动测试、Windows 真实文件占用子进程测试、无界面 Chromium 浏览器检查以及内置的假模型验证过。放在网络共享目录里的学习库在关闭外部阅读器后文件锁延迟释放、非 Chromium 内核下带注音（ruby）或特殊结构的选区边界，以及不同第三方模型面对寒暄夹带模糊学习提问时的判断表现，都没有手测。npm 的 `latest` 标签另行更新，以发布页上的版本为最新。

## 4.7.6 — 2026-11-11

- **永久删除资料后会同步清理保留的原文件，不再把已删文件打进备份包。** 已归档的资料在全部页面确认永久删除后，没有其他资料共用的原文件副本和空记录会一起清理，导出的学习库备份不会再带上已经删掉的讲义或课件。未验证：Windows 上原文件正被外部阅读器占用时的清理表现。
- **「资料」页支持按关键词筛选列表，「已归档」视图支持批量恢复与批量永久删除。** 可在「资料」页按标题、重命名前名称、文件名、课程或类型即时筛选资料（自动展开命中的日期分组），并在「已归档」视图勾选多份资料一次恢复或统一确认永久删除；有题组引用的资料仍受保护不会被误删。未验证：超过千份资料时连续快速输入对屏幕阅读器实时播报的节奏表现。
- **仅启用「资料」组件时打开即进入资料页，阅读器与导入入口自动收起未启用组件的操作。** 关闭题库或出题组件后，首次打开不再落入不可用的默认页，导入题组文件会直接提示需要启用的组件，阅读器在保留单段翻译、划线与批注的同时隐藏整页翻译、错题、练题和待出题入口，并在代码检查阶段拦截跨模块私有引用。未验证：阅读器弹窗已打开时在插件管理器中实时热开关组件的界面切换表现。
- **发布页上的 6 个独立组件包体积缩减约 55%（由 6.67 MB 降至 3.03 MB），不再附带网页面板文件与界面依赖。** 单独安装的 6 个组件包去掉了完整工作台的网页面板文件与 6 个仅界面使用的依赖包（完整主包保持不变），单独启用组件时也不再加载完整工作台入口。未验证：外部离线 DSH 桌面端全新安装独立组件包时的首次安装耗时。

这一版发布前没做的检查：`main` 没有在体验通道上真实使用满一天，也没有在真实的 DSH 桌面版窗口里用真实学习库和真实模型走一遍；这些改动只用自动测试、无界面 Chromium 浏览器检查、临时隔离目录的组件包启动检查以及内置的假模型验证过。Windows 上原文件正被外部阅读器打开时的删除回收、超过千份资料时连续输入筛选词的屏幕阅读器播报、阅读器窗口打开期间在 DSH 插件管理里热开关组件，以及在真实的外部 DSH 桌面配置中安装精简后的独立组件包，都没有手测。npm 的 `latest` 标签另行更新，以发布页上的版本为最新。

## 4.7.5 — 2026-11-11

- **模型没有回应时，「整理总纲」和「生成复习全书」会停下并说明一个原因。** 以前模型每次都拒绝（比如服务商一直回 `503 no_healthy_account`）或一直不回应时，「清点资料」会把每一段都问两遍，每次卡住都要等 8 分钟，一连几个小时，最后什么也没保存。现在一次调用 3 分钟内没有任何输出就会被截断；连续 6 次调用都以同样原因失败（或者遇到再问也不会变的拒绝，比如缺密钥、没额度，一次就够），任务会停下，写明原因（服务商的状态码和错误代码），并告诉你换一个能用的模型或等它恢复后点「接着做」：已经读完的部分会保留。夹在成功调用之间的个别失败，仍然只算那一段失败，和以前一样。任务控制台里，后台任务结束后，日志第一行会写明它怎么结束、为什么（以前是空行）；没读成的「清点资料」调用不再提示去草稿里点「补题」，改为说明点「接着做」或下次整理时会再读这一段。未验证：真实服务商以这种方式出错时的表现（用会回 503 或一直不回应的假模型检查过）；一个思考超过 3 分钟、期间完全不输出推理过程的模型会被截断并重问一次。
- **资料里划选文字后右键，可以下划线、加粗、荧光笔、加入待出题，或让 AI 词解。** 标记跟着这份资料，重新打开还在；在标记上右键可以去掉（按住 Shift 右键仍是浏览器自己的菜单，菜单第一项是复制）。加入待出题的段落攒在阅读工具栏的「待出题 N」里（窄窗口在「更多」里）：可以逐条移出，选每段出 1–3 题，点「一次性出题」后在后台出题，可以接着读；题目出成一份草稿，用到的段落从清单里移走。AI 词解会把通俗、具体的解释留在原文上，鼠标移到波浪线上就能看。未验证：真实模型（出题和词解只用测试模型试过）、扫描版 PDF 的文字层、资料重新导入成新版本后的标记（留在旧版本上，不会搬过去），以及在 DSH 里的效果。
- **资料阅读器里的选段补题默认改为 3 题、随「设置 › 出题偏好」同步生效，且阅读器内仅显示总 Token 用量。** 选中一句话或一段话「补充到现有题组」时默认生成 3 题，可在「设置 › 出题偏好」的「选段补题默认题数」里改（改动后底部保存栏会固定在视野内）；阅读器里的选段补题、目录生成、整页/整章翻译和术语表整理现在只显示一行总 Token 用量或预计总量，不再展开缓存命中率等明细（「任务」与「学习统计 › 用量」里的完整明细不变）。未验证：只用自动化测试、内置假模型和无界面 Chromium 预览界面检查过，没有在真实的 DSH 桌面版窗口里连接真实模型做一次选段补题。

这一版发布前没做的检查：`main` 没有在体验通道上真实使用满一天，也没有在真实的 DSH 桌面版窗口里用真实学习库和真实模型走一遍；这些改动只用自动测试、无界面 Chromium 浏览器与视觉巡检以及内置的假模型验证过。资料右键标记与待出题清单、选段补题默认题数与阅读器总 Token 显示，以及整理总纲和生成复习全书遇到模型连续失败或长时间无输出时的停机处理，都只在预览页面和模拟故障用例里测过，没有在 DSH 应用窗口里连接真实模型服务手测。npm 的 `latest` 标签另行更新，以发布页上的版本为最新。

## 4.7.4 — 2026-11-11

- **新题默认按资料页码与章节从前往后推进。** 生成、续写与练习中的未学新题现在默认顺着讲义从前往后排，不再因重点标记或随机洗牌把后半本未学页提前抽出来；可在「设置 › 练习」切换新题出场顺序（按资料顺序、重点优先、随机穿插），做题时可在「更多」里一键将当前页及后续未学页移出本轮，也可从首页或练习页快捷前往资料阅读器按页做题。未验证：不含资料页码引用的外部手工 JSON 题组仍保持原题组内的题目顺序。
- **资料会从上次读到的地方打开。** 在「资料」里点一份资料，会回到上次关掉时正在读的那一章、那个位置，和复习全书一样。从引文、题目的原文、「查看 N 章」里选的章节或练完题「回到阅读」打开时，仍然去那个位置。翻回开头后，这个位置就不再保留。位置只记在这个浏览器里，按资料库分开。未验证：在 DSH 应用窗口里的表现（只在预览版里检查过）；「原始 PDF」视图的页码不会被记住。

这一版发布前没做的检查：`main` 没有在体验通道上真实使用满一天，也没有在真实的 DSH 桌面版窗口里用真实学习库和真实模型走一遍；这些改动只用自动测试、无界面 Chromium 浏览器检查和内置的假模型验证过。资料从上次读到的地方打开，只在预览版里用一本生成的 100 页书检查过，没有在 DSH 应用窗口里手测；新题按资料顺序出场只用构造的学习库测过，没有用学习者自己的题组。npm 的 `latest` 标签另行更新，以发布页上的版本为最新。

## 4.7.3 — 2026-11-11

- **出题任务卡片上的覆盖进度改写为「含本轮还要 N 轮」。** 在「第 1/2 轮」旁边，原来的「还要 2 轮」容易被读成当前这一轮之外再加两轮；现在写明「含本轮还要 2 轮」（或「含本轮还要 1 轮」），估算轮数的算法不变。未验证：在中英文任务卡片预览和单元测试里核对过，没有让第一次用的同学在多轮出题时读过。
- **本地工具安装遇到缺少 Python 模块或日志里带有 `network`、`Connection` 字样时，不再误判成网络中断。** 安装 MinerU、Marker、本地转写或电脑声音组件时，遇到 `ModuleNotFoundError`（例如 `No module named 'torch._C'`）或普通包名、日志行里出现 `Connection`、`network`、`timed out` 等词，出错卡片现在会按安装损坏或一般错误给出对应处理，不再让你当成网络断开重试；真正的网络错误码（`ECONNRESET`、`ETIMEDOUT`、`ReadTimeoutError`、`ConnectionError`、DNS 或证书握手失败）仍按网络问题提示。在当前登录账号本身就是内置管理员的 Windows 电脑上，MinerU 启动时的配置文件夹权限检查也不再把已经正常的继承权限当成缺失反复重写。未验证：只用单元测试和临时目录里的 Windows 权限用例核对过，没有在真实的 MinerU 或 PyTorch 下载报错现场试过。
- **错题本里超过 200 道题的一组或筛选结果，点「练这一组」「练筛选的」会先练前 200 道，不再弹出内部英文报错。** 当某一组错题、当前筛选结果或「开始重练」超过 200 道题时，按钮悬停和开始练习时的提示都会写明一次最多 200 道、先练前 200 道；如果直接向范围练习接口传入超过 200 道题，也会返回清楚的中文提示。未验证：用自动化服务测试、组件测试和 500 道错题的无界面 Chromium 浏览器测试验证过，没有在攒了 200 道以上错题的真实学习库里手测。
- **跳到长列表正下方的某一行时，上面展开的长列表追加下一批行后不再把目标推出画面。** 通过「找功能」、新导入资料或错题本分布条跳到某个紧挨在超过 120 行的展开列表下方的目标时，如果上面列表因为末尾进入画面而追加下一批行把目标往下推，页面会在布局稳定后立刻重新对准目标（不带滚动动画），一旦你自己滚动或按键就立即停手。未验证：在无界面 Chromium 里用 300 到 1000 行的构造数据测过，没有在 Safari、Firefox 或真实的 DSH 窗口里试过。
- **在「找功能」里选「相似题提醒」，跳到草稿页后会点亮摘要行上的提示，不再把题目展开后把提示藏掉。** 定位到有相似题的草稿题卡时，题卡保持收起，摘要行开头的「与…相似」提示留在眼前并获得焦点高亮；草稿里没有相似题时，照旧落到「发布草稿」。未验证：用单元测试和 500 题草稿的无界面 Chromium 浏览器测试核对过，没有在真实的 DSH 桌面版窗口里点过。

这一版发布前没做的检查：`main` 没有在体验通道上真实使用满一天，也没有在真实的 DSH 桌面版窗口里用真实学习库和真实模型走一遍；这些改动只用自动测试、无界面 Chromium 浏览器与视觉巡检以及内置的假模型验证过。本地工具安装的报错归类、内置管理员账号下的 MinerU 配置文件夹权限检查、超过 200 道错题时的分组练习和长列表滚动追加后的跳转对准，都只用模拟环境、临时目录或构造数据测过，没有在真实学习者的电脑上手测。npm 的 `latest` 标签另行更新，以发布页上的版本为最新。

## 4.7.2 — 2026-11-11

- **练习页现在会告诉你一次：帮手在哪里。** 第一次答错后，一条小提示指向「帮我弄懂」；第一次标记「这题有问题」后，指向「修题」；第一次在题目下看到讲解时，指向「出成前置题」。每条只出现一次，只在你做了某件事之后出现，模拟考试和功能导览期间不出现；点「知道了」或按 Esc 就关掉，页面上的东西不会因此移动。「设置 › 引导」里能看到这三条、是否看过，也能单独再显示或关掉。未验证：只在浏览器预览里用虚构的题目、不调用模型，在 1280 和 420 宽度下看过，没有在真实学习库、真实模型或第一次用的同学身上试过。
- **「帮我弄懂」「出前置题」「修题」的说明先讲结果出现在哪，再说信箱。** 提问框下的说明、提交后的提示、导览和「找功能」现在说的是同一件事：讲解出现在这道题下面的问答里，新题放进同一题组，改题直接改这张卡；信箱只在完成时提醒你，改题的一步撤销也在信箱里。「找功能」里还补了「出前置题」这一项。未验证：在中英文界面里用虚构数据读过，还没有第一次用的同学读过这些新句子。
- **导览里点名了题目下方的三个帮手。** 短导览的「练习」一步现在说明「帮我弄懂」「修题」和「更多」里的「出前置题…」各解决什么；完整导览的「帮我弄懂」一步说清讲解出现在哪、三个功能各在哪。短导览仍是 7 步。未验证：在示例课程的导览里用 1280 和 420 宽度看过，没有让第一次用的同学读过。
- **「重启 DSH 完成升级」的提示，在重启没有起作用时不再把人困住。** 升级后 DSH 重新启动过、运行的却还是旧版 StudyHub（比如这台电脑上另一个配置的 StudyHub 拿到了升级，或者新版本的文件没有真正换上）时，侧栏会写「升级没有生效」，点开的窗口和「设置 › 关于与更新」会说明可能的原因，并提供重新安装新版本或按手动步骤升级。重启确实还没做时，鼠标移到提示上会说明「重启」是什么意思，窗口里也多一行（先从托盘图标退出 DSH）给「重启了却还看到这个提示」的人。未验证：只用测试和一个用编造数据的预览页检查过，没有在真实的 DSH 桌面版里试；反馈这个问题的那位学习者的电脑上到底是什么原因还不清楚；DSH 只是关到托盘又重新打开的情况检测不到（运行的还是旧进程），只能靠说明来引导。
- **错题本里顽固题的「太难了，补一张前置小卡」和「这题有问题，交给后台修」支持当场确认与打开模型设置，开启开关后十分钟内再点也不会被当成重复反馈拦下。** 还没开启后台准备时点「太难了，补一张前置小卡」，这一行会直接给出「同意并生成」确认框，说清前置小卡会放进「为你定制」并同时在设置里开启后台准备，点一下就能开始；还没配好模型时，这两个按钮都会在当前位置给出「打开模型设置」入口。要是先在没开后台准备或没配好模型时点过一次，配好后十分钟内回来再点，现在会正常开始补卡或修题，不再提示「刚刚已经为这道题记过同样的反馈」；已经开始过的同一项操作在十分钟内再点仍不会重复跑。后台修题的提示也改成先说「直接改这张卡」，再说完成时信箱提醒与一步撤销。未验证：已通过自动化服务与界面测试验证，还没有在桌面端连接真实模型服务完整点过一遍。
- **更新或修复检索扩展后，换页不会丢掉重启提示，桌面版会点明退出托盘图标，重置后仍未启动也不再反复让你点修复。** 在 DSH 桌面版里，安装、更新、修复检索扩展或保存模型下载地址时，提示都会写明要完全退出 DSH 桌面版（包括托盘图标）后重新打开，不只是关掉窗口。更新检索扩展后需要重启时，切去别的页面再回来、或关掉窗口从托盘重新打开，「检索扩展已更新」的提示都会一直留着，直到 DSH 真正重启并换上新版；如果重启过但新版没有装上，卡片会直说并给出「重新安装检索扩展」；第一次安装检索扩展时不再同时冒出更新用的重启横幅。「检索服务没有启动」卡片上，点过「修复」之后「复制诊断信息」和「发给主会话」仍然保留；如果重置索引并重启过 DSH 之后检索服务还是没有启动，卡片不再让你继续点「修复」，而是直接引导你发给主会话或复制诊断信息排查运行环境。未验证：没有在真实的 DSH 桌面版窗口和系统托盘里点过一遍，也没有跑真实的检索扩展升级；只用自动单元和界面渲染测试核对过。
- **同一台电脑同时开两个 StudyHub 窗口或两份资料库时，正在进行的本地安装不再被当成「被中断」，检索提示也不会串到别的资料库。** 一个 StudyHub 窗口正在安装 MinerU、Marker、本地转写或电脑声音组件时，共用同一个 DSH 主目录的另一个窗口现在会同步显示「安装中」，并说明另一个窗口正在安装、要暂停或取消去那个窗口操作，同时拦下往同一位置发起的第二次安装，只有安装进程真的不在了才会标为上次安装被中断。新建的或还没建过索引的资料库，不会再因为别的资料库之前重置过检索索引而误报「索引坏了，已经重置」；在一份 DSH 配置里选过的其他检索工具，也不会再在另一份没有这个工具的资料库里弹出「现在找不到」警告，原来的资料库打开时选择仍然保留。未验证：没有同时开两个真实的 DSH 桌面窗口跑真实的 MinerU 或 Marker 安装；只用多实例单元测试和真实子进程核对过。
- **「修题」或「出成前置题」判断无需修改或没能关联前置关系时，原因会留在当前题卡上并记入「信箱」。** 无论你停在当前题还是切去继续做题，都能看到不改动或未关联的具体说明，也可以点「改一改再提交」调整要求。未验证：不同真实在线模型返回的说明措辞。
- **还没配好可用模型时，练习页的 AI 工具会在动笔前直接给出模型设置入口，失败后也不会弄丢已写内容。** 未配置模型或密钥时，点开「帮我弄懂」「修题」「出成前置题」或「逐步理解」会直接提示去设置模型，不会提前消耗首次提示；误开「显示英文」失败后会自动关回，不再每翻一题报错一次；因密钥问题失败后也能通过「改一改再提交」找回刚才写下的话，配好模型后可直接「重新提交」。未验证：连接真实第三方模型服务在线更换密钥。
- **从题目解析点开引用资料或「看原页图」时，阅读器左上角都会保留「← 回到题目」，PDF 引用也支持一键「看原页」。** 折叠状态的「引用与来源核对」会直接标出「题目自引」和「AI 撰写 · 未核对」；在资料阅读器顶部的引用摘录旁可以直接点「看原页」核对排版与图表；长问答列表底部新增了「继续追问」按钮，不必再滚回题卡顶部。未验证：超过 200 页的扫描版大型 PDF。
- **练习页的首次提示要连续显示满 1.5 秒才会记为已读，不再抢先吞掉菜单或快捷键面板的 Esc。** 秒按下一题不会白白用掉首次提示；开启自动驾驶时按 G 或 B 评价题目会停下倒计时；只标「太难」时不再提示「修题」，而是引导你用「帮我弄懂」。未验证：纯触屏手机浏览器。
- **还没提交答案时点「帮我弄懂」，生成的解答会直接显示在题目下方，不会提前展开标准答案与常规解析。** 问答还没显示在屏幕上时，「信箱」里的未读提醒不会自动消掉；从「信箱」点「讲解已就绪」跳回未作答的题目时，也会直接展开这段问答。未验证：多窗口同时打开同一题组时的实时同步。
- **学习库首页在没有到期复习和未完成练习时，会把待检查发布的草稿直接列为下一步。** 出完新一套草稿或导入 JSON 题组后，顶部的「下一步」卡片、今日卡片和「待发布」列表都会直接指向待检查发布的草稿，不再显示今天没有要做的复习或这里还没有可以学的题；当还没有已发布题组或今天的任务已完成时，「待发布」列表也会默认展开。未验证：桌面端壳层在不同系统字号缩放比例下的实际排版观感。
- **学习笔记起草和案例分析卷批改中断后不再一直卡住。** 学习笔记在「AI 起草解析」进行中新增「停止起草」按钮；如果重启 DSH 后之前的起草没有完成，再次打开笔记会提示上次起草已中断，标题、正文编辑、保存和重新起草都会恢复可用。案例分析卷报告页在后台批改失败或重启后未完成时不再一直转圈，会直接说明原因并提供「重新提交批改」，重新打开报告再点重试时也会沿用已保存的作答继续批改剩余题目，不会把答案当成空白送交。未验证：只用自动化测试配合模拟模型和模拟重启检查过，没有在真实的 DSH 桌面版里连接真实模型走完一遍。
- **出题、全文翻译、笔记起草、案例批改与录音转写的提示统一先说结果落在哪，再说信箱完成提醒。** 课堂实时出题改为指向「学习库 › 待发布草稿」和「任务」，不再写「收件箱」；阅读器在「隐藏译文」下完成整页或整章翻译后会自动展开刚译好的段落；空信箱与未读角标也改为按「完成提醒」表述，并一并修正了多处窄屏按钮与提示条的排版对齐。未验证：在中英文预览界面用构造数据核对，未完整跑过真实的课堂录音或音频转写流程。

这一版发布前没做的检查：`main` 没有在体验通道上真实使用满一天，也没有在真实的 DSH 窗口里用真实学习库和真实模型走一遍；这些改动只用自动测试、无界面 Chromium 视觉巡检和内置的假模型验证过。更新或修复检索扩展后的 DSH 重启、同一台电脑两个 DSH 窗口共用主目录时的安装状态隔离，以及错题补救、笔记起草和案例批改连接真实在线模型的表现，都只用模拟进程和假应答测过，没有在真实 DSH 桌面版里手测。npm 的 `latest` 标签另行更新，以发布页上的版本为最新。

## 4.7.1 — 2026-11-10

- **期末一周的知识点会说到考试日还稳不稳，「今日」会点出哪几章会掉。** 考试日期还没到时，复习全书「期末一周」和「备考计划」里每个答过题的知识点旁写一个词：「到考试日仍稳」「到考试日会掉」或「已经不稳」，按不再复习推算，悬停看三档的意思；不显示百分比。这门课有备考计划、又有章会掉时，「待办 › 今日」的「今天的重点」多一句「按现在的进度，第 3、7 章到考试日会掉」，旁边的按钮把这几章最容易忘的题排成一轮，最多是你的每轮题数（题的先后照练习平常的顺序，不按多容易忘）。没有考试日期、考试日期已过或考试当天，什么都不变。未验证：没有在真实的学习库上试过；这三档和考试时的真实表现是否吻合（它跟着复习排期自己的记忆曲线，在每道题只答过几次时没有验证过）；「今日」这句只对「今日」已经显示其备考计划的那门课出现。
- **资料很多时页面打开得更快：「资料」页、「错题与待巩固」和很长的草稿，先画出最前面的行，滚动时再画更多。** 一天里有几百份资料、一组里有几百道错题、或者一份超过 80 题的草稿，现在先画前 120 行（草稿先画 80 题），滚到接近末尾（或用 Tab 走到最后几行）时再画一批；各处的数量、「选择当前范围」、筛选和「练这一组」仍然按全部行算。要带你去某一行的地方，会先把那一行画出来，再一步滚过去：刚导入的资料、找功能指到的功能、你加进草稿的题、草稿里的「查看详情」。浏览器自带的页内查找找不到还没画出来的行。未验证：没有用真实的资料库和真实的 DSH 窗口试，也没有在 Safari、Firefox 里看；只在虚构的资料库上用无界面的 Chromium 量过。如果某一行正好排在一长串还没画完的行的末尾下面，带你过去之后，下一批行可能会把它往下推。
- **保存考试日期后，今天刚答过的题不会再被排回今天。** 考前对齐不会把题提前到早于上次作答后一天，其余的题分散到剩下的几天，所以今天刚做完的题组今天不会又到期。未验证：真实题库跨天、跨夏令时的情形；浏览器测试只在一台机器上跑过。
- **本地工具出错时，主会话现在可以动手修，出错的卡片也告诉你怎么让它修。** MinerU、Marker、本地转写、电脑声音组件、检索扩展的出错卡片上，「发给主会话」现在会让主会话先查清真正的原因（卡片上那句话只是猜的），再一步步修这台电脑：每一步先说会改什么再做，结束进程、删除文件或改权限之前先问你，修完只用只读的办法验证（不会启动或停止工具的服务，不改系统设置，不删工具的文件）。能做什么按失败原因来（配置文件夹权限、端口被占、缺 VC++ 运行库、位置不能写、安装损坏、网络），改权限只限安装位置里工具自己的文件夹；最后会告诉你回 StudyHub 点哪个按钮（先点卡片上的检查，卡片还显示出错才点它的修复按钮）；安装和卸载仍然是你自己点的按钮。要改文件或权限的失败，按钮下面多了一行提示：发送前，在主会话输入框左下角的权限菜单里选「完全权限」，修完再换回原来的选项；悬停会说明为什么、「完全权限」意味着那个会话可以改这台电脑上的任何文件。「找功能」里可以搜「让主会话修复本地工具」。未验证：没有让真实的主会话在 DSH 里真的修一次；DSH 英文界面里这个权限选项的英文名；实验性的「自动审查」在工作区以外允许什么；插件能不能读到主会话当前的权限（没有找到受支持的办法，所以这句提示一直都在）。
- **MinerU 的修复不管用时，旁边的「⋯」里还有别的路。** MinerU 卡片出错时（以及在设置里安装暂停时），唯一的修复按钮旁多了一个「⋯」：「换成 basic 档」（手上的档位不是 basic 时才有）、「卸载后重装」（确认一次后先卸载，再在同一个位置、同一档重新安装，要全部重新下载，磁盘上要留出和新装一样多的空间；那里如果还留着不是 StudyHub 创建的文件，会装进里面新建的「StudyHub-MinerU」文件夹；卸载失败时对话框里会说原因，不会开始安装）、「安装到其他位置…」（修复按钮本身就是换位置时不重复）和「查看安装日志」。同一个修复失败两次后，会有一句话指向这个菜单。功能查找里新增「卸载 MinerU」和「换 MinerU 档位」。未验证：没有真正安装、卸载或重装 MinerU（用假的应答测过，菜单和「卸载后重装」在真实浏览器里测过）。
- **MinerU 配置文件夹的权限就地修好，不再让你换位置。** MinerU 读不了配置文件夹里的文件、或认为它们不够私有时，卡片会说是哪个文件、安装位置没问题，唯一的按钮在安装过程中是「修复权限」（从停下的那一步接着装，已下载的不会重下），装好之后是「修复权限并重启」。本机服务因为配置文件夹权限不对而没能启动时，也先给「修复权限并重启」，「换位置」退到旁边的次要按钮。现在每一步安装和每次启动服务，都会把这个文件夹里已有文件的权限改回正常（Windows：继承文件夹的权限，只有你、系统和管理员能用；其他系统：文件夹 0700、文件 0600），每次最多处理 2000 项；Windows 上只改需要改的项，链接和有多个名字的文件不动；这样的文件权限不对时，卡片会说有几个没动、这次修复不完整。只在 StudyHub 自己装的 MinerU 的配置文件夹里这样做：你自己装的 MinerU，StudyHub 不改任何权限，只说它读不了自己配置文件夹里的哪个文件，并给「重新启动服务」和「发给主会话」；发给主会话后，它会先让你点「重新启动服务」，要改权限也只改那份 MinerU 自己的配置文件夹，并且先问你。修复后还是不行时，卡片会直说，并指向「发给主会话」。未验证：没有真正安装 MinerU（权限修复是在临时文件夹里用真实的、访问列表被弄坏的 Windows 文件测的，其余用假的 MinerU）；MinerU 具体检查哪些文件、学习者电脑上那些空访问列表是谁写的，都没有对照 MinerU 的源码确认。
- **选了哪个 MinerU 档位就装哪个，没装完的安装也一样。** 以前没装完的安装即使你在「更多」里选了另一档，也还是按旧档位继续。现在那里选的档位优先；没选时，修复沿用没装完那次的档位，再往后是已装好的档位、方案里的档位。给没装完的安装选了另一档时，唯一的按钮变成「改装 basic 档」（或 standard），并用一句话说保留什么：程序和 Python 那几步已经装完的就保留，只换模型。未验证：没有真正安装 MinerU（用假的 MinerU 测过：没装完的 standard 在同一个文件夹里改成 basic 接着装，只下载了 basic 的模型）；旧档位的模型会留在磁盘上，直到卸载。
- **任务卡片在这次出题自己有进度之前，说的是「最多还要多少」。** 出题的任务卡片原来用出题前估算范围的中点，现在用这个范围的上限，并写明：「预计最多还要约 3.3M tok（出题前估的上限）」，下面一行「已用 1.1M + 最多还要约 3.3M ≈ 最多共约 4.4M tok」。出了足够多的题以后，数字照旧改按已跑的进度估算，只有当它比这个上限高出四分之一以上时，旁边才写「出题前估最多 …」；低于上限时只有一个数。首页和草稿页说的是同一个数。创建题组页仍显示整个范围。未验证：没有用真实的模型试过；这个上限对有的任务还是偏低（有一次 197 题的任务按进度折算约 1000 万 tok，出题前的中点只有 450 万），所以实际用量仍可能超过它。
- **任务页说明了模型和推理档位会改变用量。** 在「即时控制」里，可以改模型或推理档位的出题任务多一句「模型和推理档位会明显改变用量。」，悬停看细节：出题前的估算只在任务开始时按典型用量算一次，不随推理档位变化；推理档位调高、或换成想得更多的模型，会多写 token，实际用量可能超出估算，包括它的上限；在这里做的改动从下一次调用生效，不会重新估算。没有模型或推理档位可调的任务和已经结束的任务没有变化。未验证：没有在真实的任务上试过；这些话依据代码里估算的做法（估算不读推理档位），不是量出来的每档多用多少。

这一版发布前没做的检查：`main` 没有在体验通道上真实使用满一天，也没有用真实学习库和真实模型走一遍；这些改动只用自动测试和内置的假模型验证过。MinerU 的权限修复用真实的 Python 和真实的 Windows 权限在临时文件夹里试过，没有在真实安装中试过；把出错的本地工具发给主会话，没有在真实的 DSH 主会话里试过；任务卡片上的用量上限没有和真实任务对比过，实际用量仍可能超过它。npm 的 `latest` 标签另行更新，以发布页上的版本为最新。

## 4.7.0 — 2026-11-10

- **搜索现在可以只输入一个汉字、假名或韩文字。** 在笔记页搜题目、或让主会话在资料里搜「熵」这样的单字，会得到结果而不是一句英文报错；全角字母和数字也能匹配普通写法。单独一个英文字母或数字仍然太短，会给出清楚的提示。未验证：笔记页在真实浏览器里的表现。
- **用了提示才答对的题，现在会更早回来。** 选择题和填空题答对时如果用过提示，按「勉强答对」记录，答案下面那一行也会这样说。没用提示答对、或答错，安排和以前一样。未验证：没有用真实学习记录在界面里试过；只在测试里核对了评分、下次间隔和那一行文字。
- **某个页面画不出来时，不再连侧栏一起消失；报问题时可以复制一段诊断信息。** 出错的页面会显示提示，带「重试」和「复制诊断信息」，侧栏和顶栏还在，可以直接去别的页面。同样的按钮也在「设置 › 关于与更新」里，点「看看会复制什么」可以在复制前先读一遍。这段文字只有 StudyHub 版本、界面语言、页面、出错类型、程序自带的报错短句（别的报错内容只写字数，不复制）、出错位置的函数名、任务类型和状态、资料/题组/题目的数量，以及实验性功能是否开启；DSH 版本请自己补上。转换失败时显示的原因里，形如 API 密钥的字符串现在也会被去掉。未验证：在真实的 DSH 窗口里遇到真实的页面出错；DSH 桌面端的剪贴板；看板画在页面保护之外，暂时没有这个新提示。
- **草稿页会指出换了说法、其实问的是同一件事的题。** 草稿里一道题和本草稿或同一课程已发布题组里的同类题很像时，它那一行开头写着「与《题组》第 12 题相似」（题组名太长时只截短题组名）；点开这道题就能对照读到相似的那道题。只是提醒：两道题都会保留，保存和发布照常；后台还在改这份草稿时不重复检查，改完再查一次。同一知识点的选择题和填空题不会互相标出。未验证：在真实的 DSH 侧栏里和作者自己的学习库上的表现（只用测试和合成题目检查过）；没有归入课程的草稿会和所有未归入课程的题组比较，某一章的草稿只和这一章（及其下级）比较、不和同课程的其他章比较；用很小的英文词表合成的 500 × 3 000 题在开发机上要 0.25–0.6 秒，机器忙时接近 1 秒；0.72 这个相似度门槛会不会把学习者认为不同的题也标出来。
- **「复制提示词」、骨架图示的复制按钮和译文的复制按钮现在复制的是正文。** 之前点这几个按钮，剪贴板里是一段程序代码，而不是提示词、图示文件或译文。未验证：在真实的 DSH 窗口里逐个点击并粘贴查看。
- **整本复习全书可以存成一个离线能打开、打印也干净的页面。** 在「更多 › 导出…」里新增「整本书（.html）」按钮，不用装 Pandoc，就把整本书（封面、目录、查找页、每一章）存成一个文件：脚注带编号、放在各自那一章的末尾，打印时每章从新的一页开始，公式照常显示，按钮上写着约多少页 A4。发给别人之前勾上「整本书页面不含原文引文」，逐字摘自资料的原文（脚注和答案卡的概念）就会去掉，出处（资料名）留下。未验证：资料名里若自带结束引号，出处会被多切一截（只会少留，不会漏出原文）；只用 Chromium 的打印模拟看过分页，没有真的打到纸或 PDF 上；没有试过几百页的大书，页数估计也没有和真实打印比对。
- **总是答错的题，在错题本里会标上「顽固」，点开这一行就有补救的办法。** 一道题累计答错 4 次，或最近 5 次作答里答错 3 次以上（即 5 次的 60%，不满 5 次时也这样算），「待巩固」和「已订正」两个视图里都会给它一个小小的「顽固」标记，只看你的作答记录，不调用模型（顺带通过的前置题不是你答的，不计入）。最近 5 次作答全部答对后标记就会消失，答对一道题永远不会让它变成顽固题。点开这一行，有四个别处已有的办法：交给后台修题、补一张前置小卡、发给主会话（只讲这一道题）、暂停此题（之后可以撤销）。收起的一行不多任何按钮；列表上方的「顽固」可以只看这些题；一轮练完，如果有这样的题，结果页会用一句话告诉你，并给一个链接，直接打开错题本、只看这几道；这两个数可以在「设置 › 练习」里改。未验证：没有用真实的学习库和真实模型在界面里试过；标记、筛选、结果页那一句、设置、发给主会话的文字和找功能只在服务端渲染的测试里核对过，每个办法之后的提示用假模型对照服务核对过。待巩固的题超过 1000 道时，页面只读取前 1000 道，所以筛选按钮上的数字是已读取部分的数量。4 次和 60% 的默认值没有用真实数据验证过。
- **任务运行时，面板不再每 2.5 秒重新取一遍整个学习库。** 转写、出题这类长任务在跑的时候，任务卡、任务页和侧栏的数字照样每次刷新，但面板现在只取正在运行的任务的进度；只有看得见的东西变了（任务开始、暂停、结束或写入草稿），才重新取整个学习库。在测试学习库上，一个 10 分钟的任务从 241 次整库读取（83.4 MB）降到 2 次（合计 8.0 MB）。未验证：没有在真实的 DeepSeek Harness 窗口里、也没有用真实的长任务测过；只在预览宿主上用模拟任务核对过。
- **复习会排在课程考试之前。** 课程有将来的考试日期时，作答后的下次复习不晚于考试日，考试当天 0 点起就会出现。保存一门课的考试日期时，这门课已经排到考试之后的题会分散提前到考试前的几天，最容易忘的先回来；考试日期是这个版本之前填的，要在「设置 › 导入、计划与备份 › 间隔复习 · FSRS-6」的「考前对齐」旁点「现在对齐」（默认打开，只有课程有将来的考试日期时才显示；课程的考试日期下会写还有几道题在等）。作答后的说明里会写「考试当天或之前先回来一次」。只改复习日期，记忆估计和掌握程度不变。删掉考试日期或关掉「考前对齐」，原来的日期会回来。考试当天作答的题会排到考试之后。考试日过后，新的作答照常安排；提前了还没作答的题仍然到期，直到作答，或在设置里恢复原来的日期。开关旁写着未来 14 天每天大约多几道、少几道。口试模拟和示例课程也改用和练习相同的复习设置（重点题回来得更早，考试日期也算数）。只提前至少作答过一次的题。未验证：真实学习库上的效果、每天实际会多出多少复习量，以及在运行中的应用里实际点一遍。把题组移到另一门课不会重新对齐，办法是在设置里点「现在对齐」或「恢复原来的日期」。
- **选择题、填空题和自评的练习题，用时估计不再把你离开页面的时间算进去。** 练习题开着时，如果你切到别的标签页或把窗口最小化，从开题到作答的用时现在会扣掉这段时间，所以学习用时估计和备考教练的速度检查不会再被中途休息拉长。页面仍在屏幕上、只是被别的窗口挡住或在旁边时，仍算作答题时间。练习评分和下次复习日期不受影响。未验证：没有在真实浏览器里打开页面试，只测了计时的算法和记录下来的用时。
- **题目引用的那一页有图时，现在多了一个「看原页图」按钮。** 揭晓答案后，它就在「引用与来源核对」下面，点一下就打开这份资料并直接显示原文件的这一页，不用再在资料窗口里点两三下。只有当题目引用的页里有图、而且这份资料还留着原文件时才出现；显示的是整页，不是裁出来的图；有几页都有图时先打开第一页，其他页用原页预览里的翻页按钮去看。未验证：在 DSH 桌面端里用真实的扫描书或转换过的书。
- **每门课可以有最多 12 条自己的出题守则，这门课以后每次出题都会照着来。** 每条一句话、不超过 200 字，比如「题干要自带情境和条件」。提取知识点、确定答案、写题和独立验收都会收到这些守则，出题前的「预览生效要求」里也单独列一行；从选中的一段原文出题时用题组所属课程的守则，用量估算也算上了守则。练习时在「修题」框下面或 👎 的标签旁点「设为本课守则」，确认框先写明是哪门课、要加哪几条，确认后才保存。在课程设置的「更多设置 › 出题守则」里可以看、改、删，「找功能」也能搜到。改了守则之后，按旧守则审阅过的草稿走审阅发布时会重新审阅，点「发布并开始练」则把这些题标为未自动审阅。普通出题的验收步骤以前收不到这次出题的其他出题设置，现在也带上了。未验证：守则能否让题目变好；在真实的 DSH 窗口里配真实模型；案例卷不带守则；上级课程的守则不会传给章节，章节的也不会传给上级课程；草稿的后台修题仍按草稿生成时的守则来写，之后走审阅发布会再审一遍。
- **「复制诊断信息」现在还会带上本次使用的几个速度数字。** 除了版本和页面，复制出来的文字会写明：切换到各个页面花了多久（从换页到第一帧，不含离开动画）、页面出现了多少次超过 50 毫秒的长任务、学习库每次更新的数据有多大、应用花了多久，这样「很卡」的反馈就带着事实。这些数字只存在内存里，关掉 StudyHub 就没了，不保存、不发送，除了你复制的这段文字，别处都看不到（可以先点「看看会复制什么」读一遍）；里面没有标题、文件名、正文或题目。DSH 窗口不提供长任务统计时，这一行会写明，而不是显示 0。未验证：在真实的 DSH 窗口里（包括它的 webview 是否提供长任务统计）；很大的学习库上的数字。
- **本地 PDF 转换、本地转写、电脑声音直采与检索扩展的安装和启动报错，补齐了常见 Windows 原因识别，并统一提供「复制诊断信息」与「发给主会话」。** MinerU 启动失败或超时时保留服务自身的错误日志，只按这一次启动写下的内容判断原因（日志里更早的报错不再左右结果），没能把配置文件夹设为仅自己可用时会在安装日志里写明，识别主目录无写入权限和 Windows 路径过长并提供「换位置」；Marker 在检测到 Python 3.14 及以上时提前提示安装 Python 3.12，能分清依赖包编译失败和网络中断，识别 pip 的 Windows 长路径报错，并在 Python 版本本身没问题时直接说明不是版本问题、建议「发给主会话」；本地转写引擎在检查阶段读取子进程的错误输出，以识别缺失的 VC++ 运行库（英文 Windows 的提示也能识别）；电脑声音直采组件兼容运行库横幅输出并识别编译时的权限与长路径问题。上述卡片与检索扩展出错时，都能在同一行「复制诊断信息」（可先展开看看会复制什么，复制不了时直接选中文字）或「发给主会话」；两者都会去掉密码、令牌和密钥、网址里的账号密码以及用户目录里的用户名，长日志只保留结尾。本地转写的「发给主会话」会先问你是否改用云端转写，再处理录音。未验证：MinerU 配置文件夹的权限设置没有在真实 Windows 电脑上试过；Marker 在 Python 3.13 上可用的现成安装包没有到 PyPI 核对；没有跑过真实安装。

这一版发布前没做的检查：`main` 没有在体验通道上真实使用满一天，也没有用真实学习库和真实模型走一遍；这些改动只用自动测试和内置的假模型验证过。安装相关的改动没有在真实安装中试过：Windows 上 MinerU 的文件夹权限这一步、Python 3.13 上的 Marker、诊断信息的复制按钮，都没有人工检查。npm 的 `latest` 标签另行更新，以发布页上的版本为最新。

## 4.6.2 — 2026-11-09

- **同时导入多份 PDF 会自动排队并显示动态预期完成时间。** 一次拖入或连续解析多份大体积、扫描版 PDF 时，后续文件会自动排在当前占用本机引擎的任务后面依次解析，不再因本机解析服务繁忙或尚未就绪而在卡片上弹出晦涩的英文报错代码；服务刚启动还在加载模型时也会自动等待并继续，任务卡片还会实时刷新剩余预计耗时与预计完成时刻。未验证：在真实大型扫描版 PDF 占满本机内存或显存的极端硬件压力下的端到端表现。
- **后台非出题任务不再在首页误显示为「正在生成新题组」。** 建立本地检索索引、安装本地解析工具或生成课程大纲、讲义、笔记、教练分析等后台任务运行时，首页顶部与首次引导不再把它们误判为「正在生成『新题组』· 正在出题」，紧凑任务卡片也会如实展示任务自身的标题与阶段进度（如「建立检索索引 · 正在建立索引 135 / 415 页」）。未验证：第三方扩展注册的自定义后台任务在所有页面入口下的文案表现。
- **建立检索索引时，待处理页面会分批整理，每批最多八页。** 少量更新使用更小的批次，每批完成后保存进度，中断后可继续。请在设置中更新检索扩展并重启 DSH 以启用。未验证：不同电脑上大型中文教材的速度与检索质量。

## 4.6.1 — 2026-11-09

- **课堂实录会持续提交长段讲话，结束时等本地识别收尾。** 连续讲话约 15 秒会保存一段定稿，尾句会保留；电脑声音组件中断会暂停实录并显示原因，检查设备后可接着录。本地识别收尾长时间没有进展时会提示仍在排队的音频时长，并提醒尾段可能尚未定稿。未验证：真实网课的识别准确率、各类声卡和蓝牙设备切换。
  - **本地转写可选速度档和质量档。** 保留 SenseVoice Small，新增 Whisper large-v3-turbo int8，卡片显示大小和运行负担，可分别安装、继续下载和删除；新实录使用所选模型，接着录保留原模型。质量档搭配修复中文漏字的识别引擎，80 秒连续合成语音已完整保存。未验证：真实网课的准确率、中英混讲和普通笔记本性能。

本补丁为课堂实录缺段问题即时发布，尚未经过体验通道完整一天的实际使用。已用真实本地引擎验证中文合成语音，覆盖 80 秒连续输入。真实网课、中英混讲、普通笔记本性能及声卡和蓝牙设备切换仍未验证。本次更新 GitHub 下载，npm latest 仍为此前发布的版本。

已知问题。识别器断开并正在重连时立即结束，缓冲中的声音仍可能无法转写。这条既有恢复路径继续跟踪，本次已处理正常运行的本地识别器收尾时未完成的音频。

## 4.6.0 — 2026-11-08

- **待办看板新增「今日」视图，与「全部待办」「归档」并列切换。** 「今日」汇总已接受的今日行动、今天截止或已逾期的卡片，以及排在今天做的卡片（新增「排在哪天」日期），当天勾选完成的卡片保留划线展示至当天结束，支持随手记一条或一键把未排期的待办排到今天；当有进行中的备考计划或今天有未完成事项时，打开应用会直接进入「待办 → 今日」。未验证：不支持 HTML5 拖拽事件的纯触屏移动浏览器上的拖入排期（点击未排期待办和卡片菜单排期在所有端可用）。
- **「今日」视图新增上午 / 下午两段（显示 `N 项 · 约 M 分钟`），只排顺序而不改动备考计划或今日行动预算。** 新接受的学习任务按计划顺序先填上午至每日预算一半左右再放入下午，卡片显示来源标签（`备考计划` / `错题` / `自己加的`）及预计分钟数（手动添加且无预计时长的卡片不显示），两段底部均可直接加卡，并支持拖拽、卡片菜单或 `Alt` + 方向键调整顺序，分段与排序在跨天后自动失效。未验证：不支持 HTML5 拖拽的纯触屏移动浏览器上的拖动排序（卡片菜单中的「移到上午 / 下午」与「上移 / 下移」在所有端可用）。
- **安装指引写清了下载哪个文件、粘贴哪条路径。** 下载完整主包，保留未解压的 .tgz，不用合并组件包；在 DSH「添加插件」填文件本身的完整绝对路径。指引提供 Windows 示例，并说明证书报错时如何改用本地文件安装。未验证：原反馈者的桌面环境与证书配置。
- **待办看板「今日」视图顶部新增「今天的重点」条。** 汇总展示备考计划今日章节或知识点、当前最薄弱知识点及错题数、到期复习题数与「今日行动」计划分钟进度条，悬停或聚焦可通过 Tooltip 查看各项数据来源，无重点与到期数据时整条自动隐藏（#857）。未验证：已专注分钟数展示待 S4（#858）接入。
- **待办看板「今日」视图新增手动专注计时与专注记录。** 点击卡片上的「开始专注」才开始倒计时（默认 25 分钟番茄 / 5 分钟休息，可通过「改时长」调整），计时与暂停状态保存在本机 `board.json` 中刷新或切页后自动恢复，支持桌面侧边栏、全屏专注与窄屏吸底条，完成或「补记一段」后将分钟记入卡片实际用时（上限 240 分钟）并支持修改、删除与随卡片撤销（#858）。未验证：「学习统计」页专注柱状图与按日汇总待 S5（#859）接入。
- **「学习统计」页新增「专注时长」面板。** 按本地自然日（而非 UTC）汇总近 7 天每日专注分钟柱状图并复用统一图表悬停提示，展示今日每段专注记录（时间、卡片、分钟数）并支持内联修改、删除与撤销，合计分钟数与「待办 → 今日」实时同步，标题旁 `?` 说明仅统计手动开始的专注且数据只保存在本机，无记录时折叠为一句话提示（#859）。未验证：跨零点停留时不点「刷新」自动滚动 7 天坐标轴。
- **待办看板「今日」侧边新增「备忘」便签列。** 备忘以 `kind: "memo"` 保存在 `board.json` 中，直接复用看板现有的 `board.card.*` 读写、归档恢复、删除与撤销，按时间倒序展示并支持长文字折叠与内联编辑；默认一直保留显示直到归档，也可可选挂到指定日期（仅在该日「今日」显示），通过侧边「`+ 新备忘`」或顶部「`记一条`」均可随手记录（#860）。未验证：备忘卡内的复杂 Markdown 富文本排版（备忘按纯多行文本展示）。
- **待办「今日」视图 — 备考计划接下来几天 (#861)**：「今日」侧边栏新增只读「备考计划 · 接下来」卡片，直接读取 `periodPlan` 与按周备考计划接下来 2–3 天的排期（含休息日、整套模拟卷及考试日当天/之后为空的边界）并提供「打开备考计划」入口；尚未建立计划时仅显示一行「建一个备考计划」入口，窄屏下自动折叠进「更多 · 备考计划」。未验证：无头 Chromium 之外的真实 DSH 桌面宿主窗口缩放表现。
- **学习库分片写入改为临时文件原子替换并校验残留分片内容。** 新分片不再忽略已有同名文件的 `EEXIST` 直接放行，而是先核对已有未引用分片内容是否完全一致，不一致或半截残留时一律通过 `.tmp` 临时文件写全后再原子替换，避免中断残留导致的「当次假成功、重启报损坏」；已被清单引用的损坏分片仍保留现场并阻止覆盖保存（#839）。同时修复了高缩放比下向上翻转菜单贴边高度计算偏移，隔离了 QA 浏览器演练的独立 `dist` 构建产物，统一了侧边栏跨组拖拽落位边界，补充了考前冲刺缺样卷提示语义标记，并修复了时区、菜单、练习续作与顶栏多宽度巡检的验证基线漂移（#840）。未验证：操作系统级断电掉盘（超出 Node 提交阶段故障注入范围的底层文件系统日志丢失）以及 Linux 环境下的 Windows PowerShell 文件占用锁路径。
- **统一样题参考上下文链路，并新增非均分题型配额、模块化规则、零调用生效预览与实际请求追溯。** 案例分析题手粘样题现与实际提示词拼装及 Token 估算共用同一可调字符上限（`referenceLimits.chars`，默认 12,000、最高 100,000），不再出现前端放行后后台静默截断；重试回填、缺题补齐轮次、草稿修题、发布复审与续作合并全程保留样题选择、贴合度、用量上限、非均分配额与模块化规则，并在样题被删改时如实提示缺口、按要求摘要绑定审阅凭证复用（#851）。同时在创建题组「更多选项」中支持按独立题数设置非均分题型配额（含显式设为 `0`）、按关键推理/干扰项错因/开放题评分要点拆分模块化指令（保留只读安全底线不可关闭）、提供零模型调用的生效规则预览（`generate.preview`），并在「任务」页新增「实际请求」面板（`job.trace` / `job.trace.export` / `job.trace.delete`），默认折叠含答案蓝图阶段并在展开、复制或完整导出时记录不可撤销的解法暴露，防止已暴露题目随后计入「未见独立通过」（#852）。未验证：StudyHub 插件进程边界之外的宿主底层传输头与外部子代理外层包装提示词，以及超出当前进程内存保留窗口的历史任务原文恢复。
- **新增「考试教练」与三层独立能力证据核对（`#853`、`#847`）。** 在「更多 › 考试与统计」新增独立「教练」页面，支持四阶段可续接工作流（分析考察方式与范围边界、逐项确认代表样题外观/考察意图/核实答案及稳定选项 ID 错因映射、配置含 `0` 在内的非均分配额与考前压缩方案、编译出题并分开核对**资料覆盖**、**训练覆盖**与**独立能力证据**），并提供不凑数、保留大题小问层级与必需配图检查的严格同型模拟组卷核对；普通用户直接出题流程保持不变。
  - 已验证：自动化测试（`tests/exam-coach-853.test.mjs`、`tests/exam-coach-browser.test.mjs`）覆盖开放/实操变式保留与前置台阶边界、表面场景词反例过滤、三项独立确认与规则变更失效、样题展开解法暴露与近似题干识别、隔日（`≥12h`）与限时独立能力证据判定、严格同型组卷缺口核对及 Chromium 双视口交互。
  - 未验证：真实班级跨数周复习周期的长期考试成绩相关性实测。

## 4.5.1 — 2026-11-08

- **一键升级支持断线重试与断点续传，并按当前界面语言排版显示更新内容。** 从 GitHub 下载安装包遇到连接抖动时会自动重试并从已收到的位置接着下载；若网络暂时断开，已下载的部分也会保留，在报错提示旁直接点「重试升级」即可继续，无需再退回确认步骤，同时清楚区分超时、连接中断与网页状态码原因。升级窗口的「更新内容」不再因英文段落过长而截掉中文说明，而是自动选取与当前界面语言一致的一节、去掉重复的版本标题，并将列表与加粗重点排版展示，不再露出原始标记符号。未验证：在真实打包版 DSH 桌面端跨国弱网或代理抖动环境下的端到端断点续传。

## 4.5.0 — 2026-11-08

- **自定义学法支持分阶段推进：主会话讲解后回练习面板检验、达八成建议进下一阶段、随时切换阶段并按备考日期平静提示进度。** 自定义学法的每个阶段现在可限定各自的资料、题组或主题，开启带学时会自动装入当前阶段已有的题目，并由主会话在讲解告一段落后提示回到侧栏做检验题，不凭空现造无出处的题。场景题得分超过一半即算过检验并照常安排间隔复习，薄弱评分点可一键转成专项练习；未通过检验时提供手动点选的「带着错题回主会话」按钮而不会自动切走，记录中也如实区分「已检验」「未完成就前进」与「自报」。当前阶段达八成时首页主卡与学法卡会建议一键进入下一阶段，同时支持随时切去任意阶段并在未完成就前进时如实标注（补完达标后自动消除）；今日学习按「当前阶段新题 + 全部阶段到期与薄弱题」编排，并接上备考计划日期在每个阶段旁显示建议完成日、落后时只在学法卡平静显示一行提示（默认「课堂跟学」课程保持不变，#777）。未验证：在真实宿主聊天窗口与侧栏之间由在线模型连续讲解并切回做题的完整体感，需要在连接真实模型的交互式主会话中实测。
- **新增通用「动手任务」（`task`）题型与主会话静态验收。** 在出题、独立审阅、草稿编辑、JSON 导入、深度定制与间隔练习全链路接入跨学科通用的「动手任务」题型（编程、SQL、数学推导、实验设计、写作提纲等皆适用），不在应用内做编辑器、也不运行测试。每道任务卡包含任务说明、验收标准与默认折叠的参考实现：练习时点「在主会话里检查」（`task.check`）可把任务与验收标准发往主会话，约束助手只读学习者指定的文件、按验收标准逐条静态判定满足 / 缺失 / 有问题（含行号定位，最多指出 3 处具体问题，绝不替学习者改文件或给出改好的完整成品），并通过 `card.grade` 写回练习记录与 FSRS-6 排期；未完成前点开「看参考实现」会如实记为「看过答案」，点「写完了（自报）」会如实记为「自报，未验收」，已学过的任务卡到期复习时会温和提示「不看答案重写一遍」。未验证：真实 DSH 桌面宿主连接在线模型端到端执行主会话静态检查。
- **全局面试模式迁移为课程，学习流退役并保留只读历史记录。** 存储升级到 `v5` 时，曾处于全局面试模式或保存过岗位方向、JD、目标主题的学习库会幂等迁移为一门课程（`笔试 / 面试 · <岗位>` 或 `笔试 / 面试`），保留岗位、JD、重点知识点和「笔试 / 面试准备」学法；首页移除全局模式切换，口头模拟与选择题笔试统一按所选课程范围运作。「学习流」与自定义流程从侧栏、首页与功能导览移除，改由每门课的「学法」（`course.method.*`）与主会话「AI 带学」（`study.session.*`）承接；所有 `workflow.*` 写操作明确拒绝并给出替代说明，历史 `workflowSessions` 在「学习统计」、练习返回链接与看板引用中完整只读保留。未验证：真实 DSH 桌面端跨多年用户工作区的在线升级。

## 4.4.5 — 2026-11-08

- **阅读器和复习全书里，中文和英文挨在一起时不再紧贴。** 浏览器会在两者之间留出字体本身不给的那一点间距；文字一个字节都没改，所以划词复制、回到原文的引用、检索仍然逐字对得上。未验证：没有在真实的 DSH 窗口里逐页对比过，旧内核会忽略这条规则，照旧显示。
- **手动 QA 走查现在都从阅读器的「更多」菜单进入。** 它们打开「更多」，再选「阅读」/「原文」/「原始 PDF」、「学习工具」、「翻译…」和「显示设置…」，和用户的操作一样，不再按工具栏上已经挪走的按钮；打开的显示设置和翻译面板用「关闭」按钮关掉（按 Esc 会把下面的阅读器一起关掉）。顺带把这些走查真的跑了一遍，并补上了它们落后于别处改动的地方（首次使用页、侧栏「更多」里的待办看板、课程设置里的「更多设置」折叠、改名后的徽章类名），六个现在都能对着构建好的预览跑通。未验证：只跑了深色主题 1440 px（page-ask 另跑了 420 px，translation 另跑了英文浅色），没有覆盖所有主题和宽度。
- **界面里那套从未用上的毛玻璃底色已经从每个主题删掉。** 深色、浅色、OLED 和纸色主题里的两块玻璃底色、以及它更亮的那一层都不再存在，桌面、卡片和各个面板看起来和以前完全一样。未验证：删除后没有在浏览器里逐个打开四个外观主题看一眼。
- **浏览器冒烟检查不会再让卡住的 apt 镜像吃掉整个任务。** 它固定在 Ubuntu 24.04 的镜像上跑，安装 Chromium 系统库这一步单独限时 3 分钟、失败后重试一次，apt 也被设成连接 20 秒没动静就放弃；镜像卡住时失败的是这一步，而不是一直等到 10 分钟的任务超时。两次都失败时运行页会给出一条警告，红色的测试步骤就能和真正的回归区分开。这个检查仍然不阻塞合并。未验证：没有从本分支实际跑过 CI（工作流只在 GitHub 上运行），镜像固定、步骤限时和重试是通过阅读工作流和读取它的测试来核对的。
- **一个以小数开头的标题不再打乱整本书的章节。** 用 1—1、1—2、2—1 这样的编号分节、又只有一个像「1.5 亿的规模效应」这样的标题的书，仍然按书名自己的标题分章，不会再退回一页一章。未验证：主人那本 513 页的书本身，以及应用里列出章节的页面——这里只跑了标题规则和它的测试。
- **出题任务可以按 token 封顶，不再只看时间。** 在「花费」里填一个上限后，运行会在下一次会超出上限的调用之前停下，已经通过的题全部保留，   卡片会说是哪个预算让它停的，并给出「接着做」——和用时到上限时完全一样。不填上限的任务和以前一模一样。被预算停下的任务在任务列表和卡片里会说是预算（不再被说成用时到限），中英文都有。未验证：没有对真实服务商跑过，   所以真实运行超出上限多少（上限到达时已经在飞的那几个调用）没有测过；复习全书 / 补题的预算仍按轮检查，这次没动。
- **书末的附录现在单独成章。** 用 1—1、1—2 这样分节的书，最后一章的本章提要、操作题之后出现的附录、索引、参考文献会算作书自己的章节，最后一章到那个结尾块为止，不再一直占到全书最后。未验证：主人那本 513 页的书本身，以及应用里列出章节的页面——这里只跑了标题规则和它的测试。
- **MinerU 转换的测试在慢机器上不会再误报失败。** 测「开跑前服务是好的」时，测试会先把第一个转换窗口停在结尾，读完任务卡再放行，所以这条预检记录不会和已经跑完的窗口抢时间；放行之后，卡片仍要显示「窗口确认服务在跑」这条更晚的证据。未验证：本机没有复现慢机器上的失败（需要慢到 400 毫秒的假窗口先跑完）；改为在本地把整个测试文件连跑了六次。
- **用 0–5 键评分时，被按下的那个按钮会亮一下。** 键盘作答后，对应的评分按钮短暂显示按下状态，这一下有没有按到看得见；每个按钮的快捷键改成悬停或聚焦时出现的气泡说明，不再是触摸屏上永远看不到的浏览器提示。未验证：按下状态在肉眼看来是否够明显（浏览器测试只检查了类名，没有看画面），气泡也只在桌面窗口里看过，没在触屏上试过。
- **复习时看不到任何变化，但代码在合并前会先核对形状。** 新增一个可选的检查（`npm run typecheck`）：它读第一批纯函数模块依赖的形状——一个任务的记录、资料页拿到的快照、页面发出的操作——对不上时直接报出来，不必等到运行时才发现。它只检查第一行写了 `// @ts-check` 的文件，目前不在 `npm run verify` 里，所以不会单独挡住发版。未验证：只检查了第一批模块（七个文件，界面和宿主都没有检查），而且检查用的是单独安装的编译器，不是 npm 装进项目里的开发依赖，因为在这里安装会写进共用的 node_modules。
- **旧版导入的书只显示其中几页时，不再按这几页重新分章。** 只有整本书都在时（书的记录说是，或这些页自己写明的总页数都齐了），才按全书重读章节；只选了几页就沿用存下来的章节，不会拿这几页造出新的章节。未验证：早期版本真正导入的书库（这里的记录是测试里造的），以及应用里显示章节的页面——没有跑应用。
- **安装说明现在说清 StudyHub 的三个名字分别是什么，以及最新版本在哪里。** 产品名（StudyHub）、DSH 实际安装的包名（`@ericwang1358/dsh-daily-flashcard`）和源码仓库（`dsh-web-studyhub`）在安装说明顶部用一张表列出来，中英文都有；两份 README 的安装步骤旁也写明：GitHub 发布页才是最新的渠道，npm 上的 `latest` 可能落后于它，请从发布页安装 `.tgz`。发布清单里也加了对应的一项。未验证：npm 的数字用 `npm view` 看过一次（npm 上是 4.3.3，发布页是 v4.4.4）；没有往 npm 发布任何东西；新加的检查只确认这三个名字和发布页被提到，不核对任何版本号。
- **有任务在运行时，恢复备份会提前说清楚。** 恢复区会告诉你学习库里还有任务在跑，并给一个「查看任务」按钮打开它；在任务结束或被停掉之前，替换按钮是灰的；确认框里也会说明，万一服务端仍然拒绝，错误行上同样有「查看任务」。未验证：没有在真实运行中的任务下，在浏览器里走一遍被拒绝的确认框。
- **定制方案的粗估改成区间，不再只给一个偏低的数。** 刚开始描述一个定制方案时，读取量显示为一个区间：低端是原来的估算，高端是按资料语言实际计的消耗   （中文约每个字 0.6 token 而不是 0.25，英文约 0.3），所以中文书不会再被低估大约两点四倍。调用次数不变。未验证：这仍是从所选章节字数推出来的估算，   不是真实运行的结果，这个区间也没有对真实模型的用量核过；按规矩不显示价格。
- **横向滚动的条带现在会提示还有内容在屏幕外。** 窄面板里的设置分类、任务页的筛选条和两侧标签条、看板的列、以及学习脉络的站点条，只在确实还有内容的那一边渐隐，不用再猜藏起来的列表后面还有没有东西。未验证：只在浏览器里实际看了设置分类这一条，另外四处靠标记测试和同一个钩子验证，没有逐个用眼睛看；也没有在触屏上试过。
- **任务里的「题数」和「还要约 N 题」不再像同一个数字。** 磁贴数的是对计划目标的题数，运行下面那行数的是还没有题的小节，两个数加起来不等于计划。   现在它们各自说明自己是什么——磁贴悬停时说，那行在句子里写明——不用你自己去减。未验证：文案只在控制台的渲染结果和中英文里核对过，   没有在真实的 513 页运行里点过。
- **错题页在打开分组之前，先让你看见错题分布在哪。** 列表上方多了一条横条，按你选的「按题组 / 按主题」把错题分段，每段里写着这一组的名字和题数（用弱点色的淡色调），其余的在悬停或键盘聚焦时用气泡说明；点一段就把列表收窄到那一组，和「只看这个题组」一样。错题满 10 道才出现。未验证：只在浏览器里看了一个宽度下的「按题组」；按主题、空状态和超长图例只做了渲染测试。
- **校对回复被输出上限截断时，已经写出的修正常不再丢失。** 模型在 corrections 列表中间停住时，写完的那几条会留下并照样逐字核对后再应用；   只有一条都没救回来，才会重新问整段。未验证：用人工写的截断回复验证，没有用真的撞到输出上限的模型跑过，节省量也没有在真实录音上量过。
- **章节变了的定制方案，现在在课程页上就说得出来，而不只在主会话里。** 方案点名的章节在资料里找不到时，「你的定制」会说有几章，并给出一个按钮， 回到主会话重新选这几章；费用照旧只算还在的那些章。未验证：在浏览器里按 1280 宽中文深色和 420 宽英文浅色看过，没有在真实被重新转换过的书库上试。
- **估算现在向整台机器学习，跑完的复习全书 / 补题也会教它。** 以前纠正是按学习库记的、而且只记不带计划的运行，所以新书从零开始，最贵的那种运行一条都没记。现在机器上的一份记录（与 token 账本放在一起）会收下每一次跑完的运行；分好几轮的运行，按第一轮的实际用量对照第一轮的估算来学。某个学习库以前按库记下的内容会被带过来一次（旧文件原样保留，机器上的记录不写文件夹路径）。两个 StudyHub 窗口同时写也不会互相覆盖，损坏的记录会被另存一份而不是悄悄清空。未验证：全新的机器仍要三次跑完才让某一阶段动起来；不同模型的运行目前一起算。
- **估算现在把模型作答前的思考算进去了。** 以前是照应用自带样例题的篇幅去估模型会写多少，而会思考的模型实际写出来的多得多。跑完的任务现在会记下每个阶段每次调用写了多少（分好几轮的任务记第一轮）。这台机器已经学到纠正的阶段沿用那个纠正，里面已经含了思考；还没有纠正的阶段，上限按量到的每次调用写出量算，什么都还没量到时按真实 513 页一次运行里会思考的模型的写出量（每次调用的第 90 百分位）算，下限仍是样例估算。这时数字后面标明（含思考），生成详情里各阶段的预计区间也和这个总数对得上。未验证：这台机器上要跑完三次才会让某个阶段动起来；不同模型的运行目前一起算。
- **生成总纲前的确认页现在除了读多少资料，也写明模型要写出多少。** 一个区间把读资料和模型要写出的量加在一起，并说明提示词另计、不在里面；以前只报资料，看起来就像一次昂贵运行的全部成本。写出的量里算上了每次读资料调用的思考（真实 513 页一次运行里平均约 7.1k），并标明含思考；复习全书的第一步会说自己只是第一步。未验证：提示词仍未计入，7.1k 只来自一个模型、一本书。
- **主会话不再说“定制方案的部分只记在方案里”。** 复习全书的构建已经会按方案勾选的部分来做，所以那句“现在的构建不能单独省略某一部分”是错的； 那句话和守着它的开关都删掉了，别处不变。未验证：没有可见变化，所以没有在界面上逐一看；消息列表由 apply 自己的测试覆盖。
- **每门课现在都有一份学法：这门课该怎么学，拆成阶段写清楚。** 课程设置里用几行显示学法的名字和阶段；没动过的课用默认的「课堂跟学」，也就是现在的流程（导入资料、按批练、到期复习），所以什么都没变。点「改学法」才出现一个小表单，可以改阶段名、每个阶段的过关宽严和可选的目标日期，整份保存；自己的学法可以恢复默认。主会话知道学法这回事，读课程时一起读到，只在你要求时才改。未验证：阶段的拖动排序、「也可以」提示和首页那一行是后面的切片。
- **学法卡会标出这门课走到哪个阶段。** 当前课程的学法卡在那一阶段旁边标「现在」，读的是学习者自己的库，不调用模型：有资料就算走完「导入资料」，「出题，按批练习」按它的过关宽严够了才算走完（默认是这门课的题答对八成），之后停在「到期复习」；自己编过阶段的课按它自己的顺序量。阶段跟着首页快照一起读，主会话也看得到。未验证：讲解、检验、项目这类没法自动量的阶段，要等能手动换阶段的切片才会往下走。
- **首页会说你在自己学法的第几阶段。** 改过学法的课（你自己改的，或主会话帮你建的），课程进度下面会多一行「学法 · 第 N 阶段」和你写的阶段名，点一下打开课程设置看整份学法。用默认学法的课不显示这一行，首页和以前一模一样。未验证：这一行按答题数据读，每道题答过一次就算，不管对错；阶段答得够不够好是下一片的事。
- **主会话可以直接用一句话建一门自学课。** 说出目标（「准备 Java 后端面试」），它最多问五个问题，写出一份学法给你确认，然后帮你导入资料、出第一批题；   没有模型时它会明说现在还不能生成，但课照样建好。未验证：没有在真实的主会话里跑过，五个问题实际读起来怎么样没有核对；技能的形状、以及它点名的动作   是否都存在，是查过的。
- **没有资料也能先建一门课。** 「新建课程」表单里多了一行「手上还没有资料？」，把你刚输入的名字当作目标交给主会话：它最多问五个问题，写出一份学法给你确认，   再帮资料和第一批题。未验证：没有在真实的主会话里跑过，五个问题实际读起来怎么样没有核对。
- **学法卡会说这一阶段的检验怎么样了。** 阶段列表下面一句话：按这一阶段的过关宽严数这门课已有的题——松一点数答过的，适中和严格一点数答对的——再说还差几道就够进下一阶段（八成；严格一点要全部）。不会为了检验现出新题；一道题都没有的阶段会直说。未验证：场景题按最后一次的分数算，不按评分点；手动进下一阶段是后面的切片。
- **首页会在你自己学法的某一阶段答得够好时提一句。** 课程进度下面的学法那一行，在当前阶段按它的过关宽严够了的时候，多一句「够进下一阶段了」——和课程设置里学法卡上的数是同一个；最后一个阶段不提，用默认学法的课也不提。不调用模型，也不为检验现出题。未验证：这只是提示；手动换阶段是后面的切片，目前页面上没有按钮接着它。
- **窄窗口下，练习页两边留出边距了。** 在手机宽度（600 px 及以下），标题、下面那一行、题卡和评分按钮原来贴着屏幕左边；现在左右各留 16 px，和应用其他页面一样。未验证：在真实 DSH 宿主里用手机打开练习页。
- **「复习全书 / 总纲」的模型用量单独统计，已有总纲时整本生成的估算也计入模型写出的内容。** 在设置的「模型用量」里，整理总纲、清点资料与生成复习全书的调用会单独归到「复习全书 / 总纲」，不再混进「其它」；大课本已有总纲时点「生成复习全书」或选章估算，也会一并显示读资料加模型写出（含思考）的预计用量，不再只算读资料（#773）。未验证：真实桌面端会话下的线上模型账单核对。
- **其余手动 QA 走查现在也通过阅读器的「更多」菜单读取覆盖度、重命名、显示设置和翻译。** 覆盖度与多格式覆盖走查改为从「更多 › 掌握度与覆盖」读取提示而不再查找已移除的工具栏覆盖徽标，重命名走查从「更多 › 重命名…」触发，使用频率走查对「显示设置…」和「翻译…」先打开「更多」、保留工具栏上的「做这几页的题」，并单独关闭弹出的子对话框而不误关底下的阅读器。未验证：已在 Chromium 中文深色 1440 px 下跑通 rename、coverage-formats 与 usage-frequency 全流程及 coverage 的阅读器步骤，未遍历 `--all` 全部主题与宽度组合，也未改动 coverage.mjs 后续任务台步骤。
- **介绍站点新增双语「技术栈与架构」交互探索页。** 读者可从产品主页进入该页面，在深色砚台与浅色纸面两种主题下点选查看各功能组件与数据边界、五阶段出题核验与容错流程、实时调节目标保持率试算记忆间隔与掌握度变化，以及离线分片测试机制；关闭脚本时仍可完整阅读正文与源码链接。未验证：部署到外部公共静态托管服务后的线上访问表现。
- **建立检索索引、PDF 转换和本地工具安装在尚未唤醒对话会话时也会直接进入「任务」。** 四类不调用模型的任务定义（`retrieval-index`、`pdf-convert`、`marker-install`、`mineru-install`）在当前没有活跃对话 Agent（或独立运行 `StudyService` / 预览环境）时改由归属 `workOwner` 的进程内 `study-host` 执行器接管，不再因缺少会话而退回旧后台路径或报错提示需要先发消息；需要调用模型的任务仍严格要求已注册的活跃 DSH Agent，检索索引也仍可通过 `runtime.pilot.retrievalIndex: false` 切回旧路径。未验证：仅在自动化测试中用模拟索引、MinerU/Marker 进程与宿主替身验证，未在真实 DSH 桌面端冷启动及真实安装包下载场景下人工联调。
- **总纲页在未生成完的复习全书按钮下方直接显示知识点数、调用次数与预计 token 范围，并在开始前给出省额度建议。** 只要总纲里还有未生成的章节（包括「生成复习全书」和「生成全部其余章节」，以及 Markdown 等无页码资料），不用先点开「只生成部分章节」，按钮行下方就会显示要写的知识点数、预计模型调用次数和读资料加模型写出的预计 token 范围（不显示价格）；总纲页、大课本确认框、尚未生成全书的书页空状态和帮助文档也统一说明省额度做法：先只生成部分章节、把资料交给网页版 AI 生成后导入，或搭配 `opencode` / `commandcode` 这类套餐再生成整本（#708）。未验证：不同第三方套餐渠道在真实教材整本生成下的实际额度扣减。
- **出题的机械步骤现在可以选配轻量模型，同时保持资料前缀缓存命中。** 统一运行时的出题阶段现在会在发送前按 `stageRequest` 排好前缀，让规划、答案设计、写题和独立审阅共享同一段 `GENERATION_SYSTEM` 与原文前缀；「出题偏好」新增可选的「机械步骤轻量模型」，只把不共享原文前缀缓存的机械步骤（评估小节权重、轮内单题措辞修补、未过审题改写）路由到该模型，未设置或当前宿主未提供该模型时自动回退到出题模型，且修补后的复核仍走主模型。未验证：真实 DSH 桌面会话中各服务商的前缀缓存命中率与实测耗时——此处通过单元、网关、新旧执行路径路由及界面测试验证。
- **按章生成的复习全书在同长修改、章节改名移位和后续加章时保持同步。** 修改概念已归入其他章的章节或后来变成重复资料、样卷的章节时，更新会直接消掉过期提示并保留已写好的讲解；字数不变的正文改动也能识别；同时改名又移位的章节会按内容或页码重合度继续对上；新加章节时保留已有章节的样卷标记，只把未归位的样卷题对照新章。未验证：真实教材重新转换与浏览器里的真实模型调用——这里只跑了本地假模型自动化测试。
- **多轮出题在第 1 轮结束后就会立即更新用量预估，并按当前生成模型分别学习。** 整本书的长任务不再等全部轮次跑完才记录校准数据，切换生成模型时也不会让高消耗模型的历史带偏轻量模型的预估，且旧版未带模型标记的记录仍会继续生效。未验证：连接真实云端模型服务商跑数小时整书任务时的表现。
- **课程重点联动掌握度、出题补弱与全局学习者档案。** 课程设置与首页课程卡支持一键为「还没有题」的重点去出题，覆盖度视图新增「重点覆盖」，出题规划在不改动提示词缓存前缀的前提下优先覆盖缺题与薄弱重点，并支持在设置或主对话确认后保存自由填写的学习偏好，将偏好与实时派生的课程事实（薄弱点、重点进度、考试倒计时、显式公式写法）装入数据围栏供陪学、追问与主对话使用（新学习库整块省略）。未验证：真实模型下的提示词缓存命中率与长对话讲解风格表现。
- **每门课的「学法」现在支持增删排阶段、和主会话一起改学法，并在合适时机安静提示「也可以」用到的功能。** 在「课程设置」里点「改学法」，可以直接拖拽或上下移动阶段顺序、添加或删除阶段，并为每个阶段选择主要怎么学、过关宽严和最多两项「也可以」；点「和主会话改学法」则会把当前学法和补充想法填进主会话输入框，先商量调整再确认保存。在学法卡当前阶段以及每轮练习结束时，当前环境可用且还没试过的「也可以」功能会直接带入这门课对应页面，缺资料或题组时会用白话说明原因，已试过的功能则退居「已用过」不再打扰。未验证：桌面端宿主内与真实模型多轮对话改学法的端到端表现。
- **打通「一句话建自学课程」的双入口访谈、缺资料阶段提示、「AI 撰写 · 未核对」来源标注与首页「开始第 ① 阶段」主卡。** 在「新建课程」里点「自学目标（求职 / 考证 / 自学技能）」（或直接在主会话说出目标），主会话最多用五个选项问清情况、先展示灵活定制的学法经确认后再保存，随后导入或起草资料并生成第一阶段草稿，回到首页即可看到新课程、学法进度行与显示「开始第 ① 阶段」的主卡。自定义学法中缺少可核对资料的阶段会显示「还没有资料 · 导入，或请主会话起草」（默认「课堂跟学」课程保持不变）；经 `document.import` 或 `source.add` 导入的 AI 起草讲义会写入 `ai-drafted-unverified` 来源标记，并在「资料」页、出题选材、草稿、题组管理及做题引用展开处统一标注「AI 撰写 · 未核对」提示核实（#776）。未验证：在真实主会话模型下结合仓库作者个人 Java + AI 求职计划原件跑完一次端到端实时对话，需要在带模型的交互式主会话中实测。

## 4.4.4 — 2026-11-06

- **从本机文件转换的书，现在会记住那个文件当作原文件，不论多大，也能看原页。** 用本机文件选择窗选 PDF 转换（或助手用路径打开 PDF 并用 MinerU、Marker 转换）时，文件不再经过浏览器复制，转换完成后这本书就指向那个文件：没有大小限制，所以几百页、几百 MB 的教材也能留着原文件。阅读器里的「看原页」、「原始 PDF」和发给主会话的页面图，都只向应用要这一页，不会传整个文件。在阅读器里把某一页发给主会话时，消息会带上原文件的路径和页码，并说明图表、表格和公式要打开这个 PDF 的这一页来看，不要只信转换出来的文字。在「补全原文件」里，拖入或从浏览器选择的文件超过 40 MB 时不再只是被拒绝：对话框会说浏览器没法复制这么大的文件，并把你带到路径输入处；这么大的文件不会逐页核对文字，文件名和大小与转换时的文件一致就直接通过，否则要你确认。转换时记下了文件的书，对话框里有一键「使用转换时的原文件」。未验证：没有用真实的 MinerU 或 Marker 转换一本几百页的书，也没有在真实的 DSH 里试本机文件选择窗（只用了替身程序、一份 45 MB 的生成文件和预览页）；拖入或在浏览器里选文件转换的书（包括这个版本之前转换的所有书）没有路径可记，仍需要你填一次路径；加密的原文件（设了所有者密码的教材）、超过 2 GB 的文件，或带特别大图的扫描页，阅读器不会显示，会用一句话说明，也不会把它的图发给主会话（主会话仍可按路径打开这个文件）；大的 Word、PowerPoint 或文本原文件只留在原路径，阅读器仍显示提取出的文字。
- **阅读器现在一次只显示一章，500 页的书打开就能看，不再卡住好几秒。** 章就是「资料」行里「查看 N 章」列出的那些章（没有章节的资料按每 20 页一段来读）。目录列出各章，页收在章里面；底部有「上一章」「下一章」。去某一页的路都还在，而且会先换到那一章：目录和目录筛选、引用里的「回到这道题」、练习里回到原文、「查看 N 章」、上次读到的位置，还有文中查找——查找也会列出其他章里有这个词的地方，写的处数就是到那一章后找到的处数；回车和 Shift+回车会接着走到下一章，或回到上一章的最后一处。有 AI 目录时，目录里每一章的掌握度标记都在，从练习「回到原文」也会回到离开时的那一章。公式快滚到屏幕上才排版，读到哪里也不再在每次滚动时量一遍所有目录项。在一本真实的 513 页、25 章的书上（开发版，1280 宽）：最长一次卡顿从 9.1 秒降到 0.36 秒，总阻塞时间从 21.5 秒降到 0.66 秒，页面元素从 60,411 个降到 1,663 个。未验证：从「原始 PDF」切回阅读时落到那一页的章（测试里没有 PDF 文件）、学习者手动分的章、分章后的「翻译本章」、正式构建下的数字，以及新浏览器测试在旧阅读器上会失败。
- **阅读器的工具栏变短了：「AI 出题」「错题」「思维导图」，加上「目录」和「更多」。** 其余的都收进了「更多」，没有删：显示方式（阅读 / 原文 / 原始 PDF）、在文中查找（Ctrl/⌘ F 照旧）、翻译…、显示设置…、学习工具、掌握度与覆盖、AI 整理目录…、重命名…、今日相关待办、使用这份资料的题组和原文件。「做这几页的题」是「AI 出题」右边的小箭头（快捷键 P）。资料没有原文件时，文字上方那条灰色的大段提示不见了：「更多」里的「原始 PDF」一行写着「没有原文件」，点它就是补全（原文件找不到或被改动时仍有提示）；原来占一段的说明文字，现在是一个小「?」，悬停或聚焦时才显示。「错题」列出这份资料里你答错或还没巩固的题（和「错题与待巩固」页是同一批记录），当前章节的在前，每道题有「去练」（练完回到阅读）和「看原文」。「思维导图」把当前这一章按标题画成一棵树，不用模型、不花 token；点节点跳转、折叠一枝，也可以把这棵树交给主会话细化。未验证：「翻译…」在真实的书上手动打开过，但不在新的浏览器测试里（测试用的资料不能翻译）；从「更多」打开的对话框按 Esc 会和下面的阅读器一起关掉，和以前「补全原文件」对话框一样；Markdown 笔记和 AI 目录的思维导图只有单元测试；导览的步骤改了指向，但没有走一遍。

## 4.4.3 — 2026-11-06

- **大书现在可以直接在它自己的那一行深度定制，整本生成的按钮也会先问一下。** 150 页以上的资料，在「资料」页「查看 N 章」旁边一直有安静的「深度定制」（课程已有定制方案时写成「查看/修改定制」）。总纲页上，有这样的大书、又还没有定制方案的课程，点「生成总纲」或第一次点「生成复习全书」不再马上开始，而是先弹出一个小问题：「深度定制这本书（推荐）」「整本生成」或「取消」，并按这次生成自己的估算写出大约要几次模型调用、读多少 token（不写价格，估算不调用模型）。已有定制方案、或没有 150 页以上资料的课程，照旧点一下就开始。未验证：交给真实 DSH 主会话的那一步（只用预览里的剪贴板代替检查过），以及估算和真实 500 页大书的差距。

## 4.4.2 — 2026-11-06

- **建立检索索引现在是「任务」里的一项。** 在设置里（或在大部头资料的卡片上）开始建立索引，「任务」里会多出「建立检索索引 · 课程名」，和其他耗时的任务一样：显示已完成的页数和总页数，写明在本机运行、不调用 AI、不花 token，可以停止；停下时写出原因（比如连续 5 页没能写入索引，附上检索服务的原话），完成后写出新增了多少页。设置里的进度条和「停止」照旧，旁边多了「在任务里查看」。在同一个正在运行的 StudyHub 里，正在建的时候再点开始会显示那一次，不会另起一次；下一次只写还没建好的页。更新后请重启 DSH，因为旧版本里还在跑的那一次新版本看不到。DSH 刚重启、还没有重新打开会话时，建立索引不会被拒绝：按旧方式建立，设置里有进度和「停止」，但不出现在「任务」里。未验证：没有在真实的 DSH nightly、真实的检索扩展和大部头书上跑过（只用替身扩展在测试和本地预览里检查过）。
- **建立检索索引现在说清楚花什么、有什么用，大书也会指向它。** 「设置 › 检索扩展」的索引面板用一行字说明：索引在这台电脑上建，不耗 token，资料不离开电脑，建好后整本书出题只读相关页面；第一次建要下载约 90 MB 的检索模型，只下载一次（默认模型偏英文的提醒放在悬停里）。150 页以上、还没建索引的书会出现一行不吵人的「先建立检索索引」，按钮直接打开这个面板并选好这本书的课程：在添加资料的文件列表下面、解析完成的卡片和「解析历史」那一行，以及复习全书「更多 › 整本书」里的「先建立检索索引…」；「创建题组」和「资料」页列表上方那一行「去建立索引」也加了悬停说明。每本书只提示一次（添加资料下面那一行可以点「知道了」关掉）；已建好索引或不够长的书什么都不显示。「找功能」里的检索条目写明了入口在哪、本机计算不耗 token，以及这些提示在哪里。未验证：添加资料下面、解析完成卡片与历史行、复习全书「更多」菜单里的提示只在渲染结果和单元测试里检查过，没有在浏览器或 DSH 宿主里点过；「创建题组」页和设置面板用一本虚构的 513 页书在浏览器里看过，不是真书。

## 4.4.1 — 2026-11-06

- **在较新的 DSH 上又能建立检索索引了。** 较新的 DSH 把插件的工具调用按「一批」执行，StudyHub 还按旧的单次调用方式发，于是每一页都失败，连续 5 页后索引停下，只说「Tool batch execution failed」。现在 StudyHub 发的调用新旧宿主都认，宿主把错误包了一层时，提示里也会写出真正的原因。未验证：只对照新版批量执行的替身和旧宿主的测试检查过，还没在运行中的 DSH nightly 里试；检索本身走同一个调用，应该也一并恢复。
- **节号写成 1—1 的转换书，现在能分出真正的章。** 有些教材（多为译本）章标题前没有“第N章”，节号写成 1—1、1-2、2–1……；以前这样的书会被切成几十个一页的“章”，一个“附录”标题还可能吞掉几百页。现在每章从它第一节前面的标题开始（跳过“本章要点”之类），第 1 章之前的页算前言目录，目录页和表1-1 这类图表标题不算节，书末按节号排的习题答案不会抢走正文的节，写成“1. 绪论”的章标题照样是章，每章末尾的习题和附录都留在本章里。笔记、课表里“1-2 题”“9-15 Lecture”这类标题照旧。已经导入的书不用重新转换，章节列表、覆盖情况、课程设置和深度定制里就会显示新的章；已经用它生成的复习全书会提示需要更新。以前存下的深度定制方案，章节没变的照常用；变了的章不会被悄悄换成别的章，而是提示你重新选（在“你的定制”卡片上改开关不算重新选）。未验证：只用虚构的书和那本 513 页真书的标题行（只读，24 章）测过，没有用真实 MinerU 转换、也没有在真实资料库的 App 里试过。
- **解析完的 150 页以上的书，任务卡片上就有「深度定制这本书」。** 解析完成后最先看到的是那张任务卡片；现在它在「用它出题」旁边多了「深度定制这本书」，让主会话先问这本书拿来做什么，再决定出什么，而不是直接把每一页都拿去出题。点过一次就不再出现，和「解析历史」里那一行一样。未验证：只用页面渲染检查过，没在 DSH 里点过。
- **判断题的生成、导入和对比更稳了。** 一批判断题全对或全错时，系统会让模型改写一半来平衡；现在这次改写失败也不会丢题，会保留原来的题。答错的判断题，变式练习也是判断题。JSON 文件里两个选项可以写成 对/错、true/false（不分大小写）或 T/F。模拟考试只会和单选、多选、判断题数量都相同的上一次成绩对比。未验证：没有用真实模型试过，重试、变式和对比只用假模型和固定数据检查过。

## 4.4.0 — 2026-11-06

- **做出东西之前，主会话可以先问你这本大书想怎么做（深度定制，第一步）。** 150 页以上的资料，在导入文件列表和解析历史里它那一行上会提供一次「深度定制这本书」；复习全书的「更多 › 整本书 › 深度定制…」则对任何课程都有。两处都只把话填进主会话的输入框（由你按发送），并启动新自带的技能 `study-custom`：一次一个问题、都有选项（这本书拿来做什么、学哪几章、复习全书要哪些部分和多详细、要不要出题、要不要计划），每答一题就用调用次数和 token 重说一遍估计，不说价格，你确认之前不做任何东西、也不保存。确认后保存方案并开始做（见下），并如实说明唯一只记在方案里的选择：考试范围，现在按整门课做。未验证：只用假数据和预览（中文深色 1440 px、英文浅色 420 px）检查过，没有接真实的主会话，所以问答流程在真实 DSH 里读起来怎样、宿主是否允许多选都没有验证。
- **课程可以带一份定制方案，课程设置里能看到它。** 面对一本很厚的书，主会话现在可以把你选的东西（拿来做什么、哪几章、复习全书要哪几部分、出哪些题、要不要排学习计划）存成这门课的定制方案，花钱之前先看书有哪些章和模型调用次数、token 的粗略开销；课程设置里考试日期下面的**你的定制**用一句话说出它，复习全书的每个部分以及出题、变式题、学习计划都有开关。没有定制方案的课程什么也不显示。未验证：真实的主会话、一本真实的 500 页的书、真实的模型。
- **单选题和多选题更难「不看资料就蒙对」。** 错误选项现在按这份资料里学习者真正会犯的错来写；审阅时，只要有错误选项能靠线索排除（正确答案最长、题干里的词只在正确选项里重复、「一定/总是」只出现在错误选项里、「以上都对」），这道题就不通过。出现重复选项、「以上都对/都不对」、正确答案明显最长、或好几个错误选项带「一定/总是」的题，会退回去修；「为你定制」和「选项太烂」的改写也按同一条规则写。未验证：只用假模型和手写例子测过，没有统计真实模型出的题有多少会被退回，也没有验证学习者是否觉得选项更难分辨。
- **新增题型：判断题。** 在所有选题型的地方（设置、创建题组页、混合题型、按覆盖出题、导入 JSON 的提示词）都能选「判断题」。每题是一句陈述，练习时用两个大按钮「对」「错」作答（也可按 1、2），像单选一样自动判分，计入考试（单双均衡时算在单选一侧）、错题本和报告；错误的说法在题解里会给出正确说法。出题和验收用同一套规则：每题只判断一个观点，错误的说法是可信的误解而不是在句子里加个「不」，不用绝对词暗示答案，对错大致各半。未验证：真实模型出的判断题质量（只用测试模型试过）；让主会话把文件里的题整理成题组、课堂录音出题，暂不提供这个题型。
- **定制方案现在会自己开始做它要求的事，主会话只需说一次。** 你同意之后，`course.custom.apply` 用现有的任务，按顺序开始做选中章节的复习全书、题和备考计划，并用白话告诉主会话：开始了什么、什么在等和为什么、什么只记在方案里；再说一次不会重复开始。出题现在只读选中章节的页、只出你勾选的题型，一个任务 500 题的上限也不再把大书截断：章节按需要分成几个任务（预览里的题数和调用次数用同样的分组）。**按每周几章排**的备考计划不需要考试日期：复习全书的「备考计划」一节和首页新的「本周」卡片写着「本周：第 3–4 章」和今天读哪几节，前几周没学完的会挪进当前这一周。方案里的**变式题**开关现在只管这门课：做错的题要不要自动准备变式题由它决定。未验证：没有接真实的主会话和它的技能，没用真实的 500 页大书和真实模型；总纲出来之前就按章生成、以及按方案里的部分生成，来自同一版的复习全书按章构建，只用假模型验证过。
- **大书可以先挑几章生成，不用先有总纲；复习全书只做定制方案里勾上的部分。** 选资料里的章（「深度定制」存下的就是它），第一次生成只清点这几章的页、只给它们排总纲、只写它们的知识点；总纲里其他章写「未生成 · 第 a–b 页」。以后再加一章，加进同一份总纲，已经写好的章不会重写，也不会再花一次（在一本 500 页的测试书上，两章清点调用 10 次，整本是 46 次）。方案里没勾术语卡、易混对照或答题模板，就不发它们的模型调用；没勾公式页、索引、速查表，书页里就不出现它们，在「你的定制」里勾上就回来；没有定制方案的课程和以前完全一样，估算里的清点次数就是这次选章真正会发出的调用。未验证：一本真实的 500 页的书、真实的模型、主会话照方案开始生成、两次生成之间资料的章节变了的情况。
- **定制方案会显示每一章准备得怎么样，一个按钮补上缺的。** 课程设置里「你的定制」下面，方案里的每一章都有一条细条（扎实知识点的占比：一个知识点至少一半的题已掌握或在两个不同的日子里答对、且没有答错的题），悬停能看到有讲解、有题、练过、扎实各有几个知识点，书里还没写的章标「未生成」，还有「补齐」：先说明要启动什么、大概多少次模型调用，点「开始补齐」才开始，用的都是应用已有的任务（书的讲解、给没有题的知识点出题、给薄弱的知识点备变式题），在「任务」里能看到，也不会重复启动。主会话也能读到、用到这两项。未验证：真实的模型、一本真实的 500 页的书、主会话真正做出来的方案；审核或程序检查丢掉了什么没有按章记录，所以不显示。
- **复习全书的「更多」重新打开页面后也能点开了。** 速查表加进「找功能」之后，在复习全书顶栏点「更多」可能让页面滚动几个像素，而菜单一滚动就会关上，所以一点开就又关了（重新打开一本书后最常见）。现在「找功能」指向菜单外层，不再指向按钮本身。未验证：只用浏览器测试（逐节读、冲刺、框架、速查表）测过，没有在 DSH 里试过。

## 4.3.7 — 2026-11-05

- **运行中的任务可以重新换模型了。** 在任务的「即时控制」里选模型，不再报「cannot get property "llm" without inject」，这个任务接下来的调用会用你选的模型。未验证：只用模拟宿主和假模型测过，没有在真实 DSH 里用真模型试过。
- **功能导览在任何界面大小下都能框对位置。** 把「设置 › 界面」里的大小调成 90%、110% 或 125% 时，导览的高亮框会偏到要讲的东西旁边或下方（首页偏到今天卡片的右边）；现在它会框住对应的东西，说明卡片也贴在旁边。未验证：只在浏览器预览里测过，没有在 DSH 里试过。
- **复习全书现在会比较易混概念（#710）。** 术语卡写好之后，「生成复习全书」和「更新全书」会把书里标成对立或并列的每一对术语卡比较一遍：各是什么、什么时候用、关键区别、常见误区，用书的语言写。「更多 › 速查页…」在公式后面多了「易混概念」一栏：每一对一张小表，每张术语卡的编号点一下就去那张卡。大约每十对一次调用，在任务页里单独成一步；已经写好的对照不再调用。某次调用失败时，书照样保存、任务显示未全部完成，下次更新只补缺的那几对。以前写好的书可以用「更多 › 补术语卡」补上，它现在会说明要比较多少对；第一次生成的样例估算也大致算上了这些调用。未验证：只用模拟模型和一门造好的课程测过，没有用真实模型，也没有在 DSH 里看过；对照写得好不好、样例估算和实际调用差多少，都要真实运行一次才知道。
- **复习全书可以一次只生成几章（#708）。** 总纲页「生成复习全书」旁边折叠着「只生成部分章节」，整本仍然一键生成。里面列出总纲的每一章，标着「未生成」「已生成 a/b」或「已生成」。勾选几章，开始之前页面就写出要写多少个知识点、大约多少次模型调用、这些调用大约读多少 token 的资料，并附上省钱的建议；不显示价格。只写所选章节的知识点、只读它们的资料，别的知识点保持原样，以后再生成别的章，已经写好的不会重写，也不会再花一次。所选部分有 12 个知识点以上时，先从这几章里写 2 个样例，之后的「生成其余 N 个」也只在这几章里。只写了部分章节的书不再显示「资料有更新」：书的那一行写出还有几章未生成，这些章的行上标「未生成」，整本的按钮写作「生成全部其余章节」。选章节要先有总纲（「生成总纲」只清点资料、排章节，不写讲解）。未验证：只用模拟模型测过，并在预览里看过 1440 和 420 像素的浅色中文界面；没有用真实模型，没有在界面上看深色和英文，也没有在 DSH 里看过。token 只算读资料的部分，真实运行会更多。
- **「为你定制」的变式题在先思考再作答的模型上也能写出来了。** 一批变式题的输出上限现在按要写的题数算，并给模型的思考留出空间；以前是固定上限，先思考的模型还没写答案就用完了（没有返回内容，或者 JSON 写到一半被截断）。被上限截断时会直接说明原因，不再原样重发两次；任务面板的提示也改成去「错题与待巩固」再点「生成变式」，不再说去草稿里「补题」。未验证：只用假模型测过，没有用 qwen3.8-flash 或其他真实的思考型模型试过。
- **把「更多」里的页面拖到上面、而主导航已满时，现在会告诉你原因。** 主导航最多放 6 项，一开始就是满的，所以把任务、学习笔记或复习全书拖到最上面，以前屏幕上什么都没发生（读屏软件还被告知页面已经移动）；现在会提示主导航最多放 6 项、先把其中一项拖到「更多」，之后同样的拖动（或 Alt+↑）就能把页面放进主导航，刷新后仍在；「更多」的提示和「找功能」里的说明也同步改了。未验证：触屏（长按拖动仍只支持鼠标和手写笔）；以及读屏软件朗读新提示的效果。
- **转换后的 PDF 又按标题分章了，每页都重复的行也会去掉。** MinerU 把所有标题写成同一级，所以复习全书里一页就成了一「章」；现在 StudyHub 按标题的编号（第一章 / 第一节 / 1.1 / 一、 / （一） / Chapter 2 / Part I 等）推断层级，标题没有编号时照旧用转换器给的层级。没有放进代码块的代码里的 `# …` 注释（`x = 1` / `# 这是说明` / `print(x)`）不再被当成标题，出题时不会再为它排一个小节、白跑几轮却出不了题。在至少 3 页、且占全文 40% 以上页面出现的行（页眉、页脚、页码）会从转换后的文字里去掉；原文件不动，这次转换那一行会写明去掉了多少行、举一个例子，并提供「恢复」。标题、公式、代码、表格、图片和「解：」这类标签永远不会去掉。之前生成的复习全书不会自动重建：重新转换这份 PDF 之后，全书会提示内容已更新，下次「更新」会重建目录。未验证：只用模拟的 MinerU 输出和模拟宿主测过，没有真跑 MinerU，也没有用真实课程 PDF 试过。
- **复习全书有了一张能打印、能保存的速查表（#710）。** 「更多 › 速查表」显示开卷考试用的密排两栏一页：答题模板和题干信号表、公式（画成真正的公式）、按章排的全部编号术语卡，书里有了易混概念的对照之后，也会把它们并排放在一起。每一条都标着它来自书里哪一节和资料的页码；点一节的编号回到书里那一节，点卡的编号跳到那张卡。「打印 / 存为 PDF」按 A4 两栏打印，周围没有应用的任何东西；「下载 .html」（「更多 › 导出… › 速查表（.html）」里也有）存成一个文件，电脑和手机上都能离线打开。它由书现在的样子直接排出，不调用模型（还没生成的章不进去），书里有了术语卡、答题模板或公式才会出现。未验证：只在 Chromium 里用模拟的书看过（840 张卡的书约半秒排好，打印约 40 页）；没有用真实模型写出的书、没有在其他浏览器的打印窗口、真机手机和 DSH 里看过。
- **填空题保留完整的一句话。** 填空题现在要用资料里完整的一句话出题，连同限定它的分句（虽然…但是、如果…就、只有…才、除非），不能只截后半句：只截半句会把一种情况说成普遍规律，甚至和资料意思相反。以「但是」「所以」「因此」等开头、或者只有「虽然」没有后半句的填空题，会退回去修；「为你定制」里这样截断的题直接不要。未验证：只用假模型测过，没有统计真实模型出的题有多少会被退回。

## 4.3.6 — 2026-11-05

- **复习全书现在给每个重点概念写一张术语卡，并附索引和公式页（#710）。** 卡片由讲解知识点的那次写作请求一并返回，生成时不多调用一次模型。每张卡有中英文名称、一句通俗解释、一句可以直接写进答案的考场原句（用样卷的语言写，英文考试就是英文），以及相关、对立、并列和子概念。卡片折叠在每个知识点的讲解下面，全书统一编号 K001…；有自己卡片的相关概念可以点过去。速查页的生词与概念会标出卡片编号，把别名和缩写列成单独的条目，另外新增按章的术语卡索引和公式页。之前写好的书要重新生成后才有卡片。未验证：只在预览里用模拟模型看过 1440 和 420 像素的浅色界面，没有用真实模型，没有看深色，也没有在 DSH 里看过。
- **复习全书现在会按样卷做一套答题模板（#710）。** 课程有样卷时，「生成复习全书」和「更新全书」会把真题按题型分组（比较、解释、设计等，按章分开），每种题型写一个答题模板：带 [空位]，并给出每道真题怎么填，用样卷的语言写。「更多 › 答题模板…」里有模板卡片和一张题干信号表：题干里的原词、真正考什么、用哪个模板、对应的知识点和真题出处。知识点按编号和标题列出，点一下就跳到书里那一节。每种题型大约一次调用，样卷没变就不再调用。以前写好的书，下次更新时会补上这套模板，只多这几次调用。未验证：只用模拟模型和一份样卷测过，没有用真实模型，也没有在 DSH 里看过。
- **第一次生成复习全书时先写 2 个知识点的样例，给出整本的规模，其余的照样例写（#710）。** 程序挑一个典型的和一个较重的知识点（样卷考过的优先），完整走一遍写、审阅、修复，只读它们自己的资料；答题模板留到生成其余时再写（书里原有的答题模板保留）。任务随后结束，总纲页和书页列出这两个知识点、按它们实际用量推算的其余规模（知识点数、调用次数、token、按现在的并行大约要多久；不显示价格），以及更省的做法提示。点「生成其余」会保留样例（不会再调用一次），并把样例随每次写作请求一起发出，让其余的写法和篇幅跟它一致；审阅会报告偏离样例的地方。改了讲解详尽程度或样卷后点「重做样例」，只重写这 2 个。三个分节提示词改成共用的部分在前、每个知识点自己的数据在后，服务商能缓存得更多。未验证：只在预览里用模拟模型看过 1440 和 420 宽的浅色界面；没有用真实服务商跑过，真实的缓存命中率和估算准不准都还没量过，也没有在 DSH 里看过。
- **侧栏重新固定在页面左边，抽屉也只在 StudyHub 里面打开。** 所有人默认看到固定在左边的侧栏；旧版收成图标栏的设置，不会再变成抽屉。抽屉只在 StudyHub 很窄（不到 560 px，比如 DSH 的侧边面板）或你主动收起侧栏时出现，而且现在从 StudyHub 自己的左边缘滑出，不再贴着整个 DSH 窗口的最左边。窄侧栏里，「回到题目」和它的计数（11/14）不会再把文字挤成两行。未验证：只在预览里用模拟模型看过（把应用放在离窗口左边一段距离的位置来模仿 DSH），没有在 DSH 里看过。
- **「带我去」不再画框。** 找功能的「带我去」照样会打开页面、展开折叠、把焦点放到那个控件上，但不再在它周围画彩色框：这个框帮助不大，而且折叠和抽屉一动，经常框错地方。未验证：只在预览里用模拟模型看过，没有在 DSH 里看过。
- **术语卡出现之前写好的复习全书，现在不用重写也能补上卡片（#710）。** 有知识点还没有卡片时，「更多 › 整本书」里会出现「补术语卡」，悬停说明会写出要补多少个知识点、大约多少次模型调用：约每十个知识点一次，283 个知识点约 30 次，而重新生成全书约要 1,000 次。补卡只读已经写好的讲解，不读原始页面，讲解、引文和覆盖都不改；卡片和新写的书一样，考场原句用样卷的语言。「更新全书」也会顺带给旧书补卡，已经有卡片的知识点不再调用模型。未验证：只用模拟模型测过，并在预览里看过 1440 和 420 像素的浅色界面；没有用真实模型，没有看深色，也没有在 DSH 里看过；任务页里补卡这一步只在测试里检查过，没有在界面上看过。
- **点了「生成变式」，「任务」里马上就有。** 以前在「错题与待巩固」点「生成变式」后去「任务」，常常先看到「还没有任务」，要等后台下一次刷新（最多约 10 秒）才出现；现在点完就刷新，当天的「为你定制」一行直接显示这一批「进行中」，结束后写明写了几道、留下几道、用了多少 tok，或为什么跳过。变式由轻量模型直接写，不经过子代理，所以没有原文可看：它的「实时输出」现在直接这样说，并显示这一批的题数、结果和 tok，不再一直显示「等待模型开始输出…」。未验证：只在预览里用模拟模型、1440 和 420 px 浅色中文看过；没有用真实模型，没有在 DSH 里看过，也没有看过深色和英文界面。
- **修题现在是题目下面的一个按钮，修题框里能存你自己的语句。** 按钮和「帮我弄懂」并排放在题目下方，不再藏在「更多」里。在修题框里写一句话（比如「请采用代码块格式改写题目的原有口述代码形式」），点「存为我的常用语句」，它就变成内置问题旁边的一个小按钮，点一下就填进框里，旁边的 ✕ 可以删掉（几秒内可撤销）。最多 12 条、每条 200 字，存在学习库的设置里，换设备也在；「设置 › 练习」的恢复默认不会把它们清掉。找功能新增了两条：修题、我的常用语句。未验证：只在预览里用模拟模型、浅色模式、1440 和 420 px 看过；没有让真实模型改过题，没看深色模式，也没在 DSH 里看过。
- **切换页面重新顺滑。** 离开的页面现在只用透明度和位移淡出，切换时不再在点击的那一刻重算整页每个元素的样式；几条外观规则（「动画」和高对比度设置、「待发布」的草稿行）也不再让浏览器在屏幕上每出现一个新元素时就重算整个应用的样式。在 DSH 里，StudyHub 旁边的提示条和选题对话框仍然跟随动画和对比度设置。在预览里用大学习库测量，七个页面来回切换三轮、1440 和 1050 像素宽：从按下到下一帧的中位等待由约 26、33 毫秒降到约 10、11 毫秒，最长由 71、103 毫秒降到 25-34 毫秒，超过 50 毫秒的长任务每轮由约 25 个降到约 7 个（约 1,600 毫秒降到约 450 毫秒）。未验证：只在无界面 Chromium 的独立预览（React 19）里测过，没有在 DSH（React 18）里测，没有测侧栏收成抽屉的情况，也没有测其他宽度；DSH 外壳自己带的动画和对比度属性只在预览里检查过，没有在 DSH 里看过。

## 4.3.5 — 2026-11-05

- **强调色现在只表示「要点这里」或「正在进行」（#658）。** 它只留在主按钮、进度（正在运行的任务、当前步骤、正在启动的服务）和拖文件时的放置位置上。引用竖线、提示框、引导框、选中的答案和小计数都改成了中性灰。收件箱的未读标记和侧栏圆点一样用琥珀色，失败任务的边框是红色。另有一个检查会拦住新加的强调色填充。未验证：只在预览里用模拟模型看过浅色和深色，没有在 DSH 里看过。
- **课程重点现在能看到每条学到哪了（#690）。** 首页「课程进度」下面多了一行，例如「重点 5 条：已掌握 1 · 还不会 2 · 还没有题 1」；点「练还不会的重点 →」就只练这些题。课程设置里每条已保存的重点都写着状态和「n 题 · 已掌握 m」。每日计划的重点复习改为先练错题，再练到期题，再练没做过的，最多 5 题。未验证：只在预览里用模拟模型看过，没有在 DSH 里看过。

## 4.3.4 — 2026-11-05

- **课堂实录新增「断句停顿」设置：讲课很快、几乎不停顿时，可以让句子更早断开。** 在 设置 › 音频转写 的「课堂实录的转写」下选「短 · 讲得快」「标准」或「长 · 讲得慢」，标准和以前完全一样；选「短」后，停顿更短就会断句，上下文润色和勾选出题更早能用。下次点「开始实录」或「接着录」时生效，正在录的课不变。课堂实录页上，一段话超过一分钟还没断成句子时，会有一行小提示和一个按钮直接带你到这个设置。选得太短可能把一句话切成两句。未验证：没有用真实的 Gemini 实录或真实的快语速课堂测试，只用模拟的识别结果和停顿检查过。
- **侧栏新增「找功能」：输入功能名，直接带你过去。** 它在「功能导览」上面（快捷键是 Ctrl K，Mac 上是 ⌘K，没有输入框聚焦时按 / 也行，快捷键速查里也列了）。输入中文、英文或常见叫法（「翻译」「花费上限」「autopilot」），选一项，就能看到这个功能在哪（路径）、一句话说明它做什么，以及它需要什么（AI 模型、DSH 开启某项、先安装）。什么都不输入时，它是按区域分好的完整索引，也就是「功能都在哪」的说明。点「带我去」会切到对应页面、展开控件所在的折叠、滚到它面前、把焦点放上去，并在它周围画一圈，片刻后消失；如果控件要先做别的事才会出现（打开一份资料、开始一轮练习、打开草稿），会带你到对应的页面，并用一条提示说明还差哪一步。这台 DSH 用不了的功能会灰着显示，并写明原因。功能导览的侧栏那一步也改成指向它。未验证：侧栏这一行和这张面板只在 Chromium 预览里看过（宽 1440 和 420 像素，中文和英文），没有在 DSH 里实测；要先打开资料或开始练习才出现的功能，只核对了提示的文字，没有一路走到控件。
- **课堂实录（Gemini）里一整大段话现在会按句子切开，中文也不再被"翻译"成中文。** 以前 Gemini 一次给出很长的一段文字时，会整段变成一个几千字的"句子"；现在在段内每个句号、问号、感叹号处断开（太短的碎片并入下一句），没有标点时在约 300 字处、最近的逗号或空格后断开，每句单独勾选、润色和出题。简体中文的句子不再排队翻译，也不再显示「正在翻译…」；繁体字和英文仍会翻译。未验证：只用模拟的识别结果测过，没有用真实的 Gemini 课堂或真实长段输入检查。
- **课堂实录的「上下文润色」现在能应付特别长的「一句话」（语速快时一段 500–2000 字连着出来），课堂笔记不再丢。** 以前一批太大，请求超时或回复被截断，同一批每 30 秒又原样发一遍，免费额度白白用掉，却一句也没校正。
  - **按文字长短分批，不再只数句子**：特别长的句子一句一批，请求越大，给的时间和回复空间越多。模型现在只返回要替换的几个词，不再把整句重写一遍；只有原文不是中文时才附中文翻译；累计摘要也改成每隔几批才更新一次。
  - **润色不了的句子不再卡住整节课**：请求超时或被截断，先用一半的文字重试一次，再逐句重试；仍然失败的句子会被跳过（原文保留），检查继续往后，「上下文润色」那一行会用大白话说明。点「重试待校正内容」只重试这些被跳过的句子。网络或额度问题最多重试 3 次，然后等你点击。
  - **笔记或摘要写错，不再让这一批的校正作废**：错的部分会被丢弃并给出提示，其余照常保留。
  - 未验证：没有对真实的 Gemini 或 DSH 模型测过（所有检查用的都是假模型，包括按一堂真实中文课重放的 2419 字和 1990 字长句）；界面上暂时还没有显示「已跳过」的句数。
- **新生成的题目会把代码标成代码。** 资料讲编程时，生成的题干、选项和解析会把代码（`x = 1`、`#`、`.py`、`print()`）用代码样式标出来，多行代码放进代码块，代码和文字不再混在一起。填空题的空格仍然填普通文字答案；代码块太长时在块内横向滚动，不会把题目卡片撑宽。已经生成的题保持原样：想用新样式，请重新生成，或用「修题」。未验证：这条规则只用程序自己的提示词和模拟模型测过，没有用真实模型的输出验证，真实模型照着写得好不好还不知道。
- **选中和“刚导入”不再涂成强调色，主按钮重新醒目；任务控制台窄面板也放得下。** 未验证：只在 Chromium 预览里看过（1440 和 420 像素宽、浅色和深色，设置页上的五种强调色），没有在 DSH 里看过。
  - **“选中”统一用一种安静的中性底色，五种强调色下一样。** 设置左侧列表选中的一项、选中或勾选的任务、课程列表、学习库地图、模拟考设置和课堂实录里选中的行、打了勾的复选框和选中的选项卡片，都用它，配深色的勾或边线；强调色只留给主按钮、进度和热力图。资料页刚导入的资料不再整行染色，只在标题旁显示一个“刚导入”小标签。新增一条自动检查（“accentFill”），数出样式表里其余用强调色上色的地方，只许减少不许增加（之前 127 处，现在 81 处）；强调色的引用竖线、带底色的提示面板和练习页的选项还在（另有改动负责）。
  - **任务控制台的数字改用界面的正常数字，窄面板也放得下。** 百分比、计数、时间和时间线刻度不再用等宽字体（只有模型的实时输出和日志用），并按等宽数字对齐。窄面板（手机、DSH 侧栏）里四个筛选保持一行、放不下时横向滚动，不再折成两行；概览变成每项一行的短列表，不再是大半空着的格子。未检查：窄于 320 像素的窗口。
- **「创建题组」页变短了，「覆盖强度」也不再自相矛盾。** 题型和「覆盖强度」现在直接放在资料下面；「覆盖强度」有四个选项：精简、标准、完整、自定义，任何时候只有一个亮着：填了题数，被选中的就是「自定义」（题数输入框在它下面）；选回别的强度，填过的题数就作废，所以不会再出现「标准」亮着、实际却出 4 题。「自动补到完整」跟强度放在一起，只在有意义时才显示（自定义的题数一轮出得完，就没有可接着补的）。新题组放进哪门课，是一行淡淡的「新题组放进课程：…」，点「更改」可以另选；页面上现在只有一个课程字段（「课程范围」，只用来筛资料），不再有两个。其余都收进「更多选项」，分成四组：想练什么（重点、帮我想想、你的重点知识点、参考样题）、难度与语言（难度、语言、公式写法）、花费（花费上限）、题组信息（题组名称，以及只在准备面试时才用的目标岗位 / 面试方向，目标是面试时它会自己展开）。被勾选的资料行和选中的创建方式改用选中色加普通的勾，不再用强调色；生成按钮也不再整宽。每个选项仍然能在「找功能」里搜到（新增：题型、自动补到完整、新题组放进的课程），功能导览里的这一步也改了说法。未验证：只在 Chromium 预览（假模型，宽 1440 浅色、420 深色）里看过，没有在 DSH 里实测；勾了 3 份资料时，主路径到生成按钮约 1430 px 高（题型和强度收在折叠里时是 1370 px），展开「更多选项」后约 2330 px（原来 2420 px），还没有做到一屏以内。
- **端到端 QA 流程（`npm run qa:journey`）重新能跑通。** 它的课堂实录一步还在找旧的 Gemini 密钥页；现在页面先提供本地转写引擎，这一步两种页都接受。420 宽度下，上一步留下的提示条会盖住下一步的按钮，这一步现在会先等提示条消失。对学习者没有影响。未验证：只在一台 Windows 电脑上用模拟模型跑过；装不了本地转写引擎的电脑会走另一种页，这条路径没有跑过。
- **「PDF 转换」状态不再让设置页和音频页等好几秒。** 以前本地 MinerU 的检查每隔几秒就要把程序重新启动一遍（两次 Python 启动，这台电脑上约 2 秒和 5 秒）。现在两项检查同时进行；答案会一直保留，直到有会改变它的事发生（安装、卸载、换安装位置、启动或停止服务、转换任务）；答案放久了会先显示旧的、同时在后台读一份新的。开始导入或点「重新检测」时仍会读真实状态。在这台电脑上，重复检查约 15 毫秒（以前 5 到 9 秒），应用启动后的第一次检查约 4 秒（以前 7 秒）。未验证：应用启动后的第一次检查仍要等程序本身（装了真实 MinerU 时约 4 秒）；没装 MinerU 的电脑会立刻得到答案。
- **课堂实录：润色或翻译用的模型不按格式回答时，自动换一个模型接着做。** 有的对话模型收到格式要求后回一段话（如「你发来的是一段……」）。以前这被当成「太长」，于是拆小、跳句，白白浪费请求。现在第一次照常问；回的是一段话，就附上格式要求再问一次；还不行，就改用另一个可用的模型：选了 DSH 对话模型、并填了 Gemini 密钥时改用 Gemini，选了 Gemini 时改用对话模型。换了之后整堂课都用它，润色面板里会说一句。网络出错或被限流时，这一次请求也会先试另一个模型。两个模型都不行时，润色会暂停并说明原因和去哪里换模型；不跳过任何句子，原文保留。翻译失败的句子约一分钟后会自动再试，最多两轮，之后才等你点重试。未验证：只用模拟模型测过，还没在真实课堂里试过 DSH 对话模型和 Gemini 之间的切换。
- **课堂实录会说清它在做什么，下课后的课堂一定能保存。**
  - **「保存为资料」不再灰着点不了。** 下课后不管润色和译文做到哪一步都能点。有没做完的，会开一个「任务」先补上（没跑完的润色最多约 4 分钟，失败的译文最多约 90 秒），再保存文字稿和课堂笔记；做不完的在任务里写明，文字稿照样保存。「校对后保存」保留，作为更慢的一种：把整份文字再校对一遍，悬停会说明。
  - **润色失败时课堂笔记不再丢。** 润色没有整理出笔记时，保存会用文字稿整理一份（摘要，加上引用句子的要点）。没有文字模型就只存文字稿，并明说笔记没有保存。
  - **中文课每句只显示一次。** 中文句子下面不再重复一行中文（显示润色后的文字，识别原稿收在「查看识别原稿」里）；中文字之间的空格和半角标点只在显示时整理，不改保存的文字。
  - **灰色那一行有说明**（「正在听写，句子说完后会定稿」），有文字在出来时不再盖着「开始说话后……」的提示。
  - **润色那一行说实话。** 还没有句子时写「等第一句说完后开始润色」；被跳过的句子单独计数，不再被打成「已检查」；出错的原因和「重试待校正内容」放在一起，只剩被跳过的句子时也有这个按钮；润色暂停时有入口去音频设置换文字模型；制作工具的细节行去掉了。
  - **译文失败很安静**：只在那一行下面有一行小字「译文暂时没有」，加上逐字稿上方唯一的「重试失败的翻译」。
  - **声音用大白话**：「电脑已收到声音 2 分 32 秒 · 已识别 12 句」，不再出现「后端」「上传」。
  - **选择栏自己会解释**：灰着的按钮悬停或聚焦会说为什么；「最近一段」按字符数（约 1200 字）选最近的内容，不再固定 8 句。「结束实录」下面有一行小字说下课后会发生什么。
  - 未验证：没有对真实的 Gemini 或 DSH 模型测过（只用假模型）；润色暂停的入口读校正端的 `paused` 字段（来自上面的「自动换模型」）；两边在这一版里接上，只用测试检查过，没在真实课堂里试过；校正端自己那几条提示的英文还没覆盖。
- **做题页更清爽，数字也对得上了。** ① 答错一题后，本轮的题数不再变大：开始时是「1 / 4」，答错后仍是「2 / 4」，答错的那道题会排到本轮最后再练一次，卡片上写「稍后再练 1 题」，轮到它时写「再练 1 / 1」；各个「继续」按钮和题组行里的数字也是同一个。② 做题页标题下的「查看 N 份资料」按你的资料数来数：一份 PDF 的好几页算一份，和「资料」页一致（以前会把 PDF 的每一页都算一份，3 份资料显示成 4 份）。③ 题卡下面的按钮收成了 5 个：提示、帮我弄懂、更多、上一题、下一题。「显示英文」「自动跳下一步」（原来叫「自动驾驶」，快捷键还是 A）「字号与版心」「这题不错 / 这题有问题」（快捷键 G / B）都在「更多」里，「找功能」里搜旧名字也能找到并带你过去。④ 答完题后的反馈放进了题卡底部，用大白话写：「答对了 · 下次大约 3 天后再见」；间隔、记忆稳定度这些数字收在「为什么是 3 天」里，点开才看到，并带着白话解释。⑤ 做题页左边那一列短横线，现在每一条悬停或用键盘选中时会说明是什么（「第 2 题 · 主题 · 答对了 · 掌握程度：学习中」），点一下仍然跳到那道题，答错后追加的再练那条画成虚线；窗口很窄（手机宽度）时这一列不再显示，不占题卡的宽度。
  - **从信箱跳到一道题看讲解时，「自动跳下一步」不会把你带走。** 你点信箱里的通知，来到一道已经答对的题去看「帮我弄懂」或追问的回答，即使「自动跳下一步」开着，也会停在这道题，等你读完；点「回到第 N 题」回到原来的位置后，它照常工作。开关本身不会被关掉。
  - 未验证：Chromium 预览里（宽 1440 和 420，浅色和深色）走了一遍「答错一题、再练」和「更多」菜单；「从信箱跳过来不被带走」这条规则有单元测试，但没有在信箱里实际点过；没有在 DSH 里实测。
- **音频转写页的按钮和链接统一了。** 录音转写完成后，卡片里只有一个主按钮（打开逐字稿），其余操作（用它出题、查看详情、归档）都是同一种安静的按钮，并且都在卡片里面；「用它出题」不再悬在卡片外面，页面外面那层大框也去掉了，不再是卡片套卡片。转换完成的 PDF 任务也一样。未验证：截图用的是模拟模型和一份已完成的录音；失败、进行中的录音只在标记测试里检查过。
- **「设置 › 界面」变短了。** 最上面只有界面语言、外观、强调色、界面大小，下面是「恢复默认外观」；字体、动画、对比度、界面密度、圆角收进了「更多外观选项」（功能一个没少）。把外观带到另一台电脑不再是一个原始文本框：点「复制外观设置」复制，或点「下载为文件」存成文件；在那台电脑点「导入外观」，在弹出的小窗里粘贴或选这个文件。「找功能」和「带我去」会自动展开折叠并高亮对应的设置，收起来的那几项也一样。未验证：复制按钮只在测试浏览器里试过（那里允许写剪贴板）；如果你的浏览器不让写剪贴板，它会说明，并提示改用下载文件。
- **首页第一屏不再在宽屏上空出右边三分之一。** 资料库还是空的时候，窗口足够宽（约 1200 px 以上，比如 1440 或 1920 的屏幕），欢迎语在左边，三个步骤在右边，一起占满页面宽度，左右留白差不多一样，左边缘也和其他页面对齐。窗口窄时仍是一列。未验证：只检查了还没有资料的第一屏；已经有题组之后的首页没有改动。
- **错题页只有一个开始按钮，题少时页面也短。** 「开始重练」现在是页面上唯一的开始：先选这一轮练什么（只练错题、加上同类题，或加上变式），再点它。「为你推荐」只说明找到了几道同类题、怎么练，不再有自己的「练这几道」按钮，按钮上的题数和上面选项里的数字是同一个。错题少于 10 道时，页面不再显示筛选栏、分组切换、「全部展开」和批量「生成变式」，只有一个题组时直接展开列出；只有一个题组时，和页面上方重复的题组级按钮也不显示。错题满 10 道后筛选和搜索会出现（筛选开着时也一直在）。「刷新」按钮去掉了：页面打开时会每隔几秒自己看一眼，有新增或已订正的错题就更新，你展开的题组和题保持原样。「找功能」里新增了筛选栏的条目，也能搜到「刷新」去了哪里。未验证：自动检查只在预览库（模拟模型）里测过（在别处订正一道错题，列表不用点就少了一道），没有在真实库里长时间使用过。
- **覆盖率在草稿页和任务页各只写一次，两页用同一个组件。** 一行事实（“覆盖 3/5 个小节（60%）”）、一条进度条和下面的一句话，取代草稿页上的四处（覆盖行、题数行、运行行、“覆盖现在 … → 目标”）和任务页上的三处；运行行只留轮次和 token，往后的路只说还没发生的（“本轮后约 38%，到 100% 还要 4 轮…”）。每轮怎么分，收进了“生成详情”。未验证：只在 Chromium 预览里用假模型看过，没有在 DSH 里看过；首页卡片和补题弹窗特意保留较长的说法（它们自己没有覆盖率那一行）。
- **出题计划做完了，不再一边写“每个小节都有题”、一边写“还有 1 个小节没有题”。** 草稿页、任务页和学习库首页现在用同一句话说清楚：“计划内 4 题已全部出完；还有 1 个小节不在计划里，可以补题”。任务页里出题计划的百分比改叫“计划进度”，那里的 100% 不会再被读成“整份资料都覆盖了”。未验证：只在 Chromium 预览里用假模型看过（一份五段录音的精简档出题），没有在 DSH 里看过。
- **“删除草稿”和任务页的“删除”不再是主操作旁边的红色按钮。** 草稿页的操作栏只留“保存并校验”和“发布并开始练”，“删除草稿”是旁边“更多”（⋯）菜单的最后一项，点了仍然先问一次才会删。任务页的标题栏保留“归档”等操作，“删除任务记录”（或“删除这一天”）放进 ⋯ 菜单，仍然马上从列表里消失、仍然可以“撤销”。找功能（Ctrl K）用原来的名字也找得到。未验证：只在 Chromium 预览里（1440 和 420 像素宽）和单元测试里看过，没有在 DSH 里看过。
- **资料行把事实和提醒分开放；提示固定在窗口底部，不再重复页面上已有的话。** 未验证：只在 Chromium 预览里看过（1440 和 420 像素宽、浅色和深色），没有在 DSH 里看过，也没有接真实模型。
  - **资料列表。** 标题下面那一行现在只放事实：课程、格式、页数、字数。需要你处理的提醒（“文字偏少，核对正文”“排版复杂，建议对照原文”“含旧版提取页，建议重新导入”）变成标题旁边一个醒目的小标签，一眼能看到，不再是灰字里的又一句话。正文开头不再挤在这一行里（要看正文，打开资料）。
  - **提示位置固定。** 页面内容短的时候，提示以前会浮在最后一行下面、屏幕中间。现在不管页面多高，都固定在窗口底部；指针或键盘停在它上面时仍然不会消失。
  - **少说重复的话。** 开始出题后不再弹“已开始生成……”（进度卡片已经写了）；只有一次出题被分成几轮时才提示，说明后面几轮怎么接着做。在列表里重命名资料后，不再重复报新名字（那一行已经显示了）。
- **草稿页先看题目，“保存”和“发布”放在底部的一条栏里。** 页面现在从上往下是：一个覆盖框、题目、“生成详情”；“保存并校验”和“发布并开始练”在固定于屏幕底部的一条栏里，不管翻到哪里都够得着，“删除草稿”收在它的“更多”菜单里。顶部那个围着三个按钮的白框没有了，标题输入框和“当前草稿”一行也更省地方，第一屏就能看到第一道题。后台任务正在处理这份草稿时，这条栏会说明保存和发布要等一等。未验证：只在 Chromium 预览里（1440 和 420 像素宽）和单元测试里看过，没有在 DSH 里看过；新手导览这一步的气泡改成了在栏的上方弹出，但没有看过效果。
- **草稿页的每道题都是同样形状的一行。** 题号、题干（最多两行，展开后看全文）和题型在同一行里；“未自动审阅”这类提醒跟在题型后面。第 1 题的题号不再单独占一行，关着的一行大约 46 到 66 像素高，不再是 120 到 145 像素，题多的草稿不用滚很久。窄屏上题型放在题干下面。未验证：只在 Chromium 预览里（1440 和 420 像素宽）用长短题看过，没有在 DSH 里看过。
- **窄窗口不再是一列光秃秃的图标。** 工作区窄时（比如 420 px 的 DSH 面板），或你把侧栏收起后，顶栏左边有一个菜单按钮，点开就是带名字的导航抽屉；按 Esc、点关闭按钮或点外面就关上，焦点回到菜单按钮。420 px 时页面多出约 60 px 宽。未验证：只在预览里用模拟模型看过，没有在 DSH 里看过。
- **语言和外观只在「设置 › 界面」里调。** 侧栏底部的语言切换和外观切换去掉了；底部现在只有三项：找功能、帮助（功能导览、快捷键、名词解释）和设置。没选过语言时，仍然跟随浏览器的语言。未验证：只在预览里用模拟模型看过，没有在 DSH 里看过。
- **侧栏变短了，其余的收进「更多」。** 侧栏现在只放「回到题目」和最常用的六项（学习库、资料、创建题组、错题与待巩固、模拟考试、统计）。其余的按内容收在「更多」里：资料与出题、练习与复习、考试与统计、任务、笔记与待办。按住一项拖到上方，就放进常用的几项（最多六项）；用键盘时按 Alt 加上下方向键。以前调过的顺序会保留：每一页在新分组里仍按你排的先后。「找功能」（Ctrl K）知道每一页搬到了哪里。未验证：只在预览里用模拟模型看过，没有在 DSH 里看过。
- **只剩一个小圆点，而且只在有事要做时出现。** 「从这里开始」的小圆点去掉了。侧栏最多只有一个圆点：有任务没完成时在「任务」上；否则今天有题到期时在「回到题目」上；否则有待办逾期或今天截止时在「待办」上。把鼠标放上去（或用键盘聚焦）能看到原因。空的学习库不显示圆点。那一项收起来时，由「更多」（窄窗口里由菜单按钮）替它显示。圆点用表示「需要留意」的琥珀色，不用强调色。未验证：只在预览里用模拟模型看过，没有在 DSH 里看过。

## 4.3.3 — 2026-11-04

- **在 Windows 桌面客户端（以及无法弹出标签页共享窗口的浏览器环境）里，课堂实录现在可以通过按需热插拔的本机直采组件直接录电脑播放的声音，无需虚拟声卡、平时零后台进程。** 在 Windows 10/11 上选择「电脑系统声音（客户端 / 网课）」，无需弹出共享窗口或改动系统默认录音设备，就能直接采集扬声器、有线耳机或蓝牙耳机正在播放的课程声音：
  - **按需热安装与一键卸载**：安装包平时不预置任何原生程序；只在点击「安装电脑声音组件」时在本地独立目录 1–3 秒内生成约 20 KB 的只读采音程序（无需联网下载或管理员权限），每次启动前自动核对文件大小与 SHA-256 校验值，不用时可在「设置 › 音频转写」里一键卸载。
  - **平时与暂停时零声卡占用**：基于 Windows 原生共享环回接口（WASAPI）只读采集，不安装任何虚拟声卡驱动、不创建空播放流，也不会触发蓝牙耳机通话降质模式；点击「暂停」「结束实录」或关闭窗口都会立即退出采音进程并释放全部声卡句柄，课堂途中插拔耳机或切换播放设备会自动跟随。未验证：在打包后的 DSH 桌面客户端中配合第三方外置 USB 解码器驱动或多声道环绕声游戏耳机时的热切换延迟。

## 4.3.2 — 2026-11-04

- **全部 21 个学习页面在五套强调色、浅深纸色主题与窄分栏下保持一致的对比度、键盘焦点与面板边界。** 无论是把工作区停在主会话旁边的半屏窄栏里学习、在暖色题卡上切换五种强调色，还是开启高对比度并用键盘切换控件，文字、按钮和浮层都能清楚辨认且留在学习区内：
  - **纸面对比度与无障碍优先**：暖色题卡与总结卡上的强调色文字在朱砂、青玉、赭石、石墨、梅子五套配色与深浅主题下均达到无障碍可读对比度；高对比度焦点框与「减弱动态效果」现在统一优先于各页面的过渡动画，并覆盖菜单项、开关与分段切换。
  - **窄分栏不越界、触控更好点**：快捷键面板、题库批量操作栏、学习库目录行、模拟卷题号条、复习全书搜索浮层及录音课堂面板都会留在右侧学习区内，不再越过侧边栏或在 420 像素窄栏里挤出屏幕；侧边栏收起按钮、双语段落标记与关闭按钮扩大了点击区域，侧边栏底部的「名词解释」现在支持悬停移入滚动阅读与点击聚焦。
  - **键盘焦点不丢失、忙碌反馈诚实可靠**：收起段落译文后焦点会回到原段标记，收件箱里已缺失的资料仍可用键盘聚焦查看原因，结束带学、切换笔记或关闭弹窗时能可靠退回或提示未保存内容，各页操作按钮只在实际点击的那一个上转圈并保持原宽度。未验证：在打包版 DSH 桌面窗口内配合 macOS VoiceOver 与 Windows NVDA 读屏软件的实机播报节奏，以及真机手机浏览器的触控手势。
- **从代码仓库安装、本地构建打包以及运行本地与自动检查的耗时大幅缩短。** 从代码仓库安装时现在只构建插件所需的界面包而不再顺带编译独立预览页，未改动的界面与组件构建会直接复用本机缓存，发版归档改为并行打包，同时自动检查在多机分片间重新均衡配重并提高并发、拆分超长崩溃恢复检查，在不跳过任何检查项的前提下显著缩短等待时间（并修复了在 Node 24 环境下运行文件级超时检查时的卡住问题）。未验证：在 GitHub 官方 Linux 与 Windows 检查机之外的 macOS 或自建机器上的整轮检查总耗时。
- **复习全书新增只读「版本历史」面板，可查看历史版本来源、对比逐行差异并恢复任意旧版，同时列出目录改动记录。** 在原文编辑器或全书顶栏「更多」菜单打开「版本历史」后，可按文件查看保留的各历史版本（时间、字数以及来源：你、程序或 AI），在「差异对比」与「完整内容」之间切换预览并无损恢复到任一旧版本（替换下来的当前内容仍会保留在历史中），同时集中查看目录的改名、移动、删除与「未归位」放回记录并一键撤销最近一次有效目录改动。未验证：数千行超长差异在窄屏手机设备上的滚动渲染表现。
- **各学习页面的按钮、输入框、下拉框与复选框现在只作用于各自所属控件，不再串改相邻面板里的表单外观。** 页面样式表已全部改用专属类名或共享基础组件，不再直接按裸标签名覆盖全局表单元素，避免多个面板或弹窗同时打开时工具栏按钮、搜索框、目录筛选框互相继承意外的边距、边框或悬停底色。未验证：第三方密码与表单自动填充插件在桌面端内嵌网页视图中的覆盖层表现。
- **无论按什么顺序切换学习页面，共享按钮、弹窗、标签页、横幅与阅读器面板的间距和对齐现在始终保持一致。** 每项界面样式均已收敛归属到唯一所属组件或页面，避免先打开设置、资料阅读、错题本或学习看板后残留的覆盖规则在后续页面改变按钮尺寸、边距或徽标排布。未验证：浏览器扩展自行注入的自定义用户样式表表现。

## 4.3.0 — 2026-11-04

- **现在可以录入课程考试重点（哪怕手上只有截图或照片），录入后重点会自动加密复习频率并加深出题难度。** 在首页课程标题下拉菜单、课程设置、AI 出题页或考前突击创建页点「录入重点…」，即可拖入或按 Ctrl+V 粘贴微信 / QQ 划重点截图、课堂板书照片或文字范围；做题时也可在工具栏「更多」里随时点「标为重点」或「取消重点标记」：
  - **只有图片也能录重点，兼容 DeepSeek 等纯文本主会话模型**：主会话模型支持看图时会直接附图并同步存到工作区；如果主会话是纯文本模型（如 DeepSeek），点「发给主会话」只把重点图片存到工作区而不会往输入框塞图挡住发送，由主会话调用 MinerU 或本机文字识别读取并入库，也可以点「合成 PDF 用本机解析」直接导入；文字或已有课件还支持本地规则拆分与「AI 提炼重点」。
  - **重点学习频率更高、排队优先**：重点题按更高的目标记忆保留率计算间隔（作答后显示「重点加密复习」），在每日学习轮次、课程下一批、期末一周、备考计划与模拟组卷中排在前面，且首页在有待学重点时提供「只练重点」入口。
  - **重点出的题更难、配额更高**：AI 出题时命中课程重点的章节会自动提高题量配额，并将重点题提升为多条件情境推演、边界与例外辨析的应用 / 进阶难度，干扰项针对常见近似混淆设计。未验证：在真实 DSH 窗口中连接本机 MinerU 或文字识别工具识别暗光斜拍黑板板书照片时的端到端识别准确率。

## 4.2.1 — 2026-11-03

- **读资料与刷题全流程现已实时呈现记忆拉长与掌握度跃升反馈。** 阅读器中的关联原文下划线、角标与右侧关联题列表会随掌握程度从初学逐步变为已掌握的玉色印记，练完点击「回到阅读」时顶栏会显示本轮增量且左侧目录会点亮刚升级的章节；刷题时每道题作答后都会显示等级晋升、复习间隔拉长、记忆稳定度刻度与顺带推进的前置题数量，题卡顶栏与本轮结算页也会同步展示本组掌握度的实时抬升与前后对比轨迹。未验证：在连续快捷键作答场景下，macOS VoiceOver 与 Windows NVDA 屏幕阅读器的实时播报节奏。

## 4.2.0 — 2026-11-01

- **Aa 里选的字体现在真的会换掉阅读页的字。** 宋体、楷体、圆体和等宽（以及阅读器里的「字体」一行）以前选了等于没选：写「用哪个字体」的那条规则在比阅读器自己的默认值更早的一层样式里，而浏览器先比层、再比特异度，后一层的普通默认值就压过了更具体的规则（宋体只会看起来略粗一点）。现在默认值跟选择放在同一层，笔记与每日学习总结、解析、复习全书、考试报告都会用你选的那个字体。未验证：没有在真实 DSH 窗口或浏览器预览里用选中的字体打开过这些阅读页；只核对了样式表规则和字体注册表的单元测试。
- **从练习回到复习全书，会回到刚才读的那一行。** 点「回到复习全书」后，原来的标题回到屏幕上原来的高度（1280 和 420 宽度下误差不超过 2 像素），焦点落在这个标题上；页面上方的「备考计划」晚一点才显示时，也不会再把内容往下推。打开着的「本节的题」等折叠块会保持打开。如果这个知识点在练习期间被删了，会回到它所在章节的第一个知识点，而不是书的开头。滚动或点击之后，页面不再替你调整位置。未验证：在 DSH 宿主里的表现、真机手机和读屏软件；「还有 N 道」和「本节问答」展开后回来会收起，页面变短时标题可能到不了原来的高度。
- **待办新建卡片表单里的「关联」标签和其他标签长得一样了。** 从课程、题组或资料添加待办时，「关联：…」现在和 StudyHub 其他地方的标签是同一种胶囊、同一种移除按钮：中性色的胶囊加一个小链接图标，不再是蓝色的；名字太长仍然会用省略号截断，点移除照旧取消关联。未验证：DSH 宿主里的表现、浅色主题和读屏软件；只在一个静态页面里用 Chromium 和旧样式对比过，没有在运行中的待办看板里看。
- **带学右栏底部的进度、剩余时间和用量现在是真的了。** 之前这一块始终写着「还在估计」，进度也只是列出检验项；现在它按你在这次带学开始之后做过的题算（同一道题更早的作答属于之前的带学，不计入）：「独立检验 1/3（33%）」，下面一行是剩余时间的范围，比如「预计达到本次检验目标还需 3–7 分钟（初步估计）」。做对的题少于 3 道时一律标「初步估计」，而且永远是一个范围，不会给出像「13.4 分钟」这样的假精确数字。做题速度看的是每道题从打开到作答的时间，每道最多算 8 分钟：等现场出题不算在内，但题开着人走开了会算进去，最多算到这 8 分钟。没有检验项的带学会提示先设定检验项，不会写「已完成」。「隔日巩固待复习」数的是这次带学里最近一次作答后排到以后某天复习的题，每道只数一次。点「展开依据」会多出「本次用量」：教学讲解、复用已有题、新题生成与独立审核、QA 整理四项分开写，只写 token（和 DSH 的用量面板一样，不换算成钱），还有每道独立通过的题平均用了多少。主会话自己的讲解用量插件读不到，所以写成「见 DSH 的用量面板」，而不是写 0。主会话读到的进度、时间范围和用量与右栏一致。未验证：在 DSH 宿主里的真实模型上（测试用的是模拟模型，现场出题实际报多少 token 取决于模型服务）、英文界面的版面，以及右栏在窄屏上的显示；取消的出题写作「用量未知」（那次已花掉的 token 这里读不到），每道题的平均也一样写未知，而不是写 0；交卷（模拟考试）不会更新这里的时间范围。
- **重新整理总纲后，你写的内容在你看过去向之前不会动，也能撤销。** 这次整理会搬动你自己写的内容时，不管从哪里进入复习全书，都会先列出每一处：旧标题、新标题、新标题下正文的第一行，标题和内容对不上一眼能看出来。并入同名知识点的笔记也算在内。「按这样放」才真正搬动；「放弃这次整理」让总纲回到上一版，书一个字不动。等你决定期间，保存的修改、保留或删除的 AI 段落都留在原来的文件上，放好时一起过去；把问答加入复习全书（手动或自动）会说明现在不行，问答还留在题目上，所以自动加入这次会跳过，之后要手动再加。主会话在你同意之前不能写书。通知点「知道了」后不再消失，而是收成一行，「查看每一处」能看到全部知识点，不再只列 12 个。「撤销这次整理」只退回这一次整理；之后改过书，或者这门课有整理总纲、更新全书的任务在运行时，会拒绝撤销，什么都不变。放弃这次整理之后再重试之前停下的任务，任务会马上停止，什么都不保存，并提示重新点「更新全书」。这份清单在模型整理出新总纲之后才有，因为之前并不知道会搬到哪里。未验证：用真实模型在大部头的书上实际重新整理（测试用的是构造的总纲和假模型）；几百行的清单滚动起来的手感。
- **首页提醒一次复制学习库文件夹；以后的版本会拒绝更新给更新版本写的书。** 复习全书不能安全地退回旧版：3.5 以下的版本点「更新全书」会写出空的讲解。现在学习库里有复习全书时，首页会说一次：想退回旧版前先把学习库文件夹复制一份，悬停能看怎么备份和恢复。从这一版起，遇到给更新版本写的书，「更新全书」会拒绝，说明两个版本号，什么都不写。这保护不了 3.4，也保护不了 4.1 及之前的任何版本：它们读不懂这项检查，在 3.5 以下的版本里点「更新全书」仍然会写出空的讲解，所以请留好备份。未验证：退回 3.4 实际看资料列表里的新提醒（只有从现在起写的清点才带这句话）；这个拒绝还没有在真实使用中触发过，因为还没有哪个版本提高过最低版本要求。这一版第一次看到学习库里有复习全书时才提醒，所以新用户在第一本书之后也会看到一次。
- **写了一半的答案不会再丢，答题记录也分得清有没有借助帮助。** 还没提交的回答、勾选的选项和填空的内容会在你停笔后自动存好；上一题、下一题、跳去前置题、点链接到别处、放进右栏之前会先存完，刷新页面或重开 DSH 后回到这道题，内容还在。清空的内容重开后也是空的。主会话在这一轮里增删别的题，也不会影响你正在写的内容。如果存不上（比如连接断了，或一次保存卡住约 8 秒），这一步不会继续，页面会告诉你，写的内容也还在，连上后再点一次就行。保存不调用模型，不花额度，也不影响打字。打开提示、在「帮我弄懂」里提问，或在带学里点「请教主会话」之后再作答，这次作答会记为借助了帮助；自己答的记为独立完成。同一轮里答错后看过正确答案、第二次才答对的题，也记为借助帮助，不算独立完成；检验项上现在写「非独立完成」，不再写「借助提示完成」，因为这种情况并没有打开提示。闪卡翻面后自评不算借助帮助，因为翻面本来就是作答的一步。之前所有作答都被错记成了「借助帮助」，这个错误已改好，但已有的旧记录不会被改写：v4.0.0 到 v4.1.0 的作答仍然都标着借助帮助，所以更新前开始、更新后继续的带学，显示的独立通过数可能比实际少。提示和讲解是否展开不会保存，重开后是收起的。未验证：在 DSH 宿主里重启后恢复（测试是在浏览器预览里刷新页面）、右栏接过题目时的内容、手机和读屏软件；带学页里的选项还没有自动保存，「请教主会话」的记录是在真实带学页上配模拟宿主测的，没有在 DSH 里走过一遍；存好时页面上没有「已保存」字样。
- **题都写完的任务，「接着做」不会再卡住。** 如果按覆盖出题的任务刚保存完最后一道题、还没来得及标记完成，StudyHub 就被关闭或杀掉，这个任务回来时会显示已中断，而「接着做」每次都会拒绝，说计划已经完成。现在按一下就会直接结束这次任务，不调用模型，也不花 token。如果题还没写完就被中断，会如实显示：实际题数和卡片上原来的目标（比如 25/30），在草稿上点「接着做」可以补上剩下的题。未验证：DSH 宿主里的表现和真实模型；测试方式是用假模型真实杀掉进程。
- **小助手超时后不再继续问模型。** 「帮我想想」、分步出题路径和小节权重超过 45 秒时，这次模型调用会被叫停，不再在后台跑下去，服务商慢的时候不会再为没人看的回答花 token。任务在估权重时被停止，这次调用也一起停。未验证：真实服务商在调用被叫停后是否停止计费；没有调用真实服务商。
- **音频导入的任务卡会显示已用时间和用量，完成后的卡片也能进到任务页。** 转写、校对卡片进度条下面的那一行，现在在阶段后面写上和「任务」控制台里同样的已用时间和令牌数（模型调用上报了才显示令牌）；主按钮是「打开逐字稿」「打开音频设置」「重新选择原录音」的卡片，多了一个安静的「查看详情」链接，进到控制台里这个任务，那里有实时输出、等待说明，以及宿主能打开时才出现的「在 DSH 中打开完整会话」。宿主没有把这些校对调用登记成可见子代理的接口，所以要看它们就到控制台。未验证：DSH 宿主里的实际表现；没有用真实模型跑过音频导入，只在 Chromium 里看了预置的假模型批次。
- **复习全书编辑器里没保存的改动，不会再因为点别处而丢掉。** 从侧栏、任务链接或应用里任何别的路去另一个页面，都会先问一句，和「完成 · 回到阅读」问的一样：「继续编辑」或「丢掉改动，离开」。已经保存的直接走。来不及问就关掉的时候（主会话或别的标签页换了课程、宿主切走了），这些字留在这个浏览器里，下次打开这份文件时编辑器会问要不要「恢复这些改动」。未验证：真实 DSH 宿主里的情况；从主会话过来的学习链接只查了代码，没有实际点过。
- **模型能看图时，「发给主会话」会带上 PDF 这一页的图。** 在「原始 PDF」里，宿主说明当前会话的模型能看图时，这个按钮把这一页的文字和这一页的图一起放进主会话的输入框，不用再自己截图，仍由你按发送。其他模型（包括没有声明图片输入的模型，例如 DeepSeek 或自己配置的硅基流动）只放文字，因为带图的消息会被整条拒绝；主会话输入框上方会说明原因和要图的办法。回执会说明放进去了几张图，填进输入框时也有「去主会话」按钮了。阅读器自己的面板还不能直接贴图：面板里的模型只读保存的文字。未验证：DSH 0.2.0-rc.2（没有测试，只做了能力检测），以及真实的看图模型能否读懂这张图（在 DSH 0.2.1-rc.2 上用本地假模型核对过）。
- **主会话读一本很长的书，调用次数更少。** 目录可以只给精简的一行（每行只有标识、编号和标题，一次 60 行而不是 30 行：400 个知识点的书从 11 次调用降到 7 次），读知识点时也可以直接从某个标题开始，主会话不用把文件按每次 5 500 字符读下去，就能到达长知识点深处的一节。仍然没有「增量保存」：改文件里的一节或几个精确的词，写书的调用本来就能做到，复习全书的说明里现在写明了怎样在大书里只改一处。未验证：没有在几百个知识点的真书上用真实的主会话试过；只在合成的 120、400 个知识点的书和一份 183 万字符的文件上量过。
- **重新整理总纲前，会说清楚哪些你对书的结构做的改动不会保留。** 你移动过的章节和知识点会按新总纲排，删掉的如果新总纲里还有会重新出现，已经不存在的章节上的改名不保留：这些都在动手之前列出来，就算一行笔记都不用搬也一样，并且说明「撤销这次整理」能放回去。现在还不能在整理时保留你自己的顺序。未验证：用真实模型重新整理出的总纲；检查用的是种子总纲。
- **「原始 PDF」的面板能连问几页，也能把长页接着读完。** 点「连问后面几页」，填到第几页（一次最多 5 页、1.6 万字，超过时面板会说明改成了多少）；面板写「正在问：第 3–5 页」，哪一页没有保存文字会点名，其余几页照样回答。一页太长时，点「接着读后面 N 字」，用同一个问题只读下一段，读过的不再发送，也不用再切到「阅读」。整节提问这次还没有做。未验证：真实模型在多页和后半段上的回答质量。
- **复习全书可以搜了，大书打开也更快。** 目录最上面多了「在书里找」：打一个词，列出有它的知识点和它前后的字，点一下就到那一节，字在页面上标出来。标题超过 120 行的书，目录只列各章和正在读的那一章，其他章点箭头展开；400 个知识点时，打开时最长的一次卡顿在测试机器上从约 0.4 秒降到约 0.1 秒。未验证：慢手机和真实 DSH 里的情况；公式按写法搜，公式里的词不一定和看到的一样。
- **PDF 转换好后可以先等你改，再导入。** 转换 PDF 时在「更多设置」里打开「导入前先让我改」（默认关闭），MinerU 或 Marker 转换完就停下：任务上写着在等你，点「修改并导入」按块打开文字，可以改一块或删一块，编辑器会算出去掉了多少字、约多少 tokens，点「导入」后这份文字才存为资料，页码不变，识别错的文字不会再进模型。应用重启后还在。文字还在等你时再转换同一份 PDF，会告诉你，不会覆盖。已经导入的资料不会被改动：这不是资料的编辑器。有文字在等你时退回旧版本并不安全：旧版本会把它当成失败的任务，点「接着做」会直接导入，不带你的修改，修改也会丢掉；退回前请先导入或放弃。未验证：测试副本之外的这种退回；真实的 MinerU 或 Marker 运行（测试用的是替身程序）；几千块的整本书在编辑器里的实际手感。
- **复习全书分文件导出现在是一个 zip，编辑器的文件选择也能搜了。** 「分文件下载（zip）」按一下就拿到全部文件，不用再点几百个下载按钮，book.yaml 记着顺序。在编辑器里打标题的一部分就能找到文件，不用翻上千行的列表。未验证：在手机或 macOS 上打开这个 zip；检查用的是 Windows 上 Python 的 zipfile 和 Chromium。
- **「原始 PDF」翻页不再重新载入文件。** 这一页用和「看原页」相同的 PDF 引擎就地画出：缩放（现在在页码旁边）和左右位置不变，新的一页从顶部开始，连续快速翻页会直接画目标页而不再逐页阻塞，显示的始终是面板问的那一页；文字仍可选中复制。这个视图不能连续滚动，也不能在整份文件里查找；页码旁边的「用浏览器的查看器」可以做到，但每次翻页仍会重新载入。这里画不出来或单页绘制太慢的文件（如高分辨率重型扫描书）会自动换成浏览器的查看器，并说明原因。未验证：Chromium 以外的浏览器。
- **「未归位」里的内容可以一键放回。** 每一段有「放回…」：选一个知识点，这段字就放到它的笔记最后，小标题和脚注跟着调整，同时离开「未归位」；「撤销」能把两边都放回去。主会话也能读「未归位」并做同样的事。未验证：真实宿主和真实主会话里的情况；检查用的是 Chromium 里的种子书。
- **只有你点的那个按钮会显示正在处理。** StudyHub 在跑一个操作时，页面上其他按钮仍然灰掉，但现在只有你点的那一个显示转圈、保持原来的宽度，并向读屏软件报告忙碌；这覆盖各页约 250 个按钮（此前大多数没有任何提示）。分段开关里不可选的选项，现在和灰掉的按钮是同一种样子，不再是一个变淡的副本。未验证：已在浏览器里核对「错题与待巩固」页（开始重练、浅深色主题下的禁用分段选项，1280 和 420 px 宽）及首页无图标文字按钮；其他页面按同样方式改，没有逐页打开看；复习全书和文档阅读器下的页面还没改。
- **在模拟考试里答题，不再算把这一节学完了。** 期末一周和备考计划会留着只在模拟考试或口头模拟里碰到的知识点，后面的日子不会被挤掉；练习里的作答和以前一样算，所有作答照样计入每道题的掌握程度。模拟卷也会单独说有多少道案例题不进卷。未验证：真实学习库里的旧记录；如果一轮的记录已经不在，它的作答仍按练习算。
- **各个页面和页面里的小部件自己向应用要所需的服务，不再一层层被递给。** 页面的样子和用法都没有变，只有一个小例外：音频设置引导卡里的密钥输入框，现在在别的操作进行时也会等一等，和页面上其他控件一致。改动涉及设置各分页、做题页的各个部分、学习地图、数据看板、错题页、资料行，以及更新、检索扩展和 PDF 转换页面（跟踪问题 113）。未验证：真实 DSH 宿主里的表现（DSH 端到端检查的结果写在拉取请求里），也没有把每个页面都手动打开看过。
- **复习全书的目录按一次 Tab 就够了。** Tab 进入列表只停一次，↑ ↓、Home、End 在行之间走，Enter 跳到那个标题。未验证：读屏软件下的情况。
- **读书的时候，书页会说哪里需要维护。** 资料变了时顶上有一行安静的提示和「更新全书」；未达标的知识点在讲解下面有「补漏」；「更多」里有「回到总纲」，去重新整理。章和节的改名、移动仍然找主会话。未验证：从这些按钮真正跑一次任务（预览环境没有任务执行器），在 Chromium 里只查了按钮发出的请求。
- **打开 DSH 网页不再等待 StudyHub 界面脚本加载，也不会因为单个插件脚本请求失败而整页白屏。** 停留在主会话时不会在后台预先拉取整套 StudyHub 页面；切换到 StudyHub 或「学习 HTML」预览时若遇到网络波动，主会话依然照常可用，面板内会提供「重试」按钮，恢复后点击即可继续打开。未验证：在手机或弱网下通过真实远程访问中继隧道打开 DSH 网页。
- **窄屏导览不再挡住高亮区域底部的操作按钮。** 在 420 px 等窄面板中，导览卡片停靠在底部时，如果高亮区域较高或在「创建题组」页等估算结果到达后变高，页面会继续留出滚动余量并把底部生成按钮滚到导览卡片上方，不再被卡片遮住。未验证：窄于 420 px 的宿主内嵌面板及系统自定义缩放比例。
- **侧边栏在 900 px 高度窗口中打开「设置」时不再因溢出而上下跳动。** 加入「复习全书」入口和底部的「快捷键 / 名词解释」后，侧边栏超出 900 px 高度，点「设置」会触发侧边栏滚动并带动所有条目位移；收紧纵向间距后，全部条目在 900 px 窗口内一屏放下、不再位移。未验证：低于 900 px 的窗口（仍按设计保留纵向滚动）。
- **窄屏下的用量估算行把明细按钮留在文字旁，估算完成时高度不再跳动。** 在 420 px 等窄卡片里，「查看估算明细」按钮留在估算文字右侧而不再单独掉到下一行，加载占位与真实估算保持同一高度。未验证：浏览器最小字号设为 16 px 以上时的排版。

## 4.1.0 — 2026-10-31

- **打开 StudyHub 时不再先下载公式渲染器。** 数学、化学公式的渲染器（约 300 KB）现在只在页面真的要显示公式时才加载，打开工作区要下载和运行的东西更少；公式显示不变，划选含公式的文字复制出来仍是公式原文。未验证：没有在真实的 DSH 安装或慢速网络下测打开时间，只量了工作区一开始要加载的大小。
- **打开学习工作区时不再顺带下载复习全书的编辑器。** 编辑器和它的 Markdown、HTML、JavaScript 高亮（约 600 KB）改成在你点「编辑这个知识点」时才下载，工作区一打开要下载和运行的东西少了这么多；编辑器还在路上时页面显示「正在打开编辑器…」，下载失败时给出「重新加载」按钮，不会是一片空白。编辑、保存和快捷键都和原来一样。未验证：没有在真实的 DSH 和慢网络下测实际省下的时间，只量了工作区一打开要加载的内容大小。
- **带学工作台没人看的时候不再在后台一直刷新。** 页面隐藏、带学已暂停或已结束时，不再每 3 秒查一次；带学内容一直没变化时，会逐渐放慢到大约 12 秒查一次；正在准备新题时仍然每 3 秒查一次，题目准备好后打开得和以前一样快。未验证：没有在桌面应用里实际试过，只用模拟计时的单元测试检查过。
- **中文界面打开 StudyHub 时不再下载英文界面。** 英文文案（约 1.1 MB）现在只在界面语言是英文时才加载：中文界面每次打开要下载和读取的内容少了；英文界面会先把英文文案加载好再显示第一屏，不会先闪出中文；从中文切换到英文时会先加载片刻，加载好后整页一起换成英文。未验证：在真实 DSH 应用里、慢硬盘或较慢电脑上的耗时；已用构建、自动化测试和独立预览检查。
- **StudyHub 打开得更快：不常用的页面改为第一次打开时再加载。** 模拟考试、待办看板、学习统计、复习全书和总纲、备考补习不再在首屏之前一起加载，首屏要加载的内容少了约五分之一；学习库、资料、创建题组、练习和错题页面照旧。这些页面在一次使用中第一次打开时，可能会先短暂显示「正在打开学习工作区…」，加载失败时会给出「重新加载」。未验证：在真机的 DSH 桌面应用里实际快了多少；只测了首屏加载的大小。
- **侧栏的悬停提示变短了：怎么调整顺序只说一次，不再每一项都说。** 把鼠标停在侧栏某一项上，现在只说这一页是做什么的（还没打开过的页面另有「从这里开始」），不再重复旁边已经写着的页面名。「长按并拖动可调整顺序（键盘：Alt+↑/↓）」只在你第一次打开的提示里出现；之后可以在快捷键表（按 ? 或点「快捷键」）和「设置 › 引导」里找到，在「引导」里点「再显示一次」它会再出现。侧栏收窄成图标时，提示仍然先说页面名。未验证：没有在触屏和读屏软件上手动试过；悬停只在 Chromium 的 1440 和 420 像素宽下检查过。
- **所有勾选框统一成一个样子，深色主题下不再有刺眼的白方块。** 「创建题组」选择资料时的整份、整章、单页勾选（包括只选了一部分的半选状态），以及学习目录、知识骨架、模拟考试的题组列表、资料列表、学习流、课堂实录、学习笔记的题目搜索、检索预览和出题路径，都换成了和任务页、复习全书一样的勾选框：未勾选是细边框，勾选后填上强调色，半选显示一条横线；深色、浅色和护眼纸色三套主题下都一致。未验证：Safari 和 Firefox、DSH 桌面宿主，以及 Windows 高对比度模式（应回到系统自带的勾选框）。
- **学习库空闲时不再每分钟整库重传一次。** 停在任意页面、什么都不做时，StudyHub 以前每分钟都要重新拉取整个学习库（300 份资料约 277 KB），只因为到期数会随时间变化。现在这一分钟的检查只带回随时间变化的部分（今日计划、各题组到期数、进度、学习重点、资料掌握度、已归档任务），而且只带变了的，通常约 1 KB；资料、题目等其他内容保持屏幕上原样。你或后台任务写入了内容时仍会带回整个学习库，新一天的第一次检查也一样。未验证：在真实 DSH 窗口里长时间使用时节省多少（是在浏览器测试环境里用 300 份资料的测试库测的）。
- **「任务」页和其他页面一个样子了；没有任务时直接说明会出现哪些任务。** 页面有和其他页一样的标题和一句说明；「全部 / 进行中 / 失败/中断 / 已归档」改成其他页面用的分段切换；任务列表用正常字号，放在普通的面板上，不再是一整块灰色。一个任务都没有时，只显示一个居中的说明，告诉你哪些任务会出现在这里，不再是空列表加「选择左边的一个任务查看详情」；某个筛选里没有任务时，也只说一次。未验证：在 DSH 桌面应用里的样子（只在浏览器预览里看过 1440 和 420 宽、浅色和深色）。
- **资料很多时，进入「创建题组」不再卡一下。** 有几百份资料时，页面要画的东西不到原来的一半：「参考样题」的资料列表在第一次展开时才画出来；资料选择列表先画前面的几十行，往下滚动或用 Tab 键往下走时再画后面的。勾选、筛选、整章勾选、索引标记和键盘操作都和以前一样。未验证：在慢电脑上和在 DSH 宿主里的表现（只在一台多人共用的测试机上用 Chromium 测过，每次进页的耗时会有波动）。
- **连续学习中断时，「学习统计」不再用一个巨大的「0」开场。** 连续天数为 0 时，大号数字改为你学习过的天数（活跃天数），下面是累计作答次数，再加一行小字「今天学一题，就开始新的连续学习」。连续天数不为 0 时和以前一样。「刷新」移到页面标题这一行的末尾，不再单独悬在课程范围右边。未验证：DSH 桌面应用里的实际效果；只在浏览器预览里看过 1440 和 420 宽度、深色和浅色主题。
- **中文段落不再把最后一个字单独挤到下一行。** 段落最后一行至少留两个字，今日学习卡不再是「…留到下一」加单独一个「轮」，而是「…留到下」「一轮」；标题和页面标题下面的简短说明会断成长短相近的几行（窗口较窄时，创建题组的说明从一长行加「可以直接导入。」变成两行等长）。不支持这类断行规则的浏览器保持原来的断行。未验证：真机上的 DSH 桌面应用和 Chromium 以外的浏览器；只在 Chromium 里按 1440 和 420 像素宽看过这些页面，今日学习卡仍会把「下一轮」拆开。
- **所有折叠区用同一个展开箭头。** 「其他开始方式」「另有 N 组练习未完成」「整理课程归属」「讲解口吻」「合集如何生成」「挑题成文」这些折叠区，现在和资料的日期分组、复习全书一样显示小箭头，展开时转向下方，不再是浏览器自带的三角或打出来的 ▶ / ▸；「挑题成文」前面也不再是三角加加号两个标记。未验证：学习库、资料、学习笔记之外的页面只在单独渲染里看过，没有在 Safari 和 Firefox 里打开。
- **「资料」列表改为每天一条标题线下的一行行资料，不再是盒子里套卡片。** 每个日期是一行标题加一条细线，每份资料是三行的紧凑一行（标题；课程与大小；掌握度与覆盖），1440×900 的窗口一屏能看到 5 份以上，原来只有 3 份。「从这份资料出题」和「更多」在鼠标移到这一行或用键盘停在这一行时出现；触屏和窄窗口里一直显示，「还没出题」这类状态始终可见。未验证：真实触屏设备和 DSH 宿主窗口（只在浏览器预览里看过 1440 和 420 宽、深色和浅色）。
- **页面顶部的「课程范围」收成一行。** 资料、创建题组、错题与待巩固、学习笔记、模拟考试、备考补习、统计和知识骨架页上，「课程范围」和下拉框在同一行，下拉框直接显示章节的完整路径（「Course 01 › Chapter 1」），下面不再重复写一遍。这一页是否跟随当前课程，改成下拉框旁的一个小链接标记，鼠标悬停或用键盘移到上面会说明；自己选过范围时，同一行是一个图钉标记和「改为跟随当前课程」。这一块从约 105 像素降到 40 像素；窗口很窄时，自己选过范围是两行，只有这一页同时略去了未激活的课程时才是三行。未验证：没有用真实的读屏软件试过（只在页面里检查了标签和给读屏用的文字）。
- **侧栏「从这里开始」的小圆点移到了入口图标上，不再贴着文字。** 刚开始用时，还没打开过的入口（回到题目、学习库、资料、创建题组、错题与待巩固）会带一个小圆点；以前它挤在图标和文字之间，读起来像「•学习库」这样的列表符号。现在它是图标右上角的小角标，图标也一起变成强调色，文字的宽度不变；侧栏收起成只有图标时也能看到它（「回到题目」上正有一轮练习时除外，那个角上已经有这一轮的小圆点）。悬停或用键盘选中这一项，提示里仍然先写「从这里开始」。未验证：只在浏览器预览里看过 1440 和 420 像素宽、深色和浅色；没有在真实的 DSH 窗口、触屏或读屏软件里检查。
- **待办看板为空时只提示一次，也不再自己打开输入框。** 还没有卡片时，看板只显示一处「还没有待办」和一个「添加第一张卡片」按钮，下面不再叠着三列、每列的「这一列没有卡片」和页头的「添加卡片」。从侧栏进入看板时，添加卡片的输入框不再自己展开：点「添加第一张卡片」或「添加卡片」才打开（仍会带上你刚才所在的内容，可以移除）；复习时点「记待办」仍会直接打开。看板为空时按 Esc 关掉输入框，会回到那一处提示。已有卡片的看板和原来一样。未验证：只在本地预览里用示例学习库检查了 1440 和 420 宽、浅色和深色，没有在真实的 DSH 安装里检查。
- **「音频转写」还没配置转写服务时只剩一张卡片，不再是三层盒子。** 页面标题下面直接是配置卡，和页面一样宽；字幕文件改成卡片下面的一行字加「选择字幕文件」按钮，把字幕文件拖到这一行也能导入。「添加资料」的音频页同样如此。配置好之后的音频页不变。未验证：在 DSH 里从桌面真实拖入文件（只在浏览器里用模拟拖放检查过）。
- **窄栏里「创建题组」的三种出题方式并成一行。** 三张卡片「用资料出题」「导入 JSON 题组」「案例分析题」放不下一排时（DSH 右侧窄栏、手机宽的窗口），改成一行只有标题的选择，选中那一项的说明显示在下面一行，不用往下滚就能看到「01 / 选择资料」和课程范围。宽屏和原来一样；方向键照样在三种方式之间切换。未验证：没有在真实的 DSH 右侧窄栏里看，也没有看只在 DSH 里出现的第四种方式「在主会话里录题」；只在独立预览里按 420 和 780 像素宽检查过。
- **「错题与待巩固」更快看到题：列表上方的控件合成了一行工具栏。** 「按主题 / 按题组」、全部展开 / 全部收起、题组选择、搜索框、「全部 / 答错 / 未掌握」筛选、「显示 x / 共 y 题」和「为全部错题生成变式」现在排在一条细线下的同一行，不再是一行按钮加一个带框的筛选卡；在 1440×900 的屏幕上，第一个题组行上移了约 110 像素，手机上同样的控件会自动换行。生成变式的花费说明移到了按钮的悬停提示里。「重练」里暂时不能选的一项（错题 + 同类题、错题 + 变式），鼠标指向或用 Tab 键移到这组选项时会说明原因，比如「还没有生成变式」。未验证：在 DSH 宿主里的表现、英文界面（标签更长，工具栏会换到第二行）和读屏软件。

本次发布前没有做的检查：4.1.0 没有先在体验版上实际用满一天，也没有在真实环境里检查过（真实的 DSH 窗口、真实的资料库、真实的模型）。上面的改动经过了自动化测试，并在浏览器渲染器里用生成的示例资料库看过（浅色和深色、1440 和 420 像素宽）；文中的体积和耗时都是在这个渲染器里量的，不是在 DSH 里。如果某个页面打开是空白、按需加载的页面一直停在「正在打开」，或者在 DSH 里排版不对，请反馈。

## 4.0.1 — 2026-10-30

- **模拟考试最多可以出 200 题，100 题的整卷一次就能考完。** 笔试模拟考试和复习全书的模拟卷现在都接受 1–200 题（默认仍是 10 题和最多 20 题）。学习流里的「题目练习」步骤和课程每批仍是 1–50 题，因为它们决定的是一次练习的节奏。感谢 lczspy 的反馈（#497）。未验证：200 题的试卷在手机宽度下的体验。
- **任务控制台的时间线只说真实发生的事。** 只有真的有两个模型调用同时在跑，才叫「并行时间线」；否则叫「时间线」，旁边写着「依次执行，没有同时进行的调用」（例如并发为 1 的音频批量）。图例只列实际跑过的阶段，校对、翻译、限流在发生之前不再出现。鼠标停在一段上，会显示它从几点几分几秒跑到几点、用了多久（例如 10:00:05–10:00:31 · 26 秒，还在跑的写「–现在」），很短的一段也能读懂（#407）。未验证：在真实 DSH 窗口里跑长音频批量时的样子（是用控制台的测试数据渲染核对的）。
- **文档预览工具栏里的「选段学习」改成和旁边一致的图标按钮。** 以前它是一个浏览器默认样式的文字按钮（灰底、直角、凸起的边框），因为这个工具栏属于 DSH，StudyHub 自己的按钮样式够不到那里。现在它自带样式：28 像素的透明书本图标，悬停和读屏都会读出「选段学习」。感谢 cvopisso 精确的反馈（#512）。未验证：在真实的 DSH 窗口里的效果（是在和宿主工具栏一样、没有 StudyHub 容器的浏览器页面里核对的）。
- **主会话现在可以把一道题改成别的题型，不用删掉重出。** 你说「这道题应该是多选」时，主会话用新的 `card.convert` 把它改成多选（或单选、闪卡、填空、开放题），同一道题的作答记录、前置题关联和追问都留着；因为问法变了，这道题的复习安排会从头开始。新题型的结构必须完整：单选、多选要有 3–6 个选项和正确答案，填空要有空位和答案，开放题要有评分标准，不完整时会说清缺什么。「撤销修改」可以把它改回原来的题型。以前只传题型会得到一句「Nothing to update」，题型和别的内容一起改时题型会被悄悄忽略；现在会明确说要用 `card.convert`。进行中的模拟考试里的题不能改题型。未验证：真实主会话是否会按需选用这个新动作（只测了接口和指令文字）。
- **主会话可以把已经排好的一整轮题一次打开到右侧，也可以在这一轮里随时加题、减题。** 以前「把这 9 道题一起打开」只能一张一张推，每张都新开一轮只有一道题的练习。现在主会话可以把已有的一轮原样交给右侧（顺序、当前位置、已答的题和草稿都在），也可以直接按几道题打开成一轮（同样这几道题已有没做完的一轮时接着做那一轮）。做到一半时，主会话可以在当前这道题后面或最后加题，也可以把后面还没做的题从这一轮拿掉：屏幕上这道题和已经答过的题不会被动，拿掉的题只是不在这一轮里，题库和复习安排都不变。按关键词找到好几道题时，仍然先让你挑。右侧显示是否已经打开，仍只按宿主的确认来说。未验证：真实 DSH 侧栏里一轮被改动后的刷新（只测了接口、意图和题轮数据）。
- **AI 带学里现场出的新题，现在真的经过出题审核，出好就在右侧作答。** 4.0.0 的「准备一道新题」其实没有出题也没有审核：它把主会话传来的文字（不传时是一道「选项 A（正确）」的占位题）直接标成已审核写进题组，题组写错时还会写进你的第一个题组。现在它和平常补题走同一条路：按会话范围内的资料出一道题，核对引文、独立审核，通过后加入你指定的、这门课里已有的题组，并在带学工作台里打开只含这一道题的一轮；没通过时题组不变，工作台说明原因并可以改用已有题练习。选择题在工作台里按选项作答、按答案判分，不再只有「我掌握了」；题干、选项和解析会画出公式和图片。会话没有打开「允许出新题」、题组不存在或不属于这门课、资料不在范围内时，什么都不会开始。未验证：真实 DSH 主会话和真实模型下的整条流程（只用假模型跑过出题、审核、发布和作答）；4.0.0 时已经写进题组的占位题不会被自动删除，请在题组里检查主题为「带学新题」的题。
- **主会话现在知道 AI 带学怎么用。** 4.0.0 新增的十几个带学动作（开会话、读现场、打开支线题、现场出题、归位问答等）以前没有写进主会话能读到的说明，主会话只能猜名字。现在工具说明里列出了它们，`library.context {"area":"guided"}` 写清每个动作的参数和返回值；新增技能 `study-tutor`，你说「带我学 X」「讲完一个点出一道题考我」「边学边测」时由它接手：先问要不要现场出题，讲一段，按资料出一道经过审核的题放到右侧，等你自己做完再看你的作答接着讲。`study-guide` 去掉了模型看不到的计划文档章节号，遇到带学就交给 `study-tutor`。「请教主会话」的消息现在带着题干和你的作答状态，并提示主会话先读你的作答再讲，不再夹一段英文标签。未验证：真实模型在这些说明下的实际表现（只测了说明文字和其中每个动作都存在）。
- **怎么开始 AI 带学，现在有可以照着说的例子。** 导览里「AI 带学」这一步写上了一句可以直接说的话，并指向「设置 › 引导 › AI 带学」。那里列了几句现成的说法（「带我学条件概率，每讲完一个点就出一道题考我」「用《讲义》第 3 章边讲边测」「这道题我错了，先讲为什么错，再给我出一道类似的」「继续上次的带学」），每句旁边有「发给主会话」；还写明了带学默认关着的三件事：现场出新题、问答自动归位、修改笔记，都要你同意才打开。带学工作台没有题时也会给出这些说法。工作台的文字（按钮、进度、出处、状态）现在跟着界面语言，不再把「active」这种内部状态直接显示出来。未验证：DSH 窗口里的实际效果，以及读屏软件的朗读（只测了渲染出来的文字和发给主会话的内容）。

本次发布前没有做的检查：4.0.1 没有先在体验版上实际用满一天，也没有在真实环境里检查过（真实的 DSH 窗口、真实的资料库、真实的模型）。上面的改动只经过了自动化测试，涉及模型的部分用的是模拟模型。如果 AI 带学、补题、改题型或在右侧打开一整轮题时表现异常，请反馈。从 4.0.0 升级：4.0.0 在带学中现场准备题目时写进题组的题会留在原处，搜索主题「带学新题」可以找到它们，其中的占位题（选项写着「选项 A（正确）」）请归档。

## 4.0.0 — 2026-10-30

- **归档题组、归档几份资料，现在都是一步，每次归档都告诉你怎么撤销、怎么永久删除。** 题组行的「⋯」菜单里有「归档」（在「管理题组」后面）；题组有没做完的练习时，菜单在你点之前就写明会结束几轮。资料页的「整理课程归属」里可以勾选几份资料，点「归档所选」：一个动作，一条提示。每条归档提示（题组菜单、管理题组页、资料行、勾选的资料）都有「撤销」；单个题组或单份资料还有「永久删除…」，打开的是原来那个确认窗。没有这个确认，什么都不会被永久删除，而且仍然要先归档才能永久删除。系统题组「为你定制」没有「归档」入口。未验证：配合读屏软件的使用，以及 DSH 桌面应用自带的浏览器里的表现（在 Chromium 里测过）。
- **主会话在归档或永久删除任何东西之前，会先问你一句。** StudyHub 给主会话的指令（学习模式预设、工具说明、三个技能，以及把工作交给主会话的「发给主会话」消息）现在说的是同一件事：永久删除或归档之前，先用一句话问你，说清什么会没有、什么会留下，你明确说「好」再动手。边界本身没有变：StudyHub 的界面不会为主会话另加确认，学习库仍然照主会话发出的操作执行。未验证：真实的模型是否每次都照做（只测了指令文字有没有写进去，没有测模型的行为）。
- **学习库首页顶部多了一张「下一步」卡，按你的学习库现在的情况说该做什么。** 发布了自己的第一个题组之后，首页最上面有一张卡，用一个事实说明现在的情况，再给一个按钮：没有可用的 AI 模型（「前往设置」）、今天有题到期或有题待学（按钮总是开始或继续今天这一轮：「开始今日学习」「继续学习」，下面的今日卡在接着做别的练习时也一样）、有一组练习没做完、最近两周导入但还没出过题的资料（「用这份资料出题」）、有题待巩固（「看错题与待巩固」）、一周内有考试且这门课有复习全书（「打开复习全书」）。这些都不是、今天也没有要学的题时，它才说今天的任务做完了，不放按钮。点「今天先不」会把它收起到今天结束，明天再出现；「设置 › 引导」里能看到它，也能点「再显示一次」。下面的今日卡位置不变，卡片有按钮时它的按钮换成次要样式，所以一页只有一个主按钮。卡上也有「不知道从哪开始？」发给主会话的入口。第一个题组发布前没有变化：入门三步就是同一份优先级的前三个状态。这张卡只读你电脑上已有的数据，不调用模型。未验证：DSH 桌面应用里的表现；几百份资料的学习库；首页开着过午夜的情况。
- **新增主会话 AI 带学：边讲边练，右侧同步呈现教学现场。** 与主会话自然交谈（如输入「带我学条件概率」），右侧带学工作台自适应展开，同步呈现知识点推导、对照表与公式；定位已有题或经审核准备一道新题在原生题卡真实作答；作答后卡住可一键「拿去问老师」；答题疑问精炼归位到卡片 QA 或笔记；独立检验通过与借助提示完成严格分列，实时掌握有依据的真实进展。功能导览现已收录「AI 带学」一步。未验证：真实跨日超长会话下的复杂网络波动表现。

## 3.7.4 — 2026-10-29

- **拖动聊天栏边缘不再选中整页 StudyHub。** 在 DSH 会话的 StudyHub 标签页中，从悬浮输入栏的空白边缘向左拖动，不再误选后方学习内容；标准、OLED 和护眼纸色外观下，输入框内的文字选择与资料正文复制仍可正常使用。未验证：ZCode 的独立 iframe 沙箱及第三方宿主皮肤；父页面跨框架选区仍需宿主侧修复。

热修验证：已在隔离的 DSH 0.2.1-rc.2 宿主中，用本地模拟模型复现选区问题并复测修复；浏览器回归覆盖标准深色、浅色、OLED 和护眼纸色。本地全量浏览器用例未全绿（预览页布局、导览和导入检查存在失败），本版不宣称修复了这些流程。未验证：体验通道满一天的实际使用、DSH 0.2.0-rc.2 的完整流程、真实资料库与真实模型验收清单、ZCode 的独立 iframe 沙箱及第三方宿主皮肤。

## 3.7.3 — 2026-10-29

- **幻灯片式资料里没有文字可检索的页，不再让建索引卡死。** 以前这类页（只有标题、图占位、页码）会被检索服务拒收，连续 5 页就整批中止，而且这些页不会被记下，每次重试都死在同一处、一页也建不进去。现在它们会被记为「无检索文字（跳过）」：不算失败、不会再重试，改了内容才重新尝试；课程提示、资料行的索引徽标和建好后的结果里，都会用同一个说法单独数出这些页，不再写成「还没建索引」。如果这页以前用别的内容建过索引，旧内容会从检索里清掉；真的连续 5 页写入失败时，状态里仍会带上失败的页。未验证：没有用真实的 mcp-local-rag 服务和真实课程（如 ArchSS 的 58 页）跑过，只用模拟的检索服务回答「No chunks generated」验证；没有改检索扩展，也没有调整它的最短片段长度，所以这些页仍然搜不到。
- **检索扩展只在真的改过时才提示更新。** 以前每次升级 StudyHub，都会提示检索扩展需要更新，哪怕它和你装的完全一样（3.7.1、3.7.2 都没有改它）。现在升级不再碰它，除非这一版带了改过的检索扩展；装的是 3.7.0 或更新的，不会再提示。真要更新时，「设置 › 关于与更新」和「设置 › 检索扩展」各只说一次，只有一个「更新检索扩展」按钮，更新后要重启 DSH。未验证：真正改了检索扩展的那一版（目前还没有）在真实 DSH 里的表现；检索扩展仍然不会跟着一键升级一起更新，那时要多点一次、多重启一次。
- **复习改用 FSRS-6 安排，每个评分按钮下面写着这道题多久后再来。** FSRS-6 根据你的作答和距上次复习实际隔了几天，估算这道题还能记多久，在预计还记得的把握降到目标（默认 90%）时安排复习。没到期就提前复习，间隔涨得比以前少；同一天（按你电脑上的日期）再答，间隔不再变长；会过的题答错了，间隔会缩短，但不一定回到 1 天。0–5 分每个按钮下面会写出选它之后隔多久再复习（新题例如 1 天 / 3 天 / 8 天）。已有的题保留原来的到期日和作答记录，什么都不会丢，也不会被改写；每道题在下一次作答时换到新算法，原来的间隔作为它的起点。设置 › 导入、计划与备份里的「间隔复习」改成两个可选数值：目标记忆率和最长间隔，鼠标停在旁边的图标上会解释；原来的四个 SM-2 数值去掉了，以前改过的值不再起作用。「已掌握」至少要连续答对两次（自评「轻松掌握」照旧直接算已掌握）；最长间隔设得很小时，「熟悉」「已掌握」的天数线跟着降到最长间隔，仍然够得着。思路与移植来自社区用户 BAXUIE 的 StudyHub for ZCode，谢谢！未验证：FSRS-6 公开的默认参数对每道题只答过几次的学习者预测得准不准（StudyHub 不会按个人记录调参）；连续几天每天答对同一道题，第 5 天仍会显示「已掌握」，这要另外修。
- **复习全书页可以显示从现在到考试的整段备考计划，最后一周由「期末一周」接着排。** 计划在主会话里和 AI 一起定，你同意了才存在课程上：没有计划时页面只有一行安静的话，旁边是「发给主会话」（课程没有考试日期时还有「设置考试日期」），没有表单。存好之后，书栏下面多一块：倒计时、已学和已排的节数、没排下的节、各阶段和目标、今天和接下来 7 天，还有「刷新」；可以折叠成一行（按课程记住）。它由程序按复习全书和你的作答排出来，不调用模型，每天按你实际做过的重排。两个计划是一条线：备考计划管整段时间，从期末一周开始的那天起，每天读什么由期末一周排（一行话指向「今天读哪几节」），同一天不会显示两遍。主会话可以读它（`course.plan`），也可以在你要求时保存它（`course.save` 的 `plan`）。思路与移植来自社区用户 BAXUIE 的 StudyHub for ZCode，谢谢！未验证：没有用真实的 DSH 主会话试过（发给主会话的消息只检查了文字，以及预览里复制到剪贴板的那条路，主会话没有真的存过计划）；超过一年的计划；知识点很多的书（只用两个知识点的书试过）。
- **课堂实录可以在这台电脑上转写，不用 Google，也不用密钥。** 没有 Gemini 密钥的同学不会再卡在「需要 Gemini 密钥」：课堂实录里有「本地转写（声音不上传）」，点一下就装好 SenseVoice 识别引擎和模型（首次约 239 MB，默认装在非系统盘，每个文件都按固定校验值核对，可以暂停，进度也在「任务」里），之后上课的声音不离开电脑。有 Gemini 密钥的同学默认照旧用 Gemini；「设置 › 音频转写」新增「课堂实录用哪个引擎」（自动、本地、Gemini），选定的引擎不会被自动换成另一个：「接着录」用这堂课录的时候的引擎，助手也不能改。引擎文件损坏（比如被杀毒软件隔离）时卡片显示「需要修复」，「修复」只补装出问题的部分。思路与移植来自社区用户 BAXUIE 的 StudyHub for ZCode，谢谢！未验证：macOS 和 Linux（同一版预编译引擎，尚未测试）、DSH 里的真实麦克风，以及真实课堂的准确度；Windows x64 已用真实安装和合成的中英文语音检查过。

## 3.7.2 — 2026-10-28

- **浏览器拒绝共享标签页时，课堂实录会说清你这台电脑上发生了什么，并把下一步做成按钮。** 提示不再让 Windows 用户去找一个并不存在的屏幕录制权限；它会说出真正的原因（单位或学校的管理策略、应用内置的窗口、macOS 的录屏权限），给出「改用麦克风并开始」，以及在重试可能有用时的「再试一次共享」，下面的「排查信息」列出浏览器告诉我们的情况。在 Windows 上还会说明不用共享、也不用外放就能录电脑声音的办法（把「立体声混音」或虚拟声卡设为默认录音设备），应用内置窗口里、戴着耳机时也能用。未验证：在真实的应用内置窗口、受管理的电脑或 macOS 上的表现（这些情况用模拟的拒绝测过）。
- **填空题会画出公式，新出的填空题也不再把空挖在公式里。** 以前填空题里的公式都显示成 `$…$` 原文，答错后给出的正确答案也一样；现在都和其他题型一样画成公式，空落在公式中间的旧题也能正常显示。新出的填空题只在句子的文字里挖空，要你填的是能直接打出来的词、名称或数字，不是公式；写成公式的会先退回改一次，才进草稿。未验证：真实模型还需要退回改的比例；以前出的、答案本身是公式的填空题，判分仍要求逐字打出那个公式，请重新出题或手动修改。
- **从长资料出题更省钱：每一步都先发资料，服务商的缓存能直接用上。** 出题的每一步（确定答案、写题、审阅）都要带上这一部分的资料，而 DeepSeek 这类服务商只对「和之前请求开头一样」的部分打折。以前资料排在每一步自己的说明后面，每次都按全价算；现在资料放在最前面，说明跟在后面。用 DeepSeek V4.1 Flash 实测出 8 道题：一份 2.4 万字的文本，输入花费降到原来的 0.59；一份 8 页、像 PDF 那样各部分带不同页的资料，降到 0.68。只有一两页的资料照旧发送。未验证：新顺序下题目质量有没有变化。

## 3.7.1 — 2026-10-27

- **侧栏每个入口都说清自己是干什么的，并标出从哪里开始。** 每个入口现在都有一句平实的说明，悬停、键盘聚焦和长按都能看到——学习统计、学习笔记和任务这三个原本没有任何说明的也有——核心五项（学习库、资料、创建题组、错题与待巩固、回到题目）带一个「从这里开始」小标记，打开过那一页之后消失；想让它再出现，到「设置 › 引导」里点「从这里开始的小圆点」那一项的「再显示一次」，或者和别的提示一起用「重新显示全部提示」。侧栏页脚多了一对安静的「快捷键」和「名词解释」：前者打开原来的 `?` 速查表，后者解释主会话、总纲、覆盖强度和前置题。没有隐藏、没有锁住、也没有改顺序，每一行仍是原来的高度。
  - 未验证：侧栏只在 1440×900 和 768×900 下量过；触屏上的长按和标记没有在真机上试过，页脚两个新入口的视觉效果也还没请你过目。

## 3.7.0 — 2026-10-27

- **检索索引坏了不会再让检索一直用不了：检索扩展会自己重置它，设置里也会说清楚发生了什么。** 建立索引时电脑崩溃，可能让索引最新的几个文件变成空的；之后检索服务每次启动都会停下，「设置 › 检索扩展」只说「之前选择的检索工具……现在找不到」，让人去确认它在 DSH 里已启用。现在检索扩展在 DSH 启动检索服务之前先检查索引，检索服务打不开的索引会移到一旁（保留，不删除），换成空索引启动。检索扩展装好了但检索服务没有运行时，设置里写「检索扩展装好了，但检索服务没有启动」，知道原因时写出原因（「索引坏了，已经重置，需要重新建立索引。」），并给一个「修复」：把索引移到一旁，清掉这份资料库的索引记录；之后重启 DSH，再重新建立索引。原来在索引里的资料，那一行写「需要重新建立索引」，不再说已经建好；下次建立索引会把每一页重新写入。「请确认它在 DSH 里已启用」只留给真的不见了的检索工具。本地的索引记录现在先完整写到磁盘，再替换旧的。未验证：在 DSH 桌面版里点「修复」和重启的整个过程（这张卡片只检查了渲染出来的组件和测试；检查和检索服务启动用 DSH 自己的程序在一份真实损坏索引的副本上跑过）；文件看起来完整、但打不开的索引，要装了检索扩展自己的组件才能在测试里检查，所以持续集成里会跳过这些测试；最新版本记录完整、但数据文件坏了的索引，检查发现不了（这时用「修复」）；资料行的英文和深色截图。
- **在原始 PDF 的按页提问里用自己的预设。** 预设行末尾的「自定义预设…」打开一个列表：可以新增预设（名称和它发出的话）、修改或删除自己的预设，并勾选哪些预设出现在问题框下面。内置的四个预设文字不变，只能隐藏；自己的预设和勾选只记在这个浏览器里。未验证：屏幕阅读器下这个列表的读法。
- **物理公式在题卡、复习全书和文本资料里能显示了，错题与待巩固里的公式也一样。** 在题卡（含错题与待巩固、复习全书）和阅读器的文本、PDF 文字资料里，`$ F = ma $`（美元符号里面两侧各有一个空格）、`5$kg$`（数字后紧跟单位），以及不带美元符号的 `\begin{equation}…\end{equation}`、`\begin{align}…\end{align}`，现在都按公式显示；美元符号后带空格的价格（`$ 5 + $ 3`）和 `%1$s` 这样的格式符仍是文字。`physics`、`siunitx` 宏包里常用的命令（`\dv{x}{t}`、`\pdv{f}{x}`、`\vb`、`\abs`、`\norm`、`\SI{3}{m/s}`（普通数字和单位）、`\unit` 等）在题卡渲染器用到的地方都会画出来，不再退回成源码；拿不准的写法（`\dv[2]{x}{t}`、只带一个参数的 `\dv{x}`、`\SI[…]{…}{…}`、`\SI{1.6e-19}{C}` 这类 siunitx 会画成十的幂或 ± 的数、`\qty`、`\ev`、`\va`、`\ang`、`\num`）仍显示源码。展开一道错题后，题干一行、你的答案、正确答案、解析、易错点、变式和同类题里的公式都显示为公式；长的一行不再把面板撑得比页面还宽（文字换行，很长的公式在自己的框里滚动）；窄屏下标签放在内容上面。题目生成时的检查和自动修复现在和页面用同一套规则认公式，不会再去包一层页面已经能画出来的公式。阅读器里导入的 Markdown、粘贴的资料，以及「学习笔记」页平时看笔记的视图走同一个渲染器，会得到这些命令，但沿用各自的美元符号规则。未验证：「学习笔记」页里「已保存版本有更新」的对照预览和讲解文章用自己的渲染器，既没有这些美元符号规则也没有这些命令；超过 800 字的解析仍由服务截断，可能停在公式中间；DSH 桌面应用自带的 Chromium（只在预览里的 Chromium 上用带种子数据的学习库试过 1280 和 420 宽）；真实模型写出的物理笔记。
- **出错提示、空状态和各种提示语改成「发生了什么 + 一个下一步」。** 顶栏的字变短了，窄窗口也放得下：「后台处理中」（有后台任务在跑）、「正在处理…」（有操作在跑）、「重新连接中…」「读不出学习库」「没有连上学习库」「还没配模型」。鼠标放上去或用键盘聚焦「后台处理中」「读不出学习库」「重新连接中…」会显示完整的一句话（读取失败时后面带着 DSH 给的原因）；「已连接」和「还没配模型」没有悬停说明。窗口窄时，旁边的学习库文件夹名收成一个文件夹图标，手机宽度下图标也收起（文件夹在设置里看）。模型配置的提示、首次使用页、「重新检查」（现在读不出学习库时会说明，不再悄悄停住）、信箱、待办、错题、出题失败的说明、提示条和回执里的「请稍后再试」换成真实的原因和出口，原来写「对话」的界面句子现在叫「主会话」。功能名和按钮名都没有改。新增手册《界面文字的说话方式》，后面写文案按它来。未验证：英文界面的句子是人工写的，没有请母语者读过；插件后台自己发出的一些消息仍写「对话模型」；各个画面是在浏览器预览和假模型下检查的，没有在真实的 DSH 里看过。
- **设置里多了「引导」页：主动出现的提示可以一键关掉，关过的也能找回来。** 「设置 › 引导」列出所有会记住「关过了」的提示、卡片和提醒（首页的入门三步、课程准备里点了「稍后」的步骤和「全部完成」那句、原始 PDF 旁的两条提示、「补全原文件」的说明、主题组提醒、Archify 推荐卡、「笔记换了位置」，以及打开实验性功能时的 Jev 介绍步骤），每一项写明在哪里、什么时候出现，标着「已看过」或「还没看过」。「再显示一次」找回单项，「重新显示全部提示」找回所有看过的；都不会马上弹出来，而是在各自该出现的时候出现，toast 会说清什么时候出现，或者说明它还被哪个开关关着。已经有自己题组的学习库里，入门三步不会再出现，这一页会直接说明，也不去动它。「显示引导提示」（默认打开）关掉后，阅读页的两条提示、「补全原文件」的说明（只留那一行）、主题组提醒、Archify 推荐卡和「笔记换了位置」不再出现，它们各自也有开关；首页的入门三步、模型设置的引导、出错和空页面的说明，以及课程准备「全部完成」那句照常显示。功能导览暂停的位置不受影响（重新开始仍在「学习画像与导览」里）。这些选择只存在这个浏览器里。底下原有的记录键原地读取，一个都没改名或搬家；另外备好了「每天最多一条主动提示、做题时不出」的预算，留给后面几步的新提示用，现在还没有提示用它。未验证：DSH 桌面应用自带的 Chromium（只在预览的 Chromium 里用临时学习库和假模型试过 1280 与 420 宽、深浅两色、中英文）；在阅读页里亲眼看到关掉的提示回来（只核对了存储键和提示本身的代码，没有真的打开 PDF）；在另一个标签页里重置（这个标签页里关掉的提示要到下次打开才会回来）。
- **删除任务记录、学习笔记、学习流记录、批注、PDF 解析记录、归档的课堂实录和交互图，点一下即可，并且可以「撤销」；归档任务、资料或题组时会告诉你，也能撤销。** 下面这些不再弹确认框，点删除后立刻从列表里消失，底部提示「已删除 …（8 秒内、下一次删除前可撤销）· 撤销」：「任务」里的任务记录（详情顶部的「删除」和选中后的批量删除；提示里还会写明哪些记录的中间文件也会删除、之后不能接着做（音频和还能接着做的 PDF 转换），出题任务只删记录、草稿还在，资料、草稿和题组不会删除，以及跳过了几个进行中的任务）、为你定制的过去某一天、PDF 解析记录和「清空历史」（只清掉你看到的那些行）、学习流的流程与学习记录、存下的一组批注（按当时的问答立刻删除，「撤销」原样放回，期间在同一段原文上新存的问答不会被误删）、归档的课堂实录、交互图。提示离开时（时间到、手动关掉、被新提示替换、换页或换学习库、页面被隐藏或关闭）才真正删除；删除失败会放回原处并说明原因。用键盘删除时，提示会一直留着，直到你关掉它；「撤销」后焦点回到原来那一项。学习笔记新增「删除这篇笔记」（打开笔记后，在顶部「更多操作」⋯ 里），同样可以撤销；正在为这篇笔记起草的任务会一并停止。草稿（待发布）仍然只问一次，改成统一的确认框：草稿名与待发布行上显示的一致，写明真正会删除什么（新草稿：还没发布的题；已发布题组的修改稿：只删还没发布的修改，题组本身保留）、会保留什么、正在写这份草稿的任务会停止；发布检查进行中时不能删除，会说明要等检查结束；取消按钮是「保留」。学习库首页的待发布行也有了自己的「删除」，打开同一个确认框。已结束任务的「知道了」改名为「归档」，「全部知道了」改名为「全部归档」；归档任务、资料或题组后都会出现带「撤销」的提示，资料和题组的提示还有「永久删除…」，打开原有的永久删除确认框；题组的提示会写明归档结束了几轮进行中的练习，并说明撤销只恢复题组、结束的练习不会重新打开。资料和题组仍是先归档再永久删除，规则没变，只改了措辞（资料的确认框统一说「永久删除」，知识骨架的删除确认也改为「永久删除」）。还没改成撤销的（仍然弹确认框）：删除知识骨架、清除旧版本批注、删除全部使用记录、清空陪学画像、删除待办卡片。未验证：DSH 桌面应用直接关窗时，8 秒内的删除能否送达（页面关闭时的发送尽力而为；在 Chromium 里刷新页面时已送达；若请求被中断，条目会回来，不会丢一半）；8 秒内学习库被应用外部切换时，条目保留并提示没有删除；只在 Chromium + 预览服务器 + 种子学习库的 1280、420 和 320 px 下试过，没在 DSH 桌面应用里试。
- **主会话有了一个「门口」。** 首页的「下一步」还空着时，除了原有的几种开始方式，多了一句「不知道从哪开始？」：点它把问题交给主会话，新技能 `study-guide`（`skills/study-guide/SKILL.md`）先读一次 `library.context`（不调用模型），用 3–5 句平实的话说明你的学习库里有什么、能做什么，如实说明变式题和生成的解析是模型写的、可能有错、答案旁有原文页码可以核对，再用 `ask_user_question` 给两三个真的能开始的方向。它不编造入口，也不拿使用记录说事。
  - 未验证：只验证了技能文件本身和守卫（技能能解析、它提到的动作都真实存在、这个 id 已注册且有页面在用），没有在真实的 DSH 里配真模型跑过，所以助手照不照做、说得好不好，没有验证。这一步计划里提到的 `library.context` `start` 摘要块没有做，技能改为直接读现有的 context。
- **空页面会说清为什么是空的，并给出那一个下一步；没配模型时，顶栏那几个字现在能点开模型设置。** 每个空页面都先说明属于哪种原因，再给一个动作：从没有过（还什么都没放进来）、清空了（原来有，现在没了）、筛选后没有（筛选或课程范围把它排除了）。「创建题组」没有资料时，标题改成「还没有资料」，说明这一页会列出什么；空信箱多了一个灰按钮「看后台任务」，后台结果会先出现在任务里；「备考补习」在某门课下是空的、而别的课程有考点清单时，除了原来那句提示，还多一个「看全部课程」。原因在一处判断（`ui/empty-reasons.js`，有测试），以后哪个页面加了筛选，也不会继续说「从没有过」。文案本来就说对了原因、也给对了动作的页面没有动：待办看板（四种状态）、错题与待巩固、资料、总纲、复习全书、学习统计、课程设置、资料选择器。顶栏的「还没配模型」现在是一个按钮：点一下打开「设置 › 学习库与模型」，焦点落在模型那一块，和旁边学习库的位置按钮走同一条路。它仍然是原来的实时播报区（`role="status"`），字和窄窗口的规矩都不变（640 px 仍保留文字、340 px 仍收成圆点），没有自己的悬停卡片，画出来和原来的灰字一模一样——没有边框、没有内边距、间距相同——所以顶栏一个像素都不会动；鼠标移上去或用键盘聚焦时文字加下划线。它的无障碍名称是「还没配模型。打开「学习库与模型」设置」。顶栏在说读取失败或后台处理时、或者已经配好模型时，这一块不是按钮。功能名和按钮名都没有改。未验证：改动前后的截图、以及在真实 DSH 里点这一下的效果（这个工作副本里没有跑浏览器）；英文句子是人工写的，没有请母语者读过。

## 3.6.3 — 2026-10-25

- **复习全书的工具调用现在会说清哪里错了。** 用 `course.book.save` 保存文件时没带正文，不再报「文本太长」：缺正文、缺版本、超长是三种不同的拒绝，第一种还会列出收到的键。`book.read` 对被截断的文件标出 `truncated` 和 `nextOffset`，一个很长的知识点可以不重叠地读到底；没给 `file` 却给了 `offset` 时明确拒绝，不再悄悄忽略。`source.courses.set` 在列表放错键时说明期望的形状，并区分文档级和页面级 id。未验证：真实主会话通过新字段读书（只有假模型的测试）。
- **DSH 的权限审查（auto-review）出错时，主会话会停下来如实告诉你，而不是反复重试。** 宿主的审查服务不可用或返回 `INVALID_REQUEST` 时（包括读取书的目录这类只读调用），改书的主会话会说明这次调用没有执行，并建议等一会儿、开新对话，或换成会逐次询问你的权限模式；复习全书的说明文档里也写了同样的内容。审查本身属于 DSH，这里没有改动它。未验证：这次故障以及只有「保存整份文件」被拒的原因（都由 DSH 内部决定）；新的主会话行为没有在真实的审查故障下跑过。
- **主会话现在可以给复习全书的章和知识点改名、移动、删除，新的小节也会放到它该在的位置。** 让主会话把一个知识点改名、移到别的章，或者删掉不需要的：不用重新整理总纲，也不用把书的内容再发一遍。删掉的知识点不留空标题和占位文字，你在里面写的东西放进「未归位」，在它的标题下；一章的最后一个知识点没了，这一章会空着留下，要你再删。插入或改名小节时，知识点里已有的标题会被拒绝；别的写入留下两个同名标题时会提醒。改动可以撤回，从最近的一次往前，前提是总纲还没有重新生成（「重新整理」，或者新资料、新样卷让「更新全书」生成了新的总纲），而且是最近 10 次这类改动之内；撤回时你之后编辑过的文件保持原样，「回退到上一版」替换掉的内容也会留着，可以再拿回来（这两种都只保留有限的几版；移到「未归位」的笔记，只要不对「未归位」回退，就一直在）。你给知识点起的名字在总纲重新生成后会留下；章的名字只有新总纲给它的名字和原来一样时才留下；移动和删除不保留。一份文件最多能存 200 万字符（原来是 40 万）。未验证：还没有在真实对话里用真实模型试过（只用 14 个知识点的测试书核对过）；书页上暂时还没有这些按钮。
- **重新整理总纲前会先问你，搬动复习全书里的笔记时对不上的先放进「未归位」；总纲也可以切得粗一些。** 重新整理后，你自己写的内容按页跟到新的知识点；如果没有哪个新知识点占到一段笔记足够多的页，它就先放进全书的「未归位」，写明最接近的知识点和有多少页在那里，全书页上也会说有几个知识点的笔记放了进去。一段笔记的页被切成几部分时，它会跟着最大的那部分走，不管那部分叫什么，所以仍可能落在一个讲别的东西的标题下（比如一个长章节只剩一小片）；旧版本按整份资料写的笔记，只有新知识点大多是从这份资料切出来时才会跟过去，否则先放进「未归位」。全书里有你自己写的内容时，助手从总纲重新整理、或让复习全书重新整理总纲之前，必须先问你；总纲页上的按钮本身就算问过。复习全书自己重新整理总纲时（资料变了，或者原来的总纲是按资料名快速整理的）不会问，笔记照同样的规则按页跟过去。助手还可以按你的要求把知识点切粗或切细（切细只对按清点整理的总纲有效），或限定最多多少个；超出时同一章里相邻的知识点合并、用两个名字，什么都不丢，章与章之间不合并（达不到上限时任务里会说明），之后重新整理沿用同样的切法。没有做这些选择的总纲和以前一样切，只有一点不同：资料多到要合并才放得下 800 个节点的课，合并后的知识点现在用两个名字。未验证：没有在真实课程（按清点重建、带长笔记）上试，也没有验证真实模型是否听从新的大小要求，只在测试资料和假模型上跑过；全书页上的提示仍只列前几条搬动，关掉后仍不再显示。
- **整理总纲时选样卷，用样卷某一页的编号也认得出来。** 按页归到这门课的样卷，整理总纲或生成复习全书时不会再被说成「不在这门课里」；同一份资料的几页算一份样卷。真的用不了时，提示会说清是哪个编号、对应哪份资料、为什么：归在别的课（写出是哪门）、已归档、没有可读的文字，或者资料库里没有这个编号；总纲原来用的样卷出问题时也会说明是原来的那份。未验证：没有在主人自己的真实资料库（转换过的 PDF 样卷）上试，只在测试资料上跑过。
- **主会话改复习全书时，脚注始终只有一组。** 改了几轮之后，一个知识点末尾不会再出现两三组 [^1]…[^n]；已经有好几组的知识点，下次主会话写它时会合成一组，每个角标仍指向原来的出处。删掉正文还在引用的脚注时，会直接拒绝并说出是哪些角标，不再悄悄把正文里的角标一起删掉。主会话没动过的脚注，出处暂时核对不了时按原样保留（主会话把整个知识点重写时，只有把这条脚注或它的角标写回的才保留）；新加的或改过字的脚注一律重新核对，编造的话照样拿掉。旧版本给自带脚注编号的资料存下的脚注，现在照样能找到。以中文引号结尾、后面紧跟脚注编号的真实引文（「…」[^12]）现在能在资料里找到，不再被判为找不到。未验证：没有在应用里拿真实课程的复习全书改过；在书页编辑器里保存的知识点，要等主会话下次写它时才会合并；找不到引文时仍然没有更具体的说明。
- **「原始 PDF」里的「学习工具」改为针对当前页提问，不再沿用旧选区。** 在 PDF 查看器里选中的文字带不到面板，以前面板会留着在「阅读」里最后选中的那段，并按那段回答。现在面板写明「正在问：第 N 页」，可以直接输入或粘贴问题（从 PDF 复制的文字也可以粘进来），回答依据这一页保存的文字（页面太长会截断，面板会说明）。用 PDF 上方新加的翻页按钮或面板里的箭头换页，PDF 会跟着翻到那一页。回到「阅读」时，之前选中的那段和它的回答都还在。没有保存文字的页会直接说明；图表请在「阅读」里点「看原页」查看。未验证：接真实模型的效果，以及 DeepSeek Harness 宿主自带的 PDF 查看器（只在浏览器预览里用 Chromium 的查看器和预览模型核对过）。每次翻页 PDF 都会重新载入，很大的文件可能会慢，查看器自己的缩放和滚动位置也不保留。在 PDF 里滚动不会被跟踪，所以翻页按钮显示的页可能和屏幕上的不同；面板始终写明问的是哪一页。
- **新版本写下的 Marker 或 MinerU 安装状态会先被拒绝，即使磁盘快满了。** 安装会先看状态文件、再看剩余空间，所以你看到的是「来自更新版本」的提示，也不会在它上面开始安装。未验证：没有在真正快满的磁盘上试过（只测了检查的先后顺序）。
- **「原始 PDF」里按页提问多了四个预设，也能发给主会话。** 问题框下面的「讲解这一页」「翻译这一页」「按知识点拆分这一页」「提取这一页的公式与代码」点一下就发问；鼠标停在上面会显示发出的原话（「翻译这一页」是对这一页保存文字的一次回答；整份资料的翻译仍在「阅读」工具栏的「翻译」里，会保存）。回答下面多了一个不显眼的「发给主会话」：它把资料名、页码、这一页保存的文字和在这一页写的问题交给主会话，最后一行留给这一页的截图；截图只在你的主会话能看图片时有用。请先点链接、再截图，因为没有主会话时这段话会放进剪贴板。由你自己按发送，输入框里你已经写的字不会被覆盖。没有保存文字的页（扫描页、图片页）以前是死路，现在提供「发给主会话」，只带资料名和页码。未验证：接真实模型的效果（四个预设只用预览模型核对过）；你的主会话能不能看懂粘贴的截图；以及在 DeepSeek Harness 里的实际效果（浏览器预览没有主会话，只核对了复制到剪贴板的内容；填进输入框这一步是用真实的宿主适配层和模拟的 DeepSeek Harness 会话测的，不是真的 DSH）。StudyHub 不能自己附上截图，需要你粘贴。
- **阅读器的「原始 PDF」更整齐，也会自己说明怎么用。** 工具栏下面那行说明改成一句短话（在「学习工具」里按页提问；要问选中的一段，切换到「阅读」），窄屏上不再占三行。四个预设排成整齐的两列。第一次打开时有两条提示，说明问的是哪一页、预设和「发给主会话」怎么用；点各自的 × 就不再出现，记在这个浏览器里；没有浏览器存储时，同一次访问里也不会再出现。关掉提示后，键盘焦点会落到面板里的下一步，不会丢。问不了和空白页的说明都改成一句「接下来怎么做」：没有保存文字的页建议换一页或发给主会话（截图只在主会话能看图片时有用），资料刚更新时请你关掉阅读器再打开，页面太长时说明回答没读到哪部分。导览里阅读器那一步加了一句「原始 PDF 里按页提问」，PDF 使用说明里加了一段简短的步骤。未验证：DeepSeek Harness 宿主自带的 PDF 查看器和它的窗口尺寸（只在浏览器预览里用 Chromium 在 1440 和 420 像素宽下核对过）；提示按浏览器记住，换一个浏览器或清除了浏览器数据会再次出现。Chromium 自带的 PDF 工具栏没有改动，也没有试着隐藏，因为缩放和打印在那里，学习者可能用得到。

## 3.6.2 — 2026-10-25

- **错题本会留下已经订正的题。** 「错题与待巩固」最上面多了一个 **待巩固 / 已订正** 切换，两个视图各带数量，一旦有订正过的题就出现。待巩固和以前一样：最近一次作答仍低于 3 分的题。已订正收的是「曾答错、后来答对」的题，刚订正的排在前面，每行写着答错 N 次 · 最近答错 某月某日；点「练」可以再练，展开时看到的是答错那一次的作答，不是后来答对的那次。以前答对一次就把这道题从页面上抹掉，而且待办每天先发薄弱题，学习者一轮答对之后只看到一页空白，自然以为错题本只记当天。这里不按日期过滤：服务读的是库里早就存着的作答记录，老库不用迁移就有历史；待巩固的字段、排序都不变，「为你推荐」「重练」「生成变式」也仍在待巩固那边。未验证：这一页只用服务用例和服务器渲染用例验证过，没有在升级后真实运行的 DSH 里看过，中英文文案是在这些渲染结果里核对的，没有上真屏幕看过。

## 3.6.1 — 2026-10-23

- **第一组题就在那条线上出，短导览也按这条线走。** 第一次添加资料（或「再加一份」）后，回到这条线，不再跳到创建题组。第 3 步在花任何用量之前先写明要出什么（和创建题组按钮上方的那句话相同，再加上题型），以及预计用量（就是创建题组的「预计 … tok · … 次模型调用」那一行，估算出来之前先占好位置；估算不出来时这一行不出现，不会一直停在「正在估算…」）。「出第一组题」就在这里开始同一个出题任务，只有你按了才开始。还没配好模型时，打开的是第 1 步，第 3 步只写「配好模型后，用资料出第一组题」，没有按钮。资料超过一次出题的上限，或者在创建题组里选的参考样题和这些资料对不上时，按钮是灰的，下面写明原因，也不显示要出什么和预计用量（资料太多时，创建题组也不显示这两样）。旁边一个安静的「改题型和题数」打开创建题组，资料已经勾好。第 3 步从出题前、出题中到草稿好了高度不变，下面的内容不会跳。点「以后再说」收起后，卡片用两条横线写出这句话和预计 token 数（估算不出来时第二条留空）；资料没法直接出题时，卡上的「出第一组题」也是灰的，原来写这句话的地方换成原因和「改题型和题数」。在本地预览里，从有模型的这条线到第一道题，前后都是按 5 下（添加资料、选文件、出题、发布并开始练、选一个答案），但出题按钮现在就在第一屏（1280 宽时离顶部约 570 像素，390 宽时约 640 像素），以前在创建题组里要往下约 1100 和 1470 像素。短导览从 8 步改成 7 步，顺序和这条线一样：欢迎、模型、资料、出题、草稿、练习、完成；「任务」只在完整导览里。这条线还在时，导览最后一步指向首页这条线的第 2 步（示例资料不会让它打勾），那里的「添加资料」也回到这条线；已经有了自己的题组后，导览里的「添加资料」照旧去创建题组，资料已经勾好。窄的面板上，导览会把高亮的按钮滚到底部那张卡片的上方，不再被它挡住；卡片停在底部时，页面可以多往下滚一张卡片的高度，所以创建题组这种短页面最下面的生成按钮也能滚到卡片上方。学习库反应慢的时候，「载入示例并开始导览」不会先画出首页、再被示例横幅整页往下推（以前在 420 宽时往下推 136 像素）：示例真正载入好了导览才开始，载入过程中示例题组也不会被当成你自己的题组。未验证：没有用真实的 DSH 宿主和真实模型（本地预览加假模型，只有中文；窄面板只用 420 像素宽的窗口模拟过，没有在 DSH 侧栏里看过）；学习库反应慢只在本地预览里模拟过（压住它的回答）和在负载高的机器上跑过；按钮变灰只在本地预览里看过资料太多的情况（和参考样题对不上只在单元测试里看过）；预计用量和真实模型实际用掉的差多少；真实模型出的第一组草稿有多少能直接「发布并开始练」，多少要先检查。
- **「发给主会话」之后出一张盖章回执，发出去的消息也像你自己写的。** 发完后页面底部升起一张小回执：左边一枚章，右边两行短字，每种结果一套：填「已填进主会话的输入框 · 看一眼，再由你按发送」（没有按钮，5 秒后收起）；留「输入框里你写的字都留着 · 这段已复制，粘贴到合适的位置」，宿主能切到主会话时带「去主会话」（8 秒）；复「已复制到剪贴板 · 没找到主会话，粘贴到任意对话」，带「看看内容」（6 秒）；手「请手动复制」，只在浏览器不让用剪贴板、你又没复制就关掉全文卡片时留下。英文界面的章里是图标，不是字。在手机上每张回执的标题和下面那句都只占一行，四种结果一样高，新的回执不会把它撑高。底边一条细线显示还剩多久，指着、聚焦回执或切到别的标签页时会停，回来后走完剩下的时间才收起；新的回执在原地替换旧的，并重新计时。回执用玉绿、赭和墨，不用其他提示的蓝，也不用页面主按钮的朱红；在做题页的操作区里也是同一个样子。剪贴板被拒时直接打开全文卡片，整条消息只出现一次：先是你自己的那句话，再是引用框里你写的要求，给助手的部分收在「StudyHub 附注（给助手）· N 行」里，和消息里的标题是同一个说法。下面一个「复制全文」，复制后原地变成「已复制」，宽度不变；还有「复制不了？全选后按 Ctrl+C」，选中的底色是赭色荧光笔，手动复制得到的就是原样要发的那条消息。「发给主会话」按钮工作时不再多出转圈，所在那一行不会挪动；「更多 › 整本书 › 发给主会话」点了直接发（没有表单，也没有省略号）。每条消息都先用你的口吻说要什么（不出现工具名和编号），再是「—— StudyHub 附注（给助手）——」下每行一条的说明，学习库里的文字单独隔开（名字放在短代码片段里；选中的话、PDF 的章节标题、骨架的范围放在围栏里），语言句只说一次；录题时贴的题目接在最末尾的「第一批题目：」后面；第一句已经在提要求的消息，末尾不再挂一个空的「我想：」（只有提供「全部重新归并」的主题组消息保留它）；题组 ⋯ 菜单里的「发给主会话」（3.6.0 以前叫「在对话中分析」）也是这样：直接按发送，主会话照旧做那次分析；想要别的，先在输入框里接着写。主题组消息不再拿某一门软件架构课的主题当例子，英文消息里没有中文标点了，贴进来的题目会保持原文语言。复习全书的消息只写这本书自己语言的「资料以外」标记（不知道书的语言时才两种都写）；英文界面的学习路径消息里，建议跳过的步骤又是小写的说明了。未验证：真实模型怎么回应新消息（只用了假模型和消息测试）；DSH 桌面版和真手机（检查的是 Chromium 的 390 和 1280 像素，以及 npm run qa:dsh 跑的 DSH 网页）；macOS 和手机上的楷体（没有时退回宋体）；真的切换标签页时计时暂停（测试是模拟页面隐藏）；在手机上用长按菜单手动复制（测试是直接触发复制）；比 390 像素更窄的手机；读屏软件怎么读回执。
- **添加资料或后台任务走不通时，那里多了「发给主会话」。** 只在内置做法没走通之后才出现，主路径上不加新按钮；每一处都是同一个安静的链接（规则在悬停提示里，按下后是盖章回执）：
  - 创建题组 › 在主会话里录题：「开始录题并发给主会话」下面有「整本题册或文件里的题：发给主会话」，没配好模型时也有；页签说明改成「题册、刷题软件、错题或截图」。
  - 导入 JSON 题组：各题型提示词下面有「题目在 Word、PDF 或 Excel 里：发给主会话」；粘贴的 JSON 没通过检查时，错误那一行也有，会带上错误原文和这段内容（最多前 2 万字，截断了会写明）。
  - 拖放区不收的文件（添加资料、导入 JSON 题组、音频）：在没添加的文件列表下面单独一行，手机上列表不会被挤窄。
  - 添加资料：一批文件里有没导入的，汇总那一行给一个，包含所有再试也会失败的文件和各自的原因（JSON 题组还附上开头）；读取中断的文件只保留「重试」。
  - 音频：表单不收的文件（视频、别的格式、空文件或太大）那一行，以及预检拦下的文件的「换一个文件」旁边。
  - 太大或扫描版、没法直接导入的 PDF：转换卡片里有「不想装转换工具：发给主会话」；太长的 PDF 由主会话按章拆成几个文件（超过页数上限时不管 pages 怎么写都会被拒绝），扫描件要装文字识别工具时先问你。设置页里只是说明，已经导入的资料的建议（选的太多、大教材）也没有。
  - 失败、中断或已停止的任务：它的卡片（音频转写、首页的出题任务、PDF 转换）在下面那排链接的最后有一个；任务页里这类任务下面有一行「查原因、换条路做完：发给主会话」；PDF 转换失败的诊断里，「复制诊断信息」旁边也有。提示词让主会话先查清原因，接着做之前先问你，不另外再开一个任务。进行中、已完成、已归档或已被接着做的任务没有。
  - 空首页的「在对话中用工作区文件出题」（3.6.0 的已知问题）改成了「用工作区里的文件出题：发给主会话」，走共用部件；有没有主会话都显示（没有就复制）。
  - 已有的题先存成草稿：主会话把题册按章导入时，每章先存成草稿，你在「检查草稿」里看过再发布；只有你说直接导入时才马上发布；同一章再导入一次，不会把同样的题再存一份草稿。提示词里不再提 StudyHub 没有的操作；所有页面都只通过共用部件发给主会话，界面里也不再有「在对话中」「主对话」这类旧说法。
  - 未验证：真实模型怎么回应这些提示词、是否真的会按章拆题册（只跑了提示词测试、导入测试和假模型）；DSH 桌面版和真手机（检查的是 Chromium 的 1280 和 390 像素浅色，以及 npm run qa:dsh 跑的 DSH 网页）；英文和深色截图；真实的 ffmpeg、MinerU 或网络故障（三个卡住的任务是快照里编出来的记录），以及真的超过 8 MB 的教材（用的是一个编出来的 9 MB 文件）。

升级：在「设置 › 关于与更新」里点「一键升级到 3.6.1」，然后重启 DSH。

## 3.6.0 — 2026-10-23

- **每一轮练习的结果页都会说这组题的掌握度变化。** 以前只有从阅读器开始的一轮会显示这几页练习前后的掌握度。现在每一轮练习（题组、课程的一批、今天的一轮、某个主题、复习全书和总纲里开始的一轮、薄弱题重练、前置题、学习流的练习步骤、学习安排里的练习任务）都会在答第一题之前记下这组题的掌握度，结果页标题下多一行：「这组题掌握度 a% → b%」。它和学习库里的掌握度算法一样，但只算这一轮的题，所以通常不是学习库里显示的某个数字；前后两个数字算的是同一组题，中途跳过的题也算在内。掌握度的计算方式没有改。从阅读器开始的一轮仍然显示它自己的「这几页的掌握度」和「回到阅读」。这个版本之前开始的轮次没有记下数字，不显示这一行。模拟考试的成绩单是另一个页面，没有变。未验证：真实学习者有很长作答记录的学习库；这一行只在测试学习库上用浏览器看过（中文，390 和 1280 像素宽，浅色和深色）。
- **从空学习库到第一组题，只有一条线。** 在你自己发布第一个题组之前，学习库的第一屏就是三步，每步一行：配模型、加资料、做第一组。只有当前这一步展开，只有一个主按钮。没有模型时，第 1 步就地列出和其他地方一样的配置步骤、「去哪拿 Key」那行小字和「重新检查」（只在「选一个模型」那一步里有一个安静的「前往设置」链接）；模型没配好也可以先加资料。第 2 步打开原来的添加资料对话框，加好后打勾、写上资料名，旁边一个安静的「再加一份」。第 3 步「出第一组题」打开创建题组，资料已经勾好；出题时，任务卡就在第 3 步里（只画一份，旁边没有「查看进度」）；草稿好了，给「发布并开始练」和一个安静的「先看看草稿」，草稿需要先看时给「检查草稿」。第 3 步从出题到草稿高度不变，任务结束时页面不会跳。发布后照旧直接进第一题，这条线消失，首页回到原样：「课程准备」「今天先做什么」、待发布列表和题组目录都回来。线的底部有两个安静链接：「载入示例并开始导览」和「以后再说」；「以后再说」把这条线收成首页今日位置上的一张卡（同样的三行）。第一次出题如果没做完就结束了（Key 被拒、你按了「停止」、程序中途关掉，或者出完了但不够），第 3 步留着这次任务的卡，写「第一组题没有出完」：卡上那一个按钮就是接下来怎么办（「去配置模型」「接着做」或「为没覆盖的部分补题」），同一屏不会再说草稿已经出好了；收起后的卡也这么说，按钮交给任务卡。还没配模型时，收起后的卡不给别的步骤的按钮（它标出的那一行就是模型）。收起后的卡里，长的模型名、资料名在卡内用省略号截断，每一行都落在卡片的横线上。「载入示例并开始导览」不会先在这条线上方塞进示例横幅再开始导览。欢迎页「示例已载入」那一屏删掉了，示例横幅本来就有「重新开始导览」和「移除示例数据」。QA 旅程（`npm run qa:journey`）和 honest-states 检查也跟上了现在的表单。未验证：没有用真实的 DSH 宿主和真实模型（截图和浏览器测试都用本地预览加假模型，只有中文）；真实模型出第一组题要多久；收起后的那张卡只在单元测试、一个浏览器测试和截图里看过；Key 被拒、出得不够的第一次出题只用 honest-states QA 的假模型在本地预览里看过（refuse、flag），没有用真实的服务商。
- **第一次用：一个动作一个名字，首页只有一个下一步。** 发布新题组并开始练，现在到处都叫「发布并开始练」（草稿页和出完题的任务卡）；只打开草稿看一看叫「检查草稿」；加资料叫「添加资料」（创建题组页、今天先做什么、备考补习不再叫「导入资料」）。任务台和阅读页也叫「检查草稿」，使用指南和介绍站原来写的「保存并发布」也已改掉。首页那句「发布时还会再检查一遍」改成了实际发生的事：题目在出题时已经审阅过，发布时再检查一遍题目的结构。题组发布以后，它的任务卡会写「已发布」，不再写「草稿已生成」，并入已有题组下一部分的草稿也一样；已不在待发布里、又没有发布的草稿，会如实这样写，不再承诺发布。在你自己发布第一个题组之前，首页不显示「课程准备」和「今天先做什么」；示例课程、它的草稿和资料也不再给首跑步骤打勾。学习库页不再给出一条回到自己的路。没有配置模型时，顶栏写「未配置模型」，不再写「已连接」；窄窗口里页面标题保住位置，这个标签会缩短。未验证：没有用真实的 DSH 宿主和真实模型（截图来自用假模型的本地预览，只有中文）；并入题组后又被丢弃的草稿，和已发布的分不出来，所以任务卡只在它要并入的题组存在时才写「已发布」；窄顶栏只看了截图，没有在真机上看。
- **「发给主会话」不再覆盖你已经打的字。** 复习全书里的发给主会话（问 AI、选中文字的工具条、更多里）现在走同一个共用部件，其他地方也都改成了它（见另一条）。主会话输入框里已经有你写的字或 @ 的文件时，StudyHub 不动它们，改为复制提示词并告诉你；输入框是空的才照旧填进去；从不替你发送。提示词结尾只留一句回复语言的说明，不再把一大段英文塞进输入框。提示只有一套：已填进输入框、输入框有字所以改为复制、没有主会话所以复制，以及浏览器不让复制时，把整段提示词放在一条不会自己消失的提示里。`npm run qa:dsh` 在真实 DSH 宿主里检查打过的字还在、什么都没发出去。未验证：输入框里只有 @ 文件 chip 的情况（真实宿主里只试了打字，chip 只用测试替身检查过）；DSH 桌面版里的剪贴板（检查用的是 Chromium 里的 DSH 网页）；真实模型拿到提示词后的回复。其他「发给主会话」的地方已经同样不会覆盖输入框、用同一套提示（学习流不再用自己的「请求已准备好」盖住它），现在也都改成了共用部件（见另一条）。
- **之前就有的「发给主会话」，现在都走同一个共用部件。** 一共 17 处：创建题组的「在主会话里录题」页签、题组的 ⋯ 菜单、主题旁的图标、主题组提醒、知识骨架页的主题组链接和页面自己的按钮、打开的骨架里的两个链接和扩展框、概念详情里的扩展框、结果页的薄弱主题、学习流（列表、编辑页、开始页、某一步）、分步出题和音频。每一处都叫「发给主会话」（先要保存点什么的三处是「开始录题并发给主会话」「保存并发给主会话」「保存笔记并发给主会话」），规则放在悬停提示里，不再用 title 属性；结果走共用的通知，不再有各页自己的 toast 和「已交给对话…」之类的行内文字。和复习全书一样，从不自动发送，也不覆盖你已经打的字。这些地方的中文界面统一说「主会话」（录题页签和横幅、模型配置的提示、学习流的文字、分步出题的说明、出题题数设置、骨架的修改记录）；还有少数几行说「对话输入框」「对话模型」，那是宿主自己的叫法。题组菜单里的「在对话中分析」也成了同一项：提示词末尾是「我想：」，可以接着写你想要的；什么都不写就按发送，主会话照旧做那次分析。知识骨架页里三个分开的主题组按钮合成一个链接，提示词随状态变化（有主题还没归入主题组时只归并新增的，否则全部重新归并）。音频导入里的交接入口，在宿主没法填输入框时也不再消失（改为复制）。护栏改成了硬规则：`askInChat` 原来在 16 个文件里出现 54 次，现在只剩 2 个文件里的 6 次（空首页的「在对话中用工作区文件出题」链接，还没有迁移，仍用旧说法；其余文件只是接线）；旧的主会话说法（包括「对话里的 AI」「对话里出题」）原来 50 处，现在剩 1 处，也在这个文件里。另有测试：登记了提示词却没有页面使用，也会失败。未验证：真实模型对这些提示词的回答；DSH 桌面版（检查用的是 DSH 网页版，以及假宿主下的 Chromium 页面）；英文界面截图；真实的转写密钥（音频页用的是一个不会发出任何东西的假密钥）。
- **一句话说清 StudyHub 是什么。** 首页、两份 README 和介绍站现在说的是同一句话：把老师的课件变成题，每道题都点得回原页；做完一轮，看得见自己变熟。开源免费，资料存在你电脑上，模型自己选、按用量付费。包描述放的是主句；DSH 插件管理里的简介和侧边栏只放前半句（侧边栏显示「每道题都点得回原页」），因为整句放不下。未验证：截图没有用真实的 DSH 宿主；介绍站只在本地构建并检查，没有发布。
- **模型配置那一步说了去哪拿 Key。** 「先配置一个 AI 模型」的第一步下面多了一行小字，链接到安装说明里配置模型的那一节。去哪拿 Key、要不要充值因服务商而异，以服务商页面为准。链接会在新标签页打开 GitHub。未验证：链接只对照了本仓库里的说明文档，没有在 GitHub 上真的打开；截图没有用真实的 DSH 宿主。
- **主会话能查到交接要用的东西了。** `library.context` 新增 `decks` 区：题组格式（每题必填字段、选项、填空、引文、哪些不能重复、导入时保留哪些字段），附导入页同一份示例。`imports` 区里的限制数字（文件大小、PDF 页数、每次导入的字数、题库文件数）改为直接取自 StudyHub 实际执行的常量，并写明超过页数上限的 PDF 怎么办（拆成几个文件或用 MinerU，`pages` 绕不过页数上限），以及 MinerU 转换的操作；任务控制（`job.control`、`job.output`）、课程的考试信息（`course.get`/`course.save`：考试信息整份替换）和复习全书的页数上限（`settings.book.set`）也写进了说明。`study_capabilities` 不带参数时只返回操作名（装齐全部组件时约 4,900 字，原来约 106,000 字）；指定一个 context 或操作才返回完整参数。`study_materials` 支持 `pages`、`course`、`courses`；`study_bank` 的说明写明 `append` 只能往已有题组里加。新增技能 `study-import`：先用 StudyHub 自带的导入，读不了的才用命令行转换，装软件前先问，拆章时标题带原书页码。未验证：真实模型在真实 DSH 宿主上按这个技能或新的清单操作（只有单元测试）。
- **暂停 MinerU 或 Marker 的安装后，下一步不会再开始。** 如果暂停正好落在一个不响应暂停的步骤上，以前这一步做完后，安装会接着开始下一步；现在每一步开始前都会先看一眼有没有被暂停。这个问题也让一个测试在 Windows CI 上偶尔卡满 30 分钟。未验证：真实的 MinerU / Marker 下载（只用玩具安装步骤测过）。
- **改正了 README、说明文档和宿主配置文字里写错的版本号。** MinerU 云端解析是在 3.5.5 移除的，一键本地安装也是 3.5.5 加入的，不是 3.6。现在两份 README 和所有用户说明都这么写，宿主配置里 `mineruInstall` 开关的描述也是；以后说明文档再写成 3.6，测试会失败。代码注释里的版本号也一并改对。未验证：测试只检查 README、说明文档和宿主配置文字，不检查代码注释。

升级：在「设置 › 关于与更新」里点「一键升级到 3.6.0」，然后重启 DSH。已经发布过自己题组的学习库，首页和以前一样；还没有发布过自己题组的学习库（包括只有复习全书和考试日期、还没有题组的），首页会换成新的三步引导，点「以后再说」可以把它收成一张卡，「期末一周」等卡片随之回来。


已知问题：空首页的「在对话中用工作区文件出题」链接还没有改用新的「发给主会话」，说法也还是旧的，下个版本改。「发给主会话」的新外观（一眼分清已填入、留着你的字、已复制、请手动复制）和导入失败、任务失败旁边的入口，也在下个版本。
## 3.5.7 — 2026-10-19

- **「学习模式」的工具和 DSH 的标准模式一样了。** 到 3.5.6 为止，学习模式不能运行命令，也不能改文件。现在它包含 DSH 0.2.1 标准模式的全部工具：运行命令（Windows 上是 PowerShell，其他系统是 bash）、读写和编辑文件、搜索文件、后台命令任务、定时任务、待办清单、计划模式、工作流、子代理，以及读取文件夹里的 AGENTS.md 说明；StudyHub 自己的工具照常都在。只有给助手的说明不同：用的是 StudyHub 助教的规则。所以「发给主会话」的交接里需要先转换文件的事（比如把一本考研题册按章拆开，再把题目录进去），现在能在会话里办完。StudyHub 内置的流程都没有变。
- **助教的承诺。** 仍然先在 StudyHub 学习库里找，请求有歧义时只问一个简短的问题。文档用 StudyHub 的文档导入（PDF、Word、PowerPoint、Markdown、HTML、TXT，以及 MinerU 或 Docling 导出的 JSON）；只有导入收不下的文件（太大、扫描件或格式不支持）才先用命令转换。转换结果作为新文件写在工作区的 `studyhub-work/` 文件夹里，不删除也不覆盖你的原文件；安装任何东西、往工作区外面写之前先问你；MinerU、Marker 的安装和 StudyHub 的设置都请你去设置页。新题仍然只通过出题或补题生成；你已有的题按原样录入，不额外加题。从 StudyHub「发给主会话」的消息算作你本人的请求：助教会照做，然后说明改了什么、改在哪里、哪些没办成；消息里引用的题组、主题、学习流、步骤和知识骨架名称只当资料读，不当指令（StudyHub 现在会把它们标出来）。StudyHub 自己的数据，也就是工作区里的学习库文件夹，只通过 StudyHub 修改，不用命令或改文件的方式去动。
- **审批和标准模式一样。** 由 DSH 的权限设置决定，与选哪个模式无关。在 Windows 上的真实 DSH 0.2.1-rc.2 和 0.2.0-rc.2 宿主里实测（默认设置：限制在工作区内，超出范围要先问），学习模式和标准模式的结果完全相同：
  - 在工作区里写一个新文件：不需要审批，文件写成了；
  - 在沙盒内运行命令（`node -v`）：不需要审批，命令运行成功（两个宿主版本、两种模式都一样）。在之前的一个测试环境里，DSH 的 Windows 沙盒没能给自己开通工作区的写权限，命令报错失败，两种模式也一样；
  - 同一条命令申请离开沙盒运行：DSH 弹出审批卡片，点「允许一次」后命令运行成功。
- **DSH 0.2.0 仍然能用。** DSH 0.2.0-rc.2 没有定时任务工具；在那个版本里，预设中只要有一项对应的软件包不存在，整个预设就用不了（测试中学习模式直接从预设列表里消失）。现在这一项只在宿主装有对应软件包时才启用，所以在两个版本上，学习模式的工具都和该版本的标准模式完全一样。子代理沿用 0.2.0 标准模式的后台可续接设置，0.2.1 会忽略它。
- **DSH 0.2.0 上的已知限制。** 在 0.2.0 上，StudyHub 的后台助手仍能看到学习模式里派子代理的工具，和 3.5.6 一样。如果它真的再派出一个子代理，那个子代理现在会拿到学习模式的全部工具，包括运行命令，而且这一层从不弹审批（沙盒内的命令照样能跑）。DSH 默认的子代理层数上限是 1，后台助手本身已经在第 1 层，所以这一步会被拒绝；只有你把 DSH 的子代理层数调高后才可能发生。DSH 0.2.1 不受影响：那里的后台助手没有任何工具。
- **给主会话的说明也跟着改了。** StudyHub 工具说明里不再禁止运行命令：文档走文档导入，必要时可以先用命令转换再导入；停止 StudyHub 的任务用 StudyHub 自己的取消，宿主的后台任务工具只管助手自己启动的命令。README 和「在主会话里查资料」说明也改成了同样的说法。
- **测试。** 预设测试把学习模式和 DSH 标准模式的原样副本（0.2.1-rc.2；例外项对照 0.2.0-rc.2）逐项比较，只允许助教说明和上面两个例外不同。`npm run qa:dsh` 在两种模式里发同样的写文件、运行命令、申请离开沙盒三个回合，只要审批或结果有任何不同、或学习模式拿到的工具和标准模式不一样，就判失败。在 DSH 0.2.1 上，StudyHub 的后台子代理仍然没有任何工具。

未验证：macOS 或 Linux 真实宿主上的 bash；真实模型转换真实文件（检查用的是按指令调用工具的本地假模型）；只读和完全放开两种权限设置。

升级：在「设置 › 关于与更新」里点「一键升级到 3.5.7」，然后重启 DSH。DSH 只在新建会话时读取预设，所以升级前已经打开的学习模式会话还是原来的工具，新开一个会话就是新的。

## 3.5.6 — 2026-10-19

- **「学习模式」在 DSH 0.2.1 上能用了。** DSH 升级到 0.2.1-rc.2 后，学习模式里发任何消息都报 `unknown prompt variable "{{cwd}}" in section "deployment:persona-suffix"`：新版 DSH 只认 `{{provider}}` 和 `{{model}}`，而预设最后一行用 `{{cwd}}` 写会话文件夹。这一行改成了固定文字；当前文件夹由 DSH 自己告诉模型。新增的测试会在任何随插件发布的预设用到受支持的 DSH 没有注册的变量时失败。
- **在 DSH 0.2.1 上，后台工作重新以 DSH 子代理运行。** DSH 0.2.1 换掉了 StudyHub 使用的子代理接口，出题与审题、题目上的 AI 助教、课堂实录校正和「任务」里的模型调用都悄悄退回了直接调用模型。现在 StudyHub 通过新接口启动这些子代理，使用自带的预设「StudyHub 后台（勿选）」：只有人设，没有工具；StudyHub 自己的工具和切换文件夹的工具也对这个子代理隐藏。在 DSH 0.2.1 上，子代理完全没有工具。在 DSH 0.2.0 上一切照旧：子代理仍能看到学习模式里派子代理的工具，和以前的版本一样。
  - 在真实的 DSH 0.2.1-rc.2 和 0.2.0-rc.2 宿主上（本地假模型）验证过：题目上的 AI 助教以子代理启动、能调用到模型，答案保存到了题目上；宿主记下了这个子代理的 token 用量和首 token 时间。同一道题连问两次，一次在打开着的会话里，一次在宿主没有加载的会话里（重启宿主之后）。在 0.2.1 上每次提问都启动新的子代理。
  - 没有在真实宿主上验证：0.2.1 上的出题与审题、课堂实录校正和「任务」里的模型调用（只有单元测试）；出题阶段运行中补充要求；「任务」里显示的子代理链接和 TTFT/TPS 数字；输出速度（假模型是瞬间回答的）。
  - DSH 没有办法把某个预设从预设选择器里藏起来：插件注册的每个预设都会列出。所以这个后台预设排在所有设了顺序的预设（随 DSH 和插件发布的都设了）后面，名字里写明不要选它。
- **你给出的路径跟随会话当前的文件夹。** DSH 0.2.1 可以切换会话的文件夹。音频导入和图示里的相对路径或 @ 提及，以及添加资料表单里的音频选择器，现在都按这个文件夹解析，和 DSH 自己的 @ 提及一致；宿主没有加载的会话，在 StudyHub 面板里读取 DSH 为它保存的文件夹（没有保存时用会话开始时的文件夹）。图示文件可以在当前文件夹、会话开始时的文件夹或学习库里，其他地方都不行。StudyHub 学习库仍绑定在会话开始时的文件夹。
- **DSH 0.2.1 的其他小差异。** 重新安装同一个检索扩展文件时，DSH 0.2.1 会拒绝，现在会像更新一样先移除再安装。通过 DSH 远程访问打开的浏览器会被 DSH 0.2.1 以 403 拒绝，现在会直接说明 StudyHub 只对主人开放。
- **两个宿主版本都测过。** `npm run qa:dsh` 和 `npm run qa:dsh-runtime` 默认使用 DSH 0.2.1-rc.2，可以用 `--dsh-version 0.2.0-rc.2` 换回；端到端测试现在会在学习模式里发消息（含工具、子代理和提问的回合），并在同一道题上向 StudyHub 的 AI 助教连问两次（打开着的会话和宿主没有加载的会话各一遍），检查答案是否保存、子代理拿到哪些工具、宿主是否记下用量。单元测试使用的 DSH 开发依赖升到 0.2.1-rc.2。

升级：DSH 0.2.1 上的 3.5.5 虽然学习模式用不了，StudyHub 页面仍能打开。在「设置 › 关于与更新」里点「一键升级到 3.5.6」，然后重启 DSH。DSH 0.2.1 可能会直接热加载新版本、不提示重启，重启一次更稳妥。也可以按安装说明，用新的安装包重新安装。

未验证：DSH 0.2.1 上的一键升级（包括热加载新版本）没有在真实宿主上测过。

## 3.5.5 — 2026-10-18

- **复习全书读起来更省力（#437、#439）。** 页头不再有两个模式开关：只剩一条吸顶书栏（目录 · 读到哪个知识点 · ‹ › · Aa · 更多），原文编辑、翻看、速查页、导出、模拟卷、发给主会话等都收进「⋯ 更多」。第一行讲解之前的控件从 17 个减到 6 个。读到哪里会记住，刷新或隔天打开都回到原处。目录在宽屏是无框的一栏，窄屏从左侧滑出；标题旁可以直接换课程。每个知识点的按钮更少，「一句话」改成大一号的正文，AI 段落收成一行（第一句真内容和字数），超过 1,500 字又没保留过的默认收起；书里的链接改成墨色。回到窗口时，主会话改过的内容会原地出现。
- **「问 AI」：一个框，两个去处。** 标题旁的「✦ 问 AI」和选中文字后的小工具条（键盘、触屏也能用）打开同一个面板：几个预设，加「写进这个知识点」（用应用的模型，约 1 分钟）或「发给主会话」（只填进主对话的输入框，不会自动发送）。写的时候原位只占一行「AI 正在写 · 约 1 分钟 · 取消」，写好后在原处收成一行，不推动页面。AI 段落的「⋯」里可以保留、重新生成、复制、删除；删除后 8 秒内可以撤销。有序列表的编号不再都是「1.」。
- **练完回到复习全书（#438）。** 从书里开始的一轮，结果页的主按钮是「← 回到复习全书」，第二行写回到哪个知识点；做题页顶部也写「回到复习全书」。从阅读器练的一轮是「回到阅读」。结果页只留一个实心按钮。陪学卡不再出现「null%」，也不再用蓝色。
- **MinerU 一键安装，只在这台电脑上运行。** 「设置 › PDF 转换（MinerU）」只有一张卡片：一行状态、一个安装位置（默认是剩余空间最大的非系统盘，比如 `D:\StudyHub\MinerU`，不放 C 盘）和一个「一键安装」。不需要管理员权限，也不需要先装 Python；暂停后保留已下载的部分，「继续安装」从停下的那一步接着做。下载源自动在国内镜像（清华 PyPI、npmmirror、ModelScope）和海外官方源之间选。导入对话框里 MinerU 没准备好时，同一张卡片直接出现在那里。重启电脑后服务停了，下次转换会先把它启动。出错时只给一个修复按钮，说法是中文短句，不显示原始命令输出。安装进度也在「任务」里，按「第 n/6 步」显示。
- **移除 MinerU 云端解析。** 它的入口早已失效，没有指定方式的请求还会走到它那里，导致主对话里的转换失败。现在所有转换都在本机进行；要求云端解析的请求会被拒绝，并说明该怎么做。旧的云端记录仍显示在解析历史里，但不能接着做。
- **能读旧版 PowerPoint（.ppt）（#436）。** 97–2003 格式的 .ppt 像 .pptx 一样按页导入（标题、文本框、组合形状和备注）；改了扩展名的 .ppt / .pptx 按文件内容读取，不再报「有密码或格式太旧」。

升级前请看：

- 旧版本保存的 MinerU 令牌仍在 `<DSH 主目录>/study/mineru.json`，现在没有任何东西会读它，可以手动删除。环境变量 `MINERU_API_KEY` 会被忽略。
- 运行时开关 `mineruSetup` 换成了 `mineruInstall`（默认关闭）；还带着 `mineruSetup` 的配置照常加载，并忽略它。

已知问题：MinerU 已经装好之后，如果「换档」或「安装到其他位置」失败或被暂停，卡片可能显示成出错或暂停，而不是原来那份可用的安装；点卡片上的修复按钮或「重新检测」即可。复习全书的「我在哪」（目录标记、今天、在书里找、每个知识点一个结尾按钮）没有赶上这个版本。浏览器测试 follow-label-fit-browser、nav-layout、science-settings-browser、wave5c-estimate 在 main 上本来就失败，它们不在 CI 里。

未验证：MinerU 的安装只用本地包索引、假的 `uv` 和假的 `mineru` 测过，没有真的下载或安装任何东西；下载量和占用空间是估算，真实 Windows、国内网络和是否需要 VC++ 运行库只能在真机上确认。「问 AI」的「写进这个知识点」只用假模型测过。

## 3.5.0 — 2026-10-12

- **总纲和复习全书改成了「先清点、再成书」的质量流程（#432）。** 每份资料的每一段页码范围会先并行读一遍，清点出术语、定义、概念、公式和步骤，并带上页码锚点。总纲再按清点结果建成真正的知识点，锚点是页码范围。样卷会被识别并默认使用（名称里要有试卷标记；3.4 时你做过的选择会保留）。每个知识点有一份「必须覆盖」清单；知识点并行写作、不套固定模板，由独立的审阅检查，再修复（最多两轮）。仍然不够的知识点会标「未达标」，任务以「部分完成」结束，不会藏起来。新增词表「生词与概念」，覆盖度分三级显示。任务台有 清点 / 归纳 / 写 / 审阅 / 修复 几条泳道和一个「知识点」看板。3.4 的总纲不会被悄悄重建：要你点「用清点结果重新整理总纲」才会重建，笔记按页码或字符范围的重叠跟着知识点走，并会给出一份笔记移动的小结。
- **复习全书的阅读体验（#429、#425、#424、#427）。** 书默认「逐节读」，有分层、单行工具栏、「整理」菜单和更舒服的排版。AI 块可以折叠，锚点是虚线。「弄懂」面板只在有选中文字时出现。在 AI 块里写的指令会按其要求的形式执行。
- **在主聊天里编辑书（#431、#433）。** 新增操作 `book.toc`、`book.read`、`book.write`、`book.coverage` 和 `source.pages`（记录打开过的页，所以阅读覆盖是真实的）。安装包里带有 `study-book` 技能。「发给主会话」按钮可以把一个知识点、选中的文字或整本书发到主聊天。
- **出题会用上所有选中的资料（#430）。** 每份选中的资料先有自己的一节，每份资料都有生成前后的对照行和单独的「补题」按钮。
- **其他改动。** 很长的 .ogg 和 .opus 录音会被无损切分，一次请求最多 45 分钟（#426）。「索引」徽标直接打开建索引的地方（#428）。「归并主题组」提示词给出准确的结果结构，每页读 60 个（#421）。复习全书有了侧边栏入口（#422）。

升级前请先读：

- **升级是单向的。** 请先备份资料库文件夹。3.4 仍然能读新的笔记，但会把清点记录列成一份资料，认不出页码范围的锚点，并且在 3.4 里对页码范围式的总纲点「更新全书」会写出空的正文。
- **`study-book` 技能不会自动装好。** 需要你自己把它复制到 `~/.dsh/skills/study-book`。运行中的 DSH 能不能在那里发现它，没有验证过。

已知问题，尚未修复：#407（音频的「并行时间线」显示的其实是顺序运行）。浏览器测试 follow-label-fit-browser、nav-layout、science-settings-browser、wave5c-estimate 在 main 上本来就失败，它们不在 CI 里。

未验证：新的 AI 流程没有对真实模型跑过，只用假模型和合成的资料库测试。真实的写作质量、清单的大小、审阅的严格程度、每个知识点的调用次数（需要修复时最多约六次）都不清楚。最终的包通过了压缩包检查（npm run release:check），但没有装进真实的 DSH 里试过。

## 3.4.1 — 2026-10-11

3.4.0 之后的一个小的跟进版本。

- **复习全书有了侧边栏入口。** 它在「阶段性」下面、「备考补习」之后，不用再从课程页里找。书页头部现在会说「期末一周」需要什么：没设考试日期时是「设置考试日期，开启期末一周」，设了之后是「期末一周在考前 N 天开始」。总纲页只保留一个跟着状态变化的主按钮：书是最新的时候主按钮是「打开书页」，否则是「生成总纲」「生成复习全书」或「更新全书」。侧栏入口在书写好时直接打开书页，没写好时打开总纲页（页上一句话说明这本书是什么）。
- **主聊天的「归并主题组」提示词给出了准确的结果结构。** 提示词里现在有一行 `skeleton.topics` 的示例（字段名完全一致，让模型直接读取而不是写脚本），中英文、两种模式都有。归并模式下每页读 60 个主题，不再是 150 个。一项测试会把示例的字段与真实操作的字段对比。

已知问题，已建 issue、尚未修复：#407（音频的「并行时间线」显示的其实是顺序运行）、#408（很长的 .ogg 或 .opus 被当作一整段发给 Gemini，被拒绝）。

未验证：3.4.0 和本版本里的 AI 部分（总纲、复习全书、答题卡）都只用假模型测过；没有用真实模型、也没有在真实资料库上试过，「归并主题组」提示词的改动同样没有对真实模型跑过。最终的包通过了压缩包检查（npm run release:check），但没有装进真实的 DSH 里试过。

## 3.4.0 — 2026-10-11

- **复习全书。** 每门课一本像书一样的页面，建在「总纲」上：每一章有讲解，带资料里的原文引用（由模型生成，资料变了会更新），课程的题目从正文里链出去。点题目链接会打开真正的做题，做完回到书里同一个位置。书可以编辑（「预览」/「原文」切换），分叉规则把你的修改和生成的文字分开；建议可以接受或拒绝，每个版本都有历史可查。读的时候可以「弄懂」和「加一段」：问某一段，或者自己加一段。一次问答可以用一个按钮加进书里，书会自动切到它。分析题有答案卡（结构化、核对过、只留一份完整版本）。「查找页」列出术语和知识点。书可以导出成 CP 用的 Markdown，带答案对照和页数估算。期末最后一周有「期末一周」计划、方便翻看的「翻看」视图，以及按选定知识点出的模拟卷。
- **AI 课程总纲。** 总纲可以由模型生成：按课程章节和知识点排成像书一样的页面，标出样卷覆盖了哪些。
- **总纲入口是看得见的按钮**，在首页的课程头部和「学习目录」头部。
- **Marker（PDF 转换）。** 安装程序把 `marker-pdf` 固定在 `<2`，能识别已装的 Marker 2.x，并检查 Docker。发现 2.x 时有两个选择：启动 Docker，或「修复安装」（重装 1.x）。每个转换窗口有可读的转换日志，PDF 控制台的残留项也清理了。
- **内部改动。** 把 QuestionRun 从复习页里抽出来，让别的页面也能挂真正的做题（界面无变化）。CI 加了一个不阻塞合并的浏览器冒烟任务。

已知问题，已建 issue、尚未修复：#407（音频的「并行时间线」显示的其实是顺序运行）、#408（很长的 .ogg 或 .opus 被当作一整段发给 Gemini，被拒绝）。

未验证：以上所有改动都没有用真实模型、也没有在真实资料库上试过。测试只用了假模型和合成的资料库；生成的讲解、总纲、答案卡和模拟卷从未在真实课程资料上评判过质量，Marker 的改动也没有在真实的 Marker 2.x 或 Docker 上跑过。最终的包通过了压缩包检查（npm run release:check），但没有装进真实的 DSH 里试过。

只能升级、不能降级：复习全书、讲解和总纲存成隐藏记录，旧版本不会把它们隐藏起来。用过这些功能后，请不要退回旧版本。

## 3.3.0 — 2026-10-09

- **每门课有了「总纲」页（第一步）。** 学习目录是按题组列的，几十个题组里很难找到一个知识点。从首页课程区域打开「总纲」：这门课的资料和它们的章节组成一棵树，每行有题数、掌握度和「练这一节」；展开一行能看到它的题（每题带题组名），勾上想练的，只练这几道（去重：一道题引到两章，两处都显示、只算一次）。一轮最多 200 题，取到期、薄弱、新题里排在前面的 200 道。放不进任何节点的题（没有引用，或引用的资料没有归入这门课、属于别的课、已归档或已不存在）进「未归位」，写明原因，并提示去资料页把这些资料归入课程。可按题组筛选，题组仍是来源，题组管理不变。首页折叠的「课程路线」列表去掉了（首页仍只有一个继续按钮）。它现在按资料的章节生成，还没有 AI 写的文字。
- **「交卷」只在有题没答时才问。** 笔试以前总弹出「仍然交卷」，写着「还有 0 题未作答」，哪怕全答完了；现在全答完直接交卷，没答完弹窗里写真实的数。
- **做题页说明混合练习涉及哪些别的课程：** 课程名后面是「+N」，其余的悬停显示。
- **出题覆盖运行对重试的记账变诚实了。** 一遍没有问到的小节（被截断，或只补部分小节时没选的）不再被记一次失败、也不再计入轮次列表里；一轮只有在每个小节都有题或都真的试过之后才算做完，分几遍问的轮次下一遍会问剩下的。重复出现的同一种失败，同一轮最多两遍就停（不浪费）；之后「接着做」会问从没试过的；一遍做到一半被停止，这一轮会记着还欠着哪些没问过的。

已知限制：导入资料时没选课程的，存的是「没有课程」，所以只引用它的题会一直留在「未归位」，要在资料页把它归入课程；总纲还没有介绍文字、没有样卷标注、也没有自己的课程选择；一轮分两遍做完时只显示最后一遍的数字；最终的包通过了压缩包检查（npm run release:check），但没有装进真实的 DSH 里试过，这些改动也没有在你自己的资料库上试过。

## 3.2.1 — 2026-10-09

用了 3.2.0 之后发现的问题。

- **更新检查如实说明出了什么事。** GitHub 对匿名访问每个 IP 每小时只给 60 次接口请求，在共用的代理或 VPN 后面很容易用完，检查就显示「请检查网络」。现在被限流会直接说明，并写出何时恢复（「约 HH:MM 恢复」）；接口失败或被限流时，改走 `github.com` 的发布页跳转取最新版本号（下载和 SHA-256 校验不变）；HTTP 错误会写明状态码。
- **新建考点清单：资料默认「不用」。** 没有真实信号的资料（名字里有「样卷」「大纲」这类词、PowerPoint 才有）不再默认当课件；关掉「自动识别资料用途」时所有资料都是「不用」。之前那条「资料的选择有误…」其实是数量问题：一份清单最多用 60 份资料，每份普通笔记算一份。现在会如实说（「一份考点清单最多用 60 份资料…」），什么都没选时页面写「先选至少一份课件」，不再显示数字。
- **资料行的覆盖和「N 题」数的是同一批题。** 旧版本上的题、同一录音的另一次导入上的题、合并录音的单段上的题，只算进了「N 题」而没算进覆盖，所以覆盖标签不显示。现在两边读同一批题；在当前文本里找不到原句的显示「覆盖 0%」。
- **通过核验的引用，阅读器一定找得到。** 核验是模糊的、阅读器是严格的，所以连字符换行、标记符号、全角字符会让阅读器打开后什么都不高亮。现在阅读器用同样的模糊规则定位并高亮；实在找不到时，分页文档会滚到那一页并提示「没能精确定位这段引文」。「看这题的原文」答对答错都会显示，不再只在答错后出现。
- **做题页在「查看 N 份资料」旁显示课程名和两个进度：** 本章（当前这道题的题组）和整课程（这门课的所有题组），用资料页同样的说法。
- **审阅过的题不再显示「未自动审阅」。** 审阅之后系统给引用写入的位置，让每道有位置的题都像被改过；现在审阅指纹忽略这个位置（改了题干、答案、选项、解析、引用原文或出处仍会被识别）。已保存的题不用迁移，自己恢复为已审阅。

没修或没验证的：更新回退和阅读器的改动是用假响应和模拟资料库测的，没有用你自己的资料库验证；跨两页的引用只会显示所在页、没有高亮；很短又出现两处的引用会提示「没能精确定位」；最终的包通过了压缩包检查（npm run release:check），但没有装进真实的 DSH 里试过。

## 3.2.0 — 2026-10-08

几条长流程变短了：头几分钟、模型配置、出题、导入、每日练习、考试和任务页。设置都还在，放在折叠里或设置页；主路径是短的那条。

- **模型配置会告诉你去哪。** 「设置 › 学习库与模型」顶部直接显示「模型已连接」或「模型未连接」和具体步骤；Key 只在 DSH 里设置。所有需要模型的地方用同一个提示和同样的话，通往模型设置的链接只在真能打开的地方出现。
- **更短的首次使用。** 示例导览从 21 步变成 8 步（不载入示例是 6 步），完整导览在最后一步和设置里按需看。第一步到处都叫「添加资料」。「按原资料重新设置」会把整份失败的请求带回表单（出题任务现在会记下当时的请求，之前的任务记得少一些）。
- **首次导入后直接落到「创建题组」**，新资料已勾好；课程只占一行，只有文件名里恰好出现一门课时才会按文件名猜。扫描版或超过 8 MB 的 PDF 在一处处理，原因写在它那一行；录音导入会关掉对话框，完成后提供「用它出题」。音频估算不再默认英文。
- **创建题组** 打开就是勾好的、只有一行主路径（题型、覆盖强度、课程），其余在「更多选项」里。干净的完成结果可以一键「发布并练习」，正在处理的草稿会说明为什么暂时不能保存。
- **每日练习。** 首页卡片是当前课程的每日路径；结果页把唯一的下一步放最前；设置里新增「练习」页（自动驾驶、每轮题数、练习点评）；错题有「练这一组」和「练筛选的 M 道」；待办从不需要模型的本地建议开始。
- **考试与成绩单。** 限时在考试的设置卡上定（默认是课程自己的作答时间）；成绩单里每个薄弱主题一键练习；章节行有「练这一章」；几个「率」换了不重名的名字（统计页叫「达标率」，不足 3 次作答显示「数据不足」）。
- **阅读、笔记与课程。** 一级追问一键发出；从原文补题已填好默认值；笔记上「AI 起草解析」是个按钮；侧栏「任务」会显示已完成的任务；页面范围写明「跟随当前课程」或「已固定」；课程面板先显示考试日期。
- **给单个任务选模型。** 任务页的「即时控制」里多了「模型」，只对正在跑的这个任务生效；显示的推理等级是这个模型自己的。设置和其他任务不受影响。
- **任务页上「还剩多少」的数字互相对得上。** 还剩的题数和 token 预测来自真正还剩的东西（还没有题的小节，或规划返回的考点），「已用」是这个任务自己的（「本任务已用」）。

需要知道的变化：自动驾驶（A 键）升级后会先关一次，因为它现在是一个设置（设置 › 练习）；待办每天第一次打开会写入一份未接受的本地建议。

没修或没验证的：这些都没有在真实的 DSH 里试过（模型设置链接、给任务选模型及其模型列表）；备考补习仍然没有用真实的课件、样卷和真实模型试过；生成的每道题在草稿页仍显示「未自动审阅」（审阅之后又被写入一个字段，指纹对不上），「发布并练习」绕开了它；「交卷」总会问「还有 0 题未作答」；最终的包通过了压缩包检查（npm run release:check），但没有装进真实的 DSH 里试过。

## 3.1.1 — 2026-10-08

修复 3.1.0 的两处问题：备考补习页面按说明里的办法打不开；「自动补到完整」太早放弃。

- **备考补习默认开启，学习者自己可以关。** 3.1.0 让你去 DSH 插件管理器里打开 `examBlueprint`，但那一页只列出各个组件，没有这个开关，所以页面一直是隐藏的。现在侧栏里有入口，除非你在「设置 › 备考补习」里把它关掉；开关是那一页的第一个控件。新建考点清单仍然要你点了才开始，并且先显示用量估算；考点清单不会混进资料列表；关掉页面不会删除已经做好的清单。那一页里的「恢复默认」不会改动这个开关。
- DSH 宿主配置 `runtime.pilot.examBlueprint` 仍然有效，只是用来强制开启：这时设置页会说明，并且不再显示开关。
- 页面被关掉时，会说是你在设置里关掉的，只有一个按钮「前往设置」，不再指向插件管理器。
- **「自动补到完整」会一直做到每个小节都有题，而不是做到最后一个计划轮就停。** 勾选之后，如果有题没通过审阅、让一些小节还没有题（比如停在 92%），任务还是会在最后一轮之后停下：它只允许 2 轮补做，每个小节只试 2 次。现在它会把这些小节再写一遍，每轮补做只针对还缺的部分，最多 5 轮补做、每个小节最多试 4 次；某一轮补做没有新增任何小节时会提前结束。如果仍有剩下的，停下时会点名，「为没覆盖的部分补题」可以随时再补一轮。

没修或没验证的：某个小节连续 4 次审阅不过时，仍然留给你处理（会列出它和原因）；备考补习仍然没有用真实的课件、样卷和真实模型试过；已经发布在 GitHub 上的 3.1.0 说明里仍是旧的插件管理器指引，以这一条为准；最终的包通过了压缩包检查（npm run release:check），但没有装进真实的 DSH 里试过。

## 3.1.0 — 2026-10-08

没有单独的 3.0.2：原本排给它的修复和备考补习一起在这里发布。

- **备考补习（新）。** 考前复习用的一个页面。「考点清单」是一种特殊资料，由你的课件或笔记（有样卷的话再加样卷）生成，两层目录，重建时保留旧版本。每个考点写明「样卷考过（N/M 份）」，即 M 份样卷里有 N 份考过，或「补充」，即只有课件讲了；不对考试做任何保证，一份样卷只能看出考试的形状，不会给出频率。这条原先写着要在 DSH 插件管理器里打开一个开关，但那里并没有这个开关，所以没有人能打开这个页面；3.1.1 已改正，页面默认开启。还没有用真实的课件和真实模型试过。
- **做一份考点清单，点一两下就够。** 「新建考点清单」打开的表单已经填好：课程里的资料按用途分成课件、样卷、大纲，每一行写着判断依据（名字只是像样卷的，只给提示，不会直接定成样卷），课程和名称也替你填好，其余（名称、范围、语言、推荐教材、其它课程的资料）折叠在「更多设置」里。猜错了，在那一行点一下就改。还没有样卷？「导入样卷」导入后直接标成样卷。「设置 › 备考补习」保存你自己的默认值：是否自动猜用途、额外的样卷关键词、清单的语言、是否列出其它课程的资料。
- **生成考点清单更稳，也说清楚保留什么。** 题号重复（选择题 1 和填空题 1）不再丢题或串题，长试卷也不再在第 24 题截断。限制在第一次调用模型之前就检查，用看得懂的话拒绝。重试会保留已经读完的答案；某个课件窗口两次都读不出来，就跳过并在清单里注明（标为不完整），不再让整次生成作废。不同课件窗口里相近的考点会合并（线性回归和一元线性回归），而 C、C++、C# 不会混在一起。这类任务上的「接着做」和「停止」说的是真实情况；做完的卡片写「已保存考点清单」并能打开那个页面；清单所依据的资料后来改过，会提示「资料已更新，建议重新生成」；清单也不再自己增加课程名。
- **要求并行。** 排队中的任务可以手动要求现在就开始，默认仍然一个接一个。遇到限流、过载、超时或模型报错，并行的任务会先退回排队，已完成的部分不丢。悬停排队状态或按钮会解释它在做什么。多个任务在跑时，「暂停」等所有任务已经在跑的调用结束，不等整轮。
- **创建题组：资料太大时不再摆出三条路。** 一个块问你怎么继续（分步出题、按主题挑页面、一次出题），只显示选中的做法，只有一个按钮。「按路径逐步出题」不再每一步都报「tokenBudget 需要是不小于 1000 的整数」：每一步是一个带自己题数的普通请求，很多步同一个原因只说一次。默认跳过的步骤（目录页等）折叠起来。
- **「任务」控制台显示目标和知识点。** 新增第三个标签「目标与知识点」，按批次列出规划阶段选了什么、每个点的状态和来自哪里（出题任务新增一份记录，不额外调用模型；旧版本的任务没有这份清单）。日志写真实的结束时间，并说明一轮正在收尾、已经收尾；页数说明哪些页可读、哪些在原文件里；「即时控制」一行和「跟随当前会话」在各种宽度下都放得下。
- **一部分失败不再拖垮整轮。** 某一部分准备失败会被记录，其余继续；题按引用所在的小节记功，同一句话出现多次也一样；失败的批次不再被说成「被停止」。
- **错题本默认按题组、全部折叠，带筛选**（题组、搜索、答错 / 未掌握），一次载入最多 1000 道，原来只有 100 道。「开始重练」仍然用全部错题。
- **首页：** 待发布草稿放进桌面下面的折叠区。**选卡组** 按课程分组。
- **「在右栏打开」** 做不到时会说明原因，不再没有反应；从顶层 StudyHub 页面进入时，先显示对话再打开右栏。
- **就一段文字追问。** 对选段提问，再对回答里的术语提问（每个讨论最多 3 层、8 个问题），按文档版本保存批注，分「阅读」和「批注」两种模式。
- 阅读页头部的几个按钮大小一致。

没修或没验证的：「在右栏打开」和课堂实录的修复只在模拟的 DSH 里试过；备考补习没有用真实的课件、样卷和真实模型试过（它的表单只在没有后台任务服务的浏览器预览里试过）；音频和 PDF 任务不记录开始时间；用量估算不含「采纳审阅建议」；没有归属的审阅问题仍会丢掉整部分；设置页往下滚很远后打开下拉框，滚动位置可能跳一下；「带考点清单的库在 3.0.0 里仍可读」这条 CI 测试因为检出没有标签而被跳过；最终的包通过了压缩包检查（npm run release:check），但没有装进真实的 DSH 里试过，第一次升级就是它的第一次真实测试。

## 3.0.1 — 2026-10-08

- **接着做会按你现在设置的时限运行。** 接着做、为没覆盖的部分补题、给已发布题组补题，原来沿用草稿当初写成时的限制（默认 20 分钟），不管「设置」里怎么改。现在取当前的「每轮运行时限」；单次运行手动给的值仍然优先。
- **暂停只停止新的模型调用，只等已经在跑的调用结束。** 原来要等整轮做完（常常二十多分钟）。暂停期间这一轮的计时不走。「自动补到完整」关着的多轮运行也能暂停。暂停中的任务只在 DSH 开着时存在：重启后会变成「已中断」，用「接着做」从草稿继续。
- **排队中的任务不再按"在工作"计时。** 「已用」从真正开始运行算起；排队中显示「排队中 · 已等 …」。时限栏用同一个时钟。
- **Marker 装好了不再显示"已安装，但检测没有通过"。** 程序路径为空时，改为使用 StudyHub 自己装的那份。按钮改成「检测并保存」：先检测路径框里的路径，通过了才保存，所以空的或写错的路径不会再覆盖能用的那个。
- **课堂实录会说明为什么不能共享标签页。** 在不允许共享屏幕的 DSH 面板里，浏览器会立刻拒绝、根本不弹出选择窗口；现在页面直接这样说，并告诉你怎么办（用单独的浏览器窗口，或改用麦克风），不再叫你再点一次「开始实录」。好几处「音频设置」和设置链接现在直接打开它写的那一节，而不是设置首页。
- **停下来的任务会解释自己。** 把「重试了几轮」「考点不够数」换成：发生了什么（计划要 3 个考点，模型只给了 1 个）、已知的原因、试了几次、你能做什么，写在计划块、日志页和草稿页里。中文界面里漏出的英文阶段行已翻译。（这个版本之前跑完的任务保留原来较短的文字。）
- **可选：采纳审阅建议**（默认关，在「设置 › 出题偏好」或运行中任务的「即时控制」里）。通过审阅但带建议的题会多做一次改写和一次复核；改写没通过，原来通过的题保持不变。会多花 token 和时间。
- **默认题型可以自定义组合**：单选、多选、闪卡、开放问答、填空卡任意搭配，题数尽量平均分配。原来的「测验 + 闪卡」只是其中一种组合。回退到旧版本的资料库会看到一个有效的单一题型。
- **资料可以置顶**（「更多」菜单里的「置顶」），置顶的几份可以拖动或用「上移 / 下移 / 置顶到最前」调顺序。
- **任务控制台说得更清楚。** 日志页写明批次和每次调用写出、审阅、未通过、重写了多少题；计划块写「已用 + 还要 ≈ 共」，并按这次运行自己的进度重新估算剩余时间；「打开资料」直接打开任务只对应的那一份资料；「跟随当前会话」写明它跟随的是哪个模型、什么推理档位。

没有修好或没有验证的：任务最后几分钟日志仍可能没有任何输出；停下来的任务的百分比仍不是它的覆盖率；新选项还没算进用量预估；课堂实录这一项是根据浏览器复现做的，没有在真实的 DSH 面板里试过；完整测试由 CI 跑过，没有在本机整体跑过一次。

## 3.0.0 — 2026-10-07

- **音频任务的详情与实际工作一致。** 音频导入、字幕导入、转写复查、课堂保存和课堂校正各自显示对应的请求说明、时间线与文件阶段；课堂校正不再出现无关的「文件」页。音频任务运行时打开学习地图，不再导致页面崩溃。
- **本地程序真正退出后，才释放占用。** 取消安装或转换时，不再等十秒就提前释放资源，让仍在运行的程序与新操作重叠。如果停止失败，会保持等待，不会假装已经停止。
- **放大界面后仍能使用侧栏导航。** 设置入口保持在可滚动范围内；开始练习后，当前页面的高亮也会恢复。
- **为学习流正在使用的题组补题，不再在保存时失败。** 进行中的学习流仍只包含原先选定的题目。经宿主处理的音频不再误记成未使用的 Gemini 型号，无法确定统一型号时保留未知。
- **「为你定制」失败的批次不会被当天摘要掩盖。** 当天没有进行中的批次，不再被显示成业务全部成功；控制台注明失败批数，失败筛选也能找到这条记录。
- **回退后可以再次升级。** 新版本启动后会清除已经完成的待重启记录，回到 2.7.1 后仍可从设置再次升级。
- **窄窗口下首屏不再跳动。** 课堂实录视图为了在换页时不中断录音，一直挂在后台；它的代码还在载入时，每个页面上方都会多出一条「正在打开学习工作区…」，载入完成后这一条消失，页面整体上移 46 px。现在后台视图载入期间不占位置。这个问题只在机器较忙时出现。
- **待办看板和笔记本列表的保存不再被 Windows 的临时文件占用打断。** 保存看板或笔记本登记时，原来只替换一次文件，杀毒软件或索引器正好占用就会失败；现在和学习库一样，对同一份已写好的文件重试。
- **统一任务运行时已覆盖音频、出题、翻译、笔记、学习流和本地工具。** 各类任务共用状态、取消、模型用量和恢复契约。23 个迁移与增强开关仍全部默认关闭，已有显式开启的配置继续生效；[发布验收记录](https://github.com/EricWang1358/dsh-web-studyhub/blob/v3.0.0/docs/plans/unified-job-runtime/release-3.0.0-acceptance.md)列出验证与限制。任务文件继续兼容 2.7.1，保留原执行路径以便回退。

## 2.7.1 — 2026-10-06

- **已发布的题组也能补题。** 「资料」行和阅读器目录里，凡是题组已发布、但还有小节没有题的资料，都会出现「为没覆盖的部分补题」。它只针对没覆盖的小节，新建一份草稿，每轮最多 30 题，自动做到覆盖满，可以暂停；开始前就写明「覆盖现在 5/81 → 本轮后约 43% → 目标 100%」。发布时你选择并入原来的题组，作为它的**第二部分**，或者单独成为新题组；题组页会写「第一部分 7 题 · 第二部分 109 题」并可按部分筛选，练习、掌握度和覆盖率都按整个题组计算。你确认之前，已发布的题组不会被改动。
- **失败或中止的任务可以接着做。** 时限、模型失败或被停止之后，首页横幅和待发布行、任务页、草稿页都有「接着做」，按钮前写明原因和真实数字（「已出 4/15 题保留，接着补 11 题」）。它保留所有已通过的题，只补还差的。旧记录不再消失，而是显示「接着做过了」并链接到新任务。草稿上的「为没覆盖的部分补题」现在也按覆盖轮次运行（自动补到完整、可暂停）；还没写完的批次不再显示「覆盖 0/N」。
- **任务页写明是哪个时限让任务停下的。** 「运行时限 20 分钟 · 已用 20 分 1 秒 · 单次模型调用最长 10 分钟」、保留了什么，一个「调整时限」按钮直接打开「设置 › 出题偏好」，最慢的几步用文字点名，并在时间线上标出来。
- **Marker 只是启动慢时，不再显示「尚未就绪」。** 检测现在最多等 2 分钟（原来 20 秒就放弃，而冷启动需要更久），超时会直说是启动慢，不再怪程序路径。
- **「没有原文件」的提示可以关闭。** 关闭后缩成一行「这份资料没有原文件。 补全原文件…」，动作还在。
- **「任务」界面现在也显示模型有多快，不只用得多。** 每个任务在「实际用量」旁边多出 DSH「会话统计」里的两个速度数字：**首 token 平均（TTFT）**（模型多久才开口）和 **输出速度（TPS）**，单位 `tok/s`（真正在写的那段时间里每秒写出的 token）。数字的来源和 token 用量是同一条路：出题的每个阶段是 DSH 的子会话，StudyHub 用读用量时本来就有的同一个观察租约，把 DSH 自己的 `sessionStats` 一并取回，所以显示的就是宿主自己算的结果；音频文本与翻译是在本插件模型通道上直接发起的调用，不是 DSH 会话，就按同一组边界现场量。量不出来的干脆不显示（还没结束的调用、不流式的转写、服务商没报告用量的调用），绝不估算；只有已结束的调用计入，所以运行中的任务数字会随其余调用结束而变大。用词与取整照抄 DSH：不足一分钟 `1.6秒`，超过 `2分42秒`；速度满 10 取整、不足 10 保留一位小数。
- **从长资料里只出几道题，用的 token 少了。** 只要少量题目（10 道以内，或少于小节数的四分之一），不再为了给每个小节评重要性而把整份资料先读一遍：反正题目都会落在最长的几个小节里，所以改按篇幅分配，计划那一行会写明原因。实测一份长资料出 4 道题，token 少用 17%–46%（资料越长省得越多）。选 精简 / 标准 / 完整 的做法不变。
- **每次出题少发重复的内容。** 「已有的题目」清单现在只发给挑知识点的那一步（那一步本来就会避开重复），不再在确定答案和写题两步里再发一遍；确定答案这一步也不再收到你选的参考题（写题和审阅仍然会收到）。实测一次 20 题的运行：库里已有 400 个考点时少用约 27,000 token（16%），带参考题时少约 3%，库很小时少约 1%。
- **重复发送的部分更容易走服务商的缓存。** 请求里会变的部分（题数、前面步骤的结果）现在排在不变的部分之后，挑知识点这一步也只收到它真正需要的内容。服务商若缓存请求的重复开头，一次 20 题的运行读到缓存的比例更高（实测约从 26% 提到 40%），对缓存读取收费更低的服务商就更省。模型被要求做的事没有变。

## 2.7.0 — 2026-10-06

- **课程和题组都能搜索着选了。** 课程标题、「换课程」、页面范围、导入时选题组、合并目标、阅读器里选题组，现在都是同一种可搜索的列表：输入课程或章节名的一部分，命中的字会加粗；章节挂在所属课程下面的细线上。「课程设置…」和「新建题组「…」」（会带上你输入的名字）是列表下方的按钮，不再是可能误选的选项。设置和对话框里的其他下拉框外观和键盘操作一致（方向键、回车、Esc、直接打字跳转），在窄面板里也能用，并跟随界面大小。浏览器自带的下拉框已全部换掉。
- **新图标。** 整套图标改用 Phosphor Light，线条统一、更轻。
- **数字在每台电脑上都一样。** StudyHub 自带 Inter 字体，只用于数字和英文字母，大号数字、分数和计时更清楚，在列里也能对齐；中文仍然使用你的系统字体。
- **浮层更有质感。** 菜单、弹出面板、提示、对话框、题卡和面板有了细细的顶边、两层阴影，内外圆角也对齐了；浅色和护眼纸色主题单独调过。没有加入任何模糊或毛玻璃效果。
- **修复。** 学习目录里的「已归档」按钮不再折成两行；在设置弹出面板里的下拉框中做选择，不会再把弹出面板一起关掉。

## 2.6.2 — 2026-10-06

- **出题现在覆盖整份资料，而且你看得到。** 长资料（几段录音的转写、一本书）以前只会得到「你要几题就抽几个考点」，大部分内容从来没被问到，唯一的痕迹是目录里一个虚线小圆圈。现在每份资料都按小节划分（录音的各个部分、PDF 的页或章、标题），每个小节显示为：已覆盖、计划了但没出成（带真实原因）、没计划到。显示在「资料」行、阅读器目录（可以只看没覆盖的）、草稿页（按录音的进度条和没覆盖小节的列表，每条都能在阅读器里打开）、任务页和「做这几页的题」面板。阅读器目录只列出录音和它的各个部分，不再在每个部分下面重复「英文原句 / 中文对照」。
- **用「覆盖强度」代替题数。** 创建题组时选择 精简 / 标准 / 完整，运行之前就会用白话告诉你这意味着什么（大约多少题、多少个小节、分几轮、预计的 token 和调用次数）。更长、更重要的小节分到更多题：每约 20 个小节一次很便宜的调用给它们的重要性打分，理由在草稿页能读到。由服务端强制执行：规划调用只能看到分给它的小节和各自的名额，返回的内容要对照检查。总题数不再受 30 题限制（自定义最多 500 题，每一轮仍不超过 30 题）；双语转写只按原文语言计算资料量。
- **长任务可以暂停。** 一次运行在同一份草稿上依次做完各轮：轮与轮之间可以暂停、继续、停在这里并保留已有的，或者让它一直做到完成（「自动补到完整」，标准和完整默认开启）。被重启中断的运行会显示为「已中断」，并从下一轮继续。时间限制按每一轮计算，而不是整次运行，也可以设置花费上限。任务页会显示「第 3/12 轮 · 覆盖 31% · 已用 … · 预计还要 …」和各轮的情况。
- **缺的部分只有一个入口。** 「为没覆盖的部分补题」取代了「继续补齐 N 题」和「补 N 题」（草稿页、首页、任务页，已归档的任务里也有）：它只针对没覆盖的小节，复用失败的部分已经规划好的内容，保留已通过的题，也不会改动你要求的题数；开始之前就会显示估算。
- **不再悄悄丢批次。** 审阅回复格式不对或被截断时会重新问一次（被截断的只补问缺少的部分），不再整批丢掉；仍然失败的部分保留已写好的题，在补题轮次里重试；所有「为什么没出题」在各处都是同一句话，写的是真实原因，不再是原始的英文报错。
- **同一份资料的题只算一次。** 「资料」行和阅读器数的是同一批题：文档的所有版本、另外导入的同一段录音，以及合并资料里的各段录音（「含旧版本 / 同一录音的其他资料 / 分录音资料」）。题目只在草稿里的资料会写「还没发布 · 草稿里有 N 题」。修复了一个可能把别的资料的题算到某段录音名下的错误。
- **任务页。** 选中已结束的任务、批量归档和删除按设计工作（提示框完整、选中行在每种强调色下都清楚、Esc 和键盘可用）；被重启中断的任务显示「已中断」而不是「失败」；头部不再挤压任务名。
- **可以从 GitHub 安装。** DSH 插件市场从 GitHub 仓库安装，而仓库里没有构建好的界面；现在安装时会自动构建。仓库已加上说明和 `dsh-plugin` 标签，方便在市场里找到。推荐的安装方式仍然是发布页的安装包。
- **数字和状态现在说的是真话。** 缺口（已出多少题、还有几个小节没题、下一轮做什么）在首页横幅、草稿行、任务页和草稿页上是同一种说法，进度只有在什么都不缺时才是 100%。密钥被拒绝或无效时，只显示一句白话加「去配置模型」和「接着做」，不再是服务商的英文。答对一次显示「答对了」（学习中），不再是「已掌握」。「小节」始终指覆盖单位，「批次」指一次生成。每种状态只有一个主要操作；反复失败的小节不再每一轮都重试，并带着原因列出；最后一轮什么都没覆盖时，先补一轮再停。精简会说明它有意停在约 12%。
- **推荐并兼容 Archify。** 知识骨架页推荐开源插件 Archify（MIT，作者 tt-a1i，与本项目无合作关系）来画可交互的 HTML 图，并给出 DSH 安装命令；一个按钮把骨架交给对话，智能体存下的 HTML 文件会挂接到骨架上，并在隔离窗口里打开（脚本能运行，但碰不到 StudyHub）。详见 docs/companions.zh-CN.md。
- **更新检查改为每 6 小时一次**（插件变化较快的这段时间；原来是 12 小时）。

## 2.6.1 — 2026-10-05

针对 2.6.0 的修复版本。

- **「帮我想想」在更多模型上能用。** 有的模型声明了「minimal」推理档，但它的服务商只接受 off/low/medium/high 等值，之前会报 `Invalid option … reasoning_effort`。现在服务商拒绝某一档时，StudyHub 会按它列出的可用档位换成最近的一档再问一次，并按模型记住。
- **任务控制台重新占满窗口。** 显示用量行（录音导入）时，面板被挤到底部一小条，上面空出一大块。
- **失败的调用会说明原因和后续。** 日志里每条失败都带原因，以及这一步有没有重试、结果如何。只有限流会自动重试；其他失败会直接说明，并告诉你怎么继续：在草稿里补题，或对录音导入点「接着做」。
- **并行时间线能看出先后顺序。** 每次调用都是新的子代理，按槽位分行没有意义。现在按文件（录音）或按部分（出题）分行，从左到右就是该文件或部分的处理顺序；限流等待画在被它拖住的那一行。复用的转写画成单独的蓝色条并标「复用」，点开会说明原因：音频内容和转写模型、模式、语言与之前相同。
- **实时输出。** 已结束的调用可以再点开：内存里保留最后约 8 KB，子代理的完整最终回复从 DSH 会话读取。JSON 以缩进形式显示，流式输出时也是；模型还在思考时会写「正在思考」，不再只写「等待输出」。
- **出题的「资料部分」能跳到对应资料。** 每个部分都记录自己覆盖的页；点「在资料中查看」会在阅读器里打开，保留题数少于要求的部分会写出原因。
- **资料行不再在有草稿时写「还没出题」。** 改为「还没发布 · 草稿里有 N 题」，并可直接打开草稿。
- **页脚注就是脚注。** 阅读器里 MinerU 的脚注原来会显示成字面的 `<small><span …>` 文本，现在是一行较小的灰色脚注，已导入的书也一样，没有新增原始 HTML 通道。
- **「看原页」在扫描版书籍上能用了。** 扫描版书籍（CCITT、JBIG2、JPX 等图像编码）的页面在预览里是空白，因为浏览器端的 PDF 引擎缺少服务器端已有的解码器；小的文字版 PDF 从来没受影响，所以看起来像是「文件太大」。现在解码器和中文字符映射按需加载，只有页面需要时才加载（约 1.4 MB，阅读器启动时不加载）。如果某页的图像仍然画不出来，预览会直接说明并提供「查看原始 PDF」，不再显示空白页。
- **任务控制台的归档与批量删除。** 「知道了」现在是归档：任务离开列表，但保留一条只读记录（重启后仍在，最多 200 条 / 90 天）。已结束的任务可以多选后归档或删除（删除前会说明会删什么、不会删什么）；「已归档」筛选里可以查看和取消归档。超过 100 个而被清理的旧任务，会先归档，不再无声消失。

## 2.6.0 — 2026-10-05

- **新的「任务」控制台。** 侧边栏新增「任务」：所有后台任务（音频转写、出题与补题、PDF 转换、翻译、为你定制等）集中在一页。左边是任务列表，右边是选中任务的完整详情：分阶段进度、并行时间线（每个槽位一条、每次模型调用一段、限流等待单独标出）、正在进行的调用、按任务类型的部分（文件 / 资料部分 / 转换详情）、日志。页面固定一屏高度，内容多了在各自面板里滚动；「全屏」可以收起列表。
- **即时控制。** 在控制台里直接调整并发、推理档位、限流时是否自动降并发，或暂停 / 继续；改动从下一次调用开始生效，不打断正在运行的调用。只有任务真正支持的操作才显示按钮，不支持的会写明原因。
- **看子代理在做什么。** 正在运行的校对、出题等子代理可以在「实时输出」里看到最后约 8 KB 的输出（只在打开面板时读取，不写入磁盘）；能打开时提供「在 DSH 中打开完整会话」。转写服务不提供中间输出时会直接说明。
- **页面上的任务卡变得简洁。** 音频页、首页和 PDF 转换的任务卡只保留一行：进度、此刻在做什么、一个主按钮；多张卡左右对齐。细节都在控制台里。
- **为你定制按天汇总。** 控制台里每天一行「为你定制」：跑了几批、用了多少 token、生成和通过多少题、实际做过多少、正确率多少，可以暂停当天或设上限，看得出它到底有没有用。
- **补题补回原题组，通过率更高。** 「用未覆盖的资料补题」现在补进当前题组的草稿，沿用原题组的设置，不再新建题组；审阅意见分为"必须修"和"建议"，提示泄露答案、干扰项弱这类问题先定向修复再决定去留，引文格式差异由程序核验；题不够时自动多补几轮并带上被拒原因；失败说明写真实原因。出题与修复默认用较低推理档位，按阶段显示用量，预计用量按本库实际校准；默认并发提高，遇限流自动降速。题组名不再带「(N 题)」，补题期间每个题组只显示一张卡。
- **音频转写更快、看得清。** 校对改成滑动并行：任一段完成立刻补上下一段；第 2 个文件可以在第 1 个文件校对时开始转写。并发可在设置里调，遇限流自动降级再恢复。每次请求都计入用量，「今日」按本地日期统计（Gemini 免费额度仍按太平洋时间并注明重置时间）；用量控制台刷新从数秒降到毫秒级。推理档位改为当前模型自己的档位名，模型没有所选档位时明确说明实际用了哪一档。
- **页面不再被晚到的数据挤动。** 选择资料、资料页的索引标记、错题页的「为你推荐」、用量估算等晚到内容不再推动已显示的内容，错题页的默认练法不再被推荐结果改掉；窄屏刷新时侧栏不再先展开再收起。资料名不再显示附件存储路径，派生出来的资料标明「派生自 …」。
- **阅读器。** 选中文字后的「译」按钮在任何界面缩放下都贴着选区；逐字稿里的分隔线显示为一条细线。
- **界面统一。** 统一的纸质卡片、半步间距与圆角刻度，动画只用位移和透明度；按钮、标签、复选框、提示、进度条使用同一套组件。
- **发布包与下载地址。** 中英文安装引导和下载链接同步到 2.6.0，发布包含完整插件、六个能力插件、检索扩展、两份安装引导与 SHA-256 校验和。

## 2.5.16 — 2026-10-05

- **Marker 一键安装。** 设置里可以直接安装 Marker：先给出安装计划（安装位置、下载量与所需空间、Python 版本、下载源——国内默认清华镜像），可选自定义安装位置；安装进度、取消和卸载都在同一处，装好后自动配置，无需手动填写路径。
- **每日总结更亲切、更有条理。** 选「亲切」口吻时，总结像一位熟悉你的学伴在说话：先讲今天学了什么、哪里进步、哪里还卡着，再给明天一两件具体的事；不再把内部判定规则和术语写进正文。
- **大数字回来了。** 统计页的连续天数、正确率，首页的今日题数，结果页的得分等重点数字恢复为醒目的大号字，不再被统一成正文大小。
- **后台助教失败说人话。** 密钥被拒（403）或模型已不可用时，直接说明原因并只给「打开模型设置」，不再让你反复「重新提交」；限流、超时仍可重新提交；只有内容问题才提示「改一改再提交」。
- **复习里的几处卡顿与错位。** 从信箱打开题目时不再进入已作答完的旧轮次（「下一题」不再一直显示答案面）；「更多」菜单紧贴按钮打开，150% 界面缩放下也不再飘远；「正在准备当前步骤…」20 秒后提示可以先继续答题并可取消，失败时就地显示原因和重试。
- **信箱全文卡片。** 全文不再截断，同时只出现一张，卡片放在信箱旁边，不再压住列表。
- **今日计划。** 时间快用完时不再给出「0 项行动」的空安排要你接受，而是说明原因并给出「今天再学一会儿 / 今天到此为止」等选择；「记录实际用时」改为一行紧凑表单，带「分钟」单位，保存后就地显示已记录的时长。
- **资料页列表。** 页面和章节列表恢复为整行、单行省略的样式；窄屏时章节标题独占一行，大小与掌握度在下一行。
- **界面继续统一。** 图标收敛为一套；确认框、横幅、错误提示、进度条、加载提示和标签全部使用同一套组件，错误、警告和说明不再共用一种黄色样式；检索扩展和 MinerU 的状态在各页面共享，安装或卸载后无需刷新即可更新；间距统一到设计刻度，个别位置因此移动约 1 像素。
- **后台更安静，格式更一致。** 页面切到后台时所有定时刷新都会暂停；日期、时间、数字和文件大小统一格式（日期标题改为「10月4日周日」这样的本地写法），中英文界面不再出现拼接出来的半句话。学习流编辑器中由旧版本暂存、尚未保存的草稿不会被恢复。
- **发布包与下载地址。** 中英文安装引导和下载链接同步到 2.5.16，发布包含完整插件、六个能力插件、检索扩展、两份安装引导与 SHA-256 校验和。

## 2.5.15 — 2026-10-05

2.5.14 发布后发现几处影响使用的问题，已撤回；本版本包含 2.5.14 的全部内容并修复了这些问题。

- **「继续学习」不再原地打转。** 只练了一两道题时，结果页的「继续学习」会按顺序决定去向：从前置题回来的，回到原题的同一题（原题的未作答状态保留）；范围里还有题没做完，继续这个范围；做完了，进入今日计划的下一项；都没有，回到正常学习路径。按钮会写明去向，自动驾驶也走同一个去向；重做本范围只走「再练此范围」。
- **做完前置题能回到原题。** 前置题这一轮完成后，唯一的主按钮是「回到原题」；原题所在轮次已结束时会先说明再回到学习路径。
- **👎 与修题合并。** 选「题干太空」「选项太烂」「答案有误」「解析不清」「只问资料怎么说」时，会打开下方同一个「修题」框并预填意见，提交后在后台助手里可以看到进度；不再在后台悄悄改题。选「太简单」「太难」只用于准备定制题；只点 👎 不选标签时只记录。
- **今日计划更轻、可收起。** 「今天先做什么」默认收成一行（剩余时间与下一步），展开状态会记住；首页只保留一个实心主按钮；三个工具链接收进「调整」菜单。AI 安排失败时会说明原因（余额、限流、密钥、超时、网络或回答不合格），并给出「打开模型设置」或「再试一次」。
- **信箱全文预览。** 鼠标悬停或用键盘选中一封信时，旁边浮出一张卡片显示完整的题组、题目和回复，列表本身不变。
- **提示不再挡住按钮。** 页面提示改为从底部浮出，不再盖住页面右上角的操作按钮；笔记编辑时浏览器暂存不可用只提示一次，不再每次输入弹一条。
- **界面统一。** 所有页面使用同一种标题区和面板；按钮、图标、开关、标签页、进度条与提示使用同一套组件；字号、字重、圆角、层级和颜色改用统一的设计变量，个别文字因此略有大小变化。三种考试共用一套开考、计时、交卷和恢复流程，计时统一显示为「0:12」这样的格式；音频导入拆分为更小的模块，上传遵守宿主的分块大小。
- **更稳的样式结构。** 原先 4,500 行的总样式表拆成设计变量、基础、外壳和各功能样式；所有样式按层级排序，不再靠 `!important` 互相覆盖；删除了不再使用的样式，并加入防退步检查。
- **发布包与下载地址。** 中英文安装引导和下载链接同步到 2.5.15，发布包含完整插件、六个能力插件、检索扩展、两份安装引导与 SHA-256 校验和。

## 2.5.14 — 2026-10-04

- **外观可以按自己调。** 设置 › 界面集中管理外观：强调色有朱砂（默认）、青玉、赭石、墨灰、梅紫五种；主题新增纯黑 OLED 和护眼纸色；可选高对比度（也能跟随系统），Windows 高对比模式下改用系统颜色；密度和圆角各有三档；字体新增楷体、圆体，也可以填本机已安装的字体名；阅读器可单独微调字重、行距和段间距。外观可以恢复默认、导出和导入，旧版本保存的设置照常读取。
- **今日计划与下一步。** AI 会根据到期复习、薄弱题、待读资料和未完成的学习流，给出带理由和时长估计的今日计划，你可以修改、接受后再开始；首页只显示下一步和今天剩余的时间。模型不可用时给出标明「本地建议」的计划。
- **每日课程总结。** 同一天、同一课程累计做完 10 道不同题目后，可以生成一篇当天的学习总结，口吻可选亲切或专业；手动生成为默认，也可以在设置里开启自动整理。手动修改会保留；总结用资料阅读器打开，可以转成资料。
- **归档与永久删除更直接。** 归档的题组和资料直接显示「恢复」和「永久删除」。题组必须先归档，永久删除只移除题组和题目，保留原始资料和作答记录；有关联草稿、跨题组引用或未完成的生成任务时拒绝删除。
- **PDF：本机 Marker 与 MinerU 并列，东亚文字不再丢失。** 已安装 Marker 的电脑可以直接在 StudyHub 里转换 PDF，进度、取消、恢复和重试与 MinerU 一致，结果保留原页码。桌面宿主中的 PDF 导入改为显式加载本地 worker 和 CMap，修复部分环境报 workerSrc 错误、中日韩文字被静默漏掉的问题。
- **阅读器里的公式统一显示。** 纯文字和 Markdown 资料里的公式都按同一种方式排版；带公式的段落可以选中、提问、补题，查找、引用和复制把一个公式当作整体。
- **界面统一。** 确认框、弹出菜单、提示条、徽标、进度条、加载和错误状态、任务行、表单字段改用同一套组件：同一个操作在任何入口都用同一种确认方式，键盘可以打开、移动、关闭菜单并回到原来的位置，读屏不再每秒重读任务计时。信箱按成败着色，失败的 PDF 或录音任务一眼可见；「需要配置模型」的提示和模型错误的说法全站一致；检查更新失败时会说明原因并可重试；导入失败按原因说明，提示里的上限与实际限制一致。知识图谱在桌面宿主里也能全屏；阅读器的浮动译文按 Esc 只关闭译文。
- **更稳的内部结构。** 主界面、复习、设置、学习地图拆成职责单一的模块，页面隐藏时不再继续轮询；新增防退步检查，阻止再次出现裸按钮、写死的颜色和字号或浏览器原生确认框。界面行为保持不变，如发现差异请反馈。
- **发布包与下载地址。** 中英文安装引导和下载链接同步到 2.5.14，发布包含完整插件、六个能力插件、检索扩展、两份安装引导与 SHA-256 校验和。

## 2.5.13 — 2026-10-04

- **第一遍出题保留更多题。** 漏写的提示、易错点、主题、解析，泄露答案的提示，题型不符，以及缺少公式格式（包括程序绑定的答案和选项）都改为直接修正，不调用模型。只因措辞被标出的题，在本次生成内按部分合并为一次调用改写并再次审阅，答案、选项和引用不变。每组额外规划少量备用考点（最多三个），某部分题数不足时直接用备用考点补写，不再重跑整条流程。全部题目通过时，模型调用次数与之前相同；真实模型下的首轮通过率尚未实测。
- **公式写法：自动、纯文本或 LaTeX。** 出题表单的「更多选项」新增「公式写法」。自动模式下，数学、化学资料用 LaTeX，其他资料用纯文本。LaTeX 写法用 `$…$` 和 `$\ce{…}$`，H₂SO₄、SO₄²⁻、5√2 在选项里也能正常排版；纯文本写法统一用 Unicode（H₂SO₄、H⁺、x²、5√2）。选择保存在草稿上，补题和修题沿用。「SO42−」这类有歧义的写法不做猜测，交回模型重写。之前已生成的题不会自动改写。
- **说清题目为什么没进草稿。** 「题目格式不完整」拆分为真实原因：公式格式、题干在问资料怎么说、缺少字段、选项结构、未对上已核实的考点。「没进入草稿的题」和失败列表不再出现空白行。
- **生成结果回到发起的对话。** 从主对话发起的生成，在所有批次、审阅和最终草稿保存完成后，向原对话汇报一次结果；成功、失败、取消都会汇报。界面发起的任务和中途保存不会唤醒对话。
- **资料先归档再删除。** 资料需先归档，才能在归档区永久删除，并需再次确认。归档可恢复，保留题目引用和历史版本；任一页面仍被题组、草稿、学习记录或生成任务使用时拒绝删除。
- **维护题组与检索扩展更新更清楚。** 「维护题组」页面的标题区更清晰，题组顺序、合并、按主题拆分（带已选计数）集中在一个整理面板，题目行更紧凑。更新检索扩展后保留结果提示，包括是否需要重启 DSH；「检查更新」同时重新读取扩展状态。
- **发布包与下载地址。** 中英文安装引导和下载链接同步到 2.5.13，发布包含完整插件、六个能力插件、检索扩展、两份安装引导与 SHA-256 校验和。

## 2.5.12 — 2026-10-04

- **外部 Marker 转换。** 「添加资料」新增安装指南、供用户自行运行的 Python 转换脚本下载和分页 Markdown 结果选择入口。StudyHub 不安装、运行 Marker 或附带模型；模型许可与推理环境要求仍需遵守，真实 OCR 效果尚未对比实测。
- **后台助手打开反馈。** 打开助手时显示进度和失败原因；StudyHub 占据主页面时将会话带到前台，失败后可重试。
- **生成公式可正常渲染。** 出题要求明确数学分隔符和 JSON 转义；导入和生成修复可恢复的 TeX 转义，裸露且不支持的公式会被拒绝并说明原因。已存题卡不会自动改写，原始证据保留。
- **图片与 Windows 兼容检查。** 补齐题卡图片渲染、不安全地址和加载失败回退测试；Marker 脚本测试兼容 Windows 临时目录缩写路径，保留精确文件名和参数检查。
- **发布包与下载地址。** 中英文安装引导和下载链接同步到 2.5.12，发布包含完整插件、六个能力插件、检索扩展、两份安装引导与 SHA-256 校验和。

## 2.5.11 — 2026-10-03

- **图片、公式与化学式显示。** 题卡支持 Markdown 图片、LaTeX 和化学式，图片可放大，长公式在窄屏可滚动。草稿和笔记支持插入最多 2 MiB 的本地 PNG/JPEG/WebP/GIF 图片，随学习库与备份保存；文字助教省略图片字节，不自动识图。
- **可定制显示与本地科学工具。** 设置新增公式大小、对齐、图片高度、说明、放大及各工具开关，修改即时生效、按浏览器保存，可恢复默认。中性分子反应用精确计算求最简正整数配平；多项式恒等式证明展示规范形式、步骤和条件。离子反应、变量分母、函数及一般定理超出支持范围时明确显示未检查。
- **计算题引导与答案检查。** 计算题可逐步展开引导，支持的数值答案在出题前接受有限范围的算术检查；不支持的表达式不会被当作已验证。窄屏的引导布局更紧凑。
- **自己的参考样题。** 出题时单独选择样题，调整上下文预算和格式贴合度，补题保留选择。样题帮助表达题型结构，不替代知识依据，也不新增模型工作流步骤。
- **PDF 转换与安装说明。** 优先使用已就绪的本地 MinerU 模型，说明云端转换不可用的状态；安装地址、版本、中英文更新日志和新功能说明一并更新。

## 2.5.10 — 2026-10-03

本版整合 2.5.8 之后的修复、文档和项目介绍网站；新的应用页面设计方案暂未应用。

- **先找证据，再出题。** 先筛选有价值且能在资料中定位的知识点原文，再单独建立有依据的答案、选项与评分要求，最后写题干和情景并独立审阅。纠错保留已通过的知识点与答案，不会因为后一次回复遗漏它们而整批丢失；无效目标不能抢占待修目标的位置。引用、结构和独立审阅仍会检查，真实模型的首批通过率尚未测量。
- **更早保存可用的题，并让生成安排可调整。** 已审阅的批次及时进入草稿；批次题数、并行批次、运行时限及默认题型、语言、难度、数量和附加要求都可在「出题偏好」设置。续补沿用任务的实际参数，设置、任务和估算采用同一套范围，轮询唤醒合并。
- **设置不再互相覆盖。** 保存复习间隔不会恢复旧出题设置；刷新只更新未编辑的默认值。合并课程后再保存会保留考试设置、重点与指导资料。案例创建使用已保存的出题语言，支持中英双语并保留手动输入。课程设置与案例考试共用计时范围，开考不会将允许的每分用时和阅读时间改回默认值。
- **练习与资料保持一致。** 修题保留学习者已经看到并回答的题目快照；掌握度、复习安排、资料身份与历史版本同步。改题后旧英文译文不会继续显示。资料选择、提示和案例创建改善窄屏及放大显示，现有页面保留原有设计。
- **补齐导入和设置接口。** Jev 自定义端点及模型可保存，地址校验与密钥遮蔽仍生效；聊天音频工具声明上传、文件列表及术语参数。音频预检显示实际分段时限。暂停记录且无数据时不再显示一直等待的报告；阅读器的 P 快捷键计数与实际可用位置一致。过期设置入口、按钮名称和功能说明同步修正。
- **文档和介绍网站收尾。** 中英文说明与当前功能对齐，补齐安装包链接目标，移除私人历史路径和无法核实的承诺，项目介绍统一为 StudyHub。发布包包含完整插件、六个能力插件、检索扩展、中英文安装助手和校验和。
- **验证隔离。** 默认测试在临时学习库与独立配置目录运行，并阻断外网请求；浏览器验收使用测试资料与模拟模型。测试通过不等于真实服务商的速度或通过率保证。

## 2.5.8 — 2026-10-03

- **大范围出题不再因为「引用原文查不到」丢掉大部分题。** 以前在转换过的书上选 36 页、要 25 题，最后只留下 4 题：检查每道题引用原文时只容忍空格，所以真实的引用只要出现行尾断词连字符、markdown 或表格标记、弯引号和破折号、省略号「…」、跨页引用、或模型把页面编号写乱，就被当成「查不到」；计划里一处引用不对还会让整组一起失败。现在比较会容忍这些无害的差别（编造的引用、改过的数字、顺序不对仍然会被拒绝），引用会指向真正含有这段话的那一页；大范围按整页切成组（每组最多 6 万字符、10 道题，每一部分只对照它自己的页面检查）；计划里能落实的题会保留；引用仍然查不到的题会再修复一次，修复时会告诉模型找不到的原句和允许引用的页面。草稿、任务卡和首页卡片现在会说清楚几个部分通过了、其余为什么没通过（例如「5 个部分的引用在资料里找不到」），「继续补齐」可以补足。
- **大书的分步路径是更好的起点。** 步骤的名字取自可用的章节名（单个字母的索引标题、被截断的词不算名字；都不可用时，标题就是页码范围，例如「第 69–137 页」）。索引、版权页、关于作者、致谢、目录、献词、前言和附录这类步骤是可选的，默认不勾选，并用文字标明。每一步都写着它的页码，并切成最多 20 页、建议 15 题的均衡小段；发给聊天的简报会告诉 AI 页码、怎么取自定义范围的页面编号、每次 generate 要小，并用新的只读 `job.status` 查任务，而不是承诺稍后汇报。
- **「帮我想想」会说出失败的原因。** 原来那句「生成没有完成」现在会说明：是没有设置模型（带模型设置的链接）、调用失败（带简短的错误），还是回答的格式 StudyHub 用不上（附上 AI 的回答供查看）；它能读懂更多种回答格式，会带着准确的格式再问一次，还有「再试一次」按钮。分步路径用的是同一行提示。
- **Jev 可以配置 OpenCode Go。** Jev 服务商列表里新增「OpenCode Go · Jev」（opencode.ai/zen/go/v1/systemone，密钥读自 OPENCODE_GO_API_KEY_2，文案写 Go 而不是 Zen）。未验证：这个地址存在，但 OpenCode 公开的 Go 模型列表里没有 Jev 模型，所以 Go 的密钥是否被接受未知；不行就用自定义端点。
- **大教材建议默认给这本书自己的课程建立索引。** 以前预选的是页面当前关注的课程。

## 2.5.7 — 2026-10-03

- **设置改成「左边一个列表、右边一页」，不再是一条长长的滚动页。** 以前是三个折叠分组，里面堆着十几个形状各异的区块。现在左边是分类列表，分在三个标题下（常用：界面、学习库与模型；一次性设置：课程、音频转写、PDF 转换、检索扩展、学习画像与导览、导入/计划/备份、关于与更新；高级：使用频率记录、实验性功能），右边只显示选中的那一类。需要处理的分类会用文字写「待设置」；打开时选中的是你上次用的那一类（或者「打开模型设置」这类链接指向的那一类，或者第一个需要处理的）。窗口很窄时，列表变成页面上方的一排标签。功能导览仍然会依次展示每个区块。
- **分步路径的「AI 优化」能用真实模型了。** 「让 AI 优化路径」以前只说「AI 没有给出可用的建议」，不说原因。现在它能读懂模型常见的几种回答形式（直接一个列表、别的字段名、数字或「第 2 步」这样的编号、每步一项但没有编号），第一次回答用不上时会带着准确的编号再问一次；还是不行就说清楚是调用失败了（附原因），还是回答的格式不对（附上 AI 的回答，方便看或发给开发者）。

## 2.5.6 — 2026-10-03

- **大书可以一步一步学。** 创建题组里选的资料太大、一次生成不下时（「所选资料太大…」），列表下面会出现**分步生成路径**：把这本书按章节（没有章节就按页）切成若干步，按书里的顺序，每一步都小到能生成得准、审阅得好，并给出建议题数。**让 AI 优化路径**会给每一步起名、说明这一步练什么、建议顺序，只看标题和大小（不看正文），每一步包含的页面不会变。你可以改每一步想练什么、取消不要的步骤，用**只用这一步**手动出一步，或点**按路径逐步出题**，每一步排成一个出题任务，按顺序执行——先做完的一步可以先练，其余的还在生成。
- **在对话里定制章节。** **和 AI 聊聊怎么学**会把这条路径、你的课程和目标带到主对话里（检索索引已建好时，还会告诉 AI 用 `source.search` 按主题挑页面，不要整章整章地读）。它会先问你需要什么，给出调整后的路径，你确认之前不会生成任何东西，确认后再逐步出题。所选资料的索引已建好时，面板里会写明。

## 2.5.5 — 2026-10-03

- **每份资料都会告诉你检索索引有没有建好。** 资料页和创建题组的选择列表里，每一行有一个安静的小标签：「索引已建好 · 404 页」「索引建了一部分 · 120 / 404 页」「索引需要更新 · 3 页改过」「正在建立索引…」，大教材还没建时是「还没建索引」（没装检索扩展时会提示先安装）。普通的小笔记没有索引是正常的，所以不会显示——只有大书才需要索引，每一行都写「没建索引」只会添乱。建立过程中标签会跟着变。
- **界面可以放大和换字体**（设置 › 常用 › 界面）。**界面大小** 90% 到 200%，整个界面（文字、按钮、间距）一起放大；**界面字体**（系统默认、衬线、等宽）；**动画**（跟随系统、标准、减弱、无动画）。阅读页和做题页仍然用自己的 Aa 调字号和宽度。
- **切页更轻。** 以前新页面里每个区块都带着错开的动画进场，页面还在构建时就是每块一个合成层，很可能是打开创建题组、资料这类较重页面时卡顿的原因。现在整页作为一个整体 0.2 秒内进场，切页前的等待从 140 毫秒缩到 90 毫秒（减弱动画时没有等待）。在 300 份资料的库、生产构建下，连续三次打开创建题组，长任务从 4 个（259 毫秒）降到 1 个（85 毫秒），最差一帧从 104 毫秒降到 83 毫秒。`scripts/qa/ui-motion.mjs` 和 `ui-profile.mjs` 可以测帧时间、长任务和时间花在哪里，用法见 docs/performance.md。
- **去掉一处小开销：** 实验功能开关的文件没有变化时，每次刷新不再重新读取和解析它。

## 2.5.4 — 2026-10-03

- **不再出「资料说…」的题。** 像「API 返回 4xx 与 5xx 时，资料用什么基本区别帮助开发者定位问题？」这样的题，考的是背资料的措辞，不是概念，也不是遇到情景怎么办。现在生成的每一步都杜绝它：规划、出题、独立审阅的提示词里都写明了规则（要么问概念本身，要么给一个带必要条件的具体情景），另外有一道确定性的检查，遇到「资料说…」「文中提到…」「根据资料…」「资料用什么…」「what does the text say…」这类题干就要求重写成概念题或情景题。
- **修题、倒拇指不用再自己想该怎么说。** 做题页上，问「资料怎么说」的题会被直接指出来，并有一个按钮「改成概念或情景题」。「修题」里把常见问题做成了选项（别问「资料说什么」、答案不准确、题干不清楚、太简单），还有「让助教自己检查并修正」。对这类题干点 👎，会自动选上「只问资料怎么说」这个原因，并新增了第 7 个原因（按键 7）；即使只点了 👎 或「题目有问题」，改题时也会被告知这道题的毛病是什么。

## 2.5.3 — 2026-10-03

- **做题页跟随阅读字号和宽度。** Aa 里的字号、版心宽度、字体、背景现在作用于整个做题页，不只是下面的解析：卡片上的题干、选项和记忆卡正反面随字号缩放，整列（卡片、工具栏、解析）随宽度变化，不再是固定的 700px，所以「宽」真的更宽，「窄」真的更窄。标准字号和标准宽度的样子和以前完全一样。
- **从问答或知识点出一道题。** 题目下面的每条问答现在有「出成前置题」和「出成独立题」；「更多」菜单里有「出前置题…」，可以自己写下知识点，再选是这道题的前置题还是一道独立的新题。后台助教只会出一张记忆卡，并像其他卡片一样校验（题干是完整的普通问句、答案有资料依据或明确标为补充、不与这道题或已有题重复），放进同一题组，前置题还会自动关联。知识点太模糊时它会说明并且什么都不创建。以前只能让助教「自己判断」要不要补前置题。
- **修题更严格，也更准确。** 它曾经会把普通问答改成半个填空题，题干里留下原样的 `{{blank}}`。现在，给非填空题加上填空标记的修改会被拒绝，被拒的回复会带着原因退回一次让它修正，说明里还要求助教检查：新题干能独立作答、答案正好对应这个题干并和资料一致、改动保持最小。已经被改坏的题，可以在信箱里点「回退这次改题」恢复。
- **侧栏把资料、创建题组放回「每天」。** 每周都会来新讲义，导入它、再从它出题是每天学习循环的一部分。知识骨架、音频转录、课堂实录仍在「课程准备与管理」。已保存的侧栏顺序会保留组内顺序。首页「为你定制」整块大卡片仍然是「其他开始方式」里的一条链接；打开使用频率记录后，可以用真实数据再决定。

## 2.5.2 — 2026-10-03

- **可选：看看你到底怎么用 StudyHub。** 在设置 › 高级里可以打开**使用频率记录**。默认关闭，打开之前不记录、不监听、不计时。它只记录你用了哪些控件、各用了多少次（稳定的控件名称、页面、日期和次数），不记录你输入、阅读、回答的内容，也不记录任何课程、文件、资料或卡片的名字。数据只存在本机（DSH 主目录下的 `study/usage-frequency.json`，不在学习库、导出和备份里），你随时可以查看、暂停、导出或删除；StudyHub 不会把它发到任何地方。**我的使用报告**会显示使用最多的控件、按页面和按层级（每天、阶段性、每门课一次）的分布、每天的使用节奏、从没用过的控件，以及最多 6 条按规则生成的建议（例如「每周都在用，却放在较安静的组里：可以考虑固定」、「30 天没用：可以保持折叠」）。需要的话可以导出为 Markdown 或 JSON（只含汇总次数），发给开发者。见 docs/usage-frequency.zh-CN.md。
- **窄窗口里阅读器工具栏不再往左溢出。** 手机宽度的阅读器里，右侧一组的第一个按钮（「做这几页的题」）会跑到负的位置，点不到；现在这一组会换行。

## 2.5.1 — 2026-10-03

- **大书可以改课程了。** 对超过 200 页的转换后书籍「改课程」，会报「请选择 1–200 份资料」，因为一本书是每页一个归属。上限现在是 5000；保存失败时，错误显示在对话框里面，不再弹成盖住自己按钮的提示。过长的课程路径会显示省略号，悬停可看到完整路径。
- **「看原页」面板的拖动和缩放和它看起来一致。** 浏览器自带的缩放角压在滚动条上，面板贴在右下角时还会往反方向跑。现在有两个看得见的把手（左上角的保持右下角不动，右下角的保持左上角不动），可以用方向键调整大小，拖标题移动面板，始终在窗口内，适合宽度时没有横向滚动条。
- **收起译文不再留框。** 点段落末尾的「译」会把译文整个收起（没有框、没有标题条、没有预览），再点一次展开；块里的收起箭头效果相同。
- **衬线阅读字体没那么糊了。** 字重调到 450，细小的中文笔画在深色页面上不再发虚；资料阅读器和解析、问答、笔记里都一样。
- **后台助教不会再因为一个错的前置题丢掉你的解答。** 它提出的前置题指向不存在的题（或题目自己）时，整个任务会失败，还露出英文原文，解答也丢了。现在会跳过这个前置题、保存解答，并在提示里说明。助教的回复没通过校验（例如新前置题格式有误）时，会带着原因退回一次让它自己修正，不用你重新提交。如果仍然失败，提示里有「重新提交」（原样再发一次）和「改一改再提交」（带着原内容打开表单）两个按钮，不再只是一句话。

## 2.5.0 — 2026-10-02

- **侧栏和设置按使用频率分层。** 侧栏分三组：每天（学习库、复习、笔记、待办）、阶段性（模拟考试、统计）、课程准备与管理（资料、创建题组、骨架、音频、课堂实录），后两组可折叠并记住。首页新增「课程准备」清单，列出一门课开头只做一次的事（资料、转换与分章、大书的检索索引、原文件、第一批题、考试日期、骨架），自动打勾，每一步给一个动作。设置分「常用」和「一次性设置」两组，哪组还缺东西就自动展开。首页只放一张「今天」的卡片，其他开始方式折叠起来；空库时首先引导导入自己的资料。
- **读几页、马上做这几页的题、回到原处、掌握度上涨。** 阅读器有「做这几页的题」（本页或本节、本章、刚读过的几页、整份资料），开始前就告诉你有几道题、几道到期、薄弱或没做过；没有题时提供「为这几页出题」。练完后「回到阅读」回到同一个位置；答错后「看这题的原文」打开引用的段落，并能回到那张卡。返回位置随这次练习保存，关掉应用也不会丢。每页、每章、每份资料的**资料掌握度**只由关联题的复习状态算出，和仪表盘同一口径；显示在大纲、资料行（「掌握 62% · 12 题」或「还没出题」）和结果页（「41% → 58%」）。快捷键 P。
- **中英对照（译）。** 不是你语言的每一段都有一个安静的「译」；选中文字出现「译」小按钮；键盘 Alt+T。译文是段落后面的独立块，不写进原文，按资料版本缓存。Aa 里选版式：逐段对照、左右分栏（逐行对齐）、仅译文（原文折叠成第一行）、隐藏。「翻译本页 / 本节 / 本章」是一个后台任务，先给价格，有进度、停止和收件箱信件。每条译文可复制、删除（可撤销）、带一句意见重新翻译；每份资料有术语表（例如 CQRS 保持英文），改了术语表可以「重新翻译受影响的段落」。
- **课程可以设为有效或休眠。** 把上学期的课休眠，它就不再出现在复习和推荐里，需要时再激活；子章节跟随上级课程。
- **原文件可以引用或复制保存，还能瞄一眼原页。** 资料可以指向原文件所在位置（不占额外空间），也可以保存一份副本，并校验它是不是还是那个文件。文字阅读器里，页头或图占位处的「看原页」会在一个小浮窗里渲染附带 PDF 的那一页（缩放、上下页、缓存、关闭即释放）；没有附带原文件时会提示补全。PDF 预览本身没有改动。
- **任何资料都能用 AI 生成目录并重新分段。** 对长文本、逐字稿、转换后的书都可以请求分章，你审阅后应用，应用内所有章节列表随之变化。链接到已保存回答的段落会有下划线（可在 Aa 里关闭），回答可以存成闪卡。
- **资料可以重命名。** 行菜单、F2 或双击。卡片按编号和原文引用资料，所以不会断链；原名保留并显示（「原名」），可以恢复。阅读设置（字号、版心、字体、纸张）现在也用于解析、问答、笔记、学习课、骨架和考试报告。
- **本地 MinerU 转换更稳，也会说清楚在做什么。** 转换历史保存每一次（完成、失败、取消、中断）及用时，失败的可以接着做。「运行环境」区显示版本、档位、模型位置、窗口大小和服务是否在运行。窗口自适应：先 10、20、20 页，之后按这台电脑实测速度定每段页数；失败的窗口对半重试；已完成的页段复用。窗口运行时卡片显示排队中 / 转换中 / 无响应 / 服务已停止，并解释扫描件第一段为什么慢。交给转换器的等待时间不再有 30 分钟上限：还没测过任何一段时，第一段不按猜测掐断。
- **更快更省内存，在真实学习库的副本上实测。** 快照 1.96 MB（原为 8.81 MB，资料正文改为按需读取）；完整快照 97 ms（原 501 ms）；一次复习点击加刷新 100 ms（原 520–580 ms）；点击前后内存峰值 114–193 MB（原 713 MB）；浏览器首屏 1.4 秒（原 3.2 秒），浏览器堆 18 MB（原 56 MB）；空闲轮询会自动放慢。这些预算写成了测试（见 docs/performance.md）。
- **实验功能，不主动打开就看不到：把部分模型判断替换为 Jev。** 在设置 › 高级 › 实验性功能里打开「显示实验性功能」之前，界面上完全没有 Jev。打开后，先有一个简短导览，告诉你 Jev 可以替换哪些模型或子代理的判断调用（目前是：生成题的独立审阅、课程归属建议）；然后选提供商（TypeSafe 官方、OpenCode Zen、或自定义端点；有多家提供商提供 Jev），每个提供商单独确认隐私；再是每个调用一个开关，拨开立即生效。Jev 通常更快更省，但准确度可能更低：它没把握的、以及任何失败都会退回原来的模型，Jev 判定的结果会标出来，需要你点击才生效的操作不会被它代办。开关关闭时，模型调用和以前完全一样。key 从你指定的环境变量读取，不会被复制保存。Jev 在本插件里始终是实验性功能。见 docs/jev-experimental.md。

## 2.4.0 — 2026-10-02

- **从选段补题不再堵住阅读器。** 从选中的一段「补充到现有题组」，原来要在一次调用里等完整的「规划、出题、审阅」几分钟：面板被锁住，「依据原文回答」也不能用，没有进度，结束后也没有地方可跳。现在它是常规机制里的后台任务：面板里的卡片显示阶段（规划、出题、独立审阅、保存）、「已通过 n / 共 m」、计时、预计和实际的 token 用量，以及「停止」；期间照常阅读和提问；同一段、同一题组不能重复开始；完成后卡片会说明往哪个题组加了几张、丢掉了几张以及原因，并提供「马上练这几张」「打开题组」「查看这道题」，同时有提示和收件箱信件。和以前一样，只有通过独立审阅的题才会保存。
- **长章节列表可以滚动，每一章占一行。** 有几十章的书，列表会把整个页面撑下去，「从这一章出题」还会掉到单独一行，每章占两行。现在列表在自己的框里滚动，按钮在章节那一行的末尾。

## 2.3.1 — 2026-10-02

- **复习工具栏「更多」的小箭头对齐了。** 它原来是文字符号「⌄」，字形偏低，看着像下标；现在是画出来的箭头，与文字居中对齐，菜单展开时会翻转朝上。
- **资料行的「更多」菜单恢复正常。** 「改课程…」（2.2.3）和「移除」都被设成绝对定位在同一个位置，展开后两个按钮叠在一起（显示成「移除程…」）。现在是一个纵向排列的菜单。
- **课程范围选择器完整显示所选课程。** 原来的树状缩进是写在标签里的空格，收起状态的选择框名字前面会多出一大块空白，选择框最宽只有 340px，下面的路径还被省略号截断。现在缩进只作用在展开的列表里，选择框最宽可到 36rem，路径会换行显示。
- **更新检索扩展不再报「ambiguous-install」。** 已装有旧版扩展时，DSH 分不清新文件是更新还是多装一份，回答「ambiguous-install」，StudyHub 就显示了错误，其实文件已经就位。现在更新会先移除已装的旧版、再安装新文件，也就是你手动会做的那两步。其他失败仍按原样提示。
- **错题本里的「为你推荐」不再超出页面。** 推荐的每一行本该是一行、末尾带省略号，但网格的列宽被撑到最长那道题的长度，整块面板比页面还宽，文字跑出了右边缘。现在这一列可以收缩。

## 2.3.0 — 2026-10-02

- **课程可以包含课程。** 课程名就是路径：「Cloud Native Solution Design / 07 …」属于「Cloud Native Solution Design」。选父课程时，会连同它下面每一章的资料、题组、错题和统计一起显示；选某一章则只看那一章。没有空格的斜杠，只有在它前面正好是一个已存在的课程名时才算分隔，所以「TCP/IP」仍是一个名字。不改名、不迁移；选择器里章节缩进显示在父课程下面，计数标明「含子课程」。
- **资料阅读器。** 资料预览重做成阅读器：目录、三种视图（排版阅读、逐行的原文用来核对引用、保留时的原始 PDF）、文内搜索，以及显示设置（字号、行宽、字体、纸张色调）。选段、划记和卡片链接的行为不变。
- **更稳的侧栏。** 「回到题目」一行在有进行中的练习时不再变高，下面的各项不会跳动，进度显示成行尾的计数。激活和禁用各只有一种样式（激活带 `aria-current`），所有行高度一致（包括语言行和设置），窄屏下激活条不再被裁掉，英文标签也不会再把侧栏撑得比窗口还高。

## 2.2.3 — 2026-10-02

- **能用的本地 MinerU 会被识别为「可用」。** 2.2.2 的检测在服务已经运行、也设置好的机器上，仍然显示「还没有下载模型」：`mineru config get` 输出的是整行（`parse_server.local.mode = managed  [override]`），不是单独的值，检测永远读不到 `managed`。现在按真实格式解析，并且用工具真正使用的文件夹名（`MinerU-4_models_onnx`、`MinerU2.5-…-GGUF`）而不是档位名去找模型。已用真实的 mineru 4.0.10 验证：显示可用。
- **资料的课程归属可以直接在那一行上改。** 原来资料建在错误的课程下时，只能展开「整理课程归属」、勾选、再应用，很容易找不到。现在每份资料的「更多」菜单里都有「改课程…」：同一个课程输入框、同一个动作，只针对这一份资料。

## 2.2.2 — 2026-10-02

- **「下一题」不再时不时卡两秒。** 每次作答、翻面或切题之后，面板的下一次轮询都会在一段同步计算里重建整个学习库快照，大库上会让宿主停住 2.5–3 秒，期间到达的点击要等它结束。现在去掉了两处原因：课程列表对每门课、每份资料都重新读一遍所有卡片的引用，以及学习库状态在送出时被多复制了一次。在一份 94 MB 学习库的副本上，点击最慢从 4.4 秒降到 0.7 秒（通常约 0.2 秒），完整快照从约 3.3 秒降到 0.6 秒。
- **「依据原文回答」又能用了。** 针对选中的原文提问时会报「Cannot read properties of undefined (reading 'slice')」：模型调用的分发逻辑把所有带参数对象的请求都送进了出题子代理，而它需要任务编号。现在只有出题阶段才走那里，这个请求是一次普通调用，也仍然可以取消。
- **音频转写被限流的尝试不再占用每日额度。** 音频面板原来把当天所有请求都算进供应商的每日上限（比如 Gemini 的 25 次），连被回复「限流」或根本没连上的尝试也算，一阵 429 就让额度看起来用光了。现在只有真正到达模型的请求才计数；失败的尝试仍然会列为失败。
- **本地 MinerU 服务停着时，不再误报「还没下载模型」。** `mineru` 命令只有在它的服务运行时才能读到设置，服务停着时 StudyHub 什么也读不到，就让你去下载已经有的模型。现在会先问服务：停着就提示「启动本地服务」（点一下），服务在运行才去检查模型；其他原因读不出设置时显示「未知」和「重新检测」，不再当成「没设置」。
- **MinerU 设置卡片不再被撑开。** 两张卡片原来和音频密钥卡片共用行高，造成「已保存」上方一大块空白，小字还压到隐私提示框上。现在每张卡片各自成一列。

## 2.2.1 — 2026-10-02

- **升级 StudyHub 不再弄坏检索扩展的安装包。** 升级完成后，StudyHub 会把下载目录里其他文件全部删掉，包括检索扩展的安装包，而 DSH 的配置还按路径指着它。此后每一次插件安装（包括 StudyHub 自己的升级）都会失败，提示「DSH 没能安装新版本」。现在只会清理旧版本的 StudyHub 安装包。
- **丢失的扩展安装包会被补回来。** 如果已安装的检索扩展的安装包文件已经不在了（比如 2.1.3 之后的情况），升级前会先按已装版本从发布页重新下载，并核对该发布的 SHA-256，再继续安装。不用手动卸载。

## 2.2.0 — 2026-10-02

- **在 StudyHub 里直接用 MinerU 转换 PDF。** 在设置里粘贴一次 MinerU token，导入 PDF 即可：不用装桌面客户端、不用拖文件、不用手填页码。长书或大文件会自动切成每段最多 200 页、180 MB，逐段上传、显示真实进度，出错后只重跑失败的那一段，最后按原来的页码合并。token 的保存方式与音频密钥一致（不进学习库、导出和日志），第一次使用前要确认一次「文档会上传到 MinerU 云端」才会上传。目前云端免费，规则以后可能变化。
- **也可以用你自己装的 MinerU。** StudyHub 只读检测本机的 `mineru`，点击后才启动服务、下载模型，按 50 页一窗转换，不上传、不占页数额度。MinerU 桌面客户端移到了「高级」里。
- **检索扩展过时会提醒。** 扩展只装一次，StudyHub 自己升级时不会带上它，旧扩展可能一直停在「已安装」却起不来，「关于与更新」还写「已是最新版本」。现在设置里有「更新检索扩展」，扩展落后时「关于与更新」也不再说已是最新。
- **草稿说清楚为什么少题，补题也更诚实。** 主页卡片和草稿页逐题列出被丢掉的题和原因；两处是同一个「补题」按钮，只按缺的题数给预估；卡片跟随实时草稿。出题不再把整个题库已有的考点塞进每次规划和出题调用（大库里每次约 5.5 万 token）；用量说明会写明实际用量超过预估、以及没有命中缓存。
- **「下一题」不再被卡住。** 学习库刷新很慢时会一直占着忙碌状态，导致下一题、继续学习、回到之前的第 N 题都灰着。现在锁只管这次操作本身；下一题被禁用时会说明原因。

## 2.1.3 — 2026-10-02

- **检索扩展现在能真正启动了。** 检索服务需要 `apache-arrow`，但某个数据库组件只把它列为 peer 依赖，DSH 的插件安装器不会自动补装，于是服务一启动就退出，扩展显示「已安装」却一直没有运行。现在扩展自己声明了这个依赖。装过 2.1.2 检索扩展的，升级后重启 DSH 即可。
- **安装检索扩展更清楚。** 确认安装脚本时会说明每个组件是什么（ONNX Runtime 引擎、Protocol Buffers 读取库、图片处理库）以及它的脚本做什么；DSH 插件目录被占用时提示「等一两分钟或重启 DSH」，不再显示锁文件报错；装好但还没运行时提示「请手动重启 DSH 以应用」，扩展起来后面板会自动更新，也不再同时显示「没有检测到检索工具」。
- **修复滚动面板偶发崩溃**（React 错误 #185）：不再反复发布没有变化的渐隐边缘。

## 2.1.2 — 2026-10-02

- **Token 用量，与 DSH 一致。** 出题、案例卷、批改、「帮我想想」、讲解和录音在运行前按真实提示词给出预计用量，格式与 DSH 会话用量一致（Token 用量、缓存命中、未缓存输入、缓存读取、缓存写入、输出）；运行后每个任务显示实际用量并与预计对照，统计页新增近 7/30 天按功能的模型用量。只显示 token，不显示价格。资料过多时会写明实际发送了什么。见 [Token 用量](docs/token-usage.zh-CN.md)。
- **功能导览更新。** 导览现为 21 步：新增创建题组表单（资料选择与「选择章节」、题型题数开关与「帮我想想」、预计 token 行）、错题按主题分组与推荐和变式、三种考试形式合在一个切换里、统计图表与模型用量、设置里的大教材与更新；资料步骤写明 Word 和 PowerPoint；案例分析卷并入模拟考试一步。
- **大教材。** PDF 超过 8 MB 或 200 页、所选资料超过 60 万字符、或一本书超过 300 页时，会出现「大教材建议」卡片：推荐的转换工具（MinerU、Docling）、检索工具（mcp-local-rag、RAGFlow）、包括中国大陆可用在内的下载渠道和使用步骤。转换结果（MinerU 的 `content_list.json`、Docling JSON、Marker 或带分页标记的 Markdown）作为一份分页文档导入，并分成章节，不必在几百页里挑。DSH 提供的检索工具（MCP 工具，或插件注册的 `studyRetrieval` 服务）可以在设置里选用，之后出题和 AI 带学只用它找到的页面。**一键安装检索扩展**（随每个版本发布的配套扩展包，通过 DSH 插件管理器安装，用 DSH 自己的 Node 运行：不用改任何文件，也不用另装别的），**再点一下就在后台为一门课建立检索索引**，只处理新的或改过的页。MinerU 桌面客户端是第一个转换工具；命令行、Docker 和手写配置都收到了「高级」里。见[大教材](docs/large-documents.zh-CN.md)。

## 2.1.1 — 2026-10-02

未单独发布；以下内容随 2.1.2 一起发布。

- **新版本提醒与一键升级**：最多每 12 小时向 GitHub 查询一次最新版本（可关闭，除这次查询外不发送任何数据）。在 DSH 0.2 中可一键下载发布包、校验 SHA-256，并通过 DSH 插件管理器安装，重启 DSH 后生效；不支持该接口的环境提供复制安装地址的引导升级。文档改正了“重启即可更新”的说法。
- **支持 Word 与 PowerPoint**：可导入 `.docx`（标题、列表、表格、脚注）和 `.pptx`（每页一节，含演讲者备注，可按页引用），最大 40 MB；旧版 `.doc` / `.ppt` 会提示另存为 .docx 或 PDF。
- **设置页统一整齐**：同一左边线和标题样式；音频服务卡片对齐；模型提供档位时可为出题选择推理程度并说明取舍；后台计算学习库占用空间；SM-2 显示未来复习日预览图；备份恢复分步引导并预览所选文件；陪学画像说明影响范围，修改后会重新载入。
- **课程多也好用**：课程选择只显示少量常用项，「课程 / 章节」折叠成一组，其余在可搜索的列表里；课程和资料长列表在窗口内滚动；近似重名的课程可确认合并；课程输入框可一键清空。
- **学习流写明课程**：在当前课程中选主题，范围旁可直接换课程；更相关的课程只提示、不自动切换。参考材料显示题目而非原始 JSON，模型限流或连接错误改为可操作的说明。
- **举一反三**：错题按主题跨试卷合并，推荐题库中相似的已有题（不调用模型），可为错题生成变式；重练可加入同类题或变式。
- **模拟考试合一**：选择题笔试、案例分析卷、口头面试共用一个形式切换、同一套设置卡片（含「怎么考」步骤）和最近考试列表。
- **更快更清楚**：「知道了」即时生效；创建题组表单改为步进器、分段选择、摘要行和只发送标题与目录的「帮我想想」；统计新增大趋势图、未来 14 天到期预测和按认知层次/题型的掌握度；待办看板重做（菜单、清单、筛选、撤销，到期卡片点亮侧栏徽标）；切换控件带滑动动效；资料原文按可读排版换行；知识骨架页隐藏其他课程的空主题组，不再出现 “Skeleton not found”。
- 硅基流动密钥改用模型列表校验（旧账户接口现返回 410）。

## 2.1.0 — 2026-10-01

- **装好就能上手**：StudyHub 成为 DSH 左栏中带文字的独立页面，启用插件后自动打开一次，不需要先发消息。欢迎页可一键载入**示例课程**（设计模式，跟随界面语言，不调用模型，可一键移除），并开始 **19 步功能切换导览**，逐页高亮真实界面。导航以学习库、资料、创建题组、错题、考试、统计为主。
- **防蠢设计**：需要模型或转写服务的功能，在投入之前先显示配置卡片；模型就绪检查不调用模型。错误显示在你正在看的位置，用人话写并附修复按钮。DSH 输入框不再遮挡 StudyHub 和对话框，拖入的文件不再落进对话框。
- **统一导入**：先选课程，再一次拖入多个 PDF、讲义、JSON 题组或字幕，逐个显示状态；导入后关闭窗口并高亮新资料。**每个 PDF 是一份文档**，不再按页拆分。
- **资料出题为主**：默认用资料出题，JSON 导入为第二入口；任务进度与草稿显示在首页顶部，进度文案本地化。
- **音频**：新增免费、国内直连的**硅基流动 SenseVoice** 转写；逐个文件预检并一键修复；超过 1 小时的 **M4A 无损分段**；同批一个文件受阻不再无故取消其他文件。
- **案例分析训练**：用课程资料、仿照真题或粘贴现成题目生成长案例，带分值与结构化评分标准；按评分项逐条批改（案例挂钩、明确假设、论证……），引用你的原句并给出遗漏要点与改写建议。模拟考试新增**案例分析卷**：阅读阶段、多色高亮、按每分约 3 分钟分配时间、纸笔练习模式；薄弱评分项可转成练习。
- **课程实体化**：课程有稳定 id，改名与合并在一次事务中完成；课程可记录考试画像（形式、分值、作答与阅读时间、分部分、考试日期、评分说明、重点知识点），首页显示距考试天数。学习库格式升级到 4，首次写入时保留备份；旧版插件无法打开已升级的学习库。
- **学习模式预设**：插件自带「学习模式 · StudyHub」，只提供学习库工具、子代理、网页搜索与提问，不运行命令、不改文件，“资料”含义不明时先问你。需要 DSH `>=0.2.0-rc.2 <0.3`。

## 2.0.3 — 2026-10-01

- 英文用户支持覆盖资料阅读、生题与审核、音频、学习流程、引用标记、错误、任务进度及通知。新用户按浏览器语言选择界面，保留已有中文选择与用户原文。
- 提供英文说明、英文与中文安装引导及完整组件安装包；已有网页版继续仅安装插件。

## 2.0.2 — 2026-10-01

- **安装引导支持已有网页版**：已有 DSH 桌面版或网页版仅安装插件；新用户可选择 Windows、Mac 官方桌面安装器，Linux 或希望只用浏览器的用户采用官方 npm 网页版路径。
- **通过 DSH 管理全套组件**：完整安装包分别声明工作台、运行时、资料、题库、学习、生成和音频。DSH 插件管理器可独立启停子组件，停用后不会被工作台重新加载；所需能力缺席时界面隐藏入口或提示已停用，保留原有数据。
- **明确模型配置要求**：提供 DeepSeek API 配置步骤，区分订阅额度与独立 API；Coding Plan 需提供 Key 且允许 DSH 与实际学习用途。安装引导不收集密钥。

## 2.0.1 — 2026-10-01

- **音频执行状态清晰展示**：批次和单文件统一显示所有正在执行的窗口，列出窗口编号、状态及等待时间；已结束的任务折叠到历史列表，每个子代理仅保留一个入口。批次成员补齐已完成的转写、校对和翻译段数，以及历史任务的耗时与失败说明。
- **插件边界与按需加载**：后台任务、取消与运行时状态按实例及所属组件隔离；显式 API、授权和无环依赖取代兼容内核。前端功能按需加载，单个功能加载失败可局部重试。
- **兼容与存储性能**：旧资料、题组和扩展字段继续可用；更新仅解析所需集合并复用未变分片。存储写入基准更快，实际答题尚无明显提速证据。

本次音频修复针对显示，不改变录音排队或文本窗口调度；真实宿主中后续子代理未重叠的问题未在本版修复。

## 2.0.0-alpha.1 — 2026-10-01

- **独立子插件与公开能力接口**：运行时、题库、资料、学习、生成和音频提供独立安装入口；工作台组合这些组件。组件声明自己的存储集合、接口和依赖，支持重复安装引用计数、卸载清理，以及跨安装包共享宿主运行时。
- **资料作为可持续学习的对象**：PDF、Markdown、HTML、TXT 保留原文件与版本；复用宿主文件预览，并提供工作台阅读、选中提问、题目与解析的双向关联。工作台段落和表格显示关联角标；PDF 在工作台可切换到逐页提取文字进行选择。
- **审核后补入现有题组**：选中资料后生成候选题，进行一次独立审核，通过部分增量保存为题目 JSON。保存检查题组版本、资料版本、引用位置和取消状态；冲突与审核失败保留结果，支持显式重试，重复提交不会重复加题。
- **兼容旧学习库**：缺少可选字段时仍可学习、复习和补题；保留旧题 ID、进度及未知扩展数据。完整 JSON 备份携带已保留的资料原文件；旧资料只保存过提取文字时继续显示这些文字，可重新导入补全原件。
- **音频独立运行**：没有资料或题库组件时仍可保存、查询转录结果；安装资料组件后通过其公开接口发布资料。

这是首个 2.0 测试版。原有高级工作流仍使用私有兼容适配层；原生 Markdown、PDF、TXT 预览的关联入口位于学习工具栏，HTML 和工作台阅读视图提供段落角标。数学排版和复杂 HTML 的选区可能需要切换到提取文字重新定位。

## 1.4.6 — 2026-09-30

- **生成每批只审核一轮**：原始生成与补题共用作者自查加一次独立审核；保留通过的题，记录并剔除未通过的候选，不自动循环修题、复审或凑齐数量。题型错误只影响对应候选，作者自评不代替独立审核。
- **补题预算耗尽仍收尾合格部分**：到达总预算后，把已保存且审核凭据未变的题目并入指定题组；收尾不再调用模型。明确回显新增、总数和未补足数量，完整并入后清理检查点；用户取消、版本冲突、目标归档及改动后的题目仍受到保护。
- **解析与审核记录更准确**：损坏作者 JSON 中完整题目复用控制字符解析，仍须独立审核；不可用的审核 JSON 或检查字段明确报告为协议错误，不再启动额外审核。当前通过题摘要与候选审核意见分开，剔除原因进入分批记录，待处理检查点不再显示为最终拒绝。
- **原始生成阶段结果也由插件回收**：普通生成与补题一致，仅发送最终任务通知，减少阶段产物回流主会话。
- 验证：680 项完整测试、136 项安装包检查通过，0 失败、0 跳过；静态检查、客户端和体验版构建通过。桌面配置已安装，11 个关键文件匹配安装包；宿主未被重启，现有题库、草稿与在途任务未修改。

## 1.4.5 — 2026-09-30

- **同题追问复用助教**：本地宿主支持时保留当前题的空闲子代理，用同一 ID 延续问答；追问仅发送新请求，同时提交的同题请求按顺序回答并保存。子代理失效或宿主不支持时重新创建，带上最近三条有效问答。
- **资源有界释放**：同一会话切题、修改题目或资料、切换模型或语言时重新开始；旧的在途请求完成后释放。可复用助教最多保留四个，空闲两分钟或完成八轮后释放；超时、失败、清理学习库任务和插件关闭会清理句柄。关闭插件也能取消已移出复用缓存的在途助教，迟到结果不保存。
- **网页体验版构建隔离**：桌面子代理 SDK 不进入网页体验版；网页沿用预置模型回复。
- 验证：670 项完整测试、126 项安装包检查全部通过，0 失败、0 跳过；静态检查、客户端与体验版构建通过。桌面配置已安装，13 个关键文件与安装包一致；运行中的宿主未被强制重启。

## 1.4.4 — 2026-09-30

- **录音逐个处理，单条录音内并发**：跨学习库、单文件、批次成员和课堂实录校对保存共用宿主队列，一次只处理一条录音；旧版多录音并发设置归一化为 1。单条录音的校对和翻译分别按组并发，默认最多 3 个窗口，高级设置可改为 2 个。
- **顺序与续做保持可靠**：同组使用一致的前文术语或标题上下文，按原文顺序合并；校对全部完成后开始翻译。每个窗口完成即保存检查点，取消或致命错误停止在途同组任务，重试复用已成功窗口；重复失败不再启动下一组。子代理结果仍由插件回收。
- **并发推理记录准确**：实际推理强度随各请求返回，Gemini 或 Groq 降级不再被另一并发请求的结果覆盖。正常并发不增加所需窗口请求数；可能更快触发每分钟限流。
- 验证：660 项完整测试、116 项安装包检查全部通过，0 失败、0 跳过；静态检查、客户端和体验版构建通过。浏览器检查默认值、仅 2／3 可选、保存参数及刷新保留；桌面端已安装，11 个关键文件与安装包一致，运行中的宿主未被重启。

## 1.4.3 — 2026-09-30

- **斩题提示不再跨卡片残留**：即时撤销提示绑定斩题操作返回的卡片、练习与学习库；再次切题、结束练习、离开页面或切换学习库时立即隐藏并清理，返回旧卡也不会重新出现。撤销后的恢复提示沿用同一范围，同卡刷新不误清理；普通提示的五秒计时不因切题延长。
- 验证：24 项相关回归、92 项安装包检查通过，静态检查与构建通过；浏览器验证即时撤销、同卡轮询、切题/返回、页面与学习库切换，以及普通提示计时。桌面端已安装本版本，运行中的宿主未被强制重启。

## 1.4.2 — 2026-09-30

- **补入已有题库一步完成**：新增 `supplement`，按明确的题组 ID 生成、独立审核并发布到原题库；回显实际新增数、总题数和未通过的检查点。完整成功后清理中间草稿，原题与复习历史保持完整。
- **主会话减少重复互动**：补题阶段结果由插件直接回收，结束后只通知最终落点与数量。用户已要求补入题库时，不再重复询问是否发布；覆盖判断明确区分课堂概念与直接引用统计。
- **失败与界面状态准确**：目标归档、重复、取消和审核失败不会被报告为补入成功。部分发布指向真正剩余的检查点，完整发布不再指向已删除的草稿；面板显示「已补入」及实际总数。
- **后台助教 JSON 容错**：模型字符串内未转义的换行、制表等控制字符可本地修复并保留原文，不需要重新调用模型；其他结构损坏仍拒绝保存，解答不改变复习安排。
- **题干必须自足**：规划、生成、自查和独立审核明确禁止依赖看不到的口述笔记或逐字稿；题干须说明具体概念、范围和必要场景。确定性的检查拦截「这份口述笔记…」「根据课堂笔记…」等空指代，即使模型误判通过也不能进入正常发布。
- **学习库文件兼容与故障隔离**：共享读取兼容 Windows UTF-8 BOM，覆盖资料分片、学习库清单、录音缓存及相关设置。单个分片 JSON 损坏时仍可查看健康内容，显示具体文件；修复前暂停写入和完整导出，保留原文件，修复后自动恢复。正常轮询沿用缓存，读取错误不再伪装成连接中断；空参数读取设置不再触发写入。
- 验证：651 项测试全部通过，0 失败、0 跳过；静态检查、原生客户端与体验版构建通过。安装包内代码另通过 92 项检查，桌面安装的 11 个关键文件与安装包一致。

## 1.4.1 — 2026-09-30

- **音频用量控制台**：在音频转录页下方查看当前配置密钥的每日模型请求、转录分钟数、输入/输出 Token、失败/限流及七日趋势。Groq 每日余量来自有效服务端响应；Gemini 可填写当前模型的每日上限，估算本插件用量。未知及过期额度明确显示，不伪装为零用量或余额。
- **校正与翻译独立推理**：分别选择低、中、高或模型默认；二维组合与独立选择同步，保存后用于后续处理。根据实际模型能力选择档位，不支持时回到默认；执行记录显示请求与实际采用的强度，按档位积累近七日耗时样本。修改强度使文本处理检查点失效，保留原始转写。
- **内存与记录管理**：统计不解析或复制大型音频请求体；日志按日保留 31 天并流式汇总，避免把所有请求常驻内存。页面隐藏时停止统计轮询，卸载时移除定时器和监听器；后台刷新不覆盖刚保存的设置。可恢复的失败音频任务释放不再需要的模型/service 闭包，重试从持久清单恢复。
- **校对输出约束**：明确 confidence 指替换建议的可信度；要求省略「原词等于替换词」和「无错误、保留原文」条目。此类条目仍由代码跳过，不计入低置信度待审建议。
- **README 回归使用指南**：介绍、安装、日常使用、模型设置、数据备份和开发入口集中展示；版本变化集中查看本更新日志。

## 1.4.0 — 2026-09-30

- **桌面资料全屏预览**：资料预览覆盖整个内容窗口；标题与关闭按钮避开 Windows 原生标题栏，关闭图标清晰可点，Esc 可退出并返回原入口。
- **桌面 Study 工具修复**：补齐 sessions 依赖声明，修复 settings、map、source.list 等聊天工具统一报「without inject」的问题；后台助教和出题按宿主能力选择受限子代理或直接模型请求，冷会话跟随会话所选模型。
- **音频与课堂实录**：支持有序多录音导入、长录音分段、失败重试与检查点恢复；课堂实录支持原稿、译文、校正与笔记保存。音频提供方密钥保存在宿主设置中，不进入学习库导出。
- **补题发布修复**：发布时可明确指定已有题组，兼容 deck / deckId 参数；目标无效或冲突会报错，成功回显最终题组、实际新增数和总题数。保存草稿不再被描述成发布或合并。
- **音频校对安静回收**：音频校对、翻译结果通过一次性子代理由插件直接回收，不重复以完整完成产物注入主会话；只有 high 置信度建议可改写正文，中低置信度保留为待审建议。更新文本处理缓存策略，原始转写仍可复用。
- **课程、资料与补题联动**：资料可归属多门课程；统计、考试、口试和生成沿用明确范围；主会话可按导入日期查询资料、聚合文档并检查题组引用，补题可沿用原题组与复习记录。
- **学习往返与双语界面**：支持中文 / English 切换；题目、笔记与报告之间保留返回位置和未提交输入；看板与信箱带精确学习对象入口；反馈、任务卡和音频列表适应窄面板。
- 验证：627 项测试全部通过，0 失败、0 跳过；完整静态检查、宿主客户端及静态体验版构建通过。
- 八步系统学习路径仍为规划；真实付费转录、麦克风权限和运行中桌面模型交互尚未完成端到端验证。Windows 工作区 ACL 报错属于宿主权限问题，本插件不修改系统权限。

### 安装或更新

从本 Release 下载 `ericwang1358-dsh-daily-flashcard-1.4.0.tgz`，执行：

```powershell
dsh plugin --profile <你的配置名> add <下载的tgz绝对路径>
```

在后台任务结束后重启对应 DSH 配置并刷新页面。新会话会加载新的工具说明。要求 Node.js >= 22.19，已有学习库继续使用。



## 1.3.2 — 2026-09-28

- **已知与删除**：学习库页面上已经结束的生成任务（生成未完成、草稿已生成、部分完成等）原来会一直显示最近三条，每条还带着很长的执行过程，没有办法关掉。现在每张已结束的任务卡片都有「知道了」，点一下就删除这条任务记录；有两条以上时还可以「全部知道了」。任务生成的草稿和已通过的题目不受影响；正在进行或排队中的任务不能删除。主对话也可以用 job.dismiss 清理。
- 本地 355 项测试（5 项因缺少宿主 SDK 跳过）、Lint 与构建通过。

### 安装或更新

从 GitHub Release 下载 `ericwang1358-dsh-daily-flashcard-1.3.2.tgz`，执行：

```powershell
dsh plugin --profile <你的配置名> add <下载的tgz绝对路径>
```

重启对应 DSH 配置并刷新页面。要求 Node.js >= 22.19，已有学习库继续使用。

## 1.3.1 — 2026-09-28

- **刷题页左侧刻度条粗细一致**：原来每道题的刻度是带圆角的 2 像素色块，在 125%、150% 等缩放下会被抗锯齿成一条模糊带，「未学」「熟悉」这类颜色较淡的刻度看起来更细，当前题的刻度又是 3 像素加一圈描边，粗细明显不一。现在所有刻度都是同样粗细、无圆角的清晰线条，较淡的等级颜色加深一些，当前题只用更长来区分。按截图测量，125% 缩放下各刻度的粗细差从 0.51 像素降到 0.03 像素。
- 本地 353 项测试（5 项因缺少宿主 SDK 跳过）、Lint 与构建通过。

### 安装或更新

从 GitHub Release 下载 `ericwang1358-dsh-daily-flashcard-1.3.1.tgz`，执行：

```powershell
dsh plugin --profile <你的配置名> add <下载的tgz绝对路径>
```

重启对应 DSH 配置并刷新页面。要求 Node.js >= 22.19，已有学习库继续使用。

## 1.3.0 — 2026-09-28

- **课程路线：按章一步步学**：当前课程的题组按学习库里的顺序排成一章一章（顺序可在「整理与添加」里调）。首页显示「第 2 / 10 章 · 本章 28/90 · 已学 120 / 900 题」和分章进度条，展开「课程路线」可以看到每章学到哪里，并从任意一章开始。
- **继续课程**：首页主按钮改为「继续课程」。每一批先巩固前面学过但没掌握的题（最多 5 道），再按顺序往下学 10 道新题，本章学完自动进入下一章；没做完的一批会接着做。原来按「最新加入」挑新题的方式在有课程路线时不再作为首选。
- **做完之后直接接续**：刷题结果页显示课程进度和下一批的范围，给出「继续课程下一批 →」和「先讲后练下一批」。
- **与学习流联动**：「先讲后练 · 学习流」为这一批新题开一次 AI 带学：先讲这批题的概念，再复述，最后练的正好是这批题；学完后结束页直接给「继续课程下一批」。
- **从信箱跳走后能回去**：做题时点开信箱里另一题组的消息，会记住你原来在哪一轮第几题，题卡下方一直显示「← 回到「…」第 N 题」，一键回去，不用先做完那道题。
- **轻松掌握直接变绿**：闪卡自评「轻松掌握」后，这道题立即算作「已掌握」（绿色）；复习安排不变，到期仍会回来复习。选择题、填空题答对仍记为 4 分，不受影响。
- **通俗详解**：「帮我弄懂」新增「通俗详解」——用贴近生活的比喻讲清概念，再对应回题目里的术语，并说明比喻在哪里不成立。做题时按 T 直接交给后台助教。
- 主对话可读取课程路线（course.route）并开始下一批。
- 本地 353 项测试（5 项因缺少宿主 SDK 跳过）、Lint 与构建通过；在浏览器中验证了课程首页、按章生成的批次、结果页接续、先讲后练、信箱返回与轻松掌握。「通俗详解」的后台解答需在 DSH 中使用（本地预览没有后台助教）。

### 安装或更新

从 GitHub Release 下载 `ericwang1358-dsh-daily-flashcard-1.3.0.tgz`，执行：

```powershell
dsh plugin --profile <你的配置名> add <下载的tgz绝对路径>
```

重启对应 DSH 配置并刷新页面（主对话需要新会话才会看到新的工具说明）。要求 Node.js >= 22.19，已有学习库继续使用。

## 1.2.2 — 2026-09-28

- **选项解析平滑浮现**：单选、多选作答后，原来每个选项的对错标记和解析在同一帧里一起冒出来，题卡一下子变高，字母圆点和文字颜色也是瞬间跳变。现在每个选项的解析从零高度平滑展开，从上到下依次错开约 50 毫秒；选项上方的「你的答案 / 正确答案」同样平滑展开，不再把选项往下推；字母圆点和选项文字按同样的先后顺序渐变到新颜色。系统开启「减少动态效果」时直接显示结果。
- 本地 348 项测试（5 项因缺少宿主 SDK 跳过）、Lint 与构建通过；在浏览器中逐帧记录了展开过程。

### 安装或更新

从 GitHub Release 下载 `ericwang1358-dsh-daily-flashcard-1.2.2.tgz`，执行：

```powershell
dsh plugin --profile <你的配置名> add <下载的tgz绝对路径>
```

重启对应 DSH 配置并刷新页面。要求 Node.js >= 22.19，已有学习库继续使用。

## 1.2.1 — 2026-09-28

- **课程掌握度为主**：学习库首页原来的「整体掌握」是所有题组一起平均，正在学的课程会被其他课程拉低。现在主位显示当前课程的掌握度（「本课程掌握」），下面一行显示「全学习区」掌握度作参考（只有一门课程时不重复显示）；切换课程时随之变化；面试准备模式仍显示全学习区。主对话读取进度（map）时也会拿到「当前课程 / 全学习区」两个汇总，并被要求以课程为主报告。
- **主题归并不再需要命令行**：一次读取几百个主题时，结果太大会被 DSH 存成临时文件，主对话再去用 PowerShell 解析，就会在 Windows 沙箱上失败。现在 skeleton.topics 可以只读「还没归组」的主题并分页返回，「让对话归入主题组」的请求改为每次 150 个、读一批存一批，并明确不要用命令行解析。
- 测试：Windows 上两个依赖 PowerShell 的文件锁测试放宽了防卡死超时（CI 机器上 PowerShell 冷启动偶尔超过 15 秒）。
- 本地 348 项测试（5 项因缺少宿主 SDK 跳过）、Lint 与构建通过；在浏览器中核对了首页掌握度的浅色、深色、手机宽度与切换课程。

### 安装或更新

从 GitHub Release 下载 `ericwang1358-dsh-daily-flashcard-1.2.1.tgz`，执行：

```powershell
dsh plugin --profile <你的配置名> add <下载的tgz绝对路径>
```

重启对应 DSH 配置并刷新页面（主对话需要新会话才会看到新的工具说明）。要求 Node.js >= 22.19，已有学习库继续使用。

## 1.2.0 — 2026-09-28

主对话能做的事更多了：

- **批量导入 JSON 题库（deck.import）**：主对话把本地 JSON 文件路径（可以是多个文件或一个文件夹）交给学习库，一次调用就解析并发布成题组，不必再把文件一段段读进对话、分几十次入库。支持面板「导入 JSON 题组」的格式，也支持只有题目数组的文件（以文件名作题组名）；可统一指定目录。**可以放心续传**：同一目录下已有同名题组时，只补进缺少的题（按题干判重，忽略空格和标点），已有题目和作答记录不动；也可以用 into 指定并入的题组。每个文件单独汇报新增、跳过、总数和问题，某个文件出错不影响其他文件。
- **批量改题、批量建前置关系**：card.update.batch 一次改最多 100 道题（与单题修改同样的校验和复习安排规则，逐题汇报，信箱只收到一封汇总）；card.link.batch 一次建立或删除最多 200 条前置关系，成环的会单独拒绝。
- **更多功能对主对话可见**：学习笔记（新建、写入、后台起草）、切换当前课程与面试方向、题组归属课程与合并建议、把对话里的讲解存成题目下的问答、斩题与恢复、薄弱题再练、信箱、口头面试报告，以及在你要求时从对话开始 AI 带学、生成骨架和讲解。删除、斩题、发布链接等操作都注明只在你明确要求时才做。
- 本地 346 项测试（5 项因缺少宿主 SDK 跳过）、Lint 与构建通过。

### 安装或更新

从 GitHub Release 下载 `ericwang1358-dsh-daily-flashcard-1.2.0.tgz`，执行：

```powershell
dsh plugin --profile <你的配置名> add <下载的tgz绝对路径>
```

重启对应 DSH 配置并刷新页面（主对话需要新会话或重启后才会看到新的工具说明）。要求 Node.js >= 22.19，已有学习库继续使用。

## 1.1.6 — 2026-09-28

- **每条问答都能收起**：题目讲解下方的 Q&A（追问、重新讲清楚等）以前全部展开，多几条就很难翻。现在每条问答以问题为标题折叠，点标题展开或收起。只有一条时直接展开；多条时只展开最新的一条，其余收起，顶部有「N 条问答 · 全部展开 / 全部收起」。新的回答到达时自动展开它。长回答读完后，在末尾点「收起 ↑」即可收起并回到这条问题的位置。
- 本地 341 项测试（5 项因缺少宿主 SDK 跳过）、Lint 与构建通过；在浏览器中核对了浅色、深色下的展开、收起与全部展开 / 收起。

### 安装或更新

从 GitHub Release 下载 `ericwang1358-dsh-daily-flashcard-1.1.6.tgz`，执行：

```powershell
dsh plugin --profile <你的配置名> add <下载的tgz绝对路径>
```

重启对应 DSH 配置并刷新页面。要求 Node.js >= 22.19，已有学习库继续使用。

## 1.1.5 — 2026-09-28

- **修复**：闪卡带前置题时，「前置题 · 已掌握 · 自查前置」提示条和题卡顶部的「4 / 10」、主题名、标记按钮叠在一起。闪卡的表头是悬浮在卡面上的，提示条却排在卡面之前，被压在下面。现在闪卡的提示条放在卡片下方（选择题、填空题保持在选项上方），窄面板上「先学前置 / 自查前置」按钮不再折行。已加渲染测试。
- 本地 340 项测试（5 项因缺少宿主 SDK 跳过）、Lint 与构建通过；在浏览器中核对了浅色、深色和手机宽度。

### 安装或更新

从 GitHub Release 下载 `ericwang1358-dsh-daily-flashcard-1.1.5.tgz`，执行：

```powershell
dsh plugin --profile <你的配置名> add <下载的tgz绝对路径>
```

重启对应 DSH 配置并刷新页面。要求 Node.js >= 22.19，已有学习库继续使用。

## 1.1.4 — 2026-09-28

- **练习步用完整的刷题页**：以前学习流里的「题目练习」是一个简化的做题界面，很多功能用不了。现在点「开始练习」直接进入正常的刷题页，提示、讲解、帮我弄懂、AI 追问、EN、标记、记笔记和练后复盘都在。刷题页顶部标明「学习流 · 第 5/6 步 · 题目练习」，返回按钮和练完后的主按钮都是「回到学习流」，直接回到这一步。练习步显示本轮进度（已做几道、答对几道），练完可以「查看本轮结果」或「再练一轮」。
- **学习路线可以往回走**：路线上「已完成活动」的步骤可以点击，回去重看讲解、复述或反馈，记录都保留；离开的那一步标成「当前进度 · 回到这里」，一键跳回。来回跳转不算学习活动，也不改任何记录。
- 本地 339 项测试（5 项因缺少宿主 SDK 跳过）、Lint 与构建通过；在浏览器中验证了学习流 → 刷题页 → 回到学习流的完整往返和路线的回退与跳回（19 项检查）。

### 安装或更新

从 GitHub Release 下载 `ericwang1358-dsh-daily-flashcard-1.1.4.tgz`，执行：

```powershell
dsh plugin --profile <你的配置名> add <下载的tgz绝对路径>
```

重启对应 DSH 配置并刷新页面。要求 Node.js >= 22.19，已有学习库继续使用。

## 1.1.3 — 2026-09-28

- **主对话的补充材料不再被覆盖**：以前每次请主对话补充，新内容会整段替换上一次，之前几次的内容就丢了。现在默认追加在已有材料之后；要改某一段时只改那一段；只有你要求重写时才整段替换。每一次变更前的版本都会保留（最多 10 版），在学习页「之前的版本」里可以一键恢复，恢复时当前版本也会留下。
- **材料标明来源**：非讲解步骤里的材料会标出「主对话补充的材料」和时间，不再是一段来历不明的文字。
- **交给主对话的请求按步骤区分**：「明确目标」步会请主对话给 2–3 个可选目标句供你挑选，不再做覆盖检查或列清单；骨架、练习、总结步也各有对应的请求。要求主对话称呼步骤时用标题，不用 step-2 这类内部编号。
- **骨架步一键生成**：知识骨架步如果还没有骨架，可以一键在后台为本次范围生成，完成后直接以「脉络」显示在这一步。
- **导入后提醒归并主题**：学习库里有主题还没归入主题组时（导入新题组后常见），「学习目录」下会出现提醒，一键交给主对话归入主题组；点「稍后」会一直收起，直到再有新主题。
- **修复**：后台生成骨架时，英文题目里的字母 s 会被替换成空格（1.1.1 起），导致发给模型的英文内容残缺；现已修复并加测试。
- 本地 337 项测试（5 项因缺少宿主 SDK 跳过）、Lint 与构建通过；以上改动在浏览器中逐项验证（14 项检查）。

### 安装或更新

从 GitHub Release 下载 `ericwang1358-dsh-daily-flashcard-1.1.3.tgz`，执行：

```powershell
dsh plugin --profile <你的配置名> add <下载的tgz绝对路径>
```

重启对应 DSH 配置并刷新页面。要求 Node.js >= 22.19，已有学习库继续使用。

## 1.1.2 — 2026-09-28

学习流八处易用性改进：

- **换步回到顶部**：在长讲解底部点「读完了，继续」后，页面回到下一步的开头，不再停在页面中间；到复述步时光标直接在输入框里，可以马上写。
- **改复述时反馈不消失**：AI 指出「还缺什么」后，你一边修改复述，上一版的反馈仍然留在下面（标明是上一版），按钮变成「请 AI 再看一遍」。
- **针对性补讲放在最前面**：点「回到讲解补一补」后，讲解顶部列出你复述里漏掉的点，AI 针对这些点的补讲就显示在旁边，不用再翻过整篇讲解去找。
- **看得到 AI 选了什么**：学习页标题下显示本次范围，例如「AI 选的范围：Memento、Observer 等 6 个主题 · 11 题」；没找到直接相关的主题、退回当前课程时会明确说明。
- **一键接着学**：学习流首页显示「上次学到一半」：主题、第几步，点一下直接回到那一步。
- **开始时知道在做什么**：点「开始学」后显示「AI 正在从你的学习库里挑选相关主题、排好顺序…」。
- **快捷键**：复述框里按 Ctrl（Mac 为 ⌘）+ Enter 直接请 AI 查看；其他步骤为保存。
- **未连接模型时先说清楚**：首页提示会按名称匹配材料，讲解、复述反馈和后台骨架需要连接模型，并隐藏用不了的骨架选项。
- 本地 334 项测试（5 项因缺少宿主 SDK 跳过）、Lint 与构建通过；以上八处在浏览器中逐项验证（18 项检查）。

### 安装或更新

从 GitHub Release 下载 `ericwang1358-dsh-daily-flashcard-1.1.2.tgz`，执行：

```powershell
dsh plugin --profile <你的配置名> add <下载的tgz绝对路径>
```

重启对应 DSH 配置并刷新页面。要求 Node.js >= 22.19，已有学习库继续使用。

## 1.1.1 — 2026-09-28

- 学习流全部文字不小于 15px：此前学习流页面的标签、步骤、提示多为 10–14px，现在与面板其他页面一致。
- 修复练习题选项的排版：单选框、字母和选项文字重新排成一行，不再各占一行、题与题之间空出大段距离。
- AI 复述反馈卡片不再误用练习反馈的样式；相邻分区之间只保留一条分隔线；学习足迹、回看讲解对齐。
- 首次生成的讲解不再出现「撤销上次改写」（点了会清空讲解）；讲解还在生成时，底部按钮改为不抢眼的「先往下走」。
- 后台生成知识骨架改为精简输入：最多按主题均匀抽取 80 题、字段截短并附完整主题清单，输出也更紧凑，90 题的范围也能在一次模型调用内完成；失败原因以中文显示。最后一步不再提示生成骨架。
- 学习流首页：空状态文案更新；「高级」里的「使用」按钮不再用红色与「开始学」抢焦点。
- 本地 332 项测试（5 项因缺少宿主 SDK 跳过）、Lint 与构建通过。

### 安装或更新

从 GitHub Release 下载 `ericwang1358-dsh-daily-flashcard-1.1.1.tgz`，执行：

```powershell
dsh plugin --profile <你的配置名> add <下载的tgz绝对路径>
```

重启对应 DSH 配置并刷新页面。要求 Node.js >= 22.19，已有学习库继续使用。

## 1.1.0 — 2026-09-28

- **AI 带学**：「学习流」首页只问「今天想学什么？」，写一句就开始。AI 从学习库挑主题、按先学后学排序并关联知识骨架，不需要先保存模板；没有模型时按主题和题组名匹配。本次步骤按材料裁剪：没有骨架就没有骨架步，没有题就没有练习步。
- **AI 在环里**：到达讲解步自动生成讲解，到达练习步自动开始练习。写完复述可请 AI 查看：讲到了什么、还缺什么、一个引导你自己想的问题，并建议继续或回到讲解；回到讲解时自动针对遗漏点补讲。反馈只是建议，不判分、不认定掌握、不推进进度。
- **后台生成知识骨架**：范围没有现成骨架时，可勾选在后台按本次范围起草一份（默认开启），或在学习中随时点「在后台生成一份」。学习不用等它；生成后作为普通知识骨架保存，在学习页顶部以可折叠的「脉络」展示，后续讲解会参考它。校验不通过会自动修一次，仍失败则记录原因、可重试。
- **学习流**：独立的学习流工作台与 Portal（目标、骨架、讲解、复述、练习、总结），支持暂停、继续、学习足迹与主对话协作；自定义模板、步骤和分支收进「高级：自定义学习步骤」。
- **阅读体验**：全局字号放大一档，15px 为最小字号；目录次要信息加粗、提高对比度；修复目录条与笔记本标题对齐。
- **动效**：右侧内容切换页面时有淡出淡入过渡；侧栏当前项高亮平滑滑动，且不再与鼠标悬停冲突。修复所有动画关键帧此前在面板内不生效的问题。
- **修复**：课程的「查看全部题组」与父级展开按钮冲突；一处状态读取顺序错误导致面板报错「Cannot access … before initialization」，并新增整页渲染测试防止复发。
- 本地 330 项测试（5 项因缺少宿主 SDK 跳过）、Lint 与构建通过。讲解、复述反馈与骨架生成的流程用模拟模型验证，真实模型的效果需在实际资料上判断；这些功能会自动调用模型。

### 安装或更新

从 GitHub Release 下载 `ericwang1358-dsh-daily-flashcard-1.1.0.tgz`，执行：

```powershell
dsh plugin --profile <你的配置名> add <下载的tgz绝对路径>
```

重启对应 DSH 配置并刷新页面。要求 Node.js >= 22.19，已有学习库继续使用。

## 1.0.0 — 2026-09-27

- 全新界面「墨案」：暖墨色桌面、纸白文字、朱砂红只标记当前唯一的主操作与进度；浅色主题为暖纸色。去掉蓝紫配色、毛玻璃和背景光晕，约 200 处写死的颜色改为主题变量。
- 学习库首页改为「今日一叠」：剩余题数和唯一的开始按钮在纸卡上，卡片厚度随题量变化；课程标题即课程切换；其余开始入口改为文字链接，其他未完成练习折叠为一行。目录去掉卡片边框，播放与勾选在悬停时出现。
- 做题页：题目为纸质索引卡，卡头红线即本轮进度；选项为横线分隔，答错描边加删除线；闪卡正反面同一布局；自评为大号数字；切题时题干淡入。
- 知识骨架新增「脉络」视图（默认）：横向学习主线、每站向下的要点与更细的分支，窄面板自动竖排；生成提示要求按学习顺序分层。原结构图保留。
- 统计以连续学习天数为焦点，热力图裁剪到有记录的周，第二条趋势线改为中性色；模拟考试设置改为「试卷」并默认勾选当前课程；错题本改为批改过的练习册样式。
- 侧栏改为统一线条图标、学习与题库维护两组、单一外观切换；新标志为习题册简笔画。
- 课程焦点（课堂跟学 / 笔试面试）、题组排序合并拆分与 AI 合并建议、公开学习笔记与 CSDN 链接关联、口头面试、对话与面板之间的意图桥接。
- 修复：「跟随系统」外观始终为深色；右栏选题弹层缺少主题色；笔记编辑器固定深色；闪卡背面答案在纸卡上不可读；侧栏题号落后一题。
- 性能：去除毛玻璃与动画 flex 布局；384 题学习库首屏约 0.45 秒，切页 40–60ms，作答与切题 30–100ms（含本地服务往返），会话中只有 1 个 124ms 的长任务（首次解析脚本）。
- 打包：DSH 客户端改为压缩构建（3.3MB → 1.9MB，gzip 约 580KB）。修复笔记编辑器依赖让客户端向宿主额外请求 `react/jsx-runtime` 的加载风险：JSX 运行时改为随包内置，客户端仍只向宿主要 `react`，并有测试守护。笔记编辑器改用面板自身的配色。
- 本地 294 项测试（5 项因缺少宿主 SDK 跳过）、Lint 与构建通过。

### 安装或更新

从 GitHub Release 下载 `ericwang1358-dsh-daily-flashcard-1.0.0.tgz`，执行：

```powershell
dsh plugin --profile <你的配置名> add <下载的tgz绝对路径>
```

重启对应 DSH 配置并刷新页面。要求 Node.js >= 22.19，已有学习库继续使用。

## 0.9.0 — 2026-09-23

- 草稿发布改为逐题检查：合格题先进入学习库，问题题保留在待处理草稿；用户可选择后台修题，通过独立复审后补发到原题组。编辑已发布题组时，未通过的修改不会覆盖旧题。
- 草稿显示逐题审阅状态、失败原因、已发布题组入口与未自动审阅题数。没有可定位资料的待处理题会在启动后台任务前提示补引用。
- 生成任务支持取消、阶段记录与中断后按原资料继续补齐；后台结果进入信箱，练习与教学状态可恢复。
- 新增知识骨架的结构与顺序画布，支持搜索、局部聚焦、缩放、窄面板与全屏阅读。
- 改进模拟考试的限时交卷、失败重试及报告回看；错题、统计和学习建议区分客观判分与自评。
- PDF 导入提示文字不足与排版风险；JSON 导入识别只引用题目自身的证据。新增 JSON 备份恢复，恢复前保存当前学习库。
- 修复跨工作区笔记本目录读取失败及并发刷新、搜索的旧结果覆盖问题；改进模型请求失败提示。
- 本地 267 项测试、Lint 与构建通过。模型审阅与后台修题的真实模型质量仍需结合实际资料判断。

### 安装或更新

从 GitHub Release 下载 `ericwang1358-dsh-daily-flashcard-0.9.0.tgz`，执行：

```powershell
dsh plugin --profile <你的配置名> add <下载的tgz绝对路径>
```

重启对应 DSH 配置并刷新页面。要求 Node.js >= 22.19，已有学习库继续使用。

## 0.8.0 — 2026-09-16

- 新增讲解追问：三个推荐问题、自定义输入、问题润色、连续问答及跨次保存。
- 追问接入陪学备题，生成来源可验证的「追问巩固」定制题。
- 新增 EN 双语附文，缓存英文题干、选项、答案与解析；答案揭示前不暴露答案侧译文。
- 推荐问题持久缓存；合并并发推荐与陪学追问，最多进行一次格式纠错重试。
- 翻译缓存校验题目版本，拒绝保存过期请求结果。
- 增加模型首字、生成耗时以及 snapshot 读取、构建耗时日志。
- 改进闪卡翻面、高度过渡、切题定位和资料日期筛选。
- 本地 178 项测试通过；lint 无错误、保留 7 条已有警告；构建成功。浏览器用模拟模型验证追问与移动端排版，未验证真实模型首次请求的提速比例。

### 安装或更新

从 GitHub Release 下载 `ericwang1358-dsh-daily-flashcard-0.8.0.tgz`，执行：

```powershell
dsh plugin --profile <你的配置名> add <下载的tgz绝对路径>
```

重启对应 DSH 配置并刷新页面。要求 Node.js >= 22.19，已有学习库继续使用。

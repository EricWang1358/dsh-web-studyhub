/* The sentences of the copied prompts that the desktop edition says its own way (a host with no main chat: no DSH, no workspace, none of DSH's tools; the
   text is pasted into an outside AI). The left side is the sentence the builder writes, the right side what the desktop copies instead. index.js passes
   this table to say.js (sayingFor) while composeHandOff builds a message for `host: 'desktop'`, so neither say.js nor message.js pulls it into first-load
   chunks and no builder asks about the host for these. Both sides are catalogue keys.
   What the right side may promise: the page saves staged pictures under the folder the learner picked (packages/studyhub-desktop/domain/library-place.js
   workspaceFolderOf), while an outside AI reaches the library through study-cli, which takes full paths for imports and attaches a diagram by a relative
   path only from under its --root folder. tests/desktop-copied-prompts.test.mjs fails when a copied message has the chat's words again, as it does when a
   sentence on the left is edited and its row here is not. */

import { DESKTOP_TAIL_SENTENCES } from './message.js';

// Only for desktop requests that may write questions. Reading or explaining an existing card needs no import instructions.
export const DESKTOP_DECK_NOTES = Object.freeze([
  '写题：用 library.context {"area":"decks"} 查题组格式。请你把题组写成 JSON 文件（title、folder、course、cards），再把文件完整路径放进 deck.import 的参数文件，例如 {"path":"/完整路径/题组.json","draft":true}。',
  '核对：新题一律存草稿，每题的 citations 要有 sourceId 和逐字摘录的 quote（至少 12 个字符）。没有可核对原文就停下说明。只有我明确要求直接录入的现成题才去掉 draft。',
  '回报：核对 added、drafted、skipped、failed 和 results 里的警告与错误，报告实际题组或草稿编号，不把跳过或失败的题算作已保存。',
]);

export const DESKTOP_SENTENCES = Object.freeze({
  '在主会话里录题':
    '录题',
  '用工作区里的一个文件出第一组题':
    '用这台电脑上的一个文件出第一组题',
  '做法：有对应的 StudyHub 工具就直接用；格式不支持时，先试 StudyHub 自带的抽取（study_materials 的 document.import），还不行再用命令行转换；转换结果写到工作区的 studyhub-work/ 下，再导入。':
    '做法：有对应的 StudyHub 工具就直接用；格式不支持时，先试 StudyHub 自带的抽取（materials.document.import，path 写完整路径），还不行再用命令行转换；转换结果写到我在 StudyHub 设置里选的那个文件夹里的 studyhub-work/ 下，再用完整路径导入。',
  '做法：有对应的 StudyHub 工具就直接用，还不行再用命令行转换；转换结果写到工作区的 studyhub-work/ 下，再导入。':
    '做法：有对应的 StudyHub 工具就直接用，还不行再用命令行转换；转换结果写到我在 StudyHub 设置里选的那个文件夹里的 studyhub-work/ 下，再用完整路径导入。',
  '做法：有对应的 StudyHub 工具就直接用；要转换文件时，结果写到工作区的 studyhub-work/ 下再导入。':
    '做法：有对应的 StudyHub 工具就直接用；要转换文件时，结果写到我在 StudyHub 设置里选的那个文件夹里的 studyhub-work/ 下，再用完整路径导入。',
  '如果我急着导入 PDF，也可以先帮我把转换结果写到工作区的 studyhub-work/ 下再用 study_materials 的 document.import 导入。':
    '如果我急着导入 PDF，也可以先帮我把转换结果写到我在 StudyHub 设置里选的那个文件夹里的 studyhub-work/ 下再用 materials.document.import（path 写完整路径）导入。',
  '如果我急着处理已有录音，也可以先问我是否改用云端转写，再用 study_audio 的 audio.import 导入。':
    '如果我急着处理已有录音，也可以先问我是否改用云端转写，再用 audio.import（路径写完整路径）导入。',
  '讲义：我贴的是讲义 PDF 而不是现成题目时，用 study_materials 的 document.import 导入，再用 generate 出新题草稿，题组名照旧；不要当错题录入。':
    '讲义：如果我给的是讲义 PDF，用 materials.document.import（path 写完整路径）导入。请你根据原文出题，沿用题组名，只存草稿，不计错题。',
  '说明：一条能核对的资料都没有的阶段不要出题；由你起草的讲义经 study_materials 的 document.import（或 source.add）导入时要传 provenance 为 "ai-drafted-unverified"，如实标明「AI 撰写 · 未核对」。':
    '说明：一条能核对的资料都没有的阶段不要出题；由你起草的讲义经 materials.document.import（path 写完整路径；或用 source.add）导入时要传 provenance 为 "ai-drafted-unverified"，如实标明「AI 撰写 · 未核对」。',
  '导入：把讲义写成结构清晰的 Markdown 文件存到工作区 studyhub-work/ 下，再用 study_materials 的 document.import 导入这门课并传 provenance 为 "ai-drafted-unverified"（或用 source.add 传 provenance 为 "ai-drafted-unverified"），标题与正文都如实标明「AI 撰写 · 未核对」，不要冒充我的原件。':
    '导入：把讲义写成结构清晰的 Markdown 文件存到我在 StudyHub 设置里选的那个文件夹里的 studyhub-work/ 下，再用 materials.document.import（path 写完整路径）导入这门课并传 provenance 为 "ai-drafted-unverified"（或用 source.add 传 provenance 为 "ai-drafted-unverified"），标题与正文都如实标明「AI 撰写 · 未核对」，不要冒充我的原件。',
  '做法：按 skill 里的顺序一次问我一个问题，用 ask_user_question 给选项；先读一次 course.get 和定制预览，我每答一题就重读预览，用一句话说调用次数和 token 的变化，不说价格。':
    '做法：先读 course.get 和 course.custom.preview。按用途、范围、练习和节奏一次问我一个问题，列出编号选项。每次回答后把已有选择作为 custom 重新预览，用一句话说估算调用次数和 token 的变化，不说价格。',
  '做法：按 skill 里说的顺序一次问我一个问题，用 ask_user_question 给选项，最多五个；答过的不要再问。':
    '做法：逐一确认目标、基础、可用资料、每周时间和检验方式。一次问一个问题，列出编号选项，最多五问，跳过已回答的内容。',
  '页面图片：这一页的截图已存到工作区（路径见下方「页码截图路径」data 围栏），请直接查看该图片文件来读取图、表和公式，不要只靠提取的文字。':
    '页面图片：这一页的截图已存到我在 StudyHub 设置里选的那个文件夹（下方「页码截图路径」data 围栏里的路径相对这个文件夹，找不到就问我它的完整路径），请直接查看该图片文件来读取图、表和公式，不要只靠提取的文字。',
  '页面图片：这几页的截图已存到工作区（路径见下方「页码截图路径」data 围栏），请直接查看这些图片文件来读取图、表和公式，不要只靠提取的文字。':
    '页面图片：这几页的截图已存到我在 StudyHub 设置里选的那个文件夹（下方「页码截图路径」data 围栏里的路径相对这个文件夹，找不到就问我它的完整路径），请直接查看这些图片文件来读取图、表和公式，不要只靠提取的文字。',
  '识图：重点图片已存到工作区（路径见下方 data 围栏），若这条消息附了图可直接结合图片看；看不清或当前模型看不了图时，用已装好的 MinerU（mineru.import）或本机文字识别读取这些路径，不要猜测没读出的字。':
    '识图：重点图片已存到我在 StudyHub 设置里选的那个文件夹（下方 data 围栏里的路径相对这个文件夹，找不到就问我它的完整路径），若这条消息附了图可直接结合图片看；看不清或看不了图时，用已装好的 MinerU（mineru.import，路径写完整路径）或本机文字识别读取这些文件，不要猜测没读出的字。',
  '识图：重点图片已存到工作区（路径见下方 data 围栏）；能直接看工作区图片就直接逐字转写，看不了图片时用已装好的 MinerU（mineru.import）或本机已有的文字识别工具读取，要装新工具先问我，不要猜测没读出的字。':
    '识图：重点图片已存到我在 StudyHub 设置里选的那个文件夹（下方 data 围栏里的路径相对这个文件夹，找不到就问我它的完整路径）；能直接看这些图片就逐字转写，看不了图片时用已装好的 MinerU（mineru.import，路径写完整路径）或本机已有的文字识别工具读取，要装新工具先问我，不要猜测没读出的字。',
  '范围：只读我在消息或主会话里明确指定的文件（还没指定就先问我文件在哪）；绝不扫描整个仓库，绝不评判我没给出的文件，也不运行测试。':
    '范围：只读我在这条消息或之后的对话里明确指定的文件（还没指定就先问我文件在哪）；绝不扫描整个仓库，绝不评判我没给出的文件，也不运行测试。',
  '做完：调用 study_workspace 的 card.grade（传入定位里的 deckId、cardId、runId，files 填实际读取的文件列表，checks 填逐条结果数组 [{id,status,line?,feedback,evidence?}]，summary 写简短总评）把逐条验收结果写回 StudyHub，再在主会话里简明告诉我结果。':
    '做完：调用 study_workspace 的 card.grade（传入定位里的 deckId、cardId、runId，files 填实际读取的文件列表，checks 填逐条结果数组 [{id,status,line?,feedback,evidence?}]，summary 写简短总评）把逐条验收结果写回 StudyHub，再简明告诉我结果。',
  '画：让 archify 挑最合适的图类型；前置（prerequisite）画成带方向的箭头，对比（contrasts）、因果（causes）等画成带文字标注的关系；整张图写成一个自包含的 HTML 文件，存到当前工作目录的 diagrams/ 下，文件名用骨架名。':
    '画：让 archify 挑最合适的图类型；前置（prerequisite）画成带方向的箭头，对比（contrasts）、因果（causes）等画成带文字标注的关系；整张图写成一个自包含的 HTML 文件，存到学习库目录的 diagrams/ 下（学习库目录就是下面「外部调用」命令里 --root 后面的文件夹，挂图只收这个目录里的文件），文件名用骨架名。',
  '录入：用 study_workspace 的 ingest 直接录进学习库，不用再问我确认{0}。':
    '录入：把现成的题干、选项和答案按原文整理成题组，按我的要求直接用 deck.import 录入{0}。答案不明的题先分开存草稿，标明推断依据。',
  '题册：我给的是整本题册文件时，按 skill study-import 按章录入。':
    '题册：整本题册按章处理。只对本批直接录入且按上述规则算错的题，用 deck.get 读回并逐题核对新编号，再用 card.review.batch 写入 items（cardId、grade 为 1、evidence 写明依据）。跳过重复题和无法确认编号的题，报告未记入的错题。',
  '停止：我说「停止录题」时调用 ingest.stop。':
    '停止：我说「停止录题」时就停止处理，之后的消息不再自动录入。',
  '出题：导入后用 generate 出 10 道题，存成草稿给我检查。':
    '出题：导入后请你根据资料原文出 10 道题，存成草稿给我检查。',
  '生成：我确认之前不要生成任何东西；确认后按顺序对每一步调用 generate，带上这一步的 sourceIds、focus 和 count（标了跳过的步骤除非我要）。':
    '出题：先等我确认路径。确认后按顺序读取每一步 sourceIds 指向的原文，按 focus 和 count 自己出题，分批存为草稿。跳过已标为跳过的步骤，除非我另有要求。',
  '大小：每次调用 generate 至多 {0} 页、{1} 题；一步超过这个大小就拆成几次 generate：把页面按页码切成每段至多 {0} 页，题数分给各段，一次接一次地做。':
    '大小：每批至多 {0} 页、{1} 题。超过时按页码分段，分配题数，依次处理。',
  '任务：generate 只是开始一个后台任务并返回 jobId，这时题目还没有写好；用 job.status {jobId} 看它（马上返回；需要时才用 job.wait 等一小会儿，最多 60 秒）；上一步完成（job.status 显示已结束且 complete）之后再开始下一步，还在进行就告诉我现在到哪了（阶段、已存/要求的题数）。你无法在两条消息之间自己盯着任务，所以不要承诺“好了再告诉你”：说明我下次发消息时你会先用 job.status 查看，然后真的汇报。':
    '进度：每批先核对写入结果，再做下一批。报告当前步骤和已存题数。失败时先说清原因和停在哪一批，不要重复写入已保存的题。',
  '出题：存好重点后，结合这门课已有的学习资料调用 generate 出一组草稿题给我检查（课程已设 focusTopics 时会自动提高重点占比并加深到应用或分析难度）。':
    '出题：存好重点后，先用 source.search 找到本课程对应的资料原文。请你围绕重点出一组应用或分析题，存草稿给我检查。',
  '位置：课程 {0}（调用 course.* 时 name 用它）。':
    '位置：课程 {0}。course.get 用 name，course.custom.preview 用 course。',
  '资料：文档 key {0}，共 {1} 页；在 skill 里说的定制预览（skeleton）里按这个 key 找它。':
    '资料：文档 key {0}，共 {1} 页。在 course.custom.preview 的 skeleton.documents 里用这个 key 查找。',
  '资料：文档 key {0}；在 skill 里说的定制预览（skeleton）里按这个 key 找它。':
    '资料：文档 key {0}。在 course.custom.preview 的 skeleton.documents 里用这个 key 查找。',
  '保存：确认之前不生成任何东西，也不存任何东西；我确认之后才用 course.save 的 custom 存定制方案，再开始第一步。':
    '保存：先给我看方案，等我确认才用 course.save 的 custom 保存。说明回到 StudyHub 后怎样开始第一步。',
  '保存：确认之前不生成任何东西，也不存任何东西；我确认之后才用 course.save 的 method 存学法，并用 focus.set 切到这门课，再导入资料、出第一批题。':
    '保存：我确认学法后才用 course.save 的 method 保存，用 focus.set 切到这门课。导入资料并核对原文后，请你起草第一批题给我检查。',
  '范围：先调用 course.method.get 看这门课当前的阶段与资料，按这一阶段的目标用 study.session.start 开始带学。':
    '范围：用 course.method.get 读取这门课的阶段和资料。围绕当前目标，在这里逐步讲解，每次问我一个问题。',
  '检验：优先用这一阶段范围里已有的题（card.search 配合 study.branch.open 或 panel.open），缺题且经我同意时趁聊天在后台补题（study.question.prepare 或 supplement），绝不现造无出处题；讲解告一段落时排进检验，并明确提醒我「回 StudyHub 做检验题」。':
    '检验：用 card.search 从本阶段选已有题，告诉我题组和题目，提醒我回 StudyHub 检验。缺题时先征得我同意，再根据可核对的原文起草，等我检查。',
  '回流：若是案例评分标准题的薄弱评分点，经我同意可用 case.drills 生成对应原理练习题；讲解告一段落时用 panel.open 或 study.branch.open 排好检验题，并明确提醒我「回 StudyHub 做检验题」，绝不现造无出处题。':
    '回流：用 card.search 找到能检验薄弱点的题，告诉我回 StudyHub 到哪个题组练哪道题。若缺少针对案例评分点的练习，经我同意后请你根据原文写成草稿。',
  '处理：若是题目的问题，先说明依据，经我同意再用 card.update 改（保持考点不变，引文逐字摘自资料）；若是我没弄懂，把卡住的概念讲透，再用 panel.open 排一道检验题，并提醒我「回 StudyHub 重测」。':
    '处理：题目有问题时先说明依据，征得我同意后才用 card.update 修正，保留考点并逐字引文。若是我没弄懂，请讲清概念，用 card.search 选一道现有题，告诉我回 StudyHub 到哪个题组重测。',
  '我刚在外部语音/对话里学完了 {0}，下面贴上聊天记录，请主教练带 4 位助教帮我做学完回馈结算。':
    '我刚在外部语音或对话里学完了 {0}。请根据下面的聊天记录帮我复盘。',
  '我刚在外部语音/对话里学完了一批内容，下面贴上聊天记录，请主教练带 4 位助教帮我做学完回馈结算。':
    '我刚在外部语音或对话里学完了一批内容。请根据下面的聊天记录帮我复盘。',
  '分工：1) 把卡壳点的大白话解释提前写进题目 QA（card.followup.add）；2) 核查讲到但题库没涉及的缺口（supplement / capture）；3) 理顺前置题与学习顺序（card.link.batch）；4) 按原话证据同步掌握度（card.review.batch）并挑 5–12 道高质量课后验收题推到面板（panel.open）。':
    '复盘：用 card.search 核对题目，补上卡壳点的通俗解释（card.followup.add），理顺前置关系（card.link.batch），只按原话证据更新掌握度（card.review.batch）。列出 5–12 道现有题的题组和题名，供我回 StudyHub 自测。缺题时先问我，再根据资料起草补充题。',
  '编排：按 studyhub-lesson/1 规范组织逐句舞台（含离线 LaTeX 公式与 sandbox、matrix、schematic 或 lanes 互动组件），直接调用 companion.compile 挂载到课程，或在已配好模型时调用 generation.companion.build。':
    '编排：请你按 studyhub-lesson/1 规范编写逐句舞台，含离线 LaTeX 公式及 sandbox、matrix、schematic 或 lanes 互动组件。用 companion.compile 挂载到课程并核对结果。',
  '联动：需要查我已学的关联前置题时可用 card.search 或 source.search；若讲完后适合留一道防混闪卡，先征得我同意再用 companion.catchup.save（或 capture）保存，使闪卡关联回当前伴学页。':
    '联动：用 card.search 或 source.search 查相关前置题或原文。若适合留一道防混闪卡，请你先写好题目给我核对。我同意后用 companion.catchup.save（companionId、slide、prompt、answer、misconception、quote）保存，关联回当前伴学页。',
  '补题：题库里没有能练到这个概念或这层关系的题时，用 capture 加题（对比、辨析优先 kind: "quiz"，deckId 用骨架里相关题所在的题组），再用 skeleton.patch 的 node.cards 挂到对应节点；有前置关系的题用 card.link 关联。':
    '补题：缺少练习时，经我同意后根据资料起草，辨析优先用 quiz，用 into 指定相关题组的 deckId。等我检查并发布，再用 deck.get 核对新题编号，通过 skeleton.patch 的 node.cards 挂到节点，用 card.link 关联前置题。',
  '接着做：原因在设置里（密钥、模型、转换工具）的，让我去设置页；能接着做的先问我，再用 job.control 的 retry 接着做同一个任务，不要另外提交一个新任务。':
    '接着做：若要重试后台任务或调整密钥、模型、转换工具，请告诉我在 StudyHub 的任务或设置页怎么做。不要重新提交任务。',
  '我刚打开 StudyHub，还不太清楚自己现在有什么、能做什么。先看一眼我的学习库，用几句话告诉我现在的情况，再给我两三个可以马上开始的方向。':
    '我刚打开 StudyHub。请先用 library.context 看看我的学习库，用几句话说说现状，再给我两三个可以马上开始的方向。',
  ...DESKTOP_TAIL_SENTENCES,
});

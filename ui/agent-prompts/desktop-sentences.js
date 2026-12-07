/* The sentences of the copied prompts that the desktop edition says its own way (a host with no main chat: no DSH, no workspace, none of DSH's tools; the
   text is pasted into an outside AI). The left side is the sentence the builder writes, the right side what the desktop copies instead. index.js passes
   this table to say.js (sayingFor) while composeHandOff builds a message for `host: 'desktop'`, so neither say.js nor message.js pulls it into first-load
   chunks and no builder asks about the host for these. Both sides are catalogue keys.
   What the right side may promise: the page saves staged pictures under the folder the learner picked (packages/studyhub-desktop/domain/library-place.js
   workspaceFolderOf), while an outside AI reaches the library through study-cli, which takes full paths for imports and attaches a diagram by a relative
   path only from under its --root folder. tests/desktop-copied-prompts.test.mjs fails when a copied message has the chat's words again, as it does when a
   sentence on the left is edited and its row here is not. */

import { DESKTOP_TAIL_SENTENCES } from './message.js';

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
    '讲义：我贴的是讲义 PDF 而不是现成题目时，用 materials.document.import（path 写完整路径）导入，再用 generate 出新题草稿，题组名照旧；不要当错题录入。',
  '说明：一条能核对的资料都没有的阶段不要出题；由你起草的讲义经 study_materials 的 document.import（或 source.add）导入时要传 provenance 为 "ai-drafted-unverified"，如实标明「AI 撰写 · 未核对」。':
    '说明：一条能核对的资料都没有的阶段不要出题；由你起草的讲义经 materials.document.import（path 写完整路径；或用 source.add）导入时要传 provenance 为 "ai-drafted-unverified"，如实标明「AI 撰写 · 未核对」。',
  '导入：把讲义写成结构清晰的 Markdown 文件存到工作区 studyhub-work/ 下，再用 study_materials 的 document.import 导入这门课并传 provenance 为 "ai-drafted-unverified"（或用 source.add 传 provenance 为 "ai-drafted-unverified"），标题与正文都如实标明「AI 撰写 · 未核对」，不要冒充我的原件。':
    '导入：把讲义写成结构清晰的 Markdown 文件存到我在 StudyHub 设置里选的那个文件夹里的 studyhub-work/ 下，再用 materials.document.import（path 写完整路径）导入这门课并传 provenance 为 "ai-drafted-unverified"（或用 source.add 传 provenance 为 "ai-drafted-unverified"），标题与正文都如实标明「AI 撰写 · 未核对」，不要冒充我的原件。',
  '做法：按 skill 里的顺序一次问我一个问题，用 ask_user_question 给选项；先读一次 course.get 和定制预览，我每答一题就重读预览，用一句话说调用次数和 token 的变化，不说价格。':
    '做法：按 skill 里的顺序一次问我一个问题，把选项编号列出来让我选；先读一次 course.get 和定制预览，我每答一题就重读预览，用一句话说调用次数和 token 的变化，不说价格。',
  '做法：按 skill 里说的顺序一次问我一个问题，用 ask_user_question 给选项，最多五个；答过的不要再问。':
    '做法：按 skill 里说的顺序一次问我一个问题，把选项编号列出来让我选，最多五个；答过的不要再问。',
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
  ...DESKTOP_TAIL_SENTENCES,
});

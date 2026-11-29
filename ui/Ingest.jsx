import { ui, uiFormat } from "./i18n.js";
import React, { useState } from "react";
import CourseField from './CourseField.jsx';
import { Button, Combobox, SegmentedControl, Tooltip } from './components/index.js';
import { handOffTip } from './hand-off/use-hand-off.js';
import { useInjectCss } from './shared.js';
import handOffCss from './hand-off/hand-off.css';
import ModelSetupGate from './ModelSetupGate.jsx';
import { modelReadiness } from './generation-status.js';
import { INGEST_KINDS, INGEST_MISTAKES } from './agent-prompts/ingest.js';
import { deckChoices, deckEntries } from './deck-picker-entries.js';
import { isDeckMergeTarget } from './deck-destinations.js';
import { HandOff } from './hand-off/HandOff.jsx';
import { useStudy } from './study-context.jsx';

/** Setup for recording questions straight from the conversation. */
export default function Ingest({ data, start, onOpenSettings }) {
  const { busy } = useStudy();
  useInjectCss(handOffCss, 'study-hand-off');
  const decks = data.decks.filter(isDeckMergeTarget);
  const currentCourse = data.focus?.course ?? '';
  const [target, setTarget] = useState(() => decks.find(d => (d.course ?? d.folder ?? '') === currentCourse)?.id || 'new'),
    [title, setTitle] = useState(""),
    [folder, setFolder] = useState(""),
    [course, setCourse] = useState(currentCourse),
    [kind, setKind] = useState("auto"),
    [mistakes, setMistakes] = useState("auto");
  const selectedDeck = decks.find(deck => deck.id === target);
  const newDeck = !selectedDeck;
  // Decks under their course (the current course first, ui/deck-picker-entries.js); 新建题组 is a footer action of the picker, not a row in it.
  const deckOptions = deckEntries(deckChoices(decks, data));
  return (
    <form
      className="ingest-setup"
      onSubmit={(e) => {
        e.preventDefault();
        start({
          ...(newDeck ? { deckTitle: title.trim(), folder, course } : { deckId: target }),
          kind,
          mistakes,
        });
      }}
    >
      <p className="muted">{ui("刷题软件、Canvas 错题记录、截图都可以直接贴进主会话。开启后在主会话里贴的题会自动录入，不需要先整理成文档；贴的原文会作为这些题的资料保存。")}</p>
      <fieldset>
        <legend>{ui("01 / 放进哪个题组")}</legend>
        <label>{ui("题组")}<Combobox value={target} valueLabel={ui("新建题组")} onChange={setTarget} options={deckOptions} label={ui("题组")} searchPlaceholder={ui("搜索题组")}
            emptyText={(query) => uiFormat("没有叫「{0}」的题组", [query])}
            actions={[{ id: "new-deck", icon: "plus", enter: true, label: (query) => query ? uiFormat("新建题组「{0}」", [query]) : ui("新建题组"),
              onSelect: (query) => { setTarget("new"); if (query) setTitle(query); } }]} />
        </label>
        {!newDeck && selectedDeck && <p className="muted">{ui('课程归属')} · {(selectedDeck.course ?? selectedDeck.folder) || ui('未分类')}</p>}
        {newDeck && <CourseField value={course} onChange={setCourse} courses={data.focus?.courses || []} />}
        {newDeck && (
          <div className="two-col">
            <label>{ui("题组名称")}<input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={ui("例如：数据结构 · 错题")}
              />
            </label>
            <label>{ui("所在目录（可选）")}<input
                value={folder}
                onChange={(e) => setFolder(e.target.value)}
                placeholder={ui("例如：数据结构 / 第 3 章")}
              />
            </label>
          </div>
        )}
      </fieldset>
      <fieldset>
        <legend>{ui("02 / 题型")}</legend>
        <SegmentedControl label={ui("02 / 题型")} value={kind} onChange={setKind}
          options={INGEST_KINDS.map(({ id, label, hint }) => ({ value: id, label: ui(label), title: ui(hint) }))} />
        <small className="sh-seg-note">{ui(INGEST_KINDS.find((item) => item.id === kind).hint)}</small>
      </fieldset>
      <fieldset>
        <legend>{ui("03 / 错题怎么记")}</legend>
        <SegmentedControl label={ui("03 / 错题怎么记")} value={mistakes} onChange={setMistakes}
          options={INGEST_MISTAKES.map(({ id, label, hint }) => ({ value: id, label: ui(label), title: ui(hint) }))} />
        <small className="sh-seg-note">{uiFormat("{0}。错题会记为「薄弱」，学习路径优先出。", [ui(INGEST_MISTAKES.find((item) => item.id === mistakes).hint)])}</small>
      </fieldset>
      <ModelSetupGate variant="inline" feature="ingest" model={modelReadiness(data)} onOpenSettings={onOpenSettings} />
      {/* The one place whose main action IS the hand-off: its own primary button, the rule in the Tooltip (ui/hand-off/). */}
      <Tooltip layer content={handOffTip('先进入录题模式')} anchorClassName="sh-handoff__block">
        <Button type="submit" variant="primary" block busy={busy} disabled={!data.modelReady || (newDeck ? !title.trim() : !selectedDeck)}>{ui("开始录题并发给主会话")}</Button>
      </Tooltip>
      {/* A whole question book, or questions in a file (the hand-off plan N1): the chat splits it by chapter and enters it as drafts. Not held by the model
          setup above: deck.import needs no model. The form's choices go with it as facts. */}
      <HandOff id="import.file" shape="quiet" lead="整本题册或文件里的题：" className="ingest-file" what="让主会话把题册按章拆开，原样录成草稿，你检查后再发布；文件在输入框里用 @ 选"
        input={{ purpose: 'questions', facts: { course: newDeck ? course : (selectedDeck?.course ?? selectedDeck?.folder ?? ''), deckTitle: newDeck ? title.trim() : selectedDeck?.title, folder: newDeck ? folder : undefined,
          kind: kind === 'auto' ? undefined : kind, mistakes: mistakes === 'auto' ? undefined : mistakes } }} />
    </form>
  );
}

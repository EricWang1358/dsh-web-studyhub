import { ui, uiFormat } from '../i18n.js';
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import Markdown from '../Markdown.jsx';
import { Button, Dialog, Icon, IconButton, InlineMessage, SegmentedControl } from '../components/index.js';
import { CHECKLIST_MAX_ITEMS, CHECKLIST_MAX_TEXT, checklistProgress, dueState, isMeaningfulTitle, isMemoCard, labelHue } from '../../lib/contracts/board.js';
import DeleteCardDialog from './DeleteCardDialog.jsx';
import { dueText, stamp, studyRefLabel } from './meta.js';
import { boardStudySuggestions } from './study-suggestions.js';

const newItemId = () => `i${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const sameList = (a, b) => JSON.stringify(a || []) === JSON.stringify(b || []);

const splitLabels = (raw) => String(raw || '').split(/[,，]/).map((label) => label.trim()).filter(Boolean);

export function isCardEditorDirty({ draft, card, itemInput = '', labelInput = '' }) {
  const pendingItem = Boolean(String(itemInput || '').trim()) && (draft.checklist?.length || 0) < CHECKLIST_MAX_ITEMS;
  const pendingLabels = splitLabels(labelInput).some((label) => !(draft.labels || []).includes(label));
  return pendingItem || pendingLabels
    || draft.title !== card.title || draft.note !== (card.note || '') || draft.due !== (card.due || '')
    || draft.plannedDate !== (card.plannedDate || '') || !sameList(draft.labels, card.labels) || !sameList(draft.checklist, card.checklist);
}

export function finalizeCardFields({ draft, card, itemInput = '', labelInput = '' }) {
  const extraLabels = splitLabels(labelInput);
  const labels = extraLabels.length ? [...new Set([...draft.labels, ...extraLabels])].slice(0, 20) : draft.labels;
  const fields = { title: draft.title.trim(), note: draft.note, due: draft.due, labels };
  if (draft.plannedDate || card.plannedDate) fields.plannedDate = draft.plannedDate;
  const checklist = draft.checklist.filter((item) => item.text.trim()).map((item) => ({ ...item, text: item.text.trim() }));
  const pendingItem = String(itemInput || '').trim();
  if (pendingItem && checklist.length < CHECKLIST_MAX_ITEMS) {
    checklist.push({ id: newItemId(), text: pendingItem.slice(0, CHECKLIST_MAX_TEXT), done: false });
  }
  if (checklist.length || card.checklist) fields.checklist = checklist;
  return fields;
}

const fromCard = (card) => ({ title: card.title, note: card.note || '', due: card.due || '', plannedDate: card.plannedDate || '', labels: [...(card.labels || [])],
  checklist: (card.checklist || []).map((item) => ({ ...item })) });

/**
 * Card detail: title, Markdown note (write / preview), due date, labels with
 * suggestions, checklist, the study link and origin, times, and the archive /
 * delete actions. `baseRevision` is the board revision the editor was opened
 * at; a newer board turns saving off until the learner loads the latest card.
 */
export default function CardEditor({ card, board, baseRevision, library, today, labelSuggestions = [], saving = false, error = '', conflict = false,
  onSave, onArchive, onDelete, onClose, onReloadRevision, onOrigin, onStudyRef, practiceAction }) {
  const formId = useId();
  const [draft, setDraft] = useState(() => fromCard(card));
  const [base, setBase] = useState(baseRevision ?? board.revision);
  const [tab, setTab] = useState('write');
  const [labelInput, setLabelInput] = useState('');
  const [itemInput, setItemInput] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [touched, setTouched] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [choice, setChoice] = useState(null);
  const [practiceAttempted, setPracticeAttempted] = useState(false);
  const titleField = useRef(null);
  const dueInputRef = useRef(null);
  const plannedDateInputRef = useRef(null);
  const labelInputRef = useRef(null);
  const labelRemoveRefs = useRef(new Map());
  const addItemInputRef = useRef(null);
  const itemRemoveRefs = useRef(new Map());
  const refFor = (mapRef, key) => {
    let entry = mapRef.current.get(key);
    if (!entry) {
      entry = { current: null };
      mapRef.current.set(key, entry);
    }
    return entry;
  };
  const pendingFocusRef = useRef(null);

  useEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending) return;
    pendingFocusRef.current = null;
    if (pending.type === 'due') dueInputRef.current?.focus?.();
    else if (pending.type === 'plannedDate') plannedDateInputRef.current?.focus?.();
    else if (pending.type === 'label-remove') {
      const target = draft.labels.includes(pending.key) ? labelRemoveRefs.current.get(pending.key)?.current : null;
      (target || labelInputRef.current)?.focus?.();
    } else if (pending.type === 'label-input') labelInputRef.current?.focus?.();
    else if (pending.type === 'item-remove') {
      const target = draft.checklist.some((item) => item.id === pending.key) ? itemRemoveRefs.current.get(pending.key)?.current : null;
      (target || addItemInputRef.current)?.focus?.();
    } else if (pending.type === 'item-input') addItemInputRef.current?.focus?.();
  });
  const stale = board.revision !== base;
  const latest = board.cards[card.id];
  const set = (patch) => setDraft((current) => ({ ...current, ...patch }));
  const problem = !isMeaningfulTitle(draft.title) ? ui('请写一个具体的待办，例如「复习第 3 章」。') : '';
  const progress = checklistProgress(draft);
  const state = dueState(draft.due, today, false);
  const link = card.studyRef ? studyRefLabel(card.studyRef, library) : null;
  const readOnly = !!board.readOnly;
  const canBind = Boolean(library?.root && !card.studyRef && !isMemoCard(card) && !readOnly);
  const candidates = useMemo(() => canBind && (pickerOpen || choice)
    ? boardStudySuggestions(library, draft.title, search) : [], [canBind, pickerOpen, choice, library, draft.title, search]);
  const selected = candidates.find(({ ref }) => ref.root === choice?.root && ref.kind === choice.kind && ref.id === choice.id);

  const addLabel = (raw) => {
    const wanted = String(raw).split(/[,，]/).map((label) => label.trim()).filter(Boolean);
    if (wanted.length) set({ labels: [...new Set([...draft.labels, ...wanted])].slice(0, 20) });
    setLabelInput('');
  };
  const addItem = () => {
    const text = itemInput.trim();
    if (!text || draft.checklist.length >= CHECKLIST_MAX_ITEMS) return;
    set({ checklist: [...draft.checklist, { id: newItemId(), text: text.slice(0, CHECKLIST_MAX_TEXT), done: false }] });
    setItemInput('');
  };
  const submit = async (event) => {
    event.preventDefault();
    setTouched(true);
    if (problem || stale || readOnly || saving || (choice && !selected)) return;
    const fields = finalizeCardFields({ draft, card, itemInput, labelInput });
    if (selected) fields.studyRef = selected.ref;
    if (await onSave(fields)) onClose();
  };
  const dirty = Boolean(selected) || isCardEditorDirty({ draft, card, itemInput, labelInput });

  const footer = (
    <>
      <div className="board-editor__danger">
        <Button variant="quiet" size="sm" disabled={readOnly} lock={saving} onClick={() => onArchive(card)}>{ui('归档')}</Button>
        <Button variant="quiet" size="sm" disabled={readOnly} lock={saving} onClick={() => setConfirming(true)}>{ui('删除')}</Button>
      </div>
      <div className="board-editor__main">
        <Button variant="quiet" onClick={onClose} lock={saving}>{ui('取消')}</Button>
        <Button type="submit" form={formId} variant="primary" busy={saving} disabled={stale || readOnly || !dirty || (choice && !selected)}>{ui('保存')}</Button>
      </div>
    </>
  );

  return (
    <Dialog title={ui('编辑待办')} size="md" busy={saving} onClose={onClose} footer={footer} initialFocus={titleField} className="board-editor" footerClassName="board-editor__footer">
      <form id={formId} className="board-editor__form" onSubmit={submit}>
        {error && <InlineMessage tone={conflict ? 'warning' : 'error'}>{error}</InlineMessage>}
        {practiceAttempted && practiceAction?.error && <InlineMessage tone="error">{practiceAction.error}</InlineMessage>}
        {choice && !selected && <InlineMessage tone="warning" action={{ label: ui('清除选择'), onClick: () => setChoice(null) }}>
          {ui('所选内容已不在当前候选中，请重新选择或清除选择。')}
        </InlineMessage>}
        {stale && <InlineMessage tone="warning" boxed action={latest ? { label: ui('载入最新卡片（替换当前输入）'), onClick: () => { setDraft(fromCard(latest)); setChoice(null); setBase(board.revision); onReloadRevision?.(board.revision); } } : undefined}>
          {ui('看板已在其他位置更新。你的输入仍保留；请先查看最新卡片再编辑。')}{!latest && <> {ui('这张卡片已被移除或归档。')}</>}
        </InlineMessage>}
        <fieldset className="board-editor__fields" disabled={saving || readOnly}>
          <label className="board-field"><span>{ui('标题')}</span>
            <input className="board-input" ref={titleField} required maxLength={500} value={draft.title} aria-invalid={touched && problem ? 'true' : undefined} onChange={(event) => set({ title: event.target.value })} /></label>
          {touched && problem && <p role="alert" className="board-hint">{problem}</p>}
          {canBind && <details onToggle={(event) => setPickerOpen(event.currentTarget.open)}>
            <summary>{ui('关联当前学习库内容')}</summary>
            {pickerOpen && <div className="board-field">
              <label>{ui('按标题查找题组或资料')}
                <input className="board-input" value={search} maxLength={500}
                  onChange={event => { setSearch(event.target.value); setChoice(null); }} />
              </label>
              {candidates.length ? <label>{ui('关联内容')}
                <select className="board-input" value={selected ? candidates.indexOf(selected) : ''}
                  onChange={event => setChoice(event.target.value === '' ? null : candidates[Number(event.target.value)].ref)}>
                  <option value="">{ui('选择后保存')}</option>
                  {candidates.map(({ ref, title, course }, i) => <option key={`${ref.kind}:${ref.id}`} value={i}>
                    {[ref.kind === 'deck' ? ui('题组') : ui('资料'), title, course,
                      candidates.some((entry, at) => at !== i && entry.title === title && entry.course === course && entry.ref.kind === ref.kind) ? ref.id : ''].filter(Boolean).join(' · ')}
                  </option>)}
                </select>
              </label> : <span className="board-editor__subhint">{search
                ? ui('当前学习库没有匹配的题组或资料。') : ui('标题没有匹配的内容，可输入题组或资料名称查找。')}</span>}
            </div>}
          </details>}

          <div className="board-field">
            <div className="board-field__bar">
              <span>{ui('备注 · 支持 Markdown')}</span>
              <SegmentedControl size="sm" label={ui('备注模式')} value={tab} onChange={setTab} disabled={saving || readOnly} options={[{ value: 'write', label: ui('编辑') }, { value: 'preview', label: ui('预览') }]} />
            </div>
            {tab === 'write'
              ? <textarea className="board-input" rows={5} maxLength={50000} value={draft.note} aria-label={ui('备注 · 支持 Markdown')} onChange={(event) => set({ note: event.target.value })} />
              : <div className="board-editor__preview">{draft.note.trim() ? <Markdown text={draft.note} /> : <p className="muted">{ui('还没有备注。')}</p>}</div>}
          </div>

          <div className="board-field">
            <span>{ui('截止日期')}</span>
            <div className="board-editor__due">
              <input ref={dueInputRef} className="board-input" type="date" aria-label={ui('截止日期')} value={draft.due} onChange={(event) => set({ due: event.target.value })} />
              {draft.due && <IconButton icon="close" size="sm" label={ui('清除截止日期')} onClick={() => { pendingFocusRef.current = { type: 'due' }; set({ due: '' }); }} />}
              {state && <span className={`board-due is-${state.kind}`}><Icon className="sh-icon--inline" name="calendar" />{dueText(state)}</span>}
            </div>
          </div>

          <div className="board-field">
            <span>{ui('排在哪天')}</span>
            <div className="board-editor__due">
              <input ref={plannedDateInputRef} className="board-input" type="date" aria-label={ui('排在哪天')} value={draft.plannedDate} onChange={(event) => set({ plannedDate: event.target.value })} />
              {today && draft.plannedDate !== today && <Button variant="quiet" size="sm" onClick={() => set({ plannedDate: today })}>{ui('排到今天')}</Button>}
              {draft.plannedDate && <IconButton icon="close" size="sm" label={ui('取消排期')} onClick={() => { pendingFocusRef.current = { type: 'plannedDate' }; set({ plannedDate: '' }); }} />}
              <span className="board-editor__subhint">{ui('只排在哪天做，不改截止日期')}</span>
            </div>
          </div>

          <div className="board-field">
            <span>{ui('标签')}</span>
            <div className="board-editor__labels">
              {draft.labels.map((label, index) => <span key={label} className={`board-chip board-hue-${labelHue(label)}`}>{label}
                <Button ref={refFor(labelRemoveRefs, label)}
                  variant="surface" className="board-chip__remove" aria-label={uiFormat('移除标签 {0}', [label])}
                  onClick={() => {
                    const nextLabels = draft.labels.filter((entry) => entry !== label);
                    const nextTarget = nextLabels[index] ?? nextLabels[index - 1] ?? '';
                    pendingFocusRef.current = nextTarget ? { type: 'label-remove', key: nextTarget } : { type: 'label-input' };
                    set({ labels: nextLabels });
                  }}><Icon name="close" size={12} /></Button></span>)}
              <input ref={labelInputRef} className="board-input" value={labelInput} maxLength={60} placeholder={ui('添加标签')} aria-label={ui('添加标签')} onChange={(event) => setLabelInput(event.target.value)}
                onKeyDown={(event) => { if ((event.key === 'Enter' || event.key === ',') && !event.nativeEvent?.isComposing) { event.preventDefault(); addLabel(labelInput); } }}
                onBlur={() => addLabel(labelInput)} />
            </div>
            {labelSuggestions.filter((label) => !draft.labels.includes(label)).length > 0 && <div className="board-editor__suggest" role="group" aria-label={ui('常用标签')}>
              {labelSuggestions.filter((label) => !draft.labels.includes(label)).slice(0, 8).map((label) => <Button variant="surface" key={label} type="button" className={`board-chip is-choice board-hue-${labelHue(label)}`}
                onClick={() => addLabel(label)}>+ {label}</Button>)}
            </div>}
          </div>

          <div className="board-field">
            <div className="board-field__bar">
              <span>{ui('清单')}</span>
              {progress.total > 0 && <span className="board-progress"><Icon className="sh-icon--inline" name="checklist" />{progress.done}/{progress.total}</span>}
            </div>
            <ul className="board-checklist">
              {draft.checklist.map((item, index) => <li key={item.id} className={item.done ? 'is-done' : ''}>
                <Button variant="surface" role="checkbox" aria-checked={item.done} className="board-check" aria-label={uiFormat(item.done ? '标记为未完成：{0}' : '标记完成：{0}', [item.text])}
                  onClick={() => set({ checklist: draft.checklist.map((entry, at) => at === index ? { ...entry, done: !entry.done } : entry) })}><Icon name="check" size={14} strokeWidth={2.4} /></Button>
                <input className="board-input" value={item.text} maxLength={CHECKLIST_MAX_TEXT} aria-label={uiFormat('子项 {0}', [index + 1])}
                  onChange={(event) => set({ checklist: draft.checklist.map((entry, at) => at === index ? { ...entry, text: event.target.value } : entry) })} />
                <IconButton ref={refFor(itemRemoveRefs, item.id)}
                  icon="close" size="sm" label={uiFormat('删除子项：{0}', [item.text])}
                  onClick={() => {
                    const nextChecklist = draft.checklist.filter((_, at) => at !== index);
                    const nextItem = nextChecklist[index] || nextChecklist[index - 1] || null;
                    pendingFocusRef.current = nextItem ? { type: 'item-remove', key: nextItem.id } : { type: 'item-input' };
                    set({ checklist: nextChecklist });
                  }} />
              </li>)}
            </ul>
            <div className="board-editor__additem">
              <input ref={addItemInputRef} className="board-input" value={itemInput} maxLength={CHECKLIST_MAX_TEXT} placeholder={ui('添加子项')} aria-label={ui('添加子项')} disabled={draft.checklist.length >= CHECKLIST_MAX_ITEMS}
                onChange={(event) => setItemInput(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent?.isComposing) { event.preventDefault(); addItem(); } }} />
              <Button variant="secondary" size="sm" icon="plus" disabled={!itemInput.trim() || draft.checklist.length >= CHECKLIST_MAX_ITEMS} onClick={addItem}>{ui('添加子项')}</Button>
            </div>
          </div>
        </fieldset>

        <div className="board-editor__about">
          {(card.origin?.workspaceTitle || card.origin?.workspace) && (onOrigin && card.origin.workspace
            ? <Button variant="surface" className="board-meta__item" title={card.origin.workspace} onClick={() => onOrigin(card.origin.workspace)}><Icon className="sh-icon--inline" name="folder" /><span>{card.origin.workspaceTitle || card.origin.workspace}</span></Button>
            : <span className="board-meta__item"><Icon className="sh-icon--inline" name="folder" /><span>{card.origin.workspaceTitle || card.origin.workspace}</span></span>)}
          {link && (onStudyRef
            ? <Button variant="surface" className="board-meta__item" title={card.studyRef.root} onClick={() => onStudyRef(card.studyRef)}><Icon className="sh-icon--inline" name="link" /><span>{link.text}</span></Button>
            : <span className="board-meta__item"><Icon className="sh-icon--inline" name="link" /><span>{link.text}</span></span>)}
          {practiceAction && <><Button size="sm" variant="quiet" disabled={dirty || stale || readOnly} lock={saving} iconEnd={practiceAction.iconEnd}
            onClick={() => { setPracticeAttempted(true); practiceAction.onClick(); }}>{practiceAction.label}</Button>
            {practiceAction.summary && <span className="board-editor__subhint">{practiceAction.summary}</span>}
            {dirty && <span className="board-editor__subhint">{ui('请先保存修改再开始练习。')}</span>}</>}
          <span className="board-meta__item"><Icon className="sh-icon--inline" name="clock" /><span>{uiFormat('创建于 {0}', [stamp(card.createdAt)])} · {uiFormat('更新于 {0}', [stamp(card.updatedAt)])}</span></span>
        </div>
      </form>
      {confirming && <DeleteCardDialog card={card} onClose={() => setConfirming(false)}
        onConfirm={async () => { if (!(await onDelete(card))) throw new Error(board.cards[card.id] || board.archived?.some((entry) => entry.id === card.id) ? ui('没能删除这张卡片，原因见上方的提示。') : ui('这张卡片已经不在看板上了。')); }} />}
    </Dialog>
  );
}

import React, { useId, useState } from 'react';
import { ui, uiFormat } from '../i18n.js';
import { hasChatHost } from '../host-copy.js';
import { Button, Checkbox, Icon, IconButton, Select, Tooltip } from '../components/index.js';
import { useApp } from '../app/app-context.js';
import { useStudyBusy } from '../study-context.jsx';
import { failureText } from '../failure.js';
import { contractOf, isRunningTask } from './task-model.js';
import { controlItems, stepValue, appliedText, defaultsPatch, controlLabel, reasonText, endedNote, modelInForce } from './task-control.js';
import { useRouteEfforts } from '../use-model-efforts.js';

/* 即时控制: the knobs of a running job, in one block of the same shape for every job, drawn from its contract (actions.set). A change goes to job.control {action: 'set'}
   and applies from the job's next call (a call in flight is never interrupted); the reply says what is now in force and the row says so. The row is
   always there while a job runs, so one that cannot be adjusted says that in the same place (with the contract's own reason). A bar on top (the name and 存为默认, what the row cannot do, and under them a line of its own for what is in force, so a longer sentence there moves nothing) and the controls under it, which wrap as whole
   units (a label never leaves its select); a select is as wide as its longest word needs, whatever it shows.
   A job that has a model or a level of reasoning to change also says, in one line of its own, that they change the usage a lot (#944); the detail (what the estimate before the run does and does not
   take into account) is in a Tooltip. Whether the line is there follows the contract's settings, which are in the first poll, not the choices that load later, so nothing moves when they arrive. */

function Stepper({ item, disabled, onChange }) {
  const id = useId();
  return (
    <span className="tc-control" role="group" aria-labelledby={id} data-control={item.key}>
      <span className="tc-control__label" id={id}>{item.label}</span>
      <span className="tc-stepper">
        <IconButton icon="minus" size="sm" variant="secondary" className="tc-stepper__btn" label={uiFormat('减少{0}', [item.label])} disabled={disabled || item.value <= item.min} onClick={() => onChange(stepValue(item, -1))} />
        <strong className="tc-stepper__value" aria-live="off">{item.value}</strong>
        <IconButton icon="plus" size="sm" variant="secondary" className="tc-stepper__btn" label={uiFormat('增加{0}', [item.label])} disabled={disabled || item.value >= item.max} onClick={() => onChange(stepValue(item, 1))} />
      </span>
    </span>
  );
}

function Choose({ item, disabled, onChange }) {
  const id = useId();
  return (
    <span className="tc-control" data-control={item.key}>
      <label className="tc-control__label" htmlFor={id}>{item.label}</label>
      <Select id={id} className="tc-select" value={item.value} disabled={disabled} onChange={onChange} options={item.options} />
    </span>
  );
}

function Toggle({ item, disabled, onChange }) {
  return <span className="tc-control" data-control={item.key}><Checkbox label={item.label} checked={item.value} disabled={disabled} onChange={onChange} /></span>;
}

export default function ControlRow({ job }) {
  const { core, data, host } = useApp();
  const studyBusy = useStudyBusy();
  const appBusy = studyBusy || Boolean(core.busy);
  const contract = contractOf(job), set = contract.actions.set;
  const [note, setNote] = useState({ text: '', tone: 'idle' }), [working, setWorking] = useState(false), [saved, setSaved] = useState(false);
  // A run's stages offer the levels of the model in force (its own choice or the generation model), as the host reports them (lib/job-model.js).
  const staged = (set.settings || []).some((setting) => setting.key.startsWith('effort'));
  const efforts = useRouteEfforts(core.call, staged ? modelInForce(job, data?.model) : null);
  const canChat = hasChatHost(host);
  const items = controlItems(job, data?.model?.session, { groups: host?.modelGroups, generation: data?.model, efforts, canChat }), defaults = defaultsPatch(job);
  const saves = defaults ? Object.keys(defaults.action === 'settings' ? defaults.args.generation : defaults.args) : [];
  const ownModel = items.some((item) => item.key === 'model');
  const changesUsage = items.length > 0 && (set.settings || []).some((setting) => setting.key === 'model' || setting.key.startsWith('effort'));
  const send = async (patch) => {
    if (working) return;
    setWorking(true);
    try {
      const reply = await core.call('job.control', { jobId: contract.jobId, action: 'set', patch });
      setNote({ text: appliedText(reply?.applied, items, canChat), tone: 'success' });
      setSaved(false);
    } catch (error) { setNote({ text: failureText(error), tone: 'error' }); } finally { setWorking(false); }
  };
  const save = async () => {
    try {
      const reply = await core.act(defaults.action, defaults.args, undefined, { rethrow: true });
      if (reply === undefined) {
        setNote({ text: ui('上一个操作还没结束，等它完成后再点一次。'), tone: 'idle' });
        return;
      }
      setSaved(true);
      setNote({ text: ui('已存为默认'), tone: 'success' });
    } catch (error) { setNote({ text: failureText(error), tone: 'error' }); }
  };
  // An ended task with nothing to set keeps the row only while it says how to go on (接着做); one that could only say the task has ended is not drawn (#1691).
  if (!isRunningTask(job) && !items.length && !(['failed', 'cancelled', 'interrupted'].includes(contract.status) && contract.actions.retry.available)) return null;
  return (
    <div className="tc-controls" role="group" aria-label={ui('即时控制')} data-empty={items.length ? undefined : 'true'}>
      <div className="tc-controls__bar">
        <span className="tc-controls__title">{ui('即时控制')}</span>
        {changesUsage && <Tooltip layer content={ui('出题前的估算只在任务开始时按典型用量算一次，不随推理档位变化；有了足够多跑完的任务记录后，才会按实测修正。推理档位调高，或换成想得更多的模型，会多写 token（算作输出），实际用量可能超出估算，包括它的上限。在这里做的改动从下一次调用生效，不会重新估算。')} anchorClassName="tc-controls__usage-anchor">
          <span className="tc-controls__usage" tabIndex={0}>{ui('模型和推理档位会明显改变用量。')}</span>
        </Tooltip>}
        {items.length === 0 && <span className="tc-controls__idle">{set.available ? ui('这个任务现在没有可以调整的设置。') : set.reason?.code === 'capability-unsupported' && isRunningTask(job) ? ui('这类任务没有可以调整的设置。')
          : contract.status === 'interrupted' && contract.actions.retry.available ? endedNote(job, true)
            : ['failed', 'cancelled'].includes(contract.status) && contract.actions.retry.available ? endedNote(job) : reasonText(set)}</span>}
        {items.length > 0 && defaults && <Button size="sm" variant="quiet" className="tc-controls__save" disabled={saved} lock={appBusy} onClick={save}
          title={uiFormat('把这里的{0}存为以后新任务的默认', [items.filter((item) => saves.includes(item.key)).slice(0, 2).map((item) => controlLabel(item.key)).join('、')])}>{ui('存为默认')}</Button>}
        {isRunningTask(job) && ['capability-unsupported', 'no-safe-checkpoint', 'single-round', 'manual-run'].includes(contract.actions.pause.reason?.code) && <span className="tc-controls__note">{reasonText(contract.actions.pause, 'pause')}</span>}
        {staged && Array.isArray(efforts) && efforts.length === 0 && <span className="tc-controls__note">{ui('当前模型不支持推理程度设置，已使用模型默认。')}</span>}
        <span className="tc-controls__applied" role="status" data-tone={note.tone}>{note.tone === 'success' && note.text && <Icon name="check" className="sh-icon--inline sh-icon--lead" />}{note.text || (ownModel ? ui('改动从下一次调用生效，模型仅本任务生效') : items.length ? ui('改动从下一次调用生效') : '')}</span>
      </div>
      {items.length > 0 && <div className="tc-controls__items">
        {items.map((item) => {
          const change = (value) => send({ [item.key]: value });
          if (item.type === 'int') return <Stepper key={item.key} item={item} disabled={working} onChange={change} />;
          if (item.type === 'enum') return <Choose key={item.key} item={item} disabled={working} onChange={change} />;
          return <Toggle key={item.key} item={item} disabled={working} onChange={change} />;
        })}
      </div>}
    </div>
  );
}

import React, { useRef, useState } from 'react';
import { Button, Checkbox, InlineMessage, Select } from '../components/index.js';
import { ui, uiFormat, errorMessage } from '../i18n.js';
import { formatDateTime } from '../format.js';
import { downloadText } from '../book/download.js';
import { useStudy } from '../study-context.jsx';

function PairLegacy({ file, locked, review, cancel }) {
  const matches = file.rows.filter(r => r.match);
  const counts = new Map();
  for (const r of matches) counts.set(r.match, (counts.get(r.match) || 0) + 1);
  const [picked, setPicked] = useState(() => {
    if (file.bindings) return new Map(file.bindings.map(b => [b.syncId, b.cardId]));
    return new Map(matches.filter(r => counts.get(r.match) === 1 && file.options[r.match].length === 1)
      .map(r => [r.syncId, file.options[r.match][0].id]));
  });
  const used = new Set(picked.values());
  function choose(key, id) {
    const next = new Map(picked);
    if (id) next.set(key, id);
    else next.delete(key);
    setPicked(next);
  }
  return <div className="restore-preview">
    <strong>{uiFormat('首次配对 · {0} 张卡片有候选', [matches.length])}</strong>
    <p>{ui('唯一匹配已勾选。多个候选需手选，不确定可跳过。下一步先看排期变化，确认导入后才保存配对。')}</p>
    <div className="progress-pairs">
      {matches.map(r => {
        const options = file.options[r.match];
        const title = [r.course, r.deck].filter(Boolean).join(' / ');
        const label = title + ' · ' + options[0].prompt;
        const selected = picked.get(r.syncId);
        const path = c => [c.course, c.title].filter(Boolean).join(' / ');
        return options.length === 1 && counts.get(r.match) === 1
          ? <Checkbox key={r.syncId} label={label} hint={uiFormat('本机题组：{0}', [path(options[0])])}
            checked={!!selected} disabled={locked} onChange={on => choose(r.syncId, on && options[0].id)} />
          : <div key={r.syncId}>
            <p>{label} · {r.syncId.slice(-8)}</p>
            <Select aria-label={label} value={selected || ''} disabled={locked} onChange={id => choose(r.syncId, id)}
              options={[{ value: '', label: ui('跳过配对') }, ...options.filter(c => c.id === selected || !used.has(c.id))
                .map(c => ({ value: c.id, label: path(c) + ' · ' + c.id.slice(-8) }))]} />
          </div>;
      })}
    </div>
    <div className="settings-actions">
      <Button lock={locked} onClick={cancel}>{ui('取消')}</Button>
      <Button lock={locked} onClick={() => review([])}>{ui('全部跳过')}</Button>
      <Button variant="primary" lock={locked || !picked.size} onClick={() => review([...picked].map(([syncId, cardId]) => ({ syncId, cardId })))}>
        {uiFormat('预览 {0} 项配对', [picked.size])}</Button>
    </div>
  </div>;
}

function Preview({ file, locked, apply, cancel, back }) {
  const [policy, setPolicy] = useState('skip');
  const labels = { remote: ui('可更新'), conflict: ui('两端有冲突'), local: ui('本机较新'),
    same: ui('进度相同'), missing: ui('本机未找到'), invalid: ui('重复或损坏') };
  const groups = new Map();
  let updated = 0, attempts = 0, conflicts = 0;
  for (const row of file.rows) {
    const title = [row.course, row.deck].filter(Boolean).join(' / ');
    if (!groups.has(title)) groups.set(title, []);
    groups.get(title).push(row);
    if (row.status === 'conflict') {
      conflicts++;
      if (policy === 'skip' || (policy === 'newer' && !(Date.parse(row.remoteAt) > Date.parse(row.localAt)))) continue;
      if (policy !== 'local') updated++;
    }
    if (row.status === 'remote') updated++;
    attempts += row.attempts;
  }
  return <div className="restore-preview">
    <strong>{file.name}</strong>
    {file.bindings && <div>
      <p>{uiFormat('将保存 {0} 项配对。跳过排期冲突仍会保存配对。', [file.bindings.length])}</p>
      <Button lock={locked} onClick={back}>{ui('修改配对')}</Button>
    </div>}
    <p>{uiFormat('导出时间 {0} · 共 {1} 张卡片', [formatDateTime(file.data.exportedAt), file.rows.length])}</p>
    {[...groups].map(([title, rows]) => <details key={title}>
      <summary>{title} · {Object.entries(labels).map(([key, label]) => {
        const count = rows.filter(r => r.status === key).length;
        return count ? label + ' ' + count : null;
      }).filter(Boolean).join(' · ')}</summary>
      {rows.map((r, i) => <p key={i}>{labels[r.status]} · {r.prompt || r.syncId || '—'}
        {r.status === 'conflict' && <small> {uiFormat('本机 {0} / 文件 {1}', [formatDateTime(r.localAt) || '—', formatDateTime(r.remoteAt) || '—'])}</small>}</p>)}
    </details>)}
    {conflicts > 0 && <Select aria-label={ui('冲突处理')} value={policy} onChange={setPolicy} disabled={locked}
      options={[{ value: 'skip', label: ui('跳过冲突卡片') }, { value: 'local', label: ui('保留本机排期，补充作答摘要') },
        { value: 'newer', label: ui('仅采用复习时间更晚的文件记录') }, { value: 'remote', label: ui('用文件排期覆盖冲突项') }]} />}
    <div className="settings-actions">
      <Button lock={locked} onClick={cancel}>{ui('取消')}</Button>
      <Button variant="primary" lock={locked || !(updated || attempts || file.bindings?.length || (conflicts && policy === 'local'))} onClick={() => apply(policy)}>
        {policy === 'local' && conflicts && !updated && !attempts ? ui('确认保留本机排期') : file.bindings?.length && !updated && !attempts ? ui('仅保存配对') : uiFormat('更新 {0} 张卡片，补充 {1} 条作答', [updated, attempts])}</Button>
    </div>
  </div>;
}

export function ProgressSync() {
  const { call, act, busy } = useStudy();
  const input = useRef(null);
  const [includeAttempts, include] = useState(false);
  const [file, setFile] = useState(null);
  const [receipt, setReceipt] = useState(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const locked = busy || pending;
  async function run(task) {
    setPending(true);
    setError('');
    try { await task(); }
    catch (e) { setError(errorMessage(e)); }
    finally { setPending(false); }
  }
  function save() {
    return run(async () => {
      const data = await call('sync.export', { includeAttempts });
      const text = JSON.stringify(data);
      if (new Blob([text]).size > 32 * 1024 * 1024) throw Error(ui('同步文件超过 32 MB'));
      downloadText('studyhub-progress-' + data.exportedAt.replace(/[:.]/g, '-') + '.json', text, 'application/json');
    });
  }
  function read(chosen) {
    if (!chosen) return;
    input.current.value = '';
    return run(async () => {
      if (chosen.size > 32 * 1024 * 1024) throw Error(ui('同步文件超过 32 MB'));
      let data;
      try { data = JSON.parse(await chosen.text()); }
      catch (e) {
        if (e instanceof SyntaxError) throw Error(ui('无法读取进度文件，请选择导出的 JSON 文件。'));
        throw e;
      }
      const preview = await call('sync.preview', { data });
      setFile({ ...preview, data, name: chosen.name, pairing: preview.rows.some(r => r.match) });
    });
  }
  function cancel() { setFile(null); setError(''); }
  function review(bindings) {
    return run(async () => {
      const preview = await call('sync.preview', { data: file.data, bindings });
      setFile({ ...file, ...preview, bindings, pairing: false });
    });
  }
  function apply(policy) {
    return run(() => act('sync.apply', { data: file.data, bindings: file.bindings, previewId: file.previewId, policy }, result => {
      setFile(null);
      setReceipt(result);
    }, { rethrow: true }));
  }
  return <section className="backup-block progress-sync">
    <h3 className="settings-subtitle">{ui('跨设备同步')}</h3>
    <p>{ui('在另一台设备导入同一份题组后，用文件同步复习排期。只包含未归档的普通题组，不含题目正文和资料。')}</p>
    <input hidden type="file" accept=".json,application/json" ref={input} onChange={e => read(e.target.files?.[0])} />
    {file?.pairing ? <PairLegacy file={file} locked={locked} review={review} cancel={cancel} />
      : file ? <Preview file={file} locked={locked} apply={apply} cancel={cancel} back={() => setFile({ ...file, pairing: true })} /> : <>
      <Checkbox label={ui('附带作答摘要（时间、评分和对错，不含答案）')} checked={includeAttempts} onChange={include} disabled={locked} />
      <div className="settings-actions">
        <Button icon="download" lock={locked} onClick={save}>{ui('导出学习进度')}</Button>
        <Button icon="upload" lock={locked} onClick={() => input.current.click()}>{ui('选择进度文件预览…')}</Button>
      </div>
      {receipt && <div role="status">{uiFormat('已更新 {0} 张卡片，补充 {1} 条作答', [receipt.updated, receipt.added])}
        {receipt.resolved > 0 && <p>{uiFormat('已解决 {0} 项冲突', [receipt.resolved])}</p>}
        {receipt.paired > 0 && <p>{uiFormat('已保存 {0} 项配对', [receipt.paired])}</p>}
        {receipt.undoId && <Button lock={locked} onClick={() => run(() => act('sync.undo', { undoId: receipt.undoId },
          () => setReceipt(null), { rethrow: true }))}>{ui('撤销本次导入')}</Button>}</div>}
    </>}
    {error && <InlineMessage tone="warning">{error}</InlineMessage>}
  </section>;
}

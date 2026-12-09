import React, { useEffect, useRef, useState } from 'react';
import { ui } from './i18n.js';
import Markdown from './Markdown.jsx';
import { Button, Checkbox, Field, Hint, InlineMessage, Select, SettingsSection, TextInput } from './components/index.js';
import { useSciencePreferences } from './SciencePreferences.jsx';
import { SCIENCE_DEFAULTS, FORMULA_SCALES, IMAGE_HEIGHTS } from './science-settings.js';

function ChemistryTool() {
  const [input, setInput] = useState('H2 + O2 -> H2O');
  const [result, setResult] = useState(null), [working, setWorking] = useState(false);
  const request = useRef(0);
  useEffect(() => () => { request.current++; }, []);
  async function run(event) {
    event.preventDefault();
    const token = ++request.current; setWorking(true); setResult(null);
    try {
      const { balanceEquation } = await import('./settings/chemistry-balance.js');
      const next = balanceEquation(input);
      if (request.current === token) setResult(next);
    } catch { if (request.current === token) setResult({ status: 'not_checked' }); }
    finally { if (request.current === token) setWorking(false); }
  }
  return <section className="science-tool" aria-label={ui('化学自动配平')}>
    <h3>{ui('化学自动配平')}</h3>
    <Hint>{ui('支持中性分子、括号下标和物态；只验证元素守恒，不判断反应能否发生。离子、氧化还原半反应和多解反应暂不自动配平。')}</Hint>
    <form onSubmit={run}><Field label={ui('反应方程式')} width="full"><TextInput value={input} maxLength={512}
      onChange={event => { request.current++; setInput(event.target.value); setResult(null); setWorking(false); }} /></Field>
      <Button type="submit" variant="secondary" className="science-tool__run" busy={working} disabled={!input.trim()}>{ui('配平方程式')}</Button></form>
    {result && <div className="science-result" aria-live="polite">
      <InlineMessage tone={result.status === 'balanced' ? 'success' : 'warning'}>
        {ui(result.status === 'balanced' ? '已配平：两侧元素数量一致。' : result.status === 'not_balanced' ? '这些物质无法得到全部为正的配平系数。' : '暂不能可靠配平；请检查写法或缩小表达式。')}
      </InlineMessage>
      {result.equation && <Markdown text={'$$\\ce{' + result.equation + '}$$'} />}
    </div>}
  </section>;
}
function SymbolicTool() {
  const [left, setLeft] = useState('(x + 1)^2'), [right, setRight] = useState('x^2 + 2*x + 1');
  const [result, setResult] = useState(null), [working, setWorking] = useState(false);
  const request = useRef(0);
  useEffect(() => () => { request.current++; }, []);
  function edit(setter, value) { request.current++; setter(value); setResult(null); setWorking(false); }
  async function run(event) {
    event.preventDefault();
    const token = ++request.current; setWorking(true); setResult(null);
    try {
      const { proveIdentity } = await import('./settings/symbolic-proof.js');
      const next = proveIdentity(left, right);
      if (request.current === token) setResult(next);
    } catch { if (request.current === token) setResult({ status: 'not_checked' }); }
    finally { if (request.current === token) setWorking(false); }
  }
  return <section className="science-tool" aria-label={ui('代数恒等式证明')}>
    <h3>{ui('代数恒等式证明')}</h3>
    <Hint>{ui('用精确分数展开并比较多项式。支持加减乘、常数除法及有限整数幂；函数、变量分母和一般定理暂不支持。多字母名称视为一个变量，乘法可写 *。')}</Hint>
    <form onSubmit={run}><div className="sh-field-pair">
      <Field label={ui('等式左侧')} width="full"><TextInput value={left} maxLength={512} onChange={event => edit(setLeft, event.target.value)} /></Field>
      <Field label={ui('等式右侧')} width="full"><TextInput value={right} maxLength={512} onChange={event => edit(setRight, event.target.value)} /></Field>
    </div><Button type="submit" variant="secondary" className="science-tool__run" busy={working} disabled={!left.trim() || !right.trim()}>{ui('验证恒等式')}</Button></form>
    {result && <div className="science-result" aria-live="polite">
      <InlineMessage tone={result.status === 'proved' ? 'success' : 'warning'}>
        {ui(result.status === 'proved' ? '恒等式已证明；结果适用于下列条件。' : result.status === 'disproved' ? '展开结果不同，不是恒等式。' : '暂不能可靠证明；请检查写法或缩小表达式。')}
      </InlineMessage>
      {result.left && <><p>{ui('左侧展开')}<code>{result.left}</code></p><p>{ui('右侧展开')}<code>{result.right}</code></p></>}
      {result.assumptions?.length > 0 && <details><summary>{ui('适用条件')}</summary><ul>{result.assumptions.map((line, i) => <li key={i}>{line}</li>)}</ul></details>}
      {result.steps?.length > 0 && <details><summary>{ui('证明过程')}</summary><ol>{result.steps.map((line, i) => <li key={i}>{line}</li>)}</ol></details>}
    </div>}
  </section>;
}
export default function ScienceSettings({ onChange }) {
  const settings = useSciencePreferences();
  const choose = (key, value) => onChange?.({ ...settings, [key]: value });
  const switches = [
    ['imageCaptions', '显示图片说明', '在题目、解析和笔记里的图片下方显示说明文字。'],
    ['imageEnlarge', '点击图片放大', '在阅读、做题和笔记里点击图片可放大查看。'],
    ['localImages', '启用本地图片插入', '在草稿编题和学习笔记里显示插入图片按钮；关掉不影响已插入的图片。'],
    ['chemistry', '在本页显示化学配平工具', '只在当前设置页底部展开或收起本地化学方程式配平工具，不影响出题和批改。'],
    ['symbolic', '在本页显示代数恒等式验证工具', '只在当前设置页底部展开或收起本地代数恒等式验证工具，不影响出题和批改。'],
  ];
  return <SettingsSection className="science-settings" tour="settings-science" title={ui('公式、图片与计算工具')}
    lead={ui('修改立即生效并保存在当前设备；独立于阅读字号。配平和证明在本地计算，不调用模型。')}>
    <Field label={ui('公式大小')} width="sm"><Select value={settings.formulaScale} onChange={value => choose('formulaScale', value)}
      options={FORMULA_SCALES.map(value => ({ value, label: `${value}%` }))} /></Field>
    <Field label={ui('公式对齐')} width="sm"><Select value={settings.formulaAlign} onChange={value => choose('formulaAlign', value)}
      options={[{ value: 'center', label: ui('居中') }, { value: 'left', label: ui('靠左') }]} /></Field>
    <Field label={ui('图片最大高度')} width="sm"><Select value={settings.imageHeight} onChange={value => choose('imageHeight', value)}
      options={IMAGE_HEIGHTS.map(value => ({ value, label: `${value} px` }))} /></Field>
    {switches.map(([key, title, hint]) => <Checkbox key={key} label={ui(title)} hint={ui(hint)} checked={settings[key]} onChange={checked => choose(key, checked)} />)}
    <div className="settings-actions"><Button variant="quiet" onClick={() => onChange?.({ ...SCIENCE_DEFAULTS })}>{ui('恢复默认')}</Button></div>
    <div className="science-preview"><Hint as="span">{ui('公式预览')}</Hint><Markdown text={String.raw`$$\frac{x^2 + 2x + 1}{2}$$`} /></div>
    {settings.chemistry && <ChemistryTool />}
    {settings.symbolic && <SymbolicTool />}
  </SettingsSection>;
}

import React from 'react';
import { ui } from '../i18n.js';
import { HandOff } from '../hand-off/HandOff.jsx';
import { useStudy } from '../study-context.jsx';

export default function FrontDoor() {
  const { busy } = useStudy();
  return <HandOff id="guide.start" lead={ui('不知道从哪开始？')} what={ui('让主会话看一眼你的学习库，再说两三条能马上开始的路。')} copyLabel="复制「怎么开始」的话" disabled={busy} />;
}

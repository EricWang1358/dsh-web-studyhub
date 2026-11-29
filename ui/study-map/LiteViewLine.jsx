import React from 'react';
import { ui } from '../i18n.js';
import { Button } from '../components/index.js';

/** The quiet line at the foot of the home while 简洁版 or 极简模式 is on: what is going on, and the one click back to the full view. */
export default function LiteViewLine({ minimal = false, onFull }) {
  return (
    <p className="lite-view-line">
      <span>{minimal ? ui('当前是极简模式，部分内容已收起。') : ui('现在是简洁版，部分内容已收起。')}</span>
      <Button variant="link" size="sm" data-usage="home.lite-off" onClick={onFull}>{ui('切回完整版')}</Button>
    </p>
  );
}

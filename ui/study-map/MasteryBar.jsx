import React from 'react';
import { ui } from '../i18n.js';
import { Tooltip } from '../components/index.js';
import { LEVEL_LABEL } from '../shared.js';
import { BAR_ORDER } from './map-model.js';

/** The segmented mastery bar and its percentage for a deck, topic or roll-up. */
export default function MasteryBar({ node }) {
  const total = BAR_ORDER.reduce((n, level) => n + node.counts[level], 0);
  const label = BAR_ORDER.filter((level) => node.counts[level]).map((level) => `${LEVEL_LABEL[level]} ${node.counts[level]}`).join(' · ') || ui('还没有题目');
  const isMastered = total > 0 && (node.status === 'done' || (node.mastery >= 80 && !node.counts.weak));
  let seen = 0;
  return (
    <Tooltip layer content={label} anchorClassName="mastery">
      <span className="mastery-track" tabIndex={0}>
        <span className={total > 0 ? 'mastery-bar' : 'mastery-bar empty'} aria-hidden="true">
          {BAR_ORDER.map((level) => {
            if (!node.counts[level]) return null;
            // Stagger each segment so the bar fills left-to-right on mount.
            const delay = `${seen * 90}ms`;
            seen += 1;
            return <span key={level} className={`lv-${level}`} style={{ flexGrow: node.counts[level], animationDelay: delay }} />;
          })}
        </span>
        <span className={total > 0 && node.mastery > 0 ? (isMastered ? 'mastery-value is-mastered' : 'mastery-value') : 'mastery-value zero'}>{total > 0 ? `${node.mastery}%` : '—'}</span>
      </span>
    </Tooltip>
  );
}

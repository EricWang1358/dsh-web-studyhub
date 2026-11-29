import React from 'react';
import { ui } from '../i18n.js';
import { LEVEL_LABEL } from '../shared.js';
import { LEVEL_HINT } from '../mastery-terms.js';
import { BAR_ORDER } from './map-model.js';
import { Chip, TextInput, Tooltip } from '../components/index.js';

/** Search, the 已归档 switch and the mastery legend above the tree. */
export default function CatalogToolbar({ search, onSearch, showArchived, onToggleArchived }) {
  return (
    <div className="map-toolbar">
      <div className="map-tools">
        <TextInput type="search" className="map-tools__search" aria-label={ui('搜索题组或主题')} value={search} onChange={(event) => onSearch(event.target.value)} placeholder={ui('搜索题组、课程或主题')}
          onKeyDown={(event) => {
            if (event.nativeEvent?.isComposing || event.isComposing || event.keyCode === 229) return;
            if (event.key !== 'Escape') return;
            if (search) {
              event.preventDefault();
              event.stopPropagation();
              onSearch('');
            } else {
              event.currentTarget?.blur?.();
            }
          }} />
        <Chip className="map-tools__archived" selected={showArchived} onClick={onToggleArchived}>{ui('已归档')}</Chip>
      </div>
      {!showArchived && <div className="map-legend" aria-label={ui('掌握程度图例')}>
        {BAR_ORDER.map((level) => <Tooltip key={level} layer content={ui(LEVEL_HINT[level])}><span tabIndex={0} className="map-legend__item"><i className={`lv-${level}`} />{LEVEL_LABEL[level]}</span></Tooltip>)}
      </div>}
    </div>
  );
}

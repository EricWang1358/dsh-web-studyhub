import { ui, uiFormat } from "../i18n.js";
import React from "react";
import { Button, Combobox, Icon, SegmentedControl, TextInput, Tooltip, Chip } from '../components/index.js';
import { SORT_KINDS, STATUS_KINDS, VARIANT_BATCH_CAP, leechWords, statusLabel } from '../wrongbook-model.js';
import { statusTip, tip } from './WrongBookControls.jsx';

const SORT_LABELS = { recent: () => ui("最近"), most: () => ui("错次"), order: () => ui("原序") };

export default function WrongBookToolbar({
  groupBy, chooseGroupBy, sortBy, chooseSortBy, allOpen, anyOpen, groups, setOpenGroups, filter, patchFilter, choices,
  shortName, deckById, isHistory, kindsShown, kindsHere, onlyShown, leechShown, limits, canGenerate, batch, shown, total, filtering, clearFilter, showBatch, batchButton,
}) {
  return (
    <div className="wb-toolbar" data-tour="wrongbook-filter">
      <div className="wb-view">
        <Tooltip layer content={tip(ui('按题组把错题分到各自的题组里；按主题则把不同题组里同一主题的错题放在一起。'), ui('你的选择会被记住。'))}>
          <SegmentedControl label={ui("分组方式")} value={groupBy} onChange={chooseGroupBy} size="sm"
            options={[{ value: "topic", label: ui("按主题") }, { value: "deck", label: ui("按题组") }]} />
        </Tooltip>
        <SegmentedControl className="wb-sort__seg" label={ui("排序方式")} value={sortBy} onChange={chooseSortBy} size="sm"
          options={SORT_KINDS.map((value) => ({ value, label: SORT_LABELS[value]() }))} />
        <span className="wb-fold-all">
          <Button variant="quiet" size="sm" disabled={allOpen || !groups.length} onClick={() => setOpenGroups((previous) => new Set([...previous, ...groups.map((group) => group.key)]))}>{ui("全部展开")}</Button>
          <Button variant="quiet" size="sm" disabled={!anyOpen} onClick={() => setOpenGroups(new Set())}>{ui("全部收起")}</Button>
        </span>
      </div>
      <div className="wb-filter" role="search" aria-label={ui("筛选错题")}>
        <div className="wb-filter-deck">
          <Combobox label={ui("题组")} value={filter.deck} onChange={(value) => patchFilter({ deck: value || '' })} searchPlaceholder={ui("搜索题组")}
            emptyText={(query) => uiFormat("没有叫「{0}」的题组", [query])}
            options={[{ value: '', label: ui("全部题组") },
              ...choices.map((choice) => ({ value: choice.value, label: choice.label, hint: uiFormat("{0} 题", [choice.count]) })),
              ...(filter.deck && !choices.some((choice) => choice.value === filter.deck)
                ? [{ value: filter.deck, label: shortName(deckById.get(filter.deck)?.title) || filter.deck }] : [])]} />
        </div>
        <label className="wb-search">
          <Icon name="search" size={16} className="wb-search-icon" />
          <TextInput type="search" className="wb-search-input" value={filter.query} onChange={(event) => patchFilter({ query: event.target.value })}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              if (filter.query) {
                event.preventDefault();
                event.stopPropagation();
                patchFilter({ query: "" });
              } else {
                event.currentTarget?.blur?.();
              }
            }}
            placeholder={ui("搜索题目或主题")} aria-label={ui("搜索题目或主题")} />
        </label>
        <div className="wb-status-group" role="group" aria-label={ui("按状态筛选")}>
          <Tooltip layer content={tip(ui(isHistory ? '显示所有已订正的题。' : '显示所有待巩固的题。'))}>
            <Chip size="sm" selected={filter.status === 'all'} onClick={() => patchFilter({ status: 'all' })}>
              {ui("全部")} <span className="wb-num">{STATUS_KINDS.reduce((sum, kind) => sum + kindsShown[kind], 0)}</span>
            </Chip>
          </Tooltip>
          {STATUS_KINDS.filter((kind) => kind === 'graded' || kind === 'self' || kindsHere[kind] > 0 || filter.status === kind).map((kind) => (
            <Tooltip key={kind} layer content={statusTip(kind)}>
              <Chip size="sm" selected={filter.status === kind} onClick={() => patchFilter({ status: filter.status === kind ? 'all' : kind })}>
                {statusLabel(kind)} <span className="wb-num">{kindsShown[kind]}</span>
              </Chip>
            </Tooltip>
          ))}
          {Array.isArray(filter.only) && (
            <Tooltip layer content={tip(ui('只看刚练完的这一轮里的顽固题。'), ui('点一下，改看所有顽固题。'))}>
              <Chip size="sm" selected onClick={() => patchFilter({ only: null, leech: true })}>
                {ui("本轮的顽固题")} <span className="wb-num">{onlyShown}</span>
              </Chip>
            </Tooltip>
          )}
          {!Array.isArray(filter.only) && (leechShown > 0 || filter.leech) && (
            <Tooltip layer content={(() => { const words = leechWords(limits); return tip(words.sentence, words.consequence); })()}>
              <Chip size="sm" selected={!!filter.leech} onClick={() => patchFilter({ leech: !filter.leech })}>
                {ui("顽固")} <span className="wb-num">{leechShown}</span>
              </Chip>
            </Tooltip>
          )}
        </div>
      </div>
      <div className="wb-filter-result" role="status" aria-live="polite">
        {canGenerate && batch.length > VARIANT_BATCH_CAP
          ? <Tooltip layer content={tip(uiFormat('这里有 {0} 题可以生成变式，一次最多 {1} 题。', [batch.length, VARIANT_BATCH_CAP]), ui('其余的等这批写好后再点一次。'))}>
            <span tabIndex={0}>{uiFormat("显示 {0} / 共 {1} 题", [shown.length, total])}</span>
          </Tooltip>
          : <span>{uiFormat("显示 {0} / 共 {1} 题", [shown.length, total])}</span>}
        {filtering && <Button variant="link" size="sm" onClick={clearFilter}>{ui("清除筛选")}</Button>}
      </div>
      {/* The batch stays here rather than in each group: it is the only action that takes exactly what the filter shows, across groups (a topic spans
          decks); with more than one group each keeps its own 为本组生成变式. Its cost and cap are in the tooltip, so the bar carries no helper line. */}
      {showBatch && (!filtering || shown.length > 0) && batchButton}
    </div>
  );
}

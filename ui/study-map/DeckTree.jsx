import React, { useState } from 'react';
import { ui, uiFormat } from '../i18n.js';
import { Button, CheckboxInput, DisclosureToggle, Icon, Tooltip, foldLabel } from '../components/index.js';
import { courseRelative } from '../../lib/course-tree.js';
import { courseNamesOf } from '../PageScope.jsx';
import { ParkedChip } from '../CourseActive.jsx';
import DeckRow from './DeckRow.jsx';
import MasteryBar from './MasteryBar.jsx';
import { mergeProgress, topicKey } from './map-model.js';

/**
 * The catalogue as a tree: a row per course (the current one first) with its
 * decks under it, a deck per row with its topics. `folders` is the grouping
 * from useCourseFolders; `tree` is useDeckTree's folds and selection.
 */
export default function DeckTree({ data, folders, tree, query, showArchived, singleCourse, inFocus, parkedByName, progress, runFor, actions }) {
  const [showAll, setShowAll] = useState(false);
  const selectedDeckIds = new Set([...tree.selected].map((key) => {
    try { return JSON.parse(key)[0]; } catch { return ''; }
  }));
  const isOpen = (id) => !!query || tree.expanded.has(id);
  const deckRow = (deck) => <DeckRow key={deck.id} deck={deck} progress={progress[deck.id]} open={isOpen(deck.id)} tree={tree} runFor={runFor} actions={actions} />;
  return (
    <ul className={`map-tree${singleCourse ? ' single-course' : ''}`}>
      {folders.map(([folder, decks]) => {
        if (!folder) return decks.map(deckRow);
        // The arrow alone opens and closes a course. When the course is the
        // only one on screen its header is hidden, so it is always open.
        const id = `folder:${folder}`, open = singleCourse || isOpen(id);
        const truncated = inFocus(folder) && !query && !showArchived && decks.length > 3;
        const shown = truncated && !showAll ? decks.slice(0, 3) : decks;
        const parked = parkedByName.get(folder);
        const name = courseRelative(folder, data.focus?.course, courseNamesOf(data)) ?? folder;
        const selectableDecks = decks.filter((deck) => !deck.archived);
        const allSelected = selectableDecks.length > 0 && selectableDecks.every((deck) => tree.selected.has(topicKey(deck.id)));
        const someSelected = selectableDecks.some((deck) => selectedDeckIds.has(deck.id));
        return (
          <li key={id} className={`map-folder${parked ? ' is-parked-row' : ''}`}>
            <div className="map-row folder-row">
              <DisclosureToggle className="map-fold" open={open} label={foldLabel(open, name)} onToggle={() => tree.toggleOpen(id)} />
              {!showArchived && <CheckboxInput className="map-row__check" aria-label={uiFormat('选择目录 {0}', [folder])}
                checked={allSelected} indeterminate={someSelected && !allSelected}
                onChange={(event) => tree.toggleSelect(selectableDecks.map((deck) => topicKey(deck.id)), event.target.checked)} />}
              <Tooltip layer anchorClassName="map-name-tip" content={folder}>
                <Button variant="surface" className="map-name" aria-expanded={open} onClick={() => tree.toggleOpen(id)}>
                  <strong>{name}</strong>
                  <small>{uiFormat('{0} 个题组', [decks.length])}</small>
                </Button>
              </Tooltip>
              {parked && <ParkedChip course={parked} />}
              {!showArchived && <>
                <MasteryBar node={mergeProgress(decks.map((deck) => progress[deck.id]).filter(Boolean))} />
                <span className="map-play map-row__spacer" aria-hidden="true">
                  <span className="map-play__face map-play__ghost row-end">{ui('继续')}<Icon name="arrow-right" className="sh-icon--inline" /></span>
                </span>
                <span className="map-menu-spacer" aria-hidden="true" />
              </>}
            </div>
            {open && (
              <ul className="map-children">
                {shown.map(deckRow)}
                {truncated && (
                  <li className="map-more">
                    <Button variant="surface" className="show-other-courses" aria-expanded={showAll} onClick={() => setShowAll((value) => !value)}>
                      {showAll ? ui('收起，只看最近 3 个题组') : uiFormat('查看全部题组 · {0}', [decks.length])}
                    </Button>
                  </li>
                )}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}

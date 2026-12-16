import { useMemo, useReducer, useRef } from 'react';
import { resetHostQueries } from '../host-query-store.js';

/* Everything the app remembers about ONE library: the page it was on, the draft it was editing, the materials it ticked,
   the generate form, an open dialog. Switching the library, restoring a backup and moving the binding all have to forget
   all of it, so it lives in one reducer with one reset (ui-consistency #111) instead of three hand-kept lists of setters.
   Add a key here and every one of those paths clears it. Review answers are the review session's own entry (ui/review). */

const FRESH = {
  contextTrail: () => [], practiceStack: () => [], practiceEnded: () => null, focusRequest: () => null, boardStudyRef: () => null, boardCompose: () => false, boardView: () => 'today', legacyAudioJobId: () => '', detour: () => null,
  workflowReturn: () => null, skeletonFocus: () => null, noteInitialId: () => '', taskFocus: () => null,
  draft: () => null, draftLoaded: () => '', draftText: () => '', jsonMode: () => false, recovery: () => null,
  managedDeck: () => null, manageEdit: () => null, folderDraft: () => '', removingDeck: () => null,
  graphScope: () => null, graphCanvas: () => false, graphMode: () => 'structure',
  selectedSources: () => [], modal: () => null, startConfirm: () => null, notebooks: () => null, notebookError: () => '',
  examRunId: () => null, examKind: () => 'exam', caseInitial: () => null, sourceHighlight: () => null,
  guidedSession: () => null,
};
export const LIBRARY_KEYS = Object.freeze([...Object.keys(FRESH), 'gen', 'settings']);

/** A library's state before anything happened. `gen` is the generate form's defaults, `settings` the Settings page's working copy. */
export function initialLibraryState({ gen, settings, notebooks, boardView } = {}) {
  return {
    ...Object.fromEntries(Object.entries(FRESH).map(([key, make]) => [key, make()])),
    ...(notebooks !== undefined ? { notebooks } : {}),
    ...(boardView ? { boardView } : {}),
    gen,
    settings: settings ?? {},
  };
}

/** actions: { type: 'set', key, value | (current) => next } or { type: 'reset', initial }. */
export function libraryReducer(state, action) {
  if (action.type === 'reset') return initialLibraryState(action.initial);
  if (action.type !== 'set' || !LIBRARY_KEYS.includes(action.key)) return state;
  const next = typeof action.value === 'function' ? action.value(state[action.key]) : action.value;
  return Object.is(next, state[action.key]) ? state : { ...state, [action.key]: next };
}

const setterName = (key) => `set${key[0].toUpperCase()}${key.slice(1)}`;

/** { setNoteInitialId, setGen, ... }: one stable setter per key, shaped like useState's. */
export function libraryActions(dispatch) {
  return Object.fromEntries(LIBRARY_KEYS.map((key) => [setterName(key), (value) => dispatch({ type: 'set', key, value })]));
}

/** The state, its setters and reset(initial); the setters never change identity. */
export function useLibraryState(initial) {
  const [state, dispatch] = useReducer(libraryReducer, initial, initialLibraryState);
  const api = useMemo(() => ({ ...libraryActions(dispatch), reset: (next) => dispatch({ type: 'reset', initial: next }) }), []);
  return [state, api];
}

/**
 * The one reset entry. reason is 'switch' (another library arrived), 'restore' (a backup replaced this one) or 'binding'
 * (the learner moved the binding); all three do the same, because anything less leaves old-library references on new data.
 * deps: { refs: { epoch, navigation, leaveTimer, examLocation, actRunner }, quick, resetLibrary(initial), session, clearTimer,
 *   setPageTarget, setBusy, setNotice, setError, setPage, abandonPending() (deletions still waiting for their 撤销 time, dropped: how many), unsentText(count) }. options: { gen, settings }.
 */
export function createLibraryReset(deps) {
  return function resetLibraryState(reason, { gen, settings } = {}) {
    const { refs } = deps;
    // A 删除 still in its 撤销 time belongs to the library that is gone: it is not sent to this one (ui/undoable.js abandonUndoable), and the learner is told.
    const unsent = deps.abandonPending?.() || 0;
    refs.epoch.current++;
    deps.quick.reset();
    refs.navigation.current++;
    refs.actRunner.current?.reset();
    deps.clearTimer(refs.leaveTimer.current);
    deps.setPageTarget(null);
    deps.setBusy(false);
    deps.setNotice('');
    deps.setError(unsent ? deps.unsentText(unsent) : '');
    deps.session.reset();
    // What the host reported about the old library (search, MinerU...) is not the new library's.
    resetHostQueries();
    refs.examLocation.current = null;
    // A directory request that was in flight belongs to the old library.
    if (refs.notebookRequest) refs.notebookRequest.current++;
    // The generate form starts from the defaults of the library it was in unless the caller knows the new library's.
    deps.resetLibrary({ gen: gen ?? deps.defaultGen?.(), settings: settings ?? {} });
    deps.setPage('library');
    deps.onReset?.(reason);
    return reason;
  };
}

/** resetLibraryState(reason, { gen, settings }) over the app's hooks; one stable function, always acting on the latest hooks. */
export function useLibraryReset({ core, libApi, nav, session, defaultGen, abandonPending, unsentText, onReset }) {
  const latest = useRef(null);
  latest.current = { libApi, nav, session, defaultGen, abandonPending, unsentText, onReset };
  return useMemo(() => createLibraryReset({
    refs: core.refs, quick: core.quick, defaultGen: () => latest.current.defaultGen?.(),
    resetLibrary: (initial) => latest.current.libApi.reset(initial),
    session: { reset: () => latest.current.session.reset() },
    clearTimer: (timer) => clearTimeout(timer),
    setPageTarget: (value) => latest.current.nav.setPageTarget(value),
    setBusy: core.setBusy, setNotice: core.notify, setError: core.setError,
    setPage: (value) => latest.current.nav.forcePage(value),
    abandonPending: () => latest.current.abandonPending?.() || 0, unsentText: (count) => latest.current.unsentText?.(count) || '',
    onReset: (reason) => latest.current.onReset?.(reason),
  }), [core.refs, core.quick, core.setBusy, core.notify, core.setError]);
}

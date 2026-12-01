import { useCallback, useMemo, useRef, useState } from 'react';
import { ui, uiMessage, getUiLanguage } from '../i18n.js';
import { localizeRunResponse } from '../run-titles.js';
import { createActRunner } from '../act-runner.js';
import { createBusyStore } from '../study-context.jsx';
import { useQuickActionsController } from '../quick-actions.js';
import { createToastApi } from '../components/Feedback.jsx';
import { deliverToChat, hasChatHost } from '../hand-off/use-hand-off.js';
import { withLearnerFence } from '../agent-prompts/message.js';
import { safeErrorDetail } from '../runtime-errors.js';
import { libraryRootOf } from './library-root.js';

/* A reference sample a draft names is deleted or archived. DSH can ask the main chat to go on without it; a host with no chat has no other way (a draft's
   sample list cannot be edited), so there the error carries the one button that repeats the refused call without the missing samples. */
// The calls that take `allowMissingReferences`; of job.control only 接着做 (its retry continues the draft through `generate`).
const maySkipSamples = (action, args) => action === 'generate' || action === 'draft.repair' || (action === 'job.control' && args?.action === 'retry');
function offerWithoutSamples(failure, action, args, host) {
  if (hasChatHost(host) || failure?.code !== 'reference-material-missing' || !maySkipSamples(action, args)) return;
  failure.recovery = { text: ui('所选的参考样题有的已删除或归档，这次没有继续。归档的样题可以先到「资料」页恢复；也可以不参考缺失的样题，直接继续。'),
    label: ui('不用缺失的样题继续'), action, args: { ...args, allowMissingReferences: true } };
}

function localizeTransportFailure(failure) {
  let rawMessage = '';
  if (failure && typeof failure === 'object') {
    try {
      const msg = failure.message;
      rawMessage = typeof msg === 'string' && msg ? msg : safeErrorDetail(failure);
    } catch {
      rawMessage = safeErrorDetail(failure);
    }
  } else {
    rawMessage = safeErrorDetail(failure);
  }
  const localized = uiMessage(rawMessage);
  if (failure instanceof Error) {
    const desc = Object.getOwnPropertyDescriptor(failure, 'message');
    const canAssign = !Object.isFrozen(failure) && Object.isExtensible(failure)
      && (!desc || desc.writable || typeof desc.set === 'function');
    if (canAssign) {
      try {
        failure.message = localized;
        return failure;
      } catch {
        // Fall through to fresh Error wrapper when assignment throws.
      }
    }
  }
  const wrapped = new Error(localized, failure !== undefined ? { cause: failure } : undefined);
  if (failure && typeof failure === 'object') {
    try {
      if (failure.code !== undefined) wrapped.code = failure.code;
      if (typeof failure.name === 'string' && failure.name) wrapped.name = failure.name;
    } catch {
      // Ignore throwing property getters on exotic failure objects.
    }
  }
  return wrapped;
}

/* What every other app hook leans on: the refs that fence late answers (library epoch, navigation request), the host call that
   honours them, the single-flight act(), the quick-action controller and the feedback slots. One place, so a hook never has
   to reach into another to learn whether an answer is still wanted. */
export function useAppCore(transportCall, host, warm = null) {
  const epoch = useRef(0), navigation = useRef(0), requestSequence = useRef(0), notebookRequest = useRef(0);
  const dataRef = useRef(warm?.data ?? null), snapshotKey = useRef(warm?.snapshotKey ? { ...warm.snapshotKey } : {}), leaveTimer = useRef(0), examLocation = useRef(null), bindingRoot = useRef(warm?.binding?.root ?? '');
  const actRunner = useRef(null), actDeps = useRef(null), refreshRef = useRef(null), noticeRef = useRef(() => {}), hostRef = useRef(host);
  hostRef.current = host;
  const [error, setError] = useState('');
  const busyStoreRef = useRef(null);
  busyStoreRef.current ||= createBusyStore(false);
  const busyStore = busyStoreRef.current;
  const setBusy = useCallback((next) => busyStore.set(next), [busyStore]);
  const call = useCallback(async (action, args = {}) => {
    const started = epoch.current;
    let result;
    try { result = await transportCall(action, { ...args, uiLanguage: getUiLanguage() }); }
    catch (failure) {
      const localizedFailure = localizeTransportFailure(failure);
      offerWithoutSamples(localizedFailure, action, args, hostRef.current);
      throw localizedFailure;
    }
    if (started !== epoch.current) throw new Error(ui('学习库已切换，请在当前学习库重试'));
    return localizeRunResponse(result);
  }, [transportCall]);
  const { controller: quick, api: quickApi, stamp: quickStamp } = useQuickActionsController(call);
  /* The notice slot is scoped to the page and run on screen, which are only known further down; notify() reaches it once they are. */
  const notify = useCallback((value) => noticeRef.current(value), []);
  const refresh = useCallback(() => refreshRef.current(), []);
  // One write at a time (ui/act-runner.js); the library refresh that follows never keeps busy on for long.
  actDeps.current = { call, refresh, epoch: () => epoch.current, navigation: () => navigation.current, setBusy, setError };
  actRunner.current ||= createActRunner(() => actDeps.current);
  const act = useCallback((action, args = {}, after, options) =>
    actRunner.current.act(action, args, after, { afterNavigation: action === 'restore', ...options }), []);
  const toast = useMemo(() => createToastApi({ setNotice: notify, setError }), [notify]);
  /* 「发给主会话」: the one writer of the main chat's input box and its one set of receipts (ui/hand-off/use-hand-off.js deliverToChat). Never sends;
     never over the learner's own words. askInChat(prompt, { said }) -> 'filled' | 'kept' | 'copied' | 'shown'. The full-text card it may open
     (ui/hand-off/HandOffSheet.jsx) is `handOffSheet`, drawn by App; closeHandOffSheet() forgets it. */
  const [handOffSheet, setHandOffSheet] = useState(null);
  const closeHandOffSheet = useCallback(() => setHandOffSheet(null), []);
  const askInChat = useCallback((prompt, { said = '', picture } = {}) => deliverToChat({
    host: hostRef.current,
    prompt: withLearnerFence(prompt, dataRef.current?.learner, getUiLanguage()),
    said,
    picture,
    notify,
    openSheet: setHandOffSheet,
    libraryRoot: libraryRootOf({ bindingRoot, dataRef }),
    studyCliPath: hostRef.current?.studyCliPath || '',
    studyNodePath: hostRef.current?.studyNodePath || '',
  }), [notify]);
  // One stable bag: hooks list it as a dependency and it must never change identity.
  const refs = useMemo(() => ({ epoch, navigation, requestSequence, notebookRequest, dataRef, snapshotKey, leaveTimer, examLocation, bindingRoot, actRunner, refreshRef, noticeRef }), []);
  return useMemo(() => ({
    refs,
    call, act, refresh, notify, toast, askInChat, handOffSheet, closeHandOffSheet, error, setError,
    get busy() { return busyStore.get(); },
    busyStore, setBusy, quick, quickApi, quickStamp,
  }), [refs, call, act, refresh, notify, toast, askInChat, handOffSheet, closeHandOffSheet, error, busyStore, setBusy, quick, quickApi, quickStamp]);
}

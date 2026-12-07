/* What the CLI card edits: the model and effort of either CLI, and for agy also when it is started ahead of a call. One place for
   the starting values, effort options, telling an unsaved change, and what is sent when saving or testing. */
import { cliEffortOptionsFor } from '../../packages/studyhub-desktop/domain/config-policy.js';

/** The same default as the backend's (packages/studyhub-desktop/domain/agy-warm-policy.js): a config saved before the setting existed has none. */
export const DEFAULT_AGY_PREWARM = 'after-use';

export const CLI_EFFORT_LABELS = Object.freeze({
  cliDefault: 'CLI 默认', low: '低（更快）', medium: '中（均衡）', high: '高（更深入）', extraHigh: '极高', highest: '最高',
});

export function cliEffortOptions(providerId, current = '', translate = (text) => text) {
  return cliEffortOptionsFor(providerId, current)
    .map(({ value, tier }) => ({ value, label: tier && Object.hasOwn(CLI_EFFORT_LABELS, tier) ? translate(CLI_EFFORT_LABELS[tier]) : value }));
}

export function cliDraftOf(providerId, saved) {
  return {
    model: saved?.model || '',
    effort: saved?.effort || '',
    ...(providerId === 'agy' ? { prewarm: saved?.prewarm || DEFAULT_AGY_PREWARM } : {}),
  };
}

export function cliDraftState(provider, savedConfig, draft) {
  const saved = cliDraftOf(provider.id, savedConfig);
  const dirty = Object.keys(saved).some((key) => draft[key] !== saved[key]);
  const payload = {
    executablePath: provider.executablePath || savedConfig?.executablePath || '',
    ...draft,
    model: draft.model.trim(),
  };
  return { dirty, payload };
}

export function pickSelectedProvider(readyProviders, selectedId, mode) {
  return readyProviders.find((item) => item.id === selectedId)
    || readyProviders.find((item) => item.id === mode)
    || readyProviders[0];
}

function cliSavedDrafts(configs) {
  return Object.fromEntries(Object.entries(configs).map(([id, cfg]) => [id, cliDraftOf(id, cfg)]));
}

export function sameCliDraft(left, right) {
  if (!left || !right) return false;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((key) => left[key] === right[key]);
}

function sameCliDraftMap(left, right) {
  const keys = Object.keys(right);
  if (Object.keys(left).length !== keys.length) return false;
  return keys.every((id) => sameCliDraft(left[id], right[id]));
}

function mergeReconciledDrafts(prevSaved, nextSaved, prevDrafts) {
  const drafts = { ...prevDrafts };
  for (const id of Object.keys(nextSaved)) {
    if (!sameCliDraft(prevSaved[id], nextSaved[id])) {
      drafts[id] = nextSaved[id];
    }
  }
  return drafts;
}

export function createCliCardState({ readyProviders, mode, configs }) {
  const saved = cliSavedDrafts(configs);
  return {
    mode,
    selectedId: pickSelectedProvider(readyProviders, mode, mode)?.id || '',
    saved,
    drafts: saved,
  };
}

export function reconcileCliCardState(prev, { readyProviders, mode, configs }) {
  const saved = cliSavedDrafts(configs);
  const modeChanged = prev.mode !== mode;
  const savedChanged = !sameCliDraftMap(prev.saved, saved);
  if (!modeChanged && !savedChanged) return prev;
  const selectedId = modeChanged && readyProviders.some((item) => item.id === mode)
    ? mode
    : prev.selectedId;
  const drafts = savedChanged ? mergeReconciledDrafts(prev.saved, saved, prev.drafts) : prev.drafts;
  return { mode, selectedId, saved, drafts };
}

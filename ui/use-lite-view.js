import { useSyncExternalStore } from 'react';
import { LITE_VIEW_KEY, createLiteViewStore, interfaceMode, interfaceModeChange } from './lite-view.js';
import { useOptionalAppSelector } from './app/app-context.js';
import { appearanceStore, useAppearance } from './use-appearance.js';

/* The saved 简洁版 choice of this browser as a store, like the appearance (ui/use-appearance.js): every open panel subscribes, and another tab's change
   arrives through the storage event. The rule itself, and how it and the appearance's 极简 become one mode, is ui/lite-view.js. */
export const liteViewStore = createLiteViewStore();
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function')
  window.addEventListener('storage', (event) => { if (event.key === null || event.key === LITE_VIEW_KEY) liteViewStore.reload(); });

/** [saved, set(on)]: the learner's own 简洁版 value, as the 界面模式 control reads it. */
export function useLiteViewSetting() {
  return [useSyncExternalStore(liteViewStore.subscribe, liteViewStore.get, liteViewStore.get), liteViewStore.set];
}

/** The mode to draw now: 'full', 'lite' or 'minimal' (never anything but 'full' while the guided tour runs; outside the app there is no tour). */
export function useInterfaceMode() {
  const [lite] = useLiteViewSetting();
  const [appearance] = useAppearance();
  const touring = useOptionalAppSelector((state) => !!state.tour?.tourStep);
  return interfaceMode({ lite, minimal: appearance.minimal === 'on', touring });
}

/** The saved mode, outside React (the finder's trips never start during a tour, so the saved choice is what is on screen). */
export const currentInterfaceMode = () => interfaceMode({ lite: liteViewStore.get(), minimal: appearanceStore.get().minimal === 'on', touring: false });

/** Choose a mode: writes the two old values it touches (ui/lite-view.js interfaceModeChange), and only the ones that change. */
export function setInterfaceMode(mode) {
  const change = interfaceModeChange(mode);
  if (!change) return;
  if ('lite' in change) liteViewStore.set(change.lite);
  if ((appearanceStore.get().minimal === 'on') !== change.minimal) appearanceStore.update({ minimal: change.minimal ? 'on' : 'off' });
}

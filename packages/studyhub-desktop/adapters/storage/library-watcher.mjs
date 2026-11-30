import {
  LIBRARY_CHANGED_EVENT,
  createLibraryEventBus,
  readLibraryMeta,
  writeRefreshSignal,
} from '../../../../lib/runtime/library-watch.js';

export { LIBRARY_CHANGED_EVENT };

/**
 * Node filesystem adapter exposing library manifest watching and refresh signaling
 * as a clean port for StudyHub Desktop's application layer. lib/host.js uses this as
 * its event bus, so the bus is passed on whole: what it offers is not listed again here.
 */
export function createDesktopLibraryEvents(options = {}) {
  const bus = createLibraryEventBus(options);
  return Object.freeze({
    ...bus,
    readMeta: (root) => readLibraryMeta(root, { includeRevision: true }),
    writeSignal: (root, signalOptions) => writeRefreshSignal(root, signalOptions),
  });
}

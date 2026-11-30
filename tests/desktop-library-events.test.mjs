import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createDesktopLibraryEvents } from '../packages/studyhub-desktop/adapters/storage/library-watcher.mjs';
import { MANIFEST_FILENAME, createLibraryEventBus } from '../lib/runtime/library-watch.js';
import { DEBOUNCE_MS, ownCommit, pause, withRoot } from './helpers/quiet-write.mjs';

/* The sidecar hands lib/host.js this adapter as its event bus. The host asks the bus for what it needs with optional calls, so a method the
   adapter does not pass on is skipped without a word. */

test('on the desktop too, a slow quiet write is not echoed back as a library change', async (t) => {
  const root = await withRoot(t, 'desktop-quiet-');
  await writeFile(join(root, MANIFEST_FILENAME), JSON.stringify({ revision: 1 }));
  const bus = createDesktopLibraryEvents({ debounceMs: DEBOUNCE_MS });
  const events = [];
  t.after(() => bus.dispose());
  bus.subscribe(root, (event) => events.push(event));
  await pause(300);

  // The calls of lib/host.js around a quiet action, in its order and as optionally as it makes them.
  const release = bus.beginQuietWrite?.(root);
  const commit = await ownCommit(root, 2);
  await pause(DEBOUNCE_MS * 5); // a slow disk: the watcher has long seen the new manifest
  bus.acknowledgeWrite?.(root, [commit]);
  release?.();
  await pause(DEBOUNCE_MS * 5);
  assert.deepEqual(events, [], 'StudyHub\'s own quiet commit must not come back as a library-changed event');
});

test('the desktop event adapter offers every method of the library event bus, so a new one cannot be left out unnoticed', (t) => {
  const bus = createLibraryEventBus(), desktop = createDesktopLibraryEvents();
  t.after(() => { bus.dispose(); desktop.dispose(); });
  const missing = Object.keys(bus).filter((name) => typeof desktop[name] !== 'function');
  assert.deepEqual(missing, []);
});

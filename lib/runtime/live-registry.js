const key = (root, id) => `${root}\0${id}`;

/** In-memory live-session Map operations shared by `lib/live.js` and lazy runtime boot without loading `lib/live.js`. */
export function createLiveSessionMap(registry = new Map()) {
  return {
    activeSession: root => [...registry.entries()].find(([k, session]) => k.startsWith(`${root}\0`) && session.active)?.[1],
    registered: (root, id) => registry.get(key(root, id)),
    register: (root, session) => registry.set(key(root, session.id), session),
    unregister: (root, id) => registry.delete(key(root, id)),
    clear: () => registry.clear(),
  };
}

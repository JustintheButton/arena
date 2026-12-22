// A storage object that never throws: `window.localStorage` can throw on access or on use when
// the browser blocks storage. Reads then give null and writes do nothing.
// Pure: no DOM; the caller passes a function that returns the storage.

export function safeStorage(get) {
  let store = null;
  try {
    store = get();
  } catch {
    store = null;
  }
  return {
    getItem(key) {
      try {
        return store ? store.getItem(key) : null;
      } catch {
        return null;
      }
    },
    setItem(key, value) {
      try {
        if (store) store.setItem(key, value);
      } catch {
        // Nothing is kept; the viewer works the same for this visit.
      }
    },
  };
}

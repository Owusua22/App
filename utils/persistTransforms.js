// Transient async flags must never survive an app restart.
//
// redux-persist whitelists the catalog slices, so a `status: "loading"` (or a
// boolean `loading: true`) written while the app was closed mid-request used to
// come back on every launch. Screens that only fetch when idle (e.g. the
// category screen, which showed an endless "Loading categories..." spinner)
// then never recovered. The `out` side of this transform runs on rehydration —
// including on payloads persisted by older app versions — so devices that
// already stored a stuck `loading` heal on the first launch of this version.
//
// The factory mirrors redux-persist's createTransform contract ({in, out} +
// whitelist/blacklist) without importing the package, keeping this module pure
// and testable in Node.

const createTransformShim = (inbound, outbound, config = {}) => {
  const whitelist = config.whitelist || null;
  const blacklist = config.blacklist || null;
  const matchesKey = (key) => {
    if (blacklist && blacklist.includes(key)) return false;
    if (whitelist) return whitelist.includes(key);
    return true;
  };
  return {
    in: (state, key) => (matchesKey(key) && inbound ? inbound(state, key) : state),
    out: (state, key) => (matchesKey(key) && outbound ? outbound(state, key) : state),
  };
};

// Slices whose transient async flags are persisted by `redux/store.js`.
const TRANSIENT_SLICES = ['categories', 'brands', 'products', 'cart', 'advertisment'];

export const resetTransientStatus = createTransformShim(
  // Writing to storage: keep runtime values untouched — live screens rely on
  // seeing the real loading/error flags of the running session.
  (state) => state,
  // Reading from storage: force every transient async flag back to rest.
  (state, key) => {
    if (!state || typeof state !== 'object') return state;
    const clean = { ...state };
    if (key === 'categories') {
      // Any persisted status rehydrates as idle — including 'succeeded', so the
      // screen refetches fresh data on the next launch (one dedupe-protected
      // request) instead of trusting yesterday's catalog. A stuck 'loading'
      // or a persisted 'failed' therefore can never freeze the screen again.
      clean.status = 'idle';
      clean.error = null;
    }
    if ('loading' in clean) clean.loading = false;
    if ('error' in clean && key !== 'categories') clean.error = null;
    return clean;
  },
  { whitelist: TRANSIENT_SLICES }
);

export default resetTransientStatus;

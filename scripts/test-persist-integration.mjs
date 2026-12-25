// INTEGRATION test: runs utils/persistTransforms.js inside the REAL
// redux-persist (persistReducer + persistStore) against a pre-seeded stuck
// storage payload — reproducing a device that was killed mid-request.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const babel = require('@babel/core');

/* AsyncStorage mock pre-seeded with the poisoned payload an older app
   version could have written (closed while a category fetch was pending). */
const seed = {
  persist: {
    root: JSON.stringify({
      categories: { status: 'loading', categories: [], error: null },
      cart: { cartItems: [], loading: true },
    }),
  },
};
const memoryStorage = {
  async getItem(key) { return seed[key] ?? null; },
  async setItem(key, value) { seed[key] = value; },
  async removeItem(key) { delete seed[key]; },
};

/* mock RN storage for the slices loaded below */
function load(file, replacements = {}) {
  const module = { exports: {} };
  const code = babel.transformSync(readFileSync(file, 'utf8'), {
    babelrc: false, configFile: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code;
  const mockedRequire = (name) => {
    if (name in replacements) return replacements[name];
    if (name.startsWith('./')) {
      const dir = file.replace(/\/[^/]+$/, '');
      return load(`${dir}/${name.slice(2)}.js`.replace(/\/\.\//g, '/'), replacements);
    }
    return require(name);
  };
  new Function('require', 'module', 'exports', code)(mockedRequire, module, module.exports);
  return module.exports;
}

const persistTransforms = load('utils/persistTransforms.js');
const categorySlice = load('redux/slice/categorySlice.js', {
  './axiosInstance': { get: async () => ({ data: [] }) },
});

const { configureStore, combineReducers } = require('@reduxjs/toolkit');
const { persistReducer, persistStore, REHYDRATE, FLUSH, PAUSE, PERSIST, PURGE, REGISTER } = require('redux-persist');

const rootReducer = combineReducers({ categories: categorySlice.default });
const persistedReducer = persistReducer(
  {
    key: 'root',
    storage: memoryStorage,
    whitelist: ['categories'],
    transforms: [persistTransforms.resetTransientStatus],
  },
  rootReducer
);

const store = configureStore({
  reducer: persistedReducer,
  middleware: (getDefault) =>
    getDefault({ serializableCheck: { ignoredActions: [FLUSH, REHYDRATE, PAUSE, PERSIST, PURGE, REGISTER] } }),
});

const persistor = persistStore(store, null, () => {
  const categories = store.getState().categories;
  try {
    assert.equal(categories.status, 'idle', 'stuck persisted "loading" must rehydrate as idle');
    console.log('  ✓ real redux-persist rehydration heals the stuck state (status: idle)');
    console.log('Category persist integration passed.');
    persistor.pause();
    process.exit(0);
  } catch (error) {
    console.error('  ✗ ' + error.message);
    console.error('Category persist integration FAILED — state was: ' + JSON.stringify(categories));
    persistor.pause();
    process.exit(1);
  }
});

// Safety: never hang the test runner.
setTimeout(() => {
  console.error('  ✗ rehydration never completed (timeout)');
  process.exit(1);
}, 10_000);

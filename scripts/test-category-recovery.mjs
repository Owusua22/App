// Regression tests for the "category screen loads forever" fix.
//
// Root cause: redux-persist stored the catalog slices' transient async flags,
// so a `status: "loading"` written while the app closed mid-request rehydrated
// on every launch, and CategoryScreen — which only fetched when idle — spun
// forever. Fix: rehydration transform + self-healing screen fetch + thunk
// request dedupe. These tests pin all three pieces. No live network calls.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const babel = require('@babel/core');

/* generic loader with per-file mocks */
function makeLoader(replacements) {
  const cache = new Map();
  return function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const module = { exports: {} };
    cache.set(file, module);
    const code = babel.transformSync(readFileSync(file, 'utf8'), {
      babelrc: false, configFile: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
    }).code;
    const mockedRequire = (name) => {
      if (name in replacements) return replacements[name];
      if (name.startsWith('./')) {
        const dir = file.replace(/\/[^/]+$/, '');
        return load(`${dir}/${name.slice(2)}.js`.replace(/\/\.\//g, '/'));
      }
      return require(name);
    };
    new Function('require', 'module', 'exports', code)(mockedRequire, module, module.exports);
    return module.exports;
  };
}

/* ── axios mocks (one per slice, so call counts are independent) ──────────── */
const makeApiMock = () => {
  const state = { calls: [], impl: async () => ({ data: [] }) };
  const mock = {
    get: (url, config) => {
      state.calls.push(config?.params?.endpoint || url);
      return state.impl(url, config);
    },
    _state: state,
  };
  return mock;
};
const categoriesApi = makeApiMock();
const brandsApi = makeApiMock();

const loadSlices = makeLoader({
  './axiosInstance': categoriesApi,
});
const categorySlice = loadSlices('redux/slice/categorySlice.js');
// brandSlice needs its own axios mock — load it with a fresh loader.
const loadBrand = makeLoader({ './axiosInstance': brandsApi });
const brandSlice = loadBrand('redux/slice/brandSlice.js');

const { configureStore } = require('@reduxjs/toolkit');

const store = configureStore({
  reducer: { categories: categorySlice.default, brands: brandSlice.default },
});

const run = async (label, fn) => {
  try {
    await fn();
    console.log(`  ✓ ${label}`);
  } catch (error) {
    console.error(`  ✗ ${label}\n    ${error.message}`);
    process.exitCode = 1;
  }
};

/* ── the rehydration transform ────────────────────────────────────────────── */
const transforms = makeLoader({})('utils/persistTransforms.js');
const transform = transforms.resetTransientStatus;

await run('transform: stuck `status: "loading"` rehydrates as idle', () => {
  const healed = transform.out({ status: 'loading', categories: [], error: null }, 'categories');
  assert.equal(healed.status, 'idle');
  assert.equal(healed.error, null);
});
await run('transform: a persisted failure also rehydrates as idle (retry possible)', () => {
  const healed = transform.out({ status: 'failed', categories: [], error: 'Network lost' }, 'categories');
  assert.equal(healed.status, 'idle');
  assert.equal(healed.error, null);
});
await run('transform: persisted success rehydrates idle (data kept, fresh refetch)', () => {
  const healed = transform.out(
    { status: 'succeeded', categories: [{ categoryId: 'a', categoryName: 'Phones' }], error: null },
    'categories'
  );
  assert.equal(healed.status, 'idle');
  assert.equal(healed.categories.length, 1, 'the cached list stays available for instant paint');
});
await run('transform: persisted loading flags reset in brands/products/cart/advertisment', () => {
  assert.equal(transform.out({ brands: [], loading: true, error: 'x' }, 'brands').loading, false);
  assert.equal(transform.out({ productsByCategory: {}, loading: true }, 'products').loading, false);
  assert.equal(transform.out({ cartItems: [], loading: true }, 'cart').loading, false);
  assert.equal(transform.out({ banners: [], loading: true }, 'advertisment').loading, false);
});
await run('transform: non-whitelisted slices pass through untouched', () => {
  const state = { profile: { name: 'Kofi' } };
  assert.equal(transform.out(state, 'customer'), state);
  assert.equal(transform.in(state, 'categories'), state, 'persist writes keep runtime values');
});
await run('transform: tolerates null/garbage payloads', () => {
  assert.equal(transform.out(null, 'categories'), null);
  assert.equal(transform.out('junk', 'categories'), 'junk');
});
await run('store registers the transform on the persist config', () => {
  const storeSource = readFileSync('redux/store.js', 'utf8');
  assert.match(storeSource, /import resetTransientStatus from '\.\.\/utils\/persistTransforms'/);
  assert.match(storeSource, /transforms:\s*\[resetTransientStatus\]/);
});

/* ── thunk behaviour ──────────────────────────────────────────────────────── */
const CATEGORIES_FIXTURE = [
  { categoryId: '1', categoryName: 'Phones' },
  { categoryId: '2', categoryName: 'Fridge' },
];

await run('fetchCategories: fulfilled stores the list and succeeds', async () => {
  categoriesApi._state.calls.length = 0;
  categoriesApi._state.impl = async () => ({ data: CATEGORIES_FIXTURE });
  const result = await store.dispatch(categorySlice.fetchCategories());
  assert.equal(result.type, 'categories/fetchCategories/fulfilled');
  assert.deepEqual(store.getState().categories.categories, CATEGORIES_FIXTURE);
  assert.equal(store.getState().categories.status, 'succeeded');
});
await run('fetchCategories: unwraps nested Lambda payloads to a plain array', async () => {
  categoriesApi._state.impl = async () => ({ data: { data: CATEGORIES_FIXTURE } });
  await store.dispatch(categorySlice.fetchCategories());
  assert.deepEqual(store.getState().categories.categories, CATEGORIES_FIXTURE);
  categoriesApi._state.impl = async () => ({ data: { categories: CATEGORIES_FIXTURE, code: '1' } });
  await store.dispatch(categorySlice.fetchCategories());
  assert.deepEqual(store.getState().categories.categories, CATEGORIES_FIXTURE);
});
await run('fetchCategories: a non-array payload can never poison the store', async () => {
  categoriesApi._state.impl = async () => ({ data: { datareader: 'transaction failed' } });
  await store.dispatch(categorySlice.fetchCategories());
  const state = store.getState().categories;
  assert.deepEqual(state.categories, [], 'junk payloads store as an empty list');
  assert.equal(state.status, 'succeeded');
});
await run('fetchCategories: concurrent dispatches share ONE api call', async () => {
  categoriesApi._state.calls.length = 0;
  categoriesApi._state.impl = async () => ({ data: CATEGORIES_FIXTURE });
  await Promise.all([
    store.dispatch(categorySlice.fetchCategories()),
    store.dispatch(categorySlice.fetchCategories()),
    store.dispatch(categorySlice.fetchCategories()),
  ]);
  assert.equal(categoriesApi._state.calls.length, 1);
});
await run('fetchCategories: failure surfaces as failed + error (retryable)', async () => {
  categoriesApi._state.calls.length = 0;
  categoriesApi._state.impl = async () => { throw new Error('Network request failed'); };
  const result = await store.dispatch(categorySlice.fetchCategories());
  assert.equal(result.type, 'categories/fetchCategories/rejected');
  const state = store.getState().categories;
  assert.equal(state.status, 'failed');
  assert.match(String(state.error), /Network request failed/);
});
await run('fetchBrands: concurrent dispatches share ONE api call', async () => {
  brandsApi._state.calls.length = 0;
  brandsApi._state.impl = async () => ({ data: [{ brandId: 'b1', brandName: 'Nasco', categoryId: '1' }] });
  await Promise.all([
    store.dispatch(brandSlice.fetchBrands('1')),
    store.dispatch(brandSlice.fetchBrands('2')),
  ]);
  assert.equal(brandsApi._state.calls.length, 1);
});

/* ── screen self-heal ─────────────────────────────────────────────────────── */
await run('CategoryScreen fetches on idle AND recovers a stuck loading state', () => {
  const screen = readFileSync('screens/shop/CategoryScreen.js', 'utf8');
  assert.match(
    screen,
    /status === 'idle' \|\| \(status === 'loading' && rawCategories\.length === 0\)/,
    'the fetch effect must cover both the normal and the stuck-rehydration path'
  );
  assert.match(screen, /Array\.isArray\(categories\)/, 'non-array rehydrates must not crash rendering');
});
await run('CategoryScreen offers a retry after a failure', () => {
  const screen = readFileSync('screens/shop/CategoryScreen.js', 'utf8');
  assert.match(screen, /Try again/);
  assert.match(screen, /onPress=\{\(\) => dispatch\(fetchCategories\(\)\)\}/);
});
await run('the screen never renders stuck data keys (key safety)', () => {
  const screen = readFileSync('screens/shop/CategoryScreen.js', 'utf8');
  assert.match(screen, /rawCategories\.filter/, 'filter runs on the guarded array');
  assert.doesNotMatch(screen, /categories\.filter/, 'no direct filter on the raw rehydrated value');
});

console.log(process.exitCode ? '\nCategory recovery tests FAILED' : '\nCategory recovery tests passed.');

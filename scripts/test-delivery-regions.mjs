// Offline tests for Ghana region rules, BigDataCloud reverse-geocoding and
// region-based delivery/payment behaviour. No live network calls are made —
// fetch and expo-location are mocked.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const babel = require('@babel/core');

const replacements = {};
const cache = new Map();
function load(file) {
  if (cache.has(file)) return cache.get(file).exports;
  const module = { exports: {} };
  cache.set(file, module);
  const code = babel.transformSync(readFileSync(file, 'utf8'), {
    babelrc: false, configFile: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code;
  const mockedRequire = (name) => {
    if (name in replacements) return replacements[name];
    if (name.startsWith('./')) return load(`utils/${name.slice(2)}.js`.replace(/\/\.\//g, '/'));
    return require(name);
  };
  new Function('require', 'module', 'exports', code)(mockedRequire, module, module.exports);
  return module.exports;
}

const regions = load('utils/ghanaRegions.js');

/* expo-location mock */
let permissionStatus = 'granted';
let currentPosition = { coords: { latitude: 5.6037, longitude: -0.187 } };
let positionError = null;
const expoLocationMock = {
  requestForegroundPermissionsAsync: async () => ({ status: permissionStatus }),
  getCurrentPositionAsync: async () => {
    if (positionError) throw positionError;
    return currentPosition;
  },
  Accuracy: { Balanced: 3, High: 5 },
};

/* fetch mock (BigDataCloud) */
let fetchCalls = 0;
let fetchQueue = [];
const globalWithFetch = globalThis;
globalWithFetch.fetch = async (url) => {
  fetchCalls += 1;
  const next = fetchQueue.length ? fetchQueue.shift() : { ok: true, json: async () => ({}) };
  if (next.error) throw next.error;
  return next;
};

replacements['expo-location'] = expoLocationMock;
const geo = load('utils/geoLocation.js');
const run = async (label, fn) => {
  try {
    await fn();
    console.log(`  ✓ ${label}`);
  } catch (error) {
    console.error(`  ✗ ${label}\n    ${error.message}`);
    process.exitCode = 1;
  }
};

/* ── region canonicalization ──────────────────────────────────────────────── */
await run('canonicalRegion maps BigDataCloud/admin spellings', () => {
  assert.equal(regions.canonicalRegion('Greater Accra'), 'Greater Accra');
  assert.equal(regions.canonicalRegion('Greater Accra Region'), 'Greater Accra');
  assert.equal(regions.canonicalRegion('ASHANTI'), 'Ashanti');
  assert.equal(regions.canonicalRegion('Ashanti Region'), 'Ashanti');
  assert.equal(regions.canonicalRegion('Asante'), 'Ashanti');
  assert.equal(regions.canonicalRegion('Bono East'), 'Bono East');
  assert.equal(regions.canonicalRegion('Western North'), 'Western North');
  assert.equal(regions.canonicalRegion('Accra'), 'Greater Accra');
  assert.equal(regions.canonicalRegion('volta'), 'Volta');
  assert.equal(regions.canonicalRegion('Texas'), '');
  assert.equal(regions.canonicalRegion(''), '');
  assert.equal(regions.canonicalRegion(null), '');
});
await run('all 16 Ghana regions are canonical', () => {
  assert.equal(regions.GHANA_REGIONS.length, 16);
  for (const name of regions.GHANA_REGIONS) assert.equal(regions.canonicalRegion(name), name);
});

/* ── region delivery/payment rules ────────────────────────────────────────── */
await run('Greater Accra: FREE delivery + Cash on Delivery available', () => {
  const rules = regions.getRegionDeliveryRules('Greater Accra');
  assert.equal(rules.freeDelivery, true);
  assert.equal(rules.cashOnDelivery, true);
});
await run('Ashanti: FREE delivery but Cash on Delivery NOT available', () => {
  const rules = regions.getRegionDeliveryRules('Ashanti Region');
  assert.equal(rules.freeDelivery, true);
  assert.equal(rules.cashOnDelivery, false);
});
await run('other regions keep the existing configuration', () => {
  for (const name of ['Central', 'Volta', 'Northern', 'Bono', 'Oti']) {
    const rules = regions.getRegionDeliveryRules(name);
    assert.equal(rules.freeDelivery, null, `${name} must keep existing fee rules`);
    assert.equal(rules.cashOnDelivery, null, `${name} must keep existing payment rules`);
  }
});
await run('cashOnDeliveryAllowed overrides per region', () => {
  assert.equal(regions.cashOnDeliveryAllowed('Ashanti', true), false, 'Ashanti never allows COD');
  assert.equal(regions.cashOnDeliveryAllowed('Greater Accra', true), true);
  assert.equal(regions.cashOnDeliveryAllowed('Greater Accra', false), true, 'GA forces COD availability');
  assert.equal(regions.cashOnDeliveryAllowed('Central', false), false, 'other regions keep existing decision');
  assert.equal(regions.cashOnDeliveryAllowed('Central', true), true);
  assert.equal(regions.cashOnDeliveryAllowed('', true), true, 'unknown region keeps existing behaviour');
});
await run('applyRegionRulesToFee: Greater Accra fee is free regardless of town data', () => {
  const applied = regions.applyRegionRulesToFee('Greater Accra', { fee: 12, feeDisplay: 'GH₵12' });
  assert.equal(applied.fee, 0);
  assert.match(applied.feeDisplay, /free/i);
});
await run('applyRegionRulesToFee: Ashanti fee-0/N-A towns become Free delivery', () => {
  const applied = regions.applyRegionRulesToFee('Ashanti', { fee: 0, feeDisplay: 'N/A' });
  assert.equal(applied.fee, 0);
  assert.equal(applied.feeDisplay, 'Free delivery');
});
await run('applyRegionRulesToFee: other regions keep the town fee untouched', () => {
  const applied = regions.applyRegionRulesToFee('Central', { fee: 0, feeDisplay: 'N/A' });
  assert.equal(applied.fee, 0);
  assert.equal(applied.feeDisplay, 'N/A');
});

/* ── BigDataCloud payload parsing ─────────────────────────────────────────── */
const SAMPLE_GH = {
  countryName: 'Ghana',
  countryCode: 'GH',
  principalSubdivision: 'Greater Accra Region',
  principalSubdivisionCode: 'GH-AA',
  city: 'Accra',
  locality: 'Osu',
  postcode: '',
};
await run('parseBigDataCloudResponse extracts the required fields', () => {
  const parsed = regions.parseBigDataCloudResponse(SAMPLE_GH);
  assert.equal(parsed.countryCode, 'GH');
  assert.equal(parsed.principalSubdivision, 'Greater Accra Region');
  assert.equal(parsed.principalSubdivisionCode, 'GH-AA');
  assert.equal(parsed.city, 'Accra');
  assert.equal(parsed.locality, 'Osu');
  assert.equal(parsed.region, 'Greater Accra', 'region comes from principalSubdivision');
});
await run('city/locality never substitute for the administrative region', () => {
  const parsed = regions.parseBigDataCloudResponse({
    ...SAMPLE_GH,
    principalSubdivision: '',
    city: 'Kumasi',
  });
  assert.equal(parsed.region, '', 'no region without principalSubdivision');
  assert.equal(parsed.city, 'Kumasi');
});
await run('non-Ghana responses never produce a Ghana region', () => {
  const parsed = regions.parseBigDataCloudResponse({ ...SAMPLE_GH, countryCode: 'US', principalSubdivision: 'Georgia' });
  assert.equal(parsed.region, '');
  assert.equal(parsed.countryCode, 'US');
});
await run('invalid payloads are rejected', () => {
  assert.equal(regions.parseBigDataCloudResponse(null), null);
  assert.equal(regions.parseBigDataCloudResponse('nope'), null);
  assert.equal(regions.parseBigDataCloudResponse({}), null);
});

/* ── full GPS → BigDataCloud pipeline ─────────────────────────────────────── */
const GHANA_RESPONSE = () => ({
  ok: true,
  json: async () => ({ ...SAMPLE_GH, principalSubdivision: 'Greater Accra' }),
});
await run('detectCurrentLocation: GPS + BigDataCloud → Greater Accra', async () => {
  geo.clearGeoSessionCache();
  permissionStatus = 'granted';
  currentPosition = { coords: { latitude: 5.6037, longitude: -0.187 } };
  fetchQueue = [GHANA_RESPONSE()];
  const result = await geo.detectCurrentLocation();
  assert.equal(result.region, 'Greater Accra');
  assert.equal(result.city, 'Accra');
  assert.equal(result.countryCode, 'GH');
  assert.equal(fetchCalls, 1);
});
await run('detectCurrentLocation caches per session (no repeated API calls)', async () => {
  const second = await geo.detectCurrentLocation();
  assert.equal(second.region, 'Greater Accra');
  assert.equal(second.cached, true, 'same-spot re-request reuses the cached result');
  assert.equal(fetchCalls, 1, 'no second reverse-geocode call');
});
await run('detectCurrentLocation({ force }) refreshes on explicit request', async () => {
  fetchQueue = [GHANA_RESPONSE()];
  await geo.detectCurrentLocation({ force: true });
  assert.equal(fetchCalls, 2);
});
await run('permission denied → typed error + manual-entry fallback stays possible', async () => {
  geo.clearGeoSessionCache();
  permissionStatus = 'denied';
  await assert.rejects(
    () => geo.detectCurrentLocation(),
    (error) => {
      assert.equal(error.reason, geo.GEO_ERROR_REASONS.PERMISSION_DENIED);
      assert.match(error.message, /permission/i);
      return true;
    }
  );
  permissionStatus = 'granted';
});
await run('GPS unavailable → typed error', async () => {
  geo.clearGeoSessionCache();
  positionError = new Error('location unavailable');
  await assert.rejects(
    () => geo.detectCurrentLocation(),
    (error) => error.reason === geo.GEO_ERROR_REASONS.GPS_UNAVAILABLE
  );
  positionError = null;
});
await run('BigDataCloud network failure → typed error', async () => {
  geo.clearGeoSessionCache();
  fetchQueue = [{ error: new Error('offline') }];
  await assert.rejects(
    () => geo.detectCurrentLocation(),
    (error) => error.reason === geo.GEO_ERROR_REASONS.NETWORK
  );
});
await run('invalid BigDataCloud response → typed error', async () => {
  geo.clearGeoSessionCache();
  fetchQueue = [{ ok: true, json: async () => ({ unexpected: true }) }];
  await assert.rejects(
    () => geo.detectCurrentLocation(),
    (error) => error.reason === geo.GEO_ERROR_REASONS.INVALID_RESPONSE
  );
});
await run('non-Ghana GPS fix does not apply Ghana rules', async () => {
  geo.clearGeoSessionCache();
  fetchQueue = [{
    ok: true,
    json: async () => ({ ...SAMPLE_GH, countryCode: 'TG', countryName: 'Togo', principalSubdivision: 'Maritime' }),
  }];
  await assert.rejects(
    () => geo.detectCurrentLocation(),
    (error) => {
      assert.equal(error.reason, geo.GEO_ERROR_REASONS.OUTSIDE_GHANA);
      assert.match(error.message, /Togo/i);
      return true;
    }
  );
});
await run('unmapped Ghana subdivision surfaces a clear fallback error', async () => {
  geo.clearGeoSessionCache();
  fetchQueue = [{
    ok: true,
    json: async () => ({ ...SAMPLE_GH, principalSubdivision: 'Unknown Zone' }),
  }];
  await assert.rejects(
    () => geo.detectCurrentLocation(),
    (error) => error.reason === geo.GEO_ERROR_REASONS.INVALID_RESPONSE
  );
});
await run('describeDetectedPlace builds a reviewable address line', () => {
  assert.equal(geo.describeDetectedPlace({ city: 'Accra', locality: 'Osu', region: 'Greater Accra' }), 'Accra, Greater Accra');
});

/* ── client-side API contract ─────────────────────────────────────────────── */
await run('BigDataCloud endpoint is called client-side with the documented params', () => {
  const source = readFileSync('utils/geoLocation.js', 'utf8');
  assert.ok(source.includes('https://api.bigdatacloud.net/data/reverse-geocode-client'));
  assert.ok(source.includes('localityLanguage'));
  assert.ok(!source.includes('02yo3gbfxe'), 'must not be proxied through the Franko backend');
  assert.ok(!source.includes('apiKey'), 'the free client-side endpoint requires no API key');
});
await run('checkout recalculation reacts to delivery changes (source check)', () => {
  const checkout = readFileSync('screens/orders/CheckoutScreen.js', 'utf8');
  assert.ok(checkout.includes('handleManualRegionChange'), 'manual region change recalculates fee/payments');
  assert.ok(checkout.includes('cashAvailableForDelivery'), 'COD availability derived from delivery state');
  assert.ok(checkout.includes('region: delivery?.region || \'\''), 'order payload carries the delivery region');
});

console.log(process.exitCode ? '\nDelivery region tests FAILED' : '\nDelivery region tests passed.');

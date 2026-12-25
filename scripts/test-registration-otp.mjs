// Offline behavioural tests for the mandatory OTP-based registration flow.
// Drives the real customerSlice thunks against mocked API/storage — no live
// Franko backend calls are made.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const babel = require('@babel/core');

const storage = new Map();
const memory = {
  async getItem(key) { return storage.get(key) ?? null; },
  async setItem(key, value) { storage.set(key, value); },
  async removeItem(key) { storage.delete(key); },
  async multiRemove(keys) { keys.forEach((key) => storage.delete(key)); },
};

let apiPostHandler = async () => ({ data: {} });
const apiCalls = [];
const apiMock = function api(config) {
  apiCalls.push(config);
  return apiMock._impl(config);
};
apiMock._impl = (config) => apiPostHandler(config);
apiMock.post = (url, payload, config) => {
  apiCalls.push({ url, payload, ...config });
  return apiPostHandler({ url, payload, ...config });
};
apiMock.get = (url, config) => {
  apiCalls.push({ url, ...config });
  return apiPostHandler({ url, ...config });
};
apiMock.interceptors = {
  request: { use() {} },
  response: { use() {} },
};

const replacements = {
  axios: { create: () => apiMock },
  '@react-native-async-storage/async-storage': memory,
  '../../services/navigationService': { reset: () => {} },
};

const cache = new Map();
function load(file) {
  if (cache.has(file)) return cache.get(file).exports;
  const module = { exports: {} };
  cache.set(file, module);
  const code = babel.transformSync(readFileSync(file, 'utf8'), {
    babelrc: false, configFile: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code;
  const mockedRequire = (name) => {
    if (name in replacements && replacements[name] !== undefined) return replacements[name];
    if (name.startsWith('./') || name.startsWith('../')) {
      const dir = file.replace(/\/[^/]+$/, '');
      const path = `${dir}/${name}.js`.replace(/\/\.\//g, '/');
      return load(path.replace(/\/[^/]+\/\.\.\//g, '/'));
    }
    return require(name);
  };
  new Function('require', 'module', 'exports', code)(mockedRequire, module, module.exports);
  return module.exports;
}

const { configureStore } = require('@reduxjs/toolkit');
const customer = load('redux/slice/customerSlice.js');
const phone = load('utils/phoneValidation.js');

const store = configureStore({
  reducer: { customer: customer.default },
});

const apiConfigFor = (call) => {
  const params = call?.params || {};
  return params.endpoint || call?.url || '';
};

const run = async (label, fn) => {
  try {
    await fn();
    console.log(`  ✓ ${label}`);
  } catch (error) {
    console.error(`  ✗ ${label}\n    ${error.message}`);
    process.exitCode = 1;
  }
};

/* ── phone validation ─────────────────────────────────────────────────────── */
await run('phone: 10-digit local number normalizes', () => {
  assert.equal(phone.normalizeGhanaLocalNumber('0241234567'), '0241234567');
});
await run('phone: 9-digit form gets leading zero', () => {
  assert.equal(phone.normalizeGhanaLocalNumber('241234567'), '0241234567');
});
await run('phone: +233 international form normalizes', () => {
  assert.equal(phone.normalizeGhanaLocalNumber('+233541234567'), '0541234567');
});
await run('phone: 233 international form normalizes', () => {
  assert.equal(phone.normalizeGhanaLocalNumber('233201234567'), '0201234567');
});
await run('phone: invalid numbers rejected', () => {
  assert.equal(phone.normalizeGhanaLocalNumber('0112345678'), '');
  assert.equal(phone.normalizeGhanaLocalNumber('12345'), '');
  assert.equal(phone.normalizeGhanaLocalNumber(''), '');
  assert.equal(phone.normalizeGhanaLocalNumber('abcdefghij'), '');
});
await run('phone: msisdn form for OTP endpoints', () => {
  assert.equal(phone.normalizeGhanaMsisdn('0241234567'), '233241234567');
  assert.equal(phone.normalizeGhanaMsisdn('233241234567'), '233241234567');
});
await run('phone: isValidGhanaNumber', () => {
  assert.equal(phone.isValidGhanaNumber('024 123 4567'), true);
  assert.equal(phone.isValidGhanaNumber('0991234567'), false);
});

/* ── sendRegistrationOtp ──────────────────────────────────────────────────── */
await run('registration OTP: successful send stores otpToken + cooldown', async () => {
  apiPostHandler = async (config) => ({
    data: { success: true, otpToken: 'tok-123', resendCooldownSeconds: 45, message: 'OTP sent' },
  });
  const result = await store.dispatch(customer.sendRegistrationOtp({ msisdn: '233241234567' }));
  assert.equal(result.type, 'customers/sendRegistrationOtp/fulfilled');
  const state = store.getState().customer.registrationOtp;
  assert.equal(state.lastSend.otpToken, 'tok-123');
  assert.equal(state.lastSend.resendCooldownSeconds, 45);
  assert.equal(state.sendError, null);
  assert.ok(apiCalls.some((call) => String(apiConfigFor(call)).includes('Send-MoMo-OTP')), 'OTP send must hit the Lambda OTP endpoint');
});
await run('registration OTP: missing msisdn is rejected', async () => {
  const result = await store.dispatch(customer.sendRegistrationOtp({ msisdn: '' }));
  assert.equal(result.type, 'customers/sendRegistrationOtp/rejected');
  const state = store.getState().customer.registrationOtp;
  assert.match(String(state.sendError), /mobile number/i);
});
await run('registration OTP: rate-limited send surfaces the server message', async () => {
  apiPostHandler = async () => {
    const error = new Error('Request failed with status code 429');
    error.response = { status: 429, data: { message: 'Too many OTP requests. Try again later.', retryAfterSeconds: 90 } };
    throw error;
  };
  const result = await store.dispatch(customer.sendRegistrationOtp({ msisdn: '233241234567' }));
  assert.equal(result.type, 'customers/sendRegistrationOtp/rejected');
  assert.match(String(store.getState().customer.registrationOtp.sendError), /Too many OTP requests/i);
});

/* ── verifyRegistrationOtp ────────────────────────────────────────────────── */
await run('registration OTP: correct code verifies', async () => {
  apiPostHandler = async () => ({
    data: { success: true, verified: true, verifiedAt: '2026-12-24T00:00:00Z' },
  });
  const result = await store.dispatch(customer.verifyRegistrationOtp({
    msisdn: '233241234567', code: '123456', otpToken: 'tok-123',
  }));
  assert.equal(result.type, 'customers/verifyRegistrationOtp/fulfilled');
  assert.equal(store.getState().customer.registrationOtp.lastVerify.verified, true);
});
await run('registration OTP: malformed code is rejected before any API call', async () => {
  const callsBefore = apiCalls.length;
  const result = await store.dispatch(customer.verifyRegistrationOtp({
    msisdn: '233241234567', code: '12345', otpToken: 'tok-123',
  }));
  assert.equal(result.type, 'customers/verifyRegistrationOtp/rejected');
  assert.equal(apiCalls.length, callsBefore);
});
await run('registration OTP: wrong code rejects with attempt feedback', async () => {
  apiPostHandler = async () => ({
    data: { success: false, verified: false, message: 'Invalid code', attemptsRemaining: 2 },
  });
  const result = await store.dispatch(customer.verifyRegistrationOtp({
    msisdn: '233241234567', code: '000000', otpToken: 'tok-123',
  }));
  assert.equal(result.type, 'customers/verifyRegistrationOtp/rejected');
  const payload = result.payload;
  assert.equal(payload.expired, false);
  assert.equal(payload.attemptsRemaining, 2);
  assert.match(String(payload.message), /Invalid code/);
});
await run('registration OTP: expired code reports expired=true', async () => {
  apiPostHandler = async () => ({
    data: { success: false, verified: false, expired: true, message: 'Code expired' },
  });
  const result = await store.dispatch(customer.verifyRegistrationOtp({
    msisdn: '233241234567', code: '654321', otpToken: 'tok-123',
  }));
  assert.equal(result.type, 'customers/verifyRegistrationOtp/rejected');
  assert.equal(result.payload.expired, true);
});
await run('registration OTP: resetRegistrationOtp clears the state', async () => {
  store.dispatch(customer.resetRegistrationOtp());
  const state = store.getState().customer.registrationOtp;
  assert.equal(state.lastSend, null);
  assert.equal(state.lastVerify, null);
  assert.equal(state.sendError, null);
  assert.equal(state.verifying, false);
});

/* ── screen-level guarantees (guest cannot bypass OTP) ────────────────────── */
await run('guest sign-up is gated by the same OTP flow (source check)', () => {
  const auth = readFileSync('screens/account/SignupScreen.js', 'utf8');
  assert.match(auth, /const handleGuest = async \(\) => \{\s*\n\s*if \(!validateGuest\(\)\) return;[\s\S]*?startRegistrationOtp\("guest"\);/);
  // The guest handler must not create an account directly any more.
  assert.doesNotMatch(auth, /const handleGuest[\s\S]{0,600}createCustomer/);
  // Account creation is only reachable through OTP verification.
  assert.doesNotMatch(auth, /dispatch\(createCustomer\([\s\S]{0,200}\)\.unwrap\(\)\);\s*\n\s*const \{ code, message \}[\s\S]{0,200}if \(code === "2"\)[\s\S]{0,200}setSuccessRedirect\(\{ show: true, title: "Account created!"/);
});
await run('account creation payload marks verified phone (source check)', () => {
  const auth = readFileSync('screens/account/SignupScreen.js', 'utf8');
  assert.ok(auth.includes('phoneVerified: true'), 'created accounts must record OTP verification');
  assert.ok(auth.includes('verificationMethod: "otp"'));
});

console.log(process.exitCode ? '\nRegistration OTP tests FAILED' : '\nRegistration OTP tests passed.');

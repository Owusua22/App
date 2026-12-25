// Offline behavioural tests for the reliable payment → order dispatch
// pipeline (utils/paymentDispatch.js). No live Franko backend calls are made.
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

/* Mocks for the slice dependencies of paymentDispatch */
const callCounts = { validateCart: 0, checkOutOrder: 0, updateOrderDelivery: 0, checkTransactionStatus: 0 };

const GATEWAY_SUCCESS = { responseCode: '01', responseMessage: 'successfully processed transaction' };
const GATEWAY_PENDING = { responseCode: '03', responseMessage: 'Transaction is processing, pending approval' };
const GATEWAY_FAILED = { responseCode: '02', responseMessage: 'Transaction failed' };

let gatewayResponse = GATEWAY_SUCCESS;
let validateCartResponse = { responseCode: '1', responseMessage: 'Cart validated' };
let checkOutOrderResponse = { responseCode: '1', responseMessage: 'Order created' };
let deliveryResponse = { responseCode: '1', responseMessage: 'Delivery updated' };

const orderSliceMock = {
  validateCart: (arg) => async () => { callCounts.validateCart += 1; return validateCartResponse; },
  checkOutOrder: (payload) => async () => { callCounts.checkOutOrder += 1; return checkOutOrderResponse; },
  updateOrderDelivery: (payload) => async () => { callCounts.updateOrderDelivery += 1; return deliveryResponse; },
  getResponseMeta: (data) => {
    const code = String(data?.responseCode ?? data?.code ?? '').trim();
    const lower = String(data?.responseMessage ?? '').toLowerCase();
    return { code, rawMessage: String(data?.responseMessage ?? ''), isFailure: code === '0' || lower.includes('datareader') };
  },
};
const paymentSliceMock = {
  checkTransactionStatus: ({ refNo }) => async () => {
    callCounts.checkTransactionStatus += 1;
    return gatewayResponse;
  },
};

const replacements = {
  '@react-native-async-storage/async-storage': memory,
  '../redux/slice/orderSlice': orderSliceMock,
  '../redux/slice/paymentSlice': paymentSliceMock,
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
    if (name in replacements) return replacements[name];
    if (name.startsWith('./')) return load(`utils/${name.slice(2)}.js`.replace(/\/\.\//g, '/'));
    return require(name);
  };
  new Function('require', 'module', 'exports', code)(mockedRequire, module, module.exports);
  return module.exports;
}

const dispatchModule = load('utils/paymentDispatch.js');

// RTK store dispatch returns a promise with .unwrap() for thunks — mirror that.
const noopDispatch = (thunk) => {
  const result = thunk(async () => {}, () => ({}));
  result.unwrap = () => result;
  return result;
};

let orderIdSequence = 100;
const buildArgs = () => {
  const orderId = `APP-${++orderIdSequence}-${orderIdSequence}`;
  return {
  orderId,
  checkout: {
    Cartid: 'CART-1', customerId: 'CUST-1', orderCode: orderId,
    PaymentMode: 'Mobile Money', totalAmount: 250,
    recipientName: 'Kofi Mensah', recipientContactNumber: '0241234567',
    orderNote: 'N/A', orderDate: '2026-12-24T00:00:00Z', items: [],
  },
  address: {
    orderCode: orderId, address: 'East Legon, Greater Accra',
    Customerid: 'CUST-1', recipientName: 'Kofi Mensah',
    recipientContactNumber: '0241234567', orderNote: 'N/A',
    region: 'Greater Accra', deliveryFee: 0, geoLocation: '5.6,-0.19',
  } };
};

const resetAll = async () => {
  await memory.multiRemove([...storage.keys()]);
  callCounts.validateCart = 0;
  callCounts.checkOutOrder = 0;
  callCounts.updateOrderDelivery = 0;
  callCounts.checkTransactionStatus = 0;
  gatewayResponse = GATEWAY_SUCCESS;
  validateCartResponse = { responseCode: '1', responseMessage: 'Cart validated' };
  checkOutOrderResponse = { responseCode: '1', responseMessage: 'Order created' };
  deliveryResponse = { responseCode: '1', responseMessage: 'Delivery updated' };
};

const run = async (label, fn) => {
  try {
    await resetAll();
    await fn();
    console.log(`  ✓ ${label}`);
  } catch (error) {
    console.error(`  ✗ ${label}\n    ${error.message}`);
    process.exitCode = 1;
  }
};

await run('verified payment → cart validated, order created, delivery updated, cleaned up', async () => {
  let cleaned = false;
  const args = buildArgs();
  const result = await dispatchModule.dispatchPaidOrder({
    ...args, dispatch: noopDispatch, verifyPayment: true,
    cleanup: async () => { cleaned = true; },
  });
  assert.equal(result.dispatched, true);
  assert.equal(callCounts.checkTransactionStatus, 1, 'gateway must be consulted before dispatch');
  assert.equal(callCounts.validateCart, 1);
  assert.equal(callCounts.checkOutOrder, 1);
  assert.equal(callCounts.updateOrderDelivery, 1);
  assert.equal(cleaned, true);
  assert.ok(await dispatchModule.isOrderAlreadyDispatched(args.orderId), 'dispatched orders are persisted');
  const pending = await dispatchModule.readPendingPaidOrder();
  assert.equal(pending, null, 'pending intent cleared after successful dispatch');
});

await run('pending gateway status does NOT dispatch the order', async () => {
  gatewayResponse = GATEWAY_PENDING;
  const result = await dispatchModule.dispatchPaidOrder({ ...buildArgs(), dispatch: noopDispatch, verifyPayment: true });
  assert.equal(result.dispatched, false);
  assert.equal(result.outcome, 'pending');
  assert.equal(callCounts.checkOutOrder, 0, 'no order while payment is unconfirmed');
  assert.equal(callCounts.updateOrderDelivery, 0);
});

await run('failed gateway status does NOT dispatch and is logged', async () => {
  gatewayResponse = GATEWAY_FAILED;
  const result = await dispatchModule.dispatchPaidOrder({ ...buildArgs(), dispatch: noopDispatch, verifyPayment: true });
  assert.equal(result.dispatched, false);
  assert.equal(result.outcome, 'failed');
  assert.equal(callCounts.checkOutOrder, 0);
  const log = await dispatchModule.readDispatchFailureLog();
  assert.ok(log.length >= 1);
  assert.match(log.at(-1).message, /dispatch withheld|did not confirm/i);
});

await run('duplicate payment callbacks cannot dispatch twice', async () => {
  const args = buildArgs();
  const first = await dispatchModule.dispatchPaidOrder({ ...args, dispatch: noopDispatch, verifyPayment: true });
  assert.equal(first.dispatched, true);
  // Simulate a duplicate confirmation arriving (e.g. second callback, remount).
  const second = await dispatchModule.dispatchPaidOrder({ ...args, dispatch: noopDispatch, verifyPayment: true });
  assert.equal(second.dispatched, true);
  assert.equal(second.alreadyDispatched, true);
  assert.equal(callCounts.checkOutOrder, 1, 'order creation is idempotent per order code');
  assert.equal(callCounts.updateOrderDelivery, 1, 'delivery update runs once only');
});

await run('order-creation failures are retried (3 attempts) then logged', async () => {
  checkOutOrderResponse = { responseCode: '0', responseMessage: 'temporary backend issue' };
  await assert.rejects(
    () => dispatchModule.dispatchPaidOrder({ ...buildArgs(), dispatch: noopDispatch, verifyPayment: false }),
    /temporary backend issue/i
  );
  assert.equal(callCounts.checkOutOrder, 3, 'exactly MAX_STEP_ATTEMPTS tries');
  assert.equal(callCounts.updateOrderDelivery, 0, 'delivery never runs without a created order');
  const log = await dispatchModule.readDispatchFailureLog();
  assert.ok(log.some((entry) => entry.stage === 'create-order'));
});

await run('price-update rejection fails fast (no useless retries)', async () => {
  validateCartResponse = { responseCode: '0', responseMessage: 'DataReader: transaction failed' };
  await assert.rejects(
    () => dispatchModule.dispatchPaidOrder({ ...buildArgs(), dispatch: noopDispatch, verifyPayment: false }),
    /prices have been updated/i
  );
  assert.equal(callCounts.validateCart, 1, 'non-retryable rejection must not be retried');
  assert.equal(callCounts.checkOutOrder, 0);
});

await run('payment intent recorded for Mobile Money before prompting', async () => {
  const args = buildArgs();
  await dispatchModule.recordPaymentIntent({ ...args, paymentMode: 'Mobile Money', customerId: 'CUST-1' });
  const pending = await dispatchModule.readPendingPaidOrder();
  assert.equal(pending.orderId, args.orderId);
  assert.equal(pending.paymentMode, 'Mobile Money');
  assert.equal(pending.cartId, 'CART-1');
});
await run('no intent recorded for Cash on Delivery orders', async () => {
  const args = buildArgs();
  await dispatchModule.recordPaymentIntent({ ...args, paymentMode: 'Cash on Delivery', customerId: 'CUST-1' });
  assert.equal(await dispatchModule.readPendingPaidOrder(), null);
});

await run('startup recovery dispatches an interrupted paid order', async () => {
  const args = buildArgs();
  await dispatchModule.recordPaymentIntent({ ...args, paymentMode: 'Mobile Money', customerId: 'CUST-1' });
  let cleaned = false;
  const recovery = await dispatchModule.recoverPendingPaidOrder({
    dispatch: noopDispatch,
    cleanup: async () => { cleaned = true; },
  });
  assert.equal(recovery.recovered, true);
  assert.equal(callCounts.checkOutOrder, 1);
  assert.equal(cleaned, true);
  assert.equal(await dispatchModule.readPendingPaidOrder(), null);
});

await run('recovery keeps the intent while the gateway still reports pending', async () => {
  gatewayResponse = GATEWAY_PENDING;
  const args = buildArgs();
  await dispatchModule.recordPaymentIntent({ ...args, paymentMode: 'Mobile Money', customerId: 'CUST-1' });
  const recovery = await dispatchModule.recoverPendingPaidOrder({ dispatch: noopDispatch });
  assert.equal(recovery.recovered, false);
  assert.equal(recovery.outcome, 'pending');
  assert.notEqual(await dispatchModule.readPendingPaidOrder(), null, 'intent kept for the next launch');
});

await run('recovery clears the intent when the payment actually failed', async () => {
  gatewayResponse = GATEWAY_FAILED;
  const args = buildArgs();
  await dispatchModule.recordPaymentIntent({ ...args, paymentMode: 'Mobile Money', customerId: 'CUST-1' });
  const recovery = await dispatchModule.recoverPendingPaidOrder({ dispatch: noopDispatch });
  assert.equal(recovery.outcome, 'failed');
  assert.equal(await dispatchModule.readPendingPaidOrder(), null);
  assert.equal(callCounts.checkOutOrder, 0, 'failed payments never dispatch');
});

await run('recovery without a pending intent does nothing (no API calls)', async () => {
  const recovery = await dispatchModule.recoverPendingPaidOrder({ dispatch: noopDispatch });
  assert.equal(recovery.recovered, false);
  assert.equal(callCounts.checkTransactionStatus, 0);
  assert.equal(callCounts.checkOutOrder, 0);
});

await run('expired intents are cleared, not dispatched', async () => {
  const args = buildArgs();
  await dispatchModule.recordPaymentIntent({ ...args, paymentMode: 'Mobile Money', customerId: 'CUST-1' });
  const pending = JSON.parse(storage.get('pendingPaidOrder'));
  pending.recordedAt = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
  storage.set('pendingPaidOrder', JSON.stringify(pending));
  const recovery = await dispatchModule.recoverPendingPaidOrder({ dispatch: noopDispatch });
  assert.equal(recovery.recovered, false);
  assert.equal(await dispatchModule.readPendingPaidOrder(), null);
  assert.equal(callCounts.checkOutOrder, 0);
});

await run('recovery of an already-dispatched order clears the stale intent', async () => {
  const args = buildArgs();
  await dispatchModule.dispatchPaidOrder({ ...args, dispatch: noopDispatch, verifyPayment: false });
  await memory.setItem('pendingPaidOrder', JSON.stringify({ orderId: args.orderId, paymentMode: 'Mobile Money', recordedAt: new Date().toISOString() }));
  const recovery = await dispatchModule.recoverPendingPaidOrder({ dispatch: noopDispatch });
  assert.equal(recovery.recovered, false);
  assert.equal(await dispatchModule.readPendingPaidOrder(), null);
  assert.equal(callCounts.checkOutOrder, 1, 'no second dispatch');
});

await run('checkout screen delegates paid dispatch to the shared pipeline', () => {
  const checkout = readFileSync('screens/orders/CheckoutScreen.js', 'utf8');
  assert.ok(checkout.includes('dispatchPaidOrder'), 'CheckoutScreen must use dispatchPaidOrder');
  assert.ok(checkout.includes('verifyPayment: Boolean(paid) && !current.gatewayVerified'));
  assert.doesNotMatch(checkout, /dispatch\(checkOutOrder\(/, 'raw order creation is only allowed inside the pipeline');
});
await run('payment help screen delegates to the shared pipeline with verification', () => {
  const help = readFileSync('screens/orders/PaymentHelpScreen.js', 'utf8');
  assert.ok(help.includes('dispatchPaidOrder'));
  assert.ok(help.includes('verifyPayment: true'));
});

console.log(process.exitCode ? '\nPayment dispatch tests FAILED' : '\nPayment dispatch tests passed.');

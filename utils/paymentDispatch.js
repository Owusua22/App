// utils/paymentDispatch.js
// ─────────────────────────────────────────────────────────────────────────────
// Reliable payment → order-dispatch pipeline for the Franko mobile app.
//
// Guarantees implemented here (and reused by CheckoutScreen,
// PaymentHelpScreen and the startup recovery path):
//
//   • Payment is confirmed through the trusted gateway status check
//     (/PaymentPrompt/CheckTransactionStatus) — never from a frontend
//     success message — before a paid order is created.
//   • Every verified successful payment is dispatched through the existing
//     fulfilment flow: ValidateCart → CheckOutDbCart → OrderDeliveryUpdate.
//   • The paid-order intent is persisted BEFORE the payment prompt is sent,
//     so a crash/kill between payment and dispatch is recovered on the next
//     launch (recoverPendingPaidOrder).
//   • Dispatch is idempotent: dispatched order codes are persisted and every
//     dispatch path checks them first, so duplicate payment callbacks,
//     re-mounts or repeated confirmations cannot create duplicate orders or
//     duplicate dispatch operations.
//   • Failed dispatch attempts are logged (bounded, safe fields only) and
//     retried with exponential backoff; non-retryable price-update
//     rejections fail fast.
//   • Pending / failed / unverified payments never reach the dispatch flow.
// ─────────────────────────────────────────────────────────────────────────────

import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  assertOrderAccepted,
  assertOrderDetails,
  paymentOutcome,
} from "./checkoutFlow";
import {
  checkOutOrder,
  getResponseMeta,
  updateOrderDelivery,
  validateCart,
} from "../redux/slice/orderSlice";
import { checkTransactionStatus } from "../redux/slice/paymentSlice";

export const PENDING_PAID_ORDER_KEY = "pendingPaidOrder";
export const DISPATCHED_ORDERS_KEY = "dispatchedPaidOrders";
export const DISPATCH_FAILURE_LOG_KEY = "dispatchFailureLog";

export const DISPATCH_STAGES = {
  VERIFY_PAYMENT: "verify-payment",
  VALIDATE_CART: "validate-cart",
  CREATE_ORDER: "create-order",
  UPDATE_DELIVERY: "update-delivery",
};

const MAX_STEP_ATTEMPTS = 3;
const BASE_STEP_DELAY_MS = 1000;
const MAX_FAILURE_LOG_ENTRIES = 20;
const MAX_DISPATCHED_RECORDS = 50;
/** Pending intents older than this are expired instead of retried forever. */
export const PENDING_INTENT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/* ── small helpers ────────────────────────────────────────────────────────── */

const readJSON = async (key, fallback) => {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (raw == null || raw === "") return fallback;
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
};

const writeJSON = async (key, value) => {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* persistence is best-effort; the in-memory guards still apply */
  }
};

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const messageFromError = (error, fallback) => {
  if (typeof error === "string") return error;
  return (
    error?.message ??
    error?.rawMessage ??
    error?.raw?.message ??
    error?.response?.data?.message ??
    fallback
  );
};

const isPriceUpdateError = (error) => {
  const value = typeof error === "string" ? error : messageFromError(error, "");
  return Boolean(
    error?.isPriceUpdate ||
      error?.isCheckoutFailure ||
      String(value || "")
        .toLowerCase()
        .includes("datareader") ||
      String(value || "")
        .toLowerCase()
        .includes("transaction failed") ||
      String(value || "").toLowerCase().includes("prices have been updated")
  );
};

/* ── in-memory idempotency guard (fast path; AsyncStorage is the source of truth) ── */
const dispatchedInMemory = new Set();

/* ── dispatched-orders registry ───────────────────────────────────────────── */

export const isOrderAlreadyDispatched = async (orderId) => {
  if (!orderId) return false;
  if (dispatchedInMemory.has(String(orderId))) return true;
  const records = await readJSON(DISPATCHED_ORDERS_KEY, []);
  const list = Array.isArray(records) ? records : [];
  const hit = list.some((record) => String(record?.orderId) === String(orderId));
  if (hit) dispatchedInMemory.add(String(orderId));
  return hit;
};

export const markOrderDispatched = async (orderId, { paymentMode } = {}) => {
  if (!orderId) return;
  const key = String(orderId);
  dispatchedInMemory.add(key);
  const records = await readJSON(DISPATCHED_ORDERS_KEY, []);
  const list = Array.isArray(records) ? records : [];
  list.push({
    orderId: key,
    paymentMode: paymentMode || "",
    dispatchedAt: new Date().toISOString(),
  });
  await writeJSON(DISPATCHED_ORDERS_KEY, list.slice(-MAX_DISPATCHED_RECORDS));
  // The intent is fulfilled — clear it so recovery does not run again.
  await clearPendingPaidOrder(key);
};

/* ── payment intent persisted before the payment prompt ───────────────────── */

export const recordPaymentIntent = async ({
  orderId,
  checkout,
  address,
  paymentMode,
  customerId,
}) => {
  if (!orderId || paymentMode !== "Mobile Money") return;
  await writeJSON(PENDING_PAID_ORDER_KEY, {
    orderId: String(orderId),
    checkout: checkout || null,
    address: address || null,
    cartId: checkout?.Cartid || "",
    paymentMode,
    customerId: customerId || "",
    recordedAt: new Date().toISOString(),
    attempts: 0,
  });
};

export const readPendingPaidOrder = () => readJSON(PENDING_PAID_ORDER_KEY, null);

export const clearPendingPaidOrder = async (orderId = null) => {
  if (!orderId) {
    await AsyncStorage.removeItem(PENDING_PAID_ORDER_KEY).catch(() => {});
    return;
  }
  const pending = await readPendingPaidOrder();
  if (pending && String(pending.orderId) === String(orderId)) {
    await AsyncStorage.removeItem(PENDING_PAID_ORDER_KEY).catch(() => {});
  }
};

/* ── dispatch failure log (bounded, safe fields only) ─────────────────────── */

export const logDispatchFailure = async ({ orderId, stage, message }) => {
  const entry = {
    orderId: String(orderId || ""),
    stage: String(stage || ""),
    message: String(message || "").slice(0, 300),
    at: new Date().toISOString(),
  };
  console.warn(
    `[PaymentDispatch] ${entry.stage} failed for ${entry.orderId}: ${entry.message}`
  );
  const log = await readJSON(DISPATCH_FAILURE_LOG_KEY, []);
  const list = Array.isArray(log) ? log : [];
  list.push(entry);
  await writeJSON(DISPATCH_FAILURE_LOG_KEY, list.slice(-MAX_FAILURE_LOG_ENTRIES));
};

export const readDispatchFailureLog = () => readJSON(DISPATCH_FAILURE_LOG_KEY, []);

/* ── trusted payment verification ─────────────────────────────────────────── */

/**
 * Confirms payment through the gateway's own transaction-status endpoint.
 * Returns { verified, outcome, response } — `verified` is true only when the
 * gateway reports a completed, successful transaction.
 */
export const verifyPaymentWithGateway = async (dispatch, refNo) => {
  if (!refNo) return { verified: false, outcome: "failed", response: null };
  const response = await dispatch(checkTransactionStatus({ refNo })).unwrap();
  const outcome = paymentOutcome(response);
  return { verified: outcome === "success", outcome, response };
};

/* ── retry wrapper (mirrors PaymentHelpScreen's retry, plus non-retryables) ── */

const runStepWithRetry = async (label, fn, { onAttempt } = {}) => {
  let lastError;
  for (let attempt = 1; attempt <= MAX_STEP_ATTEMPTS; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      onAttempt?.(label, attempt, error);
      if (isPriceUpdateError(error)) throw error; // cart-level rejection: retrying cannot help
      if (error?.authExpired) throw error;
      if (attempt < MAX_STEP_ATTEMPTS) {
        await delay(BASE_STEP_DELAY_MS * Math.pow(2, attempt - 1));
      }
    }
  }
  throw lastError;
};

/* ── the dispatch pipeline ────────────────────────────────────────────────── */

/**
 * Dispatches a PAID order through the existing fulfilment endpoints.
 *
 * @param {object} args
 * @param {Function} args.dispatch        Redux dispatch.
 * @param {string}   args.orderId         Client order code (APP-xxx-xxx) used as refNo.
 * @param {object}   args.checkout        CheckOutDbCart payload (see buildOrderDetails).
 * @param {object}   args.address         OrderDeliveryUpdate payload.
 * @param {boolean}  [args.verifyPayment] When true, confirm payment via the
 *                                        gateway BEFORE creating the order.
 * @param {Function} [args.onStage]       Progress callback ({ stage, attempt }).
 * @param {Function} [args.cleanup]       Called after a successful dispatch
 *                                        (cart clearing, draft removal…).
 * @returns {{ dispatched: boolean, alreadyDispatched?: boolean, outcome?: string }}
 * @throws when dispatch is impossible after retries — the caller keeps the
 *         pending intent so recovery can run again later.
 */
export const dispatchPaidOrder = async ({
  dispatch,
  orderId,
  checkout,
  address,
  verifyPayment = false,
  onStage,
  cleanup,
} = {}) => {
  if (!orderId) throw new Error("Order reference is missing.");
  if (!checkout || !address) throw new Error("Order details are missing.");

  // Idempotency: a duplicate payment callback / repeated confirmation must
  // never create a second order or run fulfilment twice.
  if (await isOrderAlreadyDispatched(orderId)) {
    return { dispatched: true, alreadyDispatched: true };
  }

  // 1) Trusted payment verification (never trust the frontend success screen).
  if (verifyPayment) {
    onStage?.({ stage: DISPATCH_STAGES.VERIFY_PAYMENT, attempt: 1 });
    const { verified, outcome } = await verifyPaymentWithGateway(dispatch, orderId);
    if (!verified) {
      await logDispatchFailure({
        orderId,
        stage: DISPATCH_STAGES.VERIFY_PAYMENT,
        message: `Gateway did not confirm payment (outcome: ${outcome || "unknown"}). Order dispatch withheld.`,
      });
      return { dispatched: false, outcome: outcome || "pending" };
    }
  }

  // 2) Cart validation — rejects stale prices before the order is created.
  onStage?.({ stage: DISPATCH_STAGES.VALIDATE_CART, attempt: 1 });
  const cartId = checkout?.Cartid;
  const validation = await runStepWithRetry(
    DISPATCH_STAGES.VALIDATE_CART,
    async () => {
      if (!cartId) throw new Error("The cart reference is missing. Please contact support.");
      const result = await dispatch(validateCart({ cartId })).unwrap();
      const meta = getResponseMeta(result);
      if (meta.code === "0") {
        const priceError = new Error(
          "Heads up! Prices have been updated. Your cart has been cleared to reflect the latest prices. Please add your items again and place your order."
        );
        priceError.isPriceUpdate = true;
        throw priceError;
      }
      if (meta.code !== "1") {
        throw new Error(meta.rawMessage || "Could not validate the cart for this order.");
      }
      return result;
    },
    { onAttempt: (stage, attempt) => onStage?.({ stage, attempt }) }
  ).catch(async (error) => {
    await logDispatchFailure({ orderId, stage: DISPATCH_STAGES.VALIDATE_CART, message: messageFromError(error, "Cart validation failed.") });
    throw error;
  });

  // 3) Create the order (CheckOutDbCart) with retries.
  assertOrderDetails(checkout, address);
  onStage?.({ stage: DISPATCH_STAGES.CREATE_ORDER, attempt: 1 });
  await runStepWithRetry(
    DISPATCH_STAGES.CREATE_ORDER,
    async () => {
      const result = await dispatch(checkOutOrder(checkout)).unwrap();
      assertOrderAccepted(result);
      return result;
    },
    { onAttempt: (stage, attempt) => onStage?.({ stage, attempt }) }
  ).catch(async (error) => {
    await logDispatchFailure({ orderId, stage: DISPATCH_STAGES.CREATE_ORDER, message: messageFromError(error, "Order creation failed.") });
    throw error;
  });

  // 4) Attach delivery details (OrderDeliveryUpdate) with retries.
  onStage?.({ stage: DISPATCH_STAGES.UPDATE_DELIVERY, attempt: 1 });
  await runStepWithRetry(
    DISPATCH_STAGES.UPDATE_DELIVERY,
    async () => {
      const result = await dispatch(updateOrderDelivery(address)).unwrap();
      assertOrderAccepted(result);
      return result;
    },
    { onAttempt: (stage, attempt) => onStage?.({ stage, attempt }) }
  ).catch(async (error) => {
    await logDispatchFailure({ orderId, stage: DISPATCH_STAGES.UPDATE_DELIVERY, message: messageFromError(error, "Delivery update failed.") });
    throw error;
  });

  // 5) Success — register idempotency, clear the pending intent, cleanup.
  await markOrderDispatched(orderId, { paymentMode: checkout?.PaymentMode });
  if (typeof cleanup === "function") await cleanup();

  return { dispatched: true };
};

/* ── startup recovery ─────────────────────────────────────────────────────── */

/**
 * Recovers a paid order whose dispatch was interrupted (crash, kill, lost
 * connection) between payment confirmation and order creation.
 *
 * Only call this when the customer session is available — dispatch needs the
 * same authenticated API context as checkout. Safe to call on every launch:
 * without a pending intent it does nothing (no unnecessary API calls).
 *
 * @returns {Promise<{ recovered: boolean, outcome?: string, orderId?: string }>}
 */
export const recoverPendingPaidOrder = async ({ dispatch, cleanup } = {}) => {
  const pending = await readPendingPaidOrder();
  if (!pending?.orderId) return { recovered: false };

  const orderId = String(pending.orderId);

  // Already dispatched (e.g. recovery ran but the app died before cleanup)?
  if (await isOrderAlreadyDispatched(orderId)) {
    await clearPendingPaidOrder(orderId);
    return { recovered: false, orderId };
  }

  // Expired intent — payment windows are minutes, not days. Log and clear.
  const recordedAt = Date.parse(pending.recordedAt || "");
  if (Number.isFinite(recordedAt) && Date.now() - recordedAt > PENDING_INTENT_TTL_MS) {
    await logDispatchFailure({ orderId, stage: "recovery", message: "Pending paid-order intent expired after 7 days." });
    await clearPendingPaidOrder(orderId);
    return { recovered: false, orderId };
  }

  try {
    const result = await dispatchPaidOrder({
      dispatch,
      orderId,
      checkout: pending.checkout,
      address: pending.address,
      verifyPayment: pending.paymentMode === "Mobile Money",
      cleanup,
    });
    if (result.dispatched) return { recovered: true, orderId };
    if (result.outcome === "failed") {
      // Gateway confirms the payment failed/declined: nothing to dispatch.
      await logDispatchFailure({ orderId, stage: "recovery", message: "Gateway reported the payment failed; pending intent cleared." });
      await clearPendingPaidOrder(orderId);
      return { recovered: false, outcome: "failed", orderId };
    }
    // Still pending at the gateway — keep the intent for the next launch.
    return { recovered: false, outcome: "pending", orderId };
  } catch (error) {
    // Keep the intent; bump the attempt counter for observability.
    await logDispatchFailure({
      orderId,
      stage: "recovery",
      message: messageFromError(error, "Recovery dispatch failed."),
    });
    const attempts = Number(pending.attempts) || 0;
    await writeJSON(PENDING_PAID_ORDER_KEY, { ...pending, attempts: attempts + 1 });
    return { recovered: false, outcome: "error", orderId };
  }
};

export default {
  DISPATCH_STAGES,
  PENDING_PAID_ORDER_KEY,
  DISPATCHED_ORDERS_KEY,
  DISPATCH_FAILURE_LOG_KEY,
  PENDING_INTENT_TTL_MS,
  recordPaymentIntent,
  readPendingPaidOrder,
  clearPendingPaidOrder,
  isOrderAlreadyDispatched,
  markOrderDispatched,
  logDispatchFailure,
  readDispatchFailureLog,
  verifyPaymentWithGateway,
  dispatchPaidOrder,
  recoverPendingPaidOrder,
};

// utils/checkoutFlow.js
// ─────────────────────────────────────────────────────────────────────────────
// React Native port of the web `utils/checkoutFlow.mjs` used by CheckoutShared.
// Pure helpers are identical to web; storage helpers use AsyncStorage instead
// of localStorage (web is synchronous, RN storage is async).
//
// Lambda contract (see Lambda index.mjs):
//   POST ?endpoint=/Payment/Send-MoMo-OTP   { msisdn } -> { otpToken, resendCooldownSeconds, ... }
//   POST ?endpoint=/Payment/Verify-MoMo-OTP { msisdn, code, otpToken, otpTokens } -> { verified, verifiedAt, ... }
//   POST ?endpoint=/PaymentPrompt/ValidateAccount { msisdn, network } -> { responseCode, responseMessage, name? }
//   POST ?endpoint=/PaymentPrompt/DebitCustomer { refNo, msisdn, amount, network, narration }
//   POST ?endpoint=/PaymentPrompt/CheckTransactionStatus { refNo }
// ─────────────────────────────────────────────────────────────────────────────

import AsyncStorage from "@react-native-async-storage/async-storage";

/* ── Storage keys (RN equivalents of web localStorage keys) ─────────────── */
export const VERIFIED_MOMO_KEY = "verifiedMoMoNumbers";
const DRAFT_KEYS = [
  "checkoutDetails",
  "orderAddressDetails",
  "orderDeliveryDetails",
  "pendingOrderId",
];

/* ── paymentOutcome ─────────────────────────────────────────────────────────
 * Exact port of Lambda `evaluatePaymentOutcome` (Transflow response helper).
 * Returns 'success' | 'failed' | 'pending'.
 * ───────────────────────────────────────────────────────────────────────── */
export const paymentOutcome = (raw) => {
  let value = raw;
  for (let i = 0; i < 5; i += 1) {
    if (typeof value === "string") {
      try {
        value = JSON.parse(value);
        continue;
      } catch {
        return "pending";
      }
    }
    if (Array.isArray(value)) {
      value = value[0];
      continue;
    }
    if (!value || typeof value !== "object") return "pending";
    if (
      "responseMessage" in value ||
      "ResponseMessage" in value ||
      "responseCode" in value ||
      "ResponseCode" in value
    ) {
      break;
    }
    value = value.payload ?? value.data ?? value.response ?? value.result;
  }
  if (!value || typeof value !== "object") return "pending";
  const text = String(value.responseMessage ?? value.ResponseMessage ?? "")
    .trim()
    .toLowerCase();
  const normalizedText = text.replace(/[.!?]+$/, "").trim();
  const code = String(value.responseCode ?? value.ResponseCode ?? "").trim();
  if (normalizedText === "target_authorization_error") return "failed";
  if (
    normalizedText === "successfully processed transaction" &&
    (code === "" || code === "01" || code === "1")
  ) {
    return "success";
  }
  if (
    /fail(?:ed|ure)?|declin(?:ed|e)?|reject(?:ed)?|cancel(?:led|ed)?|revers(?:ed|al)?|unsuccessful|insufficient funds|expired/.test(
      text
    )
  ) {
    return "failed";
  }
  if (
    /process(?:ing)?|pending|await|initiated|prompt|approval|in progress|queued/.test(
      text
    )
  ) {
    return "pending";
  }
  return "pending";
};

/* ── generateOrderCode ──────────────────────────────────────────────────────
 * Web: generateOrderCode(telecel) -> "APP-xxx-xxx" (or "TEL-..." for telecel).
 * RN has no telecel variant; the flag is kept for parity.
 * ───────────────────────────────────────────────────────────────────────── */
export const generateOrderCode = (telecel = false) => {
  const prefix = telecel ? "TEL" : "APP";
  const a = Math.floor(Math.random() * 900) + 100;
  const b = Math.floor(Math.random() * 900) + 100;
  return `${prefix}-${a}-${b}`;
};

/* ── buildOrderDetails ──────────────────────────────────────────────────────
 * Web signature:
 *   buildOrderDetails({ cartId, customerId, orderId, paymentMode, contact,
 *     accountType, subtotal, recipientName, recipientContactNumber, orderNote,
 *     orderDate, address, paymentService })
 *   -> { checkout, delivery }
 *
 * RN extensions (optional, web-compatible defaults):
 *   shipping, serviceCharge — when provided, totalAmount matches the displayed
 *   total (subtotal + shipping + service for MoMo). When omitted,
 *   totalAmount === subtotal, exactly like web.
 * ───────────────────────────────────────────────────────────────────────── */
export const buildOrderDetails = ({
  cartId,
  customerId,
  orderId,
  paymentMode,
  contact,
  accountType,
  subtotal,
  recipientName,
  recipientContactNumber,
  orderNote,
  orderDate,
  address,
  paymentService,
  shipping = 0,
  serviceCharge = 0,
  region = "",
  geoCoordinates = "N/A",
}) => {
  const ship = Number(shipping) || 0;
  const svc = Number(serviceCharge) || 0;
  const totalAmount =
    Number(subtotal) + ship + (paymentMode === "Mobile Money" ? svc : 0);

  const checkout = {
    Cartid: cartId,
    customerId,
    orderCode: orderId,
    PaymentMode: paymentMode,
    PaymentAccountNumber: contact,
    customerAccountType: accountType || "Customer",
    paymentService,
    totalAmount,
    // Delivery fee shown in the checkout UI must equal the amount submitted:
    // the backend re-validates this against the order's region (see
    // docs/BACKEND_API_CHANGES.md).
    deliveryFee: ship,
    deliveryRegion: region || "",
    recipientName,
    recipientContactNumber,
    orderNote: orderNote || "N/A",
    orderDate,
  };

  const delivery = {
    orderCode: orderId,
    address,
    Customerid: customerId,
    recipientName,
    recipientContactNumber,
    orderNote: orderNote || "N/A",
    // Region is stored with the order so dispatch/fulfilment and backend
    // delivery-fee validation use the same region the customer saw.
    region: region || "",
    deliveryFee: ship,
    geoLocation: geoCoordinates || "N/A",
  };

  return { checkout, delivery };
};

/* ── assertOrderDetails ─────────────────────────────────────────────────────
 * Throws when checkout/address drafts are incomplete. Called by postOrder
 * before CheckOutDbCart so a malformed draft never reaches the backend.
 * ───────────────────────────────────────────────────────────────────────── */
export const assertOrderDetails = (checkout, address) => {
  const missing = [];
  if (!checkout?.Cartid) missing.push("cartId");
  if (!checkout?.customerId) missing.push("customerId");
  if (!checkout?.orderCode) missing.push("orderCode");
  if (!checkout?.PaymentMode) missing.push("paymentMode");
  if (!checkout?.recipientName) missing.push("recipientName");
  if (!checkout?.recipientContactNumber) missing.push("recipientContactNumber");
  if (!checkout?.orderDate) missing.push("orderDate");
  if (!address?.orderCode) missing.push("address.orderCode");
  if (!address?.address) missing.push("address.address");
  if (!address?.recipientName) missing.push("address.recipientName");
  if (!address?.recipientContactNumber)
    missing.push("address.recipientContactNumber");
  if (missing.length) {
    throw new Error(
      `Order details are incomplete (missing: ${missing.join(", ")}).`
    );
  }
  return true;
};

/* ── completedOrderRoute ────────────────────────────────────────────────────
 * Web returns a path (e.g. "/order-success"). RN equivalent is the
 * OrderPlacedScreen route name.
 * ───────────────────────────────────────────────────────────────────────── */
export const completedOrderRoute = () => "OrderPlacedScreen";

/* ── assertOrderAccepted ────────────────────────────────────────────────────
 * Throws when the backend explicitly rejects order creation / delivery
 * update. Only explicit failures (responseCode "0" or technical
 * DataReader/transaction-failed messages) throw — empty codes and array
 * payloads (order lists) are treated as accepted, mirroring the backend's
 * HTTP-200 failure convention handled in orderSlice.getResponseMeta.
 * ───────────────────────────────────────────────────────────────────────── */
export const assertOrderAccepted = (result) => {
  if (result == null) throw new Error("Order was not accepted by the server.");
  let value = result;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return true;
    }
  }
  if (Array.isArray(value)) {
    if (!value.length) return true;
    value = value[0];
  }
  if (!value || typeof value !== "object") return true;
  const code = String(
    value.responseCode ?? value.response?.responseCode ?? value.code ?? ""
  ).trim();
  const message = String(
    value.responseMessage ??
      value.response?.responseMessage ??
      value.message ??
      ""
  ).trim();
  const lower = message.toLowerCase();
  if (
    value.success === false ||
    value.accepted === false ||
    code === "0" ||
    lower.includes("datareader") ||
    lower.includes("transaction failed")
  ) {
    throw new Error(message || "Order was not accepted by the server.");
  }
  return true;
};

/* ── removeDraft ────────────────────────────────────────────────────────────
 * Web: removeDraft() clears the localStorage checkout draft.
 * RN: clears the AsyncStorage checkout/address drafts.
 * ───────────────────────────────────────────────────────────────────────── */
export const removeDraft = async () => {
  try {
    await AsyncStorage.multiRemove(DRAFT_KEYS);
  } catch {
    /* storage cleanup is best-effort */
  }
};

/* ── readJSON ───────────────────────────────────────────────────────────────
 * AsyncStorage port of the web localStorage helper. Call with `await` in RN.
 * ───────────────────────────────────────────────────────────────────────── */
export const readJSON = async (key, fallback = null) => {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (raw == null || raw === "") return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
};

/* ── toGhanaMsisdn ──────────────────────────────────────────────────────────
 * Normalize Ghana mobile input (024..., +23324..., 23324..., 24...) to
 * 233XXXXXXXXX. Exact port of Lambda `normalizeGhanaMsisdn`.
 * Returns "" when invalid.
 * ───────────────────────────────────────────────────────────────────────── */
export const toGhanaMsisdn = (rawPhone) => {
  let digits = String(rawPhone || "").replace(/\D/g, "");
  if (digits.startsWith("2330") && digits.length === 13) {
    digits = "233" + digits.slice(4);
  } else if (digits.startsWith("0") && digits.length === 10) {
    digits = "233" + digits.slice(1);
  } else if (digits.length === 9) {
    digits = "233" + digits;
  }
  if (!/^233[25]\d{8}$/.test(digits)) {
    return "";
  }
  return digits;
};

/* ── detectMoMoNetwork ──────────────────────────────────────────────────────
 * Returns { network: 'mtn' | 'vodafone' | 'airteltigo', prefix } or null.
 * Prefixes cover Ghana's current MTN (024/025/053/054/055/059),
 * Vodafone/Telecel (020/050), and AT Money (027/057/026/056) allocations.
 * ───────────────────────────────────────────────────────────────────────── */
const MOMO_PREFIXES = {
  mtn: ["024", "025", "053", "054", "055", "059"],
  vodafone: ["020", "050"],
  airteltigo: ["027", "057", "026", "056"],
};

export const detectMoMoNetwork = (rawNumber) => {
  const cleaned = String(rawNumber || "").replace(/\D/g, "");
  if (!cleaned) return null;
  let local;
  if (cleaned.startsWith("233") && cleaned.length >= 5) {
    local = "0" + cleaned.slice(3);
  } else if (cleaned.startsWith("0")) {
    local = cleaned;
  } else if (cleaned.length === 9) {
    local = "0" + cleaned;
  } else {
    local = cleaned;
  }
  if (local.length < 3) return null;
  const prefix = local.substring(0, 3);
  for (const [network, prefixes] of Object.entries(MOMO_PREFIXES)) {
    if (prefixes.includes(prefix)) return { network, prefix };
  }
  return null;
};

/* ── Verified MoMo numbers (AsyncStorage-backed) ────────────────────────────
 * Web stores verified numbers in localStorage and reads them synchronously.
 * RN keeps an in-memory cache loaded via loadVerifiedMoMoNumbers() so the
 * sync readers (readVerifiedMoMoNumbers / isMoMoNumberVerified) behave
 * identically after the initial async load.
 * ───────────────────────────────────────────────────────────────────────── */
let verifiedCache = {};

export const loadVerifiedMoMoNumbers = async () => {
  try {
    const raw = await AsyncStorage.getItem(VERIFIED_MOMO_KEY);
    if (!raw) {
      verifiedCache = {};
      return verifiedCache;
    }
    const parsed = JSON.parse(raw);
    verifiedCache =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed
        : {};
  } catch {
    verifiedCache = {};
  }
  return verifiedCache;
};

export const readVerifiedMoMoNumbers = () => verifiedCache;

export const isMoMoNumberVerified = (rawNumber) => {
  const msisdn = toGhanaMsisdn(rawNumber);
  if (!msisdn) return false;
  return Boolean(verifiedCache[msisdn]?.verified);
};

export const markMoMoNumberVerified = async (
  rawNumber,
  { verifiedAt, network } = {}
) => {
  const msisdn = toGhanaMsisdn(rawNumber);
  if (!msisdn) return verifiedCache;
  verifiedCache = {
    ...verifiedCache,
    [msisdn]: {
      verified: true,
      verifiedAt: verifiedAt || Date.now(),
      network: network || "",
    },
  };
  try {
    await AsyncStorage.setItem(
      VERIFIED_MOMO_KEY,
      JSON.stringify(verifiedCache)
    );
  } catch {
    /* persistence is best-effort; in-memory cache still applies */
  }
  return verifiedCache;
};

/* ── isValidVerificationCode ──────────────────────────────────────────────── */
export const isValidVerificationCode = (code) =>
  /^\d{6}$/.test(String(code || "").trim());

/* ── isGuestValue ───────────────────────────────────────────────────────────
 * A "guest" value is never a real recipient name or a real address.
 * ───────────────────────────────────────────────────────────────────────── */
export const isGuestValue = (v) =>
  !v ||
  /^\s*guest\b/i.test(String(v)) ||
  /^\s*n\/?a\s*$/i.test(String(v));

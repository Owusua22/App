# Backend API Changes Required by App v70.1.0

**Audience:** Franko Lambda/backend team
**Context:** the mobile app (React Native / Expo) added (a) mandatory OTP registration for all
new users including guest checkout, (b) a reliable payment → dispatch pipeline, and (c) region
awareness for delivery fees and Cash-on-Delivery. This document lists every new field the app now
sends, every endpoint the app now depends on, and what the backend must add or enforce.
**Nothing in this document blocks the current app build** — the app is compatible with today's
API; the marked items are hardening requirements the backend should implement.

Base URL (unchanged): `LAMBDA_BASE_URL` (AWS API Gateway `…/default/FrankoAPI`)
Headers (unchanged): `Identifier: Franko`. Query (unchanged): `?endpoint=…&client=app`;
payment endpoints additionally `&target=payment&PSP=fte`.
**No new environment variables, API keys or third-party accounts are required by the app.**
(BigDataCloud reverse geocoding is called directly from the device on the free client-side
endpoint — the backend must NOT proxy it; server-side calls can return HTTP 402.)

---

## 1. Registration OTP (workstream 2)

### 1.1 What the app does today

* `POST /Payment/Send-MoMo-OTP` — body `{ msisdn }` (`233` + `25|2x|5x` + 7 digits), **no
  `target` query param** (Lambda-direct). Response `{ success, otpToken, resendCooldownSeconds }`.
* `POST /Payment/Verify-MoMo-OTP` — body `{ msisdn, code, otpToken, otpTokens }` (token array,
  newest first, ≤5 entries). Response `{ success, verified }`, `expired`-style failures, and
  `attemptsRemaining` where available.
* Account creation via `POST /Users/Customer-Post` happens **only after** a successful verify —
  there is no guest bypass and no code path that creates the account before verification.

This reuses the payment OTP endpoints and **works end-to-end today**, but couples registration
traffic to payment traffic (shared rate limits, shared audit trail).

### 1.2 REQUIRED: dedicated registration OTP endpoints

Swap-in endpoints with identical request/response contracts, so the app change is a
find-and-replace of two strings:

| Endpoint (add to `/Users/`) | Request | Response |
|---|---|---|
| `POST /Users/Send-Registration-OTP` | `{ msisdn }` | `{ success, otpToken, resendCooldownSeconds }` |
| `POST /Users/Verify-Registration-OTP` | `{ msisdn, code, otpToken, otpTokens? }` | `{ success, verified, expired?, attemptsRemaining?, message? }` |

Backend requirements for these endpoints:

1. **Expiry:** codes expire after ≤10 minutes. Verify must fail with an expiry indication
   (`expired: true` or an "expired" message) so the app can clear stored tokens and force a
   fresh send.
2. **No reuse:** a code (or `otpToken`) that has been verified once must never verify again.
3. **Attempt cap:** reject after 5 failed verify attempts per `otpToken` and invalidate it.
4. **Resend cooldown:** ≥60 seconds between sends per `msisdn`; return the cooldown in
   `resendCooldownSeconds` so the UI matches the server exactly.
5. **Rate limiting:** per-msisdn and per-IP send caps (e.g. 5 sends/hour/msisdn). Respond
   `429` with a JSON body `{ message }` — the app surfaces `error.response.data.message`
   verbatim.
6. **Delivery:** SMS to Ghana numbers (`233…`), 6-digit numeric code.

### 1.3 REQUIRED: record verification on the account

`POST /Users/Customer-Post` — the app now includes two extra fields in the create payload:

```json
{
  "phoneVerified": true,
  "verificationMethod": "otp",
  "...": "existing Customer-Post fields unchanged"
}
```

The backend should persist both (even if only for audit) and ideally **refuse to create an
account with `phoneVerified: true` unless the `otpToken` accompanying that msisdn was actually
verified server-side** (defence in depth; the app never sends `phoneVerified` without a verified
OTP, but the server should not take the field's word for it). Verify endpoints should expose a
"was this msisdn verified in the last N minutes for this otpToken" check to make that possible.

### 1.4 Existing behaviour preserved

* `Customer-Post` response code `"2"` = phone already registered → the app routes the user to
  sign-in. Unchanged.
* `CustomerLogin` / `CustomerRefreshToken` / `GetCustomerById` / `Customer-Status` /
  `UpdateCustomerPasswordByContact` — unchanged, including the `accountStatus "0"`
  forced-password-update modal flow.
* Password reset already uses the MoMo OTP endpoints; it should migrate to the dedicated
  endpoints together with registration.

---

## 2. Payment → order → dispatch (workstream 3)

### 2.1 Flow the app implements

1. `POST /Order/ValidateCart` before payment (existing `responseCode "0"` price-update contract).
2. MoMo: `PaymentPrompt/ValidateAccount` → optional OTP → `PaymentPrompt/DebitCustomer`
   (`refNo` = order code, `amount` = subtotal, `narration` ≤120 chars).
3. The app treats a debit as unconfirmed until `PaymentPrompt/CheckTransactionStatus` returns a
   completed code (`01|1|00|0` + "successfully" message). Polling: one check after ~20s, then
   every 5s within a 60s window, then the user lands on PaymentHelp where an auto-recheck runs at
   120s and a manual recheck is always available.
4. **Only after** a confirmed (or already `gatewayVerified`) payment does the app call
   `CheckOutDbCart` → `OrderDeliveryUpdate`. Unverified/pending payments never create orders.
5. If the app is killed mid-payment, the intent is persisted on-device and replayed at next
   launch: status check → dispatch or cleanup. The device-side pending intent expires after 7 days.

### 2.2 REQUIRED backend hardening

1. **Idempotency on order creation:** `CheckOutDbCart` / `CheckOutLocalStorageCart` must treat
   `orderCode` (the app-generated `APP-xxx-xxx` code, also sent to the gateway as `refNo`) as an
   idempotency key — a repeat call with the same `orderCode` must return the original result
   (HTTP 200, same response shape), never create a second order or a second dispatch entry.
   This is the server-side complement to the app's on-device idempotency registry (duplicate
   callbacks/retries/recoveries must not double-dispatch).
2. **Payment is the source of truth:** the backend must verify with the PSP (or its webhook)
   that a payment succeeded before an order created with `PaymentMode = Mobile Money` is marked
   paid / released to dispatch. The app's status polling is convenience, not the ledger.
3. **Webhooks (recommended):** add a PSP webhook receiver that (a) matches `refNo` → order,
   (b) updates payment status, (c) triggers dispatch for confirmed payments that the app never
   dispatched (e.g. app killed for days). Notify the app via `SalesOrderGet` /
   `OrderLifeCycle-Get` state — no push notification infrastructure is required by this release.
4. **Retry semantics:** the app retries order-creation steps 3× (1s/2s/4s backoff) **only** on
   5xx/network errors; 4xx responses are surfaced, never retried. Keep 4xx meaning "definitive
   rejection" — a 4xx must not leave the request half-applied.
5. **HTTP-200 failures:** existing convention stays — `responseCode: "0"` or a
   `datareader`/"transaction failed" message inside HTTP 200 means failure. New responses must
   keep this shape; the app's `paymentOutcome`/`getResponseMeta` unwraps up to 5 nested layers.
6. **Status endpoint completeness:** `CheckTransactionStatus` must eventually return a terminal
   code for every debit (success/fail) — today a permanently "processing" code would leave the
   app in the PaymentHelp loop indefinitely. If the PSP has a settlement timeout, map it to an
   explicit failure after N hours.

---

## 3. Region rules — server-side enforcement (workstream 5)

The app now sends region data on every order. **The backend must treat these as untrusted input**
and enforce the same rules (the app enforces them client-side for UX, not for security):

```json
// OrderDeliveryUpdate payload additions
{
  "region": "Greater Accra",      // canonical Ghana region name (16 regions, English spellings)
  "deliveryFee": 0,               // the fee shown to the user in checkout UI
  "geoLocation": "5.6037,-0.187", // "lat,lng" when GPS entry was used, otherwise "N/A"
  "...": "existing OrderDeliveryUpdate fields unchanged"
}

// CheckOutDbCart / CheckOutLocalStorageCart payload additions
{
  "deliveryFee": 0,               // must equal the fee validated below
  "deliveryRegion": "Greater Accra"
}
```

Rules to enforce server-side (mirror of `utils/ghanaRegions.js`):

| Region | Delivery fee | Cash on Delivery |
|---|---|---|
| Greater Accra | 0 (FREE) | allowed |
| Ashanti | 0 (FREE) | **not allowed** |
| all others | existing per-town fee config, unchanged | existing config, unchanged |

* If the submitted `deliveryFee` disagrees with the rule/fee table for `region`, reject with
  `responseCode: "0"` and a user-safe message, or correct it and return the corrected fee — do
  not silently accept mismatches.
* If `PaymentMode` is cash and `region` is Ashanti → reject.
* `region` must be one of the 16 canonical regions (`Greater Accra`, `Ashanti`, `Central`,
  `Eastern`, `Western`, `Western North`, `Volta`, `Oti`, `Bono`, `Bono East`, `Ahafo`,
  `Northern`, `North East`, `Savannah`, `Upper East`, `Upper West`); store it on the order
  record — reporting/dispatch depends on it.
* MoMo and all other existing payment methods remain available in every region per existing
  config; no change.

---

## 4. Compatibility summary

| Change | Type | Breaks old app versions? |
|---|---|---|
| Extra fields in order payloads (`region`, `deliveryFee`, `geoLocation`, `deliveryRegion`) | additive | No — backends must ignore unknown fields on old versions |
| `phoneVerified` / `verificationMethod` on Customer-Post | additive | No |
| Dedicated registration OTP endpoints | new endpoints | No — app falls back to MoMo OTP endpoints until they exist |
| Order-creation idempotency by `orderCode` | behaviour | No — strictly reduces duplicates |
| Region-rule enforcement | validation | No — old versions already send valid values for existing regions |

# Final Deliverables — Franko Trading App v70.1.0 (build 700100)

**Date:** 2026-12-24 · **Project:** `franko_App_extracted/franko_App/App` (from Drive file
`1d6CP9oqvT-y8bvzDev6J76Dpl0tNlfvg`) · Original ZIP preserved at `/home/user/franko_app.zip`.

All work was done by inspecting and extending the existing app — no rebuild, no architectural
rewrite. Existing Redux slices, API services, screens, theme and navigation are reused;
sensitive files (`credentials.json`, keystore, certs) were never modified or exposed.

---

## 1. Summary of improvements

### WS1 — ASO (store listing metadata)
* `app.json` name `FrankoTrading` → **`Franko Trading`** and full metadata set prepared for
  manual submission: name 27/30, subtitle 28/30, keyword field 99/100 with Ghana terms
  (`ghana,accra,kumasi,momo`), promo text, descriptions, screenshots checklists.
* Honest keyword strategy: bare "trading" in the US store is owned by finance apps; the plan
  wins brand + `electronics store`/`phones`/`appliances`/Ghana-local queries instead.
  No keyword stuffing; description optimized for conversion + Google Play (indexed there).
* Files: `store/ASO-STRATEGY.md`, `store/app-store-listing.md`, `store/google-play-listing.md`,
  `store/APP-STORE-SUBMISSION.md`. **Submission is manual** (App Store Connect / Play Console).

### WS2 — Mandatory OTP registration for ALL new users (incl. guest)
* Sign-up/guest flow: Ghana phone validation (`utils/phoneValidation.js`) → strong password rules
  → OTP send → 6-digit verify → **only then** `Customer-Post` with `phoneVerified: true,
  verificationMethod: "otp"` → auto sign-in. No guest bypass; no account before verification.
* `redux/slice/customerSlice.js`: `sendRegistrationOtp` / `verifyRegistrationOtp` thunks +
  `registrationOtp` state (token stack ≤5 newest-first, cooldown from server or 60s default,
  attempt feedback, expired-token clearing, server 429 messages surfaced verbatim).
* Uses existing Lambda OTP endpoints (`/Payment/Send-MoMo-OTP` / `Verify-MoMo-OTP`, no
  `target` param) — works today; dedicated `/Users/Send-Registration-OTP` +
  `/Users/Verify-Registration-OTP` are specified for the backend to swap in (same contract).

### WS3 — Payment → dispatch verification
* NEW `utils/paymentDispatch.js` — the single pipeline used by Checkout, PaymentHelp and startup
  recovery: optional **trusted gateway verification** (`CheckTransactionStatus` +
  `paymentOutcome` unwrap) → `ValidateCart` → `CheckOutDbCart` → `OrderDeliveryUpdate`, each
  retried 3× (1s/2s/4s) on 5xx only; price-update rejections fail fast and clear the cart.
* **Idempotency:** on-device registry (`dispatchedPaidOrders`) keyed by order code — duplicate
  confirmations/callbacks/recoveries can never double-create an order or dispatch.
* Payment intent recorded (`pendingPaidOrder`) **before** the MoMo prompt; if the app dies
  mid-payment, `recoverPendingPaidOrder` replays it at next launch (7-day TTL, failed payments
  cleared, never dispatched). Failed attempts logged (bounded 20-entry `dispatchFailureLog`).
* Pending/unverified payments never create orders; poll window 60s (20s initial, 5s interval) →
  PaymentHelp (120s auto re-check + manual "I've Approved").
* `screens/orders/CheckoutScreen.js` rewritten around the pipeline; `PaymentHelpScreen.js`
  simplified to use it; `App.js` recovery → "Order completed" alert → OrderPlacedScreen.

### WS4 — "Use My Current Location"
* NEW `utils/geoLocation.js`: expo-location permission + GPS → BigDataCloud
  `reverse-geocode-client` **directly from the device** (free endpoint, no key, no backend proxy,
  no IP-based fallback). Region **only** from `principalSubdivision` (canonicalized to the 16
  Ghana regions), `countryCode=="GH"` enforced, ~50 m-bucket session cache with explicit
  `force` refresh. Typed failure reasons (`PERMISSION_DENIED`, `GPS_UNAVAILABLE`, `NETWORK`,
  `INVALID_RESPONSE`, `OUTSIDE_GHANA`) — every failure leaves manual entry fully available.
* CheckoutScreen: GPS button → reviewable address fill; denied permission opens the existing
  location modal.

### WS5 — Region rules
* NEW `utils/ghanaRegions.js`: 16 regions + alias canonicalization; **Greater Accra** → fee FREE
  + COD allowed; **Ashanti** → fee FREE + COD NOT available; all other regions keep the existing
  per-town fee/payment config untouched. `applyRegionRulesToFee`, `cashOnDeliveryAllowed`,
  `parseBigDataCloudResponse`.
* Works for GPS-detected AND manual addresses; fee + payment options recalculate immediately on
  every address/region change; checkout fee display equals the fee submitted
  (`deliveryFee`/`deliveryRegion` now on the order payloads; `geoLocation` on delivery).
* Backend enforcement specified (`docs/BACKEND_API_CHANGES.md` §3) — the client-side rules are
  UX, the server must validate (never trust the frontend).
* `components/Locations.js` now exports `GHANA_LOCATION_REGIONS`.

### WS6 — UI/UX
* Franko branding/theme untouched. Checkout shows **FREE DELIVERY** (green) where applicable,
  `N/A` (amber) otherwise, a manual region picker, GPS button with busy state, contextual
  notices (Ashanti no-COD note), loading states and meaningful errors throughout; approval modal
  split from status content (`renderApprovalModal`). No duplicate API calls (session-cached
  geocoding, idempotent dispatch, single poll loop).

---

## 2. File list

**Modified (12)**
`App.js` · `app.json` · `package.json` · `package-lock.json` ·
`components/Locations.js` · `redux/slice/customerSlice.js` ·
`screens/account/SignupScreen.js` · `screens/orders/CheckoutScreen.js` ·
`screens/orders/PaymentHelpScreen.js` · `utils/checkoutFlow.js` ·
`scripts/check-ui.mjs` · `scripts/check-visual-contracts.mjs`

**New (18)**
`utils/ghanaRegions.js` · `utils/geoLocation.js` · `utils/paymentDispatch.js` ·
`utils/phoneValidation.js` ·
`scripts/test-registration-otp.mjs` · `scripts/test-payment-dispatch.mjs` ·
`scripts/test-delivery-regions.mjs` ·
`docs/BACKEND_API_CHANGES.md` · `docs/OTP-SCENARIO-CHECKLIST.md` · `docs/FINAL-DELIVERABLES.md` ·
`store/ASO-STRATEGY.md` · `store/app-store-listing.md` · `store/google-play-listing.md` ·
`store/APP-STORE-SUBMISSION.md` · (plus `docs/` and `store/` directories)

**Dependency added:** `expo-location@~58.0.24` (matches the project's Expo SDK line; `npm ci`
verified — 799 packages). No other dependencies added.

**Version/config:** version 70.1.0, iOS buildNumber 700100, Android versionCode 700100,
`NSLocationWhenInUseUsageDescription` + `expo-location` plugin permission strings,
Android `ACCESS_COARSE_LOCATION`/`ACCESS_FINE_LOCATION`.

---

## 3. Required backend API changes

Full detail in **`docs/BACKEND_API_CHANGES.md`**. Headlines:
1. Dedicated registration OTP endpoints (`/Users/Send-Registration-OTP`,
   `/Users/Verify-Registration-OTP`) with expiry ≤10 min, no code reuse, 5-attempt cap, ≥60s
   resend cooldown, rate limiting with JSON 429 bodies.
2. Persist/refuse-unverified `phoneVerified: true` on `Customer-Post` (server-side OTP check).
3. Order-creation **idempotency keyed by `orderCode`** (duplicate callbacks must not
   double-create/dispatch).
4. Server-side region-rule enforcement (GA/Ashanti free delivery; Ashanti no COD; canonical
   16-region validation; store `region` on orders) — treat client payloads as untrusted.
5. PSP webhook receiver recommended (dispatch orders the app could not dispatch); terminal
   status codes guaranteed eventually; HTTP-200-failure shape preserved.

## 4. Required env vars / third-party configs

* **None added.** No new API keys, no secrets, no hardcoded credentials (constraint honoured).
* BigDataCloud free client endpoint is keyless and called from the device only — do **not**
  proxy server-side (HTTP 402 risk); documented for the backend team.
* `LAMBDA_BASE_URL` / `Identifier: Franko` unchanged. Play privacy-policy URL must exist for the
  location-permission declaration; iOS purpose strings are in the binary via `app.json`.

## 5. Test results

`npm test` — **exit 0, all 9 suites green, no remaining failures**:

| Suite | Result |
|---|---|
| test:screens (40 screens, 502 imports) | PASS |
| test:visual (17 shared-card screens + checkout/account routes) | PASS |
| test:ui (home/checkout/account/cards + 15 catalog screens) | PASS |
| test:auth (401/refresh/storage/transient/startup/stale) | PASS |
| test:registration (17 checks: phone normalization, send/verify/expiry/attempts/reset, guest-gating source checks) | PASS |
| test:dispatch (16 checks: verified→dispatch, pending/failed→no dispatch, duplicate idempotency, 3× retry, price-update fast-fail, intent recording, recovery paths incl. expiry/already-dispatched) | PASS |
| test:delivery (25 checks: canonical regions, GA/Ashanti/other rules, BigDataCloud parsing incl. no-city-as-region/non-GH, GPS pipeline, cache, all typed errors, client-side contract) | PASS |
| test:catalog, test:cart | PASS |
| Metro bundle (`expo export --platform web`) | Exported OK — all imports resolve |

Notes on coverage: unit/behavioural tests run offline against mocked axios/storage/expo-location;
live-SMS, real-gateway and device-GPS behaviour are covered by the scripted checklist
`docs/OTP-SCENARIO-CHECKLIST.md` (owner runs on staging + devices before release). The old
`check-visual-contracts.mjs` "checkOutOrder" contract was updated to the new
`dispatchPaidOrder` architecture; exact-case UI string assertions were kept.

## 6. ASO metadata needing manual submission

Copy-paste values in `store/app-store-listing.md` (iOS) and `store/google-play-listing.md`
(Play); step-by-step in `store/APP-STORE-SUBMISSION.md`. Quick reference (en-US):

* **Name:** `Franko Trading: Electronics`
* **Subtitle:** `Buy Phones, TVs & Appliances`
* **Keywords:** `smartphone,laptop,tablet,fridge,freezer,speaker,gadget,accessory,ghana,accra,kumasi,momo,delivery,deals,fan,pc`
* **Category:** Shopping · promo text, descriptions, screenshots and review notes in the files above.

These go live only when entered in App Store Connect / Play Console (metadata is version-locked
on iOS); no code change can update the listing.

## 7. What remains for the owner

1. `eas build` + staged rollout (checklist §1); verify the location purpose string in the build.
2. Backend items in §3 above (registration OTP swap-in is recommended but not blocking).
3. Run the device checklist (`docs/OTP-SCENARIO-CHECKLIST.md`) on staging.
4. Record baseline ASO ranks, submit metadata, iterate per `store/ASO-STRATEGY.md` §6.

---

## 8. Hotfix — Category screen stuck on "Loading categories..." forever

**Symptom:** the Category screen spins endlessly on some devices, every launch.

**Root cause:** `redux-persist` persisted the `categories` slice *including its transient
`status` flag*. When the app closed while a category request was in flight (up to the 30s
axios timeout — common on slow networks), `status: "loading"` was written to AsyncStorage and
rehydrated on every subsequent launch. `CategoryScreen` only dispatches `fetchCategories` when
`status === "idle"`, so a rehydrated `"loading"` (or a persisted `"failed"`) never recovered.
The same latent risk existed for the persisted `loading` flags of `brands`, `products`, `cart`
and `advertisment`.

**Fix (3 layers, no redesign):**
1. NEW `utils/persistTransforms.js` + `redux/store.js` — a rehydration transform resets all
   transient async flags (`status`/`loading`/`error`) to rest values on every launch. It runs on
   payloads persisted by older versions too, so **already-affected devices heal on first launch
   of the fixed build — no reinstall or clearing app data needed**. A persisted success
   rehydrates as idle (cached list still paints instantly) so the screen always refetches fresh.
2. `redux/slice/categorySlice.js` + `brandSlice.js` — thunks share one in-flight request, so the
   recovery path never duplicates API calls (idempotent dispatches).
3. `screens/shop/CategoryScreen.js` — self-heals a stuck `'loading' + empty list` state by
   dispatching anyway, guards rendering against non-array rehydrates, and adds a "Try again"
   button on the failed state (previously a permanent dead end).

**Tests:** NEW `scripts/test-category-recovery.mjs` (13 checks: transform healing incl.
garbage payloads, dedupe = 1 API call for concurrent dispatches, failure retryability, screen
self-heal + retry source contracts) wired into `npm test` as `test:category`. Full suite:
exit 0, 10/10 suites green. Updated file counts: **14 modified · 19 new**.

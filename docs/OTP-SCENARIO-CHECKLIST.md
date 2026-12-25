# Release Test Scenario Checklist — v70.1.0

Automated coverage: `npm test` (all suites green — see FINAL-DELIVERABLES.md). The device
checklist below covers what automation cannot: live SMS, the real gateway, native GPS.
Run on: physical Android + iOS device, Ghana network (MTN/Telecel/AirtelTigo), staging backend.

## A. Registration OTP (all new users + guest)

| # | Scenario | Steps | Expected |
|---|---|---|---|
| A1 | Correct OTP | Sign up: valid Ghana phone (`024…`/`054…`/`020…`/`027…`), strong password → request code → enter SMS code | "Verify" succeeds → account created → signed in → app entry |
| A2 | Wrong OTP | Enter an invalid code | Inline error "Invalid code" + attempts remaining; account NOT created; resend still available |
| A3 | Expired OTP | Request code, wait past expiry (or force server-side expiry), enter the old code | "This code has expired" + tokens cleared → must request a fresh code; old code unusable |
| A4 | Resend + cooldown | Tap Resend immediately, then after cooldown | Immediately: button disabled with "Resend in Xs" (server `resendCooldownSeconds` honoured); after countdown: new SMS arrives; old code no longer verifies |
| A5 | Rate limiting | Trigger ≥5 sends in an hour (same msisdn) | Server 429 message surfaced verbatim; no crash; cooldown enforced |
| A6 | Guest no-bypass | Home → add to cart → checkout → "Continue as guest" | Guest flow passes through the SAME OTP verification before the account is created; no checkout possible with an unverified phone |
| A7 | Duplicate registration | Sign up with an already-registered phone | `Customer-Post` code "2" → redirected to the Sign-in tab with a friendly message |
| A8 | No account before verify (server) | In backend logs, confirm no `Customer-Post` call occurs between send-OTP and successful verify | Order of calls: Send → Verify(success) → Customer-Post(`phoneVerified: true`) |

## B. Payment → dispatch

| # | Scenario | Steps | Expected |
|---|---|---|---|
| B1 | MoMo success → dispatch | Checkout with MoMo, approve the prompt | Poll confirms → order created (`CheckOutDbCart`) → delivery updated → cart cleared → OrderPlacedScreen; dispatch-flow log shows exactly one order per orderCode |
| B2 | MoMo declined → no order | Decline the MoMo prompt | Checkout cancelled with the gateway's message; NO `CheckOutDbCart` call (backend logs); cart intact |
| B3 | Card success → dispatch | Pay by card (PaymentGateway/PaymentHelp path) | `dispatchPaidOrder(verifyPayment:true)` confirms via `CheckTransactionStatus` before order creation |
| B4 | Pending → help flow, no order | Approve on the phone but let status stay "processing" | After the 60s poll window the app opens PaymentHelp (no order created); the 120s auto-check or "I've Approved" then completes → dispatch exactly once |
| B5 | Delayed confirmation + app kill | Approve, immediately force-kill the app before confirmation | Next launch: recovery alert "Order completed" → OrderPlacedScreen; order exists exactly once; no duplicate on relaunch (repeat kill twice) |
| B6 | Duplicate callbacks idempotent | Re-trigger payment help / re-open the order after success (or replay the backend callback) | Second `dispatchPaidOrder` for the same orderCode is a no-op: no second order, no second delivery update (backend logs show 1 creation) |
| B7 | Backend 5xx during creation | Throttle the backend or use a faulting endpoint | Order creation retried 3× (1s/2s/4s) then failure logged (`dispatchFailureLog`) and the user sees a retryable error — no silent loss |
| B8 | Price update mid-checkout | Change a product price server-side, then attempt checkout | Friendly price-update message, cart cleared, no payment prompt, no order |

## C. Location & region rules

| # | Scenario | Steps | Expected |
|---|---|---|---|
| C1 | GPS → Greater Accra | Stand in Accra, tap "Use My Current Location" | Address + region "Greater Accra" filled from BigDataCloud `principalSubdivision`; fee shows **FREE DELIVERY**; MoMo + Cash both available |
| C2 | GPS → Ashanti | Stand in Kumasi, tap the button | Region "Ashanti"; **FREE DELIVERY**; Cash toggle hidden/disabled with the Ashanti note; MoMo available |
| C3 | GPS → other region (e.g. Central) | Cape Coast, tap the button | Region "Central"; existing town fee/`N/A` config unchanged; payment options per existing config |
| C4 | Manual entry matches GPS rules | Type an Accra town manually; then switch region via the picker | Same fee/COD rules as C1–C3 applied instantly on change; the fee shown equals the fee submitted (verify in backend payload) |
| C5 | Permission denied | Deny location permission, tap the button | Friendly message + the location-selection modal opens; manual entry fully works; no crash, no dead end |
| C6 | GPS unavailable | Airplane mode / no GPS fix | "location unavailable" notice; manual entry works |
| C7 | BigDataCloud down | Block `api.bigdatacloud.net` (or test with network cut after GPS fix) | Clear error notice; no region guessed from GPS alone; manual entry works |
| C8 | Outside Ghana | GPS spoofed abroad | "outside Ghana" message; no Ghana region/fee rules applied |
| C9 | Session cache | Tap the button twice in the same delivery session | Second tap reuses the cached result (no second BigDataCloud call — check logs); explicit re-request forces refresh |

## D. Regression sweep (pre-existing behaviour)

- [ ] Sign-in (existing account), silent refresh, 3-day inactivity logout, 401→refresh→retry.
- [ ] Catalog browsing, search, product detail, cart edits, cart price validation.
- [ ] Password reset via OTP (still uses MoMo OTP endpoints unless migrated).
- [ ] Force-update gate, Tawk chat, NetInfo offline banner.
- [ ] Order history, order lifecycle, cancel order.

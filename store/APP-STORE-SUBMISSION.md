# App Store Submission Checklist — v70.1.0 (build 700100)

Everything in this file is a **manual step** in App Store Connect / Play Console / EAS — code
changes alone never update a listing.

---

## 0. Pre-flight (done in this workspace)

- [x] `app.json` — name `Franko Trading`, version 70.1.0, iOS buildNumber 700100,
      Android versionCode 700100, location permission strings + expo-location plugin.
- [x] ASO metadata prepared in `store/app-store-listing.md` + `store/google-play-listing.md`.
- [x] `npm test` — all suites green (screens/visual/ui/auth/registration/dispatch/delivery/catalog/cart).

## 1. Build & upload (EAS)

- [ ] `eas build --platform ios --profile <production profile>` with the existing credentials
      (`@franko_dev24-2__Franko.jks` is Android; iOS uses its existing certs).
- [ ] `eas build --platform android` → upload to Play internal testing first.
- [ ] Verify the iOS build's Info.plist contains `NSLocationWhenInUseUsageDescription`
      (added in this release via `app.json`).

## 2. App Store Connect (US listing = en-US)

| # | Step | Value source |
|---|---|---|
| 1 | App Information → Name | `Franko Trading: Electronics` (was "FrankoTrading") |
| 2 | App Information → Subtitle | `Buy Phones, TVs & Appliances` |
| 3 | App Information → Keywords | the 99-char keyword string in `store/app-store-listing.md` |
| 4 | Primary Category | **Shopping** (auto-indexed; do not spend keyword characters on it) |
| 5 | Version → Promotional Text | from `store/app-store-listing.md` (editable anytime) |
| 6 | Version → Description | from `store/app-store-listing.md` |
| 7 | Version → What's New | from `store/app-store-listing.md` |
| 8 | Screenshots (6.9"/6.5", iPad 13") | checklist in `store/app-store-listing.md` |
| 9 | App Privacy form | location: app-functionality only, not shared, not for tracking; phone number: app functionality |
| 10 | App Review notes | paste the location-feature review notes from `store/app-store-listing.md` |
| 11 | Export compliance | `ITSAppUsesNonExemptEncryption = false` already in the binary |
| 12 | Optional: add en-GB localization | its own 30/30/100 fields (see ASO strategy §5) |

## 3. Play Console

- [ ] Main store listing: app name / short description / full description from
      `store/google-play-listing.md`; feature graphic + screenshots.
- [ ] Data safety: precise location (one-time, delivery address, no sharing), phone number,
      name; BigDataCloud disclosed as reverse-geocoding processor (client-side call).
- [ ] Permissions declaration: fine/coarse location = "delivery address entry"; no background.
- [ ] Staged rollout 20% → monitor ANRs/crashes for 48h → 100%.

## 4. Backend prerequisites before release (owner: backend team)

- [ ] Dedicated registration OTP endpoints deployed:
      `POST /Users/Send-Registration-OTP` `{ msisdn }` and
      `POST /Users/Verify-Registration-OTP` `{ msisdn, code, otpToken }` (see
      `docs/BACKEND_API_CHANGES.md`). The app currently reuses the MoMo OTP endpoints, which
      works end-to-end but couples registration traffic to payment traffic.
- [ ] Backend enforcement of region rules (delivery fee for Greater Accra/Ashanti, COD
      availability) — the app sends `region` + `deliveryFee`; server must validate.
- [ ] Idempotency on order creation by `orderCode` (duplicate callbacks must not double-create).

## 5. Post-release monitoring

- [ ] Baseline keyword ranks recorded (ASO strategy §6) → re-check after 2–4 weeks.
- [ ] Watch dispatch-failure logs (AsyncStorage `dispatchFailureLog`, capped at 20 entries)
      via a debug screen or support reports.
- [ ] Track OTP resend-cooldown hit rate (backend metric) to tune the 60s default.

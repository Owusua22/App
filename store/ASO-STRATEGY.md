# Franko Trading — App Store Optimization (ASO) Strategy

**App:** Franko Trading (`com.poldark.mrfranky2` · iOS `id6741319907` · Play `com.poldark.mrfranky2`)
**Target storefront:** United States (primary listing) — also serves the Ghana storefront via the
shared English (U.S.) localization, plus Google Play.
**Date prepared:** 2026-12-24 · **Version:** 70.1.0 (build 700100)

---

## 1. Reality check on the "trading" keyword

Searching **"trading"** in the US App Store returns stock/crypto trading apps (Robinhood, Webull,
TradingView, forex simulators, …). "Trading" in US user intent means *financial trading*, not a
Ghanaian electronics retailer, and those apps own the term through thousands of ratings and years
of velocity. Chasing the bare keyword "trading" is not a realistic or useful ASO goal for this app.

What IS achievable — and what this metadata set does — is to win the searches that actually
convert for an electronics retailer:

* brand queries: **franko**, **franko trading**, **franko trading ghana**
* category + intent queries: **electronics store app**, **phones**, **smartphones**, **laptops**,
  **tv**, **appliances**, **fridge**, **speakers**, **phone accessories**
* Ghana-localized queries (Ghanaian customers use the US/UK English storefronts): **ghana**,
  **accra**, **kumasi**, **momo** — near-zero competition, very high intent.

Brand + category are the strongest combination we control: the app name carries the brand and the
#1 category term, the subtitle carries the top product categories, and the hidden keyword field
carries everything else. Combined-field matching then forms phrases like "electronics store",
"phone accessories", "fridge delivery" without spending characters on them.

## 2. Apple indexing rules applied (source: Apple App Store search guidance, 2025–2026)

Indexed text = **app name (30)** + **subtitle (30)** + **keyword field (100)** + **primary category**.
The **description is NOT indexed on iOS** (it is on Google Play) — it is optimized for conversion and
for Play, per the project requirement. Rules followed:

* No word is repeated across name, subtitle and keyword field (repeats waste characters).
* Singular forms only (Apple handles plurals); no category name ("Shopping" is auto-indexed);
  no "app"; no competitor names; no trademarked terms; no special characters.
* Commas separate terms, **no spaces** after commas.
* Fill close to 100 characters, but never stuff — irrelevant terms depress conversion and ranking.

## 3. Keyword research summary

| Candidate | Reason | Decision |
|---|---|---|
| `electronics` | #1 category term for the brand; belongs in the **name** where weight is highest | Name |
| `buy` / `shop` | intent words; `buy` in subtitle. `shop`/`shopping` = category term, auto-indexed | Subtitle / skip |
| `phones` | core product, huge volume | Subtitle |
| `tv` | core product (short form fits the 30-char limit) | Subtitle |
| `appliances` | core category | Subtitle |
| `smartphone` | high-volume alternative to "phones" | Keywords |
| `laptop`, `tablet`, `pc` | strong category products | Keywords |
| `fridge`, `freezer`, `fan` | appliance long-tail with low competition | Keywords |
| `speaker` | popular category | Keywords |
| `gadget`, `accessory` | "gadgets", "phone accessories" combos | Keywords |
| `earbuds`, `powerbank` | high-volume accessory products; dropped first when space runs out | Reserve list |
| `mobile` | "mobile phone(s)" combo — dropped to stay ≤100 chars ("phones" already indexed) | Reserve list |
| `ghana`, `accra`, `kumasi`, `momo`, `tema` | Ghana-local queries, ~zero competition, high intent | Keywords |
| `delivery`, `deals`, `store` | service/commerce intent ("electronics store", "free delivery") | Keywords |
| `trading` | already in the **brand name** — indexed from there; do NOT repeat in the keyword field | Name only |
| `electricity`, `trading platform`, `forex`, `stocks` | wrong intent (finance) — irrelevant-term risk | Excluded |

## 4. Field plan (iOS, en-US)

| Field | Content | Chars |
|---|---|---|
| App Name | `Franko Trading: Electronics` | 27/30 |
| Subtitle | `Buy Phones, TVs & Appliances` | 28/30 |
| Keywords | `smartphone,laptop,tablet,fridge,freezer,speaker,gadget,accessory,ghana,accra,kumasi,momo,delivery,deals,fan,pc` | **99/100** |
| Promo text | see `store/app-store-listing.md` (editable any time, not indexed) | ≤170 |
| Primary category | **Shopping** (Secondary: Utilities — or Shopping only) | — |

Phrase combinations this produces without extra characters (examples): *franko electronics*,
*electronics store*, *store ghana*, *accra delivery*, *delivery ghana*, *kumasi momo*, *phone
accessory* (via "Phones" in subtitle + `accessory`), *smartphone deals*, *fridge delivery*,
*buy gadgets*, *tv deals*.

## 5. Localization strategy (US + Ghana)

* **en-US is the single indexed localization for this app today.** App Store Connect has no
  `en-GH` metadata locale; Ghanaian customers on the Ghana storefront see the English (U.S.)
  listing. Therefore Ghana-specific search terms (`ghana`, `accra`, `kumasi`, `momo`) live in the
  shared en-US keyword field — a Ghanaian customer searching "phones delivery accra" is served by
  the same metadata as a US customer searching "smartphone deals".
* The description adds a short "Delivering across Ghana" section naming regions (Greater Accra,
  Ashanti/Kumasi) and Mobile Money — conversion copy for Ghanaian users, and indexed content on
  Google Play.
* **Recommended follow-up (needs no code):** add an `en-GB` localization with its own 100-char
  keyword field (UK storefront indexing spills into several European storefronts) and keep the
  Ghana terms there too. Also consider `en-AU`/`en-CA` only if analytics show traffic.
* Google Play: same positioning; Play indexes the **full description**, so it carries the fuller
  keyword set naturally (no stuffing — see `store/google-play-listing.md`).

## 6. Measurement plan

1. Record baseline ranks today for: `franko`, `franko trading`, `electronics`, `electronics store`,
   `phones`, `smartphones`, `laptops`, `appliances`, `ghana`, `accra`, `momo`, `trading`.
2. Ship metadata with version 70.1.0 (name/subtitle/keywords are version-locked on iOS and go
   live when the version is approved).
3. Change **one field at a time** in later iterations; judge after 2–4 weeks using App Store
   Connect → Analytics impressions-by-searchterm, not total downloads.
4. Iterate the keyword field with the reserve list (`earbuds`, `powerbank`, `mobile`, `tema`,
   `computer`, `cooker`, `airconditioner`) as data comes in.

## 7. What must be submitted manually (App Store Connect / Play Console)

Code changes **cannot** update the store listing. Copy the exact field values from
`store/app-store-listing.md` and `store/google-play-listing.md` into the consoles:

1. App Store Connect → App Information → Name, Subtitle, Keywords (en-US), Primary Category →
   **Shopping**.
2. Version page → Promotional Text, Description, What's New, screenshots (per checklist).
3. Optional new localizations (en-GB etc.).
4. Google Play → Main store listing → App name, Short description, Full description.

See `store/APP-STORE-SUBMISSION.md` for the step-by-step checklist including the new
location-permission review notes (iOS 2.3.10 / 5.1.1) and screenshots.

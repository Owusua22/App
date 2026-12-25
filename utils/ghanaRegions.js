// utils/ghanaRegions.js
// ─────────────────────────────────────────────────────────────────────────────
// Canonical Ghana region handling + region-based delivery/payment rules.
//
// Regional rules (product requirement):
//   • Greater Accra  → FREE delivery, Cash on Delivery AVAILABLE.
//   • Ashanti        → FREE delivery, Cash on Delivery NOT available.
//   • Every other
//     region         → existing configuration (fee comes from the selected
//                      town's entry in the delivery-location list; payment
//                      options follow the existing checkout rules).
//
// Pure helpers only — no React, no network. Unit-tested by
// scripts/test-delivery-regions.mjs.
// ─────────────────────────────────────────────────────────────────────────────

export const GHANA_COUNTRY_CODE = "GH";

/** All 16 current Ghana regions (post-2019 boundaries), canonical spellings. */
export const GHANA_REGIONS = [
  "Ahafo",
  "Ashanti",
  "Bono",
  "Bono East",
  "Central",
  "Eastern",
  "Greater Accra",
  "North East",
  "Northern",
  "Oti",
  "Savannah",
  "Upper East",
  "Upper West",
  "Volta",
  "Western",
  "Western North",
];

/* Regions where the checkout rules override the town list entirely. */
export const FREE_DELIVERY_REGIONS = ["Greater Accra", "Ashanti"];
/** Cash on Delivery is explicitly disabled in these regions. */
export const COD_DISABLED_REGIONS = ["Ashanti"];

const fold = (value) =>
  String(value ?? "")
    .toLowerCase()
    .replace(/region\b/g, " ")
    .replace(/[^a-z]/g, "");

/* Aliases seen from manual entry, GPS providers and BigDataCloud data. */
const REGION_ALIASES = {
  greateraccra: "Greater Accra",
  gtaccra: "Greater Accra",
  greateraccraregion: "Greater Accra",
  accraregion: "Greater Accra",
  accra: "Greater Accra",
  ashanti: "Ashanti",
  ashantiregion: "Ashanti",
  asante: "Ashanti",
  asanteregion: "Ashanti",
  ahafo: "Ahafo",
  bono: "Bono",
  bonoeast: "Bono East",
  brongahafo: "Bono",
  central: "Central",
  eastern: "Eastern",
  northeast: "North East",
  northern: "Northern",
  north: "Northern",
  oti: "Oti",
  savannah: "Savannah",
  savanne: "Savannah",
  uppereast: "Upper East",
  upperwest: "Upper West",
  volta: "Volta",
  voltaregion: "Volta",
  western: "Western",
  westernnorth: "Western North",
};

/**
 * Maps any region spelling (BigDataCloud `principalSubdivision`, manual entry,
 * the delivery-location list) to one of the canonical Ghana region names.
 * Returns "" when the value is not a recognised Ghana region.
 */
export const canonicalRegion = (raw) => {
  const folded = fold(raw);
  if (!folded) return "";
  if (REGION_ALIASES[folded]) return REGION_ALIASES[folded];
  const exact = GHANA_REGIONS.find((region) => fold(region) === folded);
  return exact || "";
};

export const isGhanaRegion = (raw) => Boolean(canonicalRegion(raw));

/**
 * Region-based delivery/payment rules.
 * @returns {{
 *   region: string,
 *   knownRegion: boolean,
 *   freeDelivery: boolean|null,     // true → FREE; null → follow existing town fee
 *   cashOnDelivery: boolean|null,   // true/false → force; null → existing rules
 *   note: string
 * }}
 */
export const getRegionDeliveryRules = (rawRegion) => {
  const region = canonicalRegion(rawRegion);
  if (!region) {
    return {
      region: "",
      knownRegion: false,
      freeDelivery: null,
      cashOnDelivery: null,
      note: "",
    };
  }
  if (region === "Greater Accra") {
    return {
      region,
      knownRegion: true,
      freeDelivery: true,
      cashOnDelivery: true,
      note: "Free delivery in Greater Accra — pay cash on delivery.",
    };
  }
  if (region === "Ashanti") {
    return {
      region,
      knownRegion: true,
      freeDelivery: true,
      cashOnDelivery: false,
      note: "Free delivery in Ashanti. Pay with Mobile Money — cash on delivery is not available.",
    };
  }
  return {
    region,
    knownRegion: true,
    freeDelivery: null,
    cashOnDelivery: null,
    note: "",
  };
};

/**
 * Combines a town-list fee with the region rules.
 * `townFee` is the fee resolved from the delivery-location list
 * ({ fee, feeDisplay } shape used by CheckoutScreen.feeFromLocation).
 * Regions with explicit rules always win; other regions keep the town fee.
 */
export const applyRegionRulesToFee = (rawRegion, townFee) => {
  const rules = getRegionDeliveryRules(rawRegion);
  if (!rules.knownRegion) return { ...townFee, region: "", rules };
  if (rules.freeDelivery === true) {
    return {
      fee: 0,
      feeDisplay: "Free delivery",
      region: rules.region,
      rules,
    };
  }
  return { ...townFee, region: rules.region, rules };
};

/**
 * Final Cash-on-Delivery availability for a selection.
 * `existingAllowsCash` is the checkout's current availability decision
 * (free delivery or a positive fee). Explicit region rules override it;
 * unknown/other regions fall back to the existing behaviour.
 */
export const cashOnDeliveryAllowed = (rawRegion, existingAllowsCash) => {
  const rules = getRegionDeliveryRules(rawRegion);
  if (rules.cashOnDelivery === false) return false;
  if (rules.cashOnDelivery === true) return true;
  return Boolean(existingAllowsCash);
};

/**
 * Reads a BigDataCloud reverse-geocode-client payload and returns the fields
 * the delivery flow needs. Region identification uses `principalSubdivision`
 * only — never the city/locality fields.
 */
export const parseBigDataCloudResponse = (data) => {
  if (!data || typeof data !== "object") return null;
  const countryName = typeof data.countryName === "string" ? data.countryName : "";
  const countryCode = typeof data.countryCode === "string" ? data.countryCode.toUpperCase() : "";
  if (!countryCode) return null;
  return {
    countryName,
    countryCode,
    principalSubdivision: typeof data.principalSubdivision === "string" ? data.principalSubdivision : "",
    principalSubdivisionCode:
      typeof data.principalSubdivisionCode === "string" ? data.principalSubdivisionCode : "",
    city: typeof data.city === "string" ? data.city : "",
    locality: typeof data.locality === "string" ? data.locality : "",
    postcode: typeof data.postcode === "string" ? data.postcode : "",
    region: countryCode === GHANA_COUNTRY_CODE ? canonicalRegion(data.principalSubdivision) : "",
  };
};

export default {
  GHANA_COUNTRY_CODE,
  GHANA_REGIONS,
  FREE_DELIVERY_REGIONS,
  COD_DISABLED_REGIONS,
  canonicalRegion,
  isGhanaRegion,
  getRegionDeliveryRules,
  applyRegionRulesToFee,
  cashOnDeliveryAllowed,
  parseBigDataCloudResponse,
};

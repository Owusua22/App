// utils/geoLocation.js
// ─────────────────────────────────────────────────────────────────────────────
// "Use My Current Location" support for the delivery-details section.
//
//   1. expo-location  → device GPS permission + coordinates.
//   2. BigDataCloud free client-side reverse geocoding
//      https://api.bigdatacloud.net/data/reverse-geocode-client
//      → region/city/locality for Ghanaian addresses.
//
// Contract notes (product requirements):
//   • The BigDataCloud endpoint is CLIENT-SIDE ONLY (no API key, fair use).
//     It is called directly from the app — never proxied through the backend.
//   • The administrative region comes from `principalSubdivision` only;
//     city/locality never substitute for the region.
//   • Results are cached for the current delivery-selection session and only
//     refreshed when the user explicitly requests their location again.
//   • Failures (denied permission, no GPS fix, network error, invalid payload,
//     non-Ghana country) raise a typed GeoLocationError so screens can fall
//     back to manual address entry.
// ─────────────────────────────────────────────────────────────────────────────

import * as Location from "expo-location";
import { GHANA_COUNTRY_CODE, canonicalRegion, parseBigDataCloudResponse } from "./ghanaRegions";

const REVERSE_GEOCODE_URL = "https://api.bigdatacloud.net/data/reverse-geocode-client";
const REVERSE_GEOCODE_TIMEOUT_MS = 12000;

/** Reason codes used by screens to pick the right fallback message. */
export const GEO_ERROR_REASONS = {
  PERMISSION_DENIED: "permission_denied",
  GPS_UNAVAILABLE: "gps_unavailable",
  NETWORK: "network",
  INVALID_RESPONSE: "invalid_response",
  OUTSIDE_GHANA: "outside_ghana",
};

export class GeoLocationError extends Error {
  constructor(reason, message) {
    super(message);
    this.name = "GeoLocationError";
    this.reason = reason;
  }
}

/* ── Session cache ───────────────────────────────────────────────────────────
 * One cached result per app session, keyed by ~50 m coordinate bucket so a
 * re-request from roughly the same spot does not hit the API again. Calling
 * detectCurrentLocation({ force: true }) bypasses the cache.
 */
let sessionCache = { bucketKey: "", result: null };

const bucketKeyFor = (latitude, longitude) =>
  `${Number(latitude).toFixed(3)}:${Number(longitude).toFixed(3)}`;

/* ── GPS ──────────────────────────────────────────────────────────────────── */

const getCoordinates = async () => {
  const permission = await Location.requestForegroundPermissionsAsync();
  if (!permission || permission.status !== "granted") {
    throw new GeoLocationError(
      GEO_ERROR_REASONS.PERMISSION_DENIED,
      "Location permission was denied. You can still choose a delivery location from the list or type your address."
    );
  }
  try {
    const position = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    });
    const { latitude, longitude } = position?.coords || {};
    if (
      !Number.isFinite(Number(latitude)) ||
      !Number.isFinite(Number(longitude)) ||
      (Number(latitude) === 0 && Number(longitude) === 0)
    ) {
      throw new Error("No usable GPS fix");
    }
    return { latitude: Number(latitude), longitude: Number(longitude) };
  } catch (error) {
    if (error instanceof GeoLocationError) throw error;
    throw new GeoLocationError(
      GEO_ERROR_REASONS.GPS_UNAVAILABLE,
      "Could not get a GPS signal right now. Please try again or choose a location from the list."
    );
  }
};

/* ── BigDataCloud reverse geocoding (client-side, no API key) ─────────────── */

const fetchReverseGeocode = async (latitude, longitude) => {
  const params = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    localityLanguage: "en",
  });
  const url = `${REVERSE_GEOCODE_URL}?${params.toString()}`;

  let response;
  try {
    response = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json" },
    });
  } catch {
    throw new GeoLocationError(
      GEO_ERROR_REASONS.NETWORK,
      "We could not reach the location service. Check your internet connection and try again, or type your address."
    );
  }

  if (!response.ok) {
    throw new GeoLocationError(
      GEO_ERROR_REASONS.INVALID_RESPONSE,
      "The location service could not identify your address. Please try again or type your address."
    );
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new GeoLocationError(
      GEO_ERROR_REASONS.INVALID_RESPONSE,
      "The location service returned an unexpected response. Please try again or type your address."
    );
  }

  const parsed = parseBigDataCloudResponse(data);
  if (!parsed) {
    throw new GeoLocationError(
      GEO_ERROR_REASONS.INVALID_RESPONSE,
      "The location service returned an unexpected response. Please try again or type your address."
    );
  }
  if (parsed.countryCode !== GHANA_COUNTRY_CODE) {
    throw new GeoLocationError(
      GEO_ERROR_REASONS.OUTSIDE_GHANA,
      parsed.countryName
        ? `You appear to be in ${parsed.countryName}. Delivery is available in Ghana only — please choose your Ghana delivery location.`
        : "Delivery is available in Ghana only — please choose your Ghana delivery location."
    );
  }
  if (!parsed.region) {
    throw new GeoLocationError(
      GEO_ERROR_REASONS.INVALID_RESPONSE,
      "We could not identify your Ghana region from this location. Please pick your town from the list or type your address."
    );
  }
  return parsed;
};

/* ── Public API ───────────────────────────────────────────────────────────── */

/**
 * Full "Use My Current Location" pipeline: GPS → BigDataCloud → Ghana region.
 * @param {{ force?: boolean }} [options] `force` refreshes the cached result.
 * @returns {{
 *   latitude: number, longitude: number,
 *   region: string, city: string, locality: string, postcode: string,
 *   countryName: string, countryCode: string,
 *   principalSubdivision: string, principalSubdivisionCode: string,
 *   cached: boolean
 * }}
 */
export const detectCurrentLocation = async ({ force = false } = {}) => {
  const { latitude, longitude } = await getCoordinates();
  const bucketKey = bucketKeyFor(latitude, longitude);

  if (!force && sessionCache.result && sessionCache.bucketKey === bucketKey) {
    return { ...sessionCache.result, latitude, longitude, cached: true };
  }

  const geocoded = await fetchReverseGeocode(latitude, longitude);
  const result = { ...geocoded, latitude, longitude, cached: false };
  sessionCache = { bucketKey, result };
  return result;
};

/**
 * Builds a human-readable delivery address line from a reverse-geocode result.
 * Uses city/locality for street-level text only — the region field is separate.
 */
export const describeDetectedPlace = (result) => {
  if (!result) return "";
  const place = result.city || result.locality || result.principalSubdivision || "";
  return [place, result.region].filter(Boolean).join(", ");
};

/** Clears the session cache (used by tests; harmless in the app). */
export const clearGeoSessionCache = () => {
  sessionCache = { bucketKey: "", result: null };
};

export default {
  GEO_ERROR_REASONS,
  GeoLocationError,
  detectCurrentLocation,
  describeDetectedPlace,
  clearGeoSessionCache,
};

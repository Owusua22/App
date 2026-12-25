// utils/phoneValidation.js
// ─────────────────────────────────────────────────────────────────────────────
// Ghana mobile-number validation shared by registration, guest sign-up,
// login and the OTP flows. Pure helpers — unit-tested by
// scripts/test-registration-otp.mjs.
//
// Accepted local forms → normalized to the backend's 10-digit local format
// (e.g. 0241234567): 0241234567, 241234567, +233241234567, 233241234567.
// Ghana mobile prefixes: 02x / 05x / 027 / 026 / 056 / 057 / 020 / 050…
// (network-agnostic: any 0[235]xxxxxxxx / 233[25]xxxxxxxx is accepted).
// ─────────────────────────────────────────────────────────────────────────────

const GHANA_LOCAL_MSISDN = /^0[235]\d{8}$/;
const GHANA_INTERNATIONAL_MSISDN = /^233[235]\d{8}$/;

/** Strips every non-digit character. */
export const normalizePhoneDigits = (value = "") => String(value ?? "").replace(/\D/g, "");

/**
 * Validates and normalizes a Ghana mobile number to the 10-digit local form.
 * Returns "" when the number is not a plausible Ghana mobile number.
 */
export const normalizeGhanaLocalNumber = (raw = "") => {
  let digits = normalizePhoneDigits(raw);
  if (!digits) return "";
  if (digits.startsWith("233")) {
    digits = digits.length === 12 ? `0${digits.slice(3)}` : "";
  } else if (digits.length === 9) {
    digits = `0${digits}`;
  }
  return GHANA_LOCAL_MSISDN.test(digits) ? digits : "";
};

/** 233XXXXXXXXX form — used by the Lambda OTP endpoints. */
export const normalizeGhanaMsisdn = (raw = "") => {
  const local = normalizeGhanaLocalNumber(raw);
  return local ? `233${local.slice(1)}` : "";
};

export const isValidGhanaNumber = (raw = "") =>
  Boolean(normalizeGhanaLocalNumber(raw));

export default {
  normalizePhoneDigits,
  normalizeGhanaLocalNumber,
  normalizeGhanaMsisdn,
  isValidGhanaNumber,
};

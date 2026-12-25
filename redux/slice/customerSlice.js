import { createSlice, createAsyncThunk } from "@reduxjs/toolkit";
import AsyncStorage from "@react-native-async-storage/async-storage";
import api, { setLoginFlow } from "./axiosInstance";
import { getSessionVersion, isSessionVersionCurrent, writeCustomer } from "./customerSessionStorage";
import { reset } from "../../services/navigationService";

const CUSTOMER_KEY = "customer";
const CUSTOMERS_KEY = "customers";
const JSON_HEADERS = { "Content-Type": "application/json" };

/* ───────────────────────── storage / response helpers ───────────────────────── */
const loadCustomerFromStorage = async () => {
  try {
    const raw = await AsyncStorage.getItem(CUSTOMER_KEY);
    if (!raw) return null;
    const customer = JSON.parse(raw);
    if (!customer || typeof customer !== "object") {
      await AsyncStorage.removeItem(CUSTOMER_KEY);
      return null;
    }
    return customer;
  } catch {
    try { await AsyncStorage.removeItem(CUSTOMER_KEY); } catch { /* ignore */ }
    return null;
  }
};

const saveCustomerToStorage = async (customer) => {
  try {
    if (!customer) await AsyncStorage.removeItem(CUSTOMER_KEY);
    else await AsyncStorage.setItem(CUSTOMER_KEY, JSON.stringify(customer));
  } catch (error) {
    console.warn("[CustomerSlice] Failed to save customer:", error?.message);
  }
};

const loadCustomersFromStorage = async () => {
  try {
    const raw = await AsyncStorage.getItem(CUSTOMERS_KEY);
    const value = raw ? JSON.parse(raw) : [];
    return Array.isArray(value) ? value : [];
  } catch { return []; }
};

const saveCustomersToStorage = async (customers) => {
  try { await AsyncStorage.setItem(CUSTOMERS_KEY, JSON.stringify(customers)); }
  catch (error) { console.warn("[CustomerSlice] Failed to save customers:", error?.message); }
};

const parseResponse = (data) => {
  if (typeof data !== "string") return data;
  try { return JSON.parse(data); } catch { return data; }
};

const extractResponseInfo = (data) => ({
  code: String(data?.response?.responseCode || data?.ResponseCode || data?.responseCode || ""),
  message: data?.response?.responseMessage || data?.ResponseMessage || data?.responseMessage || data?.message || "",
  status: data?.status,
  accessToken: data?.accessToken || data?.AccessToken || null,
  refreshToken: data?.refreshToken || data?.RefreshToken || null,
});

const toErrorMessage = (error, fallback = "Something went wrong.") => {
  if (!error) return fallback;
  if (typeof error === "string") return error;
  return error?.response?.data?.response?.responseMessage ||
    error?.response?.data?.ResponseMessage || error?.response?.data?.message ||
    error?.body?.message || error?.message || fallback;
};

const isUsableCachedProfile = (cached, contactNumber) =>
  Boolean(cached && cached.contactNumber === contactNumber && cached.firstName);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const logRequestFailure = (label, error) => {
  if (!error?.authExpired) console.warn(`[${label}] Request failed`, { status: error?.response?.status });
};

const apiPost = (endpoint, payload, headers = JSON_HEADERS) =>
  api.post("/", payload, { params: { endpoint }, headers });

/* ───────────────────────────────────────────── thunks ───────────────────────────────────────────── */
export const logoutCustomer = createAsyncThunk("customers/logoutCustomer", async (_, { rejectWithValue }) => {
  try {
    await AsyncStorage.multiRemove([CUSTOMER_KEY, CUSTOMERS_KEY]);
    reset("Home");
    return true;
  } catch (error) { return rejectWithValue(toErrorMessage(error, "Failed to logout.")); }
});

export const checkAuthStatus = createAsyncThunk("customers/checkAuthStatus", async () => {
  try {
    const customer = await loadCustomerFromStorage();
    if (!customer) return { isAuthenticated: false, customer: null };
    if (!customer.accessToken) {
      await AsyncStorage.removeItem(CUSTOMER_KEY);
      return { isAuthenticated: false, customer: null };
    }
    return { isAuthenticated: true, customer };
  } catch {
    try { await AsyncStorage.removeItem(CUSTOMER_KEY); } catch { /* ignore */ }
    return { isAuthenticated: false, customer: null };
  }
});

export const createCustomer = createAsyncThunk("customers/createCustomer", async (customerData, { rejectWithValue }) => {
  try {
    const response = await apiPost("/Users/Customer-Post", customerData);
    return parseResponse(response.data);
  } catch (error) { return rejectWithValue(toErrorMessage(error, "An unknown error occurred.")); }
});

export const fetchCustomers = createAsyncThunk("customers/fetchCustomers", async (_, { rejectWithValue }) => {
  try {
    const response = await api.get("/", { params: { endpoint: "/Users/Customer-Get" } });
    const data = parseResponse(response.data);
    if (Array.isArray(data)) await saveCustomersToStorage(data);
    return data;
  } catch (error) {
    const cached = await loadCustomersFromStorage();
    if (cached.length) return cached;
    return rejectWithValue(toErrorMessage(error));
  }
});

export const getCustomerById = createAsyncThunk("customers/getCustomerById", async (contactOrObject, { rejectWithValue }) => {
  const contactNumber = typeof contactOrObject === "string" ? contactOrObject : contactOrObject?.contactNumber;
  const accessToken = typeof contactOrObject === "string" ? null : contactOrObject?.accessToken;
  if (!contactNumber) return rejectWithValue("Contact number is required.");
  try {
    const config = { params: { endpoint: "/Users/GetCustomerById", ContactNumber: contactNumber } };
    if (accessToken) config.headers = { Authorization: `Bearer ${accessToken}` };
    const response = await api.get("/", config);
    const raw = parseResponse(response.data);
    const customer = Array.isArray(raw) ? raw[0] : raw;
    if (!customer?.contactNumber) return rejectWithValue("No customer found with that contact number.");
    return customer;
  } catch (error) {
    if (error?.authExpired) return rejectWithValue({ authExpired: true, message: error.authMessage });
    logRequestFailure("getCustomerById", error);
    const cached = await loadCustomerFromStorage();
    if (isUsableCachedProfile(cached, contactNumber)) return cached;
    return rejectWithValue(toErrorMessage(error, "Failed to fetch customer."));
  }
});

const fetchCustomerAfterAuth = async (dispatch, { contactNumber, accessToken }) => {
  try { return await dispatch(getCustomerById({ contactNumber, accessToken })).unwrap(); }
  catch (error) {
    if (error?.authExpired) throw error;
    await wait(600);
    return dispatch(getCustomerById({ contactNumber, accessToken })).unwrap();
  }
};

export const loginCustomer = createAsyncThunk("customers/loginCustomer", async ({ contactNumber, password }, { dispatch, rejectWithValue }) => {
  setLoginFlow(true);
  const version = getSessionVersion();
  try {
    const response = await apiPost("/Users/CustomerLogin", { contactNumber, password, fullName: "N/A" });
    const loginData = parseResponse(response.data);
    const { message, status, accessToken, refreshToken } = extractResponseInfo(loginData);
    if (status !== true || !accessToken) return rejectWithValue(message || "Login failed. Invalid credentials.");

    await writeCustomer({ contactNumber, accessToken, refreshToken }, () => isSessionVersionCurrent(version));
    const customer = await fetchCustomerAfterAuth(dispatch, { contactNumber, accessToken });
    const complete = { ...customer, accessToken: accessToken || customer.accessToken, refreshToken: refreshToken || customer.refreshToken };
    await writeCustomer(complete, () => isSessionVersionCurrent(version));
    return complete;
  } catch (error) {
    if (!error?.authExpired) console.warn("[loginCustomer] Could not complete login.");
    return rejectWithValue(toErrorMessage(error, "An unknown error occurred during login."));
  } finally { setLoginFlow(false); }
});

export const updateAccountStatus = createAsyncThunk("customers/updateAccountStatus", async ({ accountNumber, accountStatus }, { getState, rejectWithValue }) => {
  try {
    let account = accountNumber || getState().customer?.currentCustomer?.customerAccountNumber;
    if (!account) account = (await loadCustomerFromStorage())?.customerAccountNumber;
    if (!account) return rejectWithValue("No customer account number found.");
    const response = await apiPost("/Users/Customer-Status", { accountNumber: account, accountStatus: accountStatus || "0" });
    const data = parseResponse(response.data);
    const { code, message, status } = extractResponseInfo(data);
    if (code !== "1" && status !== true) return rejectWithValue(message || "Failed to update account status.");
    if (String(accountStatus || "0") === "0") await AsyncStorage.multiRemove([CUSTOMER_KEY, CUSTOMERS_KEY]);
    return data;
  } catch (error) { return rejectWithValue(toErrorMessage(error, "Failed to update account status.")); }
});

/** Authenticated change / forced-change password action. */
export const updateCustomerPassword = createAsyncThunk(
  "customers/updateCustomerPassword",
  async ({ contactNumber, newPassword, oldPassword = "", customerData }, { dispatch, getState, rejectWithValue }) => {
    setLoginFlow(true);
    try {
      if (!contactNumber || typeof newPassword !== "string" || !newPassword) return rejectWithValue("Contact number and new password are required.");
      const state = getState();
      const token = state.customer?.currentCustomer?.accessToken || (await loadCustomerFromStorage())?.accessToken;
      const config = { params: { endpoint: "/Users/UpdateCustomerPasswordByContact" }, headers: { ...JSON_HEADERS } };
      if (token) config.headers.Authorization = `Bearer ${token}`;
      const response = await api.post("/", {
        contactNumber,
        oldPassword: typeof oldPassword === "string" ? oldPassword : "",
        newPassword,
      }, config);
      const data = parseResponse(response.data);
      const { code, message, status } = extractResponseInfo(data);
      if (code && code !== "1" && status !== true) return rejectWithValue(message || "Failed to update password.");

      // Existing app flow reactivates accounts flagged as inactive/force-reset.
      if (customerData?.customerAccountNumber) {
        try {
          await dispatch(updateAccountStatus({ accountNumber: customerData.customerAccountNumber, accountStatus: "1" })).unwrap();
        } catch (error) {
          console.warn("[updateCustomerPassword] Password updated; account reactivation failed.");
        }
      }
      if (token) return await fetchCustomerAfterAuth(dispatch, { contactNumber, accessToken: token });
      return { ...customerData, contactNumber };
    } catch (error) {
      return rejectWithValue(toErrorMessage(error, "Failed to update password."));
    } finally { setLoginFlow(false); }
  }
);

/* ─── Registration OTP ────────────────────────────────────────────────────────
 * Mandatory OTP verification for every new registration (regular + guest).
 * The Lambda-owned OTP service used for password reset is reused here so the
 * OTP is a real SMS with server-side expiration, single-use codes, attempt
 * limits and resend cooldowns — no frontend simulation. A dedicated
 * /Users/Send-Registration-OTP + /Users/Verify-Registration-OTP pair is
 * specified in docs/BACKEND_API_CHANGES.md; the thunk bodies below are the
 * single place to swap once the backend ships them.
 */
export const sendRegistrationOtp = createAsyncThunk("customers/sendRegistrationOtp", async ({ msisdn }, { rejectWithValue }) => {
  try {
    if (!msisdn) return rejectWithValue("A Ghana mobile number is required.");
    const response = await apiPost("/Payment/Send-MoMo-OTP", { msisdn });
    const data = parseResponse(response.data);
    if (!data?.success || !data?.otpToken) return rejectWithValue(data?.message || "Could not send the verification code. Please try again.");
    return {
      otpToken: data.otpToken,
      resendCooldownSeconds: Number(data.resendCooldownSeconds) || 60,
      message: data.message || "",
    };
  } catch (error) { return rejectWithValue(toErrorMessage(error, "Could not send the verification code.")); }
});

export const verifyRegistrationOtp = createAsyncThunk("customers/verifyRegistrationOtp", async ({ msisdn, code, otpToken, otpTokens }, { rejectWithValue }) => {
  try {
    if (!msisdn || !/^\d{6}$/.test(String(code || "")) || !otpToken) {
      return rejectWithValue("A valid Ghana number, six-digit code, and token are required.");
    }
    const response = await apiPost("/Payment/Verify-MoMo-OTP", { msisdn, code: String(code), otpToken, otpTokens });
    const data = parseResponse(response.data);
    if (!data?.success || data?.verified !== true) {
      return rejectWithValue({
        message: data?.message || "The verification code is invalid or expired.",
        expired: Boolean(data?.expired),
        attemptsRemaining: data?.attemptsRemaining,
        retryAfterSeconds: Number(data?.retryAfterSeconds) || 0,
      });
    }
    return { verified: true, verifiedAt: data.verifiedAt || new Date().toISOString() };
  } catch (error) {
    const body = error?.response?.data;
    return rejectWithValue({
      message: toErrorMessage(error, "OTP verification failed."),
      expired: Boolean(body?.expired),
      attemptsRemaining: body?.attemptsRemaining,
      retryAfterSeconds: Number(body?.retryAfterSeconds) || 0,
    });
  }
});

/* Forgot-password OTP: the API base URL/security header are configured by axiosInstance. */
export const sendCustomerPasswordResetOtp = createAsyncThunk("customers/sendCustomerPasswordResetOtp", async ({ msisdn }, { rejectWithValue }) => {
  try {
    if (!msisdn) return rejectWithValue("A Ghana mobile number is required.");
    const response = await apiPost("/Payment/Send-MoMo-OTP", { msisdn });
    const data = parseResponse(response.data);
    if (!data?.success || !data?.otpToken) return rejectWithValue(data?.message || "Could not send the OTP.");
    return data;
  } catch (error) { return rejectWithValue(toErrorMessage(error, "Could not send the OTP.")); }
});

export const verifyCustomerPasswordResetOtp = createAsyncThunk("customers/verifyCustomerPasswordResetOtp", async ({ msisdn, code, otpToken }, { rejectWithValue }) => {
  try {
    if (!msisdn || !/^\d{6}$/.test(String(code || "")) || !otpToken) return rejectWithValue("A valid Ghana number, six-digit OTP, and token are required.");
    const response = await apiPost("/Payment/Verify-MoMo-OTP", { msisdn, code: String(code), otpToken });
    const data = parseResponse(response.data);
    if (!data?.success || data?.verified !== true) return rejectWithValue(data?.message || "The OTP is invalid or expired.");
    return data;
  } catch (error) { return rejectWithValue(toErrorMessage(error, "OTP verification failed.")); }
});

/** Unauthenticated reset request; oldPassword is always the empty string. */
export const resetPassword = createAsyncThunk("customers/resetPassword", async ({ contactNumber, newPassword }, { rejectWithValue }) => {
  try {
    if (!contactNumber || typeof newPassword !== "string" || !newPassword) return rejectWithValue("Contact number and new password are required.");
    const response = await apiPost("/Users/UpdateCustomerPasswordByContact", { contactNumber, oldPassword: "", newPassword });
    const data = parseResponse(response.data);
    const { code, message, status } = extractResponseInfo(data);
    if (code && code !== "1" && status !== true) return rejectWithValue(message || "Password reset failed.");
    return data;
  } catch (error) { return rejectWithValue(toErrorMessage(error, "Password reset failed.")); }
});

export const refreshCustomerToken = createAsyncThunk("customers/refreshToken", async (_, { getState, rejectWithValue }) => {
  try {
    const version = getSessionVersion();
    const current = getState().customer?.currentCustomer;
    if (!current?.refreshToken) return rejectWithValue("No refresh token available.");
    const response = await apiPost("/Users/CustomerRefreshToken", { refreshToken: current.refreshToken });
    const data = parseResponse(response.data);
    const updated = { ...current, accessToken: data.accessToken || current.accessToken, refreshToken: data.refreshToken || current.refreshToken };
    await writeCustomer(updated, () => isSessionVersionCurrent(version));
    return updated;
  } catch (error) { return rejectWithValue(toErrorMessage(error, "Failed to refresh token.")); }
});

/* ───────────────────────────────────────────── slice ───────────────────────────────────────────── */
const initialState = {
  currentCustomer: null,
  customerList: [],
  selectedCustomer: null,
  loading: false,
  error: null,
  isAuthenticated: false,
  isAuthChecked: false,
  /* Registration OTP state (new mandatory registration flow). */
  registrationOtp: {
    sending: false,
    verifying: false,
    sendError: null,
    verifyError: null,
    lastSend: null,
    lastVerify: null,
  },
};

const customerSlice = createSlice({
  name: "customer",
  initialState,
  reducers: {
    silentLogoutAction: (state) => { Object.assign(state, initialState, { isAuthChecked: true }); },
    updateSessionTokens: (state, action) => {
      if (!state.isAuthenticated || !state.currentCustomer || state.currentCustomer.contactNumber !== action.payload?.contactNumber) return;
      state.currentCustomer.accessToken = action.payload.accessToken;
      state.currentCustomer.refreshToken = action.payload.refreshToken;
    },
    setCurrentCustomer: (state, action) => { state.currentCustomer = action.payload; state.isAuthenticated = Boolean(action.payload); },
    clearCustomers: (state) => { state.customerList = []; },
    setCustomer: (state, action) => { state.selectedCustomer = action.payload; },
    clearSelectedCustomer: (state) => { state.selectedCustomer = null; },
    setAuthenticated: (state, action) => { state.isAuthenticated = action.payload; },
    clearError: (state) => { state.error = null; },
    resetRegistrationOtp: (state) => {
      state.registrationOtp = {
        sending: false,
        verifying: false,
        sendError: null,
        verifyError: null,
        lastSend: null,
        lastVerify: null,
      };
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(checkAuthStatus.pending, (s) => { s.loading = true; })
      .addCase(checkAuthStatus.fulfilled, (s, a) => { s.loading = false; s.isAuthChecked = true; s.currentCustomer = a.payload.customer; s.isAuthenticated = a.payload.isAuthenticated; })
      .addCase(checkAuthStatus.rejected, (s) => { s.loading = false; s.isAuthChecked = true; s.currentCustomer = null; s.isAuthenticated = false; })
      .addCase(createCustomer.pending, (s) => { s.loading = true; s.error = null; })
      .addCase(createCustomer.fulfilled, (s) => { s.loading = false; s.error = null; })
      .addCase(createCustomer.rejected, (s, a) => { s.loading = false; s.error = a.payload || a.error?.message; })
      .addCase(fetchCustomers.pending, (s) => { s.loading = true; s.error = null; })
      .addCase(fetchCustomers.fulfilled, (s, a) => { s.loading = false; if (s.isAuthenticated) s.customerList = Array.isArray(a.payload) ? a.payload : []; s.error = null; })
      .addCase(fetchCustomers.rejected, (s, a) => { s.loading = false; s.error = a.payload || a.error?.message; })
      .addCase(getCustomerById.pending, (s) => { s.loading = true; s.error = null; })
      .addCase(getCustomerById.fulfilled, (s, a) => { s.loading = false; s.error = null; if (s.isAuthenticated) s.currentCustomer = a.payload; })
      .addCase(getCustomerById.rejected, (s, a) => { s.loading = false; s.error = a.payload || a.error?.message; })
      .addCase(loginCustomer.pending, (s) => { s.loading = true; s.error = null; })
      .addCase(loginCustomer.fulfilled, (s, a) => { s.loading = false; s.currentCustomer = a.payload; s.isAuthenticated = true; s.error = null; })
      .addCase(loginCustomer.rejected, (s, a) => { s.loading = false; s.error = a.payload || a.error?.message; })
      .addCase(updateAccountStatus.pending, (s) => { s.loading = true; s.error = null; })
      .addCase(updateAccountStatus.fulfilled, (s, a) => { s.loading = false; s.error = null; if (String(a.meta?.arg?.accountStatus || "0") === "0") { s.currentCustomer = null; s.isAuthenticated = false; } })
      .addCase(updateAccountStatus.rejected, (s, a) => { s.loading = false; s.error = a.payload || a.error?.message; })
      .addCase(updateCustomerPassword.pending, (s) => { s.loading = true; s.error = null; })
      .addCase(updateCustomerPassword.fulfilled, (s, a) => { s.loading = false; if (a.payload) { s.currentCustomer = a.payload; s.isAuthenticated = true; } s.error = null; })
      .addCase(updateCustomerPassword.rejected, (s, a) => { s.loading = false; s.error = a.payload || a.error?.message; })
      .addCase(sendCustomerPasswordResetOtp.pending, (s) => { s.loading = true; s.error = null; })
      .addCase(sendCustomerPasswordResetOtp.fulfilled, (s) => { s.loading = false; })
      .addCase(sendCustomerPasswordResetOtp.rejected, (s, a) => { s.loading = false; s.error = a.payload || a.error?.message; })
      .addCase(verifyCustomerPasswordResetOtp.pending, (s) => { s.loading = true; s.error = null; })
      .addCase(verifyCustomerPasswordResetOtp.fulfilled, (s) => { s.loading = false; })
      .addCase(verifyCustomerPasswordResetOtp.rejected, (s, a) => { s.loading = false; s.error = a.payload || a.error?.message; })
      .addCase(sendRegistrationOtp.pending, (s) => { s.registrationOtp.sending = true; s.registrationOtp.sendError = null; s.registrationOtp.lastSend = null; })
      .addCase(sendRegistrationOtp.fulfilled, (s, a) => { s.registrationOtp.sending = false; s.registrationOtp.lastSend = a.payload ?? null; })
      .addCase(sendRegistrationOtp.rejected, (s, a) => { s.registrationOtp.sending = false; s.registrationOtp.sendError = a.payload || a.error?.message; })
      .addCase(verifyRegistrationOtp.pending, (s) => { s.registrationOtp.verifying = true; s.registrationOtp.verifyError = null; s.registrationOtp.lastVerify = null; })
      .addCase(verifyRegistrationOtp.fulfilled, (s, a) => { s.registrationOtp.verifying = false; s.registrationOtp.lastVerify = a.payload ?? null; })
      .addCase(verifyRegistrationOtp.rejected, (s, a) => { s.registrationOtp.verifying = false; s.registrationOtp.verifyError = a.payload || a.error?.message; })
      .addCase(resetPassword.pending, (s) => { s.loading = true; s.error = null; })
      .addCase(resetPassword.fulfilled, (s) => { s.loading = false; })
      .addCase(resetPassword.rejected, (s, a) => { s.loading = false; s.error = a.payload || a.error?.message; })
      .addCase(refreshCustomerToken.pending, (s) => { s.loading = true; s.error = null; })
      .addCase(refreshCustomerToken.fulfilled, (s, a) => { s.loading = false; if (s.isAuthenticated) s.currentCustomer = a.payload; s.error = null; })
      .addCase(refreshCustomerToken.rejected, (s, a) => { s.loading = false; s.error = a.payload || a.error?.message; })
      .addCase(logoutCustomer.pending, (s) => { s.loading = true; s.error = null; })
      .addCase(logoutCustomer.fulfilled, (s) => { s.loading = false; s.currentCustomer = null; s.selectedCustomer = null; s.isAuthenticated = false; s.error = null; })
      .addCase(logoutCustomer.rejected, (s, a) => { s.loading = false; s.error = a.payload || a.error?.message || "Failed to logout."; s.currentCustomer = null; s.selectedCustomer = null; s.isAuthenticated = false; });
  },
});

export const {
  silentLogoutAction, setCurrentCustomer, updateSessionTokens, clearCustomers,
  setCustomer, clearSelectedCustomer, setAuthenticated, clearError, resetRegistrationOtp,
} = customerSlice.actions;

export const selectCurrentCustomer = (state) => state.customer.currentCustomer;
export const selectCustomerList = (state) => state.customer.customerList;
export const selectCustomerLoading = (state) => state.customer.loading;
export const selectCustomerError = (state) => state.customer.error;
export const selectIsAuthenticated = (state) => state.customer.isAuthenticated;
export const selectIsAuthChecked = (state) => state.customer.isAuthChecked;
export default customerSlice.reducer;

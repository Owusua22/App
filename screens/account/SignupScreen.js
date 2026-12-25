import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Animated, Dimensions, Image, KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, TouchableOpacity, View } from "react-native";
import Text, { AppTextInput as TextInput } from "../../components/AppText";
import { useDispatch } from "react-redux";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { getSessionVersion, isSessionVersionCurrent, writeCustomer } from "../../redux/slice/customerSessionStorage";
import {
  createCustomer,
  loginCustomer,
  setCurrentCustomer,
  getCustomerById,
  updateCustomerPassword,
  sendCustomerPasswordResetOtp,
  verifyCustomerPasswordResetOtp,
  sendRegistrationOtp,
  verifyRegistrationOtp,
  resetRegistrationOtp,
  resetPassword,
} from "../../redux/slice/customerSlice";
import {
  normalizeGhanaLocalNumber,
  normalizeGhanaMsisdn,
  isValidGhanaNumber,
} from "../../utils/phoneValidation";
import "react-native-get-random-values";
import { v4 as uuidv4 } from "uuid";

const { height } = Dimensions.get("window");
const frankoLogo = require("../../assets/frankoIcon.png");

const PASSWORD_RULES = [
  { id: "length", label: "8+ characters", test: (p) => p.length >= 8 },
  { id: "upper", label: "Uppercase letter", test: (p) => /[A-Z]/.test(p) },
  { id: "lower", label: "Lowercase letter", test: (p) => /[a-z]/.test(p) },
  { id: "number", label: "Number", test: (p) => /\d/.test(p) },
  { id: "symbol", label: "Special character", test: (p) => /[^A-Za-z0-9]/.test(p) },
];
const isStrongPassword = (password = "") => PASSWORD_RULES.every((rule) => rule.test(password));
const normalizePhone = (value = "") => String(value).replace(/\D/g, "");
const localPhoneFromMsisdn = (msisdn) => msisdn ? `0${msisdn.slice(3)}` : "";
const messageFrom = (error, fallback) => typeof error === "string" ? error : error?.message || error?.ResponseMessage || fallback;
const getResponseInfo = (data) => ({
  code: String(data?.response?.responseCode || data?.ResponseCode || data?.responseCode || ""),
  message: data?.response?.responseMessage || data?.ResponseMessage || data?.responseMessage || data?.message || "",
});

const getStrength = (password) => {
  const score = PASSWORD_RULES.filter((rule) => rule.test(password)).length;
  if (score <= 1) return { score, label: "Very weak", color: "#EF4444" };
  if (score === 2) return { score, label: "Weak", color: "#F97316" };
  if (score === 3) return { score, label: "Fair", color: "#EAB308" };
  if (score === 4) return { score, label: "Strong", color: "#006830" };
  return { score, label: "Very strong", color: "#006830" };
};

const Notification = ({ message, type, isVisible, onClose }) => {
  const fade = useRef(new Animated.Value(0)).current;
  const slide = useRef(new Animated.Value(-70)).current;
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    clearTimeout(timer.current);
    if (isVisible && message) {
      Animated.parallel([
        Animated.timing(fade, { toValue: 1, duration: 220, useNativeDriver: true }),
        Animated.timing(slide, { toValue: 0, duration: 220, useNativeDriver: true }),
      ]).start();
      timer.current = setTimeout(onClose, 4000);
    } else {
      Animated.parallel([
        Animated.timing(fade, { toValue: 0, duration: 180, useNativeDriver: true }),
        Animated.timing(slide, { toValue: -70, duration: 180, useNativeDriver: true }),
      ]).start();
    }
  }, [isVisible, message, onClose, fade, slide]);
  if (!isVisible || !message) return null;
  return <Animated.View style={[styles.notification, { backgroundColor: type === "success" ? COLORS.green : COLORS.red, opacity: fade, transform: [{ translateY: slide }] }]}>
    <Text style={styles.notificationMark}>{type === "success" ? "✓" : "!"}</Text>
    <Text style={styles.notificationText}>{message}</Text>
    <TouchableOpacity onPress={onClose} style={styles.notificationClose}><Text style={styles.notificationCloseText}>×</Text></TouchableOpacity>
  </Animated.View>;
};

const COLORS = { green: "#006830", greenDark: "#005A2B", red: "#E81820", gold: "#F8C050", ink: "#163A29", muted: "#66756B", border: "#D5E6DB" };

const Field = ({ icon, label, placeholder, name, value, onChangeText, isPassword = false, keyboardType = "default", autoCapitalize = "none", style }) => {
  const [show, setShow] = useState(false);
  const [focused, setFocused] = useState(false);
  return <View style={[styles.field, style]}>
    <Text style={styles.fieldLabel}>{label || placeholder}</Text>
    <View style={[styles.fieldInner, focused && styles.fieldFocused]}>
      {icon ? <Text style={styles.fieldIcon}>{icon}</Text> : null}
      <TextInput
        style={styles.fieldInput}
        placeholder={placeholder}
        value={value}
        onChangeText={(text) => onChangeText(name, text)}
        keyboardType={keyboardType}
        autoCapitalize={autoCapitalize}
        secureTextEntry={isPassword && !show}
        placeholderTextColor="#8B9890"
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        autoCorrect={false}
      />
      {isPassword ? <TouchableOpacity style={styles.fieldToggle} onPress={() => setShow((current) => !current)} accessibilityRole="button"><Text style={styles.eyeText}>{show ? "◉" : "◎"}</Text></TouchableOpacity> : null}
    </View>
  </View>;
};

const StrengthMeter = ({ password }) => {
  if (!password) return null;
  const { score, label, color } = getStrength(password);
  return <View style={styles.meterWrap}>
    <View style={styles.meterHeader}><View style={styles.meterBars}>{Array.from({ length: 5 }, (_, index) => <View key={index} style={[styles.meterBar, { backgroundColor: index < score ? color : "#E6ECE7" }]} />)}</View><Text style={[styles.meterLabel, { color }]}>{label}</Text></View>
    <View style={styles.meterRules}>{PASSWORD_RULES.map((rule) => { const ok = rule.test(password); return <View key={rule.id} style={styles.meterRule}><View style={[styles.meterCheck, { borderColor: ok ? color : "#D1D5DB", backgroundColor: ok ? color : "transparent" }]}>{ok ? <Text style={styles.meterCheckText}>✓</Text> : null}</View><Text style={[styles.meterRuleText, ok && styles.meterRulePassed]}>{rule.label}</Text></View>; })}</View>
  </View>;
};

const SuccessBanner = ({ title, message, visible }) => {
  if (!visible) return null;
  return <View style={styles.successBanner}><Text style={styles.successIcon}>✓</Text><View style={styles.successBody}><Text style={styles.successTitle}>{title}</Text><Text style={styles.successMessage}>{message}</Text></View><ActivityIndicator size="small" color={COLORS.green} /></View>;
};

/* Forced password change after the backend marks a profile as needing reset. */
const UpdatePasswordModal = ({ customer, onSuccess, onClose }) => {
  const dispatch = useDispatch();
  const [form, setForm] = useState({ newPassword: "", confirmPassword: "" });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const update = (name, value) => setForm((previous) => ({ ...previous, [name]: value }));
  const submit = async () => {
    setError("");
    if (!isStrongPassword(form.newPassword)) return setError("Password does not meet strength requirements.");
    if (form.newPassword !== form.confirmPassword) return setError("Passwords do not match.");
    setLoading(true);
    try {
      await dispatch(updateCustomerPassword({
        contactNumber: customer.contactNumber,
        oldPassword: "",
        newPassword: form.newPassword,
        customerData: customer,
      })).unwrap();
      const profile = await dispatch(getCustomerById({ contactNumber: customer.contactNumber, accessToken: customer.accessToken })).unwrap();
      const complete = { ...profile, accessToken: customer.accessToken, refreshToken: customer.refreshToken, contactNumber: customer.contactNumber, loginStatus: true };
      const version = getSessionVersion();
      await writeCustomer(complete, () => isSessionVersionCurrent(version));
      if (!isSessionVersionCurrent(version)) return;
      dispatch(setCurrentCustomer(complete));
      setDone(true);
      setTimeout(() => { if (isSessionVersionCurrent(version)) onSuccess(complete); }, 1400);
    } catch (reason) { setError(messageFrom(reason, "Password update failed.")); }
    finally { setLoading(false); }
  };
  return <Modal visible transparent animationType="fade" onRequestClose={onClose}><View style={styles.passwordOverlay}><View style={styles.passwordCard}><View style={styles.passwordStrip} />
    <ScrollView contentContainerStyle={styles.passwordScroll} keyboardShouldPersistTaps="handled">
      <View style={styles.passwordHeader}><Text style={styles.passwordLock}>🔐</Text><Text style={styles.passwordTitle}>Password Update Required</Text><Text style={styles.passwordDesc}>Create a new password to continue to your account.</Text></View>
      {done ? <View style={styles.doneBox}><Text style={styles.doneIcon}>✓</Text><Text style={styles.doneText}>Password updated successfully!</Text><Text style={styles.doneSub}>Signing you in…</Text></View> : <View style={styles.passwordBody}>
        {error ? <Text style={styles.errorBox}>{error}</Text> : null}
        <View style={styles.customerBadge}><Text style={styles.customerBadgeName}>{customer?.firstName} {customer?.lastName}</Text><Text style={styles.customerBadgePhone}>{customer?.contactNumber}</Text></View>
        <Field icon="🔒" label="New Password" placeholder="Enter new password" name="newPassword" value={form.newPassword} onChangeText={update} isPassword />
        <StrengthMeter password={form.newPassword} />
        <Field icon="🔒" label="Confirm Password" placeholder="Confirm new password" name="confirmPassword" value={form.confirmPassword} onChangeText={update} isPassword />
        <TouchableOpacity style={[styles.primaryButton, loading && styles.disabledButton]} onPress={submit} disabled={loading}>{loading ? <ActivityIndicator color="#fff" style={styles.buttonSpinner} /> : null}<Text style={styles.primaryButtonText}>{loading ? "Updating…" : "Update Password →"}</Text></TouchableOpacity>
        <TouchableOpacity style={styles.cancelButton} onPress={onClose}><Text style={styles.cancelText}>Cancel</Text></TouchableOpacity>
      </View>}
    </ScrollView>
  </View></View></Modal>;
};

const SignupScreen = ({ visible = false, onClose = () => {}, onSuccess = () => {}, initialAuthMode = "login" }) => {
  const dispatch = useDispatch();
  const [authMode, setAuthMode] = useState(initialAuthMode === "signup" ? "signup" : "login");
  const [loading, setLoading] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const [successRedirect, setSuccessRedirect] = useState({ show: false, title: "", message: "" });
  const [notification, setNotification] = useState({ message: "", type: "success", isVisible: false });
  const [showPasswordUpdate, setShowPasswordUpdate] = useState(false);
  const [pendingCustomer, setPendingCustomer] = useState(null);
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [forgotStep, setForgotStep] = useState("phone");
  const [forgotPhone, setForgotPhone] = useState("");
  const [forgotCode, setForgotCode] = useState("");
  const [forgotOtpToken, setForgotOtpToken] = useState("");
  const [forgotPasswordValue, setForgotPasswordValue] = useState("");
  const [forgotConfirmPassword, setForgotConfirmPassword] = useState("");
  const [resendSeconds, setResendSeconds] = useState(0);
  const [signupData, setSignupData] = useState({ customerAccountNumber: "", firstName: "", lastName: "", password: "", contactNumber: "", email: "", address: "", imagePath: "", accountType: "customer" });
  const [loginData, setLoginData] = useState({ contactNumber: "", password: "" });
  const [guestData, setGuestData] = useState({ contactNumber: "" });

  /* ── Mandatory OTP verification for registration & guest sign-up ──
   * Every new account (regular or guest) must verify its phone number with a
   * real SMS OTP before the account is created and the user can proceed. */
  const [otpStep, setOtpStep] = useState("form"); // 'form' | 'otp'
  const [otpKind, setOtpKind] = useState("signup"); // which form requested the OTP
  const [otpCode, setOtpCode] = useState("");
  const [otpError, setOtpError] = useState("");
  const [otpNotice, setOtpNotice] = useState("");
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpToken, setOtpToken] = useState("");
  const [otpTokens, setOtpTokens] = useState([]); // latest first, max 5 (delayed-SMS support)
  const [otpPhone, setOtpPhone] = useState("");
  const OTP_RESEND_FALLBACK_SECONDS = 60;

  const hideNotif = useCallback(() => setNotification((previous) => ({ ...previous, isVisible: false })), []);
  const showNotif = useCallback((message, type = "success") => {
    setNotification({ message: "", type, isVisible: false });
    setTimeout(() => setNotification({ message, type, isVisible: true }), 30);
  }, []);
  const handleClose = useCallback(() => { setShowForgotPassword(false); onClose?.(); }, [onClose]);

  useEffect(() => { if (resendSeconds <= 0) return undefined; const timer = setTimeout(() => setResendSeconds((value) => Math.max(0, value - 1)), 1000); return () => clearTimeout(timer); }, [resendSeconds]);
  useEffect(() => {
    if (!visible) {
      hideNotif(); setAuthMode("login"); setRedirecting(false); setShowPasswordUpdate(false); setPendingCustomer(null); setShowForgotPassword(false); setForgotStep("phone"); setForgotPhone(""); setForgotCode(""); setForgotOtpToken(""); setForgotPasswordValue(""); setForgotConfirmPassword(""); setResendSeconds(0);
      setSuccessRedirect({ show: false, title: "", message: "" }); setSignupData({ customerAccountNumber: "", firstName: "", lastName: "", password: "", contactNumber: "", email: "", address: "", imagePath: "", accountType: "customer" }); setLoginData({ contactNumber: "", password: "" }); setGuestData({ contactNumber: "" });
      setOtpStep("form"); setOtpKind("signup"); setOtpCode(""); setOtpError(""); setOtpNotice(""); setOtpBusy(false); setOtpToken(""); setOtpTokens([]); setOtpPhone("");
    } else setAuthMode(initialAuthMode === "signup" ? "signup" : "login");
  }, [visible, initialAuthMode, hideNotif]);
  useEffect(() => { hideNotif(); setRedirecting(false); setSuccessRedirect({ show: false, title: "", message: "" }); if (authMode !== "login") setShowForgotPassword(false); if (otpStep === "otp") { setOtpStep("form"); setOtpCode(""); setOtpError(""); setOtpNotice(""); setOtpToken(""); setOtpTokens([]); setOtpPhone(""); } }, [authMode, hideNotif]);
  useEffect(() => { if (visible && authMode === "signup") setSignupData((previous) => ({ ...previous, customerAccountNumber: uuidv4() })); }, [visible, authMode]);

  const persistSession = async (customer, version = getSessionVersion()) => {
    const raw = await AsyncStorage.getItem("customer");
    const existing = raw ? JSON.parse(raw) : {};
    const complete = { ...existing, ...customer, accessToken: customer?.accessToken || existing?.accessToken || null, loginStatus: true };
    await writeCustomer(complete, () => isSessionVersionCurrent(version));
    return complete;
  };

  const validateSignup = () => {
    if (!signupData.firstName.trim()) return showNotif("First name is required.", "error"), false;
    if (!signupData.lastName.trim()) return showNotif("Last name is required.", "error"), false;
    if (!isValidGhanaNumber(signupData.contactNumber)) return showNotif("Enter a valid Ghana mobile number (e.g. 024 123 4567).", "error"), false;
    if (!isStrongPassword(signupData.password)) return showNotif("Password does not meet requirements.", "error"), false;
    return true;
  };
  const validateLogin = () => {
    const phone = normalizePhone(loginData.contactNumber);
    if (phone.length !== 10) return showNotif("Contact number must be 10 digits.", "error"), false;
    if (!loginData.password) return showNotif("Password is required.", "error"), false;
    return true;
  };
  const validateGuest = () => {
    if (!isValidGhanaNumber(guestData.contactNumber)) return showNotif("Enter a valid Ghana mobile number (e.g. 024 123 4567).", "error"), false;
    return true;
  };

  /* ── Mandatory OTP registration flow ─────────────────────────────────────
   * Step 1  validate the form + phone number,
   * Step 2  send a real SMS OTP to the number,
   * Step 3  verify the OTP (single-use, expires, attempt-limited),
   * Step 4  ONLY THEN create the account and sign the user in.
   * The account is never created before verification — for regular and
   * guest registrations alike. */

  const resetOtpUi = () => {
    setOtpStep("form"); setOtpCode(""); setOtpError(""); setOtpNotice("");
    setOtpBusy(false); setOtpToken(""); setOtpTokens([]); setOtpPhone("");
    dispatch(resetRegistrationOtp());
  };

  const startRegistrationOtp = async (kind) => {
    const localPhone = normalizeGhanaLocalNumber(kind === "guest" ? guestData.contactNumber : signupData.contactNumber);
    if (!localPhone) {
      showNotif("Enter a valid Ghana mobile number (e.g. 024 123 4567).", "error");
      return;
    }
    setOtpKind(kind);
    setOtpBusy(true); setOtpError(""); setOtpNotice("");
    try {
      const result = await dispatch(sendRegistrationOtp({ msisdn: normalizeGhanaMsisdn(localPhone) })).unwrap();
      const token = result?.otpToken || "";
      if (token) {
        setOtpTokens((previous) => [token, ...previous].slice(0, 5));
        setOtpToken(token);
      }
      setOtpPhone(localPhone);
      setOtpCode("");
      setResendSeconds(Number(result?.resendCooldownSeconds) || OTP_RESEND_FALLBACK_SECONDS);
      setOtpStep("otp");
      
    } catch (error) {
      const retryAfter = Number(error?.retryAfterSeconds) || 0;
      if (retryAfter > 0) setResendSeconds(retryAfter);
      showNotif(messageFrom(error, "Could not send the verification code. Please try again."), "error");
    } finally { setOtpBusy(false); }
  };

  const resendRegistrationOtp = async () => {
    if (resendSeconds > 0 || otpBusy) return;
    const msisdn = normalizeGhanaMsisdn(otpPhone);
    if (!msisdn) { resetOtpUi(); return; }
    setOtpBusy(true); setOtpError(""); setOtpNotice("");
    try {
      const result = await dispatch(sendRegistrationOtp({ msisdn })).unwrap();
      const token = result?.otpToken || "";
      if (token) {
        setOtpTokens((previous) => [token, ...previous.filter((item) => item !== token)].slice(0, 5));
        setOtpToken(token);
      }
      setOtpCode("");
      setResendSeconds(Number(result?.resendCooldownSeconds) || OTP_RESEND_FALLBACK_SECONDS);
      setOtpNotice(`A new code was sent to ${otpPhone}.`);
    } catch (error) {
      const retryAfter = Number(error?.retryAfterSeconds) || 0;
      if (retryAfter > 0) setResendSeconds(retryAfter);
      setOtpError(messageFrom(error, "Could not resend the code. Please try again shortly."));
    } finally { setOtpBusy(false); }
  };

  const finishRegistrationWithSignIn = async (contactNumber, password, title, message) => {
    setSuccessRedirect({ show: true, title, message });
    try {
      const signedIn = await dispatch(loginCustomer({ contactNumber, password })).unwrap();
      if (!signedIn?.contactNumber) throw new Error("Could not retrieve account details.");
      const complete = await persistSession(signedIn);
      dispatch(setCurrentCustomer(complete));
      onSuccess?.(complete);
      setTimeout(() => { setSuccessRedirect({ show: false, title: "", message: "" }); handleClose(); }, 1100);
    } catch {
      // Account created and verified; a failed auto sign-in falls back to the form.
      setLoginData({ contactNumber, password });
      setTimeout(() => { setSuccessRedirect({ show: false, title: "", message: "" }); setAuthMode("login"); showNotif("Registration complete. Please sign in.", "success"); }, 1500);
    } finally {
      setLoading(false);
      resetOtpUi();
    }
  };

  const createAccountAfterVerification = async () => {
    if (otpKind === "guest") {
      const phone = normalizeGhanaLocalNumber(guestData.contactNumber);
      const payload = { customerAccountNumber: uuidv4(), firstName: "Guest", lastName: phone.slice(-4), password: phone, contactNumber: phone, email: `guest${phone}@franko.com`, address: "Guest Address", imagePath: "", accountType: "customer", phoneVerified: true, verificationMethod: "otp" };
      const result = await dispatch(createCustomer(payload)).unwrap();
      const { code, message } = getResponseInfo(result);
      if (code === "2") {
        showNotif(`${message || "Number already registered."} Please sign in.`, "error");
        setLoginData({ contactNumber: phone, password: phone });
        resetOtpUi(); setAuthMode("login");
        return;
      }
      if (code && code !== "1" && code !== "0") throw new Error(message || "Failed to create guest account.");
      await finishRegistrationWithSignIn(phone, phone, "Guest account ready!", "Your number is verified — signing you in…");
      return;
    }

    const payload = {
      ...signupData,
      customerAccountNumber: signupData.customerAccountNumber || uuidv4(),
      firstName: signupData.firstName.trim(),
      lastName: signupData.lastName.trim(),
      contactNumber: normalizeGhanaLocalNumber(signupData.contactNumber),
      email: signupData.email.trim(),
      address: signupData.address.trim(),
      imagePath: "",
      accountType: "customer",
      phoneVerified: true,
      verificationMethod: "otp",
    };
    const result = await dispatch(createCustomer(payload)).unwrap();
    const { code, message } = getResponseInfo(result);
    if (code === "2") {
      showNotif(`${message || "Account already exists."} Please sign in.`, "error");
      setLoginData((previous) => ({ ...previous, contactNumber: payload.contactNumber }));
      resetOtpUi(); setAuthMode("login");
      return;
    }
    if (code && code !== "1" && code !== "0") throw new Error(message || "Registration failed.");
    await finishRegistrationWithSignIn(payload.contactNumber, payload.password, "Account created!", "Your number is verified — signing you in…");
  };

  const confirmRegistrationOtp = async () => {
    if (otpBusy) return;
    const code = otpCode.trim();
    if (!/^\d{6}$/.test(code)) return setOtpError("Enter the 6-digit code from the SMS we sent you.");
    const msisdn = normalizeGhanaMsisdn(otpPhone);
    const latestToken = otpTokens[0] || otpToken;
    if (!msisdn || !latestToken) {
      setOtpError("Your verification request has expired. Please request a new code.");
      return;
    }
    setOtpBusy(true); setOtpError("");
    try {
      const result = await dispatch(verifyRegistrationOtp({ msisdn, code, otpToken: latestToken, otpTokens })).unwrap();
      if (result?.verified !== true) throw new Error("The code could not be verified.");
      setOtpNotice("Number verified! Creating your account…");
      setLoading(true);
      await createAccountAfterVerification();
    } catch (error) {
      const info = typeof error === "object" && error !== null ? error : {};
      if (info.expired) {
        setOtpTokens([]); setOtpToken(""); setOtpCode("");
        setOtpError("This code has expired. Please request a new one and try again.");
      } else {
        let message = messageFrom(info.message ?? error, "The code is invalid. Check it and try again.");
        const attempts = Number(info.attemptsRemaining);
        if (Number.isFinite(attempts) && attempts >= 0) {
          message += ` ${attempts} attempt${attempts === 1 ? "" : "s"} remaining.`;
        }
        setOtpError(message);
        setOtpCode("");
      }
    } finally { setOtpBusy(false); setLoading(false); }
  };

  const handleSignup = async () => {
    if (!validateSignup()) return;
    await startRegistrationOtp("signup");
  };

  const handleLogin = async () => {
    if (!validateLogin()) return;
    setLoading(true);
    const contactNumber = normalizePhone(loginData.contactNumber);
    const version = getSessionVersion();
    try {
      const result = await dispatch(loginCustomer({ contactNumber, password: loginData.password })).unwrap();
      if (String(result?.accountStatus) === "0") { setPendingCustomer(result); setShowPasswordUpdate(true); return; }
      if (!result?.contactNumber) throw new Error("Could not retrieve account details.");
      const complete = await persistSession(result, version);
      if (!isSessionVersionCurrent(version)) return;
      dispatch(setCurrentCustomer(complete));
      onSuccess?.(complete);
      showNotif("Welcome back!", "success");
      setTimeout(handleClose, 900);
    } catch (error) {
      const message = messageFrom(error, "Login failed.");
      const lower = message.toLowerCase();
      if (lower.includes("not found") || lower.includes("no account") || lower.includes("no customer")) {
        setRedirecting(true); showNotif("No account found. Redirecting to register…", "error");
        setSignupData((previous) => ({ ...previous, contactNumber, customerAccountNumber: uuidv4() }));
        setTimeout(() => { setRedirecting(false); setAuthMode("signup"); }, 1500);
      } else showNotif(message, "error");
    } finally { setLoading(false); }
  };

  const handleGuest = async () => {
    if (!validateGuest()) return;
    // Guest registration can no longer bypass phone verification: the same
    // SMS OTP flow gates guest account creation.
    await startRegistrationOtp("guest");
  };

  const sendForgotCode = async () => {
    const msisdn = normalizeGhanaMsisdn(forgotPhone);
    if (!msisdn) return showNotif("Enter a valid Ghana mobile number.", "error");
    setLoading(true);
    try {
      const result = await dispatch(sendCustomerPasswordResetOtp({ msisdn })).unwrap();
      setForgotOtpToken(result.otpToken);
      setForgotStep("otp");
      setResendSeconds(Number(result.resendCooldownSeconds) || 45);
      showNotif(result.message || "If the number is registered, a code has been sent.", "success");
    } catch (error) { showNotif(messageFrom(error, "Could not send the OTP."), "error"); }
    finally { setLoading(false); }
  };

  const verifyForgotCode = async () => {
    if (!/^\d{6}$/.test(forgotCode.trim())) return showNotif("Enter the 6-digit verification code.", "error");
    if (!forgotOtpToken) return showNotif("Request a new verification code first.", "error");
    setLoading(true);
    try {
      const msisdn = normalizeGhanaMsisdn(forgotPhone);
      const result = await dispatch(verifyCustomerPasswordResetOtp({ msisdn, code: forgotCode.trim(), otpToken: forgotOtpToken })).unwrap();
      if (result?.verified !== true) throw new Error("The code could not be verified.");
      setForgotStep("password");
    } catch (error) { showNotif(messageFrom(error, "The code is invalid or expired."), "error"); }
    finally { setLoading(false); }
  };

  const saveForgotPassword = async () => {
    if (!isStrongPassword(forgotPasswordValue)) return showNotif("Password does not meet requirements.", "error");
    if (forgotPasswordValue !== forgotConfirmPassword) return showNotif("Passwords do not match.", "error");
    const msisdn = normalizeGhanaMsisdn(forgotPhone);
    const contactNumber = localPhoneFromMsisdn(msisdn);
    setLoading(true);
    try {
      await dispatch(resetPassword({ contactNumber, newPassword: forgotPasswordValue })).unwrap();
      setLoginData({ contactNumber, password: "" });
      setShowForgotPassword(false); setForgotStep("phone"); setForgotCode(""); setForgotOtpToken(""); setForgotPasswordValue(""); setForgotConfirmPassword("");
      showNotif("Password reset successfully. Please sign in.", "success");
    } catch (error) { showNotif(messageFrom(error, "Could not reset the password."), "error"); }
    finally { setLoading(false); }
  };

  const handlePasswordUpdateSuccess = async (updatedCustomer) => {
    setShowPasswordUpdate(false); setPendingCustomer(null);
    try {
      const complete = await persistSession(updatedCustomer);
      dispatch(setCurrentCustomer(complete));
      onSuccess?.(complete);
      showNotif("Password updated. You are now signed in.", "success");
      setTimeout(handleClose, 1000);
    } catch (error) { showNotif(messageFrom(error, "Could not restore your session."), "error"); }
  };

  const onLogin = (name, value) => setLoginData((previous) => ({ ...previous, [name]: value }));
  const onSignup = (name, value) => setSignupData((previous) => ({ ...previous, [name]: value }));
  const onGuest = (name, value) => setGuestData((previous) => ({ ...previous, [name]: value }));

  const headings = {
    login: { title: showForgotPassword ? "Reset your password" : "Welcome back", sub: showForgotPassword ? "Verify your contact number to continue" : "Sign in to continue shopping" },
    signup: { title: otpStep === "otp" ? "Verify your number" : "Create account", sub: otpStep === "otp" ? "One quick check before your account is created" : "Join Franko Trading today" },
    guest: { title: otpStep === "otp" ? "Verify your number" : "Quick checkout", sub: otpStep === "otp" ? "One quick check before your account is created" : "Continue as a guest" },
  };
  const tabs = [{ key: "login", label: "Sign In", icon: "👤" }, { key: "signup", label: "Register", icon: "＋" }, { key: "guest", label: "Guest", icon: "🤝" }];

  const renderForgotPassword = () => <View style={styles.form}>
    <TouchableOpacity style={styles.backLink} onPress={() => setShowForgotPassword(false)}><Text style={styles.linkText}>‹  Back to Sign In</Text></TouchableOpacity>
    <Text style={styles.resetHeading}>{forgotStep === "phone" ? "Forgot password?" : forgotStep === "otp" ? "Verify your number" : "Create a new password"}</Text>
    <Text style={styles.resetDescription}>{forgotStep === "phone" ? "Enter the phone number linked to your account." : forgotStep === "otp" ? `Enter the 6-digit code sent to ${forgotPhone}.` : "Choose a strong new password."}</Text>
    {forgotStep === "phone" && <>
      <Field icon="📱" label="Phone Number" placeholder="024 123 4567" name="forgotPhone" value={forgotPhone} onChangeText={(_, value) => setForgotPhone(value)} keyboardType="phone-pad" />
      <TouchableOpacity style={[styles.primaryButton, loading && styles.disabledButton]} onPress={sendForgotCode} disabled={loading}>{loading ? <ActivityIndicator color="#fff" style={styles.spinner} /> : null}<Text style={styles.primaryButtonText}>{loading ? "Sending…" : "Send verification code →"}</Text></TouchableOpacity>
    </>}
    {forgotStep === "otp" && <>
      <Field icon="🔐" label="6-digit verification code" placeholder="Enter code" name="forgotCode" value={forgotCode} onChangeText={(_, value) => setForgotCode(normalizePhone(value).slice(0, 6))} keyboardType="number-pad" />
      <TouchableOpacity style={[styles.primaryButton, loading && styles.disabledButton]} onPress={verifyForgotCode} disabled={loading}>{loading ? <ActivityIndicator color="#fff" style={styles.spinner} /> : null}<Text style={styles.primaryButtonText}>{loading ? "Verifying…" : "Verify code →"}</Text></TouchableOpacity>
      <View style={styles.resendRow}><Text style={styles.subtleText}>Didn’t receive a code?</Text><TouchableOpacity onPress={sendForgotCode} disabled={loading || resendSeconds > 0}><Text style={[styles.linkText, (loading || resendSeconds > 0) && styles.disabledLink]}>{resendSeconds > 0 ? `Resend in ${resendSeconds}s` : "Resend code"}</Text></TouchableOpacity></View>
    </>}
    {forgotStep === "password" && <>
      <Field icon="🔒" label="New Password" placeholder="Create a strong password" name="forgotPassword" value={forgotPasswordValue} onChangeText={(_, value) => setForgotPasswordValue(value)} isPassword />
      <StrengthMeter password={forgotPasswordValue} />
      <Field icon="🔒" label="Confirm New Password" placeholder="Re-enter new password" name="forgotConfirmPassword" value={forgotConfirmPassword} onChangeText={(_, value) => setForgotConfirmPassword(value)} isPassword />
      <TouchableOpacity style={[styles.primaryButton, loading && styles.disabledButton]} onPress={saveForgotPassword} disabled={loading}>{loading ? <ActivityIndicator color="#fff" style={styles.spinner} /> : null}<Text style={styles.primaryButtonText}>{loading ? "Updating…" : "Reset password →"}</Text></TouchableOpacity>
    </>}
  </View>;

  const renderOtpPanel = (kind) => <View style={styles.form}>
    <Text style={styles.resetHeading}>Verify your number</Text>
    <Text style={styles.resetDescription}>Enter the 6-digit code sent via SMS to {otpPhone}. {kind === "guest" ? "Your guest account" : "Your account"} is created only after this check.</Text>
    {otpNotice ? <View style={styles.otpNoticeBox}><Text style={styles.otpNoticeText}>{otpNotice}</Text></View> : null}
    {otpError ? <Text style={styles.errorBox}>{otpError}</Text> : null}
    <Field icon="🔐" label="6-digit verification code" placeholder="Enter code" name="otpCode" value={otpCode} onChangeText={(_, value) => setOtpCode(normalizePhone(value).slice(0, 6))} keyboardType="number-pad" />
    <TouchableOpacity style={[styles.primaryButton, otpBusy && styles.disabledButton]} onPress={confirmRegistrationOtp} disabled={otpBusy}>
      {otpBusy ? <ActivityIndicator color="#fff" style={styles.spinner} /> : null}
      <Text style={styles.primaryButtonText}>{otpBusy ? "Verifying…" : kind === "guest" ? "Verify & Continue →" : "Verify & Create Account →"}</Text>
    </TouchableOpacity>
    <View style={styles.resendRow}>
      <Text style={styles.subtleText}>Didn’t receive a code?</Text>
      <TouchableOpacity onPress={resendRegistrationOtp} disabled={otpBusy || resendSeconds > 0}>
        <Text style={[styles.linkText, (otpBusy || resendSeconds > 0) && styles.disabledLink]}>{resendSeconds > 0 ? `Resend in ${resendSeconds}s` : "Resend code"}</Text>
      </TouchableOpacity>
    </View>
    <TouchableOpacity style={styles.backLink} onPress={() => { if (!otpBusy) resetOtpUi(); }} accessibilityRole="button"><Text style={styles.linkText}>‹ Edit phone number</Text></TouchableOpacity>
  </View>;

  const renderContent = () => {
    if (authMode === "login" && showForgotPassword) return renderForgotPassword();
    if (authMode === "login") return <View style={styles.form}>
      <SuccessBanner title={successRedirect.title} message={successRedirect.message} visible={successRedirect.show} />
      {redirecting && <View style={styles.warnBanner}><Text style={styles.warnIcon}>⚠</Text><View style={styles.warnBody}><Text style={styles.warnTitle}>Account not found</Text><Text style={styles.warnSub}>Redirecting to register…</Text></View><ActivityIndicator color="#B45309" /></View>}
      <Field icon="📱" label="Phone Number" placeholder="Enter 10-digit number" name="contactNumber" value={loginData.contactNumber} onChangeText={onLogin} keyboardType="phone-pad" />
      <Field icon="🔒" label="Password" placeholder="Enter your password" name="password" value={loginData.password} onChangeText={onLogin} isPassword />
      <TouchableOpacity style={styles.forgotLinkRow} onPress={() => { setForgotPhone(loginData.contactNumber); setForgotStep("phone"); setShowForgotPassword(true); }} accessibilityRole="button"><Text style={styles.linkText}>Forgot password?</Text></TouchableOpacity>
      <TouchableOpacity style={[styles.primaryButton, (loading || redirecting) && styles.disabledButton]} onPress={handleLogin} disabled={loading || redirecting}>{loading ? <ActivityIndicator color="#fff" style={styles.spinner} /> : null}<Text style={styles.primaryButtonText}>{loading ? "Signing in…" : "Sign In →"}</Text></TouchableOpacity>
      <View style={styles.links}><Text style={styles.subtleText}>Don’t have an account? </Text><TouchableOpacity onPress={() => setAuthMode("signup")}><Text style={styles.linkText}>Register</Text></TouchableOpacity><Text style={styles.dot}> · </Text><TouchableOpacity onPress={() => setAuthMode("guest")}><Text style={styles.linkText}>Guest</Text></TouchableOpacity></View>
    </View>;
    if (authMode === "signup") {
      if (otpStep === "otp") return renderOtpPanel("signup");
      return <View style={styles.form}>
      <SuccessBanner title={successRedirect.title} message={successRedirect.message} visible={successRedirect.show} />
      <View style={styles.row}><Field icon="👤" label="First Name" placeholder="First name" name="firstName" value={signupData.firstName} onChangeText={onSignup} style={styles.half} /><Field icon="👤" label="Last Name" placeholder="Last name" name="lastName" value={signupData.lastName} onChangeText={onSignup} style={styles.half} /></View>
      <Field icon="📱" label="Phone Number" placeholder="e.g. 024 123 4567" name="contactNumber" value={signupData.contactNumber} onChangeText={onSignup} keyboardType="phone-pad" />
      <Field icon="📧" label="Email (optional)" placeholder="your@email.com" name="email" value={signupData.email} onChangeText={onSignup} keyboardType="email-address" />
      <Field icon="🏠" label="Address" placeholder="Your address" name="address" value={signupData.address} onChangeText={onSignup} />
      <Field icon="🔒" label="Password" placeholder="Create a strong password" name="password" value={signupData.password} onChangeText={onSignup} isPassword />
      <StrengthMeter password={signupData.password} />
      <TouchableOpacity style={[styles.primaryButton, (loading || successRedirect.show) && styles.disabledButton]} onPress={handleSignup} disabled={loading || successRedirect.show}>{loading || otpBusy ? <ActivityIndicator color="#fff" style={styles.spinner} /> : null}<Text style={styles.primaryButtonText}>{otpBusy ? "Sending code…" : "Continue →"}</Text></TouchableOpacity>
    
      <View style={styles.links}><Text style={styles.subtleText}>Already have an account? </Text><TouchableOpacity onPress={() => setAuthMode("login")}><Text style={styles.linkText}>Sign in</Text></TouchableOpacity></View>
    </View>;
    }
    if (otpStep === "otp") return renderOtpPanel("guest");
    return <View style={styles.form}>
     
      <Field icon="📱" label="Phone Number" placeholder="e.g. 024 123 4567" name="contactNumber" value={guestData.contactNumber} onChangeText={onGuest} keyboardType="phone-pad" />
      <TouchableOpacity style={[styles.primaryButton, loading && styles.disabledButton]} onPress={handleGuest} disabled={loading || otpBusy}>{loading || otpBusy ? <ActivityIndicator color="#fff" style={styles.spinner} /> : null}<Text style={styles.primaryButtonText}>{otpBusy ? "Sending code…" : "Continue →"}</Text></TouchableOpacity>
      <View style={styles.links}><TouchableOpacity onPress={() => setAuthMode("signup")}><Text style={styles.linkText}>Register instead</Text></TouchableOpacity><Text style={styles.dot}> · </Text><TouchableOpacity onPress={() => setAuthMode("login")}><Text style={styles.linkText}>Sign in</Text></TouchableOpacity></View>
    </View>;
  };

  return <Modal visible={visible} animationType="slide" transparent onRequestClose={handleClose}>
    <KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <Notification message={notification.message} type={notification.type} isVisible={notification.isVisible} onClose={hideNotif} />
      {showPasswordUpdate && pendingCustomer ? <UpdatePasswordModal customer={pendingCustomer} onSuccess={handlePasswordUpdateSuccess} onClose={() => { setShowPasswordUpdate(false); setPendingCustomer(null); showNotif("Password update cancelled.", "error"); }} /> : null}
      <View style={styles.modal}>
        <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <View style={styles.header}>
            <TouchableOpacity style={styles.closeButton} onPress={handleClose} accessibilityRole="button"><Text style={styles.closeText}>×</Text></TouchableOpacity>
            <Image source={frankoLogo} style={styles.logo} resizeMode="contain" />
            <Text style={styles.heading}>{headings[authMode].title}</Text>
            <Text style={styles.subtitle}>{headings[authMode].sub}</Text>
          </View>
          <View style={styles.tabs}>{[{ key: "login", label: "Sign In", icon: "👤" }, { key: "signup", label: "Register", icon: "＋" }, { key: "guest", label: "Guest", icon: "🤝" }].map((tab) => <TouchableOpacity key={tab.key} style={[styles.tab, authMode === tab.key && styles.activeTab]} onPress={() => { setShowForgotPassword(false); setAuthMode(tab.key); }}><Text style={styles.tabIcon}>{tab.icon}</Text><Text style={[styles.tabText, authMode === tab.key && styles.activeTabText]}>{tab.label}</Text></TouchableOpacity>)}</View>
          <View style={styles.content}>{renderContent()}</View>
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  </Modal>;
};

const styles = StyleSheet.create({
  notification: { position: "absolute", top: Platform.OS === "ios" ? 58 : 34, left: 16, right: 16, zIndex: 9999, elevation: 20, borderRadius: 12, padding: 13, flexDirection: "row", alignItems: "center" },
  notificationMark: { width: 24, height: 24, borderRadius: 12, backgroundColor: "#FFFFFF33", textAlign: "center", textAlignVertical: "center", color: "#FFFFFF", fontWeight: "900", marginRight: 10 },
  notificationText: { flex: 1, color: "#FFFFFF", fontSize: 13, lineHeight: 18 }, notificationClose: { paddingHorizontal: 8 }, notificationCloseText: { color: "#FFFFFF", fontSize: 22 },
  overlay: { flex: 1, backgroundColor: "rgba(0,0,0,.62)", justifyContent: "center", alignItems: "center", padding: 18 },
  modal: { width: "100%", maxHeight: height * 0.92, backgroundColor: "#FFFFFF", borderRadius: 16, overflow: "hidden", borderWidth: 1, borderColor: COLORS.border, elevation: 16 },
  scroll: { flexGrow: 1, paddingBottom: 10 },
  header: { alignItems: "center", paddingTop: 26, paddingHorizontal: 24, position: "relative" },
  closeButton: { position: "absolute", zIndex: 2, top: 14, right: 14, width: 34, height: 34, borderRadius: 17, borderWidth: 1, borderColor: COLORS.border, alignItems: "center", justifyContent: "center", backgroundColor: "#FFFFFF" },
  closeText: { fontSize: 23, lineHeight: 25, color: COLORS.muted }, logo: { width: 64, height: 64, marginBottom: 12 }, heading: { color: COLORS.ink, fontSize: 22, fontWeight: "900", textAlign: "center" }, subtitle: { color: COLORS.muted, fontSize: 13, marginTop: 4, textAlign: "center" },
  tabs: { flexDirection: "row", marginHorizontal: 20, marginTop: 18, backgroundColor: "#EEF5EF", borderRadius: 10, padding: 4 }, tab: { flex: 1, paddingVertical: 10, borderRadius: 8, alignItems: "center", justifyContent: "center", flexDirection: "row" }, activeTab: { backgroundColor: "#FFFFFF", elevation: 2 }, tabIcon: { fontSize: 14, marginRight: 5 }, tabText: { fontSize: 12, fontWeight: "700", color: "#7B887F" }, activeTabText: { color: COLORS.green },
  content: { padding: 20, paddingBottom: 26 }, form: { width: "100%" }, row: { flexDirection: "row", gap: 10 }, half: { flex: 1 },
  field: { marginBottom: 13 }, fieldLabel: { fontSize: 12, fontWeight: "700", color: "#526359", marginBottom: 6 }, fieldInner: { minHeight: 48, flexDirection: "row", alignItems: "center", borderWidth: 1.4, borderColor: COLORS.border, borderRadius: 9, backgroundColor: "#FFFFFF", overflow: "hidden" }, fieldFocused: { borderColor: COLORS.green }, fieldIcon: { width: 42, textAlign: "center", fontSize: 16 }, fieldInput: { flex: 1, minHeight: 46, paddingHorizontal: 4, paddingRight: 12, color: COLORS.ink, fontSize: 14 }, fieldToggle: { width: 42, height: 46, justifyContent: "center", alignItems: "center" }, eyeText: { color: COLORS.muted, fontSize: 18 },
  meterWrap: { paddingTop: 1, marginBottom: 13 }, meterHeader: { flexDirection: "row", alignItems: "center", gap: 9, marginBottom: 7 }, meterBars: { flex: 1, flexDirection: "row", gap: 3 }, meterBar: { height: 4, flex: 1, borderRadius: 4 }, meterLabel: { fontSize: 11, fontWeight: "800" }, meterRules: { flexDirection: "row", flexWrap: "wrap", gap: 5 }, meterRule: { width: "48%", flexDirection: "row", alignItems: "center", gap: 5 }, meterCheck: { height: 14, width: 14, borderRadius: 7, borderWidth: 1.4, alignItems: "center", justifyContent: "center" }, meterCheckText: { color: "#FFFFFF", fontSize: 9, fontWeight: "900" }, meterRuleText: { fontSize: 10, color: "#8B9890" }, meterRulePassed: { color: COLORS.ink },
  primaryButton: { minHeight: 48, borderRadius: 9, marginTop: 4, marginBottom: 15, backgroundColor: COLORS.green, alignItems: "center", justifyContent: "center", flexDirection: "row", paddingHorizontal: 12, elevation: 3 }, disabledButton: { opacity: 0.62 }, buttonSpinner: { marginRight: 8 }, primaryButtonText: { color: "#FFFFFF", fontWeight: "800", fontSize: 14 },
  links: { flexDirection: "row", justifyContent: "center", alignItems: "center", flexWrap: "wrap" }, subtleText: { color: COLORS.muted, fontSize: 12 }, linkText: { color: COLORS.green, fontWeight: "800", fontSize: 12 }, dot: { color: "#9CA3AF" }, forgotLinkRow: { alignSelf: "flex-end", paddingVertical: 4, marginTop: -7, marginBottom: 8 }, disabledLink: { color: "#9CA3AF" }, resendRow: { flexDirection: "row", justifyContent: "center", alignItems: "center", marginTop: 1, gap: 6 }, resetHeading: { color: COLORS.ink, fontSize: 19, fontWeight: "900", marginTop: 3 }, resetDescription: { color: COLORS.muted, fontSize: 13, lineHeight: 19, marginTop: 3, marginBottom: 10 }, backLink: { alignSelf: "flex-start", paddingVertical: 5 },
  successBanner: { borderRadius: 9, backgroundColor: "#EEF7EF", borderColor: "#BCDCC5", borderWidth: 1, padding: 12, flexDirection: "row", alignItems: "center", marginBottom: 12 }, successIcon: { color: COLORS.green, fontWeight: "900", fontSize: 18, marginRight: 10 }, successBody: { flex: 1 }, successTitle: { color: COLORS.green, fontSize: 13, fontWeight: "900" }, successMessage: { color: COLORS.green, fontSize: 11, marginTop: 3 }, warnBanner: { flexDirection: "row", alignItems: "center", backgroundColor: "#FFFBEB", borderColor: "#FDE68A", borderWidth: 1, borderRadius: 9, padding: 12, marginBottom: 12 }, warnIcon: { marginRight: 10, color: "#B45309" }, warnBody: { flex: 1 }, warnTitle: { color: "#92400E", fontWeight: "800", fontSize: 12 }, warnSub: { color: "#B45309", fontSize: 11, marginTop: 3 }, guestBox: { backgroundColor: "#EEF7EF", borderColor: "#D5E6DB", borderWidth: 1, borderRadius: 9, padding: 14, marginBottom: 14 }, guestTitle: { fontSize: 13, fontWeight: "800", color: COLORS.green }, guestDescription: { fontSize: 12, color: COLORS.muted, lineHeight: 17, marginTop: 4 },
  otpNoticeBox: { backgroundColor: "#EEF7EF", borderColor: "#BCDCC5", borderWidth: 1, borderRadius: 8, padding: 10, marginBottom: 10 }, otpNoticeText: { color: COLORS.green, fontSize: 12, lineHeight: 17 }, otpHintText: { color: COLORS.muted, fontSize: 11, lineHeight: 15, textAlign: "center", marginTop: -8, marginBottom: 12 },
  passwordOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,.7)", justifyContent: "center", alignItems: "center", padding: 18 }, passwordCard: { backgroundColor: "#FFFFFF", borderRadius: 16, width: "100%", maxWidth: 430, maxHeight: height * 0.9, overflow: "hidden" }, passwordStrip: { height: 4, backgroundColor: COLORS.green }, passwordScroll: { flexGrow: 1 }, passwordHeader: { alignItems: "center", padding: 22 }, passwordLock: { fontSize: 30, marginBottom: 8 }, passwordTitle: { color: COLORS.ink, fontSize: 19, fontWeight: "900", textAlign: "center" }, passwordDesc: { color: COLORS.muted, fontSize: 12, lineHeight: 18, textAlign: "center", marginTop: 6 }, passwordBody: { paddingHorizontal: 20, paddingBottom: 22 }, customerBadge: { padding: 12, borderRadius: 8, backgroundColor: "#F4F8F4", marginBottom: 12 }, customerBadgeName: { color: COLORS.ink, fontSize: 13, fontWeight: "800" }, customerBadgePhone: { color: COLORS.muted, fontSize: 12, marginTop: 2 }, errorBox: { color: COLORS.red, backgroundColor: "#FFF1F1", borderWidth: 1, borderColor: "#F5C6C6", borderRadius: 8, padding: 10, marginBottom: 10, fontSize: 12 }, doneBox: { alignItems: "center", padding: 32 }, doneIcon: { fontSize: 34, color: COLORS.green, fontWeight: "900" }, doneText: { color: COLORS.ink, fontSize: 16, fontWeight: "900", marginTop: 10 }, doneSub: { color: COLORS.muted, fontSize: 12, marginTop: 5 }, cancelButton: { alignItems: "center", padding: 10 }, cancelText: { color: COLORS.muted, fontSize: 13, fontWeight: "700" },
});

export default SignupScreen;


import { createWebSafeStyles } from '../../theme/webSafeStyles';
import React, { useState, useRef, useEffect, useCallback } from "react";
import {
  View,
  TouchableOpacity,
  ActivityIndicator,
  Image,
  Alert,
  Animated,
  Modal,
  Platform,
  Pressable,
  ScrollView,
} from 'react-native';
import Text from '../../components/AppText';
import CachedImage from '../../components/CachedImage';
import { Ionicons } from "@expo/vector-icons";
import { useDispatch } from "react-redux";
import { checkTransactionStatus } from '../../redux/slice/paymentSlice';
import {
  FRIENDLY_PRICE_UPDATE_MSG,
  checkOutOrder,
  getResponseMeta,
  updateOrderDelivery,
  validateCart,
} from '../../redux/slice/orderSlice';
import { clearCart } from '../../redux/slice/cartSlice';
import AsyncStorage from "@react-native-async-storage/async-storage";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { assertOrderAccepted, paymentOutcome } from '../../utils/checkoutFlow';

const mtnLogo      = require('../../assets/momo.png');
const vodafoneLogo = require('../../assets/voda.jpeg');
const atLogo       = require('../../assets/AT.png');

const CART_KEYS_TO_CLEAR = [
  "cart", "cartId", "cartDetails", "checkoutDetails",
  "pendingOrderId", "selectedLocation", "orderDeliveryDetails",
];

const AUTO_CHECK_DELAY_MS = 120_000;

const C = {
  primary:      "#086942",
  primaryGhost: "#E6FAEF",
  primaryBorder:"#B7E4C7",
  bg:           "#F8FAFC",
  surface:      "#FFFFFF",
  ink:          "#0F172A",
  sub:          "#64748B",
  muted:        "#94A3B8",
  border:       "#E2E8F0",
  borderLight:  "#F1F5F9",
  danger:       "#DC2626",
  dangerGhost:  "#FEF2F2",
  warning:      "#D97706",
  warningGhost: "#FFFBEB",
  warningBorder:"#FDE68A",
  white:        "#FFFFFF",
  overlay:      "rgba(15, 23, 42, 0.58)",

  mtn:        { accent: "#D97706", bg: "#FFFBEB", border: "#FDE68A" },
  vodafone:   { accent: "#DC2626", bg: "#FEF2F2", border: "#FECACA" },
  airteltigo: { accent: "#2563EB", bg: "#EFF6FF", border: "#BFDBFE" },
};

const fmt = (v) => {
  const n = Number(v) || 0;
  return `GH₵${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

const itemImageUri = (p) =>
  p ? `https://testing.frankotrading.com/Media/Products_Images/${p.split("\\").pop()}` : null;

const formatMomo = (num) => {
  if (!num) return "";
  const c = String(num).replace(/\D/g, "");
  if (c.length === 12) return `+${c.slice(0, 3)} ${c.slice(3, 6)} ${c.slice(6, 9)} ${c.slice(9)}`;
  if (c.length === 10) return `${c.slice(0, 3)} ${c.slice(3, 6)} ${c.slice(6)}`;
  return c;
};

const isPaymentSuccess = (response) => paymentOutcome(response) === 'success';

const formatAutoCheckTime = (seconds) => {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
};

const NETWORK_CONFIG = {
  mtn: {
    name: "MTN Mobile Money", short: "MTN MoMo",
    logo: mtnLogo, theme: C.mtn, ussd: "*170#",
    steps: [
      { title: "Dial *170#",      desc: "Open dialer & enter USSD code" },
      { title: "Select Option 6", desc: "Choose 'My Wallet'" },
      { title: "Select Option 3", desc: "Navigate to 'My Approvals'" },
      { title: "Enter MoMo PIN",  desc: "4-digit PIN to see pending requests" },
      { title: "Find Transaction",desc: "Look for 'Franko Trading' in the list" },
      { title: "Approve Payment", desc: "Select YES to confirm payment" },
    ],
    tip: "Or open MTN MoMo app → Tap 'Approve' → Confirm with PIN",
  },
  vodafone: {
    name: "Telecel Cash", short: "Telecel Cash",
    logo: vodafoneLogo, theme: C.vodafone, ussd: "*110#",
    steps: [
      { title: "Dial *110#",      desc: "Open dialer & enter USSD code" },
      { title: "Select Option 4", desc: "Choose 'Make Payments'" },
      { title: "Select Option 8", desc: "Navigate to 'Pending Approvals'" },
      { title: "Enter PIN",       desc: "Type PIN to view pending transactions" },
      { title: "Find Transaction",desc: "Look for 'Franko Trading' in the list" },
      { title: "Approve Payment", desc: "Select YES to confirm payment" },
    ],
    tip: "Or open Telecel Cash app → Pending → Approve with PIN",
  },
  airteltigo: {
    name: "AT Money", short: "AT Money",
    logo: atLogo, theme: C.airteltigo, ussd: "*110#",
    steps: [
      { title: "Dial *110#",      desc: "Open dialer & enter USSD code" },
      { title: "Select Option 6", desc: "Choose 'Wallet' / 'AT Money'" },
      { title: "Select Pending",  desc: "Navigate to pending requests" },
      { title: "Enter PIN",       desc: "Type 4-digit PIN to view transactions" },
      { title: "Find Transaction",desc: "Look for 'Franko Trading' in the list" },
      { title: "Approve Payment", desc: "Select Approve to confirm" },
    ],
    tip: "Or open AT Money app → Pending Approvals → Approve",
  },
};

const API_TO_KEY = {
  MTN: "mtn", VODAFONE: "vodafone", TIGO: "airteltigo",
  VOD: "vodafone", ATL: "airteltigo", ATT: "airteltigo",
  mtn: "mtn", vodafone: "vodafone", airteltigo: "airteltigo",
};

const getNetworkConfig = (code) =>
  NETWORK_CONFIG[API_TO_KEY[code] ?? String(code ?? "").toLowerCase()] ?? NETWORK_CONFIG.mtn;

const PulsingDot = ({ color = C.primary, size = 7 }) => {
  const anim = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(anim, { toValue: 0.25, duration: 750, useNativeDriver: true }),
      Animated.timing(anim, { toValue: 1,    duration: 750, useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [anim]);
  return (
    <Animated.View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: color,
        opacity: anim,
      }}
    />
  );
};

const PaymentHelpScreen = ({ navigation, route }) => {
  const dispatch = useDispatch();
  const insets   = useSafeAreaInsets();

  const {
    orderId,
    network: networkApiCode,
    momoNumber,
    amount,
    checkoutDetails,
    addressDetails,
    cartItems = [],
  } = route?.params ?? {};

  const cfg       = getNetworkConfig(networkApiCode);
  const { theme } = cfg;
  const itemCount = cartItems.length;

  const [autoCheckCountdown, setAutoCheckCountdown] = useState(AUTO_CHECK_DELAY_MS / 1000);
  const [manualVerifying, setManualVerifying]       = useState(false);
  const [redirecting, setRedirecting]               = useState(false);
  const [resultStatus, setResultStatus]             = useState(null); // "success" | "failed" | null
  const [showSteps, setShowSteps]                   = useState(false);
  const [showSummary, setShowSummary]               = useState(false);
  const [lastCheckResult, setLastCheckResult]       = useState(null); // "not_confirmed" | null

  const mountedRef         = useRef(true);
  const paymentResolvedRef = useRef(false);
  const autoCheckFiredRef  = useRef(false);
  const orderProcessedRef  = useRef(false);
  const autoCheckTimerRef  = useRef(null);
  const autoCountdownRef   = useRef(null);
  const redirectTimerRef   = useRef(null);

  const clearAllTimers = useCallback(() => {
    if (autoCheckTimerRef.current) clearTimeout(autoCheckTimerRef.current);
    if (autoCountdownRef.current)  clearInterval(autoCountdownRef.current);
    if (redirectTimerRef.current)  clearTimeout(redirectTimerRef.current);
    autoCheckTimerRef.current = null;
    autoCountdownRef.current  = null;
    redirectTimerRef.current  = null;
  }, []);

  useEffect(() => {
    return () => {
      mountedRef.current = false;
      clearAllTimers();
    };
  }, [clearAllTimers]);

  const clearStorage = useCallback(async () => {
    try { await AsyncStorage.multiRemove(CART_KEYS_TO_CLEAR); } catch (_) {}
  }, []);

  const processOrder = useCallback(async () => {
    if (orderProcessedRef.current) return;
    orderProcessedRef.current = true;

    const retry = async (fn, n = 3) => {
      let err;
      for (let i = 1; i <= n; i++) {
        try { return await fn(); }
        catch (e) { err = e; if (i < n) await new Promise(r => setTimeout(r, 2 ** i * 1000)); }
      }
      throw err;
    };

    try {
      const cartId = (await AsyncStorage.getItem("cartId")) || checkoutDetails?.Cartid;
      if (!cartId) throw new Error("The cart reference is missing. Please contact support.");

      const validation = await retry(() =>
        dispatch(validateCart({ cartId })).unwrap()
      );
      const validationMeta = getResponseMeta(validation);
      if (validationMeta.code === "0") {
        throw new Error(FRIENDLY_PRICE_UPDATE_MSG);
      }
      if (validationMeta.code !== "1") {
        throw new Error(validationMeta.rawMessage || "Could not validate the cart after payment.");
      }

      const orderResult = await retry(() =>
        dispatch(checkOutOrder({ ...checkoutDetails, Cartid: cartId })).unwrap()
      );
      assertOrderAccepted(orderResult);

      const deliveryResult = await retry(() =>
        dispatch(updateOrderDelivery(addressDetails)).unwrap()
      );
      assertOrderAccepted(deliveryResult);
      await dispatch(clearCart()).unwrap().catch(() => {});
      await clearStorage();
    } catch (e) {
      orderProcessedRef.current = false;
      throw e;
    }
  }, [dispatch, checkoutDetails, addressDetails, clearStorage]);

  const handlePaymentSuccessFlow = useCallback(async () => {
    if (paymentResolvedRef.current) return;
    paymentResolvedRef.current = true;
    clearAllTimers();

    if (!mountedRef.current) return;

    try {
      await processOrder();
    } catch (e) {
      if (mountedRef.current) {
        Alert.alert(
          "Payment Confirmed — Order Needs Assistance",
          `Your payment was confirmed, but we could not record the order. Reference: ${orderId}. Please contact support.`,
          [
            {
              text: "Contact Support",
              onPress: () => navigation.reset({
                index: 0,
                routes: [{ name: "CustomerService", params: { orderId, paymentConfirmed: true } }],
              }),
            },
          ],
          { cancelable: false }
        );
      }
      return;
    }

    if (!mountedRef.current) return;
    setResultStatus("success");
    setRedirecting(true);
    redirectTimerRef.current = setTimeout(() => {
      if (!mountedRef.current) return;
      navigation.reset({
        index: 0,
        routes: [{ name: "OrderPlacedScreen", params: { orderId } }],
      });
    }, 1500);
  }, [clearAllTimers, processOrder, navigation, orderId]);

  const navigateToCancel = useCallback((reason = "Cancelled by user") => {
    if (paymentResolvedRef.current) return;
    paymentResolvedRef.current = true;
    clearAllTimers();

    if (!mountedRef.current) return;
    setResultStatus("failed");
    setRedirecting(true);

    redirectTimerRef.current = setTimeout(() => {
      if (!mountedRef.current) return;
      navigation.reset({
        index: 0,
        routes: [{ name: "OrderCancellationScreen", params: { orderId, reason } }],
      });
    }, 1500);
  }, [clearAllTimers, navigation, orderId]);

  useEffect(() => {
    if (!orderId) return;
    autoCheckFiredRef.current = false;
    const totalSeconds = AUTO_CHECK_DELAY_MS / 1000;
    setAutoCheckCountdown(totalSeconds);

    autoCountdownRef.current = setInterval(() => {
      if (!mountedRef.current || paymentResolvedRef.current) {
        clearInterval(autoCountdownRef.current);
        return;
      }
      setAutoCheckCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(autoCountdownRef.current);
          autoCountdownRef.current = null;
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    autoCheckTimerRef.current = setTimeout(async () => {
      if (autoCheckFiredRef.current || paymentResolvedRef.current || !mountedRef.current) return;
      autoCheckFiredRef.current = true;

      try {
        const response = await dispatch(checkTransactionStatus({ refNo: orderId })).unwrap();
        if (isPaymentSuccess(response)) {
          await handlePaymentSuccessFlow();
        } else {
          navigateToCancel("Payment was not confirmed after the automatic status check.");
        }
      } catch {
        if (mountedRef.current) {
          Alert.alert(
            "Check Failed",
            "Could not verify payment automatically. Use 'I've Approved' to check manually.",
            [{ text: "OK" }]
          );
        }
      }
    }, AUTO_CHECK_DELAY_MS);

    return () => {
      if (autoCountdownRef.current) clearInterval(autoCountdownRef.current);
      if (autoCheckTimerRef.current) clearTimeout(autoCheckTimerRef.current);
      autoCountdownRef.current = null;
      autoCheckTimerRef.current = null;
    };
  }, [orderId, dispatch, handlePaymentSuccessFlow, navigateToCancel]);

  const handleManualConfirm = useCallback(async () => {
    if (!orderId || paymentResolvedRef.current) return;
    try {
      setManualVerifying(true);
      setLastCheckResult(null);

      const response = await dispatch(checkTransactionStatus({ refNo: orderId })).unwrap();
      if (isPaymentSuccess(response)) {
        if (autoCheckTimerRef.current) clearTimeout(autoCheckTimerRef.current);
        if (autoCountdownRef.current) clearInterval(autoCountdownRef.current);
        await handlePaymentSuccessFlow();
      } else {
        setLastCheckResult("not_confirmed");
      }
    } catch {
      setLastCheckResult("not_confirmed");
    } finally {
      if (mountedRef.current) setManualVerifying(false);
    }
  }, [orderId, dispatch, handlePaymentSuccessFlow]);

  const handleDialogRetry = useCallback(() => {
    setLastCheckResult(null);
    handleManualConfirm();
  }, [handleManualConfirm]);

  const handleDialogCancel = useCallback(() => {
    setLastCheckResult(null);
    navigateToCancel("Cancelled by user");
  }, [navigateToCancel]);

  const handleCancelFromGuide = useCallback(() => {
    Alert.alert(
      "Cancel Order?",
      "Are you sure you want to cancel this order?",
      [
        { text: "Keep Trying", style: "cancel" },
        {
          text: "Yes, Cancel",
          style: "destructive",
          onPress: () => navigateToCancel("Cancelled by user"),
        },
      ],
      { cancelable: false }
    );
  }, [navigateToCancel]);

  const handleOverlayDismiss = useCallback(() => {
    if (resultStatus === "success") {
      navigation.reset({ index: 0, routes: [{ name: "OrderPlacedScreen", params: { orderId } }] });
    } else {
      navigation.reset({
        index: 0,
        routes: [{ name: "OrderCancellationScreen", params: { orderId, reason: "Payment not confirmed" } }],
      });
    }
  }, [resultStatus, navigation, orderId]);

  const urgentTimer = autoCheckCountdown <= 30;

  return (
    <SafeAreaView edges={['top']} style={styles.root}>
      {/* Minimal Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.backBtn}
          disabled={redirecting}
          activeOpacity={0.75}
        >
          <Ionicons name="arrow-back" size={20} color={C.ink} />
        </TouchableOpacity>

        <View style={styles.headerCopy}>
          <Text style={styles.headerTitle}>Complete Payment</Text>
          <View style={styles.statusRow}>
            <PulsingDot color={C.primary} size={6} />
            <Text style={styles.statusText}>
              {redirecting ? "Redirecting…" : "Waiting for approval"}
            </Text>
          </View>
        </View>

        {!redirecting ? (
          <View style={[styles.timerPill, urgentTimer && styles.timerPillUrgent]}>
            <Ionicons
              name={urgentTimer ? "alarm" : "time-outline"}
              size={13}
              color={urgentTimer ? C.danger : C.primary}
            />
            <Text style={[styles.timerText, urgentTimer && { color: C.danger }]}>
              {formatAutoCheckTime(autoCheckCountdown)}
            </Text>
          </View>
        ) : null}
      </View>

      {/* Content */}
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.scrollInner,
          { paddingBottom: Math.max(insets.bottom, 16) + 128 },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* Minimal Amount & Account Card */}
        <View style={styles.heroCard}>
          <View style={styles.heroTop}>
            <View>
              <Text style={styles.heroEyebrow}>AMOUNT TO PAY</Text>
              <Text style={styles.heroAmount}>{fmt(amount)}</Text>
            </View>
            <Image source={cfg.logo} style={styles.networkIcon} resizeMode="contain" />
          </View>

          <View style={styles.heroMetaRow}>
            <View style={styles.heroMetaItem}>
              <Text style={styles.heroMetaLabel}>Network</Text>
              <Text style={styles.heroMetaVal}>{cfg.short}</Text>
            </View>
            <View style={styles.heroMetaDivider} />
            <View style={styles.heroMetaItem}>
              <Text style={styles.heroMetaLabel}>MoMo Number</Text>
              <Text style={styles.heroMetaVal}>{formatMomo(momoNumber)}</Text>
            </View>
          </View>

          {orderId ? (
            <View style={styles.refPill}>
              <Text style={styles.refLabel}>Ref:</Text>
              <Text style={styles.refValue}>{orderId}</Text>
            </View>
          ) : null}
        </View>

        {/* USSD Quick Dial */}
        <View style={[styles.ussdCard, { backgroundColor: theme.bg, borderColor: theme.border }]}>
          <View style={[styles.ussdIconWrap, { backgroundColor: C.white }]}>
            <Ionicons name="keypad" size={18} color={theme.accent} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.ussdLabel, { color: theme.accent }]}>
              DIDN&apos;T SEE THE PROMPT? DIAL
            </Text>
            <Text style={[styles.ussdCode, { color: C.ink }]}>{cfg.ussd}</Text>
          </View>
        </View>

        {/* Collapsible Approval Steps */}
        <TouchableOpacity
          style={styles.accordionRow}
          onPress={() => setShowSteps((s) => !s)}
          activeOpacity={0.75}
        >
          <Ionicons name="list-outline" size={18} color={C.primary} />
          <Text style={styles.accordionTitle}>How to approve ({cfg.steps.length} steps)</Text>
          <Ionicons name={showSteps ? "chevron-up" : "chevron-down"} size={18} color={C.sub} />
        </TouchableOpacity>

        {showSteps ? (
          <View style={styles.accordionBody}>
            {cfg.steps.map((step, idx) => (
              <View key={idx} style={styles.stepRow}>
                <View style={styles.stepNumCircle}>
                  <Text style={styles.stepNumText}>{idx + 1}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.stepTitle}>{step.title}</Text>
                  <Text style={styles.stepDesc}>{step.desc}</Text>
                </View>
              </View>
            ))}
            <View style={styles.tipBox}>
              <Ionicons name="flash" size={14} color={C.warning} />
              <Text style={styles.tipText}>{cfg.tip}</Text>
            </View>
          </View>
        ) : null}

        {/* Collapsible Order Summary */}
        {itemCount > 0 ? (
          <>
            <TouchableOpacity
              style={styles.accordionRow}
              onPress={() => setShowSummary((s) => !s)}
              activeOpacity={0.75}
            >
              <Ionicons name="bag-handle-outline" size={18} color={C.primary} />
              <Text style={styles.accordionTitle}>
                Order Summary ({itemCount} item{itemCount !== 1 ? "s" : ""})
              </Text>
              <Text style={styles.summaryBadge}>{fmt(amount)}</Text>
              <Ionicons name={showSummary ? "chevron-up" : "chevron-down"} size={18} color={C.sub} />
            </TouchableOpacity>

            {showSummary ? (
              <View style={styles.accordionBody}>
                {cartItems.map((item, idx) => {
                  const uri = itemImageUri(item.imagePath);
                  const lineTotal = Number(item.amount) || Number(item.total) || 0;
                  const qty = Number(item.quantity) || 1;
                  return (
                    <View
                      key={idx}
                      style={[styles.cartItem, idx < itemCount - 1 && styles.cartItemBorder]}
                    >
                      <View style={styles.cartImgWrap}>
                        {uri ? (
                          <CachedImage
                            source={{ uri }}
                            style={styles.cartImg}
                            recyclingKey={item.productId}
                          />
                        ) : (
                          <Ionicons name="cube-outline" size={18} color={C.muted} />
                        )}
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.cartName} numberOfLines={1}>
                          {item.productName || "Item"}
                        </Text>
                        <Text style={styles.cartQty}>Qty {qty}</Text>
                      </View>
                      <Text style={styles.cartPrice}>{fmt(lineTotal)}</Text>
                    </View>
                  );
                })}
              </View>
            ) : null}
          </>
        ) : null}
      </ScrollView>

      {/* Bottom Bar */}
      <View style={[styles.bottomBar, { paddingBottom: Math.max(insets.bottom, 14) }]}>
        <View style={styles.bottomInner}>
          <Pressable
            style={({ pressed }) => [
              styles.ctaBtn,
              (manualVerifying || redirecting) && styles.ctaBtnDisabled,
              pressed && { opacity: 0.9, transform: [{ scale: 0.99 }] },
            ]}
            onPress={handleManualConfirm}
            disabled={manualVerifying || redirecting}
          >
            {manualVerifying || redirecting ? (
              <ActivityIndicator color={C.white} size="small" />
            ) : (
              <Ionicons name="checkmark-circle" size={19} color={C.white} />
            )}
            <Text style={styles.ctaText}>
              {redirecting
                ? "Redirecting…"
                : manualVerifying
                  ? "Verifying…"
                  : "I've Approved — Confirm Payment"}
            </Text>
          </Pressable>

          <TouchableOpacity
            style={styles.cancelBtn}
            onPress={handleCancelFromGuide}
            disabled={redirecting}
            activeOpacity={0.7}
          >
            <Text style={[styles.cancelText, redirecting && { opacity: 0.4 }]}>
              Cancel Order
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Proper Modal for "Not Confirmed" Dialog */}
      <Modal
        visible={lastCheckResult === "not_confirmed"}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setLastCheckResult(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.dialogCard}>
            <View style={[styles.dialogIcon, { backgroundColor: C.warningGhost }]}>
              <Ionicons name="alert-circle" size={30} color={C.warning} />
            </View>
            <Text style={styles.dialogTitle}>Payment not confirmed yet</Text>
            <Text style={styles.dialogDesc}>
              We couldn&apos;t verify your payment yet. Please approve the prompt on your phone, then try again.
            </Text>
            <View style={styles.dialogActions}>
              <TouchableOpacity
                onPress={handleDialogRetry}
                disabled={manualVerifying}
                style={[styles.dialogBtnPrimary, manualVerifying && { opacity: 0.5 }]}
                activeOpacity={0.85}
              >
                {manualVerifying ? (
                  <ActivityIndicator color={C.white} size="small" />
                ) : (
                  <Ionicons name="refresh" size={17} color={C.white} />
                )}
                <Text style={styles.dialogBtnPrimaryText}>
                  {manualVerifying ? "Verifying…" : "I've Approved — Try Again"}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={handleDialogCancel}
                disabled={manualVerifying}
                style={styles.dialogBtnDanger}
                activeOpacity={0.85}
              >
                <Text style={styles.dialogBtnDangerText}>Cancel Order</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Proper Modal for Final Result Overlay */}
      <Modal
        visible={resultStatus !== null}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={handleOverlayDismiss}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.dialogCard}>
            <View
              style={[
                styles.dialogIcon,
                {
                  backgroundColor:
                    resultStatus === "success" ? C.primaryGhost : C.dangerGhost,
                },
              ]}
            >
              <Ionicons
                name={resultStatus === "success" ? "checkmark-circle" : "close-circle"}
                size={40}
                color={resultStatus === "success" ? C.primary : C.danger}
              />
            </View>
            <Text
              style={[
                styles.dialogTitle,
                { color: resultStatus === "success" ? C.primary : C.danger },
              ]}
            >
              {resultStatus === "success" ? "Payment Confirmed!" : "Payment Not Found"}
            </Text>
            <Text style={styles.dialogDesc}>
              {resultStatus === "success"
                ? "Your order has been placed successfully."
                : "We could not confirm your payment. Your order has been cancelled."}
            </Text>
            {orderId ? (
              <View style={styles.refPill}>
                <Text style={styles.refLabel}>Ref:</Text>
                <Text style={styles.refValue}>{orderId}</Text>
              </View>
            ) : null}
            <TouchableOpacity
              style={[
                styles.dialogBtnPrimary,
                {
                  marginTop: 16,
                  backgroundColor: resultStatus === "success" ? C.primary : C.danger,
                },
              ]}
              onPress={handleOverlayDismiss}
              activeOpacity={0.85}
            >
              <Text style={styles.dialogBtnPrimaryText}>
                {resultStatus === "success" ? "View Order" : "Go Back"}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

export default PaymentHelpScreen;

const styles = createWebSafeStyles({
  root: {
    flex: 1,
    backgroundColor: C.bg,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: C.surface,
    borderBottomWidth: 1,
    borderBottomColor: C.borderLight,
    gap: 12,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: C.borderLight,
    alignItems: "center",
    justifyContent: "center",
  },
  headerCopy: {
    flex: 1,
  },
  headerTitle: {
    color: C.ink,
    fontSize: 18,
    fontWeight: "900",
    letterSpacing: -0.3,
  },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 2,
  },
  statusText: {
    color: C.sub,
    fontSize: 12,
    fontWeight: "600",
  },
  timerPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: C.primaryGhost,
    borderWidth: 1,
    borderColor: C.primaryBorder,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  timerPillUrgent: {
    backgroundColor: C.dangerGhost,
    borderColor: "#FECACA",
  },
  timerText: {
    color: C.primary,
    fontSize: 12,
    fontWeight: "800",
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
  },

  scroll: {
    flex: 1,
  },
  scrollInner: {
    paddingHorizontal: 16,
    paddingTop: 16,
    gap: 12,
    width: "100%",
    maxWidth: 640,
    alignSelf: "center",
  },

  heroCard: {
    backgroundColor: C.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: C.border,
    padding: 16,
    gap: 14,
  },
  heroTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  heroEyebrow: {
    color: C.sub,
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.8,
  },
  heroAmount: {
    color: C.ink,
    fontSize: 28,
    fontWeight: "900",
    letterSpacing: -0.6,
    marginTop: 2,
  },
  networkIcon: {
    width: 40,
    height: 40,
    borderRadius: 10,
  },
  heroMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: C.bg,
    borderRadius: 12,
    padding: 12,
  },
  heroMetaItem: {
    flex: 1,
  },
  heroMetaLabel: {
    color: C.sub,
    fontSize: 11,
    fontWeight: "600",
  },
  heroMetaVal: {
    color: C.ink,
    fontSize: 13,
    fontWeight: "800",
    marginTop: 2,
  },
  heroMetaDivider: {
    width: 1,
    height: 28,
    backgroundColor: C.border,
    marginHorizontal: 12,
  },
  refPill: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 5,
    backgroundColor: C.borderLight,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  refLabel: {
    fontSize: 11,
    color: C.sub,
    fontWeight: "600",
  },
  refValue: {
    fontSize: 11,
    color: C.ink,
    fontWeight: "700",
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
  },

  ussdCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderWidth: 1.5,
    borderRadius: 14,
    padding: 14,
  },
  ussdIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  ussdLabel: {
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 0.6,
  },
  ussdCode: {
    fontSize: 22,
    fontWeight: "900",
    marginTop: 1,
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
  },

  accordionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: C.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  accordionTitle: {
    flex: 1,
    fontSize: 14,
    fontWeight: "700",
    color: C.ink,
  },
  summaryBadge: {
    fontSize: 13,
    fontWeight: "800",
    color: C.primary,
  },
  accordionBody: {
    backgroundColor: C.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.border,
    padding: 14,
    gap: 10,
  },

  stepRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
  },
  stepNumCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: C.primaryGhost,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 1,
  },
  stepNumText: {
    color: C.primary,
    fontSize: 11,
    fontWeight: "800",
  },
  stepTitle: {
    fontSize: 13,
    fontWeight: "700",
    color: C.ink,
  },
  stepDesc: {
    fontSize: 12,
    color: C.sub,
    marginTop: 1,
  },
  tipBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: C.warningGhost,
    borderRadius: 10,
    padding: 10,
    marginTop: 4,
  },
  tipText: {
    flex: 1,
    fontSize: 12,
    color: "#92400E",
    fontWeight: "600",
    lineHeight: 17,
  },

  cartItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 8,
  },
  cartItemBorder: {
    borderBottomWidth: 1,
    borderBottomColor: C.borderLight,
  },
  cartImgWrap: {
    width: 42,
    height: 42,
    borderRadius: 8,
    backgroundColor: C.bg,
    alignItems: "center",
    justifyContent: "center",
  },
  cartImg: {
    width: 42,
    height: 42,
    borderRadius: 8,
  },
  cartName: {
    fontSize: 13,
    fontWeight: "700",
    color: C.ink,
  },
  cartQty: {
    fontSize: 11,
    fontWeight: "600",
    color: C.sub,
    marginTop: 2,
  },
  cartPrice: {
    fontSize: 13,
    fontWeight: "800",
    color: C.ink,
  },

  bottomBar: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: C.surface,
    borderTopWidth: 1,
    borderTopColor: C.border,
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  bottomInner: {
    width: "100%",
    maxWidth: 640,
    alignSelf: "center",
  },
  ctaBtn: {
    backgroundColor: C.primary,
    borderRadius: 12,
    minHeight: 50,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 16,
  },
  ctaBtnDisabled: {
    backgroundColor: C.muted,
    opacity: 0.75,
  },
  ctaText: {
    color: C.white,
    fontSize: 15,
    fontWeight: "800",
  },
  cancelBtn: {
    alignItems: "center",
    paddingVertical: 10,
    marginTop: 2,
  },
  cancelText: {
    color: C.sub,
    fontSize: 13,
    fontWeight: "700",
  },

  modalBackdrop: {
    flex: 1,
    backgroundColor: C.overlay,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 20,
  },
  dialogCard: {
    backgroundColor: C.surface,
    borderRadius: 20,
    padding: 24,
    width: "100%",
    maxWidth: 360,
    alignItems: "center",
    ...Platform.select({
      ios: { shadowColor: "#000", shadowOffset: { width: 0, height: 12 }, shadowOpacity: 0.2, shadowRadius: 24 },
      android: { elevation: 12 },
    }),
  },
  dialogIcon: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14,
  },
  dialogTitle: {
    fontSize: 18,
    fontWeight: "900",
    color: C.ink,
    textAlign: "center",
    marginBottom: 6,
  },
  dialogDesc: {
    fontSize: 13,
    color: C.sub,
    textAlign: "center",
    lineHeight: 19,
    marginBottom: 18,
  },
  dialogActions: {
    width: "100%",
    gap: 10,
  },
  dialogBtnPrimary: {
    width: "100%",
    minHeight: 48,
    backgroundColor: C.primary,
    borderRadius: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 14,
  },
  dialogBtnPrimaryText: {
    color: C.white,
    fontSize: 14,
    fontWeight: "800",
  },
  dialogBtnDanger: {
    width: "100%",
    minHeight: 46,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: "#FECACA",
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  dialogBtnDangerText: {
    color: C.danger,
    fontSize: 14,
    fontWeight: "700",
  },
});

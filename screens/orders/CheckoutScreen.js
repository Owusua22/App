import { createWebSafeStyles } from '../../theme/webSafeStyles';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Switch,
  TouchableOpacity,
  View,
} from 'react-native';
import Text, { AppTextInput as TextInput } from '../../components/AppText';
import CachedImage from '../../components/CachedImage';
import { resolveProductImageUri } from '../../utils/ImageCache';
import { useDispatch, useSelector } from 'react-redux';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import LocationsModal, { GHANA_LOCATION_REGIONS } from '../../components/Locations';
import { Picker } from '@react-native-picker/picker';
import {
  FRIENDLY_PRICE_UPDATE_MSG,
  saveAddressDetails,
  saveCheckoutDetails,
  validateCart,
} from '../../redux/slice/orderSlice';
import { clearCart, getCartById } from '../../redux/slice/cartSlice';
import {
  checkTransactionStatus,
  debitCustomer,
  resetOtpState,
  resetPaymentState,
  sendMoMoOtp,
  validateAccount,
  verifyMoMoOtp,
} from '../../redux/slice/paymentSlice';
import {
  recordPaymentIntent,
  clearPendingPaidOrder,
  dispatchPaidOrder,
} from '../../utils/paymentDispatch';
import {
  canonicalRegion,
  getRegionDeliveryRules,
  cashOnDeliveryAllowed as regionAllowsCash,
  applyRegionRulesToFee,
  GHANA_REGIONS,
} from '../../utils/ghanaRegions';
import {
  detectCurrentLocation,
  describeDetectedPlace,
  GEO_ERROR_REASONS,
} from '../../utils/geoLocation';
import {
  assertOrderAccepted,
  assertOrderDetails,
  buildOrderDetails,
  completedOrderRoute,
  detectMoMoNetwork,
  generateOrderCode,
  isGuestValue,
  isMoMoNumberVerified,
  isValidVerificationCode,
  loadVerifiedMoMoNumbers,
  markMoMoNumberVerified,
  paymentOutcome,
  readJSON,
  removeDraft,
  toGhanaMsisdn,
} from '../../utils/checkoutFlow';

const POST_OTP_PROMPT_DELAY_MS = 4000;
const INITIAL_POLL_DELAY_MS = 20000;
const POLL_INTERVAL_MS = 5000;
const POLL_WINDOW_MS = 60000;

// A manually typed address counts as "added" once it reaches this length.
const MIN_MANUAL_ADDRESS_LENGTH = 5;

const NETWORKS = {
  mtn: 'MTN',
  vodafone: 'VODAFONE',
  airteltigo: 'AIRTELTIGO',
};

const NETWORK_OPTIONS = [
  {
    value: 'mtn',
    name: 'MTN MoMo',
    shortName: 'MTN',
    logo: require('../../assets/momo.png'),
    tint: '#B45309',
    surface: '#FFFBEB',
    border: '#FDE68A',
  },
  {
    value: 'vodafone',
    name: 'Telecel Cash',
    shortName: 'Telecel',
    logo: require('../../assets/voda.jpeg'),
    tint: '#B91C1C',
    surface: '#FEF2F2',
    border: '#FECACA',
  },
  {
    value: 'airteltigo',
    name: 'AT Money',
    shortName: 'AT Money',
    logo: require('../../assets/AT.png'),
    tint: '#1D4ED8',
    surface: '#EFF6FF',
    border: '#BFDBFE',
  },
];

const COLORS = {
  green: '#086942',
  greenDark: '#064E3B',
  greenLight: '#E6FAEF',
  greenBorder: '#B7E4C7',
  ink: '#0F172A',
  muted: '#64748B',
  faint: '#94A3B8',
  border: '#E2E8F0',
  borderLight: '#F1F5F9',
  bg: '#F5F7F6',
  red: '#B21F36',
  redLight: '#FEF2F2',
  amber: '#B45309',
  amberLight: '#FFFBEB',
  blue: '#1D4ED8',
  blueLight: '#EFF6FF',
  white: '#FFFFFF',
};

const getUnitPrice = (item) =>
  Number(item?.unitPrice ?? item?.UnitPrice ?? item?.price ?? item?.Price ?? 0) || 0;
const getQuantity = (item) =>
  Number(item?.quantity ?? item?.Quantity ?? 1) || 1;
const getProductName = (item) =>
  item?.productName ?? item?.ProductName ?? item?.name ?? 'Product';
const getCustomerId = (customer) =>
  customer?.customerAccountNumber ??
  customer?.CustomerAccountNumber ??
  customer?.customerId ??
  customer?.CustomerId ??
  '';
const getCustomerName = (customer) =>
  `${customer?.firstName || customer?.FirstName || ''} ${customer?.lastName || customer?.LastName || ''}`.trim();
const getCustomerPhone = (customer) =>
  customer?.contactNumber ??
  customer?.ContactNumber ??
  customer?.phone ??
  customer?.telephone ??
  customer?.phoneNumber ??
  '';
const money = (amount) =>
  `GH₵${(Number(amount) || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

const getApiResponseCode = (value) => {
  let response = value;
  if (typeof response === 'string') {
    try {
      response = JSON.parse(response);
    } catch {
      return response.trim();
    }
  }
  if (Array.isArray(response)) response = response[0];
  if (Array.isArray(response?.data)) response = response.data[0];
  if (Array.isArray(response?.result)) response = response.result[0];
  return String(
    response?.responseCode ??
      response?.ResponseCode ??
      response?.response?.responseCode ??
      response?.data?.responseCode ??
      response?.code ??
      ''
  ).trim();
};

const getApiResponseMessage = (value) =>
  value?.responseMessage ??
  value?.ResponseMessage ??
  value?.response?.responseMessage ??
  value?.data?.responseMessage ??
  value?.message ??
  '';

const getErrorMessage = (error, fallback) => {
  if (typeof error === 'string') return error;
  return (
    error?.message ??
    error?.responseMessage ??
    error?.raw?.message ??
    error?.raw?.responseMessage ??
    error?.response?.data?.message ??
    fallback
  );
};

const getOtpErrorMessage = (error, fallback) => {
  const message = getErrorMessage(error, fallback);
  const expired = Boolean(error?.expired ?? error?.data?.expired);
  const attemptsValue = error?.attemptsRemaining ?? error?.data?.attemptsRemaining;
  const attemptsRemaining =
    attemptsValue == null || attemptsValue === '' ? NaN : Number(attemptsValue);
  const details = [];
  if (expired && !/expir/i.test(String(message))) {
    details.push('This code has expired. Request a new OTP.');
  }
  if (
    Number.isFinite(attemptsRemaining) &&
    attemptsRemaining >= 0 &&
    !/attempt/i.test(String(message))
  ) {
    details.push(`${attemptsRemaining} verification attempt${attemptsRemaining === 1 ? '' : 's'} remaining.`);
  }
  return [message, ...details].filter(Boolean).join(' ');
};

const isPriceUpdateError = (error) => {
  const value = typeof error === 'string' ? error : getErrorMessage(error, '');
  const lower = String(value || '').toLowerCase();
  return Boolean(
    error?.isPriceUpdate ||
      error?.isCheckoutFailure ||
      lower.includes('datareader') ||
      lower.includes('transaction failed') ||
      lower.includes(FRIENDLY_PRICE_UPDATE_MSG.toLowerCase())
  );
};

const feeFromLocation = (location) => {
  const raw = location?.deliveryFee ?? location?.town?.delivery_fee;
  const isFree = typeof raw === 'string' && raw.toLowerCase().includes('free');
  const numeric = Number(raw);
  return {
    fee: isFree ? 0 : Number.isFinite(numeric) && numeric > 0 ? numeric : 0,
    feeDisplay: isFree
      ? 'Free delivery'
      : Number.isFinite(numeric) && numeric > 0
        ? `GH₵${numeric}`
        : raw == null || raw === ''
          ? ''
          : 'N/A',
  };
};

/**
 * Cash-on-Delivery availability for a delivery selection: explicit region
 * rules win (Greater Accra → yes, Ashanti → no); otherwise the existing
 * fee-based rule (free delivery or a confirmed positive fee).
 */
const cashAvailableForDelivery = (deliveryValue) => {
  const fee = Number(deliveryValue?.fee) || 0;
  const feeDisplay = String(deliveryValue?.feeDisplay || '').toLowerCase();
  const isFree = fee === 0 && feeDisplay.includes('free');
  const isNa = fee === 0 && (!feeDisplay || feeDisplay === 'n/a');
  const existingRule = isFree || (fee > 0 && !isNa);
  return regionAllowsCash(deliveryValue?.region, existingRule);
};

/**
 * Finds the town in the delivery-location list matching a GPS-detected place
 * (city/locality) within a Ghana region. Exact match first, then relaxed
 * containment so "Kumasi" matches "Kumasi". Returns null when nothing fits.
 */
const matchTownForPlace = (region, ...places) => {
  const normalizedRegion = canonicalRegion(region);
  if (!normalizedRegion) return null;
  const regionBlock = GHANA_LOCATION_REGIONS.find(
    (entry) => canonicalRegion(entry.region) === normalizedRegion
  );
  if (!regionBlock?.towns?.length) return null;
  const candidates = places
    .map((place) => String(place || '').trim().toLowerCase())
    .filter(Boolean);
  if (!candidates.length) return null;
  const towns = regionBlock.towns;
  for (const candidate of candidates) {
    const exact = towns.find(
      (town) => String(town.name || '').trim().toLowerCase() === candidate
    );
    if (exact) return { town: exact, region: regionBlock.region };
  }
  for (const candidate of candidates) {
    if (candidate.length < 4) continue; // avoid false positives on short names
    const relaxed = towns.find((town) => {
      const townName = String(town.name || '').trim().toLowerCase();
      return townName.length > candidate.length
        ? townName.includes(candidate)
        : candidate.includes(townName);
    });
    if (relaxed) return { town: relaxed, region: regionBlock.region };
  }
  return null;
};

/* ------------------------------------------------------------------ */
/* Presentational components (module level so they never remount)      */
/* ------------------------------------------------------------------ */

const SectionCard = ({ icon, title, subtitle, done = false, right = null, children }) => (
  <View style={styles.card}>
    <View style={styles.cardHeader}>
      <View style={[styles.sectionIcon, done && styles.sectionIconDone]}>
        <Ionicons
          name={done ? 'checkmark' : icon}
          size={17}
          color={done ? COLORS.white : COLORS.green}
        />
      </View>
      <View style={styles.flexOne}>
        <Text style={styles.cardTitle}>{title}</Text>
        {subtitle ? <Text style={styles.cardSubtitle}>{subtitle}</Text> : null}
      </View>
      {right}
    </View>
    <View style={styles.cardBody}>{children}</View>
  </View>
);

const FieldLabel = ({ children, required = false, optional = false }) => (
  <Text style={styles.fieldLabel}>
    {children}
    {required ? <Text style={styles.required}> *</Text> : null}
    {optional ? <Text style={styles.optional}>  Optional</Text> : null}
  </Text>
);

const IconInput = ({ icon, trailing = null, ...inputProps }) => (
  <View style={styles.inputWrap}>
    <Ionicons name={icon} size={18} color={COLORS.faint} />
    <TextInput
      placeholderTextColor={COLORS.faint}
      style={styles.inputBare}
      {...inputProps}
    />
    {trailing}
  </View>
);

const AddedPill = ({ text }) => (
  <View style={styles.addedPill}>
    <Ionicons name="checkmark-circle" size={15} color={COLORS.green} />
    <Text style={styles.addedPillText}>{text}</Text>
  </View>
);

const PaymentOption = ({ selected, title, caption, icon, onPress, disabled = false }) => (
  <TouchableOpacity
    style={[styles.paymentOption, selected && styles.paymentOptionActive]}
    onPress={onPress}
    disabled={disabled}
    activeOpacity={0.8}
    accessibilityRole="radio"
    accessibilityState={{ selected, disabled }}
  >
    <View style={[styles.paymentIconWrap, selected && styles.paymentIconWrapActive]}>
      <Ionicons name={icon} size={20} color={selected ? COLORS.white : COLORS.green} />
    </View>
    <View style={styles.flexOne}>
      <Text style={styles.paymentOptionTitle}>{title}</Text>
      <Text style={styles.paymentOptionCaption}>{caption}</Text>
    </View>
    <View style={[styles.radioOuter, selected && styles.radioOuterActive]}>
      {selected ? <View style={styles.radioInner} /> : null}
    </View>
  </TouchableOpacity>
);

const CheckoutScreen = ({ navigation }) => {
  const dispatch = useDispatch();
  const insets = useSafeAreaInsets();
  const currentCustomer = useSelector((state) => state.customer?.currentCustomer);
  const isAuthenticated = useSelector((state) => Boolean(state.customer?.isAuthenticated));
  const reduxCartItems = useSelector((state) =>
    Array.isArray(state.cart?.cartItems) ? state.cart.cartItems : []
  );
  const reduxCartId = useSelector((state) => state.cart?.cartId);

  const [storedCustomer, setStoredCustomer] = useState(null);
  const customer = currentCustomer || storedCustomer || {};
  const customerId = getCustomerId(customer);
  const loggedIn = Boolean(isAuthenticated && customerId);

  const [items, setItems] = useState([]);
  const [cartId, setCartId] = useState('');
  const [loading, setLoading] = useState(true);
  const [recipient, setRecipient] = useState('');
  const [phone, setPhone] = useState('');
  const [differentRecipient, setDifferentRecipient] = useState(false);
  const [note, setNote] = useState('');
  const [delivery, setDelivery] = useState({ address: '', fee: 0, feeDisplay: '', region: '', regionSource: '' });
  const [showManualAddress, setShowManualAddress] = useState(false);
  const [selectedLocation, setSelectedLocation] = useState(null);
  const [locationModalVisible, setLocationModalVisible] = useState(false);

  // "Use My Current Location" state.
  const [locating, setLocating] = useState(false);
  const [locationNotice, setLocationNotice] = useState(null); // { tone: 'ok'|'error', text }
  const [detectedPlace, setDetectedPlace] = useState(null);
  const [method, setMethod] = useState('');
  const [error, setError] = useState('');
  const [validationAlert, setValidationAlert] = useState(null);

  const [stage, setStage] = useState('form');
  const [busy, setBusy] = useState(false);

  // MoMo account validation and network selection.
  const [momoNumber, setMomoNumber] = useState('');
  const [selectedNetwork, setSelectedNetwork] = useState('');
  const [manualNetworkOverride, setManualNetworkOverride] = useState(false);
  const [validatingAccount, setValidatingAccount] = useState(false);
  const [accountValidated, setAccountValidated] = useState(false);
  const [accountValidationError, setAccountValidationError] = useState('');
  const [subscriberName, setSubscriberName] = useState('');
  const [validationTick, setValidationTick] = useState(0);

  // OTP state
  const [verifiedMoMoMap, setVerifiedMoMoMap] = useState({});
  const [otpCode, setOtpCode] = useState('');
  const [otpError, setOtpError] = useState('');
  const [otpNotice, setOtpNotice] = useState('');
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpResendTimer, setOtpResendTimer] = useState(0);
  const [otpTargetNumber, setOtpTargetNumber] = useState('');
  const [promptCountdown, setPromptCountdown] = useState(0);
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  const active = useRef(false);
  const hydrated = useRef(false);
  const profileHydrated = useRef(false);
  const submitting = useRef(false);
  const finished = useRef(false);
  const busyRef = useRef(busy);
  const currentRef = useRef(null);
  const itemsRef = useRef(items);
  const validationReqIdRef = useRef(0);
  const otpTokensByMsisdnRef = useRef({});
  const pollTimerRef = useRef(null);
  const pollDeadlineRef = useRef(null);
  const requestActiveRef = useRef(false);

  busyRef.current = busy;
  itemsRef.current = items;

  const setBusyNow = (value) => {
    busyRef.current = value;
    setBusy(value);
  };

  const subtotal = useMemo(
    () => items.reduce((sum, item) => sum + getUnitPrice(item) * getQuantity(item), 0),
    [items]
  );
  const cartUnitCount = useMemo(
    () => items.reduce((count, item) => count + getQuantity(item), 0),
    [items]
  );
  const shipping = useMemo(() => Number(delivery?.fee) || 0, [delivery?.fee]);
  const serviceCharge = useMemo(
    () => Math.min(20, (subtotal + shipping) * 0.01),
    [subtotal, shipping]
  );
  const regionRules = useMemo(
    () => getRegionDeliveryRules(delivery?.region),
    [delivery?.region]
  );
  const freeDelivery =
    regionRules.freeDelivery === true ||
    (Number(delivery?.fee) === 0 &&
      String(delivery?.feeDisplay || '').toLowerCase().includes('free'));
  const naDelivery =
    regionRules.freeDelivery !== true &&
    Number(delivery?.fee) === 0 &&
    (!delivery?.feeDisplay || String(delivery.feeDisplay).toLowerCase() === 'n/a');
  const displayTotal =
    subtotal + shipping + (method === 'Mobile Money' ? serviceCharge : 0);

  const trimmedAddress = String(delivery?.address || '').trim();
  const hasDeliveryLocation = Boolean(trimmedAddress) && !isGuestValue(trimmedAddress);
  const manualAddressAdded = Boolean(
    delivery?.isManual &&
      hasDeliveryLocation &&
      trimmedAddress.length >= MIN_MANUAL_ADDRESS_LENGTH
  );
  const manualAddressReady = Boolean(
    hasDeliveryLocation && trimmedAddress.length >= MIN_MANUAL_ADDRESS_LENGTH
  );
  const recipientComplete = Boolean(String(recipient || '').trim() && String(phone || '').trim());

  const detectedNetworkInfo = useMemo(
    () => detectMoMoNetwork(momoNumber),
    [momoNumber]
  );
  const normalizedMomoMsisdn = useMemo(
    () => toGhanaMsisdn(momoNumber),
    [momoNumber]
  );
  const network = selectedNetwork || detectedNetworkInfo?.network || '';
  const networkInfo = NETWORK_OPTIONS.find((option) => option.value === network);
  const isMomoVerified = Boolean(
    normalizedMomoMsisdn && verifiedMoMoMap[normalizedMomoMsisdn]?.verified
  );
  const orderId = currentRef.current?.orderId;
  const postingPaid = currentRef.current?.paid === true;

  useEffect(() => {
    active.current = true;
    dispatch(resetPaymentState());
    return () => {
      active.current = false;
      clearTimeout(pollTimerRef.current);
      dispatch(resetPaymentState());
    };
  }, [dispatch]);

  useEffect(() => {
    let cancelled = false;
    const bootstrap = async () => {
      setLoading(true);
      try {
        const [
          cartDetails,
          localCart,
          storedCartId,
          savedCustomer,
          savedDelivery,
          savedLocation,
          checkoutDetails,
          addressDetails,
          differentValue,
          verifiedMap,
        ] = await Promise.all([
          readJSON('cartDetails', {}),
          readJSON('cart', []),
          AsyncStorage.getItem('cartId'),
          readJSON('customer', null),
          readJSON('deliveryInfo', {}),
          readJSON('selectedLocation', null),
          readJSON('checkoutDetails', {}),
          readJSON('orderAddressDetails', {}),
          readJSON('checkoutDifferentRecipient', false),
          loadVerifiedMoMoNumbers(),
        ]);
        if (cancelled || !active.current) return;

        const customerSnapshot = currentCustomer || savedCustomer || {};
        setStoredCustomer(savedCustomer || null);
        const isDifferent = differentValue === true || differentValue === 'true';
        const accountName = getCustomerName(customerSnapshot);
        setDifferentRecipient(isDifferent);
        setRecipient(isDifferent || isGuestValue(accountName) ? '' : accountName);
        setPhone(isDifferent ? '' : String(getCustomerPhone(customerSnapshot) || ''));
        setNote(
          checkoutDetails?.orderNote && checkoutDetails.orderNote !== 'N/A'
            ? String(checkoutDetails.orderNote)
            : ''
        );

        const persistedLocation =
          savedLocation && typeof savedLocation === 'object' ? savedLocation : null;
        setSelectedLocation(persistedLocation);
        const locationFee = feeFromLocation(persistedLocation);
        const savedFee = savedDelivery?.fee;
        const feeIsFree =
          String(savedDelivery?.feeDisplay || '').toLowerCase().includes('free') ||
          String(savedDelivery?.fee || '').toLowerCase().includes('free') ||
          String(persistedLocation?.deliveryFee ?? persistedLocation?.town?.delivery_fee ?? '')
            .toLowerCase()
            .includes('free');
        const feeNumber = feeIsFree ? 0 : Number(savedFee ?? locationFee.fee) || 0;
        const feeDisplay =
          savedDelivery?.feeDisplay ||
          (feeIsFree
            ? 'Free delivery'
            : locationFee.feeDisplay ||
              (feeNumber > 0 ? `GH₵${feeNumber}` : savedFee != null || persistedLocation ? 'N/A' : ''));
        const locationAddress = persistedLocation?.town?.name
          ? `${persistedLocation.town.name}, ${persistedLocation.region || ''}`.trim().replace(/,\s*$/, '')
          : '';
        const addressCandidate =
          savedDelivery?.address ||
          addressDetails?.address ||
          locationAddress ||
          customerSnapshot?.address ||
          '';
        const savedAddress = isGuestValue(addressCandidate) ? '' : addressCandidate;
        setDelivery({
          address: String(savedAddress || ''),
          fee: feeNumber,
          feeDisplay,
          isManual: Boolean(savedDelivery?.isManual),
        });
        setVerifiedMoMoMap(verifiedMap || {});

        const fromRedux =
          Array.isArray(reduxCartItems) && reduxCartItems.length ? reduxCartItems : null;
        const fromDetails =
          Array.isArray(cartDetails?.cartItems) && cartDetails.cartItems.length
            ? cartDetails.cartItems
            : null;
        const fromStorage = Array.isArray(localCart) ? localCart : [];
        const cart = fromRedux || fromDetails || fromStorage;
        setItems(cart);

        const itemCartId = cart.find((item) => item?.cartId)?.cartId;
        const resolvedCartId = String(storedCartId || reduxCartId || itemCartId || '').replace(
          /^"|"$/g,
          ''
        );
        setCartId(resolvedCartId);

        if (!cart.length && resolvedCartId) {
          try {
            const freshCart = await dispatch(getCartById(resolvedCartId)).unwrap();
            if (!cancelled && active.current && Array.isArray(freshCart)) {
              setItems(freshCart);
              await AsyncStorage.setItem('cart', JSON.stringify(freshCart));
            }
          } catch {
            // Keep local cache as fallback
          }
        }
      } catch (bootstrapError) {
        if (!cancelled && active.current) {
          setError(getErrorMessage(bootstrapError, 'Could not load checkout data.'));
        }
      } finally {
        if (!cancelled && active.current) {
          hydrated.current = true;
          setLoading(false);
        }
      }
    };
    bootstrap();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dispatch]);

  useEffect(() => {
    if (!hydrated.current || finished.current) return;
    setItems(Array.isArray(reduxCartItems) ? reduxCartItems : []);
  }, [reduxCartItems]);

  useEffect(() => {
    if (!currentCustomer || !isAuthenticated || profileHydrated.current) return;
    if (!storedCustomer) setStoredCustomer(currentCustomer);
    if (!differentRecipient) {
      const accountName = getCustomerName(currentCustomer);
      if (!recipient && !isGuestValue(accountName)) setRecipient(accountName);
      if (!phone) setPhone(String(getCustomerPhone(currentCustomer) || ''));
    }
    profileHydrated.current = true;
  }, [currentCustomer, isAuthenticated, storedCustomer, differentRecipient, recipient, phone]);

  useEffect(() => {
    if (stage !== 'payment') return undefined;
    const cleanMsisdn = toGhanaMsisdn(momoNumber);
    const service = NETWORKS[network];
    if (!cleanMsisdn || !service) {
      validationReqIdRef.current += 1;
      setValidatingAccount(false);
      setAccountValidated(false);
      setSubscriberName('');
      setAccountValidationError('');
      return undefined;
    }

    const requestId = ++validationReqIdRef.current;
    setValidatingAccount(true);
    setAccountValidated(false);
    setSubscriberName('');
    setAccountValidationError('');
    const timer = setTimeout(async () => {
      try {
        const result = await dispatch(
          validateAccount({ msisdn: cleanMsisdn, network: service })
        ).unwrap();
        if (!active.current || validationReqIdRef.current !== requestId) return;
        if (getApiResponseCode(result) === '01') {
          setSubscriberName(
            result?.name ||
              result?.subscriberName ||
              result?.accountName ||
              result?.data?.name ||
              result?.data?.subscriberName ||
              ''
          );
          setAccountValidated(true);
          setAccountValidationError('');
        } else {
          setAccountValidated(false);
          setSubscriberName('');
          setAccountValidationError(
            getApiResponseMessage(result) ||
              'Could not verify this Mobile Money number on the selected network. Check the number or switch network.'
          );
        }
      } catch (validationError) {
        if (!active.current || validationReqIdRef.current !== requestId) return;
        setAccountValidated(false);
        setSubscriberName('');
        setAccountValidationError(
          getErrorMessage(
            validationError,
            'Unable to validate this Mobile Money number right now. Please check the number/network and retry.'
          )
        );
      } finally {
        if (active.current && validationReqIdRef.current === requestId) {
          setValidatingAccount(false);
        }
      }
    }, 350);

    return () => {
      clearTimeout(timer);
      if (validationReqIdRef.current === requestId) validationReqIdRef.current += 1;
    };
  }, [stage, momoNumber, network, validationTick, dispatch]);

  useEffect(() => {
    const showSub = Keyboard.addListener('keyboardDidShow', () => setKeyboardOpen(true));
    const hideSub = Keyboard.addListener('keyboardDidHide', () => setKeyboardOpen(false));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  useEffect(() => {
    if (otpResendTimer <= 0) return undefined;
    const timer = setTimeout(() => {
      setOtpResendTimer((seconds) => Math.max(0, seconds - 1));
    }, 1000);
    return () => clearTimeout(timer);
  }, [otpResendTimer]);

  useEffect(() => {
    if (promptCountdown <= 0) return undefined;
    const timer = setTimeout(() => {
      setPromptCountdown((seconds) => Math.max(0, seconds - 1));
    }, 1000);
    return () => clearTimeout(timer);
  }, [promptCountdown]);

  const handleMomoNumberChange = (value) => {
    const previousMsisdn = toGhanaMsisdn(momoNumber);
    const nextMsisdn = toGhanaMsisdn(value);
    if (previousMsisdn !== nextMsisdn) {
      setOtpResendTimer(0);
      setOtpCode('');
      setOtpTargetNumber('');
      setOtpNotice('');
    }
    setMomoNumber(value);
    setAccountValidated(false);
    setAccountValidationError('');
    setSubscriberName('');
    setOtpError('');
    const autoNetwork = detectMoMoNetwork(value);
    if (autoNetwork?.network) {
      setSelectedNetwork(autoNetwork.network);
      setManualNetworkOverride(false);
    } else if (!manualNetworkOverride) {
      setSelectedNetwork('');
    }
  };

  const handleSelectNetwork = (networkValue) => {
    if (busyRef.current || otpBusy) return;
    setSelectedNetwork(networkValue);
    setManualNetworkOverride(true);
    setAccountValidated(false);
    setAccountValidationError('');
    setSubscriberName('');
  };

  const persistDelivery = async (value) => {
    try {
      await AsyncStorage.setItem('deliveryInfo', JSON.stringify(value));
    } catch {
      // Delivery details are also held in screen state and saved at checkout.
    }
  };

  const handleLocationSelect = async (location) => {
    const regionName = canonicalRegion(location?.region || '');
    // Region rules override the town list: Greater Accra and Ashanti are
    // always free delivery; other regions keep the town's configured fee.
    const { fee, feeDisplay } = applyRegionRulesToFee(regionName, feeFromLocation(location));
    const townName = location?.town?.name || '';
    const nextDelivery = {
      address: townName ? `${townName}${regionName ? `, ${regionName}` : ''}` : '',
      fee,
      feeDisplay,
      isManual: false,
      region: regionName,
      regionSource: location?.detected ? 'gps' : regionName ? 'list' : '',
    };
    setSelectedLocation(location);
    setDelivery(nextDelivery);
    setLocationModalVisible(false);
    setShowManualAddress(false);
    setError('');
    try {
      await AsyncStorage.setItem('selectedLocation', JSON.stringify(location));
      await persistDelivery(nextDelivery);
    } catch {
      // Address remains selected in screen state
    }
    if (method === 'Cash on Delivery' && !cashAvailableForDelivery(nextDelivery)) {
      setMethod('');
    }
  };

  const handleAddressChange = (value) => {
    setSelectedLocation(null);
    setDelivery((previous) => ({
      address: value,
      fee: 0,
      feeDisplay: value.trim() ? 'N/A' : '',
      isManual: true,
      region: previous?.region || '',
      regionSource: previous?.region ? (previous.regionSource === 'gps' ? 'gps' : 'manual') : '',
    }));
    if (method === 'Cash on Delivery') {
      const draft = {
        fee: 0,
        feeDisplay: value.trim() ? 'N/A' : '',
        region: delivery?.region || '',
      };
      if (!cashAvailableForDelivery(draft)) setMethod('');
    }
  };

  /** Manual region selection for typed addresses (region drives fee + payments). */
  const handleManualRegionChange = (regionValue) => {
    const region = canonicalRegion(regionValue);
    setSelectedLocation(null);
    setDelivery((previous) => {
      const { fee, feeDisplay } = applyRegionRulesToFee(region, {
        fee: 0,
        feeDisplay: String(previous?.address || '').trim() ? 'N/A' : '',
      });
      return {
        ...previous,
        region,
        regionSource: region ? 'manual' : '',
        fee,
        feeDisplay,
      };
    });
    if (method === 'Cash on Delivery') {
      const draft = {
        fee: Number(delivery?.fee) || 0,
        feeDisplay: String(delivery?.feeDisplay || ''),
        region,
      };
      if (!cashAvailableForDelivery(draft)) setMethod('');
    }
  };

  /* ── "Use My Current Location": GPS + BigDataCloud reverse geocoding ── */
  const handleUseCurrentLocation = async () => {
    if (locating || busy) return;
    Keyboard.dismiss();
    setLocating(true);
    setLocationNotice(null);
    try {
      const place = await detectCurrentLocation();
      setDetectedPlace(place);
      const region = place.region;
      if (!region) {
        setLocationNotice({
          tone: 'error',
          text: 'We could not identify your Ghana region from this location. Please pick your town from the list or type your address.',
        });
        return;
      }
      const matched = matchTownForPlace(region, place.city, place.locality);
      if (matched) {
        await handleLocationSelect({ ...matched, detected: true });
        setLocationNotice({
          tone: 'ok',
          text: `Detected ${describeDetectedPlace(place)}. Please review the details below — you can change them before placing your order.`,
        });
        return;
      }
      // No exact town match: populate from the detected place + region rules.
      const placeName = place.city || place.locality || place.principalSubdivision || '';
      const { fee, feeDisplay } = applyRegionRulesToFee(region, { fee: 0, feeDisplay: '' });
      const nextDelivery = {
        address: placeName ? `${placeName}, ${region}` : region,
        fee,
        feeDisplay,
        isManual: false,
        region,
        regionSource: 'gps',
      };
      const locationRecord = {
        town: { name: placeName || region, delivery_fee: feeDisplay === 'Free delivery' ? 'Free delivery' : fee },
        region,
        deliveryFee: feeDisplay === 'Free delivery' ? 'Free delivery' : fee,
        isFree: feeDisplay === 'Free delivery',
        detected: true,
      };
      setSelectedLocation(locationRecord);
      setDelivery(nextDelivery);
      setShowManualAddress(false);
      setError('');
      try {
        await AsyncStorage.setItem('selectedLocation', JSON.stringify(locationRecord));
        await persistDelivery(nextDelivery);
      } catch {
        // Delivery details remain in screen state
      }
      if (method === 'Cash on Delivery' && !cashAvailableForDelivery(nextDelivery)) {
        setMethod('');
      }
      setLocationNotice({
        tone: 'ok',
        text: `Detected ${describeDetectedPlace(place)}. Please review the details below — you can change them before placing your order.`,
      });
    } catch (error) {
      setLocationNotice({
        tone: 'error',
        text: error?.message || 'Could not detect your location. Please choose your town from the list or type your address.',
      });
      if (error?.reason === GEO_ERROR_REASONS.PERMISSION_DENIED) {
        // Permission denied → manual selection path stays open.
        setLocationModalVisible(true);
      }
    } finally {
      setLocating(false);
    }
  };

  const saveManualAddress = () => {
    if (busyRef.current || !manualAddressReady) return;
    Keyboard.dismiss();
    setShowManualAddress(false);
    persistDelivery(delivery);
  };

  const toggleDifferentRecipient = () => {
    const next = !differentRecipient;
    setDifferentRecipient(next);
    setError('');
    AsyncStorage.setItem('checkoutDifferentRecipient', JSON.stringify(next)).catch(() => {});
    if (next) {
      setRecipient('');
      setPhone('');
    } else {
      const accountName = getCustomerName(customer);
      setRecipient(isGuestValue(accountName) ? '' : accountName);
      setPhone(String(getCustomerPhone(customer) || ''));
    }
  };

  const retryAccountValidation = () => setValidationTick((tick) => tick + 1);

  const cancel = async (reason = 'Payment was cancelled.') => {
    if (finished.current) return;
    finished.current = true;
    clearTimeout(pollTimerRef.current);
    pollTimerRef.current = null;
    // The order was abandoned: drop any pending paid-order intent so startup
    // recovery does not dispatch it later.
    if (currentRef.current?.orderId) {
      await clearPendingPaidOrder(currentRef.current.orderId).catch(() => {});
    }
    await removeDraft();
    if (!active.current) return;
    navigation.reset({
      index: 0,
      routes: [
        {
          name: 'OrderCancellationScreen',
          params: { reason, orderId: currentRef.current?.orderId },
        },
      ],
    });
  };

  const postOrder = async (current, paid) => {
    if (!current || finished.current || current.posting) return;
    current.posting = true;
    current.paid = paid;
    setStage('posting');
    setError('');
    try {
      // Single dispatch pipeline (utils/paymentDispatch.js): trusted gateway
      // verification for paid orders → cart validation → order creation →
      // delivery update, with retries, idempotency and failure logging.
      const result = await dispatchPaidOrder({
        dispatch,
        orderId: current.orderId,
        checkout: current.checkout,
        address: current.address,
        verifyPayment: Boolean(paid) && !current.gatewayVerified,
        cleanup: async () => {
          await dispatch(clearCart()).unwrap().catch(() => {});
          await AsyncStorage.multiRemove([
            'cart',
            'cartId',
            'cartDetails',
            'checkoutDetails',
            'orderAddressDetails',
            'orderDeliveryDetails',
            'pendingOrderId',
          ]).catch(() => {});
        },
      });

      // The gateway did not confirm this payment — never dispatch the order.
      if (!result?.dispatched) {
        current.posting = false;
        if (result?.outcome === 'failed') {
          await cancel(getApiResponseMessage(result.response) || 'Payment declined.');
          return;
        }
        if (!active.current || finished.current) return;
        if (Date.now() < pollDeadlineRef.current) {
          setStage('pending');
          poll(current, POLL_INTERVAL_MS);
        } else {
          openPaymentHelp(current);
        }
        return;
      }

      if (!active.current || finished.current) return;
      finished.current = true;
      const destination = completedOrderRoute({
        orderId: current.orderId,
        paid,
        paymentMode: current.checkout.PaymentMode,
        accountType: current.checkout.customerAccountType,
      });
      navigation.reset({
        index: 0,
        routes: [
          {
            name: destination,
            params: {
              orderId: current.orderId,
              paymentMode: current.checkout.PaymentMode,
              paymentConfirmed: paid,
              totalAmount: current.checkout.totalAmount,
            },
          },
        ],
      });
    } catch (postError) {
      if (!active.current) return;
      current.posting = false;
      finished.current = true;
      setBusyNow(false);
      const message = `${paid ? 'Payment succeeded, but your order needs assistance.' : 'Order could not be placed.'} Reference: ${current.orderId}. ${getErrorMessage(postError, '')}`.trim();
      setError(message);
      setStage('support');
    }
  };

  const openPaymentHelp = (current) => {
    if (!current || finished.current || !active.current) return;
    finished.current = true;
    clearTimeout(pollTimerRef.current);
    pollTimerRef.current = null;
    setBusyNow(false);
    navigation.replace('PaymentHelpScreen', {
      orderId: current.orderId,
      network: current.checkout?.paymentService,
      momoNumber: current.checkout?.PaymentAccountNumber,
      amount: current.subtotal,
      checkoutDetails: current.checkout,
      addressDetails: current.address,
      cartItems: itemsRef.current,
    });
  };

  // Wait 20s before first check, then poll every 5s for 1 minute; if still
  // processing after that window, navigate to PaymentHelpScreen.
  const poll = (current, delayMs = INITIAL_POLL_DELAY_MS) => {
    if (!current || finished.current || !active.current) return;
    clearTimeout(pollTimerRef.current);
    pollTimerRef.current = setTimeout(async () => {
      pollTimerRef.current = null;
      if (requestActiveRef.current || finished.current || !active.current) return;
      requestActiveRef.current = true;
      try {
        const response = await dispatch(
          checkTransactionStatus({ refNo: current.orderId })
        ).unwrap();
        if (finished.current || !active.current) return;
        const result = paymentOutcome(response);
        if (result === 'success') {
          // The trusted gateway status check already confirmed payment here;
          // dispatch can skip the redundant re-verification call.
          current.gatewayVerified = true;
          await postOrder(current, true);
          return;
        }
        if (result === 'failed') {
          await cancel(getApiResponseMessage(response) || 'Payment declined.');
          return;
        }
      } catch {
        // Ignore transient errors
      } finally {
        requestActiveRef.current = false;
      }
      if (finished.current || !active.current) return;
      if (Date.now() < pollDeadlineRef.current) {
        poll(current, POLL_INTERVAL_MS);
      } else {
        openPaymentHelp(current);
      }
    }, delayMs);
  };

  const sendMoMoPrompt = async (cleanMsisdn, selectedService) => {
    const current = currentRef.current;
    if (!current || finished.current) return;
    setBusyNow(true);
    setError('');
    current.checkout = {
      ...current.checkout,
      PaymentAccountNumber: cleanMsisdn,
      paymentService: selectedService,
    };
    dispatch(saveCheckoutDetails(current.checkout));
    const narration = itemsRef.current
      .map((item) => item?.productName || item?.ProductName || 'Item')
      .join(', ')
      .slice(0, 120);
    try {
      const debitResponse = await dispatch(
        debitCustomer({
          refNo: current.orderId,
          msisdn: cleanMsisdn,
          amount: current.subtotal,
          network: selectedService,
          narration,
        })
      ).unwrap();
      if (!active.current || finished.current) return;
      const outcome = paymentOutcome(debitResponse);
      if (outcome === 'success') {
        await postOrder(current, true);
      } else if (outcome === 'failed') {
        await cancel(getApiResponseMessage(debitResponse) || 'Payment declined.');
      } else {
        setStage('pending');
        pollDeadlineRef.current = Date.now() + INITIAL_POLL_DELAY_MS + POLL_WINDOW_MS;
        poll(current, INITIAL_POLL_DELAY_MS);
      }
    } catch (paymentError) {
      if (!active.current) return;
      const message = getErrorMessage(
        paymentError,
        'Could not initiate Mobile Money payment prompt.'
      );
      setAccountValidationError(message);
      setError(message);
      setStage('payment');
    } finally {
      if (active.current && !finished.current) setBusyNow(false);
    }
  };

  const requestMoMoOtp = async () => {
    const cleanMsisdn = toGhanaMsisdn(momoNumber);
    const service = NETWORKS[network];
    if (!cleanMsisdn || !service) {
      setAccountValidationError('Please enter a valid Ghana Mobile Money number and select a network.');
      return false;
    }
    setOtpBusy(true);
    setOtpError('');
    setOtpNotice('');
    try {
      const response = await dispatch(sendMoMoOtp({ msisdn: cleanMsisdn })).unwrap();
      if (!active.current) return false;
      const otpToken = response?.otpToken ?? response?.data?.otpToken;
      const previous = otpTokensByMsisdnRef.current[cleanMsisdn] || [];
      if (!otpToken && !previous.length) {
        const missingTokenError = new Error(
          response?.message || 'The OTP service did not return a verification token. Please try again.'
        );
        missingTokenError.retryAfterSeconds =
          Number(response?.retryAfterSeconds ?? response?.data?.retryAfterSeconds) || 0;
        throw missingTokenError;
      }
      if (otpToken) {
        otpTokensByMsisdnRef.current[cleanMsisdn] = [otpToken, ...previous].slice(0, 5);
      }
      setOtpTargetNumber(String(momoNumber).trim());
      setOtpCode('');
      const resendCooldown = Number(
        response?.resendCooldownSeconds ?? response?.data?.resendCooldownSeconds
      );
      setOtpResendTimer(
        Number.isFinite(resendCooldown) && resendCooldown >= 0 ? resendCooldown : 45
      );
      setStage('otp');
      setOtpNotice(`Verification OTP sent via SMS to ${String(momoNumber).trim()}.`);
      return true;
    } catch (otpSendError) {
      if (!active.current) return false;
      const retryAfter =
        Number(otpSendError?.retryAfterSeconds ?? otpSendError?.resendCooldownSeconds) || 0;
      const message = getOtpErrorMessage(
        otpSendError,
        'Could not send OTP right now. Please try again.'
      );
      const previousTokens = otpTokensByMsisdnRef.current[cleanMsisdn] || [];
      if (retryAfter > 0) {
        setOtpResendTimer(retryAfter);
        setOtpTargetNumber(String(momoNumber).trim());
        if (previousTokens.length) {
          setStage('otp');
          setOtpError(`${message} You can request another code in ${retryAfter}s.`);
        } else {
          setStage('payment');
          const waitMessage = `${message} Please wait ${retryAfter}s before trying again.`;
          setAccountValidationError(waitMessage);
          setOtpError(waitMessage);
          setError(waitMessage);
        }
      } else {
        setAccountValidationError(message);
        setOtpError(message);
        setError(message);
      }
      return false;
    } finally {
      if (active.current) setOtpBusy(false);
    }
  };

  const handlePayNow = async () => {
    if (busyRef.current || otpBusy || validatingAccount || finished.current) return;
    const cleanMsisdn = toGhanaMsisdn(momoNumber);
    const service = NETWORKS[network];
    if (!cleanMsisdn || !service || !accountValidated) {
      setAccountValidationError(
        'Enter a valid Mobile Money number, select the network, and wait for account validation.'
      );
      return;
    }
    if (isMoMoNumberVerified(momoNumber)) {
      await sendMoMoPrompt(cleanMsisdn, service);
      return;
    }
    const existingTokens = otpTokensByMsisdnRef.current[cleanMsisdn] || [];
    if (existingTokens.length) {
      setOtpTargetNumber(String(momoNumber).trim());
      setStage('otp');
      return;
    }
    if (otpResendTimer > 0) {
      setError(`Please wait ${otpResendTimer}s before requesting a new OTP.`);
      return;
    }
    await requestMoMoOtp();
  };

  const confirmMoMoOtp = async () => {
    if (otpBusy || busyRef.current) return;
    const trimmedCode = String(otpCode || '').trim();
    if (!isValidVerificationCode(trimmedCode)) {
      setOtpError('Enter the 6-digit verification code sent to your phone.');
      return;
    }
    const cleanMsisdn = toGhanaMsisdn(momoNumber);
    const service = NETWORKS[network];
    if (!cleanMsisdn || !service) {
      setOtpError('Invalid Mobile Money number or network. Please go back and check.');
      return;
    }
    const tokens = otpTokensByMsisdnRef.current[cleanMsisdn] || [];
    const latestToken = tokens[0] || undefined;
    setOtpBusy(true);
    setOtpError('');
    setOtpNotice('');
    try {
      const response = await dispatch(
        verifyMoMoOtp({
          msisdn: cleanMsisdn,
          code: trimmedCode,
          otpToken: latestToken,
          otpTokens: tokens,
        })
      ).unwrap();
      if (!active.current) return;
      const verified = response?.verified ?? response?.data?.verified;
      if (!verified) {
        const expired = Boolean(response?.expired ?? response?.data?.expired);
        const retryAfter =
          Number(response?.retryAfterSeconds ?? response?.data?.retryAfterSeconds) || 0;
        if (expired) {
          delete otpTokensByMsisdnRef.current[cleanMsisdn];
          setOtpCode('');
        }
        if (retryAfter > 0) setOtpResendTimer(retryAfter);
        setOtpError(
          getOtpErrorMessage(response, 'Verification failed. Please check the code and try again.')
        );
        return;
      }
      const updatedMap = await markMoMoNumberVerified(momoNumber, {
        verifiedAt: response?.verifiedAt || response?.data?.verifiedAt || Date.now(),
        network: service,
      });
      setVerifiedMoMoMap(updatedMap);
      delete otpTokensByMsisdnRef.current[cleanMsisdn];
      setOtpCode('');
      setOtpError('');
      setOtpNotice('');
      dispatch(resetOtpState());
      setPromptCountdown(Math.ceil(POST_OTP_PROMPT_DELAY_MS / 1000));
      await sleep(POST_OTP_PROMPT_DELAY_MS);
      if (!active.current || finished.current) return;
      setPromptCountdown(0);
      await sendMoMoPrompt(cleanMsisdn, service);
    } catch (verificationError) {
      if (!active.current) return;
      if (verificationError?.expired) {
        delete otpTokensByMsisdnRef.current[cleanMsisdn];
        setOtpCode('');
      }
      const retryAfter =
        Number(verificationError?.retryAfterSeconds ?? verificationError?.resendCooldownSeconds) ||
        0;
      if (retryAfter > 0) setOtpResendTimer(retryAfter);
      setOtpError(
        getOtpErrorMessage(verificationError, 'Invalid or expired verification code.')
      );
    } finally {
      if (active.current) {
        setOtpBusy(false);
        setPromptCountdown(0);
      }
    }
  };

  const cancelOtpModal = () => {
    if (otpBusy || busyRef.current) return;
    setOtpCode('');
    setOtpError('');
    setOtpNotice('');
    setStage('payment');
  };

  const validateCartBeforeCheckout = async (resolvedCartId) => {
    const validation = await dispatch(validateCart({ cartId: resolvedCartId })).unwrap();
    const code = getApiResponseCode(validation);
    if (code === '1') return validation;
    if (code === '0') {
      const priceError = new Error(FRIENDLY_PRICE_UPDATE_MSG);
      priceError.isPriceUpdate = true;
      throw priceError;
    }
    throw new Error(
      getApiResponseMessage(validation) ||
        "We couldn't validate your cart. Please try again."
    );
  };

  const begin = async () => {
    if (submitting.current || finished.current) return;
    if (!loggedIn) {
      Alert.alert('Sign in required', 'Please sign in before placing your order.', [
        { text: 'Not now', style: 'cancel' },
        { text: 'Sign In', onPress: () => navigation.navigate('SignIn') },
      ]);
      return;
    }

    const recipientName = String(recipient || '').trim();
    const recipientContact = String(phone || '').trim();
    const address = String(delivery?.address || '').trim();

    const missingFields = [];
    if (!address || isGuestValue(address)) missingFields.push('Delivery location or address');
    if (!recipientName || isGuestValue(recipientName)) missingFields.push('Recipient name');
    if (!recipientContact) missingFields.push('Contact number');
    if (!method) missingFields.push('Payment method');

    if (!items.length || missingFields.length) {
      setValidationAlert({
        title: 'Complete required fields',
        message: !items.length
          ? 'Your cart is empty. Add items to your cart before placing an order.'
          : `Please complete the following before placing your order:\n• ${missingFields.join('\n• ')}`,
      });
      return;
    }

    if (method === 'Mobile Money' && !toGhanaMsisdn(recipientContact)) {
      setValidationAlert({
        title: 'Invalid contact number',
        message: 'Enter a valid Ghana mobile contact number for the recipient.',
      });
      return;
    }

    const resolvedCartId = String(
      cartId || reduxCartId || (await AsyncStorage.getItem('cartId')) || ''
    ).replace(/^"|"$/g, '');
    if (!resolvedCartId) {
      setValidationAlert({
        title: 'Cart unavailable',
        message: 'Your cart ID is missing. Please return to your cart and try again.',
      });
      return;
    }

    submitting.current = true;
    setBusyNow(true);
    setError('');
    const orderCode = generateOrderCode(false);
    const orderDate = new Date().toISOString();
    const geoCoordinates =
      delivery?.regionSource === 'gps' && detectedPlace
        ? `${detectedPlace.latitude},${detectedPlace.longitude}`
        : 'N/A';
    const { checkout, delivery: addressDetails } = buildOrderDetails({
      cartId: resolvedCartId,
      customerId,
      orderId: orderCode,
      paymentMode: method,
      contact: String(getCustomerPhone(customer) || recipientContact),
      accountType: customer?.accountType || customer?.CustomerAccountType,
      subtotal,
      shipping,
      serviceCharge,
      recipientName,
      recipientContactNumber: recipientContact,
      orderNote: note,
      orderDate,
      address,
      paymentService: method === 'Mobile Money' ? 'PENDING_NETWORK' : 'Cash',
      region: delivery?.region || '',
      geoCoordinates,
    });
    const checkoutItems = items.map((item) => {
      const unitPrice = getUnitPrice(item);
      const quantity = getQuantity(item);
      return {
        productId: String(item?.productId ?? item?.productID ?? item?.ProductId ?? item?.id ?? ''),
        productName: getProductName(item),
        quantity,
        unitPrice: Number(unitPrice.toFixed(2)),
        amount: unitPrice * quantity,
      };
    });
    const current = {
      orderId: orderCode,
      checkout: { ...checkout, items: checkoutItems },
      address: addressDetails,
      subtotal,
      posting: false,
      created: false,
      paid: false,
    };
    currentRef.current = current;
    dispatch(saveCheckoutDetails(current.checkout));
    dispatch(saveAddressDetails(addressDetails));

    try {
      await AsyncStorage.setItem('orderDeliveryDetails', JSON.stringify(addressDetails));
      await AsyncStorage.setItem('pendingOrderId', orderCode);
      await persistDelivery(delivery);
      await validateCartBeforeCheckout(resolvedCartId);
      if (!active.current) return;

      if (method !== 'Mobile Money') {
        await postOrder(current, false);
        return;
      }

      // Persist the paid-order intent BEFORE any payment prompt so a verified
      // successful payment can always be recovered into the dispatch workflow,
      // even if the app dies between payment and order creation.
      await recordPaymentIntent({
        orderId: orderCode,
        checkout: current.checkout,
        address: addressDetails,
        paymentMode: method,
        customerId,
      });

      setVerifiedMoMoMap(await loadVerifiedMoMoNumbers());
      setAccountValidated(false);
      setAccountValidationError('');
      setSubscriberName('');
      setOtpCode('');
      setOtpError('');
      setOtpNotice('');
      setStage('payment');
    } catch (checkoutError) {
      if (isPriceUpdateError(checkoutError)) {
        await dispatch(clearCart()).unwrap().catch(() => {});
        await AsyncStorage.multiRemove(['cart', 'cartId', 'cartDetails']).catch(() => {});
        setItems([]);
        setCartId('');
        setError(FRIENDLY_PRICE_UPDATE_MSG);
      } else {
        setError(getErrorMessage(checkoutError, 'Could not process your order.'));
      }
      setStage('form');
    } finally {
      submitting.current = false;
      if (active.current && !finished.current) setBusyNow(false);
    }
  };

  const goBack = () => {
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.navigate('Home');
  };

  const setMethodAndClearError = (nextMethod) => {
    setMethod(nextMethod);
    setError('');
  };

  const handlePaymentModalClose = () => {
    if (busyRef.current || otpBusy) return;
    setStage('form');
  };

  const handleModalRequestClose = () => {
    if (stage === 'payment') handlePaymentModalClose();
    else if (stage === 'otp') cancelOtpModal();
  };

  const activeNetwork = NETWORK_OPTIONS.find((option) => option.value === network);
  const hasOtpTokenForCurrentNumber = Boolean(
    normalizedMomoMsisdn && otpTokensByMsisdnRef.current[normalizedMomoMsisdn]?.length
  );
  const waitingForOtpCooldown =
    !isMomoVerified && otpResendTimer > 0 && !hasOtpTokenForCurrentNumber;
  // Cash on Delivery availability: explicit region rules first
  // (Greater Accra → yes, Ashanti → no), then the existing fee-based rule.
  const availableForCash = cashAvailableForDelivery(delivery);
  const paymentModalVisible = stage !== 'form';

  const deliveryFeeText = freeDelivery
    ? 'FREE DELIVERY'
    : naDelivery
      ? 'Delivery charges apply'
      : shipping > 0
        ? `Delivery fee: ${money(shipping)}`
        : 'Delivery fee shown after you choose a location';

  /* ------------------------------ Render helpers ------------------------------ */

  const renderLoadingOverlay = () => (
    <View style={styles.loadingOverlay}>
      <View style={styles.loadingCard}>
        <ActivityIndicator size="large" color={COLORS.green} />
        <Text style={styles.loadingTitle}>Processing your order</Text>
      </View>
    </View>
  );

  const renderDeliveryCard = () => (
    <SectionCard
      icon="location-outline"
      title="Delivery Details"
      subtitle="Pick a town, use your GPS location or type a full address"
      done={hasDeliveryLocation}
    >
      {locationNotice ? (
        <View
          style={[
            styles.locationNotice,
            locationNotice.tone === 'ok' ? styles.locationNoticeOk : styles.locationNoticeError,
          ]}
          accessibilityLiveRegion="polite"
        >
          <Ionicons
            name={locationNotice.tone === 'ok' ? 'checkmark-circle' : 'alert-circle'}
            size={16}
            color={locationNotice.tone === 'ok' ? COLORS.green : COLORS.red}
          />
          <Text
            style={[
              styles.locationNoticeText,
              { color: locationNotice.tone === 'ok' ? COLORS.green : COLORS.red },
            ]}
          >
            {locationNotice.text}
          </Text>
        </View>
      ) : null}

      {showManualAddress ? (
        <View>
          <FieldLabel required>Full delivery address</FieldLabel>
          <View style={[styles.textAreaWrap, manualAddressAdded && styles.textAreaWrapValid]}>
            <TextInput
              value={delivery.address}
              onChangeText={handleAddressChange}
              onBlur={() => persistDelivery(delivery)}
              placeholder="Town, region, street or landmark"
              placeholderTextColor={COLORS.faint}
              style={styles.textArea}
              multiline
              textAlignVertical="top"
              editable={!busy}
            />
            {manualAddressAdded ? (
              <Ionicons
                name="checkmark-circle"
                size={22}
                color={COLORS.green}
                style={styles.textAreaCheck}
              />
            ) : null}
          </View>
          <FieldLabel required>Region</FieldLabel>
          <View style={styles.regionPickerWrap}>
            <Picker
              selectedValue={delivery?.region || ''}
              onValueChange={handleManualRegionChange}
              enabled={!busy}
              mode="dropdown"
              style={styles.regionPicker}
              itemTextStyle={{ color: COLORS.ink }}
            >
              <Picker.Item label="Select your region" value="" />
              {GHANA_REGIONS.map((regionName) => (
                <Picker.Item key={regionName} label={regionName} value={regionName} />
              ))}
            </Picker>
          </View>
          {manualAddressAdded ? (
            <View style={styles.addedRow}>
              <AddedPill text="Manual address added" />
            </View>
          ) : (
            <Text style={styles.helperText}>
              Enter at least {MIN_MANUAL_ADDRESS_LENGTH} characters and choose your region, e.g. “Osu, Oxford Street” + Greater Accra.
            </Text>
          )}
          {regionRules.knownRegion && regionRules.note ? (
            <Text style={styles.regionNoteText}>{regionRules.note}</Text>
          ) : null}
        </View>
      ) : hasDeliveryLocation ? (
        <View style={styles.selectedLocation}>
          <View style={styles.selectedLocationIcon}>
            <Ionicons
              name={delivery.regionSource === 'gps' ? 'navigate' : delivery.isManual ? 'create-outline' : 'location'}
              size={18}
              color={COLORS.green}
            />
          </View>
          <View style={styles.flexOne}>
            <Text style={styles.selectedLocationTitle} numberOfLines={2}>
              {delivery.address}
            </Text>

            {delivery.region ? (
              <Text style={styles.selectedLocationRegion}>
                Region: {regionRules.region || delivery.region}
              </Text>
            ) : null}
            <Text
              style={[
                styles.selectedLocationFee,
                freeDelivery && styles.freeDeliveryValue,
                naDelivery && styles.naDeliveryValue,
              ]}
            >
              {deliveryFeeText}
            </Text>
            {regionRules.knownRegion && regionRules.note ? (
              <Text style={styles.regionNoteText}>{regionRules.note}</Text>
            ) : null}

          </View>
        </View>
      ) : (
        <View style={styles.emptyLocation}>
          <Ionicons name="map-outline" size={22} color={COLORS.amber} />
          <Text style={styles.emptyLocationText}>No delivery location selected yet</Text>
        </View>
      )}

      <TouchableOpacity
        style={[styles.gpsButton, (locating || busy) && styles.gpsButtonBusy]}
        onPress={handleUseCurrentLocation}
        disabled={locating || busy}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityState={{ disabled: locating || busy }}
        accessibilityLabel="Use my current location"
      >
        {locating ? (
          <ActivityIndicator size="small" color={COLORS.white} />
        ) : (
          <Ionicons name="navigate" size={17} color={COLORS.white} />
        )}
        <Text style={styles.gpsButtonText}>
          {locating ? 'Detecting your location…' : 'Use My Current Location'}
        </Text>
      </TouchableOpacity>

      <View style={styles.deliveryActions}>
        <TouchableOpacity
          style={styles.actionTile}
          onPress={() => {
            setShowManualAddress(false);
            setLocationModalVisible(true);
          }}
          disabled={busy}
          activeOpacity={0.8}
        >
          <Ionicons name="map-outline" size={18} color={COLORS.green} />
          <Text style={styles.actionTileText}>{hasDeliveryLocation && !delivery.isManual ? 'Change town' : 'Choose town'}</Text>
        </TouchableOpacity>
        {showManualAddress ? (
          <TouchableOpacity
            style={[
              styles.actionTile,
              styles.actionTileActive,
              !manualAddressReady && styles.actionTileDisabled,
            ]}
            onPress={saveManualAddress}
            disabled={busy || !manualAddressReady}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityState={{ disabled: busy || !manualAddressReady }}
          >
            <Ionicons name="checkmark-circle-outline" size={18} color={COLORS.white} />
            <Text style={[styles.actionTileText, styles.actionTileTextActive]}>Save address</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={styles.actionTile}
            onPress={() => setShowManualAddress(true)}
            disabled={busy}
            activeOpacity={0.8}
          >
            <Ionicons name="create-outline" size={18} color={COLORS.green} />
            <Text style={styles.actionTileText}>Type address</Text>
          </TouchableOpacity>
        )}
      </View>
    </SectionCard>
  );

  const renderRecipientCard = () => (
    <SectionCard
      icon="person-outline"
      title="Recipient details"
      subtitle="Who should receive this order?"
      done={recipientComplete}
    >
      {loggedIn ? (
        <View style={styles.recipientToggle}>
          <View style={styles.flexOne}>
            <Text style={styles.toggleTitle}>Someone else is receiving this</Text>
            <Text style={styles.toggleCaption}>Turn on to enter a different name and number</Text>
          </View>
          <Switch
            value={differentRecipient}
            onValueChange={toggleDifferentRecipient}
            disabled={busy}
            trackColor={{ false: COLORS.border, true: COLORS.green }}
            thumbColor={COLORS.white}
          />
        </View>
      ) : null}

      <FieldLabel required>Recipient name</FieldLabel>
      <IconInput
        icon="person-outline"
        value={recipient}
        onChangeText={setRecipient}
        placeholder="Full name"
        autoCapitalize="words"
        editable={!busy}
        returnKeyType="next"
      />

      <FieldLabel required>Contact number</FieldLabel>
      <IconInput
        icon="call-outline"
        value={phone}
        onChangeText={setPhone}
        placeholder="e.g. 024 123 4567"
        keyboardType="phone-pad"
        editable={!busy}
      />

      <FieldLabel optional>Order note</FieldLabel>
      <TextInput
        value={note}
        onChangeText={setNote}
        placeholder="Any delivery instructions"
        placeholderTextColor={COLORS.faint}
        style={[styles.input, styles.noteInput]}
        multiline
        textAlignVertical="top"
        editable={!busy}
      />
    </SectionCard>
  );

  const renderPaymentCard = () => (
    <SectionCard
      icon="wallet-outline"
      title="Payment Method"
      subtitle="Choose how you want to pay"
      done={Boolean(method)}
    >
      <View style={styles.paymentOptions}>
        {availableForCash ? (
          <PaymentOption
            selected={method === 'Cash on Delivery'}
            title="Cash on Delivery"
            caption={freeDelivery ? 'Pay when your order arrives · free delivery' : 'Pay when your order arrives'}
            icon="cash-outline"
            onPress={() => setMethodAndClearError('Cash on Delivery')}
            disabled={busy}
          />
        ) : null}
        <PaymentOption
          selected={method === 'Mobile Money'}
          title="Mobile Money"
          caption="MTN, Telecel Cash or AT Money"
          icon="phone-portrait-outline"
          onPress={() => setMethodAndClearError('Mobile Money')}
          disabled={busy}
        />
      </View>
      {!availableForCash && regionRules.region === 'Ashanti' ? (
        <Text style={styles.helperText}>
          Cash on Delivery is not available for Ashanti Region deliveries. Please pay with Mobile Money.
        </Text>
      ) : !availableForCash ? (
        <Text style={styles.helperText}>
          Cash on Delivery becomes available once your delivery fee is confirmed.
        </Text>
      ) : null}
    </SectionCard>
  );

  const renderSummaryCard = () => (
    <SectionCard
      icon="receipt-outline"
      title="Order Summary"
      subtitle={`${cartUnitCount} item${cartUnitCount === 1 ? '' : 's'} in your cart`}
    >
      <View style={styles.itemsList}>
        {items.map((item, index) => {
          const image = resolveProductImageUri(
            item?.imagePath ||
              item?.productImage ||
              item?.ProductImage ||
              item?.imageUrl,
            item
          );
          const unitPrice = getUnitPrice(item);
          const quantity = getQuantity(item);
          const key =
            item?.productId ||
            item?.productID ||
            item?.id ||
            `cart-item-${index}`;
          return (
            <View style={styles.itemRow} key={`${key}-${index}`}>
              {image ? (
                <CachedImage
                  source={{ uri: image }}
                  style={styles.productImage}
                  contentFit="contain"
                  recyclingKey={String(key)}
                />
              ) : (
                <View style={[styles.productImage, styles.productPlaceholder]}>
                  <Ionicons name="image-outline" size={22} color={COLORS.faint} />
                </View>
              )}
              <View style={styles.itemInfo}>
                <Text style={styles.itemName} numberOfLines={2}>
                  {getProductName(item)}
                </Text>
                <Text style={styles.itemUnit}>
                  {quantity} × {money(unitPrice)}
                </Text>
              </View>
              <Text style={styles.itemPrice}>{money(unitPrice * quantity)}</Text>
            </View>
          );
        })}
      </View>

      <View style={styles.totals}>
        <View style={styles.totalRow}>
          <Text style={styles.totalLabel}>Subtotal</Text>
          <Text style={styles.totalValue}>{money(subtotal)}</Text>
        </View>

        <View style={styles.totalRow}>
          <Text style={styles.totalLabel}>Delivery fee</Text>
          <Text
            style={[
              styles.totalValue,
              freeDelivery && styles.freeDeliveryValue,
              naDelivery && styles.naDeliveryValue,
            ]}
          >
            {freeDelivery
              ? 'FREE'
              : naDelivery
                ? 'Charges may apply'
                : shipping > 0
                  ? money(shipping)
                  : 'Select location'}
          </Text>
        </View>

        {method === 'Mobile Money' ? (
          <View style={styles.totalRow}>
            <Text style={styles.totalLabel}>MoMo service charge</Text>
            <Text style={styles.totalValue}>{money(serviceCharge)}</Text>
          </View>
        ) : null}

        <View style={styles.grandTotalRow}>
          <Text style={styles.grandTotalLabel}>Total</Text>
          <Text style={styles.grandTotalValue}>{money(displayTotal)}</Text>
        </View>
      </View>
    </SectionCard>
  );

  const renderEmptyCart = () => (
    <View style={styles.emptyCard}>
      <View style={styles.emptyIcon}>
        <Ionicons name="bag-outline" size={40} color={COLORS.green} />
      </View>
      <Text style={styles.emptyTitle}>Your cart is empty</Text>
      <Text style={styles.emptyDescription}>
        Add items to your cart to proceed with checkout.
      </Text>
      <TouchableOpacity
        style={styles.primaryButton}
        onPress={() => navigation.navigate('Home')}
        activeOpacity={0.85}
      >
        <Text style={styles.primaryButtonText}>Continue Shopping</Text>
      </TouchableOpacity>
    </View>
  );

  const renderForm = () => (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.scrollContent}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
    >
      {error ? (
        <View style={styles.warningBanner} accessibilityRole="alert">
          <Ionicons name="warning-outline" size={20} color={COLORS.amber} />
          <Text style={styles.warningText}>{error}</Text>
        </View>
      ) : null}

      {!items.length ? (
        renderEmptyCart()
      ) : (
        <>
          {!loggedIn ? (
            <View style={styles.authBanner}>
              <View style={styles.authIcon}>
                <Ionicons name="lock-closed" size={18} color={COLORS.green} />
              </View>
              <View style={styles.flexOne}>
                <Text style={styles.authTitle}>Sign in to place this order</Text>
                <Text style={styles.authDescription}>
                  A customer account is required to complete checkout.
                </Text>
              </View>
              <TouchableOpacity
                style={styles.authButton}
                onPress={() => navigation.navigate('SignIn')}
                activeOpacity={0.85}
              >
                <Text style={styles.authButtonText}>Sign In</Text>
              </TouchableOpacity>
            </View>
          ) : null}

          {renderDeliveryCard()}
          {renderRecipientCard()}
          {renderPaymentCard()}
          {renderSummaryCard()}
        </>
      )}
    </ScrollView>
  );

  const renderPaymentModal = () => (
    <>
      <View style={styles.paymentModalHeader}>
        <View style={styles.modalBrandRow}>
          <Image
            source={require('../../assets/frankoIcon.png')}
            style={styles.frankoLogo}
            resizeMode="contain"
          />
          <View style={styles.flexOne}>
            <Text style={styles.modalBrandTitle}>Franko Trading</Text>
            <Text style={styles.modalReference}>{orderId || 'Mobile Money payment'}</Text>
          </View>
        </View>
        <View style={styles.modalAmountWrap}>
          <Text style={styles.modalAmountLabel}>Amount</Text>
          <Text style={styles.modalAmount}>{money(displayTotal)}</Text>
        </View>
      </View>
      <ScrollView
        style={styles.modalScroll}
        contentContainerStyle={styles.modalContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {error ? (
          <View style={styles.warningBanner}>
            <Ionicons name="warning-outline" size={18} color={COLORS.amber} />
            <Text style={styles.warningText}>{error}</Text>
          </View>
        ) : null}

        <View style={styles.modalSection}>
          <View style={styles.modalStepHeading}>
            <View style={styles.sectionIcon}>
              <Ionicons name="phone-portrait-outline" size={17} color={COLORS.green} />
            </View>
            <Text style={styles.modalSectionTitle}>Mobile Money number</Text>
          </View>
          <IconInput
            icon="phone-portrait-outline"
            value={momoNumber}
            onChangeText={handleMomoNumberChange}
            placeholder="e.g. 024 123 4567"
            keyboardType="phone-pad"
            autoComplete="tel"
            editable={!busy && !otpBusy}
            trailing={
              normalizedMomoMsisdn ? (
                <Ionicons name="checkmark-circle" size={18} color={COLORS.green} />
              ) : null
            }
          />
          {String(momoNumber || '').trim() && !normalizedMomoMsisdn ? (
            <Text style={styles.inlineError}>
              Enter a valid Ghana Mobile Money number (MTN, Telecel or AT).
            </Text>
          ) : null}
          {isMomoVerified ? (
            <AddedPill text="This number has already been OTP verified" />
          ) : null}
        </View>

        <View style={styles.modalSection}>
          <View style={styles.modalStepHeading}>
            <View style={styles.sectionIcon}>
              <Ionicons name="cellular-outline" size={17} color={COLORS.green} />
            </View>
            <Text style={styles.modalSectionTitle}>Select network</Text>
          </View>
          <View style={styles.networkRow}>
            {NETWORK_OPTIONS.map((option) => {
              const selected = network === option.value;
              return (
                <TouchableOpacity
                  key={option.value}
                  style={[
                    styles.networkTile,
                    selected && {
                      backgroundColor: option.surface,
                      borderColor: option.tint,
                    },
                  ]}
                  onPress={() => handleSelectNetwork(option.value)}
                  disabled={busy || otpBusy}
                  activeOpacity={0.82}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                >
                  <Image source={option.logo} style={styles.networkLogo} resizeMode="contain" />
                  <Text
                    style={[styles.networkName, selected && { color: option.tint }]}
                    numberOfLines={1}
                  >
                    {option.shortName}
                  </Text>
                  {selected ? (
                    <View style={[styles.networkCheck, { backgroundColor: option.tint }]}>
                      <Ionicons name="checkmark" size={11} color={COLORS.white} />
                    </View>
                  ) : null}
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        {validatingAccount ? (
          <View style={[styles.accountStatus, styles.accountChecking]}>
            <ActivityIndicator size="small" color={COLORS.amber} />
            <Text style={styles.accountStatusText}>
              Validating the number with {networkInfo?.name || 'the network'}…
            </Text>
          </View>
        ) : accountValidated ? (
          <View style={[styles.accountStatus, styles.accountValid]}>
            <Ionicons name="checkmark-circle" size={19} color={COLORS.green} />
            <Text style={styles.accountStatusText}>
              {subscriberName || 'Mobile Money account verified'}
            </Text>
          </View>
        ) : accountValidationError ? (
          <View style={[styles.accountStatus, styles.accountInvalid]}>
            <Ionicons name="warning-outline" size={19} color={COLORS.red} />
            <Text style={[styles.accountStatusText, styles.accountInvalidText]}>
              {accountValidationError}
            </Text>
            {normalizedMomoMsisdn && network ? (
              <TouchableOpacity
                onPress={retryAccountValidation}
                disabled={validatingAccount || busy || otpBusy}
              >
                <Text style={styles.retryLink}>Retry</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}

        {waitingForOtpCooldown ? (
          <View style={styles.inlineNotice}>
            <Ionicons name="time-outline" size={18} color={COLORS.amber} />
            <Text style={styles.inlineNoticeText}>
              Please wait {otpResendTimer}s before requesting a new OTP.
            </Text>
          </View>
        ) : null}

        <TouchableOpacity
          style={[
            styles.primaryButton,
            (!accountValidated ||
              validatingAccount ||
              busy ||
              otpBusy ||
              waitingForOtpCooldown) &&
              styles.buttonDisabled,
          ]}
          onPress={handlePayNow}
          disabled={
            !accountValidated ||
            validatingAccount ||
            busy ||
            otpBusy ||
            waitingForOtpCooldown
          }
          activeOpacity={0.85}
        >
          {otpBusy ? (
            <ActivityIndicator size="small" color={COLORS.white} />
          ) : (
            <Ionicons name="shield-checkmark-outline" size={19} color={COLORS.white} />
          )}
          <Text style={styles.primaryButtonText}>
            {otpBusy
              ? 'Sending / verifying OTP…'
              : busy
                ? 'Sending payment prompt…'
                : `Pay Now · ${money(displayTotal)}`}
          </Text>
        </TouchableOpacity>

        <View style={styles.securityNote}>
          <Ionicons name="lock-closed-outline" size={14} color={COLORS.muted} />
          <Text style={styles.securityNoteText}>Secured by GhIPSS · Transflow</Text>
        </View>

        {!busy && !otpBusy ? (
          <TouchableOpacity style={styles.modalBackLink} onPress={handlePaymentModalClose}>
            <Ionicons name="arrow-back" size={16} color={COLORS.muted} />
            <Text style={styles.modalBackText}>Back to checkout</Text>
          </TouchableOpacity>
        ) : null}
      </ScrollView>
    </>
  );

  const renderOtpModal = () => (
    <>
      <View style={styles.paymentModalHeader}>
        <View style={styles.modalBrandRow}>
          <Image
            source={require('../../assets/frankoIcon.png')}
            style={styles.frankoLogo}
            resizeMode="contain"
          />
          <View style={styles.flexOne}>
            <Text style={styles.modalBrandTitle}>Franko Trading</Text>
            <Text style={styles.modalReference}>Mobile Money OTP verification</Text>
          </View>
        </View>
        <View style={styles.modalAmountWrap}>
          <Text style={styles.modalAmountLabel}>Amount</Text>
          <Text style={styles.modalAmount}>{money(displayTotal)}</Text>
        </View>
      </View>
      <ScrollView
        style={styles.modalScroll}
        contentContainerStyle={styles.modalContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.otpIntro}>
          <Text style={styles.otpIntroText}>
            Enter the 6-digit code sent via SMS to verify your Mobile Money number.
          </Text>
          <View style={styles.otpTargetPill}>
            <Ionicons name="phone-portrait-outline" size={17} color={COLORS.green} />
            <Text style={styles.otpTargetText}>{otpTargetNumber || momoNumber}</Text>
            {activeNetwork ? (
              <Text style={styles.otpNetworkPill}>{activeNetwork.name}</Text>
            ) : null}
          </View>
          {subscriberName ? (
            <Text style={styles.accountNameCaption}>Account: {subscriberName}</Text>
          ) : null}
        </View>

        {otpError ? (
          <View style={styles.warningBanner}>
            <Ionicons name="warning-outline" size={18} color={COLORS.amber} />
            <Text style={styles.warningText}>{otpError}</Text>
          </View>
        ) : null}
        {otpNotice ? (
          <View style={styles.successBanner}>
            <Ionicons name="checkmark-circle-outline" size={18} color={COLORS.green} />
            <Text style={styles.successBannerText}>{otpNotice}</Text>
          </View>
        ) : null}
        {promptCountdown > 0 ? (
          <View style={[styles.accountStatus, styles.accountValid]}>
            <Ionicons name="checkmark-circle" size={19} color={COLORS.green} />
            <Text style={styles.accountStatusText}>
              OTP verified. Sending your payment prompt in {promptCountdown}s…
            </Text>
          </View>
        ) : null}

        <TextInput
          value={otpCode}
          onChangeText={(value) => setOtpCode(value.replace(/\D/g, '').slice(0, 6))}
          placeholder="000000"
          placeholderTextColor={COLORS.faint}
          keyboardType="number-pad"
          maxLength={6}
          returnKeyType="done"
          onSubmitEditing={confirmMoMoOtp}
          editable={!otpBusy && !busy}
          style={styles.otpInput}
          textAlign="center"
        />
        <Text style={styles.otpHelpText}>
          Once verified, your payment prompt will be sent within a few seconds.
        </Text>

        <TouchableOpacity
          style={[
            styles.primaryButton,
            (otpBusy || busy || otpCode.length !== 6) && styles.buttonDisabled,
          ]}
          onPress={confirmMoMoOtp}
          disabled={otpBusy || busy || otpCode.length !== 6}
          activeOpacity={0.85}
        >
          {otpBusy || busy ? (
            <ActivityIndicator size="small" color={COLORS.white} />
          ) : (
            <Ionicons name="shield-checkmark-outline" size={19} color={COLORS.white} />
          )}
          <Text style={styles.primaryButtonText}>
            {promptCountdown > 0
              ? 'Preparing payment prompt…'
              : busy
                ? 'Sending payment prompt…'
                : otpBusy
                  ? 'Verifying OTP…'
                  : 'Verify OTP & send payment prompt'}
          </Text>
        </TouchableOpacity>

        <View style={styles.otpActions}>
          <TouchableOpacity
            onPress={requestMoMoOtp}
            disabled={otpBusy || busy || otpResendTimer > 0}
            activeOpacity={0.8}
          >
            <Text
              style={[
                styles.otpLink,
                (otpBusy || busy || otpResendTimer > 0) && styles.linkDisabled,
              ]}
            >
              {otpResendTimer > 0 ? `Resend OTP in ${otpResendTimer}s` : 'Resend OTP'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={cancelOtpModal} disabled={otpBusy || busy} activeOpacity={0.8}>
            <Text
              style={[
                styles.otpLink,
                styles.otpBackLink,
                (otpBusy || busy) && styles.linkDisabled,
              ]}
            >
              Back to payment details
            </Text>
          </TouchableOpacity>
        </View>
        <View style={styles.securityNote}>
          <Ionicons name="lock-closed-outline" size={14} color={COLORS.muted} />
          <Text style={styles.securityNoteText}>
            Code valid for 15 minutes · Never share your OTP
          </Text>
        </View>
      </ScrollView>
    </>
  );

  const renderApprovalModal = () => (
    <>
      <View style={styles.pendingIconWrap}>
        <View style={styles.pendingIconOuter} />
        <ActivityIndicator size="large" color={COLORS.green} />
        <View style={styles.pendingPhoneIcon}>
          <Ionicons name="phone-portrait" size={22} color={COLORS.green} />
        </View>
      </View>
      <Text style={styles.statusTitle}>Check your phone</Text>
      <Text style={styles.statusDescription}>
        We sent an authorization prompt to{' '}
        <Text style={styles.inlineStrong}>{momoNumber}</Text> (
        {activeNetwork?.name || 'Mobile Money'}).
      </Text>
      <View style={styles.referenceCard}>
        <View style={styles.referenceItem}>
          <Text style={styles.referenceLabel}>Reference</Text>
          <Text style={styles.referenceValue}>{orderId}</Text>
        </View>
        <View style={styles.referenceDivider} />
        <View style={styles.referenceItem}>
          <Text style={styles.referenceLabel}>Amount</Text>
          <Text style={styles.referenceValue}>{money(displayTotal)}</Text>
        </View>
      </View>
      <View style={styles.promptInstructions}>
        <Ionicons name="lock-closed-outline" size={18} color={COLORS.green} />
        <Text style={styles.promptInstructionsText}>
          Enter your MoMo PIN on your phone to complete payment.
        </Text>
      </View>

      <View style={styles.waitingNote} accessibilityLiveRegion="polite">
        <ActivityIndicator size="small" color={COLORS.green} />
        <Text style={styles.waitingNoteText}>Checking for payment confirmation…</Text>
      </View>
    </>
  );

  const renderStatusContent = () => (
    <View style={styles.statusContent}>
      {stage === 'posting' ? (
        <>
          <View style={[styles.statusIcon, styles.statusSuccessIcon]}>
            <Ionicons name="checkmark-circle" size={43} color={COLORS.green} />
          </View>
          <Text style={styles.statusTitle}>
            {postingPaid ? 'Payment confirmed' : 'Order placed'}
          </Text>
          <Text style={styles.statusDescription}>
            {postingPaid
              ? 'Creating your order and preparing your confirmation…'
              : 'Finalizing your order…'}
          </Text>
          <ActivityIndicator color={COLORS.green} style={styles.statusSpinner} />
        </>
      ) : stage === 'support' ? (
        <>
          <View style={[styles.statusIcon, styles.statusWarningIcon]}>
            <Ionicons name="alert-circle-outline" size={43} color={COLORS.amber} />
          </View>
          <Text style={styles.statusTitle}>Order needs assistance</Text>
          <Text style={styles.statusDescription}>{error}</Text>
          <View style={styles.supportWarning}>
            <Ionicons name="information-circle-outline" size={18} color={COLORS.amber} />
            <Text style={styles.supportWarningText}>
              Do not make another payment. Contact support with the reference above.
            </Text>
          </View>
          <TouchableOpacity
            style={[styles.primaryButton, styles.fullWidth]}
            onPress={() => navigation.navigate('CustomerService')}
            activeOpacity={0.85}
          >
            <Ionicons name="headset-outline" size={19} color={COLORS.white} />
            <Text style={styles.primaryButtonText}>Contact support</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.secondaryButton, styles.fullWidth]}
            onPress={() => navigation.navigate('Home')}
          >
            <Text style={styles.secondaryButtonText}>Return to home</Text>
          </TouchableOpacity>
        </>
      ) : (
        renderApprovalModal()
      )}
    </View>
  );

  const bottomBar = !loading && items.length && !keyboardOpen ? (
    <View style={[styles.bottomBar, { paddingBottom: Math.max(insets.bottom, 12) }]}>
      <View style={styles.bottomBarInner}>
        <View style={styles.bottomTotal}>
          <View>
            <Text style={styles.bottomTotalLabel}>Total to pay</Text>
            <Text style={styles.bottomTotalMeta}>
              {cartUnitCount} item{cartUnitCount === 1 ? '' : 's'}
              {method === 'Mobile Money' ? ' · incl. MoMo fee' : ''}
            </Text>
          </View>
          <Text style={styles.bottomTotalValue}>{money(displayTotal)}</Text>
        </View>
        <Pressable
          style={({ pressed }) => [
            styles.primaryButton,
            styles.checkoutButton,
            (busy || stage !== 'form') && styles.buttonDisabled,
            pressed && { opacity: 0.92, transform: [{ scale: 0.99 }] },
          ]}
          onPress={begin}
          disabled={busy || stage !== 'form'}
        >
          {busy ? (
            <ActivityIndicator size="small" color={COLORS.white} />
          ) : (
            <Ionicons
              name={loggedIn ? 'bag-handle' : 'log-in-outline'}
              size={18}
              color={COLORS.white}
            />
          )}
          <Text style={styles.primaryButtonText}>
            {loggedIn ? 'Place Order' : 'Sign in & Place Order'}
          </Text>
        </Pressable>
      </View>
    </View>
  ) : null;

  return (
    <SafeAreaView edges={['top']} style={styles.safeArea}>
      <View style={styles.screen}>
        {/* Header */}
        <View style={styles.pageHeader}>
          <TouchableOpacity
            style={styles.backButton}
            onPress={goBack}
            activeOpacity={0.75}
            accessibilityLabel="Go back"
          >
            <Ionicons name="arrow-back" size={18} color={COLORS.ink} />
          </TouchableOpacity>
          <View style={styles.pageHeaderCopy}>
            <Text style={styles.pageTitle}>Checkout</Text>
            <Text style={styles.pageSubtitle}>
              {cartUnitCount} item{cartUnitCount === 1 ? '' : 's'} in your cart
            </Text>
          </View>
        </View>

        {loading ? (
          <View style={styles.pageLoading}>
            <ActivityIndicator size="large" color={COLORS.green} />
            <Text style={styles.pageLoadingText}>Loading your checkout…</Text>
          </View>
        ) : (
          renderForm()
        )}

        {bottomBar}

        {busy && stage === 'form' ? renderLoadingOverlay() : null}

        <LocationsModal
          isVisible={locationModalVisible}
          onClose={() => setLocationModalVisible(false)}
          onLocationSelect={handleLocationSelect}
          selectedLocation={selectedLocation}
        />

        {/* Required fields / validation alert */}
        <Modal
          visible={Boolean(validationAlert)}
          transparent
          animationType="fade"
          statusBarTranslucent
          onRequestClose={() => setValidationAlert(null)}
        >
          <View style={styles.modalBackdrop}>
            <View style={styles.validationModalCard}>
              <View style={styles.validationIconWrap}>
                <Ionicons name="alert-circle" size={32} color={COLORS.amber} />
              </View>
              <Text style={styles.validationTitle}>
                {validationAlert?.title || 'Required fields missing'}
              </Text>
              <Text style={styles.validationMessage}>{validationAlert?.message}</Text>
              <TouchableOpacity
                style={styles.validationBtn}
                onPress={() => setValidationAlert(null)}
                activeOpacity={0.85}
              >
                <Text style={styles.validationBtnText}>OK, got it</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>

        {/* Mobile Money payment flow */}
        <Modal
          visible={paymentModalVisible}
          transparent
          animationType="fade"
          onRequestClose={handleModalRequestClose}
          statusBarTranslucent
        >
          <View style={styles.modalBackdrop}>
            <KeyboardAvoidingView
              behavior={Platform.OS === 'ios' ? 'padding' : undefined}
              style={styles.modalKeyboardContainer}
            >
              <View style={styles.modalCard}>
                {stage === 'payment' ? renderPaymentModal() : null}
                {stage === 'otp' ? renderOtpModal() : null}
                {stage === 'pending' ? renderApprovalModal() : null}
                {['posting', 'support'].includes(stage) ? (
                  <ScrollView
                    style={styles.statusScroll}
                    contentContainerStyle={styles.statusScrollContent}
                    showsVerticalScrollIndicator={false}
                    keyboardShouldPersistTaps="handled"
                  >
                    {renderStatusContent()}
                  </ScrollView>
                ) : null}
              </View>
            </KeyboardAvoidingView>
          </View>
        </Modal>
      </View>
    </SafeAreaView>
  );
};

const styles = createWebSafeStyles({
  safeArea: { flex: 1, backgroundColor: COLORS.bg },
  screen: { flex: 1, backgroundColor: COLORS.bg },
  flexOne: { flex: 1 },
  fullWidth: { alignSelf: 'stretch' },

  /* Header */
  pageHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: COLORS.white,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.borderLight,
  },
  backButton: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.borderLight,
    marginRight: 10,
  },
  pageHeaderCopy: { flex: 1 },
  pageTitle: { color: COLORS.ink, fontSize: 17, fontWeight: '900', letterSpacing: -0.3 },
  pageSubtitle: { color: COLORS.muted, fontSize: 11, fontWeight: '600', marginTop: 0 },

  /* Layout */
  scroll: { flex: 1 },
  scrollContent: {
    padding: 14,
    paddingBottom: 24,
    gap: 14,
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
  },
  pageLoading: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12 },
  pageLoadingText: { color: COLORS.muted, fontSize: 14, fontWeight: '600' },

  /* Section cards */
  card: {
    backgroundColor: COLORS.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    shadowColor: '#0F172A',
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.borderLight,
  },
  cardTitle: { color: COLORS.ink, fontSize: 15, fontWeight: '900', letterSpacing: -0.2 },
  cardSubtitle: { color: COLORS.muted, fontSize: 12, fontWeight: '500', marginTop: 1 },
  cardBody: { padding: 16 },
  sectionIcon: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: COLORS.greenLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionIconDone: { backgroundColor: COLORS.green },

  /* Delivery */
  selectedLocation: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    padding: 12,
    borderRadius: 12,
    backgroundColor: COLORS.greenLight,
    borderWidth: 1,
    borderColor: COLORS.greenBorder,
    marginBottom: 14,
  },
  selectedLocationIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: COLORS.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectedLocationTitle: { color: COLORS.ink, fontSize: 14, fontWeight: '800', lineHeight: 20 },
  selectedLocationMeta: { color: COLORS.green, fontSize: 11, fontWeight: '700', marginTop: 2 },
  selectedLocationRegion: { color: COLORS.muted, fontSize: 11, fontWeight: '700', marginTop: 3 },
  selectedLocationFee: { color: COLORS.muted, fontSize: 12, fontWeight: '600', marginTop: 3 },

  /* GPS "Use My Current Location" + region notice */
  gpsButton: {
    minHeight: 46,
    borderRadius: 10,
    backgroundColor: COLORS.green,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 14,
    marginBottom: 12,
    elevation: 2,
  },
  gpsButtonBusy: { opacity: 0.75 },
  gpsButtonText: { color: COLORS.white, fontSize: 13, fontWeight: '800' },
  locationNotice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    borderRadius: 10,
    borderWidth: 1,
    padding: 10,
    marginBottom: 12,
  },
  locationNoticeOk: { backgroundColor: COLORS.greenLight, borderColor: COLORS.greenBorder },
  locationNoticeError: { backgroundColor: COLORS.redLight, borderColor: '#F5C6C6' },
  locationNoticeText: { flex: 1, fontSize: 12, lineHeight: 17, fontWeight: '600' },
  regionPickerWrap: {
    borderWidth: 1.4,
    borderColor: COLORS.border,
    borderRadius: 9,
    backgroundColor: COLORS.white,
    overflow: 'hidden',
    marginBottom: 8,
  },
  regionPicker: { minHeight: 46 },
  regionNoteText: { color: COLORS.green, fontSize: 11, lineHeight: 16, marginTop: 6, fontWeight: '600' },
  emptyLocation: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#FCD34D',
    backgroundColor: COLORS.amberLight,
    marginBottom: 14,
  },
  emptyLocationText: { color: COLORS.amber, fontSize: 13, fontWeight: '700', flex: 1 },
  deliveryActions: { flexDirection: 'row', gap: 10 },
  actionTile: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 46,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: COLORS.greenBorder,
    backgroundColor: COLORS.white,
    paddingHorizontal: 10,
  },
  actionTileActive: { backgroundColor: COLORS.green, borderColor: COLORS.green },
  actionTileText: { color: COLORS.green, fontSize: 13, fontWeight: '800' },
  actionTileTextActive: { color: COLORS.white },
  actionTileDisabled: { opacity: 0.45 },

  textAreaWrap: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 12,
    backgroundColor: COLORS.white,
    paddingLeft: 12,
    paddingRight: 10,
  },
  textAreaWrapValid: { borderColor: COLORS.green, backgroundColor: COLORS.greenLight },
  textArea: {
    flex: 1,
    minHeight: 72,
    color: COLORS.ink,
    fontSize: 14,
    fontWeight: '600',
    paddingVertical: 12,
  },
  textAreaCheck: { marginTop: 12 },
  addedRow: { marginTop: 8, flexDirection: 'row' },
  addedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    backgroundColor: COLORS.greenLight,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: COLORS.greenBorder,
  },
  addedPillText: { color: COLORS.green, fontSize: 11, fontWeight: '800' },
  helperText: { color: COLORS.muted, fontSize: 11, lineHeight: 16, marginTop: 8 },

  /* Warnings & banners */
  warningBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: COLORS.amberLight,
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  warningText: { flex: 1, color: '#92400E', fontSize: 12, lineHeight: 18, fontWeight: '600' },
  authBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 14,
    padding: 14,
  },
  authIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: COLORS.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  authTitle: { color: COLORS.greenDark, fontSize: 14, fontWeight: '800' },
  authDescription: { color: '#166534', fontSize: 12, lineHeight: 17, marginTop: 2 },
  authButton: {
    backgroundColor: COLORS.green,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  authButtonText: { color: COLORS.white, fontSize: 12, fontWeight: '800' },

  /* Recipient */
  recipientToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 6,
  },
  toggleTitle: { color: COLORS.ink, fontSize: 13, fontWeight: '800' },
  toggleCaption: { color: COLORS.muted, fontSize: 11, marginTop: 2 },
  fieldLabel: { color: COLORS.ink, fontSize: 12, fontWeight: '800', marginBottom: 6, marginTop: 12 },
  required: { color: COLORS.red, fontWeight: '900' },
  optional: { color: COLORS.faint, fontWeight: '600', fontSize: 11 },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    backgroundColor: COLORS.white,
  },
  inputBare: {
    flex: 1,
    color: COLORS.ink,
    fontSize: 15,
    fontWeight: '600',
    paddingVertical: 10,
  },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: COLORS.white,
    color: COLORS.ink,
    fontSize: 14,
    fontWeight: '600',
  },
  noteInput: { minHeight: 72, paddingTop: 10 },

  /* Payment */
  paymentOptions: { gap: 10 },
  paymentOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    borderRadius: 14,
    padding: 14,
    backgroundColor: COLORS.white,
  },
  paymentOptionActive: { borderColor: COLORS.green, backgroundColor: COLORS.greenLight },
  paymentIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: COLORS.greenLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  paymentIconWrapActive: { backgroundColor: COLORS.green },
  paymentOptionTitle: { color: COLORS.ink, fontSize: 14, fontWeight: '800' },
  paymentOptionCaption: { color: COLORS.muted, fontSize: 12, marginTop: 2 },
  radioOuter: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: COLORS.faint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOuterActive: { borderColor: COLORS.green },
  radioInner: { width: 10, height: 10, borderRadius: 5, backgroundColor: COLORS.green },

  /* Summary */
  itemsList: { marginBottom: 6 },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.borderLight,
  },
  productImage: {
    width: 52,
    height: 52,
    borderRadius: 10,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
  },
  productPlaceholder: { justifyContent: 'center', alignItems: 'center' },
  itemInfo: { flex: 1, minWidth: 0 },
  itemName: { color: COLORS.ink, fontSize: 13, fontWeight: '700', lineHeight: 18 },
  itemUnit: { color: COLORS.muted, fontSize: 12, fontWeight: '600', marginTop: 2 },
  itemPrice: { color: COLORS.ink, fontSize: 14, fontWeight: '800' },

  totals: { paddingTop: 8 },
  totalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
  },
  totalLabel: { color: COLORS.muted, fontSize: 13, fontWeight: '600' },
  totalValue: { color: COLORS.ink, fontSize: 13, fontWeight: '800' },
  freeDeliveryValue: { color: COLORS.green },
  naDeliveryValue: { color: COLORS.amber },
  grandTotalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 8,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  grandTotalLabel: { color: COLORS.ink, fontSize: 15, fontWeight: '900' },
  grandTotalValue: { color: COLORS.green, fontSize: 20, fontWeight: '900' },

  /* Empty cart */
  emptyCard: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    backgroundColor: COLORS.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginTop: 12,
  },
  emptyIcon: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: COLORS.greenLight,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  emptyTitle: { color: COLORS.ink, fontSize: 20, fontWeight: '900' },
  emptyDescription: {
    color: COLORS.muted,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
    marginVertical: 8,
    marginBottom: 16,
  },

  /* Bottom bar (in flow, so the keyboard never covers it) */
  bottomBar: {
    paddingHorizontal: 16,
    paddingTop: 12,
    backgroundColor: COLORS.white,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    shadowColor: '#0F172A',
    shadowOpacity: 0.06,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: -4 },
    elevation: 8,
  },
  bottomBarInner: { width: '100%', maxWidth: 720, alignSelf: 'center' },
  bottomTotal: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  bottomTotalLabel: { color: COLORS.muted, fontSize: 12, fontWeight: '700' },
  bottomTotalMeta: { color: COLORS.faint, fontSize: 11, fontWeight: '600', marginTop: 1 },
  bottomTotalValue: { color: COLORS.ink, fontSize: 20, fontWeight: '900' },

  /* Buttons */
  primaryButton: {
    minHeight: 50,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: COLORS.green,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 13,
  },
  checkoutButton: { minHeight: 54 },
  primaryButtonText: {
    color: COLORS.white,
    fontSize: 15,
    fontWeight: '800',
    textAlign: 'center',
    flexShrink: 1,
  },
  buttonDisabled: { backgroundColor: '#94A3B8', opacity: 0.75 },
  secondaryButton: {
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    marginTop: 8,
    backgroundColor: COLORS.white,
  },
  secondaryButtonText: { color: COLORS.ink, fontSize: 14, fontWeight: '700' },

  /* Loading overlay */
  loadingOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    backgroundColor: 'rgba(15,23,42,0.3)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 20,
  },
  loadingCard: {
    minWidth: 210,
    padding: 22,
    alignItems: 'center',
    gap: 12,
    backgroundColor: COLORS.white,
    borderRadius: 16,
  },
  loadingTitle: { color: COLORS.ink, fontSize: 14, fontWeight: '700' },

  /* Validation alert */
  validationModalCard: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: COLORS.white,
    borderRadius: 20,
    padding: 24,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 10 },
    elevation: 10,
  },
  validationIconWrap: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: COLORS.amberLight,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  validationTitle: {
    color: COLORS.ink,
    fontSize: 18,
    fontWeight: '900',
    textAlign: 'center',
    marginBottom: 8,
  },
  validationMessage: {
    color: COLORS.muted,
    fontSize: 13,
    lineHeight: 20,
    textAlign: 'center',
    marginBottom: 20,
  },
  validationBtn: {
    width: '100%',
    minHeight: 46,
    backgroundColor: COLORS.green,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  validationBtnText: { color: COLORS.white, fontSize: 14, fontWeight: '800' },

  /* Payment modal shell */
  modalBackdrop: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(15,23,42,0.62)',
    paddingHorizontal: 14,
    paddingVertical: 22,
  },
  modalKeyboardContainer: {
    width: '100%',
    maxWidth: 500,
    maxHeight: '100%',
    justifyContent: 'center',
  },
  modalCard: {
    width: '100%',
    maxHeight: '100%',
    backgroundColor: COLORS.white,
    borderRadius: 18,
    overflow: 'hidden',
  },
  paymentModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    minHeight: 76,
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: COLORS.greenDark,
  },
  modalBrandRow: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 },
  frankoLogo: { width: 34, height: 34 },
  modalBrandTitle: { color: COLORS.white, fontSize: 13, fontWeight: '800' },
  modalReference: { color: '#FFFFFFB0', fontSize: 10, marginTop: 3 },
  modalAmountWrap: { alignItems: 'flex-end' },
  modalAmountLabel: { color: '#FFFFFFB0', fontSize: 10, fontWeight: '700' },
  modalAmount: { color: COLORS.white, fontSize: 18, fontWeight: '900', marginTop: 2 },
  modalScroll: { flexGrow: 0, flexShrink: 1 },
  modalContent: { padding: 16, gap: 13 },
  modalSection: {
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    borderRadius: 12,
    padding: 12,
    gap: 9,
  },
  modalStepHeading: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  modalSectionTitle: { color: COLORS.ink, fontSize: 13, fontWeight: '800' },
  inlineError: { color: COLORS.red, fontSize: 11, fontWeight: '600', lineHeight: 15 },
  networkRow: { flexDirection: 'row', gap: 8 },
  networkTile: {
    flex: 1,
    minHeight: 84,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: COLORS.white,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    borderRadius: 12,
    paddingHorizontal: 4,
    paddingVertical: 8,
  },
  networkLogo: { width: 34, height: 31 },
  networkName: { color: COLORS.ink, fontSize: 11, fontWeight: '800', textAlign: 'center' },
  networkCheck: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  accountStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
  },
  accountChecking: { backgroundColor: COLORS.amberLight, borderWidth: 1, borderColor: '#FDE68A' },
  accountValid: { backgroundColor: '#F0FDF4', borderWidth: 1, borderColor: '#86EFAC' },
  accountInvalid: { backgroundColor: COLORS.redLight, borderWidth: 1, borderColor: '#FECACA' },
  accountStatusText: { color: COLORS.ink, flex: 1, fontSize: 12, fontWeight: '700', lineHeight: 16 },
  accountInvalidText: { color: '#991B1B' },
  retryLink: { color: COLORS.red, fontSize: 12, fontWeight: '800', paddingLeft: 2 },
  inlineNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: 10,
    backgroundColor: COLORS.amberLight,
  },
  inlineNoticeText: { color: '#92400E', flex: 1, fontSize: 11, lineHeight: 16, fontWeight: '600' },
  securityNote: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 4,
  },
  securityNoteText: { color: COLORS.muted, fontSize: 10, fontWeight: '600' },
  modalBackLink: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 7,
  },
  modalBackText: { color: COLORS.muted, fontSize: 12, fontWeight: '700' },

  /* OTP */
  otpIntro: { alignItems: 'center', gap: 8, paddingHorizontal: 2 },
  otpIntroText: { color: '#374151', fontSize: 13, textAlign: 'center', lineHeight: 18 },
  otpTargetPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 7,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  otpTargetText: { color: COLORS.greenDark, fontSize: 13, fontWeight: '800' },
  otpNetworkPill: {
    color: COLORS.green,
    backgroundColor: '#DCFCE7',
    borderRadius: 20,
    overflow: 'hidden',
    fontSize: 10,
    fontWeight: '800',
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  accountNameCaption: { color: COLORS.green, fontSize: 11, fontWeight: '700' },
  successBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#BBF7D0',
    backgroundColor: '#F0FDF4',
  },
  successBannerText: { color: COLORS.green, fontSize: 12, fontWeight: '700', flex: 1 },
  otpInput: {
    minHeight: 60,
    borderWidth: 1.5,
    borderColor: COLORS.greenBorder,
    borderRadius: 12,
    backgroundColor: COLORS.white,
    color: COLORS.ink,
    paddingHorizontal: 14,
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: 8,
  },
  otpHelpText: { color: COLORS.muted, fontSize: 11, textAlign: 'center', lineHeight: 15, marginTop: -4 },
  otpActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginTop: -2,
  },
  otpLink: { color: COLORS.green, fontSize: 12, fontWeight: '800', paddingVertical: 5 },
  otpBackLink: { color: COLORS.muted, textAlign: 'right' },
  linkDisabled: { color: '#9CA3AF' },

  /* Status (pending / posting / support) */
  statusScroll: { flexGrow: 0, flexShrink: 1 },
  statusScrollContent: { padding: 20, flexGrow: 1 },
  statusContent: { alignItems: 'center', gap: 13, paddingBottom: 4 },
  statusIcon: {
    width: 70,
    height: 70,
    borderRadius: 35,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusSuccessIcon: { backgroundColor: COLORS.greenLight },
  statusWarningIcon: { backgroundColor: COLORS.amberLight },
  statusTitle: { color: COLORS.ink, fontSize: 19, fontWeight: '900', textAlign: 'center' },
  statusDescription: { color: '#475569', fontSize: 13, lineHeight: 18, textAlign: 'center' },
  statusSpinner: { marginTop: 5 },
  pendingIconWrap: {
    width: 72,
    height: 72,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 2,
  },
  pendingIconOuter: {
    position: 'absolute',
    width: 70,
    height: 70,
    borderRadius: 35,
    borderWidth: 2,
    borderColor: '#BBF7D0',
  },
  pendingPhoneIcon: {
    position: 'absolute',
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#DCFCE7',
  },
  inlineStrong: { color: COLORS.ink, fontWeight: '800' },
  referenceCard: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'stretch',
    backgroundColor: COLORS.bg,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  referenceItem: { flex: 1, alignItems: 'center', gap: 2 },
  referenceDivider: { width: 1, alignSelf: 'stretch', backgroundColor: COLORS.border },
  referenceLabel: { color: COLORS.muted, fontSize: 10, fontWeight: '700' },
  referenceValue: { color: COLORS.ink, fontSize: 12, fontWeight: '800' },
  promptInstructions: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    alignSelf: 'stretch',
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 10,
    padding: 12,
  },
  promptInstructionsText: { color: '#166534', flex: 1, fontSize: 12, fontWeight: '600', lineHeight: 17 },
  waitingNote: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 9 },
  waitingNoteText: { color: COLORS.muted, fontSize: 11, fontWeight: '600', flex: 1 },
  supportWarning: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    alignSelf: 'stretch',
    backgroundColor: COLORS.amberLight,
    borderRadius: 10,
    padding: 11,
  },
  supportWarningText: { color: '#92400E', flex: 1, fontSize: 11, fontWeight: '600', lineHeight: 16 },
});

export default CheckoutScreen;

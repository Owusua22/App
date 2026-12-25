import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const home = read('screens/shop/HomeScreen.js');
const carousel = read('components/CarouselComponent.js');
const card = read('components/CatalogProductCard.js');
const checkout = read('screens/orders/CheckoutScreen.js');
const checkoutFlow = read('utils/checkoutFlow.js');
const paymentDispatch = read('utils/paymentDispatch.js');
const paymentHelp = read('screens/orders/PaymentHelpScreen.js');
const payment = read('redux/slice/paymentSlice.js');
const account = read('screens/account/AccountScreen.js');
const auth = read('screens/account/SignupScreen.js');
const customerSlice = read('redux/slice/customerSlice.js');
const regions = read('utils/ghanaRegions.js');
const geo = read('utils/geoLocation.js');

assert.match(home, /const SECTIONS\s*=\s*\[\s*\{ key: 'carousel'/);
assert.match(carousel, /<CampaignFallback onShop=\{shop\}/);
assert.match(card, /borderWidth: 1/);
assert.match(card, /backgroundColor: franko.primary/);
assert.match(checkout, /renderForm\(\)/);
assert.match(checkout, /renderPaymentModal\(\).*renderOtpModal\(\).*renderApprovalModal\(\)/s);
assert.match(checkout, /dispatchPaidOrder|validateCart/);
assert.match(checkout, /itemRow:\s*\{[^}]*borderBottomWidth:\s*1/s);
assert.match(checkout, /sendMoMoOtp[\s\S]*verifyMoMoOtp/);
// Polling timing: 20s initial delay, 5s interval, 60s window, then the
// PaymentHelpScreen continues with a 120s automatic re-check.
assert.match(checkout, /POLL_INTERVAL_MS = 5000/);
assert.match(checkout, /POLL_WINDOW_MS = 60000/);
assert.match(checkout, /navigation\.replace\('PaymentHelpScreen'/);
assert.doesNotMatch(checkout, /accessibilityRole=["']status["']/);
assert.match(checkout, /accessibilityLiveRegion=["']polite["']/);
assert.match(paymentHelp, /AUTO_CHECK_DELAY_MS = 120_000/);
assert.match(paymentHelp, /paymentOutcome\(response\)/);
assert.match(
  paymentHelp,
  /if \(isPaymentSuccess\(response\)\)[\s\S]*handlePaymentSuccessFlow\(\)[\s\S]*navigateToCancel\(\s*"Payment was not confirmed after the automatic status check\."/
);
assert.match(checkoutFlow, /normalizedText === "successfully processed transaction"/);
assert.match(checkoutFlow, /code === "01"/);
// Cart is validated before any payment prompt and re-validated inside the
// dispatch pipeline for paid orders.
assert.match(checkout, /await validateCartBeforeCheckout\(resolvedCartId\)/);
assert.match(checkout, /dispatchPaidOrder\(\{/);
assert.match(checkout, /serviceCharge,\s*recipientName/);
assert.match(checkout, /getOtpErrorMessage/);
assert.match(checkout, /attemptsRemaining/);
assert.match(checkout, /slice\(0, 5\)/);
assert.match(checkoutFlow, /normalizedText = text\.replace/);

/* ── Payment → dispatch reliability (utils/paymentDispatch.js) ───────────── */
assert.match(paymentDispatch, /verifyPaymentWithGateway/);
assert.match(paymentDispatch, /checkTransactionStatus/); // trusted gateway verification
assert.match(paymentDispatch, /PENDING_PAID_ORDER_KEY = "pendingPaidOrder"/);
assert.match(paymentDispatch, /DISPATCHED_ORDERS_KEY = "dispatchedPaidOrders"/);
assert.match(paymentDispatch, /recordPaymentIntent/);
assert.match(paymentDispatch, /isOrderAlreadyDispatched/); // duplicate-callback guard
assert.match(paymentDispatch, /markOrderDispatched/);
assert.match(paymentDispatch, /logDispatchFailure/); // failed-dispatch logging
assert.match(paymentDispatch, /recoverPendingPaidOrder/); // startup recovery
assert.match(paymentDispatch, /MAX_STEP_ATTEMPTS = 3/); // safe retry handling
assert.match(paymentDispatch, /outcome: "pending"/); // pending payments never dispatch
// PaymentHelp reuses the same pipeline with gateway verification enabled.
assert.match(paymentHelp, /dispatchPaidOrder\(\{/);
assert.match(paymentHelp, /verifyPayment: true/);
// The checkout records the paid-order intent before prompting for payment.
assert.match(checkout, /recordPaymentIntent\(\{/);
assert.match(checkout, /verifyPayment: Boolean\(paid\) && !current\.gatewayVerified/);
// App.js recovers interrupted paid orders once the session is available.
assert.match(read('App.js'), /recoverPendingPaidOrder\(\{/);

/* ── Region-based delivery fees and payment options ─────────────────────── */
assert.match(regions, /FREE_DELIVERY_REGIONS = \["Greater Accra", "Ashanti"\]/);
assert.match(regions, /COD_DISABLED_REGIONS = \["Ashanti"\]/);
assert.match(regions, /canonicalRegion/);
assert.match(regions, /principalSubdivision/); // region comes from the admin field, never city/locality
assert.match(checkout, /applyRegionRulesToFee/);
assert.match(checkout, /cashAvailableForDelivery/);
assert.match(checkout, /handleUseCurrentLocation/);
assert.match(checkout, /handleManualRegionChange/); // region detection works for manual addresses too
assert.match(checkout, /GHANA_REGIONS\.map/); // manual region picker
assert.match(checkout, /'Use My Current Location'/);
assert.match(geo, /api\.bigdatacloud\.net\/data\/reverse-geocode-client/);
assert.match(geo, /localityLanguage: "en"/);
assert.match(geo, /GEO_ERROR_REASONS/);
assert.match(geo, /OUTSIDE_GHANA/);
assert.match(geo, /requestForegroundPermissionsAsync/);
assert.match(geo, /sessionCache/); // per-session cache, no repeated API calls
assert.doesNotMatch(geo, /02yo3gbfxe/); // client-side endpoint is never proxied through the backend

/* ── Payment gateway response codes & OTP endpoints ─────────────────────── */
assert.match(payment, /\/Payment\/Send-MoMo-OTP/);
assert.match(payment, /\/Payment\/Verify-MoMo-OTP/);
assert.match(payment, /retryAfterSeconds: Number\(body\?\.retryAfterSeconds\)/);
for (const thunkName of ['validateAccount', 'debitCustomer', 'checkTransactionStatus']) {
  const start = payment.indexOf(`export const ${thunkName} = createAsyncThunk(`);
  const end = payment.indexOf('\n);', start);
  assert.ok(start >= 0 && end > start, `Missing ${thunkName} thunk`);
  assert.match(
    payment.slice(start, end),
    /target:\s*LAMBDA_TARGET/,
    `${thunkName} must target the payment upstream through FrankoAPI`
  );
}
for (const thunkName of ['sendMoMoOtp', 'verifyMoMoOtp']) {
  const start = payment.indexOf(`export const ${thunkName} = createAsyncThunk(`);
  const end = payment.indexOf('\n);', start);
  assert.ok(start >= 0 && end > start, `Missing ${thunkName} thunk`);
  assert.doesNotMatch(
    payment.slice(start, end),
    /target:\s*LAMBDA_TARGET/,
    `${thunkName} is Lambda-owned and must not use the payment upstream`
  );
}

/* ── Mandatory OTP-based registration ────────────────────────────────────── */
assert.match(customerSlice, /sendRegistrationOtp/);
assert.match(customerSlice, /verifyRegistrationOtp/);
assert.match(customerSlice, /resetRegistrationOtp/);
assert.match(auth, /sendRegistrationOtp/);
assert.match(auth, /verifyRegistrationOtp/);
// Account creation happens only after verification, for regular AND guest sign-up.
assert.match(auth, /createAccountAfterVerification/);
assert.match(auth, /phoneVerified: true/);
assert.match(auth, /handleGuest = async \(\) => \{[\s\S]*startRegistrationOtp\("guest"\)/s);
assert.match(auth, /Resend in \$\{resendSeconds\}s/); // resend cooldown
assert.match(auth, /This code has expired/); // expiry messaging
assert.match(auth, /attemptsRemaining/); // verification attempt feedback
assert.match(auth, /isValidGhanaNumber/); // phone validation before OTP
const axiosInstance = read('redux/slice/axiosInstance.js');
assert.match(axiosInstance, /client:\s*"app"/);
assert.match(axiosInstance, /target:\s*config\?\.params\?\.target/);
assert.match(account, /handleDeleteAccount|handleLogout|AddressManagement/);
assert.match(auth, /initialAuthMode === ["']signup["']/);

const catalog = ['BrandScreen.js', 'ProductsScreen.js', 'ShowroomScreen.js', 'RecentlyViewedScreen.js'];
for (const name of readdirSync(new URL('../screens/shop/categories/', import.meta.url))) {
  if (name.endsWith('.js')) catalog.push(`categories/${name}`);
}
for (const screen of catalog) {
  const source = read(`screens/shop/${screen}`);
  assert.match(source, /<CatalogProductCard/, `${screen} must use the shared card`);
}
console.log(`Verified home, checkout, account, unified cards and ${catalog.length} catalog screens.`);

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const home = read('screens/shop/HomeScreen.js');
const carousel = read('components/CarouselComponent.js');
const card = read('components/CatalogProductCard.js');
const checkout = read('screens/orders/CheckoutScreen.js');
const checkoutFlow = read('utils/checkoutFlow.js');
const paymentHelp = read('screens/orders/PaymentHelpScreen.js');
const payment = read('redux/slice/paymentSlice.js');
const account = read('screens/account/AccountScreen.js');
const auth = read('screens/account/SignupScreen.js');

assert.match(home, /const SECTIONS\s*=\s*\[\s*\{ key: 'carousel'/);
assert.match(carousel, /<CampaignFallback onShop=\{shop\}/);
assert.match(card, /borderWidth: 1/);
assert.match(card, /backgroundColor: franko.primary/);
assert.match(checkout, /renderForm\(\)/);
assert.match(checkout, /checkoutStepIndex/);
assert.match(checkout, /progressBlock/);
assert.match(checkout, /renderPaymentModal\(\).*renderOtpModal\(\).*renderApprovalModal\(\)/s);
assert.match(checkout, /checkOutOrder|validateCart/);
assert.match(checkout, /itemRow:\s*\{[^}]*borderBottomWidth:\s*1/s);
assert.match(checkout, /sendMoMoOtp[\s\S]*verifyMoMoOtp/);
assert.match(checkout, /POLL_INTERVAL_MS = 4000/);
assert.match(checkout, /POLL_WINDOW_MS = 120000/);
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
assert.match(checkout, /if \(paid\) await validateCartBeforeCheckout/);
assert.match(checkout, /checkOutOrder\(current\.checkout\)/);
assert.match(checkout, /serviceCharge,\s*recipientName/);
assert.match(checkout, /getOtpErrorMessage/);
assert.match(checkout, /attemptsRemaining/);
assert.match(checkout, /slice\(0, 5\)/);
assert.match(checkoutFlow, /normalizedText = text\.replace/);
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
const axiosInstance = read('redux/slice/axiosInstance.js');
assert.match(axiosInstance, /client:\s*"app"/);
assert.match(axiosInstance, /target:\s*config\?\.params\?\.target/);
assert.match(account, /handleDeleteAccount|handleLogout|AddressManagement/);
assert.match(auth, /initialAuthMode === 'signup'/);

const catalog = ['BrandScreen.js', 'ProductsScreen.js', 'ShowroomScreen.js', 'RecentlyViewedScreen.js'];
for (const name of readdirSync(new URL('../screens/shop/categories/', import.meta.url))) {
  if (name.endsWith('.js')) catalog.push(`categories/${name}`);
}
for (const screen of catalog) {
  const source = read(`screens/shop/${screen}`);
  assert.match(source, /<CatalogProductCard/, `${screen} must use the shared card`);
}
console.log(`Verified home, checkout, account, unified cards and ${catalog.length} catalog screens.`);

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const cartSlice = read('redux/slice/cartSlice.js');
const productDetails = read('screens/shop/ProductDetailsScreen.js');
const cartScreen = read('screens/orders/CartScreen.js');
const catalogCard = read('components/CatalogProductCard.js');
const productSlice = read('redux/slice/productSlice.js');

// Exercise the pure cart normalizers from the production source without
// loading React Native/AsyncStorage modules into Node.
const helperStart = cartSlice.indexOf('const toId =');
const helperEnd = cartSlice.indexOf('const normalizeCartIdValue =');
assert.ok(helperStart >= 0 && helperEnd > helperStart, 'Cart normalization helpers must exist');
const helpers = cartSlice
  .slice(helperStart, helperEnd)
  .replace('export const normalizeCartItems =', 'const normalizeCartItems =');
const context = {};
vm.runInNewContext(
  `${helpers}\nglobalThis.cartTestApi = { normalizeCartItems, mergeCartSources };`,
  context,
  { timeout: 1000 }
);
const { normalizeCartItems, mergeCartSources } = context.cartTestApi;

const duplicateRows = normalizeCartItems(
  [
    { CartID: 'cart-1', ProductID: 42, ProductName: 'Phone', Price: '1200', Quantity: 1 },
    { cartId: 'cart-1', productId: '42', productName: 'Phone', price: 1200, quantity: 2 },
  ],
  'cart-1'
);
assert.equal(duplicateRows.length, 1, 'Duplicate product rows collapse to one CartScreen line');
assert.equal(duplicateRows[0].productId, '42');
assert.equal(duplicateRows[0].quantity, 3, 'Legacy duplicate lines retain their combined quantity');
assert.equal(duplicateRows[0].cartId, 'cart-1');

const wrappedRows = normalizeCartItems(
  { data: { CartItems: [{ Product_ID: 'p-7', ProductName: 'Speaker', Quantity: '1', Price: 75 }] } },
  'cart-2'
);
assert.equal(wrappedRows.length, 1, 'Common API wrapper shapes are normalized');
assert.equal(wrappedRows[0].productId, 'p-7');
assert.equal(wrappedRows[0].cartId, 'cart-2');

const localLine = [{ productId: 'p-8', cartId: 'cart-3', quantity: 2, price: 8 }];
const pendingLine = [{ productId: 'p-8', cartId: 'cart-3', quantity: 2, price: 8, _pendingSync: true }];
const mergedSources = mergeCartSources(localLine, pendingLine, 'cart-3', true);
assert.equal(mergedSources.length, 1, 'Separate local and pending sources do not duplicate a product');
assert.equal(mergedSources[0].quantity, 2, 'Merging the same line from multiple caches does not increment quantity');

const addStart = cartSlice.indexOf('export const addToCart =');
const addEnd = cartSlice.indexOf('\nexport const getCartById', addStart);
const addThunk = cartSlice.slice(addStart, addEnd);
assert.match(addThunk, /findCartItem\(cartItems, productId\)/, 'Add checks the normalized cart before POST');
assert.match(addThunk, /quantity:\s*1/, 'Every add starts as a single unit');
assert.match(addThunk, /endpoint:\s*CART_ADD/, 'Add uses the existing SalesMate cart API');
assert.match(addThunk, /requestCartFromServer\(cartId\)/, 'Add confirms existing lines against the server');
assert.match(addThunk, /alreadyInCart:\s*true/, 'Existing lines are returned without a second add');

assert.match(productSlice, /Product-Get-by-Product_ID/);
assert.match(productDetails, /const product = productFromApi;/, 'Product Details must render the database record only');
assert.doesNotMatch(productDetails, /updateCartItem|setMobileQty/, 'Product Details must not edit cart quantities');
assert.match(cartScreen, /updateCartItem/);
assert.match(cartScreen, /deleteCartItem/);
assert.match(cartScreen, /getCartById\(storedCartId\)/, 'CartScreen refreshes the server-backed cart');
assert.match(catalogCard, /if \(inCart\)\s*\{\s*navigation\.navigate\('cart'\)/, 'Shared catalog cards route existing products to CartScreen');

console.log('Verified unique cart lines, cache merging, database-backed details, and CartScreen-only edits.');

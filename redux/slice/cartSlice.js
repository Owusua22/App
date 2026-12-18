import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";
import AsyncStorage from "@react-native-async-storage/async-storage";
import UUID from "react-native-uuid";
import api from "./axiosInstance";

// SalesMate cart endpoints (all routed through FrankoAPI).
const CART_ADD = "/Cart/Add-To-Cart";
const CART_GET_BY_ID = "/Cart/Cart-GetbyID";
const CART_UPDATE = "/Cart/Cart-Update";
const CART_DELETE = "/Cart/Cart-Delete";
const PENDING_CART_KEY = "cartPendingItems";
const PENDING_DELETE_KEY = "cartPendingDeletes";
const CART_SYNC_DELAYS_MS = [0, 300, 700, 1200];

// Serialize mutations per cart. This prevents two cards/screens from racing
// while they check for an existing line or update the local sync cache.
const cartMutationQueues = new Map();
let cartIdCreationPromise = null;

const sleep = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

const toId = (value) => (value == null ? "" : String(value).trim());

const getProductId = (item) =>
  toId(
    item?.productId ??
      item?.productID ??
      item?.productid ??
      item?.ProductID ??
      item?.ProductId ??
      item?.Productid ??
      item?.Product_ID ??
      item?.product_id ??
      item?.id
  );

const getCartId = (item, fallback = "") =>
  toId(item?.cartId ?? item?.CartId ?? item?.CartID ?? item?.cart_id ?? fallback);

const parseStoredJSON = async (key, fallback) => {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw || raw === "[object Object]") return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
};

const readLocalCart = async (cartId = "") => {
  const raw = await parseStoredJSON("cart", []);
  const items = normalizeCartItems(raw, cartId);
  return cartId ? items.filter((item) => !item.cartId || item.cartId === cartId) : items;
};

const readPendingCartItems = async (cartId = "") => {
  const raw = await parseStoredJSON(PENDING_CART_KEY, []);
  const items = normalizeCartItems(raw, cartId);
  return cartId ? items.filter((item) => !item.cartId || item.cartId === cartId) : items;
};

const readPendingDeletes = async (cartId = "") => {
  const raw = await parseStoredJSON(PENDING_DELETE_KEY, []);
  const entries = Array.isArray(raw) ? raw : [];
  return entries
    .map((entry) => ({
      cartId: getCartId(entry, cartId),
      productId: getProductId(entry),
    }))
    .filter((entry) => entry.productId && (!cartId || !entry.cartId || entry.cartId === cartId));
};

const normalizeCartItem = (item, fallbackCartId = "") => {
  if (!item || typeof item !== "object") return null;
  const productId = getProductId(item);
  if (!productId) return null;

  const parsedQuantity = Number(item.quantity ?? item.Quantity ?? item.qty ?? 1);
  const parsedPrice = Number(
    item.price ?? item.Price ?? item.unitPrice ?? item.UnitPrice ?? item.amount ?? 0
  );
  const normalized = {
    ...item,
    cartId: getCartId(item, fallbackCartId),
    productId,
    price: Number.isFinite(parsedPrice) ? parsedPrice : 0,
    quantity: Number.isFinite(parsedQuantity) && parsedQuantity > 0
      ? Math.floor(parsedQuantity)
      : 1,
    productName:
      item.productName ?? item.ProductName ?? item.name ?? item.Name ?? "Product",
    imagePath:
      item.imagePath ??
      item.productImage ??
      item.ProductImage ??
      item.imageUrl ??
      item.ImageUrl ??
      "",
  };

  if (item._pendingSync) normalized._pendingSync = true;
  if (item._pendingSyncAction) normalized._pendingSyncAction = item._pendingSyncAction;
  return normalized;
};

/** Normalize backend arrays/wrappers and collapse legacy duplicate product rows. */
export const normalizeCartItems = (value, fallbackCartId = "") => {
  let current = value;
  for (let depth = 0; depth < 5 && current && !Array.isArray(current); depth += 1) {
    if (typeof current !== "object") break;
    if (getProductId(current)) {
      current = [current];
      break;
    }
    current =
      current.cartItems ??
      current.CartItems ??
      current.cart ??
      current.Cart ??
      current.items ??
      current.Items ??
      current.data ??
      current.Data ??
      current.result ??
      current.Result ??
      current.payload ??
      current.response ??
      current.Response;
  }
  if (!Array.isArray(current)) return [];

  const unique = new Map();
  current.forEach((rawItem) => {
    const item = normalizeCartItem(rawItem, fallbackCartId);
    if (!item) return;
    const existing = unique.get(item.productId);
    if (!existing) {
      unique.set(item.productId, item);
      return;
    }
    // Older clients could create repeated lines for a single product. Fold
    // those rows into one CartScreen line instead of showing duplicate cards.
    unique.set(item.productId, {
      ...existing,
      ...item,
      quantity: existing.quantity + item.quantity,
      cartId: item.cartId || existing.cartId,
      productName: item.productName || existing.productName,
      imagePath: item.imagePath || existing.imagePath,
    });
  });
  return [...unique.values()];
};

// Merge separate sources without adding quantities. The primary source wins
// when it already has a product; a pending snapshot can optionally replace its
// local counterpart to preserve a newer CartScreen quantity.
const mergeCartSources = (primary, secondary, cartId = "", preferSecondary = false) => {
  const result = normalizeCartItems(primary, cartId);
  const indices = new Map(result.map((item, index) => [item.productId, index]));
  normalizeCartItems(secondary, cartId).forEach((item) => {
    const index = indices.get(item.productId);
    if (index === undefined) {
      indices.set(item.productId, result.length);
      result.push(item);
    } else if (preferSecondary) {
      result[index] = item;
    }
  });
  return result;
};

const normalizeCartIdValue = (value) => {
  if (value && typeof value === "object") {
    return toId(value.cartId ?? value.CartId ?? value.CartID);
  }
  return toId(value);
};

const getOrCreateCartId = async (preferredCartId = "") => {
  let storedCartId = "";
  try {
    storedCartId = toId(await AsyncStorage.getItem("cartId"));
  } catch {
    // Continue with Redux/argument fallback and create only if necessary.
  }

  const existing = storedCartId || toId(preferredCartId);
  if (existing) {
    if (!storedCartId) {
      try {
        await AsyncStorage.setItem("cartId", existing);
      } catch {
        // Redux still keeps the cart id for this session.
      }
    }
    return { cartId: existing, created: false };
  }

  if (!cartIdCreationPromise) {
    cartIdCreationPromise = (async () => {
      const secondCheck = toId(await AsyncStorage.getItem("cartId").catch(() => ""));
      const cartId = secondCheck || String(UUID.v4());
      await AsyncStorage.setItem("cartId", cartId);
      return { cartId, created: !secondCheck };
    })().finally(() => {
      cartIdCreationPromise = null;
    });
  }
  return cartIdCreationPromise;
};

const withCartMutationLock = async (cartId, operation) => {
  const previous = cartMutationQueues.get(cartId) || Promise.resolve();
  const current = previous.catch(() => {}).then(operation);
  cartMutationQueues.set(cartId, current);
  try {
    return await current;
  } finally {
    if (cartMutationQueues.get(cartId) === current) {
      cartMutationQueues.delete(cartId);
    }
  }
};

const getProductMetadata = (state, productId, supplied = {}) => {
  const productState = state?.products || {};
  const candidates = [
    ...(Array.isArray(productState.products) ? productState.products : []),
    ...(Array.isArray(productState.filteredProducts) ? productState.filteredProducts : []),
    ...(Array.isArray(productState.paginatedProducts) ? productState.paginatedProducts : []),
    ...(Array.isArray(productState.currentProduct) ? productState.currentProduct : [productState.currentProduct]),
    ...Object.values(productState.productsByBrand || {}).flatMap((items) => Array.isArray(items) ? items : []),
    ...Object.values(productState.productsByCategory || {}).flatMap((items) => Array.isArray(items) ? items : []),
    ...Object.values(productState.productsByShowroom || {}).flatMap((items) => Array.isArray(items) ? items : []),
  ];
  const catalogProduct = candidates.find((item) => getProductId(item) === productId) || {};
  const product = { ...catalogProduct, ...supplied };
  return {
    productName:
      product.productName ?? product.ProductName ?? product.name ?? "Product",
    imagePath:
      product.imagePath ??
      product.productImage ??
      product.ProductImage ??
      product.imageUrl ??
      product.ImageUrl ??
      "",
  };
};

const requestCartFromServer = async (cartId) => {
  const { data } = await api.get("/", {
    params: { endpoint: `${CART_GET_BY_ID}/${encodeURIComponent(cartId)}` },
  });
  return normalizeCartItems(data, cartId);
};

const persistCartSnapshot = async (cartId, serverItems) => {
  const [localItems, pendingItems, pendingDeletes] = await Promise.all([
    readLocalCart(cartId),
    readPendingCartItems(cartId),
    readPendingDeletes(cartId),
  ]);
  const server = normalizeCartItems(serverItems, cartId);
  const serverById = new Map(server.map((item) => [item.productId, item]));
  const deletingIds = new Set(pendingDeletes.map((entry) => entry.productId));
  const keepPendingDeletes = pendingDeletes.filter((entry) => serverById.has(entry.productId));

  const fallbackById = new Map();
  normalizeCartItems(localItems, cartId).forEach((item) => fallbackById.set(item.productId, item));
  normalizeCartItems(pendingItems, cartId).forEach((item) => fallbackById.set(item.productId, item));

  const merged = server
    .filter((item) => !deletingIds.has(item.productId))
    .map((item) => {
      const fallbackItem = fallbackById.get(item.productId);
      return {
        ...fallbackItem,
        ...item,
        price: item.price > 0 || !fallbackItem ? item.price : fallbackItem.price,
        productName:
          item.productName && item.productName !== "Product"
            ? item.productName
            : fallbackItem?.productName || item.productName,
        imagePath: item.imagePath || fallbackItem?.imagePath || "",
        _pendingSync: false,
      };
    });
  const mergedById = new Map(merged.map((item) => [item.productId, item]));
  const keepPendingItems = [];

  for (const [productId, fallbackItem] of fallbackById.entries()) {
    if (deletingIds.has(productId)) continue;
    const serverItem = serverById.get(productId);
    if (serverItem) {
      const isQuantityUpdatePending =
        fallbackItem._pendingSyncAction === "update" &&
        Number(fallbackItem.quantity) !== Number(serverItem.quantity);
      if (isQuantityUpdatePending) {
        const pending = {
          ...fallbackItem,
          cartId,
          _pendingSync: true,
          _pendingSyncAction: "update",
        };
        mergedById.set(productId, pending);
        keepPendingItems.push(pending);
      }
      // Otherwise the server confirms the line. Its quantity and price win.
      continue;
    }

    const pending = {
      ...fallbackItem,
      cartId,
      _pendingSync: true,
      _pendingSyncAction: fallbackItem._pendingSyncAction || "add",
    };
    mergedById.set(productId, pending);
    keepPendingItems.push(pending);
  }

  const result = [...mergedById.values()];
  const allPending = await parseStoredJSON(PENDING_CART_KEY, []);
  const otherPending = (Array.isArray(allPending) ? allPending : [])
    .map((item) => normalizeCartItem(item))
    .filter((item) => item && item.cartId && item.cartId !== cartId);
  const allDeletes = await parseStoredJSON(PENDING_DELETE_KEY, []);
  const otherDeletes = (Array.isArray(allDeletes) ? allDeletes : [])
    .filter((entry) => getCartId(entry) && getCartId(entry) !== cartId);

  try {
    await Promise.all([
      AsyncStorage.setItem("cart", JSON.stringify(result)),
      AsyncStorage.setItem(PENDING_CART_KEY, JSON.stringify([...otherPending, ...keepPendingItems])),
      AsyncStorage.setItem(PENDING_DELETE_KEY, JSON.stringify([...otherDeletes, ...keepPendingDeletes])),
      AsyncStorage.setItem("cartId", cartId),
    ]);
  } catch {
    // The Redux snapshot remains usable if local persistence is unavailable.
  }
  return result;
};

const persistLocalMutation = async (cartId, items, pendingItems, pendingDeletes) => {
  const allPending = await parseStoredJSON(PENDING_CART_KEY, []);
  const otherPending = (Array.isArray(allPending) ? allPending : [])
    .map((item) => normalizeCartItem(item))
    .filter((item) => item && item.cartId && item.cartId !== cartId);
  const allDeletes = await parseStoredJSON(PENDING_DELETE_KEY, []);
  const otherDeletes = (Array.isArray(allDeletes) ? allDeletes : [])
    .filter((entry) => getCartId(entry) && getCartId(entry) !== cartId);
  try {
    await Promise.all([
      AsyncStorage.setItem("cart", JSON.stringify(normalizeCartItems(items, cartId))),
      AsyncStorage.setItem(PENDING_CART_KEY, JSON.stringify([...otherPending, ...pendingItems])),
      AsyncStorage.setItem(PENDING_DELETE_KEY, JSON.stringify([...otherDeletes, ...pendingDeletes])),
      AsyncStorage.setItem("cartId", cartId),
    ]);
  } catch {
    // Network mutations are already accepted; storage is best-effort.
  }
};

const getBackendMessage = (error) => {
  const data = error?.response?.data;
  const body = data?.response && typeof data.response === "object"
    ? { ...data, ...data.response }
    : data?.data && typeof data.data === "object"
      ? { ...data, ...data.data }
      : data;
  return (
    body?.message ??
    body?.responseMessage ??
    (typeof data === "string" ? data : null) ??
    error?.message ??
    "Cart request failed. Please try again."
  );
};

const getCartResponseBody = (value) => {
  let current = value;
  const flattened = {};
  if (typeof current === "string") {
    try {
      current = JSON.parse(current);
    } catch {
      return { message: current };
    }
  }
  for (let depth = 0; depth < 4 && current && typeof current === "object"; depth += 1) {
    if (Array.isArray(current)) {
      current = current[0];
      continue;
    }
    Object.assign(flattened, current);
    const nested = current.response ?? current.Response ?? current.data ?? current.Data ?? current.result;
    if (!nested || typeof nested !== "object") break;
    current = nested;
  }
  return flattened;
};

const assertCartAccepted = (responseData, fallbackMessage) => {
  const response = getCartResponseBody(responseData);
  const code = toId(response.responseCode ?? response.ResponseCode ?? response.code);
  const message = response.responseMessage ?? response.ResponseMessage ?? response.message ?? fallbackMessage;
  if (
    response.success === false ||
    response.accepted === false ||
    code === "0" ||
    response.error
  ) {
    throw new Error(String(message || fallbackMessage));
  }
};

const findCartItem = (items, productId) =>
  normalizeCartItems(items).find((item) => item.productId === productId) || null;

const addProductInFlightSync = async (cartId, productId) => {
  let latestCart = await readLocalCart(cartId);
  for (const delay of CART_SYNC_DELAYS_MS) {
    if (delay) await sleep(delay);
    try {
      const serverItems = await requestCartFromServer(cartId);
      latestCart = await persistCartSnapshot(cartId, serverItems);
      const serverConfirmed = serverItems.some((item) => item.productId === productId);
      if (serverConfirmed) return latestCart;
    } catch {
      // The successful add remains visible locally as pending while the server catches up.
    }
  }
  return latestCart;
};

// A product is added as a single line once. Quantity changes are performed by
// updateCartItem from CartScreen, never by another Add-to-Cart button.
export const addToCart = createAsyncThunk(
  "cart/addToCart",
  async (args = {}, { getState, rejectWithValue }) => {
    const productId = getProductId(args) || getProductId(args.product || args.item);
    if (!productId) {
      return rejectWithValue({ message: "A valid product is required to add it to your cart." });
    }

    try {
      const preferredCartId =
        normalizeCartIdValue(args.cartId) ||
        normalizeCartIdValue(getState()?.cart?.cartId);
      const { cartId, created } = await getOrCreateCartId(preferredCartId);
      const requestedPrice = Number(args.price ?? args.Price ?? args.product?.price ?? 0);
      const price = Number.isFinite(requestedPrice) ? requestedPrice : 0;

      return await withCartMutationLock(cartId, async () => {
        const [localItems, pendingItems, pendingDeletes] = await Promise.all([
          readLocalCart(cartId),
          readPendingCartItems(cartId),
          readPendingDeletes(cartId),
        ]);
        if (pendingDeletes.some((entry) => entry.productId === productId)) {
          throw new Error("This item is still being removed from your cart. Please refresh and try again.");
        }

        const cachedItems = mergeCartSources(localItems, pendingItems, cartId, true);
        let cartItems = mergeCartSources(
          getState()?.cart?.cartItems,
          cachedItems,
          cartId,
          true
        );

        if (!created) {
          try {
            const serverItems = await requestCartFromServer(cartId);
            cartItems = await persistCartSnapshot(cartId, serverItems);
          } catch (syncError) {
            const knownItem = findCartItem(cartItems, productId);
            if (knownItem) {
              return {
                cartId,
                cartItems,
                item: knownItem,
                alreadyInCart: true,
                pendingSync: Boolean(knownItem._pendingSync),
              };
            }
            throw new Error(
              `We couldn't confirm your cart with the server. Please try again. ${getBackendMessage(syncError)}`
            );
          }
        }

        const existing = findCartItem(cartItems, productId);
        if (existing) {
          return {
            cartId,
            cartItems,
            item: existing,
            alreadyInCart: true,
            pendingSync: Boolean(existing._pendingSync),
          };
        }

        const metadata = getProductMetadata(getState(), productId, args.product || args);
        const item = {
          cartId,
          productId,
          price,
          quantity: 1,
          ...metadata,
          _pendingSync: true,
          _pendingSyncAction: "add",
        };

        // Never POST a second line for an item already present in the server,
        // Redux cache, or local pending queue. Add-to-cart always starts at one;
        // changing a line's quantity is a CartScreen-only operation.
        const response = await api.post(
          "/",
          { cartId, productId, price, quantity: 1 },
          {
            params: { endpoint: CART_ADD },
            headers: { "Content-Type": "application/json" },
          }
        );
        assertCartAccepted(response?.data, "Could not add this item to your cart.");

        const pendingCart = mergeCartSources(pendingItems, [item], cartId, true);
        const optimisticCart = mergeCartSources(cartItems, [item], cartId, true);
        const pendingDeletesForCart = pendingDeletes.filter(
          (entry) => entry.productId !== productId
        );
        await persistLocalMutation(
          cartId,
          optimisticCart,
          pendingCart,
          pendingDeletesForCart
        );

        // Confirm the server has the new line before resolving. If the GET
        // endpoint briefly lags, keep the accepted add visible as a pending
        // local line and reconcile it on the next CartScreen refresh.
        const serverSnapshot = await addProductInFlightSync(cartId, productId);
        // Even if AsyncStorage is unavailable and the read-after-write endpoint
        // is temporarily failing, the accepted POST must still appear in Redux.
        const syncedCart = mergeCartSources(serverSnapshot, [item], cartId, false);
        const currentItem = findCartItem(syncedCart, productId) || item;
        return {
          cartId,
          cartItems: syncedCart,
          item: currentItem,
          alreadyInCart: false,
          pendingSync: Boolean(currentItem._pendingSync),
        };
      });
    } catch (error) {
      return rejectWithValue({
        message: getBackendMessage(error),
        status: error?.response?.status,
      });
    }
  }
);

export const getCartById = createAsyncThunk(
  "cart/getCartById",
  async (cartIdValue, { rejectWithValue }) => {
    const cartId = normalizeCartIdValue(cartIdValue);
    if (!cartId) return rejectWithValue({ message: "Your cart ID is missing. Refresh the cart and try again." });
    try {
      return await withCartMutationLock(cartId, async () => {
        const serverItems = await requestCartFromServer(cartId);
        return persistCartSnapshot(cartId, serverItems);
      });
    } catch (error) {
      return rejectWithValue({ message: getBackendMessage(error), status: error?.response?.status });
    }
  }
);

export const updateCartItem = createAsyncThunk(
  "cart/updateCartItem",
  async (
    { cartId: rawCartId, productId: rawProductId, quantity },
    { getState, rejectWithValue }
  ) => {
    const cartId = normalizeCartIdValue(rawCartId);
    const productId = toId(rawProductId);
    const nextQuantity = Math.floor(Number(quantity));
    if (!cartId || !productId || !Number.isFinite(nextQuantity) || nextQuantity < 1) {
      return rejectWithValue({ message: "Enter a valid quantity for this cart item." });
    }
    try {
      return await withCartMutationLock(cartId, async () => {
        const response = await api.post("/", null, {
          params: { endpoint: `${CART_UPDATE}/${encodeURIComponent(cartId)}/${encodeURIComponent(productId)}/${nextQuantity}` },
        });
        assertCartAccepted(response?.data, "Could not update this cart item.");

        const localItems = await readLocalCart(cartId);
        const currentItems = mergeCartSources(
          localItems,
          getState()?.cart?.cartItems,
          cartId,
          true
        );
        const updatedItems = currentItems.map((item) =>
          item.productId === productId
            ? { ...item, quantity: nextQuantity, _pendingSync: true, _pendingSyncAction: "update" }
            : item
        );
        const pendingItems = await readPendingCartItems(cartId);
        const updatedPending = mergeCartSources(
          pendingItems.filter((item) => item.productId !== productId),
          updatedItems.filter((item) => item.productId === productId),
          cartId,
          true
        );
        const pendingDeletes = await readPendingDeletes(cartId);
        await persistLocalMutation(cartId, updatedItems, updatedPending, pendingDeletes);
        return { cartId, productId, quantity: nextQuantity };
      });
    } catch (error) {
      return rejectWithValue({ message: getBackendMessage(error), status: error?.response?.status });
    }
  }
);

export const deleteCartItem = createAsyncThunk(
  "cart/deleteCartItem",
  async (
    { cartId: rawCartId, productId: rawProductId },
    { getState, rejectWithValue }
  ) => {
    const cartId = normalizeCartIdValue(rawCartId);
    const productId = toId(rawProductId);
    if (!cartId || !productId) {
      return rejectWithValue({ message: "This cart item could not be identified. Refresh and try again." });
    }
    try {
      return await withCartMutationLock(cartId, async () => {
        const response = await api.post("/", null, {
          params: { endpoint: `${CART_DELETE}/${encodeURIComponent(cartId)}/${encodeURIComponent(productId)}` },
        });
        assertCartAccepted(response?.data, "Could not remove this item from your cart.");

        const [localItems, pendingItems, pendingDeletes] = await Promise.all([
          readLocalCart(cartId),
          readPendingCartItems(cartId),
          readPendingDeletes(cartId),
        ]);
        const currentItems = mergeCartSources(
          localItems,
          getState()?.cart?.cartItems,
          cartId,
          true
        ).filter((item) => item.productId !== productId);
        const nextPendingItems = pendingItems.filter((item) => item.productId !== productId);
        const nextDeletes = [
          ...pendingDeletes.filter((entry) => entry.productId !== productId),
          { cartId, productId },
        ];
        await persistLocalMutation(cartId, currentItems, nextPendingItems, nextDeletes);
        return { cartId, productId };
      });
    } catch (error) {
      return rejectWithValue({ message: getBackendMessage(error), status: error?.response?.status });
    }
  }
);

export const clearCart = createAsyncThunk(
  "cart/clearCart",
  async (_, { rejectWithValue }) => {
    try {
      await AsyncStorage.multiRemove(["cart", "cartId", PENDING_CART_KEY, PENDING_DELETE_KEY]);
      return [];
    } catch (error) {
      return rejectWithValue({ message: error?.message || "Could not clear the cart." });
    }
  }
);

// Restore the cached cart for the header/offline fallback. CartScreen and
// ProductDetailsScreen refresh from the server whenever a cart id is available.
export const loadCart = createAsyncThunk(
  "cart/loadCart",
  async (_, { rejectWithValue }) => {
    try {
      const cartId = toId(await AsyncStorage.getItem("cartId"));
      const [localItems, pendingItems, pendingDeletes] = await Promise.all([
        readLocalCart(cartId),
        readPendingCartItems(cartId),
        readPendingDeletes(cartId),
      ]);
      const merged = mergeCartSources(localItems, pendingItems, cartId, true)
        .filter((item) => !pendingDeletes.some((entry) => entry.productId === item.productId))
        .map((item) => ({
          ...item,
          _pendingSync: Boolean(item._pendingSync),
        }));
      return { cartId, cart: merged, totalItems: merged.reduce((total, item) => total + item.quantity, 0) };
    } catch (error) {
      return rejectWithValue({ message: error?.message || "Could not load the saved cart." });
    }
  }
);

const calculateTotalItems = (items) =>
  normalizeCartItems(items).reduce((total, item) => total + item.quantity, 0);

const initialState = {
  cartItems: [],
  cartId: null,
  loading: false,
  error: null,
  totalItems: 0,
  latestCartRequestId: null,
};

const cartSlice = createSlice({
  name: "cart",
  initialState,
  reducers: {
    loadFromStorage(state, action) {
      state.cartItems = normalizeCartItems(action.payload, state.cartId || "");
      state.totalItems = calculateTotalItems(state.cartItems);
      state.loading = false;
      state.error = null;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(loadCart.fulfilled, (state, action) => {
        state.cartId = action.payload.cartId || state.cartId;
        state.cartItems = action.payload.cart;
        state.totalItems = action.payload.totalItems;
        state.error = null;
      })
      .addCase(loadCart.rejected, (state, action) => {
        state.error = action.payload ?? action.error?.message;
      })
      .addCase(addToCart.pending, (state) => {
        state.error = null;
      })
      .addCase(addToCart.fulfilled, (state, action) => {
        state.cartId = action.payload.cartId || state.cartId;
        state.cartItems = normalizeCartItems(action.payload.cartItems, state.cartId || "");
        state.totalItems = calculateTotalItems(state.cartItems);
        state.loading = false;
        state.error = null;
      })
      .addCase(addToCart.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload ?? action.error?.message;
      })
      .addCase(getCartById.pending, (state, action) => {
        state.loading = true;
        state.error = null;
        state.latestCartRequestId = action.meta.requestId;
      })
      .addCase(getCartById.fulfilled, (state, action) => {
        if (state.latestCartRequestId !== action.meta.requestId) return;
        state.loading = false;
        state.cartId = normalizeCartIdValue(action.meta.arg) || state.cartId;
        state.cartItems = normalizeCartItems(action.payload, state.cartId || "");
        state.totalItems = calculateTotalItems(state.cartItems);
        state.error = null;
        state.latestCartRequestId = null;
      })
      .addCase(getCartById.rejected, (state, action) => {
        if (state.latestCartRequestId !== action.meta.requestId) return;
        state.loading = false;
        state.error = action.payload ?? action.error?.message;
        state.latestCartRequestId = null;
      })
      .addCase(updateCartItem.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(updateCartItem.fulfilled, (state, action) => {
        state.loading = false;
        state.cartId = action.payload.cartId || state.cartId;
        state.cartItems = state.cartItems.map((item) =>
          item.productId === action.payload.productId
            ? { ...item, quantity: action.payload.quantity, _pendingSync: true, _pendingSyncAction: "update" }
            : item
        );
        state.totalItems = calculateTotalItems(state.cartItems);
        state.error = null;
      })
      .addCase(updateCartItem.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload ?? action.error?.message;
      })
      .addCase(deleteCartItem.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(deleteCartItem.fulfilled, (state, action) => {
        state.loading = false;
        state.cartItems = state.cartItems.filter(
          (item) => item.productId !== action.payload.productId
        );
        state.cartId = action.payload.cartId || state.cartId;
        state.totalItems = calculateTotalItems(state.cartItems);
        state.error = null;
      })
      .addCase(deleteCartItem.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload ?? action.error?.message;
      })
      .addCase(clearCart.fulfilled, (state) => {
        Object.assign(state, initialState);
      });
  },
});

export default cartSlice.reducer;

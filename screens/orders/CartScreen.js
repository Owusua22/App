import { createWebSafeStyles } from '../../theme/webSafeStyles';
import React, { useEffect, useState, useCallback } from "react";
import {
  View,
  FlatList,
  ActivityIndicator,
  TouchableOpacity,
  Share,
  Alert,
  Platform,
  RefreshControl,
  Pressable,
} from 'react-native';
import Text from '../../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import CachedImage from '../../components/CachedImage';
import { resolveProductImageUri } from '../../utils/ImageCache';

import { useDispatch, useSelector } from "react-redux";
import {
  getCartById,
  updateCartItem,
  deleteCartItem,
} from '../../redux/slice/cartSlice';
import { removeFromWishlist, addToWishlist } from '../../redux/wishlistSlice';
import AsyncStorage from "@react-native-async-storage/async-storage";
import { MaterialIcons } from "@expo/vector-icons";
import { useNavigation, useFocusEffect } from "@react-navigation/native";
import SignupScreen from '../account/SignupScreen';

/* ---------- helpers ---------- */
const formatCurrency = (amount) => {
  const n = Number(amount) || 0;
  return "GH₵ " + n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
};

const CartScreen = () => {
  const dispatch = useDispatch();
  const navigation = useNavigation();

  const { cartItems, loading, error } = useSelector((state) => state.cart);
  const wishlistItems = useSelector((state) => state.wishlist.items);

  const [deleting, setDeleting] = useState(false);
  const [updating, setUpdating] = useState({});
  const [showSignupModal, setShowSignupModal] = useState(false);
  const [isInitialLoad, setIsInitialLoad] = useState(true);
  const [cartId, setCartId] = useState(null);
  const [refreshing, setRefreshing] = useState(false);

  /* ---------- fetch cart ---------- */
  const fetchCartFromDB = useCallback(
    async (showLoader = true) => {
      const readLocalCart = async () => {
        try {
          const raw = await AsyncStorage.getItem("cart");
          const parsed = raw ? JSON.parse(raw) : [];
          return Array.isArray(parsed) ? parsed : null;
        } catch {
          return null;
        }
      };

      try {
        const storedCartId = await AsyncStorage.getItem("cartId");
        if (storedCartId) {
          setCartId(storedCartId);
          if (showLoader) setIsInitialLoad(true);

          const result = await dispatch(getCartById(storedCartId)).unwrap();
          if (Array.isArray(result)) {
            await AsyncStorage.setItem("cart", JSON.stringify(result));
          }
          if (showLoader) setIsInitialLoad(false);
          return Array.isArray(result) ? result : null;
        }

        setIsInitialLoad(false);
        return await readLocalCart();
      } catch (err) {
        console.error("Failed to fetch cart:", err);
        setIsInitialLoad(false);
        const localCart = await readLocalCart();
        return Array.isArray(localCart) && localCart.length ? localCart : null;
      }
    },
    [dispatch]
  );

  useEffect(() => {
    fetchCartFromDB(true);
  }, [fetchCartFromDB]);

  useFocusEffect(
    useCallback(() => {
      if (!isInitialLoad && cartId) {
        fetchCartFromDB(false);
      }
    }, [cartId, isInitialLoad, fetchCartFromDB])
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await fetchCartFromDB(false);
    setRefreshing(false);
  }, [fetchCartFromDB]);

  /* ---------- navigation ---------- */
  const handleGoBack = () => {
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.navigate("Home");
  };

  /* ---------- quantity & delete ---------- */
  const handleQuantityChange = async (itemCartId, productId, newQuantity) => {
    if (newQuantity < 1) {
      await handleDeleteItem(itemCartId, productId);
      return;
    }

    setUpdating((prev) => ({ ...prev, [productId]: true }));

    try {
      await dispatch(
        updateCartItem({
          cartId: itemCartId,
          productId,
          quantity: newQuantity,
        })
      ).unwrap();

      const result = await dispatch(getCartById(itemCartId)).unwrap();
      if (result && Array.isArray(result)) {
        await AsyncStorage.setItem("cart", JSON.stringify(result));
      }
    } catch (err) {
      console.error("Failed to update quantity:", err);
      Alert.alert("Error", "Failed to update item quantity. Please try again.");
      await fetchCartFromDB(false);
    } finally {
      setUpdating((prev) => ({ ...prev, [productId]: false }));
    }
  };

  const handleDeleteItem = async (itemCartId, productId) => {
    Alert.alert(
      "Remove Item",
      "Are you sure you want to remove this item from your cart?",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: async () => {
            setDeleting(true);
            try {
              await dispatch(
                deleteCartItem({ cartId: itemCartId, productId })
              ).unwrap();

              const result = await dispatch(getCartById(itemCartId)).unwrap();
              if (result && Array.isArray(result)) {
                await AsyncStorage.setItem("cart", JSON.stringify(result));
              } else {
                await AsyncStorage.setItem("cart", JSON.stringify([]));
              }
            } catch (err) {
              console.error("Failed to delete item:", err);
              Alert.alert("Error", "Failed to remove item. Please try again.");
              await fetchCartFromDB(false);
            } finally {
              setDeleting(false);
            }
          },
        },
      ]
    );
  };

  /* ---------- wishlist ---------- */
  const isItemInWishlist = (productId) =>
    wishlistItems.some((item) => item.productID === productId);

  const handleToggleWishlist = (item) => {
    const inWishlist = isItemInWishlist(item.productId);

    const productForWishlist = {
      productID: item.productId,
      productName: item.productName,
      price: item.price,
      productImage: item.imagePath,
      brandName: item.brandName || "",
      categoryName: item.categoryName || "",
      sellerName: item.sellerName || "",
    };

    if (inWishlist) {
      dispatch(removeFromWishlist(item.productId));
      Alert.alert("Removed", `${item.productName} removed from wishlist.`);
    } else {
      dispatch(addToWishlist(productForWishlist));
      Alert.alert("Added", `${item.productName} added to wishlist ❤️`);
    }
  };

  /* ---------- totals ---------- */
  const calculateSubtotal = (items = cartItems) => {
    if (!Array.isArray(items)) return 0;
    return items.reduce((total, item) => {
      const price = Number(item.price) || 0;
      const qty = Number(item.quantity) || 0;
      return total + price * qty;
    }, 0);
  };

  const getTotalItems = (items = cartItems) => {
    if (!Array.isArray(items)) return 0;
    return items.reduce((total, item) => total + (Number(item.quantity) || 0), 0);
  };

  /* ---------- checkout & signup ---------- */
  const handleCheckout = async () => {
    try {
      const userDetails = await AsyncStorage.getItem("customer");
      if (!userDetails) {
        setShowSignupModal(true);
        return;
      }

      const freshItems = await fetchCartFromDB(false);
      const checkoutItems = Array.isArray(freshItems) ? freshItems : cartItems;
      if (!checkoutItems?.length) {
        Alert.alert("Cart is empty", "Add an item before starting checkout.");
        return;
      }

      const cartData = {
        cartItems: checkoutItems,
        subtotal: calculateSubtotal(checkoutItems),
        timestamp: new Date().toISOString(),
      };
      await AsyncStorage.setItem("cartDetails", JSON.stringify(cartData));
      navigation.navigate("Checkout");
    } catch (err) {
      console.error("Failed to handle checkout:", err);
      Alert.alert("Error", "Failed to proceed to checkout. Please try again.");
    }
  };

  const handleSignupModalClose = async () => {
    setShowSignupModal(false);
    try {
      const userDetails = await AsyncStorage.getItem("customer");
      if (userDetails) {
        const freshItems = await fetchCartFromDB(false);
        const checkoutItems = Array.isArray(freshItems) ? freshItems : cartItems;
        if (!checkoutItems?.length) {
          Alert.alert("Cart is empty", "Add an item before starting checkout.");
          return;
        }

        const cartData = {
          cartItems: checkoutItems,
          subtotal: calculateSubtotal(checkoutItems),
          timestamp: new Date().toISOString(),
        };
        await AsyncStorage.setItem("cartDetails", JSON.stringify(cartData));
        navigation.navigate("Checkout");
      }
    } catch (err) {
      console.error("Failed to check user status after modal close:", err);
    }
  };

  /* ---------- share cart ---------- */
  const handleShare = async () => {
    try {
      const totalItems = getTotalItems();
      const subtotal = calculateSubtotal();

      const itemsList = (cartItems || [])
        .map((item) => {
          const lineTotal =
            (Number(item.price) || 0) * (Number(item.quantity) || 0);
          return `• ${item.productName} (${item.quantity}x) - ${formatCurrency(
            lineTotal
          )}`;
        })
        .join("\n");

      await Share.share({
        title: "My Shopping Cart",
        message:
          `Check out my shopping cart from Franko! 🛒\n\n` +
          `${totalItems} item${totalItems !== 1 ? "s" : ""} - Total: ${formatCurrency(subtotal)}\n\n` +
          `Items:\n${itemsList}\n\n` +
          `Shop now on the Franko Trading app!`,
      });
    } catch (err) {
      console.error("Error sharing cart:", err);
    }
  };

  /* ---------- item rendering ---------- */
  const renderCartItem = ({ item }) => {
    const imageUrl = resolveProductImageUri(item.imagePath);
    const inWishlist = isItemInWishlist(item.productId);
    const isUpdatingItem = updating[item.productId];
    const itemPrice = Number(item.price) || 0;
    const itemQuantity = Number(item.quantity) || 0;
    const lineTotal = itemPrice * itemQuantity;

    return (
      <View style={[styles.cartItem, isUpdatingItem && styles.cartItemUpdating]}>
        <View style={styles.productImageContainer}>
          {imageUrl ? (
            <CachedImage
              source={{ uri: imageUrl }}
              style={styles.productImage}
              recyclingKey={String(item.productId)}
              contentFit="contain"
            />
          ) : (
            <View style={styles.productImagePlaceholder}>
              <MaterialIcons name="image" size={26} color="#B8CEC0" />
            </View>
          )}
        </View>

        <View style={styles.productInfo}>
          <View style={styles.productTopRow}>
            <Text style={styles.productName} numberOfLines={2}>
              {item.productName}
            </Text>

            <View style={styles.inlineActions}>
              <TouchableOpacity
                style={[styles.iconBtn, inWishlist && styles.iconBtnWishlistActive]}
                onPress={() => handleToggleWishlist(item)}
                disabled={isUpdatingItem || deleting}
                activeOpacity={0.7}
                accessibilityLabel="Toggle wishlist"
              >
                <MaterialIcons
                  name={inWishlist ? "favorite" : "favorite-border"}
                  size={17}
                  color={inWishlist ? "#EF4444" : "#9CA3AF"}
                />
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.iconBtn}
                onPress={() => handleDeleteItem(item.cartId, item.productId)}
                disabled={isUpdatingItem || deleting}
                activeOpacity={0.7}
                accessibilityLabel="Remove item"
              >
                <MaterialIcons name="delete-outline" size={18} color="#9CA3AF" />
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.priceAndQtyRow}>
            <View>
              <Text style={styles.productPrice}>{formatCurrency(lineTotal)}</Text>
              {itemQuantity > 1 && (
                <Text style={styles.unitPriceText}>
                  {formatCurrency(itemPrice)} each
                </Text>
              )}
            </View>

            <View style={styles.quantityControls}>
              <TouchableOpacity
                style={styles.quantityButton}
                onPress={() =>
                  handleQuantityChange(item.cartId, item.productId, itemQuantity - 1)
                }
                disabled={isUpdatingItem || deleting}
                activeOpacity={0.7}
              >
                <MaterialIcons
                  name={itemQuantity === 1 ? "delete-outline" : "remove"}
                  size={15}
                  color={
                    isUpdatingItem || deleting
                      ? "#D1D5DB"
                      : itemQuantity === 1
                      ? "#EF4444"
                      : "#163A29"
                  }
                />
              </TouchableOpacity>

              <View style={styles.quantityDisplay}>
                {isUpdatingItem ? (
                  <ActivityIndicator size="small" color="#086942" />
                ) : (
                  <Text style={styles.quantityText}>{itemQuantity}</Text>
                )}
              </View>

              <TouchableOpacity
                style={styles.quantityButton}
                onPress={() =>
                  handleQuantityChange(item.cartId, item.productId, itemQuantity + 1)
                }
                disabled={isUpdatingItem || deleting}
                activeOpacity={0.7}
              >
                <MaterialIcons
                  name="add"
                  size={15}
                  color={isUpdatingItem || deleting ? "#D1D5DB" : "#163A29"}
                />
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </View>
    );
  };

  /* ---------- loading states ---------- */
  if (isInitialLoad || deleting) {
    return (
      <SafeAreaView edges={[]} style={styles.safeArea}>
        <View style={styles.loaderContainer}>
          <ActivityIndicator size="large" color="#086942" />
          <Text style={styles.loadingText}>
            {deleting ? "Updating cart..." : "Loading your cart..."}
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  /* ---------- render ---------- */
  const subtotal = calculateSubtotal();
  const totalItems = getTotalItems();
  const pendingSyncCount = (cartItems || []).filter((item) => item?._pendingSync).length;

  return (
    <SafeAreaView edges={[]} style={styles.safeArea}>
      {/* Minimal Header */}
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.headerButton}
          onPress={handleGoBack}
          activeOpacity={0.7}
          accessibilityLabel="Go back"
        >
          <MaterialIcons name="arrow-back-ios" size={18} color="#163A29" />
        </TouchableOpacity>

        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>Cart</Text>
          {totalItems > 0 && (
            <View style={styles.countPill}>
              <Text style={styles.countPillText}>{totalItems}</Text>
            </View>
          )}
        </View>

        <TouchableOpacity
          style={styles.headerButton}
          onPress={handleShare}
          activeOpacity={0.7}
          disabled={!cartItems || cartItems.length === 0}
          accessibilityLabel="Share cart"
        >
          <MaterialIcons
            name="ios-share"
            size={19}
            color={!cartItems || cartItems.length === 0 ? "#D1D5DB" : "#163A29"}
          />
        </TouchableOpacity>
      </View>

      <View style={styles.container}>
        {cartItems && cartItems.length > 0 ? (
          <View style={styles.contentWrapper}>
            {error || pendingSyncCount > 0 ? (
              <View >
               
               
              </View>
            ) : null}

            <FlatList
              data={cartItems}
              keyExtractor={(item, index) =>
                `${item.cartId}-${item.productId}-${index}`
              }
              renderItem={renderCartItem}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.listContent}
              style={styles.flatList}
              refreshControl={
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={onRefresh}
                  colors={["#086942"]}
                  tintColor="#086942"
                />
              }
            />

            {/* Minimal Bottom Checkout Bar */}
            <View style={styles.bottomContainer}>
              <View style={styles.bottomInner}>
                <View style={styles.totalRow}>
                  <Text style={styles.totalLabel}>
                    Total ({totalItems} {totalItems === 1 ? "item" : "items"})
                  </Text>
                  <Text style={styles.totalValue}>{formatCurrency(subtotal)}</Text>
                </View>

                <Pressable
                  style={({ pressed }) => [
                    styles.checkoutButton,
                    pressed && styles.checkoutButtonPressed,
                    loading && styles.checkoutButtonDisabled,
                  ]}
                  onPress={handleCheckout}
                  disabled={loading}
                >
                  <Text style={styles.checkoutButtonText}>Proceed to Checkout</Text>
                  <MaterialIcons name="arrow-forward" size={18} color="#FFFFFF" />
                </Pressable>
              </View>
            </View>
          </View>
        ) : (
          <View style={styles.emptyContainer}>
            <View style={styles.emptyIconContainer}>
              <MaterialIcons name="shopping-bag" size={44} color="#086942" />
            </View>
            <Text style={styles.emptyCartText}>Your cart is empty</Text>
            <Text style={styles.emptyCartSubtext}>
              Items you add to your cart will appear here.
            </Text>
            <Pressable
              style={({ pressed }) => [
                styles.shopNowButton,
                pressed && { opacity: 0.88 },
              ]}
              onPress={handleGoBack}
            >
              <Text style={styles.shopNowButtonText}>Start Shopping</Text>
            </Pressable>
          </View>
        )}
      </View>

      {/* Signup Modal */}
      <SignupScreen visible={showSignupModal} onClose={handleSignupModalClose} />
    </SafeAreaView>
  );
};

/* ---------- styles ---------- */
const styles = createWebSafeStyles({
  safeArea: {
    flex: 1,
    backgroundColor: "#FFFFFF",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: "#FFFFFF",
    borderBottomWidth: 1,
    borderBottomColor: "#EFF4EF",
  },
  headerButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#F7FAF8",
  },
  headerCenter: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: "#163A29",
    letterSpacing: -0.3,
  },
  countPill: {
    backgroundColor: "#E6FAEF",
    borderWidth: 1,
    borderColor: "#CBE8D3",
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  countPillText: {
    color: "#086942",
    fontSize: 12,
    fontWeight: "700",
  },

  container: {
    flex: 1,
    backgroundColor: "#F7FAF8",
  },
  contentWrapper: {
    flex: 1,
  },
  flatList: {
    flex: 1,
  },
  listContent: {
    paddingTop: 10,
    paddingBottom: 140,
    width: "100%",
    maxWidth: 720,
    alignSelf: "center",
  },

  syncNotice: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 14,
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#FDE68A",
    backgroundColor: "#FFFBEB",
    maxWidth: 720,
    alignSelf: "center",
  },
  syncNoticeText: {
    flex: 1,
    color: "#92400E",
    fontSize: 12,
    fontWeight: "600",
  },

  cartItem: {
    flexDirection: "row",
    backgroundColor: "#FFFFFF",
    marginHorizontal: 14,
    marginVertical: 5,
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: "#E5EEE6",
  },
  cartItemUpdating: {
    opacity: 0.6,
  },
  productImageContainer: {
    marginRight: 12,
    justifyContent: "center",
  },
  productImage: {
    width: 76,
    height: 76,
    borderRadius: 10,
    backgroundColor: "#F2F9F4",
  },
  productImagePlaceholder: {
    width: 76,
    height: 76,
    borderRadius: 10,
    backgroundColor: "#F2F9F4",
    justifyContent: "center",
    alignItems: "center",
  },
  productInfo: {
    flex: 1,
    justifyContent: "space-between",
  },
  productTopRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 8,
  },
  productName: {
    flex: 1,
    fontSize: 14,
    color: "#163A29",
    fontWeight: "600",
    lineHeight: 19,
  },
  inlineActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  iconBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#F7FAF8",
  },
  iconBtnWishlistActive: {
    backgroundColor: "#FEF2F2",
  },

  priceAndQtyRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    marginTop: 10,
  },
  productPrice: {
    fontSize: 15,
    color: "#086942",
    fontWeight: "800",
  },
  unitPriceText: {
    fontSize: 11,
    color: "#738579",
    marginTop: 1,
  },

  quantityControls: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#E5EEE6",
    borderRadius: 999,
    backgroundColor: "#F7FAF8",
    padding: 2,
  },
  quantityButton: {
    width: 28,
    height: 28,
    borderRadius: 14,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#FFFFFF",
  },
  quantityDisplay: {
    minWidth: 32,
    justifyContent: "center",
    alignItems: "center",
  },
  quantityText: {
    fontSize: 14,
    color: "#163A29",
    fontWeight: "700",
  },

  bottomContainer: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: "#FFFFFF",
    borderTopWidth: 1,
    borderTopColor: "#EFF4EF",
    paddingTop: 12,
    paddingBottom: Platform.OS === "ios" ? 18 : 14,
    paddingHorizontal: 16,
    ...Platform.select({
      ios: {
        shadowColor: "#0F172A",
        shadowOffset: { width: 0, height: -4 },
        shadowOpacity: 0.06,
        shadowRadius: 12,
      },
      android: {
        elevation: 6,
      },
    }),
  },
  bottomInner: {
    width: "100%",
    maxWidth: 720,
    alignSelf: "center",
  },
  totalRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
  },
  totalLabel: {
    fontSize: 14,
    color: "#738579",
    fontWeight: "600",
  },
  totalValue: {
    fontSize: 19,
    color: "#163A29",
    fontWeight: "800",
  },
  checkoutButton: {
    backgroundColor: "#086942",
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 20,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  checkoutButtonPressed: {
    opacity: 0.9,
    transform: [{ scale: 0.99 }],
  },
  checkoutButtonDisabled: {
    opacity: 0.6,
  },
  checkoutButtonText: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "700",
    letterSpacing: 0.2,
  },

  emptyContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 36,
  },
  emptyIconContainer: {
    width: 92,
    height: 92,
    borderRadius: 46,
    backgroundColor: "#E6FAEF",
    borderWidth: 1,
    borderColor: "#CBE8D3",
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 20,
  },
  emptyCartText: {
    fontSize: 20,
    color: "#163A29",
    fontWeight: "700",
    marginBottom: 6,
    textAlign: "center",
  },
  emptyCartSubtext: {
    fontSize: 14,
    color: "#738579",
    textAlign: "center",
    lineHeight: 20,
    marginBottom: 24,
  },
  shopNowButton: {
    backgroundColor: "#086942",
    borderRadius: 12,
    paddingVertical: 13,
    paddingHorizontal: 28,
  },
  shopNowButtonText: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "700",
  },

  loaderContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#FFFFFF",
  },
  loadingText: {
    marginTop: 14,
    fontSize: 14,
    color: "#738579",
    fontWeight: "500",
  },
});

export default CartScreen;
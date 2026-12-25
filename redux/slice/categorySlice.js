import { createSlice, createAsyncThunk } from "@reduxjs/toolkit";
import api from "./axiosInstance"; // ✅ AWS-proxy axios instance

const CATEGORIES_ENDPOINT = "/Category/Category-Get";

// Shared in-flight request: concurrent dispatches (normal idle fetch + the
// screen's recovery path for a rehydrated stuck state) must never duplicate
// the API call — both receive the same request.
let categoriesInFlight = null;

// -------------------- FETCH CATEGORIES (via AWS proxy) --------------------
export const fetchCategories = createAsyncThunk(
  "categories/fetchCategories",
  async (_, { rejectWithValue }) => {
    if (categoriesInFlight) return categoriesInFlight;
      categoriesInFlight = (async () => {
      try {
        // ✅ Call Lambda root "/" and forward the real backend endpoint
        const { data } = await api.get("/", {
          params: {
            endpoint: CATEGORIES_ENDPOINT,
            _fresh: Date.now(),
          },
        });

        // The Lambda sometimes wraps payloads in extra layers; the screen needs
        // a plain array no matter what arrives.
        let list = data;
        for (let depth = 0; depth < 5 && list && !Array.isArray(list); depth += 1) {
          list = list.data ?? list.categories ?? list.result ?? list.Items ?? null;
        }
        return Array.isArray(list) ? list : [];
      } catch (error) {
        return rejectWithValue(
          error.response?.data || error.message || "Failed to fetch categories"
        );
      } finally {
        categoriesInFlight = null;
      }
    })();
    return categoriesInFlight;
  }
);

const categorySlice = createSlice({
  name: "categories",
  initialState: {
    categories: [],
    status: "idle", // idle | loading | succeeded | failed
    error: null,
  },
  reducers: {},
  extraReducers: (builder) => {
    builder
      .addCase(fetchCategories.pending, (state) => {
        state.status = "loading";
        state.error = null;
      })
      .addCase(fetchCategories.fulfilled, (state, action) => {
        state.status = "succeeded";
        state.categories = action.payload;
      })
      .addCase(fetchCategories.rejected, (state, action) => {
        state.status = "failed";
        state.error = action.payload;
      });
  },
});

export default categorySlice.reducer;

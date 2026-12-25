import { createSlice, createAsyncThunk } from "@reduxjs/toolkit";
import api from "./axiosInstance"; // ✅ AWS-proxy axios instance

// Real backend route
const BRANDS_ENDPOINT = "/Brand/Get-Brand";

// Shared in-flight request — fetchBrands always returns the full brand list
// (the category filter happens in the UI), so overlapping dispatches share it.
let brandsInFlight = null;

// -------------------- FETCH BRANDS (via AWS proxy) --------------------
export const fetchBrands = createAsyncThunk(
  "brand/fetchBrands",
  async (_, { rejectWithValue }) => {
    if (brandsInFlight) return brandsInFlight;
      brandsInFlight = (async () => {
      try {
        // ✅ Call Lambda root and pass the real endpoint
        const { data } = await api.get("/", {
          params: {
            endpoint: BRANDS_ENDPOINT,
            _fresh: Date.now(),
          },
        });

        // Same unwrap convention as categorySlice — the UI expects an array.
        let list = data;
        for (let depth = 0; depth < 5 && list && !Array.isArray(list); depth += 1) {
          list = list.data ?? list.brands ?? list.result ?? list.Items ?? null;
        }
        return Array.isArray(list) ? list : [];
      } catch (error) {
        return rejectWithValue(
          error.response?.data || error.message || "Failed to fetch brands"
        );
      } finally {
        brandsInFlight = null;
      }
    })();
    return brandsInFlight;
  }
);
const brandSlice = createSlice({
  name: "brands",
  initialState: {
    brands: [],
    loading: false,
    error: null,
  },
  reducers: {},
  extraReducers: (builder) => {
    builder
      .addCase(fetchBrands.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(fetchBrands.fulfilled, (state, action) => {
        state.loading = false;
        state.brands = action.payload;
      })
      .addCase(fetchBrands.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload;
      });
  },
});

export default brandSlice.reducer;

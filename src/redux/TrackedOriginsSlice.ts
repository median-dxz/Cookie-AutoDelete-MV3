import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import browser from 'webextension-polyfill';

import type { TrackedOrigin } from '../typings/Cleanup';
import { resetAll } from './SharedActions';
import { parseTabUrl } from '../services/Libs';

const initialState: TrackedOrigin[] = [];

const isSameTrackedOrigin = (a: TrackedOrigin, b: TrackedOrigin): boolean => {
  return a.origin === b.origin && a.cookieStoreId === b.cookieStoreId;
};

export const makeTrackedOrigin = (tab: Partial<browser.Tabs.Tab>) => {
  const { url, cookieStoreId, incognito } = tab;
  if (incognito) {
    return;
  }

  const { origin } = parseTabUrl(url);
  if (!origin || !/^https?:\/\//.test(origin)) {
    return;
  }

  return {
    origin,
    cookieStoreId,
  };
};

const trackedOriginsSlice = createSlice({
  name: 'TrackedOrigins',
  initialState,
  reducers: {
    addTrackedOrigin(state, action: PayloadAction<TrackedOrigin | undefined>) {
      if (!action.payload) {
        return;
      }
      const newTarget = action.payload;

      if (!state.some((target) => isSameTrackedOrigin(target, newTarget))) {
        state.push(newTarget);
      }
    },
    removeTrackedOrigin(
      state,
      action: PayloadAction<TrackedOrigin | undefined>,
    ) {
      if (!action.payload) {
        return;
      }
      const toRemove = action.payload;

      const index = state.findIndex((target) =>
        isSameTrackedOrigin(target, toRemove),
      );
      if (index !== -1) {
        state.splice(index, 1);
      }
    },
  },

  extraReducers: (builder) => {
    builder
      .addCase(resetAll, () => initialState)
      .addDefaultCase((state) => state);
  },
});

export const { addTrackedOrigin, removeTrackedOrigin } =
  trackedOriginsSlice.actions;

export default trackedOriginsSlice.reducer;

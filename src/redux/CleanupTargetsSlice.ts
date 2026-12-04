import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import browser from 'webextension-polyfill';

import type { CleanupTarget } from '../typings/Global';
import { resetAll } from './SharedActions';
import { parseTabUrl } from '../services/Libs';

const initialState: CleanupTarget[] = [];

const isSameCleanupTarget = (a: CleanupTarget, b: CleanupTarget): boolean => {
  return a.origin === b.origin && a.cookieStoreId === b.cookieStoreId;
};

export const makeCleanupTarget = (tab: Partial<browser.Tabs.Tab>) => {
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

const cleanupTargetsSlice = createSlice({
  name: 'CleanupTargets',
  initialState,
  reducers: {
    addCleanupTarget(state, action: PayloadAction<CleanupTarget | undefined>) {
      if (!action.payload) {
        return;
      }
      const newTarget = action.payload;

      if (!state.some((target) => isSameCleanupTarget(target, newTarget))) {
        state.push(newTarget);
      }
    },
    removeCleanupTarget(
      state,
      action: PayloadAction<CleanupTarget | undefined>,
    ) {
      if (!action.payload) {
        return;
      }
      const toRemove = action.payload;

      const index = state.findIndex((target) =>
        isSameCleanupTarget(target, toRemove),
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

export const { addCleanupTarget, removeCleanupTarget } =
  cleanupTargetsSlice.actions;

export default cleanupTargetsSlice.reducer;

'use client';

import { useContext } from 'react';
import { MaskIdContext, type MaskIdContextValue } from './context.js';

/** Access the M-ID context. Must be used inside <MaskIdProvider>. */
export function useMaskId(): MaskIdContextValue {
  const context = useContext(MaskIdContext);
  if (!context) {
    throw new Error('useMaskId must be used within a <MaskIdProvider>');
  }
  return context;
}

/** Convenience hook for the current user profile. */
export function useUser() {
  const { user, getUserInfo, ready } = useMaskId();
  return { user, getUserInfo, ready };
}

'use client';

import { useCurrentUser } from '@rexezuge/web';
import type { UseCurrentUserResult } from '@rexezuge/web';
import { apiClient } from '../lib/api';
import type { CurrentUser } from '../services/authService';

export interface AuthState {
  isSuperAdmin: boolean;
  isDemoMode: boolean;
  userEmail: string;
  user: CurrentUser | null;
  /**
   * The kit's `useCurrentUser` result, for `LocalizedCurrentUserGate`: sign-in on 401/403 only, a retry screen for any other
   * failure (a 5xx must not read as "signed out").
   */
  state: UseCurrentUserResult<CurrentUser>;
}

export function useAuth(): AuthState {
  const state = useCurrentUser<CurrentUser>(apiClient);
  const { user } = state;

  return {
    isSuperAdmin: user?.isSuperAdmin ?? false,
    isDemoMode: user?.demoMode ?? false,
    userEmail: user?.email ?? '',
    user,
    state,
  };
}

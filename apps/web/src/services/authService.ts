import { api } from '../lib/api';

interface CurrentUser {
  email?: string;
  isSuperAdmin?: boolean;
  demoMode?: boolean;
  preferredLanguage?: string | null;
}

async function loadCurrentUser(): Promise<CurrentUser> {
  return api.user.getCurrentUser();
}

async function updatePreferredLanguage(preferredLanguage: string | null): Promise<void> {
  await api.user.updateCurrentUser({ body: { preferredLanguage } });
}

export type { CurrentUser };
export { loadCurrentUser, updatePreferredLanguage };

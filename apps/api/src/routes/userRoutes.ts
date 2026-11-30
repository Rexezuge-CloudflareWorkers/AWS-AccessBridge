import { BadRequestError } from '@rexezuge/errors';
import { LocaleUtil } from '@rexezuge/shared';
import { getRequestScope, Tokens } from '@aws-access-bridge/backend-services/composition';
import { DEFAULT_DEMO_MODE } from '@aws-access-bridge/shared/constants';
import { tokenContract, userContract } from '@aws-access-bridge/contracts';
import { registerContract } from '@rexezuge/http/hono';
import type { ApiApp } from '@/middleware';

/**
 * A language the SPA does not ship is refused rather than silently stored as English: `normalize` maps anything unknown
 * to `en`, so an unsupported tag is only acceptable when it is a genuine English alias.
 */
const ENGLISH_ALIASES: ReadonlySet<string> = new Set(['en', 'en-us', 'en_us', 'en-gb', 'en_gb']);

function assertSupportedLanguage(raw: string): void {
  const candidate: string = raw.trim().toLowerCase();
  if (candidate !== '' && !LocaleUtil.isSupported(raw) && LocaleUtil.normalize(raw) === 'en' && !ENGLISH_ALIASES.has(candidate)) {
    throw new BadRequestError('Unsupported language.');
  }
}

/**
 * The endpoints already on `@aws-access-bridge/contracts`: `/user/me` and the personal-access-token group. The rest are
 * listed in `docs/agents/contracts-todo.md`.
 */
function registerUserRoutes(app: ApiApp): void {
  registerContract(app, userContract, {
    getCurrentUser: async (_input, c) => {
      const demoMode: boolean = ((c.env as { DEMO_MODE?: string }).DEMO_MODE ?? DEFAULT_DEMO_MODE) === 'true';
      const currentUser = await getRequestScope(c).get(Tokens.UserService).getCurrentUser(c.get('AuthenticatedUserEmailAddress'));
      return {
        email: currentUser.email,
        isSuperAdmin: currentUser.isSuperAdmin,
        demoMode,
        preferredLanguage: currentUser.preferredLanguage,
      };
    },
    updateCurrentUser: async ({ body }, c) => {
      const raw: string | null = body.preferredLanguage ?? null;
      if (raw !== null && raw.trim() !== '') {
        assertSupportedLanguage(raw);
      }
      const preferredLanguage: string | null = await getRequestScope(c)
        .get(Tokens.UserService)
        .updatePreferredLanguage(c.get('AuthenticatedUserEmailAddress'), raw);
      return { success: true, preferredLanguage };
    },
  });

  registerContract(app, tokenContract, {
    listTokens: async (_input, c) => {
      const tokens = await getRequestScope(c).get(Tokens.TokenService).listTokens(c.get('AuthenticatedUserEmailAddress'));
      // Only the metadata the contract names: the owner's address and account key stay server-side.
      return {
        tokens: tokens.map(({ tokenId, name, createdAt, expiresAt, lastUsedAt }) => ({ tokenId, name, createdAt, expiresAt, lastUsedAt })),
      };
    },
    createToken: async ({ body }, c) => {
      const created = await getRequestScope(c)
        .get(Tokens.TokenService)
        .createToken(c.get('AuthenticatedUserEmailAddress'), body.name, body.expiresInDays);
      return { tokenId: created.tokenId, token: created.token, name: created.name, expiresAt: created.expiresAt };
    },
    deleteToken: async ({ body }, c) => {
      await getRequestScope(c).get(Tokens.TokenService).deleteToken(body.tokenId, c.get('AuthenticatedUserEmailAddress'));
      return { success: true };
    },
  });
}

export { registerUserRoutes };

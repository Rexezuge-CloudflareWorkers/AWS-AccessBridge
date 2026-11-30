import { DEMO_USER_EMAIL, INTERNAL_USER_EMAIL_HEADER } from '@aws-access-bridge/shared/constants';
import { ConfigurationManager } from '@aws-access-bridge/backend-runtime/config';
import { getRequestScope, Tokens } from '@aws-access-bridge/backend-services/composition';
import { log } from '@aws-access-bridge/shared/utils/Logger';
import { InternalServerError, UnauthorizedError } from '@rexezuge/errors';
import { accessAuth, apiKeyAuth } from '@rexezuge/http/hono';
import type { ApiContext, ApiMiddleware } from './types';
import { isInternalRequest } from './internalRequests';

/**
 * The stable account key for a verified address.
 *
 * Every service here keys on the address and resolves the account itself, so the id only has to be present and
 * non-blank for the kit's fail-closed contracts. An address with no account row yet (a first sign-in, which
 * `GET /user/me` provisions, or a revoked address) falls back to the address itself: nothing is keyed on that value, so
 * it can never reach another account's data. A database failure propagates (503/500) instead of being swallowed.
 */
async function accountKeyFor(c: ApiContext, email: string): Promise<string> {
  const identity = getRequestScope(c).get(Tokens.UserIdentityService);
  return (await identity.resolveUserId(email)) || email.trim().toLowerCase();
}

/**
 * Cloudflare Access for `/user/*`, through the kit's `accessAuth`: demo, then the dev bypass, then the Access JWT
 * (`email_verified: false` and malformed addresses are always refused), then the `ACCESS` binding.
 */
function userAuthentication(): ApiMiddleware {
  return accessAuth<Env>({
    teamDomain: (env) => ConfigurationManager.auth.getTeamDomain(env),
    policyAud: (env) => ConfigurationManager.auth.getPolicyAud(env),
    demo: (env) => ({ enabled: ConfigurationManager.auth.isDemoMode(env), email: DEMO_USER_EMAIL }),
    devBypass: (env) => {
      const demo: boolean = ConfigurationManager.auth.isDemoMode(env);
      const devEmail: string | undefined = (env as { DEV_AUTH_EMAIL?: string }).DEV_AUTH_EMAIL || undefined;
      if (!demo && devEmail) {
        // A bypass variable that survived into production would be an open door: refuse every request instead.
        if (ConfigurationManager.environment.isProduction(env)) {
          throw new InternalServerError('DEV_AUTH_EMAIL is set in a production environment. Remove it and redeploy.');
        }
        log.warn('Bypassing Cloudflare Access: DEV_AUTH_EMAIL is set. This is only safe outside production.');
      }
      return { allowed: demo || devEmail !== undefined, email: devEmail };
    },
    resolveUserId: (email, c) => accountKeyFor(c, email),
  });
}

/**
 * The programmatic surface (`/api/*`): demo mode, an HMAC-verified internal call (the signature was checked by the
 * `beforeAuth` hook, so the email header is trusted only for those), or a Bearer personal access token.
 */
function apiAuthentication(): ApiMiddleware {
  return apiKeyAuth<Env>({
    verify: async (c) => {
      const email: string = await authenticateApiIdentity(c);
      return { userId: await accountKeyFor(c, email), email };
    },
  });
}

async function authenticateApiIdentity(c: ApiContext): Promise<string> {
  if (ConfigurationManager.auth.isDemoMode(c.env)) {
    return DEMO_USER_EMAIL;
  }
  if (isInternalRequest(c.req.raw)) {
    const internalEmail: string | null = c.req.raw.headers.get(INTERNAL_USER_EMAIL_HEADER);
    if (internalEmail) {
      return internalEmail;
    }
    throw new UnauthorizedError('Internal call missing required user email header.');
  }
  const authHeader: string | undefined = c.req.header('Authorization');
  if (authHeader?.startsWith('Bearer ')) {
    const token: string = authHeader.slice(7);
    const deferred = (work: Promise<unknown>): void => {
      c.executionCtx.waitUntil(
        work.catch((error: unknown): void => {
          log.error('Failed to update token last-used timestamp:', { error });
        }),
      );
    };
    return getRequestScope(c).get(Tokens.TokenService).authenticateWithPAT(token, deferred);
  }
  throw new UnauthorizedError('No personal access token provided in request headers.');
}

export { accountKeyFor, apiAuthentication, userAuthentication };

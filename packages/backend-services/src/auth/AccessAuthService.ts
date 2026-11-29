import { authenticateAccess, identityFromBinding } from '@rexezuge/http';
import type { AccessIdentity } from '@rexezuge/http';
import { ConfigurationManager } from '@aws-access-bridge/backend-runtime/config';
import { InternalServerError, UnauthorizedError } from '@rexezuge/errors';
import { DEMO_USER_EMAIL } from '@aws-access-bridge/shared/constants';
import type { ServiceEnv } from '../composition/ServiceEnv';

import { log } from '@aws-access-bridge/shared/utils/Logger';
type AccessAuthEnv = ServiceEnv;

// Minimal structural view of the Workers runtime ExecutionContext when
// Worker-level Cloudflare Access is enabled. The platform attaches
// `ctx.access` only after it has authenticated the request itself, so an
// identity read here is platform-verified (unlike the spoofable
// `Cf-Access-Authenticated-User-Email` request header, which must never be
// trusted). See https://developers.cloudflare.com/workers/configuration/cloudflare-access/
interface AccessIdentityContext {
  access?: {
    getIdentity: () => Promise<AccessIdentity | null | undefined>;
  };
}

class AccessAuthService {
  constructor(private readonly env: AccessAuthEnv) {}

  public async getAuthenticatedUserEmail(request: Request, accessCtx?: AccessIdentityContext): Promise<string> {
    if (ConfigurationManager.auth.isDemoMode(this.env)) {
      return DEMO_USER_EMAIL;
    }
    // Local-only bypass for integration tests and `wrangler dev`. Never set in production.
    if (this.env.DEV_AUTH_EMAIL) {
      // Fail closed rather than authenticate. Read before JWT verification and
      // with no environment guard, a `DEV_AUTH_EMAIL` promoted from a `.dev.vars`
      // would authenticate *every* caller as that address — including as
      // super-admin, and for `/api/aws/assume-role`. The integration suite sets
      // it in vars, which is exactly the mistake being guarded against, so it is
      // honoured only when the environment says it is not a real deployment.
      if (ConfigurationManager.environment.isProduction(this.env)) {
        throw new InternalServerError('DEV_AUTH_EMAIL is set in a production environment. Remove it and redeploy.');
      }
      log.warn('Bypassing Cloudflare Access: DEV_AUTH_EMAIL is set. This is only safe outside production.');
      return this.env.DEV_AUTH_EMAIL;
    }
    const teamDomain: string | undefined = ConfigurationManager.auth.getTeamDomain(this.env);
    const policyAud: string | undefined = ConfigurationManager.auth.getPolicyAud(this.env);
    if (teamDomain && policyAud) {
      return AccessAuthService.verifyAccessJwt(request, teamDomain, policyAud);
    }
    // No explicit JWT config: fall back to the platform-verified identity
    // (Worker-level Access). Required for same-account deploys that rely on
    // one-click Access instead of `POLICY_AUD`/`TEAM_DOMAIN` vars.
    // The kit reads it: a rejected read is "no identity", and an identity whose
    // email is unverified (`email_verified === false`) or malformed is refused
    // rather than trusted — the binding used to be taken at its word.
    const email: string | null = await identityFromBinding(
      accessCtx?.access ? { getIdentity: async () => (await accessCtx.access?.getIdentity()) ?? undefined } : undefined,
    );
    return email ?? AccessAuthService.verifyAccessJwt(request, teamDomain, policyAud);
  }

  public static async verifyAccessJwt(request: Request, teamDomain?: string, policyAud?: string): Promise<string> {
    const token = request.headers.get('cf-access-jwt-assertion');
    if (!token) {
      throw new UnauthorizedError('No Cloudflare Access JWT token provided in request headers.');
    }

    if (!teamDomain || !policyAud) {
      throw new UnauthorizedError('Missing required JWT verification configuration.');
    }

    let normalizedTeamDomainEnd: number = teamDomain.length;
    while (normalizedTeamDomainEnd > 0 && teamDomain.charAt(normalizedTeamDomainEnd - 1) === '/') {
      normalizedTeamDomainEnd -= 1;
    }
    const normalizedTeamDomain: string = teamDomain.slice(0, normalizedTeamDomainEnd);
    const normalizedPolicyAud: string = policyAud.trim();
    if (!normalizedPolicyAud) {
      throw new UnauthorizedError('Missing required JWT verification configuration.');
    }
    if (normalizedPolicyAud.includes(',')) {
      throw new UnauthorizedError('Multiple JWT audiences are not supported. Configure a single POLICY_AUD value.');
    }

    // Signature, issuer, audience and the email claim are the kit's
    // (`@rexezuge/http`): it refuses a token whose `email_verified` is `false`
    // and an `email` claim that is not a well-formed address, both of which this
    // verifier used to accept. It caches one JWKS fetcher per team domain.
    // Bypasses are off here — demo and dev are decided above, with this repo's
    // production guard — and no binding is passed, so a failure stays a failure.
    try {
      return await authenticateAccess(request, undefined, {
        bypassAllowed: false,
        teamDomain: normalizedTeamDomain,
        policyAud: normalizedPolicyAud,
      });
    } catch (error) {
      // The kit answers every rejection with one generic sentence; keep this
      // repo's message so the client learns nothing about the verifier's config.
      log.warn('JWT verification failed:', { error: error instanceof Error ? error.message : error });
      throw new UnauthorizedError('JWT verification failed.');
    }
  }
}
export { AccessAuthService };
export type { AccessAuthEnv, AccessIdentityContext };

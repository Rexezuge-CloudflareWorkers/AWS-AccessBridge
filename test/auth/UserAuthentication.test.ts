import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiApp } from '@rexezuge/http/hono';
import { ACCESS_JWT_HEADER, accessJwksFetch, forgeAccessJwt } from '@rexezuge/testing';
import { DEMO_USER_EMAIL, INTERNAL_USER_EMAIL_HEADER } from '@aws-access-bridge/shared/constants';
import { apiAuthentication, userAuthentication } from '@/middleware';

/**
 * Authentication, end to end through the kit: the tokens are really signed and the JWKS is really fetched (a stubbed
 * `fetch`), so `accessAuth` verifies exactly what production verifies. These replace the old `AccessAuthService` suites,
 * which tested a local wrapper around the same verifier.
 */
const TEAM = 'https://team.example.com';
const AUD = 'aud-123';

const identity = { resolveUserId: vi.fn<(email: string) => Promise<string | null>>() };
const tokenService = { authenticateWithPAT: vi.fn<(token: string, defer?: unknown) => Promise<string>>() };

vi.mock('@aws-access-bridge/backend-services/composition', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@aws-access-bridge/backend-services/composition')>();
  return {
    ...actual,
    getRequestScope: () => ({
      get: (token: symbol) =>
        token === actual.Tokens.UserIdentityService ? identity : token === actual.Tokens.TokenService ? tokenService : undefined,
    }),
  };
});

type TestEnv = Record<string, unknown>;

function app() {
  return createApiApp<Env>({
    auth: { '/user/*': userAuthentication(), '/api/*': apiAuthentication() },
    routes: (_app, { hono }) => {
      hono.get('/user/whoami', (c) => c.json({ email: c.get('AuthenticatedUserEmailAddress'), id: c.get('AuthenticatedUserId') }));
      hono.get('/api/whoami', (c) => c.json({ email: c.get('AuthenticatedUserEmailAddress'), id: c.get('AuthenticatedUserId') }));
    },
  });
}

async function call(
  path: string,
  env: TestEnv,
  headers: Record<string, string> = {},
  waitUntil: (promise: Promise<unknown>) => void = vi.fn(),
): Promise<Response> {
  return app().fetch(
    new Request(`https://app.example.com${path}`, { headers }),
    env as unknown as Env,
    {
      waitUntil,
      passThroughOnException: vi.fn(),
    } as unknown as ExecutionContext,
  );
}

const ACCESS_ENV: TestEnv = { TEAM_DOMAIN: TEAM, POLICY_AUD: AUD, ENVIRONMENT: 'production' };

async function withToken(claims: { email: string; emailVerified?: boolean; expiresInSeconds?: number }): Promise<Record<string, string>> {
  return { [ACCESS_JWT_HEADER]: await forgeAccessJwt({ ...claims, aud: AUD, teamDomain: TEAM }) };
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(vi.fn());
  vi.spyOn(console, 'debug').mockImplementation(vi.fn());
  vi.stubGlobal('fetch', accessJwksFetch(TEAM));
  identity.resolveUserId.mockReset().mockResolvedValue('usr_1');
  tokenService.authenticateWithPAT.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('/user/* Cloudflare Access', () => {
  it('accepts a verified token, lowercases the address and publishes the account id', async () => {
    const response = await call('/user/whoami', ACCESS_ENV, await withToken({ email: 'Alice@Example.com', emailVerified: true }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ email: 'alice@example.com', id: 'usr_1' });
    expect(identity.resolveUserId).toHaveBeenCalledWith('alice@example.com');
  });

  it('accepts a token that makes no email_verified claim (most identity providers)', async () => {
    const response = await call('/user/whoami', ACCESS_ENV, await withToken({ email: 'bob@example.com' }));
    expect(response.status).toBe(200);
  });

  it('refuses a token whose email Access marked unverified', async () => {
    const response = await call('/user/whoami', ACCESS_ENV, await withToken({ email: 'eve@example.com', emailVerified: false }));
    expect(response.status).toBe(401);
    expect(identity.resolveUserId).not.toHaveBeenCalled();
  });

  it.each(['not-an-email', 'two words@example.com', ''])('refuses the malformed address %j', async (email) => {
    const response = await call('/user/whoami', ACCESS_ENV, await withToken({ email }));
    expect(response.status).toBe(401);
  });

  it('refuses an expired token', async () => {
    const response = await call('/user/whoami', ACCESS_ENV, await withToken({ email: 'a@example.com', expiresInSeconds: -60 }));
    expect(response.status).toBe(401);
  });

  it('refuses a request with no token', async () => {
    expect((await call('/user/whoami', ACCESS_ENV)).status).toBe(401);
  });

  it('refuses a token for another audience', async () => {
    const response = await call('/user/whoami', { ...ACCESS_ENV, POLICY_AUD: 'someone-else' }, await withToken({ email: 'a@example.com' }));
    expect(response.status).toBe(401);
  });

  it('refuses several configured audiences rather than guessing one', async () => {
    const response = await call('/user/whoami', { ...ACCESS_ENV, POLICY_AUD: 'a,b' }, await withToken({ email: 'a@example.com' }));
    expect(response.status).toBe(401);
  });

  it('does not trust the Access email header', async () => {
    const response = await call('/user/whoami', ACCESS_ENV, { 'cf-access-authenticated-user-email': 'alice@example.com' });
    expect(response.status).toBe(401);
  });

  it('uses the platform-verified identity when the JWT variables are unset', async () => {
    const env = { ENVIRONMENT: 'production', ACCESS: { getIdentity: async () => ({ email: 'Carol@Example.com', emailVerified: true }) } };
    const response = await call('/user/whoami', env);
    expect(response.status).toBe(200);
    expect((await response.json()) as { email: string }).toMatchObject({ email: 'carol@example.com' });
  });

  it('refuses a platform identity that is unverified or has no email', async () => {
    expect(
      (await call('/user/whoami', { ACCESS: { getIdentity: async () => ({ email: 'a@example.com', emailVerified: false }) } })).status,
    ).toBe(401);
    expect((await call('/user/whoami', { ACCESS: { getIdentity: async () => ({}) } })).status).toBe(401);
    expect((await call('/user/whoami', {})).status).toBe(401);
  });

  it('answers with the demo user in demo mode, without a token', async () => {
    const response = await call('/user/whoami', { DEMO_MODE: 'true', ENVIRONMENT: 'production' });
    expect(response.status).toBe(200);
    expect((await response.json()) as { email: string }).toMatchObject({ email: DEMO_USER_EMAIL });
  });

  it('uses DEV_AUTH_EMAIL outside production', async () => {
    const response = await call('/user/whoami', { DEV_AUTH_EMAIL: 'dev@example.com', ENVIRONMENT: 'development' });
    expect(response.status).toBe(200);
    expect((await response.json()) as { email: string }).toMatchObject({ email: 'dev@example.com' });
  });

  it('fails every request closed when DEV_AUTH_EMAIL is set in production', async () => {
    const response = await call(
      '/user/whoami',
      { ...ACCESS_ENV, DEV_AUTH_EMAIL: 'dev@example.com' },
      await withToken({ email: 'a@example.com' }),
    );
    expect(response.status).toBe(500);
  });

  it('keeps an address with no account row signed in, keyed on the address, and never reaches another account', async () => {
    identity.resolveUserId.mockResolvedValue(null);
    const response = await call('/user/whoami', ACCESS_ENV, await withToken({ email: 'New@Example.com' }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ email: 'new@example.com', id: 'new@example.com' });
  });

  it('fails closed when the account cannot be resolved', async () => {
    identity.resolveUserId.mockRejectedValue(new Error('D1 down'));
    const response = await call('/user/whoami', ACCESS_ENV, await withToken({ email: 'a@example.com' }));
    expect(response.status).toBeGreaterThanOrEqual(500);
  });
});

describe('/api/* programmatic surface', () => {
  it('authenticates a Bearer personal access token', async () => {
    tokenService.authenticateWithPAT.mockResolvedValue('pat-owner@example.com');
    const response = await call('/api/whoami', {}, { Authorization: 'Bearer abc' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ email: 'pat-owner@example.com', id: 'usr_1' });
    expect(tokenService.authenticateWithPAT).toHaveBeenCalledWith('abc', expect.any(Function));
  });

  it('refuses an invalid token', async () => {
    tokenService.authenticateWithPAT.mockRejectedValue(Object.assign(new Error('bad'), { status: 401 }));
    expect((await call('/api/whoami', {}, { Authorization: 'Bearer nope' })).status).toBeGreaterThanOrEqual(401);
  });

  it('refuses a request with no credential', async () => {
    expect((await call('/api/whoami', {})).status).toBe(401);
  });

  it('trusts the internal email header only on a request that claims to be internal', async () => {
    const response = await call('/api/whoami', {}, { [INTERNAL_USER_EMAIL_HEADER]: 'self@example.com' });
    expect(response.status).toBe(200);
    expect((await response.json()) as { email: string }).toMatchObject({ email: 'self@example.com' });
  });

  it('answers with the demo user in demo mode', async () => {
    const response = await call('/api/whoami', { DEMO_MODE: 'true' });
    expect(response.status).toBe(200);
    expect((await response.json()) as { email: string }).toMatchObject({ email: DEMO_USER_EMAIL });
  });

  it('refuses an internal-looking request that carries no user email header', async () => {
    const response = await call('/api/whoami', {}, { 'x-internal-timestamp': '1' });
    expect(response.status).toBe(401);
  });

  it('detaches the token last-used write, and a failing write never rejects the request', async () => {
    const waited: Array<Promise<unknown>> = [];
    tokenService.authenticateWithPAT.mockImplementation(async (_token, defer?: unknown) => {
      (defer as (work: Promise<unknown>) => void)(Promise.reject(new Error('D1 down')));
      return 'owner@example.com';
    });
    const response = await call('/api/whoami', {}, { Authorization: 'Bearer abc' }, (promise) => void waited.push(promise));
    expect(response.status).toBe(200);
    expect(waited).toHaveLength(1);
    await expect(waited[0]).resolves.toBeUndefined();
  });
});

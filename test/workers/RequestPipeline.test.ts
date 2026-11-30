import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetRateLimitForTests } from '@rexezuge/testing';
import {
  INTERNAL_SIGNATURE_HEADER,
  INTERNAL_TIMESTAMP_HEADER,
  INTERNAL_USER_EMAIL_HEADER,
  SELF_WORKER_BASE_HOSTNAME,
} from '@aws-access-bridge/shared/constants';
import { AccessBridgeWorker } from '@/workers/AccessBridgeWorker';

/**
 * What the kit's request pipeline does for this worker, asserted through the real entrypoint: the guards that replaced
 * `RequestGuards.ts`, the HMAC check that runs before anything trusts an `x-internal-*` header, the IP limiter in front
 * of authentication, and `no-store`. Each of these is the kit's behaviour; what is pinned here is that this worker wired
 * it to the right paths with the right options.
 */
const ORIGIN = 'https://worker.example.com';

function session(): unknown {
  const statement = {
    bind: () => statement,
    first: async () => null,
    run: async () => ({ success: true }),
    all: async () => ({ results: [] }),
  };
  return { prepare: () => statement, withSession: () => session(), getBookmark: () => null };
}

function env(overrides: Record<string, unknown> = {}): CloudflareEnv {
  return { ACCESS_BRIDGE_DB: session(), DEMO_MODE: 'true', ...overrides } as unknown as CloudflareEnv;
}

async function call(path: string, init: RequestInit = {}, e: CloudflareEnv = env()): Promise<Response> {
  const ctx = { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as unknown as ExecutionContext;
  return new AccessBridgeWorker().fetch(new Request(`${ORIGIN}${path}`, init), e, ctx);
}

function json(body: unknown, headers: Record<string, string> = {}): RequestInit {
  return { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } };
}

beforeEach(() => {
  resetRateLimitForTests();
  vi.spyOn(console, 'warn').mockImplementation(vi.fn());
  vi.spyOn(console, 'error').mockImplementation(vi.fn());
});

describe('/user/* mutations', () => {
  it('refuses a mutation that carries neither Origin nor Referer (403)', async () => {
    const response = await call('/user/tokens', json({ name: 'ci' }));
    expect(response.status).toBe(403);
  });

  it('refuses a cross-origin mutation (403)', async () => {
    const response = await call('/user/tokens', json({ name: 'ci' }, { origin: 'https://evil.example.com' }));
    expect(response.status).toBe(403);
  });

  it('refuses a mutation the browser marked cross-site (403)', async () => {
    const response = await call('/user/tokens', json({ name: 'ci' }, { origin: ORIGIN, 'sec-fetch-site': 'cross-site' }));
    expect(response.status).toBe(403);
  });

  it('refuses a body that is not JSON with 415 (this guard answered 403 before the kit)', async () => {
    const response = await call('/user/tokens', {
      method: 'POST',
      body: 'name=ci',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: ORIGIN },
    });
    expect(response.status).toBe(415);
    expect(await response.json()).toMatchObject({ Exception: { Type: 'UnsupportedMediaType' } });
  });

  it('refuses a body over the 1 MiB ceiling (413)', async () => {
    const response = await call('/user/tokens', json({ name: 'x'.repeat(1_100_000) }, { origin: ORIGIN }));
    expect(response.status).toBe(413);
  });

  it('refuses a method outside the allow-list with the Allow header (405)', async () => {
    const response = await call('/user/me', { method: 'PROPFIND' });
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toContain('GET');
  });

  it('lets a same-origin JSON mutation reach the route', async () => {
    const response = await call('/user/me', { ...json({ preferredLanguage: 'xx' }, { origin: ORIGIN }), method: 'PUT' });
    // Past every guard and authentication; the route itself refuses the unsupported language.
    expect(response.status).toBe(400);
  });
});

describe('internal (HMAC) requests', () => {
  it('rejects a request wearing an internal header it cannot sign (401), on /api and /user alike', async () => {
    for (const path of ['/api/aws/federate', '/user/me']) {
      const response = await call(path, { headers: { [INTERNAL_USER_EMAIL_HEADER]: 'victim@example.com' } }, env({ DEMO_MODE: 'false' }));
      expect(response.status).toBe(401);
    }
  });

  it('rejects a request to the reserved self hostname with no signature (401)', async () => {
    const ctx = { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as unknown as ExecutionContext;
    const response = await new AccessBridgeWorker().fetch(
      new Request(`https://${SELF_WORKER_BASE_HOSTNAME}/api/aws/federate`),
      env({ DEMO_MODE: 'false' }),
      ctx,
    );
    expect(response.status).toBe(401);
  });

  it('rejects a signature with a stale timestamp (401)', async () => {
    const response = await call(
      '/api/aws/federate',
      {
        headers: {
          [INTERNAL_SIGNATURE_HEADER]: 'abc',
          [INTERNAL_TIMESTAMP_HEADER]: '1000000000000',
          [INTERNAL_USER_EMAIL_HEADER]: 'a@example.com',
        },
      },
      env({ DEMO_MODE: 'false' }),
    );
    expect(response.status).toBe(401);
  });
});

describe('/api/* throttling and caching', () => {
  it('answers 429 in the envelope when the native limiter is exhausted, before authentication runs', async () => {
    const limit = vi.fn().mockResolvedValue({ success: false });
    const response = await call('/api/aws/federate', {}, env({ AUTH_RATE_LIMITER: { limit } }));
    expect(response.status).toBe(429);
    expect(limit).toHaveBeenCalledWith({ key: expect.any(String) });
    expect(await response.json()).toMatchObject({ Exception: { Type: 'RateLimited' } });
  });

  it('answers a missing credential with 401, not a throttle, when the limiter allows it', async () => {
    const limit = vi.fn().mockResolvedValue({ success: true });
    const response = await call('/api/aws/federate', {}, env({ DEMO_MODE: 'false', AUTH_RATE_LIMITER: { limit } }));
    expect(response.status).toBe(401);
  });

  it.each(['/api/aws/federate', '/user/me', '/user/unknown', '/api/unknown'])('marks %s no-store, whatever it answers', async (path) => {
    const response = await call(path, {}, env({ DEMO_MODE: 'false' }));
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.get('x-request-id')).toBeTruthy();
  });
});

describe('routing and error reporting', () => {
  it('redirects the legacy admin sub-pages, keeping path and query', async () => {
    const response = await call('/admin/teams?x=1');
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('/user/app/admin/teams?x=1');
  });

  it('redirects GET /user ahead of authentication, so a signed-out browser reaches the login flow', async () => {
    const response = await call('/user?a=b', {}, env({ DEMO_MODE: 'false' }));
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('/user/?a=b');
  });

  it('does not redirect a mutation of /user: the guards answer it', async () => {
    // Without an Origin the origin guard refuses it; with one it passes the guards, skips the redirect and meets authentication.
    expect((await call('/user', json({}, {}), env({ DEMO_MODE: 'false' }))).status).toBe(403);
    expect((await call('/user', json({}, { origin: ORIGIN }), env({ DEMO_MODE: 'false' }))).status).toBe(401);
  });

  it('masks a server fault in the envelope and reports it through the redacting logger', async () => {
    const broken = {
      withSession: () => ({
        getBookmark: () => null,
        prepare: () => ({
          bind: () => ({
            first: () => Promise.reject(new Error('D1 exploded: secret-table')),
            all: () => Promise.reject(new Error('x')),
            run: () => Promise.reject(new Error('x')),
          }),
        }),
      }),
      prepare: () => ({}),
    };
    const response = await call('/user/me', {}, env({ ACCESS_BRIDGE_DB: broken }));
    expect(response.status).toBeGreaterThanOrEqual(500);
    const body = JSON.stringify(await response.json());
    expect(body).not.toContain('secret-table');
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Responding with a'));
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiApp } from '@rexezuge/http/hono';
import type { FamilyContext } from '@rexezuge/http/hono';
import {
  CF_CONNECTING_IP_HEADER,
  CF_RAY_HEADER,
  API_WORKER_BASE_HOSTNAME,
  FORWARDED_FOR_HEADER,
} from '@aws-access-bridge/shared/constants';

const { auditLogCreateSpy, auditLogConstructorSpy, waitUntilSpy } = vi.hoisted(() => {
  return {
    auditLogCreateSpy: vi.fn(),
    auditLogConstructorSpy: vi.fn(),
    waitUntilSpy: vi.fn(),
  };
});

vi.mock('@aws-access-bridge/backend-data/dao/AuditLogDAO', () => {
  class MockAuditLogDAO {
    constructor(database: unknown) {
      auditLogConstructorSpy(database);
    }

    create = auditLogCreateSpy;
  }

  return {
    AuditLogDAO: MockAuditLogDAO,
  };
});

import { activityAudit } from '@/middleware';

type Handler = (c: FamilyContext<Env>) => Response | Promise<Response>;

/**
 * The audit hook mounted as the kit mounts it (`beforeAuth`), over routes the test registers, so the status it records is
 * the one the real error boundary answers.
 */
function newApp(): {
  get(path: string, handler: Handler): void;
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response>;
} {
  const routes: Array<[string, Handler]> = [];
  return {
    get: (path, handler) => void routes.push([path, handler]),
    fetch: async (request, env, ctx) =>
      createApiApp<Env>({
        hooks: { beforeAuth: [{ path: '*', handler: activityAudit() }] },
        routes: (_app, { hono }) => {
          for (const [path, handler] of routes) hono.get(path, handler);
        },
      }).fetch(request, env, ctx),
  };
}

function createExecutionContext(): ExecutionContext {
  return {
    waitUntil: waitUntilSpy,
    passThroughOnException: vi.fn(),
  } as unknown as ExecutionContext;
}

/**
 * A `D1Result`, built rather than cast: the type requires `meta` alongside `results`
 * and `success`, so an object missing `meta` is not a result at all.
 */
function d1Result<T>(results: T[]): D1Result<T> {
  return {
    success: true,
    results,
    meta: {
      duration: 0,
      size_after: 0,
      rows_read: 0,
      rows_written: 0,
      last_row_id: 0,
      changed_db: false,
      changes: 0,
    },
  };
}

/**
 * A D1 session double.
 *
 * This was `{ mock: true } as D1DatabaseSession`, which does not typecheck — the two
 * types do not overlap — and the failure cascaded into nine "no overload matches"
 * errors on every subsequent `app.request(...)`, so one dishonest stub was reported as
 * ten unrelated ones.
 *
 * The middlewares under test never query D1, so the members are present but empty,
 * and the cast is explicit rather than inherited from a structural mismatch. The
 * alternative — hand-writing `D1PreparedStatement`'s overloads for `first` and `raw`,
 * which differ only in a `columnNames` discriminant — is a lot of ceremony for a stub
 * that is never exercised, and a *partial* attempt at it is worse: it claims members
 * `D1DatabaseSession` does not have in this platform build. A query reaching this
 * returns the empty result, which is the right answer for a double and fails loudly
 * enough in a test that expected rows.
 */
function d1Session(): D1DatabaseSession {
  const empty = () => d1Result<Record<string, unknown>>([]);
  return {
    prepare: () => ({
      bind: () => {},
      first: async () => null,
      run: empty,
      all: empty,
      raw: async () => [],
    }),
    batch: async () => [empty()],
    getBookmark: () => null,
  } as unknown as D1DatabaseSession;
}

function createEnv(overrides: Partial<Env> = {}): Env {
  return {
    ACCESS_BRIDGE_DB: d1Session(),
    DEMO_MODE: 'false',
    TEAM_DOMAIN: 'https://team.example.com',
    POLICY_AUD: 'policy-aud',
    ...overrides,
  } as Env;
}

function withCloudflareMetadata(request: Request): Request {
  Object.defineProperty(request, 'cf', {
    value: { colo: 'SFO' },
    configurable: true,
  });
  return request;
}

describe('activityAudit hook', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    auditLogCreateSpy.mockReset();
    auditLogCreateSpy.mockResolvedValue(undefined);
    auditLogConstructorSpy.mockReset();
    waitUntilSpy.mockReset();
  });

  describe('records', () => {
    it('writes an audit log entry with the authenticated user and response status', async () => {
      const app = newApp();
      app.get('/api/test', async (c) => {
        c.set('AuthenticatedUserEmailAddress', 'user@example.com');
        return c.json({ ok: true }, 201);
      });

      const env = createEnv();
      const response: Response = await app.fetch(
        new Request('https://worker.example.com/api/test', {
          headers: {
            [CF_CONNECTING_IP_HEADER]: '203.0.113.10',
            'User-Agent': 'Vitest',
          },
        }),
        env,
        createExecutionContext(),
      );

      expect(response.status).toBe(201);
      // **Identity**, not shape. This asserted `{ mock: true }` — the double's
      // *contents* — so replacing those members broke a test that was never about
      // them, which is the failure mode of pinning an assertion to a fake's shape
      // rather than to its identity. The claim is "the DAO was handed the session this
      // app was configured with", so that is what is asserted.
      expect(auditLogConstructorSpy).toHaveBeenCalledWith(env.ACCESS_BRIDGE_DB);
      expect(auditLogCreateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          userEmail: 'user@example.com',
          action: 'GET:/api/test',
          method: 'GET',
          path: '/api/test',
          statusCode: 201,
          ipAddress: '203.0.113.10',
          userAgent: 'Vitest',
          userId: null,
        }),
      );
      expect(waitUntilSpy).toHaveBeenCalledTimes(1);
    });

    it('uses the first forwarded-for address for trusted Pages proxy audit logs', async () => {
      const app = newApp();
      app.get('/api/test', async (c) => {
        c.set('AuthenticatedUserEmailAddress', 'user@example.com');
        return c.json({ ok: true });
      });

      const response: Response = await app.fetch(
        withCloudflareMetadata(
          new Request(`https://${API_WORKER_BASE_HOSTNAME}/api/test`, {
            headers: {
              [CF_CONNECTING_IP_HEADER]: '192.0.2.10',
              [CF_RAY_HEADER]: 'test-ray',
              [FORWARDED_FOR_HEADER]: '203.0.113.10, 198.51.100.8',
            },
          }),
        ),
        createEnv(),
        createExecutionContext(),
      );

      expect(response.status).toBe(200);
      expect(auditLogCreateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          userEmail: 'user@example.com',
          action: 'GET:/api/test',
          method: 'GET',
          path: '/api/test',
          statusCode: 200,
          ipAddress: '203.0.113.10',
          userAgent: undefined,
          userId: null,
        }),
      );
    });

    it('ignores spoofed forwarded-for headers for direct audit logs', async () => {
      const app = newApp();
      app.get('/api/test', async (c) => {
        c.set('AuthenticatedUserEmailAddress', 'user@example.com');
        return c.json({ ok: true });
      });

      const response: Response = await app.fetch(
        withCloudflareMetadata(
          new Request('https://worker.example.com/api/test', {
            headers: {
              [CF_CONNECTING_IP_HEADER]: '192.0.2.10',
              [CF_RAY_HEADER]: 'test-ray',
              [FORWARDED_FOR_HEADER]: '203.0.113.10',
            },
          }),
        ),
        createEnv(),
        createExecutionContext(),
      );

      expect(response.status).toBe(200);
      expect(auditLogCreateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          userEmail: 'user@example.com',
          action: 'GET:/api/test',
          method: 'GET',
          path: '/api/test',
          statusCode: 200,
          ipAddress: '192.0.2.10',
          userAgent: undefined,
          userId: null,
        }),
      );
    });

    it('records the entry without an account id when the account cannot be resolved', async () => {
      const app = newApp();
      app.get('/api/test', async (c) => {
        c.set('AuthenticatedUserEmailAddress', 'user@example.com');
        return c.json({ ok: true });
      });
      const broken = {
        ...createEnv(),
        ACCESS_BRIDGE_DB: {
          prepare: () => {
            throw new Error('D1 down');
          },
        },
      } as unknown as Env;

      const response: Response = await app.fetch(new Request('https://worker.example.com/api/test'), broken, createExecutionContext());

      expect(response.status).toBe(200);
      expect(auditLogCreateSpy).toHaveBeenCalledWith(expect.objectContaining({ userEmail: 'user@example.com', userId: null }));
    });

    it('writes no audit entry for an unauthenticated 401', async () => {
      const app = newApp();
      app.get('/api/test', async (c) => {
        return c.json(
          {
            Exception: {
              Type: 'Unauthorized',
              Message: 'Missing auth',
            },
          },
          401,
        );
      });

      const response: Response = await app.fetch(new Request('https://worker.example.com/api/test'), createEnv(), createExecutionContext());

      expect(response.status).toBe(401);
      // An unauthenticated 401 writes no audit row. Recording every one of them
      // let an unauthenticated caller fill the table with attacker-controlled
      // path/user-agent values — a write amplification path with no principal.
      expect(auditLogCreateSpy).not.toHaveBeenCalled();
      expect(waitUntilSpy).not.toHaveBeenCalled();
    });

    /**
     * Regression guard on the `finally` that skips an unauthenticated 401.
     *
     * The skip used to be an early `return` from inside the `finally`, and a
     * `return` there discards any exception the `catch` had just re-threw, so a
     * downstream fault reaching `next()` as a rejection would have become a 200:
     * the audit skip hiding a real failure behind a successful-looking response.
     * The skip is now a guard *before* the write.
     *
     * Hono absorbs a handler's throw and renders it before this middleware sees
     * it, so the observable property is that a failing request stays failing.
     */
    it('never turns a failing request into a success while skipping the audit write', async () => {
      const app = newApp();
      vi.spyOn(console, 'error').mockImplementation(() => {});
      app.get('/api/test', () => {
        throw Object.assign(new Error('upstream exploded'), { status: 401 });
      });

      const response: Response = await app.fetch(new Request('https://worker.example.com/api/test'), createEnv(), createExecutionContext());

      expect(response.status).not.toBe(200);
      expect(response.status).toBeGreaterThanOrEqual(400);
      // The middleware saw a non-401 status, so this one *is* recorded — a 500 is
      // exactly what an audit trail exists for.
      expect(auditLogCreateSpy).toHaveBeenCalled();
    });

    it('hands waitUntil a promise that never rejects, and logs the failure', async () => {
      // Regression guard: `waitUntil` returns void, so the audit promise was
      // detached and a rejection escaped as an unhandled rejection in the
      // runtime. The surrounding try/catch could never see it, so the named
      // warning could never fire. The promise handed to waitUntil must now
      // already carry its own rejection handler.
      auditLogCreateSpy.mockRejectedValue(new Error('D1 unavailable'));

      const app = newApp();
      app.get('/api/test', async (c) => {
        c.set('AuthenticatedUserEmailAddress', 'user@example.com');
        return c.json({ ok: true });
      });

      const response: Response = await app.fetch(new Request('https://worker.example.com/api/test'), createEnv(), createExecutionContext());
      expect(response.status).toBe(200);

      const handedToWaitUntil = waitUntilSpy.mock.calls[0][0] as Promise<unknown>;
      expect(handedToWaitUntil).toBeInstanceOf(Promise);
      await expect(handedToWaitUntil).resolves.toBeUndefined();
    });

    it('still serves the response when the audit event cannot be built', async () => {
      auditLogConstructorSpy.mockImplementation(() => {
        throw new Error('no database binding');
      });

      const app = newApp();
      app.get('/api/test', async (c) => {
        c.set('AuthenticatedUserEmailAddress', 'user@example.com');
        return c.json({ ok: true });
      });

      const response: Response = await app.fetch(new Request('https://worker.example.com/api/test'), createEnv(), createExecutionContext());
      // Auditing is best-effort and must never break the request it describes.
      expect(response.status).toBe(200);
    });

    it('audits a failed request with a 5xx status and does not swallow the error', async () => {
      const app = newApp();
      app.get('/api/test', () => Promise.reject(new Error('boom')));

      const response: Response = await app.fetch(new Request('https://worker.example.com/api/test'), createEnv(), createExecutionContext());
      expect(response.status).toBe(500);
      // The failure must still be recorded; auditing a failed request matters
      // more than auditing a successful one.
      const recorded: { statusCode: number } = auditLogCreateSpy.mock.calls[0][0];
      expect(recorded.statusCode).toBeGreaterThanOrEqual(500);
      expect(auditLogCreateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          userEmail: 'unknown',
          action: 'GET:/api/test',
          method: 'GET',
          path: '/api/test',
          ipAddress: undefined,
          userAgent: undefined,
          userId: null,
        }),
      );
    });
  });
});

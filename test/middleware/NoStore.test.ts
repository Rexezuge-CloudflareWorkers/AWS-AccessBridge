import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MiddlewareHandlers } from '@/middleware/MiddlewareHandlers';
import { AccessBridgeWorker } from '@/workers/AccessBridgeWorker';

interface RecordedHeader {
  name: string;
  value: string;
}

/**
 * `/user/*` and `/api/*` responses carry AWS `SecretAccessKey`/`SessionToken`, a
 * 15-minute pre-authenticated console URL, and account and audit data. Without an
 * explicit `Cache-Control` an intermediary or the browser back/forward cache can
 * replay any of it after the request that produced it.
 */
/**
 * The middleware double, and the headers it recorded.
 *
 * `fetch` resolves **`void`**, not a `Response`. `noStore` is a header-setting
 * middleware: it records a header and awaits `next()`, and there is no response here to
 * return. The declared `Promise<Response>` was fiction, which is why the implementation
 * was reported as an error on its own return statement. Nothing reads a response from
 * this double — the assertion is on `headers` — so the honest signature is the real one.
 */
function createApp(): { app: { fetch: (request: Request, env: unknown, ctx: unknown) => Promise<void> }; headers: RecordedHeader[] } {
  const headers: RecordedHeader[] = [];
  const app = {
    fetch: async (request: Request, env: unknown, ctx: unknown): Promise<void> => {
      const noStore = MiddlewareHandlers.noStore();
      return noStore(
        {
          req: { url: request.url, header: (name: string) => request.headers.get(name) ?? undefined },
          env,
          executionCtx: ctx,
          header: (name: string, value: string) => {
            headers.push({ name, value });
          },
        } as never,
        async () => {},
      );
    },
  };
  return { app, headers };
}

/**
 * `ExecutionContext`, not `unknown`.
 *
 * Declared `unknown`, which is assignable to nothing — so it only typechecked while the
 * surrounding call sites were themselves mistyped. Correcting the env cast on those
 * exposed it here: `unknown` is not an `ExecutionContext`. The two members below are the
 * ones the Worker runtime actually attaches, and the cast is where a test double earns
 * it.
 */
function createExecutionContext(): ExecutionContext {
  return { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as unknown as ExecutionContext;
}

function createRouteDb(): unknown {
  const chain = {
    bind: () => ({
      run: async () => ({ success: true }),
      first: async () => null,
      all: async () => ({ results: [] }),
    }),
  };
  return { withSession: () => createRouteDb(), prepare: () => chain };
}

describe('MiddlewareHandlers.noStore', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ['Cache-Control', 'no-store, max-age=0'],
    ['Pragma', 'no-cache'],
  ])('sets %s', async (name, value) => {
    const { app, headers } = createApp();
    await app.fetch(new Request('https://worker.example.com/api/test'), { DEMO_MODE: 'true' }, createExecutionContext());
    expect(headers).toContainEqual({ name, value });
  });

  it('sets every header after the route has produced a response', async () => {
    // Ordering is the property under test, not the count: the middleware runs at
    // the outermost point of the chain and must not touch the response before
    // `next()` has produced one. Asserting a count would pin the kit's header set
    // into this test, so a baseline added upstream reads as a failure here.
    const order: string[] = [];
    await MiddlewareHandlers.noStore()(
      {
        header: () => {
          order.push('header');
        },
      } as never,
      async () => {
        order.push('next');
      },
    );
    expect(order[0]).toBe('next');
    expect(order.length).toBeGreaterThan(2);
    expect(order.slice(1).every((entry) => entry === 'header')).toBe(true);
  });

  it('still sets the headers when a later handler returns without calling next', async () => {
    // The reason it is registered first: an authentication failure returns its
    // JSON directly rather than calling `next()`, so a middleware placed after
    // the auth handlers would never run on that path.
    const headers: RecordedHeader[] = [];
    await MiddlewareHandlers.noStore()(
      {
        header: (name: string, value: string) => {
          headers.push({ name, value });
        },
      } as never,
      async () => {},
    );
    // Presence rather than order: the baseline security headers are applied
    // first and the no-cache pair last, and only the latter is this middleware's
    // own contribution.
    const names = headers.map((entry) => entry.name);
    expect(names).toContain('Cache-Control');
    expect(names).toContain('Pragma');
    expect(names.indexOf('Cache-Control')).toBeGreaterThan(names.indexOf('X-Content-Type-Options'));
  });
});

describe('AccessBridgeWorker cache headers', () => {
  it('marks an /api/* response no-store through the real middleware chain', async () => {
    // Proves the header reaches a caller through the assembled app, rather than
    // only that `noStore` sets it in isolation.
    const worker = new AccessBridgeWorker();
    const response: Response = await worker.fetch(
      new Request('https://worker.example.com/api/aws/assume-role', {
        method: 'POST',
        headers: { Authorization: 'Bearer test-token' },
        body: JSON.stringify({ principalArn: 'arn:aws:iam::123456789012:role/Dev' }),
      }),
      { ACCESS_BRIDGE_DB: createRouteDb(), DEV_AUTH_EMAIL: 'dev@example.com' } as unknown as CloudflareEnv,
      createExecutionContext(),
    );
    expect(response.headers.get('Cache-Control')).toBe('no-store, max-age=0');
    expect(response.headers.get('Pragma')).toBe('no-cache');
  });

  it('marks an /user/* response no-store', async () => {
    const worker = new AccessBridgeWorker();
    const response: Response = await worker.fetch(
      new Request('https://worker.example.com/user/me', { headers: { Authorization: 'Bearer test-token' } }),
      { ACCESS_BRIDGE_DB: createRouteDb(), DEV_AUTH_EMAIL: 'dev@example.com' } as unknown as CloudflareEnv,
      createExecutionContext(),
    );
    expect(response.headers.get('Cache-Control')).toBe('no-store, max-age=0');
  });
});

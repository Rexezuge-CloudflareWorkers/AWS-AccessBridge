import { vi } from 'vitest';
import { errorResponseFromUnknown } from '@rexezuge/http';
import type { ActivityContext, IEnv } from '@/endpoints/IActivityAPIRoute';

interface RouteContextOptions {
  body?: unknown;
  url?: string;
  method?: string;
  email?: string;
  env?: Record<string, unknown>;
}

function createRouteContext<TEnv extends IEnv>(options?: RouteContextOptions): ActivityContext<TEnv> {
  const { body = {}, url = 'https://example.com/user/test', method = 'GET', email = 'user@example.com', env = {} } = options ?? {};
  const statement = {
    bind: () => statement,
    first: async () => null,
    run: async () => ({ success: true, results: [], meta: {} }),
    all: async () => ({ success: true, results: [], meta: {} }),
    raw: async () => [],
  };
  const database = {
    prepare: () => statement,
    batch: async () => [],
    withSession: () => database,
  };
  const raw = new Request(url, method === 'GET' || method === 'HEAD' ? { method } : { method, body: JSON.stringify(body) });
  return {
    req: {
      json: async () => body,
      raw,
      method,
      url,
      header: () => {},
    },
    env: {
      ACCESS_BRIDGE_DB: database,
      ...env,
    },
    get: vi.fn().mockReturnValue(email),
    header: vi.fn(),
    status: vi.fn(),
    json: vi.fn((value: unknown) => value),
    body: vi.fn((value: unknown) => value),
  } as unknown as ActivityContext<TEnv>;
}

/**
 * Run a route the way the worker does: the route throws, the kit's error boundary answers. Routes no longer map their
 * own errors, so a suite that asserts the wire response routes the rejection through the same mapper (`onError` uses it).
 */
async function handleRoute(route: { handle(c: never): unknown }, c: unknown): Promise<unknown> {
  try {
    return await route.handle(c as never);
  } catch (error: unknown) {
    const context = c as { json(body: unknown, status?: number, headers?: Record<string, string>): Response };
    return errorResponseFromUnknown(error, (body, status, headers) =>
      headers === undefined || Object.keys(headers).length === 0 ? context.json(body, status) : context.json(body, status, headers),
    );
  }
}

export { createRouteContext, handleRoute };
export type { RouteContextOptions };

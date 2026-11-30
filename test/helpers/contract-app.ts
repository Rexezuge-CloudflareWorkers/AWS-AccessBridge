import { vi } from 'vitest';
import { createApiApp } from '@rexezuge/http/hono';
import { registerUserRoutes } from '@/routes/userRoutes';
import { serviceEnv } from './service-env';

/**
 * The contract-registered routes behind a stand-in authenticator: the real kit app (envelope, validation, fail-closed
 * contract auth) with the sign-in already decided, so a suite exercises the handler and its services over mocked DAOs.
 */
export function contractApp(
  email: string = 'user@example.com',
  userId: string | undefined = 'usr_test',
): {
  call(path: string, init?: { method?: string; body?: unknown; env?: object }): Promise<Response>;
} {
  const app = createApiApp<Env>({
    auth: {
      '/user/*': async (c, next) => {
        if (userId !== undefined) c.set('AuthenticatedUserId', userId);
        c.set('AuthenticatedUserEmailAddress', email);
        await next();
      },
    },
    routes: (router) => registerUserRoutes(router),
  });
  return {
    call: (path, init = {}) => {
      const method = init.method ?? 'GET';
      const mutating = method !== 'GET';
      return Promise.resolve(
        app.fetch(
          new Request(`https://app.example.com${path}`, {
            method,
            headers: mutating ? { 'content-type': 'application/json', origin: 'https://app.example.com' } : {},
            body: init.body === undefined ? undefined : JSON.stringify(init.body),
          }),
          { ...serviceEnv(), ...init.env } as unknown as Env,
          { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as unknown as ExecutionContext,
        ),
      );
    },
  };
}

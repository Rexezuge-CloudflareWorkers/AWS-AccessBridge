import { createApiClient, createContractClient } from '@rexezuge/web';
import type { ApiClient, FetchFn } from '@rexezuge/web';
import { ServiceError } from '@rexezuge/errors';
import { tokenContract, userContract } from '@aws-access-bridge/contracts';

/**
 * Same-origin API. Every endpoint the SPA calls lives under `/user`, so relative paths keep the Access session and the
 * browser sends the `Origin` header the worker's origin guard requires on a mutation. The kit client also round-trips
 * the `x-d1-bookmark` header, which is what gives the SPA read-your-writes.
 *
 * `api` holds the contract clients for the endpoints already on `@aws-access-bridge/contracts` (`/user/me` and the
 * personal access tokens). `apiClient.request` is the same transport for the endpoints still hand-typed in the services
 * (`docs/agents/contracts-todo.md`).
 *
 * The client is built over a `fetch` passed in, so a test drives it with a fake transport; the arrow below defers the
 * global lookup to call time, so a test that stubs `globalThis.fetch` after import still intercepts every request.
 */
function createClients(fetchFn: FetchFn): {
  apiClient: ApiClient;
  api: {
    user: ReturnType<typeof createContractClient<typeof userContract>>;
    tokens: ReturnType<typeof createContractClient<typeof tokenContract>>;
  };
} {
  const client = createApiClient(fetchFn, { credentials: 'same-origin' });
  return {
    apiClient: client,
    api: {
      user: createContractClient(userContract, { apiClient: client }),
      tokens: createContractClient(tokenContract, { apiClient: client }),
    },
  };
}

const { apiClient, api } = createClients((input, init) => fetch(input, init));

async function apiRequest<T>(url: string, options?: { method?: string; body?: unknown }): Promise<T> {
  return apiClient.request<T>(url, options);
}

function isUnauthorized(error: unknown): boolean {
  return error instanceof ServiceError && error.status === 401;
}

export { api, apiClient, apiRequest, createClients, isUnauthorized };

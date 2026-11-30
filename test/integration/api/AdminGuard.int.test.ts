import { describe, expect, it, beforeAll } from 'vitest';
import { env, SELF } from 'cloudflare:test';
import { applyMigrations } from '../helpers/migrations';

// The origin guard refuses a `/user/*` mutation with no Origin (the worker is reached same-origin by the SPA).
const ORIGIN = 'http://localhost';

// Offline-safe guard matrix: test@example.com is not a super-admin
// (see UserMe.int.test.ts), so every /user/admin/* route must 403
// (`IAdminActivityAPIRoute` throws `ForbiddenError`) before touching
// D1/KV/AWS. The caller is authenticated — Cloudflare Access established who they
// are — they merely lack the role, which is what every `/user/admin/*` OpenAPI
// document already declares. Bodies are valid so validation passes and the guard
// is what rejects. /api/* without any credentials must 401: there the caller is
// genuinely unauthenticated.
describe('Admin guard + programmatic auth matrix', () => {
  beforeAll(async () => {
    await applyMigrations(env.ACCESS_BRIDGE_DB);
  });

  const adminCalls: Array<{ method: string; path: string; body?: unknown }> = [
    { method: 'GET', path: '/user/admin/audit-logs' },
    {
      method: 'POST',
      path: '/user/admin/credentials',
      body: { principalArn: 'arn:aws:iam::123456789012:role/Dev', accessKeyId: 'AKIA', secretAccessKey: 'SK' },
    },
    { method: 'POST', path: '/user/admin/access', body: { awsAccountId: '123456789012', roleName: 'Dev' } },
    { method: 'GET', path: '/user/admin/teams' },
    { method: 'POST', path: '/user/admin/team', body: { teamName: 'int-team' } },
    {
      method: 'POST',
      path: '/user/admin/collection/config',
      body: { principalArn: 'arn:aws:iam::123456789012:role/Dev', collectionTypes: ['cost'] },
    },
    { method: 'POST', path: '/user/admin/costs/alerts', body: { awsAccountId: '123456789012', thresholdAmount: 10 } },
    { method: 'POST', path: '/user/admin/maintenance/cleanup-orphaned', body: {} },
    { method: 'GET', path: '/user/admin/maintenance/task-runs' },
  ];

  for (const call of adminCalls) {
    it(`403s non-super-admin ${call.method} ${call.path}`, async () => {
      const response: Response = await SELF.fetch(`http://localhost${call.path}`, {
        method: call.method,
        headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
        body: call.body ? JSON.stringify(call.body) : undefined,
      });
      expect(response.status).toBe(403);
      // `ForbiddenError.type` is the wire name: 'Forbidden'.
      await expect(response.json()).resolves.toMatchObject({ Exception: { Type: 'Forbidden' } });
    });
  }

  it('401s programmatic assume-role without credentials', async () => {
    const response: Response = await SELF.fetch('http://localhost/api/aws/assume-role', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(response.status).toBe(401);
  });

  it('401s programmatic console without credentials', async () => {
    const response: Response = await SELF.fetch('http://localhost/api/aws/console', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(response.status).toBe(401);
  });

  it('401s programmatic federate without credentials', async () => {
    const response: Response = await SELF.fetch('http://localhost/api/aws/federate', { method: 'GET' });
    expect(response.status).toBe(401);
  });
});

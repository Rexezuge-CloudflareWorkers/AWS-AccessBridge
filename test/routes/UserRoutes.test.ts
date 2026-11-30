import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ListAssumablesRoute } from '@/endpoints/user/assumables/GET';
import { SearchAccountsRoute } from '@/endpoints/user/assumables/search/GET';
import { HideRoleRoute } from '@/endpoints/user/assumable/hidden/POST';
import { UnhideRoleRoute } from '@/endpoints/user/assumable/hidden/DELETE';
import { FavoriteAccountRoute } from '@/endpoints/user/favorites/POST';
import { UnfavoriteAccountRoute } from '@/endpoints/user/favorites/DELETE';
import { AssumableRolesDAO } from '@aws-access-bridge/backend-data/dao/AssumableRolesDAO';
import { UserFavoriteAccountsDAO } from '@aws-access-bridge/backend-data/dao/UserFavoriteAccountsDAO';
import { AwsAccountsDAO } from '@aws-access-bridge/backend-data/dao/AwsAccountsDAO';
import { UserAccessTokenDAO } from '@aws-access-bridge/backend-data/dao/UserAccessTokenDAO';
import { UserMetadataDAO } from '@aws-access-bridge/backend-data/dao/UserMetadataDAO';
import { createRouteContext, handleRoute } from '../helpers/route-context';
import { contractApp } from '../helpers/contract-app';

vi.mock('@aws-access-bridge/backend-data/dao/AssumableRolesDAO');
vi.mock('@aws-access-bridge/backend-data/dao/UserFavoriteAccountsDAO');
vi.mock('@aws-access-bridge/backend-data/dao/AwsAccountsDAO');
vi.mock('@aws-access-bridge/backend-data/dao/UserAccessTokenDAO');
vi.mock('@aws-access-bridge/backend-data/dao/UserMetadataDAO');
// Migration 0032: account resolution consults the address registry before the
// anchor, so this suite stubs `UserEmailDAO` alongside `UserMetadataDAO`. The
// automock resolves undefined, which `UserIdentityService` reads as "no
// registry row" and falls through to the anchor - the pre-0032 path these
// route tests already assume.
vi.mock('@aws-access-bridge/backend-data/dao/UserEmailDAO');

describe('user profile routes (contract)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('GET /user/me returns identity with language preference', async () => {
    vi.mocked(UserMetadataDAO.prototype.isSuperAdmin).mockResolvedValue(false);
    vi.mocked(UserMetadataDAO.prototype.getPreferredLanguage).mockResolvedValue('de');
    const response = await contractApp().call('/user/me');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ email: 'user@example.com', isSuperAdmin: false, demoMode: false, preferredLanguage: 'de' });
  });

  it('PUT /user/me stores the language preference', async () => {
    const response = await contractApp().call('/user/me', { method: 'PUT', body: { preferredLanguage: 'ja' } });
    expect(UserMetadataDAO.prototype.updatePreferredLanguage).toHaveBeenCalledWith('user@example.com', 'ja');
    expect(await response.json()).toEqual({ success: true, preferredLanguage: 'ja' });
  });

});

describe('assumables routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('GET /user/assumables lists roles with totals', async () => {
    vi.mocked(AssumableRolesDAO.prototype.getTotalAccountsCount).mockResolvedValue(2);
    vi.mocked(AssumableRolesDAO.prototype.getAllRolesByOwner).mockResolvedValue({
      '123456789012': { roles: ['Dev'], nickname: 'dev', favorite: false },
    });
    const c = createRouteContext({ url: 'https://example.com/user/assumables?limit=10&offset=0' });
    await handleRoute(new ListAssumablesRoute({} as never), c);
    expect(c.json).toHaveBeenCalledWith(expect.objectContaining({ totalAccounts: 2 }));
  });

  it('GET /user/assumables/search requires a query', async () => {
    const c = createRouteContext({ url: 'https://example.com/user/assumables/search' });
    await handleRoute(new SearchAccountsRoute({} as never), c);
    expect(c.json).toHaveBeenCalledWith(expect.objectContaining({ Exception: expect.objectContaining({ Type: 'BadRequest' }) }), 400);
  });

  it('GET /user/assumables/search returns matches', async () => {
    vi.mocked(AssumableRolesDAO.prototype.searchAccountsByQuery).mockResolvedValue({
      '123456789012': { roles: ['Dev'], nickname: 'dev', favorite: true },
    });
    const c = createRouteContext({ url: 'https://example.com/user/assumables/search?q=dev' });
    await handleRoute(new SearchAccountsRoute({} as never), c);
    expect(c.json).toHaveBeenCalledWith(expect.objectContaining({ '123456789012': expect.anything() }));
  });

  it('POST /user/assumable/hidden hides roles after access check', async () => {
    vi.mocked(AssumableRolesDAO.prototype.verifyUserHasAccessToRole).mockResolvedValue(undefined);
    vi.mocked(AssumableRolesDAO.prototype.hideRole).mockResolvedValue(undefined);
    const c = createRouteContext({ method: 'POST', body: { awsAccountId: '123456789012', roleName: 'Dev' } });
    await handleRoute(new HideRoleRoute({} as never), c);
    expect(AssumableRolesDAO.prototype.hideRole).toHaveBeenCalledWith(
      { userId: null, anchorEmail: 'user@example.com' },
      '123456789012',
      'Dev',
    );
    expect(c.json).toHaveBeenCalledWith({ success: true });
  });

  it('DELETE /user/assumable/hidden unhides roles', async () => {
    vi.mocked(AssumableRolesDAO.prototype.verifyUserHasAccessToRole).mockResolvedValue(undefined);
    vi.mocked(AssumableRolesDAO.prototype.unhideRole).mockResolvedValue(undefined);
    const c = createRouteContext({ method: 'POST', body: { awsAccountId: '123456789012', roleName: 'Dev' } });
    await handleRoute(new UnhideRoleRoute({} as never), c);
    expect(c.json).toHaveBeenCalledWith({ success: true });
  });
});

describe('favorites routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('POST /user/favorites requires a grant and then favorites the account', async () => {
    vi.mocked(AwsAccountsDAO.prototype.ensureAccountExists).mockResolvedValue(undefined);
    vi.mocked(AssumableRolesDAO.prototype.getRolesByUserAndAccount).mockResolvedValue(['Dev']);
    vi.mocked(UserFavoriteAccountsDAO.prototype.favoriteAccount).mockResolvedValue(undefined);
    const c = createRouteContext({ method: 'POST', body: { awsAccountId: '123456789012' } });
    await handleRoute(new FavoriteAccountRoute({} as never), c);
    expect(AwsAccountsDAO.prototype.ensureAccountExists).toHaveBeenCalledWith('123456789012');
    expect(c.json).toHaveBeenCalledWith({ success: true });
  });

  it('POST /user/favorites refuses an account the caller cannot assume', async () => {
    vi.mocked(AwsAccountsDAO.prototype.ensureAccountExists).mockResolvedValue(undefined);
    vi.mocked(AssumableRolesDAO.prototype.getRolesByUserAndAccount).mockResolvedValue([]);
    const c = createRouteContext({ method: 'POST', body: { awsAccountId: '123456789012' } });
    await handleRoute(new FavoriteAccountRoute({} as never), c);
    // Otherwise the row appears in the user's list and can never be used — a
    // grant-shaped no-op, and an unbounded way to add `aws_accounts` rows.
    expect(UserFavoriteAccountsDAO.prototype.favoriteAccount).not.toHaveBeenCalled();
    expect(c.json).toHaveBeenCalledWith(expect.objectContaining({ Exception: expect.objectContaining({ Type: 'Forbidden' }) }), 403);
    // `/docs` is the only place a caller learns the 403 exists, and the
    // published document is data that builds whatever it says.
    expect(Object.keys(new FavoriteAccountRoute({} as never).schema.responses)).toContain('403');
  });

  it('DELETE /user/favorites unfavorites', async () => {
    vi.mocked(UserFavoriteAccountsDAO.prototype.unfavoriteAccount).mockResolvedValue(undefined);
    const c = createRouteContext({ method: 'POST', body: { awsAccountId: '123456789012' } });
    await handleRoute(new UnfavoriteAccountRoute({} as never), c);
    expect(c.json).toHaveBeenCalledWith({ success: true });
  });
});

describe('token routes (contract)', () => {
  const TOKEN_ID = '3f2b8c1e-4d5a-4e6f-8a7b-9c0d1e2f3a4b';

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('GET /user/tokens lists token metadata only', async () => {
    vi.mocked(UserAccessTokenDAO.prototype.getByUserEmail).mockResolvedValue([
      { tokenId: 't1', userEmail: 'user@example.com', userId: 'usr_test', name: 'ci', createdAt: 1, expiresAt: 2, lastUsedAt: undefined },
    ]);
    const response = await contractApp().call('/user/tokens');
    expect(response.status).toBe(200);
    // The owner's address and account key stay server-side.
    expect(await response.json()).toEqual({ tokens: [{ tokenId: 't1', name: 'ci', createdAt: 1, expiresAt: 2 }] });
  });

  it('POST /user/tokens mints a token under the limit', async () => {
    vi.mocked(UserAccessTokenDAO.prototype.getByUserEmail).mockResolvedValue([]);
    vi.mocked(UserAccessTokenDAO.prototype.create).mockResolvedValue(undefined);
    const response = await contractApp().call('/user/tokens', { method: 'POST', body: { name: 'ci', expiresInDays: 7 } });
    expect(response.status).toBe(200);
    expect(UserAccessTokenDAO.prototype.create).toHaveBeenCalled();
    expect(await response.json()).toMatchObject({ name: 'ci', token: expect.any(String), tokenId: expect.any(String) });
  });

  it('POST /user/tokens rejects over-limit creation', async () => {
    vi.mocked(UserAccessTokenDAO.prototype.getByUserEmail).mockResolvedValue(
      Array.from({ length: 5 }, (_, i) => ({
        tokenId: `t${i}`,
        userEmail: 'u',
        name: 'n',
        createdAt: 1,
        expiresAt: 2,
        lastUsedAt: undefined,
      })),
    );
    vi.mocked(UserAccessTokenDAO.prototype.countActiveByUserEmail).mockResolvedValue(5);
    const response = await contractApp().call('/user/tokens', { method: 'POST', body: { name: 'extra' } });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ Exception: { Type: 'BadRequest' } });
  });

  it('POST /user/tokens validates the body before the handler runs', async () => {
    const response = await contractApp().call('/user/tokens', { method: 'POST', body: { name: '' } });
    expect(response.status).toBe(400);
    expect(UserAccessTokenDAO.prototype.create).not.toHaveBeenCalled();
  });

  it('DELETE /user/tokens removes tokens and requires a UUID id', async () => {
    vi.mocked(UserAccessTokenDAO.prototype.delete).mockResolvedValue(undefined);
    const removed = await contractApp().call('/user/tokens', { method: 'DELETE', body: { tokenId: TOKEN_ID } });
    expect(await removed.json()).toEqual({ success: true });

    const missing = await contractApp().call('/user/tokens', { method: 'DELETE', body: {} });
    expect(missing.status).toBe(400);
    expect(await missing.json()).toMatchObject({ Exception: { Type: 'BadRequest' } });
  });
});

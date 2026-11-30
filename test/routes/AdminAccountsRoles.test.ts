import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SetAccountNicknameRoute } from '@/endpoints/user/admin/account/nickname/PUT';
import { RemoveAccountNicknameRoute } from '@/endpoints/user/admin/account/nickname/DELETE';
import { ListAccountRolesRoute } from '@/endpoints/user/admin/account/roles/POST';
import { SetRoleConfigRoute } from '@/endpoints/user/admin/role/config/PUT';
import { DeleteRoleConfigRoute } from '@/endpoints/user/admin/role/config/DELETE';
import { AwsAccountsDAO } from '@aws-access-bridge/backend-data/dao/AwsAccountsDAO';
import { CredentialsDAO } from '@aws-access-bridge/backend-data/dao/CredentialsDAO';
import { RoleConfigsDAO } from '@aws-access-bridge/backend-data/dao/RoleConfigsDAO';
import { UserMetadataDAO } from '@aws-access-bridge/backend-data/dao/UserMetadataDAO';
import { StsService } from '@aws-access-bridge/backend-services/aws/sts';
import { IamService } from '@aws-access-bridge/backend-services/aws/iam';
import { createRouteContext, handleRoute } from '../helpers/route-context';

vi.mock('@aws-access-bridge/backend-data/dao/AwsAccountsDAO');
vi.mock('@aws-access-bridge/backend-data/dao/CredentialsDAO');
vi.mock('@aws-access-bridge/backend-data/dao/RoleConfigsDAO');
vi.mock('@aws-access-bridge/backend-data/dao/UserMetadataDAO');
// Migration 0032: account resolution consults the address registry before the
// anchor, so this suite stubs `UserEmailDAO` alongside `UserMetadataDAO`. The
// automock resolves undefined, which `UserIdentityService` reads as "no
// registry row" and falls through to the anchor - the pre-0032 path these
// route tests already assume.
vi.mock('@aws-access-bridge/backend-data/dao/UserEmailDAO');
vi.mock('@aws-access-bridge/backend-services/aws/sts');
vi.mock('@aws-access-bridge/backend-services/aws/iam');

function adminEnv() {
  vi.mocked(UserMetadataDAO.prototype.isSuperAdmin).mockResolvedValue(true);
  return {
    CREDENTIAL_ENCRYPTION_KEY_SECRET: { get: vi.fn().mockResolvedValue('master-key') },
    CREDENTIAL_CACHE_ENCRYPTION_KEY_SECRET: { get: vi.fn().mockResolvedValue('master-key') },
  };
}

describe('admin nickname routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('PUT /user/admin/account/nickname sets nicknames', async () => {
    vi.mocked(AwsAccountsDAO.prototype.ensureAccountExists).mockResolvedValue(undefined);
    vi.mocked(AwsAccountsDAO.prototype.setAccountNickname).mockResolvedValue(undefined);
    const c = createRouteContext({
      method: 'PUT',
      body: { awsAccountId: '123456789012', nickname: 'prod' },
      env: adminEnv(),
    });
    await handleRoute(new SetAccountNicknameRoute({} as never), c);
    expect(AwsAccountsDAO.prototype.setAccountNickname).toHaveBeenCalledWith('123456789012', 'prod');
    expect(c.json).toHaveBeenCalledWith(expect.objectContaining({ success: true, nickname: 'prod' }));
  });

  it('PUT /user/admin/account/nickname rejects malformed ids', async () => {
    const c = createRouteContext({ method: 'PUT', body: { awsAccountId: 'abc', nickname: 'x' }, env: adminEnv() });
    await handleRoute(new SetAccountNicknameRoute({} as never), c);
    expect(c.json).toHaveBeenCalledWith(expect.objectContaining({ Exception: expect.objectContaining({ Type: 'BadRequest' }) }), 400);
  });

  it('DELETE /user/admin/account/nickname removes nicknames', async () => {
    vi.mocked(AwsAccountsDAO.prototype.removeAccountNickname).mockResolvedValue(undefined);
    const c = createRouteContext({ method: 'DELETE', body: { awsAccountId: '123456789012' }, env: adminEnv() });
    await handleRoute(new RemoveAccountNicknameRoute({} as never), c);
    expect(c.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
  });
});

describe('admin roles discovery route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('POST /user/admin/account/roles discovers roles through the chain', async () => {
    vi.mocked(CredentialsDAO.prototype.getCredentialChainByPrincipalArn).mockResolvedValue({
      principalArns: ['arn:aws:iam::123456789012:role/Dev', 'arn:aws:iam::123456789012:user/base'],
      accessKeyId: 'AKIA',
      secretAccessKey: 'secret',
      sessionToken: 'token',
    });
    vi.mocked(StsService.prototype.assumeRole).mockResolvedValue({
      accessKeyId: 'ASIA',
      secretAccessKey: 'shh',
      sessionToken: 'tok',
      expiration: '2025-01-01T00:00:00Z',
    });
    vi.mocked(IamService.prototype.listRoles).mockResolvedValue([
      { roleName: 'Dev', arn: 'arn:aws:iam::123456789012:role/Dev', description: '' },
    ]);
    const c = createRouteContext({
      method: 'POST',
      body: { principalArn: 'arn:aws:iam::123456789012:role/Dev' },
      env: adminEnv(),
    });
    await handleRoute(new ListAccountRolesRoute({} as never), c);
    expect(IamService.prototype.listRoles).toHaveBeenCalled();
    expect(c.json).toHaveBeenCalledWith(expect.objectContaining({ roles: expect.any(Array) }));
  });
});

describe('admin role config routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('PUT /user/admin/role/config stores config', async () => {
    vi.mocked(AwsAccountsDAO.prototype.ensureAccountExists).mockResolvedValue(undefined);
    vi.mocked(RoleConfigsDAO.prototype.setRoleConfig).mockResolvedValue(undefined);
    const c = createRouteContext({
      method: 'PUT',
      body: { awsAccountId: '123456789012', roleName: 'Dev', destinationPath: '/ec2/home' },
      env: adminEnv(),
    });
    await handleRoute(new SetRoleConfigRoute({} as never), c);
    expect(RoleConfigsDAO.prototype.setRoleConfig).toHaveBeenCalledWith('123456789012', 'Dev', '/ec2/home', undefined, undefined);
    expect(c.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
  });

  it('DELETE /user/admin/role/config removes config', async () => {
    vi.mocked(RoleConfigsDAO.prototype.deleteRoleConfig).mockResolvedValue(undefined);
    const c = createRouteContext({
      method: 'DELETE',
      body: { awsAccountId: '123456789012', roleName: 'Dev' },
      env: adminEnv(),
    });
    await handleRoute(new DeleteRoleConfigRoute({} as never), c);
    expect(c.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
  });
});

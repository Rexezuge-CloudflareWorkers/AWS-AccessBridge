import { describe, it, expect, vi, beforeEach } from 'vitest';
import { UserService } from '@aws-access-bridge/backend-services/user/UserService';
import { UserMetadataDAO } from '@aws-access-bridge/backend-data/dao/UserMetadataDAO';
import { contractApp } from '../helpers/contract-app';
import { serviceEnv as createServiceEnv } from '../helpers/service-env';

vi.mock('@aws-access-bridge/backend-data/dao/UserMetadataDAO');
// Migration 0032: account resolution consults the address registry before the
// anchor, so this suite stubs `UserEmailDAO` alongside `UserMetadataDAO`. The
// automock resolves undefined, which `UserIdentityService` reads as "no
// registry row" and falls through to the anchor - the pre-0032 path these
// route tests already assume.
vi.mock('@aws-access-bridge/backend-data/dao/UserEmailDAO');

function serviceEnv() {
  return createServiceEnv();
}

describe('UserService preferred language', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('normalizes tags before storing them', async () => {
    const service = new UserService(serviceEnv());
    await service.updatePreferredLanguage('user@example.com', 'de_DE');
    expect(UserMetadataDAO.prototype.updatePreferredLanguage).toHaveBeenCalledWith('user@example.com', 'de');
  });

  it('maps bare zh to zh-CN and clears on null', async () => {
    const service = new UserService(serviceEnv());
    await service.updatePreferredLanguage('user@example.com', 'zh');
    expect(UserMetadataDAO.prototype.updatePreferredLanguage).toHaveBeenCalledWith('user@example.com', 'zh-CN');
    await service.updatePreferredLanguage('user@example.com', null);
    expect(UserMetadataDAO.prototype.updatePreferredLanguage).toHaveBeenCalledWith('user@example.com', null);
  });

  it('normalizes stored tags on read', async () => {
    vi.mocked(UserMetadataDAO.prototype.isSuperAdmin).mockResolvedValue(false);
    vi.mocked(UserMetadataDAO.prototype.getPreferredLanguage).mockResolvedValue('pt_BR');
    const service = new UserService(serviceEnv());
    await expect(service.getCurrentUser('user@example.com')).resolves.toMatchObject({ preferredLanguage: 'pt' });
  });
});

describe('user language routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('GET /user/me normalizes stored language tags', async () => {
    vi.mocked(UserMetadataDAO.prototype.isSuperAdmin).mockResolvedValue(false);
    vi.mocked(UserMetadataDAO.prototype.getPreferredLanguage).mockResolvedValue('de_DE');
    const response = await contractApp().call('/user/me');
    expect(await response.json()).toMatchObject({ preferredLanguage: 'de' });
  });

  it('PUT /user/me normalizes underscore tags', async () => {
    const response = await contractApp().call('/user/me', { method: 'PUT', body: { preferredLanguage: 'de_DE' } });
    expect(UserMetadataDAO.prototype.updatePreferredLanguage).toHaveBeenCalledWith('user@example.com', 'de');
    expect(await response.json()).toEqual({ success: true, preferredLanguage: 'de' });
  });

  it('PUT /user/me clears the preference on null', async () => {
    const response = await contractApp().call('/user/me', { method: 'PUT', body: { preferredLanguage: null } });
    expect(UserMetadataDAO.prototype.updatePreferredLanguage).toHaveBeenCalledWith('user@example.com', null);
    expect(await response.json()).toEqual({ success: true, preferredLanguage: null });
  });

  it('PUT /user/me rejects unsupported languages with 400', async () => {
    const response = await contractApp().call('/user/me', { method: 'PUT', body: { preferredLanguage: 'xx' } });
    expect(UserMetadataDAO.prototype.updatePreferredLanguage).not.toHaveBeenCalled();
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ Exception: { Type: 'BadRequest' } });
  });
});

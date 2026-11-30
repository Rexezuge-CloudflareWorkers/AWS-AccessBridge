import { describe, it, expect } from 'vitest';
import { getQueryParam, getRequestBaseUrl, isDemoModeEnv } from '@/endpoints/route-helpers';

describe('route-helpers', () => {
  it('isDemoModeEnv honors explicit, missing, and default flags', () => {
    expect(isDemoModeEnv({ DEMO_MODE: 'true' })).toBe(true);
    expect(isDemoModeEnv({ DEMO_MODE: 'false' })).toBe(false);
    expect(isDemoModeEnv({})).toBe(false);
  });

  it('getQueryParam reads present and absent params', () => {
    const request = new Request('https://example.com/x?teamId=t1');
    expect(getQueryParam(request, 'teamId')).toBe('t1');
    expect(getQueryParam(request, 'missing')).toBeUndefined();
  });

  it('getRequestBaseUrl derives origin from request URL', () => {
    expect(getRequestBaseUrl(new Request('https://bridge.example.com/user/me'), {})).toContain('bridge.example.com');
  });
});

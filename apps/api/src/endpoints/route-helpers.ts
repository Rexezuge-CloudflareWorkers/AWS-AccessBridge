import { BaseUrlUtil } from '@aws-access-bridge/backend-services/aws';
import { DEFAULT_DEMO_MODE } from '@aws-access-bridge/shared/constants';

/**
 * Session/Demo/BaseUrl helpers extracted from the fat
 * `IActivityAPIRoute` god-base (Otter `IUserRoute` split precedent).
 * `IActivityAPIRoute` keeps `handle/toResponse`; errors reach the kit's boundary and the D1
 * session is the kit's. Demo/base-URL/query concerns live here.
 */

function isDemoModeEnv(env: unknown): boolean {
  return ((env as Record<string, string | undefined>).DEMO_MODE ?? DEFAULT_DEMO_MODE) === 'true';
}

function getRequestBaseUrl(request: Request, env: unknown): string {
  return BaseUrlUtil.getBaseUrl(request, env);
}

function getQueryParam(request: Request, name: string): string | undefined {
  return new URL(request.url).searchParams.get(name) ?? undefined;
}

export { getQueryParam, getRequestBaseUrl, isDemoModeEnv };

import { getRequestScope, Tokens } from '@aws-access-bridge/backend-services/composition';
import { log } from '@aws-access-bridge/shared/utils/Logger';
import type { ApiContext, ApiMiddleware } from './types';

/**
 * Record every authenticated request in the audit log, with the status the chain finally answered.
 *
 * It wraps authentication (a `beforeAuth` hook), so a request refused with anything but a bare 401 is still recorded; a
 * 401 with no identity is not, because an unauthenticated caller must not be able to fill the table. The write is a
 * `waitUntil`, so it never delays or fails the response.
 */
function activityAudit(): ApiMiddleware {
  return async (c, next) => {
    let statusCode: number = 200;
    try {
      await next();
      statusCode = c.res.status;
    } catch (error: unknown) {
      statusCode = error instanceof Error && 'status' in error && typeof error.status === 'number' ? error.status : 500;
      throw error;
    } finally {
      const authenticatedEmail: string | undefined = c.get('AuthenticatedUserEmailAddress');
      if (statusCode !== 401 || authenticatedEmail) {
        await writeAuditEntry(c, statusCode, authenticatedEmail);
      }
    }
  };
}

async function writeAuditEntry(c: ApiContext, statusCode: number, authenticatedEmail: string | undefined): Promise<void> {
  try {
    const userEmail: string = authenticatedEmail || 'unknown';
    const scope = getRequestScope(c);
    const userId: string | null = authenticatedEmail ? await resolveUserIdBestEffort(c, authenticatedEmail) : null;
    const auditService = scope.get(Tokens.AuditService);
    const event = auditService.buildRequestEvent(c.req.raw, userEmail, statusCode, c.env, userId);
    c.executionCtx.waitUntil(
      auditService.record(event).catch((auditError: unknown): void => {
        log.error('Failed to write audit log:', { error: auditError });
      }),
    );
  } catch (error: unknown) {
    log.error('Failed to build audit log event:', { error });
  }
}

/** The audit row carries the account id when there is one; an unresolvable account is recorded without it. */
async function resolveUserIdBestEffort(c: ApiContext, email: string): Promise<string | null> {
  try {
    return await getRequestScope(c).get(Tokens.UserIdentityService).resolveUserId(email);
  } catch (error: unknown) {
    log.warn('Could not resolve the account id for the audit entry:', { error });
    return null;
  }
}

export { activityAudit };

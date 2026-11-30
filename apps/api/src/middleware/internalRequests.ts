import { INTERNAL_HEADER_PREFIX, SELF_WORKER_BASE_HOSTNAME } from '@aws-access-bridge/shared/constants';
import { getRequestScope, Tokens } from '@aws-access-bridge/backend-services/composition';
import { HMACHandler } from './HMACHandler';
import type { ApiMiddleware } from './types';

function hasInternalHeaders(headers: Headers): boolean {
  for (const key of headers.keys()) {
    if (key.startsWith(INTERNAL_HEADER_PREFIX)) {
      return true;
    }
  }
  return false;
}

/**
 * Whether a request claims to be a self-call: it targets the reserved self hostname or carries any `x-internal-*`
 * header. Such a request must pass {@link hmacValidation} before anything trusts those headers.
 */
function isInternalRequest(request: Request): boolean {
  return new URL(request.url).hostname === SELF_WORKER_BASE_HOSTNAME || hasInternalHeaders(request.headers);
}

/**
 * Verify the HMAC signature (timestamp window and replay guard included) of every request that claims to be internal.
 * A failure throws a 401 and the chain stops: an `x-internal-*` header is never honoured on trust. Runs before
 * authentication, on every path.
 */
function hmacValidation(): ApiMiddleware {
  return async (c, next) => {
    if (!isInternalRequest(c.req.raw)) {
      await next();
      return;
    }
    await HMACHandler.validateInternalRequest(c, next, undefined, getRequestScope(c).get(Tokens.ReplayGuard));
  };
}

export { hmacValidation, isInternalRequest };

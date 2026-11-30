export { TokenService } from './TokenService';

export type { CreatedToken, TokenServiceEnv } from './TokenService';

// The internal-request signature primitives, re-exported so `apps/api` (which may import `backend-data` as types only)
// verifies a signature through the services layer instead of reaching into the data package.
export { hashBody, verifyHMACSignature } from '@aws-access-bridge/backend-data/crypto/hmac';

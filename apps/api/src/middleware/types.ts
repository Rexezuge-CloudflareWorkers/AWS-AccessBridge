import type { ApiApp as KitApiApp, FamilyContext, FamilyMiddleware } from '@rexezuge/http/hono';

/**
 * The Hono context and middleware every route and hook here sees: this worker's bindings plus the kit's variables
 * (`AuthenticatedUserEmailAddress`, `AuthenticatedUserId`, `requestId`, `logger`).
 */
type ApiContext = FamilyContext<Env>;
type ApiMiddleware = FamilyMiddleware<Env>;

type ApiApp = KitApiApp<Env>;

export type { ApiApp, ApiContext, ApiMiddleware };

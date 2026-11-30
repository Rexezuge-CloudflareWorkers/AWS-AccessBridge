import { Container } from '@rexezuge/runtime/di/Container';
import { setLogLevel } from '@rexezuge/runtime/logger';
import { InternalServerError } from '@rexezuge/errors';
import { ConfigurationManager } from '@aws-access-bridge/backend-runtime/config';
import { createEncryptionKeys, keyChain } from './encryptionKeys';
import { ReplayGuard } from '../auth/ReplayGuard';
import { AccessService } from '../access/AccessService';
import { AccountService } from '../account/AccountService';
import { AssumeRoleService } from '../aws/assume-role/AssumeRoleService';
import { ConsoleService } from '../aws/console/ConsoleService';
import { FederationService } from '../aws/federate/FederationService';
import { CostExplorerService } from '../aws/ce/CostExplorerService';
import { IamService } from '../aws/iam/IamService';
import { StsService } from '../aws/sts/StsService';
import { InjectableCollectorRegistry } from '../aws/collectors/InjectableCollectorRegistry';
import { AuditService } from '../audit/AuditService';
import { AccessAuthService } from '../auth/AccessAuthService';
import { TokenService } from '../auth/TokenService';
import { CostService } from '../cost/CostService';
import { CredentialChainService } from '../credential/CredentialChainService';
import { CredentialStoreService } from '../credential/CredentialStoreService';
import { UserIdentityService } from '../identity/UserIdentityService';
import { MaintenanceService } from '../maintenance/MaintenanceService';
import { ResourceService } from '../resource/ResourceService';
import { TeamService } from '../team/TeamService';
import { UserService } from '../user/UserService';
import { Tokens } from './tokens';
import type { RequestScopeEnvShape } from './tokens';

/**
 * Cache a promise for the lifetime of the scope, so a secret fetch happens once
 * per request rather than once per service.
 *
 * Declared `async` so a throw inside `fn` becomes a rejection: the encryption-key
 * tokens are typed `() => Promise<string[]>`, and a synchronous throw would slip
 * past a caller's `.catch()` and surface as an unhandled error instead. The
 * rejected promise is cached too, so a failing binding is not retried per lookup.
 */
function memoize<T>(fn: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | undefined;
  return async () => (pending ??= fn());
}

// `ServiceEnv.ACCESS_BRIDGE_KV` is optional because several services do not need
// it and the binding is not present in every environment, but chain walking and
// the credential cache cannot work without it. Narrow once, here, with an
// explicit error — a silent `undefined` would surface much later as a
// confusing failure inside STS assume-role.
function requireCredentialCacheKv(env: RequestScopeEnvShape): KVNamespace {
  if (!env.ACCESS_BRIDGE_KV) {
    throw new InternalServerError('The ACCESS_BRIDGE_KV binding is required for credential chain resolution but is not configured.');
  }
  return env.ACCESS_BRIDGE_KV;
}

/**
 * Composition root: builds a scope wiring env -> services. This is the single
 * place services are constructed; every caller reaches it through
 * `getRequestScope`.
 */
function createRequestScope(env: RequestScopeEnvShape): Container {
  const scope = new Container();

  // Per-feature encryption keys. Each resolves to the key chain for its surface
  // and is memoized, so resolving one key never fetches another and a failing binding
  // is not retried per lookup.
  const keys = createEncryptionKeys(env);
  const credentialKey = memoize(() => keyChain(keys.credentialKey));
  const credentialCacheKey = memoize(() => keyChain(keys.credentialCacheKey));
  scope.bindValue(Tokens.CredentialKey, credentialKey);
  scope.bindValue(Tokens.CredentialCacheKey, credentialCacheKey);
  scope.bindValue(Tokens.CollectorRegistry, InjectableCollectorRegistry.withDefaults());

  // One identity service per scope: its memo is the per-request address→account
  // cache, and injecting it everywhere keeps fifteen private instances from
  // re-resolving the same address within a single request.
  const identity = new UserIdentityService(env);
  scope.bindValue(Tokens.UserIdentityService, identity);

  scope.bind(Tokens.StsService, () => new StsService());
  scope.bind(Tokens.IamService, () => new IamService());
  scope.bind(Tokens.CostExplorerService, () => new CostExplorerService());
  scope.bind(Tokens.ConsoleService, () => new ConsoleService());
  scope.bind(Tokens.FederationService, () => new FederationService(scope.get(Tokens.AssumeRoleService), scope.get(Tokens.ConsoleService)));
  // The key providers are injected rather than looked up: these services hold only
  // `env`, which is not the request's identity, so a lookup inside one would build
  // a second scope and fetch the secrets again.
  const keyProvider = async (): Promise<{ credentials: readonly string[]; cache: readonly string[] }> => ({
    credentials: await credentialKey(),
    cache: await credentialCacheKey(),
  });
  const chainService = new CredentialChainService(env, undefined, keyProvider);
  scope.bind(Tokens.CredentialChainService, () => chainService);
  scope.bind(Tokens.CredentialStoreService, () => new CredentialStoreService(env, undefined, keyProvider));
  scope.bind(
    Tokens.AssumeRoleService,
    () => new AssumeRoleService({ ...env, ACCESS_BRIDGE_KV: requireCredentialCacheKv(env) }, undefined, chainService, identity),
  );
  scope.bind(Tokens.CostService, () => new CostService(env, identity));
  scope.bind(Tokens.ResourceService, () => new ResourceService(env, identity));
  scope.bind(Tokens.TeamService, () => new TeamService(env, identity));
  scope.bind(Tokens.UserService, () => new UserService(env, identity));
  scope.bind(Tokens.AccessService, () => new AccessService(env, identity));
  scope.bind(Tokens.AccountService, () => new AccountService(env, undefined, undefined, chainService));
  scope.bind(Tokens.MaintenanceService, () => new MaintenanceService(env));
  scope.bind(Tokens.AuditService, () => new AuditService(env));
  scope.bind(Tokens.TokenService, () => new TokenService(env, identity));
  scope.bind(Tokens.AccessAuthService, () => new AccessAuthService(env));

  // The replay-seen-set comes from the same root as the services: the ttl
  // outlives the handler's request window, so a signature cannot age out while
  // its request is still acceptable.
  //
  // There is deliberately no `InternalRequestHelper` here. The signing helper has
  // no in-repo caller since federation stopped looping back over `SELF`, and a DI
  // token nothing resolves is a registration that reads as a live dependency.
  // `InternalRequestHelper` stays exported from `aws/` as the library an external
  // holder of `INTERNAL_REQUEST_HMAC_SECRET` would use.
  const replayTtlSeconds: number = Math.max(300, (ConfigurationManager.internal.getRequestTimeWindowMs(env) / 1000) * 2);
  scope.bind(Tokens.ReplayGuard, () => new ReplayGuard(env.ACCESS_BRIDGE_KV, replayTtlSeconds));

  return scope;
}

/**
 * Raise the log level for the whole isolate, once, from the environment.
 *
 * `@rexezuge/runtime`'s `createLogger` resolves its level per emit from three
 * sources, in order: an injected `env`, then `process.env`, then whatever
 * `setLogLevel` installed. Workers have no `process.env`, so the third is the only
 * one a module-scope logger can reach — and the redaction-aware logger this
 * repository binds to it is constructed at module scope, long before any request
 * scope exists to hand it an `env`.
 *
 * So the composition root installs it. Without this the level is always `info` in
 * production and `debug` diagnostics are unreachable, which is the state the
 * logger this replaces was written to avoid: a `DEBUG` filter nobody controls
 * swallows diagnostics, but a filter one variable controls does not.
 *
 * An unrecognised value clears the installation rather than throwing — a typo in
 * configuration should not cost a worker its cold start.
 */
function installLogLevel(env: unknown): void {
  // `unknown` rather than `string`: the binding surface types a var as whatever
  // JSON holds, and the kit's `setLogLevel` already handles a non-string by
  // clearing the installation instead of throwing.
  const level = (env as { LOG_LEVEL?: unknown } | null)?.LOG_LEVEL;
  setLogLevel(typeof level === 'string' ? level : undefined);
}

/**
 * Scope caches, one per keying strategy. Both are `WeakMap`s, so nothing is
 * retained beyond the lifetime of the key.
 */
const scopesByContext = new WeakMap<object, Container>();
const scopesByEnv = new WeakMap<object, Container>();

/**
 * The composition scope for the current unit of work.
 *
 * Accepts either a Hono context or a bare env, because the two callers have
 * genuinely different identities available:
 *
 * - **Request handlers** pass the context. Keying on `env` looked right — Workers
 *   hand the same object to every handler in a request — but nothing passed that
 *   object through: `withUnconstrainedD1Session` spreads `c.env` into a *new*
 *   object, so an env-keyed lookup missed on every request, building two or three
 *   containers where there should be one. That cost two or three secret fetches
 *   instead of one and defeated the `UserIdentityService` address-to-account memo.
 *   The context is genuinely one object per request and reaches the handler
 *   whether or not `env` was copied.
 * - **Cron and Durable Object tasks** pass `env` directly; there is no context
 *   object to key on.
 */
function getRequestScope<TEnv extends RequestScopeEnvShape>(source: TEnv | { env: TEnv }): Container {
  const isContext: boolean = 'env' in (source as object);
  const cache: WeakMap<object, Container> = isContext ? scopesByContext : scopesByEnv;
  // Both shapes are their own cache key — a context and an env are different
  // objects, which is exactly why they need different maps.
  const key: object = source;

  const cached: Container | undefined = cache.get(key);
  if (cached) {
    return cached;
  }
  const scopeEnv: TEnv = isContext ? (source as { env: TEnv }).env : (source as TEnv);
  installLogLevel(scopeEnv);
  const scope: Container = createRequestScope(scopeEnv);
  cache.set(key, scope);
  return scope;
}

export { createRequestScope, getRequestScope };
export type { RequestScopeEnvShape } from './tokens';

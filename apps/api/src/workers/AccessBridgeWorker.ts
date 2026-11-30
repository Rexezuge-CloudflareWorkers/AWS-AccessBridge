import { isD1DailyLimitError, openSession, readBookmark, withBookmark } from '@rexezuge/d1';
import { createApiApp } from '@rexezuge/http/hono';
import { AbstractEntrypointWorker } from '@rexezuge/runtime';
import {
  FavoriteAccountRoute,
  UnfavoriteAccountRoute,
  StoreCredentialRoute,
  GenerateConsoleUrlRoute,
  AssumeRoleRoute,
  FederateRoute,
  ListAssumablesRoute,
  SearchAccountsRoute,
  GrantAccessRoute,
  RevokeAccessRoute,
  SetAccountNicknameRoute,
  RemoveAccountNicknameRoute,
  StoreCredentialRelationshipRoute,
  RemoveCredentialRelationshipRoute,
  HideRoleRoute,
  UnhideRoleRoute,
  SetRoleConfigRoute,
  DeleteRoleConfigRoute,
  ValidateCredentialsRoute,
  TestCredentialChainRoute,
  ListAccountRolesRoute,
  ListAuditLogsRoute,
  GetCostSummaryRoute,
  GetAccountCostRoute,
  GetCostTrendsRoute,
  CreateSpendAlertRoute,
  DeleteSpendAlertRoute,
  EnableDataCollectionRoute,
  DisableDataCollectionRoute,
  ListResourcesRoute,
  GetResourceSummaryRoute,
  CreateTeamRoute,
  DeleteTeamRoute,
  ListTeamsRoute,
  UpdateTeamNameRoute,
  AddTeamMemberRoute,
  RemoveTeamMemberRoute,
  ListTeamMembersRoute,
  UpdateTeamMemberRoleRoute,
  AddTeamAccountRoute,
  RemoveTeamAccountRoute,
  ListTeamAccountsRoute,
  CleanupOrphanedDataRoute,
  ListTaskRunsRoute,
} from '@/endpoints';
import { activityAudit, apiAuthentication, hmacValidation, userAuthentication } from '@/middleware';
import type { ApiApp } from '@/middleware';
import { registerUserRoutes as registerContractRoutes } from '@/routes/userRoutes';

import { SPA_HTML } from '@/generated/spa-shell';
import { log } from '@aws-access-bridge/shared/utils/Logger';

/**
 * The deployed Worker: the HTTP API, the embedded SPA shell, and the cron entry that forwards to the cron Durable Object.
 *
 * `createApiApp` owns the middleware order (request id and logger, security headers, hardening, D1 bookmarks, IP limits,
 * `beforeAuth`, auth, `afterAuth`, routes) and the error envelope. What is this repository's is below: which surfaces
 * authenticate how, the internal HMAC check, the audit trail, and the route table.
 */
class AccessBridgeWorker extends AbstractEntrypointWorker {
  protected readonly app: ApiApp;

  constructor() {
    super();
    this.app = createApiApp<Env>({
      logger: () => log,
      // Only the human surface honours `x-d1-bookmark`; the programmatic one opens a fresh unconstrained session below,
      // as every request did before bookmarks, so a caller cannot steer replica choice through a header on `/api/*`.
      d1: { binding: 'ACCESS_BRIDGE_DB', bookmarks: { openSession, readBookmark, withBookmark }, paths: ['/user/*'] },
      errors: {
        dailyLimit: isD1DailyLimitError,
        reportUnhandled: (error, context) => {
          log.error(`Responding with a ${String(context.status)} (${context.route})`, { error });
        },
      },
      docs: { info: { title: 'AWS Access Bridge API', version: '2' } },
      // Cloudflare Access protects the human surface (`/user/*`) only. The programmatic surface (`/api/*`) authenticates
      // with a Bearer personal access token (or an HMAC-signed internal call) and must stay outside Access.
      auth: { '/user/*': userAuthentication(), '/api/*': apiAuthentication() },
      hooks: {
        beforeAuth: [
          // `/user` (no slash) is matched by the `/user/*` auth surface; the redirect has to answer before it, as it did
          // when the route was registered ahead of the auth middleware, because it is what sends a signed-out browser to
          // `/user/` and so into the Zero Trust login flow.
          {
            path: '/user',
            handler: async (c, next) => (c.req.method === 'GET' ? c.redirect('/user/' + new URL(c.req.url).search) : next()),
          },
          {
            path: '/api/*',
            handler: async (c, next) => {
              c.env = { ...c.env, ACCESS_BRIDGE_DB: openSession(c.env.ACCESS_BRIDGE_DB, null) as unknown as D1Database };
              await next();
            },
          },
          // Any request claiming to be internal is signature-checked before anything trusts its headers.
          { path: '*', handler: hmacValidation() },
          { path: '/user/*', handler: activityAudit() },
          { path: '/api/*', handler: activityAudit() },
        ],
      },
      // The credential endpoints are the surface worth defending: the native binding (120/60s per client address) runs
      // before authentication, so the PAT lookup is not a database spend an anonymous caller controls. Absent binding
      // (local development): the kit's in-isolate limiter answers with the same budget.
      rateLimits: [
        { path: '/api/*', keyPrefix: 'api-auth', windowMs: 60_000, max: 120, key: 'ip', binding: (env) => env.AUTH_RATE_LIMITER },
      ],
      routes: (app, { hono }) => {
        // Canonical app entry is /user/ (protected by Cloudflare Access): navigating here triggers the Zero Trust login
        // flow when the user has no valid session.
        app.get('/', (c) => c.redirect('/user/'));
        // Legacy page routes (pre-/user/ canonical) redirect to preserve bookmarks. Pages live under /user/app/* so they
        // never collide with /user/* JSON API routes (e.g. GET /user/resources, GET /user/admin/teams).
        app.get('/costs', (c) => c.redirect('/user/app/costs' + new URL(c.req.url).search));
        app.get('/resources', (c) => c.redirect('/user/app/resources' + new URL(c.req.url).search));
        app.get('/admin', (c) => c.redirect('/user/app/admin' + new URL(c.req.url).search));
        app.get('/admin/*', (c) =>
          c.redirect('/user/app/admin/' + new URL(c.req.url).pathname.slice('/admin/'.length) + new URL(c.req.url).search),
        );

        registerContractRoutes(app);
        this.registerRoutes(app);

        // SPA catch-all: the embedded index.html for the protected /user/ page routes only. API surfaces match a registered
        // route or answer 401/403 in the auth middleware first and never fall through to HTML; everything else is a 404.
        // `assets` is declared with `run_worker_first` unset, so `/assets/*` is served by the asset router before this runs.
        hono.get('*', (c) => (new URL(c.req.url).pathname.startsWith('/user/') ? c.html(SPA_HTML) : c.notFound()));
      },
    });
  }

  private registerRoutes(app: ApiApp): void {
    this.registerUserRoutes(app);
    this.registerApiRoutes(app);
  }

  private registerUserRoutes(app: ApiApp): void {
    this.registerAwsRoutes(app);
    this.registerUserAccountRoutes(app);
    this.registerAdminAccountRoutes(app);
    this.registerCostRoutes(app);
    this.registerResourceRoutes(app);
    this.registerTeamRoutes(app);
    this.registerMaintenanceRoutes(app);
  }

  private registerAwsRoutes(app: ApiApp): void {
    // AWS operations (browser flows, Cloudflare Access)
    app.post('/user/aws/console', GenerateConsoleUrlRoute);
    app.post('/user/aws/assume-role', AssumeRoleRoute);
    app.get('/user/aws/federate', FederateRoute);
  }

  private registerUserAccountRoutes(app: ApiApp): void {
    // User operations
    app.get('/user/assumables', ListAssumablesRoute);
    app.get('/user/assumables/search', SearchAccountsRoute);
    app.post('/user/favorites', FavoriteAccountRoute);
    app.delete('/user/favorites', UnfavoriteAccountRoute);
    app.post('/user/assumable/hidden', HideRoleRoute);
    app.delete('/user/assumable/hidden', UnhideRoleRoute);
  }

  private registerAdminAccountRoutes(app: ApiApp): void {
    // Admin operations
    app.post('/user/admin/credentials', StoreCredentialRoute);
    app.post('/user/admin/credentials/relationship', StoreCredentialRelationshipRoute);
    app.delete('/user/admin/credentials/relationship', RemoveCredentialRelationshipRoute);
    app.post('/user/admin/access', GrantAccessRoute);
    app.delete('/user/admin/access', RevokeAccessRoute);
    app.put('/user/admin/account/nickname', SetAccountNicknameRoute);
    app.delete('/user/admin/account/nickname', RemoveAccountNicknameRoute);
    app.put('/user/admin/role/config', SetRoleConfigRoute);
    app.delete('/user/admin/role/config', DeleteRoleConfigRoute);
    app.post('/user/admin/credentials/validate', ValidateCredentialsRoute);
    app.post('/user/admin/credentials/test-chain', TestCredentialChainRoute);
    app.post('/user/admin/account/roles', ListAccountRolesRoute);
    app.get('/user/admin/audit-logs', ListAuditLogsRoute);
  }

  private registerCostRoutes(app: ApiApp): void {
    // Cost operations
    app.get('/user/costs/summary', GetCostSummaryRoute);
    app.get('/user/costs/account', GetAccountCostRoute);
    app.get('/user/costs/trends', GetCostTrendsRoute);
    app.post('/user/admin/costs/alerts', CreateSpendAlertRoute);
    app.delete('/user/admin/costs/alerts', DeleteSpendAlertRoute);
    app.post('/user/admin/collection/config', EnableDataCollectionRoute);
    app.delete('/user/admin/collection/config', DisableDataCollectionRoute);
  }

  private registerResourceRoutes(app: ApiApp): void {
    // Resource operations
    app.get('/user/resources', ListResourcesRoute);
    app.get('/user/resources/summary', GetResourceSummaryRoute);
  }

  private registerTeamRoutes(app: ApiApp): void {
    // Team operations
    app.post('/user/admin/team', CreateTeamRoute);
    app.delete('/user/admin/team', DeleteTeamRoute);
    app.get('/user/admin/teams', ListTeamsRoute);
    app.put('/user/admin/team/name', UpdateTeamNameRoute);
    app.post('/user/admin/team/member', AddTeamMemberRoute);
    app.delete('/user/admin/team/member', RemoveTeamMemberRoute);
    app.get('/user/admin/team/members', ListTeamMembersRoute);
    app.put('/user/admin/team/member/role', UpdateTeamMemberRoleRoute);
    app.post('/user/admin/team/account', AddTeamAccountRoute);
    app.delete('/user/admin/team/account', RemoveTeamAccountRoute);
    app.get('/user/admin/team/accounts', ListTeamAccountsRoute);
  }

  private registerMaintenanceRoutes(app: ApiApp): void {
    // Maintenance operations
    app.post('/user/admin/maintenance/cleanup-orphaned', CleanupOrphanedDataRoute);
    app.get('/user/admin/maintenance/task-runs', ListTaskRunsRoute);
  }

  private registerApiRoutes(app: ApiApp): void {
    // Programmatic API (Bearer PAT or HMAC-signed internal calls, never Cloudflare Access).
    app.post('/api/aws/console', GenerateConsoleUrlRoute);
    app.post('/api/aws/assume-role', AssumeRoleRoute);
    app.get('/api/aws/federate', FederateRoute);
  }

  protected onRequest(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return Promise.resolve(this.app.fetch(request, env, ctx));
  }

  /**
   * The cron tick goes to the cron Durable Object through the kit's dispatcher (`global` instance, `POST /run`); a skipped
   * tick (202) is logged as a warning there, so a wedged run shows up.
   */
  protected override cronTasksNamespace(env: Env): DurableObjectNamespace {
    return env.CRON_TASKS;
  }
}

export { AccessBridgeWorker };

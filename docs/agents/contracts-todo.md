# Contracts: what is converted, what is not

`@aws-access-bridge/contracts` (`packages/contracts`) holds endpoint definitions shared by the worker (`registerContract` in `apps/api/src/routes/`) and the SPA (`createContractClient` in `apps/web/src/lib/api.ts`). The repo has ~55 endpoints, so only `/user/me` and one domain group were converted; the rest are class routes on `IActivityAPIRoute` with their request schemas in `packages/shared/src/schema/input.ts`.

**Converted** (`userContract`, `tokenContract`): `GET|PUT /user/me`, `GET|POST|DELETE /user/tokens`. Both are `auth: 'access'`. The OpenAPI document gets `CloudflareAccess` security from the contract.

**Convert next, one group per change** (move the zod schema from `shared/schema/input.ts` into `packages/contracts`, delete its `METHOD /path` entry from `RequestInputSchemas`, replace the route class with a `registerContract` handler, switch the SPA service to the contract client, update the test to `contractApp()`):

- Favourites and hidden roles: `POST|DELETE /user/favorites`, `POST|DELETE /user/assumable/hidden`, `GET /user/assumables`, `GET /user/assumables/search`.
- Costs: `GET /user/costs/{summary,account,trends}`, `POST|DELETE /user/admin/costs/alerts`, `POST|DELETE /user/admin/collection/config`.
- Resources: `GET /user/resources`, `GET /user/resources/summary`.
- Teams (11): `/user/admin/team`, `/teams`, `/team/name`, `/team/member`, `/team/members`, `/team/member/role`, `/team/account`, `/team/accounts`.
- Admin accounts and credentials: `POST|DELETE /user/admin/access`, `PUT|DELETE /user/admin/account/nickname`, `PUT|DELETE /user/admin/role/config`, `POST /user/admin/account/roles`, `POST /user/admin/credentials`, `POST|DELETE /user/admin/credentials/relationship`, `POST /user/admin/credentials/validate`, `POST /user/admin/credentials/test-chain`, `GET /user/admin/audit-logs`. These carry credentials in their bodies: keep every `max` length from `shared/schema/common.ts` when moving a schema.
- Maintenance: `POST /user/admin/maintenance/cleanup-orphaned`, `GET /user/admin/maintenance/task-runs`.
- AWS operations (`/user/aws/*` and `/api/aws/*`, three endpoints each, shared route classes): `auth: 'apiKey'` for the `/api` ones. `GET /user/aws/federate` answers a redirect and `console`/`assume-role` return credentials; convert them last and keep the redirect as a `Response`.

`apps/web/src/hooks/useResource.ts` and `useResources.ts` keep their own contract (`errorFallback`, `reloadOnUnauthorized`) rather than the kit's `useResource`; moving the services to the contract client is the point to retire them.

Once a group is converted, `IAdminActivityAPIRoute` (the superadmin gate) has no contract equivalent: the replacement is a handler-level `isSuperAdmin` check through `UserService`, or an `afterAuth` hook on `/user/admin/*`.

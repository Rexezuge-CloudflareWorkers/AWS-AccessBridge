# AWS-AccessBridge — Working In This Repository

Scope: the workspace layout, the commands, the layer rules, and the gates a change has to pass. Parent index: `../../../AGENTS.md`.

Nothing here is a design decision — those live in the area guides. This is the mechanical part: what exists, what runs it, and what refuses to merge.

## The workspace

`pnpm-workspace.yaml` globs `apps/*`, `packages/*`, and `test` — **ten projects**: three apps, six packages (`contracts` is new), and the test suite. The layer table is `.rexezuge.jsonc` `layers`; the kit's `defineRepoLintConfig` reads it, and so do `rexezuge doctor` and the workflows.

| Layer | Projects                                                                                                                                                                   | May import                                                                                                      |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| 0     | SDK `@rexezuge/shared`, `@rexezuge/errors`                                                                                                                                 | nothing                                                                                                         |
| 1     | workspace `shared` (AWS constants, models, schemas, redacting `Logger`)                                                                                                    | the SDKs only — it bans every other workspace package                                                           |
| 2     | `backend-runtime` (config, worker adapters, DO constants), `backend-data` (DAOs on the kit's `BaseDAO`/`EncryptedDAO`), `provider-clients` (raw STS/CE/IAM + signed fetch) | layers 0–1, but **never each other** — all three ban one another                                                |
| 3     | `backend-services` incl. `composition/`                                                                                                                                    | layers 0–2, never `apps/*`                                                                                      |
| app   | `background`                                                                                                                                                               | layers 0–3, never `apps/api` — convention, not enforced                                                         |
| app   | `api`                                                                                                                                                                      | layers 0–3 + `background`; no `aws4fetch`, no `provider-clients`, no DAO values (type-only DAO imports allowed) |
| 2     | `contracts` (`@aws-access-bridge/contracts`: endpoint definitions shared by the worker and the SPA)                                                                        | zod and `@rexezuge/contracts` only                                                                              |
| app   | `web`                                                                                                                                                                      | the browser: `shared` and `contracts` only; the manifest layer is enforced by lint                              |
| test  | `test`                                                                                                                                                                     | everything                                                                                                      |

Nothing sits between `backend-services` and the entrypoints; that is the design. `no-restricted-imports` is generated from the manifest `layers` (each layer bans every other layer's package it does not list; `apps/api` may import `backend-data` type-only). A new layer is a new manifest entry. If you add a package, add its block with it rather than after.

`scripts/` and `functions/` are not workspace packages: `pnpm run typecheck` reaches them through `typecheck:scripts` and `typecheck:functions`, so a new directory there needs its own script or nothing checks it. `functions/[[path]].ts` is the Pages entrypoint that proxies to the worker over the `API_WORKER` binding — the one place the two wrangler templates are coupled. `scripts/README.md` documents the entrypoint-vs-module convention (`#!` files export nothing, so `unicorn/no-exports-in-scripts` leaves them lintable).

`test/` **is** a workspace project, so `pnpm -r typecheck` and `pnpm run lint` both reach it. It has its own `node_modules`, which is why both Vitest projects re-list `**/node_modules/**` in `exclude` — naming `exclude` at all replaces Vitest's defaults rather than adding to them.

## Commands

```bash
pnpm install
pnpm run checks          # checks:fast, then coverage, then the floor gate, then integration
pnpm run checks:fast     # typecheck + lint + god-files + migrations + locales + SPA shell
pnpm run typecheck       # -r, plus scripts/ and functions/
pnpm run lint            # one ESLint process per workspace (scripts/lint-workspaces.mjs); `lint:fix` fixes, `lint:check` is the one-process CI form
pnpm run format:check    # prettier --check . (the kit's preset, `package.json` "prettier")
pnpm run check:god-files # rexezuge god-files: 300 warn / 400 error
pnpm run validate:migrations   # rexezuge migrations verify; refuses an edited or unlocked migration
pnpm run migrations:lock       # rexezuge migrations lock; records a NEW migration, never re-hashes an applied one
pnpm run validate:locales      # rexezuge locales validate --base en --call-sites apps/web/src
pnpm run verify:spa-shell      # rexezuge spa-shell verify; needs `pnpm --filter @aws-access-bridge/web build` first
pnpm run test
pnpm run test:coverage   # with the aggregate coverage gate
pnpm run check:coverage-floor # per-file floors; reads the report test:coverage writes
pnpm run test:integration
pnpm run test:floci      # needs the emulator; deliberately NOT in `checks`
pnpm --filter @aws-access-bridge/web run build  # the only build script
pnpm run typegen         # wrangler types from apps/api/wrangler.template.jsonc
pnpm exec wrangler dev --config ./wrangler.jsonc
```

Plain `pnpm` is canonical — no `source ~/.customrc`, no `volta run` prefix. `pnpm --filter @aws-access-bridge/web run build` resolves to exactly one thing, the SPA's `vite build`, so `pnpm run build` "succeeding" can still mean the embedded shell is the stub `postinstall` wrote; `verify:spa-shell` is the check for that and it is in `checks:fast`.

`pnpm run lint` lints each workspace in its own process (`NODE_OPTIONS=--max-old-space-size=2048`; `LINT_NODE_OPTIONS` overrides) and `lint:check` sets 6144 for the single-process run, because type-aware ESLint exhausts the default heap here; prefix any _manual_ `eslint`/`vitest` invocation with the same flag. `test/package.json` sets its own 4 GB for the same reason: `test/tsconfig.json` pulls in every package at once, and tsc emits no `error TS` line when V8 kills it — the failure is indistinguishable from a clean run.

## The gates

**Aggregate coverage is `94 / 83 / 94 / 94`** (statements / branches / functions / lines; `.rexezuge.jsonc` `quality.coverage`, read by the Vitest factory), a little under the measured 95.6 / 86.6 / 97.0 / 96.0. It is a _measured_ floor: lower it to make CI green and the gate stops saying anything. See [`../testing/AGENTS.md`](../testing/AGENTS.md) for what is in `include` and why hooks and components are not.

**Per-file floors** (`pnpm run check:coverage-floor`) pin 32 files whose _regression_ would matter — the auth boundary, request validation, credential encryption and chain resolution, data integrity, the background pipeline, routing, and logging (the full list and rationale live in [`../testing/AGENTS.md`](../testing/AGENTS.md)). An aggregate can be met while one of those rots, which is how `MiddlewareHandlers` sat at 61.5% branch while the total looked healthy. Floors are measured figures minus a few points, keyed by path _suffix_ so a file move cannot silently drop one, and a floor naming an absent file warns rather than fails.

**The god-file guard** is 300 warn / 400 error, counting `split('\n').length`. It skips `node_modules`, `dist`, `.wrangler`, coverage directories, `.git`, `locales/`, `generated/`, `__tests__`/`__mocks__`, `scripts/`, test files, `*.d.ts`, and every `.md`/`.json`/`.sql`.

**`validate:migrations` is read-only and fails on an edit.** D1 records applied migrations by _filename_, so a file that has run is skipped silently by every later `wrangler d1 migrations apply`: the deploy succeeds, fresh databases pick up the edited statements, production keeps the schema it had. `migrations/migrations.lock.json` records a SHA-256 per file, with everything at or before the squashed baseline exempt. See [`../runtime/AGENTS.md`](../runtime/AGENTS.md).

**`validate:locales`** compares the twelve web bundles for key parity, placeholder parity, and non-empty values _including in `en`_, checks every `t()` call site resolves with an inline default that matches `en`, and reports dynamic keys it cannot check. Locale catalogs are data: a key missing from eleven bundles still typechecks and still builds.

**The kit's own `validate-locales` is not the gate here.** Its entrypoint guard was a silent no-op under pnpm until 1.8.0 (it compared `import.meta.url` against `process.argv[1]`, never matched, and exited 0 having printed nothing); the fixed version now runs over these bundles, but the swap is its own change. **Verify a locale gate that is new to you before trusting it: inject a key into one bundle and confirm it fails.**

## `@rexezuge/*`: what is adopted, and what is deliberately kept

`.rexezuge.jsonc` declares the repo (features, layers, the coverage floor); `rexezuge doctor --json` scores it (`rexezuge sync` regenerates the workflow callers, the tsconfigs and `.nvmrc`). `eslint.config.mjs`, `vitest.config.mts` and `test/integration/vitest.config.mts` are on the kit's factories; the SPA's Vite config is `defineWebViteConfig`. Deploy, init-secrets, backup, migrations, god-files, locales and the SPA shell are `rexezuge` commands, so none of that code lives here.

**Every `@rexezuge/*` catalog entry moves in lockstep.** SDK 2.0 is all-or-nothing: bumping only `@rexezuge/http` leaves the rest at 1.22.1, so pnpm installs two copies of `contracts`/`errors`/`shared`. `doctor`'s `lockfile.single-version` fails, and the branded `Endpoint` from the repo's contracts no longer satisfies the one the 2.0 adapter expects — a typecheck error that names a missing brand rather than a mixed install. Bump the whole `catalog:` block and regenerate the lockfile in the same change.

Kept local, each for a specific reason:

| Kept                                           | Why                                                                                                                                                                                                           |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/check-coverage-floor.mjs`             | No kit equivalent: per-file floors for the auth boundary and credential files, which an aggregate cannot protect. It reads `coverage/lcov.info`, so CI runs it as an `extra-gates` job after `test:coverage`. |
| `scripts/ops/change-email*.ts`                 | Domain: moves an account to a new sign-in address (claim, move, revoke).                                                                                                                                      |
| `scripts/lint-workspaces.mjs`                  | Whole-repo ESLint exceeds this machine class's heap; one process per workspace bounds it.                                                                                                                     |
| `continuous-integration.yml` `floci-smoke` job | The one repo-owned job beside the `worker-ci` caller: the smoke tests need an AWS emulator **service container**, which a reusable workflow's `extra-gates` cannot declare.                                   |
| `packages/shared/src/utils/Logger.ts`          | The repo's redaction deny-list (credentials, tokens, signatures) layered on the kit's `createLogger` as a sink. Which key names mean "secret" is this repo's data model, not the kit's.                       |
| `apps/web/src/hooks/useResource.ts`            | Different contract from the kit's `useResource` (`errorFallback`, `reloadOnUnauthorized`); see `contracts-todo.md`.                                                                                           |

The eslint factory ignores `scripts/**`; `extraIgnores: ['!scripts/**']` un-ignores it so `change-email.ts`, which mutates production data, stays linted.

## What is generated, and what is not

| Path                                  | Generated by                                                        | Tracked                                                |
| ------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------ |
| `worker-configuration.d.ts`           | `pnpm run typegen` (also `postinstall`)                             | no — gitignored; binding source of truth is `env.d.ts` |
| `apps/api/src/generated/spa-shell.ts` | the web build                                                       | no — gitignored, verified by `verify:spa-shell`        |
| `apps/web/dist/`                      | the web build                                                       | no                                                     |
| `migrations/migrations.lock.json`     | `pnpm run migrations:lock`, on adding a migration only (kit format) | yes                                                    |
| `wrangler.jsonc`                      | copied from `apps/api/wrangler.template.jsonc`                      | no — gitignored                                        |
| `coverage/`                           | `pnpm run test:coverage`                                            | no                                                     |

`packages/backend-runtime/src/env.d.ts` is the checked-in binding source of truth and the fourth place a binding has to appear alongside the template, the generated types, and `ServiceEnv`. A binding present in three of the four is the failure mode worth avoiding.

## CI

Every workflow except one is a thin caller of `Rexezuge-CloudflareWorkers/SDK/.github/workflows/*.yml@v1` (`rexezuge sync --write` regenerates them, and maps each reusable workflow's secrets by name, not `secrets: inherit`). `continuous-integration.yml` calls `worker-ci.yml`: format, lint, typecheck, unit tests with coverage, god-files, `rexezuge doctor --strict`, migrations, locales (`--base en --call-sites apps/web/src`), integration tests, web tests and the SPA-shell job, switched on by the manifest. Its `extra-gates` input runs `test:coverage && check:coverage-floor` as a job of its own (the per-file floors). `continuous-deployment.yml` calls `worker-cd.yml` (needs `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID`), `backup-d1.yml` is the nightly D1 export (off until a destination is configured), `backup-main.yml` mirrors the repository to its Azure DevOps / GitLab destinations, `upstream-sync.yml` pulls from upstream weekly, `scheduled-version-update.yml` writes `.github/.version`. The one repo-owned job is `floci-smoke` in `continuous-integration.yml` (an AWS emulator service container; see above).

## Cloudflare documentation

**STOP.** APIs, limits, and behaviour change frequently. Before any Workers, KV, R2, D1, Durable Objects, Queues, Vectorize, Workers AI, or Agents SDK task, retrieve current official docs rather than trusting recall: Workers (https://developers.cloudflare.com/workers/), Cloudflare MCP (https://docs.mcp.cloudflare.com/mcp), Node.js compat (https://developers.cloudflare.com/workers/runtime-apis/nodejs/), Durable Objects rules (https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/), and Worker-level Access (`ctx.access.getIdentity()`, no JWT parsing: https://developers.cloudflare.com/workers/configuration/cloudflare-access/). Errors: https://developers.cloudflare.com/workers/observability/errors/ — **error 1102 is CPU/memory exceeded**. Limits: fetch each product's `/platform/limits/` page.

## Adding a directory

A new `apps/*` or `packages/*` directory needs a `package.json` with a `typecheck` script, a `tsconfig.json`, and a layer decision — which is a decision about what it may import, so add the `no-restricted-imports` block with it. A new `scripts/*` or `functions/*` directory needs its own `typecheck:*` script, since neither is in the workspace. Either way, add the area to the root [`AGENTS.md`](../../../AGENTS.md) index and write the guide in the same change.

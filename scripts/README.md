# scripts/

Repo tooling that is **this repository's own**. Everything generic is a `rexezuge` command from `@rexezuge/cli` and lives in the SDK: deploy (`rexezuge prepare-wrangler`, `init-secrets`), the D1 backup, the migration lock (`rexezuge migrations verify|lock`), god-files, locale validation and the SPA shell. Every script here is covered by `pnpm run lint` and `pnpm run typecheck:scripts`.

| Path                       | Runs from             | Purpose                                                                                                |
| -------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------ |
| `check-coverage-floor.mjs` | CI (`extra-gates`)    | Per-file coverage floors for the auth and credential files; reads `coverage/lcov.info`.                |
| `lint-workspaces.mjs`      | `pnpm run lint`       | One ESLint process per workspace, so type-aware linting stays inside a small heap.                     |
| `ops/`                     | a human at a terminal | Destructive or data-touching operations (`change-email.ts` moves an account to a new sign-in address). |
| `lib/`                     | imported              | Flag parsing for `ops/` (`cli-args.ts`). No side effects on import.                                    |

## Entrypoint vs module convention

- An **entrypoint** starts with `#!`, runs at top level, and exports nothing. `unicorn/no-exports-in-scripts` fires only on files whose first line is `#!`, so keeping exports out of entrypoints is what lets these files be linted at all.
- A **module** has no `#!` and exports freely. Testable guards and shared helpers live here, and are imported by both the entrypoint and `test/scripts/`.

## Running one locally

```bash
pnpm run validate:migrations   # rexezuge migrations verify
pnpm run validate:locales      # rexezuge locales validate --base en --call-sites apps/web/src
pnpm exec rexezuge prepare-wrangler          # writes wrangler.jsonc from the template (honours WRANGLER_JSONC / *_PATCH_JSON)
pnpm exec rexezuge prepare-wrangler --check  # only the template-coverage comparison against the file on disk
pnpm run check:coverage-floor  # after pnpm run test:coverage
```

After adding a migration, `pnpm run migrations:lock` records it. It never re-hashes an applied migration.

There is no committed `wrangler.jsonc`; `rexezuge prepare-wrangler` creates it from `apps/api/wrangler.template.jsonc`.

## Adding a script

1. Put pure logic in a module next to the entrypoint, or in `lib/` if more than one script needs it.
2. Give the entrypoint a `#!` and no exports.
3. Cover the module with a test in `test/scripts/`.
4. Export nothing that only the entrypoint needs. If a test needs it, that is a signal the logic belongs in the module.

Before writing a script, check whether `rexezuge` already has it: this directory used to hold vendored copies of the deploy, backup, migration-lock, god-file and locale code, and `rexezuge doctor` now fails a repo that carries one.

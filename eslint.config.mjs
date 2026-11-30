import reactHooks from 'eslint-plugin-react-hooks';
import { defineRepoLintConfig } from '@rexezuge/tooling/eslint';

/**
 * The family's converged lint configuration.
 *
 * The layer table is `.rexezuge.jsonc`'s `layers`, which the kit reads; this file
 * used to restate it by hand. What is left is what is genuinely this repository's.
 */
export default [
  ...defineRepoLintConfig({
    tsconfigRootDir: import.meta.dirname,

    /**
     * Un-ignore `scripts/**`, which the factory ignores.
     *
     * The factory treats `scripts/**` as build-time tooling that need not typecheck
     * strictly. Here `scripts/ops/change-email.ts` mutates production data and
     * `scripts/check-coverage-floor.mjs` gates the auth files' coverage, so both
     * stay under the repo's lint and typecheck rules. A global ignore cannot be
     * undone by a later config object, so the negation is added to the same list.
     */
    extraIgnores: ['!scripts/**'],
  }),

  /**
   * The kit deliberately leaves `react-hooks` to the consumer: it is the one plugin
   * whose rules are about a framework, and shipping a preset for it would add a peer
   * dependency every non-React repo would have to satisfy.
   */
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs['recommended-latest'].rules,
  },
];

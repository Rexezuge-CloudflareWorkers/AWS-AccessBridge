import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse, type ParseError } from 'jsonc-parser';
import { describe, expect, it } from 'vitest';

// `rexezuge init-secrets` dispatches on the secret name's suffix and has only
// these two generators. Any other name makes `planSecrets()` throw before
// Cloudflare is contacted, so CD fails even when the secret already exists.
const GENERATED_SUFFIXES = ['-encryption-key', '-signing-secret'] as const;

const CONFIGS = ['apps/api/wrangler.template.jsonc', 'test/integration/wrangler.test.jsonc'] as const;

interface SecretsStoreEntry {
  binding: string;
  secret_name: string;
}

function secretNames(config: (typeof CONFIGS)[number]): string[] {
  const errors: ParseError[] = [];
  const path = fileURLToPath(new URL(`../../${config}`, import.meta.url));
  const parsed = parse(readFileSync(path, 'utf8'), errors, { allowTrailingComma: true }) as
    { secrets_store_secrets?: SecretsStoreEntry[] } | undefined;

  expect(errors).toEqual([]);
  return (parsed?.secrets_store_secrets ?? []).map((entry) => entry.secret_name);
}

describe('Secrets Store names', () => {
  it.each(CONFIGS)('declares only generatable secrets in %s', (config) => {
    const names = secretNames(config);

    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      expect(
        GENERATED_SUFFIXES.some((suffix) => name.endsWith(suffix)),
        name,
      ).toBe(true);
    }
  });
});

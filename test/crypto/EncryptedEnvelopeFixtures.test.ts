import { describe, expect, it, vi } from 'vitest';
import { CredentialsDAO } from '@aws-access-bridge/backend-data/dao/CredentialsDAO';
import { CredentialsCacheDAO } from '@aws-access-bridge/backend-data/dao/CredentialsCacheDAO';
import { KV_NAMESPACE_CREDENTIAL_CACHE, KV_NAMESPACE_DELIMITER } from '@aws-access-bridge/backend-data/constants/kv';

/**
 * Envelopes produced by the pre-adoption code (the repo's own `encryptData`, before the DAOs moved to the kit's
 * `EncryptedDAO`), frozen as literals. They must decrypt unchanged for as long as rows written by that code exist:
 * a failure here means stored credentials became unreadable, which no unit test of the new code alone would show.
 */
const FIXTURE = {
  "key": "DYhZHX/NillJBwySUXZtHXB2slrq/Bk6eZc/AQr0Tt4=",
  "oldKey": "tPPhBa9nurvRyheK6amjmPFXmsxwnCoqw4NwtfPnVc4=",
  "accessKeyId": {
    "encrypted": "heiS61v4XyC9JggZ48KHhWg08X/rmxku7d/fVnnn87+shsrc",
    "iv": "nnqha58AoqDzHmYM"
  },
  "secretAccessKey": {
    "encrypted": "mmjhyc8M31SJqJXNZUVSUmoRUqrMK9TA0Fnv3ljHaVJuugDDYaJsDvrWbTqsAxyiqcY=",
    "iv": "1bKkJXe7w7wGuIAH"
  },
  "sessionToken": {
    "encrypted": "aWvCYmZ9sJumSnld/HvG3gY5cwKf3qPgf9smp+/DF8yN6fb3bVlw0JCuBzMTOQ==",
    "iv": "OlyMjRLhwdWfsSqQ"
  },
  "rotated": {
    "encrypted": "lztPgPvpQRpWRJc3BpdmPpeUhrJDFuLRATwpIvTYwLL5Yif9",
    "iv": "pbJg0qPEPbpUnBFI"
  }
} as const;

function database(row: unknown): D1Database {
  const statement = { bind: vi.fn().mockReturnThis(), first: vi.fn().mockResolvedValue(row), run: vi.fn() };
  return { prepare: vi.fn().mockReturnValue(statement) } as unknown as D1Database;
}

const ROW = {
  principal_arn: 'arn:aws:iam::123456789012:user/base',
  assumed_by: null,
  encrypted_access_key_id: FIXTURE.accessKeyId.encrypted,
  encrypted_secret_access_key: FIXTURE.secretAccessKey.encrypted,
  encrypted_session_token: FIXTURE.sessionToken.encrypted,
  salt: FIXTURE.accessKeyId.iv,
  salt_secret_access_key: FIXTURE.secretAccessKey.iv,
  salt_session_token: FIXTURE.sessionToken.iv,
};

describe('ciphertext written by the previous code', () => {
  it('decrypts every credential column through the kit EncryptedDAO', async () => {
    const dao = new CredentialsDAO(database(ROW), [FIXTURE.key], 3);
    await expect(dao.getCredentialByPrincipalArn(ROW.principal_arn)).resolves.toMatchObject({
      accessKeyId: 'AKIAFIXTUREEXAMPLE01',
      secretAccessKey: 'fixture-secret-access-key-not-real',
      sessionToken: 'fixture-session-token-not-real',
    });
  });

  it('decrypts a row written under an older key when it is in the chain', async () => {
    const row = { ...ROW, encrypted_access_key_id: FIXTURE.rotated.encrypted, salt: FIXTURE.rotated.iv };
    const dao = new CredentialsDAO(database(row), [FIXTURE.key, FIXTURE.oldKey], 3);
    await expect(dao.getCredentialByPrincipalArn(row.principal_arn)).resolves.toMatchObject({ accessKeyId: 'AKIAFIXTUREROTATED01' });
  });

  it('fails closed when no key in the chain authenticates the ciphertext', async () => {
    const dao = new CredentialsDAO(database(ROW), [FIXTURE.oldKey], 3);
    await expect(dao.getCredentialByPrincipalArn(ROW.principal_arn)).rejects.toThrow();
  });

  it('reads a cache entry the same way', async () => {
    const store = new Map<string, string>();
    const kv = {
      // Mirrors real KV: requesting type 'json' yields a parsed value.
      get: vi.fn((key: string, type?: string) => {
        const raw = store.get(key);
        return Promise.resolve(raw === undefined ? null : type === 'json' ? JSON.parse(raw) : raw);
      }),
      put: vi.fn((key: string, value: string) => Promise.resolve(void store.set(key, value))),
      delete: vi.fn((key: string) => Promise.resolve(void store.delete(key))),
    } as unknown as KVNamespace;
    const dao = new CredentialsCacheDAO(kv, [FIXTURE.key]);
    const principalArn = ROW.principal_arn;
    store.set(
      `${KV_NAMESPACE_CREDENTIAL_CACHE}${KV_NAMESPACE_DELIMITER}${principalArn}`,
      JSON.stringify({
        encryptedAccessKeyId: FIXTURE.accessKeyId.encrypted,
        encryptedSecretAccessKey: FIXTURE.secretAccessKey.encrypted,
        encryptedSessionToken: FIXTURE.sessionToken.encrypted,
        salt: FIXTURE.accessKeyId.iv,
        saltSecretAccessKey: FIXTURE.secretAccessKey.iv,
        saltSessionToken: FIXTURE.sessionToken.iv,
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      }),
    );
    await expect(dao.getCachedCredential(principalArn)).resolves.toMatchObject({
      accessKeyId: 'AKIAFIXTUREEXAMPLE01',
      secretAccessKey: 'fixture-secret-access-key-not-real',
      sessionToken: 'fixture-session-token-not-real',
    });
  });
});

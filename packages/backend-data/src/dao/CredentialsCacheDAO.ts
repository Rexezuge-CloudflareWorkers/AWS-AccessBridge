import { DatabaseError } from '@rexezuge/errors';
import type { CredentialCache } from '@aws-access-bridge/shared/model/CredentialCache';
import { decryptSecret, encryptSecret } from '@rexezuge/d1';
import { TimestampUtil } from '@rexezuge/shared';
import { KV_MINIMUM_TIVE_TO_LIVE_SECONDS, KV_NAMESPACE_CREDENTIAL_CACHE } from '@aws-access-bridge/backend-data/constants/kv';
import { IKeyValueDAO } from './IKeyValueDAO';

class CredentialsCacheDAO extends IKeyValueDAO {
  /**
   * @param encryptionKeys Keys to try, in preference order; see
   *   `backend-services/composition/encryptionKeys`. The cache is disposable — an
   *   entry that cannot be decrypted is evicted and re-resolved — which is why
   *   this reads tolerantly where `CredentialsDAO` does not.
   */
  constructor(
    kv: KVNamespace,
    private readonly encryptionKeys: readonly string[],
  ) {
    super(kv, KV_NAMESPACE_CREDENTIAL_CACHE);
  }

  /**
   * Drop the cached credential for one principal.
   *
   * Called when the principal's `assumed_by` relationship changes: the entry
   * short-circuits chain resolution, and a warm hop answers for the chain that
   * produced it — so a re-pointed chain must not be able to hide behind an entry
   * written before the change. Entries expire on their own; this is the
   * explicit half.
   */
  /**
   * Decrypt one optional field, or `undefined` when it is absent or no key authenticates. AES-GCM's tag check is the only
   * integrity signal, so tampering, rotation and garbled entries all land here; the cache recovers by re-fetching. Never
   * use this for durable data, where a failure must be loud.
   */
  private async openTolerant(ciphertext: string | undefined, iv: string | undefined, keys: readonly string[]): Promise<string | undefined> {
    if (!ciphertext || !iv) return undefined;
    for (const key of keys) {
      try {
        return await decryptSecret({ ciphertext, iv }, key);
      } catch {
        // Try the next key in the chain.
      }
    }
    return undefined;
  }

  public async invalidate(principalArn: string): Promise<void> {
    await this.delete(principalArn);
  }

  public async getCachedCredential(principalArn: string): Promise<CredentialCache | undefined> {
    const cached: CachedCredentialData | null = await this.get<CachedCredentialData>(principalArn);
    if (!cached) {
      return undefined;
    }
    if (cached.expiresAt <= TimestampUtil.getCurrentUnixTimestampInSeconds()) {
      await this.delete(principalArn);
      return undefined;
    }

    // Each field carries its own IV; sharing one across fields would be an
    // AES-GCM nonce-reuse flaw. Entries written before that fix have only
    // `salt`, so fall back to it.
    const [accessKeyId, secretAccessKey, sessionToken] = await Promise.all([
      this.openTolerant(cached.encryptedAccessKeyId, cached.salt, this.encryptionKeys),
      this.openTolerant(cached.encryptedSecretAccessKey, cached.saltSecretAccessKey ?? cached.salt, this.encryptionKeys),
      this.openTolerant(cached.encryptedSessionToken, cached.saltSessionToken ?? cached.salt, this.encryptionKeys),
    ]);

    // A key pair is mandatory; a session token is not (longer-lived or
    // non-session credentials have none). Anything present-but-unreadable means
    // a corrupt, tampered or key-rotated entry, so treat it as a miss — the
    // chain can always be re-resolved for the principal ARN.
    const sessionTokenUnreadable = cached.encryptedSessionToken !== undefined && sessionToken === undefined;
    if (accessKeyId === undefined || secretAccessKey === undefined || sessionTokenUnreadable) {
      await this.delete(principalArn);
      return undefined;
    }

    return { principalArn, accessKeyId, secretAccessKey, sessionToken, expiresAt: cached.expiresAt };
  }

  public async storeCachedCredential(credential: CredentialCache): Promise<void> {
    // The cache exists to short-circuit chain walks for temporary credentials,
    // which are only useful with their session token. Refuse to persist a
    // tokenless entry rather than cache something unusable.
    if (!credential.sessionToken) {
      return;
    }
    if (this.encryptionKeys.length === 0) {
      throw new DatabaseError('No encryption key is configured for the credential cache.');
    }
    const key = this.encryptionKeys[0];
    const encryptedAccessKeyId = await encryptSecret(credential.accessKeyId, key);
    const encryptedSecretAccessKey = await encryptSecret(credential.secretAccessKey, key);
    const encryptedSessionToken = await encryptSecret(credential.sessionToken, key);

    const data: CachedCredentialData = {
      encryptedAccessKeyId: encryptedAccessKeyId.ciphertext,
      encryptedSecretAccessKey: encryptedSecretAccessKey.ciphertext,
      encryptedSessionToken: encryptedSessionToken.ciphertext,
      salt: encryptedAccessKeyId.iv,
      saltSecretAccessKey: encryptedSecretAccessKey.iv,
      saltSessionToken: encryptedSessionToken.iv,
      expiresAt: credential.expiresAt,
    };
    const ttl: number = Math.max(credential.expiresAt - TimestampUtil.getCurrentUnixTimestampInSeconds(), KV_MINIMUM_TIVE_TO_LIVE_SECONDS);
    await this.put(credential.principalArn, data, { expirationTtl: ttl });
  }
}

/**
 * Serialized cache entry. The encrypted fields are optional because entries
 * written before IVs were split per field carry only the shared `salt`, and a
 * session token may legitimately be absent — reads must not treat "missing" as
 * "corrupt", which is why the corruption check tests the ciphertext actually
 * being present.
 */
interface CachedCredentialData {
  encryptedAccessKeyId?: string;
  encryptedSecretAccessKey?: string;
  encryptedSessionToken?: string;
  /**
  IV for `encryptedAccessKeyId`; also the legacy shared IV for pre-split entries.
   */
  salt?: string;
  /**
   * Absent on entries written before IVs were split per field.
   */
  saltSecretAccessKey?: string;
  /**
   * Absent on entries written before IVs were split per field.
   */
  saltSessionToken?: string;
  expiresAt: number;
}

export { CredentialsCacheDAO };

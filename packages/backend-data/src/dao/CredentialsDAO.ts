import { ForbiddenError, InternalServerError, NotFoundError } from '@rexezuge/errors';
import { Credential, CredentialChain, CredentialInternal } from '@aws-access-bridge/shared/model';
import type { D1Queryable } from '../utils';
import { EncryptedDAO } from '@rexezuge/d1';
import { billedRowsForTable } from '../constants/d1/billedRows';

import { log } from '@aws-access-bridge/shared/utils/Logger';
/**
 * Pick the IV to decrypt a credential field with.
 *
 * Rows written before migration `0031_distinct_credential_ivs.sql` encrypted
 * every field under the single IV in `salt`, so an absent per-field column means
 * "legacy row" and `salt` is the correct IV. Such rows keep decrypting and are
 * rewritten with distinct IVs on their next store.
 */
function resolveIv(fieldIv: string | undefined, legacySalt: string | undefined): string | undefined {
  return fieldIv ?? legacySalt;
}

class CredentialsDAO extends EncryptedDAO {
  protected readonly principalTrustChainLimit: number;

  constructor(database: D1Queryable, encryptionKeys: readonly string[], principalTrustChainLimit: number) {
    super(database, encryptionKeys, undefined, { billedRowsForTable });
    this.principalTrustChainLimit = principalTrustChainLimit;
  }

  /**
   * One optional column: an absent envelope is a normal answer (a bare relationship row has none), an envelope no key
   * authenticates is corruption or an unrotated key and fails closed through the kit's `open`.
   */
  private openField(ciphertext: string | undefined, iv: string | undefined): Promise<string | undefined> {
    return ciphertext && iv ? this.open({ ciphertext, iv }) : Promise.resolve(undefined);
  }

  public async getCredentialByPrincipalArn(principalArn: string): Promise<Credential> {
    const result: CredentialInternal | null = await this.database
      .prepare(
        `SELECT principal_arn, assumed_by, encrypted_access_key_id, encrypted_secret_access_key, encrypted_session_token,
                salt, salt_secret_access_key, salt_session_token
         FROM credentials
         WHERE principal_arn = ?
         LIMIT 1`,
      )
      .bind(principalArn)
      .first<CredentialInternal>();

    if (!result) {
      // 404, never 401: the SPA reads a 401 as "sign in again", and a principal with
      // no stored credentials is a configuration gap that signing in cannot fix.
      // The ARN is deliberately not echoed back to the caller.
      throw new NotFoundError('No credentials are stored for this principal.');
    }

    const keys = this.encryptionKeys;
    // A relationship-only row carries no ciphertext at all, so `decryptDataField`
    // answers `undefined` for an absent envelope and throws only when an envelope
    // is present but no key authenticates it.
    return {
      principalArn: result.principal_arn,
      assumedBy: result.assumed_by,
      // Each field falls back through the key chain independently: a row rewritten
      // since the per-feature split has all three on the current key, a row
      // untouched since has all three on the legacy one.
      accessKeyId: await this.openField(result.encrypted_access_key_id, result.salt),
      secretAccessKey: await this.openField(result.encrypted_secret_access_key, resolveIv(result.salt_secret_access_key, result.salt)),
      sessionToken: await this.openField(result.encrypted_session_token, resolveIv(result.salt_session_token, result.salt)),
    };
  }

  public async getCredentialChainByPrincipalArn(principalArn: string): Promise<CredentialChain> {
    const trustChain: Array<Credential> = [];

    let hops: number = 0;
    let assumedBy: string = principalArn;
    let credential: Credential;
    do {
      credential = await this.getCredentialByPrincipalArn(assumedBy);
      trustChain.push(credential);
      hops += 1;
      // Two ways out of this loop: the chain ended, or the budget ran out. Only the
      // first is a usable chain. A walk that stops with `assumedBy` still set stopped
      // at the limit rather than at the base, and returning the last row's keys
      // anyway would quietly turn an over-long chain into a working `limit`-hop
      // prefix. This cannot be left to the key check below: an operator can store
      // credentials for any principal ARN, mid-chain ones included, so whether the
      // boundary row carries keys says nothing about whether the chain is over-long.
      if (credential.assumedBy && credential.assumedBy.length > 0 && hops >= this.principalTrustChainLimit) {
        log.error('Principal chain exceeds the maximum allowed depth', {
          principalArn: principalArn,
          limit: this.principalTrustChainLimit,
          hops: hops,
        });
        throw new InternalServerError('Principal chain exceeds the maximum allowed depth. Contact system administrator.');
      }
      if (credential.assumedBy) {
        assumedBy = credential.assumedBy;
      }
      // The depth bound is the throw above, not a term in this condition: a counter
      // incremented in the condition can drift out of step with the `hops` the check
      // reads, which is how the boundary came to mean two different things.
    } while (credential.assumedBy && credential.assumedBy.length > 0);

    if (!credential.accessKeyId || !credential.secretAccessKey) {
      throw new InternalServerError('Principal chain is not valid. Contact system administrator.');
    }

    if (trustChain.length <= 1) {
      throw new ForbiddenError('For security reasons, long-term credentials are not retrievable.');
    }

    const principalArns: Array<string> = Array.from(trustChain, (trustedPrincipal) => trustedPrincipal.principalArn);
    return {
      principalArns: principalArns,
      accessKeyId: credential.accessKeyId,
      secretAccessKey: credential.secretAccessKey,
      sessionToken: credential.sessionToken,
    };
  }

  public async storeCredential(principalArn: string, accessKeyId: string, secretAccessKey: string, sessionToken?: string): Promise<void> {
    // Distinct IV per field: a shared nonce would make the three ciphertexts
    // cancel to the XOR of their plaintexts and would expose the GCM auth
    // subkey. `encryptData` generates each IV, and each travels with its own
    // ciphertext into its own column.
    // Always the surface's own key: this is what upgrades a legacy row.
    const encryptedAccessKeyId = await this.seal(accessKeyId);
    const encryptedSecretAccessKey = await this.seal(secretAccessKey);
    const encryptedSessionToken = sessionToken ? await this.seal(sessionToken) : null;
    await this.run(
      `INSERT INTO credentials (
           principal_arn, encrypted_access_key_id, encrypted_secret_access_key, encrypted_session_token,
           salt, salt_secret_access_key, salt_session_token
         )
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(principal_arn) DO UPDATE SET
           encrypted_access_key_id = excluded.encrypted_access_key_id,
           encrypted_secret_access_key = excluded.encrypted_secret_access_key,
           encrypted_session_token = excluded.encrypted_session_token,
           salt = excluded.salt,
           salt_secret_access_key = excluded.salt_secret_access_key,
           salt_session_token = excluded.salt_session_token`,
      [
        principalArn,
        encryptedAccessKeyId.ciphertext,
        encryptedSecretAccessKey.ciphertext,
        encryptedSessionToken?.ciphertext || null,
        encryptedAccessKeyId.iv,
        encryptedSecretAccessKey.iv,
        encryptedSessionToken?.iv || null,
      ],
    );
  }

  public async storeCredentialRelationship(principalArn: string, assumedBy: string): Promise<void> {
    await this.run(
      `INSERT INTO credentials (principal_arn, assumed_by)
         VALUES (?, ?)
         ON CONFLICT(principal_arn) DO UPDATE SET assumed_by = excluded.assumed_by`,
      [principalArn, assumedBy],
    );
  }

  public async removeCredential(principalArn: string): Promise<void> {
    await this.run(`DELETE FROM credentials WHERE principal_arn = ?`, [principalArn]);
  }
}

export { CredentialsDAO };

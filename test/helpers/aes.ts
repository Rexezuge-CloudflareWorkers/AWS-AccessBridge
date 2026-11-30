import { encryptSecret } from '@rexezuge/d1';

/**
 * Test-side fixtures over the kit's envelope primitive, in the `{ encrypted, iv }` shape the credential rows and cache
 * entries are written in. Production code uses `@rexezuge/d1` directly; this only keeps the suites' fixtures short.
 */
export async function generateAESGCMKey(): Promise<string> {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  return btoa(String.fromCodePoint(...new Uint8Array(await crypto.subtle.exportKey('raw', key))));
}

export async function encryptData(data: string, keyBase64: string): Promise<{ encrypted: string; iv: string }> {
  const envelope = await encryptSecret(data, keyBase64);
  return { encrypted: envelope.ciphertext, iv: envelope.iv };
}

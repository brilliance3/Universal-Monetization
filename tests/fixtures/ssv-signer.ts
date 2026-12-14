import { generateKeyPairSync, sign } from 'node:crypto';

/** Test-only signer that mimics AdMob SSV callbacks with a locally generated P-256 key. */
export function createSsvSigner(keyId = '1234567890') {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  return {
    keyId,
    pem,
    keys: { getKey: async (id: string) => (id === keyId ? pem : null) },
    /** Build a signed query string in AdMob's parameter order. */
    query(params: Record<string, string>): string {
      const message = Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
      const sig = sign('sha256', Buffer.from(message), { key: privateKey, dsaEncoding: 'der' }).toString('base64url');
      return `${message}&signature=${sig}&key_id=${keyId}`;
    },
  };
}

interface WebCryptoLike {
  randomUUID?: () => string;
  getRandomValues?: <T extends Uint8Array>(array: T) => T;
}

/**
 * An unguessable id from the platform's Web Crypto (`crypto.randomUUID`, else `crypto.getRandomValues`),
 * or `null` when the runtime has no cryptographic random source (e.g. React Native without a polyfill).
 * Never falls back to `Math.random()`: callers decide what to do without a secure source.
 */
export function secureRandomId(): string | null {
  const c = (globalThis as { crypto?: WebCryptoLike }).crypto;
  try {
    if (typeof c?.randomUUID === 'function') return c.randomUUID();
    if (typeof c?.getRandomValues === 'function') {
      const bytes = c.getRandomValues(new Uint8Array(16));
      let hex = '';
      for (const b of bytes) hex += b.toString(16).padStart(2, '0');
      return hex;
    }
  } catch { /* no usable crypto */ }
  return null;
}

import { verify } from 'node:crypto';

/** Google's published AdMob SSV verifier keys. */
export const ADMOB_VERIFIER_KEYS_URL = 'https://www.gstatic.com/admob/reward/verifier-keys.json';

export interface KeyProvider {
  /** PEM public key for a `key_id`, or null if unknown. */
  getKey(keyId: string): Promise<string | null>;
}

export interface AdMobSsvCallback {
  adNetwork: string | null;
  adUnit: string | null;
  /** Our verification reference (`AdResult.verificationRef`). */
  customData: string | null;
  keyId: string;
  rewardAmount: number | null;
  rewardItem: string | null;
  /** Milliseconds since the epoch, as sent by AdMob. */
  timestamp: number;
  /** AdMob's transaction id: unique per callback; AdMob may retry with the same id. */
  transactionId: string;
  userId: string | null;
}

export type VerifyResult = { ok: true; callback: AdMobSsvCallback } | { ok: false; reason: string };

export interface VerifyOptions {
  now?: () => number;
  /** Reject callbacks older (or further in the future) than this. Default 1 h. */
  maxAgeMs?: number;
}

function decodeParam(v: string): string {
  return decodeURIComponent(v.replace(/\+/g, ' '));
}

function base64UrlToBuffer(s: string): Buffer {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(b64 + '='.repeat((4 - (b64.length % 4)) % 4), 'base64');
}

/**
 * Verify an AdMob SSV callback from its raw query string (without the leading `?`).
 * The signed message is the query string up to `&signature=`; the signature is a
 * web-safe base64 ECDSA (P-256, SHA-256, DER) signature by the key named in `key_id`.
 */
export async function verifyAdMobCallback(rawQuery: string, keys: KeyProvider, options: VerifyOptions = {}): Promise<VerifyResult> {
  const query = rawQuery.startsWith('?') ? rawQuery.slice(1) : rawQuery;
  const sigAt = query.indexOf('&signature=');
  if (sigAt <= 0) return { ok: false, reason: 'missing signature' };
  const message = query.slice(0, sigAt);
  const params = new Map<string, string>();
  for (const part of query.split('&')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    try { params.set(part.slice(0, eq), decodeParam(part.slice(eq + 1))); } catch { return { ok: false, reason: 'malformed query' }; }
  }
  const signature = params.get('signature');
  const keyId = params.get('key_id');
  const transactionId = params.get('transaction_id');
  const timestamp = Number(params.get('timestamp'));
  if (!signature || !keyId || !transactionId || !Number.isFinite(timestamp)) return { ok: false, reason: 'missing required parameters' };

  const pem = await keys.getKey(keyId);
  if (!pem) return { ok: false, reason: `unknown key_id ${keyId}` };
  let valid: boolean;
  try {
    valid = verify('sha256', Buffer.from(message, 'utf8'), { key: pem, dsaEncoding: 'der' }, base64UrlToBuffer(signature));
  } catch {
    valid = false;
  }
  if (!valid) return { ok: false, reason: 'invalid signature' };

  const now = (options.now ?? Date.now)();
  const maxAge = options.maxAgeMs ?? 60 * 60 * 1000;
  if (Math.abs(now - timestamp) > maxAge) return { ok: false, reason: 'stale or future timestamp' };

  const amount = params.has('reward_amount') ? Number(params.get('reward_amount')) : null;
  return {
    ok: true,
    callback: {
      adNetwork: params.get('ad_network') ?? null,
      adUnit: params.get('ad_unit') ?? null,
      customData: params.get('custom_data') || null,
      keyId,
      rewardAmount: amount !== null && Number.isFinite(amount) ? amount : null,
      rewardItem: params.get('reward_item') ?? null,
      timestamp,
      transactionId,
      userId: params.get('user_id') || null,
    },
  };
}

export interface GoogleKeyProviderOptions {
  /** `globalThis.fetch` or a compatible function. */
  fetch: (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
  url?: string;
  /** Cache lifetime (default 24 h). Unknown key ids trigger a refresh at most once per `minRefreshMs`. */
  ttlMs?: number;
  minRefreshMs?: number;
  timeoutMs?: number;
  now?: () => number;
}

/** Fetches and caches Google's verifier keys (`{ keys: [{ keyId, pem }] }`). */
export function createGoogleKeyProvider(options: GoogleKeyProviderOptions): KeyProvider {
  const now = options.now ?? Date.now;
  const ttl = options.ttlMs ?? 24 * 60 * 60 * 1000;
  const minRefresh = options.minRefreshMs ?? 60_000;
  let cache: Map<string, string> | null = null;
  let fetchedAt = -Infinity;
  let inflight: Promise<void> | null = null;

  async function refresh(): Promise<void> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), options.timeoutMs ?? 5000);
    try {
      const res = await options.fetch(options.url ?? ADMOB_VERIFIER_KEYS_URL, { signal: ctrl.signal });
      if (!res.ok) throw new Error(`verifier keys: HTTP ${res.status}`);
      const body = (await res.json()) as { keys?: { keyId?: unknown; pem?: unknown }[] };
      const next = new Map<string, string>();
      for (const k of body.keys ?? []) if ((typeof k.keyId === 'number' || typeof k.keyId === 'string') && typeof k.pem === 'string') next.set(String(k.keyId), k.pem);
      if (next.size === 0) throw new Error('verifier keys: empty key set');
      cache = next;
      fetchedAt = now();
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async getKey(keyId) {
      const age = now() - fetchedAt;
      const stale = !cache || age > ttl;
      const unknown = !!cache && !cache.has(keyId) && age > minRefresh;
      if (stale || unknown) {
        inflight ??= refresh().finally(() => { inflight = null; });
        try { await inflight; } catch (e) { if (!cache) throw e; /* keep serving the old keys */ }
      }
      return cache?.get(keyId) ?? null;
    },
  };
}

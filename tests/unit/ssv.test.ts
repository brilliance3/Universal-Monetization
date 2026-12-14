import { describe, expect, it, vi } from 'vitest';
import { createGoogleKeyProvider, createMemorySsvStore, handleAdMobSsv, verdictFor, verifyAdMobCallback } from '@brilliance/monetization-ssv';
import { createSsvSigner } from '../fixtures/ssv-signer.js';

const NOW = Date.parse('2026-12-14T00:00:00Z');
const params = (o: Record<string, string> = {}) => ({
  ad_network: '5450213213286189855', ad_unit: '1234567890', custom_data: 'ref-1', reward_amount: '10', reward_item: 'coins',
  timestamp: String(NOW - 1000), transaction_id: 'tx-abc', user_id: 'acct-42', ...o,
});

describe('AdMob SSV signature verification', () => {
  const s = createSsvSigner();

  it('accepts a correctly signed callback and parses its fields', async () => {
    const r = await verifyAdMobCallback(`?${s.query(params({ reward_item: 'gold coins' }))}`, s.keys, { now: () => NOW });
    expect(r).toEqual({ ok: true, callback: { adNetwork: '5450213213286189855', adUnit: '1234567890', customData: 'ref-1', keyId: s.keyId, rewardAmount: 10, rewardItem: 'gold coins', timestamp: NOW - 1000, transactionId: 'tx-abc', userId: 'acct-42' } });
  });

  it('rejects tampered, unsigned, unknown-key, malformed and stale callbacks', async () => {
    const q = s.query(params());
    const v = (query: string) => verifyAdMobCallback(query, s.keys, { now: () => NOW });
    expect(await v(q.replace('reward_amount=10', 'reward_amount=99'))).toEqual({ ok: false, reason: 'invalid signature' });
    expect(await v('transaction_id=x&timestamp=1')).toEqual({ ok: false, reason: 'missing signature' });
    expect(await v(q.replace(`key_id=${s.keyId}`, 'key_id=999'))).toEqual({ ok: false, reason: 'unknown key_id 999' });
    expect(await v(q.replace(/signature=[^&]+/, 'signature=AAAA'))).toEqual({ ok: false, reason: 'invalid signature' });
    expect(await v(`a=%E0%A4%A&${q}`)).toEqual({ ok: false, reason: 'malformed query' });
    expect(await v(s.query({ custom_data: 'x' }))).toEqual({ ok: false, reason: 'missing required parameters' });
    expect(await verifyAdMobCallback(q, s.keys, { now: () => NOW + 2 * 3600_000 })).toEqual({ ok: false, reason: 'stale or future timestamp' });
    const other = createSsvSigner(s.keyId);
    expect(await v(other.query(params()))).toEqual({ ok: false, reason: 'invalid signature' });
  });

  it('treats missing optional fields as null', async () => {
    const r = await verifyAdMobCallback(s.query({ timestamp: String(NOW), transaction_id: 't', custom_data: '', reward_amount: 'x' }), s.keys, { now: () => NOW });
    expect(r).toMatchObject({ ok: true, callback: { customData: null, userId: null, adUnit: null, rewardAmount: null, rewardItem: null, adNetwork: null } });
  });
});

describe('Google verifier key provider', () => {
  const body = { keys: [{ keyId: 3335741209, pem: 'PEM-A', base64: 'x' }] };
  const res = (b: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => b });

  it('fetches once, caches, refreshes after the TTL and for unknown keys (rate-limited)', async () => {
    let t = 0;
    const fetch = vi.fn(async () => res(body));
    const kp = createGoogleKeyProvider({ fetch, now: () => t, ttlMs: 1000, minRefreshMs: 100 });
    expect(await kp.getKey('3335741209')).toBe('PEM-A');
    expect(fetch).toHaveBeenCalledWith('https://www.gstatic.com/admob/reward/verifier-keys.json', expect.anything());
    expect(await kp.getKey('3335741209')).toBe('PEM-A');
    expect(await kp.getKey('42')).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
    t = 200;
    expect(await kp.getKey('42')).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
    t = 2000;
    await kp.getKey('3335741209');
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('keeps serving cached keys when a refresh fails, and throws when it never had any', async () => {
    let t = 0;
    let fail = false;
    const kp = createGoogleKeyProvider({ fetch: async () => (fail ? res({}, false) : res(body)), now: () => t, ttlMs: 10 });
    await kp.getKey('3335741209');
    fail = true; t = 100;
    expect(await kp.getKey('3335741209')).toBe('PEM-A');
    await expect(createGoogleKeyProvider({ fetch: async () => res({ keys: [] }) }).getKey('1')).rejects.toThrow('empty key set');
    await expect(createGoogleKeyProvider({ fetch: async () => res({}, false) }).getKey('1')).rejects.toThrow('HTTP 500');
  });

  it('aborts a slow key fetch', async () => {
    const fetch = (_u: string, init?: { signal?: AbortSignal }) => new Promise<never>((_r, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
    await expect(createGoogleKeyProvider({ fetch, timeoutMs: 10 }).getKey('1')).rejects.toThrow('aborted');
  });
});

describe('SSV callback handler and verdicts', () => {
  const s = createSsvSigner();

  it('records a verified callback once; retries are acknowledged as duplicates', async () => {
    const store = createMemorySsvStore();
    const q = s.query(params());
    const first = await handleAdMobSsv(q, { keys: s.keys, store, now: () => NOW });
    expect(first).toMatchObject({ status: 200, outcome: 'recorded', record: { transactionId: 'tx-abc', verificationRef: 'ref-1', rewardAmount: 10 } });
    expect(await handleAdMobSsv(`?${q}`, { keys: s.keys, store, now: () => NOW })).toMatchObject({ status: 200, outcome: 'duplicate' });
    expect(store.size).toBe(1);
    expect(await verdictFor(store, 'ref-1')).toEqual({ verified: true, rewardItem: 'coins', rewardAmount: 10 });
    expect(await verdictFor(store, 'ref-unknown')).toEqual({ verified: null });
    expect(await verdictFor(store, 'x'.repeat(200))).toEqual({ verified: null });
  });

  it('rejects bad signatures and disallowed ad units with 403, answers empty pings with 200', async () => {
    const store = createMemorySsvStore();
    expect(await handleAdMobSsv(s.query(params()).replace('coins', 'gems'), { keys: s.keys, store, now: () => NOW })).toMatchObject({ status: 403, outcome: 'rejected', reason: 'invalid signature' });
    expect(await handleAdMobSsv(s.query(params()), { keys: s.keys, store, now: () => NOW, allowedAdUnits: ['other'] })).toMatchObject({ status: 403, reason: 'ad unit not allowed' });
    expect(await handleAdMobSsv(s.query(params({ ad_unit: '' })), { keys: s.keys, store, now: () => NOW, allowedAdUnits: ['1234567890'] })).toMatchObject({ status: 403 });
    expect(await handleAdMobSsv('', { keys: s.keys, store })).toEqual({ status: 200, outcome: 'empty' });
    expect(store.size).toBe(0);
  });

  it('returns 503 when keys or storage are unavailable, so AdMob retries', async () => {
    const q = s.query(params());
    const keys = { getKey: async () => { throw new Error('keys down'); } };
    expect(await handleAdMobSsv(q, { keys, store: createMemorySsvStore(), now: () => NOW })).toMatchObject({ status: 503, reason: 'keys down' });
    const store = { putIfAbsent: async () => { throw new Error('db down'); }, getByRef: async () => null };
    expect(await handleAdMobSsv(q, { keys: s.keys, store, now: () => NOW, maxAgeMs: 5000 })).toMatchObject({ status: 503, reason: 'db down' });
    const strKeys = { getKey: async () => { throw 'plain'; } };
    expect(await handleAdMobSsv(q, { keys: strKeys, store: createMemorySsvStore(), now: () => NOW })).toMatchObject({ status: 503, reason: 'plain' });
    const strStore = { putIfAbsent: async () => { throw 'plain'; }, getByRef: async () => null };
    expect(await handleAdMobSsv(q, { keys: s.keys, store: strStore, now: () => NOW })).toMatchObject({ status: 503, reason: 'plain' });
  });
});

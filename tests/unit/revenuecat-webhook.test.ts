import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { authorizationMatches, createMemoryRevenueCatEventStore, handleRevenueCatWebhook, verifyRevenueCatWebhook, type RevenueCatEventStore } from '@brilliance/monetization-ssv';

const deliveries = JSON.parse(readFileSync(join(import.meta.dirname, '../fixtures/revenuecat/webhooks.json'), 'utf8')) as unknown[];
const AUTH = 'Bearer test-only-not-a-secret';

describe('RevenueCat webhook (BUM-02 server record, fixture)', () => {
  it('records each event once; a retried delivery is acknowledged as duplicate', async () => {
    const store = createMemoryRevenueCatEventStore();
    const out = [];
    for (const d of deliveries) out.push(await handleRevenueCatWebhook(AUTH, JSON.stringify(d), { authorization: AUTH, store, now: () => 1 }));
    expect(out.map((r) => r.outcome)).toEqual(['recorded', 'duplicate', 'recorded', 'recorded', 'recorded', 'recorded', 'recorded']);
    expect(out.every((r) => r.status === 200)).toBe(true);
    expect(store.events().map((e) => e.id)).toEqual(['evt-1', 'evt-2', 'evt-3', 'evt-4', 'evt-5', 'evt-6']);
    expect(store.events().find((e) => e.id === 'evt-5')).toMatchObject({ environment: 'SANDBOX', transactionId: 't-5', eventAtMs: 1798761600000 });
  });

  it('a wrong or missing Authorization header is 401 and records nothing', async () => {
    const store = createMemoryRevenueCatEventStore();
    for (const h of ['Bearer wrong', '', null, undefined, `${AUTH} `]) {
      expect(await handleRevenueCatWebhook(h, deliveries[0], { authorization: AUTH, store })).toMatchObject({ status: 401, outcome: 'rejected' });
    }
    expect(store.events()).toHaveLength(0);
    expect(authorizationMatches(AUTH, AUTH)).toBe(true);
    expect(() => authorizationMatches(AUTH, '')).toThrow(/empty/);
    expect(await handleRevenueCatWebhook(AUTH, deliveries[0], { authorization: '', store })).toMatchObject({ status: 503, outcome: 'unavailable' });
  });

  it('malformed bodies are 400', () => {
    const v = (b: unknown) => verifyRevenueCatWebhook(AUTH, b, { authorization: AUTH });
    expect(v('{')).toMatchObject({ ok: false, status: 400 });
    expect(v({})).toMatchObject({ ok: false, status: 400 });
    expect(v({ event: [] })).toMatchObject({ ok: false, status: 400 });
    expect(v({ event: { id: 'x' } })).toMatchObject({ ok: false, status: 400 });
    expect(v({ event: { id: 'x', type: 'TEST', environment: 'STAGING' } })).toMatchObject({ ok: false, status: 400 });
    expect(v({ event: { id: 'x', type: 'TEST', environment: 'SANDBOX' } })).toMatchObject({ ok: true, record: { appUserId: null, eventAtMs: null } });
  });

  it('a failing store is 503 so RevenueCat retries', async () => {
    const store: RevenueCatEventStore = { putIfAbsent: () => Promise.reject(new Error('db down')) };
    expect(await handleRevenueCatWebhook(AUTH, deliveries[0], { authorization: AUTH, store })).toMatchObject({ status: 503, outcome: 'unavailable', reason: 'db down' });
  });
});

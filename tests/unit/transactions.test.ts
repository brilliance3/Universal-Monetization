import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseRevenueCatEvents, summarizeTransactions } from '@brilliance/monetization-revenue-engine';

const deliveries = JSON.parse(readFileSync(join(import.meta.dirname, '../fixtures/revenuecat/webhooks.json'), 'utf8')) as unknown[];

describe('IAP revenue from RevenueCat events (BUM-04)', () => {
  it('dedupes deliveries and transactions, keeps sandbox out, labels every figure', () => {
    const p = parseRevenueCatEvents(deliveries);
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.value).toMatchObject({ duplicateEvents: 1, duplicateTransactions: 0, invalid: 0 });
    const s = summarizeTransactions(p.value);
    expect(s).toMatchObject({ production: 5, sandboxExcluded: 1, nonRevenueEvents: 1 });
    const krw = s.byCurrency.find((c) => c.currency === 'KRW')!;
    expect(krw).toMatchObject({ charges: 1, refunds: 0, gross: { value: 3300, basis: 'actual' }, storeFee: { value: 495, basis: 'estimate' }, net: { value: 2805, basis: 'estimate' } });
    const usd = s.byCurrency.find((c) => c.currency === 'USD')!;
    // Two charges of 4.99, one refunded: net = 9.98 − 4.99 − (fee 1.50 − fee back 0.75)
    expect(usd).toMatchObject({ charges: 2, refunds: 1, gross: { value: 9.98 }, refunded: { value: 4.99 }, storeFee: { value: 0.75 }, net: { value: 4.24 } });
    expect(s.usd.gross).toEqual({ value: 12.27, basis: 'estimate' });
    expect(s.payout).toEqual({ value: null, basis: 'unknown' });
    expect(s.byCountry.map((c) => c.country)).toEqual(['KR', 'US']);
    expect(s.monthlyNetUsd.basis).toBe('estimate');
  });

  it('a re-sent transaction under a new event id is counted once', () => {
    const e = (id: string) => ({ event: { id, type: 'INITIAL_PURCHASE', environment: 'PRODUCTION', transaction_id: 't-9', price: 1, price_in_purchased_currency: 1, currency: 'USD', takehome_percentage: 0.7, event_timestamp_ms: 0 } });
    const p = parseRevenueCatEvents([e('a'), e('b')]);
    expect(p.ok && p.value).toMatchObject({ duplicateEvents: 0, duplicateTransactions: 1 });
    expect(p.ok && summarizeTransactions(p.value).byCurrency[0]!.gross.value).toBe(1);
  });

  it('a missing price or take-home makes the figure unknown, never 0', () => {
    const p = parseRevenueCatEvents([{ id: 'x', type: 'RENEWAL', environment: 'PRODUCTION', transaction_id: 't', currency: 'EUR', price_in_purchased_currency: 3, event_timestamp_ms: 0 }]);
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    const s = summarizeTransactions(p.value);
    expect(s.byCurrency[0]).toMatchObject({ gross: { value: 3, basis: 'actual' }, storeFee: { value: null, basis: 'unknown' }, net: { value: null, basis: 'unknown' } });
    expect(s.usd.gross).toEqual({ value: null, basis: 'unknown' });
    expect(s.monthlyNetUsd).toEqual({ value: null, basis: 'unknown' });
  });

  it('only sandbox events: no revenue at all', () => {
    const p = parseRevenueCatEvents([{ event: { id: 's', type: 'INITIAL_PURCHASE', environment: 'SANDBOX', price: 9, currency: 'USD', price_in_purchased_currency: 9 } }]);
    const s = p.ok ? summarizeTransactions(p.value) : null;
    expect(s).toMatchObject({ production: 0, sandboxExcluded: 1, byCurrency: [], usd: { gross: { value: null, basis: 'unknown' }, net: { value: null, basis: 'unknown' } } });
  });

  it('a refund without a price is still a refund and makes net unknown', () => {
    const p = parseRevenueCatEvents([
      { id: 'c', type: 'INITIAL_PURCHASE', environment: 'PRODUCTION', transaction_id: 't', currency: 'USD', price: 5, price_in_purchased_currency: 5, takehome_percentage: 0.85, event_timestamp_ms: 0 },
      { id: 'r', type: 'CANCELLATION', cancel_reason: 'CUSTOMER_SUPPORT', environment: 'PRODUCTION', transaction_id: 't', currency: 'USD', event_timestamp_ms: 1 },
    ]);
    const s = p.ok ? summarizeTransactions(p.value) : null;
    expect(s?.byCurrency[0]).toMatchObject({ charges: 1, refunds: 1, refunded: { value: null, basis: 'unknown' }, net: { value: null, basis: 'unknown' } });
  });

  it('JSON Lines input and invalid items', () => {
    const jsonl = `${JSON.stringify(deliveries[0])}\n\n${JSON.stringify({ nope: 1 })}\n`;
    const p = parseRevenueCatEvents(jsonl);
    expect(p.ok && p.value).toMatchObject({ invalid: 1, transactions: [expect.objectContaining({ eventId: 'evt-1', kind: 'charge', country: 'KR' })] });
    expect(parseRevenueCatEvents('{oops').ok).toBe(false);
    expect(parseRevenueCatEvents({}).ok).toBe(false);
  });
});

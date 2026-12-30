/**
 * In-app purchase revenue from RevenueCat webhook events (BUM-04). Pure functions: the CLI reads the file.
 *
 * Only PRODUCTION events count. SANDBOX (test) purchases are counted separately and never become revenue.
 * Every figure says what it is: `actual` = the price the store charged as RevenueCat reported it,
 * `estimate` = derived with an assumption (USD conversion, store fee from `takehome_percentage`),
 * `unknown` = not derivable (null, never 0). The store payout itself is always unknown here.
 */
import type { ParseResult } from './index.js';

export type FigureBasis = 'actual' | 'estimate' | 'unknown';

export interface Figure {
  value: number | null;
  basis: FigureBasis;
}

export interface PurchaseTransaction {
  eventId: string;
  type: string;
  environment: 'SANDBOX' | 'PRODUCTION';
  transactionId: string | null;
  productId: string | null;
  store: string | null;
  /** ISO timestamp of the event. */
  at: string | null;
  currency: string | null;
  /** Price in the purchase currency. Negative for a refund. */
  priceLocal: number | null;
  /** RevenueCat's USD conversion. Negative for a refund. */
  priceUsd: number | null;
  /** Share the developer keeps (0–1), as RevenueCat reports it. */
  takehome: number | null;
  country: string | null;
  kind: 'charge' | 'refund' | 'none';
}

export interface ParsedTransactions {
  transactions: PurchaseTransaction[];
  /** Deliveries dropped as duplicates of an event id already seen. */
  duplicateEvents: number;
  /** Charges or refunds dropped because the same transaction id was already counted. */
  duplicateTransactions: number;
  /** Items that were not RevenueCat events (missing id/type/environment). */
  invalid: number;
}

const CHARGE_TYPES = new Set(['INITIAL_PURCHASE', 'RENEWAL', 'NON_RENEWING_PURCHASE']);
const obj = (v: unknown): Record<string, unknown> | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Accepts webhook bodies (`{event}`), stored records (`{event, …}`) or bare event objects, as an array or JSON Lines text. */
export function parseRevenueCatEvents(input: unknown): ParseResult<ParsedTransactions> {
  let items: unknown[];
  if (Array.isArray(input)) items = input;
  else if (typeof input === 'string') {
    try {
      items = input.split(/\r?\n/).filter((l) => l.trim() !== '').map((l) => JSON.parse(l) as unknown);
    } catch {
      return { ok: false, reason: 'not JSON Lines' };
    }
  } else return { ok: false, reason: 'expected an array of RevenueCat webhook events or JSON Lines' };

  const seenEvents = new Set<string>();
  const seenTx = new Set<string>();
  const out: ParsedTransactions = { transactions: [], duplicateEvents: 0, duplicateTransactions: 0, invalid: 0 };
  for (const item of items) {
    const o = obj(item);
    const e = obj(o?.['event']) ?? o;
    const id = str(e?.['id']);
    const type = str(e?.['type']);
    const environment = e?.['environment'];
    if (!e || !id || !type || (environment !== 'SANDBOX' && environment !== 'PRODUCTION')) { out.invalid++; continue; }
    if (seenEvents.has(id)) { out.duplicateEvents++; continue; }
    seenEvents.add(id);
    const priceUsd = num(e['price']);
    const priceLocal = num(e['price_in_purchased_currency']);
    const negative = (priceLocal ?? priceUsd ?? 0) < 0;
    // RevenueCat marks a refund as a CANCELLATION with cancel_reason CUSTOMER_SUPPORT and a negative price; either sign counts,
    // so a refund without a price still makes the totals unknown instead of being dropped.
    const refund = negative || (type === 'CANCELLATION' && e['cancel_reason'] === 'CUSTOMER_SUPPORT');
    const kind: PurchaseTransaction['kind'] = refund ? 'refund' : CHARGE_TYPES.has(type) ? 'charge' : 'none';
    const transactionId = str(e['transaction_id']);
    if (kind !== 'none' && transactionId) {
      const key = `${environment}:${kind}:${transactionId}`;
      if (seenTx.has(key)) { out.duplicateTransactions++; continue; }
      seenTx.add(key);
    }
    const ms = num(e['event_timestamp_ms']) ?? num(e['purchased_at_ms']);
    const takehome = num(e['takehome_percentage']);
    out.transactions.push({
      eventId: id, type, environment, transactionId, productId: str(e['product_id']), store: str(e['store']),
      at: ms === null ? null : new Date(ms).toISOString(),
      currency: str(e['currency']), priceLocal, priceUsd,
      takehome: takehome !== null && takehome >= 0 && takehome <= 1 ? takehome : null,
      country: str(e['country_code']), kind,
    });
  }
  return { ok: true, value: out };
}

export interface CurrencyTotals {
  currency: string;
  charges: number;
  refunds: number;
  /** Sum of charged prices: what users paid, as the store reported it (may include sales tax/VAT). */
  gross: Figure;
  /** Sum of refunded amounts (positive number). */
  refunded: Figure;
  /** Store fee from RevenueCat's take-home share; unknown if any transaction lacks it. */
  storeFee: Figure;
  /** gross − refunded − storeFee. */
  net: Figure;
}

export interface TransactionSummary {
  from: string | null;
  to: string | null;
  production: number;
  sandboxExcluded: number;
  nonRevenueEvents: number;
  byCurrency: CurrencyTotals[];
  /** RevenueCat's USD conversion of the same figures. */
  usd: { gross: Figure; refunded: Figure; storeFee: Figure; net: Figure };
  byCountry: Array<{ country: string; charges: number; grossUsd: number | null }>;
  byMonth: Array<{ month: string; charges: number; refunds: number; netUsd: number | null }>;
  /** Monthly net USD over the covered span (estimate); null when unknown or the span is under a day. */
  monthlyNetUsd: Figure;
  /** Never known from webhook events: the store's payout report is the only source. */
  payout: Figure;
}

const round = (n: number) => Math.round(n * 100) / 100;
const fig = (value: number | null, basis: FigureBasis): Figure => (value === null ? { value: null, basis: 'unknown' } : { value: round(value), basis });

function totals(list: PurchaseTransaction[], price: (t: PurchaseTransaction) => number | null, grossBasis: FigureBasis) {
  const charges = list.filter((t) => t.kind === 'charge');
  const refunds = list.filter((t) => t.kind === 'refund');
  const sum = (xs: PurchaseTransaction[]) => (xs.some((t) => price(t) === null) ? null : xs.reduce((a, t) => a + Math.abs(price(t)!), 0));
  const gross = sum(charges);
  const refunded = sum(refunds);
  const fee = charges.some((t) => t.takehome === null || price(t) === null) ? null : charges.reduce((a, t) => a + price(t)! * (1 - t.takehome!), 0);
  // A refund returns the developer's share too; RevenueCat's take-home on the refund event is used when present.
  const feeBack = refunds.some((t) => t.takehome === null || price(t) === null) ? null : refunds.reduce((a, t) => a + Math.abs(price(t)!) * (1 - t.takehome!), 0);
  const storeFee = fee === null || feeBack === null ? null : fee - feeBack;
  const net = gross === null || refunded === null || storeFee === null ? null : gross - refunded - storeFee;
  return { charges: charges.length, refunds: refunds.length, gross: fig(gross, grossBasis), refunded: fig(refunded, grossBasis), storeFee: fig(storeFee, 'estimate'), net: fig(net, 'estimate') };
}

export function summarizeTransactions(parsed: ParsedTransactions): TransactionSummary {
  const prod = parsed.transactions.filter((t) => t.environment === 'PRODUCTION');
  const money = prod.filter((t) => t.kind !== 'none');
  const times = money.map((t) => t.at).filter((x): x is string => x !== null).sort();
  const currencies = [...new Set(money.map((t) => t.currency ?? 'UNKNOWN'))].sort();
  const byCurrency = currencies.map((c) => {
    const list = money.filter((t) => (t.currency ?? 'UNKNOWN') === c);
    return { currency: c, ...totals(list, (t) => (c === 'UNKNOWN' ? null : t.priceLocal), 'actual') };
  });
  // No production purchase or refund: nothing is known, which is not the same as 0.
  const usdT = money.length ? totals(money, (t) => t.priceUsd, 'estimate') : { gross: fig(null, 'estimate'), refunded: fig(null, 'estimate'), storeFee: fig(null, 'estimate'), net: fig(null, 'estimate') };
  const countries = [...new Set(money.filter((t) => t.kind === 'charge').map((t) => t.country ?? 'unknown'))].sort();
  const byCountry = countries.map((country) => {
    const list = money.filter((t) => t.kind === 'charge' && (t.country ?? 'unknown') === country);
    return { country, charges: list.length, grossUsd: list.some((t) => t.priceUsd === null) ? null : round(list.reduce((a, t) => a + t.priceUsd!, 0)) };
  });
  const months = [...new Set(money.map((t) => t.at?.slice(0, 7) ?? 'unknown'))].sort();
  const byMonth = months.map((month) => {
    const list = money.filter((t) => (t.at?.slice(0, 7) ?? 'unknown') === month);
    const t = totals(list, (x) => x.priceUsd, 'estimate');
    return { month, charges: t.charges, refunds: t.refunds, netUsd: t.net.value };
  });
  const spanDays = times.length >= 2 ? (Date.parse(times.at(-1)!) - Date.parse(times[0]!)) / 86_400_000 : 0;
  const monthly = usdT.net.value === null || spanDays < 1 ? null : (usdT.net.value / spanDays) * 30;
  return {
    from: times[0] ?? null,
    to: times.at(-1) ?? null,
    production: prod.length,
    sandboxExcluded: parsed.transactions.length - prod.length,
    nonRevenueEvents: prod.length - money.length,
    byCurrency,
    usd: { gross: usdT.gross, refunded: usdT.refunded, storeFee: usdT.storeFee, net: usdT.net },
    byCountry,
    byMonth,
    monthlyNetUsd: fig(monthly, 'estimate'),
    payout: { value: null, basis: 'unknown' },
  };
}

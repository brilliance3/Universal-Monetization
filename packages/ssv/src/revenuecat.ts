import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * RevenueCat webhook receiver: Authorization check, minimal validation and an idempotent record.
 *
 * Field names follow RevenueCat's webhook documentation (`event.id`, `type`, `environment`, `transaction_id`, …).
 * Checked against that documentation and fixtures only, not against a live webhook delivery.
 * RevenueCat authenticates webhooks with the Authorization header value configured in its dashboard,
 * not with a signature: keep that value secret, serve the endpoint over HTTPS and rotate it if it leaks.
 */

export type RevenueCatEnvironment = 'SANDBOX' | 'PRODUCTION';

/** One webhook event, as stored. `appUserId` is the app's own opaque id; never put e-mail addresses there. */
export interface RevenueCatEventRecord {
  /** RevenueCat event id (idempotency key: RevenueCat retries deliveries). */
  id: string;
  type: string;
  environment: RevenueCatEnvironment;
  appUserId: string | null;
  productId: string | null;
  transactionId: string | null;
  originalTransactionId: string | null;
  /** Event time in ms (`event_timestamp_ms`, else `purchased_at_ms`). */
  eventAtMs: number | null;
  /** The raw `event` object, for export (`bum revenue-export`). */
  event: Record<string, unknown>;
  receivedAt: number;
}

export interface RevenueCatEventStore {
  /** Insert unless an event with the same id exists. Must be atomic. */
  putIfAbsent(record: RevenueCatEventRecord): Promise<'created' | 'exists'>;
}

export type RevenueCatVerifyResult = { ok: true; record: RevenueCatEventRecord } | { ok: false; status: 400 | 401; reason: string };

const str = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Constant-time comparison of the Authorization header with the configured value. */
export function authorizationMatches(header: string | null | undefined, expected: string): boolean {
  if (!expected) throw new Error('revenuecat webhook: the expected Authorization value is empty');
  if (typeof header !== 'string') return false;
  // Hash both sides so the comparison takes the same time whatever the lengths.
  const a = createHash('sha256').update(header).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/** Verify and parse one delivery. `body` is the raw request body (string) or an already parsed object. */
export function verifyRevenueCatWebhook(authorizationHeader: string | null | undefined, body: unknown, options: { authorization: string; now?: () => number }): RevenueCatVerifyResult {
  if (!authorizationMatches(authorizationHeader, options.authorization)) return { ok: false, status: 401, reason: 'Authorization header does not match' };
  let parsed: unknown = body;
  if (typeof body === 'string') {
    try { parsed = JSON.parse(body); } catch { return { ok: false, status: 400, reason: 'body is not JSON' }; }
  }
  const event = (parsed as { event?: unknown } | null)?.event;
  if (typeof event !== 'object' || event === null || Array.isArray(event)) return { ok: false, status: 400, reason: 'missing "event" object' };
  const e = event as Record<string, unknown>;
  const id = str(e['id']);
  const type = str(e['type']);
  const environment = e['environment'];
  if (!id || !type) return { ok: false, status: 400, reason: 'event.id and event.type are required' };
  if (environment !== 'SANDBOX' && environment !== 'PRODUCTION') return { ok: false, status: 400, reason: 'event.environment must be SANDBOX or PRODUCTION' };
  return {
    ok: true,
    record: {
      id, type, environment,
      appUserId: str(e['app_user_id']),
      productId: str(e['product_id']),
      transactionId: str(e['transaction_id']),
      originalTransactionId: str(e['original_transaction_id']),
      eventAtMs: num(e['event_timestamp_ms']) ?? num(e['purchased_at_ms']),
      event: e,
      receivedAt: (options.now ?? Date.now)(),
    },
  };
}

export interface RevenueCatWebhookResult {
  /** HTTP status to return. 200 stops RevenueCat retrying; 503 asks it to retry. */
  status: 200 | 400 | 401 | 503;
  outcome: 'recorded' | 'duplicate' | 'rejected' | 'unavailable';
  reason?: string;
  record?: RevenueCatEventRecord;
}

/**
 * Framework-free handler. Pass the Authorization header and the raw body; send back `status`.
 * A retried delivery is acknowledged with 200 and recorded once. Never throws.
 * Entitlements in the app still come from RevenueCat (`getCustomerInfo`): this record is for the server's
 * own bookkeeping and revenue export, and SANDBOX events are never revenue.
 */
export async function handleRevenueCatWebhook(authorizationHeader: string | null | undefined, body: unknown, options: { authorization: string; store: RevenueCatEventStore; now?: () => number }): Promise<RevenueCatWebhookResult> {
  let v: RevenueCatVerifyResult;
  try {
    v = verifyRevenueCatWebhook(authorizationHeader, body, options);
  } catch (e) {
    return { status: 503, outcome: 'unavailable', reason: e instanceof Error ? e.message : String(e) };
  }
  if (!v.ok) return { status: v.status, outcome: 'rejected', reason: v.reason };
  try {
    const put = await options.store.putIfAbsent(v.record);
    return { status: 200, outcome: put === 'created' ? 'recorded' : 'duplicate', record: v.record };
  } catch (e) {
    return { status: 503, outcome: 'unavailable', reason: e instanceof Error ? e.message : String(e) };
  }
}

/** In-memory store for tests and local development. `events()` lists them in arrival order. */
export function createMemoryRevenueCatEventStore(): RevenueCatEventStore & { events(): RevenueCatEventRecord[] } {
  const byId = new Map<string, RevenueCatEventRecord>();
  return {
    async putIfAbsent(record) {
      if (byId.has(record.id)) return 'exists';
      byId.set(record.id, structuredClone(record));
      return 'created';
    },
    events: () => [...byId.values()].map((r) => structuredClone(r)),
  };
}

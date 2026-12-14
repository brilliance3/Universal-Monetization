import type { AdMobSsvCallback } from './admob.js';

/** One verified reward callback. Holds no personal data beyond the optional `userId` the app chose to send. */
export interface SsvRecord {
  /** AdMob transaction id (idempotency key). */
  transactionId: string;
  /** `custom_data`: the client's `verificationRef`; null if the ad had none. */
  verificationRef: string | null;
  userId: string | null;
  rewardItem: string | null;
  rewardAmount: number | null;
  adUnit: string | null;
  callbackTimestamp: number;
  receivedAt: number;
}

export interface SsvStore {
  /** Insert unless a record with the same transaction id exists. Must be atomic. */
  putIfAbsent(record: SsvRecord): Promise<'created' | 'exists'>;
  getByRef(verificationRef: string): Promise<SsvRecord | null>;
}

export function recordFromCallback(cb: AdMobSsvCallback, receivedAt: number): SsvRecord {
  return {
    transactionId: cb.transactionId,
    verificationRef: cb.customData,
    userId: cb.userId,
    rewardItem: cb.rewardItem,
    rewardAmount: cb.rewardAmount,
    adUnit: cb.adUnit,
    callbackTimestamp: cb.timestamp,
    receivedAt,
  };
}

/** In-memory store for tests and local development. */
export function createMemorySsvStore(): SsvStore & { readonly size: number } {
  const byTx = new Map<string, SsvRecord>();
  const byRef = new Map<string, SsvRecord>();
  return {
    get size() { return byTx.size; },
    async putIfAbsent(record) {
      if (byTx.has(record.transactionId)) return 'exists';
      byTx.set(record.transactionId, { ...record });
      if (record.verificationRef && !byRef.has(record.verificationRef)) byRef.set(record.verificationRef, { ...record });
      return 'created';
    },
    async getByRef(ref) {
      const r = byRef.get(ref);
      return r ? { ...r } : null;
    },
  };
}

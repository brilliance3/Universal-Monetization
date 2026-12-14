import { verifyAdMobCallback, type KeyProvider } from './admob.js';
import { recordFromCallback, type SsvRecord, type SsvStore } from './store.js';

export interface SsvHandlerOptions {
  keys: KeyProvider;
  store: SsvStore;
  /** Accept callbacks only for these ad unit ids (recommended in production). */
  allowedAdUnits?: readonly string[];
  now?: () => number;
  maxAgeMs?: number;
}

export interface SsvHandlerResult {
  /** HTTP status to return to AdMob. 200 tells AdMob to stop retrying. */
  status: 200 | 400 | 403 | 503;
  outcome: 'recorded' | 'duplicate' | 'rejected' | 'empty' | 'unavailable';
  reason?: string;
  record?: SsvRecord;
}

/**
 * Handle an AdMob SSV GET callback. Framework-free: pass the raw query string and send
 * back `status`. Duplicates (AdMob retries) are acknowledged with 200 and recorded once.
 * A callback without query parameters (e.g. a reachability check) gets 200 and no record.
 * Never throws.
 */
export async function handleAdMobSsv(rawQuery: string, options: SsvHandlerOptions): Promise<SsvHandlerResult> {
  const query = rawQuery.replace(/^\?/, '');
  if (query === '') return { status: 200, outcome: 'empty' };
  let verified;
  try {
    verified = await verifyAdMobCallback(query, options.keys, { ...(options.now ? { now: options.now } : {}), ...(options.maxAgeMs ? { maxAgeMs: options.maxAgeMs } : {}) });
  } catch (e) {
    // Keys could not be fetched: ask AdMob to retry later.
    return { status: 503, outcome: 'unavailable', reason: e instanceof Error ? e.message : String(e) };
  }
  if (!verified.ok) return { status: 403, outcome: 'rejected', reason: verified.reason };
  const cb = verified.callback;
  if (options.allowedAdUnits && (!cb.adUnit || !options.allowedAdUnits.includes(cb.adUnit))) {
    return { status: 403, outcome: 'rejected', reason: 'ad unit not allowed' };
  }
  const record = recordFromCallback(cb, (options.now ?? Date.now)());
  try {
    const put = await options.store.putIfAbsent(record);
    return { status: 200, outcome: put === 'created' ? 'recorded' : 'duplicate', record };
  } catch (e) {
    return { status: 503, outcome: 'unavailable', reason: e instanceof Error ? e.message : String(e) };
  }
}

export interface Verdict {
  /** true once a signed callback for this reference was recorded; null while none has arrived. */
  verified: true | null;
  rewardItem?: string | null;
  rewardAmount?: number | null;
}

/**
 * Look up the verdict for a client's `verificationRef`. The client then calls
 * `monetization.confirmRewardVerification(transactionId, true)` when `verified` is true.
 * There is no negative verdict: an unverified reward simply never arrives — the app
 * decides how long to wait before giving up.
 */
export async function verdictFor(store: SsvStore, verificationRef: string): Promise<Verdict> {
  if (!verificationRef || verificationRef.length > 128) return { verified: null };
  const r = await store.getByRef(verificationRef);
  return r ? { verified: true, rewardItem: r.rewardItem, rewardAmount: r.rewardAmount } : { verified: null };
}

import {
  systemClock,
  type AiTierConfig,
  type AiUsageConfig,
  type Clock,
  type StorageAdapter,
} from '@brilliance/monetization-config-schema';

/**
 * AI usage tiers and quotas.
 *
 * Pure functions ({@link evaluateAiUsage}, {@link consumeAiUsage}, {@link grantAiUnits}) work on a
 * plain {@link AiUsageState}, so the app's server can run exactly the same rules on its own copy
 * of the state — and it must: a client-side counter can be reset by reinstalling the app, so the
 * {@link AiUsageMeter} here is for display and for skipping calls that would be refused anyway.
 *
 * Units are spent in this order: the tier's daily/monthly quota, then today's rewarded bonus,
 * then purchased credits. Purchased credits never expire (App Store Review Guideline 3.1.1);
 * rewarded bonus units are valid until the next day boundary.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** Storage format version. A later version may only add fields (same contract as the frequency state). */
const STATE_VERSION = 1;
/** Grant references kept for duplicate detection. */
const MAX_REFS = 200;

export interface AiUsageState {
  v: number;
  /** Day index (days since the epoch, shifted by the day-boundary offset) the daily counters belong to. */
  day: number;
  dayUsed: number;
  /** Calendar month (`YYYY-MM`, shifted by the same offset) the monthly counter belongs to. */
  month: string;
  monthUsed: number;
  /** Rewarded top-ups granted today. */
  topUpsToday: number;
  /** Rewarded bonus units left today. */
  bonus: number;
  /** Purchased credits. Never expire. */
  credits: number;
  /** References of settled grants (reward transactions, store transactions): grants are idempotent. */
  refs: string[];
  /** Explicit permission to send user content to a third-party AI provider; `null` = not asked yet. */
  dataSharingConsent: boolean | null;
  /** Highest clock value ever seen; protects the daily reset against a device clock rolled forward and back. */
  maxSeenAt: number;
}

export type AiUsageCode = 'ALLOWED' | 'AI_DISABLED' | 'AI_CONSENT_REQUIRED' | 'DAILY_QUOTA_REACHED' | 'MONTHLY_QUOTA_REACHED';

/** What the app may offer when a request is refused for quota. The app still asks the policy engine before showing an ad. */
export type AiUsageOffer = 'rewarded_top_up' | 'upgrade';

export interface AiUsageDecision {
  allowed: boolean;
  code: AiUsageCode;
  tier: string;
  /** Units left in the tier's quota now (`null` = unlimited). */
  quotaRemaining: number | null;
  bonusRemaining: number;
  credits: number;
  /** Everything spendable now (`null` = unlimited). */
  totalRemaining: number | null;
  offers: AiUsageOffer[];
  /** When the daily counter resets (ms since epoch). */
  dailyResetAt: number;
}

export interface AiUsageTiming {
  now: number;
  /**
   * Offset of the day boundary from UTC midnight, in minutes (e.g. 540 resets at midnight in Seoul).
   * Use one fixed value per app, on the client and on the server.
   */
  dayOffsetMinutes?: number;
}

function shifted(t: AiUsageTiming): number {
  return t.now + (t.dayOffsetMinutes ?? 0) * 60_000;
}

export function dayIndexOf(t: AiUsageTiming): number {
  return Math.floor(shifted(t) / DAY_MS);
}

export function monthKeyOf(t: AiUsageTiming): string {
  const d = new Date(shifted(t));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function emptyAiUsageState(t: AiUsageTiming): AiUsageState {
  return {
    v: STATE_VERSION, day: dayIndexOf(t), dayUsed: 0, month: monthKeyOf(t), monthUsed: 0,
    topUpsToday: 0, bonus: 0, credits: 0, refs: [], dataSharingConsent: null, maxSeenAt: t.now,
  };
}

/** Bring the counters up to `now`: a new day clears daily usage, top-ups and bonus; a new month clears monthly usage. */
export function rollAiUsageState(state: AiUsageState, t: AiUsageTiming): AiUsageState {
  // A clock moved backwards never re-opens a day that already passed.
  const at = { ...t, now: Math.max(t.now, state.maxSeenAt) };
  const day = dayIndexOf(at);
  const month = monthKeyOf(at);
  const next = { ...state, refs: [...state.refs], maxSeenAt: at.now };
  if (day > state.day) {
    next.day = day; next.dayUsed = 0; next.topUpsToday = 0; next.bonus = 0;
  }
  if (month > state.month) {
    next.month = month; next.monthUsed = 0;
  }
  return next;
}

/** Larger capacity first: no daily limit beats any daily limit, then the larger daily, then the larger monthly quota. */
function capacity(t: AiTierConfig): [number, number] {
  return [t.dailyQuota ?? Number.POSITIVE_INFINITY, t.monthlyQuota ?? Number.POSITIVE_INFINITY];
}

function larger(a: AiTierConfig, b: AiTierConfig): boolean {
  const [ad, am] = capacity(a);
  const [bd, bm] = capacity(b);
  return ad !== bd ? ad > bd : am > bm;
}

/**
 * The tier a user gets: among the tiers unlocked by an owned entitlement or product, the one with
 * the largest quota; the free tier when none is owned.
 */
export function resolveAiTier(ai: AiUsageConfig, products: readonly string[]): AiTierConfig {
  const owned = new Set(products);
  let best = ai.tiers.find((t) => t.id === ai.freeTier) ?? ai.tiers[0]!;
  for (const t of ai.tiers) {
    if (t.entitlement && owned.has(t.entitlement) && larger(t, best)) best = t;
  }
  return best;
}

function quotaRemaining(state: AiUsageState, tier: AiTierConfig): number | null {
  const d = tier.dailyQuota === null ? null : Math.max(0, tier.dailyQuota - state.dayUsed);
  const m = tier.monthlyQuota === null ? null : Math.max(0, tier.monthlyQuota - state.monthUsed);
  if (d === null) return m;
  if (m === null) return d;
  return Math.min(d, m);
}

export interface AiUsageInput extends AiUsageTiming {
  ai: AiUsageConfig;
  state: AiUsageState;
  /** Entitlement / product ids the user owns. */
  products: readonly string[];
  /** Units the next request needs. Default 1. */
  units?: number;
}

/** Whether a request of `units` may go ahead now, and what to offer if not. Pure. */
export function evaluateAiUsage(input: AiUsageInput): AiUsageDecision {
  const { ai } = input;
  const state = rollAiUsageState(input.state, input);
  const units = Math.max(1, Math.floor(input.units ?? 1));
  const tier = resolveAiTier(ai, input.products);
  const quota = quotaRemaining(state, tier);
  const total = quota === null ? null : quota + state.bonus + state.credits;
  const base = {
    tier: tier.id, quotaRemaining: quota, bonusRemaining: state.bonus, credits: state.credits, totalRemaining: total,
    dailyResetAt: (state.day + 1) * DAY_MS - (input.dayOffsetMinutes ?? 0) * 60_000,
  };
  if (!ai.enabled) return { ...base, allowed: false, code: 'AI_DISABLED', offers: [] };
  if (ai.dataSharingConsentRequired && state.dataSharingConsent !== true) {
    return { ...base, allowed: false, code: 'AI_CONSENT_REQUIRED', offers: [] };
  }
  if (total === null || total >= units) return { ...base, allowed: true, code: 'ALLOWED', offers: [] };

  const monthlyBlocks = tier.monthlyQuota !== null && state.monthUsed >= tier.monthlyQuota;
  const offers: AiUsageOffer[] = [];
  const top = ai.rewardedTopUp;
  // Ads for units are offered on the free tier only: paying users are never asked to watch ads.
  if (top.enabled && top.maxPerDay > 0 && state.topUpsToday < top.maxPerDay && tier.id === ai.freeTier && total + top.unitsPerAd >= units) {
    offers.push('rewarded_top_up');
  }
  if (ai.tiers.some((t) => t.entitlement && larger(t, tier))) offers.push('upgrade');
  return { ...base, allowed: false, code: monthlyBlocks ? 'MONTHLY_QUOTA_REACHED' : 'DAILY_QUOTA_REACHED', offers };
}

/**
 * Record `units` spent (after the AI call succeeded). Spends quota, then bonus, then credits.
 * Usage the server allowed beyond the local balance is still counted, never ignored.
 */
export function consumeAiUsage(state: AiUsageState, tier: AiTierConfig, units: number, t: AiUsageTiming): AiUsageState {
  const next = rollAiUsageState(state, t);
  let left = Math.max(0, Math.floor(units));
  const fromQuota = Math.min(left, quotaRemaining(next, tier) ?? left);
  left -= fromQuota;
  const fromBonus = Math.min(left, next.bonus);
  left -= fromBonus;
  const fromCredits = Math.min(left, next.credits);
  left -= fromCredits;
  // Whatever no source covered is booked against the quota, so the local count never under-reports.
  next.dayUsed += fromQuota + left;
  next.monthUsed += fromQuota + left;
  next.bonus -= fromBonus;
  next.credits -= fromCredits;
  return next;
}

export type AiGrantKind = 'rewarded_top_up' | 'purchase';
export type AiGrantOutcome = 'granted' | 'duplicate' | 'limit_reached' | 'disabled' | 'invalid';

export interface AiGrant {
  kind: AiGrantKind;
  /**
   * Idempotency key: the verified reward transaction id, or the store transaction id. The same
   * reference is never granted twice.
   */
  ref: string;
  /** Units for a purchase. A rewarded top-up always grants `ai.rewardedTopUp.unitsPerAd`. */
  units?: number;
}

/** Add units for a verified rewarded ad (bonus, today only) or a purchase (credits, never expire). Pure. */
export function grantAiUnits(
  state: AiUsageState,
  ai: AiUsageConfig,
  grant: AiGrant,
  t: AiUsageTiming,
): { state: AiUsageState; outcome: AiGrantOutcome } {
  const next = rollAiUsageState(state, t);
  if (typeof grant.ref !== 'string' || grant.ref.length === 0) return { state: next, outcome: 'invalid' };
  if (next.refs.includes(grant.ref)) return { state: next, outcome: 'duplicate' };
  if (grant.kind === 'rewarded_top_up') {
    if (!ai.enabled || !ai.rewardedTopUp.enabled) return { state: next, outcome: 'disabled' };
    if (next.topUpsToday >= ai.rewardedTopUp.maxPerDay) return { state: next, outcome: 'limit_reached' };
    next.topUpsToday += 1;
    next.bonus += ai.rewardedTopUp.unitsPerAd;
  } else {
    const units = grant.units;
    if (typeof units !== 'number' || !Number.isInteger(units) || units <= 0) return { state: next, outcome: 'invalid' };
    next.credits += units;
  }
  next.refs = [...next.refs, grant.ref].slice(-MAX_REFS);
  return { state: next, outcome: 'granted' };
}

function isValidState(s: unknown): s is AiUsageState {
  if (typeof s !== 'object' || s === null) return false;
  const o = s as Record<string, unknown>;
  const num = (k: string) => typeof o[k] === 'number' && Number.isFinite(o[k]) && (o[k] as number) >= 0;
  return (
    typeof o['v'] === 'number' && Number.isInteger(o['v']) && o['v'] >= STATE_VERSION &&
    ['day', 'dayUsed', 'monthUsed', 'topUpsToday', 'bonus', 'credits', 'maxSeenAt'].every(num) &&
    typeof o['month'] === 'string' && /^\d{4}-\d{2}$/.test(o['month']) &&
    Array.isArray(o['refs']) && (o['refs'] as unknown[]).every((r) => typeof r === 'string') &&
    (o['dataSharingConsent'] === null || typeof o['dataSharingConsent'] === 'boolean')
  );
}

export interface AiUsageMeterOptions {
  storage: StorageAdapter;
  /** Include the app id so apps sharing a WebView origin don't collide. */
  storageKey: string;
  config: AiUsageConfig;
  clock?: Clock;
  dayOffsetMinutes?: number;
}

/**
 * Persistent client-side meter. Never throws: storage errors are ignored and corrupt state starts
 * fresh — except purchased credits, which the app should restore from its server or the store.
 */
export class AiUsageMeter {
  private state: AiUsageState;
  private config: AiUsageConfig;
  private products: readonly string[] = [];
  /** Top-level fields of the stored state, kept when writing back (a newer SDK may have added some). */
  private extra: Record<string, unknown> = {};
  private writeChain: Promise<void> = Promise.resolve();
  private loaded = false;
  private readonly clock: Clock;

  constructor(private readonly options: AiUsageMeterOptions) {
    this.clock = options.clock ?? systemClock;
    this.config = options.config;
    this.state = emptyAiUsageState(this.timing());
  }

  private timing(): AiUsageTiming {
    return { now: this.clock.now(), dayOffsetMinutes: this.options.dayOffsetMinutes ?? 0 };
  }

  /** Load the stored state. Activity before loading is merged in (larger counters win), never lost. */
  async load(): Promise<void> {
    try {
      const raw = await this.options.storage.get(this.options.storageKey);
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      if (isValidState(parsed) && !this.loaded) {
        const { v, day, dayUsed, month, monthUsed, topUpsToday, bonus, credits, refs, dataSharingConsent, maxSeenAt, ...extra } = parsed;
        this.extra = extra;
        const early = this.state;
        const stored: AiUsageState = { v, day, dayUsed, month, monthUsed, topUpsToday, bonus, credits, refs, dataSharingConsent, maxSeenAt };
        const merged = rollAiUsageState(stored, { ...this.timing(), now: Math.max(this.clock.now(), early.maxSeenAt) });
        const sameDay = merged.day === early.day;
        const sameMonth = merged.month === early.month;
        merged.dayUsed += sameDay ? early.dayUsed : 0;
        merged.monthUsed += sameMonth ? early.monthUsed : 0;
        merged.bonus += sameDay ? early.bonus : 0;
        merged.topUpsToday += sameDay ? early.topUpsToday : 0;
        merged.credits += early.credits;
        merged.refs = [...merged.refs, ...early.refs.filter((r) => !merged.refs.includes(r))].slice(-MAX_REFS);
        if (early.dataSharingConsent !== null) merged.dataSharingConsent = early.dataSharingConsent;
        this.state = merged;
      }
    } catch {
      /* corrupt or unreadable: keep the in-memory state */
    }
    this.loaded = true;
    await this.persist();
  }

  /** Replace the AI config (after a remote config update). */
  setConfig(config: AiUsageConfig): void {
    this.config = config;
  }

  /** Entitlement / product ids the user owns; they select the tier. */
  setProducts(products: readonly string[]): void {
    this.products = [...products];
  }

  /** Record the user's answer to the data-sharing permission request (5.1.2(i)). Withdrawal is `false`. */
  async setDataSharingConsent(granted: boolean): Promise<void> {
    this.state = { ...rollAiUsageState(this.state, this.timing()), dataSharingConsent: granted };
    await this.persist();
  }

  get tier(): AiTierConfig {
    return resolveAiTier(this.config, this.products);
  }

  check(units = 1): AiUsageDecision {
    return evaluateAiUsage({ ai: this.config, state: this.state, products: this.products, units, ...this.timing() });
  }

  /** Record units spent by a request that went ahead. */
  async record(units = 1): Promise<AiUsageDecision> {
    this.state = consumeAiUsage(this.state, this.tier, units, this.timing());
    await this.persist();
    return this.check();
  }

  async grant(grant: AiGrant): Promise<AiGrantOutcome> {
    const r = grantAiUnits(this.state, this.config, grant, this.timing());
    this.state = r.state;
    if (r.outcome === 'granted') await this.persist();
    return r.outcome;
  }

  /** Replace the local state with the server's authoritative copy (e.g. after login or restore). */
  async replaceState(state: AiUsageState): Promise<boolean> {
    if (!isValidState(state)) return false;
    this.state = rollAiUsageState({ ...state, refs: [...state.refs] }, this.timing());
    await this.persist();
    return true;
  }

  snapshot(): AiUsageState {
    return { ...rollAiUsageState(this.state, this.timing()) };
  }

  private persist(): Promise<void> {
    if (!this.loaded) return this.writeChain;
    const payload = JSON.stringify({ ...this.extra, ...this.state });
    this.writeChain = this.writeChain
      .then(() => this.options.storage.set(this.options.storageKey, payload))
      .catch(() => { /* never break the app */ });
    return this.writeChain;
  }
}

import {
  systemClock,
  type AdFormat,
  type Clock,
  type DecisionCode,
  type FrequencyConfig,
  type StorageAdapter,
} from '@brilliance/monetization-config-schema';

const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * Storage format version. Compatibility contract (Phase 5): a later version may only ADD
 * fields. State written by a newer SDK is therefore read through its v1 fields, and its
 * version number and unknown fields are written back untouched, so downgrading the SDK
 * neither resets the user's limits nor destroys the newer data. A breaking change must
 * use a new storage key and migrate from this one.
 */
const STATE_VERSION = 1;
/** Bound on stored impression history (2 days of the strictest-possible usage is far below this). */
const MAX_IMPRESSIONS = 500;

/**
 * Full-screen, non-user-initiated formats share the interstitial budget, so enabling
 * app-open or rewarded-interstitial can never multiply the number of forced ads.
 */
export const FORCED_FULLSCREEN_FORMATS: ReadonlySet<AdFormat> = new Set(['interstitial', 'app_open', 'rewarded_interstitial']);

export interface PersistedFrequencyState {
  v: number;
  firstSeenAt: number;
  completedSessions: number;
  usageMs: number;
  /** Highest clock value ever observed — protects against device-clock rollback. */
  maxSeenAt: number;
  impressions: { f: AdFormat; t: number }[];
}

export interface FrequencyCheck {
  ok: boolean;
  code?: Extract<DecisionCode, 'COOLDOWN_ACTIVE' | 'DAILY_LIMIT_REACHED' | 'SESSION_LIMIT_REACHED' | 'NEW_USER_PROTECTION'>;
  reason?: string;
  retryAfterMs?: number;
}

export interface FrequencySnapshot {
  completedSessions: number;
  usageSeconds: number;
  firstSeenAt: number;
  sessionId: string;
  sessionImpressions: Partial<Record<AdFormat, number>>;
  last24h: Partial<Record<AdFormat, number>>;
  lastShownAt: Partial<Record<AdFormat, number>>;
  clockRollbackDetected: boolean;
}

export interface FrequencyControllerOptions {
  storage: StorageAdapter;
  /** Storage key; include the app id so apps sharing a WebView origin don't collide. */
  storageKey: string;
  clock?: Clock;
  sessionId?: string;
}

function emptyState(now: number): PersistedFrequencyState {
  return { v: STATE_VERSION, firstSeenAt: now, completedSessions: 0, usageMs: 0, maxSeenAt: now, impressions: [] };
}

function isValidState(s: unknown): s is PersistedFrequencyState {
  if (typeof s !== 'object' || s === null) return false;
  const o = s as Record<string, unknown>;
  return (
    typeof o['v'] === 'number' && Number.isInteger(o['v']) && o['v'] >= STATE_VERSION &&
    typeof o['firstSeenAt'] === 'number' &&
    typeof o['completedSessions'] === 'number' &&
    typeof o['usageMs'] === 'number' &&
    typeof o['maxSeenAt'] === 'number' &&
    Array.isArray(o['impressions']) &&
    (o['impressions'] as unknown[]).every((i) => typeof i === 'object' && i !== null && typeof (i as { t?: unknown }).t === 'number' && typeof (i as { f?: unknown }).f === 'string')
  );
}

/**
 * Persistent frequency limiter.
 *
 * - Counts **impressions**, not requests (spec §5.3).
 * - Daily limits use a rolling 24 h window, so changing time zone or waiting for
 *   local midnight cannot reset them.
 * - If the device clock moves backwards, the highest time ever seen is used as "now",
 *   so cooldowns cannot be skipped by rolling the clock back.
 * - Cooldowns and daily counts survive app restarts (persisted); the per-session cap
 *   resets with each new session by definition.
 */
export class FrequencyController {
  private state: PersistedFrequencyState;
  private readonly clock: Clock;
  private readonly sessionImpressions: Partial<Record<AdFormat, number>> = {};
  private writeChain: Promise<void> = Promise.resolve();
  private rollbackDetected = false;
  /** Writes are suppressed until persisted state has been loaded, so early activity can't clobber it. */
  private loaded = false;
  readonly sessionId: string;

  constructor(private readonly options: FrequencyControllerOptions) {
    this.clock = options.clock ?? systemClock;
    this.state = emptyState(this.clock.now());
    this.sessionId = options.sessionId ?? `s-${this.clock.now().toString(36)}`;
  }

  /**
   * Load persisted state. Corrupt or missing state starts fresh; never throws.
   * Activity recorded before loading (usage, sessions, impressions) is merged in,
   * never lost and never allowed to overwrite the stored history.
   */
  async load(): Promise<void> {
    const early = this.state;
    let stored: PersistedFrequencyState | null = null;
    try {
      const raw = await this.options.storage.get(this.options.storageKey);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (isValidState(parsed)) stored = parsed;
      }
    } catch {
      /* fall through with fresh state */
    }
    if (stored && !this.loaded) {
      this.state = {
        ...stored, // fields added by a newer SDK version are kept (see STATE_VERSION)
        v: stored.v,
        firstSeenAt: Math.min(stored.firstSeenAt, early.firstSeenAt),
        completedSessions: stored.completedSessions + early.completedSessions,
        usageMs: stored.usageMs + early.usageMs,
        maxSeenAt: Math.max(stored.maxSeenAt, early.maxSeenAt),
        impressions: [...stored.impressions, ...early.impressions].sort((a, b) => a.t - b.t),
      };
    }
    const hadEarlyActivity = early.completedSessions > 0 || early.usageMs > 0 || early.impressions.length > 0;
    this.loaded = true;
    this.now();
    if (hadEarlyActivity) this.persist();
  }

  /** Effective "now": never earlier than the latest time already observed. */
  private now(): number {
    const real = this.clock.now();
    if (real < this.state.maxSeenAt) {
      this.rollbackDetected = true;
      return this.state.maxSeenAt;
    }
    this.state.maxSeenAt = real;
    return real;
  }

  private countSince(formats: ReadonlySet<AdFormat>, since: number): number {
    let n = 0;
    for (const i of this.state.impressions) if (formats.has(i.f) && i.t > since) n++;
    return n;
  }

  private lastShown(formats: ReadonlySet<AdFormat>): number | null {
    let last: number | null = null;
    for (const i of this.state.impressions) if (formats.has(i.f) && (last === null || i.t > last)) last = i.t;
    return last;
  }

  private sessionCount(formats: ReadonlySet<AdFormat>): number {
    let n = 0;
    for (const f of formats) n += this.sessionImpressions[f] ?? 0;
    return n;
  }

  /** New-user protection: only applies to forced formats (checked by the policy engine). */
  checkNewUser(freq: FrequencyConfig): FrequencyCheck {
    const sessions = this.state.completedSessions;
    const usageSec = Math.floor(this.state.usageMs / 1000);
    if (sessions < freq.minimumCompletedSessions || usageSec < freq.minimumUsageSeconds) {
      return {
        ok: false,
        code: 'NEW_USER_PROTECTION',
        reason: `new user: ${sessions}/${freq.minimumCompletedSessions} sessions, ${usageSec}/${freq.minimumUsageSeconds}s usage`,
      };
    }
    return { ok: true };
  }

  /** Check cooldown, daily and session limits for a format. */
  check(format: AdFormat, freq: FrequencyConfig): FrequencyCheck {
    const now = this.now();
    if (FORCED_FULLSCREEN_FORMATS.has(format)) {
      return this.checkBucket(FORCED_FULLSCREEN_FORMATS, now, freq.interstitialCooldownSeconds, freq.maxInterstitialPerDay, freq.maxInterstitialPerSession);
    }
    if (format === 'rewarded') {
      return this.checkBucket(new Set<AdFormat>(['rewarded']), now, freq.rewardedCooldownSeconds, freq.maxRewardedPerDay, Number.POSITIVE_INFINITY);
    }
    // banner / native / house_ad: governed by placements, not by impression budgets.
    return { ok: true };
  }

  private checkBucket(formats: ReadonlySet<AdFormat>, now: number, cooldownSec: number, perDay: number, perSession: number): FrequencyCheck {
    const daily = this.countSince(formats, now - DAY_MS);
    if (daily >= perDay) {
      const oldestInWindow = this.state.impressions.filter((i) => formats.has(i.f) && i.t > now - DAY_MS).map((i) => i.t).sort((a, b) => a - b)[0];
      return {
        ok: false,
        code: 'DAILY_LIMIT_REACHED',
        reason: `${daily}/${perDay} in the last 24h`,
        ...(oldestInWindow !== undefined ? { retryAfterMs: oldestInWindow + DAY_MS - now } : {}),
      };
    }
    if (this.sessionCount(formats) >= perSession) {
      return { ok: false, code: 'SESSION_LIMIT_REACHED', reason: `${this.sessionCount(formats)}/${perSession} this session` };
    }
    const last = this.lastShown(formats);
    if (last !== null && cooldownSec > 0) {
      const readyAt = last + cooldownSec * 1000;
      if (now < readyAt) return { ok: false, code: 'COOLDOWN_ACTIVE', reason: `cooldown ${cooldownSec}s`, retryAfterMs: readyAt - now };
    }
    return { ok: true };
  }

  /** Record an actual impression (call only when the provider reports `impressionRecorded`). */
  recordImpression(format: AdFormat): void {
    const t = this.now();
    this.state.impressions.push({ f: format, t });
    this.sessionImpressions[format] = (this.sessionImpressions[format] ?? 0) + 1;
    this.prune(t);
    this.persist();
  }

  recordSessionCompleted(): void {
    this.now();
    this.state.completedSessions += 1;
    this.persist();
  }

  addUsageMs(ms: number): void {
    if (!(ms > 0)) return;
    this.state.usageMs += ms;
    this.persist();
  }

  private prune(now: number): void {
    const cutoff = now - 2 * DAY_MS;
    this.state.impressions = this.state.impressions.filter((i) => i.t > cutoff).slice(-MAX_IMPRESSIONS);
  }

  private persist(): void {
    if (!this.loaded) return;
    const payload = JSON.stringify(this.state);
    this.writeChain = this.writeChain
      .then(() => this.options.storage.set(this.options.storageKey, payload))
      .catch(() => { /* storage failure must never affect the app */ });
  }

  /** Resolve once all pending writes have been attempted. */
  flush(): Promise<void> {
    return this.writeChain;
  }

  snapshot(): FrequencySnapshot {
    const now = this.now();
    const last24h: Partial<Record<AdFormat, number>> = {};
    const lastShownAt: Partial<Record<AdFormat, number>> = {};
    for (const i of this.state.impressions) {
      if (i.t > now - DAY_MS) last24h[i.f] = (last24h[i.f] ?? 0) + 1;
      if ((lastShownAt[i.f] ?? -1) < i.t) lastShownAt[i.f] = i.t;
    }
    return {
      completedSessions: this.state.completedSessions,
      usageSeconds: Math.floor(this.state.usageMs / 1000),
      firstSeenAt: this.state.firstSeenAt,
      sessionId: this.sessionId,
      sessionImpressions: { ...this.sessionImpressions },
      last24h,
      lastShownAt,
      clockRollbackDetected: this.rollbackDetected,
    };
  }
}

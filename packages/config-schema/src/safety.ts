import type { AdFormat, AppContext, FrequencyConfig } from './types.js';

/**
 * Safety floor (policy priority 1: law / store policy / safety).
 *
 * These rules are compiled into the SDK. No preset, app config or remote
 * config can relax them — they can only be made stricter.
 */

/** Contexts where NO ad of any format may ever be shown, including user-initiated rewarded ads. */
export const HARD_BLOCKED_CONTEXTS: ReadonlySet<AppContext> = new Set<AppContext>([
  'gameplay',
  'multiplayer_active',
  'screen_mirroring',
  'payment_active',
  'authentication',
  'background',
]);

/**
 * Additional contexts where forced (non-user-initiated) formats are never shown.
 * `app_start` is exempt for the `app_open` format only (which is itself disabled by default).
 */
export const HARD_BLOCKED_CONTEXTS_FOR_FORCED: ReadonlySet<AppContext> = new Set<AppContext>([
  ...HARD_BLOCKED_CONTEXTS,
  'game_paused',
  'unknown',
  'app_start',
]);

export function isHardBlocked(context: AppContext, format: AdFormat, userInitiated: boolean): boolean {
  if (HARD_BLOCKED_CONTEXTS.has(context)) return true;
  if (userInitiated) return false;
  if (format === 'app_open' && context === 'app_start') return false;
  return HARD_BLOCKED_CONTEXTS_FOR_FORCED.has(context);
}

export interface NumericLimit {
  min: number;
  max: number;
}

/**
 * Numeric bounds for frequency settings. Values outside the bounds are clamped
 * and reported as warnings, whatever their source.
 */
export const FREQUENCY_LIMITS: Readonly<Record<keyof FrequencyConfig, NumericLimit>> = {
  minimumCompletedSessions: { min: 0, max: 1000 },
  minimumUsageSeconds: { min: 0, max: 86_400 },
  /** Never more than one interstitial every 2 minutes. */
  interstitialCooldownSeconds: { min: 120, max: 86_400 },
  maxInterstitialPerDay: { min: 0, max: 12 },
  maxInterstitialPerSession: { min: 0, max: 4 },
  maxRewardedPerDay: { min: 0, max: 30 },
  rewardedCooldownSeconds: { min: 0, max: 86_400 },
};

/** Cost-recovery target ratio bounds (percent). */
export const COST_RECOVERY_TARGET_LIMITS: NumericLimit = { min: 50, max: 500 };

/** Default cost-recovery target (spec §24: 130 %). */
export const DEFAULT_COST_RECOVERY_TARGET = 130;

/**
 * Bounds for AI usage settings. A rewarded top-up can never allow more ads per day than the
 * rewarded daily cap (`frequency.maxRewardedPerDay`); the validator clamps it to that too.
 */
export const AI_LIMITS = {
  quota: { min: 0, max: 1_000_000_000 },
  unitsPerAd: { min: 1, max: 1000 },
  topUpsPerDay: { min: 0, max: 30 },
  tiers: { min: 1, max: 20 },
} as const satisfies Record<string, NumericLimit>;

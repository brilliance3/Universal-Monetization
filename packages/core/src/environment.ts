import type { AgeSignal } from '@brilliance/monetization-config-schema';

export interface AdEnvironmentInput {
  /** The build is a production build (e.g. `import.meta.env.PROD`, `kReleaseMode`). */
  isProductionBuild: boolean;
  /**
   * A separate, explicit switch for live ads (e.g. `import.meta.env.VITE_LIVE_ADS === 'true'`, set
   * only in the store-release pipeline). A production build alone is not enough: staging and
   * internal test builds are often production builds too.
   */
  liveAdsEnabled?: boolean;
}

/**
 * `testMode` for `createMonetization`: live ads only when BOTH the build is a production build
 * and live ads were switched on explicitly. Anything else, including a missing flag, means test ads.
 */
export function adTestMode(input: AdEnvironmentInput): boolean {
  return !(input.isProductionBuild === true && input.liveAdsEnabled === true);
}

/** An age range as an OS age signal reports it (bounds inclusive, in years; `null` = open). */
export interface AgeRange {
  lowerBound?: number | null;
  upperBound?: number | null;
}

export interface AgeThresholds {
  /** Below this age the user is a child (COPPA: 13). Default 13. */
  childUnder?: number;
  /** Digital age of consent where the app runs (GDPR art. 8: 13–16). Default 16. */
  ageOfConsent?: number;
}

/**
 * Map an age range (Apple Declared Age Range, Google Play Age Signals, or the app's own neutral age
 * screen) to the SDK's `AgeSignal`. The mapping is conservative: a range that overlaps child ages
 * is `child`, one that overlaps ages under the age of consent is `under_age_of_consent`.
 * No range, or one that cannot be read, is `unknown` (which the policy treats protectively).
 */
export function ageSignalFromRange(range: AgeRange | null | undefined, thresholds: AgeThresholds = {}): AgeSignal {
  const childUnder = thresholds.childUnder ?? 13;
  const consent = Math.max(thresholds.ageOfConsent ?? 16, childUnder);
  const valid = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  const lower = range?.lowerBound;
  const upper = range?.upperBound;
  if (!valid(lower) && !valid(upper)) return 'unknown';
  if ((lower !== null && lower !== undefined && !valid(lower)) || (upper !== null && upper !== undefined && !valid(upper))) return 'unknown';
  if (valid(lower) && valid(upper) && upper < lower) return 'unknown';
  const from = valid(lower) ? lower : 0;
  if (from < childUnder) return 'child';
  if (from < consent) return 'under_age_of_consent';
  return 'adult';
}

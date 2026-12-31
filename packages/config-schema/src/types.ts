/**
 * Shared contracts for Universal Monetization.
 *
 * Every other package depends on these types. This package has no runtime
 * dependencies and must stay platform-independent (no DOM, React, Firebase…).
 */

export const SCHEMA_VERSION = '1.0.0' as const;

/** Common application / game states (spec §5.2). */
export const APP_CONTEXTS = [
  'app_start',
  'home',
  'idle',
  'gameplay',
  'game_paused',
  'game_completed',
  'game_failed',
  'level_completed',
  'multiplayer_active',
  'multiplayer_completed',
  'screen_mirroring',
  'content_browsing',
  'content_completed',
  'editor_active',
  'learning_active',
  'learning_completed',
  'ai_processing',
  'payment_active',
  'authentication',
  'background',
  'unknown',
] as const;
export type AppContext = (typeof APP_CONTEXTS)[number];

/** Ad formats (spec §7.1). */
export const AD_FORMATS = [
  'rewarded',
  'interstitial',
  'banner',
  'native',
  'app_open',
  'rewarded_interstitial',
  'house_ad',
] as const;
export type AdFormat = (typeof AD_FORMATS)[number];

/** camelCase keys used inside configuration files for each format. */
export const FORMAT_KEYS = [
  'rewarded',
  'interstitial',
  'banner',
  'native',
  'appOpen',
  'rewardedInterstitial',
  'houseAd',
] as const;
export type FormatKey = (typeof FORMAT_KEYS)[number];

export const FORMAT_TO_KEY: Readonly<Record<AdFormat, FormatKey>> = {
  rewarded: 'rewarded',
  interstitial: 'interstitial',
  banner: 'banner',
  native: 'native',
  app_open: 'appOpen',
  rewarded_interstitial: 'rewardedInterstitial',
  house_ad: 'houseAd',
};

/**
 * Formats the user explicitly opts into. Everything else is treated as a
 * "forced" (non-user-initiated) format and gets the strictest treatment.
 */
export const USER_INITIATED_FORMATS: ReadonlySet<AdFormat> = new Set(['rewarded']);

/** First-party cross-promotion. Never involves a third-party ad network. */
export const FIRST_PARTY_FORMATS: ReadonlySet<AdFormat> = new Set(['house_ad']);
/**
 * Formats that stay on screen until removed. A provider serves one only if it implements
 * `hide()`, because the core must be able to take it down the moment the context becomes unsafe.
 */
export const PERSISTENT_FORMATS: ReadonlySet<AdFormat> = new Set(['banner']);

/** Monetization operating modes (spec §10.1). */
export const MONETIZATION_MODES = [
  'disabled',
  'rewarded_only',
  'minimal',
  'cost_recovery',
  'balanced',
  'custom',
] as const;
export type MonetizationMode = (typeof MONETIZATION_MODES)[number];

export const PRESET_IDS = [
  'casual-game',
  'multiplayer-game',
  'utility-app',
  'community-app',
  'education-app',
  'ai-service',
  'child-safe',
] as const;
export type PresetId = (typeof PRESET_IDS)[number];

/** Declared audience of the app — must be set explicitly by the developer (spec §13.2). */
export const AUDIENCES = ['general', 'mixed', 'child_directed'] as const;
export type Audience = (typeof AUDIENCES)[number];

export type FormatToggles = Record<FormatKey, boolean>;

export interface FrequencyConfig {
  /** Completed play/usage sessions required before any forced ad (new-user protection). */
  minimumCompletedSessions: number;
  /** Accumulated foreground usage (seconds) required before any forced ad. */
  minimumUsageSeconds: number;
  interstitialCooldownSeconds: number;
  maxInterstitialPerDay: number;
  maxInterstitialPerSession: number;
  maxRewardedPerDay: number;
  /** Minimum gap between two rewarded ads. Defaults to 0. */
  rewardedCooldownSeconds: number;
}

export interface PrivacyConfig {
  /** Developer-declared audience. `child_directed` blocks every third-party ad. */
  audience: Audience;
  /** Whether third-party ads may be served to users identified as children. Always forced to false. */
  childDirectedAdsEnabled: boolean;
  /** How to treat users of unknown age. `restricted` = non-personalized, conservative requests. */
  unknownAgeMode: 'restricted' | 'standard';
  personalizedAdsDefault: boolean;
  /** When true, third-party ads are blocked until a consent adapter reports `canRequestAds`. */
  consentRequired: boolean;
  /** Allow first-party house ads for child users / child-directed apps. Default false. */
  allowHouseAdsForChildren: boolean;
}

export interface EntitlementPolicyConfig {
  /** Keep rewarded ads available (user opt-in) after "remove ads" purchase. */
  keepRewardedForPremium: boolean;
  /** Hide house ads for premium users. */
  hideHouseAdsForPremium: boolean;
}

export interface FailSafeConfig {
  allowAppUsageWithoutAds: boolean;
  disableAdsOnInvalidConfig: boolean;
}

/**
 * One AI usage tier. The free tier has no `entitlement`; a paid tier is unlocked by an
 * entitlement / product id reported by the {@link EntitlementSource} (e.g. a RevenueCat entitlement).
 */
export interface AiTierConfig {
  id: string;
  /** Entitlement or product id that grants this tier. Omitted for the free tier. */
  entitlement?: string;
  /** Units the user may spend per day (resets at the day boundary). `null` = no daily limit. */
  dailyQuota: number | null;
  /** Units per calendar month. `null` = no monthly limit. */
  monthlyQuota: number | null;
}

/**
 * AI usage metering (optional). The client meter is for display and to avoid needless calls;
 * the app's server must enforce the same quotas (the state can be reset on a device).
 */
export interface AiUsageConfig {
  enabled: boolean;
  /** What one unit is called in the UI, e.g. "request" or "credit". Display only. */
  unitLabel: string;
  /** Id of the tier used without any entitlement. Must exist and have no `entitlement`. */
  freeTier: string;
  tiers: AiTierConfig[];
  /**
   * Extra units for watching a rewarded ad (user opt-in). Granted only after server-side
   * verification, and only where the policy engine allows a rewarded ad.
   */
  rewardedTopUp: { enabled: boolean; unitsPerAd: number; maxPerDay: number };
  /**
   * Ask for explicit permission before user content is sent to a third-party AI provider
   * (App Store Review Guideline 5.1.2(i)). Default true.
   */
  dataSharingConsentRequired: boolean;
}

export interface MonetizationConfig {
  schemaVersion: string;
  preset: PresetId | 'custom';
  enabled: boolean;
  mode: MonetizationMode;
  formats: FormatToggles;
  frequency: FrequencyConfig;
  /** Contexts in which each format may be shown. Missing key = nowhere. */
  placements: Partial<Record<FormatKey, AppContext[]>>;
  /** Contexts in which no ad of any format may be shown. */
  blockedContexts: AppContext[];
  privacy: PrivacyConfig;
  entitlements: EntitlementPolicyConfig;
  failSafe: FailSafeConfig;
  /** AI usage tiers and quotas. Optional; absent means the app does not meter AI usage here. */
  ai?: AiUsageConfig;
}

/** Deep-partial helper for overrides. */
export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends (infer U)[] ? U[] : T[K] extends object ? DeepPartial<T[K]> : T[K];
};

export type MonetizationConfigInput = DeepPartial<MonetizationConfig>;

// ---------------------------------------------------------------------------
// Policy decision
// ---------------------------------------------------------------------------

/** Decision codes (spec §5.1). SESSION_LIMIT_REACHED and UNSUPPORTED_FORMAT are additions. */
export const DECISION_CODES = [
  'ALLOWED',
  'ADS_DISABLED',
  'ACTIVE_GAMEPLAY',
  'MULTIPLAYER_ACTIVE',
  'UNSAFE_CONTEXT',
  'COOLDOWN_ACTIVE',
  'DAILY_LIMIT_REACHED',
  'SESSION_LIMIT_REACHED',
  'NEW_USER_PROTECTION',
  'CONSENT_REQUIRED',
  'CHILD_PROTECTION',
  'PREMIUM_USER',
  'PROVIDER_NOT_READY',
  'UNSUPPORTED_FORMAT',
  'OFFLINE',
  'AD_ALREADY_SHOWING',
  'NO_FILL',
] as const;
export type DecisionCode = (typeof DECISION_CODES)[number];

/** The seven ordered checks of the policy algorithm (spec §5.1). */
export const POLICY_STEPS = [
  'enabled',
  'privacy',
  'entitlement',
  'context',
  'new_user',
  'frequency',
  'provider',
] as const;
export type PolicyStep = (typeof POLICY_STEPS)[number];

/** Parameters every ad request must carry, derived from privacy state. */
export interface AdRequestOptions {
  personalized: boolean;
  /** COPPA "tag for child directed treatment". */
  childDirectedTreatment: boolean;
  /** GDPR "tag for under age of consent". */
  underAgeOfConsent: boolean;
  /** Always true unless the app runs in production mode with real ad units. */
  testMode: boolean;
}

export interface PolicyDecision {
  allowed: boolean;
  code: DecisionCode;
  /** The step that produced the decision (`null` when allowed). */
  step: PolicyStep | null;
  format: AdFormat;
  context: AppContext;
  reason: string;
  /** Present only when allowed. */
  requestOptions?: AdRequestOptions;
  /** Milliseconds until the blocking condition clears, when known (cooldowns). */
  retryAfterMs?: number;
}

// ---------------------------------------------------------------------------
// Runtime state contracts (consent, age, entitlements)
// ---------------------------------------------------------------------------

export type ConsentStatus = 'unknown' | 'required' | 'obtained' | 'denied' | 'not_required';

export interface ConsentState {
  status: ConsentStatus;
  /** Mirrors Google UMP `canRequestAds()`. */
  canRequestAds: boolean;
  /** Whether personalized ads are permitted (separate from ATT). */
  personalizedAdsAllowed: boolean;
  /** Apple App Tracking Transparency status — tracked separately from consent. */
  attStatus?: 'not_determined' | 'restricted' | 'denied' | 'authorized' | 'not_applicable';
  /** The app must offer an entry point to the privacy options form (UMP `privacyOptionsRequirementStatus`). */
  privacyOptionsRequired?: boolean;
}

export type AgeSignal = 'unknown' | 'child' | 'under_age_of_consent' | 'adult';

export interface Entitlements {
  /** "Remove ads" purchased. */
  adsRemoved: boolean;
  /** Free-form product ids the user owns (premium features, cosmetics…). */
  products: string[];
  /** Where this state came from. */
  source: 'default' | 'local' | 'store' | 'server';
  /** ISO timestamp of the last successful verification. */
  verifiedAt?: string;
  /**
   * When each entry of `products` ends (ISO), for subscriptions. A product without an entry does not
   * expire (lifetime unlock). Used only while the source cannot be reached: a cached entitlement is
   * dropped once its expiry plus the offline grace period has passed.
   */
  expirations?: Record<string, string>;
  /** When "remove ads" ends (ISO). Missing = does not expire. */
  adsRemovedExpiresAt?: string;
  /**
   * Opaque key of the account these entitlements belong to (set through `setAccount`). Cached
   * entitlements of another account are never applied. Use an id or hash, never an e-mail address.
   */
  accountKey?: string;
}

// ---------------------------------------------------------------------------
// Provider contract (spec §7.1)
// ---------------------------------------------------------------------------

export interface AdRequest {
  placementId: string;
  format: AdFormat;
  requestId: string;
  options?: AdRequestOptions;
}

export type AdResultStatus = 'completed' | 'dismissed' | 'failed' | 'no_fill' | 'blocked' | 'unsupported';

export interface AdResult {
  requestId: string;
  status: AdResultStatus;
  /** Only a recorded impression counts toward frequency limits. */
  impressionRecorded: boolean;
  rewardEarned?: boolean;
  reason?: string;
  /** Impression-level revenue, when the provider reports it (micros of `currency`). */
  revenue?: { valueMicros: number; currency: string; precision: 'estimated' | 'publisher_defined' | 'precise' | 'unknown' };
  /**
   * Rewarded formats with server-side verification: the reference the ad network will
   * echo in its SSV callback (AdMob `custom_data`). Random per loaded ad; not personal data.
   */
  verificationRef?: string;
}

export interface ProviderConfig {
  appId: string;
  testMode: boolean;
  /** placementId → provider ad unit id. Public identifiers only — never secrets. */
  adUnits: Record<string, string>;
  requestOptions?: AdRequestOptions;
}

export interface MonetizationProvider {
  readonly id: string;
  initialize(config: ProviderConfig): Promise<void>;
  supports(format: AdFormat): boolean;
  isReady(format: AdFormat): Promise<boolean>;
  preload(request: AdRequest): Promise<void>;
  /**
   * Full-screen formats: resolves when the ad is closed. Persistent formats (`banner`):
   * resolves once the ad is placed on screen (`completed`) and it stays until `hide()`.
   */
  show(request: AdRequest): Promise<AdResult>;
  /**
   * Remove a persistent ad (`banner`) from the screen and stop its refresh.
   * Required to serve persistent formats; called by the core whenever policy no longer allows it.
   */
  hide?(format: AdFormat): Promise<void>;
  destroy(): Promise<void>;
}

// ---------------------------------------------------------------------------
// Infrastructure contracts
// ---------------------------------------------------------------------------

/** Async key-value storage. Implementations must never throw out of `get`. */
export interface StorageAdapter {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface Clock {
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };

/** Flat key/value map as produced by Firebase Remote Config or similar. */
export type RemoteValues = Record<string, string | number | boolean>;

export interface RemoteConfigSource {
  readonly id: string;
  fetch(): Promise<RemoteValues>;
}

export interface ConsentGatherOptions {
  /** GDPR "tag for under age of consent" — derived from the app's age signal. */
  underAgeOfConsent: boolean;
}

export interface ConsentAdapter {
  readonly id: string;
  /**
   * True when `gather()` may put a form or a system prompt in front of the user (Google UMP,
   * Apple ATT). The core then waits for the first ad before calling it, unless the app chose
   * `consentTiming: 'app_start'`. Adapters that only read a choice stored elsewhere (a web CMP)
   * leave it unset and are read at start.
   */
  readonly promptsUser?: boolean;
  /** Gather / refresh consent (e.g. Google UMP, then ATT). Should resolve; a rejection is treated as "no consent". */
  gather(options?: ConsentGatherOptions): Promise<ConsentState>;
  /**
   * Show the consent management platform's privacy options form so the user can
   * change or withdraw consent (required by GDPR when `privacyOptionsRequired`).
   */
  showPrivacyOptions?(): Promise<ConsentState>;
}

export interface EntitlementSource {
  readonly id: string;
  getEntitlements(): Promise<Entitlements>;
  restore?(): Promise<Entitlements>;
  /**
   * Push updates (purchase, renewal, expiry, refund, a purchase made on another device).
   * Returns a function that stops the updates. Optional.
   */
  subscribe?(onChange: (entitlements: Entitlements) => void): () => void;
}

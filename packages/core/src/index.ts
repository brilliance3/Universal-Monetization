/**
 * @brilliance/monetization — Universal Monetization SDK.
 *
 * Re-exports the platform-independent engines so most apps need a single import.
 */
export * from './monetization.js';
export * from './events.js';
export * from '@brilliance/monetization-config-schema';
export {
  ContextTracker,
  categorize,
  isAppContext,
  isNaturalBreak,
  normalizeContext,
  type ContextCategory,
  type ContextTransition,
} from '@brilliance/monetization-context-engine';
export { FrequencyController, FORCED_FULLSCREEN_FORMATS, type FrequencyCheck, type FrequencySnapshot } from '@brilliance/monetization-frequency-controller';
export { evaluatePolicy, evaluatePrechecks, evaluateProvider, buildRequestOptions, isThirdParty, isUserInitiated, type PolicyInput, type ProviderState } from '@brilliance/monetization-policy-engine';
export {
  DEFAULT_MAX_PER_DAY,
  HOUSE_AD_CATALOG_VERSION,
  HouseAdRotation,
  eligibleHouseAds,
  selectHouseAd,
  validateCatalog,
  type CatalogValidation,
  type HouseAdCatalog,
  type HouseAdItem,
  type HouseAdRotationOptions,
  type HouseAdStats,
  type SelectionContext,
} from '@brilliance/monetization-house-ads';
export { RewardLedger, RewardPolicyError, type RewardSpec, type RewardTransaction, type CompletionOutcome } from '@brilliance/monetization-reward-engine';
export { createMemoryStorage, createWebStorage, createKeyValueStorage, type AsyncKeyValue, type WebStorageLike } from '@brilliance/monetization-adapter-storage';
export { createMockProvider, createManualClock, type MockProvider, type MockOutcome, type MockProviderOptions, type ManualClock } from '@brilliance/monetization-adapter-mock';
export {
  AiUsageMeter,
  consumeAiUsage,
  emptyAiUsageState,
  evaluateAiUsage,
  grantAiUnits,
  resolveAiTier,
  rollAiUsageState,
  type AiGrant,
  type AiGrantKind,
  type AiGrantOutcome,
  type AiUsageCode,
  type AiUsageDecision,
  type AiUsageOffer,
  type AiUsageState,
} from '@brilliance/monetization-usage-engine';
export { AiUsage, AI_TOP_UP_REWARD, type AiHost } from './ai.js';
export { adTestMode, ageSignalFromRange, type AdEnvironmentInput, type AgeRange, type AgeThresholds } from './environment.js';

import {
  FIRST_PARTY_FORMATS,
  FORMAT_TO_KEY,
  USER_INITIATED_FORMATS,
  isHardBlocked,
  type AdFormat,
  type AdRequestOptions,
  type AgeSignal,
  type AppContext,
  type ConsentState,
  type DecisionCode,
  type Entitlements,
  type MonetizationConfig,
  type PolicyDecision,
  type PolicyStep,
} from '@brilliance/monetization-config-schema';
import { normalizeContext } from '@brilliance/monetization-context-engine';

export interface LimitCheck {
  ok: boolean;
  code?: DecisionCode;
  reason?: string;
  retryAfterMs?: number;
}

export interface ProviderState {
  /** A provider is configured and initialised for this format. */
  available: boolean;
  /** Provider temporarily suspended by the circuit breaker. */
  suspended: boolean;
  supports: boolean;
  /** `null` = readiness not checked (pre-check only). */
  ready: boolean | null;
}

/**
 * Everything the engine needs, as plain data. The engine performs no I/O,
 * reads no clock and holds no state, so every decision is reproducible from its input.
 */
export interface PolicyInput {
  format: AdFormat;
  context: AppContext;
  config: MonetizationConfig;
  /** Priority-2 emergency switch (remote or local). */
  killSwitch: boolean;
  /** App-level runtime toggle (`setEnabled`). */
  runtimeEnabled: boolean;
  consent: ConsentState;
  age: AgeSignal;
  entitlements: Entitlements;
  newUser: LimitCheck;
  frequency: LimitCheck;
  adShowing: boolean;
  online: boolean;
  /** Omit to run steps 1–6 only. */
  provider?: ProviderState;
  testMode: boolean;
}

export function isUserInitiated(format: AdFormat): boolean {
  return USER_INITIATED_FORMATS.has(format);
}

export function isThirdParty(format: AdFormat): boolean {
  return !FIRST_PARTY_FORMATS.has(format);
}

function block(input: PolicyInput, step: PolicyStep, code: DecisionCode, reason: string, retryAfterMs?: number): PolicyDecision {
  return {
    allowed: false,
    code,
    step,
    format: input.format,
    context: normalizeContext(input.context),
    reason,
    ...(retryAfterMs !== undefined && retryAfterMs > 0 ? { retryAfterMs } : {}),
  };
}

function contextCode(context: AppContext): DecisionCode {
  if (context === 'gameplay' || context === 'game_paused') return 'ACTIVE_GAMEPLAY';
  if (context === 'multiplayer_active') return 'MULTIPLAYER_ACTIVE';
  return 'UNSAFE_CONTEXT';
}

export function isChild(input: Pick<PolicyInput, 'config' | 'age'>): boolean {
  return input.config.privacy.audience === 'child_directed' || input.age === 'child';
}

/** Privacy parameters attached to every allowed request. */
export function buildRequestOptions(input: Pick<PolicyInput, 'config' | 'consent' | 'age' | 'testMode'>): AdRequestOptions {
  const { privacy } = input.config;
  const ageRestricted =
    input.age === 'child' ||
    input.age === 'under_age_of_consent' ||
    (input.age === 'unknown' && privacy.unknownAgeMode === 'restricted');
  const attBlocks = input.consent.attStatus === 'denied' || input.consent.attStatus === 'restricted';
  return {
    personalized: privacy.personalizedAdsDefault && input.consent.personalizedAdsAllowed && !ageRestricted && !attBlocks,
    childDirectedTreatment:
      privacy.audience === 'child_directed' ||
      input.age === 'child' ||
      (privacy.audience === 'mixed' && input.age === 'unknown'),
    underAgeOfConsent: input.age === 'under_age_of_consent',
    testMode: input.testMode,
  };
}

/** Steps 1–6. Returns a block decision, or `null` when every pre-check passes. */
export function evaluatePrechecks(input: PolicyInput): PolicyDecision | null {
  const { config, format } = input;
  const context = normalizeContext(input.context);
  const key = FORMAT_TO_KEY[format];
  const userInitiated = isUserInitiated(format);
  const thirdParty = isThirdParty(format);

  // 1. Global enablement
  if (input.killSwitch) return block(input, 'enabled', 'ADS_DISABLED', 'kill switch active');
  if (!config.enabled) return block(input, 'enabled', 'ADS_DISABLED', 'monetization disabled in config');
  if (!input.runtimeEnabled) return block(input, 'enabled', 'ADS_DISABLED', 'monetization disabled by app');
  if (config.mode === 'disabled') return block(input, 'enabled', 'ADS_DISABLED', 'mode is "disabled"');
  if (config.mode === 'rewarded_only' && format !== 'rewarded' && format !== 'house_ad') {
    return block(input, 'enabled', 'ADS_DISABLED', 'mode is "rewarded_only"');
  }
  if (!config.formats[key]) return block(input, 'enabled', 'ADS_DISABLED', `format "${format}" disabled`);

  // 2. Privacy & age
  if (isChild(input)) {
    if (thirdParty) return block(input, 'privacy', 'CHILD_PROTECTION', 'third-party ads are never shown to children');
    if (!config.privacy.allowHouseAdsForChildren) return block(input, 'privacy', 'CHILD_PROTECTION', 'house ads disabled for children');
  }
  if (thirdParty && config.privacy.consentRequired && !input.consent.canRequestAds) {
    return block(input, 'privacy', 'CONSENT_REQUIRED', `consent status "${input.consent.status}" does not permit ad requests`);
  }

  // 3. Purchases
  if (input.entitlements.adsRemoved) {
    if (format === 'rewarded') {
      if (!config.entitlements.keepRewardedForPremium) return block(input, 'entitlement', 'PREMIUM_USER', 'rewarded ads hidden for premium users');
    } else if (format === 'house_ad') {
      if (config.entitlements.hideHouseAdsForPremium) return block(input, 'entitlement', 'PREMIUM_USER', 'house ads hidden for premium users');
    } else {
      return block(input, 'entitlement', 'PREMIUM_USER', 'user purchased ad removal');
    }
  }

  // 4. Context & placement
  if (isHardBlocked(context, format, userInitiated)) {
    return block(input, 'context', contextCode(context), `"${context}" is never an ad-safe context for ${userInitiated ? 'any' : 'forced'} ads`);
  }
  if (config.blockedContexts.includes(context)) {
    return block(input, 'context', contextCode(context), `"${context}" is a blocked context`);
  }
  if (!(config.placements[key] ?? []).includes(context)) {
    return block(input, 'context', 'UNSAFE_CONTEXT', `"${context}" is not a configured placement for ${format}`);
  }

  // 5. New-user protection (forced third-party formats only)
  if (!userInitiated && thirdParty && !input.newUser.ok) {
    return block(input, 'new_user', 'NEW_USER_PROTECTION', input.newUser.reason ?? 'new user protection');
  }

  // 6. Concurrency & frequency
  if (input.adShowing) return block(input, 'frequency', 'AD_ALREADY_SHOWING', 'another ad is being shown');
  if (!input.frequency.ok) {
    return block(input, 'frequency', input.frequency.code ?? 'COOLDOWN_ACTIVE', input.frequency.reason ?? 'frequency limit', input.frequency.retryAfterMs);
  }
  return null;
}

/** Step 7. */
export function evaluateProvider(input: PolicyInput, provider: ProviderState): PolicyDecision | null {
  if (!input.online && isThirdParty(input.format)) return block(input, 'provider', 'OFFLINE', 'device is offline');
  if (!provider.available) return block(input, 'provider', 'PROVIDER_NOT_READY', 'no initialised provider for this format');
  if (provider.suspended) return block(input, 'provider', 'PROVIDER_NOT_READY', 'provider suspended after repeated failures');
  if (!provider.supports) return block(input, 'provider', 'UNSUPPORTED_FORMAT', `provider does not support ${input.format}`);
  if (provider.ready === false) return block(input, 'provider', 'PROVIDER_NOT_READY', 'ad not loaded');
  return null;
}

/**
 * Decide whether an ad may be shown. Checks run in the fixed order of spec §5.1;
 * the first failing check determines the returned code.
 */
export function evaluatePolicy(input: PolicyInput): PolicyDecision {
  const pre = evaluatePrechecks(input);
  if (pre) return pre;
  if (input.provider) {
    const p = evaluateProvider(input, input.provider);
    if (p) return p;
  }
  return {
    allowed: true,
    code: 'ALLOWED',
    step: null,
    format: input.format,
    context: normalizeContext(input.context),
    reason: 'all policy checks passed',
    requestOptions: buildRequestOptions(input),
  };
}

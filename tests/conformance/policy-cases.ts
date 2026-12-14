import { AD_FORMATS, APP_CONTEXTS, PRESET_IDS, getPreset, type MonetizationConfig } from '@brilliance/monetization-config-schema';
import { evaluatePolicy, type PolicyInput } from '@brilliance/monetization-policy-engine';

/**
 * Policy conformance vectors: (config, input) → decision, generated from the TypeScript engine.
 * They are the reference for ports of the policy engine to other languages (Dart, C#, Kotlin, Swift):
 * a port is conformant when it returns the same `expected` for every vector.
 * `reason` is human-readable text and not part of the contract.
 */
export const CONFORMANCE_VERSION = 1;

export type VectorInput = Omit<PolicyInput, 'config'>;
export interface PolicyVector {
  id: string;
  config: string;
  input: VectorInput;
  expected: Record<string, unknown>;
}

function base(overrides: Partial<VectorInput> = {}): VectorInput {
  return {
    format: 'rewarded',
    context: 'home',
    killSwitch: false,
    runtimeEnabled: true,
    consent: { status: 'obtained', canRequestAds: true, personalizedAdsAllowed: true },
    age: 'adult',
    entitlements: { adsRemoved: false, products: [], source: 'default' },
    newUser: { ok: true },
    frequency: { ok: true },
    adShowing: false,
    online: true,
    provider: { available: true, suspended: false, supports: true, ready: true },
    testMode: true,
    ...overrides,
  };
}

function configs(): Record<string, MonetizationConfig> {
  const out: Record<string, MonetizationConfig> = {};
  for (const id of PRESET_IDS) out[id] = getPreset(id);
  // Every format on, so the context matrix exercises placements rather than format switches.
  const all = getPreset('casual-game');
  for (const k of Object.keys(all.formats) as (keyof typeof all.formats)[]) all.formats[k] = true;
  out['casual-game+all-formats'] = all;
  const personalized = getPreset('casual-game');
  personalized.privacy.personalizedAdsDefault = true;
  out['casual-game+personalized'] = personalized;
  const mixed = getPreset('casual-game');
  mixed.privacy.audience = 'mixed';
  out['casual-game+mixed-audience'] = mixed;
  const rewardedOnly = getPreset('casual-game');
  rewardedOnly.mode = 'rewarded_only';
  out['casual-game+rewarded-only'] = rewardedOnly;
  const off = getPreset('casual-game');
  off.enabled = false;
  out['casual-game+config-disabled'] = off;
  const premium = getPreset('casual-game');
  premium.entitlements.keepRewardedForPremium = false;
  premium.entitlements.hideHouseAdsForPremium = true;
  out['casual-game+strict-premium'] = premium;
  const childHouse = getPreset('child-safe');
  childHouse.mode = 'minimal';
  childHouse.formats.houseAd = true;
  childHouse.privacy.allowHouseAdsForChildren = true;
  childHouse.placements.houseAd = ['home'];
  childHouse.blockedContexts = childHouse.blockedContexts.filter((c) => c !== 'home');
  out['child-safe+house-ads'] = childHouse;
  return out;
}

function cases(): { id: string; config: string; input: VectorInput }[] {
  const list: { id: string; config: string; input: VectorInput }[] = [];
  const add = (id: string, config: string, input: VectorInput) => list.push({ id, config, input });

  // Context × format matrix.
  for (const format of AD_FORMATS) {
    for (const context of APP_CONTEXTS) add(`matrix/${format}/${context}`, 'casual-game+all-formats', base({ format, context }));
  }
  add('matrix/rewarded/unrecognised-context', 'casual-game+all-formats', base({ context: 'not_a_context' as VectorInput['context'] }));

  // Each preset, rewarded and interstitial at a natural break, with and without a provider check.
  for (const id of PRESET_IDS) {
    for (const format of ['rewarded', 'interstitial', 'house_ad'] as const) {
      add(`preset/${id}/${format}/level_completed`, id, base({ format, context: 'level_completed' }));
    }
    add(`preset/${id}/rewarded/home/no-provider-step`, id, base({ provider: undefined }));
  }

  // 1. Enablement.
  add('enabled/kill-switch', 'casual-game', base({ killSwitch: true }));
  add('enabled/config-disabled', 'casual-game+config-disabled', base());
  add('enabled/runtime-disabled', 'casual-game', base({ runtimeEnabled: false }));
  add('enabled/rewarded-only/interstitial', 'casual-game+rewarded-only', base({ format: 'interstitial', context: 'level_completed' }));
  add('enabled/rewarded-only/house-ad', 'casual-game+rewarded-only', base({ format: 'house_ad' }));

  // 2. Privacy & age.
  for (const age of ['adult', 'child', 'under_age_of_consent', 'unknown'] as const) {
    add(`privacy/age-${age}/rewarded`, 'casual-game', base({ age }));
    add(`privacy/age-${age}/house-ad`, 'casual-game+all-formats', base({ age, format: 'house_ad' }));
    add(`privacy/age-${age}/personalized-config`, 'casual-game+personalized', base({ age }));
    add(`privacy/age-${age}/mixed-audience`, 'casual-game+mixed-audience', base({ age }));
  }
  add('privacy/child-safe/house-ad-allowed', 'child-safe+house-ads', base({ format: 'house_ad', age: 'child' }));
  add('privacy/child-safe/rewarded', 'child-safe+house-ads', base({ age: 'child' }));
  for (const status of ['unknown', 'required', 'denied', 'obtained'] as const) {
    add(`privacy/consent-${status}/cannot-request`, 'casual-game', base({ consent: { status, canRequestAds: false, personalizedAdsAllowed: false } }));
  }
  add('privacy/consent/non-personalized', 'casual-game+personalized', base({ consent: { status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false } }));
  add('privacy/consent/no-consent-house-ad', 'casual-game+all-formats', base({ format: 'house_ad', consent: { status: 'required', canRequestAds: false, personalizedAdsAllowed: false } }));
  for (const att of ['authorized', 'denied', 'restricted', 'not_determined'] as const) {
    add(`privacy/att-${att}`, 'casual-game+personalized', base({ consent: { status: 'obtained', canRequestAds: true, personalizedAdsAllowed: true, attStatus: att } }));
  }

  // 3. Purchases.
  const premium = { adsRemoved: true, products: ['no_ads'], source: 'store' as const };
  for (const format of ['rewarded', 'interstitial', 'banner', 'house_ad'] as const) {
    add(`entitlement/premium/${format}`, 'casual-game+all-formats', base({ format, context: 'level_completed', entitlements: premium }));
    add(`entitlement/strict-premium/${format}`, 'casual-game+strict-premium', base({ format, context: 'level_completed', entitlements: premium }));
  }

  // 5. New-user protection.
  add('new-user/interstitial', 'casual-game+all-formats', base({ format: 'interstitial', context: 'level_completed', newUser: { ok: false, code: 'NEW_USER_PROTECTION', reason: 'first sessions' } }));
  add('new-user/rewarded-unaffected', 'casual-game+all-formats', base({ newUser: { ok: false } }));
  add('new-user/house-ad-unaffected', 'casual-game+all-formats', base({ format: 'house_ad', newUser: { ok: false } }));

  // 6. Concurrency & frequency.
  add('frequency/ad-showing', 'casual-game', base({ adShowing: true }));
  add('frequency/cooldown', 'casual-game+all-formats', base({ format: 'interstitial', context: 'level_completed', frequency: { ok: false, code: 'COOLDOWN_ACTIVE', reason: 'cooldown', retryAfterMs: 42000 } }));
  add('frequency/daily-cap', 'casual-game', base({ frequency: { ok: false, code: 'DAILY_LIMIT_REACHED', reason: 'daily cap' } }));
  add('frequency/session-cap', 'casual-game', base({ frequency: { ok: false, code: 'SESSION_LIMIT_REACHED', reason: 'session cap' } }));
  add('frequency/default-code', 'casual-game', base({ frequency: { ok: false, retryAfterMs: 0 } }));

  // 7. Provider.
  add('provider/offline', 'casual-game', base({ online: false }));
  add('provider/offline-house-ad', 'casual-game+all-formats', base({ format: 'house_ad', online: false }));
  add('provider/unavailable', 'casual-game', base({ provider: { available: false, suspended: false, supports: true, ready: null } }));
  add('provider/suspended', 'casual-game', base({ provider: { available: true, suspended: true, supports: true, ready: true } }));
  add('provider/unsupported', 'casual-game', base({ provider: { available: true, suspended: false, supports: false, ready: true } }));
  add('provider/not-loaded', 'casual-game', base({ provider: { available: true, suspended: false, supports: true, ready: false } }));
  add('provider/readiness-unchecked', 'casual-game', base({ provider: { available: true, suspended: false, supports: true, ready: null } }));
  add('provider/production-mode', 'casual-game', base({ testMode: false }));

  // Ordering: several failing checks at once — the first in spec order wins.
  add('order/kill-switch-beats-child', 'casual-game', base({ killSwitch: true, age: 'child', adShowing: true, online: false }));
  add('order/child-beats-premium', 'casual-game', base({ age: 'child', entitlements: premium }));
  add('order/consent-beats-context', 'casual-game', base({ context: 'gameplay', consent: { status: 'required', canRequestAds: false, personalizedAdsAllowed: false } }));
  add('order/premium-beats-context', 'casual-game+all-formats', base({ format: 'interstitial', context: 'gameplay', entitlements: premium }));
  add('order/context-beats-frequency', 'casual-game', base({ context: 'payment_active', adShowing: true }));
  add('order/frequency-beats-offline', 'casual-game', base({ adShowing: true, online: false }));
  return list;
}

/** Strip `reason` (not part of the contract) and order keys for a stable file. */
function contractDecision(input: PolicyInput): Record<string, unknown> {
  const d = evaluatePolicy(input);
  const out: Record<string, unknown> = { allowed: d.allowed, code: d.code, step: d.step, format: d.format, context: d.context };
  if (d.retryAfterMs !== undefined) out.retryAfterMs = d.retryAfterMs;
  if (d.requestOptions) out.requestOptions = d.requestOptions;
  return out;
}

export function buildPolicyVectors(): { $schema: string; version: number; description: string; configs: Record<string, MonetizationConfig>; vectors: PolicyVector[] } {
  const cfgs = configs();
  const vectors = cases().map(({ id, config, input }) => {
    const cfg = cfgs[config];
    if (!cfg) throw new Error(`unknown config ${config}`);
    return { id, config, input, expected: contractDecision({ ...structuredClone(input), config: structuredClone(cfg) }) };
  });
  const ids = new Set(vectors.map((v) => v.id));
  if (ids.size !== vectors.length) throw new Error('duplicate vector id');
  return {
    $schema: './policy-vectors.schema.json',
    version: CONFORMANCE_VERSION,
    description:
      'Policy engine conformance vectors generated from the TypeScript reference (pnpm conformance:sync). ' +
      'For each vector, evaluate the policy with configs[config] and input; the decision must equal expected. ' +
      'An absent input.provider means steps 1-6 only. reason text is not compared.',
    configs: cfgs,
    vectors,
  };
}

export function serializePolicyVectors(): string {
  return JSON.stringify(buildPolicyVectors(), null, 2) + '\n';
}

import { FREQUENCY_LIMITS } from './safety.js';
import {
  APP_CONTEXTS,
  AUDIENCES,
  FORMAT_KEYS,
  MONETIZATION_MODES,
  PRESET_IDS,
  SCHEMA_VERSION,
  type AppContext,
  type FrequencyConfig,
  type MonetizationConfig,
} from './types.js';

export interface ValidationIssue {
  path: string;
  message: string;
}

export interface ValidationResult {
  ok: boolean;
  /** Normalized (clamped, safety-enforced) config. Present only when `ok`. */
  config?: MonetizationConfig;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}

const CONTEXT_SET = new Set<string>(APP_CONTEXTS);

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function majorOf(version: string): number | null {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  return m ? Number(m[1]) : null;
}

/**
 * Validate a complete configuration object. Mirrors `schemas/monetization.schema.json`
 * (the contract test suite keeps the two in agreement) and additionally:
 *  - clamps frequency values to {@link FREQUENCY_LIMITS} (warning),
 *  - forces `privacy.childDirectedAdsEnabled` to false (warning),
 *  - de-duplicates context lists.
 *
 * Hand-written so the SDK ships with zero runtime dependencies.
 */
export function validateConfig(input: unknown): ValidationResult {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const err = (path: string, message: string) => errors.push({ path, message });

  if (!isObject(input)) {
    return { ok: false, errors: [{ path: '', message: 'config must be an object' }], warnings };
  }

  const known = new Set([
    'schemaVersion', 'preset', 'enabled', 'mode', 'formats', 'frequency',
    'placements', 'blockedContexts', 'privacy', 'entitlements', 'failSafe', '$schema',
  ]);
  for (const k of Object.keys(input)) if (!known.has(k)) err(k, 'unknown property');

  const sv = input['schemaVersion'];
  if (typeof sv !== 'string' || majorOf(sv) === null) err('schemaVersion', 'must be a semver string');
  else if (majorOf(sv) !== majorOf(SCHEMA_VERSION)) err('schemaVersion', `major version ${majorOf(sv)} is not supported (expected ${majorOf(SCHEMA_VERSION)})`);

  const preset = input['preset'];
  if (preset !== 'custom' && !(PRESET_IDS as readonly unknown[]).includes(preset)) err('preset', `must be one of ${[...PRESET_IDS, 'custom'].join(', ')}`);

  if (typeof input['enabled'] !== 'boolean') err('enabled', 'must be a boolean');
  if (!(MONETIZATION_MODES as readonly unknown[]).includes(input['mode'])) err('mode', `must be one of ${MONETIZATION_MODES.join(', ')}`);

  // formats
  const formats = input['formats'];
  if (!isObject(formats)) err('formats', 'must be an object');
  else {
    for (const k of Object.keys(formats)) if (!(FORMAT_KEYS as readonly string[]).includes(k)) err(`formats.${k}`, 'unknown format');
    for (const k of FORMAT_KEYS) if (typeof formats[k] !== 'boolean') err(`formats.${k}`, 'must be a boolean');
  }

  // frequency
  const frequency = input['frequency'];
  const freqOut = {} as FrequencyConfig;
  if (!isObject(frequency)) err('frequency', 'must be an object');
  else {
    for (const k of Object.keys(frequency)) if (!(k in FREQUENCY_LIMITS)) err(`frequency.${k}`, 'unknown property');
    for (const [k, limit] of Object.entries(FREQUENCY_LIMITS) as [keyof FrequencyConfig, { min: number; max: number }][]) {
      const v = frequency[k];
      if (v === undefined && k === 'rewardedCooldownSeconds') { freqOut[k] = 0; continue; }
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) { err(`frequency.${k}`, 'must be a non-negative integer'); continue; }
      const clamped = Math.min(limit.max, Math.max(limit.min, v));
      if (clamped !== v) warnings.push({ path: `frequency.${k}`, message: `value ${v} clamped to safety limit ${clamped}` });
      freqOut[k] = clamped;
    }
  }

  // placements
  const placements = input['placements'];
  const placementsOut: MonetizationConfig['placements'] = {};
  if (!isObject(placements)) err('placements', 'must be an object');
  else {
    for (const [k, v] of Object.entries(placements)) {
      if (!(FORMAT_KEYS as readonly string[]).includes(k)) { err(`placements.${k}`, 'unknown format'); continue; }
      const list = checkContextList(v, `placements.${k}`, err);
      if (list) placementsOut[k as keyof typeof placementsOut] = list;
    }
  }

  const blocked = checkContextList(input['blockedContexts'], 'blockedContexts', err) ?? [];

  // privacy
  const privacy = input['privacy'];
  let privacyOut: MonetizationConfig['privacy'] | undefined;
  if (!isObject(privacy)) err('privacy', 'must be an object');
  else {
    const allowed = ['audience', 'childDirectedAdsEnabled', 'unknownAgeMode', 'personalizedAdsDefault', 'consentRequired', 'allowHouseAdsForChildren'];
    for (const k of Object.keys(privacy)) if (!allowed.includes(k)) err(`privacy.${k}`, 'unknown property');
    if (!(AUDIENCES as readonly unknown[]).includes(privacy['audience'])) err('privacy.audience', `must be one of ${AUDIENCES.join(', ')}`);
    if (privacy['unknownAgeMode'] !== 'restricted' && privacy['unknownAgeMode'] !== 'standard') err('privacy.unknownAgeMode', 'must be "restricted" or "standard"');
    for (const k of ['childDirectedAdsEnabled', 'personalizedAdsDefault', 'consentRequired', 'allowHouseAdsForChildren']) {
      if (typeof privacy[k] !== 'boolean') err(`privacy.${k}`, 'must be a boolean');
    }
    if (privacy['childDirectedAdsEnabled'] === true) {
      warnings.push({ path: 'privacy.childDirectedAdsEnabled', message: 'third-party ads to children are never enabled by this SDK; forced to false' });
    }
    privacyOut = {
      audience: privacy['audience'] as MonetizationConfig['privacy']['audience'],
      childDirectedAdsEnabled: false,
      unknownAgeMode: privacy['unknownAgeMode'] as 'restricted' | 'standard',
      personalizedAdsDefault: privacy['personalizedAdsDefault'] as boolean,
      consentRequired: privacy['consentRequired'] as boolean,
      allowHouseAdsForChildren: privacy['allowHouseAdsForChildren'] as boolean,
    };
  }

  const entitlements = input['entitlements'];
  if (!isObject(entitlements)) err('entitlements', 'must be an object');
  else {
    for (const k of Object.keys(entitlements)) if (!['keepRewardedForPremium', 'hideHouseAdsForPremium'].includes(k)) err(`entitlements.${k}`, 'unknown property');
    for (const k of ['keepRewardedForPremium', 'hideHouseAdsForPremium']) if (typeof entitlements[k] !== 'boolean') err(`entitlements.${k}`, 'must be a boolean');
  }

  const failSafe = input['failSafe'];
  if (!isObject(failSafe)) err('failSafe', 'must be an object');
  else {
    for (const k of Object.keys(failSafe)) if (!['allowAppUsageWithoutAds', 'disableAdsOnInvalidConfig'].includes(k)) err(`failSafe.${k}`, 'unknown property');
    if (failSafe['allowAppUsageWithoutAds'] !== true) err('failSafe.allowAppUsageWithoutAds', 'must be true — ads may never gate app usage');
    if (typeof failSafe['disableAdsOnInvalidConfig'] !== 'boolean') err('failSafe.disableAdsOnInvalidConfig', 'must be a boolean');
  }

  // Semantic warnings (not errors): a placement inside a blocked context is silently ineffective.
  for (const [k, list] of Object.entries(placementsOut)) {
    for (const ctx of list ?? []) {
      if (blocked.includes(ctx)) warnings.push({ path: `placements.${k}`, message: `context "${ctx}" is also in blockedContexts and will never show ads` });
    }
  }

  if (errors.length > 0) return { ok: false, errors, warnings };

  const config: MonetizationConfig = {
    schemaVersion: sv as string,
    preset: preset as MonetizationConfig['preset'],
    enabled: input['enabled'] as boolean,
    mode: input['mode'] as MonetizationConfig['mode'],
    formats: { ...(formats as MonetizationConfig['formats']) },
    frequency: freqOut,
    placements: placementsOut,
    blockedContexts: blocked,
    privacy: privacyOut!,
    entitlements: { ...(entitlements as MonetizationConfig['entitlements']) },
    failSafe: { ...(failSafe as MonetizationConfig['failSafe']) },
  };
  return { ok: true, config, errors, warnings };
}

function checkContextList(v: unknown, path: string, err: (p: string, m: string) => void): AppContext[] | null {
  if (!Array.isArray(v)) { err(path, 'must be an array of contexts'); return null; }
  const out: AppContext[] = [];
  v.forEach((c, i) => {
    if (typeof c !== 'string' || !CONTEXT_SET.has(c)) err(`${path}[${i}]`, `unknown context ${JSON.stringify(c)}`);
    else if (!out.includes(c as AppContext)) out.push(c as AppContext);
  });
  return out;
}

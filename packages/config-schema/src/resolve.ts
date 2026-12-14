import { PRESETS } from './presets.generated.js';
import { COST_RECOVERY_TARGET_LIMITS, DEFAULT_COST_RECOVERY_TARGET } from './safety.js';
import {
  MONETIZATION_MODES,
  PRESET_IDS,
  type MonetizationConfig,
  type MonetizationConfigInput,
  type MonetizationMode,
  type PresetId,
  type RemoteValues,
} from './types.js';
import { validateConfig, type ValidationIssue } from './validate.js';

/** Deep-merge plain objects. Arrays and primitives in `patch` replace those in `base`; `undefined` is skipped. */
export function deepMerge<T>(base: T, patch: unknown): T {
  if (patch === undefined || patch === null) return clone(base);
  if (typeof patch !== 'object' || Array.isArray(patch) || typeof base !== 'object' || base === null || Array.isArray(base)) {
    return clone(patch) as T;
  }
  const out: Record<string, unknown> = { ...(clone(base) as Record<string, unknown>) };
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    if (v === undefined) continue;
    out[k] = k in out ? deepMerge(out[k], v) : clone(v);
  }
  return out as T;
}

function clone<T>(v: T): T {
  return v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T);
}

export function getPreset(id: PresetId): MonetizationConfig {
  return clone(PRESETS[id]);
}

// ---------------------------------------------------------------------------
// Remote config (spec §11.1)
// ---------------------------------------------------------------------------

export const REMOTE_KEYS = [
  'monetization_enabled',
  'monetization_policy_version',
  'monetization_mode',
  'rewarded_enabled',
  'interstitial_enabled',
  'banner_enabled',
  'native_ads_enabled',
  'house_ads_enabled',
  'interstitial_cooldown_seconds',
  'interstitial_max_per_day',
  'interstitial_max_per_session',
  'rewarded_max_per_day',
  'new_user_protection_enabled',
  'new_user_minimum_sessions',
  'new_user_minimum_usage_seconds',
  'cost_recovery_enabled',
  'cost_recovery_target_ratio',
  'monetization_kill_switch',
] as const;
export type RemoteKey = (typeof REMOTE_KEYS)[number];

export interface CostRecoverySettings {
  enabled: boolean;
  /** Target ratio in percent (net revenue / operating cost × 100). */
  targetRatio: number;
}

export interface ParsedRemote {
  overrides: MonetizationConfigInput;
  killSwitch: boolean | undefined;
  costRecovery: Partial<CostRecoverySettings>;
  errors: ValidationIssue[];
  /** Keys that were recognised and applied. */
  appliedKeys: RemoteKey[];
}

function parseBool(v: unknown): boolean | undefined {
  if (typeof v === 'boolean') return v;
  if (v === 'true' || v === 1 || v === '1') return true;
  if (v === 'false' || v === 0 || v === '0') return false;
  return undefined;
}

function parseInt10(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isInteger(v)) return v;
  if (typeof v === 'string' && /^-?\d+$/.test(v.trim())) return Number(v.trim());
  return undefined;
}

/**
 * Translate flat remote values (e.g. Firebase Remote Config) into config overrides.
 * Keys that do not belong to this SDK are ignored. A single malformed value makes the
 * caller reject the whole remote payload (see {@link resolveConfig}).
 */
export function parseRemoteValues(values: RemoteValues): ParsedRemote {
  const overrides: MonetizationConfigInput = {};
  const errors: ValidationIssue[] = [];
  const appliedKeys: RemoteKey[] = [];
  const costRecovery: Partial<CostRecoverySettings> = {};
  let killSwitch: boolean | undefined;
  let newUserProtection: boolean | undefined;

  const bool = (key: RemoteKey, apply: (b: boolean) => void) => {
    if (!(key in values)) return;
    const b = parseBool(values[key]);
    if (b === undefined) errors.push({ path: key, message: 'must be a boolean' });
    else { apply(b); appliedKeys.push(key); }
  };
  const int = (key: RemoteKey, apply: (n: number) => void) => {
    if (!(key in values)) return;
    const n = parseInt10(values[key]);
    if (n === undefined || n < 0) errors.push({ path: key, message: 'must be a non-negative integer' });
    else { apply(n); appliedKeys.push(key); }
  };
  const formats = (overrides.formats ??= {});
  const frequency = (overrides.frequency ??= {});

  if ('monetization_policy_version' in values) {
    const v = String(values['monetization_policy_version']);
    const major = /^(\d+)(\.\d+){0,2}$/.exec(v)?.[1];
    if (major !== '1') errors.push({ path: 'monetization_policy_version', message: `unsupported policy version "${v}" (expected 1.x)` });
    else appliedKeys.push('monetization_policy_version');
  }
  bool('monetization_enabled', (b) => (overrides.enabled = b));
  if ('monetization_mode' in values) {
    const m = values['monetization_mode'];
    if (!(MONETIZATION_MODES as readonly unknown[]).includes(m)) errors.push({ path: 'monetization_mode', message: `must be one of ${MONETIZATION_MODES.join(', ')}` });
    else { overrides.mode = m as MonetizationMode; appliedKeys.push('monetization_mode'); }
  }
  bool('rewarded_enabled', (b) => (formats.rewarded = b));
  bool('interstitial_enabled', (b) => (formats.interstitial = b));
  bool('banner_enabled', (b) => (formats.banner = b));
  bool('native_ads_enabled', (b) => (formats.native = b));
  bool('house_ads_enabled', (b) => (formats.houseAd = b));
  int('interstitial_cooldown_seconds', (n) => (frequency.interstitialCooldownSeconds = n));
  int('interstitial_max_per_day', (n) => (frequency.maxInterstitialPerDay = n));
  int('interstitial_max_per_session', (n) => (frequency.maxInterstitialPerSession = n));
  int('rewarded_max_per_day', (n) => (frequency.maxRewardedPerDay = n));
  int('new_user_minimum_sessions', (n) => (frequency.minimumCompletedSessions = n));
  int('new_user_minimum_usage_seconds', (n) => (frequency.minimumUsageSeconds = n));
  bool('new_user_protection_enabled', (b) => (newUserProtection = b));
  bool('cost_recovery_enabled', (b) => (costRecovery.enabled = b));
  int('cost_recovery_target_ratio', (n) => {
    if (n < COST_RECOVERY_TARGET_LIMITS.min || n > COST_RECOVERY_TARGET_LIMITS.max) {
      errors.push({ path: 'cost_recovery_target_ratio', message: `must be between ${COST_RECOVERY_TARGET_LIMITS.min} and ${COST_RECOVERY_TARGET_LIMITS.max}` });
    } else costRecovery.targetRatio = n;
  });
  bool('monetization_kill_switch', (b) => (killSwitch = b));

  if (newUserProtection === false) {
    frequency.minimumCompletedSessions = 0;
    frequency.minimumUsageSeconds = 0;
  }
  return { overrides, killSwitch, costRecovery, errors, appliedKeys };
}

export type RemoteValueType = 'BOOLEAN' | 'NUMBER' | 'STRING';

export const REMOTE_KEY_TYPES: Readonly<Record<RemoteKey, RemoteValueType>> = {
  monetization_enabled: 'BOOLEAN',
  monetization_policy_version: 'STRING',
  monetization_mode: 'STRING',
  rewarded_enabled: 'BOOLEAN',
  interstitial_enabled: 'BOOLEAN',
  banner_enabled: 'BOOLEAN',
  native_ads_enabled: 'BOOLEAN',
  house_ads_enabled: 'BOOLEAN',
  interstitial_cooldown_seconds: 'NUMBER',
  interstitial_max_per_day: 'NUMBER',
  interstitial_max_per_session: 'NUMBER',
  rewarded_max_per_day: 'NUMBER',
  new_user_protection_enabled: 'BOOLEAN',
  new_user_minimum_sessions: 'NUMBER',
  new_user_minimum_usage_seconds: 'NUMBER',
  cost_recovery_enabled: 'BOOLEAN',
  cost_recovery_target_ratio: 'NUMBER',
  monetization_kill_switch: 'BOOLEAN',
};

/**
 * The remote values that reproduce `config` exactly (inverse of {@link parseRemoteValues}).
 * Used to seed a Remote Config template so that publishing it changes nothing until an
 * operator edits a value. All values are strings, as Remote Config stores them.
 */
export function remoteValuesFromConfig(config: MonetizationConfig, costRecovery: Partial<CostRecoverySettings> = {}): Record<RemoteKey, string> {
  const f = config.frequency;
  return {
    monetization_enabled: String(config.enabled),
    monetization_policy_version: '1.0.0',
    monetization_mode: config.mode,
    rewarded_enabled: String(config.formats.rewarded),
    interstitial_enabled: String(config.formats.interstitial),
    banner_enabled: String(config.formats.banner),
    native_ads_enabled: String(config.formats.native),
    house_ads_enabled: String(config.formats.houseAd),
    interstitial_cooldown_seconds: String(f.interstitialCooldownSeconds),
    interstitial_max_per_day: String(f.maxInterstitialPerDay),
    interstitial_max_per_session: String(f.maxInterstitialPerSession),
    rewarded_max_per_day: String(f.maxRewardedPerDay),
    new_user_protection_enabled: String(f.minimumCompletedSessions > 0 || f.minimumUsageSeconds > 0),
    new_user_minimum_sessions: String(f.minimumCompletedSessions),
    new_user_minimum_usage_seconds: String(f.minimumUsageSeconds),
    cost_recovery_enabled: String(costRecovery.enabled ?? false),
    cost_recovery_target_ratio: String(costRecovery.targetRatio ?? DEFAULT_COST_RECOVERY_TARGET),
    monetization_kill_switch: 'false',
  };
}

// ---------------------------------------------------------------------------
// Layered resolution (spec §11.2)
// ---------------------------------------------------------------------------

export interface ResolveInput {
  /** Priority 6 — service-type preset. Defaults to the config's `preset`, then `casual-game`. */
  preset?: PresetId;
  /** App's base customization, merged on top of the preset (same tier). */
  config?: MonetizationConfigInput;
  /** Priority 5 — remote operating policy (flat values). */
  remote?: RemoteValues;
  /** Priority 4 — app-specific fixed policy. Remote values can never override it. */
  locked?: MonetizationConfigInput;
  /** Priority 2 — emergency kill switch set locally. */
  killSwitch?: boolean;
}

export type RemoteStatus = 'none' | 'applied' | 'rejected';

export interface ResolvedConfig {
  config: MonetizationConfig;
  killSwitch: boolean;
  costRecovery: CostRecoverySettings;
  remoteStatus: RemoteStatus;
  remoteAppliedKeys: RemoteKey[];
  /** Set when ads were disabled because a layer was invalid. */
  failSafeReason: string | null;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}

function presetIdOf(input: ResolveInput): PresetId {
  if (input.preset) return input.preset;
  const p = input.config?.preset;
  if (p && (PRESET_IDS as readonly string[]).includes(p)) return p as PresetId;
  return 'casual-game';
}

/**
 * Resolve the effective configuration. Never throws. On any invalid layer it falls
 * back to the last valid layer; if the base layer itself is invalid and
 * `failSafe.disableAdsOnInvalidConfig` holds, ads are disabled.
 */
export function resolveConfig(input: ResolveInput = {}): ResolvedConfig {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const presetId = presetIdOf(input);
  const preset = getPreset(presetId);
  let failSafeReason: string | null = null;

  // Layer 6 + app base
  const baseResult = validateConfig(deepMerge(preset, input.config));
  warnings.push(...baseResult.warnings);
  let config: MonetizationConfig;
  if (baseResult.ok && baseResult.config) {
    config = baseResult.config;
  } else {
    errors.push(...baseResult.errors.map((e) => ({ path: `config.${e.path}`, message: e.message })));
    config = { ...preset, enabled: false };
    failSafeReason = 'invalid app configuration';
  }

  // Layer 5 — remote
  let remoteStatus: RemoteStatus = 'none';
  let remoteAppliedKeys: RemoteKey[] = [];
  let killSwitch = false;
  const costRecovery: CostRecoverySettings = { enabled: false, targetRatio: DEFAULT_COST_RECOVERY_TARGET };
  if (input.remote && Object.keys(input.remote).length > 0) {
    const parsed = parseRemoteValues(input.remote);
    if (parsed.errors.length > 0) {
      remoteStatus = 'rejected';
      errors.push(...parsed.errors.map((e) => ({ path: `remote.${e.path}`, message: e.message })));
    } else {
      const merged = validateConfig(deepMerge(config, parsed.overrides));
      if (merged.ok && merged.config) {
        if (!failSafeReason) config = merged.config;
        warnings.push(...merged.warnings.map((w) => ({ path: `remote:${w.path}`, message: w.message })));
        remoteStatus = 'applied';
        remoteAppliedKeys = parsed.appliedKeys;
        Object.assign(costRecovery, parsed.costRecovery);
      } else {
        remoteStatus = 'rejected';
        errors.push(...merged.errors.map((e) => ({ path: `remote.${e.path}`, message: e.message })));
      }
    }
    // The kill switch only ever reduces ads, so it is honoured even when the rest of the
    // payload is rejected. (A malformed kill-switch value is an error and is not honoured.)
    if (parsed.killSwitch === true) killSwitch = true;
  }

  // Layer 4 — app fixed policy
  if (input.locked) {
    const locked = validateConfig(deepMerge(config, input.locked));
    warnings.push(...locked.warnings.map((w) => ({ path: `locked:${w.path}`, message: w.message })));
    if (locked.ok && locked.config) config = locked.config;
    else {
      errors.push(...locked.errors.map((e) => ({ path: `locked.${e.path}`, message: e.message })));
      config = { ...config, enabled: false };
      failSafeReason ??= 'invalid locked policy';
    }
  }

  // Layer 2 — local kill switch
  if (input.killSwitch) killSwitch = true;

  if (failSafeReason && config.failSafe.disableAdsOnInvalidConfig) config = { ...config, enabled: false };

  return { config, killSwitch, costRecovery, remoteStatus, remoteAppliedKeys, failSafeReason, errors, warnings };
}

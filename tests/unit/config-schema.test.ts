import { describe, expect, it } from 'vitest';
import {
  secureRandomId,
  FREQUENCY_LIMITS,
  PRESET_IDS,
  PRESETS,
  deepMerge,
  getPreset,
  isHardBlocked,
  parseRemoteValues,
  resolveConfig,
  validateConfig,
} from '@brilliance/monetization-config-schema';

describe('validateConfig', () => {
  it('accepts every bundled preset', () => {
    for (const id of PRESET_IDS) {
      const r = validateConfig(PRESETS[id]);
      expect(r.errors, id).toEqual([]);
      expect(r.ok).toBe(true);
    }
  });

  it('rejects non-objects and reports precise paths', () => {
    expect(validateConfig(null).ok).toBe(false);
    expect(validateConfig([]).errors[0]!.message).toMatch(/object/);
    const bad = { ...getPreset('casual-game'), mode: 'aggressive', extra: 1 } as Record<string, unknown>;
    const r = validateConfig(bad);
    expect(r.errors.map((e) => e.path)).toEqual(expect.arrayContaining(['extra', 'mode']));
  });

  it('rejects unsupported schema major versions', () => {
    expect(validateConfig({ ...getPreset('casual-game'), schemaVersion: '2.0.0' }).errors[0]!.path).toBe('schemaVersion');
    expect(validateConfig({ ...getPreset('casual-game'), schemaVersion: 'x' }).ok).toBe(false);
  });

  it('validates every nested section', () => {
    const c = getPreset('casual-game') as unknown as Record<string, Record<string, unknown>>;
    const cases: [string, (x: Record<string, Record<string, unknown>>) => void][] = [
      ['preset', (x) => { (x as Record<string, unknown>).preset = 'nope'; }],
      ['enabled', (x) => { (x as Record<string, unknown>).enabled = 'yes'; }],
      ['formats', (x) => { (x as Record<string, unknown>).formats = 3; }],
      ['formats.video', (x) => { x.formats!.video = true; }],
      ['formats.banner', (x) => { x.formats!.banner = 'no'; }],
      ['frequency', (x) => { (x as Record<string, unknown>).frequency = null; }],
      ['frequency.foo', (x) => { x.frequency!.foo = 1; }],
      ['frequency.maxRewardedPerDay', (x) => { x.frequency!.maxRewardedPerDay = 1.5; }],
      ['placements', (x) => { (x as Record<string, unknown>).placements = []; }],
      ['placements.video', (x) => { x.placements!.video = []; }],
      ['placements.rewarded', (x) => { x.placements!.rewarded = 'home'; }],
      ['placements.rewarded[0]', (x) => { x.placements!.rewarded = ['moon']; }],
      ['privacy', (x) => { (x as Record<string, unknown>).privacy = 1; }],
      ['privacy.foo', (x) => { x.privacy!.foo = 1; }],
      ['privacy.audience', (x) => { x.privacy!.audience = 'teens'; }],
      ['privacy.unknownAgeMode', (x) => { x.privacy!.unknownAgeMode = 'lax'; }],
      ['privacy.consentRequired', (x) => { x.privacy!.consentRequired = 1; }],
      ['entitlements', (x) => { (x as Record<string, unknown>).entitlements = 1; }],
      ['entitlements.foo', (x) => { x.entitlements!.foo = true; }],
      ['entitlements.keepRewardedForPremium', (x) => { x.entitlements!.keepRewardedForPremium = 'y'; }],
      ['failSafe', (x) => { (x as Record<string, unknown>).failSafe = 1; }],
      ['failSafe.foo', (x) => { x.failSafe!.foo = 1; }],
      ['failSafe.allowAppUsageWithoutAds', (x) => { x.failSafe!.allowAppUsageWithoutAds = false; }],
      ['failSafe.disableAdsOnInvalidConfig', (x) => { x.failSafe!.disableAdsOnInvalidConfig = 'y'; }],
    ];
    for (const [path, mutate] of cases) {
      const copy = structuredClone(c);
      mutate(copy);
      const r = validateConfig(copy);
      expect(r.ok, path).toBe(false);
      expect(r.errors.map((e) => e.path), path).toContain(path);
    }
  });

  it('clamps frequency values to safety limits with a warning', () => {
    const c = getPreset('casual-game');
    c.frequency.interstitialCooldownSeconds = 10;
    c.frequency.maxInterstitialPerDay = 100;
    const r = validateConfig(c);
    expect(r.ok).toBe(true);
    expect(r.config!.frequency.interstitialCooldownSeconds).toBe(FREQUENCY_LIMITS.interstitialCooldownSeconds.min);
    expect(r.config!.frequency.maxInterstitialPerDay).toBe(FREQUENCY_LIMITS.maxInterstitialPerDay.max);
    expect(r.warnings).toHaveLength(2);
  });

  it('defaults rewardedCooldownSeconds and forces childDirectedAdsEnabled off', () => {
    const c = getPreset('casual-game') as unknown as { frequency: Record<string, unknown>; privacy: Record<string, unknown> };
    delete c.frequency.rewardedCooldownSeconds;
    c.privacy.childDirectedAdsEnabled = true;
    const r = validateConfig(c);
    expect(r.config!.frequency.rewardedCooldownSeconds).toBe(0);
    expect(r.config!.privacy.childDirectedAdsEnabled).toBe(false);
    expect(r.warnings.some((w) => w.path === 'privacy.childDirectedAdsEnabled')).toBe(true);
  });

  it('dedupes contexts and warns about placements inside blocked contexts', () => {
    const c = getPreset('casual-game');
    c.placements.rewarded = ['home', 'home', 'gameplay'];
    const r = validateConfig(c);
    expect(r.config!.placements.rewarded).toEqual(['home', 'gameplay']);
    expect(r.warnings.some((w) => w.message.includes('gameplay'))).toBe(true);
  });
});

describe('presets', () => {
  it('ships rewarded-first defaults: interstitial, banner and app-open off everywhere', () => {
    for (const id of PRESET_IDS) {
      const p = PRESETS[id];
      expect(p.formats.interstitial, id).toBe(false);
      expect(p.formats.appOpen, id).toBe(false);
      expect(p.formats.banner, id).toBe(false);
      expect(p.privacy.personalizedAdsDefault, id).toBe(false);
      expect(p.privacy.consentRequired, id).toBe(true);
      expect(p.blockedContexts, id).toEqual(expect.arrayContaining(['gameplay', 'multiplayer_active', 'screen_mirroring', 'unknown']));
    }
  });

  it('child-safe preset disables everything', () => {
    const p = PRESETS['child-safe'];
    expect(p.mode).toBe('disabled');
    expect(Object.values(p.formats).every((v) => v === false)).toBe(true);
    expect(p.privacy.audience).toBe('child_directed');
  });

  it('casual-game matches spec §6.1', () => {
    const p = PRESETS['casual-game'];
    expect(p.frequency).toMatchObject({ minimumCompletedSessions: 3, minimumUsageSeconds: 600, interstitialCooldownSeconds: 600, maxInterstitialPerDay: 3, maxInterstitialPerSession: 2, maxRewardedPerDay: 5 });
    expect(p.placements.rewarded).toEqual(['home', 'game_completed', 'game_failed']);
  });

  it('getPreset returns an independent copy', () => {
    const a = getPreset('casual-game');
    a.formats.rewarded = false;
    expect(PRESETS['casual-game'].formats.rewarded).toBe(true);
  });
});

describe('isHardBlocked', () => {
  it('blocks rewarded only in the universal set, forced formats more broadly', () => {
    expect(isHardBlocked('gameplay', 'rewarded', true)).toBe(true);
    expect(isHardBlocked('game_paused', 'rewarded', true)).toBe(false);
    expect(isHardBlocked('game_paused', 'interstitial', false)).toBe(true);
    expect(isHardBlocked('app_start', 'interstitial', false)).toBe(true);
    expect(isHardBlocked('app_start', 'app_open', false)).toBe(false);
    expect(isHardBlocked('home', 'interstitial', false)).toBe(false);
  });
});

describe('deepMerge', () => {
  it('merges objects, replaces arrays, skips undefined', () => {
    expect(deepMerge({ a: { b: 1, c: [1, 2] }, d: 1 }, { a: { c: [3] }, d: undefined, e: 2 })).toEqual({ a: { b: 1, c: [3] }, d: 1, e: 2 });
    expect(deepMerge({ a: 1 }, null)).toEqual({ a: 1 });
    expect(deepMerge({ a: 1 }, 5)).toBe(5);
  });
});

describe('parseRemoteValues', () => {
  it('maps every spec §11.1 key, parsing string values', () => {
    const r = parseRemoteValues({
      monetization_enabled: 'true', monetization_policy_version: '1.2', monetization_mode: 'balanced',
      rewarded_enabled: false, interstitial_enabled: 1, banner_enabled: '0', native_ads_enabled: 'false', house_ads_enabled: true,
      interstitial_cooldown_seconds: '900', interstitial_max_per_day: 2, interstitial_max_per_session: '1', rewarded_max_per_day: 4,
      new_user_minimum_sessions: 5, new_user_minimum_usage_seconds: '1200', cost_recovery_enabled: true, cost_recovery_target_ratio: '150',
      monetization_kill_switch: false, some_other_app_key: 'ignored',
    });
    expect(r.errors).toEqual([]);
    expect(r.appliedKeys).toHaveLength(18 - 1);
    expect(r.overrides).toMatchObject({
      enabled: true, mode: 'balanced',
      formats: { rewarded: false, interstitial: true, banner: false, native: false, houseAd: true },
      frequency: { interstitialCooldownSeconds: 900, maxInterstitialPerDay: 2, maxInterstitialPerSession: 1, maxRewardedPerDay: 4, minimumCompletedSessions: 5, minimumUsageSeconds: 1200 },
    });
    expect(r.costRecovery).toEqual({ enabled: true, targetRatio: 150 });
    expect(r.killSwitch).toBe(false);
  });

  it('new_user_protection_enabled=false zeroes the thresholds', () => {
    expect(parseRemoteValues({ new_user_protection_enabled: false, new_user_minimum_sessions: 9 }).overrides.frequency).toMatchObject({ minimumCompletedSessions: 0, minimumUsageSeconds: 0 });
  });

  it('reports malformed values', () => {
    const r = parseRemoteValues({ monetization_enabled: 'maybe', interstitial_max_per_day: -1, monetization_mode: 'max', monetization_policy_version: '2.0', cost_recovery_target_ratio: 1000, rewarded_max_per_day: '1.5' });
    expect(r.errors.map((e) => e.path).sort()).toEqual(['cost_recovery_target_ratio', 'interstitial_max_per_day', 'monetization_enabled', 'monetization_mode', 'monetization_policy_version', 'rewarded_max_per_day']);
  });
});

describe('resolveConfig — priority layers (spec §11.2)', () => {
  it('defaults to casual-game', () => {
    const r = resolveConfig();
    expect(r.config.preset).toBe('casual-game');
    expect(r.remoteStatus).toBe('none');
    expect(r.killSwitch).toBe(false);
    expect(r.costRecovery).toEqual({ enabled: false, targetRatio: 130 });
  });

  it('takes the preset from config when not given explicitly', () => {
    expect(resolveConfig({ config: { preset: 'ai-service' } }).config.preset).toBe('ai-service');
  });

  it('applies valid remote values over the preset', () => {
    const r = resolveConfig({ preset: 'casual-game', remote: { interstitial_enabled: true, interstitial_cooldown_seconds: 1200 } });
    expect(r.remoteStatus).toBe('applied');
    expect(r.config.formats.interstitial).toBe(true);
    expect(r.config.frequency.interstitialCooldownSeconds).toBe(1200);
  });

  it('remote cannot breach numeric safety limits (clamped)', () => {
    const r = resolveConfig({ remote: { interstitial_cooldown_seconds: 5, interstitial_max_per_day: 99 } });
    expect(r.config.frequency.interstitialCooldownSeconds).toBe(120);
    expect(r.config.frequency.maxInterstitialPerDay).toBe(12);
    expect(r.warnings.length).toBeGreaterThan(0);
  });

  it('rejects the whole remote payload when any value is invalid', () => {
    const r = resolveConfig({ remote: { interstitial_enabled: true, rewarded_max_per_day: 'lots' } });
    expect(r.remoteStatus).toBe('rejected');
    expect(r.config.formats.interstitial).toBe(false);
    expect(r.errors[0]!.path).toBe('remote.rewarded_max_per_day');
  });

  it('honours the remote kill switch even when the rest is rejected', () => {
    expect(resolveConfig({ remote: { monetization_kill_switch: 'true', rewarded_max_per_day: 'x' } }).killSwitch).toBe(true);
    expect(resolveConfig({ remote: { monetization_kill_switch: true } }).killSwitch).toBe(true);
    expect(resolveConfig({ killSwitch: true }).killSwitch).toBe(true);
  });

  it('locked app policy overrides remote', () => {
    const r = resolveConfig({ remote: { interstitial_enabled: true, interstitial_cooldown_seconds: 300 }, locked: { formats: { interstitial: false } } });
    expect(r.config.formats.interstitial).toBe(false);
    expect(r.config.frequency.interstitialCooldownSeconds).toBe(300);
  });

  it('invalid app config disables ads (fail-safe)', () => {
    const r = resolveConfig({ config: { mode: 'turbo' as never } });
    expect(r.config.enabled).toBe(false);
    expect(r.failSafeReason).toBe('invalid app configuration');
    expect(r.errors[0]!.path).toBe('config.mode');
    // Remote cannot re-enable a fail-safe-disabled config.
    expect(resolveConfig({ config: { mode: 'turbo' as never }, remote: { monetization_enabled: true } }).config.enabled).toBe(false);
  });

  it('invalid locked policy disables ads', () => {
    const r = resolveConfig({ locked: { frequency: { maxRewardedPerDay: -1 } } });
    expect(r.config.enabled).toBe(false);
    expect(r.failSafeReason).toBe('invalid locked policy');
  });

  it('applies a remote mode change', () => {
    expect(resolveConfig({ remote: { monetization_mode: 'cost_recovery' } }).remoteStatus).toBe('applied');
  });

  it('ignores an empty remote payload', () => {
    expect(resolveConfig({ remote: {} }).remoteStatus).toBe('none');
  });
});

describe('remoteValuesFromConfig (Remote Config template seed)', () => {
  it.each([...PRESET_IDS])('round-trips preset %s exactly through parseRemoteValues', async (id) => {
    const { remoteValuesFromConfig, resolveConfig, REMOTE_KEYS, REMOTE_KEY_TYPES } = await import('@brilliance/monetization-config-schema');
    const base = resolveConfig({ preset: id });
    const values = remoteValuesFromConfig(base.config);
    expect(Object.keys(values).sort()).toEqual([...REMOTE_KEYS].sort());
    expect(Object.keys(REMOTE_KEY_TYPES).sort()).toEqual([...REMOTE_KEYS].sort());
    const again = resolveConfig({ preset: id, remote: values });
    expect(again.remoteStatus).toBe('applied');
    expect(again.config).toEqual(base.config);
    expect(again.killSwitch).toBe(false);
    expect(again.costRecovery).toEqual(base.costRecovery);
  });

  it('marks new-user protection off only when both minimums are zero', async () => {
    const { remoteValuesFromConfig, resolveConfig } = await import('@brilliance/monetization-config-schema');
    const cfg = resolveConfig({ preset: 'utility-app', config: { frequency: { minimumCompletedSessions: 0, minimumUsageSeconds: 0 } } }).config;
    expect(remoteValuesFromConfig(cfg, { enabled: true, targetRatio: 150 })).toMatchObject({ new_user_protection_enabled: 'false', cost_recovery_enabled: 'true', cost_recovery_target_ratio: '150' });
  });
});

describe('migrateConfig (Phase 5)', async () => {
  const { migrateConfig, SCHEMA_VERSION, validateConfig } = await import('@brilliance/monetization-config-schema');
  const base = getPreset('utility-app') as unknown as Record<string, unknown>;

  it('leaves current files alone and never mutates the input', () => {
    const r = migrateConfig(base);
    expect(r).toMatchObject({ status: 'current', from: SCHEMA_VERSION, to: SCHEMA_VERSION, notes: [] });
    expect(r.config).toBe(base);
  });

  it('adds a missing schemaVersion', () => {
    const { schemaVersion: _drop, ...noVersion } = base;
    const r = migrateConfig(noVersion);
    expect(r.status).toBe('migrated');
    expect(r.from).toBeNull();
    expect((r.config as Record<string, unknown>)['schemaVersion']).toBe(SCHEMA_VERSION);
    expect(validateConfig(r.config).ok).toBe(true);
    expect(noVersion).not.toHaveProperty('schemaVersion');
  });

  it('records a newer target for older minor versions without changing data', () => {
    const r = migrateConfig(base, [], '1.2.0');
    expect(r).toMatchObject({ status: 'migrated', from: '1.0.0', to: '1.2.0', notes: [expect.stringMatching(/additive/)] });
    expect({ ...(r.config as object), schemaVersion: base['schemaVersion'] }).toEqual(base);
  });

  it('refuses newer, malformed or unmigratable versions', () => {
    expect(migrateConfig({ ...base, schemaVersion: '1.0.1' })).toMatchObject({ status: 'newer' });
    expect(migrateConfig({ ...base, schemaVersion: '2.0.0' })).toMatchObject({ status: 'newer' });
    expect(migrateConfig({ ...base, schemaVersion: 'one' })).toMatchObject({ status: 'unsupported' });
    expect(migrateConfig({ ...base, schemaVersion: 1 })).toMatchObject({ status: 'unsupported' });
    expect(migrateConfig({ ...base, schemaVersion: '0.9.0' })).toMatchObject({ status: 'unsupported', notes: [expect.stringMatching(/no migration from schema 0.x/)] });
    expect(migrateConfig([])).toMatchObject({ status: 'unsupported' });
    expect(migrateConfig(null)).toMatchObject({ status: 'unsupported' });
    expect(() => migrateConfig(base, [], 'x')).toThrow(RangeError);
  });

  it('chains registered major steps', () => {
    const steps = [
      { fromMajor: 0, description: 'rename ads → enabled', migrate: (d: Record<string, unknown>) => { const { ads, ...rest } = d; return { ...rest, enabled: ads }; } },
      { fromMajor: 1, description: 'add v2 field', migrate: (d: Record<string, unknown>) => ({ ...d, v2: true }) },
    ];
    const r = migrateConfig({ schemaVersion: '0.3.0', ads: false }, steps, '2.0.0');
    expect(r).toMatchObject({ status: 'migrated', config: { schemaVersion: '2.0.0', enabled: false, v2: true }, notes: ['rename ads → enabled', 'add v2 field'] });
  });
});

describe('secureRandomId', () => {
  const withCrypto = (value: unknown, fn: () => void) => {
    const saved = globalThis.crypto;
    Object.defineProperty(globalThis, 'crypto', { value, configurable: true });
    try { fn(); } finally { Object.defineProperty(globalThis, 'crypto', { value: saved, configurable: true }); }
  };

  it('uses crypto.randomUUID when present', () => {
    expect(secureRandomId()).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('falls back to crypto.getRandomValues (128 bits, hex)', () => {
    withCrypto({ getRandomValues: (a: Uint8Array) => { a.fill(0xab); return a; } }, () => {
      expect(secureRandomId()).toBe('ab'.repeat(16));
    });
  });

  it('returns null without Web Crypto or when it throws, never Math.random', () => {
    withCrypto(undefined, () => expect(secureRandomId()).toBeNull());
    withCrypto({}, () => expect(secureRandomId()).toBeNull());
    withCrypto({ randomUUID: () => { throw new Error('insecure context'); } }, () => expect(secureRandomId()).toBeNull());
  });
});

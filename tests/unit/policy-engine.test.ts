import { describe, expect, it } from 'vitest';
import { APP_CONTEXTS, HARD_BLOCKED_CONTEXTS, type AppContext } from '@brilliance/monetization-config-schema';
import { buildRequestOptions, evaluatePolicy, evaluatePrechecks, isThirdParty, isUserInitiated } from '@brilliance/monetization-policy-engine';
import { passingInput } from '../fixtures/policy.js';

describe('evaluatePolicy — allow path', () => {
  it('allows a rewarded ad when every check passes and attaches request options', () => {
    const d = evaluatePolicy(passingInput());
    expect(d).toMatchObject({ allowed: true, code: 'ALLOWED', step: null, format: 'rewarded', context: 'home' });
    expect(d.requestOptions).toEqual({ personalized: false, childDirectedTreatment: false, underAgeOfConsent: false, testMode: true });
  });

  it('allows an interstitial at a configured natural break', () => {
    expect(evaluatePolicy(passingInput({ format: 'interstitial', context: 'game_completed' })).code).toBe('ALLOWED');
  });

  it('skips step 7 when provider state is omitted', () => {
    const { provider: _p, ...rest } = passingInput();
    expect(evaluatePolicy(rest).allowed).toBe(true);
  });
});

describe('step 1 — enablement', () => {
  it.each([
    ['kill switch', { killSwitch: true }],
    ['runtime disabled', { runtimeEnabled: false }],
  ] as const)('%s → ADS_DISABLED', (_n, o) => {
    expect(evaluatePolicy(passingInput(o))).toMatchObject({ allowed: false, code: 'ADS_DISABLED', step: 'enabled' });
  });

  it('config.enabled=false → ADS_DISABLED', () => {
    const i = passingInput(); i.config.enabled = false;
    expect(evaluatePolicy(i).code).toBe('ADS_DISABLED');
  });

  it('mode disabled → ADS_DISABLED', () => {
    const i = passingInput(); i.config.mode = 'disabled';
    expect(evaluatePolicy(i).reason).toMatch(/disabled/);
  });

  it('rewarded_only blocks interstitial but keeps rewarded and house ads', () => {
    const i = passingInput({ format: 'interstitial', context: 'game_completed' }); i.config.mode = 'rewarded_only';
    expect(evaluatePolicy(i).code).toBe('ADS_DISABLED');
    expect(evaluatePolicy({ ...i, format: 'rewarded', context: 'home' }).code).toBe('ALLOWED');
    expect(evaluatePolicy({ ...i, format: 'house_ad', context: 'home' }).code).toBe('ALLOWED');
  });

  it('disabled format → ADS_DISABLED', () => {
    expect(evaluatePolicy(passingInput({ format: 'banner' })).reason).toMatch(/banner/);
  });

  it('kill switch wins over every later step', () => {
    const d = evaluatePolicy(passingInput({ killSwitch: true, context: 'gameplay', adShowing: true, online: false, age: 'child' }));
    expect(d.code).toBe('ADS_DISABLED');
  });
});

describe('step 2 — privacy & child protection', () => {
  it('child users never get third-party ads', () => {
    expect(evaluatePolicy(passingInput({ age: 'child' }))).toMatchObject({ code: 'CHILD_PROTECTION', step: 'privacy' });
  });

  it('child-directed apps never get third-party ads even if formats are on', () => {
    const i = passingInput(); i.config.privacy.audience = 'child_directed';
    expect(evaluatePolicy(i).code).toBe('CHILD_PROTECTION');
  });

  it('house ads for children require explicit opt-in', () => {
    const i = passingInput({ format: 'house_ad', age: 'child' });
    expect(evaluatePolicy(i).code).toBe('CHILD_PROTECTION');
    i.config.privacy.allowHouseAdsForChildren = true;
    expect(evaluatePolicy(i).code).toBe('ALLOWED');
  });

  it('missing consent blocks third-party but not first-party ads', () => {
    const consent = { status: 'required' as const, canRequestAds: false, personalizedAdsAllowed: false };
    expect(evaluatePolicy(passingInput({ consent })).code).toBe('CONSENT_REQUIRED');
    expect(evaluatePolicy(passingInput({ consent, format: 'house_ad' })).code).toBe('ALLOWED');
  });

  it('consent is not needed when the config says so', () => {
    const i = passingInput({ consent: { status: 'not_required', canRequestAds: false, personalizedAdsAllowed: false } });
    i.config.privacy.consentRequired = false;
    expect(evaluatePolicy(i).code).toBe('ALLOWED');
  });
});

describe('step 3 — entitlements', () => {
  const premium = { adsRemoved: true, products: ['remove_ads'], source: 'store' as const };
  it('removes forced ads', () => {
    expect(evaluatePolicy(passingInput({ entitlements: premium, format: 'interstitial', context: 'game_completed' }))).toMatchObject({ code: 'PREMIUM_USER', step: 'entitlement' });
  });
  it('keeps opt-in rewarded ads by default', () => {
    expect(evaluatePolicy(passingInput({ entitlements: premium })).code).toBe('ALLOWED');
  });
  it('can hide rewarded ads for premium users', () => {
    const i = passingInput({ entitlements: premium }); i.config.entitlements.keepRewardedForPremium = false;
    expect(evaluatePolicy(i).code).toBe('PREMIUM_USER');
  });
  it('hides house ads per config', () => {
    const i = passingInput({ entitlements: premium, format: 'house_ad' });
    expect(evaluatePolicy(i).code).toBe('ALLOWED');
    i.config.entitlements.hideHouseAdsForPremium = true;
    expect(evaluatePolicy(i).code).toBe('PREMIUM_USER');
  });
});

describe('step 4 — context safety', () => {
  it('gameplay → ACTIVE_GAMEPLAY for every format', () => {
    for (const format of ['rewarded', 'interstitial', 'house_ad'] as const) {
      expect(evaluatePolicy(passingInput({ format, context: 'gameplay' })).code).toBe('ACTIVE_GAMEPLAY');
    }
  });

  it('multiplayer and mirroring are blocked for every format', () => {
    expect(evaluatePolicy(passingInput({ context: 'multiplayer_active' })).code).toBe('MULTIPLAYER_ACTIVE');
    expect(evaluatePolicy(passingInput({ context: 'screen_mirroring' })).code).toBe('UNSAFE_CONTEXT');
  });

  it('hard-blocked contexts cannot be unlocked by placements or blockedContexts edits', () => {
    for (const ctx of HARD_BLOCKED_CONTEXTS) {
      for (const format of ['rewarded', 'interstitial'] as const) {
        const i = passingInput({ format, context: ctx });
        i.config.blockedContexts = [];
        i.config.placements = { rewarded: [...APP_CONTEXTS], interstitial: [...APP_CONTEXTS] };
        expect(evaluatePolicy(i).allowed, `${format}@${ctx}`).toBe(false);
      }
    }
  });

  it('forced formats are blocked in paused / unknown / app_start even if configured', () => {
    for (const ctx of ['game_paused', 'unknown', 'app_start'] as AppContext[]) {
      const i = passingInput({ format: 'interstitial', context: ctx });
      i.config.blockedContexts = [];
      i.config.placements.interstitial = [ctx];
      expect(evaluatePolicy(i).allowed, ctx).toBe(false);
    }
    const paused = passingInput({ format: 'interstitial', context: 'game_paused' });
    expect(evaluatePolicy(paused).code).toBe('ACTIVE_GAMEPLAY');
  });

  it('app_open may use app_start only when explicitly configured', () => {
    const i = passingInput({ format: 'app_open', context: 'app_start' });
    i.config.formats.appOpen = true;
    expect(evaluatePolicy(i).code).toBe('UNSAFE_CONTEXT'); // blocked by preset's blockedContexts
    i.config.blockedContexts = i.config.blockedContexts.filter((c) => c !== 'app_start');
    expect(evaluatePolicy(i).code).toBe('UNSAFE_CONTEXT'); // no placement
    i.config.placements.appOpen = ['app_start'];
    expect(evaluatePolicy(i).code).toBe('ALLOWED');
  });

  it('config blockedContexts block, and unknown strings normalise to "unknown"', () => {
    const i = passingInput({ context: 'learning_active' }, 'education-app');
    i.config.formats.rewarded = true;
    i.config.placements.rewarded = ['learning_active'];
    expect(evaluatePolicy(i).code).toBe('UNSAFE_CONTEXT');
    const weird = evaluatePolicy(passingInput({ format: 'interstitial', context: 'not-a-context' as AppContext }));
    expect(weird).toMatchObject({ code: 'UNSAFE_CONTEXT', context: 'unknown' });
  });

  it('non-placement context → UNSAFE_CONTEXT', () => {
    expect(evaluatePolicy(passingInput({ format: 'interstitial', context: 'home' })).reason).toMatch(/not a configured placement/);
  });

  it('missing placement list for a format blocks it everywhere', () => {
    const i = passingInput({ format: 'native', context: 'home' }); i.config.formats.native = true;
    expect(evaluatePolicy(i).code).toBe('UNSAFE_CONTEXT');
  });
});

describe('step 5 — new-user protection', () => {
  const newUser = { ok: false, code: 'NEW_USER_PROTECTION' as const, reason: 'new user: 1/3' };
  it('blocks forced third-party formats', () => {
    expect(evaluatePolicy(passingInput({ format: 'interstitial', context: 'game_completed', newUser }))).toMatchObject({ code: 'NEW_USER_PROTECTION', step: 'new_user', reason: 'new user: 1/3' });
  });
  it('does not block user-initiated rewarded or first-party house ads', () => {
    expect(evaluatePolicy(passingInput({ newUser })).code).toBe('ALLOWED');
    expect(evaluatePolicy(passingInput({ newUser, format: 'house_ad' })).code).toBe('ALLOWED');
  });
  it('falls back to a generic reason', () => {
    expect(evaluatePolicy(passingInput({ format: 'interstitial', context: 'game_completed', newUser: { ok: false } })).reason).toBe('new user protection');
  });
});

describe('step 6 — concurrency & frequency', () => {
  it('AD_ALREADY_SHOWING', () => {
    expect(evaluatePolicy(passingInput({ adShowing: true }))).toMatchObject({ code: 'AD_ALREADY_SHOWING', step: 'frequency' });
  });
  it.each(['COOLDOWN_ACTIVE', 'DAILY_LIMIT_REACHED', 'SESSION_LIMIT_REACHED'] as const)('%s with retryAfter', (code) => {
    const d = evaluatePolicy(passingInput({ frequency: { ok: false, code, reason: 'x', retryAfterMs: 5000 } }));
    expect(d).toMatchObject({ code, retryAfterMs: 5000 });
  });
  it('defaults to COOLDOWN_ACTIVE and omits non-positive retryAfter', () => {
    const d = evaluatePolicy(passingInput({ frequency: { ok: false, retryAfterMs: 0 } }));
    expect(d.code).toBe('COOLDOWN_ACTIVE');
    expect(d.reason).toBe('frequency limit');
    expect(d).not.toHaveProperty('retryAfterMs');
  });
});

describe('step 7 — provider', () => {
  it('OFFLINE for third-party, not for house ads', () => {
    expect(evaluatePolicy(passingInput({ online: false })).code).toBe('OFFLINE');
    expect(evaluatePolicy(passingInput({ online: false, format: 'house_ad' })).code).toBe('ALLOWED');
  });
  it.each([
    [{ available: false, suspended: false, supports: true, ready: true }, 'PROVIDER_NOT_READY'],
    [{ available: true, suspended: true, supports: true, ready: true }, 'PROVIDER_NOT_READY'],
    [{ available: true, suspended: false, supports: false, ready: true }, 'UNSUPPORTED_FORMAT'],
    [{ available: true, suspended: false, supports: true, ready: false }, 'PROVIDER_NOT_READY'],
    [{ available: true, suspended: false, supports: true, ready: null }, 'ALLOWED'],
  ] as const)('%j → %s', (provider, code) => {
    expect(evaluatePolicy(passingInput({ provider })).code).toBe(code);
  });
});

describe('ordering', () => {
  it('reports the first failing step in spec order', () => {
    const all = passingInput({
      format: 'interstitial', context: 'gameplay', age: 'child', adShowing: true, online: false,
      entitlements: { adsRemoved: true, products: [], source: 'store' },
      newUser: { ok: false }, frequency: { ok: false },
    });
    expect(evaluatePolicy(all).step).toBe('privacy');
    expect(evaluatePolicy({ ...all, age: 'adult' }).step).toBe('entitlement');
    expect(evaluatePolicy({ ...all, age: 'adult', entitlements: { adsRemoved: false, products: [], source: 'default' } }).step).toBe('context');
    expect(evaluatePolicy({ ...all, age: 'adult', entitlements: { adsRemoved: false, products: [], source: 'default' }, context: 'game_completed' }).step).toBe('new_user');
    expect(evaluatePolicy({ ...all, age: 'adult', entitlements: { adsRemoved: false, products: [], source: 'default' }, context: 'game_completed', newUser: { ok: true } }).step).toBe('frequency');
    expect(evaluatePolicy({ ...all, age: 'adult', entitlements: { adsRemoved: false, products: [], source: 'default' }, context: 'game_completed', newUser: { ok: true }, adShowing: false, frequency: { ok: true } }).step).toBe('provider');
  });

  it('is deterministic: same input → same output', () => {
    const i = passingInput({ format: 'interstitial', context: 'level_completed' });
    expect(evaluatePolicy(i)).toEqual(evaluatePolicy(structuredClone(i)));
  });

  it('evaluatePrechecks returns null when steps 1–6 pass', () => {
    expect(evaluatePrechecks(passingInput({ online: false }))).toBeNull();
  });
});

describe('request options', () => {
  const base = passingInput();
  it('personalized only with consent, preset opt-in, adult age and ATT not denied', () => {
    const cfg = structuredClone(base.config); cfg.privacy.personalizedAdsDefault = true;
    expect(buildRequestOptions({ ...base, config: cfg }).personalized).toBe(true);
    expect(buildRequestOptions({ ...base, config: cfg, consent: { ...base.consent, attStatus: 'denied' } }).personalized).toBe(false);
    expect(buildRequestOptions({ ...base, config: cfg, consent: { ...base.consent, attStatus: 'restricted' } }).personalized).toBe(false);
    expect(buildRequestOptions({ ...base, config: cfg, age: 'unknown' }).personalized).toBe(false);
    const std = structuredClone(cfg); std.privacy.unknownAgeMode = 'standard';
    expect(buildRequestOptions({ ...base, config: std, age: 'unknown' }).personalized).toBe(true);
    expect(buildRequestOptions({ ...base, config: cfg, age: 'under_age_of_consent' })).toMatchObject({ personalized: false, underAgeOfConsent: true });
    expect(buildRequestOptions({ ...base, config: cfg, consent: { ...base.consent, personalizedAdsAllowed: false } }).personalized).toBe(false);
  });
  it('mixed audience with unknown age gets child-directed treatment', () => {
    const cfg = structuredClone(base.config); cfg.privacy.audience = 'mixed';
    expect(buildRequestOptions({ ...base, config: cfg, age: 'unknown' }).childDirectedTreatment).toBe(true);
    expect(buildRequestOptions({ ...base, config: cfg, age: 'adult' }).childDirectedTreatment).toBe(false);
    expect(buildRequestOptions({ ...base, age: 'child' }).childDirectedTreatment).toBe(true);
  });
  it('format classification', () => {
    expect(isUserInitiated('rewarded')).toBe(true);
    expect(isUserInitiated('rewarded_interstitial')).toBe(false);
    expect(isThirdParty('house_ad')).toBe(false);
  });
});

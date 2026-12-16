import { describe, expect, it } from 'vitest';
import {
  AiUsageMeter,
  consumeAiUsage,
  dayIndexOf,
  emptyAiUsageState,
  evaluateAiUsage,
  grantAiUnits,
  monthKeyOf,
  resolveAiTier,
  rollAiUsageState,
  type AiUsageState,
} from '@brilliance/monetization-usage-engine';
import { getPreset, validateConfig, type AiUsageConfig, type StorageAdapter } from '@brilliance/monetization-config-schema';
import { createMemoryStorage } from '@brilliance/monetization-adapter-storage';
import { createManualClock } from '@brilliance/monetization-adapter-mock';

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 0, 10, 12);

const ai = (patch: Partial<AiUsageConfig> = {}): AiUsageConfig => ({
  enabled: true,
  unitLabel: 'request',
  freeTier: 'free',
  tiers: [
    { id: 'free', dailyQuota: 5, monthlyQuota: 50 },
    { id: 'plus', entitlement: 'ai_plus', dailyQuota: 100, monthlyQuota: 1000 },
    { id: 'pro', entitlement: 'ai_pro', dailyQuota: null, monthlyQuota: 5000 },
  ],
  rewardedTopUp: { enabled: true, unitsPerAd: 3, maxPerDay: 2 },
  dataSharingConsentRequired: true,
  ...patch,
});

const consented = (s: AiUsageState = emptyAiUsageState({ now: T0 })): AiUsageState => ({ ...s, dataSharingConsent: true });

describe('resolveAiTier', () => {
  it('free without entitlements; the largest unlocked tier otherwise; unknown products ignored', () => {
    const c = ai();
    expect(resolveAiTier(c, []).id).toBe('free');
    expect(resolveAiTier(c, ['ai_plus']).id).toBe('plus');
    expect(resolveAiTier(c, ['ai_pro', 'ai_plus', 'remove_ads']).id).toBe('pro');
    expect(resolveAiTier(c, ['ai_plus', 'ai_pro']).id).toBe('pro');
  });

  it('compares the monthly quota when daily quotas are equal', () => {
    const c = ai({ tiers: [
      { id: 'free', dailyQuota: 5, monthlyQuota: 50 },
      { id: 'a', entitlement: 'a', dailyQuota: 10, monthlyQuota: 100 },
      { id: 'b', entitlement: 'b', dailyQuota: 10, monthlyQuota: null },
    ] });
    expect(resolveAiTier(c, ['b', 'a']).id).toBe('b');
    expect(resolveAiTier(c, ['a', 'b']).id).toBe('b');
  });

  it('falls back to the first tier if the free tier id is missing (invalid config never reaches here)', () => {
    expect(resolveAiTier(ai({ freeTier: 'nope' }), []).id).toBe('free');
  });
});

describe('evaluateAiUsage', () => {
  const at = { now: T0 };

  it('requires the data-sharing permission first (5.1.2(i)), unless the app turned that off', () => {
    const fresh = emptyAiUsageState(at);
    expect(evaluateAiUsage({ ai: ai(), state: fresh, products: [], ...at }).code).toBe('AI_CONSENT_REQUIRED');
    expect(evaluateAiUsage({ ai: ai(), state: { ...fresh, dataSharingConsent: false }, products: [], ...at }).code).toBe('AI_CONSENT_REQUIRED');
    expect(evaluateAiUsage({ ai: ai({ dataSharingConsentRequired: false }), state: fresh, products: [], ...at }).allowed).toBe(true);
  });

  it('AI_DISABLED when metering is off', () => {
    const d = evaluateAiUsage({ ai: ai({ enabled: false }), state: consented(), products: [], ...at });
    expect([d.allowed, d.code, d.offers]).toEqual([false, 'AI_DISABLED', []]);
  });

  it('daily quota, then a rewarded top-up and an upgrade are offered on the free tier', () => {
    let s = consented();
    s = consumeAiUsage(s, resolveAiTier(ai(), []), 5, at);
    const d = evaluateAiUsage({ ai: ai(), state: s, products: [], ...at });
    expect(d).toMatchObject({ allowed: false, code: 'DAILY_QUOTA_REACHED', tier: 'free', quotaRemaining: 0, totalRemaining: 0, offers: ['rewarded_top_up', 'upgrade'] });
    expect(d.dailyResetAt).toBe(Date.UTC(2026, 0, 11));
  });

  it('a top-up is not offered when it cannot cover the request, when spent for today, or when disabled', () => {
    const s = consumeAiUsage(consented(), resolveAiTier(ai(), []), 5, at);
    expect(evaluateAiUsage({ ai: ai(), state: s, products: [], units: 4, ...at }).offers).toEqual(['upgrade']);
    expect(evaluateAiUsage({ ai: ai(), state: { ...s, topUpsToday: 2 }, products: [], ...at }).offers).toEqual(['upgrade']);
    const off = ai({ rewardedTopUp: { enabled: false, unitsPerAd: 3, maxPerDay: 2 } });
    expect(evaluateAiUsage({ ai: off, state: s, products: [], ...at }).offers).toEqual(['upgrade']);
    const zero = ai({ rewardedTopUp: { enabled: true, unitsPerAd: 3, maxPerDay: 0 } });
    expect(evaluateAiUsage({ ai: zero, state: s, products: [], ...at }).offers).toEqual(['upgrade']);
  });

  it('paying users are never offered ads for units; the top tier gets no upgrade offer', () => {
    const pro = resolveAiTier(ai(), ['ai_pro']);
    const s = consumeAiUsage(consented(), pro, 5000, at);
    const d = evaluateAiUsage({ ai: ai(), state: s, products: ['ai_pro'], ...at });
    expect([d.code, d.offers, d.quotaRemaining]).toEqual(['MONTHLY_QUOTA_REACHED', [], 0]);
    const plus = consumeAiUsage(consented(), resolveAiTier(ai(), ['ai_plus']), 100, at);
    expect(evaluateAiUsage({ ai: ai(), state: plus, products: ['ai_plus'], ...at }).offers).toEqual(['upgrade']);
  });

  it('reports the monthly quota when that is what blocks', () => {
    const s = { ...consented(), monthUsed: 50 };
    expect(evaluateAiUsage({ ai: ai(), state: s, products: [], ...at }).code).toBe('MONTHLY_QUOTA_REACHED');
  });

  it('bonus and credits extend the quota; unlimited tiers report null remaining', () => {
    const s = { ...consented(), dayUsed: 5, monthUsed: 5, bonus: 2, credits: 1 };
    const d = evaluateAiUsage({ ai: ai(), state: s, products: [], units: 3, ...at });
    expect([d.allowed, d.totalRemaining, d.bonusRemaining, d.credits]).toEqual([true, 3, 2, 1]);
    expect(evaluateAiUsage({ ai: ai(), state: s, products: [], units: 4, ...at }).allowed).toBe(false);
    const unlimited = ai({ tiers: [{ id: 'free', dailyQuota: null, monthlyQuota: null }] });
    const u = evaluateAiUsage({ ai: unlimited, state: consented(), products: [], units: 10_000, ...at });
    expect([u.allowed, u.quotaRemaining, u.totalRemaining]).toEqual([true, null, null]);
    const dailyOnly = ai({ tiers: [{ id: 'free', dailyQuota: 3, monthlyQuota: null }] });
    expect(evaluateAiUsage({ ai: dailyOnly, state: consented(), products: [], ...at }).quotaRemaining).toBe(3);
  });

  it('rounds units and treats less than one as one', () => {
    const s = { ...consented(), dayUsed: 4 };
    expect(evaluateAiUsage({ ai: ai(), state: s, products: [], units: 0, ...at }).allowed).toBe(true);
    expect(evaluateAiUsage({ ai: ai(), state: s, products: [], units: 1.9, ...at }).allowed).toBe(true);
  });

  it('the day boundary follows the configured offset', () => {
    const seoul = { now: Date.UTC(2026, 0, 10, 14, 59), dayOffsetMinutes: 540 }; // 23:59 in Seoul
    const s = { ...emptyAiUsageState(seoul), dataSharingConsent: true, dayUsed: 5, monthUsed: 5 };
    expect(evaluateAiUsage({ ai: ai(), state: s, products: [], ...seoul }).allowed).toBe(false);
    const next = { ...seoul, now: seoul.now + 2 * 60_000 }; // 00:01 in Seoul
    expect(evaluateAiUsage({ ai: ai(), state: s, products: [], ...next }).allowed).toBe(true);
    expect(evaluateAiUsage({ ai: ai(), state: s, products: [], ...seoul }).dailyResetAt).toBe(Date.UTC(2026, 0, 10, 15));
  });
});

describe('state roll-over', () => {
  it('a new day clears daily usage, top-ups and bonus; a new month clears monthly usage; credits stay', () => {
    const s: AiUsageState = { ...consented(), dayUsed: 5, monthUsed: 40, topUpsToday: 2, bonus: 3, credits: 7 };
    const tomorrow = rollAiUsageState(s, { now: T0 + DAY });
    expect(tomorrow).toMatchObject({ dayUsed: 0, monthUsed: 40, topUpsToday: 0, bonus: 0, credits: 7 });
    const nextMonth = rollAiUsageState(s, { now: Date.UTC(2026, 1, 1, 0, 1) });
    expect(nextMonth).toMatchObject({ dayUsed: 0, monthUsed: 0, credits: 7, month: '2026-02' });
  });

  it('moving the clock back never reopens a day that already passed', () => {
    const later = rollAiUsageState(consented(), { now: T0 + DAY });
    const used = consumeAiUsage(later, resolveAiTier(ai(), []), 5, { now: T0 + DAY });
    const back = rollAiUsageState(used, { now: T0 });
    expect([back.day, back.dayUsed]).toEqual([dayIndexOf({ now: T0 + DAY }), 5]);
    expect(evaluateAiUsage({ ai: ai(), state: used, products: [], now: T0 }).allowed).toBe(false);
  });

  it('month keys pad the month and use the offset', () => {
    expect(monthKeyOf({ now: Date.UTC(2026, 8, 30, 20), dayOffsetMinutes: 540 })).toBe('2026-10');
    expect(monthKeyOf({ now: Date.UTC(2026, 11, 31) })).toBe('2026-12');
  });
});

describe('consumeAiUsage', () => {
  const at = { now: T0 };
  const free = resolveAiTier(ai(), []);

  it('spends quota, then bonus, then credits', () => {
    let s: AiUsageState = { ...consented(), dayUsed: 4, monthUsed: 4, bonus: 2, credits: 5 };
    s = consumeAiUsage(s, free, 4, at);
    expect([s.dayUsed, s.bonus, s.credits]).toEqual([5, 0, 4]);
    s = consumeAiUsage(s, free, 2, at);
    expect([s.dayUsed, s.bonus, s.credits]).toEqual([5, 0, 2]);
  });

  it('usage beyond every balance is still booked against the quota', () => {
    const s = consumeAiUsage({ ...consented(), dayUsed: 5, monthUsed: 5 }, free, 3, at);
    expect([s.dayUsed, s.monthUsed]).toEqual([8, 8]);
    expect(consumeAiUsage(consented(), free, -2, at).dayUsed).toBe(0);
  });

  it('unlimited tiers count usage too', () => {
    const pro = resolveAiTier(ai(), ['ai_pro']);
    const s = consumeAiUsage({ ...consented(), credits: 3 }, pro, 9, at);
    expect([s.dayUsed, s.monthUsed, s.credits]).toEqual([9, 9, 3]);
  });
});

describe('grantAiUnits', () => {
  const at = { now: T0 };

  it('rewarded top-ups: idempotent per reference, capped per day, bonus expires at the day boundary', () => {
    let r = grantAiUnits(consented(), ai(), { kind: 'rewarded_top_up', ref: 'tx1' }, at);
    expect([r.outcome, r.state.bonus, r.state.topUpsToday]).toEqual(['granted', 3, 1]);
    r = grantAiUnits(r.state, ai(), { kind: 'rewarded_top_up', ref: 'tx1' }, at);
    expect([r.outcome, r.state.bonus]).toEqual(['duplicate', 3]);
    r = grantAiUnits(r.state, ai(), { kind: 'rewarded_top_up', ref: 'tx2' }, at);
    r = grantAiUnits(r.state, ai(), { kind: 'rewarded_top_up', ref: 'tx3' }, at);
    expect([r.outcome, r.state.bonus]).toEqual(['limit_reached', 6]);
    expect(rollAiUsageState(r.state, { now: T0 + DAY }).bonus).toBe(0);
  });

  it('refuses top-ups when metering or top-ups are off', () => {
    expect(grantAiUnits(consented(), ai({ enabled: false }), { kind: 'rewarded_top_up', ref: 'a' }, at).outcome).toBe('disabled');
    const off = ai({ rewardedTopUp: { enabled: false, unitsPerAd: 3, maxPerDay: 2 } });
    expect(grantAiUnits(consented(), off, { kind: 'rewarded_top_up', ref: 'a' }, at).outcome).toBe('disabled');
  });

  it('purchases add credits that never expire; invalid grants are refused', () => {
    const r = grantAiUnits(consented(), ai(), { kind: 'purchase', ref: 'store-1', units: 100 }, at);
    expect([r.outcome, r.state.credits]).toEqual(['granted', 100]);
    expect(rollAiUsageState(r.state, { now: T0 + 400 * DAY }).credits).toBe(100);
    expect(grantAiUnits(r.state, ai(), { kind: 'purchase', ref: 'store-1', units: 100 }, at).outcome).toBe('duplicate');
    expect(grantAiUnits(consented(), ai(), { kind: 'purchase', ref: 'x', units: 0 }, at).outcome).toBe('invalid');
    expect(grantAiUnits(consented(), ai(), { kind: 'purchase', ref: 'x', units: 1.5 }, at).outcome).toBe('invalid');
    expect(grantAiUnits(consented(), ai(), { kind: 'purchase', ref: 'x' }, at).outcome).toBe('invalid');
    expect(grantAiUnits(consented(), ai(), { kind: 'purchase', ref: '', units: 1 }, at).outcome).toBe('invalid');
  });

  it('keeps a bounded list of references', () => {
    let s = consented();
    for (let i = 0; i < 205; i++) s = grantAiUnits(s, ai(), { kind: 'purchase', ref: `p${i}`, units: 1 }, at).state;
    expect([s.refs.length, s.refs[0], s.credits]).toEqual([200, 'p5', 205]);
  });
});

describe('AiUsageMeter', () => {
  const failing = (): StorageAdapter => ({
    get: () => Promise.reject(new Error('read')),
    set: () => Promise.reject(new Error('write')),
    remove: () => Promise.resolve(),
  });

  async function meter(storage: StorageAdapter = createMemoryStorage(), clock = createManualClock(T0), config = ai()) {
    const m = new AiUsageMeter({ storage, storageKey: 'ai', config, clock, dayOffsetMinutes: 0 });
    await m.load();
    return m;
  }

  it('tracks usage across restarts, with consent, tier and grants', async () => {
    const storage = createMemoryStorage();
    const clock = createManualClock(T0);
    const a = await meter(storage, clock);
    expect(a.check().code).toBe('AI_CONSENT_REQUIRED');
    await a.setDataSharingConsent(true);
    for (let i = 0; i < 5; i++) await a.record();
    expect(a.check()).toMatchObject({ code: 'DAILY_QUOTA_REACHED', offers: ['rewarded_top_up', 'upgrade'] });
    expect(await a.grant({ kind: 'rewarded_top_up', ref: 'tx1' })).toBe('granted');
    expect(await a.grant({ kind: 'rewarded_top_up', ref: 'tx1' })).toBe('duplicate');
    const b = await meter(storage, clock);
    expect(b.check()).toMatchObject({ allowed: true, bonusRemaining: 3 });
    b.setProducts(['ai_plus']);
    expect([b.tier.id, b.check().quotaRemaining]).toEqual(['plus', 95]);
    b.setConfig(ai({ enabled: false }));
    expect(b.check().code).toBe('AI_DISABLED');
    clock.advance(DAY);
    expect(b.snapshot()).toMatchObject({ dayUsed: 0, bonus: 0, monthUsed: 5 });
  });

  it('activity before load is merged with the stored state, not lost', async () => {
    const storage = createMemoryStorage();
    const clock = createManualClock(T0);
    const a = await meter(storage, clock);
    await a.setDataSharingConsent(true);
    await a.record(2);
    await a.grant({ kind: 'purchase', ref: 'p1', units: 10 });
    const b = new AiUsageMeter({ storage, storageKey: 'ai', config: ai(), clock });
    await b.record(1);
    await b.grant({ kind: 'purchase', ref: 'p2', units: 5 });
    await b.grant({ kind: 'rewarded_top_up', ref: 'r1' });
    await b.load();
    expect(b.snapshot()).toMatchObject({ dayUsed: 3, monthUsed: 3, credits: 15, bonus: 3, topUpsToday: 1, refs: ['p1', 'p2', 'r1'], dataSharingConsent: true });
  });

  it('an early consent answer wins; early usage from an older day is dropped from daily counters', async () => {
    const storage = createMemoryStorage();
    const clock = createManualClock(T0);
    const a = await meter(storage, clock);
    await a.setDataSharingConsent(true);
    await a.record(2);
    clock.advance(DAY);
    const b = new AiUsageMeter({ storage, storageKey: 'ai', config: ai(), clock });
    clock.set(T0); // b started with a clock behind the stored state
    const c = new AiUsageMeter({ storage, storageKey: 'ai', config: ai(), clock });
    await c.record(1);
    await c.setDataSharingConsent(false);
    clock.set(T0 + DAY);
    await c.load();
    expect(c.snapshot()).toMatchObject({ dayUsed: 0, monthUsed: 3, dataSharingConsent: false });
    await b.load();
    expect(b.snapshot().dayUsed).toBe(0);
  });

  it('keeps fields a newer SDK wrote, and its version', async () => {
    const stored = { ...consented(), v: 2, future: { x: 1 } };
    const storage = createMemoryStorage({ ai: JSON.stringify(stored) });
    const m = await meter(storage);
    await m.record();
    const saved = JSON.parse(storage.dump()['ai']!) as Record<string, unknown>;
    expect([saved['v'], saved['future'], saved['dayUsed']]).toEqual([2, { x: 1 }, 1]);
  });

  it('starts fresh on corrupt or invalid state, and never throws on storage errors', async () => {
    for (const raw of ['{', JSON.stringify({ v: 1 }), JSON.stringify({ ...consented(), month: 'May' }), JSON.stringify({ ...consented(), refs: [1] }),
      JSON.stringify({ ...consented(), dataSharingConsent: 'yes' }), JSON.stringify({ ...consented(), credits: -1 }), JSON.stringify(null)]) {
      const m = await meter(createMemoryStorage({ ai: raw }));
      expect(m.snapshot().dataSharingConsent).toBeNull();
    }
    const m = await meter(failing());
    await m.setDataSharingConsent(true);
    expect((await m.record()).quotaRemaining).toBe(4);
  });

  it('accepts the server copy of the state, and rejects malformed copies', async () => {
    const m = await meter();
    expect(await m.replaceState({ ...consented(), credits: 42 })).toBe(true);
    expect(m.check().credits).toBe(42);
    expect(await m.replaceState({ ...consented(), v: 0 })).toBe(false);
  });

  it('a failed grant is not persisted', async () => {
    const storage = createMemoryStorage();
    const clock = createManualClock(T0);
    const m = await meter(storage, clock);
    const before = storage.dump()['ai'];
    clock.advance(1000); // a write now would change maxSeenAt
    expect(await m.grant({ kind: 'purchase', ref: 'x', units: -1 })).toBe('invalid');
    expect(await m.grant({ kind: 'rewarded_top_up', ref: '' })).toBe('invalid');
    expect(storage.dump()['ai']).toBe(before);
  });
});

describe('ai config validation', () => {
  const base = () => ({ ...getPreset('casual-game'), ai: ai() });

  it('accepts a valid section and keeps it; absent means no metering', () => {
    const r = validateConfig(base());
    expect(r.ok).toBe(true);
    expect(r.config!.ai!.tiers.map((t) => t.id)).toEqual(['free', 'plus', 'pro']);
    expect(validateConfig(getPreset('casual-game')).config!.ai).toBeUndefined();
  });

  it('clamps top-ups to the rewarded daily cap, and warns about an unlimited free tier', () => {
    const c = base();
    c.ai.rewardedTopUp.maxPerDay = 99;
    const r = validateConfig(c);
    expect(r.config!.ai!.rewardedTopUp.maxPerDay).toBe(c.frequency.maxRewardedPerDay);
    expect(r.warnings.map((w) => w.path)).toContain('ai.rewardedTopUp.maxPerDay');
    const u = base();
    u.ai.tiers[0] = { id: 'free', dailyQuota: null, monthlyQuota: null };
    expect(validateConfig(u).warnings.map((w) => w.path)).toContain('ai.freeTier');
  });

  it('rejects malformed sections', () => {
    const cases: [(c: ReturnType<typeof base>) => void, string][] = [
      [(c) => { (c as Record<string, unknown>)['ai'] = 1; }, 'ai'],
      [(c) => { (c.ai as unknown as Record<string, unknown>)['x'] = 1; }, 'ai.x'],
      [(c) => { (c.ai as unknown as Record<string, unknown>)['enabled'] = 'yes'; }, 'ai.enabled'],
      [(c) => { c.ai.unitLabel = ''; }, 'ai.unitLabel'],
      [(c) => { (c.ai as unknown as Record<string, unknown>)['dataSharingConsentRequired'] = 1; }, 'ai.dataSharingConsentRequired'],
      [(c) => { c.ai.tiers = []; }, 'ai.tiers'],
      [(c) => { (c.ai.tiers as unknown[])[1] = 3; }, 'ai.tiers[1]'],
      [(c) => { (c.ai.tiers[1] as unknown as Record<string, unknown>)['y'] = 1; }, 'ai.tiers[1].y'],
      [(c) => { c.ai.tiers[1]!.id = 'Plus!'; }, 'ai.tiers[1].id'],
      [(c) => { c.ai.tiers[1]!.id = 'free'; }, 'ai.tiers[1].id'],
      [(c) => { c.ai.tiers[1]!.entitlement = ''; }, 'ai.tiers[1].entitlement'],
      [(c) => { c.ai.tiers[2]!.entitlement = 'ai_plus'; }, 'ai.tiers[2].entitlement'],
      [(c) => { c.ai.tiers[1]!.dailyQuota = -1; }, 'ai.tiers[1].dailyQuota'],
      [(c) => { c.ai.tiers[1]!.monthlyQuota = 1.5; }, 'ai.tiers[1].monthlyQuota'],
      [(c) => { (c.ai as unknown as Record<string, unknown>)['freeTier'] = 3; }, 'ai.freeTier'],
      [(c) => { c.ai.freeTier = 'gold'; }, 'ai.freeTier'],
      [(c) => { c.ai.freeTier = 'plus'; }, 'ai.freeTier'],
      [(c) => { (c.ai as unknown as Record<string, unknown>)['rewardedTopUp'] = null; }, 'ai.rewardedTopUp'],
      [(c) => { (c.ai.rewardedTopUp as unknown as Record<string, unknown>)['z'] = 1; }, 'ai.rewardedTopUp.z'],
      [(c) => { (c.ai.rewardedTopUp as unknown as Record<string, unknown>)['enabled'] = 'no'; }, 'ai.rewardedTopUp.enabled'],
      [(c) => { c.ai.rewardedTopUp.unitsPerAd = 0; }, 'ai.rewardedTopUp.unitsPerAd'],
      [(c) => { c.ai.rewardedTopUp.maxPerDay = -1; }, 'ai.rewardedTopUp.maxPerDay'],
    ];
    for (const [mutate, path] of cases) {
      const c = base();
      mutate(c);
      const r = validateConfig(c);
      expect(r.ok, path).toBe(false);
      expect(r.errors.map((e) => e.path), path).toContain(path);
    }
  });
});

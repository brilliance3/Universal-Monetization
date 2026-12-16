import { describe, expect, it } from 'vitest';
import {
  AI_TOP_UP_REWARD,
  createManualClock,
  createMemoryStorage,
  createMockProvider,
  createMonetization,
  type ConsentState,
  type CreateMonetizationOptions,
} from '@brilliance/monetization';

const CONSENTED: ConsentState = { status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false };

function make(o: Partial<CreateMonetizationOptions> = {}) {
  const provider = createMockProvider();
  const clock = createManualClock();
  const storage = createMemoryStorage();
  let n = 0;
  const m = createMonetization({ appId: 'ai-app', preset: 'ai-service', provider, clock, storage, initialConsent: CONSENTED, online: true, idGenerator: () => `id${++n}`, ...o });
  return { m, provider, clock, storage };
}

async function useUp(m: ReturnType<typeof make>['m'], n: number) {
  for (let i = 0; i < n; i++) await m.ai.record();
}

describe('AI usage through the core (ai-service preset)', () => {
  it('asks for data-sharing permission first, then meters the free tier', async () => {
    const { m } = make();
    await m.initialize();
    expect([m.ai.enabled, m.ai.unitLabel]).toEqual([true, 'request']);
    expect(m.ai.check().code).toBe('AI_CONSENT_REQUIRED');
    await m.ai.setDataSharingConsent(true);
    expect(m.ai.check()).toMatchObject({ allowed: true, tier: 'free', quotaRemaining: 20 });
    const after = await m.ai.record(2);
    expect(after.quotaRemaining).toBe(18);
  });

  it('a top-up is offered when the quota runs out, and granted only after server verification', async () => {
    const { m } = make();
    await m.initialize();
    await m.ai.setDataSharingConsent(true);
    await useUp(m, 20);
    m.setContext('home');
    expect(m.ai.check()).toMatchObject({ allowed: false, code: 'DAILY_QUOTA_REACHED', offers: ['rewarded_top_up', 'upgrade'] });
    const shown = await m.ai.showRewardedTopUp();
    expect([shown.status, shown.rewardOutcome]).toEqual(['completed', 'pending_verification']);
    expect(m.ai.check().allowed).toBe(false);
    let appCallback = 0;
    expect(await m.confirmRewardVerification(shown.transactionId!, true, () => { appCallback++; })).toBe('granted');
    expect(m.ai.check()).toMatchObject({ allowed: true, bonusRemaining: 3 });
    expect(appCallback).toBe(1);
    // A second verdict for the same ad grants nothing.
    expect(await m.confirmRewardVerification(shown.transactionId!, true)).toBe('duplicate');
    expect(m.ai.check().bonusRemaining).toBe(3);
  });

  it('a rejected verification grants nothing; other rewards do not add AI units', async () => {
    const { m, clock } = make();
    await m.initialize();
    await m.ai.setDataSharingConsent(true);
    m.setContext('home');
    const a = await m.ai.showRewardedTopUp();
    expect(await m.confirmRewardVerification(a.transactionId!, false)).toBe('not_earned');
    clock.advance(61_000); // the preset's rewarded cooldown
    const b = await m.showRewarded({ reward: { type: 'hint', amount: 1, requiresServerVerification: true } });
    expect(await m.confirmRewardVerification(b.transactionId!, true)).toBe('granted');
    expect(m.ai.check().bonusRemaining).toBe(0);
    expect(AI_TOP_UP_REWARD).toBe('ai_units');
  });

  it('no top-up offer where the policy blocks a rewarded ad: unsafe context, child, no ad consent', async () => {
    const { m } = make();
    await m.initialize();
    await m.ai.setDataSharingConsent(true);
    await useUp(m, 20);
    m.setContext('ai_processing');
    expect(m.ai.check().offers).toEqual(['upgrade']);
    const r = await m.ai.showRewardedTopUp();
    expect([r.status, r.decision.code]).toEqual(['blocked', 'UNSAFE_CONTEXT']);

    const child = make({ age: 'child' });
    await child.m.initialize();
    await child.m.ai.setDataSharingConsent(true);
    await useUp(child.m, 20);
    child.m.setContext('home');
    expect(child.m.ai.check().offers).toEqual(['upgrade']);
    expect((await child.m.ai.showRewardedTopUp()).decision.code).toBe('CHILD_PROTECTION');
    expect(child.provider.calls.filter((c) => c.method === 'show')).toHaveLength(0);
  });

  it('paid tiers come from entitlements; top-ups are refused for paying users and once used up', async () => {
    const { m, clock } = make();
    await m.initialize();
    await m.ai.setDataSharingConsent(true);
    m.setContext('home');
    await m.setEntitlements({ products: ['ai_plus'] });
    expect(m.ai.check()).toMatchObject({ tier: 'plus', quotaRemaining: 300 });
    const paid = await m.ai.showRewardedTopUp();
    expect([paid.status, paid.decision.code]).toEqual(['blocked', 'DAILY_LIMIT_REACHED']);
    await m.setEntitlements({ products: [] });
    for (let i = 0; i < 3; i++) {
      const r = await m.ai.showRewardedTopUp();
      expect(await m.confirmRewardVerification(r.transactionId!, true)).toBe('granted');
      clock.advance(61_000); // the preset's rewarded cooldown
    }
    const used = await m.ai.showRewardedTopUp();
    expect([used.status, used.decision.code]).toEqual(['blocked', 'DAILY_LIMIT_REACHED']);
    expect(m.ai.snapshot()).toMatchObject({ topUpsToday: 3, bonus: 9 });
  });

  it('purchased credits are idempotent and survive a restart; server state can replace the local one', async () => {
    const { m, storage, clock } = make();
    await m.initialize();
    expect(await m.ai.grantPurchase('GPA.1', 50)).toBe('granted');
    expect(await m.ai.grantPurchase('GPA.1', 50)).toBe('duplicate');
    const again = createMonetization({ appId: 'ai-app', preset: 'ai-service', clock, storage, initialConsent: CONSENTED, online: true });
    await again.initialize();
    expect(again.ai.snapshot().credits).toBe(50);
    expect(await again.ai.replaceState({ ...again.ai.snapshot(), credits: 7 })).toBe(true);
    expect(again.ai.check().credits).toBe(7);
  });

  it('metering is off for presets without an ai section', async () => {
    const { m } = make({ preset: 'casual-game' });
    await m.initialize();
    expect([m.ai.enabled, m.ai.check().code]).toEqual([false, 'AI_DISABLED']);
    expect((await m.ai.showRewardedTopUp()).status).toBe('blocked');
  });
});

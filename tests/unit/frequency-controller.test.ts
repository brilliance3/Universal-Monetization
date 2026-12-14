import { describe, expect, it } from 'vitest';
import { getPreset, type FrequencyConfig } from '@brilliance/monetization-config-schema';
import { FrequencyController } from '@brilliance/monetization-frequency-controller';
import { createMemoryStorage } from '@brilliance/monetization-adapter-storage';
import { createManualClock } from '@brilliance/monetization-adapter-mock';

const MIN = 60_000;
const HOUR = 60 * MIN;
const freq: FrequencyConfig = getPreset('casual-game').frequency; // 600 s cooldown, 3/day, 2/session, 5 rewarded/day

async function setup(storage = createMemoryStorage(), clock = createManualClock()) {
  const fc = new FrequencyController({ storage, storageKey: 'k', clock, sessionId: 's1' });
  await fc.load();
  return { fc, storage, clock };
}

describe('FrequencyController', () => {
  it('enforces the interstitial cooldown with retryAfter', async () => {
    const { fc, clock } = await setup();
    expect(fc.check('interstitial', freq).ok).toBe(true);
    fc.recordImpression('interstitial');
    const c = fc.check('interstitial', freq);
    expect(c).toMatchObject({ ok: false, code: 'COOLDOWN_ACTIVE', retryAfterMs: 600_000 });
    clock.advance(599_999);
    expect(fc.check('interstitial', freq).code).toBe('COOLDOWN_ACTIVE');
    clock.advance(1);
    expect(fc.check('interstitial', freq).ok).toBe(true);
  });

  it('enforces the per-session cap', async () => {
    const { fc, clock } = await setup();
    fc.recordImpression('interstitial'); clock.advance(11 * MIN);
    fc.recordImpression('interstitial'); clock.advance(11 * MIN);
    expect(fc.check('interstitial', freq)).toMatchObject({ ok: false, code: 'SESSION_LIMIT_REACHED' });
  });

  it('daily limit survives restart; per-session cap resets', async () => {
    const storage = createMemoryStorage();
    const clock = createManualClock();
    const a = await setup(storage, clock);
    a.fc.recordImpression('interstitial'); clock.advance(11 * MIN);
    a.fc.recordImpression('interstitial'); clock.advance(11 * MIN);
    await a.fc.flush();
    const b = await setup(storage, clock);
    expect(b.fc.check('interstitial', freq).ok).toBe(true); // new session, 2/3 today
    b.fc.recordImpression('interstitial'); clock.advance(11 * MIN);
    await b.fc.flush();
    const c = await setup(storage, clock);
    const r = c.fc.check('interstitial', freq);
    expect(r).toMatchObject({ ok: false, code: 'DAILY_LIMIT_REACHED' });
    // First impression leaves the 24 h window 24 h after it happened (it was 33 min ago).
    expect(r.retryAfterMs).toBe(24 * HOUR - 33 * MIN);
    clock.advance(r.retryAfterMs!);
    expect(c.fc.check('interstitial', freq).ok).toBe(true);
  });

  it('cooldown survives restart', async () => {
    const storage = createMemoryStorage();
    const clock = createManualClock();
    const a = await setup(storage, clock);
    a.fc.recordImpression('interstitial');
    await a.fc.flush();
    clock.advance(MIN);
    const b = await setup(storage, clock);
    expect(b.fc.check('interstitial', freq).code).toBe('COOLDOWN_ACTIVE');
  });

  it('shares one budget across all forced full-screen formats', async () => {
    const { fc } = await setup();
    fc.recordImpression('app_open');
    expect(fc.check('interstitial', freq).code).toBe('COOLDOWN_ACTIVE');
    expect(fc.check('rewarded_interstitial', freq).code).toBe('COOLDOWN_ACTIVE');
    expect(fc.check('rewarded', freq).ok).toBe(true);
  });

  it('limits rewarded ads per day and by optional cooldown', async () => {
    const { fc, clock } = await setup();
    for (let i = 0; i < 5; i++) fc.recordImpression('rewarded');
    expect(fc.check('rewarded', freq).code).toBe('DAILY_LIMIT_REACHED');
    const { fc: f2 } = await setup(createMemoryStorage(), clock);
    f2.recordImpression('rewarded');
    expect(f2.check('rewarded', { ...freq, rewardedCooldownSeconds: 30 }).code).toBe('COOLDOWN_ACTIVE');
    expect(f2.check('rewarded', freq).ok).toBe(true);
  });

  it('does not budget banner, native or house ads', async () => {
    const { fc } = await setup();
    for (let i = 0; i < 50; i++) fc.recordImpression('house_ad');
    expect(fc.check('house_ad', freq).ok).toBe(true);
    expect(fc.check('banner', freq).ok).toBe(true);
  });

  it('device clock rollback cannot skip a cooldown', async () => {
    const { fc, clock } = await setup();
    fc.recordImpression('interstitial');
    clock.advance(-3 * HOUR);
    const r = fc.check('interstitial', freq);
    expect(r.code).toBe('COOLDOWN_ACTIVE');
    expect(fc.snapshot().clockRollbackDetected).toBe(true);
  });

  it('new-user protection needs both sessions and usage time', async () => {
    const { fc } = await setup();
    expect(fc.checkNewUser(freq)).toMatchObject({ ok: false, code: 'NEW_USER_PROTECTION' });
    fc.recordSessionCompleted(); fc.recordSessionCompleted(); fc.recordSessionCompleted();
    expect(fc.checkNewUser(freq).ok).toBe(false);
    fc.addUsageMs(600_000);
    expect(fc.checkNewUser(freq).ok).toBe(true);
    fc.addUsageMs(-5); fc.addUsageMs(Number.NaN);
    expect(fc.snapshot().usageSeconds).toBe(600);
  });

  it('starts fresh on corrupt or wrong-version state', async () => {
    for (const raw of ['{not json', JSON.stringify({ v: 99 }), JSON.stringify({ v: 1, firstSeenAt: 1, completedSessions: 1, usageMs: 0, maxSeenAt: 1, impressions: [{ f: 1 }] })]) {
      const { fc } = await setup(createMemoryStorage({ k: raw }));
      expect(fc.snapshot().completedSessions).toBe(0);
    }
  });

  it('never throws when storage fails', async () => {
    const broken = { get: async () => { throw new Error('x'); }, set: async () => { throw new Error('y'); }, remove: async () => undefined };
    const { fc } = await setup(broken as never);
    fc.recordImpression('interstitial');
    await expect(fc.flush()).resolves.toBeUndefined();
  });

  it('snapshot reports counts, last shown and prunes history older than 48 h', async () => {
    const { fc, clock } = await setup();
    fc.recordImpression('rewarded');
    clock.advance(49 * HOUR);
    fc.recordImpression('interstitial');
    const s = fc.snapshot();
    expect(s.last24h).toEqual({ interstitial: 1 });
    expect(s.sessionImpressions).toEqual({ rewarded: 1, interstitial: 1 });
    expect(Object.keys(s.lastShownAt)).toEqual(['interstitial']);
    expect(s.sessionId).toBe('s1');
  });

  it('activity before load() is merged into stored state and never clobbers it (regression)', async () => {
    const storage = createMemoryStorage();
    const clock = createManualClock();
    const a = await setup(storage, clock);
    for (let i = 0; i < 3; i++) a.fc.recordImpression('rewarded');
    a.fc.recordSessionCompleted();
    a.fc.addUsageMs(5000);
    await a.fc.flush();

    // A fresh instance used *before* load — e.g. setContext() called before initialize().
    const b = new FrequencyController({ storage, storageKey: 'k', clock, sessionId: 's2' });
    b.addUsageMs(1000);
    b.recordSessionCompleted();
    b.recordImpression('rewarded');
    await b.flush();
    expect(JSON.parse(storage.dump()['k']!).impressions).toHaveLength(3); // nothing written before load
    await b.load();
    const snap = b.snapshot();
    expect(snap.last24h.rewarded).toBe(4);
    expect(snap.completedSessions).toBe(2);
    expect(snap.usageSeconds).toBe(6);
    await b.flush();
    expect(JSON.parse(storage.dump()['k']!).impressions).toHaveLength(4);
    await b.load(); // a second load is harmless
    expect(b.snapshot().last24h.rewarded).toBe(4);
  });

  it('generates a session id when none is given', () => {
    const fc = new FrequencyController({ storage: createMemoryStorage(), storageKey: 'k' });
    expect(fc.sessionId).toMatch(/^s-/);
  });
});

describe('FrequencyController — stored state from another SDK version (Phase 5)', () => {
  const t0 = Date.UTC(2026, 0, 1);
  const newer = { v: 2, firstSeenAt: t0 - 10 * 24 * HOUR, completedSessions: 9, usageMs: 3 * HOUR, maxSeenAt: t0, impressions: [{ f: 'interstitial', t: t0 - MIN }], addedLater: { x: 1 } };

  it('keeps limits from a newer state version and writes its extra fields back', async () => {
    const storage = createMemoryStorage();
    await storage.set('k', JSON.stringify(newer));
    const { fc } = await setup(storage);
    expect(fc.check('interstitial', freq)).toMatchObject({ ok: false, code: 'COOLDOWN_ACTIVE' });
    fc.recordImpression('rewarded');
    await fc.flush();
    const written = JSON.parse((await storage.get('k'))!);
    expect(written).toMatchObject({ v: 2, addedLater: { x: 1 }, completedSessions: 9 });
    expect(written.impressions).toHaveLength(2);
  });

  it('starts fresh for versions it cannot read', async () => {
    for (const v of [0, 1.5, '1', null]) {
      const storage = createMemoryStorage();
      await storage.set('k', JSON.stringify({ ...newer, v }));
      const { fc } = await setup(storage);
      expect(fc.snapshot().completedSessions).toBe(0);
      expect(fc.check('interstitial', freq).code).not.toBe('COOLDOWN_ACTIVE');
    }
  });
});

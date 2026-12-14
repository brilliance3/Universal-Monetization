import { describe, expect, it } from 'vitest';
import { HouseAdRotation, eligibleHouseAds, selectHouseAd, validateCatalog, type SelectionContext } from '@brilliance/monetization-house-ads';
import { createMemoryStorage } from '@brilliance/monetization-adapter-storage';
import { createManualClock } from '@brilliance/monetization-adapter-mock';
import { catalog } from '../fixtures/house-ads.js';

const now = Date.parse('2026-12-14T00:00:00Z');
const base: SelectionContext = { context: 'home', now, restrictedAudience: false };
const ids = (s: Partial<SelectionContext>) => eligibleHouseAds(catalog, { ...base, ...s }).map((i) => i.id);

describe('validateCatalog', () => {
  it('accepts the fixture', () => {
    expect(validateCatalog(catalog)).toMatchObject({ ok: true, errors: [] });
  });

  it.each([
    ['not an object', [], ''],
    ['bad version', { schemaVersion: '2.0.0', items: [] }, 'schemaVersion'],
    ['unknown top-level key', { schemaVersion: '1.0.0', items: [], extra: 1 }, 'extra'],
    ['items not array', { schemaVersion: '1.0.0', items: {} }, 'items'],
    ['item not object', { schemaVersion: '1.0.0', items: [1] }, 'items[0]'],
    ['bad id', { schemaVersion: '1.0.0', items: [{ id: 'Bad Id', title: 't', url: '/x' }] }, 'items[0].id'],
    ['duplicate id', { schemaVersion: '1.0.0', items: [{ id: 'a', title: 't', url: '/x' }, { id: 'a', title: 't', url: '/x' }] }, 'items[1].id'],
    ['unknown item key', { schemaVersion: '1.0.0', items: [{ id: 'a', title: 't', url: '/x', tracker: 'x' }] }, 'items[0].tracker'],
    ['missing title', { schemaVersion: '1.0.0', items: [{ id: 'a', url: '/x' }] }, 'items[0].title'],
    ['blank body', { schemaVersion: '1.0.0', items: [{ id: 'a', title: 't', body: ' ', url: '/x' }] }, 'items[0].body'],
    ['long cta', { schemaVersion: '1.0.0', items: [{ id: 'a', title: 't', cta: 'x'.repeat(25), url: '/x' }] }, 'items[0].cta'],
    ['http url', { schemaVersion: '1.0.0', items: [{ id: 'a', title: 't', url: 'http://example.com' }] }, 'items[0].url'],
    ['javascript url', { schemaVersion: '1.0.0', items: [{ id: 'a', title: 't', url: 'javascript:alert(1)' }] }, 'items[0].url'],
    ['protocol-relative url', { schemaVersion: '1.0.0', items: [{ id: 'a', title: 't', url: '//evil.example' }] }, 'items[0].url'],
    ['bad image', { schemaVersion: '1.0.0', items: [{ id: 'a', title: 't', url: '/x', imageUrl: 'data:image/png;base64,AA' }] }, 'items[0].imageUrl'],
    ['weight 0', { schemaVersion: '1.0.0', items: [{ id: 'a', title: 't', url: '/x', weight: 0 }] }, 'items[0].weight'],
    ['maxPerDay 21', { schemaVersion: '1.0.0', items: [{ id: 'a', title: 't', url: '/x', maxPerDay: 21 }] }, 'items[0].maxPerDay'],
    ['childSafe string', { schemaVersion: '1.0.0', items: [{ id: 'a', title: 't', url: '/x', childSafe: 'yes' }] }, 'items[0].childSafe'],
    ['unknown context', { schemaVersion: '1.0.0', items: [{ id: 'a', title: 't', url: '/x', contexts: ['lobby'] }] }, 'items[0].contexts'],
    ['empty locales', { schemaVersion: '1.0.0', items: [{ id: 'a', title: 't', url: '/x', locales: [] }] }, 'items[0].locales'],
    ['bad platform', { schemaVersion: '1.0.0', items: [{ id: 'a', title: 't', url: '/x', platforms: ['iOS'] }] }, 'items[0].platforms'],
    ['bad owned id', { schemaVersion: '1.0.0', items: [{ id: 'a', title: 't', url: '/x', hideIfOwned: [''] }] }, 'items[0].hideIfOwned'],
    ['date only', { schemaVersion: '1.0.0', items: [{ id: 'a', title: 't', url: '/x', startsAt: '2026-12-01' }] }, 'items[0].startsAt'],
    ['end before start', { schemaVersion: '1.0.0', items: [{ id: 'a', title: 't', url: '/x', startsAt: '2026-12-02T00:00:00Z', endsAt: '2026-12-01T00:00:00Z' }] }, 'items[0].endsAt'],
  ])('rejects %s', (_name, input, path) => {
    const r = validateCatalog(input);
    expect(r.ok).toBe(false);
    expect(r.errors.map((e) => e.path)).toContain(path);
  });
});

describe('eligibleHouseAds / selectHouseAd', () => {
  it('filters by context, locale, platform, ownership, dates, audience and caps', () => {
    expect(ids({})).toEqual(['puzzlory', 'premium', 'season']);
    expect(ids({ context: 'game_completed' })).toEqual(['puzzlory', 'season']);
    expect(ids({ locale: 'ko-KR' })).toContain('ko-only');
    expect(ids({ locale: 'KO' })).toContain('ko-only');
    expect(ids({ locale: 'kok' })).not.toContain('ko-only');
    expect(ids({ platform: 'android' })).toContain('android');
    expect(ids({ ownedProducts: ['remove_ads'] })).not.toContain('premium');
    expect(ids({ now: Date.parse('2027-01-01T00:00:00Z') })).not.toContain('season');
    expect(ids({ now: Date.parse('2026-11-30T00:00:00Z') })).not.toContain('season');
    expect(ids({ restrictedAudience: true })).toEqual(['puzzlory']);
    expect(ids({ platform: 'android', shownLast24h: { android: 1, puzzlory: 2 } })).toContain('puzzlory');
    expect(ids({ platform: 'android', shownLast24h: { android: 1, puzzlory: 3 } })).toEqual(['premium', 'season']);
    expect(ids({ exclude: ['premium'] })).toEqual(['puzzlory', 'season']);
  });

  it('picks by weight and avoids repeating the last shown item', () => {
    expect(selectHouseAd(catalog, base, () => 0)!.id).toBe('puzzlory');
    expect(selectHouseAd(catalog, base, () => 0.7)!.id).toBe('premium'); // weights 3,1,1 → [0,0.6) puzzlory
    expect(selectHouseAd(catalog, base, () => 0.99)!.id).toBe('season');
    expect(selectHouseAd(catalog, base, () => 2)!.id).toBe('season'); // clamped
    expect(selectHouseAd(catalog, { ...base, lastShownAt: { puzzlory: now - 1000, premium: now - 5000 } }, () => 0)!.id).toBe('premium');
    expect(selectHouseAd(catalog, { ...base, lastShownAt: {} }, () => 0)!.id).toBe('puzzlory');
    const single = { ...base, context: 'game_completed' as const, exclude: ['season'] };
    expect(selectHouseAd(catalog, { ...single, lastShownAt: { puzzlory: now } }, () => 0)!.id).toBe('puzzlory');
    expect(selectHouseAd(catalog, { ...base, restrictedAudience: true, exclude: ['puzzlory'] })).toBeNull();
  });
});

describe('HouseAdRotation', () => {
  it('counts impressions and clicks in a rolling 24 h window and persists them', async () => {
    const storage = createMemoryStorage();
    const clock = createManualClock(now);
    const r = new HouseAdRotation({ storage, storageKey: 'h', clock });
    r.recordImpression('early'); // before load: kept in memory, not written yet
    await r.load();
    r.recordImpression('puzzlory');
    r.recordClick('puzzlory');
    await r.flush();
    expect(r.stats()).toEqual({ shownLast24h: { early: 1, puzzlory: 1 }, clickedLast24h: { puzzlory: 1 }, lastShownAt: { early: now, puzzlory: now } });

    const again = new HouseAdRotation({ storage, storageKey: 'h', clock });
    await again.load();
    expect(again.stats().shownLast24h).toEqual({ early: 1, puzzlory: 1 });
    clock.advance(24 * 60 * 60 * 1000);
    expect(again.stats().shownLast24h).toEqual({});
    expect(again.stats().lastShownAt['puzzlory']).toBe(now);
  });

  it('ignores clock rollback, corrupt storage and failing writes', async () => {
    const clock = createManualClock(now);
    const storage = createMemoryStorage();
    await storage.set('h', '{not json');
    const r = new HouseAdRotation({ storage, storageKey: 'h', clock });
    await r.load();
    r.recordImpression('a');
    clock.advance(-60 * 60 * 1000);
    expect(r.now()).toBe(now);
    expect(r.stats().shownLast24h).toEqual({ a: 1 });

    const failing = { get: async () => JSON.stringify({ v: 1, maxSeenAt: now, events: [{ id: 'x', t: now, k: 'i' }, { bad: true }] }), set: async () => { throw new Error('quota'); }, remove: async () => {} };
    const f = new HouseAdRotation({ storage: failing, storageKey: 'h', clock });
    await f.load();
    f.recordImpression('y');
    await expect(f.flush()).resolves.toBeUndefined();
    expect(f.stats().shownLast24h).toEqual({ x: 1, y: 1 });
    const defaultClock = new HouseAdRotation({ storage: createMemoryStorage(), storageKey: 'h' });
    expect(defaultClock.now()).toBeGreaterThan(0);
  });
});

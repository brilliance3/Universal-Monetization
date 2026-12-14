import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_EVENT_NAMES,
  createAnalyticsForwarder,
  createRemoteConfigSource,
  fromCapacitorFirebase,
  fromCapacitorFirebaseAnalytics,
  fromFirebaseWeb,
  fromFirebaseWebAnalytics,
  type RemoteValueEntry,
} from '@brilliance/monetization-adapter-firebase';

const reader = (values: Record<string, RemoteValueEntry>, fail = false) => ({
  fetchAndActivate: vi.fn(async () => { if (fail) throw new Error('network'); return true; }),
  getAll: vi.fn(async () => values),
});

describe('Firebase Remote Config source', () => {
  it('returns only this SDK\'s keys, and only values that came from the server', async () => {
    const r = reader({
      monetization_kill_switch: { value: 'true', source: 'remote' },
      interstitial_max_per_day: { value: '2', source: 'remote' },
      rewarded_enabled: { value: 'false', source: 'default' },
      banner_enabled: { value: 'true', source: 'static' },
      monetization_mode: { value: 'minimal', source: undefined },
      unrelated_key: { value: 'x', source: 'remote' },
    });
    const src = createRemoteConfigSource(r);
    expect(src.id).toBe('firebase-remote-config');
    expect(await src.fetch()).toEqual({ monetization_kill_switch: 'true', interstitial_max_per_day: '2', monetization_mode: 'minimal' });
    expect(r.fetchAndActivate).toHaveBeenCalledTimes(1);
  });

  it('can include in-app defaults when asked', async () => {
    const src = createRemoteConfigSource(reader({ rewarded_enabled: { value: 'false', source: 'default' } }), { includeDefaults: true });
    expect(await src.fetch()).toEqual({ rewarded_enabled: 'false' });
  });

  it('rejects when the fetch fails, so the core keeps its cached values', async () => {
    await expect(createRemoteConfigSource(reader({}, true)).fetch()).rejects.toThrow('network');
  });

  it('adapts the Firebase JS SDK', async () => {
    const rc = { tag: 'rc' };
    const fetchAndActivate = vi.fn(async () => true);
    const getAll = vi.fn(() => ({ monetization_enabled: { asString: () => 'false', getSource: () => 'remote' as const } }));
    const r = fromFirebaseWeb(rc, { fetchAndActivate, getAll });
    expect(await createRemoteConfigSource(r).fetch()).toEqual({ monetization_enabled: 'false' });
    expect(fetchAndActivate).toHaveBeenCalledWith(rc);
    expect(getAll).toHaveBeenCalledWith(rc);
  });

  it('adapts @capacitor-firebase/remote-config, mapping its numeric sources', async () => {
    const plugin = {
      fetchAndActivate: vi.fn(async () => undefined),
      getAll: vi.fn(async () => ({ values: { rewarded_max_per_day: { value: '3', source: 2 }, rewarded_enabled: { value: 'false', source: 1 }, house_ads_enabled: { value: 'true' } } })),
    };
    expect(await createRemoteConfigSource(fromCapacitorFirebase(plugin)).fetch()).toEqual({ rewarded_max_per_day: '3', house_ads_enabled: 'true' });
    const empty = { fetchAndActivate: async () => undefined, getAll: async () => ({ values: undefined as never }) };
    expect(await createRemoteConfigSource(fromCapacitorFirebase(empty)).fetch()).toEqual({});
  });
});

describe('Firebase Analytics forwarder', () => {
  const base = { schemaVersion: '1.0.0', at: '2026-12-14T00:00:00Z', appId: 'com.example.game', sessionId: 'abc123' };

  it('sends only allow-listed, identifier-like fields — never app id or session id', () => {
    const logEvent = vi.fn();
    const fwd = createAnalyticsForwarder({ logger: { logEvent }, allowed: () => true });
    fwd({ ...base, type: 'impression', format: 'rewarded', context: 'home', status: 'completed', providerId: 'admob', placementId: 'rewarded:home' });
    expect(logEvent).toHaveBeenCalledWith('um_ad_impression', { ad_format: 'rewarded', app_context: 'home', result_status: 'completed', provider_id: 'admob', placement: 'rewarded:home' });
    const sent = JSON.stringify(logEvent.mock.calls);
    expect(sent).not.toContain('com.example.game');
    expect(sent).not.toContain('abc123');
  });

  it('drops values that are not plain codes, and details outside the allow-list', () => {
    const logEvent = vi.fn();
    const fwd = createAnalyticsForwarder({ logger: { logEvent }, allowed: () => true, eventNames: { decision: 'um_decision' } });
    fwd({ ...base, type: 'ad_end', placementId: 'user name@example.com', detail: 'free text', status: 'dismissed' });
    fwd({ ...base, type: 'reward', detail: 'coins', placementId: 'x'.repeat(101) });
    fwd({ ...base, type: 'decision', code: 'COOLDOWN_ACTIVE', format: 'interstitial' });
    expect(logEvent.mock.calls).toEqual([
      ['um_ad_end', { result_status: 'dismissed' }],
      ['um_reward', { detail: 'coins' }],
      ['um_decision', { decision_code: 'COOLDOWN_ACTIVE', ad_format: 'interstitial' }],
    ]);
  });

  it('forwards nothing without analytics consent, nor unmapped or disabled event types', () => {
    const logEvent = vi.fn();
    let ok = false;
    const fwd = createAnalyticsForwarder({ logger: { logEvent }, allowed: () => ok, eventNames: { impression: null } });
    fwd({ ...base, type: 'reward', detail: 'coins' });
    ok = true;
    fwd({ ...base, type: 'impression' });
    fwd({ ...base, type: 'context_changed', context: 'gameplay' });
    expect(logEvent).not.toHaveBeenCalled();
    expect(Object.keys(DEFAULT_EVENT_NAMES)).not.toContain('decision');
  });

  it('never throws or awaits: logger errors and rejections are swallowed', async () => {
    const throwing = createAnalyticsForwarder({ logger: { logEvent: () => { throw new Error('boom'); } }, allowed: () => true });
    expect(() => throwing({ ...base, type: 'reward' })).not.toThrow();
    const rejecting = createAnalyticsForwarder({ logger: { logEvent: () => Promise.reject(new Error('offline')) }, allowed: () => true });
    expect(() => rejecting({ ...base, type: 'reward' })).not.toThrow();
    const gateThrows = createAnalyticsForwarder({ logger: { logEvent: vi.fn() }, allowed: () => { throw new Error('x'); } });
    expect(() => gateThrows({ ...base, type: 'reward' })).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
  });

  it('rejects invalid GA4 event names up front', () => {
    expect(() => createAnalyticsForwarder({ logger: { logEvent: vi.fn() }, allowed: () => true, eventNames: { reward: 'bad name' } })).toThrow(TypeError);
  });

  it('adapts the Firebase JS SDK and @capacitor-firebase/analytics', async () => {
    const web = vi.fn();
    const analytics = { tag: 'ga' };
    fromFirebaseWebAnalytics(analytics, web).logEvent('um_reward', { detail: 'coins' });
    expect(web).toHaveBeenCalledWith(analytics, 'um_reward', { detail: 'coins' });
    const plugin = { logEvent: vi.fn(async () => undefined) };
    await fromCapacitorFirebaseAnalytics(plugin).logEvent('um_reward', { detail: 'coins' });
    expect(plugin.logEvent).toHaveBeenCalledWith({ name: 'um_reward', params: { detail: 'coins' } });
  });
});

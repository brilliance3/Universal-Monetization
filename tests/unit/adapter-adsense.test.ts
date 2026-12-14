import { describe, expect, it, vi } from 'vitest';
import { ADSENSE_SCRIPT_URL, createAdSenseH5Provider, type AdSenseWindow } from '@brilliance/monetization-adapter-adsense';
import type { AdRequest, ProviderConfig } from '@brilliance/monetization-config-schema';
import { FakeAdSenseRuntime } from '../fixtures/fake-adsense.js';

const cfg = (o: Partial<ProviderConfig> = {}): ProviderConfig => ({ appId: 'web', testMode: true, adUnits: {}, requestOptions: { personalized: false, childDirectedTreatment: false, underAgeOfConsent: false, testMode: true }, ...o });
let n = 0;
const req = (format: AdRequest['format'], o: Partial<AdRequest> = {}): AdRequest => ({ placementId: 'level end!', format, requestId: `r${++n}`, ...o });

function setup(o: { ready?: boolean; readyTimeoutMs?: number; maxShowMs?: number; loadFails?: boolean } = {}) {
  const rt = new FakeAdSenseRuntime();
  rt.ready = o.ready ?? true;
  const win: AdSenseWindow = {};
  const loads: { src: string; attributes: Record<string, string> }[] = [];
  const provider = createAdSenseH5Provider({
    client: 'ca-pub-0000000000000000', window: win, frequencyHint: '120s',
    ...(o.readyTimeoutMs ? { readyTimeoutMs: o.readyTimeoutMs } : {}), ...(o.maxShowMs ? { maxShowMs: o.maxShowMs } : {}),
    loadScript: async (src, attributes) => { loads.push({ src, attributes }); if (o.loadFails) throw new Error('blocked'); win.adsbygoogle = rt; },
  });
  return { rt, win, loads, provider };
}

describe('AdSense H5 provider', () => {
  it('validates the publisher id', () => {
    expect(() => createAdSenseH5Provider({ client: 'pub-123' })).toThrow(TypeError);
  });

  it('loads the script once, in test mode, with non-personalised ads by default', async () => {
    const { provider, loads, rt } = setup();
    expect(await provider.isReady('rewarded')).toBe(false);
    await Promise.all([provider.initialize(cfg()), provider.initialize(cfg())]);
    expect(loads).toEqual([{ src: `${ADSENSE_SCRIPT_URL}?client=ca-pub-0000000000000000`, attributes: { 'data-ad-client': 'ca-pub-0000000000000000', 'data-adbreak-test': 'on', 'data-ad-frequency-hint': '120s' } }]);
    expect(rt.configs).toEqual([expect.objectContaining({ preloadAdBreaks: 'on', sound: 'on' })]);
    expect(rt.requestNonPersonalizedAds).toBe(1);
    expect(await provider.isReady('rewarded')).toBe(true);
    expect(await provider.isReady('banner')).toBe(false);
    expect(provider.supports('interstitial')).toBe(true);
    expect(provider.supports('app_open')).toBe(false);
    await provider.preload(req('rewarded'));
  });

  it('omits the test attribute in production and honours personalisation', async () => {
    const { provider, loads, rt } = setup();
    await provider.initialize(cfg({ testMode: false, requestOptions: { personalized: true, childDirectedTreatment: false, underAgeOfConsent: false, testMode: false } }));
    expect(loads[0]!.attributes['data-adbreak-test']).toBeUndefined();
    expect(rt.requestNonPersonalizedAds).toBe(0);
    await provider.show(req('interstitial', { options: { personalized: false, childDirectedTreatment: false, underAgeOfConsent: true, testMode: false } }));
    expect(rt.npaAtBreak).toEqual([1]);
  });

  it('retries initialisation after a blocked script and survives a missing onReady', async () => {
    const failing = setup({ loadFails: true });
    await expect(failing.provider.initialize(cfg())).rejects.toThrow('blocked');
    await expect(failing.provider.initialize(cfg())).rejects.toThrow('blocked');
    expect(failing.loads).toHaveLength(2);
    const slow = setup({ ready: false, readyTimeoutMs: 10 });
    await slow.provider.initialize(cfg());
    expect(await slow.provider.isReady('rewarded')).toBe(false);
  });

  it('maps rewarded outcomes', async () => {
    const { provider, rt } = setup();
    await provider.initialize(cfg());
    expect(await provider.show(req('rewarded'))).toMatchObject({ status: 'completed', impressionRecorded: true, rewardEarned: true });
    expect(rt.breaks[0]).toMatchObject({ type: 'reward', name: 'level_end_' });
    rt.next.reward = 'dismissed';
    expect(await provider.show(req('rewarded'))).toMatchObject({ status: 'dismissed', impressionRecorded: true, rewardEarned: false });
    rt.next.reward = 'frequencyCapped';
    expect(await provider.show(req('rewarded'))).toMatchObject({ status: 'no_fill', impressionRecorded: false });
    rt.next.reward = 'error';
    expect(await provider.show(req('rewarded'))).toMatchObject({ status: 'failed', impressionRecorded: false });
    rt.next.reward = 'invalid';
    expect((await provider.show(req('rewarded'))).status).toBe('failed');
  });

  it('maps interstitial outcomes and uses the configured break type', async () => {
    const { provider, rt } = setup();
    await provider.initialize(cfg());
    expect(await provider.show(req('interstitial'))).toMatchObject({ status: 'completed', impressionRecorded: true });
    expect(rt.breaks[0]!.type).toBe('next');
    rt.next.interstitial = 'dismissed';
    expect(await provider.show(req('interstitial'))).toMatchObject({ status: 'dismissed', impressionRecorded: true });
    rt.next.interstitial = 'noAdPreloaded';
    expect(await provider.show(req('interstitial'))).toMatchObject({ status: 'no_fill', impressionRecorded: false, reason: 'breakStatus noAdPreloaded' });
  });

  it('ignores duplicate callbacks', async () => {
    const { provider, rt } = setup();
    await provider.initialize(cfg());
    rt.duplicate = true;
    expect(await provider.show(req('rewarded'))).toMatchObject({ status: 'completed', rewardEarned: true });
    rt.next.reward = 'dismissed';
    expect(await provider.show(req('rewarded'))).toMatchObject({ status: 'dismissed', rewardEarned: false });
  });

  it('refuses what it cannot do safely and never rejects', async () => {
    const { provider, rt } = setup({ maxShowMs: 20 });
    expect(await provider.show(req('rewarded'))).toMatchObject({ status: 'failed', reason: 'not initialized' });
    await provider.initialize(cfg());
    expect((await provider.show(req('banner'))).status).toBe('unsupported');
    expect(await provider.show(req('rewarded', { options: { personalized: false, childDirectedTreatment: true, underAgeOfConsent: false, testMode: true } }))).toMatchObject({ status: 'unsupported', impressionRecorded: false });
    expect(rt.breaks).toHaveLength(0);
    rt.next.reward = 'hang';
    expect(await provider.show(req('rewarded'))).toMatchObject({ status: 'failed', reason: 'ad break did not finish in time' });
    rt.throwOnPush = true;
    expect(await provider.show(req('rewarded'))).toMatchObject({ status: 'failed', reason: 'queue closed' });
    await provider.destroy();
    expect(await provider.isReady('rewarded')).toBe(false);
  });

  it('uses a DOM script tag by default', async () => {
    const appended: HTMLScriptElement[] = [];
    const fakeDoc = {
      createElement: () => { const attrs: Record<string, string> = {}; return { attrs, setAttribute: (k: string, v: string) => { attrs[k] = v; } } as unknown as HTMLScriptElement; },
      head: { appendChild: (s: HTMLScriptElement) => { appended.push(s); queueMicrotask(() => s.onload?.(new Event('load'))); } },
    };
    vi.stubGlobal('document', fakeDoc);
    try {
      const win: AdSenseWindow = {};
      const p = createAdSenseH5Provider({ client: 'ca-pub-0000000000000000', window: win, readyTimeoutMs: 5 });
      await p.initialize(cfg());
      expect(appended[0]).toMatchObject({ async: true, src: `${ADSENSE_SCRIPT_URL}?client=ca-pub-0000000000000000`, crossOrigin: 'anonymous', attrs: { 'data-adbreak-test': 'on' } });
      expect(Array.isArray(win.adsbygoogle)).toBe(true); // queued until the real script replaces it

      fakeDoc.head.appendChild = (s: HTMLScriptElement) => { queueMicrotask(() => s.onerror?.(new Event('error'))); };
      await expect(createAdSenseH5Provider({ client: 'ca-pub-0000000000000000', window: {} }).initialize(cfg())).rejects.toThrow(/failed to load/);
    } finally {
      vi.unstubAllGlobals();
    }
    vi.stubGlobal('document', undefined);
    try {
      await expect(createAdSenseH5Provider({ client: 'ca-pub-0000000000000000', window: {} }).initialize(cfg())).rejects.toThrow('no document');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

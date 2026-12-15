import { describe, expect, it, vi } from 'vitest';
import { GPT_SCRIPT_URL, createGptProvider, type GptProviderOptions } from '@brilliance/monetization-adapter-gpt';
import type { AdRequest, AdRequestOptions, ProviderConfig } from '@brilliance/monetization-config-schema';
import { fakeGptPage } from '../fixtures/fake-gpt.js';

const opts = (o: Partial<AdRequestOptions> = {}): AdRequestOptions => ({ personalized: false, childDirectedTreatment: false, underAgeOfConsent: false, testMode: true, ...o });
const cfg = (o: Partial<ProviderConfig> = {}): ProviderConfig => ({ appId: 'web', testMode: true, adUnits: {}, requestOptions: opts(), ...o });
let n = 0;
const req = (format: AdRequest['format'], o: Partial<AdRequestOptions> = {}, placementId = 'home'): AdRequest => ({ placementId, format, requestId: `r${++n}`, options: opts(o) });

const TEST_UNITS = { rewarded: '/6355419/test/rewarded', interstitial: '/6355419/test/gmi', banner: '/6355419/test/banner' };
const BANNER = { divId: 'ad-banner', sizes: [[320, 50]] as [number, number][] };

async function setup(o: Partial<GptProviderOptions> = {}, config = cfg(), page = fakeGptPage()) {
  const loads: string[] = [];
  const provider = createGptProvider({
    testAdUnits: TEST_UNITS, gameManualInterstitial: true, banner: BANNER, window: page.win,
    loadScript: async (src) => { loads.push(src); await page.loadScript(src); }, maxShowMs: 200, bannerLoadTimeoutMs: 100, readyTimeoutMs: 50, ...o,
  });
  await provider.initialize(config);
  return { ...page, provider, loads };
}

describe('GPT provider: set-up and test mode', () => {
  it('validates ad unit paths', () => {
    expect(() => createGptProvider({ adUnits: { rewarded: 'ca-app-pub-1/2' } })).toThrow(TypeError);
    expect(() => createGptProvider({ testAdUnits: { banner: '/abc/x' } })).toThrow(TypeError);
    expect(createGptProvider().id).toBe('gpt');
  });

  it('loads gpt.js once, applies privacy settings and enables services', async () => {
    const { provider, loads, gt } = await setup({}, cfg({ requestOptions: opts({ childDirectedTreatment: true }) }));
    await provider.initialize(cfg());
    expect(loads).toEqual([GPT_SCRIPT_URL]);
    expect(gt.servicesEnabled).toBe(1);
    expect(gt.privacy[0]).toEqual({ nonPersonalizedAds: true, childDirectedTreatment: true, underAgeOfConsent: false });
    expect(await provider.isReady('rewarded')).toBe(true);
  });

  it('in test mode requests only test units and supports nothing without them', async () => {
    const { provider, gt } = await setup({ adUnits: { rewarded: '/111/prod/rewarded' } });
    expect((await provider.show(req('rewarded'))).status).toBe('completed');
    expect(gt.defined[0]!.path).toBe(TEST_UNITS.rewarded);

    const bare = await setup({ testAdUnits: {}, adUnits: { rewarded: '/111/prod/rewarded' } });
    expect(bare.provider.supports('rewarded')).toBe(false);
    expect(await bare.provider.isReady('rewarded')).toBe(false);
    expect(await bare.provider.show(req('rewarded'))).toMatchObject({ status: 'unsupported', reason: expect.stringMatching(/test mode/) });
    expect(bare.gt.defined).toHaveLength(0);
  });

  it('in production uses placement units first, then format units', async () => {
    const { provider, gt } = await setup({ adUnits: { rewarded: '/111/prod/rewarded', shop: '/111/prod/shop' } }, cfg({ testMode: false }));
    await provider.show(req('rewarded', {}, 'shop'));
    await provider.show(req('rewarded'));
    expect(gt.defined.map((s) => s.path)).toEqual(['/111/prod/shop', '/111/prod/rewarded']);
    expect(provider.supports('banner')).toBe(false);
  });

  it('supports interstitial only as an opted-in game manual interstitial, banner only with a container, nothing else', async () => {
    const off = await setup({ gameManualInterstitial: false, banner: undefined });
    expect(off.provider.supports('interstitial')).toBe(false);
    expect(off.provider.supports('banner')).toBe(false);
    expect(off.provider.supports('app_open')).toBe(false);
    expect((await off.provider.show(req('app_open'))).status).toBe('unsupported');
  });

  it('uses a DOM script tag by default', async () => {
    const page = fakeGptPage();
    const appended: HTMLScriptElement[] = [];
    const fakeDoc = {
      createElement: () => ({}) as HTMLScriptElement,
      head: { appendChild: (s: HTMLScriptElement) => { appended.push(s); void page.loadScript(s.src).then(() => s.onload?.(new Event('load'))); } },
    };
    vi.stubGlobal('document', fakeDoc);
    try {
      const p = createGptProvider({ testAdUnits: TEST_UNITS, window: page.win });
      await p.initialize(cfg());
      expect(appended[0]).toMatchObject({ async: true, src: GPT_SCRIPT_URL, crossOrigin: 'anonymous' });
      expect(page.gt.servicesEnabled).toBe(1);
      fakeDoc.head.appendChild = (s: HTMLScriptElement) => { queueMicrotask(() => s.onerror?.(new Event('error'))); };
      await expect(createGptProvider({ window: {} }).initialize(cfg())).rejects.toThrow(/failed to load/);
    } finally {
      vi.unstubAllGlobals();
    }
    vi.stubGlobal('document', undefined);
    try {
      await expect(createGptProvider({ window: {} }).initialize(cfg())).rejects.toThrow('no document');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('fails initialisation when gpt.js is blocked or never runs, and can retry', async () => {
    const blocked = createGptProvider({ testAdUnits: TEST_UNITS, ...fakeGptPage({ failLoad: true }) });
    await expect(blocked.initialize(cfg())).rejects.toThrow(/blocked/);
    expect((await blocked.show(req('rewarded'))).status).toBe('failed');
    const stuck = fakeGptPage({ neverRuns: true });
    const p = createGptProvider({ testAdUnits: TEST_UNITS, window: stuck.win, loadScript: stuck.loadScript, readyTimeoutMs: 10 });
    await expect(p.initialize(cfg())).rejects.toThrow(/did not start/);
    await expect(p.initialize(cfg())).rejects.toThrow(/did not start/);
  });
});

describe('GPT provider: rewarded', () => {
  it('shows a rewarded ad and grants on rewardedSlotGranted, then cleans up', async () => {
    const { provider, gt } = await setup();
    const r = await provider.show(req('rewarded', { personalized: true }));
    expect(r).toMatchObject({ status: 'completed', impressionRecorded: true, rewardEarned: true });
    expect(gt.privacy.at(-1)).toEqual({ nonPersonalizedAds: false, childDirectedTreatment: false, underAgeOfConsent: false });
    expect(gt.destroyed).toEqual([gt.defined[0]]);
    expect(gt.listenerCount()).toBe(0);
    expect(gt.defined[0]!.services).toBe(1);
  });

  it.each([
    ['closed_early', { status: 'dismissed', impressionRecorded: true, rewardEarned: false }],
    ['empty', { status: 'no_fill', impressionRecorded: false }],
    ['not_visible', { status: 'failed', impressionRecorded: false }],
  ] as const)('%s', async (outcome, expected) => {
    const { provider, gt } = await setup();
    gt.next.rewarded = outcome;
    expect(await provider.show(req('rewarded'))).toMatchObject(expected);
    expect(gt.destroyed).toHaveLength(1);
  });

  it('settles a hung ad as failed', async () => {
    const { provider, gt } = await setup({ maxShowMs: 20 });
    gt.next.rewarded = 'hang';
    expect(await provider.show(req('rewarded'))).toMatchObject({ status: 'failed', rewardEarned: false, reason: /in time/ });
  });

  it('reports unsupported when the page cannot show out-of-page ads', async () => {
    const { provider, gt } = await setup();
    gt.unsupported = true;
    expect((await provider.show(req('rewarded'))).status).toBe('unsupported');
  });

  it('ignores duplicate events and reports a throwing googletag as failed', async () => {
    const { provider, gt } = await setup();
    gt.duplicateEvents = true;
    expect((await provider.show(req('rewarded'))).status).toBe('completed');
    gt.defineOutOfPageSlot = () => { throw new Error('gpt broke'); };
    expect(await provider.show(req('rewarded'))).toMatchObject({ status: 'failed', reason: 'gpt broke' });
  });
});

describe('GPT provider: game manual interstitial', () => {
  it('shows and completes on close', async () => {
    const { provider, gt } = await setup();
    expect(await provider.show(req('interstitial', { underAgeOfConsent: true }))).toMatchObject({ status: 'completed', impressionRecorded: true });
    expect(gt.defined[0]!.path).toBe(TEST_UNITS.interstitial);
    expect(gt.privacy.at(-1)!.underAgeOfConsent).toBe(true);
    gt.next.interstitial = 'empty';
    expect((await provider.show(req('interstitial'))).status).toBe('no_fill');
  });
});

describe('GPT provider: banner', () => {
  it('places a banner in the reserved container and removes it on hide', async () => {
    const { provider, gt } = await setup();
    const r = await provider.show(req('banner'));
    expect(r).toMatchObject({ status: 'completed', impressionRecorded: false });
    const slot = gt.defined[0]!;
    expect(slot).toMatchObject({ path: TEST_UNITS.banner, div: 'ad-banner', sizes: [[320, 50]] });
    expect(gt.destroyed).toHaveLength(0);
    expect(gt.listenerCount()).toBe(0);
    await provider.hide!('banner');
    await provider.hide!('banner');
    await provider.hide!('rewarded');
    expect(gt.destroyed).toEqual([slot]);
  });

  it.each([
    ['empty', 'no_fill'],
    ['hang', 'failed'],
  ] as const)('a %s banner is removed and reported as %s', async (outcome, status) => {
    const { provider, gt } = await setup();
    gt.next.banner = outcome;
    expect((await provider.show(req('banner'))).status).toBe(status);
    expect(gt.destroyed).toHaveLength(1);
    await provider.hide!('banner');
    expect(gt.destroyed).toHaveLength(1);
  });

  it('fails cleanly when the container cannot hold a slot or googletag throws', async () => {
    const { provider, gt } = await setup();
    gt.bannerDefineFails = true;
    expect(await provider.show(req('banner'))).toMatchObject({ status: 'failed', reason: /#ad-banner/ });
    gt.bannerDefineFails = false;
    gt.display = () => { throw new Error('display broke'); };
    expect(await provider.show(req('banner'))).toMatchObject({ status: 'failed', reason: 'display broke' });
    expect(gt.destroyed).toHaveLength(1);
  });

  it('destroy() removes a placed banner and tolerates a failing destroySlots', async () => {
    const { provider, gt } = await setup();
    await provider.show(req('banner'));
    gt.destroySlots = () => { throw new Error('gone'); };
    await expect(provider.destroy()).resolves.toBeUndefined();
    expect(await provider.isReady('banner')).toBe(false);
  });
});

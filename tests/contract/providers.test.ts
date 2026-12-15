import { createMockProvider, type AdFormat } from '@brilliance/monetization';
import { createAdMobProvider, type AdMobFormat } from '@brilliance/monetization-adapter-admob';
import { FakeAdMobPlugin } from '../fixtures/fake-admob-plugin.js';
import { describeProviderContract, type ScriptedOutcome } from './provider-kit.js';

describeProviderContract({
  name: 'mock',
  formats: ['rewarded', 'interstitial', 'rewarded_interstitial', 'app_open'],
  settlesHungShowItself: false,
  rewardCallback: false,
  create() {
    const provider = createMockProvider();
    return { provider, script: (format: AdFormat, outcome: ScriptedOutcome) => provider.enqueue(format, outcome) };
  },
});

describeProviderContract({
  name: 'admob (fake Capacitor plugin)',
  formats: ['rewarded', 'interstitial', 'rewarded_interstitial', 'app_open'],
  settlesHungShowItself: true,
  rewardCallback: true,
  create() {
    const plugin = new FakeAdMobPlugin();
    const provider = createAdMobProvider({ plugin, platform: 'android', maxShowMs: 40, rewardGraceMs: 20 });
    return {
      provider,
      script(format: AdFormat, outcome: ScriptedOutcome) {
        const f = format as AdMobFormat;
        plugin.load[f] = outcome === 'no_fill' ? 'no_fill' : outcome === 'failed' ? 'error' : 'ok';
        plugin.showOutcome[f] = outcome === 'dismissed' ? 'early_close' : outcome === 'hang' ? 'hang' : 'complete';
      },
      duplicateCallbacks: () => { plugin.duplicateCallbacks = true; },
      rewardAfterDismiss: () => { plugin.rewardAfterDismiss = true; },
    };
  },
});

describeProviderContract({
  name: 'adsense h5 (fake Ad Placement runtime)',
  formats: ['rewarded', 'interstitial'],
  settlesHungShowItself: true,
  rewardCallback: false,
  async create() {
    const { createAdSenseH5Provider } = await import('@brilliance/monetization-adapter-adsense');
    const { FakeAdSenseRuntime } = await import('../fixtures/fake-adsense.js');
    const rt = new FakeAdSenseRuntime();
    const provider = createAdSenseH5Provider({ client: 'ca-pub-0000000000000000', window: { adsbygoogle: rt }, maxShowMs: 40, loadScript: async () => {} });
    return {
      provider,
      script(format: AdFormat, outcome: ScriptedOutcome) {
        const kind = format === 'rewarded' ? 'reward' : 'interstitial';
        rt.next[kind] = outcome === 'completed' ? 'viewed' : outcome === 'dismissed' ? 'dismissed' : outcome === 'no_fill' ? 'noAdPreloaded' : outcome === 'failed' ? 'error' : 'hang';
      },
      duplicateCallbacks: () => { rt.duplicate = true; },
    };
  },
});

describeProviderContract({
  name: 'gpt (fake googletag)',
  formats: ['rewarded', 'interstitial'],
  settlesHungShowItself: true,
  rewardCallback: false,
  async create() {
    const { createGptProvider } = await import('@brilliance/monetization-adapter-gpt');
    const { fakeGptPage } = await import('../fixtures/fake-gpt.js');
    const page = fakeGptPage();
    const provider = createGptProvider({
      window: page.win, loadScript: page.loadScript, maxShowMs: 40, gameManualInterstitial: true,
      testAdUnits: { rewarded: '/6355419/test/rewarded', interstitial: '/6355419/test/gmi' },
    });
    return {
      provider,
      script(format: AdFormat, outcome: ScriptedOutcome) {
        const next = outcome === 'completed' ? 'granted' : outcome === 'dismissed' ? 'closed_early' : outcome === 'no_fill' ? 'empty' : outcome === 'failed' ? 'not_visible' : 'hang';
        if (format === 'rewarded') page.gt.next.rewarded = next; else page.gt.next.interstitial = next;
      },
      duplicateCallbacks: () => { page.gt.duplicateEvents = true; },
    };
  },
});

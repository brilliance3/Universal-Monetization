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

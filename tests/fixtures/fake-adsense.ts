/**
 * Fake AdSense H5 Ad Placement API runtime. Reproduces the callback order described in
 * the API documentation (as recalled, not captured from Google's script):
 *   reward:       beforeReward(showAdFn) → [showAdFn()] → beforeAd → adViewed | adDismissed → afterAd → adBreakDone
 *   interstitial: beforeAd → afterAd → adBreakDone
 *   no ad:        adBreakDone({ breakStatus: 'notReady' | 'frequencyCapped' | … }) only
 */
import type { AdBreakParams, AdConfigParams, AdsByGoogleQueue, BreakStatus } from '@brilliance/monetization-adapter-adsense';

export type FakeOutcome = 'viewed' | 'dismissed' | 'error' | 'hang' | Exclude<BreakStatus, 'viewed' | 'dismissed'>;

export class FakeAdSenseRuntime implements AdsByGoogleQueue {
  requestNonPersonalizedAds?: 0 | 1;
  readonly breaks: AdBreakParams[] = [];
  readonly configs: AdConfigParams[] = [];
  next: Record<'reward' | 'interstitial', FakeOutcome> = { reward: 'viewed', interstitial: 'viewed' };
  ready = true;
  duplicate = false;
  throwOnPush = false;
  /** NPA flag at the moment of each adBreak. */
  readonly npaAtBreak: (0 | 1 | undefined)[] = [];

  push(p: AdBreakParams | AdConfigParams): void {
    if (this.throwOnPush) throw new Error('queue closed');
    if ('type' in p) { this.npaAtBreak.push(this.requestNonPersonalizedAds); this.breaks.push(p); queueMicrotask(() => this.run(p)); return; }
    this.configs.push(p);
    if (this.ready) queueMicrotask(() => p.onReady?.());
  }

  private run(p: AdBreakParams): void {
    const kind = p.type === 'reward' ? 'reward' : 'interstitial';
    const outcome = this.next[kind];
    if (outcome === 'hang') return;
    const done = (s: BreakStatus) => { p.adBreakDone?.({ breakType: p.type, breakName: p.name, breakFormat: kind, breakStatus: s }); if (this.duplicate) p.adBreakDone?.({ breakStatus: s }); };
    if (outcome !== 'viewed' && outcome !== 'dismissed') { done(outcome); return; }
    const play = () => {
      p.beforeAd?.();
      if (kind === 'reward') {
        if (outcome === 'viewed') { p.adViewed?.(); if (this.duplicate) p.adDismissed?.(); } else { p.adDismissed?.(); if (this.duplicate) p.adViewed?.(); }
      }
      p.afterAd?.();
      done(outcome);
    };
    if (kind === 'reward') p.beforeReward?.(play); else play();
  }
}

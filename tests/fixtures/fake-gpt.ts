import type { GoogletagLike, GptEventLike, GptPrivacySettings, GptPubAdsLike, GptSize, GptSlotLike, GptWindow } from '@brilliance/monetization-adapter-gpt';

export type OutOfPageOutcome = 'granted' | 'closed_early' | 'empty' | 'not_visible' | 'hang';
export type BannerOutcome = 'filled' | 'empty' | 'hang';

const REWARDED = 101;
const GMI = 107;
const later = (fn: () => void, ms = 0) => setTimeout(fn, ms);

class FakeSlot implements GptSlotLike {
  services = 0;
  constructor(readonly path: string, readonly kind: 'rewarded' | 'gmi' | 'banner', readonly div?: string, readonly sizes?: GptSize | GptSize[]) {}
  addService(): GptSlotLike { this.services++; return this; }
}

/**
 * In-memory stand-in for `googletag` that follows GPT's documented flow: commands queue in
 * `googletag.cmd` until gpt.js "loads"; `display()` on an out-of-page slot fires
 * `slotRenderEnded`, then `*SlotReady` (the page calls `make*Visible()`), then granted/closed.
 * It never touches the network.
 */
export class FakeGoogletag implements GoogletagLike {
  cmd: { push(...commands: Array<() => void>): unknown } = { push: (...c) => { for (const f of c) f(); return 0; } };
  enums = { OutOfPageFormat: { REWARDED, GAME_MANUAL_INTERSTITIAL: GMI } };
  next: { rewarded: OutOfPageOutcome; interstitial: OutOfPageOutcome; banner: BannerOutcome } = { rewarded: 'granted', interstitial: 'granted', banner: 'filled' };
  /** defineOutOfPageSlot returns null (page/device does not support the format). */
  unsupported = false;
  /** defineSlot returns null (bad container). */
  bannerDefineFails = false;
  /** Fire lifecycle events twice (buggy page integrations). */
  duplicateEvents = false;
  readonly privacy: GptPrivacySettings[] = [];
  readonly defined: FakeSlot[] = [];
  readonly displayed: FakeSlot[] = [];
  readonly destroyed: FakeSlot[] = [];
  servicesEnabled = 0;
  readonly listeners = new Map<string, Set<(e: GptEventLike) => void>>();

  private readonly pub: GptPubAdsLike = {
    setPrivacySettings: (s) => { this.privacy.push({ ...s }); return this.pub; },
    addEventListener: (type, l) => { const set = this.listeners.get(type) ?? new Set(); set.add(l); this.listeners.set(type, set); return this.pub; },
    removeEventListener: (type, l) => { this.listeners.get(type)?.delete(l); return true; },
  };

  pubads(): GptPubAdsLike { return this.pub; }
  enableServices(): void { this.servicesEnabled++; }
  listenerCount(): number { let n = 0; for (const s of this.listeners.values()) n += s.size; return n; }

  emit(type: string, event: GptEventLike): void {
    for (const l of [...(this.listeners.get(type) ?? [])]) l(event);
  }

  defineSlot(path: string, size: GptSize | GptSize[], div: string): GptSlotLike | null {
    if (this.bannerDefineFails) return null;
    const s = new FakeSlot(path, 'banner', div, size);
    this.defined.push(s);
    return s;
  }

  defineOutOfPageSlot(path: string, format: number): GptSlotLike | null {
    if (this.unsupported) return null;
    const s = new FakeSlot(path, format === REWARDED ? 'rewarded' : 'gmi');
    this.defined.push(s);
    return s;
  }

  destroySlots(slots?: GptSlotLike[]): boolean {
    for (const s of slots ?? []) this.destroyed.push(s as FakeSlot);
    return true;
  }

  display(slot: GptSlotLike): void {
    const s = slot as FakeSlot;
    this.displayed.push(s);
    const times = this.duplicateEvents ? 2 : 1;
    if (s.kind === 'banner') {
      const outcome = this.next.banner;
      if (outcome === 'hang') return;
      later(() => { for (let i = 0; i < times; i++) this.emit('slotRenderEnded', { slot: s, isEmpty: outcome === 'empty' }); });
      return;
    }
    const rewarded = s.kind === 'rewarded';
    const outcome = rewarded ? this.next.rewarded : this.next.interstitial;
    if (outcome === 'hang') return;
    // Another slot's events must be ignored by the adapter.
    later(() => this.emit('slotRenderEnded', { slot: new FakeSlot('/1/other', 'banner'), isEmpty: true }));
    later(() => {
      this.emit('slotRenderEnded', { slot: s, isEmpty: outcome === 'empty' });
      if (outcome === 'empty') return;
      const visible = () => outcome !== 'not_visible';
      this.emit(rewarded ? 'rewardedSlotReady' : 'gameManualInterstitialSlotReady', rewarded ? { slot: s, makeRewardedVisible: visible } : { slot: s, makeGameManualInterstitialVisible: visible });
      if (outcome === 'not_visible') return;
      later(() => {
        for (let i = 0; i < times; i++) {
          if (rewarded && outcome === 'granted') this.emit('rewardedSlotGranted', { slot: s });
          this.emit(rewarded ? 'rewardedSlotClosed' : 'gameManualInterstitialSlotClosed', { slot: s });
        }
      }, 2);
    });
  }
}

/** A window whose `loadScript` installs the fake, running commands queued before "load". */
export function fakeGptPage(opts: { failLoad?: boolean; neverRuns?: boolean } = {}) {
  const gt = new FakeGoogletag();
  const win: GptWindow = {};
  const loadScript = async (src: string) => {
    if (opts.failLoad) throw new Error(`blocked: ${src}`);
    const queued = (win.googletag?.cmd as Array<() => void> | undefined) ?? [];
    if (opts.neverRuns) return;
    win.googletag = gt;
    for (const f of queued) f();
  };
  return { gt, win, loadScript };
}

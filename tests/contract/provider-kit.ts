/**
 * Provider contract test kit (Phase 2.4).
 *
 * Every ad provider adapter must pass these behavioural tests, directly and through the
 * SDK core. An adapter supplies a harness that can script the outcome of its next ad;
 * the kit never talks to a real ad network.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import {
  createManualClock,
  createMemoryStorage,
  createMonetization,
  AD_FORMATS,
  PERSISTENT_FORMATS,
  type AdFormat,
  type AdRequest,
  type MonetizationProvider,
  type ProviderConfig,
} from '@brilliance/monetization';

export type ScriptedOutcome = 'completed' | 'dismissed' | 'failed' | 'no_fill' | 'hang';

export interface HarnessInstance {
  provider: MonetizationProvider;
  /** Make the next ad of `format` end with `outcome`. */
  script(format: AdFormat, outcome: ScriptedOutcome): void;
  /**
   * Make the underlying SDK fire its callbacks more than once (late duplicate dismissal,
   * reward and failure callbacks). Omit if the adapter has no callback layer.
   */
  duplicateCallbacks?(): void;
  /** Make the SDK deliver the reward callback after the dismissal. Omit if not applicable. */
  rewardAfterDismiss?(): void;
}

export interface ProviderHarness {
  name: string;
  /** Formats to exercise; must include `rewarded`. */
  formats: AdFormat[];
  create(): HarnessInstance | Promise<HarnessInstance>;
  /** A hung SDK is settled by the adapter itself (true) or only by the core's show timeout (false). */
  settlesHungShowItself: boolean;
  /** The adapter has a separate reward callback (then `rewardAfterDismiss` is required). */
  rewardCallback: boolean;
}

const root = join(import.meta.dirname, '..', '..');
const ajv = new Ajv2020({ allErrors: true, strict: false });
const providerSchema = JSON.parse(readFileSync(join(root, 'schemas/provider.schema.json'), 'utf8'));
ajv.addSchema(providerSchema);
const adResultValid = ajv.getSchema(`${providerSchema.$id}#/$defs/adResult`)!;

const CONFIG: ProviderConfig = {
  appId: 'contract-app',
  testMode: true,
  adUnits: {},
  requestOptions: { personalized: false, childDirectedTreatment: false, underAgeOfConsent: false, testMode: true },
};
let seq = 0;
const request = (format: AdFormat): AdRequest => ({ placementId: `${format}:contract`, format, requestId: `contract-${++seq}`, options: CONFIG.requestOptions });
const REWARDED = new Set<AdFormat>(['rewarded', 'rewarded_interstitial']);

export function describeProviderContract(h: ProviderHarness): void {
  async function ready(): Promise<HarnessInstance> {
    const inst = await h.create();
    await inst.provider.initialize(CONFIG);
    return inst;
  }

  describe(`provider contract: ${h.name}`, () => {
    it('has a stable non-empty id and supports the formats under test', async () => {
      const { provider } = await ready();
      expect(provider.id).toMatch(/^[a-z0-9-]+$/);
      for (const f of h.formats) expect(provider.supports(f), f).toBe(true);
    });

    it('can take down every persistent format it supports (banner needs hide())', async () => {
      const { provider } = await ready();
      for (const f of AD_FORMATS) {
        if (PERSISTENT_FORMATS.has(f) && provider.supports(f)) expect(typeof provider.hide, f).toBe('function');
      }
      if (provider.hide) for (const f of AD_FORMATS) await expect(provider.hide(f), f).resolves.toBeUndefined();
    });

    it.each(['completed', 'dismissed', 'failed', 'no_fill'] as const)('show() resolves a schema-valid result for "%s" and echoes the request id', async (outcome) => {
      for (const format of h.formats) {
        const inst = await ready();
        inst.script(format, outcome);
        const req = request(format);
        await inst.provider.preload(req).catch(() => undefined);
        const result = await inst.provider.show(req);
        expect(adResultValid(result), JSON.stringify(adResultValid.errors)).toBe(true);
        expect(result.requestId).toBe(req.requestId);
        // Closing a non-rewarded ad is its normal end: adapters may report it either way.
        const expected = outcome === 'dismissed' && !REWARDED.has(format) ? ['completed', 'dismissed'] : [outcome];
        expect(expected, `${format}/${outcome}`).toContain(result.status);
        // Only shown ads count toward frequency limits.
        expect(result.impressionRecorded, `${format}/${outcome}`).toBe(outcome === 'completed' || outcome === 'dismissed');
        if (REWARDED.has(format)) expect(result.rewardEarned === true, `${format}/${outcome}`).toBe(outcome === 'completed');
        else expect(result.rewardEarned ?? false).toBe(false);
      }
    });

    it('never rejects from show(), even when the SDK misbehaves', async () => {
      const inst = await ready();
      inst.script('rewarded', 'failed');
      await expect(inst.provider.show(request('rewarded'))).resolves.toBeDefined();
    });

    it('through the core: a completed rewarded ad grants the reward exactly once', async () => {
      const inst = await h.create();
      const rewards: unknown[] = [];
      const ends: unknown[] = [];
      const m = createMonetization({
        appId: 'contract-app', preset: 'casual-game', provider: inst.provider, storage: createMemoryStorage(), clock: createManualClock(), online: true,
        initialConsent: { status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false },
        onAdEnd: (e) => { ends.push(e); },
      });
      await m.initialize();
      m.setContext('home');
      inst.script('rewarded', 'completed');
      inst.duplicateCallbacks?.();
      const r = await m.showRewarded({ reward: { type: 'coins', amount: 5 }, onReward: (tx) => { rewards.push(tx); } });
      await new Promise((res) => setTimeout(res, 30)); // let any late duplicate callbacks arrive
      expect(r).toMatchObject({ status: 'completed', rewardGranted: true });
      expect(rewards).toHaveLength(1);
      expect(ends).toHaveLength(1);
      expect(m.getDiagnostics().adShowing).toBe(false);
    });

    it('through the core: an early-closed rewarded ad grants nothing', async () => {
      const inst = await h.create();
      const m = createMonetization({
        appId: 'contract-app', preset: 'casual-game', provider: inst.provider, storage: createMemoryStorage(), clock: createManualClock(), online: true,
        initialConsent: { status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false },
      });
      await m.initialize();
      m.setContext('home');
      inst.script('rewarded', 'dismissed');
      expect(await m.showRewarded({ reward: { type: 'coins', amount: 5 } })).toMatchObject({ status: 'dismissed', rewardGranted: false });
    });

    it('through the core: a hung SDK is settled as failed and releases the ad lock', async () => {
      const inst = await h.create();
      const m = createMonetization({
        appId: 'contract-app', preset: 'casual-game', provider: inst.provider, storage: createMemoryStorage(), clock: createManualClock(), online: true,
        initialConsent: { status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false },
        timeouts: { showMs: h.settlesHungShowItself ? 5_000 : 30 },
      });
      await m.initialize();
      m.setContext('home');
      inst.script('rewarded', 'hang');
      expect(await m.showRewarded({ reward: { type: 'coins', amount: 5 } })).toMatchObject({ status: 'failed', rewardGranted: false });
      expect(m.getDiagnostics().adShowing).toBe(false);
    });

    if (h.rewardCallback) it('a reward delivered after the dismissal still counts', async () => {
      const inst = await ready();
      inst.script('rewarded', 'completed');
      inst.rewardAfterDismiss!();
      expect(await inst.provider.show(request('rewarded'))).toMatchObject({ status: 'completed', rewardEarned: true });
    });

    it('destroy() resolves and is safe to call twice', async () => {
      const { provider } = await ready();
      await provider.destroy();
      await expect(provider.destroy()).resolves.toBeUndefined();
    });
  });
}

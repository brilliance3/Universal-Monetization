import type { AiUsageConfig, PolicyDecision, StorageAdapter, Clock } from '@brilliance/monetization-config-schema';
import {
  AiUsageMeter,
  type AiGrantOutcome,
  type AiUsageDecision,
  type AiUsageState,
} from '@brilliance/monetization-usage-engine';
import type { RewardedShowResult, ShowOptions } from './types.js';
import type { RewardTransaction } from '@brilliance/monetization-reward-engine';

/** Reward type used for AI top-ups. Always server-verified: AI calls have a real cost. */
export const AI_TOP_UP_REWARD = 'ai_units';

/** Used when the config has no `ai` section: metering off. */
const AI_OFF: AiUsageConfig = {
  enabled: false,
  unitLabel: 'unit',
  freeTier: 'free',
  tiers: [{ id: 'free', dailyQuota: 0, monthlyQuota: 0 }],
  rewardedTopUp: { enabled: false, unitsPerAd: 1, maxPerDay: 0 },
  dataSharingConsentRequired: true,
};

export interface AiHost {
  /** Synchronous policy pre-check for a rewarded ad in the current context. */
  checkRewarded(): PolicyDecision;
  /** Entitlement / product ids in force now. */
  products(): readonly string[];
  showRewarded(options: ShowOptions & { reward: { type: string; amount: number; requiresServerVerification: boolean } }): Promise<RewardedShowResult>;
}

/**
 * AI usage for the app: quotas by tier, the data-sharing permission, rewarded top-ups and
 * purchased credits. Reached through `monetization.ai`. Never rejects.
 *
 * A top-up is granted only when the server confirms the rewarded ad
 * (`monetization.confirmRewardVerification`), never from the client's completion event alone.
 */
export class AiUsage {
  private readonly meter: AiUsageMeter;
  private config: AiUsageConfig = AI_OFF;

  constructor(storage: StorageAdapter, storageKey: string, clock: Clock, dayOffsetMinutes: number, private readonly host: AiHost) {
    this.meter = new AiUsageMeter({ storage, storageKey, clock, config: AI_OFF, dayOffsetMinutes });
  }

  /** @internal */
  load(): Promise<void> {
    return this.meter.load();
  }

  /** @internal Apply the effective config's `ai` section (absent = metering off). */
  setConfig(config: AiUsageConfig | undefined): void {
    this.config = config ?? AI_OFF;
    this.meter.setConfig(this.config);
  }

  /** @internal */
  setProducts(products: readonly string[]): void {
    this.meter.setProducts(products);
  }

  get enabled(): boolean {
    return this.config.enabled;
  }

  get unitLabel(): string {
    return this.config.unitLabel;
  }

  /**
   * May a request of `units` go ahead now? When not, `offers` lists what the app may show. A
   * rewarded top-up is offered only if the policy engine would allow a rewarded ad right now
   * (consent, age, context, frequency): children, for example, are never offered one.
   */
  check(units = 1): AiUsageDecision {
    this.meter.setProducts(this.host.products());
    const d = this.meter.check(units);
    if (!d.offers.includes('rewarded_top_up') || this.host.checkRewarded().allowed) return d;
    return { ...d, offers: d.offers.filter((o) => o !== 'rewarded_top_up') };
  }

  /** Record units spent by a request that went ahead (after it succeeded). */
  record(units = 1): Promise<AiUsageDecision> {
    this.meter.setProducts(this.host.products());
    return this.meter.record(units).then(() => this.check());
  }

  /** The user's answer to "may this app send your content to <provider>?". `false` withdraws it. */
  setDataSharingConsent(granted: boolean): Promise<void> {
    return this.meter.setDataSharingConsent(granted);
  }

  /** Credits bought in the store (consumable). `ref` is the store transaction id; never granted twice. */
  grantPurchase(ref: string, units: number): Promise<AiGrantOutcome> {
    return this.meter.grant({ kind: 'purchase', ref, units });
  }

  /**
   * Show a rewarded ad for extra units, if one is on offer. The units arrive when the server
   * confirms the ad (`confirmRewardVerification(transactionId, true)`), not before.
   */
  async showRewardedTopUp(options: ShowOptions = {}): Promise<RewardedShowResult> {
    const offered = this.topUpAvailable();
    const policy = this.host.checkRewarded();
    if (!offered || !policy.allowed) {
      const decision: PolicyDecision = policy.allowed
        ? { ...policy, allowed: false, code: 'DAILY_LIMIT_REACHED', step: 'frequency', reason: 'no AI top-up is on offer (top-ups off, used up for today, or a paid tier)' }
        : policy;
      return { requestId: null, status: 'blocked', decision, transactionId: null, rewardOutcome: 'not_started', rewardGranted: false, verificationRef: null };
    }
    return this.host.showRewarded({ ...options, reward: { type: AI_TOP_UP_REWARD, amount: this.config.rewardedTopUp.unitsPerAd, requiresServerVerification: true } });
  }

  /** @internal Called when a server-verified reward is granted. */
  async onRewardGranted(tx: RewardTransaction): Promise<void> {
    if (tx.reward.type === AI_TOP_UP_REWARD) await this.meter.grant({ kind: 'rewarded_top_up', ref: tx.id });
  }

  /** Replace the local state with the server's authoritative copy. */
  replaceState(state: AiUsageState): Promise<boolean> {
    return this.meter.replaceState(state);
  }

  snapshot(): AiUsageState {
    return this.meter.snapshot();
  }

  /** Free tier, top-ups on and not used up today. A top-up may be watched before the quota runs out. */
  private topUpAvailable(): boolean {
    this.meter.setProducts(this.host.products());
    const t = this.config.rewardedTopUp;
    const s = this.meter.snapshot();
    return this.config.enabled && t.enabled && t.maxPerDay > s.topUpsToday && this.meter.tier.id === this.config.freeTier;
  }
}

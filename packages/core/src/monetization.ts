import {
  PERSISTENT_FORMATS,
  systemClock,
  type AdFormat,
  type AdRequest,
  type AdResultStatus,
  type AgeSignal,
  type AppContext,
  type Clock,
  type ConsentState,
  type Entitlements,
  type PolicyDecision,
  type ProviderConfig,
  type RemoteStatus,
  type StorageAdapter,
} from '@brilliance/monetization-config-schema';
import { ContextTracker } from '@brilliance/monetization-context-engine';
import { FrequencyController } from '@brilliance/monetization-frequency-controller';
import { buildRequestOptions, evaluatePolicy, evaluatePrechecks, isChild, isThirdParty, isUserInitiated, type PolicyInput } from '@brilliance/monetization-policy-engine';
import { RewardLedger, defaultIdGenerator, type CompletionOutcome, type RewardTransaction } from '@brilliance/monetization-reward-engine';
import { createWebStorage } from '@brilliance/monetization-adapter-storage';
import { EventBus, type EventHandler, type MonetizationEvent, type MonetizationEventType } from './events.js';
import { ConfigState } from './config-state.js';
import { ASSUMED_CONSENT, ConsentManager } from './consent.js';
import { EntitlementStore } from './entitlements.js';
import { PersistedState } from './persisted.js';
import { ProviderRegistry, type ProviderSlot } from './providers.js';
import {
  DEFAULT_TIMEOUTS,
  SDK_VERSION,
  type AdLifecycleInfo,
  type CreateMonetizationOptions,
  type Diagnostics,
  type InitializeResult,
  type PolicySnapshot,
  type RewardedShowOptions,
  type RewardedShowResult,
  type ShowOptions,
  type ShowResult,
  type Timeouts,
} from './types.js';
import { settleReward } from './rewards.js';
import { AiUsage } from './ai.js';
import { defaultOnline, errMsg, safeAsync, safeCall, watchConnectivity, withTimeout } from './util.js';

export * from './types.js';

/**
 * The Universal Monetization runtime. Every method is fail-safe: no method rejects
 * because of an ad, storage, network or provider problem. Ads are skipped instead.
 */
export class Monetization {
  private readonly opts: CreateMonetizationOptions;
  private readonly clock: Clock;
  private readonly storage: StorageAdapter;
  private readonly timeouts: Timeouts;
  private readonly events = new EventBus();
  private readonly tracker: ContextTracker;
  private readonly frequency: FrequencyController;
  private readonly ledger: RewardLedger;
  private readonly providers: ProviderRegistry;
  private readonly persisted: PersistedState;
  private readonly newId: () => string;
  private readonly testMode: boolean;
  private readonly keyPrefix: string;

  private readonly cfg: ConfigState;
  private readonly ents: EntitlementStore;
  private readonly consent: ConsentManager;
  /** AI usage tiers, quotas, data-sharing permission and rewarded top-ups. Metering is off without an `ai` config section. */
  readonly ai: AiUsage;
  private age: AgeSignal;
  private online: boolean;
  private runtimeEnabled = true;
  private adShowing = false;
  private initialized = false;
  private initPromise: Promise<InitializeResult> | null = null;
  private disposed = false;
  private readonly recent: PolicyDecision[] = [];
  private readonly cleanups: (() => void)[] = [];
  /** What the app asked for with showBanner(); null after hideBanner(). */
  private bannerWanted: ShowOptions | null = null;
  /** The banner currently on screen, if any. */
  private bannerShown: { slot: ProviderSlot; placementId: string } | null = null;
  private bannerChain: Promise<unknown> = Promise.resolve();

  constructor(options: CreateMonetizationOptions) {
    if (!options || typeof options.appId !== 'string' || options.appId.trim() === '') {
      throw new TypeError('createMonetization: appId is required');
    }
    this.opts = options;
    this.clock = options.clock ?? systemClock;
    this.storage = options.storage ?? createWebStorage();
    this.timeouts = { ...DEFAULT_TIMEOUTS, ...options.timeouts };
    this.newId = options.idGenerator ?? defaultIdGenerator;
    this.testMode = options.testMode !== false;
    this.age = options.age ?? 'unknown';
    this.online = options.online ?? defaultOnline();
    this.keyPrefix = `um:${options.appId}:`;
    this.tracker = new ContextTracker(this.clock);
    this.frequency = new FrequencyController({ storage: this.storage, storageKey: `${this.keyPrefix}frequency:v1`, clock: this.clock, sessionId: `s-${this.newId()}` });
    this.ledger = new RewardLedger({ storage: this.storage, storageKey: `${this.keyPrefix}rewards:v1`, clock: this.clock, idGenerator: this.newId });
    this.persisted = new PersistedState(this.storage, this.keyPrefix, this.clock);
    this.providers = new ProviderRegistry({
      providers: [...(options.providers ?? []), ...(options.provider ? [options.provider] : [])],
      clock: this.clock,
      timeouts: this.timeouts,
      config: () => this.providerConfig(),
      circuitBreakerThreshold: options.circuitBreakerThreshold,
      circuitBreakerCooldownMs: options.circuitBreakerCooldownMs,
      onEvent: (type, providerId, detail) => this.emit(type, { providerId, ...(detail ? { detail } : {}) }),
    });
    const { preset, config, lockedPolicy, remoteConfig } = options;
    this.cfg = new ConfigState({ preset, config, lockedPolicy, remoteConfig, killSwitch: options.killSwitch === true, remoteConfigMs: this.timeouts.remoteConfigMs, persisted: this.persisted });
    this.ents = new EntitlementStore({
      source: options.entitlementSource,
      persisted: this.persisted,
      timeoutMs: this.timeouts.entitlementsMs,
      clock: this.clock,
      ...(options.entitlementGraceMs !== undefined ? { graceMs: options.entitlementGraceMs } : {}),
      onChange: () => {
        this.ai.setProducts(this.ents.value.products);
        this.emit('state_changed', { detail: 'entitlements' });
      },
    });
    this.ai = new AiUsage(this.storage, `${this.keyPrefix}ai:v1`, this.clock, options.aiDayOffsetMinutes ?? 0, {
      checkRewarded: () => this.check('rewarded'),
      products: () => this.ents.value.products,
      showRewarded: (o) => this.showRewarded(o),
    });
    this.consent = new ConsentManager(
      options.consent,
      this.timeouts.consentMs,
      options.initialConsent,
      (options.consentTiming ?? 'first_ad') === 'first_ad' ? { storage: this.storage, storageKey: `${this.keyPrefix}consent:noticeShown:v1` } : undefined,
    );
  }

  // ---- Lifecycle ----

  /** Initialise. Idempotent and never rejects. The app works normally whatever happens here. */
  initialize(): Promise<InitializeResult> {
    this.initPromise ??= this.doInitialize().catch(() => this.initResult());
    return this.initPromise;
  }

  private async doInitialize(): Promise<InitializeResult> {
    await Promise.all([this.frequency.load(), this.ledger.load(), this.cfg.loadCached(), this.ents.loadCached(), this.ai.load(), this.consent.load()]);
    this.ai.setProducts(this.ents.value.products);
    this.applyConfig();

    await Promise.all([this.refreshRemoteConfig(), this.consent.startup(this.underAgeOfConsent()), this.ents.refresh(this.online)]);
    if (this.opts.online === undefined) this.cleanups.push(watchConnectivity((online) => this.setOnline(online)));
    this.ents.subscribe();
    this.cleanups.push(() => this.ents.close());

    if (this.shouldInitializeProvidersNow()) await this.providers.initAll();
    else this.providers.defer();
    this.initialized = true;
    this.emit('initialized', { detail: this.isAdsActive() ? 'ads_active' : 'ads_inactive' });
    return this.initResult();
  }

  private initResult(): InitializeResult {
    return {
      ok: true,
      adsActive: this.isAdsActive(),
      providers: this.providers.statuses(),
      configErrors: [...this.cfg.resolved.errors],
      remoteStatus: this.cfg.resolved.remoteStatus,
    };
  }

  /** True when at least some ad could be shown under current config and user state. */
  private isAdsActive = (): boolean => this.cfg.isAdsActive(this.runtimeEnabled);

  /**
   * Avoid initialising third-party SDKs when they cannot be used (spec §9.2, §18):
   * ads off, child-directed app, consent not yet given, or a premium user who only
   * keeps opt-in rewarded ads (initialised lazily on first rewarded request).
   */
  private shouldInitializeProvidersNow(): boolean {
    if (!this.isAdsActive()) return false;
    // In each case below providers stay `deferred` and are initialised lazily — and only
    // the provider serving a format that the policy actually allowed.
    const c = this.cfg.config;
    if (isChild({ config: c, age: this.age })) return false;
    if (this.consent.pending) return false;
    if (c.privacy.consentRequired && !this.consent.state.canRequestAds) return false;
    if (this.ents.value.adsRemoved) return false;
    return true;
  }

  /**
   * Built when a provider initialises. Request options reflect the privacy state at that
   * moment (e.g. AdMob's child-directed and under-age tags are set at SDK start-up);
   * every ad request carries its own up-to-date options as well.
   */
  private providerConfig(): ProviderConfig {
    const pc = this.opts.providerConfig;
    return {
      appId: pc?.appId ?? this.opts.appId,
      adUnits: { ...(pc?.adUnits ?? {}) },
      testMode: this.testMode,
      requestOptions: pc?.requestOptions ?? buildRequestOptions({ config: this.cfg.config, consent: this.consent.state, age: this.age, testMode: this.testMode }),
    };
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    for (const c of this.cleanups.splice(0)) c();
    this.bannerWanted = null;
    await this.reconcileBanner(false);
    await this.providers.destroyAll();
    await Promise.all([this.frequency.flush(), this.flushUsage()]);
    this.events.clear();
  }

  // ---- Configuration ----

  /** Re-derive state that depends on the effective policy. */
  private applyConfig(): void {
    this.cfg.resolve();
    this.consent.applyPolicyDefault(this.cfg.config.privacy.consentRequired);
    this.ai.setConfig(this.cfg.config.ai);
    this.emit('config_applied', { detail: `remote:${this.cfg.resolved.remoteStatus}` });
  }

  /** Fetch remote policy now. Keeps the last good cached values on any failure. */
  async refreshRemoteConfig(): Promise<RemoteStatus> {
    const status = await this.cfg.refresh(this.online);
    this.applyConfig();
    return status;
  }

  getPolicy(): PolicySnapshot {
    return this.cfg.snapshot(this.runtimeEnabled);
  }

  /**
   * App-level on/off within the permitted range: `false` always works; `true` only
   * re-enables what config, kill switch and safety rules already allow.
   */
  setEnabled(enabled: boolean): void {
    this.runtimeEnabled = enabled;
    this.emit('state_changed', { detail: 'enabled' });
  }

  // ---- User / device state ----

  setContext(context: AppContext | string): void {
    const t = this.tracker.set(context);
    this.creditUsage();
    if (t) this.emit('context_changed', { context: t.to, detail: t.from });
  }

  getContext(): AppContext {
    return this.tracker.context;
  }

  /** Record a completed play/usage session (used by new-user protection). */
  recordSessionCompleted(): void {
    this.creditUsage();
    this.frequency.recordSessionCompleted();
  }

  private creditUsage(): void {
    this.frequency.addUsageMs(this.tracker.drainForegroundMs());
  }

  private flushUsage(): Promise<void> {
    this.creditUsage();
    return this.frequency.flush();
  }

  setConsent(state: ConsentState): void {
    this.consent.set(state);
    this.emit('state_changed', { detail: 'consent' });
  }

  /**
   * Open the consent platform's privacy options form (GDPR: users must be able to change
   * or withdraw consent). Never rejects.
   */
  async showPrivacyOptions(): Promise<{ status: 'shown' | 'unsupported' | 'failed'; consent: ConsentState }> {
    const status = await this.consent.showPrivacyOptions();
    if (status === 'shown') this.emit('state_changed', { detail: 'consent' });
    return { status, consent: this.consent.get() };
  }

  private underAgeOfConsent(): boolean {
    return this.age === 'under_age_of_consent' || this.age === 'child';
  }

  /**
   * True while the consent notice is waiting for the first ad (`consentTiming: 'first_ad'`, the
   * default, with an adapter that prompts the user). Meanwhile no ad is requested and no ad SDK
   * starts; {@link check} answers as if the user had agreed, so the app can still offer an ad.
   */
  isConsentPending(): boolean {
    return this.consent.pending;
  }

  /**
   * Show the consent notice now (e.g. from an "ads & privacy" onboarding screen of the app's own).
   * Ads call this by themselves when the notice is pending. Never rejects.
   */
  async requestConsent(): Promise<ConsentState> {
    const state = await this.consent.ask(this.underAgeOfConsent());
    this.emit('state_changed', { detail: 'consent' });
    return state;
  }

  /** The notice is pending and this format would be requested from a third party. */
  private noticeGates(format: AdFormat): boolean {
    return this.consent.pending && isThirdParty(format);
  }

  /** The decision returned while (or because) the notice stands in for an ad. */
  private noticeDecision(format: AdFormat, reason: string): PolicyDecision {
    const d = evaluatePolicy({ ...this.policyInput(format, true), provider: this.providers.stateSync(format) });
    return { ...d, allowed: false, code: 'CONSENT_REQUIRED', step: 'privacy', reason };
  }

  setAge(age: AgeSignal): void {
    this.age = age;
    this.emit('state_changed', { detail: 'age' });
  }

  setOnline(online: boolean): void {
    if (this.online === online) return;
    this.online = online;
    this.emit('state_changed', { detail: 'connectivity' });
  }

  // ---- Entitlements ----

  getEntitlements(): Entitlements {
    return this.ents.get();
  }

  /** Set entitlements known to the app (e.g. after its own purchase flow). Persisted locally. */
  setEntitlements(patch: Partial<Entitlements>): Promise<Entitlements> {
    return this.ents.set(patch);
  }

  /**
   * Tell the SDK which account is signed in (an opaque id or hash, never an e-mail; `null` when signed out).
   * Entitlements cached for another account stop applying at once, also offline; then the source is asked
   * again. Call it before `initialize()` and on every sign-in/sign-out. Never rejects.
   */
  async setAccount(key: string | null): Promise<Entitlements> {
    try {
      await this.ents.setAccount(key);
      await this.ents.refresh(this.online);
    } catch { /* keep the cleared state */ }
    return this.ents.get();
  }

  /** Restore purchases through the configured entitlement source. Never rejects. */
  restorePurchases(): Promise<{ status: 'restored' | 'unsupported' | 'failed'; entitlements: Entitlements }> {
    return this.ents.restore();
  }

  // ---- Policy ----

  /** @param assumeConsent Evaluate as if the pending notice had been answered with "agree". */
  private policyInput(format: AdFormat, assumeConsent = false): PolicyInput {
    this.creditUsage();
    const freq = this.cfg.config.frequency;
    return {
      format,
      context: this.tracker.context,
      config: this.cfg.config,
      killSwitch: this.cfg.resolved.killSwitch,
      runtimeEnabled: this.runtimeEnabled && !this.disposed,
      consent: assumeConsent ? ASSUMED_CONSENT : this.consent.state,
      age: this.age,
      entitlements: this.ents.value,
      newUser: this.frequency.checkNewUser(freq),
      frequency: this.frequency.check(format, freq),
      adShowing: this.adShowing,
      online: this.online,
      testMode: this.testMode,
    };
  }

  /**
   * Synchronous pre-check (steps 1–6, no provider I/O). Use it to decide whether
   * to render an "watch ad for reward" button.
   */
  check(format: AdFormat): PolicyDecision {
    // While the notice waits for the first ad, answer as if the user agreed: showing asks first.
    const input = this.policyInput(format, this.noticeGates(format));
    const pre = evaluatePrechecks(input);
    if (pre) return this.recordDecision(pre);
    if (!this.initialized) return this.recordDecision(evaluatePolicy({ ...input, provider: { available: false, suspended: false, supports: true, ready: null } }));
    return this.recordDecision(evaluatePolicy({ ...input, provider: this.providers.stateSync(format) }));
  }

  /** Full decision including provider readiness (step 7). Never rejects. */
  async canShow(format: AdFormat): Promise<PolicyDecision> {
    if (!this.initialized) await this.initialize();
    if (this.noticeGates(format)) return this.check(format); // no provider start before the notice
    const input = this.policyInput(format);
    const pre = evaluatePrechecks(input);
    if (pre) return this.recordDecision(pre);
    const provider = await this.providers.state(format, this.providers.slotFor(format));
    return this.recordDecision(evaluatePolicy({ ...input, provider }));
  }

  private recordDecision(d: PolicyDecision): PolicyDecision {
    this.recent.push(d);
    if (this.recent.length > 20) this.recent.shift();
    this.emit('decision', { format: d.format, context: d.context, code: d.code });
    return d;
  }

  // ---- Showing ads ----

  async preload(format: AdFormat, options: ShowOptions = {}): Promise<boolean> {
    if (!this.initialized) await this.initialize();
    if (this.noticeGates(format)) return false; // nothing is loaded before the notice
    const input = { ...this.policyInput(format), adShowing: false, frequency: { ok: true }, newUser: { ok: true } };
    const pre = evaluatePrechecks(input);
    if (pre || !this.online) return false; // never load ads that could not be shown (cost & privacy)
    const slot = this.providers.slotFor(format);
    if (!slot || this.providers.isSuspended(slot) || !(await this.providers.init(slot))) return false;
    try {
      // Privacy options are applied when the ad is loaded (e.g. AdMob non-personalised requests).
      const request: AdRequest = { ...this.request(format, options), options: buildRequestOptions(input) };
      await withTimeout(slot.provider.preload(request), this.timeouts.providerCallMs, 'preload');
      return true;
    } catch (e) {
      this.providers.recordFailure(slot, e);
      return false;
    }
  }

  showInterstitial(options: ShowOptions = {}): Promise<ShowResult> {
    return this.show('interstitial', options);
  }

  /** Show any format. For rewarded ads prefer {@link showRewarded}. */
  async show(format: AdFormat, options: ShowOptions = {}): Promise<ShowResult> {
    if (PERSISTENT_FORMATS.has(format)) return this.showBanner(options);
    const r = await this.runShow(format, options, null);
    return { requestId: r.requestId, status: r.status, decision: r.decision, ...(r.result ? { result: r.result } : {}) };
  }

  /** Show a rewarded ad the user explicitly chose to watch. Grants the reward at most once. */
  async showRewarded(options: RewardedShowOptions): Promise<RewardedShowResult> {
    return this.runShow('rewarded', options, options);
  }

  private request(format: AdFormat, options: ShowOptions, decision?: PolicyDecision): AdRequest {
    return {
      placementId: options.placement ?? `${format}:${this.tracker.context}`,
      format,
      requestId: this.newId(),
      ...(decision?.requestOptions ? { options: decision.requestOptions } : {}),
    };
  }

  private async runShow(format: AdFormat, options: ShowOptions, rewarded: RewardedShowOptions | null): Promise<RewardedShowResult> {
    const blocked = (decision: PolicyDecision): RewardedShowResult => ({
      requestId: null, status: 'blocked', decision, transactionId: null, rewardOutcome: 'not_started', rewardGranted: false, verificationRef: null,
    });
    if (!this.initialized) await this.initialize();

    if (this.noticeGates(format)) {
      // The first ad that would be shown brings the consent notice; nothing is asked where no ad could be shown.
      const assumed = evaluatePrechecks(this.policyInput(format, true));
      if (assumed) return blocked(this.recordDecision(assumed));
      await this.requestConsent();
      // An ad the user did not ask for gives way to the notice this once.
      if (!isUserInitiated(format)) return blocked(this.recordDecision(this.noticeDecision(format, 'the consent notice was shown instead of this ad; ads start from the next opportunity')));
    }

    // Steps 1–6 and lock acquisition happen synchronously, so concurrent calls can't both pass.
    const input = this.policyInput(format);
    const pre = evaluatePrechecks(input);
    if (pre) return blocked(this.recordDecision(pre));
    this.adShowing = true;

    let tx: RewardTransaction | null = null;
    let lifecycle: AdLifecycleInfo | null = null;
    try {
      const slot = this.providers.slotFor(format);
      const provider = await this.providers.state(format, slot);
      const decision = this.recordDecision(evaluatePolicy({ ...input, adShowing: false, provider }));
      if (!decision.allowed || !slot) return blocked(decision);

      if (rewarded) {
        try {
          tx = this.ledger.begin(rewarded.reward, options.placement ?? `rewarded:${this.tracker.context}`);
        } catch (e) {
          return blocked({ ...decision, allowed: false, code: 'UNSAFE_CONTEXT', step: 'context', reason: errMsg(e) });
        }
      }

      const request = this.request(format, options, decision);
      lifecycle = { format, placementId: request.placementId, requestId: request.requestId };
      safeCall(this.opts.onAdStart, lifecycle);
      this.emit('ad_start', { format, placementId: request.placementId, providerId: slot.provider.id });

      // Thrown, hung (timeout) or malformed results come back as `failed`: the app continues.
      const result = await this.providers.show(slot, request, this.timeouts.showMs);
      lifecycle.status = result.status;

      if (result.impressionRecorded) {
        this.frequency.recordImpression(format);
        this.emit('impression', { format, placementId: request.placementId, providerId: slot.provider.id, status: result.status });
      }

      const reward = rewarded && tx
        ? await settleReward(this.ledger, tx, result, (t) => {
          this.emit('reward', { format, placementId: request.placementId, detail: rewarded.reward.type });
          return rewarded.onReward?.(t);
        })
        : { outcome: 'not_started' as const, granted: false };

      const status: AdResultStatus = result.status;
      const finalDecision: PolicyDecision = status === 'no_fill'
        ? { ...decision, allowed: false, code: 'NO_FILL', step: 'provider', reason: result.reason ?? 'no ad available' }
        : decision;
      return { requestId: request.requestId, status, decision: finalDecision, result, transactionId: tx?.id ?? null, rewardOutcome: reward.outcome, rewardGranted: reward.granted, verificationRef: (tx && this.ledger.get(tx.id)?.verificationRef) ?? null };
    } finally {
      this.adShowing = false;
      if (lifecycle) {
        safeCall(this.opts.onAdEnd, lifecycle);
        this.emit('ad_end', { format, placementId: lifecycle.placementId, ...(lifecycle.status ? { status: lifecycle.status } : {}) });
      }
    }
  }

  // ---- Banner (persistent) ----

  /**
   * Place a banner. It stays until {@link hideBanner}. The SDK takes it down by itself the moment
   * the policy stops allowing it (gameplay, payment, consent withdrawn, ads removed, kill switch…)
   * and places it again when allowed while the app still wants it. Never rejects.
   */
  async showBanner(options: ShowOptions = {}): Promise<ShowResult> {
    if (!this.initialized) await this.initialize();
    this.bannerWanted = { ...options };
    if (this.noticeGates('banner') && !evaluatePrechecks({ ...this.policyInput('banner', true), adShowing: false })) await this.requestConsent();
    return (await this.reconcileBanner(true)) ?? { requestId: null, status: 'blocked', decision: this.check('banner') };
  }

  /** Remove the banner and stop placing it automatically. Never rejects. */
  async hideBanner(): Promise<void> {
    this.bannerWanted = null;
    await this.reconcileBanner(false);
  }

  isBannerVisible(): boolean {
    return this.bannerShown !== null;
  }

  /** Serialised: a hide requested while a banner is loading runs right after the load settles. */
  private reconcileBanner(explicit: boolean): Promise<ShowResult | null> {
    const run = this.bannerChain.then(() => this.doReconcileBanner(explicit));
    this.bannerChain = run.catch(() => undefined);
    return run.catch(() => null);
  }

  private bannerPrecheck(): PolicyDecision | null {
    // A banner does not take the full-screen lock, so another ad being shown is not a reason to drop it.
    return evaluatePrechecks({ ...this.policyInput('banner'), adShowing: false });
  }

  private async takeDownBanner(reason: string): Promise<void> {
    const shown = this.bannerShown;
    if (!shown) return;
    this.bannerShown = null;
    await this.providers.hide(shown.slot, 'banner');
    this.emit('state_changed', { format: 'banner', placementId: shown.placementId, detail: `banner_hidden:${reason}` });
  }

  private async doReconcileBanner(explicit: boolean): Promise<ShowResult | null> {
    const blocked = (decision: PolicyDecision): ShowResult => ({ requestId: null, status: 'blocked', decision });
    if (this.disposed || !this.bannerWanted) {
      await this.takeDownBanner('removed');
      return null;
    }
    if (this.noticeGates('banner')) {
      const assumed = evaluatePrechecks({ ...this.policyInput('banner', true), adShowing: false });
      return blocked(assumed ?? this.noticeDecision('banner', 'waiting for the consent notice'));
    }
    const pre = this.bannerPrecheck();
    if (pre) {
      await this.takeDownBanner(pre.code);
      return blocked(explicit ? this.recordDecision(pre) : pre);
    }
    const input = { ...this.policyInput('banner'), adShowing: false };
    if (this.bannerShown) {
      return { requestId: null, status: 'completed', decision: evaluatePolicy({ ...input, provider: this.providers.stateSync('banner') }) };
    }
    const slot = this.providers.slotFor('banner');
    const decision = this.recordDecision(evaluatePolicy({ ...input, provider: await this.providers.state('banner', slot) }));
    if (!decision.allowed || !slot) return blocked(decision);

    const request = this.request('banner', this.bannerWanted, decision);
    const result = await this.providers.show(slot, request, this.timeouts.providerCallMs);
    if (result.status === 'completed') {
      this.bannerShown = { slot, placementId: request.placementId };
      this.emit('state_changed', { format: 'banner', placementId: request.placementId, providerId: slot.provider.id, detail: 'banner_shown' });
      if (result.impressionRecorded) {
        this.frequency.recordImpression('banner');
        this.emit('impression', { format: 'banner', placementId: request.placementId, providerId: slot.provider.id, status: result.status });
      }
      // The state may have changed while the banner was loading (e.g. gameplay started).
      const after = this.bannerPrecheck();
      if (after || !this.bannerWanted || this.disposed) {
        await this.takeDownBanner(after?.code ?? 'removed');
        if (after) return blocked(this.recordDecision(after));
      }
    }
    const finalDecision: PolicyDecision = result.status === 'no_fill'
      ? { ...decision, allowed: false, code: 'NO_FILL', step: 'provider', reason: result.reason ?? 'no ad available' }
      : decision;
    return { requestId: request.requestId, status: result.status, decision: finalDecision, result };
  }

  /** Apply a server-side reward verification verdict (Phase 2 SSV). Grants at most once. */
  async confirmRewardVerification(transactionId: string, verified: boolean, onReward?: (tx: RewardTransaction) => void | Promise<void>): Promise<CompletionOutcome> {
    const outcome = await this.ledger.confirmVerified(transactionId, verified);
    if (outcome === 'granted') {
      const tx = this.ledger.get(transactionId)!;
      await this.ai.onRewardGranted(tx);
      await safeAsync(onReward, tx);
    }
    return outcome;
  }

  // ---- Events & diagnostics ----

  on(type: MonetizationEventType | '*', handler: EventHandler): () => void {
    return this.events.on(type, handler);
  }

  private emit(type: MonetizationEventType, fields: Partial<MonetizationEvent> = {}): void {
    this.emitEvent(type, fields);
    // Anything that can change the policy re-checks a banner the app wants or has on screen.
    const policyChange = type === 'context_changed' || type === 'config_applied' || (type === 'state_changed' && !fields.detail?.startsWith('banner_'));
    if (policyChange && (this.bannerWanted || this.bannerShown)) void this.reconcileBanner(false);
  }

  private emitEvent(type: MonetizationEventType, fields: Partial<MonetizationEvent>): void {
    this.events.emit({
      schemaVersion: '1.0.0',
      type,
      at: new Date(this.clock.now()).toISOString(),
      appId: this.opts.appId,
      sessionId: this.frequency.sessionId,
      context: this.tracker.context,
      ...fields,
    });
  }

  getDiagnostics(): Diagnostics {
    return {
      appId: this.opts.appId,
      sdkVersion: SDK_VERSION,
      initialized: this.initialized,
      testMode: this.testMode,
      context: this.tracker.context,
      online: this.online,
      adShowing: this.adShowing,
      consent: this.consent.get(),
      age: this.age,
      entitlements: this.getEntitlements(),
      policy: this.getPolicy(),
      frequency: this.frequency.snapshot(),
      providers: this.providers.diagnostics(),
      recentDecisions: [...this.recent],
      pendingRewards: this.ledger.list('pending_verification'),
    };
  }
}

export function createMonetization(options: CreateMonetizationOptions): Monetization {
  return new Monetization(options);
}

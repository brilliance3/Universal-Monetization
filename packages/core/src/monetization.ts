import {
  systemClock,
  resolveConfig,
  type AdFormat,
  type AdRequest,
  type AdResult,
  type AdResultStatus,
  type AgeSignal,
  type AppContext,
  type Clock,
  type ConsentAdapter,
  type ConsentState,
  type CostRecoverySettings,
  type Entitlements,
  type EntitlementSource,
  type MonetizationConfig,
  type MonetizationConfigInput,
  type MonetizationProvider,
  type PolicyDecision,
  type PresetId,
  type ProviderConfig,
  type RemoteConfigSource,
  type RemoteStatus,
  type RemoteValues,
  type StorageAdapter,
  type ValidationIssue,
} from '@brilliance/monetization-config-schema';
import { ContextTracker } from '@brilliance/monetization-context-engine';
import { FrequencyController, type FrequencySnapshot } from '@brilliance/monetization-frequency-controller';
import {
  evaluatePolicy,
  evaluatePrechecks,
  isChild,
  type PolicyInput,
  type ProviderState,
} from '@brilliance/monetization-policy-engine';
import { RewardLedger, defaultIdGenerator, type CompletionOutcome, type RewardSpec, type RewardTransaction } from '@brilliance/monetization-reward-engine';
import { createWebStorage } from '@brilliance/monetization-adapter-storage';
import { EventBus, type EventHandler, type MonetizationEvent, type MonetizationEventType } from './events.js';

export interface CreateMonetizationOptions {
  /** Stable app identifier (not a user identifier). Used to namespace local storage. */
  appId: string;
  preset?: PresetId;
  /** App's base customization, merged over the preset. */
  config?: MonetizationConfigInput;
  /** App-specific fixed policy (priority 4). Remote config cannot override it. */
  lockedPolicy?: MonetizationConfigInput;
  provider?: MonetizationProvider;
  /** Several providers; the first that supports a format serves it. */
  providers?: MonetizationProvider[];
  /** Public ad-unit identifiers passed to providers. Never put server secrets here. */
  providerConfig?: Partial<Omit<ProviderConfig, 'testMode'>>;
  /** Test ads only. Defaults to `true`; production requires an explicit `false`. */
  testMode?: boolean;
  storage?: StorageAdapter;
  clock?: Clock;
  remoteConfig?: RemoteConfigSource;
  consent?: ConsentAdapter;
  initialConsent?: ConsentState;
  entitlementSource?: EntitlementSource;
  age?: AgeSignal;
  online?: boolean;
  killSwitch?: boolean;
  /** Called right before an ad takes over the screen — pause audio, timers, input. */
  onAdStart?: (info: AdLifecycleInfo) => void;
  /** Always called after an ad attempt ends (success, failure or timeout) — restore state. */
  onAdEnd?: (info: AdLifecycleInfo) => void;
  timeouts?: Partial<Timeouts>;
  idGenerator?: () => string;
  /** Consecutive provider failures before suspension (default 3). */
  circuitBreakerThreshold?: number;
  /** Suspension length in ms (default 10 min). */
  circuitBreakerCooldownMs?: number;
}

export interface Timeouts {
  /** Provider initialize / isReady / preload. */
  providerCallMs: number;
  /** A single show() including user watch time. */
  showMs: number;
  remoteConfigMs: number;
  consentMs: number;
  entitlementsMs: number;
}

const DEFAULT_TIMEOUTS: Timeouts = { providerCallMs: 10_000, showMs: 120_000, remoteConfigMs: 3_000, consentMs: 10_000, entitlementsMs: 5_000 };

export interface AdLifecycleInfo {
  format: AdFormat;
  placementId: string;
  requestId: string;
  status?: AdResultStatus | 'blocked';
}

export interface ShowOptions {
  /** Logical placement name; defaults to `<format>:<context>`. */
  placement?: string;
}

export interface ShowResult {
  requestId: string | null;
  status: AdResultStatus | 'blocked';
  decision: PolicyDecision;
  result?: AdResult;
}

export interface RewardedShowOptions extends ShowOptions {
  reward: RewardSpec;
  /** Invoked at most once per transaction, only when the reward is granted. */
  onReward?: (tx: RewardTransaction) => void | Promise<void>;
}

export interface RewardedShowResult extends ShowResult {
  transactionId: string | null;
  rewardOutcome: CompletionOutcome | 'not_started';
  rewardGranted: boolean;
}

export type ProviderStatus = 'not_initialized' | 'deferred' | 'initializing' | 'ready' | 'failed';

interface ProviderSlot {
  provider: MonetizationProvider;
  status: ProviderStatus;
  consecutiveFailures: number;
  suspendedUntil: number;
  lastError: string | null;
  init?: Promise<boolean>;
}

export interface InitializeResult {
  ok: true;
  adsActive: boolean;
  providers: { id: string; status: ProviderStatus }[];
  configErrors: ValidationIssue[];
  remoteStatus: RemoteStatus;
}

export interface PolicySnapshot {
  config: MonetizationConfig;
  killSwitch: boolean;
  runtimeEnabled: boolean;
  remoteStatus: RemoteStatus;
  remoteAppliedKeys: string[];
  costRecovery: CostRecoverySettings;
  failSafeReason: string | null;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}

export interface Diagnostics {
  appId: string;
  sdkVersion: string;
  initialized: boolean;
  testMode: boolean;
  context: AppContext;
  online: boolean;
  adShowing: boolean;
  consent: ConsentState;
  age: AgeSignal;
  entitlements: Entitlements;
  policy: PolicySnapshot;
  frequency: FrequencySnapshot;
  providers: { id: string; status: ProviderStatus; consecutiveFailures: number; suspendedUntil: number | null; lastError: string | null }[];
  recentDecisions: PolicyDecision[];
  pendingRewards: RewardTransaction[];
}

export const SDK_VERSION = '0.1.0';

class TimeoutError extends Error {
  constructor(label: string) {
    super(`${label} timed out`);
    this.name = 'TimeoutError';
  }
}

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError(label)), ms);
    p.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e: unknown) => { clearTimeout(timer); reject(e instanceof Error ? e : new Error(String(e))); },
    );
  });
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function defaultOnline(): boolean {
  const nav = (globalThis as { navigator?: { onLine?: boolean } }).navigator;
  return typeof nav?.onLine === 'boolean' ? nav.onLine : true;
}

const DEFAULT_ENTITLEMENTS: Entitlements = { adsRemoved: false, products: [], source: 'default' };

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
  private readonly slots: ProviderSlot[];
  private readonly newId: () => string;
  private readonly testMode: boolean;
  private readonly keyPrefix: string;

  private resolved = resolveConfig({});
  private remoteValues: RemoteValues | undefined;
  private consent: ConsentState = { status: 'unknown', canRequestAds: false, personalizedAdsAllowed: false };
  private consentExplicit = false;
  private age: AgeSignal;
  private entitlements: Entitlements = { ...DEFAULT_ENTITLEMENTS };
  private online: boolean;
  private runtimeEnabled = true;
  private adShowing = false;
  private initialized = false;
  private initPromise: Promise<InitializeResult> | null = null;
  private disposed = false;
  private readonly recent: PolicyDecision[] = [];
  private readonly cleanups: (() => void)[] = [];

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
    const providers = [...(options.providers ?? []), ...(options.provider ? [options.provider] : [])];
    this.slots = providers.map((provider) => ({ provider, status: 'not_initialized', consecutiveFailures: 0, suspendedUntil: 0, lastError: null }));
    if (options.initialConsent) { this.consent = { ...options.initialConsent }; this.consentExplicit = true; }
    this.resolved = resolveConfig(this.resolveInput());
  }

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  /** Initialise. Idempotent and never rejects. The app works normally whatever happens here. */
  initialize(): Promise<InitializeResult> {
    this.initPromise ??= this.doInitialize().catch(() => this.initResult());
    return this.initPromise;
  }

  private async doInitialize(): Promise<InitializeResult> {
    await Promise.all([this.frequency.load(), this.ledger.load(), this.loadCachedState()]);
    this.applyConfig();

    await Promise.all([this.refreshRemoteConfig(), this.gatherConsent(), this.loadEntitlements()]);
    this.watchConnectivity();

    if (this.shouldInitializeProvidersNow()) {
      await Promise.all(this.slots.map((s) => this.initSlot(s)));
    } else {
      for (const s of this.slots) if (s.status === 'not_initialized') s.status = 'deferred';
    }
    this.initialized = true;
    this.emit('initialized', { detail: this.isAdsActive() ? 'ads_active' : 'ads_inactive' });
    return this.initResult();
  }

  private initResult(): InitializeResult {
    return {
      ok: true,
      adsActive: this.isAdsActive(),
      providers: this.slots.map((s) => ({ id: s.provider.id, status: s.status })),
      configErrors: [...this.resolved.errors],
      remoteStatus: this.resolved.remoteStatus,
    };
  }

  /** True when at least some ad could be shown under current config and user state. */
  private isAdsActive(): boolean {
    const c = this.resolved.config;
    return c.enabled && this.runtimeEnabled && !this.resolved.killSwitch && c.mode !== 'disabled' && Object.values(c.formats).some(Boolean);
  }

  /**
   * Avoid initialising third-party SDKs when they cannot be used (spec §9.2, §18):
   * ads off, child-directed app, consent not yet given, or a premium user who only
   * keeps opt-in rewarded ads (initialised lazily on first rewarded request).
   */
  private shouldInitializeProvidersNow(): boolean {
    if (!this.isAdsActive()) return false;
    // In each case below providers stay `deferred` and are initialised lazily — and only
    // the provider serving a format that the policy actually allowed.
    const c = this.resolved.config;
    if (isChild({ config: c, age: this.age })) return false;
    if (c.privacy.consentRequired && !this.consent.canRequestAds) return false;
    if (this.entitlements.adsRemoved) return false;
    return true;
  }

  private initSlot(slot: ProviderSlot): Promise<boolean> {
    if (slot.status === 'ready') return Promise.resolve(true);
    if (slot.init) return slot.init;
    slot.status = 'initializing';
    const cfg: ProviderConfig = {
      appId: this.opts.providerConfig?.appId ?? this.opts.appId,
      adUnits: { ...(this.opts.providerConfig?.adUnits ?? {}) },
      testMode: this.testMode,
      ...(this.opts.providerConfig?.requestOptions ? { requestOptions: this.opts.providerConfig.requestOptions } : {}),
    };
    slot.init = withTimeout(slot.provider.initialize(cfg), this.timeouts.providerCallMs, `${slot.provider.id}.initialize`)
      .then(() => { slot.status = 'ready'; return true; })
      .catch((e: unknown) => {
        slot.status = 'failed';
        slot.lastError = errMsg(e);
        slot.init = undefined;
        this.emit('provider_error', { providerId: slot.provider.id, detail: 'initialize_failed' });
        return false;
      });
    return slot.init;
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    for (const c of this.cleanups.splice(0)) c();
    await Promise.all(this.slots.map((s) => withTimeout(s.provider.destroy(), this.timeouts.providerCallMs, 'destroy').catch(() => undefined)));
    await Promise.all([this.frequency.flush(), this.flushUsage()]);
    this.events.clear();
  }

  // -------------------------------------------------------------------------
  // Configuration
  // -------------------------------------------------------------------------

  private resolveInput() {
    return {
      ...(this.opts.preset ? { preset: this.opts.preset } : {}),
      ...(this.opts.config ? { config: this.opts.config } : {}),
      ...(this.opts.lockedPolicy ? { locked: this.opts.lockedPolicy } : {}),
      ...(this.remoteValues ? { remote: this.remoteValues } : {}),
      killSwitch: this.opts.killSwitch === true,
    };
  }

  private applyConfig(): void {
    this.resolved = resolveConfig(this.resolveInput());
    if (!this.consentExplicit && !this.opts.consent) {
      this.consent = this.resolved.config.privacy.consentRequired
        ? { status: 'unknown', canRequestAds: false, personalizedAdsAllowed: false }
        : { status: 'not_required', canRequestAds: true, personalizedAdsAllowed: false };
    }
    this.emit('config_applied', { detail: `remote:${this.resolved.remoteStatus}` });
  }

  private async loadCachedState(): Promise<void> {
    try {
      const raw = await this.storage.get(`${this.keyPrefix}remote:v1`);
      if (raw) {
        const parsed = JSON.parse(raw) as { values?: RemoteValues };
        if (parsed && typeof parsed.values === 'object' && parsed.values) this.remoteValues = parsed.values;
      }
    } catch { /* ignore */ }
    try {
      const raw = await this.storage.get(`${this.keyPrefix}entitlements:v1`);
      if (raw) {
        const e = JSON.parse(raw) as Entitlements;
        if (typeof e?.adsRemoved === 'boolean' && Array.isArray(e.products)) this.entitlements = e;
      }
    } catch { /* ignore */ }
  }

  /** Fetch remote policy now. Keeps the last good cached values on any failure. */
  async refreshRemoteConfig(): Promise<RemoteStatus> {
    const src = this.opts.remoteConfig;
    if (!src || !this.online) { this.applyConfig(); return this.resolved.remoteStatus; }
    try {
      const values = await withTimeout(src.fetch(), this.timeouts.remoteConfigMs, 'remoteConfig.fetch');
      if (values && typeof values === 'object') {
        this.remoteValues = values;
        this.applyConfig();
        if (this.resolved.remoteStatus === 'applied') {
          void this.storage.set(`${this.keyPrefix}remote:v1`, JSON.stringify({ fetchedAt: this.clock.now(), values })).catch(() => undefined);
        }
        return this.resolved.remoteStatus;
      }
    } catch { /* keep cached values */ }
    this.applyConfig();
    return this.resolved.remoteStatus;
  }

  getPolicy(): PolicySnapshot {
    const r = this.resolved;
    return {
      config: JSON.parse(JSON.stringify(r.config)) as MonetizationConfig,
      killSwitch: r.killSwitch,
      runtimeEnabled: this.runtimeEnabled,
      remoteStatus: r.remoteStatus,
      remoteAppliedKeys: [...r.remoteAppliedKeys],
      costRecovery: { ...r.costRecovery },
      failSafeReason: r.failSafeReason,
      errors: [...r.errors],
      warnings: [...r.warnings],
    };
  }

  /**
   * App-level on/off within the permitted range: `false` always works; `true` only
   * re-enables what config, kill switch and safety rules already allow.
   */
  setEnabled(enabled: boolean): void {
    this.runtimeEnabled = enabled;
    this.emit('state_changed', { detail: 'enabled' });
  }

  // -------------------------------------------------------------------------
  // User / device state
  // -------------------------------------------------------------------------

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
    this.consent = { ...state };
    this.consentExplicit = true;
    this.emit('state_changed', { detail: 'consent' });
  }

  private async gatherConsent(): Promise<void> {
    const adapter = this.opts.consent;
    if (!adapter) return;
    try {
      this.consent = await withTimeout(adapter.gather(), this.timeouts.consentMs, 'consent.gather');
      this.consentExplicit = true;
    } catch {
      // Privacy first: an unknown consent state never permits third-party ad requests.
      this.consent = { status: 'unknown', canRequestAds: false, personalizedAdsAllowed: false };
    }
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

  private watchConnectivity(): void {
    const w = globalThis as { addEventListener?: (t: string, l: () => void) => void; removeEventListener?: (t: string, l: () => void) => void };
    if (this.opts.online !== undefined || typeof w.addEventListener !== 'function') return;
    const on = () => this.setOnline(true);
    const off = () => this.setOnline(false);
    w.addEventListener('online', on);
    w.addEventListener('offline', off);
    this.cleanups.push(() => { w.removeEventListener?.('online', on); w.removeEventListener?.('offline', off); });
  }

  // -------------------------------------------------------------------------
  // Entitlements
  // -------------------------------------------------------------------------

  private async loadEntitlements(): Promise<void> {
    const src = this.opts.entitlementSource;
    if (!src || !this.online) return;
    try {
      const e = await withTimeout(src.getEntitlements(), this.timeouts.entitlementsMs, 'entitlements');
      await this.storeEntitlements(e);
    } catch { /* keep cached entitlements: a premium user stays premium offline */ }
  }

  private async storeEntitlements(e: Entitlements): Promise<void> {
    this.entitlements = { ...e, products: [...e.products] };
    this.emit('state_changed', { detail: 'entitlements' });
    await this.storage.set(`${this.keyPrefix}entitlements:v1`, JSON.stringify(this.entitlements)).catch(() => undefined);
  }

  getEntitlements(): Entitlements {
    return { ...this.entitlements, products: [...this.entitlements.products] };
  }

  /** Set entitlements known to the app (e.g. after its own purchase flow). Persisted locally. */
  async setEntitlements(patch: Partial<Entitlements>): Promise<Entitlements> {
    await this.storeEntitlements({ ...this.entitlements, ...patch, source: patch.source ?? 'local' });
    return this.getEntitlements();
  }

  /** Restore purchases through the configured entitlement source. */
  async restorePurchases(): Promise<{ status: 'restored' | 'unsupported' | 'failed'; entitlements: Entitlements }> {
    const src = this.opts.entitlementSource;
    if (!src?.restore) return { status: 'unsupported', entitlements: this.getEntitlements() };
    try {
      const e = await withTimeout(src.restore(), this.timeouts.entitlementsMs * 6, 'entitlements.restore');
      await this.storeEntitlements(e);
      return { status: 'restored', entitlements: this.getEntitlements() };
    } catch {
      return { status: 'failed', entitlements: this.getEntitlements() };
    }
  }

  // -------------------------------------------------------------------------
  // Policy
  // -------------------------------------------------------------------------

  private policyInput(format: AdFormat): PolicyInput {
    this.creditUsage();
    const freq = this.resolved.config.frequency;
    return {
      format,
      context: this.tracker.context,
      config: this.resolved.config,
      killSwitch: this.resolved.killSwitch,
      runtimeEnabled: this.runtimeEnabled && !this.disposed,
      consent: this.consent,
      age: this.age,
      entitlements: this.entitlements,
      newUser: this.frequency.checkNewUser(freq),
      frequency: this.frequency.check(format, freq),
      adShowing: this.adShowing,
      online: this.online,
      testMode: this.testMode,
    };
  }

  private slotFor(format: AdFormat): ProviderSlot | undefined {
    return this.slots.find((s) => s.status !== 'failed' && s.provider.supports(format)) ?? this.slots.find((s) => s.provider.supports(format));
  }

  private async providerState(format: AdFormat, slot: ProviderSlot | undefined): Promise<ProviderState> {
    if (!slot) {
      return { available: this.slots.length > 0, suspended: false, supports: false, ready: null };
    }
    if (slot.status !== 'ready') await this.initSlot(slot);
    if (slot.status !== 'ready') return { available: false, suspended: false, supports: true, ready: null };
    if (slot.suspendedUntil > this.clock.now()) return { available: true, suspended: true, supports: true, ready: null };
    let ready = false;
    try {
      ready = await withTimeout(slot.provider.isReady(format), this.timeouts.providerCallMs, 'isReady');
    } catch (e) {
      this.recordProviderFailure(slot, e);
    }
    return { available: true, suspended: false, supports: true, ready };
  }

  /**
   * Synchronous pre-check (steps 1–6, no provider I/O). Use it to decide whether
   * to render an "watch ad for reward" button.
   */
  check(format: AdFormat): PolicyDecision {
    const input = this.policyInput(format);
    const pre = evaluatePrechecks(input);
    if (pre) return this.recordDecision(pre);
    if (!this.initialized) return this.recordDecision(evaluatePolicy({ ...input, provider: { available: false, suspended: false, supports: true, ready: null } }));
    const slot = this.slotFor(format);
    const providerSync: ProviderState = slot
      ? { available: slot.status === 'ready' || slot.status === 'deferred', suspended: slot.suspendedUntil > this.clock.now(), supports: true, ready: null }
      : { available: this.slots.length > 0, suspended: false, supports: false, ready: null };
    return this.recordDecision(evaluatePolicy({ ...input, provider: providerSync }));
  }

  /** Full decision including provider readiness (step 7). Never rejects. */
  async canShow(format: AdFormat): Promise<PolicyDecision> {
    if (!this.initialized) await this.initialize();
    const input = this.policyInput(format);
    const pre = evaluatePrechecks(input);
    if (pre) return this.recordDecision(pre);
    const provider = await this.providerState(format, this.slotFor(format));
    return this.recordDecision(evaluatePolicy({ ...input, provider }));
  }

  private recordDecision(d: PolicyDecision): PolicyDecision {
    this.recent.push(d);
    if (this.recent.length > 20) this.recent.shift();
    this.emit('decision', { format: d.format, context: d.context, code: d.code });
    return d;
  }

  // -------------------------------------------------------------------------
  // Showing ads
  // -------------------------------------------------------------------------

  async preload(format: AdFormat, options: ShowOptions = {}): Promise<boolean> {
    if (!this.initialized) await this.initialize();
    const pre = evaluatePrechecks({ ...this.policyInput(format), adShowing: false, frequency: { ok: true }, newUser: { ok: true } });
    if (pre || !this.online) return false; // never load ads that could not be shown (cost & privacy)
    const slot = this.slotFor(format);
    if (!slot || !(await this.initSlot(slot))) return false;
    try {
      await withTimeout(slot.provider.preload(this.request(format, options)), this.timeouts.providerCallMs, 'preload');
      return true;
    } catch (e) {
      this.recordProviderFailure(slot, e);
      return false;
    }
  }

  showInterstitial(options: ShowOptions = {}): Promise<ShowResult> {
    return this.show('interstitial', options);
  }

  /** Show any format. For rewarded ads prefer {@link showRewarded}. */
  async show(format: AdFormat, options: ShowOptions = {}): Promise<ShowResult> {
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
      requestId: null, status: 'blocked', decision, transactionId: null, rewardOutcome: 'not_started', rewardGranted: false,
    });
    if (!this.initialized) await this.initialize();

    // Steps 1–6 and lock acquisition happen synchronously, so concurrent calls can't both pass.
    const input = this.policyInput(format);
    const pre = evaluatePrechecks(input);
    if (pre) return blocked(this.recordDecision(pre));
    this.adShowing = true;

    let tx: RewardTransaction | null = null;
    let lifecycle: AdLifecycleInfo | null = null;
    try {
      const slot = this.slotFor(format);
      const provider = await this.providerState(format, slot);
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
      this.safeCall(this.opts.onAdStart, lifecycle);
      this.emit('ad_start', { format, placementId: request.placementId, providerId: slot.provider.id });

      let result: AdResult;
      try {
        result = await withTimeout(slot.provider.show(request), this.timeouts.showMs, 'show');
        if (!result || typeof result.status !== 'string') throw new Error('provider returned an invalid result');
        if (result.status === 'failed') this.recordProviderFailure(slot, new Error(result.reason ?? 'failed'));
        else if (result.status !== 'unsupported') slot.consecutiveFailures = 0;
      } catch (e) {
        // Thrown, hung (timeout) or malformed: the ad state is closed safely and the app continues.
        this.recordProviderFailure(slot, e);
        result = { requestId: request.requestId, status: 'failed', impressionRecorded: false, reason: errMsg(e) };
      }
      lifecycle.status = result.status;

      if (result.impressionRecorded) {
        this.frequency.recordImpression(format);
        this.emit('impression', { format, placementId: request.placementId, providerId: slot.provider.id, status: result.status });
      }

      let rewardOutcome: CompletionOutcome | 'not_started' = 'not_started';
      let rewardGranted = false;
      if (rewarded && tx) {
        if (result.status === 'completed' || result.status === 'dismissed') {
          rewardOutcome = await this.ledger.complete(tx.id, result.rewardEarned === true);
          if (rewardOutcome === 'granted') {
            rewardGranted = true;
            this.emit('reward', { format, placementId: request.placementId, detail: rewarded.reward.type });
            await this.safeAsync(rewarded.onReward, this.ledger.get(tx.id)!);
          }
        } else {
          await this.ledger.abandon(tx.id);
          rewardOutcome = 'not_earned';
        }
      }

      const status: AdResultStatus = result.status;
      const finalDecision: PolicyDecision = status === 'no_fill'
        ? { ...decision, allowed: false, code: 'NO_FILL', step: 'provider', reason: result.reason ?? 'no ad available' }
        : decision;
      return { requestId: request.requestId, status, decision: finalDecision, result, transactionId: tx?.id ?? null, rewardOutcome, rewardGranted };
    } finally {
      this.adShowing = false;
      if (lifecycle) {
        this.safeCall(this.opts.onAdEnd, lifecycle);
        this.emit('ad_end', { format, placementId: lifecycle.placementId, ...(lifecycle.status ? { status: lifecycle.status } : {}) });
      }
    }
  }

  /** Apply a server-side reward verification verdict (Phase 2 SSV). Grants at most once. */
  async confirmRewardVerification(transactionId: string, verified: boolean, onReward?: (tx: RewardTransaction) => void | Promise<void>): Promise<CompletionOutcome> {
    const outcome = await this.ledger.confirmVerified(transactionId, verified);
    if (outcome === 'granted') await this.safeAsync(onReward, this.ledger.get(transactionId)!);
    return outcome;
  }

  private recordProviderFailure(slot: ProviderSlot, e: unknown): void {
    slot.consecutiveFailures += 1;
    slot.lastError = errMsg(e);
    this.emit('provider_error', { providerId: slot.provider.id, detail: e instanceof TimeoutError ? 'timeout' : 'error' });
    const threshold = this.opts.circuitBreakerThreshold ?? 3;
    if (slot.consecutiveFailures >= threshold) {
      slot.suspendedUntil = this.clock.now() + (this.opts.circuitBreakerCooldownMs ?? 10 * 60_000);
      slot.consecutiveFailures = 0;
      this.emit('provider_suspended', { providerId: slot.provider.id });
    }
  }

  // -------------------------------------------------------------------------
  // Events & diagnostics
  // -------------------------------------------------------------------------

  on(type: MonetizationEventType | '*', handler: EventHandler): () => void {
    return this.events.on(type, handler);
  }

  private emit(type: MonetizationEventType, fields: Partial<MonetizationEvent> = {}): void {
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

  private safeCall<T>(fn: ((arg: T) => void) | undefined, arg: T): void {
    if (!fn) return;
    try { fn(arg); } catch { /* app callbacks must not break ad flow */ }
  }

  private async safeAsync<T>(fn: ((arg: T) => void | Promise<void>) | undefined, arg: T): Promise<void> {
    if (!fn) return;
    try { await fn(arg); } catch { /* reward already recorded as granted; app callback error is the app's concern */ }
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
      consent: { ...this.consent },
      age: this.age,
      entitlements: this.getEntitlements(),
      policy: this.getPolicy(),
      frequency: this.frequency.snapshot(),
      providers: this.slots.map((s) => ({
        id: s.provider.id,
        status: s.status,
        consecutiveFailures: s.consecutiveFailures,
        suspendedUntil: s.suspendedUntil > this.clock.now() ? s.suspendedUntil : null,
        lastError: s.lastError,
      })),
      recentDecisions: [...this.recent],
      pendingRewards: this.ledger.list('pending_verification'),
    };
  }
}

export function createMonetization(options: CreateMonetizationOptions): Monetization {
  return new Monetization(options);
}

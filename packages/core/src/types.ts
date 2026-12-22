import type {
  AdFormat,
  AdResult,
  AdResultStatus,
  AgeSignal,
  AppContext,
  Clock,
  ConsentAdapter,
  ConsentState,
  CostRecoverySettings,
  Entitlements,
  EntitlementSource,
  MonetizationConfig,
  MonetizationConfigInput,
  MonetizationProvider,
  PolicyDecision,
  PresetId,
  ProviderConfig,
  RemoteConfigSource,
  RemoteStatus,
  StorageAdapter,
  ValidationIssue,
} from '@brilliance/monetization-config-schema';
import type { FrequencySnapshot } from '@brilliance/monetization-frequency-controller';
import type { CompletionOutcome, RewardSpec, RewardTransaction } from '@brilliance/monetization-reward-engine';

export { SDK_VERSION } from './version.generated.js';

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
  /**
   * When a consent adapter that shows a form or prompt (`promptsUser`, e.g. Google UMP + Apple ATT)
   * is first asked. Default `'first_ad'`: nothing is asked at app start and no ad SDK starts; the
   * notice opens right before the first ad that would otherwise be shown. A rewarded ad the user
   * chose then follows the notice; an ad the user did not ask for (interstitial, app open) is
   * replaced by the notice this once, and ads start from the next opportunity. Once the notice has
   * been shown on this device, later starts refresh consent quietly at start.
   * `'app_start'` asks during `initialize()`.
   */
  consentTiming?: 'first_ad' | 'app_start';
  initialConsent?: ConsentState;
  entitlementSource?: EntitlementSource;
  age?: AgeSignal;
  online?: boolean;
  killSwitch?: boolean;
  /**
   * Day boundary for AI quotas, in minutes from UTC midnight (e.g. 540 = midnight in Seoul).
   * Use the same value on your server. Default 0.
   */
  aiDayOffsetMinutes?: number;
  /**
   * How long a cached subscription keeps working after its expiry while the entitlement source
   * cannot be reached (offline). Default 3 days. Lifetime unlocks never lapse.
   */
  entitlementGraceMs?: number;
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
  /** Consent gathering, including the time a user spends on a consent form. */
  consentMs: number;
  entitlementsMs: number;
}

export const DEFAULT_TIMEOUTS: Timeouts = { providerCallMs: 10_000, showMs: 120_000, remoteConfigMs: 3_000, consentMs: 10_000, entitlementsMs: 5_000 };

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
  /** SSV reference to look the server verdict up by (null when the provider has no SSV). */
  verificationRef: string | null;
}

export type ProviderStatus = 'not_initialized' | 'deferred' | 'initializing' | 'ready' | 'failed';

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

export interface ProviderDiagnostics {
  id: string;
  status: ProviderStatus;
  consecutiveFailures: number;
  suspendedUntil: number | null;
  lastError: string | null;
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
  providers: ProviderDiagnostics[];
  recentDecisions: PolicyDecision[];
  pendingRewards: RewardTransaction[];
}

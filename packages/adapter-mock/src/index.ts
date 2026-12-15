import {
  AD_FORMATS,
  type AdFormat,
  type AdRequest,
  type AdResult,
  type Clock,
  type MonetizationProvider,
  type ProviderConfig,
} from '@brilliance/monetization-config-schema';

/**
 * Scripted outcome for one `show()` call.
 * - `completed`: impression + reward earned (rewarded formats)
 * - `dismissed`: impression, closed early, no reward
 * - `failed` / `no_fill`: no impression
 * - `throw`: the SDK throws (simulates a crash)
 * - `hang`: never resolves (simulates a stuck SDK; core must time out)
 */
export type MockOutcome = 'completed' | 'dismissed' | 'failed' | 'no_fill' | 'throw' | 'hang';

export interface MockCall {
  method: 'initialize' | 'isReady' | 'preload' | 'show' | 'hide' | 'destroy';
  format?: AdFormat;
  request?: AdRequest;
  config?: ProviderConfig;
}

export interface MockProviderOptions {
  id?: string;
  /** Formats the mock claims to support. Default: all. */
  formats?: AdFormat[];
  defaultOutcome?: MockOutcome;
  /** Simulated latency for show() in ms (uses setTimeout). Default 0. */
  latencyMs?: number;
  failInitialize?: boolean;
  /** Initial readiness per format. Default true for supported formats. */
  ready?: Partial<Record<AdFormat, boolean>>;
  /**
   * Optional presenter for demos: render a fake ad UI and resolve with the outcome
   * the user chose. Lets example apps show a visible mock ad without any network.
   */
  presenter?: (request: AdRequest) => Promise<MockOutcome>;
  /** Simulated impression revenue per format (micros). */
  revenueMicros?: Partial<Record<AdFormat, number>>;
}

export interface MockProvider extends MonetizationProvider {
  readonly calls: MockCall[];
  /** Queue outcomes for the next show() calls of a format. */
  enqueue(format: AdFormat, ...outcomes: MockOutcome[]): void;
  setReady(format: AdFormat, ready: boolean): void;
  setDefaultOutcome(outcome: MockOutcome): void;
  readonly initialized: boolean;
  readonly config: ProviderConfig | null;
  /** Number of show() calls currently in flight. */
  readonly inFlight: number;
}

const REWARDED: ReadonlySet<AdFormat> = new Set(['rewarded', 'rewarded_interstitial']);

/** A deterministic, offline ad provider. It never performs network requests. */
export function createMockProvider(options: MockProviderOptions = {}): MockProvider {
  const supported = new Set<AdFormat>(options.formats ?? AD_FORMATS);
  const ready = new Map<AdFormat, boolean>();
  for (const f of supported) ready.set(f, options.ready?.[f] ?? true);
  const queues = new Map<AdFormat, MockOutcome[]>();
  const calls: MockCall[] = [];
  let defaultOutcome: MockOutcome = options.defaultOutcome ?? 'completed';
  let initialized = false;
  let config: ProviderConfig | null = null;
  let inFlight = 0;

  const delay = (ms: number) => (ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve());

  const provider: MockProvider = {
    id: options.id ?? 'mock',
    get calls() { return calls; },
    get initialized() { return initialized; },
    get config() { return config; },
    get inFlight() { return inFlight; },

    async initialize(cfg) {
      calls.push({ method: 'initialize', config: cfg });
      if (options.failInitialize) throw new Error('mock: initialize failed');
      config = cfg;
      initialized = true;
    },
    supports(format) {
      return supported.has(format);
    },
    async isReady(format) {
      calls.push({ method: 'isReady', format });
      return initialized && supported.has(format) && (ready.get(format) ?? false);
    },
    async preload(request) {
      calls.push({ method: 'preload', format: request.format, request });
      if (supported.has(request.format)) ready.set(request.format, true);
    },
    async show(request) {
      calls.push({ method: 'show', format: request.format, request });
      if (!supported.has(request.format)) {
        return { requestId: request.requestId, status: 'unsupported', impressionRecorded: false, reason: 'format not supported by mock' };
      }
      inFlight++;
      try {
        const outcome = queues.get(request.format)?.shift() ?? (options.presenter ? await options.presenter(request) : defaultOutcome);
        await delay(options.latencyMs ?? 0);
        return toResult(request, outcome, options.revenueMicros?.[request.format]);
      } finally {
        inFlight--;
      }
    },
    async hide(format) {
      calls.push({ method: 'hide', format });
    },
    async destroy() {
      calls.push({ method: 'destroy' });
      initialized = false;
    },
    enqueue(format, ...outcomes) {
      queues.set(format, [...(queues.get(format) ?? []), ...outcomes]);
    },
    setReady(format, value) {
      ready.set(format, value);
    },
    setDefaultOutcome(outcome) {
      defaultOutcome = outcome;
    },
  };
  return provider;
}

function toResult(request: AdRequest, outcome: MockOutcome, revenueMicros?: number): Promise<AdResult> | AdResult {
  const base = { requestId: request.requestId };
  const revenue = revenueMicros ? { revenue: { valueMicros: revenueMicros, currency: 'USD', precision: 'estimated' as const } } : {};
  switch (outcome) {
    case 'completed':
      return { ...base, status: 'completed', impressionRecorded: true, rewardEarned: REWARDED.has(request.format), ...revenue };
    case 'dismissed':
      return { ...base, status: 'dismissed', impressionRecorded: true, rewardEarned: false, ...revenue };
    case 'failed':
      return { ...base, status: 'failed', impressionRecorded: false, reason: 'mock: failed' };
    case 'no_fill':
      return { ...base, status: 'no_fill', impressionRecorded: false, reason: 'mock: no fill' };
    case 'throw':
      throw new Error('mock: SDK crashed');
    case 'hang':
      return new Promise<AdResult>(() => { /* never resolves */ });
  }
}

/** A controllable clock for deterministic tests and simulations. */
export interface ManualClock extends Clock {
  advance(ms: number): void;
  set(ms: number): void;
}

export function createManualClock(start = Date.UTC(2026, 0, 1)): ManualClock {
  let t = start;
  return {
    now: () => t,
    advance(ms) { t += ms; },
    set(ms) { t = ms; },
  };
}

/**
 * Forward Universal Monetization telemetry to Firebase Analytics (GA4) without personal
 * data. The event shape is the shared contract `schemas/event.schema.json`; it is
 * restated here so this adapter does not depend on the SDK core.
 */
export interface TelemetryEvent {
  type: string;
  format?: string;
  context?: string;
  code?: string;
  status?: string;
  providerId?: string;
  placementId?: string;
  detail?: string;
}

export type AnalyticsParams = Record<string, string>;

export interface AnalyticsLogger {
  logEvent(name: string, params: AnalyticsParams): unknown;
}

/** Event type → GA4 event name. Not listed = not forwarded. */
export const DEFAULT_EVENT_NAMES: Readonly<Record<string, string>> = {
  initialized: 'um_initialized',
  config_applied: 'um_config_applied',
  impression: 'um_ad_impression',
  ad_end: 'um_ad_end',
  reward: 'um_reward',
  provider_error: 'um_provider_error',
  provider_suspended: 'um_provider_suspended',
};

/**
 * Detail strings are only forwarded for these event types, where the core sets them to
 * fixed machine values (ads_active, remote:applied, reward type, timeout/error).
 */
const DETAIL_ALLOWED = new Set(['initialized', 'config_applied', 'reward', 'provider_error', 'provider_suspended']);

export interface AnalyticsForwarderOptions {
  logger: AnalyticsLogger;
  /**
   * Analytics consent gate, checked for every event (e.g. your analytics consent state
   * or Firebase consent mode). Nothing is sent while it returns false.
   */
  allowed: () => boolean;
  /** Override or extend the event name map, e.g. `{ decision: 'um_decision' }`. Set a type to `null` to drop it. */
  eventNames?: Record<string, string | null>;
}

const SAFE_VALUE = /^[A-Za-z0-9_:.-]{1,100}$/;
const NAME = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;

function clean(v: unknown): string | undefined {
  return typeof v === 'string' && SAFE_VALUE.test(v) ? v : undefined;
}

/**
 * Returns a handler for `monetization.on('*', handler)`. Only allow-listed fields with
 * identifier-like values are sent (no app id, session id, free text, or anything that
 * does not look like a fixed code), so a placement name with spaces or an e-mail-like
 * value is dropped rather than sent. The logger is never awaited and its errors are
 * swallowed: analytics must not affect ads or the app.
 */
export function createAnalyticsForwarder(options: AnalyticsForwarderOptions): (event: TelemetryEvent) => void {
  const names: Record<string, string | null> = { ...DEFAULT_EVENT_NAMES, ...options.eventNames };
  for (const [type, name] of Object.entries(names)) {
    if (name !== null && !NAME.test(name)) throw new TypeError(`invalid analytics event name for "${type}": ${name}`);
  }
  return (event) => {
    const name = names[event.type];
    if (!name) return;
    try {
      if (!options.allowed()) return;
      const params: AnalyticsParams = {};
      const put = (key: string, value: unknown) => { const v = clean(value); if (v !== undefined) params[key] = v; };
      put('ad_format', event.format);
      put('app_context', event.context);
      put('decision_code', event.code);
      put('result_status', event.status);
      put('provider_id', event.providerId);
      put('placement', event.placementId);
      if (DETAIL_ALLOWED.has(event.type)) put('detail', event.detail);
      const r = options.logger.logEvent(name, params);
      if (r && typeof (r as Promise<unknown>).catch === 'function') (r as Promise<unknown>).catch(() => undefined);
    } catch {
      /* analytics failures are ignored */
    }
  };
}

/** Firebase JS SDK: `fromFirebaseWebAnalytics(getAnalytics(app), logEvent)`. */
export function fromFirebaseWebAnalytics<A>(analytics: A, logEvent: (analytics: A, name: string, params?: Record<string, unknown>) => void): AnalyticsLogger {
  return { logEvent: (name, params) => logEvent(analytics, name, params) };
}

/** `FirebaseAnalytics` from `@capacitor-firebase/analytics`. */
export function fromCapacitorFirebaseAnalytics(plugin: { logEvent(options: { name: string; params?: Record<string, unknown> }): Promise<void> }): AnalyticsLogger {
  return { logEvent: (name, params) => plugin.logEvent({ name, params }) };
}

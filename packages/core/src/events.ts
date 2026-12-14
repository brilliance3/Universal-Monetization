import type { AdFormat, AdResultStatus, AppContext, DecisionCode } from '@brilliance/monetization-config-schema';

/**
 * Telemetry-safe events. They never contain personal data: no device ids, no
 * advertising ids, no user ids, no free-form user text. Shape matches
 * `schemas/event.schema.json`.
 */
export type MonetizationEventType =
  | 'initialized'
  | 'config_applied'
  | 'context_changed'
  | 'state_changed'
  | 'decision'
  | 'ad_start'
  | 'ad_end'
  | 'impression'
  | 'reward'
  | 'provider_error'
  | 'provider_suspended';

export interface MonetizationEvent {
  schemaVersion: '1.0.0';
  type: MonetizationEventType;
  at: string;
  appId: string;
  sessionId: string;
  format?: AdFormat;
  context?: AppContext;
  code?: DecisionCode;
  status?: AdResultStatus | 'blocked';
  providerId?: string;
  placementId?: string;
  /** Short machine-oriented detail. Never personal data. */
  detail?: string;
}

export type EventHandler = (event: MonetizationEvent) => void;

export class EventBus {
  private readonly handlers = new Map<MonetizationEventType | '*', Set<EventHandler>>();

  on(type: MonetizationEventType | '*', handler: EventHandler): () => void {
    let set = this.handlers.get(type);
    if (!set) this.handlers.set(type, (set = new Set()));
    set.add(handler);
    return () => set!.delete(handler);
  }

  emit(event: MonetizationEvent): void {
    for (const key of [event.type, '*'] as const) {
      for (const h of this.handlers.get(key) ?? []) {
        try { h(event); } catch { /* a faulty listener must never break ad flow or the app */ }
      }
    }
  }

  clear(): void {
    this.handlers.clear();
  }
}
